import asyncio
import hashlib
import json
import logging
import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from opencv_flow.flow import feedback, outcome_view, studies
from opencv_flow.flow.store import work_in_turn

from . import library_here
from .agent_chat import (
    LINES_WORDS,
    add,
    changes_since,
    chat_language,
    last_answer,
    line,
    reopen_question,
    repeated_choices,
    worker_lines,
)
from .agents import AGENTS, KEEP_WORDS, NOT_HERE_WORDS, workers
from .codex_execution import selected_execution_settings
from .costs import api_cost
from .datasets import dataset_row, dataset_rows, task_ids
from .drafts import plan_at, plan_facts, plan_of
from .errors import ApiError
from .gallery import gallery
from .handoff import handoff
from .jobs import job_chat, keep_said
from .notes import latest_notes
from .object_types import check_show, show_schema, show_words
from .plan_questions import question_schema, valued
from .progress import progress
from .proposals import boxes_in_talk, list_proposals, made_boxes, retained_ids
from .screen_words import LANGUAGE, words
from .settings import read_settings
from .turn_time import TurnBudget

logger = logging.getLogger("agent_app.agent_answer")

RULES = (
    (Path(__file__).parent / "agent_prompt.yaml")
    .read_text(encoding="utf-8")
    .replace("{words}", words())
    .replace("{show}", show_words())
    .replace("{lines}", LINES_WORDS)
    .replace("{language}", LANGUAGE)
    .replace("{not_here}", NOT_HERE_WORDS)
    .replace("{keep}", KEEP_WORDS)
)
MAX_IMAGES = 200

def shown(db, dataset_id, show):
    """A worker's show for its line, checked and counted; ApiError when
    refused."""
    found = check_show(db, dataset_id, show)

    where = found["where"]
    if found["type"] == "image" and not (
        {"write", "revision"} & where.keys() or where.get("blank")
    ):
        found["where"] = {**found["where"], **plan_at(db, dataset_id)}
    return found

def _nullable(body):
    return {"anyOf": [body, {"type": "null"}]}

def answer_schema(agent):

    worker = AGENTS[agent]
    text = {"type": "string"}
    properties = {
        "kind": {"type": "string", "enum": list(worker.kinds)},
        "message": text,
        "question": _nullable(question_schema()),

        "handoff": _nullable(
            {
                "type": "object",
                "properties": {
                    "agent": {
                        "type": "string",
                        "enum": [k for k in AGENTS if k != agent],
                    },
                    "dataset_id": _nullable(text),
                    "summary": text,

                    "now": {"type": "boolean"},
                },
                "required": ["agent", "dataset_id", "summary", "now"],
                "additionalProperties": False,
            }
        ),

        "boxes": {"type": "array", "items": text},
        "keep": {"type": "array", "items": text},
    }
    if worker.place == "dataset":

        properties["show"] = _nullable(show_schema())

        properties["flow_edited"] = {"type": "boolean"}
        properties["resume_step"] = _nullable(text)
    if "open" in worker.kinds:
        properties["open"] = _nullable(
            {
                "type": "object",
                "properties": {
                    "dataset_id": text,
                    "stage": _nullable(
                        {"type": "string", "enum": list(library_here.STAGES)}
                    ),
                    "image": _nullable(text),
                    "now": {"type": "boolean"},
                },
                "required": ["dataset_id", "stage", "image", "now"],
                "additionalProperties": False,
            }
        )
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }

IMAGE_STATES = {
    "result": "has a result the dataset uses (結果あり)",
    "detected": "has a result with objects (結果あり)",
    "not_detected": "has a result, nothing found (結果あり・物なし)",
    "stale": "has results only of an earlier output form (the labels changed since); for the"
    " plan now it has no result yet",
    "no_result": "no result yet (結果の無い)",
    "failed": "the last result failed (失敗した)",
    "interrupted": "the last result was stopped before it ended (中断; not a failure)",
    "running": "being made now",
    "pending": "waiting",
}

def _objects_held(annotations):
    """Objects per label and how many attribute values are filled, for one image."""
    if not annotations:
        return {}
    labels = {}
    for a in annotations:
        labels[a["label"]] = labels.get(a["label"], 0) + 1
    values = sum(
        1
        for a in annotations
        for v in (a.get("attributes") or {}).values()
        if v not in (None, "")
    )
    return {"objects": labels, "values_read": values}

