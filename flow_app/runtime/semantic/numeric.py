"""Numeric contracts shared by exploration, static validation and execution."""

import math
import operator
from functools import cache, lru_cache

import cv2
import numpy as np
from operations import REDUCTIONS
from type_conditions import cv_array_dtype, decision, warning

NAMES = {
    "u8": "uint8",
    "s8": "int8",
    "u16": "uint16",
    "s16": "int16",
    "u32": "uint32",
    "s32": "int32",
    "u64": "uint64",
    "s64": "int64",
    "f16": "float16",
    "f32": "float32",
    "f64": "float64",
    "bool": "bool",
}
TYPES = {name: np.dtype(native) for name, native in NAMES.items()}
FROM_NUMPY = {dtype: name for name, dtype in TYPES.items()}
FROM_CV = {
    cv2.CV_8U: "u8",
    cv2.CV_8S: "s8",
    cv2.CV_16U: "u16",
    cv2.CV_16S: "s16",
    cv2.CV_32U: "u32",
    cv2.CV_32S: "s32",
    cv2.CV_64U: "u64",
    cv2.CV_64S: "s64",
    cv2.CV_16F: "f16",
    cv2.CV_32F: "f32",
    cv2.CV_64F: "f64",
    cv2.CV_Bool: "bool",
}
CV_MAT_DEPTH_MASK = (1 << 5) - 1
DEPTH_AXES = ("decode_depth", "response_depth", "hanning_depth")
LIMITS = {"bool": (0, 1)}
for name, dtype in TYPES.items():
    if dtype.kind in "ui":
        limit = np.iinfo(dtype)
        LIMITS[name] = (int(limit.min), int(limit.max))
    elif dtype.kind == "f":
        limit = np.finfo(dtype)
        LIMITS[name] = (float(limit.min), float(limit.max))

COMPARE = {
    "eq": operator.eq,
    "ne": operator.ne,
    "lt": operator.lt,
    "le": operator.le,
    "gt": operator.gt,
    "ge": operator.ge,
}
INVERT = {"eq": "ne", "ne": "eq", "lt": "ge", "le": "gt", "gt": "le", "ge": "lt"}
WIDEN = {
    source: tuple(
        target
        for target, dst in TYPES.items()
        if target != source
        and (
            src.kind in "uib"
            and dst.kind in "ui"
            and LIMITS[target][0] <= LIMITS[source][0]
            and LIMITS[source][1] <= LIMITS[target][1]
            or dst.kind == "f"
            and np.can_cast(src, dst, casting="safe")
            and (src.kind not in "ui" or src.itemsize < 8)
        )
    )
    for source, src in TYPES.items()
}

def legacy_dtype(attrs):
    if not (
        "decode_depth" in attrs or "response_depth" in attrs or "hanning_depth" in attrs
    ):
        return None
    known = {
        NAMES_REVERSE.get(attrs[axis], attrs[axis])
        for axis in DEPTH_AXES
        if attrs.get(axis) not in (None, "source")
    }
    if len(known) > 1:
        raise ValueError(f"深さ属性が一致しない {attrs}")
    return next(iter(known), None)

NAMES_REVERSE = {native: name for name, native in NAMES.items()}

def attach(spec, dtype, interval=None):
    return spec | {
        "dtype": dtype,
        "range": interval if interval is not None else LIMITS.get(dtype),
    }

def validate_numeric(spec):
    dtype = spec.get("dtype")
    if dtype is not None and (not isinstance(dtype, str) or dtype not in TYPES):
        raise ValueError(f"不明な配列の型 {dtype}")
    members = spec.get("item_dtypes")
    if members is not None and (
        not isinstance(members, (tuple, list))
        or any(
            x is not None and (not isinstance(x, str) or x not in TYPES)
            for x in members
        )
        or dtype
        and any(x != dtype for x in members)
    ):
        raise ValueError(f"集合の要素型が不正 {members}")
    if (legacy := legacy_dtype(spec["attrs"])) and dtype and legacy != dtype:
        raise ValueError(f"深さ属性 {legacy} と dtype={dtype} が一致しない")
    if (weights := spec.get("kernel_weights")) is not None and (
        not isinstance(weights, (list, tuple))
        or not weights
        or not all(finite_number(x) for x in weights)
    ):
        raise ValueError("kernel_weights に有限なカーネル係数を平坦な列で指定する")
    if (shape := spec.get("shape")) is not None and (
        not isinstance(shape, (list, tuple))
        or not all(type(n) is int and n >= 0 for n in shape)
    ):
        raise ValueError("shape に配列の各軸の長さを指定する")
    interval = spec.get("range")
    if interval is None:
        return
    if (
        not isinstance(interval, (list, tuple))
        or len(interval) != 2
        or not all(finite_number(x) for x in interval)
        or interval[0] > interval[1]
        or (dtype and outside(interval, LIMITS[dtype]))
    ):
        raise ValueError(f"配列の範囲が不正 {spec}")

