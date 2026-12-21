"""Discover ordered length measurements using the app's existing ports. No inspection labels."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections import Counter
from dataclasses import asdict, dataclass
from functools import lru_cache
from itertools import permutations

import numpy as np

from opencv_flow.flow import check
from opencv_flow.flow.hypotheses import SCALAR, VECTOR, Op, execute, relation
from opencv_flow.flow.supplements import StepFailed
from opencv_flow.table import table

WINDOWS = (
    (0, 1),
    (1, 2),
    (-2, -1),
    (-1, None),
    (0, 2),
    (-2, None),
    (1, None),
    (None, -1),
)
SIZES = tuple(range(2, 9))

def matching(a, b):
    return all(len(range(n)[slice(*a)]) == len(range(n)[slice(*b)]) > 0 for n in SIZES)

def schema(db):
    """Select only complete ports and one binding for the free slice parameter."""
    slices = []
    pairs = []
    targets = db.execute(
        """
        SELECT c.id,c.does,c.free_args,p.id,p.when_port,p.when_info FROM call c
        JOIN provides p ON p.call_id=c.id
        WHERE p.info_id=? AND p.unit_id=? AND p.coverage='all'
        ORDER BY c.id,p.id""",
        VECTOR,
    )
    for call, words, params, pid, when, kind in targets:
        fields = tuple(item["name"] for item in json.loads(params))
        if fields not in ((), ("ranges",)):
            continue
        required = set()
        provided = set()
        for port, info, unit in db.execute(
            "SELECT port,info_id,unit_id FROM call_input WHERE call_id=?", (call,)
        ):
            required.add(port)
            if (info, unit) == VECTOR:
                provided.add(port)
        if required != provided or (
            when and (when not in provided or kind != VECTOR[0])
        ):
            continue
        op = Op(call, tuple(sorted(required)), pid, words)
        if len(required) == 2 and not fields:
            pairs.append(op)
        if len(required) == 1 and fields == ("ranges",):
            slices.append(op)
    if len(slices) != 1:
        raise ValueError("Expected one declared range selector for these measurements")
    return slices[0], pairs, relation(db, VECTOR, None, SCALAR)

@dataclass(frozen=True)
class Formula:
    select: Op
    reduce: Op
    a: tuple
    pair: Op | None = None
    b: tuple | None = None

def program(items):
    steps = []
    cache = {}

    def connect(op, refs, window=None):
        key = (op, refs, window)
        if key not in cache:
            out = f"@{len(steps) + 1}"
            steps.append(
                {
                    "call": op.call,
                    "args": {"ranges": [list(window)]} if window else {},
                    "inputs": dict(zip(op.ports, refs, strict=True)),
                    "outputs": {out: op.provide},
                }
            )
            cache[key] = out
        return cache[key]

    results = {}
    for k, item in items.items():
        x = connect(item.select, ("values",), item.a)
        if item.pair:
            if not item.b or not matching(item.a, item.b):
                raise ValueError("Unequal element counts")
            y = connect(item.select, ("values",), item.b)
            x = connect(item.pair, (x, y))
        results[k] = connect(item.reduce, (x,))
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
        "results": results,
    }

def probe():
    rng = np.random.default_rng(982)
    source = []
    for n in SIZES:
        source.extend([np.full(n, 7.0), np.arange(n) * 5.0 + 1])
        source.extend(rng.uniform(0.125, 51, size=(6, n)))
    return source + [a * 3.7 for a in source] + [a[::-1].copy() for a in source]

def outcome(values):
    normal, scaled, flipped = np.split(np.array(values), 3)
    if not np.all(np.isfinite(values)):
        return "nonfinite"
    if np.ptp(normal) < 1e-8:
        return "constant"
    if not np.allclose(normal * 3.7, scaled, atol=1e-8, rtol=1e-8):
        return "scale"
    return (
        "reversal" if np.allclose(normal, flipped, atol=1e-8, rtol=1e-8) else "ordered"
    )

BOOLEAN = ("boolean_array", "image")

def counts_true(operation):
    """Demand the count of true entries, including ties, before composing a rule."""
    from . import runner

    graph = {
        "inputs": {
            "bits": {
                "info": BOOLEAN[0],
                "unit": BOOLEAN[1],
                "dtype": "bool",
                "attrs": {},
            }
        },
        "steps": [
            {
                "call": operation.call,
                "args": {},
                "inputs": {operation.ports[0]: "bits"},
                "outputs": {"@1": operation.provide},
            }
        ],
        "results": {"n": "@1"},
    }
    if not check.check(graph)["ok"]:
        return False

    def verify():
        for length in SIZES:
            for ones in (0, 1, length // 2, length):
                bits = np.arange(length) < ones
                if (
                    runner.run_one(graph, {"bits": bits}, None, runner.Notes(), {})["n"]
                    != ones
                ):
                    return False
        return True

    try:
        return table.in_fresh_thread(verify)
    except (ValueError, StepFailed, TypeError, OverflowError):
        return False

def generate(*, counts=False):
    path = table.TABLES.semantic
    stat = path.stat()
    return _generate(path, stat.st_mtime_ns, stat.st_size, counts)

@lru_cache(maxsize=2)
def _generate(path, modified, size, counts):
    with sqlite3.connect(f"file:{path}?mode=ro", uri=True) as db:
        select, pairs, reducers = schema(db)
        if counts:
            pairs = relation(db, VECTOR, VECTOR, BOOLEAN)
            reducers = [
                op for op in relation(db, BOOLEAN, None, SCALAR) if counts_true(op)
            ]
    if not reducers or (1 + len(pairs)) * len(WINDOWS) ** 2 * len(reducers) > 8192:
        raise ValueError("No bounded set of ordered operations in the current table")
    samples = probe()
    rows = {}
    missing = {}
    variants = {}
    for i, pair in enumerate(pairs if counts else [None, *pairs]):
        windows = (
            [(a, b) for a, b in permutations(WINDOWS, 2) if matching(a, b)]
            if pair
            else [(a, None) for a in WINDOWS]
        )
        options = {
            f"{'N' if counts else 'H'}{i}_{j}_{r}": Formula(select, reduce, a, pair, b)
            for j, (a, b) in enumerate(windows)
            for r, reduce in enumerate(reducers)
        }
        flow = program(options)
        name = pair.call if pair else "direct"

        if not check.check(flow)["ok"]:
            missing[name] = "type"
            continue
        try:
            values = execute(flow, samples)
        except (ValueError, StepFailed, TypeError, OverflowError):
            missing[name] = "runtime"
            continue
        rows.update({k: [r[k] for r in values] for k in options})
        variants.update(options)
    rejected = Counter()
    keep = {}
    group = {}
    for k, vec in rows.items():
        if counts:
            original, scaled, _ = np.split(np.array(vec), 3)
            if (
                not np.array_equal(original, scaled)
                or not np.all(original == np.floor(original))
                or np.min(original) < 0
            ):
                rejected["count"] += 1
                continue
            test = "ordered" if np.ptp(vec) > 0 else "constant"
        else:
            test = outcome(vec)
        if test not in ("reversal", "ordered"):
            rejected[test] += 1
            continue

        x = np.array(vec)
        token = tuple(np.round(x / x[np.argmax(np.abs(x))], 8))
        key = group.setdefault(token, k)
        if key == k:
            keep[k] = variants[k]
        else:
            rejected["same_on_probes"] += 1
    info = {
        "table": hashlib.sha256(path.read_bytes()).hexdigest(),
        "selector": select.call,
        "pairs": [x.call for x in pairs],
        "checked": len(rows),
        "rejected": dict(rejected),
        "not_run": missing,
        "kept": len(keep),
        "probe_size": len(samples),
        "formulas": {key: asdict(value) for key, value in keep.items()},
    }
    return keep, info

def predict(formulas, vectors):
    if not all(len(a) in SIZES for a in vectors):
        raise ValueError("Size outside tested domain")
    return [
        {k: round(v, 9) for k, v in row.items()}
        for row in execute(program(formulas), vectors)
    ]

if __name__ == "__main__":
    formulas, report = generate()
    print({k: v for k, v in report.items() if k != "formulas"})
    print("steps", len(program(formulas)["steps"]))

def describe(key, item, columns):
    def window(a):
        lo, hi = ("" if v is None else str(v) for v in a)
        return f"[{lo}:{hi}]"

    windows = [item.a] + ([item.b] if item.b else [])
    ops = (
        [item.select] * len(windows)
        + ([item.pair] if item.pair else [])
        + [item.reduce]
    )
    return {
        "id": key,
        "steps": [x.call for x in ops],
        "meaning": [" / ".join(window(w) for w in windows)]
        + [x.words[:88] for x in ops[len(windows) :]],
        "windows": windows,
        **({"quantity": "count"} if key.startswith("N") else {}),
        "values": [round(x, 7) for x in columns[key]],
    }

def challenge(vectors, known, predicted, votes):
    """Pick an unseen permutation of a known vector on which challengers disagree.

    Count distinct verdict patterns rather than aliases of the same calculation.
    Never infer physical equality from approximate numbers.
    """
    signatures = [tuple(sorted(v)) for v in vectors]
    options = []
    for j, v in enumerate(vectors):
        if j in known or str(j + 1) not in predicted:
            continue
        opposing = votes(j, predicted[str(j + 1)] == "NG")
        if not opposing:
            continue
        partner = next(
            (
                i
                for i in sorted(known)
                if signatures[i] == signatures[j] and tuple(vectors[i]) != tuple(v)
            ),
            None,
        )
        if partner is not None:
            options.append((-opposing, j, partner))
    if options:
        count, index, partner = min(options)
        return {
            "n": index + 1,
            "other_n": partner + 1,
            "expected": predicted[str(index + 1)],
            "opposing": -count,
        }
    return None
