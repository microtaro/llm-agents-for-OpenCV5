import json
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Request
from opencv_flow.flow import display_choices, feedback, outcome_view, store
from pydantic import Field, StringConstraints

from . import actors
from .agents import AGENTS, AgentName, worker_of
from .datasets import check_in_dataset, dataset_row
from .db import encoded, now
from .errors import ApiError, Model, invalid, not_found
from .jobs import active_jobs, job_chat, job_row, run_job
from .run_queries import SUCCESS, is_trial, record_results, result_counts, run_row
from .screen_words import LANGUAGES, language_of

router = APIRouter(prefix="/v1")

def chat_language(db, chat_id):
    """The language a chat is answered in: the screen's of the latest line in it that says one
    (a person's; a turn the server starts, after a run, goes on in it). None when none says."""
    row = db.one(
        "SELECT json_extract(data_json,'$.lang') FROM agent_events WHERE chat_id=?"
        " AND json_extract(data_json,'$.lang') IS NOT NULL ORDER BY id DESC LIMIT 1",
        (chat_id,),
    )
    return LANGUAGES.get(row[0]) if row else None

class Showing(Model):
    """The set of a type shown on the right (types design 3.4: what the person filtered there
    goes with the words)."""

    type: Annotated[str, StringConstraints(max_length=20)]
    where: Annotated[dict[str, Any], Field(default_factory=dict, max_length=12)]
    title: Annotated[str, StringConstraints(max_length=200)] = ""

class Pointed(Model):

    xywh: Annotated[
        list[Annotated[int, Field(ge=0, le=100000)]], Field(min_length=4, max_length=4)
    ]

class LookingAt(Model):
    """What the person was looking at when they wrote (sent with the words, so "this box"
    and "this image" are understood; agent app design 4.2)."""

    flow: feedback.FlowFocus | None = None

    view: Literal["gallery", "flow", "report", "history", "output"] | None = None
    flow_labels: list[Annotated[str, Field(max_length=1024)]] | None = Field(
        None, max_length=200
    )
    dataset_id: Annotated[str, StringConstraints(max_length=100)] | None = None
    stage: Literal["instruction", "production"] | None = None

    screen: Literal["annotate", "use"] | None = None
    step: Annotated[str, StringConstraints(max_length=40)] | None = None
    image_id: Annotated[str, StringConstraints(max_length=100)] | None = None
    image_name: Annotated[str, StringConstraints(max_length=300)] | None = None

    previous_image: Annotated[str, StringConstraints(max_length=300)] | None = None
    next_image: Annotated[str, StringConstraints(max_length=300)] | None = None

    came_from: AgentName | None = None
    picked: (
        Annotated[
            list[Annotated[str, StringConstraints(max_length=300)]],
            Field(max_length=500),
        ]
        | None
    ) = None

    showing: Showing | None = None

    record_id: Annotated[str, StringConstraints(max_length=100)] | None = None
    record_number: Annotated[int, Field(ge=1)] | None = None
    write: Annotated[int, Field(ge=1)] | None = None
    revision: Annotated[int, Field(ge=1)] | None = None

    pointed: Annotated[list[Pointed], Field(max_length=20)] | None = None
    picture: Annotated[str, StringConstraints(max_length=100)] | None = None

def with_pointed_view(db, looking):

    from .images import image_info
    from .shapes import ViewRequest
    from .views import create_view

    image = image_info(db, looking["image_id"])
    width, height = image["width"], image["height"]
    side = max(64, min(2048, max(width, height)))
    _, frame = create_view(
        db, looking["image_id"], ViewRequest(overlay=False, max_side=side)
    )
    sx, sy = frame["scale_xy"]
    pointed = []
    for box in looking["pointed"]:
        x, y, w, h = box["xywh"]
        x, y = min(x, width - 1), min(y, height - 1)
        w, h = max(1, min(w, width - x)), max(1, min(h, height - y))
        in_view = [
            round(x * sx),
            round(y * sy),
            max(1, round(w * sx)),
            max(1, round(h * sy)),
        ]
        pointed.append({"xywh": [x, y, w, h], "in_view": in_view})
    return {**looking, "pointed": pointed, "pointed_view_id": frame["view_id"]}

class MessageInput(Model):
    text: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)
    ]
    looking_at: LookingAt | None = None

    chat_id: int | None = None

def place_of(request: Request):

    dataset_id = request.path_params.get("dataset_id")
    if dataset_id:
        dataset_row(request.app.state.db, dataset_id)
    return dataset_id

