import json
import sqlite3
from functools import lru_cache

import cv2
import numpy as np

from ..table.table import TABLES
from . import check, component_counts

STATUSES = {
    "stopped": "ロジックの中の関数で止まった",
    "no_input": "必要な値がロジックに来ていない（無い、または前のロジックが止まったか期待を満たさない）",
    "assumption": "入力は来たが、仮定が成り立たない",
    "unmet": "入力は来て仮定も成り立つが、出力が期待を満たさない",
    "passed": "測った確かめがすべて成り立つ",
    "unchecked": "測れる確かめが無い",
}
FAILING = ("stopped", "no_input", "assumption", "unmet")

BIMODAL_ETA = 0.76

BORDER = 0.02

GRID = 4

def _array(value):
    if isinstance(value, np.ndarray):
        return value
    return None

def _plane(value):
    """A value as one plane of numbers (a BGR image as gray), or None."""
    a = _array(value)
    if a is None or a.size == 0:
        return None
    if a.ndim == 3 and a.shape[2] == 1:
        a = a[:, :, 0]
    if a.ndim == 3 and a.shape[2] in (3, 4) and a.dtype == np.uint8:
        a = cv2.cvtColor(
            a, cv2.COLOR_BGRA2GRAY if a.shape[2] == 4 else cv2.COLOR_BGR2GRAY
        )
    if a.ndim != 2:
        return None
    return a

def _gray_u8(value):
    """A plane as 8 bit (a float or 16 bit plane scaled from its range), or None."""
    a = _plane(value)
    if a is None:
        return None
    if a.dtype == np.uint8:
        return a
    a = a.astype(np.float64)
    if not np.isfinite(a).all():
        return None
    low, high = float(a.min()), float(a.max())
    if high <= low:
        return np.zeros(a.shape, np.uint8)
    return ((a - low) * (255.0 / (high - low))).round().astype(np.uint8)

def _otsu(gray):
    """(threshold, eta: the share of the variance Otsu's split explains, means below/above)."""
    t, _ = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    v = gray.astype(np.float64).ravel()
    total = v.var()
    low, high = v[v <= t], v[v > t]
    if total == 0 or not len(low) or not len(high):
        return t, 0.0, float(v.mean()), float(v.mean())
    w0, w1 = len(low) / len(v), len(high) / len(v)
    between = w0 * w1 * (low.mean() - high.mean()) ** 2
    return t, float(between / total), float(low.mean()), float(high.mean())

def _border(gray):
    k = max(1, round(min(gray.shape) * BORDER))
    return np.concatenate(
        [gray[:k].ravel(), gray[-k:].ravel(), gray[:, :k].ravel(), gray[:, -k:].ravel()]
    )

def _contrast(value):
    gray = _gray_u8(value)
    if gray is None:
        return None, {"why": "濃淡の画像ではない"}
    _, eta, _, _ = _otsu(gray)
    return eta > BIMODAL_ETA, {"eta": round(eta, 3), "bound": BIMODAL_ETA}

def _two_valued(gray):
    """Why a plane has no parts and background to tell apart, or None."""
    return {"why": "濃淡が1つしかない"} if gray.min() == gray.max() else None

def _polarity(value):
    gray = _gray_u8(value)
    if gray is None:
        return None, {"why": "濃淡の画像ではない"}
    if flat := _two_valued(gray):
        return None, flat
    t, _, _, _ = _otsu(gray)
    edge = float(np.median(_border(gray)))
    return edge <= t, {"edge_median": round(edge, 1), "otsu": round(float(t), 1)}

