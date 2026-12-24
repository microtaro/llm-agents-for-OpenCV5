"""Read final outputs from immutable runs. Trying numbers is a before/after trial,
never a write or a gallery record. Only an explicit decision can change the selected flow.
"""

import json

from agent_app.actors import PERSON
from agent_app.errors import ApiError, invalid, not_found

from . import (
    adjust,
    check,
    comparison,
    history,
    implementation,
    operations,
    plan_conditions,
    records,
    run_values,
    runner,
    store,
    survey,
    sweep,
    to_results,
    value_views,
)
from . import (
    program_actions as programs,
)
from .implementation import number_mentions

def source(db, dataset, write, revision, *, current=False):
    if (write is None) == (revision is None):
        raise invalid("Specify exactly one flow write or version")
    if revision is not None:
        row = store.version_row(db, dataset, revision)
    else:
        row = store.write_row(db, dataset, write)
        if row and current:
            draft = store.draft_row(db, dataset, row["draft"])
            if draft is None or draft["write_id"] != write:
                raise ApiError(
                    409,
                    "draft_conflict",
                    "下書きが変わりました。最新のフローで試してください。",
                )
    if row is None:
        raise not_found("Flow")
    return json.loads(row["flow_json"])

def compare(db, dataset, write, revision, moved):
    flow = source(db, dataset, write, revision, current=True)
    programs.COMPARE.require(
        programs.program(db, dataset, flow, action=programs.COMPARE)
    )
    images = runner.dataset_images(db, dataset)
    try:
        changed = survey.with_values(flow, moved)
    except ValueError as error:
        raise invalid(str(error)) from error
    if changed == flow:
        raise invalid("値は元のままです。")
    for variant in [flow, changed]:
        report = check.check(variant)
        if not report["ok"]:
            raise invalid("; ".join(report["problems"][:3]))
        runner.image_input(variant)
    written = store.write_row(db, dataset, write) if write else None
    trial = store.start_trial(
        db,
        dataset,
        "before_after",
        PERSON,
        flow=history._shown_flow(written["draft"]) if written else str(revision),
        write_id=write,
        revision=revision,
        image_ids=images,
    )
    runs = []
    for index, candidate in enumerate([flow, changed]):
        run = runner.run_images(
            db,
            dataset,
            candidate,
            images,
            revision=revision,
            write_id=write,
            actor=PERSON,
            trial=(trial, index),
        )
        store.put_variant(
            db,
            trial,
            index,
            "after" if index else "before",
            {"moved": moved if index else []},
            run["id"],
        )
        runs.append(run["id"])
    answer = {"before": runs[0], "after": runs[1], "moved": parameters(flow, moved)}
    store.end_trial(db, trial, answer)
    return answer | {"id": trial}

def compare_all(db, dataset, run_id):
    """Repeat the saved pair on the same full image list, leaving drafts alone."""
    run = operations.run_row(db, dataset, run_id)
    operations.COMPARE_ALL.require(operations.facts(db, run))
    trial = _trial(db, dataset, run["trial_id"])
    variant = _variant(trial, run_id)
    flow = history._flow_at(db, dataset, run["write_id"], run["revision"])
    if not flow:
        raise not_found("Flow")
    for candidate in (flow, variant_flow(flow, trial, run_id)):
        programs.SECTIONS.require(
            programs.program(db, dataset, candidate, action=programs.SECTIONS)
        )
        runner.image_input(candidate)
    origin = {"run": run_id, "label": variant["label"], "trial": trial["id"]}
    outcome = sweep.compare(
        db,
        dataset,
        flow,
        trial["section"],
        [variant["change"]],
        runner.dataset_images(db, dataset),
        trial["answer"].get("show"),
        keep={
            "flow": trial["flow"],
            "actor": PERSON,
            "write_id": run["write_id"],
            "revision": run["revision"],
        },
        expanded_from=origin,
    )
    return {
        "id": outcome["kept"],
        "before": outcome["before"],
        "after": outcome["after"],
    }

