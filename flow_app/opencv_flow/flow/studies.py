"""Parameter studies link observations, trials, chosen values and a checked run.

The execution and its variants already have immutable storage. Here we record the
judgment on those observations, separately from a plan, a preview or a release.
"""

import json
from typing import Annotated, Literal

from agent_app.actors import is_agent
from agent_app.db import encoded, now
from agent_app.errors import Model, invalid
from agent_app.instructions import Applicability
from pydantic import Field, StringConstraints

from . import adjust, check, goals, plan_conditions, records, store

Words = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=800)
]
Number = Annotated[float, Field(strict=True, allow_inf_nan=False)]
Caption = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)
]

class ComparisonArea(Model):
    label: Caption = Field(
        description="Short name of the feature or position, without a number."
    )
    goal: Caption = Field(description="Desired appearance in this area.")
    box: list[Annotated[int, Field(strict=True, ge=0)]] = Field(
        min_length=4,
        max_length=4,
        description="Tight crop [left, top, width, height] in saved output pixels. Include context around the change.",
    )
    captions: list[Caption] = Field(
        min_length=2,
        max_length=3,
        description="Visible result for each value in order. Repeat goal verbatim when met. Use identical wording for identical crops.",
    )

class PictureComparison(Model):
    image_id: Words
    output: Words
    values: list[Number] = Field(
        min_length=2,
        max_length=3,
        description="Representative tested values, increasing, including the chosen value if any.",
    )
    regions: list[ComparisonArea] = Field(min_length=1, max_length=2)
    summary: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
    ] = Field(
        description="Why these visible differences matter to this choice, including any trade-off. Use ① and ② in region order."
    )

class Choice(Model):
    trial_id: Words
    criterion: Words
    question: str = Field(
        "",
        max_length=120,
        description="Short user-facing question. Repeat it for parameters investigating the same issue.",
    )
    concern: str = Field(
        "",
        max_length=400,
        description="Unresolved defect or trade-off specific to this choice, if any.",
    )
    good: list[Number] = Field(
        default_factory=list,
        max_length=32,
        description="Only values actually tried and judged suitable, not an interpolated interval.",
    )
    chosen: Number | None = Field(
        default=None,
        description="The tested value in the assessed run. Omit for unresolved trials.",
    )
    reason: Words
    comparisons: list[PictureComparison] = Field(
        default_factory=list,
        max_length=4,
        description="For visual decisions, show the decisive part of each inspected saved image output, once per image and output.",
    )

Purpose = Literal["target", "observe", "preserve"]

class ReportRegion(Model):
    purpose: Purpose | None = Field(
        None,
        exclude_if=lambda value: value is None,
        description="Role in the request: target to improve, observe under the same settings, or preserve an existing result.",
    )
    label: Caption = Field(description="Short name of this feature, without a number.")
    box: list[Annotated[int, Field(strict=True, ge=0)]] = Field(
        min_length=4,
        max_length=4,
        description="Exact saved_box from flow_look on this final PNG and image.",
    )
    observation: Caption = Field(
        description="What is visible here, including any remaining problem."
    )

class OutputCheck(Model):
    output: Words
    purpose: Purpose | None = Field(
        None,
        exclude_if=lambda value: value is None,
        description="Role of the output in this request, independent of whether it passed.",
    )
    state: Literal["met", "issue", "unchecked"]
    observation: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)
    ] = Field(
        description="What was observed or still needs checking, relative to the requested output."
    )
    image_id: Words | None = Field(
        None, description="Representative saved input, if any."
    )
    regions: list[ReportRegion] = Field(
        default_factory=list,
        max_length=4,
        exclude_if=lambda regions: not regions,
        description="The few decisive crops actually inspected on this final output, primary request first.",
    )

class Registration(Model):
    images: list[Words] = Field(min_length=1)
    reason: Words = Field(
        description="What was registered and why, including which failure or false match motivated an addition."
    )

