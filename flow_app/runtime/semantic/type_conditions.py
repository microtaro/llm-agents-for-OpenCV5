"""Evaluate the ordered dtype cases stored in call_input.dtype_contract."""

import math
import operator
from functools import lru_cache

import cv2

UNKNOWN = object()

CHANNELS_BY_INFO = {
    "gray_image": 1,
    "gray_u16_image": 1,
    "gray_float_image": 1,
    "gray_float64_image": 1,
    "single_channel_array": 1,
    "floating_plane": 1,
    "floating_pair": 2,
    "region_mask": 1,
    "operation_mask": 1,
    "edge_map": 1,
    "label_image": 1,
    "markers": 1,
    "bgr_image": 3,
    "bgr_u16_image": 3,
    "float_color_image": 3,
}

TESTS = {
    "divisible": lambda value, divisor: value % divisor == 0,
    "eq": operator.eq,
    "ne": operator.ne,
    "lt": operator.lt,
    "le": operator.le,
    "ge": operator.ge,
    "in": lambda value, choices: value in choices,
}

@lru_cache(maxsize=512)
def cv_constant(name):
    return getattr(cv2, name[4:])

def constant(value):
    if isinstance(value, str) and value.startswith("cv2."):
        return cv_constant(value)
    if isinstance(value, dict) and value.keys() == {"flags"}:
        bits = 0
        for flag in value["flags"]:
            bits |= constant(flag)
        return bits
    return value

def channels(shape):

    if len(shape) == 3 and 1 <= shape[2] <= 512:
        return shape[2]
    return 1

def port_value(spec, field):
    if not spec:
        return UNKNOWN
    if field == "dtype":
        if spec.get("dtype") == "s64":
            return cv_array_dtype(spec) or UNKNOWN
        return spec.get("dtype") or UNKNOWN
    if field == "s64_narrows":
        if spec.get("dtype") != "s64":
            return False
        dtype = cv_array_dtype(spec)
        return UNKNOWN if dtype is None else dtype == "s32"
    if field == "continuous":
        return spec.get(field, UNKNOWN)
    shape = spec.get("shape")
    if shape is None:
        if field == "channels":
            return CHANNELS_BY_INFO.get(spec.get("info"), UNKNOWN)
        return UNKNOWN
    if field == "mat_shape":
        dims = port_value(spec, "dims")
        return tuple(shape[:dims]), port_value(spec, "channels")
    if field == "area":
        return math.prod(shape)
    if field == "channels":
        return spec.get("channels", channels(shape))
    if field == "dims":
        return spec.get("dims", len(shape) - (len(shape) == 3 and 1 <= shape[2] <= 512))
    if field == "mat_total":
        return math.prod(shape[: port_value(spec, "dims")])
    if field in ("height", "width"):
        return shape[field == "width"] if len(shape) >= 2 else UNKNOWN
    raise ValueError(f"不明な配列の条件 {field}")

def cv_array_dtype(spec):
    """Predict the binding's value-dependent int64 narrowing."""
    dtype = spec.get("dtype")
    if dtype != "s64":
        return dtype
    bounds = spec.get("range")
    if bounds is None:
        return None
    lo, hi = -(1 << 31), (1 << 31) - 1
    if lo <= bounds[0] <= bounds[1] <= hi:
        return "s32"
    if bounds[1] < lo or bounds[0] > hi or spec.get("measured_range"):
        return "s64"
    return None