def new_chat(db, dataset_id, agent):
    with db.transaction():
        db.execute(
            "INSERT INTO agent_chats(dataset_id, agent, created_at, updated_at)"
            " VALUES(?,?,?,?)",
            (dataset_id, agent, now(), now()),
        )
        return db.one("SELECT last_insert_rowid()")[0]

def current_chat(db, dataset_id, agent):
    """The worker's latest chat not deleted (a new one when it has none)."""
    row = db.one(
        "SELECT id FROM agent_chats WHERE dataset_id IS ? AND agent=?"
        " AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT 1",
        (dataset_id, agent),
    )
    return row["id"] if row else new_chat(db, dataset_id, agent)

def chat_of(db, dataset_id, agent, chat_id):
    """The chat asked for, if it is the worker's; else its latest."""
    if chat_id and db.one(
        "SELECT 1 FROM agent_chats WHERE id=? AND dataset_id IS ? AND agent=?"
        " AND deleted_at IS NULL",
        (chat_id, dataset_id, agent),
    ):
        return chat_id
    return current_chat(db, dataset_id, agent)

ANSWERED = ("ai", "question", "handoff_offer", "open")

WAITING = ("question", "failed")

def line(db, event_id):
    """A line of a talk as stored, None when there is none: the one place a line is read by its
    id (fact inventory 8)."""
    return (
        db.one("SELECT * FROM agent_events WHERE id=?", (event_id,))
        if event_id
        else None
    )

def line_at(db, event_id, dataset_id, agent):
    """The line, when it is that worker's at that place (a dataset, the library: None); else
    None."""
    row = line(db, event_id)
    if row is None or row["dataset_id"] != dataset_id or row["agent"] != agent:
        return None
    return row

def event_chat(db, event_id):
    row = line(db, event_id)
    return row["chat_id"] if row else None

def close_event(db, event_id, data=None):
    """A line closed now (a question answered, set aside or stale; an offer handed over), its
    data rewritten when given; whether it was open."""
    with db.transaction():
        db.execute(
            "UPDATE agent_events SET closed_at=?, data_json=coalesce(?, data_json)"
            " WHERE id=? AND closed_at IS NULL",
            (now(), encoded(data) if data is not None else None, event_id),
        )
        return db.one("SELECT changes()")[0] > 0

def renote(db, event_id, data):
    """A note said again as now, with what it says now (one line while nothing else is said)."""
    db.execute(
        "UPDATE agent_events SET data_json=?, created_at=? WHERE id=?",
        (encoded(data), now(), event_id),
    )

def unsay(db, event_id):
    """A note taken back: what it said is no more (nothing changed after all)."""
    db.execute("DELETE FROM agent_events WHERE id=?", (event_id,))

def job_last_line(db, job_id):
    """The actual reply, even if a note on unused fields follows it."""
    return db.one(
        "SELECT kind, json_extract(data_json, '$.resume_step') AS resume_step "
        "FROM agent_events WHERE job_id=? ORDER BY (kind='note'), id DESC LIMIT 1",
        (job_id,),
    )

def last_line(db, chat_id):
    """A chat's newest line, None for a chat of none."""
    return db.one(
        "SELECT * FROM agent_events WHERE chat_id=? ORDER BY id DESC LIMIT 1",
        (chat_id,),
    )

def repeated_choices(db, chat, mentioned):
    if not chat or not mentioned:
        return []
    row = db.one(
        "SELECT kind,closed_at,data_json FROM agent_events WHERE chat_id=? "
        "AND (kind='question' OR json_array_length(data_json,'$.decision_ids')>0) "
        "ORDER BY id DESC LIMIT 1",
        (chat,),
    )
    if not row or (row["kind"] == "question" and not row["closed_at"]):
        return []
    ids = json.loads(row["data_json"] or "{}").get("decision_ids", [])
    return ids if set(mentioned).intersection(ids) else []
def superseded(db, question):
    newer = db.execute(
        """SELECT kind, data_json FROM agent_events WHERE chat_id=? AND id>?
           AND (kind='question' OR json_array_length(data_json,'$.decision_ids')>0
                OR json_array_length(data_json,'$.proposal_ids')>0)""",
        (question["chat_id"], question["id"]),
    )
    if any(row["kind"] == "question" for row in newer):
        return True
    def ids(row):
        data = json.loads(row["data_json"] or "{}")
        return data.get("decision_ids", data.get("proposal_ids")) or []
    offered = {key for row in newer for key in ids(row)}
    if not offered:
        return False
    earlier = db.execute(
        """SELECT data_json FROM agent_events WHERE chat_id=? AND id<=?
           AND (json_array_length(data_json,'$.decision_ids')>0
                OR json_array_length(data_json,'$.proposal_ids')>0)""",
        (question["chat_id"], question["id"]),
    )
    return bool(offered.difference(key for row in earlier for key in ids(row)))
