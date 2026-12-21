"""Enumerate measurable hypotheses from ports, not a hand-maintained list of functions."""

from __future__ import annotations

import hashlib
import sqlite3
from dataclasses import dataclass
from functools import lru_cache

import numpy as np

from opencv_flow.flow import check, runner
from opencv_flow.table import table

from .supplements import StepFailed
from .thresholds import estimate

VECTOR = ("numeric_array", "image")
SCALAR = ("numeric_scalar", "batch")

PROBES = (
    [2.0, 5.0, 8.0],
    [2.0, 6.0],
    [1.0, 1.0, 1.0, 1.0],
    [1.0, 3.0, 8.0, 13.0, 15.0],
    [5.0, 5.0, 12.0],
    [12.0, 1.0],
    [3.0],
    [9.0, 3.0, 4.0, 9.0, 11.0, 1.0],
)

@dataclass(frozen=True)
class Op:
    call: str
    ports: tuple
    provide: str
    words: str

def relation(db, left, right, target):
    """Only exact declared info, unit, arity and input-dependent outputs; check the resulting flow."""
    given = [left] if not right else [left, right]

    def candidates(t):
        return {
            (r[0], r[1])
            for r in db.execute(
                "select call_id,port from call_input where info_id=? and unit_id=?", t
            )
        }

    a = candidates(left)
    b = candidates(right) if right else None
    out = []
    for call, port, pid, when, info, words in db.execute(
        """
        SELECT c.id,p.port,p.id,p.when_port,p.when_info,c.does FROM provides p
        JOIN call c ON c.id=p.call_id WHERE c.free_args='[]' AND p.info_id=? AND p.unit_id=?
        AND p.coverage='all' ORDER BY c.id,p.id
    """,
        target,
    ):
        one = [k for h, k in a if h == call]
        if left == right and len(one) == 2:
            ports = sorted(one)
        elif len(one) == 1:
            ports = one
        else:
            continue
        if b is not None and left != right:
            two = [k for h, k in b if h == call]
            if len(two) != 1:
                continue
            ports = one + two
        expected = {
            r[0]
            for r in db.execute(
                "select distinct port from call_input where call_id=?", (call,)
            )
        }
        if len(set(ports)) != len(given) or set(ports) != expected:
            continue
        if when and (when not in ports or given[ports.index(when)][0] != info):
            continue
        out.append(Op(call, tuple(ports), pid, words))
    return out

def build(chains):
    steps = []
    refs = {}

    def connect(op, *sources):
        token = (op, sources)
        if token not in refs:
            ref = f"@{len(steps) + 1}"
            steps.append(
                {
                    "call": op.call,
                    "args": {},
                    "inputs": dict(zip(op.ports, sources, strict=True)),
                    "outputs": {ref: op.provide},
                }
            )
            refs[token] = ref
        return refs[token]

    outputs = {}
    for key, chain in chains.items():
        x = connect(chain[0], "values")
        if len(chain) == 3:
            y = connect(chain[1], "values", x)
            x = connect(chain[2], y)
        outputs[key] = x
    return {
        "inputs": {
            "values": {
                "info": VECTOR[0],
                "unit": VECTOR[1],
                "dtype": "f64",
                "attrs": {},
            }
        },
        "steps": steps,
        "results": outputs,
    }

def execute(flow, vectors):
    validation = check.check(flow)
    if not validation["ok"]:
        raise ValueError(str(validation["problems"])[:320])

    def calculate():
        rows = []
        for v in vectors:
            src = {"values": np.asarray(v, dtype=np.float64)}
            row = runner.run_one(flow, src, None, runner.Notes(), {})
            if not all(np.isfinite(x) for x in row.values()):
                raise ValueError("Non-finite result in candidate measurements")
            rows.append({k: float(x) for k, x in row.items()})
        return rows

    return table.in_fresh_thread(calculate)

def space():
    path = table.TABLES.semantic
    stat = path.stat()
    return _build_space(path, stat.st_mtime_ns, stat.st_size)

