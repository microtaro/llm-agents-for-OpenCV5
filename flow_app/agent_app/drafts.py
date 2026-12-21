import json

from pydantic import Field

from . import instructions
from .actors import PERSON
from .datasets import dataset_row
from .db import encoded, now
from .errors import ApiError, invalid, not_found
from .label_library import with_library
from .references import resolved
from .usage import origin_of

class InstructionDraft(instructions.InstructionInput):

    allow_empty = True
    if_updated_at: str | None = Field(
        None, description="The updated_at you read; another write since then is a 409."
    )

class PlanSays(instructions.InstructionInput):

    allow_empty = True
    label_definitions: list[instructions.LabelDefinition] = Field(
        max_length=instructions.MAX_LABELS
    )

def plan_draft(db, dataset_id):
    """The plan's draft as stored, None without one: the one place it is read (fact inventory
    6; a person's fix being made is the other kind of draft, fixes.fix_draft)."""
    return db.one(
        "SELECT * FROM drafts WHERE dataset_id=? AND kind='instruction'", (dataset_id,)
    )

def write_row(db, dataset_id, write_id):
    """One write of the dataset's plan as stored, None when it has none of that id."""
    return db.one(
        "SELECT * FROM draft_writes WHERE id=? AND dataset_id=?", (write_id, dataset_id)
    )

def writes_of(db, dataset_id):
    """Every write of the dataset's plan as stored, oldest first."""
    return db.execute(
        "SELECT * FROM draft_writes WHERE dataset_id=? ORDER BY id", (dataset_id,)
    )

def plans_held(db, dataset_id):
    """The plans the dataset holds now: its latest version's content and its draft's, those it
    has (a label of either is the dataset's: a rename or a change reaches both, 26.1, 79.3)."""
    return [
        json.loads(r["payload_json"])
        for r in (instructions.latest_row(db, dataset_id), plan_draft(db, dataset_id))
        if r
    ]

def every_plan_held(db):
    """(dataset id, content) of every dataset's plans held now (plans_held of each)."""
    return [
        (r["dataset_id"], json.loads(r["payload_json"]))
        for r in [
            *instructions.latest_rows(db),
            *db.execute("SELECT * FROM drafts WHERE kind='instruction'"),
        ]
    ]

def _public(db, row):

    return {
        "dataset_id": row["dataset_id"],
        "kind": row["kind"],
        "image_id": row["image_id"] or None,
        "requirement_key": row["requirement_key"],
        "written_by": row["written_by"],
        "updated_at": row["updated_at"],

        "write_id": row["write_id"],

        "from": origin_of(row),
        **resolved(db, json.loads(row["payload_json"])),
    }

def plan_now(db, dataset_id):
    """The plan's content as it is now: the draft's, else the latest version's; None before
    either."""
    row = plan_draft(db, dataset_id) or instructions.latest_row(db, dataset_id)
    return json.loads(row["payload_json"]) if row else None

def _start_here(db, dataset_id):
    """A draft begun with none before starts from the plan now (plan_now): the latest
    version, else blank."""
    latest = instructions.latest_revision(db, dataset_id)
    if latest is None:
        return {"kind": "blank"}
    return {"kind": "version", "dataset_id": dataset_id, "revision": latest}

def for_other_images(payload):
    """Carry criteria, not the source dataset's answers or evidence images."""
    return {
        **payload,
        "applicability": None,
        "references": [],
        "references_why": "",
        "acceptance": [
            {**rule, "images": []} for rule in payload.get("acceptance") or []
        ],
    }

