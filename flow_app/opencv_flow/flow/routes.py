import copy
import json
import re
from typing import Annotated, Any, Literal
from urllib.parse import quote

from agent_app.actors import PERSON, is_agent, who_of
from agent_app.errors import ApiError, Model, invalid, not_found
from agent_app.screen_words import language_of
from fastapi import APIRouter, File, Form, Query, Request, UploadFile
from fastapi.responses import FileResponse, RedirectResponse, Response
from pydantic import Field

from .. import pictures
from ..table import table
from . import (
    check,
    color_view,
    display_choices,
    display_words,
    experiments,
    functions,
    goals,
    graph,
    history,
    notebook,
    operations,
    output_roles,
    plan_conditions,
    records,
    reports,
    runner,
    store,
    studies,
    study_review,
    survey,
    sweep,
    trial_differences,
)
from . import (
    program_actions as programs,
)

router = APIRouter(prefix="/v1/datasets/{dataset_id}/flow")

def _db(request):
    return store.tables(request.app.state.db)

def _with_check(draft):
    return draft | {"check": check.check(draft["flow"])}

@router.get("")
def get_flow(dataset_id: str, request: Request):
    """The person's draft (checked), the versions, the version in use and the agents'
    drafts."""
    from agent_app.datasets import dataset_row

    db = _db(request)
    dataset_row(db, dataset_id)
    out = store.overview(db, dataset_id)
    if out["draft"]:
        out["draft"] = _with_check(out["draft"])
    return out

class DraftIn(Model):
    flow: dict[str, Any] = Field(description="The whole flow.json.")
    if_updated_at: str | None = Field(
        None,
        description="The draft's updated_at you read; another write since is a 409.",
    )
    reason: str | None = Field(
        None,
        max_length=2000,
        description="Why it is changed: kept with the write, read when the flow is reused.",
    )

@router.put("/draft")
def put_draft(dataset_id: str, body: DraftIn, request: Request):
    """The person's draft written whole (no saving: running it makes a version)."""
    operations.person_only(request)
    draft = store.write(
        _db(request),
        dataset_id,
        lambda _: body.flow,
        PERSON,
        if_updated_at=body.if_updated_at,
        operation={"op": "write"},
        reason=body.reason,
    )
    return _with_check(draft)

class EditIn(Model):
    """One edit a person makes on the diagram (design 6.1): a swap of a step's call for
    another of the table, or the step's arguments."""

    draft: str | None = Field(None, min_length=1, max_length=80)
    expected_write: int | None = Field(None, ge=1)
    revision: int | None = Field(None, ge=1)
    op: Literal["swap", "args"]
    at: str = Field(description="A name the step makes (@6), as sections name it.")
    call: str | None = Field(None, description="swap: the call to put in.")
    args: dict[str, Any] = Field(
        default_factory=dict,
        description="args: the arguments to set; swap: arguments to set besides those kept.",
    )
    if_updated_at: str | None = None
    reason: str | None = Field(
        None,
        max_length=2000,
        description="Why it is changed: kept with the write, read when the flow is reused.",
    )

def locate(steps, ref):
    """(the list holding the step that makes ref, its index), looking into the blocks."""
    for index, step in enumerate(steps):
        if not isinstance(step, dict):
            continue
        if ref in check.step_refs(step) and ("call" in step or check.is_code(step)):
            return steps, index
        found = locate(step.get("steps") or [], ref)
        if found:
            return found
    return None

def edited(flow, body):
    if flow is None:
        raise not_found("Flow")
    flow = copy.deepcopy(flow)
    found = locate(flow.get("steps") or [], body.at)
    if found is None:
        raise not_found(f"A step making {body.at}")
    steps, index = found
    step = steps[index]
    if "call" not in step:
        raise invalid(
            "Only a call of the table is swapped or given arguments on the diagram"
        )
    if body.op == "args":
        step["args"] = (step.get("args") or {}) | body.args
        return flow
    f = table.facts()
    if body.call not in f.calls:
        raise invalid(f"No call {body.call!r} in the table")
    free = {a["name"] for a in f.calls[body.call]["free_args"]}
    kept = {k: v for k, v in (step.get("args") or {}).items() if k in free}
    step["outputs"] = table.swapped_outputs(step.get("outputs") or {}, body.call)
    step["call"] = body.call
    step["args"] = kept | body.args
    return flow

@router.post("/edits")
def post_edit(dataset_id: str, body: EditIn, request: Request):
    """Edit the displayed source. A version seeds a personal draft only
    if no such draft exists. A worker's draft is edited in place as a person,
    just as when explicitly keeping an experiment."""
    operations.person_only(request)
    db = _db(request)
    key = body.draft or store.PERSON_DRAFT
    operation = body.model_dump(
        exclude={"if_updated_at", "reason", "draft", "expected_write", "revision"},
        mode="json",
    )
    if body.draft and body.expected_write is None:
        raise invalid("Specify the displayed write")
    if body.revision and (body.draft or body.expected_write):
        raise invalid("Specify only a draft or a version")
    with db.transaction():
        current = store.draft_row(db, dataset_id, key)
        if body.revision:
            if current:
                raise ApiError(
                    409,
                    "draft_conflict",
                    "下書きがあります。下書きに切り替えてから編集してください。",
                )
            if not store.version_row(db, dataset_id, body.revision):
                raise not_found("Version")
        if body.expected_write and (
            not current or current["write_id"] != body.expected_write
        ):
            raise ApiError(
                409,
                "draft_conflict",
                "下書きが変わりました。最新のフローを確認してください。",
            )
        draft = store.write(
            db,
            dataset_id,
            lambda flow: edited(flow, body),
            PERSON,
            draft=key,
            from_revision=body.revision,
            if_updated_at=body.if_updated_at,
            operation=operation,
            reason=body.reason,
        )
    return _with_check(draft)

class BackIn(Model):
    revision: int = Field(ge=1)
    if_updated_at: str | None = None
    reason: str | None = Field(
        None,
        max_length=2000,
        description="Why it is changed: kept with the write, read when the flow is reused.",
    )

@router.post("/back")
def post_back(dataset_id: str, body: BackIn, request: Request):
    """The person's draft made the content of a version (back to it, or a sibling from it)."""
    operations.person_only(request)
    return _with_check(
        store.back_to(
            _db(request),
            dataset_id,
            body.revision,
            PERSON,
            body.if_updated_at,
            body.reason,
        )
    )

@router.get("/versions/{revision}")
def get_version(dataset_id: str, revision: int, request: Request):
    row = store.version_row(_db(request), dataset_id, revision)
    if row is None:
        raise not_found("Flow version")
    return store.public_version(row)

@router.get("/versions/{revision}/lineage")
def get_lineage(dataset_id: str, revision: int, request: Request):
    """How the version came to be: each version from the first, the writes that made it from
    its parent (by whom, why, what changed) and its last run's counts."""
    return {"versions": store.lineage(_db(request), dataset_id, revision)}

@router.get("/writes")
def get_writes(
    dataset_id: str, request: Request, limit: Annotated[int, Field(ge=1, le=200)] = 50
):
    db = _db(request)
    return {
        "writes": store.history(db, dataset_id, limit),
        "in_use": store.in_use_history(db, dataset_id),
    }

class InUseIn(Model):
    revision: int = Field(ge=1)

@router.put("/in-use")
def put_in_use(dataset_id: str, body: InUseIn, request: Request):
    operations.person_only(request)
    from agent_app.decisions import by_of

    return experiments.select_version(
        _db(request), dataset_id, body.revision, by_of(request)
    )

class RunIn(Model):
    """A run of the person's draft (it becomes a version, design 4), of a version, or of an
    agent's draft (its version is made when it is decided)."""

    revision: int | None = Field(None, ge=1)
    draft: str | None = Field(None, description="An agent's draft; none: the person's.")
    expected_write: int | None = Field(None, ge=1)
    image_ids: list[str] | None = Field(
        None, max_length=10000, description="None: every image of the dataset."
    )

@router.post(programs.RUN.path)
def post_run(dataset_id: str, body: RunIn, request: Request):
    operations.person_only(request)
    db = _db(request)
    if (
        body.revision is None
        and body.draft is None
        and store.draft_row(db, dataset_id) is None
    ):
        raise not_found("Flow draft")
    flow, revision, write_id = _flow_of(db, dataset_id, body.revision, body.draft)
    if revision is not None:
        write_id = None
    if body.expected_write is not None and write_id != body.expected_write:
        raise ApiError(
            409, "draft_conflict", "下書きが変わりました。開き直してください。"
        )
    programs.RUN.require(programs.program(db, dataset_id, flow, action=programs.RUN))
    programs.validate_images(db, dataset_id, body.image_ids)
    if write_id is not None and not body.draft:
        revision = store.version_from_write(db, dataset_id, write_id, None)
    ran = runner.run_images(
        db,
        dataset_id,
        flow,
        body.image_ids,
        revision=revision,
        write_id=write_id,
        actor=PERSON,
        record=body.image_ids is None,
    )
    if write_id is not None and not body.draft:

        history.closed(db, dataset_id, write_id, ran["id"], PERSON)
    return ran

@router.get("/runs")
def get_runs(dataset_id: str, request: Request):
    return {"runs": store.runs_of(_db(request), dataset_id)}

@router.get("/runs/{run_id}")
def get_run(dataset_id: str, run_id: str, request: Request, summary: bool = False):
    if summary:
        return store.run_report(_db(request), dataset_id, run_id)
    return store.run_of(_db(request), dataset_id, run_id)

