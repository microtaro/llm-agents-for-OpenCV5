import functools
import operator
from dataclasses import dataclass
from typing import Annotated, Literal
from urllib.parse import quote

from opencv_flow.flow import operations
from pydantic import (
    Field,
    StringConstraints,
    ValidationError,
    model_validator,
)

from .actions import DECISION_TOOLS, DECISIONS
from .confirmations import ConfirmInput
from .dataset_export import ExportInput
from .dataset_import import DatasetImportInput
from .errors import Model, invalid
from .mcp_schemas import measured
from .object_types import TYPES, types_words
from .shapes import ViewRequest
from .system import FOLDER_EXAMPLE, THIS_COMPUTER, usual_folders

IMAGE_PATHS = (
    f"Image files or folders {THIS_COMPUTER} (all images including subfolders), as it writes them"
    f" (e.g. {FOLDER_EXAMPLE})."
)

_USUAL = usual_folders()
WHERE_TO = (
    f"offer as options the person's folders {', '.join(_USUAL)} (written as they are), and"
    f" that they may write another (e.g. {FOLDER_EXAMPLE})"
    if _USUAL
    else f"they write a folder that is there already (e.g. {FOLDER_EXAMPLE})"
)

class DatasetIn(Model):
    dataset_id: str

class DatasetCreateIn(Model):
    name: str = Field(min_length=1, max_length=100)
    purpose: str = Field(
        "",
        max_length=200,
        description="Initial task only if explicitly given. May be blank.",
    )
    paths: Annotated[list[str], Field(min_length=1, max_length=1000)] = Field(
        description=IMAGE_PATHS
    )
    generated_how: dict | None = Field(
        None,
        description="For generated images: how they were made. Null for photographs."
        " Images imported before keep their own.",
    )

class DraftWriteIn(Model):
    dataset_id: str

    kind: Literal["instruction"] = "instruction"
    content: dict = Field(
        description="{text, applicability: {method (and reason), prior (provided answers and dictionary sources), conditions, limits, validation (registration and independent testing plan)}, output_goals: [{name, kind, description, check, frame}], label_definitions, leave_out:[what the results leave out, one short rule each: it goes here, not in the text], goal, references_why, acceptance}; the references stay (reference_set chooses them); goal, references_why and acceptance stay when left out. goal: what the person agreed the flow is for (what counts as done on an image, which mistake is worse, how far to improve). references_why: whether the samples are given as the answer and why. acceptance: the pass rules [{id (keep it; none for a new rule), words, kind (found, size, length, count, nothing for a detection; offset, cover, gap, extra, closed for an outline label; person), label, value (px; % for cover; count), images (image ids it is shown on), judged_by (flow or person), why (how the number was chosen)}]: numbers measured from the samples (plan/measures) and set a little below what was found; a long thin thing by its length, not its width. Begin with the requested outputs. Specify output_goals for non-annotation outputs such as a processed picture (kind=image, frame=camera for original coordinates or other for transformed), measurement, series, text, table or decision. check describes observable success or uncertainty. Omitted output_goals are preserved. Use label_definitions=[] when no labels are needed. Labels only describe separate geometric objects or whole-image attributes (shape bbox or polygon drawn on the image, or image: the image's own values; attributes for the values read). Keep each label's id; a label not in the plan yet has none. Plus if_updated_at to refuse a write over a newer draft."
    )

    @model_validator(mode="after")
    def no_references(self):

        if "references" in self.content:
            raise ValueError(
                "content.references: choose each reference with reference_set (a result of"
                " the image)"
            )
        return self

class FromIn(DatasetIn):
    from_dataset_id: str = Field(description="The dataset whose instruction to copy.")
    revision: int | None = None

class ReferenceSetIn(Model):
    dataset_id: str
    image_id: str
    result_id: str | None = Field(
        description="The result taken as the image's example: the flow's or a person's drawing"
        " of this image, of the plan's labels now. Null takes the image's reference out."
    )
    note: str = Field("", max_length=1000, description="What this example shows.")

class NoteIn(DatasetIn):
    text: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
    ]

class ImagesIn(DatasetIn):
    image_ids: Annotated[list[str], Field(min_length=1, max_length=10000)]

class ConfirmIn(DatasetIn, ConfirmInput):
    """The dataset and the check's own input (image_ids, revision), as the API takes it."""

class AddImagesIn(DatasetIn):
    paths: Annotated[list[str], Field(min_length=1, max_length=1000)] = Field(
        description=IMAGE_PATHS
    )
    generated_how: dict | None = Field(
        None,
        description="For generated images: how they were made. Null for photographs."
        " Images imported before keep their own.",
    )

