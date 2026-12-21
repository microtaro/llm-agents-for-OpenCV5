"""Capabilities of a particular flow, evaluated from its current facts.

Reading someone else's draft, trying a subset and making a record for the
person are distinct. No sequence of steps is prescribed to the worker.
"""

import json
from dataclasses import dataclass

from agent_app.errors import ApiError, invalid, not_found

@dataclass(frozen=True)
class ProgramAction:
    name: str
    path: str | None
    worker_tool: str | None = None
    worker_path: str | None = None
    worker_kind: str | None = None
    method: str = "POST"

    def describe(self):
        return {
            "name": self.name,
            "method": self.method,
            "path": self.path,
            "worker_tool": self.worker_tool,
            "worker_path": self.worker_path,
            "worker_kind": self.worker_kind,
            "decision_tool": None,
        }

    def blocked(self, facts, *, record=True):
        if facts.problem:
            return facts.problem
        if self is PYTHON:
            return None
        if not facts.images:
            return Issue("images", invalid("No images"))
        if self is RUN:
            if not facts.own:
                return Issue(
                    "draft", not_found("Your draft of the flow (write one first)")
                )
            if record:
                return facts.before_record
        if self in (COMPARE, SWEEP, SURVEY) and not facts.numbers:
            return Issue("numbers", invalid("This flow has no numbers to vary"))
        if self is SURVEY and not facts.samples:
            return Issue(
                "samples",
                invalid(
                    "The plan has no sample with objects (its references): nothing to judge a value by"
                ),
            )
        if self is SECTIONS and not facts.sections:
            return Issue("sections", invalid("Choose a section to compare"))
        return None

    def require(self, facts, *, record=True):
        if issue := self.blocked(facts, record=record):
            raise issue.error

RUN = ProgramAction("run", "/runs", "flow_run", "/mine/runs", "write")
COMPARE = ProgramAction("compare", "/experiments")
SWEEP = ProgramAction("sweep", "/sweeps", "flow_sweep", "/mine/sweeps", "read")
SURVEY = ProgramAction("survey", "/surveys", "flow_survey", "/mine/surveys", "read")
SECTIONS = ProgramAction("sections", None, "flow_compare", "/mine/compares", "read")
PYTHON = ProgramAction("python", "/python.zip", method="GET")
PROGRAM = (RUN, COMPARE, SWEEP, SURVEY, SECTIONS, PYTHON)

@dataclass(frozen=True)
class Issue:
    reason: str
    error: ApiError

@dataclass(frozen=True)
class ProgramFacts:
    images: int
    numbers: bool
    sections: bool
    samples: bool
    own: bool
    problem: Issue | None
    before_record: Issue | None
    assembly: dict

    def describe(self, *, worker=False, write=None, revision=None):
        actions = {}
        blocked = {}
        for act in PROGRAM:
            endpoint = act.worker_path if worker else act.path
            if not endpoint:
                continue
            issue = act.blocked(self)
            if issue:
                blocked[act.name] = issue.reason
                if act is not RUN or act.blocked(self, record=False):
                    continue
            if act is PYTHON:
                if revision is not None:
                    endpoint += f"?revision={revision}"
                elif write is not None:
                    endpoint += f"?write={write}"
                else:
                    continue
            actions[act.name] = {"method": act.method, "path": endpoint}
            if worker:
                actions[act.name]["worker_tool"] = act.worker_tool
            if act is RUN:
                actions[act.name]["scope"] = "image_ids" if issue else "all_or_subset"
        return {
            "images": self.images,
            "actions": actions,
            "blocked": blocked,
            "assembly": self.assembly,
        }

def _has_number(steps):
    from . import sweep

    for step in steps:
        for arg in (step.get("args") or {}).values():
            if (
                sweep._number(arg)
                or isinstance(arg, list)
                and any(sweep._number(a) for a in arg)
            ):
                return True
        if _has_number(step.get("steps") or []):
            return True
    return False