def finite_number(x):
    return type(x) is int or (type(x) is float and math.isfinite(x))

def numeric_key(spec):
    return spec.get("dtype"), tuple(spec["range"]) if spec.get(
        "range"
    ) is not None else ()

def complete(facts, spec):
    if isinstance(spec.get("shape"), list):
        spec = spec | {"shape": tuple(spec["shape"])}
    if isinstance(spec.get("item_dtypes"), list):
        spec = spec | {"item_dtypes": tuple(spec["item_dtypes"])}
    if (
        "dtype" in spec
        and spec.get("range") is not None
        and isinstance(spec["range"], tuple)
    ):
        return spec
    if (
        not facts.info[spec["info"]].get("array_value")
        and "dtype" not in spec
        and "range" not in spec
    ):
        return spec
    legacy = legacy_dtype(spec["attrs"])
    default = facts.info[spec["info"]].get("default_dtype")
    dtype = spec.get("dtype") or legacy or default
    interval = spec.get("range")
    return attach(
        spec,
        dtype,
        tuple(interval) if isinstance(interval, (list, tuple)) else interval,
    )

def outside(interval, limits):
    return interval[0] < limits[0] or interval[1] > limits[1]

def input_problem(spec, actual, args=None, inputs=None, warnings=None, call_id=None):
    dtype = actual.get("dtype")
    if not dtype:
        return None
    contract = spec.get("dtype_contract") or {}
    effective_dtype = (
        cv_array_dtype(actual) if dtype == "s64" and contract.get("opencv") else dtype
    )
    if cases := contract.get("cases"):
        if inputs is None and contract.get("linked_ports"):
            return None
        if effective_dtype is None:

            if all(
                decision(cases, depth, args or {}, inputs or {}, actual) is False
                for depth in ("s64", "s32")
            ):
                return f"{spec['port']} の dtype=s64 を受け付けない（s32 に変換された場合も不可）"
            return None
        dtype = effective_dtype
        result = (
            cases[0]["accepts"] is None or dtype in cases[0]["accepts"]
            if len(cases) == 1 and "rejects" not in cases[0]
            else decision(cases, dtype, args or {}, inputs or {}, actual)
        )
        if result is None and warnings is not None:
            warnings.append(warning(spec, dtype, call_id))
        if result is False:
            return f"{spec['port']} の dtype={dtype} を受け付けない（引数・入力の形や型の条件）"
        return None

    if effective_dtype is None:
        return None
    dtype = effective_dtype
    if (by_ksize := contract.get("by_ksize")) and args:
        width = args.get("ksize")
        contract = by_ksize.get(
            str(width), by_ksize["7"] if type(width) is int and width >= 7 else {}
        )
    if (
        "required" in contract and dtype not in contract["required"]
    ) or dtype in contract.get("rejected", ()):
        return f"{spec['port']} の dtype={dtype} を受け付けない"
    return None

def linked_input_problem(call, inputs, specs, args, warnings=None):
    if not call.get("checks_linked_dtype") and (
        warnings is None or not call.get("checks_conditional_dtype")
    ):
        return None
    for port, spec in specs.items():
        contract = spec["dtype_contract"]
        if not contract.get("linked_ports") and not (
            warnings is not None and len(contract.get("cases", ())) > 1
        ):
            continue
        if problem := input_problem(
            spec, inputs[port], args, inputs, warnings, call["id"]
        ):
            return problem
    return None