def _flow_of(db, dataset_id, revision=None, draft=None):
    """(flow, revision, write_id): a version's, else a draft's (the person's when none named),
    else the version in use or the latest."""
    if revision is None and draft is None and store.draft_row(db, dataset_id) is None:
        revision = store.in_use(db, dataset_id) or store.latest_revision(db, dataset_id)
    if revision is not None:
        row = store.version_row(db, dataset_id, revision)
        if row is None:
            raise not_found("Flow version")
        return store.public_version(row)["flow"], revision, row["write_id"]
    row = store.draft_row(db, dataset_id, draft or store.PERSON_DRAFT)
    if row is None:
        raise not_found("Flow draft")
    return store.public_draft(row)["flow"], None, row["write_id"]

class DisplayIn(Model):
    write: int | None = Field(None, ge=1)
    revision: int | None = Field(None, ge=1)
    answer: int | None = Field(None, ge=1)

@router.post("/display-choices")
async def post_display_choices(dataset_id: str, body: DisplayIn, request: Request):
    """Select only offered display ports, on demand for one write or version."""
    operations.person_only(request)
    if (body.write is None) == (body.revision is None):
        raise invalid("Specify a single flow write or revision")
    return await request.app.state.display_choices.get(dataset_id, **body.model_dump())

class LogicIn(Model):
    write: int | None = Field(None, ge=1)
    revision: int | None = Field(None, ge=1)
    run: str | None = None
    language: Literal["ja", "en"] = "ja"

@router.post("/logic-view")
async def post_logic_view(dataset_id: str, body: LogicIn, request: Request):
    """Explain one immutable program. Never create or edit a flow."""
    operations.person_only(request)
    if (body.write is None) == (body.revision is None):
        raise invalid("Specify a single flow write or revision")
    return await request.app.state.logic_views.get(dataset_id, **body.model_dump())

@router.get("/graph")
def get_graph(
    dataset_id: str,
    request: Request,
    revision: Annotated[int | None, Query(ge=1)] = None,
    draft: str | None = None,
    run: str | None = None,
    write: Annotated[int | None, Query(ge=1)] = None,
    answer: Annotated[int | None, Query(ge=1)] = None,
    lang: Literal["ja", "en"] | None = None,
):
    """Resolve links from the plan that produced the displayed run."""
    db = _db(request)
    if write is not None:
        if revision is not None or draft is not None:
            raise invalid("Specify a single flow source")
        pinned = store.write_row(db, dataset_id, write)
        if pinned is None:
            raise not_found("Flow write")
        flow, write_id = json.loads(pinned["flow_json"]), write
    else:
        flow, revision, write_id = _flow_of(db, dataset_id, revision, draft)
    plan = plan_conditions.plan_now(db, dataset_id)
    current = plan_conditions.conditions(plan)
    found = current
    if run:
        plan = records.graph_plan(db, dataset_id, run, write_id, revision)
        if plan is not None:
            found = plan_conditions.conditions(plan)
    checked = check.check(flow)
    drawing = _drawing(flow, found, current, revision, write_id, checked)
    if (lang or language_of(request)) == "en":
        drawing["english"] = display_words.labels(
            flow, plan, store.example_key(db, dataset_id)
        )
    return drawing | {
        "display": display_choices.opening(db, dataset_id, write_id, revision, answer),
        "function_versions": functions.references(flow),
        "output_roles": output_roles.describe(flow, plan),
        "targets": [
            entry["name"]
            for key in ("label_definitions", "output_goals")
            for entry in (plan or {}).get(key) or []
            if entry.get("name")
        ],
        "availability": programs.program(db, dataset_id, flow, report=checked).describe(
            write=write_id, revision=revision
        ),
    }

def _drawing(flow, found, current, revision, write_id, checked=None):
    linked = {
        str(s["id"]): list(
            dict.fromkeys(
                c["words"] for c in found if c["id"] in (s.get("keeps") or [])
            )
        )
        for s in flow.get("sections") or []
        if isinstance(s, dict) and "id" in s
    }
    return {
        "earlier_conditions": {c["id"] for c in found} != {c["id"] for c in current},
        "revision": revision,
        "write_id": write_id,
        "graph": graph.flow_graph(flow),
        "problems": graph.problems(flow, checked or check.check(flow)),

        "departs": plan_conditions.said(flow, found),
        "linked": linked,
    }

@router.get("/writes/{write_id}/graph")
def get_write_graph(dataset_id: str, write_id: int, request: Request):

    row = store.write_row(_db(request), dataset_id, write_id)
    if row is None:
        raise not_found("Flow write")
    return {
        "write_id": write_id,
        "graph": graph.flow_graph(json.loads(row["flow_json"])),
    }

class MovedIn(Model):

    at: str = Field(min_length=1, max_length=512)
    arg: str = Field(min_length=1, max_length=80)
    value: float

class ExperimentIn(Model):
    write: int | None = Field(None, ge=1)
    revision: int | None = Field(None, ge=1)
    moved: list[MovedIn] = Field(min_length=1, max_length=40)

@router.post(programs.COMPARE.path)
def compare_numbers(dataset_id: str, body: ExperimentIn, request: Request):
    operations.person_only(request)
    return experiments.compare(
        _db(request),
        dataset_id,
        body.write,
        body.revision,
        [m.model_dump() for m in body.moved],
    )

@router.get("/outcomes")
def list_outcomes(dataset_id: str, request: Request):
    return {"runs": experiments.options(_db(request), dataset_id)}

@router.get("/reports/{run_id}")
def read_report(dataset_id: str, run_id: str, request: Request):
    _scoped_worker(request, dataset_id)
    return reports.read(_db(request), dataset_id, run_id)

@router.get("/development")
def read_development(dataset_id: str, request: Request):
    from . import development

    _scoped_worker(request, dataset_id)
    return development.entries(_db(request), dataset_id)

@router.get(operations.READ.path)
def get_outcome(
    dataset_id: str, run_id: str, request: Request, image: str | None = None
):
    return experiments.outcome(_db(request), dataset_id, run_id, only_image=image)

@router.post(operations.REPLAY.path)
def replay_run(
    dataset_id: str, run_id: str, body: operations.ReplayIn, request: Request
):
    from . import replay

    return replay.inspect(
        _db(request), dataset_id, run_id, body.image_id, plane=body.plane
    )

@router.get(operations.INSPECT.path)
def read_outcome_value(
    request: Request,
    dataset_id: str,
    run_id: str,
    image: str,
    output: str,
    item: Annotated[int, Query(ge=0)] = 0,
    offset: Annotated[int, Query(ge=0)] = 0,
    plane: Annotated[int | None, Query(ge=0)] = None,
):
    return experiments.selected_output(
        _db(request), dataset_id, run_id, image, output, item, offset, plane
    )

@router.get("/outcomes/{run_id}/plane")
def read_array_plane(
    dataset_id: str,
    run_id: str,
    request: Request,
    image: str,
    output: str,
    plane: Annotated[int, Query(ge=0)],
):
    db = _db(request)
    results = experiments.outcome(db, dataset_id, run_id, only_image=image)["results"]
    if not results or output not in results[0]["outputs"]:
        raise not_found("Output of this run")
    return experiments.array_plane(db, results[0]["outputs"][output], plane)

@router.get("/outcomes/{run_id}/pixel")
def read_pixel(
    dataset_id: str,
    run_id: str,
    request: Request,
    image: str,
    output: str,
    x: Annotated[int, Query(ge=0)],
    y: Annotated[int, Query(ge=0)],
    item: Annotated[int, Query(ge=0)] = 0,
):
    """Unscaled data at one output pixel, before thumbnailing, coloring or overlays."""
    from . import visual_delta

    path = visual_delta.saved_file(
        _db(request), dataset_id, run_id, image, output, item
    )
    array = visual_delta.picture_region(path, [[x, y, 1, 1]])
    pixel = array[y, x].reshape(-1)

    return {"dtype": str(array.dtype), "values": [str(n) for n in pixel]}

class ChangeCountsIn(Model):
    against: str = Field(min_length=1, max_length=100)
    images: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(
        min_length=1, max_length=16
    )
    output: str = Field(min_length=1, max_length=300)
    unit: Literal["pixels", "elements"]
    plane: int | None = Field(None, ge=0)
    channel: int | None = Field(None, ge=0, le=3)

@router.post("/outcomes/{run_id}/changes")
def result_change_counts(
    dataset_id: str, run_id: str, body: ChangeCountsIn, request: Request
):
    from . import visual_delta

    return visual_delta.change_counts(_db(request), dataset_id, run_id, body)

class PixelsIn(Model):
    channel: int | None = Field(None, ge=0, le=3)
    space: color_view.ColorSpace | None = None
    overlay: bool = False
    against: str = Field(min_length=1, max_length=100)
    image: str = Field(min_length=1, max_length=200)
    against_step: str | None = Field(None, max_length=200)
    step: str | None = Field(None, max_length=200)
    output: str | None = Field(None, max_length=300)
    item: int = Field(0, ge=0)

@router.post("/outcomes/{run_id}/pixels")
def changed_pixels(dataset_id: str, run_id: str, body: PixelsIn, request: Request):
    from . import visual_delta

    data, headers = visual_delta.picture(_db(request), dataset_id, run_id, body)
    return Response(data, media_type="image/png", headers=headers)