def write_plan(
    db,
    dataset_id,
    change,
    actor,
    job_id=None,
    if_updated_at=None,
    origin=None,
    from_event_id=None,
    tell=True,
):

    with db.transaction():
        dataset_row(db, dataset_id)
        old = plan_draft(db, dataset_id)

        before_at = plan_at(db, dataset_id)

        source_event = from_event_id
        if old and origin is None and not job_id and not from_event_id:
            from .plan_requests import request_for_write

            request = request_for_write(db, dataset_id, old["write_id"])
            source_event = request["id"] if request else None
        if origin is None:
            origin = origin_of(old) if old is not None else _start_here(db, dataset_id)
        where = (
            (origin["kind"], origin.get("dataset_id"), origin.get("revision"))
            if origin
            else (None, None, None)
        )
        if if_updated_at is not None and (
            old is None or old["updated_at"] != if_updated_at
        ):
            raise ApiError(
                409,
                "draft_conflict",
                "The draft changed since you read it; read it again",
                {"updated_at": old["updated_at"] if old else None},
            )
        before = plan_now(db, dataset_id)
        payload = change(before)

        if payload.get("label_definitions") is not None:
            payload = with_library(
                db, payload, (before or {}).get("label_definitions") or ()
            )
            _colors_follow(db, dataset_id, before, payload)
        from .datasets import title_from_plan

        title_from_plan(db, dataset_id, payload)
        _put(db, dataset_id, payload, actor, where, job_id, source_event)
        from .plan_questions import outdate_questions, tell_right

        outdate_questions(db, dataset_id, from_event_id)
        if tell and actor == PERSON and from_event_id is None:
            tell_right(db, dataset_id, before_at, payload)
        return _public(db, plan_draft(db, dataset_id))

def _colors_follow(db, dataset_id, before, payload):

    from .label_colors import move_color

    was = {
        d["id"]: d["name"]
        for d in (before or {}).get("label_definitions") or []
        if d.get("id")
    }
    for d in payload["label_definitions"]:
        old = was.get(d.get("id"))
        if old is not None and old != d["name"]:
            move_color(db, dataset_id, old, d["name"])

def _put(
    db, dataset_id, payload, actor, where, job_id=None, from_event_id=None, at=None
):

    at = at or now()
    db.execute(
        "INSERT INTO draft_writes(dataset_id,payload_json,written_by,job_id,written_at,"
        "from_kind,from_dataset_id,from_revision,from_event_id)"
        " VALUES(?,?,?,?,?,?,?,?,?)",
        (
            dataset_id,
            encoded(payload),
            actor,
            job_id or None,
            at,
            *where,
            from_event_id,
        ),
    )
    write_id = db.one("SELECT last_insert_rowid()")[0]
    db.execute(
        "INSERT INTO drafts(dataset_id,kind,image_id,requirement_key,payload_json,"
        "written_by,updated_at,created_at,write_id,from_kind,from_dataset_id,from_revision)"
        " VALUES(?,'instruction','',?,?,?,?,?,?,?,?,?)"
        " ON CONFLICT(dataset_id,kind,image_id)"
        " DO UPDATE SET requirement_key=excluded.requirement_key,"
        " payload_json=excluded.payload_json, written_by=excluded.written_by,"
        " updated_at=excluded.updated_at, write_id=excluded.write_id,"
        " from_kind=excluded.from_kind, from_dataset_id=excluded.from_dataset_id,"
        " from_revision=excluded.from_revision",
        (dataset_id, None, encoded(payload), actor, at, at, write_id, *where),
    )
    return write_id

def take_in_plan_draft(db, dataset_id, payload, actor, where, at):

    _put(db, dataset_id, payload, actor, where, at=at)

def write_plan_draft(db, dataset_id, kind, image_id, body, actor, job_id=None):
    """Replace the draft's text, labels and what it leaves out in one write; each write is
    kept. The references are chosen by their own entries (references), so
    a write of the rest keeps them (11.2, 38.1)."""
    payload = body.model_dump(exclude={"if_updated_at"}, mode="json")
    instructions.check_definitions(payload["label_definitions"])

    kept = [
        k
        for k in (
            "goal",
            "references_why",
            "acceptance",
            "output_goals",
            "applicability",
        )
        if k not in body.model_fields_set
    ]
    if "acceptance" not in kept:
        instructions.check_acceptance(
            payload["acceptance"], payload["label_definitions"]
        )
        payload["acceptance"] = instructions.with_rule_ids(payload["acceptance"])

    def change(plan):
        updated = {
            **payload,
            **{k: (plan or {}).get(k, BLANK[k]) for k in kept},
            "references": (plan or {}).get("references") or [],
        }

        try:
            _body(updated)
        except ValueError as exc:
            raise ApiError(422, "invalid_input", str(exc)) from exc
        return updated

    return write_plan(db, dataset_id, change, actor, job_id, body.if_updated_at)