def range_basis(spec, actual):
    basis = (spec.get("dtype_contract") or {}).get("range_basis")
    if (
        basis
        and (interval := actual.get("range")) is not None
        and actual.get("dtype") in basis["dtypes"]
        and not outside(interval, basis["range"])
    ):
        return basis["attributes"]
    return {}

def cv_depth(arg):
    if isinstance(arg, str) and arg.startswith("cv2.CV_"):
        arg = getattr(cv2, arg.removeprefix("cv2."), None)
    return (
        FROM_CV.get(arg & CV_MAT_DEPTH_MASK) if type(arg) is int and arg >= 0 else None
    )

def cv_same_depth_problem(call, inputs, args):
    rule = call.get("numeric_rule") or {}
    if not rule.get("same_operands") or cv_depth(args.get("dtype")):
        return None
    dtypes = {inputs[p].get("dtype") for p in ("src1", "src2") if p in inputs}
    if len(dtypes - {None}) > 1:
        return "src1 と src2 は同じ dtype が必要"
    return None

def implicit_narrowing(call, inputs, args):
    """Legacy casts remain callable, but cannot supply an ungrounded conversion."""
    rule = call.get("numeric_rule") or {}
    if rule.get("op") != "cast" or rule.get("dtype") != "numpy_arg":
        return False
    src = inputs["src"].get("dtype")
    dst = output_dtype(rule, inputs, args, None)
    return src and dst and src != dst and dst not in WIDEN.get(src, ())

def abs_interval(bounds):
    lo, hi = bounds
    return (0 if lo <= 0 <= hi else min(abs(lo), abs(hi))), max(abs(lo), abs(hi))

def scale(bounds, factor):
    return tuple(sorted((bounds[0] * factor, bounds[1] * factor)))

def binary_interval(op, left, right):
    if op == "add":
        return left[0] + right[0], left[1] + right[1]
    if op in ("subtract", "absdiff", "positive_diff"):
        diff = (left[0] - right[1], left[1] - right[0])
        return abs_interval(diff) if op == "absdiff" else diff
    if op == "divide" and right[0] <= 0 <= right[1]:
        return None
    fn = operator.truediv if op == "divide" else operator.mul
    ends = [fn(a, b) for a in left for b in right]
    return min(ends), max(ends)

def literal_interval(value):
    if type(value) is bool or finite_number(value):
        return value, value
    if (
        isinstance(value, (tuple, list))
        and value
        and all(type(x) is bool or finite_number(x) for x in value)
    ):
        return min(value), max(value)
    return None

def relation(op, lhs, rhs):
    if op in ("eq", "ne"):
        known = (
            False
            if lhs[1] < rhs[0] or rhs[1] < lhs[0]
            else (True if lhs[0] == lhs[1] == rhs[0] == rhs[1] else None)
        )
        return known if op == "eq" or known is None else not known
    if op in ("gt", "ge"):
        lhs, rhs, op = rhs, lhs, {"gt": "lt", "ge": "le"}[op]
    test = COMPARE[op]
    if test(lhs[1], rhs[0]):
        return True
    if not test(lhs[0], rhs[1]):
        return False
    return None

@lru_cache(maxsize=128)
def derivative_kernel(op, dx, dy, size):
    if op == "laplacian":
        if size == 1:
            return 4.0, -4.0
        x, y = cv2.getDerivKernels(2, 0, size, ktype=cv2.CV_64F)
        xx = y @ x.T
        kernel = xx + xx.T
    else:
        x, y = cv2.getDerivKernels(
            dx, dy, -1 if op == "scharr" else size, ktype=cv2.CV_64F
        )
        kernel = y @ x.T
    return float(kernel[kernel > 0].sum()), float(kernel[kernel < 0].sum())

@lru_cache(maxsize=128)
def numpy_dtype(op, lhs, rhs, literal_type):
    if lhs is None or rhs is None and literal_type is None:
        return None
    if literal_type:
        pair = [
            TYPES[lhs],
            {"int": int, "float": float, "bool": TYPES["bool"]}[
                literal_type.lstrip("-")
            ],
        ]
        if literal_type.startswith("-"):
            pair.reverse()
    else:
        pair = [TYPES[lhs], TYPES[rhs]]
    try:
        ufunc = getattr(np, "true_divide" if op == "divide" else op)
        return FROM_NUMPY.get(ufunc.resolve_dtypes((*pair, None))[-1])
    except TypeError:
        return None

