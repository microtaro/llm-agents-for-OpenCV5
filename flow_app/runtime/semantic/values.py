"""Attribute constraints shared by the table queries and the flow executor."""

from numeric import (
    complete,
    cv_arg_inherits,
    input_problem,
    numeric_key,
    output_dtype,
    output_shape,
    range_basis,
    rule_result,
)
from quantization import quantization_result
from type_conditions import CHANNELS_BY_INFO, UNKNOWN, port_value

def value(info, unit, attrs=None):
    return {"info": info, "unit": unit, "attrs": attrs or {}}

def identity(spec):
    return spec["info"], spec.get("unit"), tuple(sorted(spec["attrs"].items()))

def concrete_identity(spec, ranges=True):
    if not ranges:
        return identity(spec)
    shape = spec.get("shape")
    return (
        *identity(spec),
        *numeric_key(spec),
        tuple(spec.get("kernel_weights", ())),
        None if shape is None else tuple(shape),
        spec.get("_quantization"),
        spec.get("item_dtypes"),
    )

def from_identity(key):
    info, unit, attrs, *numeric = key
    spec = value(info, unit, dict(attrs))
    if numeric:
        dtype, interval, kernel, shape, quantization, members = numeric
        if dtype is not None or interval:
            spec.update(dtype=dtype, range=interval or None)
        if kernel:
            spec["kernel_weights"] = kernel
        if shape is not None:
            spec["shape"] = shape
        if quantization is not None:
            spec["_quantization"] = quantization
        if members is not None:
            spec["item_dtypes"] = members
    return spec

def value_key(spec):
    suffix = ",".join(f"{name}={v}" for name, v in sorted(spec["attrs"].items()))
    return f"{spec['info']}[{spec.get('unit') or '*'}]" + (
        "{" + suffix + "}" if suffix else ""
    )

def match_attrs(pattern, actual, bindings):
    """Unify input attributes. Missing attributes cannot satisfy a precondition."""
    if not pattern:
        return bindings
    bound = dict(bindings)
    for name, term in pattern.items():
        if name not in actual:
            return None
        concrete = actual[name]
        if term.startswith("$"):
            if bound.setdefault(term, concrete) != concrete:
                return None
        elif term != concrete:
            return None
    return bound

def matches(facts, actual, wanted):
    return (
        facts.is_a(actual["info"], wanted["info"])
        and wanted.get("unit") in (None, actual["unit"])
        and match_attrs(wanted.get("attrs", {}), actual["attrs"], {}) is not None
        and (wanted.get("dtype") is None or wanted["dtype"] == actual.get("dtype"))
        and (
            wanted.get("shape") is None
            or actual.get("shape") is not None
            and tuple(wanted["shape"]) == actual["shape"]
        )
        and (
            wanted.get("range") is None
            or (
                actual.get("range") is not None
                and wanted["range"][0]
                <= actual["range"][0]
                <= actual["range"][1]
                <= wanted["range"][1]
            )
        )
    )

def input_unit(spec):
    return spec["unit_id"] or ("image" if spec["applies"] == "whole" else None)

def output_requested(provided, attrs, arguments):

    return (
        not provided.get("when_dtype")
        or provided["call_id"] in arguments
        or bool(provided["attributes"].keys() & attrs.keys())
    )

def image_shape(info, spec, *, opencv):
    shape = spec["shape"]
    channels = CHANNELS_BY_INFO[info]
    if port_value(spec, "dims") != 2 or port_value(spec, "channels") != channels:
        return None
    return tuple(shape[:2] if opencv and channels == 1 else shape)

def bind_input(facts, spec, actual, bindings, args=None):
    if not facts.is_a(actual["info"], spec["info_id"]) or input_unit(spec) not in (
        None,
        actual["unit"],
    ):
        return None
    if input_problem(spec, actual, args):
        return None
    attrs = actual["attrs"]
    if basis := range_basis(spec, actual):
        attrs = basis | attrs
    return match_attrs(spec["attributes"], attrs, bindings)

def effect(
    provided,
    inputs,
    bindings,
    ports,
    *,
    facts=None,
    call=None,
    args=None,
    warnings=None,
    ranges=True,
    track_dtype=False,
):
    if (
        provided["when_port"]
        and ports[provided["when_port"]]["info_id"] != provided["when_info"]
    ):
        return None
    attrs = {}
    for port, names in provided["inherit_attrs"].items():
        attrs.update(
            (name, attr)
            for name, attr in inputs[port]["attrs"].items()
            if name in names
        )
    attrs.update(
        (name, bindings[term] if term.startswith("$") else term)
        for name, term in provided["attributes"].items()
    )
    unit = provided["unit_id"]
    if unit == "inherit":
        unit = next(
            inputs[port]["unit"]
            for port, spec in ports.items()
            if spec["applies"] == "each"
        )
    result = value(provided["info_id"], unit, attrs)
    if facts is None:
        return result
    if not ranges and provided.get("when_dtype"):
        inputs = {port: complete(facts, actual) for port, actual in inputs.items()}
    result = complete(facts, result)
    return numeric_effect(
        call, provided, result, inputs, args or {}, warnings, ranges, track_dtype
    )