def options(db, dataset):

    rows = db.execute(
        """SELECT r.id,r.started_at,r.write_id,r.revision,r.images,r.failed,r.record_id,
                  r.trial_id,w.reason,rec.number AS record_number,
                  (SELECT max(s.id) FROM flow_studies s WHERE s.dataset_id=r.dataset_id
                   AND s.run_id=r.id) AS assessment_id,
                  CASE WHEN t.kind='way' THEN json_object(
                    'way',json_object('section',t.section,'label',v.label,
                        'name',json_extract(v.change_json,'$.name')),
                    'before',coalesce(b.id,''),'after',r.id)
                  ELSE t.answer_json END AS answer_json
           FROM flow_runs r
           LEFT JOIN runs rec ON rec.dataset_id=r.dataset_id AND rec.id=r.record_id
           LEFT JOIN flow_trials t ON r.trial_id=t.id
           LEFT JOIN flow_trial_variants v ON v.trial_id=t.id AND v.number=r.variant AND v.run_id=r.id
           LEFT JOIN flow_runs b ON t.kind='way' AND b.trial_id=t.id AND b.variant=0
                AND b.state='done' AND b.dataset_id=r.dataset_id
           LEFT JOIN flow_draft_writes w ON r.write_id=w.id
           WHERE r.dataset_id=? AND r.state='done'
             AND (r.trial_id IS NULL OR (t.kind='before_after' AND r.variant=1
                  AND json_type(t.answer_json, '$.moved')='array')
                  OR (t.kind='way' AND v.number>0 AND t.answer_json IS NOT NULL))
           ORDER BY r.started_at DESC, r.rowid DESC LIMIT 150""",
        (dataset,),
    )
    return [
        {k: row[k] for k in dict(row) if k != "answer_json"}
        | (json.loads(row["answer_json"]) if row["trial_id"] else {})
        for row in rows
    ]

def _output(db, out, spec=None):
    from . import color_view, visuals

    out.update(color_view.color_facts(spec, out))
    frame = ((spec or {}).get("attrs") or {}).get("frame")
    if frame and frame != "camera" and ("shape" in out or "marks" in out):
        out["frame"] = frame
    visual = visuals.from_record(db, out, spec or {})
    if visual:
        out["preview"] = visual
        out.pop("mask", None)

    if out.get("ext") == "json":
        val = comparison.value(db, out)
        if isinstance(val, list):
            out["len"] = len(val)
            out["value"] = val[:300]
        elif "value" not in out and out.get("bytes", 0) <= 64000:
            out["value"] = val
    if not visual and visuals.signed_image(spec, out):
        out.pop("mask", None)
        out["signed"] = True
    elif visuals.measured_field(spec):
        out.pop("mask", None)
    elif not visual and out.get("shape"):
        from . import visual_delta

        mask = visual_delta.mask_stats(db, out)
        if mask is not None:
            out["mask"] = mask
    return runner.finite(out)

def _trial(db, dataset, trial_id):
    found = store.trials(db, dataset, ids=[trial_id])
    if not found:
        raise not_found("Experiment")
    return found[0]

def _trial_run(db, dataset, trial_id, run_id):
    return trial_details(_trial(db, dataset, trial_id), run_id)

def _variant(trial, run_id):
    for item in trial["variants"]:
        if item["run"] and item["run"]["id"] == run_id:
            return item
    raise not_found("Variant")

def trial_details(trial, run_id):
    """Public details exclude the code and files used to build a section."""
    answer = trial["answer"]
    if trial["kind"] == "before_after":
        if run_id == answer.get("before"):
            return {}
        if run_id == answer.get("after"):
            return answer
    if trial["kind"] == "way":
        variant = _variant(trial, run_id)
        initial = next((v["run"] for v in trial["variants"] if v["number"] == 0), None)
        info = {
            "way": {
                "section": trial["section"],
                "label": variant["label"],
                "name": variant["change"].get("name"),
            }
        }
        if initial and variant["number"] and initial["state"] == "done":
            info.update(before=initial["id"], after=run_id)
        return info
    if trial["kind"] == "range" and "now" in answer:
        for variant in trial["variants"]:
            if (variant["run"] or {}).get("id") != run_id:
                continue
            value = variant["change"]["value"]
            held = answer.get("held", [])
            if value == answer["now"]:
                return {"moved": held} if held else {}
            return {
                "before": sweep.base_run(trial),
                "after": run_id,
                "moved": [
                    {
                        "at": trial["at"],
                        "arg": trial["arg"],
                        "was": answer["now"],
                        "value": value,
                    },
                    *held,
                ],
            }
    raise not_found("Experiment")

