from fastapi import APIRouter, Query, Request
from fastapi.responses import Response

from . import label_colors, run_queries, settings
from .errors import ApiError
from .shapes import ViewRequest
from .views import create_view, render_view, sized_for_ai, view_response, view_side

router = APIRouter(prefix="/v1")

def db_of(request: Request):
    return request.app.state.db

def ai_size(request: Request, body: ViewRequest):
    """What every AI takes in as it is (views.sized_for_ai)."""
    return sized_for_ai(body, view_side(db_of(request)))

@router.get("/datasets/{dataset_id}/runs")
def list_runs_route(request: Request, dataset_id: str):
    return run_queries.list_runs(db_of(request), dataset_id)

@router.get("/records/{record_id}")
def get_record_route(request: Request, record_id: str):

    return run_queries.get_record(db_of(request), record_id)

@router.get("/runs/{run_id}")
def get_run_route(request: Request, run_id: str):
    return run_queries.get_run(db_of(request), run_id)

@router.get("/runs/{run_id}/results")
def run_results(request: Request, run_id: str):
    return run_queries.list_results(db_of(request), run_id)

@router.get("/results/{result_id}")
def get_result_route(
    request: Request, result_id: str, revision: int | None = Query(None, ge=0)
):
    return run_queries.get_result(db_of(request), result_id, revision)

@router.post("/results/{result_id}/views")
def result_view(request: Request, result_id: str, body: ViewRequest):
    db = db_of(request)
    row = run_queries.result_row(db, result_id)
    data, frame = create_view(
        db,
        row["image_id"],
        ai_size(request, body),
        set_id=row["set_id"],
        result_id=result_id,
        colors=label_colors.of_result(db, row),
    )
    return view_response(data, frame)

@router.post("/images/{image_id}/views")
def image_view(request: Request, image_id: str, body: ViewRequest):
    data, frame = create_view(
        db_of(request),
        image_id,
        ai_size(request, body).model_copy(
            update={"overlay": False, "annotation_ids": None}
        ),
    )
    return view_response(data, frame)

@router.get("/views/{view_id}/image")
def view_image(request: Request, view_id: str):
    return view_response(*render_view(db_of(request), view_id))

@router.get("/masks/{sha256}")
def mask(request: Request, sha256: str):
    if len(sha256) != 64 or any(c not in "0123456789abcdef" for c in sha256):
        raise ApiError(404, "not_found", "Mask does not exist")
    try:
        data = db_of(request).files.read("masks", sha256)
    except FileNotFoundError as exc:
        raise ApiError(404, "not_found", "Mask does not exist") from exc
    return Response(data, media_type="image/png")

@router.get("/settings")
def get_settings(request: Request):
    return _settings_view(settings.read_settings(db_of(request)))

@router.get("/storage")
def get_storage(request: Request):

    return db_of(request).storage()

@router.put("/settings")
def put_settings(request: Request, body: settings.SettingsInput):
    return _settings_view(settings.write_settings(db_of(request), body))

def _settings_view(current):

    return {
        **current,
        "ranges": settings.ranges(),
        "groups": settings.GROUPS,
        "machine": settings.machine(),
    }
