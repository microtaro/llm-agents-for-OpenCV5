import json
import tempfile

from agent_app.images import image_names

from . import changes as flow_changes
from . import comparison, plan_conditions, records, runner, section_checks, store
from .supplements import Supplements

PASSED = "passed"

def _shown_flow(draft):
    """The flow a change's draft is, as the screen names it."""
    return "draft" if draft == store.PERSON_DRAFT else f"worker:{draft}"

def _write(row):
    return {
        "id": row["id"],
        "written_at": row["written_at"],
        "reason": row["reason"],
        "operation": json.loads(row["operation_json"])
        if row["operation_json"]
        else None,
        "changed": json.loads(row["changes_json"]) if row["changes_json"] else [],
    }

def _flow_at(db, dataset_id, write_id, revision):
    row = None
    if write_id is not None:
        row = store.write_row(db, dataset_id, write_id)
    elif revision is not None:
        row = store.version_row(db, dataset_id, revision)
    return json.loads(row["flow_json"]) if row else None

def _net(db, dataset_id, change):

    if not change["writes"]:
        return {}
    before = _flow_at(
        db, dataset_id, change.get("from_write_id"), change.get("from_revision")
    )
    after = _flow_at(db, dataset_id, change["writes"][-1]["id"], None)
    return flow_changes.changes(before, after)

def _old(db, dataset_id):
    """The changes of writes kept before changes were, read from them (not written back)."""
    rows = db.execute(
        "SELECT * FROM flow_draft_writes WHERE dataset_id=? AND change_id IS NULL"
        " ORDER BY id",
        (dataset_id,),
    )
    made = {r["write_id"] for r in store.version_rows(db, dataset_id) if r["write_id"]}
    count = len(runner.dataset_images(db, dataset_id))
    ran = {
        r["write_id"]
        for r in db.execute(
            "SELECT DISTINCT write_id FROM flow_runs WHERE dataset_id=? AND trial_id IS NULL"
            " AND state='done' AND images>=? AND write_id IS NOT NULL",
            (dataset_id, count),
        )
    }
    groups, now = [], {}
    for w in rows:
        if w["written_by"].startswith("agent:"):
            key = (w["draft"], w["job_id"] or f"write {w['id']}")
        else:
            key = (w["draft"], "person")
        if key not in now:
            now[key] = []
            groups.append(now[key])
        now[key].append(w)
        if w["id"] in ran or (
            not w["written_by"].startswith("agent:") and w["id"] in made
        ):
            del now[key]
    out = []
    for group in groups:
        first, last = group[0], group[-1]
        after = db.one(
            "SELECT id FROM flow_runs WHERE dataset_id=? AND write_id=?"
            " AND trial_id IS NULL AND state='done' AND images>=?"
            " ORDER BY record_id IS NULL, started_at LIMIT 1",
            (dataset_id, last["id"], count),
        )
        job = (
            db.one("SELECT request_event_id FROM jobs WHERE id=?", (first["job_id"],))
            if first["job_id"]
            else None
        )
        out.append(
            {
                "id": f"old-{first['id']}",
                "old": True,
                "draft": first["draft"],
                "changed_by": first["written_by"],
                "job_id": first["job_id"],
                "asked_in": job["request_event_id"] if job else None,
                "from_write_id": first["from_write_id"],
                "from_revision": first["from_revision"],
                "started_at": first["written_at"],
                "writes": [_write(w) for w in group],
                "reasons": [],
                "grounds": [],
                "run_id": after["id"] if after else None,
                "trial_id": None,
            }
        )
    return out

def _full_run(db, dataset_id, write_id, revision, before):
    """The latest run on every image of a write (else of a version) begun before `before`, one
    with a record first; its id or None."""
    if write_id is None and revision is None:
        return None
    where, value = (
        ("write_id=?", write_id) if write_id is not None else ("revision=?", revision)
    )
    count = len(runner.dataset_images(db, dataset_id))
    row = db.one(
        f"SELECT id FROM flow_runs WHERE dataset_id=? AND {where} AND trial_id IS NULL"
        " AND state='done' AND images>=? AND started_at<=?"
        " ORDER BY record_id IS NULL, started_at DESC LIMIT 1",
        (dataset_id, value, count, before),
    )
    return row["id"] if row else None

