"""Read the work by question and time. No grouping by proximity or inferred text."""

import json

from agent_app.actors import is_agent
from agent_app.datasets import dataset_row

def _runs(db, dataset):
    return [
        dict(r)
        for r in db.execute(
            """SELECT r.id, r.started_at AS at,r.state,r.images,r.failed,r.write_id,
                      r.revision,r.dataset_id,rec.instruction_revision,
                      json_extract(r.settings_json, '$.plan_ref') AS plan_ref,
                      w.from_revision,w.from_write_id,
                      rec.number,j.state AS task_state,
                      g.goal_id, w.reason AS edit_reason, w.changes_json
               FROM flow_runs r
               LEFT JOIN jobs j ON j.id=r.job_id AND j.dataset_id=r.dataset_id
               LEFT JOIN runs rec ON rec.id=r.record_id AND rec.dataset_id=r.dataset_id
               LEFT JOIN flow_goal_runs g ON g.run_id=r.id
               LEFT JOIN flow_draft_writes w ON w.id=r.write_id AND w.dataset_id=r.dataset_id
                   AND r.trial_id IS NULL
               WHERE r.dataset_id=? AND r.trial_id IS NULL ORDER BY r.started_at,r.rowid""",
            (dataset,),
        )
    ]

def _summary(row):
    return {
        k: row[k]
        for k in ("id", "number", "at", "images", "failed", "state", "write_id")
    }

def evidence_runs(db, dataset, ids):
    if not ids:
        return []
    return [_summary(r) for r in _runs(db, dataset) if r["id"] in ids]

def findings(db, dataset, through=None):
    """Keep the author's observation separate from the run or comparison it cites."""
    for r in db.execute(
        """SELECT f.id,f.run_id,f.found_by,f.image_id,i.name,f.section_id,f.step,
            f.text,f.box_json,f.found_at,r.trial_id,v.label,r.finished_at,rec.number
            FROM flow_findings f JOIN flow_runs r ON r.id=f.run_id AND r.dataset_id=f.dataset_id
            LEFT JOIN flow_trial_variants v ON v.trial_id=r.trial_id AND v.number=r.variant
            LEFT JOIN images i ON i.id=f.image_id
            LEFT JOIN runs rec ON rec.id=r.record_id AND rec.dataset_id=r.dataset_id
            WHERE f.dataset_id=? AND (? IS NULL OR f.found_at<=?) ORDER BY f.found_at,f.rowid""",
        (dataset, through, through),
    ):
        yield {
            "id": r["id"],
            "run": r["run_id"],
            "number": r["number"],
            "trial": r["trial_id"],
            "at": r["found_at"],
            "finished": r["finished_at"],
            "author": "agent"
            if is_agent(r["found_by"])
            else "person"
            if r["found_by"] == "person"
            else "external",
            "image_id": r["image_id"],
            "name": r["name"],
            "step": r["step"] or r["section_id"],
            "box": json.loads(r["box_json"]) if r["box_json"] else None,
            "value": r["label"],
            "text": r["text"],
        }

def review_findings(db, run, facts, through):
    runs = {run["id"], facts.get("baseline")} | {r["id"] for r in facts["earlier"]}
    trials = {t["id"] for t in facts["ranges"] + facts["ways"]}
    return [
        n
        for n in findings(db, run["dataset_id"], through)
        if n["run"] in runs
        or (
            n["trial"] in trials
            and n["finished"]
            and n["finished"] <= run["started_at"]
        )
    ]

def ways(db, run, ids):
    if not ids:
        return []
    return [
        dict(r)
        for r in db.execute(
            """SELECT t.id, t.section,v.label,json_extract(v.change_json,'$.name') AS name,r.id AS run,
        r.images,r.failed,r.state FROM flow_trials t JOIN flow_trial_variants v ON v.trial_id=t.id
        JOIN flow_runs r ON r.id=v.run_id AND r.dataset_id=t.dataset_id
        WHERE t.dataset_id=? AND t.kind='way' AND r.finished_at<=? ORDER BY t.tried_at,v.number""",
            (run["dataset_id"], run["started_at"]),
        )
        if r["id"] in ids
    ]

