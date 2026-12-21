import json

from fastapi import APIRouter, Request

from .actors import is_agent
from .agent_chat import question_lines
from .datasets import dataset_row
from .drafts import plan_draft, same_version, write_row, writes_of
from .instructions import (
    label_form,
    latest_row,
    requirement_key,
    version_row,
    version_rows,
)
from .plan_requests import plan_requests
from .references import resolved
from .run_queries import dataset_runs, is_trial, result_row
from .usage import empty, version_usage

router = APIRouter(prefix="/v1")

ITEMS = (
    "requirement",
    "trial",
    "leave_out",
    "goal",
    "references",
    "acceptance",
    "text",
)

ASKED = ("requirement", "trial", "leave_out", "goal", "references", "acceptance")

PERSON_ONLY = ("trial", "goal", "acceptance")

NOTHING = {"requirement": None, "text": "", "goal": ""}

def _value(item, plan):
    if item == "requirement":
        definitions = plan["label_definitions"]
        goals = plan.get("output_goals")
        return requirement_key(definitions, goals) if definitions or goals else None
    if item == "references":

        chosen = [
            r.get("result_id") or r["set_id"] for r in plan.get("references") or []
        ]
        why = plan.get("references_why") or ""
        return [chosen, why] if chosen or why else []
    return plan.get(item, NOTHING.get(item, []))

def _item_summary(item, plan, tried):
    if item == "requirement":
        return [
            {
                "label": d["name"],
                "shape": d["shape"],
                "parent": d.get("parent"),
                "attributes": [a["name"] for a in d.get("attributes") or []],
            }
            for d in plan["label_definitions"]
        ] + [{"output": p} for p in plan.get("output_goals", [])]
    if item == "references":
        return {
            "chosen": [
                {"image_id": x["image_id"], "objects": len(x["annotations"])}
                for x in plan["references"]
            ],
            "why": plan.get("references_why") or "",
        }
    if item == "trial":
        return tried
    return plan.get(item, NOTHING.get(item, []))

def _changes(db, dataset_id, until):
    """The plan's contents in the order they were made, up to the one it is now: (who, when,
    content) of each write of the draft and each version saved without one (a rename, the
    outside; a version made from a write says what the write says)."""
    made = [
        (r["written_at"], r["written_by"], r["payload_json"])
        for r in writes_of(db, dataset_id)
        if r["written_at"] <= until
    ] + [
        (r["created_at"], r["created_by"], r["payload_json"])
        for r in version_rows(db, dataset_id)
        if r["draft_write_id"] is None and r["created_at"] <= until
    ]
    return [(who, at, json.loads(content)) for at, who, content in sorted(made)]

def _answered_items(db, dataset_id):
    """item -> when a person last answered a question about it."""
    found = {}
    for r in question_lines(db, dataset_id):
        data = json.loads(r["data_json"] or "{}")
        if (
            data.get("item")
            and data.get("answered")
            and data["answered"].get("by") == "person"
            and data["answered"].get("at")
        ):
            found[data["item"]] = max(
                found.get(data["item"], ""), data["answered"]["at"]
            )
    return found

def _drawn_by(content):
    """What samples draw of a plan: its labels' forms with their attributes, and what it leaves
    out (the text and the descriptions do not count)."""
    content = content or {}
    definitions = content.get("label_definitions") or []

    key = {d["name"]: d.get("id") or d["name"] for d in definitions}
    labels = sorted(
        (
            [key[d["name"]], label_form(d, key.get(d.get("parent"), d.get("parent")))]
            for d in definitions
        ),
        key=lambda x: x[0],
    )
    return [
        labels,
        sorted(content.get("leave_out") or []),
        content.get("output_goals") or [],
    ]

def _newest_samples(db, dataset_id, plan):

    found, records = None, set()
    for r in dataset_runs(db, dataset_id):
        settings = json.loads(r["settings_json"] or "{}")
        if is_trial(settings):
            records.add(r["id"])
            found = {
                "record": r["id"],
                "number": r["number"],
                "revision": r["instruction_revision"],
                "at": r["started_at"],
                "fits": _drawn_by(settings.get("trial_instruction")) == _drawn_by(plan),
            }
    return found, records