@lru_cache(maxsize=1)
def _build_space(path, modified, size):
    with sqlite3.connect(f"file:{path}?mode=ro", uri=True) as db:
        reducers = relation(db, VECTOR, None, SCALAR)
        maps = relation(db, VECTOR, SCALAR, VECTOR)
    raw = [(r,) for r in reducers] + [
        (a, m, b) for a in reducers for m in maps for b in reducers
    ]
    if not reducers or len(raw) > 2048:
        raise ValueError("No bounded search space in this relation table")
    options = {f"C{i + 1}": r for i, r in enumerate(raw)}
    samples = [np.array(p, dtype=float) for p in PROBES]
    values = execute(build(options), samples + [x * 3.7 for x in samples])

    rejected = {}
    equivalents = {}
    for k, chain in options.items():
        vals = np.array([v[k] for v in values])
        original, scaled = np.split(vals, 2)
        if np.ptp(original) < 1e-8 or not np.isfinite(vals).all():
            rejected[k] = "constant"
        elif not np.allclose(scaled, 3.7 * original, atol=1e-8, rtol=1e-8):
            rejected[k] = "scale"
        else:
            peak = int(np.argmax(abs(original)))
            token = tuple((original / original[peak]).round(8))
            rank = (len(chain), bool(np.min(original) < -1e-8), int(k[1:]))
            equivalents.setdefault(token, []).append((rank, k, float(original[peak])))
    aliases = {}
    keep = {}
    for group in equivalents.values():
        ordered = sorted(group)
        _, key, gain = ordered[0]
        keep[key] = options[key]
        aliases[key] = [
            {"id": k, "factor": round(x / gain, 9)} for _, k, x in ordered[1:]
        ]
    info = {
        "table": hashlib.sha256(path.read_bytes()).hexdigest(),
        "reducers": [r.call for r in reducers],
        "maps": [m.call for m in maps],
        "before": {k: [v.call for v in chain] for k, chain in options.items()},
        "excluded": rejected,
        "aliases": aliases,
        "programs": build(keep),
    }
    return keep, info

def as_vector(value):
    try:
        a = np.asarray(value)
    except (TypeError, ValueError):
        raise ValueError("Expected a numeric vector") from None
    if (
        a.ndim != 1
        or not 1 <= a.size <= 4096
        or a.dtype.kind not in "iuf"
        or not np.all(np.isfinite(a))
    ):
        raise ValueError(
            "Expected one non-empty finite measurement vector for each image"
        )
    return a

def describe(key, chain, columns):
    return {
        "id": key,
        "steps": [x.call for x in chain],
        "meaning": [x.words[:88] for x in chain],
        "values": [round(x, 7) for x in columns[key]],
    }

def phase(depth, columns, known, explain):
    report = estimate(columns, known)
    excluded = set(report["excluded"])
    kept = [explain(k) for k in columns if k not in excluded]
    good = [i for i, y in known.items() if not y]
    bad = [i for i, y in known.items() if y]
    rejected = []
    for name in report["excluded"]:

        def witness(items, fn, series=columns[name]):
            j = fn(items, key=series.__getitem__)
            return [j + 1, series[j]]

        formula = explain(name)
        rejected.append(
            {
                "id": name,
                "chain": formula["steps"],
                "ok": [witness(good, min), witness(good, max)],
                "ng": [witness(bad, min), witness(bad, max)],
                **({"windows": formula["windows"]} if "windows" in formula else {}),
            }
        )
    return {
        "depth": depth,
        "tested": len(columns),
        "evidence": report,
        "kept": kept,
        "rejected": rejected,
    }

