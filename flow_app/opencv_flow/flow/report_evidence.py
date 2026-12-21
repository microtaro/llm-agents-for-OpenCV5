"""Evidence shared by an edition of the report and its development history.

Quantities come from saved results, never from the assessment's prose. Earlier
editions must not pick up a later manual extension of a sweep or a later review.
"""

import json
import math
from collections import Counter

from agent_app.db import encoded
from agent_app.errors import ApiError, invalid

from . import (
    adjust,
    applicability,
    changes,
    comparison,
    development,
    plan_conditions,
    records,
    studies,
    study_review,
)

def custom_steps(flow):
    return list(
        dict.fromkeys(
            step["code"]
            for _, step in changes._steps(flow.get("steps")).values()
            if step.get("code")
        )
    )

def validate(db, run, body, names, parents):
    """Several questions may cite one run. No question can borrow a different
    task's evidence or use a trial as the final test."""
    for item in body.report.investigations:
        if any(
            len(ids) != len(set(ids))
            for ids in (item.outputs, item.run_ids, item.trial_ids)
        ):
            raise invalid("List each reference only once per investigation")
        if not set(item.outputs) <= names:
            raise invalid("Identify the actual output(s) addressed by this question")
        if not item.run_ids and not item.trial_ids:
            raise invalid("Link each question to a saved run or trial")
        if item.decision == "supported" and (
            run["id"] not in item.run_ids
            or not set(item.outputs) <= set(body.checked_outputs)
            or not set(item.outputs)
            <= {c.output for c in body.report.checks if c.state == "met"}
            or run["failed"]
        ):
            raise invalid(
                "Support a conclusion with checked outputs of the assessed run"
            )
        if item.decision == "unresolved" and body.status == "verified":
            raise invalid("An unresolved requirement needs hold or reject")
        for key in item.run_ids:
            r = db.one(
                """SELECT write_id FROM flow_runs WHERE id=? AND dataset_id=?
                AND trial_id IS NULL AND state IN ('done','failed')
                AND (id=? OR finished_at<=?)""",
                (key, run["dataset_id"], run["id"], run["started_at"]),
            )
            if not r or r["write_id"] not in parents:
                raise invalid("Use ordinary runs from this flow up to the assessed run")
        for key in item.trial_ids:
            t = db.one(
                """SELECT write_id FROM flow_trials WHERE id=? AND dataset_id=?
                AND kind IN ('range','way') AND answer_json IS NOT NULL AND tried_at<=?
                AND tried_by=? AND EXISTS(SELECT 1 FROM flow_trial_variants v
                JOIN flow_runs r ON v.run_id=r.id WHERE v.trial_id=flow_trials.id
                AND r.dataset_id=flow_trials.dataset_id AND r.finished_at<=?)""",
                (
                    key,
                    run["dataset_id"],
                    run["started_at"],
                    run["started_by"],
                    run["started_at"],
                ),
            )
            if not t or t["write_id"] not in parents:
                raise invalid(
                    "Use completed comparisons from this flow before the assessed run"
                )

def _objects(items):

    children = {}
    for obj in items:
        children.setdefault(obj["parent_id"], []).append(obj)

    def group(parent):
        return sorted(
            (encoded([o["label"], o["geometry"], o["attributes"]]), group(o["id"]))
            for o in children.get(parent, [])
        )

    return group(None)

def _reference_match(db, run, plan):
    """Exact reproduction of supplied examples. These are not held-out labels."""
    if not (
        plan.get("references") and plan.get("label_definitions") and run["record_id"]
    ):
        return None
    from agent_app.annotation_sets import set_state
    from agent_app.references import resolved
    from agent_app.run_queries import record_results

    examples = {
        r["image_id"]: r["annotations"] for r in resolved(db, plan)["references"]
    }
    paired = matches = 0
    different = []
    for row in record_results(db, run["record_id"]):
        key = row["image_id"]
        if key not in examples or row["status"] not in ("detected", "not_detected"):
            continue

        actual = set_state(db, row["set_id"], 1)["annotations"]
        paired += 1
        if _objects(actual) == _objects(examples[key]):
            matches += 1
        else:
            different.append(key)
    return {
        "examples": len(examples),
        "paired": paired,
        "matches": matches,
        "different": different,
    }

