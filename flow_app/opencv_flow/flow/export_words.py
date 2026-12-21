"""Names for readers of a download. The saved flow, files and lookup keys keep their identity."""

import json
from functools import cache
from pathlib import Path

from agent_app.screen_words import DICTIONARY

from . import store

@cache
def _examples():
    return json.loads((DICTIONARY / "examples.en.json").read_text(encoding="utf-8"))

def example_words(db, dataset, en):
    key = store.example_key(db, dataset) if en else None
    if not key or key not in _examples():
        return {}, {}
    return _example_names(key)

@cache
def _example_names(key):

    from . import examples

    words = _examples()[key]["words"]
    if key not in examples.EXAMPLES:
        return words, {}
    attributes = {
        attr["name"]: words[attr["name"]]
        for item in json.loads(examples._source(key))
        for label in item["plan"].get("label_definitions") or []
        for attr in label.get("attributes") or []
        if attr["name"] in words
    }
    return words, attributes

def output_names(keys, words):
    """An edited example may already use one of the English names. Never merge columns."""
    names = {k: words.get(k, k) for k in keys}
    if len(set(names.values())) != len(names):
        return {k: k for k in names}
    return names

@cache
def _runtime():

    return json.loads(
        Path(__file__).with_name("runtime.en.json").read_text(encoding="utf-8")
    )

def english_runtime(source):
    for original, english in _runtime().items():
        if original in source:
            source = source.replace(
                json.dumps(original, ensure_ascii=False),
                json.dumps(english, ensure_ascii=False),
            )
    return source

def _condition(value):
    if value is True:
        return "default case"
    if value is False:
        return "never"
    if not isinstance(value, dict):
        return json.dumps(value, ensure_ascii=False)
    if len(value) == 1:
        key, operand = next(iter(value.items()))
        if key in ("self", "arg"):
            return str(operand)
        if key in ("any", "all"):
            return (
                "("
                + (" or " if key == "any" else " and ").join(map(_condition, operand))
                + ")"
            )
        if key == "not":
            return "not (" + _condition(operand) + ")"
        signs = {
            "in": "in",
            "eq": "=",
            "ge": ">=",
            "le": "<=",
            "gt": ">",
            "lt": "<",
            "ne": "!=",
        }
        if key in signs and isinstance(operand, list) and len(operand) == 2:
            return f"{_condition(operand[0])} {signs[key]} {_condition(operand[1])}"
    return json.dumps(value, ensure_ascii=False, sort_keys=True)

def english_ports(ports):
    """Keep the actual predicates, derive English warnings from them.
    Omit the catalog authors' source notes, retaining the file and line references.
    Work on an independent JSON copy, never the live shared call table.
    """
    copy = json.loads(json.dumps(ports))
    for alternatives in copy.values():
        for spec in alternatives:
            contract = spec.get("dtype_contract") or {}
            for evidence in contract.get("implementation") or []:
                if isinstance(evidence, dict):
                    evidence.pop("note", None)
            for case in contract.get("cases") or []:
                if "label" in case:
                    case["label"] = _condition(case["when"])
    return copy
