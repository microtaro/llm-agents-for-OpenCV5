"""Predictions tied to concrete inputs before a run. Only read committed, typed outputs."""

from __future__ import annotations

import hashlib
import json
import math
import operator
from io import BytesIO
from typing import Annotated, Literal

import cv2
import numpy as np
from agent_app.db import encoded, now
from agent_app.errors import ApiError, Model, invalid
from pydantic import Field, model_validator

from . import component_counts, outputs
from .supplements import StepFailed

Index = Annotated[int, Field(ge=1, strict=True)]
Name = Annotated[str, Field(min_length=1, max_length=150)]
Words = Annotated[str, Field(min_length=1, max_length=400)]
Relation = Literal["gt", "ge", "lt", "le", "eq", "ne"]
Metric = Literal["scalar", "items", "white", "min", "max", "mean", "sum", "element"]
COMPARE = {k: getattr(operator, k) for k in ("gt", "ge", "lt", "le", "eq", "ne")}

class Label(Model):
    n: Index
    verdict: Literal["OK", "NG"]

class Prediction(Model):
    idea: Words
    output: Name
    metric: Metric
    n: Index
    relation: Relation
    other_n: Index | None = None
    constant: float | None = None
    position: Index | None = None
    reject_if: Words

    @model_validator(mode="after")
    def operands(self):
        if (self.constant is None) == (self.other_n is None):
            raise ValueError("Supply either a constant or other_n, exclusively.")
        if self.other_n == self.n:
            raise ValueError("Choose distinct images.")
        if (self.position is not None) != (self.metric == "element"):
            raise ValueError("Only element requires position, starting at 1.")
        return self

def extract(value, spec, metric, position=None):
    """Refuse non-equivalent axes, especially raster rows passed as item counts."""
    info = spec.get("info")
    raster = (spec.get("layout") or {}).get("raster")
    if metric == "scalar":
        if (
            info != "numeric_scalar"
            or type(value) not in (int, float)
            or not math.isfinite(value)
        ):
            raise ValueError("Need a finite numeric_scalar")
        return value
    if metric == "items" and spec.get("component_axis"):
        n = component_counts.count(value, spec)
        if n is None:
            raise ValueError("Value does not match the recorded component axis")
        return n
    a = np.asarray(value)
    if a.dtype.kind not in "iufb" or a.ndim == 0 or not np.all(np.isfinite(a)):
        raise ValueError("Need a finite numeric array")
    if metric == "white":
        if raster is not True or a.ndim != 2 or not np.isin(a, [0, 255]).all():
            raise ValueError("Expected a binary 0/255 raster")
        return int(np.count_nonzero(a))
    if metric == "items":
        if raster is not False:
            raise ValueError("Item count needs a non-raster collection")
        if info == "bbox" and spec.get("unit") == "component":
            if a.shape == (0,) or (a.ndim == 2 and a.shape[1] == 4):
                return len(a)
            raise ValueError("Expected one rectangle per row")
        if a.ndim == 1:
            return len(a)
        raise ValueError("Cardinality of matrix rows unspecified")
    if a.ndim != 1 or raster is not False:
        raise ValueError("Expected a one-dimensional non-raster vector")
    if metric == "element":
        if position is None or not 1 <= position <= a.size:
            raise ValueError("No such position")
        return a[position - 1].item()
    if not a.size:
        raise ValueError("Empty measurement vector")
    result = float(
        {"min": np.min, "max": np.max, "sum": np.sum, "mean": np.mean}[metric](
            a.astype(float)
        )
    )
    if not math.isfinite(result):
        raise ValueError("Non-finite measurement")
    return result

class Plan(Model):
    dataset_id: Name
    goal: Words
    predictions: list[Prediction] = Field(min_length=1, max_length=4)
    source_number: Index | None = None

    @model_validator(mode="after")
    def distinct(self):
        if len({p.idea for p in self.predictions}) != len(self.predictions):
            raise ValueError("Describe distinct hypotheses.")
        return self

