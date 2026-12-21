import json
from typing import Annotated

from fastapi import APIRouter, Request
from pydantic import Field

from .actors import who_of
from .annotation_sets import fill, new_set
from .datasets import check_in_dataset, dataset_row
from .db import encoded, new_id, now
from .errors import ApiError, Model, invalid, not_found
from .image_state import image_states
from .instructions import latest_basis, requirement
from .label_rules import check_creates, fitting
from .run_queries import (
    SUCCESS,
    insert_result,
    next_number,
    of_requirement,
    result_row,
)
from .shapes import Create, Labeled

router = APIRouter(prefix="/v1")

class FixAnnotation(Labeled):
    number: int | None = Field(
        None,
        ge=1,
        description="The object's number to keep (from the result it came from).",
    )
    ref: str | None = Field(
        None,
        min_length=1,
        max_length=64,
        description="Name of this annotation in the list, so another one can give it as parent.",
    )

class FixInput(Model):
    from_result_id: str = Field(description="The result the fix started from.")
    annotations: Annotated[list[FixAnnotation], Field(max_length=1000)]

class FixDraft(FixInput):
    if_updated_at: str | None = Field(
        None, description="The updated_at you read; another write since then is a 409."
    )

def to_creates(annotations):

    labels = {a.ref: a.label for a in annotations if a.ref}
    if len(labels) != len([a for a in annotations if a.ref]):
        raise invalid("Each ref names one annotation")
    creates = []
    for a in annotations:
        if a.parent is not None and a.parent not in labels:
            raise invalid(
                "parent must be the ref of another annotation", parent=a.parent
            )
        creates.append(
            Create.model_validate({**a.model_dump(exclude={"number"}), "op": "create"})
        )
    return creates

def fixed_creates(definitions, annotations):

    by_name = {d["name"]: d for d in definitions}
    return [
        c.model_copy(
            update={"attributes": fitting(by_name.get(c.label), c.attributes) or None}
        )
        for c in to_creates(annotations)
    ]

def _source(db, dataset_id, image_id, result_id, key):
    """The result a fix starts from or a choice names: of this image, this dataset and the
    current requirement, and successful (a run's or a person's fix's)."""
    row = result_row(db, result_id)
    if row["image_id"] != image_id or row["dataset_id"] != dataset_id:
        raise invalid("The result is of another image")
    if not of_requirement(row, key):
        raise ApiError(
            409, "requirement_mismatch", "The result was made for another requirement"
        )
    if row["status"] not in SUCCESS:
        raise ApiError(409, "result_not_succeeded", "Only a successful result")
    return row

def create_fix(db, dataset_id, image_id, body: FixInput, who):

    dataset_row(db, dataset_id)
    check_in_dataset(db, dataset_id, image_id)
    revision, key, definitions = requirement(db, dataset_id)
    _source(db, dataset_id, image_id, body.from_result_id, key)
    creates = fixed_creates(definitions, body.annotations)
    _, states = image_states(db, dataset_id, *latest_basis(db, dataset_id))
    before = states[image_id]["now"]["result_id"]
    fix_id, at = new_id("fix-"), now()
    with db.transaction():
        number = next_number(db, dataset_id)
        db.execute(
            "INSERT INTO fixes(id, dataset_id, image_id, from_result_id, requirement_key,"
            " instruction_revision, fixed_by, fixed_at, number) VALUES(?,?,?,?,?,?,?,?,?)",
            (
                fix_id,
                dataset_id,
                image_id,
                body.from_result_id,
                key,
                revision,
                who,
                at,
                number,
            ),
        )
        set_id = new_set(
            db, image_id, after=result_row(db, body.from_result_id)["set_id"]
        )
        fill(db, set_id, creates, definitions, [a.number for a in body.annotations])
        result_id = insert_result(db, "fix", fix_id, image_id, set_id, 0, creates)
    return {
        "fix_id": fix_id,
        "number": number,
        "result_id": result_id,
        "before": before,
    }

def fix_draft(db, dataset_id, image_id):
    """A person's fix of the image being made, as stored, None without one: the one place it
    is read (fact inventory 6; the plan's draft is drafts.plan_draft)."""
    return db.one(
        "SELECT * FROM drafts WHERE dataset_id=? AND kind='fix' AND image_id=?",
        (dataset_id, image_id),
    )

def fix_drafts(db, dataset_id):
    """Every fix of the dataset being made, as stored."""
    return db.execute(
        "SELECT * FROM drafts WHERE dataset_id=? AND kind='fix'", (dataset_id,)
    )

