import json
from typing import Annotated
from uuid import UUID

import cv2
import numpy as np
from agent_app.actors import who_of
from agent_app.coordinates import check_same_image, to_original_geometry, view_frame
from agent_app.datasets import check_in_dataset
from agent_app.drafts import write_row
from agent_app.errors import ApiError, Model, invalid
from agent_app.images import image_info
from agent_app.instructions import version_payload
from agent_app.shapes import Labeled
from fastapi import APIRouter, Request
from pydantic import Field

from . import pictures as display
from .flow import check, outputs, run_values, runner
from .flow.records import plan_now, record_by_plan

router = APIRouter(prefix="/v1")

MAX_IMAGES = 6
METHOD = "sample"

KEPT = ("text", "label_definitions", "leave_out", "goal", "output_goals")

class SampleObject(Labeled):
    ref: str | None = Field(
        None,
        min_length=1,
        max_length=64,
        description="A name for this object, so another object of the image gives it as"
        " parent.",
    )

class SampleImage(Model):
    image_id: str = Field(description="The image the sample is drawn on.")
    coordinate_view_id: UUID | None = Field(
        None,
        description="The view_id of the image you measured on (look type=image); every"
        " geometry is in its pixels. Null: the original image's pixels.",
    )
    objects: Annotated[list[SampleObject], Field(max_length=100)] = Field(
        description="Every object the plan's labels want on this image, in its label's shape;"
        " [] when the image has none of them."
    )
    examples: dict[str, object] = Field(
        default_factory=dict,
        description="Expected non-picture values by output name. Examples only, never measured results. Unknown values may be described in words.",
    )
    note: str = Field(
        "",
        max_length=300,
        description="What this sample shows or leaves open, in the person's language (the"
        " person reads it under the image): 「左の箱は側面を含めない」「重なった箱は1つずつ」.",
    )

class SampleInput(Model):
    preview: dict | None = Field(
        None,
        description="For requested pictures only: a small provisional OpenCV program {inputs, steps, results}, one image input, table calls only, each picture named exactly as in output_goals. This does not change the working flow or count as a run.",
    )
    images: Annotated[list[SampleImage], Field(min_length=1, max_length=MAX_IMAGES)]

def _preview_program(body, goals):
    pictures = {g["name"]: g for g in goals if g["kind"] == "image"}
    expected = {g["name"] for g in goals} - pictures.keys()
    for sample in body.images:
        if set(sample.examples) != expected or any(
            v is None for v in sample.examples.values()
        ):
            raise invalid(
                "Give an example for each non-picture output", expected=sorted(expected)
            )
        if len(json.dumps(sample.examples, ensure_ascii=False)) > 8000:
            raise invalid("Keep sample values short")
    program = body.preview
    if not pictures and program is None:
        return {}
    if (
        not pictures
        or not program
        or not isinstance(program.get("results"), dict)
        or set(program["results"]) != pictures.keys()
    ):
        raise invalid(
            "Preview every requested picture by name", expected=list(pictures)
        )
    steps = program.get("steps")
    inputs = program.get("inputs")
    if (
        set(program) != {"inputs", "steps", "results"}
        or not isinstance(inputs, dict)
        or len(inputs) != 1
        or not isinstance(steps, list)
        or not 1 <= len(steps) <= 64
        or any(
            not isinstance(s, dict) or not s.get("call") or "code" in s or "steps" in s
            for s in steps
        )
        or any(not isinstance(s, dict) or "value" in s for s in inputs.values())
    ):
        raise invalid(
            "A picture preview needs one image input and up to 64 OpenCV calls"
        )
    kinds = {}
    result = check.check(program, kinds_by_ref=kinds)
    if not result["ok"]:
        raise invalid("Invalid sample preview", problems=result["problems"][:10])
    specs = run_values.capture(program, kinds)["outputs"]
    for name, spec in specs.items():
        if not (spec.get("layout") or {}).get("raster"):
            raise invalid(f"Expected picture output {name}")
        if pictures[name]["frame"] == "camera" and (spec.get("attrs") or {}).get(
            "frame"
        ) not in (None, "camera"):
            raise invalid(f"{name} is outside the input coordinate system")
    return pictures