class TaskCreateIn(DatasetIn):
    title: str = Field(
        "", max_length=200, description="New task on these images. Blank if undecided."
    )

class DatasetRenameIn(DatasetIn):
    name: str = Field(min_length=1, max_length=100, description="Its new name.")

class DatasetFromIn(Model):
    name: str = Field(min_length=1, max_length=100)
    purpose: str = Field(
        "",
        max_length=200,
        description="Initial task only if explicitly given. May be blank.",
    )
    dataset_ids: Annotated[list[str], Field(min_length=1, max_length=200)] = Field(
        description="The datasets whose images it holds (each image once). One dataset is a"
        " copy of it."
    )
    instruction: bool = Field(
        False,
        description="Start its plan from the latest version (one dataset only).",
    )
    image_names: list[str] | None = Field(
        None,
        max_length=10000,
        description="Only the images of these names (A001.png), as the datasets name them;"
        " none: every image. A flow for a part of a dataset is made in a dataset of that part.",
    )

class ReadIn(Model):

    type: Literal[tuple(TYPES)]
    id: str | None = Field(
        None,
        max_length=200,
        description="One thing: an image's id or name, a version's number, a run's or a"
        " result's id, a label's id; a dataset's id to read that dataset.",
    )
    where: dict[str, str | int | bool | list[str]] | None = Field(
        None, description="Conditions {field: value}, only the type's fields."
    )
    dataset_id: str | None = Field(
        None,
        description="The dataset; none at the library (dataset, label, version, settings only).",
    )

LOOK_TYPES = ("image", "result", "dataset")

class LookIn(Model):
    type: Literal[LOOK_TYPES]
    id: str | None = Field(
        None,
        max_length=200,
        description="image: its id or name; result: its id (a reference is one); dataset: none"
        " for this one (at the library, a dataset's id).",
    )
    page: int = Field(1, ge=1, description="dataset: 1 to pages; 16 images a page.")
    view: ViewRequest = Field(default_factory=ViewRequest)
    dataset_id: str | None = None

    @model_validator(mode="after")
    def one_thing(self):
        if self.type in ("image", "result") and not self.id:
            raise ValueError(f"id: give the {self.type}")
        measured(self.view.coordinate_view_id, [self.view.crop_xywh], "view.crop_xywh")
        return self

DECISION_INPUTS = {
    operations.SELECT.decision_tool: operations.SelectTool,
    "confirm": ConfirmIn,
    "dataset_add_images": AddImagesIn,
    "task_create": TaskCreateIn,
    "dataset_remove_images": ImagesIn,
    "dataset_rename": DatasetRenameIn,
    "dataset_create": DatasetCreateIn,
    "dataset_from": DatasetFromIn,
    "dataset_import": DatasetImportInput,
    "dataset_delete": DatasetIn,
}
assert set(DECISION_INPUTS) == set(DECISIONS), "Every decision has its tool's input"

DecisionArgs = functools.reduce(operator.or_, DECISION_INPUTS.values())

def _of_the_tool(data):
    """args by the tool's own input type (a smart union could pick a near one), with the
    proposal's dataset in them for a decision of a dataset; wrong ones say where (args.…)."""
    tool = data.get("tool")
    if tool not in DECISION_INPUTS or not isinstance(data.get("args"), dict):
        return data
    args, model = dict(data["args"]), DECISION_INPUTS[tool]
    names_dataset = "dataset_id" in model.model_fields
    if DECISIONS[tool].scope == "dataset" and names_dataset and data.get("dataset_id"):
        args.setdefault("dataset_id", data["dataset_id"])
    try:
        return {**data, "args": model.model_validate(args)}
    except ValidationError as exc:
        raise ValidationError.from_exception_data(
            exc.title,
            [
                {
                    "type": e["type"],
                    "loc": ("args", *e["loc"]),
                    "input": e["input"],
                    **({"ctx": e["ctx"]} if "ctx" in e else {}),
                }
                for e in exc.errors()
            ],
        ) from exc

