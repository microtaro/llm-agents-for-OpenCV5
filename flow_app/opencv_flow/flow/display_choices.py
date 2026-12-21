"""Defaults for existing flow controls. The graph owns every possible choice.

A default belongs to one immutable write or revision. A chat override is
identified by the *answer*, never the last conversation in the dataset.
"""

import asyncio
import json
import logging
import time
from collections import defaultdict

from agent_app.db import encoded, now
from agent_app.errors import not_found

from . import display_model, graph, output_roles, plan_conditions, records, store

log = logging.getLogger(__name__)

def _request_rows(db, dataset, ids):
    if not ids:
        return {}
    return {
        row["id"]: row
        for row in db.execute(
            f"""SELECT a.id, a.text AS reply, a.data_json, a.created_at, a.agent,
                       q.text AS question, q.data_json AS request
                FROM agent_events a JOIN jobs j ON j.id=a.job_id AND j.dataset_id=a.dataset_id
                JOIN agent_events q ON q.id=j.request_event_id AND q.dataset_id=j.dataset_id
                JOIN agent_chats c ON c.id=a.chat_id AND c.deleted_at IS NULL
                WHERE a.dataset_id=? AND a.chat_id=q.chat_id AND a.kind IN ('ai','question')
                  AND a.id IN ({",".join("?" for _ in ids)})""",
            (dataset, *ids),
        )
    }

def _looking(row):
    return json.loads(row["request"] or "{}").get("looking_at") or {}

def _reply_place(db, dataset, row):
    """Resolve the original link before a worker's draft can move. An existing
    report, trial, image, proposal, etc. keeps its own destination."""
    data = json.loads(row["data_json"] or "{}")
    show = data.get("show") or {}
    focus = _looking(row).get("flow") or {}
    if show:
        if show.get("type") != "flow":
            return None
        name = str(show.get("id") or "")
        if name.isdecimal():
            return {"revision": int(name)}
        if name != "draft" and not name.startswith("worker:"):
            return None
        draft = "" if name == "draft" else name.removeprefix("worker:")
        if write_id := show.get("write_id"):
            pinned = store.write_row(db, dataset, write_id)
            if pinned and pinned["draft"] == draft:
                return {"write": write_id, "name": name}
            return None

        write = db.one(
            """SELECT id FROM flow_draft_writes WHERE dataset_id=? AND draft=?
               AND written_at<=? ORDER BY id DESC LIMIT 1""",
            (dataset, draft, row["created_at"]),
        )
        return {"write": write["id"], "name": name} if write else None
    if data.get("proposal_ids") or data.get("flow_change") or data.get("flow_progress"):
        return None
    if not focus or focus.get("study") or focus.get("run") or focus.get("range"):
        return None
    if focus.get("revision"):
        return {"revision": focus["revision"]}
    if focus.get("write"):
        write = store.write_row(db, dataset, focus["write"])
        if write:
            name = "worker:" + write["draft"] if write["draft"] else "draft"
            return {"write": write["id"], "name": name}
    return None

def event_places(db, dataset, events):
    """Add a replayable link to the HTTP projection, including older answers
    whose request pointed at a flow but whose answer had no explicit show."""
    candidates = [
        e for e in events if e["kind"] in ("ai", "question") and e.get("job_id")
    ]
    rows = _request_rows(db, dataset, [e["id"] for e in candidates])
    if not rows:
        return
    store.tables(db)
    for event in candidates:
        row = rows.get(event["id"])
        if not row or not (target := _reply_place(db, dataset, row)):
            continue
        data = event["data"] or {}
        show = data.get("show") or {
            "type": "flow",
            "where": {},
            "count": 1,
            "title": "",
            "id": target.get("name") or str(target["revision"]),
            "image_id": _looking(row).get("image_id"),
        }
        event["data"] = data | {"show": show | {"display": target}}

def _trace(start, incoming, stop=None):
    seen, todo = set(), [start]
    while todo:
        ident = todo.pop()
        if ident in seen:
            continue
        seen.add(ident)
        for edge in incoming[ident]:
            if stop and stop(edge):
                continue
            todo.append(edge["source"])
    return seen

