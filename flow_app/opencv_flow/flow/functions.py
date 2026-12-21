"""Discover private Python functions from immutable writes. A library version
is the exact entry point and its local Python dependencies. Looking it up
doesn't import code, change a draft or execute a previous task."""

import hashlib
import json
from functools import lru_cache
from pathlib import PurePosixPath

from agent_app.datasets import dataset_row
from agent_app.db import encoded, now
from agent_app.errors import invalid, not_found

from ..table import table
from . import applicability, changes, check, implementation
from .notebook import normalized

def valid(path):
    return (
        isinstance(path, str)
        and bool(check.CODE.fullmatch(path + ":run"))
        and ".." not in PurePosixPath(path).parts
        and str(PurePosixPath(path)) == path
    )

@lru_cache(maxsize=256)
def modules(files, entry):
    return tuple(implementation._modules(dict(files), entry))

def bundle(files, call):
    path = call.split(":")[0]
    if not check.CODE.fullmatch(call) or path not in files or not valid(path):
        return
    paths = modules(tuple(sorted(files.items())), path)
    if not all(valid(p) for p in paths):
        return
    picked = {p: files[p] for p in paths}
    version = hashlib.sha256(encoded([call, picked]).encode()).hexdigest()
    return version, picked

def functions(flow):
    files = flow.get("files")
    if not isinstance(files, dict) or not all(
        isinstance(s, str) for s in files.values()
    ):
        return

    sections = {
        ref: s
        for s in flow.get("sections") or []
        if isinstance(s, dict)
        for ref in s.get("steps") or []
    }
    specs = {k: check.input_spec(v) for k, v in (flow.get("inputs") or {}).items()}
    for at, step in changes._steps(flow.get("steps")).values():
        if not isinstance(step.get("outputs"), dict):
            continue
        if code := step.get("code"):
            exact = bundle(files, code)
            if exact:
                version, sources = exact
                top = flow["steps"][at[0]]
                section = next(
                    (sections[r] for r in check.step_refs(top) if r in sections), {}
                )
                inputs = {
                    k: specs.get(ref) for k, ref in (step.get("inputs") or {}).items()
                }
                yield {
                    "dictionaries": list(applicability.embedded(sources)),
                    "version": version,
                    "code": code,
                    "files": sources,
                    "does": step.get("does", ""),
                    "section": section.get("name"),
                    "part": section.get("id"),
                    "inputs": inputs,
                    "outputs": step["outputs"],
                    "args": step.get("args") or {},
                    "assumes": section.get("assumes") or [],
                    "expects": section.get("expects") or [],
                }
        for ref, v in step["outputs"].items():
            if isinstance(v, str):
                decl = next(
                    (
                        r
                        for r in table.facts().outputs_by_call.get(step.get("call"), [])
                        if r["id"] == v
                    ),
                    {},
                )
                specs[ref] = {"info": decl.get("info_id"), "port": v}
            elif isinstance(v, dict):
                specs[ref] = v

def catalogue(db, dataset):
    pins = {
        r["version"]: json.loads(r["item"])
        for r in db.execute(
            "SELECT version,item FROM flow_function_pins WHERE dataset_id=?", (dataset,)
        )
    }
    index = {}
    runs = {}
    for r in db.execute("""SELECT r.write_id,r.images,r.failed,r.id,
        (SELECT s.assessment_json FROM flow_studies s WHERE s.run_id=r.id ORDER BY s.id DESC LIMIT 1) AS review
        FROM flow_runs r WHERE r.state='done' AND r.trial_id IS NULL AND r.write_id IS NOT NULL ORDER BY r.rowid"""):
        if (
            r["review"]
            or r["write_id"] not in runs
            or not runs[r["write_id"]]["review"]
        ):
            runs[r["write_id"]] = r
    for r in db.execute("""SELECT w.id,w.flow_json,d.number,d.name,d.purpose,d.id AS dataset,w.written_at,
        EXISTS(SELECT 1 FROM flow_drafts p WHERE p.write_id=w.id AND p.dataset_id=d.id)
        OR EXISTS(SELECT 1 FROM flow_versions v WHERE v.write_id=w.id AND v.dataset_id=d.id AND v.revision=(SELECT max(revision) FROM flow_versions WHERE dataset_id=d.id)) AS current
        FROM flow_draft_writes w JOIN task_workspaces d ON d.id=w.dataset_id
        WHERE instr(w.flow_json,'"code"')>0 ORDER BY w.id"""):
        try:
            rows = list(functions(json.loads(r["flow_json"])))
        except (
            TypeError,
            AttributeError,
            ValueError,
            KeyError,
            RecursionError,
            IndexError,
        ):
            continue
        for item in rows:
            version = item["version"]
            origin = {
                "number": r["number"],
                "name": r["name"],
                "write": r["id"],
                "at": r["written_at"],
            }
            row = index.setdefault(
                version, {"origin": origin, "uses": {}, "active": False}
            )
            row["uses"][r["dataset"]] = f"#{r['number']} {r['name']}" + (
                " · " + r["purpose"] if r["purpose"] else ""
            )
            row["active"] |= bool(r["current"])
            if r["dataset"] == dataset and r["current"]:
                row["here"] = True

            run = runs.get(r["id"])
            rank = (
                bool(run and run["review"]),
                bool(run),
                r["dataset"] == dataset,
                bool(r["current"]),
                r["id"],
            )
            if rank > row.get("_rank", ()):
                row["_rank"] = rank
                row.update(item)
                row["source"] = origin
                if run is not None:
                    review = json.loads(run["review"] or "{}")
                    scope = (review.get("report") or {}).get("applicability") or {}
                    row["example"] = {
                        "dataset": r["dataset"],
                        "run": run["id"],
                        "images": run["images"],
                        "failed": run["failed"],
                        "source_assessment": review.get("status"),
                        "verified_for_reuse": False,
                        "summary": (review.get("report") or {}).get("summary"),
                        "limits": scope.get("limits"),
                        "conditions": scope.get("conditions"),
                        "scope_recorded": bool(scope),
                    }
    for row in index.values():
        row.pop("_rank", None)
    for version, saved in pins.items():
        if version not in index:
            saved.pop("here", None)
            saved["active"] = False
            if saved.get("example"):
                saved["example"].pop("run", None)
            index[version] = saved
        index[version]["pinned"] = True
    return index