def _sides(db, dataset_id, change, trials):
    """(before run id, after run id) of a change: its trial of before and after's, else read."""
    trial = trials.get(change.get("trial_id") or "")
    if trial:
        runs = {v["number"]: (v["run"] or {}).get("id") for v in trial["variants"]}
        return runs.get(0), runs.get(1)
    before = _full_run(
        db,
        dataset_id,
        change["from_write_id"],
        change["from_revision"],
        change["started_at"],
    )
    return before, change["run_id"]

_value = comparison.value

BOXES_MAX = 300

def _boxes(value):
    """The boxes [x, y, w, h] of a list output (the first BOXES_MAX), None for another list."""
    boxes = [
        [float(n) for n in item]
        for item in value[:BOXES_MAX]
        if isinstance(item, (list, tuple))
        and len(item) == 4
        and all(isinstance(n, (int, float)) for n in item)
    ]
    return boxes if len(boxes) == min(len(value), BOXES_MAX) else None

def _run_side(db, run_id):
    """What a run gave on each image: {image_id: {"objects": {output: count of a list},
    "boxes": {output: its boxes}, "refusal", "sections": {section: status}}} and the run's
    record. A run keeps the flow's results only (named as the plan's labels), so the lists are
    what it put on the image."""
    if run_id is None:
        return None
    run = db.one(
        "SELECT r.*, n.number FROM flow_runs r LEFT JOIN runs n ON n.id = r.record_id WHERE r.id=?",
        (run_id,),
    )
    if run is None:
        return None
    plan = records.plan_for_run(db, run)
    if plan is None:
        plan = plan_conditions.plan_now(db, run["dataset_id"])
    definitions = (plan or {}).get("label_definitions") or []
    images = {}
    for r in db.execute(
        "SELECT image_id, outputs_json, refusal FROM flow_results WHERE run_id=?",
        (run_id,),
    ):
        outputs = json.loads(r["outputs_json"] or "{}")
        comparison.geometry(db, r["image_id"], outputs, definitions)
        objects, boxes = _counts(db, outputs)
        images[r["image_id"]] = {
            "objects": objects,
            "outputs": outputs,
            "boxes": boxes,
            "refusal": r["refusal"],
            "sections": {},
        }
    for r in db.execute(
        "SELECT image_id, section_id, status FROM flow_section_results WHERE run_id=?",
        (run_id,),
    ):
        images.setdefault(
            r["image_id"],
            {
                "objects": {},
                "boxes": {},
                "outputs": {},
                "refusal": None,
                "sections": {},
            },
        )["sections"][r["section_id"]] = r["status"]
    return {
        "run_id": run["id"],
        "record_id": run["record_id"],
        "record_number": run["number"],
        "write_id": run["write_id"],
        "revision": run["revision"],
        "images": images,
    }

def _put(db, outputs_json):
    """({output: count of a list}, {output: its boxes}) of one image's results kept by a run."""
    return _counts(db, json.loads(outputs_json or "{}"))

def _counts(db, outputs):
    objects, boxes = {}, {}
    for name, out in outputs.items():
        if "objects" in out:
            objects[name] = out["objects"]
            boxes[name] = [m["xywh"] for m in out["marks"] if m.get("xywh")]
            continue
        value = _value(db, out) if isinstance(out, dict) else None
        if isinstance(value, list):
            objects[name] = len(value)
            if (found := _boxes(value)) is not None:
                boxes[name] = found
    return objects, boxes

def trial_image(db, trial, image_id):

    from agent_app.imaging import PALETTE

    values, names = [], []
    for variant in trial["variants"]:
        run_id = (variant.get("run") or {}).get("id")
        value = (variant.get("change") or {}).get("value")
        if run_id is None or not isinstance(value, (int, float)):
            continue
        row = db.one(
            "SELECT outputs_json, refusal FROM flow_results WHERE run_id=? AND image_id=?",
            (run_id, image_id),
        )
        if row is None:
            continue
        objects, boxes = _put(db, row["outputs_json"])
        names += [n for n in objects if n not in names]
        values.append(
            {
                "value": value,
                "variant": variant["number"],
                "objects": objects,
                "boxes": boxes,
                "refusal": row["refusal"],
            }
        )
    values.sort(key=lambda v: v["value"])
    return {
        "image_id": image_id,
        "values": values,
        "colors": {n: PALETTE[i % len(PALETTE)] for i, n in enumerate(names)},
    }

