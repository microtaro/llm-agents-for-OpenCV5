from collections.abc import Callable
from dataclasses import dataclass
from typing import Annotated, Literal, get_args, get_origin

from fastapi import APIRouter, Request
from opencv_flow.show_types import TYPES as OPENCV_FLOW_TYPES
from pydantic import Field, ValidationError

from . import instructions
from .datasets import dataset_row, image_id_of
from .drafts import plan_draft, plan_of
from .errors import ApiError, Model, invalid, not_found
from .gallery import gallery
from .label_ids import names_now
from .run_queries import (
    GOING,
    RESULTS_SQL,
    list_records,
    record_results,
    record_row,
    result_ref,
)
from .settings import GROUPS, explained

router = APIRouter(prefix="/v1")
Ids = Annotated[list[str], Field(max_length=200)]

class ImageWhere(Model):
    name: str | None = Field(
        None, max_length=200, description="Part of the image's name."
    )
    ids: Ids | None = Field(None, description="Images by id or name.")

    result: Literal["none", "ok", "failed", "interrupted", "human"] | None = None
    other: bool | None = Field(
        None,
        description="Its result now was made by other criteria than the plan's (what it"
        " leaves out) and no person checked it.",
    )
    unfilled: bool | None = Field(
        None,
        description="Its result now has an object with no value the plan can read of one"
        " of its label's attributes.",
    )
    run: str | None = Field(None, description="The images of this record.")

    write: int | None = Field(
        None, description="Judge the images by this draft write's plan."
    )
    revision: int | None = Field(
        None, description="Judge the images by this version's plan."
    )

    blank: bool | None = Field(
        None,
        description="true: judge the images by a blank plan (one not begun yet): no image has"
        " its result, each result is another plan's.",
    )

    drawn: bool | None = Field(
        None, description="false: the images alone, no result drawn on them."
    )

class VersionWhere(Model):
    latest: bool | None = None
    revision: int | None = None

    others: bool | None = Field(
        None,
        description="true: the other datasets' latest versions and how each was used (at the"
        " library: every dataset's).",
    )
    query: str | None = Field(
        None, max_length=200, description="With others: words their plans are found by."
    )

class DraftWhere(Model):
    pass

class RunWhere(Model):
    ids: Ids | None = None
    state: Literal["going", "ended", "failed", "stopped"] | None = None
    trial: bool | None = None
    version: int | None = None
    model: str | None = None
    kind: Literal["run", "fix", "import"] | None = None

class ResultWhere(Model):
    ids: Ids | None = None
    image: str | None = None
    run: str | None = None
    version: int | None = None
    by: Literal["ai", "human", "import"] | None = None

class ProposalWhere(Model):
    ids: Ids | None = None
    state: (
        Literal[
            "open",
            "decided",
            "all",
            "applied",
            "declined",
            "failed",
            "withdrawn",
        ]
        | None
    ) = None
    image: str | None = None
    agent: str | None = None
    step: str | None = None
    chat: int | None = None

class DatasetWhere(Model):
    name: str | None = None

class SettingsWhere(Model):
    group: Literal[(*(name for name, _ in GROUPS), "machine")] | None = Field(
        None,
        description="One group of the settings screen, or machine (this machine's facts).",
    )

def _image_ids(db, dataset_id, names):
    """Images named by id or name, within the dataset (datasets.image_id_of: the AI never turns
    a name into an id; memory no-coordinate-math-for-ai). An unknown one is an error."""
    return [image_id_of(db, dataset_id, name) for name in names]

def _images(db, dataset_id, w: ImageWhere):
    plan = plan_of(db, dataset_id, w.revision, w.write, bool(w.blank))
    items = gallery(db, dataset_id, "production", plan)["items"]
    if w.ids is not None:
        wanted = set(_image_ids(db, dataset_id, w.ids))
        items = [i for i in items if i["image"]["id"] in wanted]
    if w.name:
        items = [i for i in items if w.name in i["image"]["name"]]
    if w.result is not None:

        def result_group(item):
            badge = item["badge"]
            if badge.get("succeeded"):
                return "human" if badge.get("by") == "human" else "ok"
            if badge["kind"] in ("failed", "interrupted"):
                return badge["kind"]
            return "none"

        items = [i for i in items if result_group(i) == w.result]
    for field in ("other", "unfilled"):
        value = getattr(w, field)
        if value is not None:
            items = [i for i in items if bool(i["badge"].get(field)) == value]
    if w.run is not None:
        _run_in(db, dataset_id, w.run)
        of_run = {r["image_id"] for r in record_results(db, w.run)}
        items = [i for i in items if i["image"]["id"] in of_run]
    if w.drawn is False:
        items = [{**i, "annotations": []} for i in items]
    return items