def search(db, dataset, query="", history=False, worker=False, offset=0):
    dataset_row(db, dataset)
    words = normalized(query).split()
    rows = []
    for item in catalogue(db, dataset).values():
        if not history and not (item["active"] or item.get("pinned")):
            continue
        summary = {k: v for k, v in item.items() if k != "files"}
        if example := summary.get("example"):

            summary["example"] = dict(example, verified_for_reuse=False)
            if "status" in example:
                summary["example"]["source_assessment"] = summary["example"].pop(
                    "status"
                )
        summary["uses"] = list(item["uses"].values())
        if worker and not (summary.get("here") or summary.get("pinned")):

            summary.pop("args", None)
            summary["dictionaries"] = [
                {"count": d["count"], "samples": d["samples"]}
                for d in summary.get("dictionaries", [])
            ]
            if summary.get("example"):
                summary["example"] = {
                    k: v
                    for k, v in summary["example"].items()
                    if k not in ("summary", "run", "dataset")
                }
        text = normalized(encoded(summary))
        if words and not all(word in text for word in words):
            continue
        rows.append(summary)
    rows.sort(
        key=lambda i: (
            not i.get("pinned"),
            not i.get("here"),
            -i["source"]["write"],
            i["code"],
        )
    )
    return {"total": len(rows), "items": rows[offset : offset + (6 if worker else 24)]}

def detail(db, dataset, version):
    dataset_row(db, dataset)
    row = catalogue(db, dataset).get(version)
    if not row:
        raise not_found("Function version")
    return row

def pin(db, dataset, version):
    item = detail(db, dataset, version)
    with db.transaction():
        db.execute(
            "INSERT OR IGNORE INTO flow_function_pins(dataset_id,version,item,created_at) VALUES(?,?,?,?)",
            (dataset, version, encoded(item), now()),
        )
    return {"version": version, "code": item["code"]}

def resolve_pins(db, dataset, versions):
    """Allow the short token in the person's message only when it is unambiguous."""
    if not versions:
        return []
    saved = [
        r["version"]
        for r in db.execute(
            "SELECT version FROM flow_function_pins WHERE dataset_id=?", (dataset,)
        )
    ]
    resolved = []
    for key in versions:
        matches = [v for v in saved if len(key) >= 12 and v.startswith(key)]
        if len(matches) != 1:
            raise invalid("Specify one pinned version from flow_read type=functions")
        resolved.append(matches[0])
    return resolved

def attach(db, dataset, versions, flow, steps, previous_files=None):
    """Embed an exact, previously selected bundle, never a floating reference."""
    if not versions:
        return
    files = dict(flow.get("files") or {})
    selected = {}
    uses = {s.get("code") for _, s in changes._steps(steps).values() if s.get("code")}
    for version in versions:
        row = db.one(
            "SELECT item FROM flow_function_pins WHERE dataset_id=? AND version=?",
            (dataset, version),
        )
        if not row:
            raise invalid("Use a function version pinned in this task")
        item = json.loads(row["item"])
        selected[version] = item["code"]
        if item["code"] not in uses:
            raise invalid(
                "Reference the pinned code in the section or flow being written"
            )
        for path, source in item["files"].items():
            if any(
                path in mapping and mapping[path] != source
                for mapping in (files, previous_files or {})
            ):
                raise invalid(
                    "Conflicting file for the selected function version: " + path
                )
            files[path] = source
    for version, code in selected.items():
        exact = bundle(files, code)
        if not exact or exact[0] != version:
            raise invalid("Local imports conflict with the pinned version")
    flow["files"] = files

def references(flow):
    try:
        return {f["code"]: f["version"] for f in functions(flow)}
    except (
        TypeError,
        AttributeError,
        ValueError,
        KeyError,
        RecursionError,
        IndexError,
    ):
        return {}