class Investigation(Model):
    question: Words = Field(
        description="One question about a requirement, not a list of operations."
    )
    outputs: list[Words] = Field(min_length=1, max_length=128)
    run_ids: list[Words] = Field(
        default_factory=list,
        max_length=64,
        description="Ordinary runs actually used as evidence. Include the assessed run for a supported conclusion.",
    )
    trial_ids: list[Words] = Field(
        default_factory=list,
        max_length=64,
        description="Related method or parameter comparisons, including abandoned attempts.",
    )
    decision: Literal["supported", "unresolved", "rejected"] = Field(
        description="Your interpretation of this question only. Rejected means a discarded approach."
    )
    reason: Words = Field(
        description="Why, what failed, or what remains uncertain. The system supplies counts."
    )

class Report(Model):
    maintenance: Words | None = Field(
        None,
        description="What an operator must prepare, update or recheck when inputs change. Say explicitly if none.",
    )
    investigations: list[Investigation] = Field(
        default_factory=list,
        max_length=32,
        exclude_if=lambda value: not value,
        description="Group related evidence by the question it answers. A run can answer several questions.",
    )
    registration_steps: list[Registration] | None = Field(
        None,
        max_length=128,
        description="Initial registration followed by additions in order. Cover exactly registration_images, without guessing.",
    )
    applicability: Applicability | None = None
    registration_images: list[Words] | None = Field(
        None,
        description="IDs used to register templates, dictionaries or examples. [] if none, omit if unknown.",
    )
    tuning_images: list[Words] | None = Field(
        None,
        description="IDs used to select or adjust the method and parameters. [] if none.",
    )
    evaluation_images: list[Words] | None = Field(
        None,
        description="Only independently checked image IDs withheld throughout development. [] when none.",
    )
    summary: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)
    ] = Field(
        description="Lead with what the user can do now and any material limitation. No development log."
    )
    next_check: str = Field(
        "",
        max_length=240,
        description="One next verification that would resolve the main uncertainty, if any.",
    )
    baseline_run_id: Words | None = Field(
        None,
        description="Earlier ordinary run on the same inputs actually used for the comparison.",
    )
    checks: list[OutputCheck] = Field(default_factory=list, max_length=128)

class Assessment(Model):
    dataset_id: Words
    run_id: Words
    choices: list[Choice] = Field(default_factory=list, max_length=64)
    status: Literal["hold", "reject", "verified"]
    report: Report | None = Field(
        None,
        description="Report in the user's language for this execution, including partial work.",
    )
    evidence: Words
    remaining: str = Field("", max_length=1000)
    checked_outputs: list[Words] = Field(default_factory=list, max_length=128)
    no_tuning: str = Field(
        "",
        max_length=500,
        description="Explain why this task has no meaningful parameter to tune, if applicable.",
    )

def _lineage(db, dataset, write):
    """Follow actual parents only, including a worker flow copied into a person's draft."""
    seen = {}
    while write and write not in seen:
        row = store.write_row(db, dataset, write)
        if not row:
            break
        seen[write] = row
        write = row["from_write_id"]
        if not write and row["from_revision"]:
            parent = store.version_row(db, dataset, row["from_revision"])
            write = parent["write_id"] if parent else None
    return seen

def _target(flow, at):
    if at.startswith("input:"):
        spec = flow.get("inputs", {}).get(at[6:])
        return (
            {"spec": {k: v for k, v in spec.items() if k != "value"}} if spec else None
        )
    step = adjust.step_at(flow.get("steps"), at)
    if not step:
        return None
    target = {k: step.get(k) for k in ("call", "code", "inputs", "outputs")}
    if step.get("code"):
        from .functions import bundle

        files = flow.get("files") or {}
        if isinstance(files, dict) and all(isinstance(v, str) for v in files.values()):
            linked = bundle(files, step["code"])
            if linked:
                target["implementation"] = linked[0]
    return target

def _consistent(parents, program, source, at):
    """Do not reuse evidence across a removed/replaced step, even if its id is reused."""
    target = None
    for key in parents:
        step = _target(program(key), at)
        if not step or (target is not None and step != target):
            return False
        if key == source:
            return True
        target = step
    return False

def _value(flow, at, arg):
    try:
        return adjust.bind(flow, at, arg).written
    except (ValueError, KeyError, IndexError, TypeError):
        return None