def _run_in(db, dataset_id, record_id):
    """A record (a run or a person's fix) of this dataset."""
    if record_row(db, record_id)["dataset_id"] != dataset_id:
        raise not_found("Annotation record of this dataset")

def _versions(db, dataset_id, w: VersionWhere):
    if w.others or w.query or dataset_id is None:

        from .instruction_sources import sources

        return [
            s
            for s in sources(db, w.query or "")["sources"]
            if s["dataset_id"] != dataset_id
        ]
    rows = [
        {**r, **_version_story(db, dataset_id, r["revision"])}
        for r in instructions.list_instructions(db, dataset_id)["instructions"]
    ]
    if w.latest:
        rows = rows[:1]
    if w.revision is not None:
        rows = [r for r in rows if r["revision"] == w.revision]
    return rows

def _version_story(db, dataset_id, revision):

    from .agent_chat import asked_between
    from .draft_diff import plan_changes
    from .proposals import box_of_decision

    changes = (
        plan_changes(
            instructions.version_payload(db, dataset_id, revision - 1),
            instructions.version_payload(db, dataset_id, revision),
        )
        if revision > 1
        else None
    )

    def made_from(number):
        row = instructions.version_row(db, dataset_id, number)
        return box_of_decision(db, row["decision_id"]) if row else None

    saved = made_from(revision)

    asks = []
    if saved and saved["chat_id"] and saved["from_event_id"]:
        before = made_from(revision - 1)
        after = (
            int(before["from_event_id"])
            if before
            and before["chat_id"] == saved["chat_id"]
            and before["from_event_id"]
            else 0
        )
        asks = [
            {"id": r["id"], "text": r["text"], "at": r["created_at"]}
            for r in asked_between(
                db, saved["chat_id"], after, int(saved["from_event_id"])
            )
        ]
    return {
        "from_previous": changes,
        "talk": {
            "agent": saved["agent"],
            "chat_id": saved["chat_id"],
            "line": asks[0]["id"] if asks else None,
        }
        if saved and saved["chat_id"]
        else None,
        "asks": asks,
    }

def _drafts(db, dataset_id, w: DraftWhere):

    from .drafts import plan_history
    from .measures import plan_measures
    from .plan_state import plan_state

    row = plan_draft(db, dataset_id)
    return [
        {
            **plan_state(db, dataset_id),

            "measures": plan_measures(db, dataset_id),
            "writes": plan_history(db, dataset_id)["writes"],
            "updated_at": row["updated_at"] if row else None,
            "written_by": row["written_by"] if row else None,
        }
    ]

def _runs(db, dataset_id, w: RunWhere):

    rows = list_records(db, dataset_id)["records"]
    if w.ids is not None:
        rows = [r for r in rows if r["id"] in w.ids]
    if w.state is not None:
        groups = {
            "going": GOING,
            "ended": ("succeeded",),
            "failed": ("failed", "interrupted"),
            "stopped": ("stopped",),
        }
        rows = [r for r in rows if r["status"] in groups[w.state]]
    if w.trial is not None:
        rows = [r for r in rows if r["trial"] == w.trial]
    if w.version is not None:
        rows = [r for r in rows if r["instruction_revision"] == w.version]
    if w.model is not None:
        rows = [r for r in rows if r["settings"].get("model") == w.model]
    if w.kind is not None:
        rows = [r for r in rows if r["kind"] == w.kind]
    return rows

def _results(db, dataset_id, w: ResultWhere):
    rows = db.execute(
        RESULTS_SQL + "WHERE r.dataset_id=? ORDER BY r.record_number DESC",
        (dataset_id,),
    )
    name = names_now(db, dataset_id)
    out = [result_ref(db, r, name) for r in rows]
    if w.ids is not None:
        out = [r for r in out if r["result_id"] in w.ids]
    if w.image is not None:
        image_id = _image_ids(db, dataset_id, [w.image])[0]
        out = [r for r in out if r["image_id"] == image_id]
    if w.run is not None:
        _run_in(db, dataset_id, w.run)
        out = [r for r in out if r["record_id"] == w.run]
    if w.version is not None:
        out = [r for r in out if r["instruction_revision"] == w.version]
    if w.by is not None:
        out = [r for r in out if r["by"] == w.by]
    return out