def candidates(flow, plan):
    """Pairs for every result path, following the actual wires of each
    output within the section. Never offer an arbitrary cartesian product."""
    drawing = graph.flow_graph(flow)
    roles = output_roles.describe(flow, plan)
    inputs, producers, results, names = {}, {}, {}, {}
    for node in drawing["nodes"]:
        if node["kind"] == "input" and not node.get("constant"):
            inputs[node["name"]] = "original image"
        if node["kind"] == "step":
            for out in node["outputs"]:
                producers[out["name"]] = node
        if node["kind"] == "result":
            results[node["name"]] = node["id"]
    incoming = defaultdict(list)
    for edge in drawing["edges"]:
        incoming[edge["target"]].append(edge)
    paths = (
        {
            r["name"]: _trace(results[r["name"]], incoming)
            for r in roles
            if r["role"] in ("final", "intermediate") and r["name"] in results
        }
        if len(results) > 1
        else {}
    )
    extras = {r["ref"] for r in roles if r["role"] in ("check", "condition")}
    names.update({r["ref"]: r["name"] for r in roles})
    paths_by_port = defaultdict(set)
    for path, nodes in paths.items():
        for dest in nodes:
            for edge in incoming[dest]:
                paths_by_port[edge["label"]].add(path)
    rows, options = [], {}
    for part in drawing["sections"]:
        if not part.get("filled"):
            continue
        section = part["id"]
        sources = {p: inputs[p] for p in part.get("takes", []) if p in inputs}
        outgoing = {}
        for ref, spec in part.get("gives", {}).items():
            spec = spec if isinstance(spec, dict) else {}
            label = names.get(ref) or spec.get("does") or ref
            inputs[ref] = f"{label} ({spec.get('info', '')})"
            node = producers.get(ref)
            if not node or node.get("part") != section:
                continue
            used = set()

            def boundary(edge, sources=sources, used=used, section=section):
                if edge["label"] in sources:
                    used.add(edge["label"])
                    return True
                return producers.get(edge["label"], {}).get("part") != section

            _trace(node["id"], incoming, boundary)
            outgoing[ref] = (node, [p for p in sources if p in used])
        by_path = defaultdict(list)
        for ref, (node, used) in outgoing.items():
            destinations = [
                p
                for p, nodes in paths.items()
                if node["id"] in nodes and (p in paths_by_port[ref] or ref in extras)
            ]
            for path in destinations or [""]:
                for inlet in used or [None]:
                    choice = len(options) + 1
                    options[choice] = {"path": path, "section": section, "outlet": ref}
                    if inlet:
                        options[choice]["inlet"] = inlet
                    by_path[path].append([choice, inlet, ref])
        for path, pairs in by_path.items():
            rows.append(
                {
                    "path": path,
                    "stage": part["name"],
                    "section": section,
                    "purpose": part["does"][:350],
                    "inputs": sources,
                    "outputs": {ref: inputs[ref] for _, _, ref in pairs},
                    "produced_by": {
                        ref: producers[ref].get("call") for _, _, ref in pairs
                    },
                    "options": pairs,
                }
            )
    return rows, options

def selected(ids, options):
    """Only existing option IDs, first per section and path. An ill-formed
    answer cannot supply a route, arbitrary text, or parameter values."""
    kept = {}
    for number in ids if isinstance(ids, list) else []:
        if type(number) is int and (opt := options.get(number)):
            kept.setdefault((opt["path"], opt["section"]), opt)
    return list(kept.values())

def source_row(db, dataset, write, revision):
    if write is not None:
        row = store.write_row(db, dataset, write)
        key = f"write:{write}"
    else:
        row = store.version_row(db, dataset, revision)
        key = f"revision:{revision}"
    if not row:
        raise not_found("Flow of this display")
    return key, row

def _answer(db, dataset, line, write, revision):
    answer = _request_rows(db, dataset, [line]).get(line)
    target = answer and _reply_place(db, dataset, answer)
    if not target or target.get("write") != write or target.get("revision") != revision:
        raise not_found("Answer referring to this flow")
    looking = _looking(answer)
    focus = looking.get("flow") or {}
    return {
        "question": answer["question"][:2000],
        "answer": answer["reply"][:4000],
        "focus": {
            k: focus[k]
            for k in (
                "section",
                "section_name",
                "goal_output",
                "inlet",
                "outlet",
                "step",
                "targets",
                "purpose",
            )
            if k in focus
        },
        "regions": [b.get("xywh") for b in (looking.get("pointed") or [])[:12]],
    }

def _saved(db, key):
    row = db.one(
        "SELECT selection_json FROM flow_display_choices WHERE dataset_id=? AND source=? AND answer=?",
        key,
    )
    if row is not None:
        return json.loads(row["selection_json"])
    return None