def _from_older_samples(db, plan, samples, records):

    return bool(samples) and any(
        p.get("result_id") is not None
        and (run := result_row(db, p["result_id"])["run_id"]) in records
        and run != samples["record"]
        for p in (plan or {}).get("references") or []
    )

def _status(who):
    if is_agent(who):
        return "agent"
    return "person" if who == "person" else "external"

def plan_state(db, dataset_id):
    """Status used skips questions about a plan already run. Only a person's own
    write or answer establishes person. No run grants approval. write_id
    and revision are what a question stands on: the draft's write, else the latest version."""
    dataset_row(db, dataset_id)
    draft = plan_draft(db, dataset_id)
    latest = latest_row(db, dataset_id)
    now_ = draft or latest
    plan = json.loads(now_["payload_json"]) if now_ else None

    at = (
        write_row(db, dataset_id, draft["write_id"])["written_at"]
        if draft
        else latest["created_at"]
        if latest
        else None
    )
    entries = _changes(db, dataset_id, at) if now_ else []

    revision = same_version(db, dataset_id, plan) if plan else None
    use = version_usage(db, dataset_id).get(revision, empty()) if revision else empty()

    tried = (
        {"revision": revision, "runs": use["runs"], "trials": use["trials"]}
        if use["runs"] > use["trials"]
        else None
    )
    samples, records = _newest_samples(db, dataset_id, plan)
    older = _from_older_samples(db, plan, samples, records)
    answered = _answered_items(db, dataset_id)

    plan = resolved(db, plan)
    items = []
    for item in ITEMS:

        author = None
        if item == "trial":
            if (
                samples
                and samples["fits"]
                and answered.get("trial", "") >= samples["at"]
            ):
                author = "person"

            status = "person" if author else "used" if tried else "open"
        else:
            nothing = NOTHING.get(item, [])
            changed, before = None, nothing
            for who, at, content in entries:
                value = _value(item, content)
                if value != before:
                    changed = (who, at)
                before = value
            if changed and before != nothing:
                if answered.get(item, "") > changed[1] or changed[0] == "person":
                    author = "person"
                elif is_agent(changed[0]):
                    author = "agent"
            if tried and item != "acceptance":

                status = "person" if author == "person" else "used"
            elif item == "references" and older:
                status = "open"
            elif (
                item == "references"
                and item in answered
                and changed
                and is_agent(changed[0])
            ):

                status = "person"
            elif changed and answered.get(item, "") <= changed[1]:

                status = (
                    "open"
                    if before == nothing
                    or (item in PERSON_ONLY and is_agent(changed[0]))
                    else _status(changed[0])
                )
            elif item in answered:
                status = "person"
            else:
                status = "open"
        items.append(
            {
                "item": item,
                "status": status,
                "author": author,
                "summary": _item_summary(item, plan, samples or tried)
                if plan
                else None,
            }
        )
    state = {i["item"]: i["status"] for i in items}

    order = (
        ("requirement", "goal", "trial", "leave_out", "references", "acceptance")
        if (plan or {}).get("output_goals")
        else ASKED
    )
    return {
        "plan": plan,
        "write_id": draft["write_id"] if draft else None,
        "revision": latest["revision"] if latest else None,
        "items": items,
        "next": next((i for i in order if state[i] == "open"), None),

        "tried": tried is not None,
    }

@router.get("/datasets/{dataset_id}/plan/state")
def get_plan_state(request: Request, dataset_id: str):
    db = request.app.state.db
    state = plan_state(db, dataset_id)
    write = state["write_id"]
    if not write and state["revision"]:
        write = version_row(db, dataset_id, state["revision"])["draft_write_id"]
    return {**state, "user_requests": plan_requests(db, dataset_id, write)}