def _proposals(db, dataset_id, w: ProposalWhere):
    from .proposals import list_proposals

    rows = list_proposals(db, dataset_id)["proposals"]
    if w.ids is not None:
        rows = [p for p in rows if p["id"] in w.ids]
    state = w.state or "all"
    if state == "decided":
        rows = [p for p in rows if p["state"] != "open"]
    elif state != "all":
        rows = [p for p in rows if p["state"] == state]
    if w.image is not None:
        image_id = _image_ids(db, dataset_id, [w.image])[0]

        def names_image(p):
            args = p["args"]
            return (
                image_id in (args.get("image_ids") or [])
                or args.get("image_id") == image_id
            )

        rows = [p for p in rows if names_image(p)]
    if w.agent is not None:
        rows = [p for p in rows if p["agent"] == w.agent]
    if w.step is not None:
        rows = [p for p in rows if p["step"] == w.step]
    if w.chat is not None:
        rows = [p for p in rows if p["chat_id"] == w.chat]
    return rows

def _datasets(db, dataset_id, w: DatasetWhere):

    from .datasets import list_datasets

    rows = (
        list_datasets(db)["datasets"]
        if dataset_id is None
        else [_dataset_summary(db, dataset_id)]
    )
    return [r for r in rows if not w.name or w.name in r["name"]]

def _dataset_summary(db, dataset_id):

    from .agents import agent_list
    from .datasets import get_dataset
    from .drafts import list_drafts, read_plan_draft
    from .progress import progress
    from .run_queries import list_runs

    def unless_none(read):
        try:
            return read()
        except ApiError as exc:
            if exc.status in (404, 422):
                return None
            raise

    return {
        **get_dataset(db, dataset_id),
        "instruction": unless_none(
            lambda: instructions.get_instruction(db, dataset_id, "latest")
        ),
        "recent_runs": list_runs(db, dataset_id)["runs"][:5],
        "drafts": list_drafts(db, dataset_id)["drafts"],
        "map": progress(db, dataset_id).get("overall"),
        "turns": {
            a["agent"]: {k: a[k] for k in ("boxes", "questions", "trouble") if a[k]}
            for a in agent_list(db, dataset_id)["agents"]
        },
        "draft": read_plan_draft(db, dataset_id),
    }

def _settings(db, dataset_id, w: SettingsWhere):

    return explained(db, w.group)

@dataclass(frozen=True)
class ObjectType:
    conditions: type[Model]
    read: Callable
    identify: Callable

    one: Callable | None = None
    show: Callable | None = None

_TYPES = {
    "image": (ImageWhere, _images, lambda i: i["image"]["id"]),
    "version": (VersionWhere, _versions, lambda r: str(r["revision"])),
    "draft": (DraftWhere, _drafts, lambda r: "draft"),
    "run": (RunWhere, _runs, lambda r: r["id"]),
    "result": (ResultWhere, _results, lambda r: r["result_id"]),
    "proposal": (ProposalWhere, _proposals, lambda p: p["id"]),
    "dataset": (DatasetWhere, _datasets, lambda r: r["id"]),
    "settings": (SettingsWhere, _settings, lambda r: r["key"]),
}

TYPES = {
    name: ObjectType(*definition)
    for name, definition in (_TYPES | OPENCV_FLOW_TYPES).items()
}

def where_of(kind, where):
    """The conditions as the type's model; an unknown field or value is refused."""
    if kind not in TYPES:
        raise invalid("No such type", type=kind)
    try:
        return TYPES[kind].conditions.model_validate(where or {})
    except ValidationError as exc:
        raise invalid(
            "Not a condition of this type",
            type=kind,
            errors=[
                e["msg"] + " " + ".".join(map(str, e["loc"])) for e in exc.errors()
            ],
        ) from exc

LIBRARY_TYPES = ("dataset", "version", "settings")