@cache
def reduction_dtype(op, dtype):
    if dtype is None:
        return None
    return FROM_NUMPY.get(REDUCTIONS[op](np.zeros(1, dtype=TYPES[dtype])).dtype)

def axes_for(shape, axis):
    ndim = len(shape)
    if axis is None:
        return tuple(range(ndim))
    if type(axis) is int:
        if not ndim and axis in (-1, 0):
            return ()
        axis = (axis,)
    if not isinstance(axis, (list, tuple)) or any(
        type(i) is not int or not -ndim <= i < ndim for i in axis
    ):
        return None
    axes = tuple(i % ndim for i in axis)
    return axes if len(set(axes)) == len(axes) else None

def output_shape(rule, inputs, args):
    mode = rule.get("shape")
    src = inputs.get(rule.get("source", "src"), {}).get("shape")
    if mode == "reduction":
        if rule.get("scalar"):
            return ()
        if src is not None and "axis" in args and "keepdims" in args:
            axes = axes_for(src, args["axis"])
            if axes is not None:
                return tuple(
                    1 if i in axes else n
                    for i, n in enumerate(src)
                    if i not in axes or args["keepdims"]
                )
    elif mode == "broadcast":
        if any(inputs[p].get("shape") is None for p in rule["ports"] if p in inputs):
            return None
        shapes = [
            inputs[p].get("shape")
            if p in inputs
            else np.shape(args[p])
            if p in args
            else None
            for p in rule["ports"]
        ]
        if all(shape is not None for shape in shapes):
            try:
                return np.broadcast_shapes(*shapes)
            except ValueError:
                pass
    elif mode == "same":
        return src
    elif mode == "permutation" and src is not None and "order" in args:
        order = axes_for(src, args["order"])
        if order is not None and len(order) == len(src):
            return tuple(src[i] for i in order)
    return None

def cv_arg_inherits(rule, arg):
    return arg == -1 or rule.get("any_negative") and type(arg) is int and arg < 0

@lru_cache(maxsize=128)
def cv_arithmetic_depth(left, right):
    """The CPU common depth used by min, max and absdiff in OpenCV 5.1."""
    if left == right or None in (left, right):
        return left or right
    a, b = TYPES[left], TYPES[right]
    if "f" in (a.kind, b.kind):
        size = max(a.itemsize, b.itemsize)
        if size >= 8 or any(d.kind in "iu" and d.itemsize >= 4 for d in (a, b)):
            return "f64"
        return (
            "f32"
            if size >= 4 or any(d.kind in "iu" and d.itemsize == 2 for d in (a, b))
            else "f16"
        )
    if a.kind == "b":
        return right
    if b.kind == "b":
        return left
    if a.kind == b.kind:
        return left if a.itemsize >= b.itemsize else right
    signed, unsigned = (a, b) if a.kind == "i" else (b, a)
    size = max(signed.itemsize, unsigned.itemsize * 2)
    return f"s{size * 8}" if size <= 8 else "f64"