def _observations(db, run, meta, plan):
    """A blank string is a saved value. Missing, failed and blank are distinct."""
    inspected = {}
    for inspection in meta.get("inspections", []):
        inspected.setdefault(inspection["output"], set()).add(inspection["image_id"])
    names = {o["name"] for o in plan.get("output_goals") or []}
    names.update(meta.get("checked_outputs", []))
    counts = Counter()
    scalars = {}
    foreground = {}
    texts = {}
    short = {}
    declared = set((meta.get("report") or {}).get("evaluation_images") or [])
    evaluation = {}
    processed = 0
    paired = Counter()
    changed = Counter()
    baseline = (meta.get("report") or {}).get("baseline_run_id")
    if baseline:
        from .reports import baseline as checked_baseline

        if not checked_baseline(db, run, baseline):
            baseline = None
    for row in db.execute(
        """SELECT s.image_id,s.outputs_json,s.refusal,b.outputs_json AS before_json
        FROM flow_results s LEFT JOIN flow_results b ON b.run_id=? AND b.image_id=s.image_id
        AND b.refusal IS NULL WHERE s.run_id=?""",
        (baseline, run["id"]),
    ):
        if row["refusal"] is not None:
            continue
        processed += 1
        before = json.loads(row["before_json"] or "{}")
        for key, output in json.loads(row["outputs_json"] or "{}").items():
            counts[key] += 1
            pixels = (output.get("mask") or {}).get("foreground")
            if type(pixels) is int and pixels >= 0:
                foreground.setdefault(key, Counter())[pixels > 0] += 1
            if key in before:
                old = study_review._signature(before[key])
                current = study_review._signature(output)
                if old is not None and current is not None:
                    paired[key] += 1
                    changed[key] += old != current
            value = output.get("value")
            if "value_head" in output and output.get("ext") == "json":
                try:
                    value = comparison.value(db, output)
                except (OSError, ApiError, ValueError):
                    continue
            if isinstance(value, str):
                if row["image_id"] in declared:
                    evaluation.setdefault(key, Counter())[len(value.splitlines())] += 1
                if 0 < len(value) <= 20 and len(value.splitlines()) == 1:
                    short.setdefault(key, Counter())[value] += 1
                texts.setdefault(key, Counter())[len(value.splitlines())] += 1
            elif (
                type(value) in (bool, int)
                or isinstance(value, float)
                and math.isfinite(value)
            ):
                kind = "boolean" if type(value) is bool else "number"
                scalars.setdefault((key, kind), Counter())[value] += 1
    result = {}
    for name in sorted(names or counts):
        item = {"saved": counts[name], "viewed": len(inspected.get(name, ()))}
        if baseline:
            item.update(paired=paired[name], changed=changed[name])
        if name in foreground and sum(foreground[name].values()) == counts[name]:
            item["foreground"] = foreground[name][True]
        for kind in ("number", "boolean"):
            values = scalars.get((name, kind))
            if values and sum(values.values()) == counts[name]:
                if len(values) <= 4:
                    item["distribution"] = [
                        {"value": v, "images": values[v]} for v in sorted(values)
                    ]
                else:
                    item["range"] = [min(values), max(values)]
        if name in texts and sum(texts[name].values()) == counts[name]:
            lines = texts[name]
            item["by_lines"] = dict(lines) if len(lines) <= 6 else None
            if (sample := evaluation.get(name)) and len(sample) <= 6:
                item["evaluation_lines"] = dict(sample)
            if (
                name in short
                and len(short[name]) == 1
                and lines[1] == next(iter(short[name].values()))
                and lines[1] > 1
            ):
                item["repeated"] = next(iter(short[name]))
            item["blank"] = lines[0]
            item["nonempty"] = counts[name] - lines[0]
            lengths = [n for n in lines if n]
            if lengths:
                item["lines"] = [min(lengths), max(lengths)]
        result[name] = item
    return {
        "images": run["images"],
        "processed": processed,
        "outputs": result,
        "baseline": baseline,
    }

