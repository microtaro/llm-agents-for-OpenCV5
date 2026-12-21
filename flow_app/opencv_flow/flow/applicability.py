"""What an execution depended on. Keep declarations separate from trial records."""

import ast
import json
from functools import lru_cache

from agent_app.errors import ApiError, invalid

from . import changes, implementation, plan_conditions, records, store

def dictionaries(flow):
    """Only inspect entry points and their statically imported helpers."""
    files = flow.get("files") or {}
    if not files:
        return
    paths = set()
    for _, step in changes._steps(flow.get("steps")).values():
        if code := step.get("code"):
            paths.update(implementation._modules(files, code.partition(":")[0]))
    yield from embedded({path: files[path] for path in sorted(paths)})

def embedded(files):
    for path, source in files.items():
        if isinstance(source, str) and len(source) <= 500_000:
            for item in _read_source(source):
                yield {"path": path, **item}

@lru_cache(maxsize=64)
def _read_source(source):

    return tuple(_literal_dictionaries(source))

def _literal_dictionaries(source):
    """Count only literal single-character bitmap dictionaries, without running the file."""
    try:
        tree = ast.parse(source)
    except (SyntaxError, ValueError, RecursionError):
        return
    for node in tree.body:
        if not (
            isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and isinstance(node.value, ast.Dict)
        ):
            continue
        try:
            data = ast.literal_eval(node.value)
        except (ValueError, TypeError, RecursionError):
            continue
        if (
            not isinstance(data, dict)
            or not data
            or not all(
                isinstance(c, str)
                and len(c) == 1
                and isinstance(forms, list)
                and forms
                and all(
                    isinstance(form, list)
                    and len(form) > 1
                    and all(type(v) is int and v >= 0 for v in form)
                    and 1 <= form[0] <= 1024
                    and all(row.bit_length() <= form[0] for row in form[1:])
                    for form in forms
                )
                for c, forms in data.items()
            )
        ):
            continue
        yield {
            "name": node.targets[0].id,
            "count": len(data),
            "samples": sum(len(v) for v in data.values()),
            "letters": "".join(data)[:128],
        }

def trials(db, run):
    from .studies import _lineage

    lineage = _lineage(db, run["dataset_id"], run["write_id"])
    used = set()

    for table in ("flow_trials", "flow_surveys"):
        skip_auto = " AND kind!='before_after'" if table == "flow_trials" else ""
        for item in db.execute(
            f"SELECT id,write_id,revision,images_json FROM {table} WHERE dataset_id=? AND tried_at<=? AND answer_json IS NOT NULL"
            + skip_auto,
            (run["dataset_id"], run["started_at"]),
        ):
            if item["write_id"] in lineage or (
                run["revision"] and item["revision"] == run["revision"]
            ):
                if item["images_json"]:
                    used.update(json.loads(item["images_json"]) or [])
                elif table == "flow_trials":

                    used.update(
                        r["image_id"]
                        for r in db.execute(
                            """SELECT DISTINCT f.image_id
                        FROM flow_trial_variants v JOIN flow_results f ON f.run_id=v.run_id
                        WHERE v.trial_id=?""",
                            (item["id"],),
                        )
                    )
    return used

def fixed_images(db, dataset, flow):
    """Return the images an actual algorithm takes as fixed inputs."""
    from . import runner

    for name, spec in (flow.get("inputs") or {}).items():
        value = spec.get("value") if isinstance(spec, dict) else None
        if runner._names_an_image(value):
            try:
                yield name, runner.fixed_image(db, dataset, value)
            except ApiError:

                yield name, value