def _lighting(value):
    """Whether one threshold over the whole image parts the background from the parts: the
    background (Otsu's class on the edge's side) varies over the cells less than half the gap
    between the two classes."""
    gray = _gray_u8(value)
    if gray is None:
        return None, {"why": "濃淡の画像ではない"}
    if flat := _two_valued(gray):
        return None, flat
    t, _, low, high = _otsu(gray)
    dark_background = float(np.median(_border(gray))) <= t
    background = gray <= t if dark_background else gray > t
    h, w = gray.shape
    medians = []
    for i in range(GRID):
        for j in range(GRID):
            cell = (
                slice(i * h // GRID, (i + 1) * h // GRID),
                slice(j * w // GRID, (j + 1) * w // GRID),
            )
            pixels = gray[cell][background[cell]]
            if pixels.size >= 0.05 * gray[cell].size:
                medians.append(float(np.median(pixels)))
    if len(medians) < 2:
        return None, {"why": "背景の見える区画が足りない"}
    spread, gap = max(medians) - min(medians), abs(high - low)
    return spread < gap / 2, {
        "background_spread": round(spread, 1),
        "half_gap": round(gap / 2, 1),
        "cells": len(medians),
    }

def _nesting(value):
    a = _plane(value)
    if a is None:
        return None, {"why": "マスクではない"}
    mask = (a > 0).astype(np.uint8)
    _, hierarchy = cv2.findContours(mask, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
    nested = 0
    if hierarchy is not None:
        parents = hierarchy[0][:, 3]
        for i in range(len(parents)):
            depth, p = 0, parents[i]
            while p >= 0:
                depth, p = depth + 1, parents[p]
            nested += depth >= 2
    return nested == 0, {"parts_in_holes": nested}

def _flip(measure):
    def flipped(value):
        holds, measured = measure(value)
        return (None if holds is None else not holds), measured

    return flipped

ASSUMPTIONS = {
    "contrast=bimodal": ("画素値のヒストグラムが二峰性", _contrast),
    "contrast=not_bimodal": ("画素値のヒストグラムが二峰性でない", _flip(_contrast)),
    "polarity=bright_objects": (
        "部品が背景より明るい（画像の縁を背景とみる）",
        _polarity,
    ),
    "polarity=dark_objects": (
        "部品が背景より暗い（画像の縁を背景とみる）",
        _flip(_polarity),
    ),
    "lighting=uniform_lighting": (
        "照明が一様で、1つのしきい値で部品と背景を分けられる",
        _lighting,
    ),
    "lighting=uneven_lighting": (
        "照明ムラがあり、場所によって背景の明るさが違う",
        _flip(_lighting),
    ),
    "nesting=no_nested_parts": ("穴の中に部品がない", _nesting),
    "nesting=has_nested_parts": ("穴の中に部品がある", _flip(_nesting)),
}

def _count(value):
    if isinstance(value, (list, tuple)) or (
        isinstance(value, np.ndarray) and value.ndim == 1
    ):
        return len(value), None
    return None, "一覧ではない"

def _components(value):
    a = _plane(value)
    if a is None:
        return None, "1面の画像ではない"
    n, _ = cv2.connectedComponents((a > 0).astype(np.uint8), connectivity=8)
    return n - 1, None

def _fraction(value):
    a = _array(value)
    if a is None or a.size == 0:
        return None, "画像ではない"
    plane = a if a.ndim == 2 else np.any(a != 0, axis=tuple(range(2, a.ndim)))
    return round(float(np.count_nonzero(plane)) / plane.size, 4), None

def _value(value):
    if isinstance(value, np.ndarray) and value.size == 1:
        value = value.item()
    if isinstance(value, np.generic):
        value = value.item()
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return value, None
    return None, "1つの数ではない"

MEASURES = {
    "count": (
        "一覧の個数（部品ごとと確認できた出力、輪郭・箱・切り出した画像の数、1次元配列の長さ）",
        _count,
    ),
    "components": ("マスクの白いつながりの数（8近傍）", _components),
    "fraction": ("画像の0でない画素の割合", _fraction),
    "value": ("1つの数の値", _value),
}

@lru_cache(maxsize=1)
def _table():
    db = sqlite3.connect(f"file:{TABLES.semantic}?mode=ro", uri=True)
    try:
        words = {row[0] for row in db.execute("SELECT id FROM purpose")}
        purposes = {}
        for pid, word in db.execute(
            "SELECT provides_id, purpose_id FROM provides_purpose"
        ):
            purposes.setdefault(pid, set()).add(word)
        conditions = {}
        for cid, text in db.execute(
            "SELECT id, applicability FROM call WHERE applicability LIKE '%attributes%'"
        ):
            for c in json.loads(text):
                for axis, term in (c.get("attributes") or {}).items():
                    conditions.setdefault(cid, []).append((c["port"], f"{axis}={term}"))
    finally:
        db.close()
    return words, purposes, conditions

def purpose_words():
    return set(_table()[0])

@lru_cache(maxsize=1)
def purpose_meanings():
    """{purpose word: its meaning} (ontology.json purpose)."""
    db = sqlite3.connect(f"file:{TABLES.semantic}?mode=ro", uri=True)
    try:
        return dict(db.execute("SELECT id, meaning FROM purpose"))
    finally:
        db.close()

def _calls(steps):
    """Every call step of steps, inside blocks too."""
    for step in steps:
        if not isinstance(step, dict):
            continue
        if "call" in step:
            yield step
        yield from _calls(step.get("steps") or [])

def output_purposes(output):
    """Registered purposes of one table output, independent of the section's prose."""
    return _table()[1].get(output, set())

def _step_words(step):
    words = set()
    for output in (step.get("outputs") or {}).values():
        words |= output_purposes(output)
    return words

def table_assumptions(step):
    """[(ref, attribute=value, why)] the table assumes of the values an outermost call step
    takes: its call's applicability, on the value given to that port."""
    _, _, conditions = _table()
    inputs = step.get("inputs") or {}
    return [
        (inputs[port], term, f"表の適用条件: {step['call']}.{port}")
        for port, term in conditions.get(step.get("call"), [])
        if term in ASSUMPTIONS and isinstance(inputs.get(port), str)
    ]

def _number(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool)

def problems(flow):
    """What a section says of its tools, assumptions and expectations, checked: the words are
    the table's and the measures known, each refers to a value it takes or gives, and its calls
    keep to the tools it uses. These refuse a run, as the outline's do."""
    out = []
    words = None
    for k, section in enumerate(flow.get("sections") or []):
        if not isinstance(section, dict):
            continue
        at = f"sections[{k}] ({section.get('name')})"
        bounded = check.bounded(section)
        takes = set(section.get("takes") or []) if bounded else None
        gives = set(section.get("gives") or {}) if bounded else None
        uses = section.get("uses")
        if uses is not None:
            words = words if words is not None else purpose_words()
            if not isinstance(uses, list) or not all(isinstance(u, str) for u in uses):
                out.append(f"{at}.uses: a list of purpose words (v_purpose)")
                uses = None
            elif unknown := [u for u in uses if u not in words]:
                out.append(
                    f"{at}.uses: {', '.join(unknown)} is no purpose word of the table"
                    f" ({', '.join(sorted(words))})"
                )
                uses = None
        if uses:
            for step in _calls(check.section_steps(flow, section)):
                said = _step_words(step)
                if said and not said & set(uses):
                    out.append(
                        f"{at}: {', '.join(check.step_refs(step))} ({step['call']}) is a tool"
                        f" for {', '.join(sorted(said))}; the section uses"
                        f" {', '.join(uses)} (change the tool, or the section's uses with"
                        " the person)"
                    )
        for i, a in enumerate(section.get("assumes") or []):
            where = f"{at}.assumes[{i}]"
            if not isinstance(a, dict) or set(a) - {"on", "is", "why"}:
                out.append(
                    f'{where}: {{"on": a ref it takes, "is": "attribute=value"}}'
                )
                continue
            if a.get("is") not in ASSUMPTIONS:
                out.append(
                    f"{where}.is: {a.get('is')!r} cannot be measured; one of"
                    f" {', '.join(ASSUMPTIONS)}"
                )
            if takes is not None and a.get("on") not in takes:
                out.append(
                    f"{where}.on: {a.get('on')!r} is not a value the section takes"
                )
        for i, e in enumerate(section.get("expects") or []):
            where = f"{at}.expects[{i}]"
            if not isinstance(e, dict) or set(e) - {
                "on",
                "measure",
                "min",
                "max",
                "why",
            }:
                out.append(
                    f'{where}: {{"on": a ref it gives, "measure": ..., "min"?: n, "max"?: n}}'
                )
                continue
            if e.get("measure") not in MEASURES:
                out.append(
                    f"{where}.measure: {e.get('measure')!r}; one of {', '.join(MEASURES)}"
                )
            if gives is not None and e.get("on") not in gives:
                out.append(
                    f"{where}.on: {e.get('on')!r} is not a value the section gives"
                )
            low, high = e.get("min"), e.get("max")
            if (low is None and high is None) or not all(
                x is None or _number(x) for x in (low, high)
            ):
                out.append(f"{where}: min, max or both, numbers")
            elif low is not None and high is not None and low > high:
                out.append(f"{where}: min is above max")
        for key in ("assumes", "expects"):
            if key in section and not isinstance(section[key], list):
                out.append(f"{at}.{key}: a list")
    return out

def watched(flow):
    """The refs a run keeps a copy of as they are made: what the sections take and give, and
    what their assumptions are measured on."""
    refs = set()
    for section in flow.get("sections") or []:
        if not isinstance(section, dict):
            continue
        refs |= set(section.get("takes") or []) | set(section.get("gives") or {})
        refs |= {
            a.get("on") for a in section.get("assumes") or [] if isinstance(a, dict)
        }
        refs |= {
            e.get("on") for e in section.get("expects") or [] if isinstance(e, dict)
        }
        for step in check.section_steps(flow, section):
            if "call" in step:
                refs |= {ref for ref, _, _ in table_assumptions(step)}
    return {r for r in refs if isinstance(r, str)}

def snapshot(value):
    """A copy that a later step writing in place does not change."""
    if isinstance(value, np.ndarray):
        return value.copy()
    if isinstance(value, list):
        return [snapshot(v) for v in value]
    if isinstance(value, tuple):
        return tuple(snapshot(v) for v in value)
    return value

def _assume(seen, ref, term, why):
    meaning, measure = ASSUMPTIONS[term]
    if ref not in seen:
        return {
            "kind": "assumes",
            "on": ref,
            "is": term,
            "why": why,
            "holds": None,
            "measured": {"why": "値が無い"},
        }
    try:
        holds, measured = measure(seen[ref])
    except cv2.error as exc:
        holds, measured = None, {"why": f"測れない: {exc.err}"}
    return {
        "kind": "assumes",
        "on": ref,
        "is": term,
        "meaning": meaning,
        "why": why,
        "holds": holds,
        "measured": measured,
    }

def _expect(seen, e, spec=None, *, program=None):
    out = {"kind": "expects", "on": e["on"], "measure": e["measure"]}
    out |= {k: e[k] for k in ("min", "max") if e.get(k) is not None}
    if e["on"] not in seen:
        return out | {"holds": False, "value": None, "why": "値が無い"}
    actual = seen[e["on"]]
    axis = (
        component_counts.producer(program, e["on"], spec)
        if program and e["measure"] == "count"
        else None
    )
    if axis:
        value = component_counts.count(actual, {**spec, "component_axis": axis})
        why = "部品ごとの出力と型または形が違う"
        out["component_axis"] = axis

    elif (
        e["measure"] == "count"
        and (spec or {}).get("info") == "bbox"
        and isinstance(actual, np.ndarray)
        and actual.ndim == 2
        and actual.shape[1] == 4
    ):
        value, why = len(actual), None
    else:
        value, why = MEASURES[e["measure"]][1](actual)
    if value is None:
        return out | {"holds": False, "value": None, "why": f"測れない: {why}"}
    holds = (e.get("min") is None or value >= e["min"]) and (
        e.get("max") is None or value <= e["max"]
    )
    return out | {"holds": holds, "value": value}

def judge(flow, seen, stopped=None):
    """{section id: {"status", "checks"}} of one image: seen, the values watched() named as they
    were made (a value not made is not in it); stopped, the refs of the step a refusal stopped
    at (None: the image ran through)."""
    out = {}
    right = set(flow.get("inputs") or {})
    stopped = set(stopped or ())
    for section in flow.get("sections") or []:
        if not isinstance(section, dict):
            continue
        sid = str(section.get("id"))
        steps = check.section_steps(flow, section)
        mine = set().union(*(check.within(s) for s in steps)) if steps else set()
        checks = []
        for a in section.get("assumes") or []:
            if isinstance(a, dict) and a.get("is") in ASSUMPTIONS:
                checks.append(
                    _assume(seen, a["on"], a["is"], a.get("why") or "枠の仮定")
                )
        for step in steps:
            if "call" in step:

                for ref, term, why in table_assumptions(step):
                    checks.append(_assume(seen, ref, term, why))
        for e in section.get("expects") or []:
            if isinstance(e, dict) and e.get("measure") in MEASURES and e.get("on"):
                checks.append(
                    _expect(
                        seen, e, (section.get("gives") or {}).get(e["on"]), program=flow
                    )
                )
        takes = section.get("takes") or []
        came = [r for r in takes if isinstance(r, str) and r in seen and r in right]
        if stopped & mine:
            status = "stopped"
        elif check.bounded(section) and len(came) < len(takes):
            status = "no_input"
        elif any(c["kind"] == "assumes" and c["holds"] is False for c in checks):
            status = "assumption"
        elif any(c["kind"] == "expects" and c["holds"] is False for c in checks):
            status = "unmet"
        elif any(c["holds"] is not None for c in checks):
            status = "passed"
        else:
            status = "unchecked"
        if status not in ("stopped", "no_input") and not any(
            c["kind"] == "expects" and c["holds"] is False for c in checks
        ):

            right |= {r for r in section.get("gives") or {} if r in seen}
        out[sid] = {
            "status": status,
            "checks": checks,
            **(
                {"missing": [r for r in takes if r not in came]}
                if status == "no_input"
                else {}
            ),
        }
    return out

def summary(flow, by_image):
    """[{id, name, counts: {status: n}, images: {failing status: [image ids]}}] of a run:
    by_image, {image id: judge(...)}."""
    out = []
    sections = [s for s in flow.get("sections") or [] if isinstance(s, dict)]
    if not sections:
        ids = dict.fromkeys(sid for verdicts in by_image.values() for sid in verdicts)
        sections = [{"id": sid} for sid in ids]
    for section in sections:
        sid = str(section.get("id"))
        counts, images = {}, {}
        for image_id, verdicts in by_image.items():
            status = (verdicts.get(sid) or {}).get("status")
            if status is None:
                continue
            counts[status] = counts.get(status, 0) + 1
            if status in FAILING:
                images.setdefault(status, []).append(image_id)
        out.append(
            {
                "id": sid,
                "name": section.get("name") or "",
                "counts": counts,
                "images": images,
            }
        )
    return out