def _comparison(row):
    return {
        "id": row["trial_id"],
        "kind": row["kind"],
        "label": row["section"] or " · ".join(filter(None, [row["step"], row["arg"]])),
        "values": [],
        "incomplete": [],
    }

def _add_variant(item, row):
    if row["label"] is None:
        return
    label = " ".join(filter(None, [row["label"], row["method"]]))
    if row["state"] == "done" and not row["failed"]:
        item["values"].append(label)
    else:
        item["incomplete"].append(label)

def _goal(row, runs, through=None):
    ordinary = [_summary(r) for r in runs if not r["trial_id"]]
    comparisons = {}
    for r in runs:
        if tid := r["trial_id"]:
            if tid not in comparisons:
                comparisons[tid] = _comparison(r)
            _add_variant(comparisons[tid], r)
    review = json.loads(row["review_json"] or "null")
    if through and review and (not review.get("at") or review["at"] > through):
        review = None
    return {
        "kind": "goal",
        "id": row["id"],
        "at": row["opened_at"],
        "question": json.loads(row["plan_json"])["goal"],
        "decision": review and review["decision"],
        "decided_at": review and review.get("at"),
        "reason": review and review["reason"],
        "reviewed_run": review and review["run_id"],
        "runs": ordinary,
        "trial_ids": list(comparisons),
        "comparisons": list(comparisons.values()),
        "variants": len(runs) - len(ordinary),
    }

def goals(db, dataset, through=None):
    links = {}

    grounds = {}
    for selected in db.execute(
        """SELECT c.run_id,b.trial_id,v.label,json_extract(v.change_json,'$.name') AS name
           FROM flow_changes c JOIN flow_change_grounds b ON b.change_id=c.id
           JOIN flow_trial_variants v ON v.trial_id=b.trial_id AND v.number=b.variant
           JOIN flow_trials t ON t.id=v.trial_id AND t.dataset_id=c.dataset_id
           WHERE c.dataset_id=? AND c.run_id IS NOT NULL""",
        (dataset,),
    ):
        grounds.setdefault(selected["run_id"], {})[selected["trial_id"]] = " ".join(
            filter(None, [selected["label"], selected["name"]])
        )
    for row in db.execute(
        """SELECT r.id,r.started_at AS at,r.state,r.images,r.failed,r.write_id,
            r.trial_id,r.job_id,rec.number,g.goal_id,t.at AS step,t.arg,t.section,t.kind,
            v.label,json_extract(v.change_json,'$.name') AS method FROM flow_goal_runs g
            JOIN flow_runs r ON g.run_id=r.id LEFT JOIN runs rec ON rec.id=r.record_id
            AND rec.dataset_id=r.dataset_id
            LEFT JOIN flow_trials t ON t.id=r.trial_id AND t.dataset_id=r.dataset_id
            LEFT JOIN flow_trial_variants v ON v.trial_id=t.id AND v.run_id=r.id
            WHERE r.dataset_id=? AND (? IS NULL OR r.finished_at<=?)
            ORDER BY r.started_at,r.rowid""",
        (dataset, through, through),
    ):
        links.setdefault(row["goal_id"], []).append(row)
    for g in db.execute(
        """SELECT g.*,j.state AS task_state FROM flow_goals g
        LEFT JOIN jobs j ON j.id=g.job_id AND j.dataset_id=g.dataset_id
        WHERE g.dataset_id=? ORDER BY g.id""",
        (dataset,),
    ):
        if not through or g["opened_at"] <= through:
            goal = _goal(g, links.get(g["id"], []), through)
            if (
                through is None
                and not goal["decision"]
                and g["task_state"] in ("failed", "cancelled")
            ):
                goal["interrupted"] = True
            for ordinary in goal["runs"]:
                selected = grounds.get(ordinary["id"], {})
                for comparison in goal["comparisons"]:
                    if comparison["id"] in selected:
                        comparison.setdefault("grounds", []).append(
                            {
                                "write": ordinary["write_id"],
                                "number": ordinary["number"],
                                "value": selected[comparison["id"]],
                            }
                        )
            yield goal