def _summary(side):
    if side is None:
        return None
    images = side["images"].values()
    return {
        "run_id": side["run_id"],
        "record_id": side["record_id"],
        "record_number": side["record_number"],
        "images": len(side["images"]),
        "found": sum(1 for i in images if any(i["objects"].values())),
        "objects": sum(sum(i["objects"].values()) for i in images),
        "failed": sum(1 for i in images if i["refusal"]),
    }

def _section_names(db, dataset_id, side):
    """{section id: name} of the flow a run ran."""
    if side is None:
        return {}
    row = None
    if side["write_id"] is not None:
        row = store.write_row(db, dataset_id, side["write_id"])
    elif side["revision"] is not None:
        row = store.version_row(db, dataset_id, side["revision"])
    flow = json.loads(row["flow_json"]) if row else {}
    return {
        str(s.get("id")): s.get("name") or str(s.get("id"))
        for s in flow.get("sections") or []
    }

def effect(db, dataset_id, before_id, after_id):
    """How a change did on every image (E2, E3): each side's run summed, and each image whose
    outputs (including images and measurements), refusal or a section's status differ between the two, in
    the dataset's order, with both sides' boxes. None when the change has not run yet."""
    after = _run_side(db, after_id)
    if after is None:
        return None
    before = _run_side(db, before_id)
    names = {
        **_section_names(db, dataset_id, before),
        **_section_names(db, dataset_id, after),
    }
    order = runner.dataset_images(db, dataset_id)
    names_of = image_names(db, order)

    def keys(side):
        return (
            {name for data in side["images"].values() for name in data["outputs"]}
            if side
            else set()
        )

    previous, current = keys(before), keys(after)
    shared = previous & current
    images = []
    for image_id in order if before else []:
        b = before["images"].get(image_id)
        a = after["images"].get(image_id)
        if b is None or a is None:
            continue
        sections = [
            {
                "section": s,
                "name": names.get(s, s),
                "before": b["sections"].get(s),
                "after": a["sections"].get(s),
            }
            for s in sorted(set(b["sections"]) | set(a["sections"]))
            if b["sections"].get(s) != a["sections"].get(s)
        ]
        changed = [
            k for k in comparison.changes(b["outputs"], a["outputs"]) if k in shared
        ]
        if changed or b["refusal"] != a["refusal"] or sections:
            images.append(
                {
                    "outputs_changed": {
                        k: [
                            comparison.brief(b["outputs"].get(k)),
                            comparison.brief(a["outputs"].get(k)),
                        ]
                        for k in changed
                    },
                    "image_id": image_id,
                    "name": names_of.get(image_id),
                    "before": b["objects"],
                    "after": a["objects"],
                    "boxes_before": b["boxes"],
                    "boxes_after": a["boxes"],
                    "refused_before": b["refusal"],
                    "refused_after": a["refusal"],
                    "sections": sections,
                }
            )
    return {
        "before": _summary(before),
        "after": _summary(after),
        "images": images,
        "outputs_added": sorted(current - previous) if previous else [],
        "outputs_removed": sorted(previous - current) if current else [],
        "results_changed": None
        if before is None or not shared
        else sum(
            bool(i["outputs_changed"]) or i["refused_before"] != i["refused_after"]
            for i in images
        ),
        "by_output": {
            name: sum(name in i["outputs_changed"] for i in images)
            for name in sorted({name for i in images for name in i["outputs_changed"]})
        },

        "show": next((n for i in after["images"].values() for n in i["objects"]), None),
    }