def output_dtype(rule, inputs, args, fallback):
    source = rule.get("source", "src")
    src = inputs.get(source, {}).get("dtype")
    mode = rule["dtype"]
    if mode == "fixed":
        return rule["target"]
    if mode == "same":
        return src or fallback
    if mode == "by_source":
        return rule["targets"].get(src) if src else None
    if mode == "cv_arithmetic":
        left, right = (cv_array_dtype(inputs.get(p, {})) for p in rule["ports"])
        if any(
            port in inputs and dtype is None
            for port, dtype in zip(rule["ports"], (left, right), strict=True)
        ):
            return None
        return cv_arithmetic_depth(left, right)
    if mode == "cv_arg":
        arg = args.get(rule["arg"])
        if rule.get("source_dtypes_by_target"):
            return src if cv_arg_inherits(rule, arg) else cv_depth(arg)
        return (
            (src or fallback)
            if cv_arg_inherits(rule, arg)
            else cv_depth(arg) or fallback
        )
    if mode == "numpy_arg":
        if rule.get("inherits_if_omitted") and args.get("dtype") is None:
            return src
        return (
            NAMES_REVERSE.get(args.get("dtype"))
            if isinstance(args.get("dtype"), str)
            else None
        )
    if mode == "promote":
        lhs, rhs = (inputs.get(port, {}).get("dtype") for port in rule["ports"])
        types = [
            type(args[p]).__name__ if type(args.get(p)) in (int, float, bool) else None
            for p in rule["ports"]
        ]
        if lhs is None and rhs and types[0]:
            return numpy_dtype(rule["op"], rhs, None, "-" + types[0])
        return numpy_dtype(rule["op"], lhs, rhs, types[1])
    if mode == "reduction":
        return reduction_dtype(rule["op"], src)
    if mode == "collection_item":
        members = inputs.get(source, {}).get("item_dtypes")
        index = args.get("index")
        if members and type(index) is int and -len(members) <= index < len(members):
            return members[index]
        return src
    if mode == "last_or_source":
        collection = inputs.get(rule["collection"], {})
        members = collection.get("item_dtypes")
        if members is not None:
            return members[-1] if members else src
        return src if src == collection.get("dtype") else None
    if mode == "result_type":
        if len(rule["ports"]) == 1:
            collection = inputs.get(rule["ports"][0], {})
            members = collection.get("item_dtypes") or (collection.get("dtype"),)
        else:
            members = tuple(inputs.get(port, {}).get("dtype") for port in rule["ports"])
        return result_type(members)
    return fallback

@lru_cache(maxsize=128)
def result_type(members):
    if members and None not in members:
        return FROM_NUMPY.get(np.result_type(*(TYPES[name] for name in members)))
    return None

def collection_result(rule, spec, inputs):
    members = []
    for port in rule["ports"]:
        if port not in inputs:
            continue
        actual = inputs[port]
        if port in ("arrays", "images"):
            if actual.get("item_dtypes") is None:
                return attach(spec, None)
            members.extend(actual["item_dtypes"])
        else:
            members.append(actual.get("dtype"))
    dtype = members[0] if members and all(d == members[0] for d in members) else None
    return attach(spec | {"item_dtypes": tuple(members)}, dtype)

def linear_interval(bounds, pos, neg, delta=0):
    return (
        bounds[0] * pos + bounds[1] * neg + delta,
        bounds[1] * pos + bounds[0] * neg + delta,
    )

@lru_cache(maxsize=128)
def comparison_float_type(a, b):
    args = tuple(TYPES[p] if isinstance(p, str) else p for p in (a, b))
    try:
        dtype = np.less_equal.resolve_dtypes((*args, None))[0]
    except TypeError:
        return None
    return dtype.type if dtype.kind == "f" else None