def variant_flow(origin, trial, run_id):
    """Return the exact executed program for a saved run, including its files."""
    if not trial:
        return origin
    details = trial_details(trial, run_id)
    if details.get("way"):
        variant = _variant(trial, run_id)
        change = variant["change"]
        if change.get("section") != trial["section"]:
            raise invalid("The saved section and variant do not match")
        if variant["number"]:
            return sweep.section_variant(origin, trial["section"], change)
        return origin
    moved = details.get("moved")
    return survey.with_values(origin, moved) if moved else origin

def _range_specs(db, dataset, trial, base_values):
    """Each saved column may have different output meanings. Read them in one trip."""
    rows = db.execute(
        "SELECT id,value_specs_json FROM flow_runs WHERE dataset_id=? AND trial_id=?",
        (dataset, trial["id"]),
    )
    return {
        r["id"]: (
            run_values.resolve(r) if r["value_specs_json"] else base_values
        ).outputs
        for r in rows
    }

def _short(db, v, geometry=None, spec=None):
    from . import visuals

    if geometry == "bbox" and v.get("shape", [])[1:] == [4]:
        return {"count": v["shape"][0]}
    if "items" in v:
        return {"count": v["len"]}
    shape = v.get("shape")

    if (
        shape
        and spec
        and (
            visuals.measured_field(spec)
            or visuals.signed_image(spec, v)
            or not value_views.is_raster(shape, spec)
        )
    ):
        return {"dimensions": shape, "min": v.get("min"), "max": v.get("max")}
    if v.get("mask"):
        return {"pixels": v["mask"]["foreground"]}
    if v.get("shape"):
        return {"size": "×".join(map(str, v["shape"][:2][::-1]))}
    value = v.get("value")
    if "value_head" in v and v["value_head"].startswith("["):
        value = comparison.value(db, v)
    if isinstance(value, list):
        if (
            geometry == "bbox"
            and len(value) == 4
            and all(isinstance(n, (int, float)) for n in value)
        ):
            return {"count": 1}
        return {"count": len(value)}
    if isinstance(value, (str, dict)) or "value_head" in v:
        return str(value if value is not None else v.get("value_head"))[:64]
    return value

def _sample_check(db, current, samples, definitions):
    """Use the same reference set and matching for a single run and a parameter grid."""
    by_image = {s["image_id"]: s for s in samples}

    sample_names = {
        then["name"]: now["name"]
        for then in definitions
        for now in current
        if then["shape"] == now["shape"]
        and (
            then["id"] == now["id"]
            if then.get("id") and now.get("id")
            else then["name"] == now["name"]
        )
    }
    labels = [
        d | {"name": sample_names[d["name"]]}
        for d in definitions
        if d["shape"] == "image" and d["name"] in sample_names
    ]
    image_keys = {d["name"] for d in labels}

    def inspect(image, outputs, refusal, measured=None):
        result = {}
        sample = by_image.get(image)
        if sample and sample["answers"]:
            values = {}
            for k, v in outputs.items():
                name = to_results.result_of(k)[0]
                if sample_names.get(name) in image_keys:
                    values[sample_names[name] + k[len(name) :]] = comparison.value(
                        db, v
                    )
            result["answers"] = survey.match_answers(sample["answers"], values, labels)
        if sample and sample["objects"] and measured is None and not refusal:
            measured = comparison.geometry(db, image, outputs, definitions)
        if (
            sample
            and sample["objects"]
            and not refusal
            and all(
                to_results.result_of(k)[0]
                not in {d["name"] for d in definitions if d["shape"] != "image"}
                or "marks" in v
                for k, v in outputs.items()
            )
        ):
            boxes = {
                sample_names[k]: v for k, v in measured.items() if k in sample_names
            }
            matches = survey.match_samples(sample["objects"], boxes)
            result["samples"] = matches
            labeled = {o["label"] for o in matches}
            result["unpaired"] = sum(len(boxes.get(k, [])) for k in labeled) - sum(
                m["found"] for m in matches
            )
        return result

    return inspect