def read_plan_draft(db, dataset_id):

    row = plan_draft(db, dataset_id)
    return _public(db, row) if row else None

def delete_plan_draft(db, dataset_id):
    with db.transaction():
        if plan_draft(db, dataset_id) is None:
            raise not_found("Draft")
        db.execute(
            "DELETE FROM drafts WHERE dataset_id=? AND kind='instruction'",
            (dataset_id,),
        )
    return {"deleted": True}

def list_drafts(db, dataset_id):
    """The dataset's drafts, the newest first: the plan's and each fix being made."""
    from .fixes import fix_drafts

    dataset_row(db, dataset_id)
    rows = [r for r in (plan_draft(db, dataset_id),) if r] + fix_drafts(db, dataset_id)
    return {
        "drafts": [
            {
                "kind": r["kind"],
                "image_id": r["image_id"] or None,
                "written_by": r["written_by"],
                "updated_at": r["updated_at"],
            }
            for r in sorted(rows, key=lambda r: r["updated_at"], reverse=True)
        ]
    }

CONTENT = (
    "applicability",
    "output_goals",
    "text",
    "label_definitions",
    "references",
    "leave_out",
    "goal",
    "references_why",
    "acceptance",
)

def plan_input(payload):

    return {k: payload[k] for k in instructions.INPUT if k in payload}

def _body(payload):
    return instructions.InstructionInput.model_validate(plan_input(payload))

def content_of(payload):
    """What a plan says: its text, labels, what it leaves out, and the result set and revision
    each reference points at (the same revision is the same objects; not who chose them
    when)."""
    return {
        **PlanSays.model_validate(plan_input(payload)).model_dump(mode="json"),
        "references": [
            (r["image_id"], r.get("note", ""), r["set_id"], r["revision"])
            for r in payload.get("references") or []
        ],
    }

def same_version(db, dataset_id, payload):

    content = content_of(payload)
    for row in reversed(instructions.version_rows(db, dataset_id)):
        if content_of(json.loads(row["payload_json"])) == content:
            return row["revision"]
    return None

def version_from_write(db, dataset_id, write_id, actor, decision_id):

    with db.transaction():
        write = write_row(db, dataset_id, write_id)
        if write is None:
            raise not_found("Draft write")
        payload = json.loads(write["payload_json"])
        revision = same_version(db, dataset_id, payload)
        if revision is None:
            revision = instructions.save_instruction(
                db,
                dataset_id,
                _body(payload),
                actor,
                decision_id=decision_id,
                references=payload.get("references") or [],
                draft_write_id=write_id,
                origin=origin_of(write),
            )["revision"]
        db.execute(
            "DELETE FROM drafts WHERE dataset_id=? AND kind='instruction' AND write_id=?",
            (dataset_id, write_id),
        )
    return revision

def draft_write_id(db, dataset_id):
    """The write the draft is now, or None without a draft."""
    row = plan_draft(db, dataset_id)
    return row["write_id"] if row else None

def plan_of(db, dataset_id, revision=None, write_id=None, blank=False):

    dataset_row(db, dataset_id)
    if blank:
        if revision is not None or write_id is not None:
            raise invalid("A blank plan is a plan of its own: give it alone")
        return {}
    if revision is not None:
        row = instructions.version_row(db, dataset_id, revision)
        if row is None:
            raise not_found("Instruction version")
        return json.loads(row["payload_json"])
    if write_id is not None:
        row = write_row(db, dataset_id, write_id)
        if row is None:
            raise not_found("Draft write")
        return json.loads(row["payload_json"])
    return plan_now(db, dataset_id) or {}

def plan_basis(db, dataset_id, revision=None, write_id=None, blank=False):

    return instructions.basis_of(plan_of(db, dataset_id, revision, write_id, blank))

def plan_at(db, dataset_id, write_id=None, revision=None):

    if write_id is not None:
        if write_row(db, dataset_id, write_id) is None:
            raise not_found("Draft write")
        return {"write": write_id}
    if revision is not None:
        if instructions.version_row(db, dataset_id, revision) is None:
            raise not_found("Instruction version")
        return {"revision": revision}
    written = draft_write_id(db, dataset_id)
    if written is not None:
        return {"write": written}
    latest = instructions.latest_revision(db, dataset_id)
    return {"revision": latest} if latest is not None else {}

