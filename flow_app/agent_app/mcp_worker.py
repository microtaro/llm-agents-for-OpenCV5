import base64
import json
import logging
from contextlib import asynccontextmanager

import anyio
import httpx
from mcp import types
from mcp.server import CacheHint, Server
from opencv_flow.flow.store import has_flow_run
from pydantic import ValidationError

from . import authority, config
from .actions import DECISIONS
from .datasets import has_image, image_id_of
from .errors import ApiError
from .mcp_general import GENERAL, kept_in_place, run_tool
from .mcp_general import NEXT as GENERAL_NEXT
from .mcp_schemas import (
    Envelope,
    ToolError,
)
from .run_queries import has_result, has_run
from .seen import seen, without_geometry
from .settings import read_settings, tool_time_limit

logger = logging.getLogger("agent_app.mcp")
MCP_BODY_LIMIT = 16 * 1024 * 1024

INSTRUCTIONS = """llm-agents-for-OpenCV5: people and AI build OpenCV flows on a dataset of images,
run them on every image and check them. Two kinds of caller, each seeing its own tools:
- A worker of a dataset or the library (proposal_make among its tools): read freely, write the
  plan's draft, notes and your own draft of the dataset's flow (flow_edit), run it (flow_run),
  and make every decision (a dataset's images, its name, making or deleting a dataset) ready
  with proposal_make; a person decides it. Things are read by type and conditions (read) and
  seen as pictures (look); start from read type dataset (at the library: every dataset); for the
  flow, start from flow_read type=guide.
- Any other caller: the decision tools are called directly.
- Coordinates are always in the pixels of a returned image: give them with that image's view_id
  (coordinate_view_id); the server converts them.
Display returned images; HTTP success alone is not observation. Never blindly resend a write
whose outcome is unknown."""

class _Done(Exception):
    """An AI tool finished; skips the worker steps."""

def _image_content(response):
    mime = response.headers["content-type"].split(";")[0]
    if mime not in ("image/jpeg", "image/png"):
        raise ValueError("Unexpected image content type")
    data = base64.b64encode(response.content).decode()
    return types.ImageContent(type="image", mime_type=mime, data=data)

def _view_of(response):
    """The recorded frame (crop, scale: the server's, never shown) and the image content."""
    return json.loads(response.headers["x-annotation-view"]), _image_content(response)

def _http_error(exc, out, committed):
    try:
        details = exc.response.json().get("error", {})
    except ValueError:
        details = {}
    code = details.get("code", "api_unavailable")
    if out["save_status"] == "unknown":
        if 400 <= exc.response.status_code < 500:

            out["save_status"] = "saved" if committed else "not_attempted"
        else:
            code = "save_failed"
    return ToolError(
        code=code,
        message=details.get("message", "HTTP API rejected the operation"),
        details={"http_status": exc.response.status_code, **details.get("details", {})},
    )

INSTEAD = {
    "invalid_input": "Fix the arguments as error.details.problems says, then call again",
    "proposal_withdrawn": "What it was based on changed: make a new proposal from the data"
    " now if it is still wanted",
    "library_decision": "Hand the request to the reception (answer kind=handoff): making and"
    " deleting datasets are the library's",
    "requirement_mismatch": "The labels changed since that result: use a result of the plan"
    " now (read type dataset)",
    "not_found": "Read what exists now (read) and name it by its id or name",
}

def instead(tool, code):
    """The next actions of a refused call: the way that is open instead, if there is one."""
    if code == "agent_tool":
        if tool in DECISIONS:
            return [
                (
                    f"Make it ready for the person: proposal_make(tool={tool}, args=…), with"
                    f" {tool}'s own arguments"
                )
            ]
        return ["This worker cannot do it: tell the person, who can"]
    return [INSTEAD[code]] if code in INSTEAD else []

