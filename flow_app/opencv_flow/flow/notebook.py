"""Search the task's notes and real question/answer pairs. Only explicit
bookmarks survive deletion of the underlying chat."""

import json
import unicodedata

from agent_app.datasets import dataset_row
from agent_app.db import encoded, now
from agent_app.errors import Model, not_found
from pydantic import Field

class Bookmark(Model):
    key: str = Field(min_length=1, max_length=80)
    saved: bool = True
    resolved: bool = False
    comment: str = Field("", max_length=3000)

def entries(db, dataset):
    saved = set()
    for row in db.execute(
        "SELECT * FROM flow_bookmarks WHERE dataset_id=?", (dataset,)
    ):
        saved.add(row["source"])
        yield {
            **json.loads(row["snapshot"]),
            "saved": True,
            "resolved": bool(row["resolved"]),
            "comment": row["comment"],
        }
    for row in db.execute("SELECT * FROM notes WHERE dataset_id=?", (dataset,)):
        key = f"note:{row['id']}"
        if key not in saved:
            yield {
                "key": key,
                "kind": "note",
                "answer": row["text"],
                "author": row["agent"],
                "at": row["created_at"],
            }

    for row in db.execute(
        """
        SELECT q.id,q.text,q.data_json,q.created_at,a.id AS reply,a.text AS answer,a.agent
        FROM agent_events q JOIN agent_chats c ON c.id=q.chat_id AND c.deleted_at IS NULL
          AND c.dataset_id=q.dataset_id
        LEFT JOIN jobs j ON j.request_event_id=q.id AND j.dataset_id=q.dataset_id
        LEFT JOIN agent_events a ON a.job_id=j.id AND a.kind='ai'
          AND a.chat_id=q.chat_id AND a.dataset_id=q.dataset_id
        WHERE q.dataset_id=? AND q.kind='human' AND q.by_actor='person'
        ORDER BY q.id DESC,a.id DESC
    """,
        (dataset,),
    ):
        key = f"reply:{row['reply']}" if row["reply"] else f"request:{row['id']}"
        if key in saved:
            continue
        looking = json.loads(row["data_json"] or "{}").get("looking_at") or {}
        yield {
            "key": key,
            "kind": "chat",
            "question": row["text"],
            "answer": row["answer"],
            "author": row["agent"],
            "at": row["created_at"],
            "context": {
                k: looking[k]
                for k in ("image_id", "image_name", "pointed", "flow")
                if k in looking
            },
        }

    for row in db.execute(
        """
        SELECT a.id,a.text,a.agent,a.created_at FROM agent_events a
        JOIN agent_chats c ON c.id=a.chat_id AND c.dataset_id=a.dataset_id AND c.deleted_at IS NULL
        WHERE a.dataset_id=? AND a.kind='ai' AND a.job_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM jobs j JOIN agent_events q ON q.id=j.request_event_id
            WHERE j.id=a.job_id AND j.dataset_id=a.dataset_id AND q.dataset_id=a.dataset_id
            AND q.chat_id=a.chat_id AND q.kind='human' AND q.by_actor='person'
        )""",
        (dataset,),
    ):
        key = f"reply:{row['id']}"
        if key not in saved:
            yield {
                "key": key,
                "kind": "chat",
                "answer": row["text"],
                "author": row["agent"],
                "at": row["created_at"],
            }

def diagram(db, dataset, target):
    """Use only the actual draft write or revision the person was looking at."""
    from .history import _flow_at

    if not target.get("section") or not (target.get("write") or target.get("revision")):
        return None
    flow = _flow_at(db, dataset, target.get("write"), target.get("revision")) or {}
    sections = [s for s in flow.get("sections") or [] if isinstance(s, dict)]
    part = next((s for s in sections if s.get("id") == target["section"]), None)
    if not part or not part.get("takes") or not part.get("gives"):
        return None
    if not isinstance(part["takes"], list) or not isinstance(part["gives"], dict):
        return None
    labels = {}
    for section in sections:
        if not isinstance(section.get("gives"), dict):
            continue
        for ref, spec in section["gives"].items():
            if isinstance(spec, dict):
                labels[ref] = spec.get("does") or spec.get("name")
    for name, ref in (flow.get("results") or {}).items():
        if isinstance(ref, str):
            labels[ref] = name

    def ports(refs):
        return [
            {"ref": r, "label": labels.get(r) or r} for r in refs if isinstance(r, str)
        ]

    return {
        "stage": part.get("name") or target["section"],
        "inputs": ports(part["takes"]),
        "outputs": ports(part["gives"]),
    }