class ProposalIn(Model):
    """A decision made ready for the person (the work room's trial C)."""

    dataset_id: str | None = Field(
        None,
        description="The dataset of a decision of a dataset; none for one of the library"
        " (dataset_create, dataset_from, dataset_delete, which name their datasets in args).",
    )
    tool: Literal[DECISION_TOOLS] = Field(
        description="The decision: one of the decision tools (tools/list), by name."
    )
    args: DecisionArgs = Field(
        description="The arguments of the tool, as that tool takes them (its input schema)."
        " dataset_id of a dataset's decision is the proposal's."
    )
    title: str = Field(description="One line, in the person's language: what it does.")
    reason: str = Field(description="One line, in the person's language: why now.")

    @model_validator(mode="before")
    @classmethod
    def args_of_the_tool(cls, data):
        return _of_the_tool(data) if isinstance(data, dict) else data

    @model_validator(mode="after")
    def args_are_the_tools(self):
        if type(self.args) is not DECISION_INPUTS[self.tool]:
            raise ValueError(f"args are not those of {self.tool}")
        return self

@dataclass(frozen=True)
class Tool:
    description: str
    input: type
    kind: str

GENERAL = {
    "read": Tool(
        "Read things of one type, by an id or by conditions: the same types and conditions"
        " a show of yours names (what you can show, you can read). "
        + types_words()
        + " At the library (no dataset open) dataset (every dataset), label, version"
        " (every dataset's latest) and settings; the other types of a dataset you name with"
        " dataset_id. settings: the app's settings, each with its words on the screen, value,"
        " default, range and what it does, and this machine's facts (group machine: the version,"
        " the memory free now, where the data is kept); read only: a person changes them on the"
        " settings screen (設定, top right), never you, but asked to see them or about one of them"
        " (the memory free, a model), read them: a dataset's worker shows them on the right (a"
        " show of type settings), the library's (it shows nothing on the right) says what was"
        " asked in words, and that the settings screen shows them all; either way only what was"
        " asked."
        " dataset, in one: what it holds (images, the latest"
        " version, recent records, the map's line, the person's turns, the plan now as a"
        " draft). draft: the plan now, who decided each item and the next to ask, its writes"
        " with the request each answered. version: this dataset's versions (the records of"
        " each, what changed from the one before); others true: the other datasets' latest"
        " versions (to start from one; query finds them). The flow is read with flow_read. No"
        " coordinates are read: look at a thing for where it is.",
        ReadIn,
        "read",
    ),
    "look": Tool(
        "See a thing as a picture: an image or a result (crop, shrink and overlay; a crop comes"
        " back with a margin around it, enlarged up to 8x or shrunk to the view size; returns"
        " its view_id and what is drawn on it in its pixels; coordinates you give are in the"
        " pixels of an image you looked at, with its view_id), a dataset's images 16 a page"
        " (each tile numbered in a band under it; tiles gives each number's image name; the"
        " images spread over the folders they came from, page 1 taken from all of them, every"
        " page together every image once; to know what the images hold or to choose images of"
        " every kind, look at every page).",
        LookIn,
        "read",
    ),
    "proposal_make": Tool(
        "Make a decision ready for the person to decide, instead of doing it: the decision's"
        " tool (any decision tool), its arguments as that tool takes them, a title and the"
        " reason. Nothing changes until the person decides it. A decision of a dataset gives"
        " the dataset; one of the library (making, deleting a dataset) gives none.",
        ProposalIn,
        "propose",
    ),
    "dataset_create": Tool(
        f"Import images (files or folders) {THIS_COMPUTER} and make a dataset with an optional"
        " first task. A decision of the library.",
        DatasetCreateIn,
        "decision",
    ),
    "dataset_from": Tool(
        "Make a dataset of the images of other datasets (no files copied; each image once),"
        " optionally starting its plan from the latest version of a single one. A decision of"
        " the library.",
        DatasetFromIn,
        "decision",
    ),
    "dataset_import": Tool(
        "Take in a folder written out in this app's form (a dataset's folder, or a folder"
        " holding several): each dataset becomes a new one with its plan and records, as they"
        " were. A decision of the library.",
        DatasetImportInput,
        "decision",
    ),
    "dataset_delete": Tool(
        "Delete a whole dataset by collection id, including ALL its tasks and everything made in it (plan versions, records, drafts); its"
        " images no other dataset uses are deleted too (rows and files; the source folders are"
        " not touched). A decision of the library.",
        DatasetIn,
        "decision",
    ),
    "task_create": Tool(
        "Start a separate task on the same dataset. All tasks share image membership;"
        " each has its own plan, flow, reports and conversation. Not for tuning a current task.",
        TaskCreateIn,
        "decision",
    ),
    "dataset_rename": Tool("Rename a dataset.", DatasetRenameIn, "decision"),
    "dataset_add_images": Tool(
        f"Import images (files or folders) {THIS_COMPUTER} into a dataset.",
        AddImagesIn,
        "decision",
    ),
    "dataset_remove_images": Tool(
        "Take images out of a dataset; the images and their results stay.",
        ImagesIn,
        "decision",
    ),
    "instruction_from": Tool(
        "Copy another dataset's instruction (text and labels, not references) into this"
        " dataset's instruction draft; refused over an existing draft.",
        FromIn,
        "write",
    ),
    "reference_set": Tool(
        "Choose the plan's reference of an image (an example of the output wanted, given to the"
        " flow as the answer where the plan's words leave it open): a result of the image, a"
        " sample the person said yes to (sample_write), the flow's or a person's drawing. You"
        " draw no reference itself: you choose a result. Null result_id takes it out. A write"
        " of the draft, no decision.",
        ReferenceSetIn,
        "write",
    ),
    "draft_write": Tool(
        "Write the dataset's plan draft (text, labels, leave_out, goal, references_why) in one"
        " call; the references stay (reference_set chooses them). What the results leave out goes in leave_out, one"
        " rule a line, not in the text (the text says what is wanted): leave_out changed makes"
        " the results before another criteria's, the text does not. People"
        " see it on the screen. Returns its write_id. There is no saving.",
        DraftWriteIn,
        "write",
    ),
    operations.SELECT.decision_tool: Tool(
        "Choose the exact tested program of an ordinary all-image outcome as the version to use."
        " A person's decision, never implicit in building, testing or exporting.",
        operations.SelectTool,
        "decision",
    ),
    "confirm": Tool(
        "A person checked images' results now by a version's criteria: each"
        " image's result by that version (its text, what it leaves out, the labels'"
        " descriptions) is right, and is its expected result. Propose it only when you saw the"
        " images and they are right by that version; a run of the flow is not a check. It"
        " changes no result.",
        ConfirmIn,
        "decision",
    ),
    "datasets_export": Tool(
        f"Write datasets out into a folder {THIS_COMPUTER}: app (this app's"
        " form, to give to another person using it: images, plan, records) or coco"
        " (COCO's JSON, to open and analyse in other tools). Each dataset gets a new folder"
        " under dest (never written over). dest is the person's: the folder they named; when"
        " they named none, ask where before writing, never choose one yourself: {WHERE_TO}. Nothing in the app"
        " changes: no proposal; say where it was written. The library's worker writes any"
        " datasets, a dataset's its own.",
        ExportInput,
        "write",
    ),
    "note_write": Tool(
        "Leave a note for the other workers of this dataset (what you found that they should"
        " know, e.g. images a step cannot read). Not a change of the data; no proposal.",
        NoteIn,
        "write",
    ),
}