def waiting_lines(db, dataset_id):
    """The lines of a place (a dataset, the library: None) waiting for the person (WAITING),
    the oldest first."""
    rows = db.execute(
        "SELECT * FROM agent_events e WHERE dataset_id IS ? AND closed_at IS NULL"
        f" AND kind IN ({','.join('?' * len(WAITING))})"
        " AND NOT EXISTS (SELECT 1 FROM agent_chats c WHERE c.id=e.chat_id"
        " AND c.deleted_at IS NOT NULL) ORDER BY id",
        (dataset_id, *WAITING),
    )

    return [row for row in rows if row["kind"] != "question" or not superseded(db, row)]
def question_lines(db, dataset_id):
    """Every question of a place, answered or not, the oldest first."""
    return db.execute(
        "SELECT * FROM agent_events WHERE dataset_id IS ? AND kind='question' ORDER BY id",
        (dataset_id,),
    )

def last_lines(db, dataset_id):
    """Each worker's newest line at a place not the person's own: agent -> the line."""
    return {
        r["agent"]: r
        for r in db.execute(
            "SELECT * FROM agent_events e WHERE e.dataset_id IS ? AND e.id = (SELECT"
            " max(id) FROM agent_events x WHERE x.dataset_id IS e.dataset_id"
            " AND x.agent=e.agent AND x.kind != 'human')",
            (dataset_id,),
        )
    }

def last_answer(db, dataset_id, agent, chat_id):
    """The worker's newest answer in a chat that went on in a CLI session (its model, session and
    rules), None before one."""
    return db.one(
        "SELECT * FROM agent_events WHERE dataset_id IS ? AND agent=?"
        f" AND kind IN ({','.join('?' * len(ANSWERED))})"
        " AND session_id IS NOT NULL AND chat_id IS ? ORDER BY id DESC LIMIT 1",
        (dataset_id, agent, *ANSWERED, chat_id),
    )

def asked_between(db, chat_id, after, until):
    """The person's lines of a chat after one line up to another."""
    return db.execute(
        "SELECT * FROM agent_events WHERE chat_id=? AND kind='human' AND id > ?"
        " AND id <= ? ORDER BY id",
        (chat_id, after, until),
    )

def chat_row(db, chat_id):
    """A chat as stored (its place, worker, whether it was deleted), None when there is none."""
    return (
        db.one("SELECT * FROM agent_chats WHERE id=?", (chat_id,)) if chat_id else None
    )

def add(
    db,
    dataset_id,
    agent,
    kind,
    text,
    by_actor=None,
    chat_id=None,
    proposes=(),
    keep=(),
    **extra,
):

    with db.transaction():
        given = chat_id or (
            extra.get("job_id") and job_chat(db, job_row(db, extra["job_id"]))
        )
        chat = chat_row(db, given)
        if chat:
            dataset_id, agent = chat["dataset_id"], chat["agent"]
        chat_id = given if chat and not chat["deleted_at"] else None
        chat_id = chat_id or current_chat(db, dataset_id, agent)
        if by_actor is None:
            by_actor = (
                actors.SERVER if kind in ("note", "failed") else actors.agent(agent)
            )
        db.execute("UPDATE agent_chats SET updated_at=? WHERE id=?", (now(), chat_id))
        db.execute(
            "INSERT INTO agent_events(dataset_id,agent,kind,text,by_actor,created_at,"
            "model,elapsed_ms,cost_json,tools_json,session_id,prompt_sha,job_id,data_json,"
            "chat_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                dataset_id,
                agent,
                kind,
                text,
                by_actor,
                now(),
                extra.get("model"),
                extra.get("elapsed_ms"),
                encoded(extra["cost"]) if extra.get("cost") else None,
                encoded(extra.get("tools") or []),
                extra.get("session_id"),
                extra.get("prompt_sha"),
                extra.get("job_id"),
                encoded(extra["data"]) if extra.get("data") else None,
                chat_id,
            ),
        )
        event_id = db.one("SELECT last_insert_rowid()")[0]
        if proposes or kind == "question":
            retained = set(proposes)
            if proposes and kind != "question":
                retained.update(keep)
            moved_on(db, chat_id, event_id, retained)
        return event_id
def moved_on(db, chat_id, event_id, keep):
    from .proposals import withdraw_passed
    close_questions(db, chat_id, but=event_id)
    withdraw_passed(db, chat_id, keep)

