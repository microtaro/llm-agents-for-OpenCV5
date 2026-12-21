"""Find evidence from related work in this library, without running or copying anything.

Use the executed write and its output declarations. Present the recorded procedure,
checks and comparisons as prior observations. A successful execution isn't acceptance.
"""

from __future__ import annotations

import json
import re
import unicodedata
from collections import Counter
from math import sqrt

from agent_app.datasets import dataset_row

from . import plan_conditions

def terms(text):
    text = unicodedata.normalize("NFKC", text or "").casefold()
    found = set()
    for phrase in re.findall(r"[a-z][a-z0-9_]+|[ぁ-んァ-ヴー一-龥々]+", text):
        if phrase.isascii():
            found.add(phrase)
        else:
            for i in range(len(phrase) - 1):
                pair = phrase[i : i + 2]
                if not all("ぁ" <= ch <= "ん" for ch in pair):
                    found.add(pair)
    return found

def signature(spec):
    if not spec.get("info") or not spec.get("unit"):
        return None
    return (spec["info"], spec["unit"], (spec.get("layout") or {}).get("raster"))

def profile(dataset, flow, specs, extra=""):
    groups = flow.get("sections") or []
    words = [
        dataset["name"],
        dataset["purpose"],
        extra,
        *list(flow.get("results") or {}),
    ]
    roles = set()
    for g in groups:
        words.append(g.get("name") or "")
        roles.update(g.get("uses") or [])
    return {
        "subject": terms(dataset["name"] + " " + dataset["purpose"]),
        "text": terms(" ".join(words)),
        "roles": roles,
        "names": set(specs) | set(flow.get("results") or {}),
        "types": {t for s in specs.values() if (t := signature(s))},
        "calls": {s["call"] for s in flow.get("steps", []) if "call" in s},
    }

def score(current, other, query):
    signal = {}
    weight = 0.0
    for field, importance in (
        ("subject", 6),
        ("text", 3),
        ("roles", 2),
        ("names", 4),
        ("types", 3),
        ("calls", 2),
        ("query", 7),
    ):
        a, b = (
            (query, other["text"])
            if field == "query"
            else (current[field], other[field])
        )
        common = a & b
        if not common:
            continue
        if (
            field in {"subject", "text", "query"}
            and len(common) == 1
            and not next(iter(common)).isascii()
        ) and not (field == "query" and len(a) == 1):
            continue
        signal[field] = sorted(common, key=lambda x: str(x))[:8]
        weight += importance * len(common) / sqrt(len(a) * len(b))

    linked = len(signal.get("calls", [])) >= 2 or len(signal.get("names", [])) >= 2
    if not query and not (
        "subject" in signal
        or (linked and ("types" in signal or "names" in signal))
        or (not current["calls"] and "text" in signal)
    ):
        return 0, {}
    if query and "query" not in signal:
        return 0, {}
    return weight, signal

def past_trials(db, dataset, links):
    rows = db.execute(
        "SELECT id,kind,at,arg,section,flow,revision,write_id,answer_json FROM flow_trials"
        " WHERE dataset_id=? AND answer_json IS NOT NULL ORDER BY tried_at DESC,rowid DESC LIMIT 3",
        (dataset,),
    )
    items = []
    for row in rows:
        answer = json.loads(row["answer_json"]) or {}
        item = {
            name: row[name] for name in ("kind", "at", "arg", "section", "revision")
        }
        variants = db.execute(
            "SELECT v.run_id,r.state,r.images,r.failed FROM flow_trial_variants v"
            " LEFT JOIN flow_runs r ON r.id=v.run_id AND r.dataset_id=? WHERE v.trial_id=? ORDER BY v.number",
            (dataset, row["id"]),
        )
        done = [r for r in variants if r["state"] == "done"]
        item.update(tested=len(done), failed=sum(r["failed"] for r in done))
        if row["kind"] == "before_after":
            write = db.one(
                "SELECT reason FROM flow_draft_writes WHERE id=? AND dataset_id=?",
                (row["write_id"], dataset),
            )
            if write and write["reason"]:
                item["reason"] = write["reason"][:220]
        if row["kind"] == "range":
            item.update(
                values=[
                    {k: r.get(k) for k in ("value", "changed", "failed")}
                    for r in answer.get("values", [])[:15]
                ]
            )
        if links:
            if row["kind"] == "before_after":
                item.update(before=answer.get("before"), after=answer.get("after"))
            else:
                item.update(id=row["id"], flow=row["flow"])
                if row["section"]:
                    from . import history

                    program = (
                        history._flow_at(db, dataset, row["write_id"], row["revision"])
                        or {}
                    )
                    item["section_name"] = next(
                        (
                            stage.get("name")
                            for stage in program.get("sections") or []
                            if stage.get("id") == row["section"]
                        ),
                        None,
                    )
        items.append(item)
    return items