def _comparisons(series, output, reference):
    """Keep one fixed reference for every value. Only paired, readable cells
    contribute. With incomplete evidence an unchanged count is inconclusive."""
    base = series.candidates.get(reference)
    result = []
    for n, sample in sorted(series.candidates.items()):
        if sample.manual:
            continue
        paired = changed = 0
        if base and not base.manual:
            for image in series.images:
                before = base.cells.get(image, {}).get(output)
                after = sample.cells.get(image, {}).get(output)
                if before is not None and after is not None:
                    paired += 1
                    changed += before != after
        result.append({"value": n, "paired": paired, "changed": changed})
    return result

def _range(db, run, trial, choice, outputs, parents, program):
    at, arg = trial["at"], trial["arg"]
    original = program(trial["write_id"])
    step = adjust.step_at(original.get("steps"), at) or {}
    fn = step.get("code") or step.get("call")
    value = (
        studies._value(program(run["write_id"]), at, arg)
        if studies._consistent(parents, program, trial["write_id"], at)
        else None
    )
    _, series = study_review._read(
        db, run["dataset_id"], trial, through=run["started_at"]
    )
    item = {
        "id": trial["id"],
        "at": at,
        "arg": arg,
        "function": fn,
        "survey": (json.loads(trial["answer_json"]) or {}).get("survey"),
        "write": trial["write_id"],
        "used": value,
        "time": trial["tried_at"],
        "images": 0,
        "values": [],
        "output": None,
    }
    if not series:
        return item
    available = series.outputs()

    output = next((k for k in outputs if k in available), None)
    if not output:
        output = (
            series.target if series.target in available else next(iter(available), None)
        )
    reference = choice.get("chosen")
    if reference is None:
        reference = value if value in series.candidates else series.now
    values = _comparisons(series, output, reference)
    complete = (
        bool(series.images)
        and len(values) > 1
        and all(r["paired"] == len(series.images) for r in values)
    )
    unchanged = complete and not any(r["changed"] for r in values)
    others = (
        [
            key
            for key in available
            if key != output
            and any(r["changed"] for r in _comparisons(series, key, reference))
        ]
        if unchanged
        else []
    )
    return {
        **item,
        "reference": reference,
        "output": output,
        "images": len(series.images),
        "values": values,
        "unchanged": unchanged,
        "other_changes": others,
    }

def _trials(db, run, parents, ids):
    for t in db.execute(
        """SELECT * FROM flow_trials WHERE dataset_id=? AND kind='range'
        AND tried_at<=? AND answer_json IS NOT NULL ORDER BY tried_at,rowid""",
        (run["dataset_id"], run["started_at"]),
    ):

        if (
            t["write_id"] in parents
            and t["tried_by"] == run["started_by"]
            and (
                t["id"] in ids
                or t["write_id"] == run["write_id"]
                or (run["job_id"] and t["job_id"] == run["job_id"])
            )
        ):
            yield t