def event_out(row):
    return {
        "id": row["id"],
        "agent": row["agent"],
        "kind": row["kind"],
        "text": row["text"],
        "by": row["by_actor"],
        "created_at": row["created_at"],
        "model": row["model"],
        "elapsed_ms": row["elapsed_ms"],
        "cost": json.loads(row["cost_json"]) if row["cost_json"] else None,
        "tools": json.loads(row["tools_json"]) if row["tools_json"] else [],
        "job_id": row["job_id"],
        "data": json.loads(row["data_json"]) if row["data_json"] else None,
        "closed_at": row["closed_at"],
        "chat_id": row["chat_id"],
    }

def requests_through(db, anchor):
    """The person's messages in this chat through one plan's request, oldest first.
    Answering a question can write the draft just before the reply is recorded.
    """
    chat = chat_row(db, anchor["chat_id"])
    if not chat or chat["deleted_at"] or chat["dataset_id"] != anchor["dataset_id"]:
        return []
    return db.execute(
        "SELECT id,text,data_json FROM agent_events WHERE dataset_id=? AND chat_id=?"
        " AND kind='human' AND by_actor=? AND (id<=? OR json_extract(data_json, '$.answer_to')=?)"
        " ORDER BY id",
        (anchor["dataset_id"], chat["id"], actors.PERSON, anchor["id"], anchor["id"]),
    )

def pending_groups(db, boxes):
    waiting = {r["id"]: r["chat_id"] for r in boxes if r["chat_id"] is not None}
    if not waiting:
        return {}
    chats = set(waiting.values())
    groups = {}
    for row in db.execute(
        """SELECT id, coalesce(json_extract(data_json,'$.decision_ids'),
                              json_extract(data_json,'$.proposal_ids')) AS ids
           FROM agent_events
           WHERE chat_id IN (SELECT value FROM json_each(?)) AND json_array_length(ids)>0
           ORDER BY id""",
        (encoded(sorted(chats)),),
    ):
        ids = json.loads(row["ids"])
        if waiting.keys() & set(ids):
            groups[row["id"]] = ids
    return groups
def conversation(db, dataset_id, agent, limit=100, chat_id=None):
    """A chat's lines, oldest first (the worker's latest chat when none is given)."""
    chat_id = chat_id or current_chat(db, dataset_id, agent)
    recent = list(
        db.execute(
            "SELECT * FROM agent_events WHERE dataset_id IS ? AND agent=? AND chat_id=?"
            " ORDER BY id DESC LIMIT ?",
            (dataset_id, agent, chat_id, limit),
        )
    )
    if len(recent) < limit or not recent:
        return recent[::-1]
    from .proposals import pending_in_chat
    groups = pending_groups(db, pending_in_chat(db, chat_id))
    older = db.execute(
        """SELECT * FROM agent_events WHERE dataset_id IS ? AND agent=? AND chat_id=?
           AND id<? AND ((closed_at IS NULL AND kind IN ('question','failed'))
                         OR id IN (SELECT value FROM json_each(?))) ORDER BY id""",
        (dataset_id, agent, chat_id, recent[-1]["id"], encoded(list(groups))),
    )
    return [*older, *reversed(recent)]

EARLIER = 8

LINES_WORDS = (
    "context.earlier (a conversation starting) or context.since (going on: the lines after"
    " your last answer) are the chat's lines as the person sees them, oldest first: by is who"
    " said it (person, you, server, or another worker), a question has its options and the"
    " one chosen, a note is what the server told (its kind). context.request.by is who wrote"
    " the message: another worker handed it to you (its words are that worker's summary);"
    " handed_from is the chat it came from, where the person's own words (by person) are what"
    " they asked, and what that worker added is its own idea, not the person's."
)

def _line(row, agent):

    data = json.loads(row["data_json"] or "{}")
    line = {
        "by": actors.as_read_by(row["by_actor"], agent),
        "kind": row["kind"],
        "text": row["text"],
    }
    if row["kind"] == "question":
        options = data.get("options") or []
        line["options"] = [o["label"] for o in options]
        chosen = (data.get("answered") or {}).get("option")
        if chosen is not None and chosen < len(options):
            line["chosen"] = options[chosen]["label"]
    elif row["kind"] == "handoff_offer":
        line |= {"to": data.get("agent"), "summary": data.get("summary")}
    elif row["kind"] == "open":
        line |= {"dataset_id": data.get("dataset_id"), "stage": data.get("stage")}
    elif row["kind"] == "note":
        line["text"] = data.get("note") or row["text"]
        if data.get("title"):
            line["title"] = data["title"]
    return line