def calculation(rule, inputs, args, dtype):
    """Return the mathematical interval and, for comparisons, a constant truth value."""
    op = rule["op"]
    if rule.get("bounds") is not None:
        return tuple(rule["bounds"]), None
    src = rule.get("source", "src")

    def bounds(name):
        return (
            inputs[name].get("range")
            if name in inputs
            else literal_interval(args.get(name))
        )

    x = bounds(src)
    params = rule.get("ports", ())
    if op in COMPARE:
        a, b = (bounds(port) for port in params)
        if rule.get("numpy") and a is not None and b is not None:
            dtypes = [
                inputs[p].get("dtype") if p in inputs else type(args.get(p))
                for p in params
            ]
            if None in dtypes:
                a = None
            elif convert := comparison_float_type(*dtypes):
                a, b = (
                    tuple(float(convert(x)) for x in interval) for interval in (a, b)
                )
        truth = relation(op, a, b) if a is not None and b is not None else None
        hi = 1 if dtype == "bool" else 255
        return (hi if truth is True else 0, 0 if truth is False else hi), truth
    if op == "in_range":
        if len(params) != 2 or x is None:
            return (0, 255), None
        lower, upper = (bounds(port) for port in params)
        if lower is None or upper is None:
            return (0, 255), None
        lo, hi = relation("ge", x, lower), relation("le", x, upper)
        truth = (
            False if False in (lo, hi) else True if lo is True and hi is True else None
        )
        return (255 if truth is True else 0, 0 if truth is False else 255), truth
    if op.startswith("threshold_"):
        cutoff = None if rule.get("automatic") else bounds("thresh")
        flavor = op.removeprefix("threshold_")
        pred = "le" if flavor.endswith("_inv") else "gt"
        truth = (
            relation(pred, x, cutoff) if x is not None and cutoff is not None else None
        )
        if flavor.startswith("binary"):
            maximum = args.get("maxval", args.get("maxValue", 255))
            if type(maximum) not in (float, int):
                return None, truth
            value = maximum if truth is True else 0 if truth is False else None
            return (
                (value, value) if value is not None else tuple(sorted((0, maximum)))
            ), truth
        if x is None:
            return None, truth
        if flavor == "trunc":
            return (
                (min(x[0], cutoff[0]), min(x[1], cutoff[1])) if cutoff else None
            ), truth
        if truth is False:
            return (0, 0), truth
        return (x if truth else (min(x[0], 0), max(x[1], 0))), truth
    if op in (
        "add",
        "subtract",
        "multiply",
        "divide",
        "absdiff",
        "positive_diff",
        "weighted",
        "scale_add",
    ):
        a, b = (bounds(port) for port in params)
        if a is None or b is None:
            return None, None
        if op in ("weighted", "scale_add"):
            alpha, beta = args.get("alpha"), args.get("beta", 1)
            if (
                alpha is None
                or beta is None
                or op == "weighted"
                and "gamma" not in args
            ):
                return None, None
            return binary_interval(
                "add",
                binary_interval("add", scale(a, alpha), scale(b, beta)),
                (args.get("gamma", 0),) * 2,
            ), None
        r = binary_interval(op, a, b)
        factor = args.get("scale", args.get("factor", 1))
        if r is None or factor is None:
            return None, None
        r = scale(r, factor) if factor != 1 else r
        if (
            op == "divide"
            and rule.get("opencv")
            and dtype in LIMITS
            and TYPES[dtype].kind in "ui"
            and b[0] <= 0 <= b[1]
        ):
            r = (min(0, r[0]), max(0, r[1]))
        return (tuple(max(0, v) for v in r) if op == "positive_diff" else r), None
    if op == "normalize":
        if rule.get("masked") or "alpha" not in args:
            return None, None
        if rule.get("minmax"):
            return (
                tuple(sorted((args["alpha"], args["beta"]))) if "beta" in args else None
            ), None
        alpha = abs(args["alpha"])
        return (-alpha, alpha), None
    if x is None:
        return None, None
    if op in ("cast", "identity", "min", "max", "mean"):
        return x, None
    if (
        op == "drawing_result"
        and inputs.get(rule["collection"], {}).get("item_dtypes") == ()
    ):
        return x, None
    if op == "prefix_sum" and dtype == "s32":
        shape = inputs[src].get("shape")
        if shape is not None and len(shape) in (2, 3):
            count = shape[0] * shape[1]
            return (count * min(0, x[0]), count * max(0, x[1])), None
    if op == "sum":
        shape = inputs[src].get("shape")
        if shape is not None and (rule.get("scalar") or "axis" in args):
            axes = axes_for(shape, args.get("axis"))
            if axes is not None:
                return scale(x, math.prod(shape[i] for i in axes)), None
        return None, None
    if op == "scaled_maximum":
        factor = args.get(rule.get("factor", "factor"))
        return (scale(x, factor) if finite_number(factor) else None), None
    if op in ("abs", "convert_abs", "convert_linear"):
        if op != "abs":
            if args.get("alpha") is None or args.get("beta") is None:
                return None, None
            x = binary_interval("add", scale(x, args["alpha"]), (args["beta"],) * 2)
        return (x if op == "convert_linear" else abs_interval(x)), None
    if op == "clip":
        if "low" not in args or "high" not in args:
            return None, None
        return tuple(min(args["high"], max(args["low"], bound)) for bound in x), None
    if op in ("sobel", "scharr", "laplacian"):
        size = args.get("ksize")
        if op != "scharr" and type(size) is not int or args.get("scale", 1) is None:
            return None, None
        try:
            pos, neg = derivative_kernel(op, args.get("dx", 0), args.get("dy", 0), size)
        except (cv2.error, TypeError):
            return None, None
        delta = args.get("delta", 0)
        if delta is None:
            return None, None
        lo, hi = scale(linear_interval(x, pos, neg), args.get("scale", 1))
        return (lo + delta, hi + delta), None
    if op == "linear":
        kernel = inputs.get("kernel", {}).get("kernel_weights")
        if rule.get("separable"):
            kx, ky = (
                inputs.get(p, {}).get("kernel_weights") for p in ("kernelX", "kernelY")
            )
            kernel = [a * b for a in kx for b in ky] if kx and ky else None
        if kernel is None:
            return None, None
        return linear_interval(
            x,
            sum(max(0, v) for v in kernel),
            sum(min(0, v) for v in kernel),
            args.get("delta") or 0,
        ), None
    if op in ("smooth", "morph_difference"):
        border = literal_interval(args.get("borderValue"))
        if border and args.get("borderType") in ("cv2.BORDER_CONSTANT", 0):
            x = (min(x[0], border[0]), max(x[1], border[1]))
        if op == "smooth":
            return x, None
        width = x[1] - x[0]
        return (0 if rule.get("nonnegative") else -width, width), None
    if op == "box_sum":
        size = args.get("ksize")
        return (
            scale(x, size[0] * size[1])
            if isinstance(size, (tuple, list)) and len(size) == 2
            else None
        ), None
    return None, None

