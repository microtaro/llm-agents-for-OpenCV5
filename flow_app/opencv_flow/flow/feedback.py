"""Bind the person's words to the actual write, place, image and experiment.
A description of a correction is never evidence that it was applied.
"""

import json
from typing import Annotated

from agent_app.errors import ApiError, Model, invalid, not_found
from pydantic import Field

from . import (
    check,
    experiments,
    implementation,
    run_values,
    runner,
    selection,
    store,
    study_review,
    survey,
    sweep,
)
from .implementation import program as _program
from .outcome_view import OutputPlace, channel_of

class Number(Model):
    at: str = Field(min_length=1, max_length=512)
    arg: str = Field(min_length=1, max_length=80)
    value: float

class ArrayPart(Model):
    row: int = Field(ge=0)
    column: int = Field(ge=0)
    rows: int = Field(ge=1)
    columns: int = Field(ge=1)

def subset_of_display(preview, part):
    """A slice of the saved array. Never slice downsampled or projected values."""
    if (
        not preview
        or preview["mode"] not in ("graph", "matrix")
        or preview.get("sampled")
    ):
        raise invalid("Choose an unabridged signal or matrix")
    rows = preview["data"]
    bottom = part.row + part.rows
    last = part.column + part.columns
    if (
        bottom > len(rows)
        or not rows
        or any(last > len(r) for r in rows[part.row : bottom])
    ):
        raise invalid("Selection outside the saved array")
    chosen = [r[part.column : last] for r in rows[part.row : bottom]]
    numbers = [v for r in chosen for v in r if v is not None]
    selection = {
        "mode": preview["mode"],
        "shape": preview["shape"],
        "count": part.rows * part.columns,
        "finite": len(numbers),
        "min": min(numbers, default=None),
        "max": max(numbers, default=None),
    }
    if selection["count"] <= 96:
        selection["values"] = chosen
    else:
        selection["first_values"] = [r[:12] for r in chosen[:4]]
        selection["truncated"] = True
    return selection

class StudyPoint(Model):
    trial_id: str = Field(min_length=1, max_length=100)
    image_id: str = Field(min_length=1, max_length=200)
    output: str = Field(min_length=1, max_length=512)
    reference: float = Field(allow_inf_nan=False)

class FlowFocus(OutputPlace):
    study: StudyPoint | None = None
    array_part: ArrayPart | None = None
    write: int | None = Field(None, ge=1)
    revision: int | None = Field(None, ge=1)
    range: str | None = Field(None, max_length=100)
    run: str | None = Field(None, max_length=100)
    before: str | None = Field(None, max_length=100)
    signed_limit: float | None = Field(None, gt=0, allow_inf_nan=False)
    output_boxes: (
        list[
            Annotated[
                list[Annotated[int, Field(ge=0, le=100000)]],
                Field(min_length=4, max_length=4),
            ]
        ]
        | None
    ) = Field(None, min_length=1, max_length=20)
    section: str | None = Field(None, max_length=200)
    goal_output: str | None = Field(None, max_length=1024)
    inlet: str | None = Field(None, min_length=1, max_length=1024)
    outlet: str | None = Field(None, min_length=1, max_length=1024)
    moved: list[Number] | None = Field(None, max_length=40)
    targets: list[Annotated[str, Field(min_length=1, max_length=1024)]] | None = Field(
        None, min_length=1, max_length=200
    )
    correct: bool = False