def worker_lines(db, request_id, agent):

    row = line(db, request_id)
    before = list(
        reversed(
            db.execute(
                "SELECT * FROM agent_events WHERE chat_id=? AND id<? ORDER BY id DESC"
                " LIMIT ?",
                (row["chat_id"], request_id, EARLIER),
            )
        )
    )
    mine = actors.agent(agent)
    last = max((i for i, r in enumerate(before) if r["by_actor"] == mine), default=None)
    since = before[last + 1 :] if last is not None else before
    request = {"by": actors.as_read_by(row["by_actor"], agent)}
    origin = json.loads(row["data_json"] or "{}").get("from_event_id")
    offer = line(db, origin)
    if offer:
        request["handed_from"] = [
            _line(r, agent)
            for r in reversed(
                db.execute(
                    "SELECT * FROM agent_events WHERE chat_id=? AND id<=? ORDER BY id DESC"
                    " LIMIT ?",
                    (offer["chat_id"], origin, EARLIER),
                )
            )
        ]
    return {
        "earlier": [_line(r, agent) for r in before],
        "since": [_line(r, agent) for r in since],
        "request": request,
    }

def chats(db, dataset_id, agent):
    """The worker's chats, the latest first: when, how many lines, its first words."""
    unanswered = {
        r["chat_id"] for r in waiting_lines(db, dataset_id) if r["kind"] == "question"
    }
    return [
        {
            "id": r["id"],
            "created_at": r["created_at"],
            "updated_at": r["updated_at"],
            "lines": r["lines"],
            "title": r["title"],
            "has_question": r["id"] in unanswered,
        }
        for r in db.execute(
            "SELECT c.id, c.created_at, c.updated_at, (SELECT count(*) FROM agent_events e"
            " WHERE e.chat_id=c.id) AS lines, (SELECT text FROM agent_events e WHERE"
            " e.chat_id=c.id AND e.kind='human' ORDER BY e.id LIMIT 1) AS title"
            " FROM agent_chats c WHERE c.dataset_id IS ? AND c.agent=?"
            " AND c.deleted_at IS NULL ORDER BY c.updated_at DESC, c.id DESC",
            (dataset_id, agent),
        )
    ]

def has_values(data):
    """Whether a question's options carry values (a plan, a place to start again from, a word
    for a label; definitions 26.4, 33.3): its words alone do not answer it."""
    return any(
        o.get("plan") or o.get("start") or o.get("alias")
        for o in (data or {}).get("options") or []
        if isinstance(o, dict)
    )

def close_questions(db, chat_id, only_plain=False, but=None):
    """The chat's open questions closed: by a newer question (it replaces them), or, only_plain,
    by the person's words (they answer a question of words; one with values stays open until
    it is answered, replaced or its plan changes). The ids closed, oldest first."""
    closed = []
    with db.transaction():
        for row in db.execute(
            "SELECT id, data_json FROM agent_events WHERE chat_id=? AND kind='question'"
            " AND closed_at IS NULL AND id IS NOT ? ORDER BY id",
            (chat_id, but),
        ):
            if not (only_plain and has_values(json.loads(row["data_json"] or "{}"))):
                close_event(db, row["id"])
                closed.append(row["id"])
    return closed

def reopened(data):

    chosen = data.get("answered")
    if data.get("stale") or (
        chosen
        and any(
            (data.get("options") or [])[chosen["option"]].get(k)
            for k in ("plan", "start", "alias")
        )
    ):
        return None
    return {k: v for k, v in data.items() if k != "answered"}

def reopen_question(db, line_id):
    """The question the stopped answer's line answered, open again to be answered with one
    press (reopened says when)."""
    said = line(db, line_id)
    answered = json.loads((said and said["data_json"]) or "{}").get("answer_to")
    row = line(db, answered)
    row = row if row and row["kind"] == "question" else None
    data = row and reopened(json.loads(row["data_json"] or "{}"))

    if not row or data is None or superseded(db, row):
        return
    with db.transaction():
        db.execute(
            "UPDATE agent_events SET data_json=?, closed_at=NULL WHERE id=?",
            (encoded(data), answered),
        )

def ask(jobs, dataset_id, agent, text, by_actor, data=None, chat_id=None, lang=None):

    db = jobs.db
    if lang:
        data = {**(data or {}), "lang": lang}
    if dataset_id:
        dataset_row(db, dataset_id)
    worker_of(agent, dataset_id)
    chat_id = chat_of(db, dataset_id, agent, chat_id)
    closed = close_questions(db, chat_id, only_plain=True)

    if closed and "answer_to" not in (data or {}):
        data = {**(data or {}), "answer_to": closed[-1]}
    event_id = add(
        db,
        dataset_id,
        agent,
        "human",
        text,
        by_actor=by_actor,
        data=data,
        chat_id=chat_id,
    )

    reads = ((data or {}).get("looking_at") or {}).get("dataset_id")
    queued = jobs.enqueue(
        dataset_id, agent, "answer_heavy", text[:60], event_id, bound=reads
    )
    return {
        "event_id": event_id,
        "job_id": queued["id"],
        "position": queued["position"],
    }