def _whole(db, dataset, run):
    if not run or run["state"] != "done" or run["failed"] or run["trial_id"]:
        return False
    images = set(goals.image_ids(db, dataset))
    actual = {
        r[0]
        for r in db.execute(
            "SELECT image_id FROM flow_results WHERE run_id=? AND refusal IS NULL",
            (run["id"],),
        )
    }
    return bool(images) and actual == images and len(images) == run["images"]

def same_plan(db, dataset, run):
    old = records.plan_for_run(db, run) or {}
    current = plan_conditions.plan_now(db, dataset) or {}
    return all(
        (old.get(k) or None) == (current.get(k) or None)
        for k in (
            "goal",
            "applicability",
            "output_goals",
            "label_definitions",
            "acceptance",
            "leave_out",
            "text",
            "references",
        )
    )

def _choice(db, dataset, choice, flow, parents, run):
    rows = store.trials(db, dataset, kind="range", ids=[choice.trial_id])
    if not rows:
        raise invalid("Unknown range trial")
    trial = rows[0]
    at, arg = trial["at"], trial["arg"]
    if not (
        trial["answer"]
        and trial["tried_by"] == run["started_by"]
        and trial["tried_at"] <= run["started_at"]
        and _consistent(
            parents,
            lambda k: json.loads(parents[k]["flow_json"]),
            trial["write_id"],
            at,
        )
    ):
        raise invalid("This trial is for a different flow or function")
    successful = {
        v["change"].get("value"): v
        for v in trial["variants"]
        if v["run"]
        and v["run"]["started_by"] == run["started_by"]
        and v["run"]["state"] == "done"
        and not v["run"]["failed"]
        and v["run"]["images"]
    }
    if not set(choice.good) <= successful.keys():
        raise invalid("A suitable value must have a successful measured trial")

    if db.one(
        """SELECT 1 FROM flow_trial_variants v JOIN flow_runs r ON r.id=v.run_id
            WHERE v.trial_id=? AND r.started_by=? AND (r.finished_at IS NULL OR r.finished_at>?)""",
        (trial["id"], run["started_by"], run["started_at"]),
    ):
        raise invalid("Rerun the flow after comparing the values")
    if choice.chosen is None:
        return None
    if (
        len(successful) < 2
        or choice.chosen not in choice.good
        or _value(flow, at, arg) != choice.chosen
    ):
        raise invalid(
            "Choose a compared, suitable value actually used in the assessed run"
        )
    for held in (trial.get("answer") or {}).get("held") or []:
        if _value(flow, held["at"], held["arg"]) != held["value"]:
            raise invalid("Parameters held during the trial changed")
    return successful[choice.chosen]["number"]

def picture_delivered(db, actor, args):
    """Called only for a successfully produced MCP saved-picture response."""
    detail = {"item": args.saved_item, "box": args.saved_box, "channel": args.channel}
    with db.transaction():
        db.execute(
            """INSERT OR IGNORE INTO flow_inspections(run_id,image_id,actor,output,detail_json,at)
            SELECT r.id,s.image_id,?,?,?,? FROM flow_runs r JOIN flow_results s ON r.id=s.run_id
            WHERE r.id=? AND r.dataset_id=? AND s.image_id=? AND s.refusal IS NULL""",
            (
                actor,
                args.saved_output,
                encoded(detail),
                now(),
                args.saved_run,
                args.dataset_id,
                args.image_id,
            ),
        )

def _inspections(db, run):
    return [
        {
            "output": r["output"],
            "image_id": r["image_id"],
            "name": r["name"],
            **json.loads(r["detail_json"]),
        }
        for r in db.execute(
            """SELECT f.*, i.name FROM flow_inspections f JOIN images i ON i.id=f.image_id
          WHERE f.run_id=? AND f.actor=? ORDER BY f.at""",
            (run["id"], run["started_by"]),
        )
    ]

