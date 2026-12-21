import json

from fastapi import APIRouter, Request
from pydantic import Field

from .actors import who_of
from .datasets import dataset_row
from .drafts import plan_draft, start_plan
from .errors import ApiError, Model, not_found
from .instructions import (
    check_definitions,
    latest_row,
    latest_rows,
    version_row,
)
from .usage import empty, lineage, version_usage

router = APIRouter(prefix="/v1")

def sources(db, query=""):

    words = [w for w in query.lower().split() if w]
    found = []
    uses = {}
    for row in reversed(latest_rows(db)):
        dataset = dataset_row(db, row["dataset_id"])
        payload = json.loads(row["payload_json"])
        labels = [
            {
                "name": d["name"],
                "shape": d["shape"],
                "parent": d.get("parent"),
                "attributes": [a["name"] for a in d.get("attributes", [])],
            }
            for d in payload["label_definitions"]
        ]
        text = " ".join(
            [dataset["name"], dataset["purpose"], *(lab["name"] for lab in labels)]
        ).lower()
        if not all(w in text for w in words):
            continue
        if row["dataset_id"] not in uses:
            uses[row["dataset_id"]] = version_usage(db, row["dataset_id"])
        line = lineage(db, row["dataset_id"], row["revision"], uses)
        found.append(
            {
                "dataset_id": row["dataset_id"],
                "name": dataset["name"],
                "purpose": dataset["purpose"],
                "revision": row["revision"],
                "created_at": row["created_at"],
                "labels": labels,
                "references": len(payload.get("references", [])),

                "goal": payload.get("goal") or "",
                "acceptance": [
                    {
                        k: r.get(k)
                        for k in ("words", "kind", "label", "value", "judged_by", "why")
                    }
                    for r in payload.get("acceptance") or []
                ],
                "usage": uses[row["dataset_id"]].get(row["revision"]) or empty(),
                "derived_total": line["derived_total"],
            }
        )
    return {"sources": found}

class FromInput(Model):
    dataset_id: str = Field(
        description="The dataset whose instruction version to copy."
    )
    revision: int | None = Field(None, description="Null copies the latest version.")

def instruction_from(db, dataset_id, body: FromInput, actor):
    """Copy another dataset's instruction (text and label definitions) into this dataset's
    instruction draft; references point at other images and are not copied. Refused over an
    existing draft."""
    dataset_row(db, dataset_id)
    if body.dataset_id == dataset_id:
        raise ApiError(422, "invalid_input", "Choose another dataset")
    row = (
        version_row(db, body.dataset_id, body.revision)
        if body.revision
        else latest_row(db, body.dataset_id)
    )
    if row is None:
        raise not_found("Instruction version")
    check_definitions(json.loads(row["payload_json"])["label_definitions"])
    with db.transaction():
        if plan_draft(db, dataset_id) is not None:
            raise ApiError(
                409,
                "draft_exists",
                "The instruction draft already has changes; save or delete it first",
            )

        start_plan(
            db,
            dataset_id,
            {
                "kind": "other",
                "dataset_id": body.dataset_id,
                "revision": row["revision"],
            },
            actor,
        )
    return {"copied_from": {"dataset_id": body.dataset_id, "revision": row["revision"]}}

@router.get("/instruction-sources")
def get_sources(request: Request, q: str = ""):
    return sources(request.app.state.db, q)

@router.post("/datasets/{dataset_id}/instruction-from", status_code=201)
def post_from(
    request: Request,
    dataset_id: str,
    body: FromInput,
):
    return instruction_from(request.app.state.db, dataset_id, body, who_of(request))
