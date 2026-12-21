from typing import Literal

from agent_app.datasets import image_id_of
from agent_app.errors import Model
from pydantic import Field

from opencv_flow.flow import history, outcome_view, store, studies

class FlowWhere(Model):
    version: int | None = Field(None, description="A version of the flow.")
    draft: Literal["person", "worker"] | None = Field(
        None, description="person: the person's draft; worker: a worker's own draft."
    )
    image: str | None = Field(
        None,
        max_length=200,
        description="An image (its name or id) looked at through the flow on the right.",
    )

def _flows(db, dataset_id, w: FlowWhere):
    """The dataset's flows, drafts first: {id, kind, by, at, steps, image_id}."""
    found = store.overview(db, dataset_id)
    image_id = image_id_of(db, dataset_id, w.image) if w.image else None
    rows = []
    if found["draft"] and w.draft in (None, "person") and w.version is None:
        rows.append(("draft", "draft", found["draft"]))
    for draft in found["proposals"]:
        if w.draft in (None, "worker") and w.version is None:
            rows.append((f"worker:{draft['draft']}", "draft", draft))
    for version in found["versions"]:
        if w.draft is None and w.version in (None, version["revision"]):
            rows.append((str(version["revision"]), "version", version))
    out = []
    for ident, kind, row in rows:
        flow = row.get("flow") or {}
        out.append(
            {
                "id": ident,
                "kind": kind,
                "write_id": row.get("write_id"),
                "by": row.get("written_by") or row.get("created_by"),
                "at": row.get("updated_at") or row.get("created_at"),
                "steps": len(flow.get("steps") or []),
                "in_use": kind == "version" and row["revision"] == found["in_use"],
                "image_id": image_id,
            }
        )
    return out

def _study_of(db, dataset_id, where, ident):
    """A study is the evidence for one flow, addressed by the same draft or version."""
    from agent_app.errors import not_found

    selected = next(
        (row for row in _flows(db, dataset_id, where) if row["id"] == str(ident)), None
    )
    if not selected:
        raise not_found("A study of this flow")
    return {
        "id": selected["id"],
        **studies.summary(db, dataset_id, selected["write_id"]),
    }

def _show_study(found):
    return {"flow": found["items"][0]["id"]}

class RangeWhere(Model):
    step: str | None = Field(
        None, max_length=40, description="The step's ref (@n) whose number was moved."
    )
    arg: str | None = Field(None, max_length=80, description="The number's name.")

def _ranges(db, dataset_id, w: RangeWhere):
    """The ranges looked into, the latest first: {id, at, arg, now, steady, flow, by}."""
    return [
        {
            "id": s["id"],
            "at": s["at"],
            "arg": s["arg"],
            "now": s["now"],
            "steady": s.get("steady"),
            "all_ok": s.get("all_ok"),
            "flow": s["flow"],
            "by": s["swept_by"],
            "swept_at": s["swept_at"],
        }
        for s in store.sweeps(db, dataset_id)
        if w.step in (None, s["at"]) and w.arg in (None, s["arg"])
    ]

class ChangeWhere(Model):
    draft: Literal["person", "worker"] | None = Field(
        None, description="person: the person's draft's changes; worker: a worker's."
    )
    judged: Literal["agree", "disagree", "none"] | None = Field(
        None, description="The person's judgment now (none: not judged yet)."
    )

def _changes(db, dataset_id, w: ChangeWhere):
    """The changes, the latest first: {id, flow, by, at, writes, before, after, changed,
    judgment}."""
    out = []
    for c in reversed(history.path(db, dataset_id)["changes"]):
        person = c["draft"] == store.PERSON_DRAFT
        if w.draft == "person" and not person or w.draft == "worker" and person:
            continue
        judged = (c["judgment"] or {}).get("judgment") or "none"
        if w.judged not in (None, judged):
            continue
        effect = c["effect"] or {}
        out.append(
            {
                "id": c["id"],
                "flow": c["flow"],
                "by": c["changed_by"],
                "at": c["started_at"],
                "writes": len(c["writes"]),
                "before": (effect.get("before") or {}).get("record_number"),
                "after": (effect.get("after") or {}).get("record_number"),
                "changed": len(effect.get("images") or []),
                "judgment": judged,
            }
        )
    return out

class FindingWhere(Model):
    state: Literal["open", "settled", "worse"] | None = Field(
        None, description="Its state now (history.py)."
    )
    image: str | None = Field(
        None, max_length=200, description="The image it was seen on (its name or id)."
    )

def _findings(db, dataset_id, w: FindingWhere):
    """The findings, the latest first: {id, text, image_id, section, state, flow, by, at}."""
    image_id = image_id_of(db, dataset_id, w.image) if w.image else None
    return [
        {
            "id": f["id"],
            "text": f["text"],
            "image_id": f["image_id"],
            "section": f["section_id"],
            "state": f["state"],
            "flow": _flow_of_run(db, f["run_id"]),
            "by": f["found_by"],
            "at": f["found_at"],
        }
        for f in history.path(db, dataset_id)["findings"]
        if w.state in (None, f["state"]) and image_id in (None, f["image_id"])
    ]

def _flow_of_run(db, run_id):
    """The flow a run was of, as the screen names it: its version (the person's draft run
    becomes one), else its write's draft."""
    row = db.one(
        "SELECT w.draft, r.revision FROM flow_runs r"
        " LEFT JOIN flow_draft_writes w ON w.id = r.write_id WHERE r.id=?",
        (run_id,),
    )
    if row is None:
        return None
    if row["revision"]:
        return str(row["revision"])
    if row["draft"] is not None:
        return (
            "draft" if row["draft"] == store.PERSON_DRAFT else f"worker:{row['draft']}"
        )
    return None

class TrialWhere(Model):
    kind: Literal["range", "way", "before_after"] | None = Field(
        None,
        description="range: a number moved; way: ways compared; before_after: a change's.",
    )

def _trials(db, dataset_id, w: TrialWhere):
    """The trials, the latest first: {id, kind, at, arg, flow, by, at, change}."""
    made = {
        c["trial_id"]: c["id"]
        for c in history.path(db, dataset_id)["changes"]
        if c.get("trial_id")
    }
    return [
        {
            "id": t["id"],
            "kind": t["kind"],
            "step": t["at"],
            "arg": t["arg"],
            "flow": t["flow"],
            "by": t["tried_by"],
            "tried_at": t["tried_at"],
            "change": made.get(t["id"]),
        }
        for t in store.trials(db, dataset_id, w.kind)
    ]

TYPES = {
    "outcome": (
        outcome_view.OutcomeWhere,
        outcome_view.recent,
        lambda r: r["id"],
        outcome_view._one,
        outcome_view.show,
    ),
    "flow": (FlowWhere, _flows, lambda r: r["id"]),
    "study": (
        FlowWhere,
        _flows,
        lambda r: r["id"],
        _study_of,
        _show_study,
    ),
    "range": (RangeWhere, _ranges, lambda r: r["id"]),
    "change": (ChangeWhere, _changes, lambda r: r["id"]),
    "finding": (FindingWhere, _findings, lambda r: r["id"]),
    "trial": (TrialWhere, _trials, lambda r: r["id"]),
}