def _brief(db, dataset, run_id, image, focus):
    run = experiments.outcome(db, dataset, run_id, only_image=image)
    item = next((r for r in run["results"] if r["image_id"] == image), None)
    out = {
        k: run[k]
        for k in (
            "id",
            "write_id",
            "revision",
            "images",
            "failed",
            "record_id",
            "trial",
        )
    }
    if run.get("moved"):
        out["preview_only"] = run["moved"]
        if run.get("tuning"):
            out["channels_for_parameters"] = run["tuning"]
    if item:
        if run.get("notices"):
            out["checks_to_review"] = run["notices"][:12]
        chosen = item["outputs"].get(focus.output) or {}
        preview = chosen.get("preview")
        if chosen and focus.output:
            out["value_spec"] = run["value_specs"].get(focus.output)
            out["type_source"] = run["type_source"]
        if preview and focus.channel is not None and run_id == focus.run:
            raise invalid("Use an array slice instead of an image channel")
        if focus.plane is not None:
            try:
                preview = experiments.array_plane(db, chosen, focus.plane)
                out["slice"] = preview["slice"] | {"shape": preview["shape"]}
                if preview.get("frame"):
                    out["slice"]["frame"] = preview["frame"]
                if preview.get("components"):
                    out["slice"]["components"] = preview["components"]
            except ApiError:
                if run_id == focus.run:
                    raise
                preview = None
                out["selection_missing"] = True
        if focus.array_part:
            if run_id == focus.run:
                out["selected_values"] = subset_of_display(preview, focus.array_part)
            elif preview:
                try:
                    out["selected_values"] = subset_of_display(
                        preview, focus.array_part
                    )
                except ApiError:
                    out["selection_missing"] = True
        out["outputs_on_image"] = {
            k: {
                f: v[f]
                for f in (
                    "len",
                    "shape",
                    "dtype",
                    "frame",
                    "color_space",
                    "planes",
                    "signed",
                    "min",
                    "max",
                    "value",
                    "mask",
                    "objects",
                )
                if f in v and (f != "value" or len(str(v[f])) <= 450)
            }
            for k, v in item["outputs"].items()
        }
        if item["refusal"]:
            out["refusal"] = item["refusal"][:300]
    return out