@router.get("/outcomes/{run_id}/file")
def result_file(
    request: Request,
    dataset_id: str,
    run_id: str,
    image: str,
    output: str,
    item: Annotated[int, Query(ge=0)] = 0,
    view: Literal[
        "file", "binary", "overlay", "preview", "inspection", "stats"
    ] = "file",
    space: color_view.ColorSpace | None = None,
    channel: Annotated[int | None, Query(ge=0, le=3)] = None,
    signed_limit: Annotated[float | None, Query(gt=0, allow_inf_nan=False)] = None,
    box: Annotated[list[int] | None, Query(min_length=4, max_length=4)] = None,
):
    """The original bytes of a final output. Only look up an output that
    actually belongs to this run, on this dataset and this image."""
    from . import visual_delta

    path = visual_delta.saved_file(
        _db(request), dataset_id, run_id, image, output, item
    )
    if view == "stats":
        if not box:
            raise invalid("Choose an area of this output")
        selected = visual_delta.picture_region(path, [box])
        stats = visual_delta.region_values(selected, [box], channel)[0]

        if channel is None and pictures.is_mask(selected):
            x, y, width, height = box
            stats["foreground"] = int(
                (selected[y : y + height, x : x + width] != 0).sum()
            )
        return stats
    if view in ("inspection", "preview"):
        return Response(
            visual_delta.output_view(
                path,
                box,
                2048 if view == "preview" else 1024,
                space=space,
                channel=channel,
                signed_limit=signed_limit,
            ),
            media_type="image/png",
        )
    if view != "file":
        return Response(
            visual_delta.mask_picture(path, view == "overlay"), media_type="image/png"
        )
    return FileResponse(path, media_type="application/octet-stream")

@router.get(operations.RESULTS.path)
def saved_outcomes(
    dataset_id: str,
    run_id: str,
    request: Request,
    against: str | None = None,
    lang: Literal["en", "ja"] | None = None,
):
    from fastapi.responses import StreamingResponse
    from starlette.background import BackgroundTask

    from . import result_export

    stream = result_export.build(
        _db(request),
        dataset_id,
        run_id,
        against,
        en=(lang or language_of(request)) == "en",
    )
    name = "results_" + re.sub(r"[^a-zA-Z0-9_-]", "_", run_id)[:48] + ".zip"
    return StreamingResponse(
        result_export.chunks(stream),
        media_type="application/zip",
        background=BackgroundTask(stream.close),
        headers={
            "Content-Disposition": f'attachment; filename="{name}"',
            "Cache-Control": "no-store",
        },
    )

@router.get("/outcomes/{run_id}/flow")
def ran_graph(dataset_id: str, run_id: str, request: Request):
    """Read the exact logic, wiring and parameters of either side of a comparison."""
    from . import section_checks

    db = _db(request)
    flow = experiments._ran_flow(db, dataset_id, run_id)
    anchor = db.one(
        "SELECT * FROM flow_runs WHERE dataset_id=? AND id=?", (dataset_id, run_id)
    )
    plan = records.plan_for_run(db, anchor)
    current = plan_conditions.conditions(plan_conditions.plan_now(db, dataset_id))
    found = current if plan is None else plan_conditions.conditions(plan)
    judged = store.sections_of(db, run_id)
    return _drawing(flow, found, current, anchor["revision"], anchor["write_id"]) | {
        "output_roles": output_roles.describe(flow, plan),
        "sections": section_checks.summary(flow, judged) if judged else [],
        "plan_fallback": plan is None,
        "plan": (plan or {}).get("text"),
        "outputs": flow.get("results") or {},
        "files": flow.get("files") or {},
    }

@router.post(operations.REPEAT.path)
def try_new_images(
    dataset_id: str,
    run_id: str,
    request: Request,
    files: Annotated[list[UploadFile], File(min_length=1, max_length=1000)],
    name: Annotated[str, Form(min_length=1, max_length=100)],
    generated: Annotated[bool, Form()] = False,
    note: Annotated[str, Form(max_length=1024)] = "",
):
    operations.person_only(request)
    from agent_app.decisions import by_of
    from agent_app.routes import selected_files

    return experiments.new_images(
        _db(request),
        dataset_id,
        run_id,
        by_of(request),
        selected_files(request, files),
        name,
        generated,
        note,
    )

@router.post(operations.FORK.path)
def experiment_draft(dataset_id: str, run_id: str, request: Request):
    """An explicit fork. Viewing a previous run never updates any draft."""
    operations.person_only(request)
    return experiments.fork(_db(request), dataset_id, run_id)

@router.get("/outcomes/{run_id}/difference")
def compare_programs(dataset_id: str, run_id: str, against: str, request: Request):
    return experiments.difference(_db(request), dataset_id, against, run_id)

@router.post(operations.COMPARE_ALL.path)
def compare_all(dataset_id: str, run_id: str, request: Request):
    operations.person_only(request)
    return experiments.compare_all(_db(request), dataset_id, run_id)

@router.post(operations.SELECT.path)
def select_run(
    dataset_id: str,
    run_id: str,
    body: operations.SelectIn,
    request: Request,
    chat: int | None = None,
):
    operations.person_only(request)
    from agent_app.decisions import by_of

    return experiments.select(
        _db(request), dataset_id, run_id, body.in_use, by_of(request), chat
    )

class LookIn(Model):

    compare: bool = Field(
        False,
        description="Fingerprint every output of each function, including all loop iterations.",
    )
    image_id: str = Field(max_length=200)
    revision: int | None = Field(None, ge=1)
    draft: str | None = None
    write: int | None = Field(None, ge=1)
    moved: list[MovedIn] | None = Field(None, max_length=40)

class KeptIn(Model):

    draft: str | None = Field(None, min_length=1, max_length=80)
    revision: int | None = Field(None, ge=1)
    experiment: str | None = Field(None, max_length=100)
    moved: list[MovedIn] = Field(min_length=1, max_length=40)
    reason: str | None = Field(None, max_length=2000)

@router.post(operations.KEEP.path)
def post_kept(dataset_id: str, body: KeptIn, request: Request):
    operations.person_only(request)
    db = _db(request)
    key = body.draft or store.PERSON_DRAFT
    mine = key == store.PERSON_DRAFT
    if not mine and store.draft_row(db, dataset_id, key) is None:
        raise not_found("Flow draft")
    moved = [m.model_dump() for m in body.moved]
    was = []

    def change(flow):
        if flow is None:
            raise not_found("Flow")
        was.extend(m["was"] for m in experiments.parameters(flow, moved))
        try:
            return survey.with_values(flow, moved)
        except ValueError as error:
            raise invalid(str(error)) from error

    start = body.revision if mine and store.draft_row(db, dataset_id) is None else None
    grounds = []
    with db.transaction():
        if body.experiment:
            trial = experiments.outcome(db, dataset_id, body.experiment)
            tested_run = operations.run_row(db, dataset_id, body.experiment)
            facts = operations.facts(db, tested_run, moved=trial.get("moved"))
            operations.KEEP.require(facts)
            tested = [{k: m[k] for k in ("at", "arg", "value")} for m in trial["moved"]]
            if tested != moved:
                raise invalid("試した値が変わりました。再度比較してください。")
            if (
                facts.revision is not None and (start != facts.revision or not mine)
            ) or (
                facts.revision is None
                and (facts.draft != key or body.revision is not None)
            ):
                raise ApiError(409, "draft_conflict", "実験の元と反映先が違います。")
            grounds = [(trial["trial"]["id"], trial["trial"]["variant"])]
        draft = store.write(
            db,
            dataset_id,
            change,
            PERSON,
            draft=key,
            from_revision=start,
            grounds=grounds,
            operation={"op": "kept", "moved": moved},
            reason=body.reason,
        )
    change = store.change_of_write(db, draft["write_id"])
    if not mine:
        _tell_worker(db, dataset_id, key, change, draft, moved, was, body.reason)

    out = _with_check(draft)
    return out | {
        "change_id": change["id"] if change else None,
        "availability": programs.program(
            db, dataset_id, draft["flow"], report=out["check"]
        ).describe(write=draft["write_id"]),
    }

def _tell_worker(db, dataset_id, key, change, draft, moved, was, reason):

    from agent_app.agent_chat import add
    from agent_app.agents import AGENTS

    if key not in AGENTS:
        return
    numbers = [
        {"at": m["at"], "arg": m["arg"], "from": before, "to": m["value"]}
        for m, before in zip(moved, was)
    ]
    title = ", ".join(f"{n['at']} {n['arg']} {n['from']} → {n['to']}" for n in numbers)
    add(
        db,
        dataset_id,
        key,
        "note",
        "flow_kept",
        data={
            "note": "flow_kept",
            "title": title,
            "change_id": change["id"] if change else None,
            "write_id": draft["write_id"],
            "numbers": numbers,
            "reason": (reason or "").strip() or None,
        },
    )

class LookPlaneIn(LookIn):
    ref: str = Field(min_length=1, max_length=512)
    index: int = Field(ge=0)
    key: str = Field(min_length=64, max_length=64)

@router.post("/looks/plane")
def post_look_plane(dataset_id: str, body: LookPlaneIn, request: Request):
    if (body.write is None) == (body.revision is None) or body.draft is not None:
        raise invalid("Specify the original write or version of this preview")
    return post_look(dataset_id, body, request)