def query(db, dataset_id, kind, where=None, object_id=None):
    """A set of one type by its conditions, in a dataset or at the library (None)."""
    if dataset_id is not None:
        dataset_row(db, dataset_id)
    elif kind not in LIBRARY_TYPES:
        raise ApiError(
            422,
            "dataset_required",
            f"A {kind} is of one dataset: give the dataset",
            {"library_types": list(LIBRARY_TYPES)},
        )
    model = where_of(kind, where)
    spec = TYPES[kind]
    targeted = object_id is not None and spec.one is not None
    items = (
        [spec.one(db, dataset_id, model, object_id)]
        if targeted
        else spec.read(db, dataset_id, model)
    )
    if object_id is not None:

        if kind == "image":
            object_id = _image_ids(db, dataset_id, [object_id])[0]
        items = [i for i in items if spec.identify(i) == str(object_id)]
        if not items:
            raise not_found(f"{kind} of this dataset")
    return {
        "type": kind,
        "where": model.model_dump(exclude_none=True),
        "id": object_id,
        "count": len(items),
        "items": items,
    }

def pairs(where):
    """A worker's conditions as [{field, value}] pairs (its answer's strict schema) to a dict:
    "true"/"false" as booleans, digits as numbers, ids as a list split at commas."""
    out = {}
    for pair in where or []:
        field, value = pair["field"], pair["value"]
        if field == "ids":
            out[field] = [v.strip() for v in value.split(",") if v.strip()]
        elif value in ("true", "false") and field not in (
            "image",
            "output",
            "against",
            "step",
        ):
            out[field] = value == "true"
        elif value.isdigit() and field in ("revision", "version", "n", "chat", "write"):
            out[field] = int(value)
        else:
            out[field] = value
    return out

def check_show(db, dataset_id, show):

    kind = show.get("type")
    where = pairs(show.get("where"))
    region = where.pop("xywh", None) if kind == "image" else None
    object_id = show.get("id") or None

    if (
        object_id is None
        and kind in TYPES
        and "ids" in TYPES[kind].conditions.model_fields
        and len(where.get("ids") or []) == 1
    ):
        object_id = where.pop("ids")[0]
    found = query(db, dataset_id, kind, where, object_id)
    one = found["count"] and found["id"] is not None
    if one and kind == "run":
        count = found["items"][0]["total"]
    else:
        count = found["count"]
    if not count:

        raise ApiError(
            422,
            "show_empty",
            "The show finds nothing to show; check its conditions (name is a part of one"
            " name; several images by name or id go in ids, separated by commas)",
            {"type": kind, "where": found["where"]},
        )
    checked = {
        "type": kind,
        "id": found["id"],
        "where": found["where"],
        "count": count,
        "title": (show.get("title") or "")[:80],
    }

    if region is not None:
        size = found["items"][0]["image"] if one else None
        values = (
            [s.strip() for s in region.split(",")] if isinstance(region, str) else []
        )
        if (
            not size
            or len(values) != 4
            or any(len(v) > 9 or not v.isdecimal() for v in values)
        ):
            raise ApiError(
                422, "show_region", "Use x,y,width,height in pixels on one image"
            )
        x, y, w, h = map(int, values)
        if not w or not h or x + w > size["width"] or y + h > size["height"]:
            raise ApiError(422, "show_region", "The region must be inside the image")
        checked["xywh"] = [x, y, w, h]
    if project := TYPES[kind].show:
        checked.update(project(found))
    elif one and kind == "image":
        checked["image_id"] = found["id"]
    elif kind == "flow" and count == 1:

        item = found["items"][0]
        checked["id"] = item["id"]
        if item.get("kind") == "draft" and item.get("write_id"):
            checked["write_id"] = item["write_id"]
        if item.get("image_id"):
            checked["image_id"] = item["image_id"]
    elif kind == "range":

        checked["flow"] = found["items"][0]["flow"]
        if found["count"] == 1:
            checked["range"] = found["items"][0]["id"]
    elif kind in ("change", "finding", "trial"):

        item = found["items"][0]
        checked["flow"] = item["flow"]
        if found["count"] == 1:
            if kind == "trial" and item["kind"] == "range":
                checked["range"] = item["id"]
            elif kind == "trial" and item["change"]:
                checked["change"] = item["change"]
            else:

                checked[kind] = item["id"]
    elif one and kind == "result":
        result = found["items"][0]
        checked["image_id"] = result["image_id"]
        checked["record"] = {
            "id": result["record_id"],
            "trial": result["trial"],
            "revision": result["instruction_revision"],
        }
    return checked

