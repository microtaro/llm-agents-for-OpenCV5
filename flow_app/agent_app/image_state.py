import json

from .confirmations import checked_by
from .datasets import image_ids
from .images import image_names
from .run_queries import (
    SUCCESS,
    WAITING,
    dataset_results,
    is_trial,
    made_criteria,
    of_requirement,
    of_version,
    run_number,
)

def result_of(row):

    settings = json.loads(row["settings_json"]) if row["settings_json"] else {}
    cost = json.loads(row["cost_json"]) if row["cost_json"] else {}
    return {
        "result_id": row["id"],
        "record_id": row["record_id"],
        "record_number": row["record_number"],
        "run_id": row["run_id"],
        "status": row["status"],
        "set_id": row["set_id"],
        "message": row["message"],
        "revision": row["instruction_revision"],
        "model": settings.get("model"),
        "by": row["result_by"],
        "record_kind": row["record_kind"],
        "trial": is_trial(settings),
        "record_at": row["record_at"],
        "elapsed_ms": row["elapsed_ms"],
        "cost_usd": cost.get("usd"),

        "flow_revision": settings.get("flow_revision"),
        "flow_run": settings.get("flow_run"),
    }

def image_states(db, dataset_id, against, criteria):

    key = against
    newest, latest, earlier, failed = {}, {}, {}, {}
    rows_of = {}
    running = {}

    for row in dataset_results(db, dataset_id):
        image_id = row["image_id"]
        if row["status"] in WAITING:
            running[image_id] = row["run_id"]
        if not of_version(row):
            continue
        if not of_requirement(row, key):
            if row["status"] in SUCCESS:
                earlier[image_id] = result_of(row)
            continue
        result = result_of(row)
        latest[image_id] = result
        if row["status"] in SUCCESS:
            newest[image_id] = result
            rows_of[row["id"]] = row
            failed.pop(image_id, None)
        elif row["status"] == "failed":
            failed.setdefault(image_id, []).append(result)
    by_criteria = _by_criteria(db, dataset_id, criteria)
    states = {}
    for image_id in image_ids(db, dataset_id):
        now = newest.get(image_id)
        if now is not None:
            now = {**now, **by_criteria(rows_of[now["result_id"]])}
        rows = failed.get(image_id)
        failures = None
        if rows:
            parts = {}
            for r in rows:
                parts[r["revision"]] = parts.get(r["revision"], 0) + 1
            failures = {
                "parts": [{"revision": v, "count": c} for v, c in parts.items()],
                "reason": rows[-1]["message"] or "",
            }
        states[image_id] = {
            "image_id": image_id,
            "now": now,
            "latest": latest.get(image_id),

            "earlier": earlier.get(image_id),
            "failures": failures,
            "running": image_id in running,

            "writing": {
                "run_id": running[image_id],
                "run_number": run_number(db, running[image_id]),
            }
            if image_id in running
            else None,
        }
    return key, states

def _by_criteria(db, dataset_id, criteria):

    from .instructions import criteria_key, version_payload

    if criteria is None:
        return lambda _row: {"criteria": None, "checked": None, "other": None}
    of_revision = {}
    checks = checked_by(db, dataset_id)

    def criteria_of(revision):
        if revision not in of_revision:
            of_revision[revision] = criteria_key(
                version_payload(db, dataset_id, revision)
            )
        return of_revision[revision]

    def judged(row):

        mine = made_criteria(db, row) == criteria
        checked = (row["record_kind"] == "fix" and mine) or any(
            criteria_of(r) == criteria for r in checks.get(row["id"], ())
        )
        return {
            "criteria": "this" if mine else "other",
            "checked": checked,
            "other": not mine and not checked,
        }

    return judged

def state_counts(states):

    counts = dict.fromkeys(
        (
            "images",
            "done",
            "other",
            "checked",
            "running",
            "failed",
            "stale",
            "none",
        ),
        0,
    )
    for s in states.values():
        counts["images"] += 1
        now = s["now"]
        if now is not None:
            counts["checked"] += bool(now["checked"])
        if now is not None and now["other"]:
            counts["other"] += 1
        elif now is not None:
            counts["done"] += 1
        elif s["running"]:
            counts["running"] += 1
        elif s["failures"]:
            counts["failed"] += 1
        elif s["earlier"]:
            counts["stale"] += 1
        else:
            counts["none"] += 1
    return counts

def writing(db, dataset_id, image_ids):
    """The images of image_ids a decided run holds (its result there is still to be written,
    waiting in the line or being made), from the images' states (S1): the lock of definition
    18.13, from the decision until the result is written. By name, with the record."""
    if not image_ids:
        return []

    _, states = image_states(db, dataset_id, None, None)
    held = [i for i in image_ids if (states.get(i) or {}).get("writing")]
    if not held:
        return []
    names = image_names(db, held)
    return [
        {
            "image_id": i,
            "name": names.get(i, i),
            "run_number": states[i]["writing"]["run_number"],
        }
        for i in held
    ]
