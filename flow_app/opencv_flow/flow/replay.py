"""Check a trace against the exact run and image whose values are on screen."""

import hashlib
import json

import cv2
import numpy as np
from agent_app.errors import ApiError, not_found

from . import experiments, graph, operations, outputs, runner, visual_delta

def final_key(value, key):
    """Use the storage format for JSON and the original dtype/shape/bytes for arrays."""
    if isinstance(value, np.ndarray) or outputs.picture_list(value) is not None:
        return key
    try:
        data, _ = outputs.encoded(value)
    except (ValueError, TypeError, OverflowError):
        return None
    return hashlib.sha256(data).hexdigest()

def stored_key(db, record):
    if "items" in record:
        if len(record["items"]) != record.get("len"):
            return None
        keys = [stored_key(db, item) for item in record["items"]]
        return runner._digest("list", keys) if all(keys) else None
    try:
        path = outputs.find(db, record["sha256"], record["ext"])
        with path.open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        if digest != record["sha256"]:
            return None
        if record["ext"] == "json":
            return digest
        value = visual_delta._array(path)
        if value is None:
            return None

        if value.ndim == 2 and record.get("shape") == [*value.shape, 1]:
            value = value[..., None]
        return runner._preview_key(value)
    except (ApiError, KeyError, OSError, ValueError, TypeError, cv2.error):
        return None

def compare(db, record, seen):
    groups = {"matched": [], "different": [], "unavailable": []}
    if (
        not record
        or record["refusal"]
        or not record["outputs_json"]
        or seen.get("refusal")
    ):
        return groups | {"status": "unavailable"}
    saved = json.loads(record["outputs_json"])
    live = seen["final"]
    for name in sorted(saved.keys() | live.keys()):
        if name not in saved or name not in live:
            groups["different"].append(name)
            continue
        original = stored_key(db, saved[name])
        replayed = live[name].get("stored_key")
        if not original or not replayed:
            groups["unavailable"].append(name)
        elif original == replayed:
            groups["matched"].append(name)
        else:
            groups["different"].append(name)
    status = (
        "different"
        if groups["different"]
        else "unavailable"
        if groups["unavailable"] or not groups["matched"]
        else "matched"
    )
    return groups | {"status": status}

def inspect(db, dataset, run_id, image_id, *, plane=None):
    run = operations.run_row(db, dataset, run_id)
    operations.REPLAY.require(operations.facts(db, run))
    if image_id not in runner.dataset_images(db, dataset):
        raise not_found("Image of the dataset")
    record = db.one(
        "SELECT outputs_json,refusal FROM flow_results WHERE run_id=? AND image_id=?",
        (run_id, image_id),
    )
    flow = experiments._ran_flow(db, dataset, run_id)
    if plane is not None:
        return runner.look(db, dataset, flow, image_id, plane=plane)
    moved = (
        experiments._trial_run(db, dataset, run["trial_id"], run_id).get("moved", [])
        if run["trial_id"]
        else []
    )
    seen = runner.look(db, dataset, flow, image_id, compare=True)
    settings = json.loads(run["settings_json"] or "{}")
    proof = compare(db, record, seen) | {
        "run_id": run_id,
        "image_id": image_id,
        "saved_opencv": settings.get("opencv"),
        "current_opencv": cv2.__version__,
    }
    return seen | {
        "replay": proof,
        "revision": run["revision"],
        "write_id": run["write_id"],
        "moved": [{k: entry[k] for k in ("at", "arg", "value")} for entry in moved],
        "graph": graph.flow_graph(flow, seen["pictures"]),
    }
