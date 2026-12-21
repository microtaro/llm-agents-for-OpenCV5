"""English labels for one saved flow. No translation of identifiers or observations."""

import re
from functools import cache

from agent_app.screen_words import operation_words

from . import export_words, plan_conditions

JAPANESE = re.compile(r"[ぁ-ヿ㐀-鿿々〇]")

@cache
def _shared():

    words = {}
    for example in export_words._examples().values():
        for source, target in example["words"].items():
            if words.setdefault(source, target) != target:
                words[source] = None
    return words

def _fields(flow, plan):
    """Only display fields. Never inspect source code, paths, input values or OCR data."""
    for i, (name, ref) in enumerate((flow.get("results") or {}).items(), 1):
        yield (
            name,
            f"Output {i} ({ref})"
            if isinstance(ref, str) and re.fullmatch(r"@\d+", ref)
            else f"Output {i}",
        )
    steps = flow.get("steps") or []
    names = {}
    for i, step in enumerate(steps, 1):
        if not isinstance(step, dict):
            continue
        fn = step.get("call") or step.get("code") or f"Step {i}"
        if not isinstance(fn, str) or JAPANESE.search(fn):
            fn = f"Step {i}"
        yield step.get("does"), fn
        for ref, spec in (step.get("outputs") or {}).items():
            names[ref] = fn
            if isinstance(spec, dict):
                yield spec.get("does"), _spec(spec, ref)

    linked = set()
    for i, s in enumerate(flow.get("sections") or [], 1):
        if not isinstance(s, dict):
            continue
        label = f"Stage {i}"
        yield s.get("name"), label
        calls = dict.fromkeys(
            names[ref] for ref in s.get("steps") or [] if ref in names
        )
        yield s.get("does"), " → ".join(calls) or label
        for ref, spec in (s.get("gives") or {}).items():
            if isinstance(spec, dict):
                yield spec.get("does"), _spec(spec, ref)
        for j, rule in enumerate(s.get("rules") or [], 1):
            yield rule, f"{label} · Rule {j}"
        for field in ("assumes", "expects"):
            for item in s.get(field) or []:
                if isinstance(item, dict):
                    yield item.get("why"), f"{label} · {item.get('on') or 'Check'}"
        linked.update(s.get("keeps") or [])
    for i, departure in enumerate(plan_conditions.departures(flow), 1):
        linked.add(departure.get("from"))
        for key in ("instead", "why"):
            yield departure.get(key), f"Plan exception {i}"
    if linked and plan:
        for i, item in enumerate(plan_conditions.conditions(plan), 1):
            if item["id"] in linked:
                yield item["words"], f"Plan condition {i}"
    for label in (plan or {}).get("label_definitions") or []:
        for i, attr in enumerate(label.get("attributes") or [], 1):
            yield attr.get("name"), f"Attribute {i}"

def _spec(spec, ref):
    kind = spec.get("info")
    return (
        kind.replace("_", " ").capitalize()
        if isinstance(kind, str) and kind
        else str(ref)
    )

def labels(flow, plan, example=None):
    """Known translations are available synchronously, including when the model is offline."""
    known, pending = {}, {}
    for text, fallback in _fields(flow, plan):
        if not isinstance(text, str) or not JAPANESE.search(text):
            continue
        if text in known or text in pending:
            continue
        catalog = export_words._examples().get(example, {}).get("words", {})
        match = catalog.get(text) or _shared().get(text) or operation_words().get(text)
        if match:
            known[text] = match
        else:
            pending[text] = (
                fallback if not JAPANESE.search(fallback) else "Saved description"
            )
    return {"known": known, "pending": pending}

def requests(labels):

    wanted = []
    remaining = 16000
    for text in labels["pending"]:
        if len(text) <= min(remaining, 1600) and len(wanted) < 128:
            wanted.append(text)
            remaining -= len(text)
    return wanted

def translations(wanted, rows):
    """Bind each response to an offered field. Ignore malformed or ambiguous entries."""
    result = {}
    seen = set()
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        n, text = row.get("id"), row.get("text")
        if type(n) is not int or not 1 <= n <= len(wanted):
            continue
        key = wanted[n - 1]
        if n in seen:
            result.pop(key, None)
            continue
        seen.add(n)
        if (
            isinstance(text, str)
            and 0 < len(text.strip()) <= 2400
            and not JAPANESE.search(text)
        ):
            result[key] = text.strip()
    return result