def context(db, dataset, focus, image):
    """Resolve only references owned by this dataset; keep run and plan identifiers separate."""
    if not dataset:
        raise invalid("A flow belongs to one dataset")
    store.tables(db)
    if image and image not in runner.dataset_images(db, dataset):
        raise not_found("Image of the dataset")
    out = focus.model_dump(exclude_none=True)
    write, revision = focus.write, focus.revision
    if focus.range:
        trials = store.trials(db, dataset, kind="range", ids=[focus.range])
        if not trials:
            raise not_found("Range")
        trial = trials[0]
        write, revision = trial["write_id"], trial["revision"]
        out["step"] = trial["at"]
        out["range_preview_only"] = {
            "arg": trial["arg"],
            "now": trial["answer"]["now"],
            "tested": [v["change"]["value"] for v in trial["variants"]],
        }
        if trial["answer"].get("held"):
            out["range_preview_only"]["held_in_every_column"] = trial["answer"]["held"]
    if (focus.array_part or focus.plane is not None) and (
        not image
        or not focus.run
        or not focus.output
        or focus.step
        or focus.range
        or focus.output_boxes
        or focus.item is not None
        or focus.channel is not None
    ):
        raise invalid("Choose a numerical range on a saved output")
    if focus.run:
        run = _brief(db, dataset, focus.run, image, focus)
        if focus.plane is not None and "slice" not in run:
            raise not_found("Selected array slice on this image")
        if focus.array_part and "selected_values" not in run:
            raise not_found("Selected value in this run")
        write, revision = run["write_id"], run["revision"]
        out["result"] = run
        if focus.before:
            prior = _brief(db, dataset, focus.before, image, focus)
            if focus.plane is not None and not run_values.matching_slices(
                prior.get("slice"), run["slice"]
            ):
                prior.pop("selected_values", None)
                prior.pop("slice", None)
                prior["selection_missing"] = True
            out["compared_with"] = prior
    selected = []
    if focus.output is not None:
        if not focus.run:
            raise invalid("An output belongs to an experiment")
        selected = [
            out.get(k, {}).get("outputs_on_image", {}).get(focus.output)
            for k in ("result", "compared_with")
        ]
        if all(value is None for value in selected):
            raise not_found("Output on this image")
        if focus.item is not None and not any(
            value and focus.item < value.get("len", 0) for value in selected
        ):
            raise not_found("Output item")
    if focus.channel is not None:
        if (
            not focus.run
            or not image
            or not focus.output
            or focus.array_part
            or focus.step
            or focus.range
        ):
            raise invalid("Choose a channel on a saved image")
        picture = selected[0] or {}
        if focus.item is not None:
            picture = experiments.selected_output(
                db, dataset, focus.run, image, focus.output, focus.item
            )
        out["viewed_channel"] = channel_of(picture, focus.channel)
    if focus.signed_limit is not None and (
        not focus.output_boxes
        or not focus.output
        or not (selected[0] or {}).get("signed")
    ):
        raise invalid("A signed scale requires a signed output image")
    if focus.output_boxes:
        from . import visual_delta

        if not focus.run or not focus.output or not image or focus.step or focus.range:
            raise invalid("Output boxes require a saved image result")
        index = focus.item or 0
        path = visual_delta.saved_file(
            db, dataset, focus.run, image, focus.output, index
        )
        pixels = visual_delta.picture_region(path, focus.output_boxes)
        out["output_frame"] = {
            "dataset": dataset,
            "width": pixels.shape[1],
            "height": pixels.shape[0],
            "sha256": path.stem,
            **({"frame": frame} if (frame := (selected[0] or {}).get("frame")) else {}),
            "region_values": visual_delta.region_values(
                pixels, focus.output_boxes, focus.channel
            ),
            **(
                {"color_space": space}
                if (space := (selected[0] or {}).get("color_space"))
                else {}
            ),
            "coordinates": "output pixels [x,y,width,height], origin at top left, NOT camera coordinates",
            "flow_look": {
                "image_id": image,
                "saved_run": focus.run,
                "saved_output": focus.output,
                "saved_item": index,
                **({"channel": focus.channel} if focus.channel is not None else {}),
            },
        }
    if revision:
        write = None
    flow = experiments.source(db, dataset, write, revision)
    out["write"] = write
    out["revision"] = revision
    if focus.study:
        if (
            focus.run
            or focus.range
            or focus.moved
            or focus.targets
            or focus.step
            or focus.correct
        ):
            raise invalid(
                "Attach a study to a saved flow without an edit or another experiment"
            )
        subject = (
            write if write else store.version_row(db, dataset, revision)["write_id"]
        )
        out["study_preview_only"] = study_review.attachment(
            db, dataset, subject, focus.study
        )
    if focus.goal_output and focus.goal_output not in (
        flow.get("results") or {"result": flow.get("result")}
    ):
        raise not_found("Flow output")
    if focus.targets:
        out.update(selection.describe(flow, focus.targets))
    section = focus.section
    step_ref = out.get("step")
    if step_ref:
        step = sweep.step_at(flow.get("steps"), step_ref)
        if not step:
            raise not_found("Flow step")
        out["operation"] = {
            k: step[k]
            for k in ("call", "code", "args", "does", "inputs", "declare")
            if k in step
        }
        section = next(
            (
                str(s["id"])
                for s in flow.get("sections", [])
                if any(
                    step_ref in check.within(st) for st in check.section_steps(flow, s)
                )
            ),
            section,
        )
    if section:
        part = next(
            (s for s in flow.get("sections", []) if str(s.get("id")) == section), None
        )
        if not part:
            raise not_found("Flow section")
        out["section"] = section
        out["section_name"] = part.get("name")
        out["purpose"] = part.get("does")
        out["section_steps"] = part.get("steps")
    if focus.inlet or focus.outlet:

        from .display_choices import candidates

        _, ports = candidates(flow, None)
        if not any(
            p["section"] == section
            and p["outlet"] == focus.outlet
            and p.get("inlet") == focus.inlet
            for p in ports.values()
        ):
            raise invalid("The displayed ports are not connected in this section")
    if focus.moved:
        try:
            survey.with_values(flow, out["moved"])
        except ValueError as e:
            raise invalid(str(e)) from e
        out["preview_only"] = experiments.parameters(flow, out.pop("moved"))

    out["edit_base"] = edit_base(db, dataset)
    out["historical"] = out["edit_base"] != {"write": write, "revision": revision}
    return out

