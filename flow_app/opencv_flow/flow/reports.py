"""Read a report from saved evidence without running or promoting the flow."""

import json

from agent_app.errors import invalid

from . import operations, records, store

def baseline(db, run, before):
    """A report compares two ordinary executions on the very same inputs."""
    if not before or before == run["id"]:
        return None
    row = db.one(
        """SELECT f.id, f.images, r.number FROM flow_runs f
           LEFT JOIN runs r ON r.id=f.record_id AND r.dataset_id=f.dataset_id
           WHERE f.id=? AND f.dataset_id=? AND f.state='done' AND f.trial_id IS NULL
           AND (f.started_at, f.rowid)<(SELECT started_at,rowid FROM flow_runs WHERE id=?)""",
        (before, run["dataset_id"], run["id"]),
    )
    if not row or not row["images"] or row["images"] != run["images"]:
        return None
    images = store.images_of_run(db, before)
    if len(images) != row["images"] or images != store.images_of_run(db, run["id"]):
        return None
    return {"id": row["id"], "number": row["number"]}

def _tuning_start(db, dataset, study):
    """A resumed assessment can cite trials from several jobs. Use the draft
    before the first of those jobs edited it, never an arbitrary older run."""
    trial = db.one(
        """SELECT t.job_id, t.tried_at, w.draft FROM flow_study_choices c
           JOIN flow_trials t ON t.id=c.trial_id AND t.dataset_id=?
           LEFT JOIN flow_draft_writes w ON w.id=t.write_id AND w.dataset_id=t.dataset_id
           WHERE c.study_id=? ORDER BY t.tried_at,t.rowid LIMIT 1""",
        (dataset, study),
    )
    if not trial or not trial["job_id"]:
        return None
    first = db.one(
        """SELECT from_write_id,from_revision,started_at FROM flow_changes
           WHERE dataset_id=? AND job_id=? AND draft=? AND started_at<=?
           ORDER BY started_at,rowid LIMIT 1""",
        (dataset, trial["job_id"], trial["draft"], trial["tried_at"]),
    )
    if not first:
        return None
    column = "write_id" if first["from_write_id"] else "revision"
    previous = db.one(
        f"""SELECT id FROM flow_runs WHERE dataset_id=? AND {column}=?
            AND state='done' AND trial_id IS NULL AND finished_at<=? AND job_id IS NOT ?
            ORDER BY started_at DESC,rowid DESC LIMIT 1""",
        (dataset, first["from_" + column], first["started_at"], trial["job_id"]),
    )
    return previous and previous["id"]

def _crops(inspections):
    """A location is evidence for one image, output and assessment only."""
    return [
        {k: item[k] for k in ("image_id", "output", "box")}
        for item in inspections
        if item.get("box") and not item.get("item") and item.get("channel") is None
    ]

def validate(db, run, report, names, checked, status, inspections):
    if report.baseline_run_id and not baseline(db, run, report.baseline_run_id):
        raise invalid("Compare only an earlier ordinary run on the same images")
    seen = set()
    for check in report.checks:
        if check.output not in names or check.output in seen:
            raise invalid("Describe each actual output at most once")
        seen.add(check.output)
        if check.state != "unchecked" and check.output not in checked:
            raise invalid("Include assessed outputs in checked_outputs")
        if status == "verified" and check.state != "met":
            raise invalid("Unresolved output checks require hold or reject")
        if check.regions and not check.image_id:
            raise invalid("Identify the saved image for each report crop")
        if check.image_id:
            result = db.one(
                "SELECT outputs_json,refusal FROM flow_results WHERE run_id=? AND image_id=?",
                (run["id"], check.image_id),
            )
            saved = result and json.loads(result["outputs_json"] or "{}").get(
                check.output
            )
            if not saved or result["refusal"]:
                raise invalid(
                    "Use a saved example of the named output from the assessed run"
                )
            if check.regions:
                boxes = {tuple(region.box) for region in check.regions}
                viewed = {
                    tuple(c["box"])
                    for c in _crops(inspections)
                    if c["image_id"] == check.image_id and c["output"] == check.output
                }
                shape = saved.get("shape") or []
                if (
                    len(boxes) != len(check.regions)
                    or not boxes <= viewed
                    or saved.get("ext") != "png"
                    or saved.get("signed")
                    or saved.get("color_space") not in (None, "bgr", "bgra")
                    or len(shape) < 2
                    or any(
                        min(w, h) < 1 or x + w > shape[1] or y + h > shape[0]
                        for x, y, w, h in boxes
                    )
                ):
                    raise invalid(
                        "Use distinct saved_box crops inspected with flow_look on this final PNG"
                    )

