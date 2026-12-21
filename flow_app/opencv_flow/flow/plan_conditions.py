import hashlib
import json
import re

from agent_app.drafts import plan_draft
from agent_app.instructions import latest_row

_SENTENCE = re.compile(r"[^。！？\n]+[。！？]?")

def _sentences(text):
    return [s.strip() for s in _SENTENCE.findall(text or "") if s.strip(" 　。")]

def _id(where, words):
    return "c-" + hashlib.sha1(f"{where}\n{words}".encode()).hexdigest()[:6]

def conditions(plan):

    plan = plan or {}
    found = []

    def add(where, words):
        found.append({"id": _id(where, words), "where": where, "words": words})

    for words in _sentences(plan.get("text")):
        add("text", words)
    for goal in plan.get("output_goals") or []:
        add(f"output {goal['name']}", goal["description"])
    for label in plan.get("label_definitions") or []:
        for words in _sentences(label.get("description")):
            add(f"label {label.get('name')}", words)
        for attribute in label.get("attributes") or []:
            for words in _sentences(attribute.get("description")):
                add(f"attribute {label.get('name')}.{attribute.get('name')}", words)
    for words in plan.get("leave_out") or []:
        if str(words).strip():
            add("leave_out", str(words).strip())
    return found

def plan_now(db, dataset_id):
    """The dataset's plan as it is: its draft, else its latest version; None before one."""
    row = plan_draft(db, dataset_id) or latest_row(db, dataset_id)
    return json.loads(row["payload_json"]) if row else None

def departures(flow):
    """The flow's departures from its plan: [{from, instead, why}]."""
    return [d for d in (flow or {}).get("departs") or [] if isinstance(d, dict)]

def placement_problems(flow, found):
    """What the outline leaves unplaced or places wrong: every condition is kept by a section
    (its keeps) or said as a departure (departs: from, instead, why), not both."""
    ids = {c["id"]: c for c in found}
    kept = {}
    problems = []
    for section in (flow or {}).get("sections") or []:
        if not isinstance(section, dict):
            continue
        for cid in section.get("keeps") or []:
            if cid not in ids:
                problems.append(
                    f"sections.{section.get('id')}.keeps: {cid!r} is no condition of the plan"
                )
            kept[cid] = section.get("id")
    departed = set()
    for d in departures(flow):
        cid = d.get("from")
        if cid not in ids:
            problems.append(f"departs: {cid!r} is no condition of the plan")
            continue
        if (
            not str(d.get("instead") or "").strip()
            or not str(d.get("why") or "").strip()
        ):
            problems.append(f"departs.{cid}: say instead (what is done) and why")
        if cid in kept:
            problems.append(
                f"{cid}: kept by section {kept[cid]} and said as a departure; it is one of them"
            )
        departed.add(cid)
    for c in found:
        if c["id"] not in kept and c["id"] not in departed:
            problems.append(
                f"{c['id']} ({c['where']}) 「{c['words']}」: kept by no section"
                " (sections[].keeps) and not said as a departure (departs)"
            )
    return problems

def said(flow, found):
    """The departures with the plan's words they depart from (words None: the plan changed)."""
    ids = {c["id"]: c for c in found}
    return [
        {
            "from": d.get("from"),
            "where": (ids.get(d.get("from")) or {}).get("where"),
            "words": (ids.get(d.get("from")) or {}).get("words"),
            "instead": d.get("instead"),
            "why": d.get("why"),
        }
        for d in departures(flow)
    ]