def _origin(db, event_id):
    """The worker a request was handed from and the chat of its offer (else None, None)."""
    if not event_id:
        return None, None
    row = line(db, event_id)
    data = json.loads(row["data_json"]) if row and row["data_json"] else {}
    return data.get("from_agent"), event_chat(db, data.get("from_event_id"))

def note_decided(db, proposal, chat_id=None):
    """A box was decided (applied, declined, outdated, failed): a line in its worker's
    conversation (chat_id: the chat it was decided in, else the one it was made in), and in the
    conversation it was handed from."""
    data = {
        "note": f"box_{proposal['state']}",
        "proposal_id": proposal["id"],
        "title": proposal["title"],
        "changed": proposal.get("changed"),
        "outcome": proposal.get("outcome"),
    }
    agent = proposal.get("agent")
    if agent in AGENTS:
        add(
            db,
            proposal["dataset_id"],
            agent,
            "note",
            data["note"],
            data=data,
            chat_id=chat_id or proposal.get("chat_id"),
        )
    origin, chat = _origin(db, proposal.get("from_event_id"))
    if origin in AGENTS and origin != agent:
        add(
            db,
            proposal["dataset_id"],
            origin,
            "note",
            data["note"],
            data=data,
            chat_id=chat,
        )

def note_own_decision(db, dataset_id, decision, agent, chat_id):

    add(
        db,
        dataset_id,
        agent,
        "note",
        "decided",
        chat_id=chat_id,
        data={
            "note": "decided",
            "decision_id": decision["id"],
            "kind": decision["kind"],
            "title": decision["title"],
            "outcome": decision["outcome"],
        },
    )

def note_made(db, proposal):
    """A box was made from a handed request: the conversation it came from hears it."""
    origin, chat = _origin(db, proposal.get("from_event_id"))
    if origin in AGENTS and origin != proposal.get("agent"):
        add(
            db,
            proposal["dataset_id"],
            origin,
            "note",
            "box_made",
            chat_id=chat,
            data={
                "note": "box_made",
                "proposal_id": proposal["id"],
                "title": proposal["title"],
                "by_agent": proposal.get("agent"),
            },
        )

def note_run_end(db, run_id, jobs=None):
    """A run ended, however it ended: its worker's conversation always gets a line (never a
    silent end; Grok Bot's routine worker said a failure might reach nobody). A trial a worker
    proposed wakes it in that chat: it asks the person whether the results are right (26.8)."""
    job = run_job(db, run_id)
    if job is None or job["agent"] not in AGENTS:
        return
    from .images import image_names
    from .proposals import box_of_decision

    row = run_row(db, run_id)

    proposed = box_of_decision(db, row["decision_id"])
    results = record_results(db, run_id)
    found = result_counts(r["status"] for r in results)
    run = {
        **{k: row[k] for k in ("status", "error_code", "budget_per_image_usd")},
        "instruction_revision": row["instruction_revision"],
        "trial": is_trial(json.loads(row["settings_json"])),
        "proposed_by": proposed["agent"] if proposed else None,
        "total": found["total"],
        "succeeded": found["succeeded"],
    }

    not_done = run["succeeded"] < run["total"]
    ids = [
        r["image_id"] for r in results if not not_done or r["status"] not in SUCCESS
    ][:10]
    names = image_names(db, ids)
    event_id = add(
        db,
        job["dataset_id"],
        job["agent"],
        "note",
        "run_ended",
        job_id=job["id"],
        data={
            "note": "run_ended",
            "run_id": run_id,

            "trial": bool(run["trial"]),
            "revision": run["instruction_revision"],
            "status": run["status"],
            "error_code": run["error_code"],

            "budget_per_image_usd": run["budget_per_image_usd"],
            "succeeded": run["succeeded"],
            "total": run["total"],
            "images": [names.get(i, i) for i in ids],
            "not_done": not_done,
        },
    )
    if jobs is not None and run["trial"] and run["proposed_by"] == job["agent"]:

        told = line(db, event_id)
        jobs.enqueue(
            told["dataset_id"],
            job["agent"],
            "answer_heavy",
            "trial",
            event_id,
            bound=job["dataset_id"],
        )