def matrix(db, dataset, trial_id):
    """Read the immutable outputs, including ranges saved before verdicts were compared."""
    found = store.trials(db, dataset, kind="range", ids=[trial_id])
    if not found or "now" not in found[0]["answer"]:
        raise not_found("Range")
    trial = found[0]
    before = sweep.base_run(trial)
    baseline = sweep.saved_results(db, before)
    anchor = db.one(
        "SELECT * FROM flow_runs WHERE dataset_id=? AND id=?", (dataset, before)
    )
    plan = records.plan_for_run(db, anchor) if anchor else None
    if plan is None:
        plan = plan_conditions.plan_now(db, dataset)
    definitions = (plan or {}).get("label_definitions") or []
    origin = sweep.trial_flow(db, dataset, trial) if anchor else None
    base_values = run_values.resolve(anchor, origin)
    tuned = base_values.tuning_for(
        [trial["at"], *(m["at"] for m in trial["answer"].get("held", []))]
    )
    columns = _range_specs(db, dataset, trial, base_values)
    check_sample = _sample_check(db, *survey.plan_samples(db, dataset), definitions)
    geometry = {d["name"]: d["shape"] for d in definitions}
    images = trial["image_ids"] or list(baseline)
    rows = []
    previous = {}
    for variant in sorted(trial["variants"], key=lambda v: v["change"]["value"]):
        run = (variant["run"] or {}).get("id")
        specs = columns.get(run, {})
        results_by_image = baseline if run == before else sweep.saved_results(db, run)
        cells = []
        for image in images:
            was, now = baseline.get(image), results_by_image.get(image)
            if now is None:
                problem = (
                    {"failed": True} if image in results_by_image or not run else {}
                )
                cells.append(problem | check_sample(image, {}, True))
            else:
                evidence = check_sample(image, now, False)

                if evidence.get("samples") and was is not None and was is not now:
                    check_sample(image, was, False)
                cells.append(
                    evidence
                    | {
                        "values": {
                            k: _short(
                                db,
                                v,
                                geometry.get(to_results.result_of(k)[0]),
                                specs.get(k),
                            )
                            for k, v in now.items()
                        },
                        "changed": None
                        if was is None
                        else comparison.changes(was, now),
                    }
                )

        adjacent = []
        for image in images:
            prior, now = previous.get(image), results_by_image.get(image)
            adjacent.append(
                comparison.changes(prior, now)
                if prior is not None and now is not None
                else None
            )
        rows.append(
            {
                "run": run,
                "value": variant["change"]["value"],
                "cells": cells,
                "adjacent": adjacent,
            }
        )
        previous = results_by_image
    return {"images": images, "before": before, "rows": rows} | (
        {"tuning": tuned} if tuned else {}
    )

def matrix_previews(db, dataset, trial_id, key, images):
    """Look up only visible rows, using the original flow and plan for typed drawings.

    The same bytes are often present in several columns. Keep one description
    per image/content pair, even when every value gives the same result.
    """
    from . import visuals

    found = store.trials(db, dataset, kind="range", ids=[trial_id])
    if not found or "now" not in found[0]["answer"]:
        raise not_found("Range")
    trial = found[0]
    if trial["image_ids"] and not set(images).issubset(trial["image_ids"]):
        raise invalid("Images outside this range")
    anchor = db.one(
        "SELECT * FROM flow_runs WHERE dataset_id=? AND id=?",
        (dataset, sweep.base_run(trial)),
    )
    if not anchor:
        raise not_found("Run")
    plan = records.plan_for_run(db, anchor)
    if plan is None:
        plan = plan_conditions.plan_now(db, dataset)
    definitions = (plan or {}).get("label_definitions") or []
    origin = sweep.trial_flow(db, dataset, trial)
    columns = _range_specs(db, dataset, trial, run_values.resolve(anchor, origin))
    items = []
    seen = {}
    cells = {}
    placeholders = ",".join("?" for _ in images)
    for variant in trial["variants"]:
        run = (variant["run"] or {}).get("id")
        if not run:
            continue
        spec = columns.get(run, {}).get(key, {})
        cells[run] = {}
        rows = db.execute(
            "SELECT image_id,outputs_json FROM flow_results WHERE run_id=?"
            f" AND outputs_json IS NOT NULL AND image_id IN ({placeholders})",
            (run, *images),
        )
        for row in rows:
            image = row["image_id"]
            value = json.loads(row["outputs_json"]).get(key)
            if not value:
                continue
            token = (
                image,
                json.dumps(spec, sort_keys=True),
                value.get("sha256") or json.dumps(value, sort_keys=True),
            )
            if token not in seen:
                comparison.geometry(db, image, {key: value}, definitions)
                tile = visuals.thumbnail(db, value, spec)
                seen[token] = None
                if tile:
                    seen[token] = len(items)
                    items.append(tile)
            if seen[token] is not None:
                cells[run][image] = seen[token]
    return {"items": runner.finite(items), "cells": cells}