def overflow_behavior(rule, dtype):
    mode = rule.get("overflow", "lossless")
    if dtype is None or TYPES[dtype].kind not in "ui":
        return None
    if mode == "opencv":
        return "wrap" if dtype == "u64" and rule["op"] == "add" else "saturate"
    return mode if mode in ("wrap", "saturate", "abs_saturate") else None

def unknown_dtype_warnings(call, rule, inputs, args, dtype, warnings):
    op = rule["op"]
    mode = rule.get("overflow")
    if (
        not mode
        and op not in COMPARE
        and op != "in_range"
        and not op.startswith("threshold_")
    ):
        return
    source = rule.get("source", "src")
    ports = rule.get("ports") or (source,)
    unknown = tuple(p for p in ports if p in inputs and not inputs[p].get("dtype"))
    if op.startswith("threshold_") and "thresh" in args and not rule.get("automatic"):
        unknown_compare = (source,) if source in unknown else ()
    elif op in COMPARE or op == "in_range":
        unknown_compare = (
            tuple(
                p
                for p in dict.fromkeys((*ports, source))
                if p in inputs and not inputs[p].get("dtype")
            )
            if any(literal_interval(args.get(p)) is not None for p in ports)
            else ()
        )
    else:
        unknown_compare = ()
    if mode in ("wrap", "saturate", "abs_saturate", "opencv") and (
        dtype is None or unknown and (overflow_behavior(rule, dtype) or mode == "wrap")
    ):
        warnings.append(
            {
                "kind": "unknown_overflow_dtype",
                "call": call["id"],
                "ports": unknown,
                **unknown_dtype_reason(inputs, unknown, "巻き戻り・飽和"),
            }
        )
    if unknown_compare:
        warnings.append(
            {
                "kind": "unknown_predicate_dtype",
                "call": call["id"],
                "ports": unknown_compare,
                **unknown_dtype_reason(inputs, unknown_compare, "定数との比較"),
            }
        )

def unknown_dtype_reason(inputs, ports, check):
    origins = {
        origin
        for port in ports
        for origin in inputs[port].get("_dtype_origins", ("row",))
    } or {"row"}
    details = {
        "input": "外部入力の宣言に型がない",
        "row": "表の行で出力の型を確定できない",
    }
    ordered = tuple(sorted(origins))
    message = "、".join(details[origin] for origin in ordered)
    return {
        "dtype_origins": ordered,
        "reason": f"型が不明で範囲を検査できない（{check}）。{message}",
    }

