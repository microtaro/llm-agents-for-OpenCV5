"""Recompute operations before integer wrapping, rounding or saturation."""

import cv2
import numpy as np
from numeric import FROM_NUMPY, LIMITS, overflow_behavior, reduction_dtype

BINARY = {
    "add": np.add,
    "subtract": np.subtract,
    "positive_diff": np.subtract,
    "multiply": np.multiply,
    "divide": np.divide,
    "absdiff": lambda a, b: np.abs(a - b),
}

def wide_result(call, rule, args):
    op = rule["op"]
    source = rule.get("source", "src")
    src = args.get(source)
    if op in BINARY or op in ("weighted", "scale_add"):
        raw = [np.asarray(args[p]) for p in rule["ports"]]
        if rule.get("opencv") and isinstance(src, np.ndarray):

            channels = src.shape[-1] if src.ndim == 3 else 1
            raw = [
                a[:channels]
                if isinstance(args[p], (tuple, list)) and a.ndim == 1 and a.size == 4
                else a
                for p, a in zip(rule["ports"], raw, strict=True)
            ]
        integer = (
            op in ("add", "subtract", "multiply", "absdiff")
            and all(x.dtype.kind in "uib" for x in raw)
            and args.get("scale", 1) == 1
        )
        exact = integer and all(
            a.dtype.kind in "uib"
            and (a.dtype.itemsize <= 4 or a.ndim == 0 and -(2**31) <= int(a) < 2**31)
            for a in raw
        )
        if exact and op == "multiply" and all(x.dtype.kind == "u" for x in raw):
            exact = sum(x.dtype.itemsize for x in raw) < 8
        wide_type = np.int64 if exact else object if integer else np.float64
        a, b = [x.astype(wide_type, copy=False) for x in raw]
        if op == "weighted":
            return a * args["alpha"] + b * args["beta"] + args["gamma"]
        if op == "scale_add":
            return a * args["alpha"] + b
        if op == "divide" and rule.get("opencv"):
            shape = np.broadcast_shapes(a.shape, b.shape)
            return np.divide(
                a * args.get("scale", 1), b, out=np.zeros(shape), where=b != 0
            )
        result = BINARY[op](a, b)
        return result if args.get("scale", 1) == 1 else result * args["scale"]
    if op in ("cast", "abs", "convert_abs", "convert_linear"):
        if op == "cast":
            return src
        if op == "abs" and src.dtype.kind == "i" and src.dtype.itemsize == 8:
            return np.abs(src.astype(object))
        x = src.astype(np.float64, copy=False)
        if op != "abs":
            x = x * args["alpha"] + args["beta"]
        return x if op == "convert_linear" else np.abs(x)
    if op in ("sobel", "scharr", "laplacian", "linear"):
        wide = args | {"src": src.astype(np.float64, copy=False), "ddepth": cv2.CV_64F}
        return getattr(cv2, call["python_name"].removeprefix("cv2."))(**wide)
    if op == "normalize":
        return cv2.normalize(**(args | {"dst": None, "dtype": cv2.CV_64F}))
    if op.startswith("threshold_"):

        threshold = args.get("thresh")
        if rule.get("automatic"):
            if "thresholdType" in args:
                return None
            src_args = args | ({"dst": args["dst"].copy()} if "dst" in args else {})
            threshold, _ = getattr(cv2, call["python_name"][4:])(**src_args)
        if threshold is None:
            return None
        op = op.removeprefix("threshold_")
        selected = src <= threshold if op.endswith("_inv") else src > threshold
        if op.startswith("binary"):
            return np.where(selected, args.get("maxval", 255), 0)
        if op == "trunc":
            return np.minimum(src, threshold)
        return np.where(selected, src, 0)
    if op == "morph_difference":
        wide = args | {"src": src.astype(np.float64)}
        return cv2.morphologyEx(**wide)
    if op == "sum":
        return np.asarray(
            np.sum(
                src,
                axis=tuple(args["axis"])
                if isinstance(args.get("axis"), list)
                else args.get("axis"),
                keepdims=args.get("keepdims", False),
                dtype=object,
            ),
            dtype=object,
        )
    return None

def assess(call, rule, args, result):
    dtype = FROM_NUMPY.get(result.dtype) if isinstance(result, np.ndarray) else None
    if rule.get("scalar") and rule["dtype"] == "reduction":
        dtype = reduction_dtype(rule["op"], FROM_NUMPY.get(args["src"].dtype))
    behavior = overflow_behavior(rule, dtype)
    if not behavior:
        return None
    limits = LIMITS[dtype]
    entry = {"behavior": behavior, "dtype": dtype, "limits": limits}
    try:
        with np.errstate(over="ignore", invalid="ignore", divide="ignore"):
            wide = wide_result(call, rule, args)
        if wide is None:
            return entry | {"verified": False, "reason": "広い型での再計算が未対応"}
        if rule.get("masked") and isinstance(args.get("mask"), np.ndarray):
            wide = wide[args["mask"] != 0]
        if rule["op"] == "cast" and wide.dtype.kind == "f":
            tested = np.trunc(wide)
        elif behavior in ("saturate", "abs_saturate") and wide.dtype.kind == "f":
            tested = np.rint(wide)
        else:
            tested = wide
        finite = np.isfinite(wide) if wide.dtype.kind == "f" else None
        below = int(np.count_nonzero(tested < limits[0]))
        above = int(
            np.count_nonzero(
                tested >= limits[1] + 1
                if tested.dtype.kind == "f"
                else tested > limits[1]
            )
        )
        nonfinite = (
            int(wide.size - np.count_nonzero(finite)) if finite is not None else 0
        )
        return entry | {
            "verified": True,
            "wide_range": (
                (
                    np.min(wide, where=finite, initial=np.inf).item(),
                    np.max(wide, where=finite, initial=-np.inf).item(),
                )
                if finite is not None and finite.any()
                else (int(wide.min()), int(wide.max()))
                if wide.size and finite is None
                else None
            ),
            "below": below,
            "above": above,
            "nonfinite": nonfinite,
            "out_of_range": bool(below or above or nonfinite),
        }
    except (cv2.error, ValueError, TypeError, OverflowError) as exc:
        return entry | {"verified": False, "reason": str(exc)}
