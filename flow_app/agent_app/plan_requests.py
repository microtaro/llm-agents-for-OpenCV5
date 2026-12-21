import json

from . import agent_chat, drafts, instructions
from .jobs import job_row

def request_for_write(db, dataset_id, write_id):
    """Follow an edit back to its source write, but never across tasks."""
    visited = set()
    while write_id and write_id not in visited:
        visited.add(write_id)
        row = drafts.write_row(db, dataset_id, write_id)
        if not row:
            break
        job = job_row(db, row["job_id"]) if row["job_id"] else None
        event_id = (
            job["request_event_id"] if job and job["dataset_id"] == dataset_id else None
        ) or row["from_event_id"]
        if event_id:
            event = agent_chat.line(db, event_id)
            if (
                event
                and event["dataset_id"] == dataset_id
                and event["created_at"] <= row["written_at"]
            ):
                return event
            break
        if row["from_kind"] != "version" or row["from_dataset_id"] != dataset_id:
            break
        source = instructions.version_row(db, dataset_id, row["from_revision"])
        write_id = source["draft_write_id"] if source else None
    return None

def _selection(looking):
    """Keep the person's selection, not the job record, resume history or all result values."""
    selected = {
        k: looking[k]
        for k in (
            "image_id",
            "image_name",
            "pointed",
            "pointed_view_id",
            "picture",
            "picked",
            "record_number",
            "stage",
            "screen",
            "step",
            "showing",
        )
        if k in looking
    }
    flow = looking.get("flow") or {}
    attached = {
        k: flow[k]
        for k in (
            "targets",
            "selection",
            "section",
            "section_name",
            "goal_output",
            "step",
            "output",
            "run",
            "item",
            "channel",
            "plane",
            "signed_limit",
            "array_part",
            "range",
            "study",
            "output_boxes",
            "output_frame",
            "preview_only",
            "moved",
            "correct",
        )
        if k in flow
    }
    for key in ("result", "compared_with"):
        values = (flow.get(key) or {}).get("selected_values")
        if values:
            attached[key] = {"selected_values": values}
    if attached:
        selected["flow"] = attached
    return selected

def plan_requests(db, dataset_id, write_id):
    anchor = request_for_write(db, dataset_id, write_id)
    if not anchor:
        return []
    requests = []
    for row in agent_chat.requests_through(db, anchor):
        data = json.loads(row["data_json"] or "{}")
        entry = {"text": row["text"]}
        looking = _selection(data.get("looking_at") or {})
        if looking:
            entry["looking_at"] = looking
        if not requests or requests[-1] != entry:
            requests.append(entry)
    return requests