def _answer(db, run):
    """Only use words actually delivered in this dataset, never an attempted answer.
    A job can execute several drafts. A shared job id alone does not identify a run.
    """
    if not run["job_id"]:
        return {}
    rows = db.execute(
        """SELECT kind,text,data_json FROM agent_events
           WHERE dataset_id=? AND job_id=? AND kind IN ('ai','question')
           ORDER BY id DESC""",
        (run["dataset_id"], run["job_id"]),
    )

    if not rows:
        return {}
    count = 2 if rows[0]["kind"] == "question" else 1
    if len(rows) < count or rows[count - 1]["kind"] != "ai":
        return {}
    message = rows[count - 1]["text"]
    for row in rows[:count]:
        data = json.loads(row["data_json"] or "{}")
        show = data.get("show") or {}
        target = show.get("outcome") or {}
        change = data.get("flow_change") or {}
        if target.get("run"):
            if target["run"] != run["id"]:
                return {}
            return {
                "message": message,
                "before": target.get("against"),
                "image": target.get("image"),
                "output": target.get("output"),
            }
        if change.get("run"):
            if change["run"] != run["id"]:
                return {}
            return {"message": message, "before": change.get("before")}
        if (
            show.get("type") == "run"
            and show.get("id") == run["record_id"]
            and run["record_id"]
        ):
            return {"message": message}
        if show.get("type") == "change":

            edit = db.one(
                """SELECT from_write_id, from_revision FROM flow_changes
                   WHERE dataset_id=? AND job_id=? AND run_id=?
                   AND NOT EXISTS (SELECT 1 FROM flow_runs
                     WHERE dataset_id=? AND job_id=? AND trial_id IS NULL AND id<>?)""",
                (run["dataset_id"], run["job_id"], run["id"]) * 2,
            )
            if edit:
                column = "write_id" if edit["from_write_id"] else "revision"
                parent = db.one(
                    f"""SELECT id FROM flow_runs WHERE dataset_id=? AND {column}=?
                        AND trial_id IS NULL AND state='done' AND started_at<=?
                        ORDER BY started_at DESC,rowid DESC LIMIT 1""",
                    (run["dataset_id"], edit["from_" + column], run["started_at"]),
                )
                return {"message": message, "parent": parent and parent["id"]}
    return {}