def outcome(db, dataset, run_id, *, only_image=None):
    run = operations.run_row(db, dataset, run_id)
    trial = _trial(db, dataset, run["trial_id"]) if run["trial_id"] else None
    extra = trial_details(trial, run_id) if trial else {}
    origin = history._flow_at(db, dataset, run["write_id"], run["revision"])
    actual = origin
    if origin:
        extra["fixed_inputs"] = sum(
            "value" in spec for spec in origin["inputs"].values()
        )
        if trial and (not run["value_specs_json"] or trial["kind"] == "way"):
            actual = variant_flow(origin, trial, run_id)
        if trial and trial["kind"] == "range" and trial["at"]:
            step = adjust.step_at(origin.get("steps"), trial["at"]) or {}

            extra["parameter"] = {
                "at": trial["at"],
                "arg": trial["arg"],
                "call": step.get("call") or step.get("code"),
                "value": _variant(trial, run_id)["change"].get("value"),
            }
    values = run_values.resolve(run, actual)
    specs = values.outputs
    extra["value_specs"] = {k: run_values.summary(v) for k, v in specs.items()}
    extra["type_source"] = values.source
    written_plan = records.plan_for_run(db, run)
    if origin and extra.get("moved"):
        tuned = values.tuning_for(m["at"] for m in extra["moved"])
        if tuned:
            extra["tuning"] = tuned

        extra["mentions"] = number_mentions(
            origin,
            extra["moved"],
            plan_conditions.conditions(
                written_plan
                if written_plan is not None
                else plan_conditions.plan_now(db, dataset)
            ),
        )
    out = store.public_run(db, run, with_results=False)
    rows = db.execute(
        "SELECT image_id,outputs_json,refusal,ms FROM flow_results WHERE run_id=?"
        + (" AND image_id=?" if only_image is not None else "")
        + " ORDER BY rowid",
        (run_id, only_image) if only_image is not None else (run_id,),
    )
    current, samples = survey.plan_samples(db, dataset)
    definitions = current
    record = (
        db.one(
            "SELECT number,settings_json FROM runs WHERE dataset_id=? AND id=?",
            (dataset, run["record_id"]),
        )
        if run["record_id"]
        else None
    )
    if record:
        extra["record_number"] = record["number"]
        palette = json.loads(record["settings_json"] or "{}").get("label_colors", {})
    else:
        palette = {
            r["label"]: r["color"]
            for r in db.execute(
                "SELECT label,color FROM label_colors WHERE dataset_id=?", (dataset,)
            )
        }
    if written_plan is not None:
        definitions = written_plan.get("label_definitions") or []
    else:
        extra["plan_fallback"] = True
    check_sample = _sample_check(db, current, samples, definitions)
    results = []
    for row in rows:
        image = row["image_id"]
        outputs = json.loads(row["outputs_json"]) if row["outputs_json"] else {}
        result = {"image_id": image, "refusal": row["refusal"], "ms": row["ms"]}

        measured = comparison.geometry(db, image, outputs, definitions, palette)
        result.update(check_sample(image, outputs, row["refusal"], measured))
        result["outputs"] = {
            k: _output(db, v, specs.get(k)) for k, v in outputs.items()
        }
        for name, value in result["outputs"].items():
            if planes := specs.get(name, {}).get("planes"):
                value["planes"] = planes
                value.pop("mask", None)
        results.append(result)

    pictures = {k for r in results for k, v in r["outputs"].items() if "items" in v}
    for r in results:
        for k in pictures:
            v = r["outputs"].get(k)
            if v and v.get("value") == []:
                v["items"] = []
    if origin:
        extra["notices"] = store.notices(
            actual, store.sections_of(db, run_id, only_image)
        )
    if only_image is None and not run["trial_id"]:
        from . import outcome_view

        if mark := outcome_view.request_mark(db, run):
            extra["request_mark"] = mark
        extra["suggested_before"] = store.comparable_run(
            db, run, {r["image_id"] for r in results}
        )
    facts = operations.facts(db, run, moved=extra.get("moved"))
    return out | extra | {"results": results, "availability": facts.describe()}