def relabel_fix_drafts(db, dataset_id, names, keys, results):

    for row in fix_drafts(db, dataset_id):
        payload = json.loads(row["payload_json"])
        for a in payload.get("annotations") or []:
            a["label"] = names.get(a.get("label"), a.get("label"))
        payload["from_result_id"] = results.get(
            payload["from_result_id"], payload["from_result_id"]
        )
        db.execute(
            "UPDATE drafts SET payload_json=?, requirement_key=? WHERE dataset_id=?"
            " AND kind='fix' AND image_id=?",
            (
                encoded(payload),
                keys.get(row["requirement_key"], row["requirement_key"]),
                dataset_id,
                row["image_id"],
            ),
        )

def _draft_out(row):
    return {
        "image_id": row["image_id"],
        "written_by": row["written_by"],
        "updated_at": row["updated_at"],
        **json.loads(row["payload_json"]),
    }

def write_fix_draft(db, dataset_id, image_id, body: FixDraft, actor):
    dataset_row(db, dataset_id)
    check_in_dataset(db, dataset_id, image_id)
    _, key, definitions = requirement(db, dataset_id)
    _source(db, dataset_id, image_id, body.from_result_id, key)

    check_creates(definitions, fixed_creates(definitions, body.annotations))
    payload = body.model_dump(exclude={"if_updated_at"}, mode="json")
    with db.transaction():
        old = fix_draft(db, dataset_id, image_id)
        if body.if_updated_at is not None and (
            old is None or old["updated_at"] != body.if_updated_at
        ):
            raise ApiError(409, "draft_conflict", "The draft changed since you read it")
        db.execute(
            "INSERT INTO drafts(dataset_id,kind,image_id,requirement_key,payload_json,"
            "written_by,updated_at,created_at) VALUES(?,'fix',?,?,?,?,?,?)"
            " ON CONFLICT(dataset_id,kind,image_id) DO UPDATE SET"
            " requirement_key=excluded.requirement_key, payload_json=excluded.payload_json,"
            " written_by=excluded.written_by, updated_at=excluded.updated_at",
            (dataset_id, image_id, key, encoded(payload), actor, now(), now()),
        )
        return _draft_out(fix_draft(db, dataset_id, image_id))

def read_fix_draft(db, dataset_id, image_id):
    row = fix_draft(db, dataset_id, image_id)
    if row is None:
        raise not_found("Draft")
    return _draft_out(row)

def delete_fix_draft(db, dataset_id, image_id):

    with db.transaction():
        found = fix_draft(db, dataset_id, image_id) is not None
        db.execute(
            "DELETE FROM drafts WHERE dataset_id=? AND kind='fix' AND image_id=?",
            (dataset_id, image_id),
        )
    return {"deleted": found}

def save_fix_draft(db, dataset_id, image_id, actor):
    draft = read_fix_draft(db, dataset_id, image_id)
    body = FixInput.model_validate(
        {k: draft[k] for k in ("from_result_id", "annotations")}
    )
    made = create_fix(db, dataset_id, image_id, body, actor)
    delete_fix_draft(db, dataset_id, image_id)
    return made

def _person(request):
    """A person's operation: neither a run's worker nor a worker of the talk (they ask the
    person to fix or choose; types design 7.1)."""

    if request.headers.get("x-annotation-agent"):
        raise ApiError(403, "agent_scope", "Only a person fixes or chooses a result")
    return request.app.state.db

IMAGE = "/datasets/{dataset_id}/images/{image_id}"

@router.post(IMAGE + "/fixes", status_code=201)
def fix_image_route(
    request: Request,
    dataset_id: str,
    image_id: str,
    body: FixInput,
):
    return create_fix(_person(request), dataset_id, image_id, body, who_of(request))

@router.get(IMAGE + "/drafts/fix")
def read_draft_route(request: Request, dataset_id: str, image_id: str):

    row = fix_draft(_person(request), dataset_id, image_id)
    return _draft_out(row) if row else None

@router.put(IMAGE + "/drafts/fix")
def write_draft_route(
    request: Request,
    dataset_id: str,
    image_id: str,
    body: FixDraft,
):
    return write_fix_draft(
        _person(request), dataset_id, image_id, body, who_of(request)
    )

@router.delete(IMAGE + "/drafts/fix")
def delete_draft_route(request: Request, dataset_id: str, image_id: str):
    return delete_fix_draft(_person(request), dataset_id, image_id)

@router.post(IMAGE + "/drafts/fix/save", status_code=201)
def save_draft_route(request: Request, dataset_id: str, image_id: str):
    return save_fix_draft(_person(request), dataset_id, image_id, who_of(request))