def dataset_context(db, dataset_id, agent):
    """What the worker's screen shows, and nothing else (need-only context). The chat's lines
    are the answer path's (worker_lines)."""
    current = dataset_row(db, dataset_id)
    found = {
        "dataset_id": dataset_id,
        "task": {
            "title": current["purpose"],
            "collection_id": current["collection_id"],
            "tasks_sharing_images": len(task_ids(db, dataset_id)),
        },

        "dataset": current["name"],

        "number": current["number"],
        "map": progress(db, dataset_id),
        "workers": workers(),
        "changes": changes_since(db, dataset_id, agent),
        "notes": [
            {"by": n["agent"], "text": n["text"]} for n in latest_notes(db, dataset_id)
        ],
    }
    if agent == "steward":
        from opencv_flow.flow.runner import input_layouts

        found["input_arrays"] = input_layouts(db, dataset_id)

    items = gallery(db, dataset_id, "production", plan_of(db, dataset_id))["items"][
        :MAX_IMAGES
    ]
    names = {i["image"]["id"]: i["image"]["name"] for i in items}

    boxes = [
        p for p in list_proposals(db, dataset_id)["proposals"] if p["state"] == "open"
    ]
    return {
        **found,
        "images": [
            {
                "name": i["image"]["name"],
                "state": i["badge"].get("inspect") or i["badge"].get("kind"),

                **_objects_held(i.get("annotations") or []),
            }
            for i in items
        ],

        "image_states": IMAGE_STATES,

        "plan": plan_facts(db, dataset_id),
        "open_boxes": [
            {
                "id": p["id"],
                "title": p["title"],
                "tool": p["tool"],
                "made_by": p["agent"],
                "stage": p["stage"],
                "images": [names.get(i, i) for i in p["args"].get("image_ids") or []],
            }
            for p in boxes
        ],
    }

ANSWER_AGAIN = (
    "The server could not use these parts of your answer: {problems}. Give the same answer"
    " again (make no box and write nothing again) with those parts mended as said, or left"
    " out."
)

NAMED = re.compile(r"#(\d+)\s*[「『]([^」』]+)[」』]")

def _words(said):
    """Every text of an answer the person reads: its message, its question and options, what
    it hands over."""
    question = said.get("question") or {}
    return [
        said.get("message") or "",
        question.get("text") or "",
        *(o.get("label") or "" for o in question.get("options") or []),
        (said.get("handoff") or {}).get("summary") or "",
    ]

def misnamed(db, said):

    names = {r["number"]: r["name"] for r in dataset_rows(db)}
    found = {}
    for text in _words(said):
        for number, name in NAMED.findall(text):
            right = names.get(int(number))
            if right is not None and name != right:
                found[(int(number), name)] = right
    return [{"number": n, "said": s, "name": right} for (n, s), right in found.items()]

def usable(db, place, agent, said, job=None):

    worker = AGENTS[agent]
    kind = said.get("kind")
    ready, problems = {}, []

    def cannot(part, why, **more):
        problems.append({"part": part, **more, "why": why})

    if worker.place == "dataset" and said.get("show"):
        try:
            ready["show"] = shown(db, place, said["show"])
        except ApiError as exc:
            cannot(
                "show",
                f"{exc.message} {json.dumps(exc.details, ensure_ascii=False)}".strip(),
            )
    for part in ("question", "handoff", "open"):
        if said.get(part) and kind != part:
            cannot(
                part, f"given with kind={kind}: give kind={part} for it, or {part} null"
            )
        elif kind == part and not said.get(part):
            cannot(part, f"kind={part} needs {part}")
    known = {r["id"] for r in dataset_rows(db)}
    if kind == "question" and said.get("question"):
        ready["question"], dropped = valued(db, place, said["question"])
        for d in dropped:
            cannot("option", d["reason"], label=d["label"])
    elif kind == "handoff" and said.get("handoff"):
        offer = said["handoff"]
        to = AGENTS.get(offer.get("agent"))
        if to is None or to.key == agent:
            cannot(
                "handoff",
                "hand it to another worker: agents are "
                + ", ".join(k for k in AGENTS if k != agent),
            )
        elif to.place == "dataset" and offer.get("dataset_id") not in known:
            cannot("handoff", "dataset_id is not a dataset of the library")
        else:
            ready["handoff"] = offer
    elif kind == "open" and said.get("open"):
        try:
            ready["open"] = library_here.where_to(db, said["open"], known)
        except (ValueError, ApiError) as exc:
            cannot("open", exc.message if isinstance(exc, ApiError) else str(exc))

    if job is not None:
        boxes = made_boxes(db, job, agent)
        for box in boxes:

            again = any(
                b["tool"] == box["tool"]
                and b["state"] == "open"
                and b["created_at"] > box["created_at"]
                for b in boxes
            )
            cause = json.loads(box["outcome_json"] or "{}").get("cause") or {}
            if box["state"] == "withdrawn" and not again:
                cannot(
                    "box",
                    f"your decision 「{box['title']}」 was withdrawn ({json.dumps(cause)}):"
                    " make it again of what is now, after your writes of the plan",
                    title=box["title"],
                )

    for wrong in misnamed(db, said):
        cannot(
            "name",
            f"#{wrong['number']} is 「{wrong['name']}」, not 「{wrong['said']}」",
            **wrong,
        )
    return ready, problems