def normalized(text):
    return unicodedata.normalize("NFKC", text).casefold()

def search(db, dataset, q="", kind="all", offset=0, source="", worker=False):
    dataset_row(db, dataset)
    words = normalized(q).split()
    rows = {}
    for item in entries(db, dataset):
        if item["key"] in rows or (source and item["key"] != source):
            continue
        if kind == "saved" and not item.get("saved"):
            continue
        if kind == "open" and (not item.get("saved") or item.get("resolved")):
            continue
        if kind in ("chat", "note") and item["kind"] != kind:
            continue
        if words:
            text = normalized(
                " ".join(item.get(k) or "" for k in ("question", "answer", "comment"))
                + " "
                + json.dumps(item.get("context", {}), ensure_ascii=False)
            )
            if not all(w in text for w in words):
                continue
        rows[item["key"]] = item
    limit = 6 if worker else 30
    items = sorted(
        rows.values(), key=lambda i: (bool(i.get("saved")), i["at"]), reverse=True
    )[offset : offset + limit]
    for item in items:
        if worker:
            item["answer"] = (item.get("answer") or "")[:1200]
            item["question"] = (item.get("question") or "")[:400]
            item["comment"] = (item.get("comment") or "")[:500]
        context = item.get("context") or {}
        target = context.get("flow") or {}
        if worker and target:
            context["flow"] = {
                k: target[k]
                for k in (
                    "section",
                    "section_name",
                    "goal_output",
                    "write",
                    "revision",
                    "run",
                    "step",
                    "output",
                )
                if k in target
            }
        if not worker and target and (drawing := diagram(db, dataset, target)):
            item["diagram"] = drawing
        if target.get("write"):
            draft = db.one(
                "SELECT draft FROM flow_drafts WHERE dataset_id=? AND write_id=?",
                (dataset, target["write"]),
            )
            version = db.one(
                "SELECT revision FROM flow_versions WHERE dataset_id=? AND write_id=?",
                (dataset, target["write"]),
            )
            item["version"] = (
                version["revision"]
                if version
                else (
                    ("worker:" + draft["draft"] if draft["draft"] else "draft")
                    if draft
                    else None
                )
            )
            item["outdated"] = not draft
        elif target.get("revision"):
            item["version"] = target["revision"]
            item["outdated"] = not db.one(
                "SELECT 1 FROM flow_versions WHERE dataset_id=? AND revision=? AND revision=(SELECT max(revision) FROM flow_versions WHERE dataset_id=?)",
                (dataset, target["revision"], dataset),
            )
    return {"items": items, "total": len(rows)}

def mark(db, dataset, body):
    dataset_row(db, dataset)
    with db.transaction():
        if not body.saved:
            db.execute(
                "DELETE FROM flow_bookmarks WHERE dataset_id=? AND source=?",
                (dataset, body.key),
            )
            return {"saved": False}
        entry = next((r for r in entries(db, dataset) if r["key"] == body.key), None)
        if entry is None:
            raise not_found("Notebook entry")
        db.execute(
            """INSERT INTO flow_bookmarks(dataset_id,source,snapshot,resolved,comment,updated_at)
          VALUES(?,?,?,?,?,?) ON CONFLICT(dataset_id,source) DO UPDATE SET
          resolved=excluded.resolved,comment=excluded.comment,updated_at=excluded.updated_at""",
            (dataset, body.key, encoded(entry), body.resolved, body.comment, now()),
        )
    return {"saved": True}
