"""Threshold version space over actual measurements. No knowledge of inspection rules."""

from __future__ import annotations

import math
from dataclasses import dataclass

def eligible(specs, rows):
    """One scalar per image, finite throughout. No inferred column based on a display name."""
    out = {}
    for k, s in specs.items():
        if s.get("info") != "numeric_scalar":
            continue
        values = [r.get(k) for r in rows]
        if all(type(v) in (int, float) and math.isfinite(v) for v in values):
            out[k] = tuple(values)
    return out

@dataclass(frozen=True)
class Candidate:
    column: str
    high: bool
    pattern: tuple[bool, ...]

    @property
    def rule(self):
        return self.column, self.high

def whole(columns):
    """Every possible ranking cut. Ties cannot be separated by a threshold."""
    if not columns:
        return ()
    assert len({len(a) for a in columns.values()}) == 1
    out = []
    for name, values in columns.items():
        for high in (True, False):
            sign = 1 if high else -1
            scored = [v * sign for v in values]
            for threshold in sorted(set(scored)) + [math.inf]:
                out.append(Candidate(name, high, tuple(x >= threshold for x in scored)))
    return tuple(out)

def keep(candidates, known):
    return tuple(
        c for c in candidates if all(c.pattern[i] == v for i, v in known.items())
    )

def interval(values, high, known):
    sign = 1 if high else -1
    left = max((sign * values[i] for i, y in known.items() if not y), default=None)
    right = min((sign * values[i] for i, y in known.items() if y), default=None)
    if left is not None and right is not None and left >= right:
        return None
    return {
        "ok_edge": left * sign if left is not None else None,
        "ng_edge": right * sign if right is not None else None,
    }

def middle(columns, known):
    """A single guess for each viable direction, using only the initial answers."""
    if len(set(known.values())) != 2:
        return ()
    out = []
    for name, values in columns.items():
        for high in (True, False):
            endpoints = interval(values, high, known)
            if endpoints is not None:
                threshold = (endpoints["ok_edge"] + endpoints["ng_edge"]) / 2
                sign = 1 if high else -1
                out.append(
                    Candidate(
                        name, high, tuple(sign * x >= sign * threshold for x in values)
                    )
                )
    return tuple(out)

def counts(pool):
    return len({c.pattern for c in pool}), len({c.rule for c in pool})

def options(pool, known):
    if not pool:
        return []
    choices = []
    for i in range(len(pool[0].pattern)):
        if i in known:
            continue
        ok, ng = (
            counts(tuple(c for c in pool if c.pattern[i] == answer))
            for answer in (False, True)
        )
        if not ok[0] or not ng[0]:
            continue
        choices.append(
            {
                "n": i + 1,
                "ok": ok,
                "ng": ng,
                "worst": max(ok[0], ng[0]),
                "rules": max(ok[1], ng[1]),
            }
        )
    return sorted(choices, key=lambda x: (x["worst"], x["rules"], x["n"]))

def estimate(columns, known):
    """Serve the human or the AI the same evidence. Keys of known are zero-based."""
    pool = keep(whole(columns), known)
    choices = options(pool, known)
    alive = [
        {
            "column": name,
            "ng": "high" if high else "low",
            **interval(columns[name], high, known),
        }
        for name, high in sorted({c.rule for c in pool})
    ]
    choices_at = {q["n"] for q in choices}
    decided = (
        {
            str(i + 1): "NG" if v else "OK"
            for i, v in enumerate(pool[0].pattern)
            if i not in known and i + 1 not in choices_at
        }
        if pool
        else {}
    )
    return {
        "patterns": counts(pool)[0],
        "consistent": alive,
        "excluded": sorted(set(columns) - {c.column for c in pool}),
        "determined": decided,
        "ask": choices[0]["n"] if choices else None,
        "choices": choices,
        "status": "conflict" if not pool else "ambiguous" if choices else "agreement",
    }