def record(db, actor, job, body):
    """A review never edits parameters or approves a flow."""
    from . import report_evidence

    dataset = body.dataset_id
    with db.transaction():
        run = db.one(
            "SELECT * FROM flow_runs WHERE dataset_id=? AND id=? AND trial_id IS NULL",
            (dataset, body.run_id),
        )
        if (
            not is_agent(actor)
            or not run
            or run["started_by"] != actor
            or run["state"] != "done"
        ):
            raise invalid("Assess your own completed non-trial run")
        draft = store.draft_row(db, dataset, actor.removeprefix("agent:"))
        if not draft or run["write_id"] != draft["write_id"]:
            raise invalid("Use the current worker draft's run")
        parents = _lineage(db, dataset, run["write_id"])
        flow = json.loads(draft["flow_json"])
        names = set(flow.get("results") or {"result": flow.get("result")})
        if set(body.checked_outputs) - names:
            raise invalid("Review only actual outputs")
        delivered = _inspections(db, run)
        if report := body.report:
            from .applicability import coverage
            from .reports import validate

            coverage(db, run, report.model_dump(), validate=True)

            validate(
                db, run, report, names, body.checked_outputs, body.status, delivered
            )
            report_evidence.validate(db, run, body, names, parents)
        variants = {
            c.trial_id: _choice(db, dataset, c, flow, parents, run)
            for c in body.choices
        }
        if len(variants) != len(body.choices):
            raise invalid("Review each trial once")
        if body.status == "verified":
            plan = records.plan_for_run(db, run) or {}
            if (
                plan.get("applicability")
                or report_evidence.custom_steps(flow)
                or (body.report and body.report.registration_images)
            ) and (
                not body.report
                or not body.report.applicability
                or not body.report.maintenance
                or body.report.evaluation_images is None
                or body.report.registration_images is None
                or body.report.tuning_images is None
            ):
                raise invalid(
                    "Describe the method and its limits in report.applicability, the operator's work in report.maintenance (state if none), and list registration_images, tuning_images and evaluation_images ([] if none)"
                )
            if not _whole(db, dataset, run) or not same_plan(db, dataset, run):
                raise invalid("Verify the current plan on all current images")
            if db.one(
                "SELECT 1 FROM flow_trials WHERE dataset_id=? AND kind='range' AND tried_by=? AND write_id=? AND tried_at>? AND answer_json IS NOT NULL",
                (dataset, actor, run["write_id"], run["started_at"]),
            ):
                raise invalid(
                    "Rerun the current draft after the most recent comparisons"
                )
            if body.no_tuning.strip() and body.choices:
                raise invalid("Do not mark a tuning study as inapplicable")
            if not body.choices and not body.no_tuning.strip():
                raise invalid(
                    "Give evidence for parameter choices or explain why no tuning applies"
                )
            if (
                None in variants.values()
                or any(c.concern.strip() for c in body.choices)
                or body.remaining.strip()
                or not body.checked_outputs
            ):
                raise invalid("Unresolved choices or unchecked results require hold")
            if not (plan.get("goal") or "").strip() or not run["record_id"]:
                raise invalid(
                    "Define the objective and record its requested outputs before verification"
                )
            required = {p["name"] for p in plan.get("output_goals") or []}
            if body.report and (
                missing_checks := required - {c.output for c in body.report.checks}
            ):
                raise invalid(
                    "Describe the result for each requested output",
                    missing=sorted(missing_checks),
                )
            visual = {
                p["name"]
                for p in plan.get("output_goals") or []
                if p["kind"] == "image"
            }
            if missing := visual - {i["output"] for i in delivered}:
                raise invalid(
                    "Inspect representative images for each final picture with flow_look saved_run and saved_output",
                    missing=sorted(missing),
                )
            labels = {p["name"] for p in plan.get("label_definitions") or []}
            if (
                not required <= set(body.checked_outputs)
                or not labels <= {s.partition("[")[0] for s in body.checked_outputs}
                or not (required or labels)
                and not names <= set(body.checked_outputs)
            ):
                raise invalid("Check every requested output")
            review = db.one(
                "SELECT g.review_json FROM flow_goals g JOIN flow_goal_runs r ON r.goal_id=g.id WHERE r.run_id=?",
                (run["id"],),
            )
            verdict = json.loads(review[0]) if review and review[0] else {}
            if review and (
                verdict.get("decision") != "adopt" or verdict.get("run_id") != run["id"]
            ):
                raise invalid(
                    "An open or rejected intermediate hypothesis cannot establish final quality"
                )
            if plan_conditions.departures(flow):
                raise invalid(
                    "Report departures from the plan explicitly and keep the assessment open"
                )
        meta = body.model_dump(exclude={"dataset_id", "run_id", "choices"})
        if body.report:
            meta["report"] = {
                k: v
                for k, v in meta["report"].items()
                if v is not None or k == "baseline_run_id"
            }
        else:
            meta.pop("report")
        meta["inspections"] = delivered
        db.execute(
            "INSERT INTO flow_studies(dataset_id,run_id,actor,job_id,at,assessment_json) VALUES(?,?,?,?,?,?)",
            (dataset, body.run_id, actor, job, now(), encoded(meta)),
        )
        key = db.one("SELECT last_insert_rowid()")[0]
        for c in body.choices:
            review = c.model_dump(exclude={"comparisons"})
            for optional in ("question", "concern"):
                if not review[optional].strip():
                    del review[optional]
            db.execute(
                "INSERT INTO flow_study_choices(study_id,trial_id,variant,review_json) VALUES(?,?,?,?)",
                (key, c.trial_id, variants[c.trial_id], encoded(review)),
            )
            if c.comparisons:
                from . import study_review

                study_review.record_comparisons(
                    db, dataset, key, c.trial_id, c.comparisons
                )
        facts = report_evidence.freeze(db, run, key, meta, flow, parents)
        return {
            "study": key,
            "run_id": body.run_id,
            "status": body.status,
            "facts": report_evidence.brief(facts),
        }