def select(db, dataset, run_id, expected, by, chat=None):
    """Decide the actual flow that ran, never the latest write or a preview."""
    with db.transaction():
        row = operations.run_row(db, dataset, run_id)
        facts = operations.facts(db, row)
        if facts.in_use != expected:
            raise ApiError(
                409,
                "selection_conflict",
                "使用中の版が変わりました。開き直してください。",
            )
        result = operations.confirm_selection(db, dataset, facts, by)
        if not by.proposal_id and not by.decision_id:
            from agent_app import agent_chat
            target = agent_chat.chat_of(db, dataset, "steward", chat)
            agent_chat.add(
                db,
                dataset,
                "steward",
                "note",
                "flow_selected",
                chat_id=target,
                by_actor=by.who,
                data={
                    "note": "flow_selected",
                    "revision": result["in_use"],
                    "run_id": run_id,
                },
            )
        return result

def select_version(db, dataset, revision, by):
    """The legacy version route must have the same evidence as the outcome button."""
    with db.transaction():
        if not store.version_row(db, dataset, revision):
            raise not_found("Flow version")
        runs = db.execute(
            """SELECT * FROM flow_runs WHERE dataset_id=? AND revision=?
            AND trial_id IS NULL AND state='done' AND failed=0 ORDER BY started_at DESC""",
            (dataset, revision),
        )
        for row in runs:
            facts = operations.facts(db, row)
            if facts.ready() is None:
                if facts.selected:
                    return {"in_use": revision}
                return select(db, dataset, row["id"], facts.in_use, by)
        raise invalid("この版を現在の画像すべてで実行してください。")

def parameters(flow, moved):
    """Where the numbers came from, for the worker and the comparison."""
    items = []
    for change in moved:
        try:
            was = adjust.bind(flow, change["at"], change["arg"]).written
        except ValueError:
            was = None
        items.append(change | {"was": was})
    return items

def held_parameters(flow, at, arg, held):
    """Reject ambiguous combinations, including aliases for a multi-output
    step or simultaneous whole-vector and per-element edits. All columns
    must replay from the original write with no ordering dependencies."""
    try:
        adjust.together(flow, [{"at": at, "arg": arg}, *held])
    except ValueError as exc:
        raise invalid(str(exc)) from exc
    return [m for m in parameters(flow, held) if m["value"] != m["was"]]

def _ran_flow(db, dataset, run_id):
    """The exact write of a run, with just the changes tried in that variant."""
    row = db.one(
        "SELECT write_id,revision,trial_id FROM flow_runs WHERE dataset_id=? AND id=? AND state='done'",
        (dataset, run_id),
    )
    if not row:
        raise not_found("Run")
    flow = history._flow_at(db, dataset, row["write_id"], row["revision"])
    if not flow:
        raise not_found("Flow")
    if not row["trial_id"]:
        return flow
    return variant_flow(flow, _trial(db, dataset, row["trial_id"]), run_id)

def new_images(db, dataset, run_id, by, entries, name, generated, note):
    """Start a separate evaluation of the exact saved program. Never carry
    over examples, labels assigned to samples, chats, or an in-use decision."""
    from agent_app import datasets, drafts

    with db.transaction():
        parent = datasets.dataset_row(db, dataset)
        flow = _ran_flow(db, dataset, run_id)
        run = db.one(
            "SELECT * FROM flow_runs WHERE dataset_id=? AND id=?", (dataset, run_id)
        )
        refs = set()
        for spec in flow["inputs"].values():
            value = spec.get("value")
            if runner._names_an_image(value):

                spec["value"] = runner.fixed_image(db, dataset, value)
                refs.add(spec["value"])
        found = check.check(flow)
        if not found["ok"]:
            raise invalid(
                "この処理は現在の表と一致しません。", problems=found["problems"][:20]
            )
        plan = records.plan_for_run(db, run)
        made = datasets.from_selected_files(
            db, by, entries, name, parent["purpose"], generated, note
        )
        target = made["id"]
        for ref in sorted(refs):
            db.execute(
                "INSERT INTO flow_reference_images(dataset_id,image_id) VALUES(?,?)",
                (target, ref),
            )
        if plan:
            drafts.write_plan(
                db,
                target,
                lambda _: drafts.for_other_images(plan),
                PERSON,
                tell=False,
            )
        draft = store.write(
            db,
            target,
            lambda _: flow,
            PERSON,
            operation={"op": "new_images", "dataset": dataset, "run": run_id},
            reason=f"#{parent['number']}「{parent['name']}」の実験と同じ設定で別の画像を確認",
        )
        return {
            "id": target,
            "image_count": made["image_count"],
            "write_id": draft["write_id"],
        }