def operand(term, args, inputs, actual):
    if isinstance(term, list):
        return tuple(operand(v, args, inputs, actual) for v in term)
    if not isinstance(term, dict):
        return constant(term)
    if "arg" in term:
        value = args.get(term["arg"], term.get("default", UNKNOWN))
        if value is UNKNOWN:
            return UNKNOWN
        value = constant(value)
        if isinstance(value, list):
            value = tuple(value)
        if "mask" in term:
            return value & term["mask"] if type(value) is int else UNKNOWN
        if "axis" in term:
            i = term["axis"]
            return value[i] if isinstance(value, tuple) and len(value) > i else UNKNOWN
        if term.get("area"):
            return (
                math.prod(value)
                if isinstance(value, tuple) and all(type(n) is int for n in value)
                else UNKNOWN
            )
        if term.get("odd"):
            return value % 2 == 1 if type(value) is int else False
        return value
    if "port" in term:
        return port_value(inputs.get(term["port"]), term["field"])
    if "self" in term:
        return port_value(actual, term["self"])
    if "scaled" in term:
        length, scale = operand(term["scaled"], args, inputs, actual)
        return (
            round(length * scale)
            if type(length) is int
            and type(scale) in (int, float)
            and math.isfinite(scale)
            else UNKNOWN
        )
    if "times" in term:
        value, factor = operand(term["times"], args, inputs, actual)
        return UNKNOWN if value is UNKNOWN else value * factor
    raise ValueError(f"不明な条件の値 {term}")

def condition(when, args, inputs, actual):
    if isinstance(when, bool):
        return when
    op, measures = next(iter(when.items()))
    if op == "not":
        result = condition(measures, args, inputs, actual)
        return None if result is None else not result
    if op == "fractional_reduction":
        src, dst = operand(measures, args, inputs, actual)
        if UNKNOWN in (*src, *dst):
            return None
        return all(0 < d <= s for s, d in zip(src, dst, strict=True)) and any(
            s % d for s, d in zip(src, dst, strict=True)
        )
    if op in ("all", "any"):
        end = op == "any"
        unknown = False
        for child in measures:
            result = condition(child, args, inputs, actual)
            if result is end:
                return end
            unknown |= result is None
        return None if unknown else not end
    a, b = (operand(term, args, inputs, actual) for term in measures)
    if a is UNKNOWN or b is UNKNOWN:
        return None
    try:
        return TESTS[op](a, b)
    except TypeError:
        return None

def specialize(when, args):
    """Resolve fixed arguments once, during the build."""
    result = condition(when, args, {}, {})
    if result is not None:
        return result
    op, children = next(iter(when.items()))
    if op in ("all", "any"):
        neutral = op == "all"
        pending = [
            c for c in (specialize(w, args) for w in children) if c is not neutral
        ]
        return pending[0] if len(pending) == 1 else {op: pending}
    if op == "not":
        return {"not": specialize(children, args)}

    return {op: [specialize_operand(term, args) for term in children]}

def specialize_operand(term, args):
    if isinstance(term, list):
        return [specialize_operand(t, args) for t in term]
    value = operand(term, args, {}, {})
    return term if value is UNKNOWN else value

def references_port(condition):
    if isinstance(condition, dict):
        return "port" in condition or any(
            references_port(v) for v in condition.values()
        )
    if isinstance(condition, (list, tuple)):
        return any(references_port(v) for v in condition)
    return False

def referenced_args(when):
    if isinstance(when, dict):
        if "arg" in when:
            yield when["arg"]
        else:
            for value in when.values():
                yield from referenced_args(value)
    elif isinstance(when, (list, tuple)):
        for item in when:
            yield from referenced_args(item)

def decision(cases, dtype, args, inputs, actual):
    """Return False for a definite rejection, None when branches disagree."""
    possible = set()
    for case in cases:
        when = condition(case["when"], args, inputs, actual)
        if when is False or (when is None and case.get("known_only")):
            continue
        accept = case["accepts"]
        rejects = case.get("rejects", ())
        possible.add((accept is None or dtype in accept) and dtype not in rejects)
        if len(possible) == 2:
            return None
        if when is True:
            return possible.pop()
    return True

def warning(spec, dtype, call_id):
    accepted = tuple(
        row["label"]
        for row in spec["dtype_contract"]["cases"]
        if (row["accepts"] is None or dtype in row["accepts"])
        and dtype not in row.get("rejects", ())
    )
    return {
        "kind": "conditional_input_dtype",
        "call": call_id,
        "port": spec["port"],
        "dtype": dtype,
        "accepted_when": accepted,
        "reason": f"{spec['port']} の dtype={dtype} は引数や入力の形・型しだいで受け付けない。"
        + "受け付ける条件 "
        + "／".join(accepted),
    }