def annotations(name, tool):
    """The MCP hints of a tool, by its kind (issue #3 U-12: a proposal was as destructive as
    deleting a dataset): only reading is read-only and idempotent; a decision that removes,
    stops or overwrites is destructive."""
    return types.ToolAnnotations(
        read_only_hint=tool.kind == "read",
        destructive_hint=tool.kind == "decision" and DECISIONS[name].destructive,
        idempotent_hint=tool.kind == "read",
        open_world_hint=False,
    )

def outside(db, dataset_id, tool, args):
    """A worker of the work screen names only its dataset's images, runs and results
    (authority.references); anything else is refused."""
    named = authority.references(tool, args)
    checks = {
        "image": has_image,

        "run": lambda db, dataset_id, run_id: (
            has_run(db, dataset_id, run_id) or has_flow_run(db, dataset_id, run_id)
        ),
        "result": has_result,
    }
    for kind, values in named.items():
        for value in values:
            if not checks[kind](db, dataset_id, value):
                raise ApiError(
                    403,
                    "agent_scope",
                    f"The {kind} {value} is not of this work's dataset",
                )

def create_mcp_app(owner):
    """The MCP app; owner is the FastAPI app whose HTTP API the tools call."""

    @asynccontextmanager
    async def lifespan(server):
        transport = httpx.ASGITransport(app=owner)
        async with httpx.AsyncClient(
            transport=transport, base_url=config.INSIDE, timeout=None
        ) as http:
            yield http

    async def list_tools(ctx, params):

        headers = ctx.request.headers if ctx.request is not None else {}
        tools = authority.tools_of(authority.caller_of(headers), GENERAL)
        return types.ListToolsResult(
            tools=[
                types.Tool(
                    name=name,
                    description=tool.description,
                    input_schema=tool.input.model_json_schema(),
                    output_schema=Envelope[dict].model_json_schema(),
                    annotations=annotations(name, tool),
                )
                for name, tool in tools.items()
            ]
        )

    async def call_tool(ctx, params):
        headers = ctx.request.headers if ctx.request is not None else {}
        caller = authority.caller_of(headers)
        forward = {"X-Actor": "ai"}
        budget = None
        if caller.kind == "agent":

            job = owner.state.jobs.answer_in(caller.agent, caller.chat_id)
            if job and caller.agent == "steward":
                budget = owner.state.jobs.budgets.get(job)
            forward.update(
                {
                    "X-Annotation-Agent": caller.agent,
                    "X-Annotation-Dataset": caller.dataset_id or "",
                    "X-Annotation-Job": job or "",
                }
            )
        out = {
            "save_status": "not_attempted",
            "data": None,
            "view": None,
            "whole": None,
        }
        pictures, error = [], None

        async def request(method, path, allow=(), **kwargs):
            """An HTTP API call; statuses in allow are returned instead of raised."""
            await anyio.lowlevel.checkpoint()
            response = await ctx.lifespan_context.request(
                method, kept_in_place(path), headers=forward, **kwargs
            )
            if response.status_code not in allow:
                response.raise_for_status()
            return response

        committed = []

        async def write(method, path, **kwargs):
            out["save_status"] = "unknown"
            response = await request(method, path, **kwargs)
            out["save_status"] = "saved"
            committed.append(path)
            return response

        async def view(path, body, drawn=()):
            """The image, as the AI is told it; drawn: what is drawn on it (original
            pixels), or an async function of the frame that reads it."""
            frame, picture = _view_of(await request("POST", path, json=body))
            pictures.append(picture)
            objects = await drawn(frame) if callable(drawn) else drawn
            return seen(frame, objects)

        async def picture(path):
            """An image as it is (a sheet): no frame, nothing to give coordinates in."""
            pictures.append(_image_content(await request("GET", path)))

        try:
            if params.name not in GENERAL:
                raise ValueError("Unknown tool; call tools/list")
            given = params.arguments or {}
            decided = authority.permit(caller, params.name, given)
            if isinstance(decided, authority.Denied):
                raise ApiError(403, decided.code, decided.message)
            given = decided.args
            if caller.kind == "agent" and decided.dataset_id:
                db = owner.state.db
                given = authority.with_image_ids(
                    params.name,
                    given,
                    lambda value: image_id_of(db, decided.dataset_id, value),
                )
                outside(db, decided.dataset_id, params.name, given)
            args = GENERAL[params.name].input.model_validate(given)

            if (
                budget
                and params.name in ("flow_sweep", "flow_survey", "flow_compare")
                and budget.status()["phase"] == "report"
            ):
                raise ApiError(
                    409,
                    "time_for_report",
                    "No new comparison was started. Report the evidence so far and put the unfinished comparison in resume_step.",
                )
            limit = tool_time_limit(read_settings(owner.state.db))
            with anyio.fail_after(limit):
                out["data"], shown = await run_tool(
                    params.name, args, request, write, view, picture
                )
            if (
                caller.kind == "agent"
                and params.name == "flow_look"
                and args.saved_run
                and pictures
            ):
                from opencv_flow.flow import studies

                from .actors import agent

                studies.picture_delivered(owner.state.db, agent(caller.agent), args)
            out["view"], out["whole"] = (shown + [None, None])[:2]
            raise _Done
        except _Done:
            pass
        except ApiError as exc:
            error = ToolError(code=exc.code, message=exc.message, details=exc.details)
        except ValidationError as exc:
            error = ToolError(
                code="invalid_input"
                if out["save_status"] == "not_attempted"
                else "internal_error",
                message="Request or API response does not match its schema",
                details={
                    "issues": [
                        {
                            "location": list(e["loc"]),
                            "type": e["type"],
                            "message": e["msg"],
                        }
                        for e in exc.errors()
                    ]
                },
            )
        except httpx.HTTPStatusError as exc:
            error = _http_error(exc, out, committed)
        except TimeoutError:
            error = ToolError(
                code="timeout",
                message="Operation exceeded its time limit; check saved state before retrying a write",
            )
        except ValueError as exc:
            error = ToolError(code="invalid_input", message=str(exc))
        except Exception:
            logger.exception("MCP operation failed")
            error = ToolError(
                code="internal_error",
                message="Operation failed; check saved state before retrying a write",
            )
        actions = GENERAL_NEXT.get(params.name, [])
        if error is not None and out["save_status"] != "unknown":
            actions = instead(params.name, error.code) or actions
        if budget:

            out["turn_time"] = status = budget.status()
            if status["phase"] == "finish":
                actions = [
                    "Finish checks on the saved results. Avoid new searches and report remaining work."
                ]
            elif status["phase"] == "report":
                actions = [
                    "Reply now with verified facts and gaps. Set resume_step for unfinished work."
                ]
        if out["save_status"] == "unknown":
            actions = ["Observe your result before retrying; never blindly resend"]

        out["data"] = without_geometry(out["data"])
        structured = Envelope[dict](
            ok=error is None, error=error, next_actions=actions, **out
        ).model_dump(mode="json")
        content = [
            types.TextContent(
                type="text", text=json.dumps(structured, ensure_ascii=False)
            )
        ]
        content.extend(pictures)
        return types.CallToolResult(
            content=content, structured_content=structured, is_error=error is not None
        )

    server = Server(
        "agent-app",
        version="1",
        instructions=INSTRUCTIONS,
        on_list_tools=list_tools,
        on_call_tool=call_tool,
        lifespan=lifespan,
        cache_hints={
            "server/discover": CacheHint(ttl_ms=300000, scope="public"),
            "tools/list": CacheHint(ttl_ms=300000, scope="private"),
        },
    )
    return server.streamable_http_app(
        streamable_http_path="/mcp",
        stateless_http=True,
        json_response=False,
        max_request_body_size=MCP_BODY_LIMIT,
    )
