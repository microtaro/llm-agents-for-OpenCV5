"""What can be done to a flow or a saved run.

Execution, image coverage, draft identity and the person's decision are independent.
Read them from their owners. The browser gets links for the allowed operations, never
a capability token. A write resolves and checks the same facts again in its transaction.
"""

from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import quote

from agent_app.errors import ApiError, Model, invalid, not_found
from pydantic import Field

from .program_actions import PROGRAM, PYTHON

@dataclass(frozen=True)
class RunFacts:
    run: str
    revision: int | None
    write: int | None
    draft: str | None
    in_use: int | None
    person_draft: bool
    trial: bool
    changed_values: bool
    execution: str
    coverage: str
    count: int
    total: int
    pending: str | None
    alternative: bool = False

    @property
    def selected(self):
        return (
            not self.trial
            and self.revision is not None
            and self.revision == self.in_use
        )

    @property
    def current(self):
        return self.revision is not None or self.draft is not None

    def ready(self):
        if self.execution != "done":
            return "execution"
        if self.coverage != "all":
            return "images"
        if not self.current:
            return "superseded"
        return None

    def select(self):
        if self.trial:
            return "trial"
        return self.ready() or ("selected" if self.selected else None)

    def keep(self):
        if not self.trial or not self.changed_values:
            return "no_values"
        if self.revision and self.person_draft:
            return "draft"
        return self.ready()

    def compare_all(self):
        if not self.alternative:
            return "no_variant"
        if not self.total or self.coverage == "all":
            return "no_more_images"
        return "execution" if self.execution != "done" else None

    def fork(self):
        return "draft" if self.person_draft else None

    def describe(self):
        return {
            "execution": self.execution,
            "coverage": self.coverage,
            "processed": self.count,
            "total": self.total,
            "current": self.current,
            "draft": self.draft,
            "selected": self.selected,
            "pending_selection": self.pending,
            "in_use": self.in_use,
            "trial": self.trial,
            "changed_values": self.changed_values,
            "actions": {
                act.name: act.bound(self.run)
                for act in OUTCOME
                if not act.blocked(self)
            },
        }

def facts(db, row, *, moved=None):
    """Count exact identities, even when one image was replaced by one other image.
    Only the source of this run may be changed. Versions have no live draft target.
    """
    from . import store

    dataset = row["dataset_id"]
    run = row["id"]
    counts = db.one(
        """SELECT count(*) n, count(d.image_id) present, count(r.refusal) refused,
        (SELECT count(*) FROM task_images WHERE dataset_id=?) total
        FROM flow_results r LEFT JOIN task_images d ON d.dataset_id=? AND d.image_id=r.image_id
        WHERE r.run_id=?""",
        (dataset, dataset, run),
    )
    n, total = counts["n"], counts["total"]
    coverage = (
        "all"
        if total and n == total == counts["present"] == row["images"]
        else ("partial" if n == counts["present"] and n < total else "different")
    )
    drafts = db.execute(
        "SELECT draft, write_id FROM flow_drafts WHERE dataset_id=?", (dataset,)
    )
    owner = next((d["draft"] for d in drafts if d["write_id"] == row["write_id"]), None)
    pending = db.one(
        """SELECT id FROM proposals
        WHERE dataset_id=? AND state IN ('open','applying') AND tool=?
        AND json_extract(args_json,'$.run_id')=?
        ORDER BY created_at LIMIT 1""",
        (dataset, SELECT.decision_tool, run),
    )
    return RunFacts(
        pending=pending["id"] if pending else None,
        run=run,
        revision=row["revision"],
        write=row["write_id"],
        draft=None if row["revision"] else owner,
        person_draft=any(d["draft"] == store.PERSON_DRAFT for d in drafts),
        in_use=store.in_use(db, dataset),
        trial=row["trial_id"] is not None,
        changed_values=bool(moved),
        alternative=bool(
            row["trial_id"]
            and row["variant"]
            and db.one(
                """SELECT 1 FROM flow_trials t JOIN flow_trial_variants v ON v.trial_id=t.id
                WHERE t.dataset_id=? AND t.kind='way' AND t.answer_json IS NOT NULL
                AND t.id=? AND v.run_id=? AND v.number=?""",
                (dataset, row["trial_id"], run, row["variant"]),
            )
        ),
        execution="failed" if row["failed"] or counts["refused"] else row["state"],
        coverage=coverage,
        count=n,
        total=total,
    )

def run_row(db, dataset, run):
    row = db.one("SELECT * FROM flow_runs WHERE dataset_id=? AND id=?", (dataset, run))
    if row is None:
        raise not_found("Flow run")
    return row

def person_only(request):
    if request.headers.get("x-annotation-agent") is not None:
        raise ApiError(403, "agent_tool", "Only a person may perform this operation")

@dataclass(frozen=True)
class Action:
    name: str
    method: str
    path: str
    rule: Callable[[RunFacts], str | None] | None = None
    decision_tool: str | None = None
    worker_tool: str | None = None

    def blocked(self, f):
        if f.execution == "running":
            return "execution"
        return self.rule(f) if self.rule else None

    def require(self, f):
        reason = self.blocked(f)
        if not reason:
            return
        if reason in ("draft", "superseded"):
            raise ApiError(
                409,
                "draft_conflict",
                "作業中の下書きがあります。"
                if reason == "draft"
                else "下書きが変わりました。最新の内容で再度お試しください。",
            )
        if reason == "selected":
            raise ApiError(409, "selection_conflict", "既にこの版を使っています。")
        raise invalid(
            {
                "trial": "試した値を下書きに反映し、全件で実行してください。",
                "no_variant": "工程の変更後の実験を選んでください。",
                "no_more_images": "追加で比較できる画像がありません。",
                "no_values": "変更した値のある実験を選んでください。",
                "execution": "全件の実行が完了したフローを選んでください。",
                "images": "現在の画像すべてで実行してください。",
            }[reason],
            reason=reason,
        )

    def describe(self):
        return {
            "name": self.name,
            "method": self.method,
            "path": self.path,
            "decision_tool": self.decision_tool,
            "worker_tool": self.worker_tool,
        }

    def bound(self, run):
        return self.describe() | {"path": self.path.format(run_id=quote(run, safe=""))}

