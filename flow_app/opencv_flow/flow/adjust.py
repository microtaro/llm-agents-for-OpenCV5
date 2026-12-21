"""One address and domain for a number, shared by previews, trials and replay.

@ref identifies a step. input:name identifies a single shared, typed constant,
regardless of how many ports read it. Resolve all addresses on the original
before applying a combination so its meaning does not depend on edit order.
"""

import copy
import math
from dataclasses import dataclass

import numpy as np

from ..table import table
from . import check

def step_at(steps, ref):
    """The step that makes ref, inside blocks too, or None."""
    for step in steps or []:
        if not isinstance(step, dict):
            continue
        if ref in check.step_refs(step):
            return step
        found = step_at(step.get("steps"), ref)
        if found is not None:
            return found
    return None

def number(value):
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and (isinstance(value, int) or math.isfinite(value))
    )

def _place(args, arg):

    name, dot, index = arg.partition(".")
    if dot and (not index or not index.isascii() or not index.isdigit()):
        raise ValueError(f"Invalid element of an argument: {arg!r}")
    given = args.get(name)
    if index:
        if not index.isdigit() or not isinstance(given, list):
            raise ValueError(f"{arg!r}: an element of a list, e.g. lowerb.1")
        i = int(index)
        if i >= len(given) or not number(given[i]):
            raise ValueError(f"{arg!r}: {name} has no number at {i}")
        return name, i, "element"
    if isinstance(given, list) and given and all(number(v) for v in given):
        if len(set(given)) > 1:
            raise ValueError(
                f"{arg!r} is {given}: move one of them ({name}.0, ...), or make them equal"
            )
        return name, None, "together"
    return name, None, "number"

def _get(args, place):
    name, i, how = place
    given = args.get(name)
    return given[i] if how == "element" else given[0] if how == "together" else given

def _set(args, place, value):
    name, i, how = place
    if how == "element":
        args[name][i] = value
    elif how == "together":
        args[name] = [value] * len(args[name])
    else:
        args[name] = value

def constant(name, spec):
    """Only actual numbers, never a file, image, tagged ROI or a nested array."""
    if not isinstance(spec, dict) or spec.get("dtype") == "bool":
        return None
    value = spec.get("value")
    if not (
        number(value)
        or (
            isinstance(value, list) and 0 < len(value) <= 32 and all(map(number, value))
        )
    ):
        return None
    if len(name) > 506:
        return None
    low = high = None
    dtype = table.DTYPES.get(spec.get("dtype"))
    integer = False
    if dtype:
        integer = np.issubdtype(dtype, np.integer)
        if integer:
            limits = np.iinfo(dtype)
            low, high = int(limits.min), int(limits.max)
        else:
            limit = float(np.finfo(dtype).max)
            low, high = -limit, limit
    bounds = spec.get("range")
    if isinstance(bounds, list) and len(bounds) == 2 and all(map(number, bounds)):
        low = max(low, bounds[0]) if low is not None else bounds[0]
        high = min(high, bounds[1]) if high is not None else bounds[1]
    return {
        "at": "input:" + name,
        "name": name,
        "value": value,
        "integer": integer,
        "low": low,
        "high": high,
        "info": spec.get("info"),
        "dtype": spec.get("dtype"),
    }

def constants(flow):
    """List each numeric source and its actual consumers. One address is
    shared even when several sections read the same value."""
    targets = {
        key: target | {"uses": []}
        for key, spec in (flow.get("inputs") or {}).items()
        if (target := constant(key, spec))
    }
    if not targets:
        return {}

    def walk(steps):
        for step in steps or []:
            if not isinstance(step, dict):
                continue
            refs = check.step_refs(step)
            if refs and (step.get("call") or step.get("code")):
                for port, name in (step.get("inputs") or {}).items():
                    if isinstance(name, str) and name in targets:
                        targets[name]["uses"].append({"step": refs[0], "port": port})
            walk(step.get("steps"))

    walk(flow.get("steps"))
    return {name: target for name, target in targets.items() if target["uses"]}

@dataclass
class Bound:
    at: str
    arg: str
    args: dict
    place: tuple
    fixed: dict | None = None

    @property
    def written(self):
        return _get(self.args, self.place)

    def checked(self, value):
        if not number(value):
            raise ValueError(f"{self.at} {self.arg}: {value!r} is not a finite number")
        if self.fixed:
            f = self.fixed
            if (
                (f["integer"] and not float(value).is_integer())
                or (f["low"] is not None and value < f["low"])
                or (f["high"] is not None and value > f["high"])
            ):
                raise ValueError(
                    f"{self.at} {self.arg}: {value} is outside {f['dtype']} [{f['low']}, {f['high']}]"
                )
        return (
            int(value)
            if (isinstance(self.written, int) or (self.fixed and self.fixed["integer"]))
            and float(value).is_integer()
            else value
        )

def bind(flow, at, arg):
    fixed = None
    if at.startswith("input:"):
        key = at.removeprefix("input:")
        args = flow.get("inputs", {}).get(key)
        fixed = constants(flow).get(key)
        if not fixed or arg.partition(".")[0] != "value":
            raise ValueError(f"{at} {arg}: choose a numeric fixed input")
        if isinstance(fixed["value"], list) and "." not in arg:
            raise ValueError(f"{at}: choose an element (value.0, ...)")
    else:
        step = step_at(flow.get("steps"), at)
        if step is None:
            raise ValueError(f"no step makes {at!r}")
        args = step.get("args") or {}
    place = _place(args, arg)
    found = Bound(at, arg, args, place, fixed)
    if not number(found.written):
        raise ValueError(f"{at}: {arg!r} is no number given in the step's args")
    return found

def together(flow, moved):
    taken = {}
    targets = []
    for m in moved:
        bound = bind(flow, m["at"], m["arg"])
        name, index, _ = bound.place
        seen = taken.setdefault((id(bound.args), name), set())
        if index in seen or None in seen or (index is None and seen):
            raise ValueError(
                "An argument cannot be both held and varied, or held twice"
            )
        seen.add(index)
        targets.append(bound)
    return targets

def with_values(flow, moved):
    out = copy.deepcopy(flow)
    for target, item in zip(together(out, moved), moved, strict=True):
        _set(target.args, target.place, target.checked(item["value"]))
    return out