class Search(Model):
    dataset_id: Name
    run_id: Name
    output: Name
    meaning: Words
    order: Words | None = Field(
        default=None,
        description="Describe actual item order if meaningful (e.g. spatial or time order). Enables positional and adjacent measurements for 2 to 8 items. Omit for arbitrary order.",
    )
    known: list[Label] = Field(min_length=2, max_length=100)
    include_counts: bool = Field(
        default=False,
        description="With order, also test counts of true comparisons. Only if the requested quantity can be a count.",
    )

    @model_validator(mode="after")
    def has_order(self):
        if self.include_counts and not self.order:
            raise ValueError("Comparison counts require the meaning of the order")
        return self

class Review(Model):
    dataset_id: Name
    run_id: Name
    decision: Literal["adopt", "hold", "reject"]
    reason: Words
    chosen: Index | None = None

def image_ids(db, dataset):
    return [
        r["image_id"]
        for r in db.execute(
            "SELECT image_id FROM task_images WHERE dataset_id=? ORDER BY position",
            (dataset,),
        )
    ]

def latest(db, dataset, actor, job):

    return db.one(
        "SELECT id,images_json,review_json FROM flow_goals WHERE dataset_id=? AND actor=?"
        " AND job_id IS ? ORDER BY id DESC LIMIT 1",
        (dataset, actor, job),
    )

def bind(db, dataset, actor, job, run):
    """Called inside the same transaction as the start of every actual run."""
    entry = latest(db, dataset, actor, job)
    if (
        not entry
        or entry["review_json"]
        or json.loads(entry["images_json"]) != image_ids(db, dataset)
    ):
        return
    db.execute(
        "INSERT INTO flow_goal_runs(run_id,goal_id) VALUES(?,?)", (run, entry["id"])
    )

def open_goal(db, actor, job, plan):
    with db.transaction():
        images = image_ids(db, plan.dataset_id)
        if not images:
            raise invalid("The dataset has no images")
        if any(
            max(pred.n, pred.other_n or 0) > len(images) for pred in plan.predictions
        ):
            raise invalid(
                "Image numbers must exist in the current dataset. Numbering starts at 1."
            )
        if plan.source_number is not None and not db.one(
            "SELECT 1 FROM task_workspaces d WHERE number=? AND d.id<>? AND EXISTS"
            " (SELECT 1 FROM flow_runs r WHERE r.dataset_id=d.id AND r.state='done' AND r.trial_id IS NULL)",
            (plan.source_number, plan.dataset_id),
        ):
            raise invalid("Choose a different dataset with a recorded flow")
        at = now()
        db.execute(
            "INSERT INTO flow_goals(dataset_id,actor,job_id,opened_at,images_json,plan_json)"
            " VALUES(?,?,?,?,?,?)",
            (plan.dataset_id, actor, job, at, encoded(images), plan.model_dump_json()),
        )
        return {
            "goal_id": db.one("SELECT last_insert_rowid() AS id")["id"],
            "opened_at": at,
            "predictions": len(plan.predictions),
            "images": len(images),
        }

def stored(db, item):
    if not item or "items" in item:
        raise ValueError("No single stored output")
    h = item["sha256"]
    ext = item["ext"]
    path = outputs.find(db, h, ext)
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != h:
        raise ValueError("Output hash mismatch")
    if ext == "npy":
        return np.load(BytesIO(data), allow_pickle=False)
    if ext == "png":
        return cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_UNCHANGED)
    if ext == "json":
        return json.loads(data)
    raise ValueError("Unsupported storage")