def edit_base(db, dataset):
    """Same priority as the worker's flow_read, captured before it changes anything."""
    store.tables(db)
    draft = store.draft_row(db, dataset, "steward") or store.draft_row(db, dataset)
    if draft:
        return {"write": draft["write_id"], "revision": None}
    return {
        "write": None,
        "revision": store.in_use(db, dataset) or store.latest_revision(db, dataset),
    }

def _previous(db, dataset, base, job_id):
    if not base.get("write") and not base.get("revision"):
        return None
    current = set(runner.dataset_images(db, dataset))
    candidates = db.execute(
        """SELECT id FROM flow_runs WHERE dataset_id=? AND state='done'
           AND (write_id=? OR revision=?) AND trial_id IS NULL AND job_id IS NOT ?
           AND images=? AND failed<images ORDER BY (failed=0) DESC, started_at DESC,rowid DESC""",
        (dataset, base.get("write"), base.get("revision"), job_id, len(current)),
    )
    return next(
        (r["id"] for r in candidates if store.images_of_run(db, r["id"]) == current),
        None,
    )

def evidence(db, dataset, job_id, context, *, image=None):
    """Check this job's last write and *its* run. Earlier runs and probes don't qualify."""
    store.tables(db)
    row = db.one(
        "SELECT * FROM flow_draft_writes WHERE dataset_id=? AND job_id=? ORDER BY id DESC LIMIT 1",
        (dataset, job_id),
    )
    if row is None:
        return {"status": "no_write"} if context.get("correct") else None
    base = context["edit_base"]
    old = (
        experiments.source(db, dataset, base["write"], base["revision"])
        if base.get("write") or base.get("revision")
        else {}
    )
    new = json.loads(row["flow_json"])
    info = {"write": row["id"], "reason": row["reason"]}
    info["before"] = _previous(db, dataset, base, job_id)
    info["created"] = not old
    previous, current_program = _program(old), _program(new)
    if previous == current_program:
        return info | {"status": "no_edit"}
    run = db.one(
        """SELECT * FROM flow_runs WHERE dataset_id=? AND write_id=? AND job_id=?
            AND state='done' AND trial_id IS NULL ORDER BY started_at DESC LIMIT 1""",
        (dataset, row["id"], job_id),
    )
    if not run:
        return info | {"status": "not_run"}
    current = set(runner.dataset_images(db, dataset))
    seen = store.images_of_run(db, run["id"])
    info |= {"run": run["id"], "images": len(seen), "failed": run["failed"]}
    if not seen or seen != current or run["images"] != len(seen):
        return info | {"status": "partial"}
    if run["failed"]:
        return info | {"status": "failed"}
    if old:
        from . import plan_conditions, records

        assessment = implementation.assessment(
            old,
            new,
            previous,
            current_program,
            plan_conditions.conditions(records.plan_for_run(db, run)),
        )
        info["assessment"] = assessment
        info["logic_changed"] = any(
            s["description"] == "updated" for s in assessment["sections"]
        )
    pointed = context.get("array_part") or context.get("output_boxes")
    targets = context.get("targets") or []
    if pointed and image and context.get("run") and context.get("output"):
        info["view_effect"] = _output_effect(
            db, dataset, context["run"], run["id"], image, context
        )
        if not targets:
            targets = ["result:" + context["output"]]
    if old and targets:

        if context.get("historical"):
            info["scope"] = {"relation": "historical"}
        else:
            info["scope"] = selection.impact(
                old, new, previous, current_program, targets
            )

    return info | {"status": "ran"}