def linked_goals(db, run, meta, ranges, through, parents):
    """Only direct evidence links. A shared job alone never proves relevance."""
    report = meta.get("report") or {}
    runs = {run["id"], report.get("baseline_run_id")}
    trials = {t["id"] for t in ranges}
    for q in report.get("investigations", []):
        runs.update(q["run_ids"])
        trials.update(q["trial_ids"])
    return [
        g
        for g in goals(db, run["dataset_id"], through)
        if trials.intersection(g["trial_ids"])
        or any(r["id"] in runs for r in g["runs"])
        or any(
            choice["write"] in parents
            for trial in g["comparisons"]
            for choice in trial.get("grounds", [])
        )
    ]

def _edits(change):
    """Summarize saved edits, not guesses about why an unchanged flow ran."""
    if not isinstance(change, dict):
        return {}
    return {
        "begun": change.get("begun", False),
        "added": len(change.get("added", [])),
        "removed": len(change.get("removed", [])),
        "files": change.get("files", []),
        "modified": [
            {"refs": s["refs"], "what": s["what"]} for s in change.get("changed", [])
        ],
        "parts": change.get("flow", []),
    }

_PLAN_FIELDS = {
    "goal": ("goal",),
    "outputs": ("label_definitions", "output_goals"),
    "acceptance": ("acceptance",),
    "leave_out": ("leave_out",),
    "references": ("references", "references_why", "samples"),
    "text": ("text",),
    "conditions": ("applicability",),
}
def _plan_text(payload, field):
    if field == "outputs":
        names = [
            item.get("name")
            for key in ("output_goals", "label_definitions")
            for item in payload.get(key) or []
            if isinstance(item, dict) and item.get("name")
        ]
        return ", ".join(dict.fromkeys(names))[:300]
    value = payload.get(field)
    return value.strip()[:400] if isinstance(value, str) else ""
def _plans(db, dataset):
    from agent_app import drafts, instructions
    previous = None
    versions = list(instructions.version_rows(db, dataset))
    draft = drafts.plan_draft(db, dataset)
    if draft and draft["write_id"]:
        versions.append(draft)
    for row in versions:
        current = json.loads(row["payload_json"])
        pending = row is draft
        changes = []
        if previous is not None:
            changed = {
                key
                for key in current.keys() | previous.keys()
                if current.get(key) != previous.get(key)
            }
            for field, keys in _PLAN_FIELDS.items():
                if changed.intersection(keys):
                    before, after = (
                        _plan_text(previous, field),
                        _plan_text(current, field),
                    )
                    changes.append(
                        {
                            "field": field,
                            **(
                                {"before": before, "after": after}
                                if before != after
                                else {}
                            ),
                        }
                    )
                    changed.difference_update(keys)
            if changed:
                changes.append({"field": "other"})
        yield {
            "kind": "plan",
            "at": row["updated_at"] if pending else row["created_at"],
            "ref": {"write": row["write_id"]}
            if pending
            else {"revision": row["revision"]},
            "initial": previous is None,
            "goal": _plan_text(current, "goal")
            or _plan_text(current, "text")
            or _plan_text(current, "outputs"),
            "changes": changes,
        }
        previous = current