def fork(db, dataset, run_id):
    """Continue a version, superseded draft or trial with no loss of other work."""
    with db.transaction():
        flow = _ran_flow(db, dataset, run_id)
        row = db.one(
            "SELECT * FROM flow_runs WHERE dataset_id=? AND id=?", (dataset, run_id)
        )
        operations.FORK.require(operations.facts(db, row))
        trial = row["trial_id"]
        source_write = None if row["revision"] else row["write_id"]
        return store.write(
            db,
            dataset,
            lambda _: flow,
            PERSON,
            from_revision=row["revision"],
            from_write=source_write,
            grounds=[(trial, row["variant"])] if trial else [],
            operation={"op": "from_run", "run": run_id},
            reason="実験時の処理と設定を下書きにコピー",
        )

def _step_name(step):
    if not step:
        return None
    return (
        step.get("call")
        or step.get("code")
        or next(
            (k for k in ("declare", "for_each", "if_missing", "copy") if k in step),
            "step",
        )
    )

def _delta(old, new):
    """Only what changed, including a removed argument."""
    old, new = old or {}, new or {}
    return [
        {"name": name, "was": old.get(name), "now": new.get(name)}
        for name in sorted(set(old) | set(new))
        if name not in old or name not in new or old[name] != new[name]
    ]

def difference(db, dataset, before, after):
    """Align operations by references, and separately report changes to their meaning.
    Same output names do not imply the computation is the same.
    """
    import difflib

    from . import changes

    a, b = (_ran_flow(db, dataset, r) for r in (before, after))
    diff = changes.changes(a, b)
    old, new = (changes._steps(f.get("steps")) for f in (a, b))
    steps = []
    for refs in dict.fromkeys([*new, *old]):
        left = old.get(refs, (None, {}))[1]
        right = new.get(refs, (None, {}))[1]

        x, y = ({k: v for k, v in s.items() if k != "steps"} for s in (left, right))
        if x == y:
            continue
        steps.append(
            {
                "refs": list(refs),
                "before": _step_name(left),
                "after": _step_name(right),
                "args": _delta(left.get("args"), right.get("args")),
                "inputs": _delta(left.get("inputs"), right.get("inputs")),
                "other": _delta(
                    *(
                        {
                            k: v
                            for k, v in s.items()
                            if k not in ("args", "inputs", "call", "code")
                        }
                        for s in (x, y)
                    )
                ),
            }
        )

    def descriptions(flow, run_id):
        run = db.one(
            "SELECT * FROM flow_runs WHERE dataset_id=? AND id=?", (dataset, run_id)
        )
        plan = records.plan_for_run(db, run)
        words = {c["id"]: c["words"] for c in plan_conditions.conditions(plan)}
        linked = {
            s["id"]: s | {"keeps": [words.get(k, k) for k in s.get("keeps") or []]}
            for s in flow.get("sections") or []
        }
        departures = {
            words.get(d.get("from"), d.get("from") or "?"): {
                "instead": d.get("instead"),
                "why": d.get("why"),
            }
            for d in plan_conditions.departures(flow)
        }
        return linked, departures, plan

    past, previous_departures, past_plan = descriptions(a, before)
    present, departures, current_plan = descriptions(b, after)
    changed = {ref for step in steps for ref in step["refs"]}
    order = list(dict.fromkeys([*present, *past]))
    sections = _delta(past, present)

    sections.sort(
        key=lambda row: (
            not any(
                changed.intersection((row[side] or {}).get("steps", []))
                for side in ("was", "now")
            ),
            order.index(row["name"]),
        )
    )
    for step in steps:
        step["parts"] = list(
            dict.fromkeys(
                section["name"]
                for section in (present.values() if step["after"] else past.values())
                if set(step["refs"]).intersection(section.get("steps") or [])
                and section.get("name")
            )
        )
    code = []
    for path in diff.get("files", []):
        files = [(f.get("files") or {}).get(path, "").splitlines() for f in (a, b)]
        delta = "\n".join(
            difflib.unified_diff(*files, fromfile=path, tofile=path, lineterm="")
        )
        code.append(
            {"path": path, "patch": delta[:16000], "truncated": len(delta) > 16000}
        )
    return {
        "steps": steps,
        "sections": sections,
        "plan_missing": past_plan is None or current_plan is None,
        "assessment": implementation.assessment(
            a,
            b,
            implementation.program(a),
            implementation.program(b),
            plan_conditions.conditions(current_plan),
        ),
        "departures": _delta(previous_departures, departures),
        "files": code,
        "order": bool(diff.get("moved")),
        "inputs": _delta(a.get("inputs"), b.get("inputs")),
        "results": _delta(
            *(f.get("results") or {"result": f.get("result")} for f in (a, b))
        ),
    }