def _draw_pictures(db, dataset_id, image_id, program, pictures):
    if not pictures:
        return []
    try:
        given = runner.given_inputs(db, dataset_id, program, image_id)
        values = runner.table.in_fresh_thread(
            lambda: runner.run_one(program, given, None, runner.Notes(), {})
        )
    except (
        runner.StepFailed,
        ValueError,
        KeyError,
        TypeError,
        IndexError,
        cv2.error,
    ) as exc:
        raise invalid(f"Could not produce sample picture: {exc}") from exc
    info = image_info(db, image_id)
    made = []
    for name, goal in pictures.items():
        value = values.get(name)
        if (
            not isinstance(value, np.ndarray)
            or value.dtype not in (np.uint8, np.uint16)
            or not value.size
            or value.ndim not in (2, 3)
            or (value.ndim == 3 and value.shape[2] not in (1, 3, 4))
        ):
            raise invalid(f"Expected an 8 or 16-bit picture for {name}")
        if goal["frame"] == "camera" and value.shape[:2] != (
            info["height"],
            info["width"],
        ):
            raise invalid(f"{name} must have the input size for a camera overlay")
        picture = outputs.put(db, value) | {"shape": list(value.shape)}
        made.append(
            {
                "name": name,
                "pictures": [picture],
                "list": False,
                "frame": goal["frame"],
                "binary_thumbnail": display.is_mask(value),
            }
        )
    return made

def _plan_content(db, dataset_id, plan):
    write, revision, _ = plan
    if write is not None:
        payload = json.loads(write_row(db, dataset_id, write)["payload_json"])
    else:
        payload = version_payload(db, dataset_id, revision)
    return {k: payload.get(k) for k in KEPT}

def _in_image(db, image):
    """The image's objects as creates in the original image's pixels."""
    frame = None
    if image.coordinate_view_id is not None:
        frame = view_frame(db, image.coordinate_view_id)
        check_same_image(frame, image.image_id)
    creates = []
    for o in image.objects:
        body = o.model_dump(mode="json", exclude_none=True)
        if frame is not None:
            body["geometry"] = to_original_geometry(body["geometry"], frame)
        creates.append({**body, "op": "create"})
    return creates

def _no_flow_values(content, body):

    flows = {
        (d["name"], a["name"])
        for d in content.get("label_definitions") or []
        for a in d.get("attributes") or []
        if a.get("defined_by") == "flow"
    }
    for image in body.images:
        for o in image.objects:
            given = [
                k
                for k, v in (o.attributes or {}).items()
                if (o.label, k) in flows and v not in (None, "")
            ]
            if given:
                raise ApiError(
                    422,
                    "invalid_input",
                    f"{o.label}.{given[0]} is defined by the flow: its values are the names"
                    " of what the flow's processing yields, given when the flow is built;"
                    " a sample carries none (leave it out, draw where the object is)",
                    {"image": image.image_id},
                )

def write_samples(db, dataset_id, body: SampleInput, actor):
    """One record of samples (a trial) by the plan now: the draft's write becomes its version,
    as a run of the flow makes it (records.record_by_plan)."""
    plan = plan_now(db, dataset_id)
    if plan[0] is None and plan[1] is None:
        raise ApiError(
            422,
            "instruction_required",
            "Define the requested outputs before making samples",
        )
    content = _plan_content(db, dataset_id, plan)
    goals = content.get("output_goals") or []
    if not plan[2] and not goals:
        raise ApiError(422, "instruction_required", "The plan has no requested output")
    pictures = _preview_program(body, goals)
    _no_flow_values(content, body)
    seen = set()
    results = []
    for image in body.images:
        check_in_dataset(db, dataset_id, image.image_id)
        if image.image_id in seen:
            raise ApiError(
                422, "invalid_input", "One sample per image", {"image": image.image_id}
            )
        seen.add(image.image_id)
        results.append({"image_id": image.image_id, "objects": _in_image(db, image)})
    settings = {
        "trial_instruction": content,
        "notes": {i.image_id: i.note for i in body.images if i.note},
    }
    if goals:
        settings["output_examples"] = {
            i.image_id: {
                "pictures": _draw_pictures(
                    db, dataset_id, i.image_id, body.preview, pictures
                ),
                "values": i.examples,
            }
            for i in body.images
        }
        settings["sample_preview"] = body.preview
    record = record_by_plan(
        db,
        dataset_id,
        plan,
        results,
        settings=settings,
        actor=actor,
        method=METHOD,
    )
    if pictures:
        record["picture_examples"] = {
            key: v["pictures"] for key, v in settings["output_examples"].items()
        }
    return record

@router.post("/datasets/{dataset_id}/samples")
def write_samples_route(request: Request, dataset_id: str, body: SampleInput):
    """The steward's samples of a few images, kept as one record (a trial)."""
    return write_samples(request.app.state.db, dataset_id, body, who_of(request))