def coverage(db, run, report, *, validate=False, observed=None):
    recorded = observed if observed is not None else trials(db, run)

    registered = set(report.get("registration_images") or [])
    adjusted = set(report.get("tuning_images") or [])
    independent = set(report.get("evaluation_images") or [])
    if validate:
        from .history import _flow_at

        actual = store.images_of_run(db, run["id"])
        flow = _flow_at(db, run["dataset_id"], run["write_id"], run["revision"]) or {}
        fixed = set(dict(fixed_images(db, run["dataset_id"], flow)).values())
        steps = report.get("registration_steps")
        if (
            steps is not None
            and {i for step in steps for i in step["images"]} != registered
        ):
            raise invalid("Registration steps must cover exactly registration_images")
        if (registered | adjusted) - actual:
            from agent_app.datasets import image_ids

            if (registered | adjusted) - set(image_ids(db, run["dataset_id"])) - fixed:
                raise invalid("Source and tuning images must belong to this task")
        if independent - actual:
            raise invalid("Independent checks must be part of this run")
        if independent:
            plan = records.plan_for_run(db, run) or {}
            if independent & fixed:
                raise invalid("Fixed inputs cannot be independent evaluation images")
            if independent & {p["image_id"] for p in plan.get("references") or []}:
                raise invalid(
                    "A reference supplied in the plan is not an independent check"
                )
            failed = db.execute(
                "SELECT image_id FROM flow_results WHERE run_id=? AND refusal IS NOT NULL",
                (run["id"],),
            )
            if independent & {r["image_id"] for r in failed}:
                raise invalid("Independent checks require a completed output")
            from .studies import _lineage

            lineage = _lineage(db, run["dataset_id"], run["write_id"])
            for r in db.execute(
                """SELECT r.write_id,s.assessment_json FROM flow_studies s
                JOIN flow_runs r ON r.id=s.run_id AND r.dataset_id=s.dataset_id
                WHERE s.dataset_id=? AND (s.at<=? OR s.run_id=?)""",
                (run["dataset_id"], run["started_at"], run["id"]),
            ):
                if r["write_id"] not in lineage:
                    continue
                earlier = json.loads(r["assessment_json"]).get("report") or {}
                if independent.intersection(
                    earlier.get("registration_images") or []
                ) or independent.intersection(earlier.get("tuning_images") or []):
                    raise invalid(
                        "Earlier reports used these images for registration or tuning"
                    )
        if independent & (registered | adjusted | recorded):
            raise invalid(
                "Independent checks overlap registration, tuning or experimental images"
            )
        if independent and (
            report.get("registration_images") is None
            or report.get("tuning_images") is None
        ):
            raise invalid(
                "List registration_images and tuning_images explicitly before claiming independent checks"
            )
    return {
        "registration": len(registered)
        if report.get("registration_images") is not None
        else None,
        "tuning": len(adjusted | recorded)
        if report.get("tuning_images") is not None or recorded
        else None,
        "evaluation": len(independent)
        if report.get("evaluation_images") is not None
        else None,
        "observed": sorted(recorded),
    }

def contemporaneous_notes(db, run):

    if not run["job_id"]:
        return []
    return [
        dict(n)
        for n in db.execute(
            """SELECT n.text,n.created_at FROM notes n JOIN jobs j
        ON j.dataset_id=n.dataset_id AND j.agent=n.agent
        WHERE j.id=? AND j.dataset_id=? AND n.created_at BETWEEN j.started_at AND j.ended_at
        ORDER BY n.created_at DESC LIMIT 5""",
            (run["job_id"], run["dataset_id"]),
        )
    ]

def evidence(db, run, plan, reviews):
    from .history import _flow_at

    flow = _flow_at(db, run["dataset_id"], run["write_id"], run["revision"]) or {}
    from agent_app.images import image_names

    fixed = dict(fixed_images(db, run["dataset_id"], flow))
    fixed_names = image_names(db, set(fixed.values()))

    return {
        "planned": plan.get("applicability"),
        "departures": plan_conditions.said(flow, plan_conditions.conditions(plan)),
        "fixed": {k: fixed_names.get(v, v) for k, v in fixed.items()},
        "notes": contemporaneous_notes(db, run),
        "references": [p["image_id"] for p in plan.get("references") or []],
        "dictionaries": list(dictionaries(flow)),
    }
