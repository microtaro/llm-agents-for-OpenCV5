"""The place on a saved result. Used for a worker's read and show, and a person's focus.

A record, an editable flow and an execution are different objects. This one is
addressed by an immutable flow run, including an experimental variant.
"""

import json
from typing import Annotated

from agent_app.datasets import image_id_of
from agent_app.errors import Model, invalid, not_found
from pydantic import Field, model_validator

from . import experiments, operations, store, sweep

Name = Annotated[str, Field(min_length=1, max_length=500)]

class OutputPlace(Model):
    output: Name | None = None
    item: int | None = Field(None, ge=0)
    channel: int | None = Field(None, ge=0, le=3)
    plane: int | None = Field(None, ge=0)
    step: Name | None = None

class OutcomeWhere(OutputPlace):
    image: Name | None = None
    against: Name | None = None

    @model_validator(mode="after")
    def coherent(self):
        if self.step and self.output:
            raise ValueError("Choose a final output or an intermediate step")
        if not self.output and any(
            x is not None for x in (self.channel, self.item, self.plane)
        ):
            raise ValueError("Specify the output first")
        if self.plane is not None and (
            self.item is not None or self.channel is not None
        ):
            raise ValueError("An array plane is not an image channel or a list item")
        return self

def channel_of(saved, index):
    shape = saved.get("shape") or []
    if (
        saved.get("preview")
        or len(shape) != 3
        or shape[2] not in (2, 3, 4)
        or index >= shape[2]
    ):
        raise invalid("No such output channel")
    return {"index_from_zero": index, "color_space": saved.get("color_space")}

def _one(db, dataset, w, run):
    store.tables(db)
    row = operations.run_row(db, dataset, run)
    if row["state"] != "done":
        raise invalid("Choose a finished run")
    if w.against:
        baseline = operations.run_row(db, dataset, w.against)
        if baseline["state"] != "done":
            raise invalid("Choose a finished comparison")
        if baseline["trial_id"]:
            experiments._trial_run(db, dataset, baseline["trial_id"], baseline["id"])
    if w.step:
        program = experiments._ran_flow(db, dataset, run)
        if not sweep.step_at(program.get("steps"), w.step):
            raise not_found("Step of this run")
    image = image_id_of(db, dataset, w.image) if w.image else None
    if image is None:

        first = db.one(
            """SELECT r.image_id FROM flow_results r
            JOIN task_images d ON r.image_id=d.image_id AND d.dataset_id=?
            WHERE r.run_id=? AND (? IS NULL OR EXISTS
                (SELECT 1 FROM json_each(r.outputs_json) WHERE key=?))
            ORDER BY r.refusal IS NOT NULL,d.position LIMIT 1""",
            (dataset, run, w.output, w.output),
        )
        if first is None:
            raise not_found("Image or output of this run")
        image = first["image_id"]
    found = experiments.outcome(db, dataset, run, only_image=image)
    if not found["results"]:
        raise not_found("Image of this run")
    on = found["results"][0]
    place = {"run": run, "image": image}
    if w.against:
        if not db.one(
            "SELECT 1 FROM flow_results WHERE run_id=? AND image_id=?",
            (w.against, image),
        ):
            raise not_found("Image in comparison run")
        place["against"] = w.against
    data = {
        "id": run,
        "place": place,
        "write": row["write_id"],
        "revision": row["revision"],
        "record": row["record_id"],
        "trial": found["trial"],
        "images": row["images"],
        "failed": row["failed"],
        "outputs": list(on["outputs"]),
        "refusal": on["refusal"],
        "availability": found["availability"],
    }
    if found.get("moved"):
        data["moved"] = found["moved"]
    if w.step:
        place["step"] = w.step
    if w.output:
        saved = on["outputs"].get(w.output)
        if not saved:
            raise not_found("Output of this image")
        if w.item is not None and "items" not in saved:
            raise invalid("This output is not a list of images")
        reading = experiments.read_value(db, saved, w.item or 0, 0, w.plane)
        if w.channel is not None:
            if not reading.get("picture"):
                raise invalid("Only images have channels")
            data["viewed_channel"] = channel_of(reading, w.channel)
        data["reading"] = reading
        data["value_spec"] = found["value_specs"].get(w.output)
        data["type_source"] = found["type_source"]
        place.update(
            w.model_dump(include=set(OutputPlace.model_fields), exclude_none=True)
        )
    return data

