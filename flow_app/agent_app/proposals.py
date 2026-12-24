import json
from pathlib import Path
from typing import Annotated, Any, Literal

import httpx
from fastapi import APIRouter, Request
from pydantic import StringConstraints, ValidationError

from . import actors, config, decisions
from .actions import DECISION_TOOLS, DECISIONS, place
from .actors import who_of
from .agent_chat import chat_of, chat_row, current_chat, event_chat, pending_groups
from .agents import AGENTS, AgentName, worker_at
from .box_facts import facts, what_changed
from .datasets import dataset_row
from .db import encoded, new_id, now
from .errors import ApiError, Model, invalid, not_found, problems_of
from .images import image_names
from .jobs import job_row
from .mcp_general import GENERAL, kept_in_place, run_tool

router = APIRouter(prefix="/v1")

Bot = Literal["secretary", "instruction", "production"]

Tool = Literal[DECISION_TOOLS]
Text = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)
]

class ProposalInput(Model):

    bot: Bot | None = None

    agent: AgentName | None = None
    tool: Tool
    args: dict[str, Any]
    title: Text
    reason: Text

class ApplyInput(Model):
    args: dict[str, Any] | None = None

def _parsed(value):
    return json.loads(value) if value else None

def is_waiting(row):

    return row["state"] == "open"

def is_trouble(row):
    """A box that failed and the person has not seen: trouble (the person's turn)."""
    return row["state"] == "failed" and row["seen_at"] is None

def is_decided(row):
    """A box decided: applied, or failed when it was carried out (declined and withdrawn ones were
    not decided on)."""
    return row["state"] in ("applied", "failed")

def _box_out(row):
    return {
        "id": row["id"],
        "dataset_id": row["dataset_id"],
        "bot": row["bot"],
        "agent": row["agent"],
        "tool": row["tool"],
        "args": json.loads(row["args_json"]),
        "title": row["title"],
        "reason": row["reason"],
        "made_by": row["made_by"],
        "state": row["state"],

        "waiting": is_waiting(row),
        "trouble": is_trouble(row),
        "decided": is_decided(row),
        "created_at": row["created_at"],
        "decided_at": row["decided_at"],
        "decided_by": row["decided_by"],
        "outcome": _parsed(row["outcome_json"]),
        "preview": _parsed(row["preview_json"]),
        "changed": _parsed(row["changed_json"]),
        "from_event_id": row["from_event_id"],
        "seen_at": row["seen_at"],
        "chat_id": row["chat_id"],

        "stage": row["bot"],
        "step": row["step"],
    }

def box_row(db, proposal_id):
    """A box as stored: the one place a box is read by its id (fact inventory 7)."""
    row = db.one("SELECT * FROM proposals WHERE id=?", (proposal_id,))
    if row is None:
        raise not_found("Proposal")
    return row

def _place_boxes(db, dataset_id):
    return db.execute(
        "SELECT * FROM proposals WHERE dataset_id IS ? ORDER BY created_at",
        (dataset_id,),
    )

def waiting_boxes(db, dataset_id):
    """The boxes waiting at a place (a dataset, the library: None) for a person, the oldest
    first."""
    return [r for r in _place_boxes(db, dataset_id) if is_waiting(r)]

def every_waiting_box(db):
    """The boxes waiting at every place."""
    return [r for r in db.execute("SELECT * FROM proposals") if is_waiting(r)]

def boxes_in_talk(db, dataset_id, agent):
    if dataset_id is not None:
        return waiting_boxes(db, dataset_id)
    return [r for r in every_waiting_box(db) if r["agent"] == agent]
def unseen_trouble(db, dataset_id):
    """The boxes of a place that failed and the person has not seen: its trouble."""
    return [r for r in _place_boxes(db, dataset_id) if is_trouble(r)]

def see_trouble(db, dataset_id):
    """The place's trouble seen now; how many."""
    found = unseen_trouble(db, dataset_id)
    with db.transaction():
        for r in found:
            db.execute("UPDATE proposals SET seen_at=? WHERE id=?", (now(), r["id"]))
    return len(found)

def box_of_decision(db, decision_id):
    """The box a decision came from (a worker's, a person applied it), None for a person's own
    press."""
    decision = decisions.get_decision(db, decision_id) if decision_id else None
    if decision is None or decision["proposal_id"] is None:
        return None
    return box_row(db, decision["proposal_id"])