def observation(db, pred, spec, rows, ids):
    """Evidence addresses both sides of a comparison, even on a partial run."""
    if not spec:
        return {"status": "unavailable", "cause": "output"}
    hashes = []

    def measure(n):
        item = rows.get(ids[n - 1], {}).get(pred.output)
        if not item:
            raise KeyError(n)
        value = stored(db, item)
        if pred.metric == "items" and item["ext"] == "json":
            value = component_counts.restore_sequence(value, spec)
        value = extract(value, spec, pred.metric, pred.position)
        hashes.append(item["sha256"])
        return value

    try:
        a = measure(pred.n)
        b = measure(pred.other_n) if pred.other_n else pred.constant
    except KeyError:
        return {"status": "unavailable", "cause": "image"}
    except (ValueError, TypeError, ApiError, OSError, OverflowError, cv2.error):
        return {"status": "unavailable", "cause": "value"}
    return {
        "status": "matched" if COMPARE[pred.relation](a, b) else "contradicted",
        "operands": [a, b],
        "sha256": hashes,
        "semantic": {
            k: spec.get(k)
            for k in ("info", "unit", "layout", "attrs", "component_axis")
            if k in spec
        },
    }

def records(db, run):
    return {
        r["image_id"]: json.loads(r["outputs_json"] or "{}")
        for r in db.execute(
            "SELECT image_id,outputs_json FROM flow_results WHERE run_id=? AND refusal IS NULL",
            (run,),
        )
    }

def assessed(db, row):
    """Read a run's goal from the pre-run link, never from the current draft."""
    binding = db.one(
        "SELECT g.* FROM flow_goal_runs b JOIN flow_goals g ON g.id=b.goal_id"
        " WHERE b.run_id=? AND g.dataset_id=?",
        (row["id"], row["dataset_id"]),
    )
    if not binding:
        return None
    plan = Plan.model_validate_json(binding["plan_json"])
    ids = json.loads(binding["images_json"])
    write_id = row["write_id"]
    if write_id is None and row["revision"] is not None:
        version = db.one(
            "SELECT write_id FROM flow_versions WHERE dataset_id=? AND revision=?",
            (row["dataset_id"], row["revision"]),
        )
        if version:
            write_id = version["write_id"]
    result = {
        "goal_id": binding["id"],
        "goal": plan.goal,
        "run_id": row["id"],
        "write_id": write_id,
        "revision": row["revision"],
        "trial": row["trial_id"],
        "variant": row["variant"],
        "state": row["state"],
        "images": row["images"],
        "complete": False,
        "observations": [],
    }
    if row["state"] != "done":
        return result
    specs = (json.loads(row["value_specs_json"] or "{}") or {}).get("outputs", {})
    rows = records(db, row["id"])
    result["complete"] = not row["failed"] and set(ids) == rows.keys()
    result["observations"] = [
        {
            "idea": p.idea,
            "output": p.output,
            "n": p.n,
            "metric": p.metric,
            "relation": p.relation,
            **observation(db, p, specs.get(p.output), rows, ids),
        }
        for p in plan.predictions
    ]
    return result

def named_run(db, dataset, run):
    row = db.one("SELECT * FROM flow_runs WHERE id=? AND dataset_id=?", (run, dataset))
    if not row or row["state"] != "done":
        raise invalid("A completed run of this dataset is required")
    return row

def review(db, actor, job, body):
    """Close a prediction with a recorded decision, separate from numeric agreement."""
    with db.transaction():
        goal = latest(db, body.dataset_id, actor, job)
        row = named_run(db, body.dataset_id, body.run_id)
        value = assessed(db, row)
        if (
            not goal
            or goal["review_json"]
            or not value
            or value["goal_id"] != goal["id"]
        ):
            raise invalid("Use a run started after the current goal, in this turn")
        if image_ids(db, body.dataset_id) != json.loads(goal["images_json"]):
            raise invalid("Inputs changed since the goal was recorded")
        if body.chosen and body.chosen > len(value["observations"]):
            raise invalid("No such prediction")
        if body.decision == "adopt":
            if (
                not body.chosen
                or value["observations"][body.chosen - 1]["status"] != "matched"
            ):
                raise invalid(
                    "Adoption needs a matched prediction. Hold, reject or test the revised hypothesis."
                )
            if not value["complete"] or value["trial"]:
                raise invalid("Run the intended flow on every image first")
            if value["write_id"] is None or db.one(
                "SELECT 1 FROM flow_draft_writes later JOIN flow_draft_writes tested ON tested.id=?"
                " WHERE later.dataset_id=? AND later.draft=tested.draft AND later.id>tested.id",
                (value["write_id"], body.dataset_id),
            ):
                raise invalid("Test the current draft before adoption")
        summary = {
            "at": now(),
            **body.model_dump(exclude={"dataset_id"}),
            "goal_id": goal["id"],
        }
        db.execute(
            "UPDATE flow_goals SET review_json=? WHERE id=?",
            (encoded(summary), goal["id"]),
        )
        return summary