def _grounds(change, trials, by_job):
    """What a change stood on, each with its trial said: the kept ones, and for a change read
    from old writes the range tried in its answer whose value it wrote (derived)."""
    grounds = [dict(g) for g in change["grounds"]]
    if change.get("old") and change["job_id"]:
        for w in change["writes"]:
            op = w["operation"] or {}
            if op.get("op") != "args":
                continue
            for trial in by_job.get(change["job_id"], []):
                args = op.get("args") or {}
                if (
                    trial["kind"] != "range"
                    or trial["at"] != op.get("at")
                    or trial["arg"] not in args
                ):
                    continue
                number = next(
                    (
                        v["number"]
                        for v in trial["variants"]
                        if v["change"].get("value") == args[trial["arg"]]
                    ),
                    None,
                )
                grounds.append(
                    {"trial_id": trial["id"], "variant": number, "derived": True}
                )
    out = []
    for g in grounds:
        trial = trials.get(g["trial_id"])
        if trial is None:
            out.append(g)
            continue
        labels = [v["label"] for v in trial["variants"]]
        chosen = next(
            (v["label"] for v in trial["variants"] if v["number"] == g["variant"]), None
        )
        out.append(
            g
            | {
                "kind": trial["kind"],
                "at": trial["at"],
                "arg": trial["arg"],
                "section": trial["section"],
                "label": chosen,
                "labels": labels,
                "tried_at": trial["tried_at"],
            }
        )
    return out

def _talk(db, change):
    """The person's line that asked the change's answer, and the worker's first words of it."""
    asked = told = None
    if change.get("asked_in"):
        row = db.one(
            "SELECT id, text, by_actor, created_at FROM agent_events WHERE id=?",
            (change["asked_in"],),
        )
        if row:
            asked = {
                "id": row["id"],
                "text": row["text"],
                "by": row["by_actor"],
                "at": row["created_at"],
            }
    if change.get("job_id"):
        row = db.one(
            "SELECT id, text, created_at FROM agent_events WHERE job_id=? AND kind='ai'"
            " ORDER BY created_at LIMIT 1",
            (change["job_id"],),
        )
        if row:
            told = {"id": row["id"], "text": row["text"], "at": row["created_at"]}
    return asked, told

def _plan_words(db, dataset_id):
    """{plan reason ref: its words}: the plan's conditions now, and its goal."""
    plan = plan_conditions.plan_now(db, dataset_id) or {}
    words = {c["id"]: c["words"] for c in plan_conditions.conditions(plan)}
    if plan.get("goal"):
        words["goal"] = plan["goal"]
    return words

def _finding_states(db, findings, changes):

    status = {}

    def status_of(run_id, image_id, section_id):
        if run_id is None:
            return None
        if run_id not in status:
            status[run_id] = {
                (r["image_id"], r["section_id"]): r["status"]
                for r in db.execute(
                    "SELECT image_id, section_id, status FROM flow_section_results"
                    " WHERE run_id=?",
                    (run_id,),
                )
            }
        return status[run_id].get((image_id, section_id))

    for f in findings:
        seen = status_of(f["run_id"], f["image_id"], f["section_id"])
        state = "open"
        for c in changes:
            moved = any(
                i["image_id"] == f["image_id"]
                for i in (c["effect"] or {}).get("images", [])
            )
            after = (c["effect"] or {}).get("after") or {}
            if f["id"] in [r["ref"] for r in c["reasons"] if r["kind"] == "finding"]:
                passed = (
                    status_of(after.get("run_id"), f["image_id"], f["section_id"])
                    == PASSED
                )
                if passed and (seen != PASSED or moved):
                    state = "settled"
            elif state == "open" and after.get("run_id") == f["run_id"] and moved:
                state = "worse"
        f["state"] = state
        f["seen_status"] = seen
    return findings

