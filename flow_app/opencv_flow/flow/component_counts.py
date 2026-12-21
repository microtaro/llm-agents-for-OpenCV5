"""Derive a component axis from typed table outputs and independent examples.

Only an exact producer and port can use a measured contract. A particular
shape alone cannot establish that rows are objects. The same ordered graphs
are replayed by the evidence study. No user images enter these probes.
"""

from __future__ import annotations

import json
import sqlite3
from collections import defaultdict
from functools import lru_cache
from threading import Lock

import cv2
import numpy as np

from ..table import table
from . import check
from .supplements import StepFailed

TRAIN = (0, 1, 3, 7)
TEST = (2, 4, 5, 9, "nested")

def mask(probe):
    if probe == "nested":
        arr = np.zeros((103, 155), np.uint8)
        arr[6:94, 8:109] = 255
        arr[14:86, 23:95] = 0
        arr[30:59, 49:76] = 255
        arr[11:21, 113:139] = 255
        return arr, 3
    arr = np.zeros((79 + probe, 186 + probe * 2), np.uint8)
    for k in range(probe):
        x = 4 + 19 * k
        y = 5 + 4 * k
        arr[y : y + 8 + k, x : x + 10] = 255
        if k % 2:
            arr[y + 2 : y + 4, x + 1 : x + 6] = 0
    return arr, probe

def search(db):
    ids = db.execute("""
    SELECT DISTINCT c.id,i.port FROM call c JOIN call_input i ON c.id=i.call_id
        JOIN provides p ON c.id=p.call_id
    WHERE i.info_id='region_mask' AND p.unit_id='component' AND c.free_args='[]'
        AND NOT EXISTS(SELECT 1 FROM call_input j WHERE c.id=j.call_id AND j.port<>i.port)
    ORDER BY c.id,i.port
    """)
    for call, port in ids:
        columns = {
            f"@{n}": dict(r)
            for n, r in enumerate(
                db.execute(
                    "select id,info_id as info,unit_id as unit,coverage from provides where call_id=? and (when_port is null or (when_port=? and when_info='region_mask')) order by id",
                    (call, port),
                ),
                1,
            )
        }
        step = {
            "call": call,
            "inputs": {port: "source"},
            "args": {},
            "outputs": {k: s["id"] for k, s in columns.items()},
        }
        flow = {
            "inputs": {
                "source": {
                    "info": "region_mask",
                    "unit": "image",
                    "dtype": "u8",
                    "attrs": {"frame": "camera"},
                }
            },
            "steps": [step],
            "results": {k[1:]: k for k in columns},
        }
        yield call, flow, {k[1:]: s for k, s in columns.items()}

def signature(v):
    if isinstance(v, np.ndarray) and v.ndim and v.dtype.kind in "iufb":
        return {"dtype": str(v.dtype), "tail": list(v.shape[1:])}
    return None

def learn(spec, probes):
    if spec["unit"] != "component" or spec["coverage"] != "all":
        return None
    if all(signature(v) and len(v) == n for v, n in probes):
        exemplar = signature(probes[0][0])
        if all(signature(v) == exemplar for v, n in probes):
            return {"container": "array", "element": exemplar}
    if all(isinstance(v, (tuple, list)) and len(v) == n for v, n in probes):
        elements = [signature(x) for v, n in probes for x in v]
        if elements and elements[0] and all(e == elements[0] for e in elements):
            return {"container": "sequence", "element": elements[0]}
    return None

def cardinality(value, contract):
    if not contract:
        return None
    if contract["container"] == "array" and signature(value) == contract["element"]:
        return len(value)
    if (
        contract["container"] == "sequence"
        and isinstance(value, (tuple, list))
        and all(signature(x) == contract["element"] for x in value)
    ):
        return len(value)
    return None

def downstream(db):
    dest = {}
    for call, port, info, unit, params in db.execute("""
        SELECT DISTINCT p.call_id,i.port,i.info_id,i.unit_id,c.free_args
        FROM provides p JOIN call_input i ON p.call_id=i.call_id JOIN call c ON c.id=p.call_id
        WHERE p.unit_id='component' AND i.unit_id='component' AND i.attributes='{}'
        AND NOT EXISTS(SELECT 1 FROM call_input j WHERE j.call_id=p.call_id AND j.port<>i.port)
        ORDER BY p.call_id
    """):
        needed = {x["name"] for x in json.loads(params)}
        if not needed <= {"min_area"}:
            continue
        cols = [
            dict(x)
            for x in db.execute(
                "select id,info_id as info,unit_id as unit,coverage from provides where call_id=? order by id",
                (call,),
            )
        ]
        dest.setdefault((info, unit), []).append((call, port, cols, bool(needed)))
    return dest