def assemble(db, run, key, meta, flow, parents):
    plan = records.plan_for_run(db, run) or {}
    report = meta.get("report") or {}
    choices = {
        c["trial_id"]: json.loads(c["review_json"])
        for c in db.execute("SELECT * FROM flow_study_choices WHERE study_id=?", (key,))
    }
    outputs = [
        c["output"] for c in report.get("checks", []) if c.get("purpose") == "target"
    ]
    outputs.extend(o["name"] for o in plan.get("output_goals") or [])
    outputs.extend(meta.get("checked_outputs", []))
    questions = report.get("investigations", [])
    cited = {t for q in questions for t in q["trial_ids"]}
    earlier = {rid for q in questions for rid in q["run_ids"] if rid != run["id"]}
    ranges = []
    programs = {run["write_id"]: flow}

    def program(write):
        if write not in programs:
            programs[write] = json.loads(parents[write]["flow_json"])
        return programs[write]

    for trial in _trials(db, run, parents, choices.keys() | cited):
        tid = trial["id"]
        focus = [o for q in questions if tid in q["trial_ids"] for o in q["outputs"]]
        item = _range(
            db, run, trial, choices.get(tid, {}), focus + outputs, parents, program
        )
        item["reviewed"] = tid in choices or tid in cited
        ranges.append(item)
    facts = _observations(db, run, meta, plan)
    at = db.one("SELECT at FROM flow_studies WHERE id=?", (key,))[0]
    return {
        **facts,
        "earlier": development.evidence_runs(db, run["dataset_id"], earlier),
        "ways": development.ways(db, run, cited),
        "goal_ids": [
            g["id"]
            for g in development.linked_goals(db, run, meta, ranges, at, parents)
        ],
        "departures": len(plan_conditions.departures(flow)),
        "ranges": ranges,
        "reference_match": _reference_match(db, run, plan),
        "custom": custom_steps(flow),
        "coverage": applicability.coverage(db, run, report),
        "dictionaries": list(applicability.dictionaries(flow)),
        "fixed": dict(applicability.fixed_images(db, run["dataset_id"], flow)),
    }

def brief(facts):
    """Safe for the worker to carry forward. No global quality flag."""
    return {
        k: facts[k]
        for k in (
            "images",
            "processed",
            "outputs",
            "custom",
            "reference_match",
            "baseline",
        )
    } | {
        "ranges": len(facts["ranges"]),
        "conditions": sum(len(t["values"]) for t in facts["ranges"]),
        "unreviewed": [t["id"] for t in facts["ranges"] if not t["reviewed"]],
        "unchanged": [
            {"trial_id": t["id"], "output": t["output"]}
            for t in facts["ranges"]
            if t.get("unchanged")
        ],
        "coverage": {k: v for k, v in facts["coverage"].items() if k != "observed"},
        "fixed_inputs": len(facts["fixed"]),
        "embedded_dictionaries": len(facts["dictionaries"]),
        "departures": facts["departures"],
    }

def freeze(db, run, key, meta, flow, parents):
    facts = assemble(db, run, key, meta, flow, parents)
    for item in (meta.get("report") or {}).get("investigations", []):
        if item["decision"] == "supported" and any(
            not facts["outputs"][name]["saved"] for name in item["outputs"]
        ):
            raise invalid("A supported conclusion requires an actual saved output")
    if meta["status"] == "verified":
        if meta.get("no_tuning") and facts["ranges"]:
            raise invalid(
                "Recorded parameter trials exist. Review them instead of declaring no_tuning"
            )
        if unreviewed := [
            t["id"]
            for t in facts["ranges"]
            if not t["reviewed"] and t["used"] is not None and not t.get("survey")
        ]:
            raise invalid(
                "Explain the measured choices or identify discarded trials in report.investigations",
                trials=unreviewed,
            )
        if missing := [
            name
            for name, stat in facts["outputs"].items()
            if stat["saved"] < run["images"]
        ]:
            raise invalid(
                "Checked outputs must be present on every image", missing=missing
            )
    db.execute(
        "INSERT INTO flow_report_evidence(study_id,facts_json) VALUES(?,?)",
        (key, encoded(facts)),
    )
    return facts

def read(db, run, review):
    row = db.one(
        "SELECT facts_json FROM flow_report_evidence WHERE study_id=?", (review["id"],)
    )
    if row:
        return json.loads(row[0])

    from .history import _flow_at

    flow = _flow_at(db, run["dataset_id"], run["write_id"], run["revision"]) or {}
    return assemble(
        db,
        run,
        review["id"],
        review,
        flow,
        studies._lineage(db, run["dataset_id"], run["write_id"]),
    )