def path(db, dataset_id, ids=None, draft=None):
    """Every change of the dataset's flows, the oldest first (ids: those; draft: of that draft),
    each with its before and after, how it did (effect), what it was for and stood on, the talk
    it answered, and the person's judgments; and the findings with their states."""
    trials = {t["id"]: t for t in store.trials(db, dataset_id, limit=200)}
    by_job = {}
    for t in trials.values():
        if t["job_id"]:
            by_job.setdefault(t["job_id"], []).append(t)
    kept = store.changes(db, dataset_id, limit=1000)
    for c in kept:
        rows = db.execute(
            "SELECT * FROM flow_draft_writes WHERE change_id=? ORDER BY id", (c["id"],)
        )
        c["writes"] = [_write(w) for w in rows]
    changes = sorted(
        kept + _old(db, dataset_id), key=lambda c: (c["started_at"], c["id"])
    )
    judged = store.judgments(db, dataset_id)
    plan_words = _plan_words(db, dataset_id)
    findings = store.findings(db, dataset_id, limit=1000)
    found = {f["id"]: f for f in findings}
    for c in changes:
        before, after = _sides(db, dataset_id, c, trials)
        c["flow"] = _shown_flow(c["draft"])
        c["net"] = _net(db, dataset_id, c)
        c["effect"] = effect(db, dataset_id, before, after)
        c["grounds"] = _grounds(c, trials, by_job)
        c["asked"], c["told"] = _talk(db, c)
        c["judgments"] = judged.get(c["id"], [])
        c["judgment"] = c["judgments"][0] if c["judgments"] else None
        c["reasons"] = [
            r
            | {
                "words": plan_words.get(r["ref"])
                if r["kind"] == "plan"
                else (found.get(r["ref"]) or {}).get("text")
            }
            for r in c["reasons"]
        ]
    _finding_states(db, findings, changes)
    for c in changes:
        c["findings"] = [
            found[r["ref"]]
            for r in c["reasons"]
            if r["kind"] == "finding" and r["ref"] in found
        ]
    shown = [
        c
        for c in changes
        if (ids is None or c["id"] in ids) and (draft is None or c["draft"] == draft)
    ]
    return {"changes": shown, "findings": findings}

def closed(db, dataset_id, write_id, run_id, actor, job_id=None):

    store.checked_change(db, write_id, run_id)
    row = store.change_of_write(db, write_id)
    if row is None or row["run_id"] != run_id or row["trial_id"]:
        return None
    before_flow = None
    if row["from_write_id"] is not None:
        old = store.write_row(db, dataset_id, row["from_write_id"])
        before_flow = json.loads(old["flow_json"]) if old else None
    elif row["from_revision"] is not None:
        old = store.version_row(db, dataset_id, row["from_revision"])
        before_flow = json.loads(old["flow_json"]) if old else None
    if before_flow is None:
        return None
    before = _full_run(
        db, dataset_id, row["from_write_id"], row["from_revision"], row["started_at"]
    )
    trial_id = store.start_trial(
        db,
        dataset_id,
        "before_after",
        actor,
        flow=_shown_flow(row["draft"]),
        write_id=write_id,
        job_id=job_id,
    )
    side = {"write_id": row["from_write_id"], "revision": row["from_revision"]}
    if before is None:
        ran_on = [
            r["image_id"]
            for r in db.execute(
                "SELECT image_id FROM flow_results WHERE run_id=?", (run_id,)
            )
        ]
        before = _run_before(
            db, dataset_id, trial_id, before_flow, side, actor, job_id, ran_on
        )
    else:
        store.put_variant(db, trial_id, 0, "before", side, before)
    store.put_variant(db, trial_id, 1, "after", {"write_id": write_id}, run_id)
    store.end_trial(
        db, trial_id, {"change": row["id"], "before": before, "after": run_id}
    )
    store.set_change_trial(db, row["id"], trial_id)
    return trial_id

def _run_before(db, dataset_id, trial_id, flow, side, actor, job_id, images):
    """The flow a change began from, run on the images its after ran on, as its trial's variant
    "before"."""
    from .sweep import _Runs, _runs_of

    keep = {
        "revision": side["revision"],
        "write_id": side["write_id"],
        "actor": actor,
        "job_id": job_id,
    }
    [run_id] = _runs_of(
        db, dataset_id, keep, trial_id, [(0, "before", side, flow)], len(images)
    )
    watching = section_checks.watched(flow)
    with (
        tempfile.TemporaryDirectory(prefix="before-") as folder,
        Supplements(flow.get("files"), folder) as supplements,
        _Runs(db, [run_id]) as runs,
    ):
        for image_id in images:
            runs.add(
                0,
                runner.one_image(
                    db, dataset_id, run_id, flow, image_id, supplements, watching
                ),
            )
    return run_id
