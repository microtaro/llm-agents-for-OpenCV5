import json
from collections import Counter

from opencv_flow.flow import store as flow_store

from .annotation_sets import current
from .datasets import dataset_row, image_rows
from .errors import invalid
from .image_state import image_states, result_of, state_counts
from .instructions import basis_of
from .label_colors import current_labels, dataset_colors
from .label_ids import names_now
from .label_rules import unfilled
from .run_queries import (
    GOING,
    ran_plan,
    record_results,
    record_row,
    run_row,
    status_facts,
)

VIEWS = ("images", "run", "production")

def _shapes(db, result, name):

    return [
        {
            "id": a["id"],
            "label": name(result["revision"], a["label"]),
            "geometry": a["geometry"],
            "attributes": a["attributes"],
            "parent_id": a["parent_id"],
            "number": a["number"],
        }
        for a in current(db, result["set_id"])
    ]

def _record_items(db, dataset_id, record_id, name):

    if record_row(db, record_id)["dataset_id"] != dataset_id:
        raise invalid("The record is of another dataset")
    results = {r["image_id"]: result_of(r) for r in record_results(db, record_id)}

    def item(image_id):
        result = results.get(image_id)
        if result is None:
            return {"kind": "not_in_run"}, []
        return _badge_of(result), _shapes(db, result, name)

    return item

def _badge_of(result):
    """A card's badge for one result of the images' states: its state and where it came from."""
    return {
        "kind": result["status"],
        **status_facts(result["status"]),
        "result_id": result["result_id"],

        "record_id": result["record_id"],
        "record_number": result["record_number"],
        "record_revision": result["revision"],
        "record_at": result["record_at"],
        "model": result["model"],
        "trial": result["trial"],
        "elapsed_ms": result["elapsed_ms"],
        "cost_usd": result["cost_usd"],
        "by": result["by"],
        "record_kind": result["record_kind"],
        "flow_revision": result["flow_revision"],
        "flow_run": result["flow_run"],
    }

def _version_items(db, states, name):

    def item(image_id):
        state = states[image_id]
        now = state["now"]
        result = now or state["latest"]
        if result is None:
            return {"kind": "no_result"}, []
        badge = _badge_of(result)
        if now is not None:

            badge.update(
                criteria=now["criteria"], checked=now["checked"], other=now["other"]
            )
        return badge, _shapes(db, result, name)

    return item

def gallery(db, dataset_id, view, plan, record_id=None):

    dataset_row(db, dataset_id)
    if view not in VIEWS:
        raise invalid("view must be images, run or production")
    key, criteria = basis_of(plan)
    definitions = plan.get("label_definitions")

    _, states = image_states(db, dataset_id, key, criteria)
    name = names_now(db, dataset_id)
    if view == "run" and record_id:
        item = _record_items(db, dataset_id, record_id, name)
    elif view in ("run", "production"):
        item = _version_items(db, states, name)
    else:

        def item(_image_id):
            return {"kind": "none"}, []

    if not (view == "run" and record_id) and view != "images":
        plain = item

        def item(image_id):
            badge, shapes = plain(image_id)
            failures = states[image_id]["failures"]
            if failures:
                badge = {**badge, "failures": failures}

            now = states[image_id]["now"]
            if definitions and now is not None:
                objects = (
                    shapes
                    if badge.get("result_id") == now["result_id"]
                    else _shapes(db, now, name)
                )
                missing = unfilled(definitions, objects)
                if missing:
                    badge = {**badge, "unfilled": missing}
            return badge, shapes

    images = image_rows(db, dataset_id)

    earlier = {i: s["earlier"] for i, s in states.items() if s["earlier"]}

    runs = {}
    answers = {}

    def mark_answers(badge, shapes):

        record = badge.get("record_id")
        if not record or not shapes:
            return
        if record not in answers:
            row = next(iter(record_results(db, record)), None)
            revision = row["instruction_revision"] if row else None
            labels = []
            if revision is not None:
                settings = json.loads(row["settings_json"] or "{}")
                labels = (
                    ran_plan(db, dataset_id, revision, settings).get(
                        "label_definitions"
                    )
                    or []
                )
            answers[record] = {
                name(revision, d["name"]) for d in labels if d.get("shape") == "image"
            }
        for obj in shapes:
            if obj["label"] in answers[record]:
                obj["image_answer"] = True

    samples = {}

    def example_of(badge, image_id):
        record = badge.get("record_id")
        if not record or not badge.get("trial"):
            return {}
        if record not in samples:
            row = run_row(db, record)
            samples[record] = (
                json.loads(row["settings_json"] or "{}").get("output_examples", {})
                if row
                else {}
            )
        return samples[record].get(image_id, {})

    def pictures_of(badge, image_id):
        run_id = badge.get("flow_run")
        if not run_id:
            return example_of(badge, image_id).get("pictures", [])
        if run_id not in runs:
            runs[run_id] = flow_store.picture_outputs(db, run_id)
        return runs[run_id].get(image_id, [])

    items = []
    for image in images:
        badge, shapes = item(image["id"])
        mark_answers(badge, shapes)
        if badge.get("kind") == "no_result" and image["id"] in earlier:

            badge = {"kind": "stale"}
        if badge.get("kind") == "stale" and image["id"] in earlier:

            found = earlier[image["id"]]
            badge = {
                **badge,
                "earlier_revision": found["revision"],
                "record_id": found["record_id"],
                "record_number": found["record_number"],
                "record_revision": found["revision"],
                "record_at": found["record_at"],
                "model": found["model"],
                "trial": found["trial"],
            }
        items.append(
            {
                "image": {
                    "id": image["id"],
                    "name": image["name"],
                    "width": image["width"],
                    "height": image["height"],
                    "origin": image["origin"],
                    "source_path": image["source_path"],
                },
                "badge": badge,
                "annotations": shapes,
                "outputs": pictures_of(badge, image["id"]),
                **(
                    {"sample_values": example["values"]}
                    if (example := example_of(badge, image["id"]))
                    else {}
                ),
            }
        )

    shown = current_labels(db, dataset_id) | {
        a["label"] for item in items for a in item["annotations"]
    }
    return {
        "view": view,
        "record_id": record_id,
        "requirement_key": key,

        "counts": state_counts(states),

        "unfilled": dict(
            Counter(n for i in items for n in i["badge"].get("unfilled", ()))
        ),
        "label_colors": {
            label: color
            for label, color in dataset_colors(db, dataset_id, shown).items()
            if label in shown
        },
        "items": items,
        "missing_labels": _missing_labels(db, dataset_id, view, record_id, items, name),
    }

def _missing_labels(db, dataset_id, view, record_id, items, name):

    if view != "run" or not record_id:
        return []
    if (
        record_row(db, record_id)["kind"] == "run"
        and run_row(db, record_id)["status"] in GOING
    ):
        return []
    row = next(iter(record_results(db, record_id)), None)
    if row is None or row["instruction_revision"] is None:
        return []
    revision = row["instruction_revision"]
    drawn = {a["label"] for item in items for a in item["annotations"]}

    settings = json.loads(row["settings_json"]) if row["settings_json"] else {}
    labels = ran_plan(db, dataset_id, revision, settings).get("label_definitions") or []
    return [n for n in (name(revision, d["name"]) for d in labels) if n not in drawn]