def program(db, dataset, flow, *, report=None, worker=None, own=True, action=None):
    """Same evaluator for the links and the call. Skip facts the call cannot use."""
    from . import adjust, check, runner, survey

    count = db.one("SELECT count(*) n FROM task_images WHERE dataset_id=?", (dataset,))[
        "n"
    ]
    problem = None
    before_record = None
    numbers = samples = False
    unfilled = []
    if not flow:
        problem = Issue("flow", not_found("A flow (write one first)"))
    else:
        found = report if report is not None else check.check(flow)
        unfilled = found.get("unfilled") or []
        if not found["ok"]:
            problem = Issue(
                "check",
                invalid(
                    "The flow does not pass its check", problems=found["problems"][:20]
                ),
            )
        else:
            try:
                image = runner.image_input(flow)
                for name, spec in flow["inputs"].items():
                    if name != image and "value" not in spec:
                        raise invalid(f"inputs.{name}: missing fixed value")
            except ApiError as exc:
                problem = Issue("input", exc)
            numbers = _has_number(flow.get("steps") or []) or bool(
                adjust.constants(flow)
            )
            if action in (None, SURVEY) and numbers and count:
                samples = any(
                    s["objects"] or s["answers"]
                    for s in survey.plan_samples(db, dataset)[1]
                )
            if worker and own and action in (None, RUN):
                before_record = _record_issue(db, dataset, worker, flow, found)
    total = len((flow or {}).get("sections") or [])
    filled = max(total - len(unfilled), 0)
    state = (
        "missing"
        if not flow
        else ("building" if filled else "outline")
        if unfilled
        else "invalid"
        if problem
        else "ready"
    )
    return ProgramFacts(
        count,
        numbers,
        bool(flow and flow.get("sections")),
        samples,
        own,
        problem,
        before_record,
        {"state": state, "filled": filled, "total": total},
    )

def validate_images(db, dataset, ids):
    from . import runner

    if ids is None:
        return
    if not ids or len(set(ids)) != len(ids):
        raise invalid("Choose a nonempty set of distinct images")
    held = set(runner.dataset_images(db, dataset))
    if missing := [i for i in ids if i not in held]:
        raise invalid("Images not in the dataset", images=missing[:20])

def _record_issue(db, dataset_id, key, flow, found):
    from . import check, plan_conditions

    if not check.outlined(flow) or found["sections"]:
        return Issue(
            "sections",
            invalid(
                "Sum the flow up before a run on every image: the person reads it by its sections."
                " Each section says what it takes and gives (flow_edit op=outline, naming the"
                " steps each holds), and every step is in one.",
                problems=found["sections"][:20],
            ),
        )
    conditions = plan_conditions.conditions(plan_conditions.plan_now(db, dataset_id))
    if placed := plan_conditions.placement_problems(flow, conditions):
        return Issue(
            "conditions",
            invalid(
                "Place every condition of the plan before a run on every image: a section keeps"
                " it (sections[].keeps: its id), or it is a departure (departs: [{from: its id,"
                " instead: what the flow does, why}]); never call what the flow does by the"
                " plan's words when it departs from them.",
                problems=placed[:40],
                conditions=conditions,
            ),
        )
    if not departures_heard(db, dataset_id, key):
        return Issue(
            "departure",
            invalid(
                "A new departure from the plan is the person's to hear: tell them what the flow"
                " does instead and why, and ask (a question); run on every image after they answer."
            ),
        )

    return None

def departures_heard(db, dataset_id, key):

    from . import plan_conditions, store

    since, departed = None, set()
    for r in store.tables(db).execute(
        "SELECT flow_json, written_at FROM flow_draft_writes WHERE dataset_id=? AND draft=?"
        " ORDER BY id",
        (dataset_id, key),
    ):
        now = {
            (d.get("from"), d.get("instead"))
            for d in plan_conditions.departures(json.loads(r["flow_json"]))
        }
        if now - departed:
            since = r["written_at"]
        departed = now
    if since is None:
        return True
    if not departed:
        return True
    return bool(
        db.execute(
            "SELECT 1 FROM agent_events WHERE dataset_id=? AND agent=? AND kind='human'"
            " AND created_at>? LIMIT 1",
            (dataset_id, key, since),
        )
    )