def made_boxes(db, job, agent):
    """The boxes an answer made (its request's, since the answer began), with their state and
    why one was withdrawn."""
    return db.execute(
        "SELECT * FROM proposals WHERE from_event_id=? AND created_at>=? AND agent=?"
        " ORDER BY created_at, rowid",
        (job["request_event_id"], job["started_at"], agent),
    )

def with_dataset(tool, args, dataset_id):

    library = DECISIONS[tool].scope == "library"
    if library != (dataset_id is None):
        raise invalid(
            f"{tool} is a decision of the library: it has no dataset"
            if library
            else f"{tool} is a decision of a dataset: give its dataset"
        )
    if library or "dataset_id" not in GENERAL[tool].input.model_fields:
        return dict(args)
    if args.get("dataset_id") not in (None, dataset_id):
        raise invalid("The proposal's arguments are of another dataset")
    return {**args, "dataset_id": dataset_id}

def _checked(db, dataset_id, body: ProposalInput):
    """The decision's arguments by the tool's own input rules, now, not when applied."""
    if dataset_id is not None:
        dataset_row(db, dataset_id)
    given = with_dataset(body.tool, body.args, dataset_id)
    return _valid_args(body.tool, given).model_dump(mode="json", by_alias=True)

def _valid_args(tool, given):
    """A decision's arguments by its tool's input rules; wrong ones are refused as input, nothing
    written (issue #3 U-01: they went out as a broken write, "never blindly resend")."""
    try:
        return GENERAL[tool].input.model_validate(given)
    except ValidationError as exc:
        raise invalid(
            f"The arguments of {tool} are not valid; fix them and send again",
            problems=problems_of(exc.errors(), ("args",)),
        ) from exc

def make(
    db,
    dataset_id,
    body: ProposalInput,
    actor,
    agent=None,
    from_event_id=None,
):
    kept = _checked(db, dataset_id, body)
    stage, step = place(body.tool, kept)

    agent = (
        agent
        or body.agent
        or worker_at(None if DECISIONS[body.tool].scope == "library" else dataset_id)
    )
    if agent not in AGENTS:
        raise invalid("No such worker")

    for row in waiting_boxes(db, dataset_id):
        if (row["tool"], row["agent"]) == (body.tool, agent) and json.loads(
            row["args_json"]
        ) == kept:
            return _box_out(row)
    preview, premise = facts(db, dataset_id, body.tool, kept)
    proposal_id = new_id("prp-")
    with db.transaction():
        db.execute(
            "INSERT INTO proposals(id, dataset_id, bot, tool, args_json, title, reason,"
            " made_by, state, created_at, agent, premise_json, preview_json,"
            " from_event_id, step, chat_id) VALUES(?,?,?,?,?,?,?,?,'open',?,?,?,?,?,?,?)",
            (
                proposal_id,
                dataset_id,
                stage,
                body.tool,
                encoded(kept),
                body.title,
                body.reason,
                actor,
                now(),
                agent,
                encoded(premise),
                encoded(preview),
                from_event_id,
                step,
                _chat(db, dataset_id, agent, from_event_id),
            ),
        )
    made = _box_out(box_row(db, proposal_id))
    from .agent_chat import note_made

    note_made(db, made)
    return made

def pending_in_chat(db, chat_id):
    return db.execute(
        "SELECT id,chat_id FROM proposals WHERE chat_id=? AND state='open'", (chat_id,)
    )
def retained_ids(db, chat_id, keep):
    wanted = {key for key in keep if isinstance(key, str)}
    return [
        row["id"]
        for row in db.execute(
            "SELECT * FROM proposals WHERE chat_id=? AND from_event_id IS NOT NULL AND state='open' ORDER BY created_at,rowid",
            (chat_id,),
        )
        if row["id"] in wanted and is_waiting(row)
    ]
def withdraw_passed(db, chat_id, keep):
    for row in db.execute(
        "SELECT * FROM proposals WHERE chat_id=? AND from_event_id IS NOT NULL"
        " ORDER BY created_at",
        (chat_id,),
    ):
        if is_waiting(row) and row["id"] not in keep:
            _withdraw(db, row, {"kind": "passed"}, actors.SERVER)
def _chat(db, dataset_id, agent, from_event_id):

    place = dataset_id if AGENTS[agent].place == "dataset" else None
    return event_chat(db, from_event_id) or current_chat(db, place, agent)