def plan_write_now(db, dataset_id):

    written = draft_write_id(db, dataset_id)
    if written is not None:
        return written
    row = instructions.latest_row(db, dataset_id)
    return row["draft_write_id"] if row else None

def from_version(db, dataset_id, revision, actor):
    """The draft written with a version's plan (types design 20.2: back to it), its references
    too."""
    version = instructions.get_instruction(db, dataset_id, revision)
    latest = instructions.get_instruction(db, dataset_id, "latest")
    if version["revision"] == latest["revision"]:

        with db.transaction():
            db.execute(
                "DELETE FROM drafts WHERE dataset_id=? AND kind='instruction'",
                (dataset_id,),
            )
        return {**version, "draft": False}
    return start_plan(
        db, dataset_id, {"kind": "version", "revision": version["revision"]}, actor
    )

BLANK = {
    "applicability": None,
    "text": "",
    "label_definitions": [],
    "references": [],
    "leave_out": [],
    "output_goals": [],
    "goal": "",
    "references_why": "",
    "acceptance": [],
}

def start_plan(db, dataset_id, start, actor, from_event_id=None):

    if start["kind"] == "blank":
        return write_plan(
            db,
            dataset_id,
            lambda _plan: dict(BLANK),
            actor,
            origin={"kind": "blank"},
            from_event_id=from_event_id,
        )
    source = dataset_id if start["kind"] == "version" else start["dataset_id"]
    if start["kind"] == "other" and source == dataset_id:
        raise ApiError(422, "invalid_input", "Choose another dataset")
    version = instructions.get_instruction(db, source, str(start["revision"]))
    content = {k: version.get(k, BLANK[k]) for k in CONTENT}
    if source != dataset_id:
        content = for_other_images(content)
    return write_plan(
        db,
        dataset_id,
        lambda _plan: content,
        actor,
        origin={
            "kind": "version",
            "dataset_id": source,
            "revision": version["revision"],
        },
        from_event_id=from_event_id,
    )

def plan_history(db, dataset_id, limit=20):
    """The plan's record: its versions with the runs and trials of each,
    and the latest writes of the draft with the request each answered (a worker's write)."""
    versions = instructions.list_instructions(db, dataset_id)["instructions"]
    from .agent_chat import line
    from .jobs import job_row

    def asked(write):
        job = job_row(db, write["job_id"])
        return line(db, job["request_event_id"]) if job else None

    return {
        "versions": versions,
        "draft": plan_draft(db, dataset_id) is not None,
        "writes": [
            {
                "written_at": w["written_at"],
                "written_by": w["written_by"],
                "request": ((request := asked(w)) and request["text"] or "")[:80]
                or None,
                "chat_id": request["chat_id"] if request else None,
            }
            for w in list(reversed(writes_of(db, dataset_id)))[:limit]
        ],
    }

def plan_facts(db, dataset_id):

    from .draft_diff import payload_diff

    versions = instructions.list_instructions(db, dataset_id)["instructions"]
    draft = plan_draft(db, dataset_id)
    tried = next((v for v in versions if v["trials"]), None)
    since = None
    if tried:
        old = instructions.version_payload(db, dataset_id, tried["revision"])
        found = payload_diff(old, plan_now(db, dataset_id))
        since = {
            "from_revision": tried["revision"],
            "labels_added": found["added"],
            "labels_removed": found["removed"],
            "labels_renamed": found["renamed"],
            "labels_changed": found["changed"] + found["described"],
            "text_added": found["text"]["added"],
            "text_removed": found["text"]["removed"],
            "references": found["references"],
        }
    return {
        "now": "draft (not tried yet)"
        if draft
        else (f"version {versions[0]['revision']}" if versions else "none"),

        "from": origin_of(draft)
        if draft
        else (versions[0]["from"] if versions else None),
        "versions": [
            {k: v[k] for k in ("revision", "created_at", "runs", "trials")}
            for v in versions[:6]
        ],
        "since_last_trial": since,
    }