def analyze(vectors, known, force=False, order=None, include_counts=False):
    if not 1 <= len(vectors) <= 100:
        raise ValueError("Expected 1 to 100 images")
    vectors = [as_vector(v) for v in vectors]
    if not set(known).issubset(range(len(vectors))) or set(known.values()) != {
        True,
        False,
    }:
        raise ValueError("Need both OK and NG")
    table_space, info = space()
    phases = []
    result = {"table": info["table"], "phases": phases}
    rows = execute(build(table_space), vectors)
    columns = {k: tuple(round(r[k], 9) for r in rows) for k in table_space}

    def explain(key):
        return describe(key, table_space[key], columns)

    for size in (1, 3):
        local = {k: v for k, v in columns.items() if len(table_space[k]) <= size}
        item = phase(size, local, known, explain)
        phases.append(item)
        if item["kept"] and not force and not order:
            break
    if order:
        from . import ordered

        if not all(len(v) in ordered.SIZES for v in vectors):
            return {
                **result,
                "order_skipped": "The ordered search requires 2 to 8 values on every image.",
            }
        formulas, details = ordered.generate()
        if details["table"] != result["table"]:
            raise ValueError("The relation table changed during search")
        if include_counts:
            counts, evidence = ordered.generate(counts=True)
            if evidence["table"] != result["table"]:
                raise ValueError("The relation table changed during search")
            formulas = {**formulas, **counts}
            result["count_formulas"] = len(counts)
        observed = ordered.predict(formulas, vectors)
        columns.update({k: tuple(r[k] for r in observed) for k in formulas})

        def expanded(key):
            return (
                ordered.describe(key, formulas[key], columns)
                if key in formulas
                else explain(key)
            )

        item = phase(4, columns, known, expanded)
        predictions = phases[-1]["evidence"]["determined"]
        choices = {q["n"]: q for q in item["evidence"]["choices"]}

        def votes(j, ng):
            if j + 1 not in choices:
                return 0
            return choices[j + 1]["ok" if ng else "ng"][0]

        item["challenge"] = ordered.challenge(vectors, known, predictions, votes)
        phases.append(item)
        witness = distinguishing_input(vectors, item, table_space, formulas)
        if witness:
            result["suggested_input"] = witness
    return result

def distinguishing_input(vectors, phase, standard, positional):
    """Seek an unobserved vector that separates rules at *every* admissible threshold.

    Restrict counts and component values to the observed domain. The constructed
    input is a question, never evidence. A missing witness proves nothing.
    """
    from .ordered import program as ordered_program

    evidence = phase["evidence"]
    rules = evidence["consistent"]
    if len(rules) < 2 or evidence["patterns"] != 1:
        return None
    seen = {tuple(map(float, row)) for row in vectors}
    values = sorted({x for row in seen for x in row})
    if len(values) > 16:
        values = [values[i] for i in np.linspace(0, len(values) - 1, 16, dtype=int)]
    proposals = []
    for n in sorted({len(row) for row in seen}):
        proposals.extend([(x,) * n for x in values])
        for x in values:
            for y in (values[0], values[-1]):
                if x != y:
                    proposals.extend([(y,) + (x,) * (n - 1), (x,) * (n - 1) + (y,)])
    pool = list(dict.fromkeys(x for x in proposals if x not in seen))
    if not pool:
        return None
    names = {r["column"] for r in rules}
    measured = [{} for x in pool]
    for programs, make in ((standard, build), (positional, ordered_program)):
        needed = {k: v for k, v in programs.items() if k in names}
        if not needed:
            continue
        try:
            rows = execute(make(needed), pool)
        except (ValueError, TypeError, OverflowError, StepFailed):
            return None
        for dst, src in zip(measured, rows, strict=True):
            dst.update(src)
    best = None
    best_rank = (0, 0)
    for row, out in zip(pool, measured, strict=True):
        groups = {"OK": [], "NG": []}
        for rule in rules:
            name = rule["column"]
            val = round(out[name], 9)
            sign = 1 if rule["ng"] == "high" else -1
            if sign * val <= sign * rule["ok_edge"]:
                group = "OK"
            elif sign * val >= sign * rule["ng_edge"]:
                group = "NG"
            else:
                continue
            groups[group].append({"column": name, "value": val})
        a, b = (len(g) for g in groups.values())
        if a and b and (min(a, b), a + b) > best_rank:
            best_rank = min(a, b), a + b
            best = {
                "source": "hypothetical",
                "vector": list(row),
                "ok": groups["OK"],
                "ng": groups["NG"],
                "undecided": len(rules) - a - b,
            }
    return best