def requires_review(change):

    return (
        change["status"] != "ran"
        or change.get("scope", {}).get("relation") == "outside"
    )

def retry_message(change):
    return (
        "Check the original request against the saved evidence: "
        + json.dumps(change, ensure_ascii=False)
        + ". Do not make edits if the person asked only for advice, a preview or an explanation. "
        "If asked to create or change the algorithm and the request is actionable, "
        "finish the actual executable edit and its logic, check the connections, run the FINAL "
        "write on ALL images, and inspect outputs now. If scope.relation is outside, "
        "the saved edit did not touch the selected nodes or their data path. Verify the "
        "chosen section, connections and requested effect. If the other location was "
        "intentional, explain it without making a gratuitous edit. "
        "Do not repeat completed work. If you "
        "need a decision, ask only for it. If no change is warranted or possible, explain "
        "exactly why and what remains unchanged. Do not claim a fix that did not run."
    )

def _output_effect(db, dataset, before, after, image, focus):
    """Read the exact stored coordinates the person marked on an earlier result.

    The comparison is intentionally independent of the version the worker
    started from. In particular the person may be looking at a trial variant.
    """
    import cv2
    import numpy as np

    from . import color_view, visual_delta

    name = focus["output"]
    report = {"against": before, "output": name, "image": image}
    boxes = focus.get("output_boxes")
    try:
        saved = []
        basis = []
        for rid in (before, after):
            data = experiments.outcome(db, dataset, rid, only_image=image)
            items = data["results"]
            if not items or items[0]["refusal"]:
                return report | {"status": "unavailable"}
            if name not in items[0]["outputs"]:
                return report | {"status": "missing"}
            saved.append(items[0]["outputs"][name])
            basis.append(run_values.basis(data["value_specs"].get(name, {})))
        if basis[0] != basis[1]:
            return report | {"status": "axes"}
        if boxes:
            channel = focus.get("channel")
            pictures = []
            for rid, output in zip((before, after), saved, strict=True):
                if output.get("preview") or output.get("marks") is not None:
                    return report | {"status": "axes"}
                file = visual_delta.saved_file(
                    db, dataset, rid, image, name, focus.get("item", 0)
                )
                pictures.append(
                    color_view.component(
                        visual_delta.picture_region(file, boxes), channel
                    )
                )
            old, new = pictures
            if old.shape != new.shape:
                return report | {"status": "axes"}

            counts = []
            for x, y, w, h in boxes:
                delta = visual_delta._different(
                    old[y : y + h, x : x + w], new[y : y + h, x : x + w]
                )
                if delta.ndim == 3:
                    delta = delta.any(axis=2)
                counts.append(
                    {
                        "box": [x, y, w, h],
                        "total": w * h,
                        "changed": int(np.count_nonzero(delta)),
                    }
                )
            return report | {"status": "pixels", "regions": counts}
        part = ArrayPart.model_validate(focus["array_part"])
        views = [
            experiments.array_plane(db, v, focus["plane"])
            if focus.get("plane") is not None
            else v.get("preview") or {}
            for v in saved
        ]
        if (
            views[0].get("mode") != views[1].get("mode")
            or views[0].get("shape") != views[1].get("shape")
            or views[0].get("components") != views[1].get("components")
        ):
            return report | {"status": "axes"}
        cells = []
        for view in views:
            subset_of_display(view, part)
            cells.append(
                [
                    n
                    for row in view["data"][part.row : part.row + part.rows]
                    for n in row[part.column : part.column + part.columns]
                ]
            )
        if any(n is None for values in cells for n in values):
            return report | {"status": "unavailable"}
        return report | {
            "status": "cells",
            "area": part.model_dump(),
            "total": len(cells[0]),
            "changed": sum(a != b for a, b in zip(*cells, strict=True)),
        }
    except (ApiError, OSError, ValueError, cv2.error):
        return report | {"status": "unavailable"}