@router.post("/looks")
def post_look(dataset_id: str, body: LookIn, request: Request):
    db = _db(request)
    if body.image_id not in runner.dataset_images(db, dataset_id):
        raise not_found("Image of the dataset")
    if body.write is not None:

        row = store.write_row(db, dataset_id, body.write)
        if row is None:
            raise not_found("Flow write")
        flow, revision, write_id = json.loads(row["flow_json"]), None, body.write
    else:
        flow, revision, write_id = _flow_of(db, dataset_id, body.revision, body.draft)
    flow = _moved(flow, body.moved)
    if isinstance(body, LookPlaneIn):
        return runner.look(db, dataset_id, flow, body.image_id, plane=body)
    seen = runner.look(db, dataset_id, flow, body.image_id, compare=body.compare)
    return seen | {
        "moved": [m.model_dump() for m in body.moved or []],
        "revision": revision,
        "write_id": write_id,
        "graph": graph.flow_graph(flow, seen["pictures"]),
    }

def _moved(flow, moved):
    if not moved:
        return flow
    try:
        return survey.with_values(flow, [m.model_dump() for m in moved])
    except ValueError as exc:
        raise invalid(str(exc)) from exc

class SamplesFoundIn(Model):
    revision: int | None = Field(None, ge=1)
    draft: str | None = None
    moved: list[MovedIn] | None = Field(None, max_length=40)

@router.post("/samples-found")
def post_samples_found(dataset_id: str, body: SamplesFoundIn, request: Request):

    db = _db(request)
    flow, _, _ = _flow_of(db, dataset_id, body.revision, body.draft)
    flow = _moved(flow, body.moved)
    found = check.check(flow)
    if not found["ok"]:
        raise invalid(
            "The flow does not pass its check", problems=found["problems"][:20]
        )
    return {"found": survey.samples_found(db, dataset_id, flow)}

def _who(request):
    """(who writes, whose draft): a worker of the talk writes its own draft (its key), a person
    theirs (design 6.2)."""
    from agent_app.actors import agent
    from agent_app.authority import caller_of

    caller = caller_of(request.headers)
    if caller.kind == "agent" and caller.agent:
        return agent(caller.agent), caller.agent
    return PERSON, store.PERSON_DRAFT

def _mine(db, dataset_id, key):
    """(flow, where it is from, the draft row or None): the caller's draft, else the person's,
    else the version in use or the latest."""
    row = store.draft_row(db, dataset_id, key)
    if row is not None:
        return store.public_draft(row)["flow"], "mine", row
    if key != store.PERSON_DRAFT and store.draft_row(db, dataset_id) is not None:
        return (
            store.public_draft(store.draft_row(db, dataset_id))["flow"],
            "person",
            None,
        )
    revision = store.in_use(db, dataset_id) or store.latest_revision(db, dataset_id)
    if revision is None:
        return None, None, None
    return (
        store.public_version(store.version_row(db, dataset_id, revision))["flow"],
        (f"version {revision}"),
        None,
    )

@router.get("/mine")
def get_mine(dataset_id: str, request: Request):
    """The caller's draft (else the person's, else the version now) and its check."""
    db = _db(request)
    _, key = _who(request)
    flow, source, row = _mine(db, dataset_id, key)
    if flow is None:
        return {
            "draft": key,
            "source": None,
            "flow": None,
            "note": "No flow yet: write one",
        }
    out = {"draft": key, "source": source, "flow": flow, "check": check.check(flow)}
    out["availability"] = programs.program(
        db, dataset_id, flow, report=out["check"], worker=key, own=row is not None
    ).describe(worker=True)
    if row is not None:
        out |= {"updated_at": row["updated_at"], "write_id": row["write_id"]}
    return out

class MineEditIn(Model):
    op: Literal["write", "swap", "args", "outline", "section"]
    reason: str = Field(min_length=1, max_length=2000)
    flow: dict[str, Any] | None = None
    at: str | None = None
    call: str | None = None
    args: dict[str, Any] = Field(default_factory=dict)

    sections: list[dict[str, Any]] | None = Field(None, max_length=50)
    departs: list[dict[str, Any]] | None = Field(None, max_length=100)
    results: dict[str, str] | None = None
    inputs: dict[str, Any] | None = None

    steps: list[dict[str, Any]] | None = Field(None, max_length=200)
    files: dict[str, str] | None = None
    reuse: list[str] = Field(default_factory=list, max_length=50)

    because: list[str] = Field(default_factory=list, max_length=20)
    trial: "TrialPick | None" = None

class TrialPick(Model):
    id: str = Field(min_length=1, max_length=80)
    variant: int | None = Field(None, ge=0)

MineEditIn.model_rebuild()

def _because(db, dataset_id, refs, found, needed):

    plan = plan_conditions.plan_now(db, dataset_id) or {}
    if needed and not refs:
        if not found and not plan.get("goal"):
            raise invalid(
                "because: the plan has no conditions and no goal yet, so nothing says what"
                " the flow is for: write the plan first (draft_write)"
            )
        raise invalid(
            "because: what this change is for, at least one: a finding's id (finding_write:"
            " what you saw wrong, on which image and section), a condition of the plan (its"
            " id, c-...) or goal (the plan's goal)",
            conditions=found[:40],
        )
    known = (
        {f["id"] for f in store.findings(db, dataset_id, ids=refs)} if refs else set()
    )
    allowed = (
        known | {c["id"] for c in found} | ({"goal"} if plan.get("goal") else set())
    )
    if unknown := [r for r in refs if r not in allowed]:
        raise invalid(
            "because: not a finding of this dataset, a condition of the plan now, nor goal"
            " (when the plan has one)",
            unknown=unknown,
        )
    return list(dict.fromkeys(refs))

def _grounds(db, dataset_id, pick):
    """[(trial id, variant)] of the trial a write stood on, checked."""
    if pick is None:
        return []
    trial = store.trials(db, dataset_id, ids=[pick.id])
    if not trial:
        raise invalid("trial: not a trial of this dataset", trial=pick.id)
    if pick.variant is not None and pick.variant >= len(trial[0]["variants"]):
        raise invalid(
            f"trial: its variants are 0 to {len(trial[0]['variants']) - 1}",
            trial=pick.id,
        )
    return [(pick.id, pick.variant)]

IMAGE_INPUT = {"info": "bgr_image", "unit": "image", "attrs": {}}

def in_section_order(flow):
    """The steps of each section together, the sections in their order (an earlier section
    gives what a later one takes), the steps of no section after them."""
    placed, ordered = set(), []
    for section in flow.get("sections") or []:
        for step in check.section_steps(flow, section):
            if id(step) not in placed:
                placed.add(id(step))
                ordered.append(step)
    rest = [s for s in flow.get("steps") or [] if id(s) not in placed]
    return {**flow, "steps": ordered + rest}

def _promise(section):
    """What a section takes and gives, the kinds without their words."""
    gives = section.get("gives")
    return (
        section.get("takes"),
        {
            ref: check.gives_spec(spec) if isinstance(spec, dict) else spec
            for ref, spec in gives.items()
        }
        if isinstance(gives, dict)
        else gives,
    )

def outline_written(flow, body):

    if not body.sections:
        raise invalid("outline needs sections")
    flow = copy.deepcopy(flow) if flow else {"files": {}}
    old = {s.get("id"): s for s in flow.get("sections") or [] if isinstance(s, dict)}
    sections, steps, held = [], [], set()
    for given in body.sections:
        section = copy.deepcopy(given)
        before = old.get(section.get("id"))
        same = before is not None and _promise(before) == _promise(section)
        named = check.section_steps(flow, section) if section.get("steps") else []
        kept = [
            step
            for step in named or (check.section_steps(flow, before) if same else [])
            if id(step) not in held
        ]
        held |= {id(step) for step in kept}
        section["steps"] = [ref for step in kept for ref in check.step_refs(step)]
        sections.append(section)
        steps += kept
    flow |= {
        "inputs": body.inputs or flow.get("inputs") or {"image": IMAGE_INPUT},
        "sections": sections,
        "steps": steps,
        "results": body.results
        if body.results is not None
        else flow.get("results") or {},
        "departs": body.departs
        if body.departs is not None
        else flow.get("departs") or [],
    }
    return flow

def section_written(flow, body):

    if flow is None:
        raise not_found("Flow")
    if body.steps is None or not body.at:
        raise invalid("section needs at (a section's id) and steps")
    flow = copy.deepcopy(flow)
    found = [
        s
        for s in flow.get("sections") or []
        if isinstance(s, dict) and s.get("id") == body.at
    ]
    if not found:
        raise not_found(f"A section {body.at!r}")
    [section] = found
    old = {id(step) for step in check.section_steps(flow, section)}

    elsewhere = set(flow.get("inputs") or {})
    for step in flow.get("steps") or []:
        if isinstance(step, dict) and id(step) not in old:
            elsewhere |= check.within(step)
    taken = sorted(
        {
            ref
            for step in body.steps
            if isinstance(step, dict)
            for ref in check.within(step)
        }
        & elsewhere
    )
    if taken:
        free = 1 + max(
            (int(r[1:]) for r in elsewhere if re.fullmatch(r"@\d+", r)), default=0
        )
        raise invalid(
            f"steps: {', '.join(taken)} named already outside the section; name its"
            f" values apart (from @{free} on)"
        )
    flow["steps"] = [
        s for s in flow.get("steps") or [] if id(s) not in old
    ] + body.steps
    section["steps"] = [
        ref
        for step in body.steps
        if isinstance(step, dict)
        for ref in check.step_refs(step)
    ]
    flow["files"] = (flow.get("files") or {}) | (body.files or {})
    return in_section_order(flow)

def _job(request):

    return request.headers.get("x-annotation-job") or None