def _numbers(flow):
    def rows(at, args, split=False):
        for name, v in args.items():
            if adjust.number(v):
                yield at, name, v
            elif isinstance(v, list) and v and all(map(adjust.number, v)):
                if not split and len(set(v)) == 1:
                    yield at, name, v[0]
                else:
                    for i, n in enumerate(v):
                        yield at, f"{name}.{i}", n

    def walk(steps):
        for step in steps:
            if not isinstance(step, dict):
                continue
            refs = check.step_refs(step)
            if refs and isinstance(refs[0], str) and isinstance(step.get("args"), dict):
                yield from rows(refs[0], step["args"])
            yield from walk(step.get("steps") or [])

    yield from walk(flow.get("steps") or [])
    for name, spec in adjust.constants(flow).items():
        yield from rows("input:" + name, {"value": spec["value"]}, True)

def summary(db, dataset, write):
    from .report_evidence import brief

    parents = _lineage(db, dataset, write)
    if not parents:
        return {
            "write": write,
            "history": [],
            "parameters": [],
            "ranges": [],
            "phase": "draft",
        }
    current = json.loads(parents[write]["flow_json"])
    flows = {write: current}

    def program(key):
        if key not in flows:
            flows[key] = json.loads(parents[key]["flow_json"])
        return flows[key]

    runs = [
        r
        for r in db.execute(
            "SELECT * FROM flow_runs WHERE dataset_id=? AND trial_id IS NULL ORDER BY started_at DESC",
            (dataset,),
        )
        if r["write_id"] in parents
    ]
    latest = next((r for r in runs if r["write_id"] == write), None)
    run_ids = {r["id"]: r for r in runs}
    history = []
    choices = {}
    for r in db.execute(
        """SELECT s.*, e.facts_json FROM flow_studies s
        LEFT JOIN flow_report_evidence e ON e.study_id=s.id
        WHERE s.dataset_id=? ORDER BY s.id DESC""",
        (dataset,),
    ):
        run = run_ids.get(r["run_id"])
        if not run:
            continue
        reviewed = [
            json.loads(c[0])
            for c in db.execute(
                "SELECT review_json FROM flow_study_choices WHERE study_id=?",
                (r["id"],),
            )
        ]
        by_trial = {c["trial_id"]: c for c in reviewed}
        for note in db.execute(
            "SELECT * FROM flow_study_comparisons WHERE study_id=? ORDER BY rowid",
            (r["id"],),
        ):
            picture = json.loads(note["comparison_json"])
            picture.pop("hashes")
            where = "supplements" if note["supplement"] else "comparisons"
            by_trial[note["trial_id"]].setdefault(where, []).append(picture)
        history.append(
            {
                "id": r["id"],
                "at": r["at"],
                "run": run["id"],
                "write": run["write_id"],
                "choices": reviewed,
                "facts": brief(json.loads(r["facts_json"]))
                if r["facts_json"]
                else None,
                **json.loads(r["assessment_json"]),
            }
        )
        for c in reviewed:
            choices.setdefault(c["trial_id"], (run["write_id"], c))
    grounds = {}
    for row in db.execute(
        """SELECT g.trial_id,v.change_json,c.run_id FROM flow_change_grounds g
          JOIN flow_changes c ON c.id=g.change_id
          JOIN flow_trial_variants v ON v.trial_id=g.trial_id AND v.number=g.variant
          WHERE c.dataset_id=? AND c.changed_by LIKE 'agent:%'""",
        (dataset,),
    ):
        run = run_ids.get(row["run_id"])
        if run and run["state"] == "done" and not run["failed"]:
            grounds[row["trial_id"]] = (
                run["write_id"],
                json.loads(row["change_json"]).get("value"),
            )
    links = {}
    ranges = []
    newest_trial = None
    attempts = {}

    manual = {
        (r["trial_id"], r["value"])
        for r in db.execute(
            """SELECT v.trial_id, json_extract(v.change_json, '$.value') AS value
               FROM flow_trial_variants v JOIN flow_runs r ON r.id=v.run_id
               WHERE r.dataset_id=? AND r.started_by NOT LIKE 'agent:%'""",
            (dataset,),
        )
    }
    for t in db.execute(
        "SELECT id,at,arg,write_id,tried_by,tried_at,answer_json FROM flow_trials WHERE dataset_id=? AND kind='range' AND answer_json IS NOT NULL ORDER BY tried_at DESC",
        (dataset,),
    ):
        source = t["write_id"]
        if source not in parents or not is_agent(t["tried_by"]):
            continue
        at, arg = t["at"], t["arg"]
        if not at or not arg or not _consistent(parents, program, source, at):
            continue
        ranges.append(t["id"])

        measured = json.loads(t["answer_json"]) or {}
        entries = measured.get("probes") or measured.get("values") or []
        attempts.setdefault((at, arg), []).append(
            {
                "trial_id": t["id"],
                "tried_at": t["tried_at"],
                "write": source,
                "baseline": measured.get("now"),
                "images": measured.get("images"),
                "tested": [
                    v["value"]
                    for v in entries
                    if not v.get("refused")
                    and (t["id"], v["value"]) not in manual
                    and ("ok" not in v or v["ok"] or v.get("failed"))
                ],
                **({"held": measured["held"]} if measured.get("held") else {}),
                **(
                    {"identical_outputs": measured["identical_outputs"]}
                    if measured.get("identical_outputs")
                    else {}
                ),
            }
        )
        newest_trial = newest_trial or t["tried_at"]
        key, choice = choices.get(t["id"], (None, None))
        chosen = choice["chosen"] if choice else None
        if not choice:
            key, chosen = grounds.get(t["id"], (None, None))
        if (
            chosen is not None
            and key in parents
            and _value(program(key), at, arg) == chosen
        ):
            links.setdefault((at, arg), []).append(
                {
                    "trial": t["id"],
                    "value": chosen,
                    "write": key,
                    "reason": choice["reason"] if choice else parents[key]["reason"],
                    "good": choice["good"] if choice else [],
                }
            )
    parameters = []
    for at, arg, value in _numbers(current):
        item = {"at": at, "arg": arg, "value": value}
        original = None
        target = _target(current, at)
        for key, row in parents.items():
            if _target(program(key), at) != target:
                break
            number = _value(program(key), at, arg)
            if number is None:
                break
            original = key
            if is_agent(row["written_by"]):
                item["initial"] = number
                for link in links.get((at, arg), []):
                    if link["write"] == key and "adjusted" not in item:
                        item["adjusted"] = link

        if "adjusted" in item and original:
            item["initial"] = _value(program(original), at, arg)
            item["baseline"] = not is_agent(parents[original]["written_by"])
        if (at, arg) in attempts:
            item["trials"] = attempts[(at, arg)]
        parameters.append(item)
    final = next((s for s in history if latest and s["run"] == latest["id"]), None)
    new_trials = bool(latest and newest_trial and newest_trial > latest["started_at"])
    complete = _whole(db, dataset, latest)
    matches = bool(latest and same_plan(db, dataset, latest))
    if final and (
        not matches
        or (newest_trial and newest_trial > final["at"])
        or (final["status"] == "verified" and (not complete or new_trials))
    ):
        final = None
    review = None
    if latest:
        goal = db.one(
            "SELECT g.review_json FROM flow_goals g JOIN flow_goal_runs r ON r.goal_id=g.id WHERE r.run_id=? ORDER BY g.id DESC LIMIT 1",
            (latest["id"],),
        )
        if goal and goal[0]:
            review = json.loads(goal[0])
    phase = "draft"
    if latest:
        phase = "initial" if complete else "partial"
        if ranges:
            phase = "tuned" if any("adjusted" in p for p in parameters) else "exploring"
        if final:
            phase = final["status"]
        elif new_trials:
            phase = "exploring"
        elif any(
            "adjusted" in p and p["adjusted"]["value"] != p["value"] for p in parameters
        ):
            phase = "manual"
        if not complete:
            phase = "partial"
        elif not matches:
            phase = "outdated"
    elif ranges:
        phase = "recheck"
    plan = plan_conditions.plan_now(db, dataset) or {}
    return {
        "write": write,
        "run": latest["id"] if latest else None,
        "phase": phase,
        "goal": plan.get("goal"),
        "outputs": plan.get("output_goals", []),
        "parameters": parameters,
        "ranges": ranges,
        "history": history,
        "review": review,
        "complete": complete,
        "same_plan": matches,
        "new_trials": new_trials,
        "current_assessment": final["id"] if final else None,
        "inspections": _inspections(db, latest) if latest else [],
        "findings": db.one(
            "SELECT COUNT(*) FROM flow_findings WHERE dataset_id=? AND run_id=?",
            (dataset, latest["id"]),
        )[0]
        if latest
        else 0,
    }