def search(db, actor, job, body):
    """Test current measurements against the supplied historical records. Store even zero matches."""
    from .hypotheses import VECTOR, analyze

    run = named_run(db, body.dataset_id, body.run_id)
    link = db.one(
        "SELECT g.* FROM flow_goals g JOIN flow_goal_runs b ON g.id=b.goal_id"
        " WHERE b.run_id=? AND g.dataset_id=?",
        (body.run_id, body.dataset_id),
    )
    current = latest(db, body.dataset_id, actor, job)

    if not link or not current or link["id"] != current["id"]:
        raise invalid("Open a goal, then run the measurements in this turn")
    ids = json.loads(link["images_json"])
    spec = (
        (json.loads(run["value_specs_json"] or "{}") or {})
        .get("outputs", {})
        .get(body.output, {})
    )
    if (spec.get("info"), spec.get("unit")) != VECTOR or (spec.get("layout") or {}).get(
        "raster"
    ) is not False:
        raise invalid("Choose a numeric_array per image, not a raster")
    rows = records(db, run["id"])
    if (
        len(ids) > 100
        or set(ids) != rows.keys()
        or run["failed"]
        or image_ids(db, body.dataset_id) != ids
    ):
        raise invalid("Use a complete run of the same 1 to 100 images")
    labels = {r.n - 1: r.verdict == "NG" for r in body.known}
    if len(labels) != len(body.known):
        raise invalid("Duplicate record")
    try:
        files = [rows[k][body.output] for k in ids]
        vectors = [stored(db, item) for item in files]
        result = analyze(
            vectors,
            labels,
            force=True,
            order=body.order,
            include_counts=body.include_counts,
        )
    except (
        StepFailed,
        ValueError,
        KeyError,
        TypeError,
        OSError,
        OverflowError,
        ApiError,
        cv2.error,
    ) as exc:
        raise invalid("Cannot test these measurements", cause=str(exc)[:180]) from None
    entry = {
        "at": now(),
        "goal_id": link["id"],
        **body.model_dump(exclude={"dataset_id"}),
        "source": "transcribed labels",
        "after_review": bool(current["review_json"]),
        "hashes": [x["sha256"] for x in files],
        **result,
    }
    with db.transaction():
        active = latest(db, body.dataset_id, actor, job)
        if (
            not active
            or active["id"] != link["id"]
            or active["review_json"] != current["review_json"]
            or image_ids(db, body.dataset_id) != ids
        ):
            raise invalid("The goal or input set changed")
        db.execute(
            "INSERT INTO flow_goal_searches(goal_id,run_id,entry_json) VALUES (?,?,?)",
            (link["id"], body.run_id, encoded(entry)),
        )
        entry["search_id"] = db.one("SELECT last_insert_rowid() AS id")["id"]
    return {
        **entry,
        **questions(entry),
        "next_test": next_test(entry),
        "sign_check": sign_check(entry),
    }