from opencv_flow.agent_tools import TOOLS as OPENCV_FLOW_TOOLS

GENERAL.update(OPENCV_FLOW_TOOLS)
assert {n for n, t in GENERAL.items() if t.kind == "decision"} == set(DECISIONS), (
    "The decision tools are the decisions of actions.DECISIONS"
)
NEXT = {
    "read": ["look", "read", "proposal_make"],
    "dataset_create": ["draft_write"],
    "draft_write": ["proposal_make"],
}

def result_drawn(request, result_id):

    async def read_view(frame):
        path = f"/v1/results/{result_id}"
        params = {"revision": frame["revision"]}
        state = (await request("GET", path, params=params)).json()
        ids = set(frame["annotation_ids"])
        return [a for a in state["annotations"] if a["id"] in ids]

    return read_view

def worker_reads(data):

    if isinstance(data, list):
        return [worker_reads(v) for v in data]
    if not isinstance(data, dict):
        return data
    out = {k: worker_reads(v) for k, v in data.items() if k != "geometry"}
    if isinstance(out.get("items"), list):
        out["items"] = out["items"][:100]
    return out

def kept_in_place(path):

    if any(part in (".", "..") for part in path.split("?", 1)[0].split("/")):
        raise invalid("An id is not a path: no . or .. in it", path=path)
    return path