def _outdated(db, row):
    """The decision's (preview, premise) now when what it stood on changed, else None. What it
    names gone or a premise no longer satisfied returns its withdrawal reason. One that
    stands on nothing (making a dataset, adding images) never goes out of date."""
    if not row["premise_json"] or json.loads(row["premise_json"]) == {}:
        return None
    try:
        preview, premise = facts(
            db, row["dataset_id"], row["tool"], json.loads(row["args_json"])
        )
    except ApiError as exc:
        return exc.details.get("withdrawal") or {"kind": "gone"}
    return None if premise == json.loads(row["premise_json"]) else (preview, premise)

def _withdraw(db, row, cause, actor, now_shown=None):

    outcome = {"withdrawn": "changed", "cause": cause}
    if now_shown is not None:
        outcome["now"] = now_shown
    return _decide(db, row, "withdrawn", actor, outcome)

def _withdraw_changed(db, row, found, actor):
    """What the box stood on changed: what changed, as its type says (box_facts)."""
    if isinstance(found, dict):
        return _withdraw(db, row, found, actor)
    preview, premise = found
    cause = what_changed(
        db,
        row["dataset_id"],
        row["tool"],
        json.loads(row["args_json"]),
        json.loads(row["premise_json"]),
        premise,
    )
    return _withdraw(db, row, cause, actor, preview)

def settle(db):

    for row in every_waiting_box(db):
        found = _outdated(db, row)
        if found is not None:
            _withdraw_changed(db, row, found, actors.SERVER)

def list_proposals(db, dataset_id, agent=None):
    """The open ones, oldest first (the longest waiting is not buried, the kanban research),
    then the last 20 decided, newest first (the decisions' record). No dataset: the library's."""
    if dataset_id is not None:
        dataset_row(db, dataset_id)
    where, params = "dataset_id IS ?", [dataset_id]
    if agent:
        where += " AND agent=?"
        params.append(agent)
    return _listed(db, where, params)

def library_worker_boxes(db):

    return _listed(db, "agent=?", [worker_at(None)])

def _listed(db, where, params):
    open_ones = list(
        db.execute(
            f"SELECT * FROM proposals WHERE {where} AND state='open' ORDER BY created_at,rowid",
            tuple(params),
        )
    )
    groups = pending_groups(db, open_ones)
    siblings = sorted(
        {key for ids in groups.values() for key in ids} - {r["id"] for r in open_ones}
    )
    decided = db.execute(
        f"""SELECT * FROM proposals WHERE {where} AND state!='open' AND (
            id IN (SELECT value FROM json_each(?)) OR
            id IN (SELECT id FROM proposals WHERE {where} AND state!='open'
                   ORDER BY coalesce(decided_at,created_at) DESC,rowid DESC LIMIT 20)
        ) ORDER BY coalesce(decided_at,created_at) DESC,rowid DESC""",
        (*params, encoded(siblings), *params),
    )
    return {"proposals": [_shown(db, r) for r in [*open_ones, *decided]]}

def _shown(db, row):

    return _box_out(row)

def _decide(db, row, state, actor, outcome=None, changed=None, chat_id=None):
    with db.transaction():
        db.execute(
            "UPDATE proposals SET state=?, decided_at=?, decided_by=?, outcome_json=?,"
            " changed_json=? WHERE id=? AND state IN ('open', 'applying')",
            (
                state,
                now(),
                actor,
                encoded(outcome) if outcome else None,
                encoded(changed) if changed else None,
                row["id"],
            ),
        )

        won = db.one("SELECT changes()")[0]
    decided = _box_out(box_row(db, row["id"]))
    if won:
        _told(db, decided, chat_id)
    return decided

def _told(db, proposal, chat_id=None):
    """The worker's conversation hears what became of its box (step 24 design 3.7), in the chat
    it was decided in (_told_chat), else the one it was made in."""
    from .agent_chat import note_decided

    note_decided(db, proposal, chat_id)

def _told_chat(db, row, chat_id):

    made = chat_row(db, row["chat_id"])
    if not made:
        return row["chat_id"]
    return chat_of(db, made["dataset_id"], row["agent"], chat_id)

def changes(before, after):
    """The values a person changed: {key: [before, after]} of the keys either sets."""
    return {
        k: [before.get(k), after.get(k)]
        for k in sorted(set(before) | set(after))
        if before.get(k) != after.get(k)
    }