def added(first, second):

    if not first or not second:
        return second or first
    return {
        k: added(first.get(k), v)
        if isinstance(v, dict)
        else first.get(k, 0) + v
        if isinstance(v, (int, float)) and isinstance(first.get(k, 0), (int, float))
        else v
        for k, v in second.items()
    }

def _costs(settings, usage, began, tools=()):
    return {
        "model": settings and settings.get("model"),
        "elapsed_ms": (time.monotonic() - began) * 1000,
        "cost": api_cost(usage, settings, reason=None if usage else "No usage")
        if settings
        else None,
        "tools": list(tools),
    }

def call_name(item):

    kind = (item.get("arguments") or {}).get("type")
    tool = item.get("tool")
    return f"{tool}:{kind}" if isinstance(kind, str) and kind else tool

def tool_recorder(tools, began, doing=None):

    started, going = {}, {}

    async def note_event(event):
        item = event.get("item", {})
        if item.get("type") != "mcp_tool_call":
            return
        now = (time.monotonic() - began) * 1000
        if event.get("type") == "item.started":
            started[item.get("id")] = now
            going[item.get("id")] = {
                "tool": call_name(item),
                "args": item.get("arguments") or {},
            }
        elif event.get("type") == "item.completed":
            at = started.pop(item.get("id"), None)
            going.pop(item.get("id"), None)
            tools.append(
                {
                    "tool": call_name(item),
                    "ok": item.get("status") == "completed",
                    "at": None if at is None else round(at),
                    "ms": None if at is None else round(now - at),
                }
            )
        else:
            return
        if doing is not None:
            doing({"going": list(going.values()), "done": [t["tool"] for t in tools]})

    return note_event

async def worker_settings(db):

    chosen = read_settings(db)
    try:
        selected = await asyncio.to_thread(
            selected_execution_settings, chosen["agent_model"], chosen["agent_effort"]
        )
    except ApiError as error:
        if error.code != "invalid_model":
            raise

        raise ApiError(
            422,
            "agent_model_unavailable",
            "The workers' model in the settings is not usable here; choose another",
            {"model": chosen["agent_model"]},
        ) from error
    return {**selected, **chosen}

@dataclass(frozen=True)
class Role:

    rules: str
    found: Callable

    @property
    def sha(self):
        return hashlib.sha256(self.rules.encode()).hexdigest()

def _steward_found(db, place, agent, looking):
    found = dataset_context(db, place, agent)
    if looking:
        found["looking_at"] = looking
    return found

def _reception_found(db, place, agent, looking):
    return library_here.library_context(db, looking)

ROLES = {
    "steward": Role(RULES, _steward_found),
    "reception": Role(library_here.RULES, _reception_found),
}
assert set(ROLES) == set(AGENTS), "Every worker has its role's data"