def contrast(db, dataset, search_id):
    """A new question for an old search. No reclassification, no writes and no user code."""
    from .hypotheses import analyze

    row = db.one(
        "SELECT g.images_json, s.entry_json FROM flow_goal_searches s JOIN flow_goals g ON g.id=s.goal_id"
        " JOIN flow_runs r ON r.id=s.run_id AND r.dataset_id=g.dataset_id WHERE g.dataset_id=? AND s.id=?",
        (dataset, search_id),
    )
    if not row:
        raise invalid("Unknown measurement search in this dataset")
    previous = json.loads(row["entry_json"])
    if previous.get("suggested_input"):
        return {"suggested_input": previous["suggested_input"]}
    phase = previous["phases"][-1]
    if (
        not previous.get("order")
        or len(phase["kept"]) < 2
        or phase["evidence"]["patterns"] != 1
    ):
        return {"suggested_input": None}
    values = records(db, previous["run_id"])
    try:
        files = [
            values[image][previous["output"]]
            for image in json.loads(row["images_json"])
        ]
        if [v["sha256"] for v in files] != previous["hashes"]:
            raise ValueError("Changed measurements")
        measured = analyze(
            [stored(db, x) for x in files],
            {item["n"] - 1: item["verdict"] == "NG" for item in previous["known"]},
            order=previous["order"],
            force=True,
            include_counts=previous.get("include_counts", False),
        )
    except (
        StepFailed,
        ValueError,
        KeyError,
        TypeError,
        OSError,
        OverflowError,
        ApiError,
        cv2.error,
    ):
        raise invalid("The recorded measurements could not be verified") from None
    if (
        measured["table"] != previous["table"]
        or json.loads(encoded(measured["phases"])) != previous["phases"]
    ):
        raise invalid(
            "The table or results have changed. Run a new measurement search first."
        )
    return {"suggested_input": measured.get("suggested_input")}

def history(db, dataset, limit=8):
    items = []
    for goal in db.execute(
        "SELECT * FROM flow_goals WHERE dataset_id=? ORDER BY id DESC LIMIT ?",
        (dataset, limit),
    ):
        review = json.loads(goal["review_json"] or "null")
        runs = db.execute(
            "SELECT r.* FROM flow_goal_runs b JOIN flow_runs r ON b.run_id=r.id"
            " WHERE b.goal_id=? AND r.dataset_id=? ORDER BY r.rowid DESC",
            (goal["id"], dataset),
        )

        chosen = {r["id"] for r in runs[:12] + runs[-1:]}
        if review:
            chosen.add(review["run_id"])
        searches = [
            {**json.loads(row["entry_json"]), "search_id": row["id"]}
            for row in db.execute(
                "SELECT id,entry_json FROM flow_goal_searches WHERE goal_id=? ORDER BY id DESC LIMIT 4",
                (goal["id"],),
            )
        ]
        chosen.update(v["run_id"] for v in searches)
        for result in searches:
            result.update(
                questions(result),
                next_test=next_test(result),
                sign_check=sign_check(result),
            )
        items.append(
            {
                "id": goal["id"],
                "at": goal["opened_at"],
                "actor": goal["actor"],
                "review": review,
                **json.loads(goal["plan_json"]),
                "images": json.loads(goal["images_json"]),
                "runs": [assessed(db, r) for r in runs if r["id"] in chosen],
                "run_count": len(runs),
                "searches": searches,
            }
        )
    return {"goals": items}

def questions(entry):
    """Distinguish identifying a calculation from resolving a verdict on this batch."""
    phase = entry["phases"][-1]
    evidence = phase["evidence"]
    rules = evidence["consistent"]

    best = min(
        evidence["choices"],
        key=lambda q: (q["rules"], q["ok"][1] + q["ng"][1], q["worst"], q["n"]),
        default=None,
    )
    return {
        "ask_for_rule": best["n"] if best and best["rules"] < len(rules) else None,
        "ask_for_verdicts": evidence["ask"],
        "challenge": phase.get("challenge"),
    }