def part_of_view(view, offset=0, limit=96):
    """One bounded page of the same view the person sees. A plot is always
    one row, even for a column vector. Keep the ORIGINAL indices of peaks."""
    rows = view["data"]
    width = len(rows[0]) if rows else 0
    length = len(rows) * width
    if offset and offset >= length:
        raise invalid("Offset outside this preview")
    stop = min(offset + limit, length)
    part = {k: v for k, v in view.items() if k not in {"data", "groups", "indices"}}
    part.update({"offset": offset, "display_shape": [len(rows), width]})
    if "groups" in view:
        part["path_lengths"] = view["groups"][:limit]
        part["path_count"] = len(view["groups"])
    if "indices" in view:
        part["indices"] = view["indices"][offset:stop]
    if width and offset % width == 0 and stop % width == 0:
        part["rows"] = rows[offset // width : stop // width]
    else:
        part["flat_values"] = [rows[n // width][n % width] for n in range(offset, stop)]
    if stop < length:
        part["next_offset"] = stop
    return part

def array_plane(db, saved, index):
    """Read one matrix from an immutable saved array, never the current program."""
    from . import visuals

    view = saved.get("preview") or {}
    plane = view.get("slice")
    if not plane or not 0 <= index < plane["total"]:
        raise invalid("No such array slice")
    if not index:
        return view

    record = {k: v for k, v in saved.items() if k != "value"}
    spec = {
        "info": view.get("info"),
        "attrs": {"frame": view.get("frame")},
        "layout": {"raster": False, "ndim": len(view["shape"])},
    }
    if components := view.get("components"):
        spec["layout"] |= {
            "component_axis": components["axis"],
            "color_space": components["space"],
        }
    part = visuals.from_record(db, record, spec, plane=index)
    if not part or part.get("slice", {}).get("index") != index:
        raise invalid("Could not read this array slice")
    return runner.finite(part)

def selected_output(db, dataset, run_id, image, name, item=0, offset=0, plane=None):
    """A worker reading existing evidence must not run today's draft for it."""
    run = outcome(db, dataset, run_id, only_image=image)
    if not run["results"]:
        raise not_found("Image of this run")
    saved = run["results"][0]["outputs"].get(name)
    if saved is None:
        raise not_found("Output of this image")
    return read_value(db, saved, item, offset, plane)

def read_value(db, saved, item, offset, plane):
    data = {
        k: saved[k]
        for k in (
            "sha256",
            "ext",
            "shape",
            "dtype",
            "len",
            "objects",
            "min",
            "max",
            "mask",
            "color_space",
            "planes",
            "signed",
        )
        if k in saved
    }
    if plane is not None:
        if item:
            raise invalid("Choose a matrix slice or an item, not both")
        return data | {"display": part_of_view(array_plane(db, saved, plane), offset)}
    if "items" in saved:
        if item >= len(saved["items"]):
            raise not_found("Item")
        return data | saved["items"][item] | {"picture": True}
    if item:
        raise not_found("Item")
    if p := saved.get("preview"):
        return data | {"display": part_of_view(p, offset)}
    if saved.get("ext") == "json" or "marks" in saved:
        value = saved.get("value", saved.get("marks", saved.get("value_head")))
        if isinstance(value, list):

            if saved.get("len", 0) > len(value) and saved.get("ext") == "json":
                value = comparison.value(
                    db, {k: v for k, v in saved.items() if k != "value"}
                )
            if offset and offset >= len(value):
                raise invalid("Offset outside this result")
            data["offset"] = offset
            stop = min(len(value), offset + 32)
            if stop < len(value):
                data["next_offset"] = stop
            value = value[offset:stop]
        if len(str(value)) > 4096:
            return data | {"value_head": str(value)[:4096], "truncated": True}
        return data | {"value": value}
    if offset:
        raise invalid("An image has no numeric offset")
    return data | {"picture": True}