def _condition_values(annotation):
    """The values a condition takes, said in a prompt: a choice's, true|false, or a list."""
    args = [a for a in get_args(annotation) if a is not type(None)]
    if get_origin(annotation) is Literal:
        return list(get_args(annotation))
    if annotation is bool or args == [bool]:
        return ["true", "false"]
    for arg in args:
        found = _condition_values(arg)
        if found:
            return found
    if get_origin(annotation) is list:
        return ["a comma list"]
    return []

def types_words():

    said = []
    for kind, spec in TYPES.items():
        fields = []
        for name, info in spec.conditions.model_fields.items():
            values = _condition_values(info.annotation)
            fields.append(f"{name} ({'|'.join(values)})" if values else name)
        said.append(f"{kind}: {', '.join(fields) if fields else 'no field'}")
    return f"type is one of {', '.join(TYPES)}; their fields: {'; '.join(said)}."

def show_words():
    """What a worker's show may say, per type, from the types' conditions."""
    return (
        f"{types_words()} Give id for one thing (one image, or one result, opens large on"
        " the right: the loupe), else where as [{field, value}] with only those fields. Images"
        " are judged"
        " by a plan (write: a draft write, revision: a version, blank: true for a plan not"
        " begun yet; none: the plan now, the draft if there is one): an image is drawn with a"
        " result only of that plan's requirement, so give revision to show what a version"
        " made, none for the plan being made, and blank when the talk is of another plan not"
        " begun yet (before its start is chosen), so no result of the plan now is shown as"
        " its. To open a saved experiment, show type=outcome, id=the exact frun-… from flow_run"
        " or a saved trial. Optional where: image name or id, output name (with zero-based"
        " plane for an array, or channel/item for a picture), or step (@ref) instead of output."
        " against=an earlier frun-… for a comparison. read(type=outcome,id=…,where=…) checks"
        " that same view. The result of a gallery record is a different type."
        " For the parameter comparisons and chosen values of a flow, show type=study"
        " with the flow id, e.g. worker:steward, draft or a version number."
    )

def show_schema():
    """The show of a worker's answer (strict: every field given)."""
    return {
        "type": "object",
        "properties": {
            "type": {"type": "string", "enum": list(TYPES)},
            "id": {"type": ["string", "null"]},
            "where": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "field": {"type": "string"},
                        "value": {"type": "string"},
                    },
                    "required": ["field", "value"],
                    "additionalProperties": False,
                },
            },
            "title": {"type": "string"},
        },
        "required": ["type", "id", "where", "title"],
        "additionalProperties": False,
    }

@router.get("/datasets/{dataset_id}/objects/{kind}")
def objects_route(request: Request, dataset_id: str, kind: str):
    """A set of one type by its conditions, given as the query (ids as a comma list)."""
    from .run_routes import db_of

    where = pairs([{"field": k, "value": v} for k, v in request.query_params.items()])
    return query(db_of(request), dataset_id, kind, where)

@router.get("/datasets/{dataset_id}/objects/{kind}/{object_id}")
def object_route(request: Request, dataset_id: str, kind: str, object_id: str):
    from .run_routes import db_of

    where = pairs([{"field": k, "value": v} for k, v in request.query_params.items()])
    found = query(db_of(request), dataset_id, kind, where, object_id)
    if found["count"] != 1:
        raise ApiError(409, "not_one", "More than one object has this id")
    return found["items"][0]

@router.get("/objects/{kind}")
def library_objects_route(request: Request, kind: str):

    from .run_routes import db_of

    where = pairs([{"field": k, "value": v} for k, v in request.query_params.items()])
    return query(db_of(request), None, kind, where)

@router.get("/objects/{kind}/{object_id}")
def library_object_route(request: Request, kind: str, object_id: str):
    from .run_routes import db_of

    found = query(db_of(request), None, kind, None, object_id)
    if found["count"] != 1:
        raise ApiError(409, "not_one", "More than one object has this id")
    return found["items"][0]

@router.get("/object-types")
def types_route():
    """Each type's conditions and actions (the screen's buttons come from the actions)."""
    from .actions import action_listing

    actions = action_listing()
    return {
        kind: {
            "where": list(spec.conditions.model_fields),
            "actions": actions.get(kind, []),
        }
        for kind, spec in TYPES.items()
    }
