from io import BytesIO
from typing import Annotated

from fastapi import APIRouter, Query, Request
from fastapi.responses import Response
from PIL import Image
from starlette.concurrency import run_in_threadpool

from .datasets import Paths, check_in_dataset
from .drafts import plan_of
from .errors import Model
from .gallery import gallery
from .image_state import image_states
from .images import image_file, scan_paths
from .imaging import rgb, shown_image
from .instructions import latest_basis, latest_row
from .label_colors import ColorsInput, dataset_colors, reset_colors, set_colors
from .label_ids import names_now
from .native_picker import PickedFolder, PickFolderInput, pick_folder
from .progress import progress
from .run_queries import (
    SUCCESS,
    dataset_results,
    of_requirement,
    of_version,
    result_ref,
)
from .run_routes import db_of

router = APIRouter(prefix="/v1")

class ScanInput(Model):
    paths: Paths

def _thumbnail(db, image_id, max_side):
    data, _ = image_file(db, image_id)
    picture = rgb(shown_image(data))
    picture.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    out = BytesIO()
    picture.save(out, format="JPEG", quality=85)
    return out.getvalue()

@router.get("/images/{image_id}/thumbnail")
async def thumbnail(
    request: Request,
    image_id: str,
    max_side: Annotated[int, Query(ge=32, le=2048)] = 320,
):
    data = await run_in_threadpool(_thumbnail, db_of(request), image_id, max_side)

    headers = {"Cache-Control": "max-age=31536000, immutable"}
    return Response(data, media_type="image/jpeg", headers=headers)

@router.post("/local-images/scan")
def scan(request: Request, body: ScanInput):
    from .dataset_import import written_in

    written = next((w for w in map(written_in, body.paths) if w), None)
    if written:

        return {"files": [], "count": 0, "skipped": [], "written": written}
    return {**scan_paths(body.paths), "written": None}

@router.post(
    "/local-images/select",
    response_model=PickedFolder,
    response_model_exclude_unset=True,
)
def select(request: Request, body: PickFolderInput):

    picked = pick_folder(body)
    if body.detect_archive and not picked["cancelled"] and not picked["files"]:

        from .dataset_import import written_in

        picked["exported"] = written_in(picked["directory"]) is not None
    return picked

@router.get("/datasets/{dataset_id}/gallery")
def get_gallery(
    request: Request,
    dataset_id: str,
    view: str = "images",
    record_id: str | None = None,
    write: int | None = None,
    revision: int | None = None,
    blank: bool = False,
):

    db = db_of(request)
    plan = plan_of(db, dataset_id, revision, write, blank)
    return gallery(db, dataset_id, view, plan, record_id)

@router.get("/datasets/{dataset_id}/progress")
def get_progress(request: Request, dataset_id: str):
    return progress(db_of(request), dataset_id)

@router.get("/datasets/{dataset_id}/label-colors")
def get_label_colors(
    request: Request,
    dataset_id: str,
    write: int | None = None,
    revision: int | None = None,
    blank: bool = False,
):

    db = db_of(request)
    if write is None and revision is None and not blank:
        return {"colors": dataset_colors(db, dataset_id)}
    plan = plan_of(db, dataset_id, revision, write, blank)
    names = [d["name"] for d in plan.get("label_definitions", [])]
    found = dataset_colors(db, dataset_id, drawn=names)
    return {"colors": {name: found[name] for name in names}}

@router.put("/datasets/{dataset_id}/label-colors")
def put_label_colors(request: Request, dataset_id: str, body: ColorsInput):
    return set_colors(db_of(request), dataset_id, body)

@router.post("/datasets/{dataset_id}/label-colors/reset")
def post_reset_colors(request: Request, dataset_id: str):
    return reset_colors(db_of(request), dataset_id)

@router.get("/datasets/{dataset_id}/images/{image_id}/results")
def image_results(request: Request, dataset_id: str, image_id: str):
    """Every record's result of one image of the dataset (a run's or a person's fix's), the
    newest record first."""
    db = db_of(request)
    rows = [
        r
        for r in reversed(dataset_results(db, dataset_id))
        if r["image_id"] == image_id
    ]

    check_in_dataset(db, dataset_id, image_id)
    _, states = image_states(db, dataset_id, *latest_basis(db, dataset_id))
    state = states[image_id]
    now = state["now"]["result_id"] if state["now"] else None
    latest = latest_row(db, dataset_id)
    name = names_now(db, dataset_id)
    return {
        "results": [
            {
                **result_ref(db, r, name),
                "now": r["id"] == now,

                "cannot": None
                if r["status"] in SUCCESS
                and latest
                and of_requirement(r, latest["requirement_key"])
                else "failed"
                if r["status"] not in SUCCESS
                else "draft"
                if not of_version(r)
                else "requirement",
            }
            for r in rows
        ]
    }