def _scoped_worker(request, dataset_id):
    actor, _ = _who(request)
    if is_agent(actor) and request.headers.get("x-annotation-dataset") != dataset_id:
        raise invalid("Choose the current dataset")
    return is_agent(actor)

@router.get("/functions")
def read_functions(
    dataset_id: str,
    request: Request,
    q: str = "",
    history: bool = False,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    worker = _scoped_worker(request, dataset_id)
    return functions.search(_db(request), dataset_id, q, history, worker, offset)

@router.get("/functions/{version}")
def function_source(dataset_id: str, version: str, request: Request):
    if _scoped_worker(request, dataset_id):
        raise ApiError(403, "agent_scope", "Search interfaces only")
    return functions.detail(_db(request), dataset_id, version)

@router.post("/functions/{version}")
def pin_function(dataset_id: str, version: str, request: Request):
    if _scoped_worker(request, dataset_id):
        raise ApiError(
            403, "agent_scope", "Only the person can attach a library version"
        )
    return functions.pin(_db(request), dataset_id, version)

@router.get("/notebook")
def read_notebook(
    dataset_id: str,
    request: Request,
    q: str = "",
    kind: Literal["all", "chat", "note", "saved", "open"] = "all",
    offset: Annotated[int, Query(ge=0)] = 0,
    source: str = "",
):
    worker = _scoped_worker(request, dataset_id)
    return notebook.search(_db(request), dataset_id, q, kind, offset, source, worker)

@router.post("/notebook")
def bookmark(dataset_id: str, body: notebook.Bookmark, request: Request):
    actor, _ = _who(request)
    if is_agent(actor):
        raise ApiError(
            403, "agent_scope", "Only the person can mark a question resolved"
        )
    return notebook.mark(_db(request), dataset_id, body)

@router.get("/similar")
def related_flows(
    dataset_id: str, request: Request, q: str = Query("", max_length=200)
):
    from .related import similar

    actor, _ = _who(request)
    if is_agent(actor) and request.headers.get("x-annotation-dataset") != dataset_id:
        raise invalid("Use the current dataset")
    return similar(_db(request), dataset_id, q, links=not is_agent(actor))

@router.get("/study")
def read_study(
    dataset_id: str,
    request: Request,
    revision: int | None = None,
    draft: str | None = None,
):
    db = _db(request)
    actor, key = _who(request)
    if is_agent(actor):
        if request.headers.get("x-annotation-dataset") != dataset_id:
            raise invalid("Choose the current dataset")
        draft = key if store.draft_row(db, dataset_id, key) else None
        if (
            not draft
            and not store.draft_row(db, dataset_id)
            and not store.latest_revision(db, dataset_id)
        ):
            return studies.summary(db, dataset_id, None)
    _, _, write = _flow_of(db, dataset_id, revision, draft)
    return studies.summary(db, dataset_id, write)

@router.post("/study", status_code=201)
def record_study(dataset_id: str, body: studies.Assessment, request: Request):
    return _goal_event(dataset_id, body, request, studies.record)

@router.get("/study/review")
def study_index(dataset_id: str, write: int, request: Request):
    db = _db(request)
    return {
        "series": _with_steps(db, dataset_id, study_review.index(db, dataset_id, write))
    }

@router.get("/study/review/{trial_id}")
def review_evidence(
    dataset_id: str,
    trial_id: str,
    request: Request,
    image_id: str | None = None,
    output: str | None = None,
    reference: float | None = None,
    latest: str | None = None,
    write: int | None = None,
):
    return study_review.evidence(
        _db(request), dataset_id, trial_id, image_id, output, reference, latest, write
    )

@router.get("/goals")
def goal_history(dataset_id: str, request: Request):
    from agent_app.datasets import dataset_row

    actor, _ = _who(request)
    if is_agent(actor) and request.headers.get("x-annotation-dataset") != dataset_id:
        raise invalid("This history is scoped to the current dataset")
    db = _db(request)
    dataset_row(db, dataset_id)
    return goals.history(db, dataset_id)

@router.get("/goals/search/{search_id}/contrast")
def propose_contrast(dataset_id: str, search_id: int, request: Request):
    actor, _ = _who(request)
    if is_agent(actor) and request.headers.get("x-annotation-dataset") != dataset_id:
        raise invalid("Use the current dataset")
    return goals.contrast(_db(request), dataset_id, search_id)

def _goal_event(dataset_id, body, request, record):
    if body.dataset_id != dataset_id:
        raise invalid("Choose the current dataset")
    actor, _ = _who(request)
    if is_agent(actor) and request.headers.get("x-annotation-dataset") != dataset_id:
        raise invalid("This goal is scoped to the current dataset")
    return record(_db(request), actor, _job(request), body)

@router.post("/goals", status_code=201)
def make_goal(dataset_id: str, body: goals.Plan, request: Request):
    return _goal_event(dataset_id, body, request, goals.open_goal)

@router.post("/goals/search")
def search_measurements(dataset_id: str, body: goals.Search, request: Request):
    return _goal_event(dataset_id, body, request, goals.search)

@router.post("/goals/review")
def close_goal(dataset_id: str, body: goals.Review, request: Request):
    return _goal_event(dataset_id, body, request, goals.review)

@router.post("/mine")
def post_mine(dataset_id: str, body: MineEditIn, request: Request):
    """A write of the caller's draft: the whole flow, a swap or arguments, with why."""
    db = _db(request)
    actor, key = _who(request)

    found = plan_conditions.conditions(plan_conditions.plan_now(db, dataset_id))
    because = _because(db, dataset_id, body.because, found, is_agent(actor))
    grounds = _grounds(db, dataset_id, body.trial)

    start = (
        None if store.draft_row(db, dataset_id, key) else _mine(db, dataset_id, key)[0]
    )
    if body.op == "write":
        if not body.flow:
            raise invalid("write needs flow")
        change = lambda _: body.flow
        operation = {"op": "write"}
    elif body.op in ("outline", "section"):
        written = outline_written if body.op == "outline" else section_written

        def change(flow):
            return written(start if start is not None else flow, body)

        operation = {"op": body.op} | ({"at": body.at} if body.op == "section" else {})
    else:
        edit = EditIn(op=body.op, at=body.at or "", call=body.call, args=body.args)

        def change(flow):
            return edited(start if start is not None else flow, edit)

        operation = edit.model_dump(exclude={"if_updated_at", "reason"}, mode="json")
    if body.reuse:
        if body.op not in ("section", "write"):
            raise invalid("Reuse needs a section or full flow")
        operation["reuse"] = functions.resolve_pins(db, dataset_id, body.reuse)

    def apply(previous):
        next_flow = change(previous)
        functions.attach(
            db,
            dataset_id,
            operation.get("reuse"),
            next_flow,
            body.steps if body.op == "section" else next_flow.get("steps"),
            (start if start is not None else previous or {}).get("files")
            if body.op == "section"
            else None,
        )
        return next_flow

    draft = store.write(
        db,
        dataset_id,
        apply,
        actor,
        draft=key,
        operation=operation,
        reason=body.reason,
        job_id=_job(request),
        because=because,
        grounds=grounds,
    )
    out = _with_check(draft)
    out["availability"] = programs.program(
        db, dataset_id, out["flow"], report=out["check"], worker=key
    ).describe(worker=True)
    if found and is_agent(actor):

        out["plan"] = {
            "conditions": found,
            "unplaced": plan_conditions.placement_problems(draft["flow"], found),
        }
    return out

class MineRunIn(Model):
    image_ids: list[str] | None = Field(None, max_length=10000)

@router.post(programs.RUN.worker_path)
def post_mine_run(dataset_id: str, body: MineRunIn, request: Request):
    """The caller's draft run on the images: a worker's makes no version (decided in the talk),
    a person's does (as post_run)."""
    db = _db(request)
    actor, key = _who(request)
    row = store.draft_row(db, dataset_id, key)
    if row is None:
        raise not_found("Your draft of the flow (write one first)")
    flow = store.public_draft(row)["flow"]
    facts = programs.program(
        db,
        dataset_id,
        flow,
        worker=key if is_agent(actor) else None,
        action=programs.RUN,
    )
    programs.RUN.require(facts, record=body.image_ids is None)
    programs.validate_images(db, dataset_id, body.image_ids)
    revision = (
        store.version_from_write(db, dataset_id, row["write_id"], None)
        if key == store.PERSON_DRAFT
        else None
    )
    return runner.run_images(
        db,
        dataset_id,
        flow,
        body.image_ids,
        revision=revision,
        write_id=row["write_id"],
        actor=actor,
        record=body.image_ids is None,
        job_id=_job(request),
    )

@router.get("/mine/run")
def get_mine_run(dataset_id: str, request: Request):
    """The last run of the caller's draft."""
    db = _db(request)
    _, key = _who(request)
    row = db.one(
        "SELECT r.id FROM flow_runs r JOIN flow_draft_writes w ON w.id = r.write_id"
        " WHERE r.dataset_id=? AND w.draft=? AND r.trial_id IS NULL"
        " ORDER BY r.started_at DESC LIMIT 1",
        (dataset_id, key),
    )
    if row is None:
        raise not_found("A run of your draft")
    return store.run_of(db, dataset_id, row["id"])

class MineLookIn(Model):
    image_id: str = Field(max_length=200)

@router.post("/mine/looks")
def post_mine_look(dataset_id: str, body: MineLookIn, request: Request):
    """One image through the caller's draft (else the person's, else the version now)."""
    db = _db(request)
    if body.image_id not in runner.dataset_images(db, dataset_id):
        raise not_found("Image of the dataset")
    _, key = _who(request)
    flow, source, _row = _mine(db, dataset_id, key)
    if flow is None:
        raise not_found("A flow (write one first)")
    return runner.look(db, dataset_id, flow, body.image_id) | {
        "source": source,
        "result_refs": flow.get("results", {}),
        "revision": None,
    }

class MineSweepIn(Model):
    at: str = Field(min_length=1, max_length=512)
    arg: str = Field(min_length=1, max_length=80)
    values: Annotated[list[float], Field(min_length=1, max_length=sweep.VALUES_MAX)]
    image_ids: list[str] | None = Field(None, max_length=10000)

    show: str | None = Field(None, min_length=1, max_length=120)
    show_images: list[str] | None = Field(None, max_length=sweep.SHEET_IMAGES)

class SweepIn(MineSweepIn):
    held: list[MovedIn] = Field(default_factory=list, max_length=39)
    expected_write: int | None = Field(None, ge=1)
    revision: int | None = Field(None, ge=1)
    draft: str | None = None

@router.post(programs.SWEEP.path)
def post_sweep(dataset_id: str, body: SweepIn, request: Request):
    """A sweep (post_mine_sweep) of a version or a draft, as the screen shows it (the step's
    side: 範囲を調べる)."""
    db = _db(request)
    flow, revision, write_id = _flow_of(db, dataset_id, body.revision, body.draft)
    if body.expected_write is not None and write_id != body.expected_write:
        raise ApiError(
            409, "draft_conflict", "下書きが変わりました。開き直してください。"
        )
    shown = (
        str(revision)
        if revision is not None
        else f"worker:{body.draft}"
        if body.draft
        else "draft"
    )
    keep = {
        "flow": shown,
        "revision": revision,
        "write_id": write_id,
        "actor": _who(request)[0],
        "job_id": None,
    }
    if body.held:
        changes = [m.model_dump() for m in body.held]
        keep["held"] = experiments.held_parameters(flow, body.at, body.arg, changes)
        flow = _moved(flow, body.held)
    swept = _swept(db, dataset_id, flow, body, keep)
    return swept | {"revision": revision, "write_id": write_id}

@router.get("/sweeps/{trial_id}/differences")
def sweep_differences(
    dataset_id: str,
    trial_id: str,
    request: Request,
    image_id: str | None = None,
    output: str | None = None,
    reference: float | None = Query(default=None, allow_inf_nan=False),
    box: Annotated[list[int] | None, Query(min_length=4, max_length=4)] = None,
):
    return trial_differences.for_trial(
        _db(request),
        dataset_id,
        trial_id,
        image_id=image_id,
        output=output,
        reference=reference,
        box=box,
    )

@router.get("/sweeps/{trial_id}/matrix")
def sweep_matrix(dataset_id: str, trial_id: str, request: Request):
    return experiments.matrix(_db(request), dataset_id, trial_id)

@router.post("/sweeps/{trial_id}/all")
def expand_sweep(dataset_id: str, trial_id: str, request: Request):
    """Repeat a sample on all current images. Use the trial's immutable write,
    even if a newer draft or an entirely different version is on the screen."""
    db = _db(request)
    found = store.trials(db, dataset_id, kind="range", ids=[trial_id])
    if not found or "now" not in found[0]["answer"]:
        raise not_found("Range")
    trial = found[0]
    flow = sweep.trial_flow(db, dataset_id, trial)
    if not flow:
        raise not_found("Flow")
    values = [
        v["change"]["value"]
        for v in trial["variants"]
        if v["change"]["value"] != trial["answer"]["now"]
    ]
    if not 0 < len(values) <= sweep.VALUES_MAX:
        raise invalid(f"Expected 1 to {sweep.VALUES_MAX} alternatives")
    body = MineSweepIn(at=trial["at"], arg=trial["arg"], values=values)
    keep = {k: trial[k] for k in ("flow", "revision", "write_id")}
    if trial["answer"].get("held"):
        keep["held"] = trial["answer"]["held"]
    return _swept(
        db, dataset_id, flow, body, keep | {"actor": _who(request)[0], "job_id": None}
    )

class MatrixPreviewIn(Model):
    output: str = Field(min_length=1)
    images: list[str] = Field(min_length=1, max_length=12)

@router.post("/sweeps/{trial_id}/previews")
def sweep_previews(
    dataset_id: str, trial_id: str, body: MatrixPreviewIn, request: Request
):
    """The selected output for one page of a recorded range. Does not run the flow."""
    return experiments.matrix_previews(
        _db(request), dataset_id, trial_id, body.output, body.images
    )

@router.get("/sweeps")
def get_sweeps(
    dataset_id: str,
    request: Request,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    trial_id: Annotated[str | None, Query(min_length=1)] = None,
):

    db = _db(request)
    return {
        "sweeps": _with_steps(
            db,
            dataset_id,
            store.sweeps(
                db, dataset_id, ids=[trial_id] if trial_id else None, limit=limit
            ),
        )
    }

def _with_steps(db, dataset_id, kept):

    flows = {}
    out = []
    for s in kept:
        key = (s["write_id"], s["revision"])
        if key not in flows:
            flows[key] = sweep.trial_flow(db, dataset_id, s)
        flow = flows[key]
        out.append(
            s | {"step": _step_said(flow, s["at"])} if flow and "step" not in s else s
        )
    return out

@router.get("/trials")
def get_trials(
    dataset_id: str,
    request: Request,
    kind: Literal["range", "way", "before_after"] | None = None,
    trial_id: str | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
):

    db = _db(request)
    trials = store.trials(
        db, dataset_id, kind, ids=[trial_id] if trial_id else None, limit=limit
    )
    if trial_id and trials and trials[0]["kind"] == "way":
        trials[0]["view"] = sweep.way_view(db, dataset_id, trials[0])
    return {"trials": trials}

@router.get("/trials/{trial_id}/picture")
def get_trial_picture(
    dataset_id: str,
    trial_id: str,
    request: Request,
    value: float,
    image: Annotated[str, Query(min_length=1, max_length=1024)],
):

    from agent_app.images import image_names

    db = _db(request)
    [trial] = store.trials(db, dataset_id, "range", ids=[trial_id]) or [None]
    if trial is None:
        raise not_found("Range trial")
    tried = [v["change"]["value"] for v in trial["variants"]]
    if (found := next((v for v in tried if v == value), None)) is None:
        raise not_found("Value of this trial")
    ids = trial["image_ids"] or runner.dataset_images(db, dataset_id)
    labels = trial["answer"].get("image_labels") or image_names(db, ids)
    chosen = [i for i in ids if labels.get(i) == image]
    if len(chosen) != 1:
        raise not_found("Image of this trial")
    try:
        url = sweep.cell_picture(db, dataset_id, trial, found, chosen[0])
    except ValueError as exc:
        raise invalid(str(exc)) from None
    return RedirectResponse(url, status_code=307)

class TrialValueIn(Model):
    value: float

@router.post("/trials/{trial_id}/values")
def post_trial_value(
    dataset_id: str, trial_id: str, body: TrialValueIn, request: Request
):

    db = _db(request)
    [trial] = store.trials(db, dataset_id, "range", ids=[trial_id]) or [None]
    if trial is None:
        raise not_found("Range trial")
    if len(trial["variants"]) > sweep.VALUES_MAX * 2:
        raise invalid(f"A range keeps at most {sweep.VALUES_MAX * 2} values")
    try:
        sweep.add_value(db, dataset_id, trial, body.value, actor=_who(request)[0])
    except ValueError as exc:
        raise invalid(str(exc)) from exc
    return _with_steps(db, dataset_id, store.sweeps(db, dataset_id, ids=[trial_id]))[0]

@router.get("/trials/{trial_id}/images/{image_id}")
def get_trial_image(dataset_id: str, trial_id: str, image_id: str, request: Request):

    db = _db(request)
    [trial] = store.trials(db, dataset_id, "range", ids=[trial_id]) or [None]
    if trial is None:
        raise not_found("Range trial")
    if image_id not in runner.dataset_images(db, dataset_id):
        raise not_found("Image of the dataset")
    return history.trial_image(db, trial, image_id)

class FindingIn(Model):

    image_id: str = Field(min_length=1, max_length=200)
    section: str = Field(min_length=1, max_length=80, description="The section's id.")
    step: str | None = Field(
        None, max_length=40, description="A step of the section (@6), when it is one."
    )
    box: list[float] | None = Field(
        None,
        min_length=4,
        max_length=4,
        description="Where on the image: [x, y, w, h] in its pixels; none: the image.",
    )
    text: str = Field(min_length=1, max_length=1000, description="What is wrong.")
    flow_run: str | None = Field(
        None,
        max_length=80,
        description="The run it was seen in (a trial variant's too); none: the last run of"
        " the caller's draft on the image, else of any flow of the dataset.",
    )
    trial: str | None = Field(
        None,
        max_length=80,
        description="A range's trial (a sweep's kept): seen at one of its values, in that"
        " value's run.",
    )
    value: float | None = Field(
        None, description="With trial: the value it was seen at."
    )

@router.post("/findings")
def post_finding(dataset_id: str, body: FindingIn, request: Request):
    """A finding written by a worker (in its answer) or a person; what it names is checked
    against the run it was seen in: the image is in the run, the section and step in its
    flow, the place in the image."""
    from agent_app.images import image_info

    db = _db(request)
    _, key = _who(request)
    if body.image_id not in runner.dataset_images(db, dataset_id):
        raise not_found("Image of the dataset")
    run_id = _seen_in(db, dataset_id, key, body)
    flow = _flow_run(db, dataset_id, run_id)
    sections = {
        str(s.get("id")): s for s in flow.get("sections") or [] if isinstance(s, dict)
    }
    if body.section not in sections:
        raise invalid(
            f"section: no section {body.section!r} in the flow of that run",
            sections=list(sections),
        )
    if body.step is not None:
        step = sweep.step_at(flow.get("steps"), body.step)
        if step is None or not set(check.step_refs(step)) & set(
            sections[body.section].get("steps") or []
        ):
            raise invalid(
                f"step: {body.step} is not a step of section {body.section}",
                steps=sections[body.section].get("steps") or [],
            )
    if body.box is not None:
        x, y, w, h = body.box
        info = image_info(db, body.image_id)
        if not (
            x >= 0
            and y >= 0
            and w > 0
            and h > 0
            and x + w <= info["width"]
            and y + h <= info["height"]
        ):
            raise invalid(
                "box: [x, y, w, h] inside the image",
                size=[info["width"], info["height"]],
            )
    finding_id = store.add_finding(
        db,
        dataset_id,
        who_of(request),
        run_id=run_id,
        image_id=body.image_id,
        section_id=body.section,
        step=body.step,
        box=body.box,
        text=body.text.strip(),
        job_id=_job(request),
    )
    return store.findings(db, dataset_id, ids=[finding_id])[0]

def _seen_in(db, dataset_id, key, body):
    """The run a finding was seen in: the one named (of the dataset, with a result on the
    image), else the last of the caller's draft on the image, else of the dataset's."""
    has_image = " AND EXISTS (SELECT 1 FROM flow_results x WHERE x.run_id = r.id AND x.image_id=?)"
    if body.trial is not None or body.value is not None:
        return _seen_at_value(db, dataset_id, body)
    if body.flow_run is not None:
        row = db.one(
            "SELECT r.id FROM flow_runs r WHERE r.id=? AND r.dataset_id=?" + has_image,
            (body.flow_run, dataset_id, body.image_id),
        )
        if row is None:
            raise invalid(
                "flow_run: not a run of this dataset's flow with a result on that image"
            )
        return row["id"]
    for mine in (True, False):
        row = db.one(
            "SELECT r.id FROM flow_runs r LEFT JOIN flow_draft_writes w ON w.id = r.write_id"
            " WHERE r.dataset_id=? AND r.trial_id IS NULL"
            + (" AND w.draft=?" if mine else "")
            + has_image
            + " ORDER BY r.started_at DESC LIMIT 1",
            (dataset_id, *([key] if mine else []), body.image_id),
        )
        if row is not None:
            return row["id"]
    raise invalid(
        "Run the flow on the image first (flow_run): a finding is seen in a run"
    )

def _seen_at_value(db, dataset_id, body):
    """The run of a range's value a finding was seen at (trial and value, not with flow_run)."""
    if body.trial is None or body.value is None or body.flow_run is not None:
        raise invalid("trial and value together, without flow_run")
    [trial] = store.trials(db, dataset_id, "range", ids=[body.trial]) or [None]
    if trial is None:
        raise invalid("trial: not a range of this dataset (a sweep's kept)")
    runs = {
        (v.get("change") or {}).get("value"): (v.get("run") or {}).get("id")
        for v in trial["variants"]
    }
    run_id = next((r for v, r in runs.items() if v == body.value), None)
    if run_id is None:
        raise invalid(
            f"value: {body.value:g} was not tried in that range",
            tried=sorted(v for v in runs if isinstance(v, (int, float))),
        )
    if (
        db.one(
            "SELECT 1 FROM flow_results WHERE run_id=? AND image_id=?",
            (run_id, body.image_id),
        )
        is None
    ):
        raise invalid("image_id: that range did not run on the image")
    return run_id

def _flow_run(db, dataset_id, run_id):
    """The flow a run ran (its write's; a trial variant's sections are its trial's flow's)."""
    run = db.one("SELECT write_id, revision FROM flow_runs WHERE id=?", (run_id,))
    row = (
        store.write_row(db, dataset_id, run["write_id"])
        if run["write_id"] is not None
        else store.version_row(db, dataset_id, run["revision"])
    )
    return json.loads(row["flow_json"]) if row else {}

@router.get("/findings")
def get_findings(
    dataset_id: str,
    request: Request,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
):

    return {"findings": history.path(_db(request), dataset_id)["findings"][:limit]}

@router.get("/changes")
def get_changes(
    dataset_id: str,
    request: Request,
    draft: str | None = None,
    change: Annotated[list[str] | None, Query(max_length=200)] = None,
):

    if draft == "mine":
        draft = _who(request)[1]
    return history.path(_db(request), dataset_id, ids=change, draft=draft)

class JudgmentIn(Model):

    judgment: Literal["agree", "disagree"]
    words: str | None = Field(None, max_length=2000)

@router.post("/changes/{change_id}/judgments")
def post_judgment(dataset_id: str, change_id: str, body: JudgmentIn, request: Request):
    """A person's judgment of a change, added (the latest is the one now). A worker does not
    judge a change: it is the person's say on what the worker did."""
    operations.person_only(request)
    db = _db(request)
    actor, _ = _who(request)
    if is_agent(actor):
        raise invalid(
            "A judgment of a change is a person's: a worker does not judge one"
        )
    if not history.path(db, dataset_id, ids=[change_id])["changes"]:
        raise not_found("Change")
    return store.add_judgment(
        db, dataset_id, change_id, body.judgment, body.words, who_of(request)
    )

@router.post(programs.SWEEP.worker_path)
def post_mine_sweep(dataset_id: str, body: MineSweepIn, request: Request):
    """One step's argument moved over values on the caller's draft (else the person's, else
    the version now), run on the images (every image when none named): each value's images
    that succeed, fail and change, and the run of values that keeps them (design 5.6)."""
    db = _db(request)
    _, key = _who(request)
    flow, source, row = _mine(db, dataset_id, key)
    if flow is None:
        raise not_found("A flow (write one first)")
    swept = _swept(
        db, dataset_id, flow, body, _kept_as(db, dataset_id, request, source, row)
    )

    saved = store.trials(db, dataset_id, kind="range", ids=[swept["kept"]])[0]
    if body.show and body.show in (flow.get("results") or {}):
        image_id = body.show_images[0] if body.show_images else None
        swept["differences"] = trial_differences.describe(
            db, dataset_id, saved, image_id=image_id, output=body.show
        )
    return swept | {
        "source": source,
        "variants": [
            {
                "value": v["change"]["value"],
                "variant": v["number"],
                "saved_run": v["run"]["id"] if v["run"] else None,
            }
            for v in saved["variants"]
        ],
    }

def _kept_as(db, dataset_id, request, source, row):
    """What a trial of the caller's flow is of (_mine's source and row): the flow as the screen
    names it, its version, its write, who tries and in which answer (job)."""
    actor, key = _who(request)
    revision = None
    if source == "mine":
        shown = f"worker:{key}" if key else "draft"
        write_id = row["write_id"]
    elif source == "person":
        shown, write_id = "draft", store.draft_row(db, dataset_id)["write_id"]
    else:
        revision = int(source.removeprefix("version "))
        shown = str(revision)
        write_id = store.version_row(db, dataset_id, revision)["write_id"]
    return {
        "flow": shown,
        "revision": revision,
        "write_id": write_id,
        "actor": actor,
        "job_id": _job(request),
    }

class MineCompareIn(Model):

    section: str = Field(min_length=1, max_length=80)
    variants: Annotated[
        list[dict[str, Any]], Field(min_length=1, max_length=sweep.COMPARE_MAX)
    ]
    image_ids: list[str] | None = Field(None, max_length=sweep.SHEET_IMAGES)
    show: str | None = Field(None, min_length=1, max_length=120)

@router.post(programs.SECTIONS.worker_path)
def post_mine_compare(dataset_id: str, body: MineCompareIn, request: Request):

    db = _db(request)
    _, key = _who(request)
    flow, source, row = _mine(db, dataset_id, key)
    programs.SECTIONS.require(
        programs.program(db, dataset_id, flow, action=programs.SECTIONS)
    )
    held = runner.dataset_images(db, dataset_id)
    image_ids = body.image_ids or held[: sweep.SHEET_IMAGES]
    if missing := [i for i in image_ids if i not in held]:
        raise invalid("Images not in the dataset", images=missing[:20])
    try:
        return sweep.compare(
            db,
            dataset_id,
            flow,
            body.section,
            body.variants,
            image_ids,
            show=body.show,
            keep=_kept_as(db, dataset_id, request, source, row),
        ) | {"source": source}
    except ValueError as exc:
        raise invalid(str(exc)) from exc

def _swept(db, dataset_id, flow, body, keep):
    programs.SWEEP.require(
        programs.program(db, dataset_id, flow, action=programs.SWEEP)
    )
    held = runner.dataset_images(db, dataset_id)
    image_ids = body.image_ids or held
    if missing := [i for i in image_ids if i not in held]:
        raise invalid("Images not in the dataset", images=missing[:20])
    try:
        swept = sweep.sweep(
            db,
            dataset_id,
            flow,
            body.at,
            body.arg,
            body.values,
            image_ids,
            show=body.show,
            show_images=body.show_images,
            keep=keep,
        )
    except ValueError as exc:
        raise invalid(str(exc)) from exc
    return swept | {"step": _step_said(flow, body.at)}

def _step_said(flow, at):
    """The step a sweep moved, as the screen names it: its call (or code and what it does) and
    the section it is in."""
    if at.startswith("input:"):
        from . import adjust

        return {
            "call": at,
            "section": None,
            "does": None,
            "fixed": adjust.constants(flow).get(at.removeprefix("input:")),
        }
    step = sweep.step_at(flow.get("steps"), at) or {}
    refs = set(check.step_refs(step))
    section = next(
        (
            s
            for s in flow.get("sections") or []
            if isinstance(s, dict) and refs & set(s.get("steps") or [])
        ),
        None,
    )
    return {
        "call": step.get("call") or step.get("code"),
        "does": step.get("does"),
        "section": {"id": str(section.get("id")), "name": section.get("name")}
        if section
        else None,
    }

class SurveyNumberIn(Model):

    at: str = Field(min_length=1, max_length=512)
    arg: str = Field(min_length=1, max_length=80)
    low: float | None = None
    high: float | None = None
    why: str | None = Field(None, max_length=300)

class MineSurveyIn(Model):

    image_ids: list[str] | None = Field(None, max_length=10000)
    numbers: list[SurveyNumberIn] | None = Field(None, min_length=1, max_length=40)
    seconds: int = Field(survey.SECONDS, ge=10, le=1800)

class SurveyIn(MineSurveyIn):
    revision: int | None = Field(None, ge=1)
    draft: str | None = None

@router.post(programs.SURVEY.worker_path)
def post_mine_survey(dataset_id: str, body: MineSurveyIn, request: Request):

    db = _db(request)
    _, key = _who(request)
    flow, source, row = _mine(db, dataset_id, key)
    if flow is None:
        raise not_found("A flow (write one first)")
    surveyed = _surveyed(
        db, dataset_id, flow, body, _kept_as(db, dataset_id, request, source, row)
    )
    return surveyed | {"source": source}

@router.post(programs.SURVEY.path)
def post_survey(dataset_id: str, body: SurveyIn, request: Request):
    """A survey (post_mine_survey) of a version or a draft, as the screen names it."""
    db = _db(request)
    flow, revision, write_id = _flow_of(db, dataset_id, body.revision, body.draft)
    shown = (
        str(revision)
        if revision is not None
        else f"worker:{body.draft}"
        if body.draft
        else "draft"
    )
    keep = {
        "flow": shown,
        "revision": revision,
        "write_id": write_id,
        "actor": _who(request)[0],
        "job_id": None,
    }
    surveyed = _surveyed(db, dataset_id, flow, body, keep)
    return surveyed | {"revision": revision, "write_id": write_id}

@router.get("/surveys")
def get_surveys(
    dataset_id: str,
    request: Request,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
):
    """The surveys kept, the latest first, each as it answered."""
    return {"surveys": store.surveys(_db(request), dataset_id, limit=limit)}

def _surveyed(db, dataset_id, flow, body, keep):
    programs.SURVEY.require(
        programs.program(db, dataset_id, flow, action=programs.SURVEY)
    )
    held = runner.dataset_images(db, dataset_id)
    image_ids = body.image_ids or held
    if missing := [i for i in image_ids if i not in held]:
        raise invalid("Images not in the dataset", images=missing[:20])
    try:
        return survey.survey(
            db,
            dataset_id,
            flow,
            image_ids,
            keep=keep,
            seconds=body.seconds,
            numbers=[n.model_dump() for n in body.numbers] if body.numbers else None,
        )
    except ValueError as exc:
        raise invalid(str(exc)) from exc

general = APIRouter(prefix="/v1/flow")
library = APIRouter(prefix="/v1/library")

@library.get("/flows")
def get_library_flows(request: Request):

    from agent_app.agents import agent_list
    from agent_app.datasets import dataset_rows

    db = _db(request)
    turns = {}
    for dataset in dataset_rows(db):
        key = dataset["id"]
        waiting = [
            item
            for item in agent_list(db, key)["agents"]
            if item["waiting"] or item["trouble"] or item["answering"]
        ]
        if waiting:
            turns[key] = waiting
    return {"datasets": store.library_facts(db), "turns": turns}

class CheckIn(Model):
    flow: dict[str, Any]

@general.post("/checks")
def post_check(body: CheckIn):
    """A flow checked without keeping it."""
    return check.check(body.flow)

@router.get("/differences/{image_id}")
def get_difference(
    dataset_id: str,
    image_id: str,
    request: Request,
    reference: Annotated[str | None, Query(max_length=300)] = None,
    gain: Annotated[float | None, Query(ge=1, le=255)] = None,
):
    """An image's difference from the reference image (by id or name; none: the one a flow
    names), stretched so its largest is 255 (or multiplied by gain), for a person to look at
    (difference.py). The largest before stretching, the gain and the reference are said in the
    headers."""
    from . import difference

    data, top, used, reference_id, name = difference.picture(
        _db(request), dataset_id, image_id, reference, gain
    )
    return Response(
        data,
        media_type="image/png",
        headers={
            "X-Difference-Max": str(top),
            "X-Difference-Gain": f"{used:g}",
            "X-Difference-Reference": reference_id,

            "X-Difference-Reference-Name": quote(name),
        },
    )

@router.get("/outputs/{sha256}.{ext}")
def get_output(
    dataset_id: str,
    sha256: str,
    ext: str,
    request: Request,
    size: Annotated[int | None, Query(ge=16, le=2048)] = None,
    binary_thumbnail: bool = False,
    space: color_view.ColorSpace | None = None,
    channel: Annotated[int | None, Query(ge=0, le=3)] = None,
    signed_limit: Annotated[float | None, Query(gt=0, allow_inf_nan=False)] = None,
):
    """A run's output by its SHA-256 (outputs.py): an image or an array as a picture (size: at
    most that on a side), a JSON value as it is."""
    from . import outputs

    path = outputs.find(_db(request), sha256, ext)
    if ext == "json":
        return Response(path.read_bytes(), media_type="application/json")
    if space is not None or channel is not None:
        from . import visual_delta

        return Response(
            color_view.color_picture(
                visual_delta._array(path), space, channel, size or 2048
            ),
            media_type="image/png",
        )
    if signed_limit is not None:
        from . import visual_delta

        return Response(
            visual_delta.signed_picture(
                visual_delta._array(path), signed_limit, size or 2048
            ),
            media_type="image/png",
        )
    if binary_thumbnail:
        from . import visual_delta

        return Response(
            visual_delta.mask_picture(path, False, size=size or 180, thumbnail=True),
            media_type="image/png",
        )
    return Response(
        pictures.file_picture(path, size or 2048, (path.parent,)),
        media_type="image/png",
    )

@general.get("/files")
def get_file(
    path: Annotated[str, Query(max_length=1000)],
    request: Request,
    size: Annotated[int, Query(ge=16, le=2048)] = 480,
    jpeg: bool = False,
    native_size: bool = False,
    binary_thumbnail: bool = False,
    space: color_view.ColorSpace | None = None,
    channel: Annotated[int | None, Query(ge=0, le=3)] = None,
    signed_limit: Annotated[float | None, Query(gt=0, allow_inf_nan=False)] = None,
):

    kind = "JPEG" if jpeg else "PNG"
    file = (table.ROOT / path).resolve()
    if file.is_relative_to(table.write_root() / "looks"):
        value = runner.kept_picture(_db(request), file)

        if native_size and not jpeg:
            size = max(value.shape[:2])
        if binary_thumbnail and not jpeg and not native_size:
            from . import visual_delta

            return Response(
                visual_delta.mask_array(value, False, size=size, thumbnail=True),
                media_type="image/png",
            )
        if space is not None or channel is not None:
            return Response(
                color_view.color_picture(value, space, channel, size, kind),
                media_type=f"image/{kind.lower()}",
            )
        if signed_limit is not None:
            from . import visual_delta

            return Response(
                visual_delta.signed_picture(value, signed_limit, size, kind),
                media_type=f"image/{kind.lower()}",
            )
        return Response(
            pictures.array_picture(value, size, kind),
            media_type=f"image/{kind.lower()}",
        )
    return Response(
        pictures.file_picture(table.ROOT / path, size, (table.write_root(),), kind),
        media_type=f"image/{kind.lower()}",
    )

@router.get(programs.PYTHON.path)
def get_python(
    dataset_id: str,
    request: Request,
    write: Annotated[int | None, Query(ge=1)] = None,
    revision: Annotated[int | None, Query(ge=1)] = None,
    run: Annotated[str | None, Query(min_length=1, max_length=100)] = None,
):
    from . import python_export

    name, data = python_export.build(
        _db(request), dataset_id, write, revision, run, en=language_of(request) == "en"
    )
    return Response(
        data,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{name}"',
            "Cache-Control": "no-store",
        },
    )

@library.get("/examples")
def get_examples(request: Request):
    from . import examples

    return examples.catalog(_db(request))

@library.get("/examples/{key}/preview")
def example_thumbnail(key: str):
    from . import examples

    return Response(
        examples.preview(key),
        media_type="image/png",
        headers={"Cache-Control": "private, max-age=3600"},
    )

@library.post("/examples/{key}")
def open_example_route(key: str, request: Request):
    from agent_app.decisions import by_of

    from . import examples

    if request.headers.get("x-actor") != "ui" or request.headers.get(
        "x-annotation-agent"
    ):
        raise ApiError(403, "agent_scope", "Open an example in the browser")
    return examples.open_example(_db(request), key, by_of(request))