def changes_since(db, dataset_id, agent):
    """What happened since the worker's last answer: the server's lines after it."""
    last = db.one(
        "SELECT max(id) FROM agent_events WHERE dataset_id IS ? AND agent=?"
        f" AND kind IN ({','.join('?' * (len(ANSWERED) + 1))})",
        (dataset_id, agent, *ANSWERED, "failed"),
    )[0]
    rows = db.execute(
        "SELECT data_json FROM agent_events WHERE dataset_id IS ? AND agent=?"
        " AND kind='note' AND id>?",
        (dataset_id, agent, last or 0),
    )
    return [json.loads(r["data_json"]) for r in rows if r["data_json"]]

def answering(db, dataset_id, agent, chat_id=None):
    """The worker answers (in that chat, when one is given)."""
    return any(
        j["agent"] == agent
        and j["kind"] == "answer_heavy"
        and (chat_id is None or job_chat(db, j) == chat_id)
        for j in active_jobs(db, dataset_id)
    )

def jobs_of(request: Request):
    return request.app.state.jobs

DATASET = "/datasets/{dataset_id}/agents/{agent}"
LIBRARY = "/library/agents/{agent}"

def _resumable_request(db, event):
    """Only the last, interrupted instruction in this chat. Never replay an
    earlier message after a newer one, a handoff, or a completed answer."""
    if not event or not event["job_id"]:
        return None
    data = json.loads(event["data_json"] or "{}")
    partial = event["kind"] == "ai" and data.get("resume_step")
    if not partial and event["kind"] != "failed":
        return None
    job = job_row(db, event["job_id"])
    if not job or job["kind"] != "answer_heavy":
        return None

    expected = {"done"} if partial else {"failed"}
    if event["kind"] == "failed" and data.get("code") == "app_stopped":
        expected.add("cancelled")
    if job["state"] not in expected:
        return None
    asked = line_at(db, job["request_event_id"], event["dataset_id"], event["agent"])
    if (
        not asked
        or asked["kind"] != "human"
        or asked["by_actor"] != actors.PERSON
        or asked["chat_id"] != event["chat_id"]
        or (json.loads(asked["data_json"] or "{}")).get("answer_to")
    ):
        return None
    newer = db.one(
        "SELECT 1 FROM agent_events WHERE chat_id=? AND id>? AND kind!='note' AND id!=? LIMIT 1",
        (asked["chat_id"], asked["id"], event["id"]),
    )
    return None if newer else asked

@router.post(DATASET + "/events/{event_id}/resume", status_code=202)
def resume_request(request: Request, agent: str, event_id: int):
    """Re-queue the original words and what they referred to. The worker
    checks the latest draft and any work completed by the interrupted turn."""
    if request.headers.get("x-annotation-agent"):
        raise ApiError(403, "agent_scope", "Workers do not write to workers")
    place = place_of(request)
    db = request.app.state.db
    with db.transaction():
        event = line_at(db, event_id, place, agent)
        if not event:
            raise not_found("Interrupted turn")
        chat_id = event["chat_id"]
        asked = _resumable_request(db, event)
        if (
            not asked
            or answering(db, place, agent, chat_id)
            or chat_row(db, chat_id)["deleted_at"]
        ):
            raise ApiError(
                409,
                "resume_outdated",
                "There is a later message or the turn cannot be resumed.",
            )
        data = json.loads(asked["data_json"] or "{}")
        looking = data.get("looking_at") or {}
        if looking.get("image_id"):
            check_in_dataset(db, place, looking["image_id"])
        if looking.get("pointed"):
            looking = with_pointed_view(db, looking)

        prior = json.loads(event["data_json"] or "{}")
        done = prior.get("done")
        if not done and prior.get("code") == "app_stopped":

            done = store.work_in_turn(db, place, event["job_id"])
        resume = {"event": event_id, "done": done}
        for field in ("resume_step", "flow_progress"):
            if prior.get(field):
                resume[field] = prior[field]
        if (done or {}).get("trials") and (
            trials := store.resume_trials(db, place, event["job_id"])
        ):
            resume["trials"] = trials
        looking["resume"] = resume
        queued = ask(
            jobs_of(request),
            place,
            agent,
            asked["text"],
            actors.who_of(request),
            data={"looking_at": looking, "resumed_from": event_id},
            chat_id=chat_id,
            lang=data.get("lang") or language_of(request),
        )
        close_event(db, event_id)
        return queued