def recent(db, dataset, w):
    store.tables(db)
    if w.model_dump(exclude_none=True):
        raise invalid(
            "Give the id of one outcome (frun-…) when choosing an image or output"
        )
    return [
        {
            k: row[k]
            for k in (
                "id",
                "started_at",
                "revision",
                "write_id",
                "record_id",
                "images",
                "failed",
                "trial_id",
            )
        }
        for row in experiments.options(db, dataset)
    ]

def show(found):
    if not found["id"]:
        raise invalid("Show one outcome by its run id (frun-…)")
    return {"outcome": found["items"][0]["place"]}

def after_edit(db, dataset, change, focus):
    """Link an answer to the inspected output only when it still exists.

    A ref in a replaced graph may denote a different intermediate. Keep the
    graph diff for these, never point at a coincidentally equal step number.
    """
    from agent_app.errors import ApiError

    run, image = change.get("run"), change.get("image")
    if not (run and image and focus.get("output")) or focus.get("step"):
        return None
    fields = {k: focus[k] for k in ("output", "item", "plane", "channel") if k in focus}
    where = OutcomeWhere(image=image, **fields)
    try:
        checked = _one(db, dataset, where, run)
    except ApiError:
        return None
    saved = focus.get("result") or {}
    place = checked["place"]
    if "plane" in fields:
        from . import run_values

        if not run_values.matching_slices(
            saved.get("slice"), checked["reading"].get("display")
        ):
            return None
    if "channel" in fields and focus.get("viewed_channel") != checked.get(
        "viewed_channel"
    ):
        return None
    effect = change.get("view_effect") or {}
    if effect.get("status") in ("cells", "pixels"):
        place["against"] = effect["against"]
    elif change.get("before"):
        place["against"] = change["before"]
    return place

def event_places(db, dataset, events):
    """Follow the request of the actual job, also for earlier chat lines.
    Do not infer association by adjacent lines or rewrite a stored event.
    """
    by_job = {
        event["job_id"]: change
        for event in events
        if event.get("job_id")
        and (change := (event["data"] or {}).get("flow_change"))
        and change.get("image")
        and change.get("run")
        and "outcome" not in change
    }
    if not by_job:
        return
    slots = ",".join("?" for _ in by_job)
    rows = db.execute(
        f"""SELECT j.id,e.data_json FROM jobs j JOIN agent_events e
        ON j.request_event_id=e.id AND e.dataset_id=j.dataset_id
        WHERE j.dataset_id=? AND j.id IN ({slots})""",
        (dataset, *by_job),
    )
    for r in rows:
        looking = json.loads(r["data_json"] or "{}").get("looking_at") or {}
        change = by_job[r["id"]]
        if looking.get("image_id") == change["image"]:
            change["outcome"] = after_edit(
                db, dataset, change, looking.get("flow") or {}
            )

def request_mark(db, run):

    if not run["job_id"]:
        return None
    answers = db.execute(
        """SELECT data_json FROM agent_events
        WHERE kind='ai' AND dataset_id=? AND job_id=?""",
        (run["dataset_id"], run["job_id"]),
    )
    for event in answers:
        change = json.loads(event["data_json"] or "{}").get("flow_change") or {}
        place = change.get("outcome") or {}
        effect = change.get("view_effect") or {}
        if (
            change.get("run") != run["id"]
            or place.get("run") != run["id"]
            or change.get("image") != place.get("image")
            or any(
                not place.get(k) or place[k] != effect.get(k)
                for k in ("against", "output", "image")
            )
        ):
            continue
        if effect.get("status") == "cells" and effect.get("area"):
            return place | {"area": effect["area"]}
        if effect.get("status") == "pixels" and effect.get("regions"):
            return place | {"boxes": [r["box"] for r in effect["regions"]]}
    return None