class Answers:

    def __init__(self, db, jobs):
        self.db = db
        self.jobs = jobs

    async def heavy(self, job):
        db, place, agent = self.db, job["dataset_id"], job["agent"]
        if place:
            dataset_row(db, place)
        began = time.monotonic()
        tools, settings, usage = [], None, None
        record = tool_recorder(
            tools, began, lambda doing: self.jobs.now_doing(job["id"], doing)
        )
        asked = line(db, job["request_event_id"])
        looking = json.loads(asked["data_json"] or "{}").get("looking_at") or {}
        try:
            focus = dict(looking.get("flow") or {})
            if place and agent == "steward":

                base = feedback.edit_base(db, place)
                focus["edit_base"] = base
                if looking.get("flow"):
                    focus["historical"] = base != {
                        k: focus.get(k) for k in ("write", "revision")
                    }
                    looking["flow"] = focus
            settings = await worker_settings(db)
            budget = TurnBudget(settings["turn_timeout_seconds"], began)
            self.jobs.budgets[job["id"]] = budget
            session = self._session(place, agent, settings["model"], asked["chat_id"])
            try:
                said, usage, evidence = await self._turn(
                    job, asked["text"], looking, settings, session, record
                )
            except (RuntimeError, ValueError) as exc:
                if session is None:
                    raise
                logger.warning("A worker could not resume its session: %s", exc)
                said, usage, evidence = await self._turn(
                    job, asked["text"], looking, settings, None, record
                )
            ready, problems = usable(db, place, agent, said, job)
            if said.get("flow_edited"):
                focus["correct"] = True

            def verify():
                if place and focus.get("edit_base"):
                    return feedback.evidence(
                        db, place, job["id"], focus, image=looking.get("image_id")
                    )
                return None

            change = verify()
            needs_fix = (
                change
                and focus.get("correct")
                and feedback.requires_review(change)
                and said.get("kind") == "answer"
            )
            turns = [{"said": said, "problems": problems}]

            if (problems or needs_fix) and budget.status()["phase"] == "work":

                said, again, evidence = await self._turn(
                    job,
                    feedback.retry_message(change)
                    if needs_fix
                    else ANSWER_AGAIN.format(
                        problems=json.dumps(problems, ensure_ascii=False)
                    ),
                    looking,
                    settings,
                    (evidence or {}).get("session_id"),
                    record,
                    again=True,
                )
                usage = added(usage, again)
                ready, problems = usable(db, place, agent, said, job)
                turns.append({"said": said, "problems": problems})
                change = verify()
            step = said.get("resume_step")
            if (
                agent == "steward"
                and said.get("kind") == "answer"
                and isinstance(step, str)
                and step.strip()
                and budget.status()["phase"] != "work"
            ):
                ready["resume_step"] = step.strip()
            if change and (
                change["status"] != "no_write" or said.get("kind") != "question"
            ):
                ready["flow_change"] = {
                    **change,
                    "dataset": place,
                    "image": looking.get("image_id"),
                }
                ready["flow_change"]["outcome"] = outcome_view.after_edit(
                    db, place, ready["flow_change"], focus
                )

            keep_said(db, job["id"], turns)
            extra = {
                "job_id": job["id"],
                "session_id": (evidence or {}).get("session_id"),
                "prompt_sha": ROLES[agent].sha,
                **_costs(settings, usage, began, tools),
            }
            self._record(job, said, ready, problems, extra)
        except asyncio.CancelledError:
            if self.jobs.closing:

                self.cut_off(job)
                raise

            reopen_question(db, job["request_event_id"])
            add(
                db,
                place,
                agent,
                "note",
                "answer_cancelled",
                job_id=job["id"],
                data={"note": "answer_cancelled", **self._flow_progress(job)},
                **_costs(settings, usage, began, tools),
            )
            raise
        except Exception as exc:
            logger.exception("A worker's answer failed")

            data = {"code": exc.code} if isinstance(exc, ApiError) else {}
            if isinstance(exc, TimeoutError) and "time limit" in str(exc):

                data = {"code": "turn_timeout"}
            data |= self._work_before(job) | self._flow_progress(job)
            add(
                db,
                place,
                agent,
                "failed",
                str(exc) or type(exc).__name__,
                job_id=job["id"],
                data=data or None,
                **_costs(settings, getattr(exc, "usage", usage), began, tools),
            )

            raise
        finally:
            self.jobs.budgets.pop(job["id"], None)
            self.jobs.now_doing(job["id"], None)

    def _flow_progress(self, job):
        """Store the same factual stage on completed, cancelled and failed turns."""
        if job["dataset_id"] and job["agent"] == "steward" and job["id"]:
            try:
                if status := studies.turn_status(self.db, job["dataset_id"], job["id"]):
                    return {"flow_progress": status}
            except Exception:
                logger.exception("Flow progress unavailable for this answer")
        return {}

    def _turn_record(self, job):
        """The show of the record the turn's last run on every image wrote; None."""
        if AGENTS[job["agent"]].place != "dataset":
            return None
        try:
            done = work_in_turn(self.db, job["dataset_id"], job["id"])
            if not done or not done["record"]:
                return None
            return shown(
                self.db, job["dataset_id"], {"type": "run", "id": done["record"]}
            )
        except Exception:
            logger.exception("The turn's record could not be read")
            return None

    def _work_before(self, job):

        try:
            done = work_in_turn(self.db, job["dataset_id"], job["id"])
            if not done:
                return {}
            out = {"done": done}
            if done["record"]:
                out["show"] = shown(
                    self.db, job["dataset_id"], {"type": "run", "id": done["record"]}
                )
            return out
        except Exception:
            logger.exception("What the failed turn did could not be read")
            return {}

    def cut_off(self, job):

        reopen_question(self.db, job["request_event_id"])
        add(
            self.db,
            job["dataset_id"],
            job["agent"],
            "failed",
            "The app stopped while answering; ask again.",
            job_id=job["id"],
            data={
                "code": "app_stopped",
                **self._work_before(job),
                **self._flow_progress(job),
            },
        )

    def _record(self, job, said, ready, problems, extra):

        db, place, agent = self.db, job["dataset_id"], job["agent"]

        fresh = [b for b in made_boxes(db, job, agent) if b["state"] == "open"]
        made = [b["id"] for b in fresh]
        kept = []
        if fresh and "question" not in ready:
            kept = [
                key
                for key in retained_ids(db, fresh[0]["chat_id"], said.get("keep") or [])
                if key not in made
            ]
        decisions = [*kept, *made]
        waiting = {r["id"] for r in boxes_in_talk(db, place, agent)}
        pointed = [
            key
            for key in said.get("boxes") or []
            if isinstance(key, str) and key in waiting and key not in decisions
        ]
        if pointed and not made and "question" not in ready:
            decisions = repeated_choices(db, job_chat(db, job), pointed)
        data = {
            **({"show": ready["show"]} if "show" in ready else {}),
            **({"flow_change": ready["flow_change"]} if "flow_change" in ready else {}),
            "proposal_ids": list(dict.fromkeys([*decisions, *pointed])),
            **({"decision_ids": decisions} if decisions or pointed else {}),
        }
        extra = {**extra, "proposes": made, "keep": kept}
        data |= self._flow_progress(job)
        if "resume_step" in ready:
            data["resume_step"] = ready["resume_step"]
            for key, value in self._work_before(job).items():
                data.setdefault(key, value)
        if "show" not in ready and not made and not pointed:

            last = self._turn_record(job)
            if last:
                data["show"] = last
        message = (said.get("message") or "").strip()
        if "question" in ready:

            if message and message != said["question"]["text"].strip():
                add(db, place, agent, "ai", message, job_id=extra.get("job_id"))
            add(
                db,
                place,
                agent,
                "question",
                said["question"]["text"],
                data={**ready["question"], **data},
                **extra,
            )
        elif "handoff" in ready:
            line = add(
                db,
                place,
                agent,
                "handoff_offer",
                said["message"],
                data={**ready["handoff"], **data},
                **extra,
            )

            if ready["handoff"].get("now"):
                handoff(self.jobs, line)
        elif "open" in ready:
            add(
                db,
                place,
                agent,
                "open",
                said["message"],
                data={**ready["open"], **data},
                **extra,
            )
        else:
            add(db, place, agent, "ai", said["message"], data=data, **extra)

        unused = [p for p in problems if p["part"] != "name"]
        names = [p for p in problems if p["part"] == "name"]
        for note, parts in (("answer_unused", unused), ("answer_names", names)):
            if parts:
                add(
                    db,
                    place,
                    agent,
                    "note",
                    note,
                    data={"note": note, "parts": parts},
                    job_id=extra.get("job_id"),
                )

    def _session(self, place, agent, model, chat_id=None):

        row = last_answer(self.db, place, agent, chat_id)
        if row and row["model"] == model and row["prompt_sha"] == ROLES[agent].sha:
            return row["session_id"]
        return None

    async def _turn(self, job, text, looking, settings, session, record, again=False):

        db, place, agent = self.db, job["dataset_id"], job["agent"]
        asked = line(db, job["request_event_id"])
        role = ROLES[agent]
        found = role.found(db, place, agent, looking)
        lines = worker_lines(db, job["request_event_id"], agent)
        found |= {"request": lines["request"]} if again else lines

        found["now"] = datetime.now().astimezone().isoformat(timespec="minutes")
        budget = self.jobs.budgets[job["id"]]
        found["turn_time"] = budget.status()
        if not found["turn_time"]["remaining_seconds"]:
            raise budget.timeout()
        language = chat_language(db, asked["chat_id"])
        talk = self.jobs.talk(job)
        return await self.jobs.residents.turn(
            talk,
            settings=settings,
            budget=budget,
            schema=answer_schema(agent),
            tools=AGENTS[agent].tools,
            headers={
                "X-Actor": "ai",
                "X-Annotation-Agent": agent,
                "X-Annotation-Dataset": job["bound_dataset_id"] or "",
                "X-Annotation-Chat": str(talk[2]),
            },
            rules=role.rules.replace("{agent}", agent),
            context={**found, "language": language} if language else found,
            message=text,
            session=session,
            record=record,
        )