@router.get(DATASET + "/events")
@router.get(LIBRARY + "/events")
def events_route(request: Request, agent: str, chat: int | None = None):
    db = request.app.state.db
    place = place_of(request)
    worker_of(agent, place)
    chat_id = chat_of(db, place, agent, chat)
    events = list(conversation(db, place, agent, chat_id=chat_id))
    busy = answering(db, place, agent, chat_id)
    result = {
        "chat_id": chat_id,
        "events": [event_out(r) for r in events],
        "answering": busy,
    }
    for event in result["events"]:
        if (
            event["kind"] == "question"
            and not event["closed_at"]
            and superseded(db, event)
        ):
            event["data"] = {**(event["data"] or {}), "superseded": True}
    if place:
        outcome_view.event_places(db, place, result["events"])
        display_choices.event_places(db, place, result["events"])
    if place and not busy:
        last = next((r for r in reversed(events) if r["kind"] != "note"), None)
        if _resumable_request(db, last):
            result["resumable"] = last["id"]
    return result

@router.get(DATASET + "/chats")
@router.get(LIBRARY + "/chats")
def chats_route(request: Request, agent: str):
    place = place_of(request)
    worker_of(agent, place)
    return {"chats": chats(request.app.state.db, place, agent)}

@router.post(DATASET + "/chats", status_code=201)
@router.post(LIBRARY + "/chats", status_code=201)
def new_chat_route(request: Request, agent: str):
    if request.headers.get("x-annotation-agent"):
        raise ApiError(403, "agent_scope", "Only a person starts a chat")
    place = place_of(request)
    worker_of(agent, place)
    return {"id": new_chat(request.app.state.db, place, agent)}

@router.delete(DATASET + "/chats/{chat_id}")
@router.delete(LIBRARY + "/chats/{chat_id}")
def delete_chat_route(request: Request, agent: str, chat_id: int):
    """A chat and its lines go; boxes, notes and data stay. Not while it is answered."""
    if request.headers.get("x-annotation-agent"):
        raise ApiError(403, "agent_scope", "Only a person deletes a chat")
    db = request.app.state.db
    place = place_of(request)
    worker_of(agent, place)
    if not db.one(
        "SELECT 1 FROM agent_chats WHERE id=? AND dataset_id IS ? AND agent=?",
        (chat_id, place, agent),
    ):
        raise not_found("Chat")
    if answering(db, place, agent, chat_id):
        raise ApiError(
            409, "agent_answering", "The worker is answering in it; delete after"
        )
    with db.transaction():

        db.execute(
            "UPDATE agent_chats SET deleted_at=?, deleted_by=? WHERE id=?",
            (now(), actors.who_of(request), chat_id),
        )
    jobs_of(request).forget_chat(agent, chat_id)
    return {"deleted": chat_id}

@router.post(DATASET + "/messages", status_code=202)
@router.post(LIBRARY + "/messages", status_code=202)
def message_route(request: Request, agent: str, body: MessageInput):
    if request.headers.get("x-annotation-agent"):
        raise ApiError(403, "agent_scope", "Workers do not write to workers")
    place = place_of(request)
    looking = body.looking_at.model_dump(exclude_none=True) if body.looking_at else None
    if looking and looking.get("dataset_id"):

        dataset_row(request.app.state.db, looking["dataset_id"])
    if looking and looking.get("pointed"):
        if not looking.get("image_id"):
            raise invalid("pointed: give the image_id they are on")
        looking = with_pointed_view(request.app.state.db, looking)
    if body.looking_at and body.looking_at.flow:
        looking["flow"] = feedback.context(
            request.app.state.db, place, body.looking_at.flow, looking.get("image_id")
        )
    data = {"looking_at": looking} if looking else None
    return ask(
        jobs_of(request),
        place,
        agent,
        body.text,
        actors.who_of(request),
        data=data,
        chat_id=body.chat_id,
        lang=language_of(request),
    )

def close_line(db, row, actor):

    data = json.loads(row["data_json"] or "{}")
    if row["kind"] == "question":
        data["unanswered"] = {"by": actor, "at": now()}
    closed = close_event(db, row["id"], data if row["kind"] == "question" else None)
    if closed and row["kind"] == "question":
        note = {"note": "question_unanswered", "title": row["text"]}
        add(
            db,
            row["dataset_id"],
            row["agent"],
            "note",
            note["note"],
            data=note,
            chat_id=row["chat_id"],
        )

@router.post(DATASET + "/events/{event_id}/close")
@router.post(LIBRARY + "/events/{event_id}/close")
def close_route(request: Request, agent: str, event_id: int):
    db = request.app.state.db
    row = line_at(db, event_id, place_of(request), agent)
    if row is None:
        raise not_found("Event")
    close_line(db, row, actors.who_of(request))
    return event_out(line(db, event_id))