def chains(db):
    dest = downstream(db)
    for first, flow, cols in search(db):
        for spec in cols.values():
            for f2, p2, outputs, requires in dest.get((spec["info"], spec["unit"]), []):
                if not requires:
                    continue
                for mid in outputs:
                    for f3, p3, last, needs in dest.get((mid["info"], mid["unit"]), []):
                        if needs:
                            continue
                        columns = {f"out{i}": spec for i, spec in enumerate(last, 1)}
                        first_step = dict(flow["steps"][0], outputs={"@1": spec["id"]})
                        second = {
                            "call": f2,
                            "inputs": {p2: "@1"},
                            "args": {"min_area": 16},
                            "outputs": {"@2": mid["id"]},
                        }
                        third = {
                            "call": f3,
                            "inputs": {p3: "@2"},
                            "args": {},
                            "outputs": {"@" + k: v["id"] for k, v in columns.items()},
                        }
                        graph = {
                            "inputs": flow["inputs"],
                            "steps": [first_step, second, third],
                            "results": {k: "@" + k for k in columns},
                        }
                        yield graph, columns

def run(graph, i, dirty=False):
    from . import runner

    plane, n = mask(i)
    if dirty:
        plane[1, 1::7] = 255
    given = {"source": plane}
    result = table.in_fresh_thread(
        lambda: runner.run_one(graph, given, None, runner.Notes(), {})
    )
    return result, n

_lock = Lock()

def assess(graph, cols, filtered):
    if not check.check(graph)["ok"]:
        return {}
    train = [run(graph, i) for i in TRAIN]
    tests = [run(graph, i, dirty=filtered) for i in TEST]
    found = {}
    for k, spec in cols.items():
        contract = learn(spec, [(row[k], n) for row, n in train])
        if contract and all(cardinality(row[k], contract) == n for row, n in tests):
            found[spec["id"]] = {
                "info": spec["info"],
                "unit": spec["unit"],
                "contract": contract,
            }
    return found

@lru_cache(maxsize=1)
def _registry(path, modified, size):
    with sqlite3.connect(f"file:{path}?mode=ro", uri=True) as db:
        db.row_factory = sqlite3.Row
        programs = [(flow, cols, False) for _, flow, cols in search(db)]
        programs.extend((flow, cols, True) for flow, cols in chains(db))

    candidates = defaultdict(list)
    for program, cols, filtered in programs:
        try:
            discovered = assess(program, cols, filtered)
        except (StepFailed, TypeError, ValueError, KeyError, cv2.error, OverflowError):
            discovered = {}
        call = program["steps"][-1]["call"]
        for s in cols.values():
            if s["unit"] == "component":
                candidates[call, s["id"]].append(discovered.get(s["id"]))
    return {
        key: values[0]
        for key, values in candidates.items()
        if values[0] and all(v == values[0] for v in values)
    }

def registry():
    path = table.TABLES.semantic
    stat = path.stat()
    with _lock:
        return _registry(path, stat.st_mtime_ns, stat.st_size)

def producer(program, ref, spec):
    """Find the outer step that created the value. Never guess through a declaration or loop."""
    if (spec or {}).get("unit") != "component" or not spec.get("info"):
        return None
    for step in program.get("steps") or []:
        if "call" not in step:
            continue
        port = (step.get("outputs") or {}).get(ref)
        if not isinstance(port, str):
            continue
        evidence = registry().get((step["call"], port))
        if (
            evidence
            and evidence["info"] == spec["info"]
            and evidence["unit"] == spec["unit"]
        ):
            return {"call": step["call"], "port": port, **evidence}
    return None

def count(value, spec):
    """Use the original run's frozen contract, including after an update of the source table."""
    rule = (spec or {}).get("component_axis")
    if (
        not rule
        or spec.get("unit") != "component"
        or rule["info"] != spec.get("info")
        or rule["unit"] != spec.get("unit")
        or (spec.get("layout") or {}).get("raster")
    ):
        return None
    return cardinality(value, rule["contract"])

def restore_sequence(value, spec):
    """Rebuild integer contour vectors from their lossless JSON representation.

    A JSON list alone is not a component axis. The measured producer must
    have returned a sequence and each member must fit its recorded dtype
    without rounding or wrapping. The normal shape check still follows.
    """
    rule = (spec.get("component_axis") or {}).get("contract")
    if not rule or rule["container"] != "sequence":
        return value
    dtype = np.dtype(rule["element"]["dtype"])
    if not isinstance(value, list) or dtype.kind not in "iu":
        raise ValueError("No lossless component list")
    bounds = np.iinfo(dtype)
    arrays = []
    for row in value:
        a = np.asarray(row)
        if (
            a.dtype.kind not in "iu"
            or not a.size
            or int(a.min()) < bounds.min
            or int(a.max()) > bounds.max
        ):
            raise ValueError("Not an integer component in the recorded range")
        arrays.append(a.astype(dtype))
    return arrays
