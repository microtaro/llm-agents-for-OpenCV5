from .datasets import dataset_row, image_count
from .image_state import image_states, state_counts
from .instructions import latest_basis, latest_row
from .plan_state import plan_state
from .run_queries import (
    GOING,
    dataset_runs,
    of_requirement,
    record_results,
    result_counts,
)

STAGES = ("instruction", "production")

def progress(db, dataset_id):
    dataset_row(db, dataset_id)
    images = image_count(db, dataset_id)
    latest = latest_row(db, dataset_id)
    state = plan_state(db, dataset_id)
    facts = {
        "images": images,
        "revision": latest["revision"] if latest else None,

        "instruction": {
            "items": state["items"],
            "next": state["next"],
            "draft": state["write_id"] is not None,
        },
    }
    done = {stage: False for stage in STAGES}
    running = None
    if latest:
        key = latest["requirement_key"]

        done["instruction"] = state["next"] is None or (
            state["next"] == "acceptance" and state["tried"]
        )
        runs = [r for r in dataset_runs(db, dataset_id) if of_requirement(r, key)]
        active = [r for r in runs if r["status"] in GOING]
        _, states = image_states(db, dataset_id, *latest_basis(db, dataset_id))

        by_state = state_counts(states)
        with_result = by_state["done"]
        if active:

            going = result_counts(
                r["status"] for r in record_results(db, active[0]["id"])
            )
            running = {
                "run_id": active[0]["id"],
                "total": going["total"],
                "done": going["processed"],
                "stage": "production",
            }

        missing = by_state["images"] - with_result - by_state["other"]
        facts.update(
            runs=len(runs),
            counts=by_state,
            with_result=with_result,
            running=running,
            missing=missing,
        )
        done["production"] = by_state["images"] > 0 and missing == 0
    if running:
        now = "production"
    elif not done["instruction"]:
        now = "instruction"
    elif not done["production"]:
        now = "production"
    else:
        now = None
    return {
        "stages": [
            {
                "stage": s,
                "state": "now" if s == now else "done" if done[s] else "todo",
            }
            for s in STAGES
        ],
        "facts": facts,
        "overall": _overall(now, running, facts),
    }

def _overall(now, running, facts):

    if running:
        return {"kind": "running", **running}
    if now is None:
        other = facts["counts"]["other"]
        if other:
            return {"kind": "other", "stage": "production", "count": other}
        return {"kind": "complete", "count": facts.get("with_result", 0)}
    if now == "production":
        return {
            "kind": "missing",
            "stage": "production",
            "count": facts.get("missing", 0),
        }
    return {"kind": "next", "stage": now}