SELECT = Action(
    "select",
    "POST",
    "/outcomes/{run_id}/select",
    RunFacts.select,
    decision_tool="flow_select",
)
KEEP = Action("keep", "POST", "/kept", RunFacts.keep)
FORK = Action("fork", "POST", "/outcomes/{run_id}/draft", RunFacts.fork)
REPEAT = Action("repeat", "POST", "/outcomes/{run_id}/new-images")
EXPORT = Action(PYTHON.name, PYTHON.method, PYTHON.path + "?run={run_id}")
RESULTS = Action("results", "GET", "/outcomes/{run_id}/results.zip")
READ = Action("read", "GET", "/outcomes/{run_id}", worker_tool="read")
INSPECT = Action(
    "inspect", "GET", "/outcomes/{run_id}/reading", worker_tool="flow_look"
)
REPLAY = Action(
    "replay", "POST", "/outcomes/{run_id}/replay", worker_tool="flow_replay"
)
COMPARE_ALL = Action(
    "compare_all", "POST", "/outcomes/{run_id}/compare-all", RunFacts.compare_all
)
OUTCOME = (
    READ,
    INSPECT,
    REPLAY,
    SELECT,
    KEEP,
    FORK,
    REPEAT,
    EXPORT,
    RESULTS,
    COMPARE_ALL,
)
ACTIONS = {"flow": PROGRAM, "outcome": OUTCOME}

class ReplayPlane(Model):
    ref: str = Field(min_length=1, max_length=512)
    index: int = Field(ge=0)
    key: str = Field(pattern="^[0-9a-f]{64}$")

class ReplayIn(Model):
    image_id: str = Field(min_length=1, max_length=200)
    plane: ReplayPlane | None = None

class ReplayTool(ReplayIn):
    dataset_id: str
    run_id: str = Field(min_length=1, max_length=100)

class SelectIn(Model):
    in_use: int | None = Field(
        ge=1,
        description="Current in_use from this outcome's availability, null if none. A changed selection cancels this decision.",
    )

class SelectTool(SelectIn):
    dataset_id: str
    run_id: str = Field(
        min_length=1,
        max_length=100,
        description="The exact completed ordinary flow run (frun-…), not a gallery record or a trial.",
    )

def selection_facts(db, dataset, args):
    """Bind a pending decision to an exact program, plan and existing selection."""
    from agent_app import drafts, instructions

    from . import store

    store.tables(db)
    row = run_row(db, dataset, args["run_id"])
    f = facts(db, row)
    if args["in_use"] != f.in_use:
        raise ApiError(
            409,
            "selection_conflict",
            "使用中の版が変わりました。開き直してください。",
            {"withdrawal": {"kind": "flow_selection"}},
        )
    try:
        SELECT.require(f)
    except ApiError as exc:

        exc.details["withdrawal"] = {
            "kind": {
                "images": "flow_images",
                "superseded": "flow_draft",
                "selected": "flow_selection",
            }.get(SELECT.blocked(f), "flow_changed")
        }
        raise
    latest = instructions.latest_row(db, dataset)
    preview = {
        "run_id": f.run,
        "revision": f.revision,
        "write": f.write,
        "images": f.total,
        "previous": f.in_use,
        "draft": f.draft,
    }
    premise = preview | {
        "plan_write": drafts.draft_write_id(db, dataset),
        "plan_revision": latest["revision"] if latest else None,
    }
    return preview, premise

def selection_changed(_db, _dataset, _args, before, after):
    return {
        "kind": "flow_plan"
        if any(before[k] != after[k] for k in ("plan_write", "plan_revision"))
        else "flow_changed"
    }

def confirm_selection(db, dataset, f, by):
    """Recheck inside the write lock. Another press or draft edit may race approval."""
    import json

    from agent_app import actors, decisions

    from . import store

    if actors.is_agent(by.who):
        raise ApiError(403, "agent_tool", "Only a person may choose the version in use")
    SELECT.require(f)
    if f.pending and by.proposal_id != f.pending:
        raise ApiError(
            409,
            "selection_conflict",
            "この実行の確認が届きました。内容を確認してから決めてください。",
        )
    if by.proposal_id:
        box = db.one(
            "SELECT tool,premise_json FROM proposals WHERE id=? AND dataset_id=?",
            (by.proposal_id, dataset),
        )
        _, now = selection_facts(db, dataset, {"run_id": f.run, "in_use": f.in_use})
        if (
            not box
            or box["tool"] != SELECT.decision_tool
            or json.loads(box["premise_json"]) != now
        ):
            raise ApiError(409, "selection_conflict", "確認した内容が変わりました。")
    revision = f.revision
    if revision is None:
        revision = store.version_from_write(db, dataset, f.write, by.who)
    result = {"in_use": revision}
    decision = decisions.record(
        db,
        dataset,
        "use",
        {
            "type": "flow",
            "run_id": f.run,
            "write_id": f.write,
            "revision": revision,
            "previous": f.in_use,
        },
        by,
        result,
    )
    store.set_in_use(db, dataset, revision, by.who, decision_id=decision, run_id=f.run)
    return result