def rule_result(call, rule, spec, inputs, args, warnings, *, ranges=True):
    if defaults := rule.get("defaults"):
        args = defaults | args
    if rule["dtype"] == "collection":
        return collection_result(rule, spec, inputs)
    if rule.get("accepted_difference") and (
        inputs["lhs"]["attrs"].get("difference_kind") not in rule["accepted_difference"]
    ):
        return None
    source = rule.get("source", "src")
    src = inputs.get(source, {})
    if rule.get("nonempty_source") and 0 in (src.get("shape") or ()):
        return None
    dtype_inputs = inputs
    if (
        call["kind"] == "opencv"
        and rule["dtype"] in ("same", "cv_arg", "by_source")
        and src.get("dtype") == "s64"
    ):
        src = src | {"dtype": cv_array_dtype(src)}
        dtype_inputs = inputs | {source: src}
    dtype = output_dtype(rule, dtype_inputs, args, spec.get("dtype"))
    if allowed := rule.get("source_dtypes_by_target"):
        arg = args.get(rule["arg"])
        source_dtype = src.get("dtype")
        if (
            arg is not None
            and not cv_arg_inherits(rule, arg)
            and dtype not in allowed
            or dtype
            and source_dtype
            and source_dtype not in allowed.get(dtype, ())
        ):
            return None
    if rule.get("require_widen") and dtype not in WIDEN.get(
        inputs["src"].get("dtype"), ()
    ):
        return None
    if (legacy := legacy_dtype(spec["attrs"])) and dtype and legacy != dtype:
        raise ValueError(f"{call['id']}: dtype={dtype} と深さ属性 {legacy} が食い違う")
    dtype = dtype or spec.get("dtype")
    if warnings is not None:
        unknown_dtype_warnings(call, rule, inputs, args, dtype, warnings)
    if (
        not dtype
        and "dtype" not in spec
        and not (rule.get("scalar") or rule.get("array"))
    ):
        return spec
    if not ranges and not rule.get("require_signed"):
        return attach(spec, dtype)
    interval, truth = calculation(rule, inputs, args, dtype)
    if (shape := output_shape(rule, inputs, args)) is not None:
        spec = spec | {"shape": shape}
    if warnings is not None and truth is not None:
        warnings.append(
            {
                "kind": "constant_predicate",
                "call": call["id"],
                "truth": truth,
                "reason": "値域と比較値から条件は常に真"
                if truth
                else "値域と比較値から条件は常に偽",
            }
        )
    limits = LIMITS.get(dtype)
    if rule.get("require_signed") and (
        not limits or limits[0] >= 0 or interval is None or outside(interval, limits)
    ):
        return None
    if not limits or interval is None:
        return attach(spec, dtype)
    behavior = overflow_behavior(rule, dtype)
    if outside(interval, limits):
        if behavior and warnings is not None:
            fixes = ()
            if rule["op"] == "subtract":
                fixes = (
                    "先に型を広げて引く（符号付き。例 numpy/widen_to_s16）",
                    "subtract/increase または subtract/decrease（増加分または減少分）",
                    "absdiff/magnitude（差の大きさ）",
                )
            elif rule["op"] in ("sobel", "scharr", "laplacian"):
                fixes = (
                    "符号付きの出力深さを選ぶ",
                    "両極性の強さには符号付きの勾配から絶対値を取る",
                )
            warnings.append(
                {
                    "kind": "wrap" if behavior == "wrap" else "saturation",
                    "call": call["id"],
                    "dtype": dtype,
                    "range": tuple(
                        bound if finite_number(bound) else None for bound in interval
                    ),
                    "reason": "計算上の値域が出力型の範囲を超える",
                    "alternatives": fixes,
                }
            )
        if behavior in ("saturate", "abs_saturate"):
            interval = tuple(min(limits[1], max(limits[0], b)) for b in interval)
        else:
            interval = limits
    if TYPES[dtype].kind in "ui":
        rounding = math.trunc if rule["op"] == "cast" else None
        interval = (
            tuple(rounding(x) for x in interval)
            if rounding
            else (math.floor(interval[0]), math.ceil(interval[1]))
        )
    elif dtype == "f32":
        interval = tuple(float(np.float32(b)) for b in interval)
    elif dtype == "f64":
        interval = tuple(float(b) for b in interval)
    if rule.get("masked"):
        dst = inputs.get("dst", {}).get("range", (0, 0))
        if dst is None:
            return attach(spec, dtype)
        interval = (min(interval[0], dst[0]), max(interval[1], dst[1]))
    return attach(spec, dtype, interval)