def settle_applying(db):

    for row in list(db.execute("SELECT * FROM proposals WHERE state='applying'")):
        done = decisions.of_box(db, row["id"])
        if done is None:
            with db.transaction():
                db.execute(
                    "UPDATE proposals SET state='open' WHERE id=? AND state='applying'",
                    (row["id"],),
                )
            continue
        outcome = json.loads(done["outcome_json"]) if done["outcome_json"] else None
        _decide(db, row, "applied", done["decided_by"], outcome or {"done": True})

def _take(db, proposal_id):
    """The box taken to be applied, by one press only (issue #5-1: two presses at once, the
    band and a "1" in the talk, both ran it): whether this one took it."""
    with db.transaction():
        db.execute(
            "UPDATE proposals SET state='applying' WHERE id=? AND state='open'",
            (proposal_id,),
        )
        return db.one("SELECT changes()")[0] == 1

async def apply_box(request: Request, proposal_id, actor, override=None, chat_id=None):
    db = request.app.state.db
    if not _take(db, proposal_id):
        raise ApiError(409, "proposal_decided", "The proposal is decided already")
    try:
        return await _apply_taken(
            request, box_row(db, proposal_id), actor, override, chat_id
        )
    except BaseException:

        with db.transaction():
            db.execute(
                "UPDATE proposals SET state='open' WHERE id=? AND state='applying'",
                (proposal_id,),
            )
        raise

async def _apply_taken(request, row, actor, override, chat_id=None):
    db = request.app.state.db
    told = _told_chat(db, row, chat_id)
    proposed = json.loads(row["args_json"])
    found = _outdated(db, row)
    if found is not None:
        _withdraw_changed(db, row, found, actor)
        raise ApiError(
            409,
            "proposal_withdrawn",
            "What the proposal was based on changed after it was made; it was withdrawn",
        )
    used = with_dataset(
        row["tool"], {**proposed, **(override or {})}, row["dataset_id"]
    )
    args = _valid_args(row["tool"], used)
    taken = args.model_dump(mode="json", by_alias=True)
    changed = changes(proposed, taken) if override else None
    headers = {**actors.headers_of(actor), "X-Annotation-Proposal": row["id"]}
    try:
        kept = await _carry_out(request, row["tool"], args, headers)
    except httpx.HTTPStatusError as exc:

        error = exc.response.json().get("error", {})
        _decide(
            db,
            row,
            "failed",
            actor,
            {"error": error.get("code"), "message": error.get("message")},
            changed,
            told,
        )
        raise _refused(exc) from exc
    return _decide(db, row, "applied", actor, kept or {"done": True}, changed, told)

async def _carry_out(request, tool, args, headers):
    """A decision carried out by its tool through the HTTP API, with the headers of who decides
    (and of the box applied), so the tool's input rules and the server's checks hold as when the
    AI calls it (step 22). What came of it, as the screen shows it."""
    transport = httpx.ASGITransport(app=request.app)
    async with httpx.AsyncClient(
        transport=transport, base_url=config.INSIDE, timeout=None
    ) as http:

        async def ask_api(method, path, allow=(), **kwargs):
            response = await http.request(
                method, kept_in_place(path), headers=headers, **kwargs
            )
            if response.status_code not in allow:
                response.raise_for_status()
            return response

        async def view(*_):
            raise ApiError(422, "invalid_input", "A decision does not make views")

        data, _ = await run_tool(tool, args, ask_api, ask_api, view, view)
    kept = {
        k: data[k] for k in ("id", "name", "status", "count", "revision") if k in data
    }
    if tool == "task_create":
        kept["collection_id"] = data["collection_id"]
    if data.get("skipped"):

        kept["skipped"] = [
            {
                "name": Path(s["path"]).name,
                "reason": s["reason"],
                **({"as": s["as"]} if s.get("as") else {}),
            }
            for s in data["skipped"][:50]
        ]
    if data.get("image_ids"):

        names = image_names(request.app.state.db, data["image_ids"])
        kept["images"] = [names.get(i, i) for i in data["image_ids"]]
    return kept

def _refused(exc):
    error = exc.response.json().get("error", {})
    return ApiError(
        exc.response.status_code,
        error.get("code", "apply_failed"),
        error.get("message", "The decision could not be carried out"),
        error.get("details"),
    )