def _uses(db, dataset, regular):
    for row in db.execute(
        """SELECT u.id, u.revision, u.set_by, u.set_at, u.run_id, v.note, v.parent
           FROM flow_in_use u JOIN flow_versions v
           ON v.dataset_id=u.dataset_id AND v.revision=u.revision
           WHERE u.dataset_id=? ORDER BY u.id""",
        (dataset,),
    ):
        run = regular.get(row["run_id"])
        yield {
            "kind": "use",
            "id": row["id"],
            "at": row["set_at"],
            "revision": row["revision"],
            "parent": row["parent"],
            "note": row["note"],
            "actor": "person"
            if row["set_by"] == "person"
            else "agent"
            if is_agent(row["set_by"])
            else "external",
            "run": _summary(run) if run else None,
        }
def entries(db, dataset):
    from .reports import baseline
    dataset_row(db, dataset)
    rows = _runs(db, dataset)
    regular = {r["id"]: r for r in rows}
    items = list(goals(db, dataset))
    by_goal = {g["id"]: g for g in items}
    grouped_trials = {t for g in items for t in g["trial_ids"]}

    editions = {}
    for s in db.execute(
        """SELECT s.*,e.facts_json,j.state AS task_state, a.text AS request
                    FROM flow_studies s LEFT JOIN flow_report_evidence e ON e.study_id=s.id
                    LEFT JOIN jobs j ON j.id=s.job_id AND j.dataset_id=s.dataset_id
                    LEFT JOIN agent_events a ON a.id=j.request_event_id AND a.dataset_id=s.dataset_id
                    AND a.kind='human' AND a.by_actor='person'
                    WHERE s.dataset_id=? ORDER BY s.id""",
        (dataset,),
    ):
        if not (r := regular.get(s["run_id"])):
            continue
        meta = json.loads(s["assessment_json"])
        report = meta.get("report") or {}
        n = editions[r["id"]] = editions.get(r["id"], 0) + 1
        plan = (
            {"revision": r["instruction_revision"]}
            if r["instruction_revision"]
            else json.loads(r["plan_ref"] or "null")
        )
        if plan and not (plan.get("write") or plan.get("revision")):
            plan = None
        facts = json.loads(s["facts_json"] or "{}")
        if s["facts_json"]:
            grouped_trials.update(t["id"] for t in facts["ranges"])
        else:
            grouped_trials.update(
                c["trial_id"]
                for c in db.execute(
                    "SELECT trial_id FROM flow_study_choices WHERE study_id=?",
                    (s["id"],),
                )
            )
        items.append(
            {
                "kind": "report",
                "id": s["id"],
                "edition": n,
                "plan": plan,
                "request": s["request"],
                "flow_revision": r["revision"],
                "parent_write": r["from_write_id"],
                "parent_revision": r["from_revision"],
                "edit_reason": r["edit_reason"],
                "baseline": baseline(db, r, report.get("baseline_run_id")),
                "questions": [
                    item["question"] for item in report.get("investigations", [])
                ],
                "at": s["at"],
                "question": report.get("summary") or meta["evidence"],
                "decision": meta["status"],
                "reason": meta.get("remaining"),
                "interrupted": s["task_state"] in ("failed", "cancelled"),
                "runs": [_summary(r)],
            }
        )

    unlinked = {}
    for t in db.execute(
        """SELECT t.id AS trial_id,t.kind,t.tried_at,t.at AS step,t.arg,t.section,t.write_id,j.state AS task_state,
                    v.label,json_extract(v.change_json,'$.name') AS method,r.state,r.failed,r.id AS run FROM flow_trials t
                    LEFT JOIN jobs j ON j.id=t.job_id AND j.dataset_id=t.dataset_id
                    LEFT JOIN flow_trial_variants v ON v.trial_id=t.id
                    LEFT JOIN flow_runs r ON r.id=v.run_id AND r.dataset_id=t.dataset_id
                    WHERE t.dataset_id=? AND t.kind!='before_after'
                    ORDER BY t.tried_at,t.rowid,v.number""",
        (dataset,),
    ):
        tid = t["trial_id"]
        if tid in grouped_trials:
            continue
        if tid not in unlinked:
            comparison = _comparison(t)
            unlinked[tid] = {
                "kind": t["kind"],
                "id": tid,
                "at": t["tried_at"],
                "question": comparison["label"],
                "variants": 0,
                "comparisons": [comparison],
                "runs": [],
                "write": t["write_id"],
                "interrupted": t["task_state"] in ("failed", "cancelled"),
            }
        entry = unlinked[tid]
        entry["variants"] += int(bool(t["run"]))
        _add_variant(entry["comparisons"][0], t)
    items.extend(unlinked.values())

    seen = set()
    for r in regular.values():
        edit = None
        if r["write_id"] and r["write_id"] not in seen:
            seen.add(r["write_id"])
            edit = {
                "write": r["write_id"],
                "reason": r["edit_reason"],
                "changes": _edits(json.loads(r["changes_json"] or "{}")),
            }
        if group := by_goal.get(r["goal_id"]):
            if edit:
                group.setdefault("edits", []).append(edit)
        elif r["id"] not in editions:
            items.append(
                {
                    "kind": "run",
                    "interrupted": r["task_state"] in ("failed", "cancelled"),
                    "id": r["id"],
                    "at": r["at"],
                    "runs": [_summary(r)],
                    "edits": [edit] if edit else [],
                    "question": edit and edit["reason"],
                }
            )

    for write in db.execute(
        """SELECT w.id,w.reason,w.written_at,w.changes_json FROM flow_draft_writes w
            JOIN jobs j ON w.job_id=j.id AND j.dataset_id=w.dataset_id
            WHERE w.dataset_id=? AND j.state IN ('failed','cancelled')
            AND w.id=(SELECT max(id) FROM flow_draft_writes WHERE job_id=j.id AND dataset_id=w.dataset_id)
            """,
        (dataset,),
    ):
        if write["id"] not in seen:
            items.append(
                {
                    "kind": "draft",
                    "id": write["id"],
                    "at": write["written_at"],
                    "runs": [],
                    "interrupted": True,
                    "question": write["reason"],
                    "edits": [
                        {
                            "write": write["id"],
                            "changes": _edits(
                                json.loads(write["changes_json"] or "{}")
                            ),
                        }
                    ],
                }
            )

    for j in db.execute(
        """SELECT j.id,j.judged_at,j.judgment,j.words,c.run_id,w.reason
            FROM flow_change_judgments j LEFT JOIN flow_changes c ON c.id=j.change_id
            AND c.dataset_id=j.dataset_id
            LEFT JOIN flow_draft_writes w ON w.id=(SELECT max(id) FROM flow_draft_writes
              WHERE dataset_id=j.dataset_id AND change_id=j.change_id)
            WHERE j.dataset_id=? AND j.judged_by='person' ORDER BY j.judged_at""",
        (dataset,),
    ):
        run = regular.get(j["run_id"])
        items.append(
            {
                "kind": "judgment",
                "at": j["judged_at"],
                "id": j["id"],
                "decision": j["judgment"],
                "question": j["reason"],
                "reason": j["words"],
                "runs": [_summary(run)] if run else [],
            }
        )

    for declined in db.execute(
        "SELECT id, title, reason, decided_at FROM proposals WHERE dataset_id=? AND state='declined'",
        (dataset,),
    ):
        items.append(
            {
                "kind": "declined",
                "id": declined["id"],
                "at": declined["decided_at"],
                "question": declined["title"],
                "reason": declined["reason"],
                "runs": [],
            }
        )
    by_run = {
        r["id"]: item
        for item in items
        if item["kind"] in ("goal", "run")
        for r in item["runs"]
    }
    by_trial = {c["id"]: item for item in items for c in item.get("comparisons", [])}
    for note in findings(db, dataset):
        item = by_run.get(note["run"]) or by_trial.get(note["trial"])
        if item:
            item.setdefault("findings", []).append(note)
    return {
        "entries": sorted(items, key=lambda x: x["at"], reverse=True),
        "plans": list(_plans(db, dataset)),
        "uses": list(_uses(db, dataset, regular)),
    }