def turn_status(db, dataset, job):
    """Freeze a short, server-derived stage with this answer, even after later edits."""
    store.tables(db)
    row = db.one(
        """SELECT w.id FROM flow_draft_writes w
      WHERE w.dataset_id=? AND (w.job_id=? OR w.id IN (
          SELECT write_id FROM flow_runs WHERE dataset_id=? AND job_id=? AND trial_id IS NULL
          UNION SELECT r.write_id FROM flow_studies s JOIN flow_runs r ON r.id=s.run_id
          WHERE s.dataset_id=? AND s.job_id=?
          UNION SELECT write_id FROM flow_trials WHERE dataset_id=? AND job_id=? AND kind='range'))
      ORDER BY w.id DESC LIMIT 1""",
        (dataset, job) * 4,
    )
    if not row:
        return None
    study = summary(db, dataset, row["id"])
    status = {key: study.get(key) for key in ("phase", "write", "run", "findings")}

    report = db.one(
        """SELECT s.id, s.run_id AS run, json_extract(s.assessment_json,'$.status') AS status,
                  rec.number FROM flow_studies s
           JOIN flow_runs r ON r.id=s.run_id AND r.dataset_id=s.dataset_id
           LEFT JOIN runs rec ON rec.id=r.record_id AND rec.dataset_id=s.dataset_id
           WHERE s.dataset_id=? AND s.job_id=? AND r.write_id=?
           ORDER BY s.id DESC LIMIT 1""",
        (dataset, job, row["id"]),
    )
    if report:
        status["report"] = dict(report)
    return status