def _made_by_request(request, dataset_id, body):
    """An AI worker's proposal (through its MCP tool): the worker and the message it answers
    come from the headers the server gave its CLI, not from what it wrote."""
    agent = request.headers.get("x-annotation-agent")
    job = request.headers.get("x-annotation-job")
    db = request.app.state.db
    asked = None
    if job:
        found = job_row(db, job)
        asked = found["request_event_id"] if found else None
    return make(db, dataset_id, body, who_of(request), agent=agent, from_event_id=asked)

@router.post("/datasets/{dataset_id}/proposals", status_code=201)
def make_route(request: Request, dataset_id: str, body: ProposalInput):
    return _made_by_request(request, dataset_id, body)

@router.post("/library/proposals", status_code=201)
def make_library_route(request: Request, body: ProposalInput):

    return _made_by_request(request, None, body)

@router.get("/library/proposals")
def list_library_route(request: Request):
    return library_worker_boxes(request.app.state.db)

@router.post("/datasets/{dataset_id}/proposals/preview")
def preview_route(request: Request, dataset_id: str, body: ProposalInput):

    db = request.app.state.db
    kept = _checked(db, dataset_id, body)
    preview, _ = facts(db, dataset_id, body.tool, kept)
    return {"tool": body.tool, "args": kept, "preview": preview, "title": body.title}

@router.post("/datasets/{dataset_id}/decisions", status_code=201)
async def decide_route(
    request: Request, dataset_id: str, body: ProposalInput, chat: int | None = None
):

    if request.headers.get("x-annotation-agent"):
        raise ApiError(403, "agent_scope", "A worker proposes; only a person decides")
    db = request.app.state.db
    who = who_of(request)
    kept = _checked(db, dataset_id, body)
    decision_id = new_id("dec-")
    headers = {**actors.headers_of(who), "X-Annotation-Decision": decision_id}
    try:
        outcome = await _carry_out(
            request, body.tool, _valid_args(body.tool, kept), headers
        )
    except httpx.HTTPStatusError as exc:
        raise _refused(exc) from exc

    agent = worker_at(dataset_id)
    chat_id = chat_of(db, dataset_id, agent, chat)
    decision = {
        **decisions.get_decision(db, decision_id),
        "title": body.title,
        "outcome": outcome,
    }
    from .agent_chat import note_own_decision

    note_own_decision(db, dataset_id, decision, agent, chat_id)
    return decision

@router.get("/datasets/{dataset_id}/proposals")
def list_proposals_route(request: Request, dataset_id: str, agent: str | None = None):
    return list_proposals(request.app.state.db, dataset_id, agent)

@router.get("/proposals/{proposal_id}")
def get_proposal_route(request: Request, proposal_id: str):
    db = request.app.state.db
    return _shown(db, box_row(db, proposal_id))

@router.post("/proposals/{proposal_id}/apply")
async def apply_route(
    request: Request,
    proposal_id: str,
    body: ApplyInput | None = None,
    chat: int | None = None,
):

    if request.headers.get("x-annotation-agent"):
        raise ApiError(403, "agent_scope", "Only a person applies a proposal")
    override = body.args if body else None
    return await apply_box(request, proposal_id, who_of(request), override, chat)

def decline(db, proposal_id, actor, chat_id=None):

    row = box_row(db, proposal_id)
    if row["state"] != "open":
        raise ApiError(409, "proposal_decided", "The proposal is decided already")
    return _decide(db, row, "declined", actor, chat_id=_told_chat(db, row, chat_id))

@router.post("/proposals/{proposal_id}/decline")
def decline_route(request: Request, proposal_id: str, chat: int | None = None):
    if request.headers.get("x-annotation-agent"):
        raise ApiError(403, "agent_scope", "Only a person declines a proposal")
    return decline(request.app.state.db, proposal_id, who_of(request), chat)

@router.post("/proposals/{proposal_id}/seen")
def seen_route(request: Request, proposal_id: str):
    """A person saw a failed or outdated box: it no longer counts as trouble."""
    db = request.app.state.db
    row = box_row(db, proposal_id)
    with db.transaction():
        db.execute(
            "UPDATE proposals SET seen_at=? WHERE id=? AND seen_at IS NULL",
            (now(), row["id"]),
        )
    return _box_out(box_row(db, row["id"]))