def opening(db, dataset, write, revision, answer=None):
    """Include the saved selection in the graph response, without invoking a
    model. While a first answer is loading, start on its own question."""
    if revision is None and write is None:
        return None
    source = f"revision:{revision}" if revision else f"write:{write}"
    key = (dataset, source, answer or 0)
    saved = _saved(db, key)
    result = {"state": "ready" if saved is not None else "new", "choices": saved or []}
    if answer:
        focus = _answer(db, dataset, answer, None if revision else write, revision)[
            "focus"
        ]
        if focus.get("section"):
            result["focus"] = {
                "section": focus["section"],
                **{k: focus[k] for k in ("inlet", "outlet") if focus.get(k)},
                **({"path": focus["goal_output"]} if focus.get("goal_output") else {}),
            }
        result["defaults"] = _saved(db, (dataset, source, 0)) or []
    return result

def _prepared(db, dataset, row, write, revision):
    run = db.one(
        "SELECT * FROM flow_runs WHERE dataset_id=? AND trial_id IS NULL AND state='done' "
        "AND ((? IS NOT NULL AND write_id=?) OR (? IS NOT NULL AND revision=?)) "
        "ORDER BY rowid DESC LIMIT 1",
        (dataset, write, write, revision, revision),
    )
    plan = (
        (records.plan_for_run(db, run) if run else None)
        or plan_conditions.plan_now(db, dataset)
        or {}
    )
    rows, opts = candidates(json.loads(row["flow_json"]), plan)
    return {"task": str(plan.get("text") or "")[:1800], "rows": rows}, opts

class DisplayChoices:
    """Coalesce repeated visits, including simultaneous tabs. Only completed
    choices are persistent. A failed CLI leaves the ordinary UI usable."""

    def __init__(self, db):
        self.db = db
        self.pending = {}
        self.retry_after = {}
        self.slot = asyncio.Semaphore(1)

    async def close(self):
        tasks = list(self.pending.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    async def get(self, dataset, *, write=None, revision=None, answer=None):
        db = store.tables(self.db)
        source, row = source_row(db, dataset, write, revision)
        question = _answer(db, dataset, answer, write, revision) if answer else None
        key = (dataset, source, answer or 0)
        cached = _saved(db, key)
        if cached is None:
            if (
                write
                and not answer
                and db.one(
                    "SELECT 1 FROM jobs WHERE id=? AND state IN ('queued','running')",
                    (row["job_id"],),
                )
            ):

                return {"state": "writing", "choices": []}
            if key in self.pending:
                task = self.pending[key]
            elif self.retry_after.get(key, 0) > time.monotonic():
                task = None
            else:
                task = asyncio.create_task(
                    self._decide(key, row, write, revision, question)
                )
                self.pending[key] = task
                task.add_done_callback(lambda _: self.pending.pop(key, None))
            if task:
                cached = await asyncio.shield(task)
        return {
            "state": "ready" if cached is not None else "fallback",
            "choices": cached or [],
            "defaults": (_saved(db, (dataset, source, 0)) or []) if answer else [],
        }

    async def _decide(self, key, row, write, revision, question):
        from agent_app.agent_answer import worker_settings

        dataset, _source_id, answer = key
        try:
            async with self.slot:
                db = self.db
                context, opts = await asyncio.to_thread(
                    _prepared, db, dataset, row, write, revision
                )
                if not opts or (
                    not question
                    and all(len(r["options"]) == 1 for r in context["rows"])
                ):
                    return []
                if question:
                    context["reply"] = question
                start = time.monotonic()
                settings = await worker_settings(db)
                ids = await display_model.choose(settings, context)
                result = selected(ids, opts)
                if not result:
                    raise ValueError("No offered display option was selected")
                duration = round((time.monotonic() - start) * 1000)
                with db.transaction():
                    source_row(db, dataset, write, revision)
                    if answer:
                        _answer(db, dataset, answer, write, revision)
                    db.execute(
                        """INSERT OR IGNORE INTO flow_display_choices
                           (dataset_id,source,answer,selection_json,model,elapsed_ms,created_at)
                           VALUES (?,?,?,?,?,?,?)""",
                        (*key, encoded(result), settings["model"], duration, now()),
                    )
                self.retry_after.pop(key, None)
                return result
        except Exception:

            self.retry_after[key] = time.monotonic() + 120
            log.warning("Display choices unavailable for %s", key, exc_info=True)
            return None