def numeric_effect(
    call, provided, result, inputs, args, warnings=None, ranges=True, track_dtype=False
):
    rule = provided.get("numeric_rule")
    if dtype := provided.get("when_dtype"):
        src = inputs[provided["when_port"]]
        if (
            src.get("dtype") != dtype
            or output_dtype(rule, inputs, rule.get("defaults", {}) | args, None)
            != dtype
        ):
            return None
        if src.get("shape") is not None:
            shape = image_shape(
                provided["info_id"], src, opencv=call["kind"] == "opencv"
            )
            predicted = output_shape(rule, inputs, rule.get("defaults", {}) | args)
            if (
                shape is None
                or predicted not in (None, shape)
                or any(
                    port_value(inputs[p], "mat_shape")
                    not in (UNKNOWN, port_value(src, "mat_shape"))
                    for p in rule.get("same_mat_shape", ())
                )
            ):
                return None
            result = result | {"shape": shape}
    if rule:
        result = rule_result(call, rule, result, inputs, args, warnings, ranges=ranges)
    if result is not None and ranges:
        result = quantization_result(call, rule, result, inputs, args, warnings)
    if (
        (track_dtype or warnings is not None)
        and result is not None
        and not result.get("dtype")
    ):
        result = result | {"_dtype_origins": dtype_origins(rule, inputs, args)}
    return result

def declared_value(facts, spec):
    value = complete(facts, spec)
    return value if value.get("dtype") else value | {"_dtype_origins": ("input",)}

class OriginMismatch(ValueError):
    """Two otherwise compatible values cannot refer to the same observation."""

def trace_origins(call, inputs, sources, invocation):
    """Apply the same provenance constraints during search and final type checking."""
    execution = call["execution"] or {}

    def resolve(path):
        if path == "#":
            return invocation
        port, _, attr = path.partition(".")
        if not attr:
            return sources[port], inputs[port]["attrs"].get("frame")
        try:
            return inputs[port]["_lineage"][attr]
        except KeyError:
            raise OriginMismatch(
                f"{call['id']}: {port} の由来 {attr} を確認できません"
            ) from None

    if (
        (resource := execution.get("artifact"))
        and "output" not in resource
        and not resource.get("anonymous")
    ):
        resolve(resource["port"] + ".saved")
    roles = execution.get("frames", {})
    for path, expected in roles.items():
        _, frame = resolve(path)
        if frame in roles.values() and frame != expected:
            raise OriginMismatch(
                f"{call['id']}: {path} の入力元は {expected} です（現在は {frame}）"
            )
    for left, right in execution.get("same", ()):
        if resolve(left) != resolve(right):
            raise OriginMismatch(
                f"{call['id']}: {left} と {right} の入力元が一致しません"
            )
    for left, right in execution.get("distinct", ()):
        if resolve(left) == resolve(right):
            raise OriginMismatch(
                f"{call['id']}: {left} と {right} は異なる入力元を指定してください"
            )
    return {
        output: {k: resolve(path) for k, path in links.items()}
        for output, links in execution.get("origins", {}).items()
    }

def public_value(spec):
    internal = {"_dtype_origins", "_lineage"}
    if internal.intersection(spec):
        return {key: val for key, val in spec.items() if key not in internal}
    return spec

def dtype_origins(rule, inputs, args):
    if not rule:
        return ("row",)
    mode = rule["dtype"]
    selected = ()
    if mode == "cv_arg":
        if cv_arg_inherits(rule, (rule.get("defaults", {}) | args).get(rule["arg"])):
            selected = (rule.get("source", "src"),)
    elif mode in ("same", "by_source", "reduction", "collection_item"):
        selected = (rule.get("source", "src"),)
    elif mode == "last_or_source":
        selected = (rule["source"], rule["collection"])
    elif mode in ("promote", "cv_arithmetic", "result_type", "collection"):
        selected = rule["ports"]
    origins = {
        origin
        for port in selected
        if port in inputs and not inputs[port].get("dtype")
        for origin in inputs[port].get("_dtype_origins", ("row",))
    }
    return tuple(sorted(origins)) if origins else ("row",)

def condition_results(facts, conditions, inputs):
    results = []
    for condition in conditions:
        port = condition.get("port")
        actual = inputs.get(port, {}).get("attrs", {})
        for axis, expected in condition.get("attributes", {}).items():
            observed = actual.get(axis)
            status = (
                "assumed"
                if observed is None
                else "met"
                if observed == expected
                else "mismatch"
            )
            results.append(
                {
                    "axis": axis,
                    "expected": expected,
                    "actual": observed,
                    "note": facts.attributes[axis][expected],
                    "status": status,
                }
            )
        if "note" in condition:
            results.append({"note": condition["note"], "status": "assumed"})
    return results

def ranking(conditions, stages, unused=0, warnings=()):

    conditions = list({tuple(c.items()): c for c in conditions}.values())
    warnings = list({tuple(w.items()): w for w in warnings}.values())
    estimates = [w for w in warnings if w["kind"] == "quantization_bound"]
    result = {
        "unused_stages": unused,
        "condition_mismatches": sum(c["status"] == "mismatch" for c in conditions),
        "assumptions": sum(c["status"] == "assumed" for c in conditions),
        "stages": stages,
        "applicability": conditions,
        "numeric_warnings": [w for w in warnings if w["kind"] != "quantization_bound"],
    }
    if estimates:
        result["quantization_bounds"] = estimates
    return result

def rank_key(reason):
    warnings = reason.get("numeric_warnings", ())
    return (
        sum(w["kind"] == "wrap" for w in warnings),
        len(warnings),
        reason["condition_mismatches"],
        reason["unused_stages"],
        reason["assumptions"],
        reason["stages"],
    )