def read(db, dataset, run_id):
    from agent_app.plan_requests import plan_requests

    from . import (
        applicability,
        development,
        history,
        output_roles,
        report_evidence,
        studies,
    )

    run = operations.run_row(db, dataset, run_id)
    if run["trial_id"] or run["state"] != "done":
        raise invalid("Use a finished non-trial run")
    record = db.one(
        """SELECT r.number,r.instruction_revision,i.draft_write_id
        FROM runs r LEFT JOIN instructions i
        ON i.dataset_id=r.dataset_id AND i.revision=r.instruction_revision
        WHERE r.dataset_id=? AND r.id=?""",
        (dataset, run["record_id"]),
    )
    plan = records.plan_for_run(db, run) or {}
    flow = history._flow_at(db, dataset, run["write_id"], run["revision"])
    job = db.one(
        """SELECT j.state, e.text AS request FROM jobs j
           LEFT JOIN agent_events e ON e.id=j.request_event_id
           AND e.dataset_id=j.dataset_id AND e.kind='human' AND e.by_actor='person'
           WHERE j.dataset_id=? AND j.id=?""",
        (dataset, run["job_id"]),
    )
    answer = _answer(db, run)
    prior = baseline(db, run, answer.get("before") or answer.get("parent"))
    if prior:
        prior["source"] = "parent" if answer.get("parent") else "report"
    reviews = []
    for row in db.execute(
        """SELECT s.id,s.at,s.job_id,s.assessment_json,e.text AS request, j.state AS assessment_state
           FROM flow_studies s LEFT JOIN jobs j ON j.dataset_id=s.dataset_id AND j.id=s.job_id
           LEFT JOIN agent_events e ON e.dataset_id=j.dataset_id AND e.id=j.request_event_id
              AND e.kind='human' AND e.by_actor='person'
           WHERE s.dataset_id=? AND s.run_id=? ORDER BY s.id DESC""",
        (dataset, run_id),
    ):
        review = json.loads(row["assessment_json"])
        review["id"] = row["id"]
        review["facts"] = report_evidence.read(db, run, review)
        review["findings"] = development.review_findings(
            db, run, review["facts"], row["at"]
        )
        goal_ids = set(review["facts"]["goal_ids"])
        review["goals"] = (
            [
                g
                for g in development.goals(db, dataset, row["at"])
                if g["id"] in goal_ids
            ]
            if goal_ids
            else []
        )
        review["coverage"] = review["facts"]["coverage"]
        review["choices"] = [
            json.loads(r[0])
            for r in db.execute(
                "SELECT review_json FROM flow_study_choices WHERE study_id=? ORDER BY rowid",
                (row["id"],),
            )
        ]
        if row["job_id"] != run["job_id"]:
            review["request"] = row["request"]
            if row["assessment_state"]:
                review["interrupted"] = row["assessment_state"] in (
                    "failed",
                    "cancelled",
                )
        review["crops"] = _crops(review.pop("inspections", []))

        if report := review.get("report"):
            reference = baseline(db, run, report.get("baseline_run_id"))
            if reference and reference["id"] == _tuning_start(db, dataset, row["id"]):
                reference["before_tuning"] = True
            review["baseline"] = reference and {**reference, "source": "report"}
        elif row["job_id"] == run["job_id"]:
            review["baseline"] = prior
            review["answer"] = answer.get("message")
        reviews.append({"at": row["at"], **review})
    for n, review in enumerate(reversed(reviews), 1):
        review["edition"] = n
    return {
        "scope": applicability.evidence(db, run, plan, reviews),

        "unassessed": report_evidence._observations(db, run, {}, plan)
        if not reviews
        else None,
        "requests": plan_requests(db, dataset, record["draft_write_id"])
        if record
        else [],
        "run": run_id,
        "number": record["number"] if record else None,
        "plan_revision": record["instruction_revision"] if record else None,
        "same_plan": studies.same_plan(db, dataset, run) if plan else None,
        "goal": plan.get("goal") or plan.get("text"),
        "request": job["request"] if job else None,
        "interrupted": bool(job and job["state"] in ("failed", "cancelled")),
        "outputs": plan.get("output_goals") or [],
        "output_roles": output_roles.describe(flow or {}, plan),
        "labels": [d["name"] for d in plan.get("label_definitions") or []],
        "descriptions": {
            d["name"]: d["description"]
            for d in plan.get("label_definitions") or []
            if d.get("description")
        },
        "answer": answer.get("message"),
        "image": answer.get("image"),
        "output": answer.get("output"),
        "baseline": prior if not reviews else None,
        "reviews": reviews,
        "findings": [
            n for n in development.findings(db, dataset) if n["run"] == run_id
        ],
    }