def sign_check(entry):
    """OK/NG cannot distinguish a signed score from its negation with a reversed inequality.

    Only offer an example after isolating a single signed calculation.
    The two numbers are *predictions*, never observations or user data.
    """
    phase = entry["phases"][-1]
    if len(phase["kept"]) != 1 or not entry.get("order"):
        return None
    formula = phase["kept"][0]
    values = formula["values"]
    if not min(values) < 0 < max(values) or formula.get("quantity") == "count":
        return None
    known = {item["n"]: item["verdict"] for item in entry["known"]}
    n = max(sorted(known), key=lambda i: abs(values[i - 1]))
    value = values[n - 1]
    if not value:
        return None
    return {
        "column": formula["id"],
        "n": n,
        "value": value,
        "opposite": -value,
        "verdict": known[n],
    }

def next_test(entry):
    """Derive the next discriminating observation from the stored version space.

    The individual image numbers are relative to the goal at the time of
    measurement. A unique candidate need not have a unique decision boundary.
    Never present an inferred class as a historical label.
    """
    phase = entry["phases"][-1]
    report = phase["evidence"]
    rules = report["consistent"]
    ask = questions(entry)
    unresolved = sorted(q["n"] for q in report["choices"])
    if not rules:
        return {"kind": "recheck_measurement", "unresolved": None}
    if not unresolved:
        return {
            "kind": "test_transfer" if len(rules) == 1 else "separate_on_new_inputs",
            "unresolved": [],
        }
    n = ask["ask_for_rule"] or ask["ask_for_verdicts"]
    split = next(x for x in report["choices"] if x["n"] == n)
    values = {x["id"]: x["values"] for x in phase["kept"]}

    return {
        "kind": (
            "separate_formulas"
            if ask["ask_for_rule"]
            else "locate_boundary"
            if len(rules) == 1
            else "resolve_batch"
        ),
        "n": n,
        "unresolved": unresolved,
        "if_ok": {"patterns": split["ok"][0], "rules": split["ok"][1]},
        "if_ng": {"patterns": split["ng"][0], "rules": split["ng"][1]},
        "measurements": [
            {
                "column": rule["column"],
                "value": values[rule["column"]][n - 1],
                "ng": rule["ng"],
                "ok_edge": rule["ok_edge"],
                "ng_edge": rule["ng_edge"],
            }
            for rule in rules[:4]
        ],
    }

def short_search(entry):
    """Keep the full arithmetic in the database and show just the discriminating cases first."""
    phase = entry["phases"][-1]
    evidence = phase["evidence"]
    rules = evidence["consistent"]
    return {
        "output": entry["output"],
        "meaning": entry["meaning"],
        "tested": phase["tested"],
        **(
            {"count_formulas": entry["count_formulas"]}
            if "count_formulas" in entry
            else {}
        ),
        "status": evidence["status"],
        "consistent": rules,
        "examples": phase["kept"][:4],
        "other_formulas": [
            {
                k: v
                for k, v in item.items()
                if k in ("id", "steps", "windows", "quantity")
            }
            for item in phase["kept"][4:]
        ],
        "counterexamples": phase["rejected"][:4],
        "remaining_verdict_patterns": evidence["patterns"],
        "next_test": next_test(entry),
        "sign_check": sign_check(entry),
        "suggested_input": entry.get("suggested_input"),
        **questions(entry),
        **(
            {
                "order": entry["order"],
                "order_skipped": entry.get("order_skipped"),
                "slices": "Zero-based [start:stop], negative from end. Compare direction before interpreting sign. challenge is an unlabelled permutation testing an otherwise settled prediction.",
            }
            if entry.get("order")
            else {}
        ),
        "note": "Bounds are from supplied records only. Unrepresented rules can still fit. Equivalent gains or reversed signs on probes do not establish the actual units or orientation.",
    }

def short_history(data):
    return {
        "goals": [
            {
                **{
                    k: v
                    for k, v in entry.items()
                    if k not in ("images", "runs", "searches")
                },
                "runs": entry["runs"][:2],
                "searches": [short_search(x) for x in entry["searches"][:1]],
            }
            for entry in data["goals"][:3]
        ]
    }