async def run_tool(name, args, request, write, view, picture):
    """Run one AI tool. request/write call the HTTP API (write marks a save); view returns
    an image as the AI is told it; picture shows an image as it is (a sheet). Returns (data,
    the images shown: none, one, or a crop and the whole image after a write)."""
    if name in OPENCV_FLOW_TOOLS:
        from opencv_flow.agent_tools import run as run_opencv_flow

        return await run_opencv_flow(name, args, request, write, view, picture)
    match name:
        case "read":

            params = {
                k: ",".join(v)
                if isinstance(v, list)
                else str(v).lower()
                if isinstance(v, bool)
                else str(v)
                for k, v in (args.where or {}).items()
            }
            one = f"/{quote(args.id, safe='')}" if args.id else ""
            if args.type == "dataset" and args.id:

                path, params = f"/v1/datasets/{args.id}/objects/dataset{one}", {}
            elif args.dataset_id:
                path = f"/v1/datasets/{args.dataset_id}/objects/{args.type}{one}"
            else:
                path = f"/v1/objects/{args.type}{one}"
            return worker_reads((await request("GET", path, params=params)).json()), []
        case "look":
            body = args.view.model_dump(mode="json", exclude_unset=True)
            match args.type:
                case "image":
                    return None, [await view(f"/v1/images/{args.id}/views", body)]
                case "result":
                    path = f"/v1/results/{args.id}/views"
                    return None, [
                        await view(path, body, result_drawn(request, args.id))
                    ]
                case "dataset":
                    path = f"/v1/datasets/{args.id or args.dataset_id}/sheet"
                    data = (
                        await request("GET", path, params={"page": args.page})
                    ).json()
            await picture(data.pop("image"))
            return data, []
        case "dataset_create":
            origin = (
                {"kind": "generated", "how": args.generated_how}
                if args.generated_how
                else None
            )
            body = {
                "name": args.name,
                "purpose": args.purpose,
                "paths": args.paths,
                "origin": origin,
            }
            return (await write("POST", "/v1/datasets", json=body)).json(), []
        case "datasets_export":

            body = args.model_dump(mode="json")
            return (await request("POST", "/v1/library/export", json=body)).json(), []
        case "dataset_from":
            body = args.model_dump(mode="json")
            return (await write("POST", "/v1/datasets/from", json=body)).json(), []
        case "dataset_import":
            body = args.model_dump(mode="json")
            return (await write("POST", "/v1/library/import", json=body)).json(), []
        case "dataset_delete":
            path = f"/v1/datasets/{args.dataset_id}"
            return (await write("DELETE", path)).json(), []
        case "task_create":
            path = f"/v1/datasets/{args.dataset_id}/tasks"
            return (await write("POST", path, json={"title": args.title})).json(), []
        case "dataset_rename":
            path = f"/v1/datasets/{args.dataset_id}"
            body = {"name": args.name}
            return (await write("PATCH", path, json=body)).json(), []
        case "dataset_add_images":
            path = f"/v1/datasets/{args.dataset_id}/images/import"
            origin = (
                {"kind": "generated", "how": args.generated_how}
                if args.generated_how
                else None
            )
            body = {"paths": args.paths, "origin": origin}
            return (await write("POST", path, json=body)).json(), []
        case "dataset_remove_images":
            path = f"/v1/datasets/{args.dataset_id}/images/remove"
            body = {"image_ids": args.image_ids}
            return (await write("POST", path, json=body)).json(), []
        case "instruction_from":
            path = f"/v1/datasets/{args.dataset_id}/instruction-from"
            body = {"dataset_id": args.from_dataset_id, "revision": args.revision}
            return (await write("POST", path, json=body)).json(), []
        case "reference_set":
            path = f"/v1/datasets/{args.dataset_id}/images/{args.image_id}/reference"
            if args.result_id is None:
                return (await write("DELETE", path)).json(), []
            body = {"result_id": args.result_id, "note": args.note}
            return (await write("PUT", path, json=body)).json(), []
        case "draft_write":
            path = f"/v1/datasets/{args.dataset_id}/drafts/instruction"
            return (await write("PUT", path, json=args.content)).json(), []
        case operations.SELECT.decision_tool:
            link = operations.SELECT.bound(args.run_id)
            path = f"/v1/datasets/{args.dataset_id}/flow" + link["path"]
            return (
                await write(link["method"], path, json={"in_use": args.in_use})
            ).json(), []
        case "confirm":
            path = f"/v1/datasets/{args.dataset_id}/confirmations"
            body = args.model_dump(mode="json", exclude={"dataset_id"})
            return (await write("POST", path, json=body)).json(), []
        case "note_write":
            path = f"/v1/datasets/{args.dataset_id}/notes"
            return (await write("POST", path, json={"text": args.text})).json(), []
        case "proposal_make":
            path = (
                f"/v1/datasets/{args.dataset_id}/proposals"
                if args.dataset_id
                else "/v1/library/proposals"
            )

            body = args.model_dump(
                mode="json", exclude={"dataset_id"}, exclude_unset=True, by_alias=True
            )
            return (await write("POST", path, json=body)).json(), []
    raise ValueError("Unknown tool; call tools/list")