def describe(db, run, flow, specs, links):
    key = run["dataset_id"]
    checks = Counter()
    for r in db.execute(
        "SELECT status,COUNT(*) AS n FROM flow_section_results WHERE run_id=? GROUP BY status",
        (run["id"],),
    ):
        checks[r["status"]] = r["n"]

    item = {
        "number": run["number"],
        "name": run["name"],
        "purpose": run["purpose"][:240],
        "at": run["finished_at"],
        "revision": run["revision"],
        "images": run["images"],
        "failed": run["failed"],
        "verified_for_reuse": False,
        "reason": (run["reason"] or "")[:320],
        "checks": checks,
        "outputs": [
            {"name": k, **{a: v.get(a) for a in ("info", "unit", "meaning")}}
            for k, v in list(specs.items())[:14]
        ],
        "stages": [
            {"name": s["name"], "does": (s.get("does") or "")[:160]}
            for s in (flow.get("sections") or [])[:10]
        ],
        "steps": [s["call"] for s in flow.get("steps") or [] if "call" in s][:36],
        "trials": past_trials(db, key, links),
    }
    findings = db.execute(
        "SELECT text FROM flow_findings WHERE dataset_id=? ORDER BY found_at DESC LIMIT 2",
        (key,),
    )
    item["findings"] = [r["text"][:180] for r in findings]
    goal = db.one(
        "SELECT g.plan_json,g.review_json FROM flow_goals g JOIN flow_goal_runs b"
        " ON b.goal_id=g.id WHERE b.run_id=? AND g.dataset_id=?",
        (run["id"], key),
    )
    if goal:
        item["goal"] = json.loads(goal["plan_json"])["goal"]
        review = json.loads(goal["review_json"] or "null")
        if review and review["run_id"] == run["id"]:
            item["review"] = {k: review[k] for k in ("decision", "reason")}
            item["review"]["scope"] = "intermediate_goal"
    if links:
        sample = db.one(
            "SELECT image_id FROM flow_results WHERE run_id=? ORDER BY rowid LIMIT 1",
            (run["id"],),
        )
        item.update(
            dataset_id=key,
            run_id=run["id"],
            image_id=sample["image_id"] if sample else None,
        )
        draft = db.one(
            "SELECT draft FROM flow_drafts WHERE dataset_id=? AND write_id=?",
            (key, run["write_id"]),
        )
        item["version"] = (
            str(run["revision"])
            if run["revision"]
            else (
                ("worker:" + draft["draft"] if draft["draft"] else "draft")
                if draft
                else None
            )
        )
    return item

def similar(db, dataset, query="", *, links=False):
    here = dataset_row(db, dataset)
    plan = plan_conditions.plan_now(db, dataset) or {}
    words = " ".join(
        [
            plan.get("goal") or "",
            plan.get("text") or "",
            *(x.get("name", "") for x in plan.get("label_definitions", [])),
        ]
    )

    recent = db.execute("""
        WITH latest AS (
          SELECT dataset_id,MAX(rowid) AS seq FROM flow_runs
          WHERE state='done' AND trial_id IS NULL AND images>0 GROUP BY dataset_id
        )
        SELECT d.number,d.name,d.purpose,r.dataset_id,r.id,r.revision,r.write_id,
          r.images,r.failed,r.finished_at,r.value_specs_json,coalesce(w.flow_json,v.flow_json) AS flow_json, coalesce(w.reason,v.note) AS reason
        FROM latest x JOIN flow_runs r ON r.rowid=x.seq JOIN task_workspaces d ON d.id=r.dataset_id
        LEFT JOIN flow_draft_writes w ON w.id=r.write_id AND w.dataset_id=d.id
        LEFT JOIN flow_versions v ON v.dataset_id=d.id AND v.revision=r.revision
        ORDER BY r.rowid DESC""")
    candidates = []
    current = profile(here, {}, {}, words)
    for row in recent:
        flow = json.loads(row["flow_json"] or "{}") or {}
        if not flow.get("steps"):
            continue
        specs = (json.loads(row["value_specs_json"] or "{}") or {}).get("outputs", {})
        if row["dataset_id"] == dataset:
            current = profile(here, flow, specs, words)
        else:
            candidates.append((row, flow, specs))
    normalized = unicodedata.normalize("NFKC", query).strip().casefold()
    number = re.fullmatch(r"#\s*(\d+)", normalized)
    request = terms(query)
    observations = {}
    if normalized and not number:
        for item in db.execute(
            "SELECT dataset_id,text FROM flow_findings ORDER BY found_at DESC"
        ):
            notes = observations.setdefault(item["dataset_id"], [])
            if len(notes) < 10:
                notes.append(item["text"] or "")
    ranked = []
    for row, flow, specs in candidates:
        extra = " ".join(
            [
                row["reason"] or "",
                *observations.get(row["dataset_id"], []),
                *(s.get("does") or "" for s in flow.get("sections", [])),
            ]
        )
        if number:
            if int(number[1]) == row["number"]:
                ranked.append((1, {"number": row["number"]}, row, flow, specs))
            continue
        if normalized and not request:
            searchable = " ".join([row["name"], row["purpose"], extra, *specs])
            if normalized in unicodedata.normalize("NFKC", searchable).casefold():
                ranked.append((1, {"query": [normalized]}, row, flow, specs))
            continue
        weight, matched = score(current, profile(row, flow, specs, extra), request)
        if weight > 0:
            ranked.append((weight, matched, row, flow, specs))
    ranked.sort(key=lambda x: -x[0])

    if ranked and not normalized:
        ranked = [item for item in ranked if item[0] >= ranked[0][0] * 0.60]
    items = [
        {"shared": matched, **describe(db, row, flow, specs, links)}
        for _, matched, row, flow, specs in ranked[: (6 if links else 3)]
    ]
    return {"examples": items, "total": len(ranked)}
