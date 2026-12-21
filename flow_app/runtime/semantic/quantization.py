"""Track the error of a fixed-scale conversion and its inverse."""

import math

import cv2
from numeric import calculation, derivative_kernel, finite_number, outside, relation

def kernel_gain(rule, inputs, args):
    op = rule["op"]
    if op == "box_sum":
        size = args.get("ksize")
        if isinstance(size, (tuple, list)) and len(size) == 2:
            return math.prod(size)
    if op == "linear":
        if rule.get("separable"):
            kx, ky = (
                inputs.get(p, {}).get("kernel_weights") for p in ("kernelX", "kernelY")
            )
            if kx and ky:
                return sum(map(abs, kx)) * sum(map(abs, ky))
        elif weights := inputs.get("kernel", {}).get("kernel_weights"):
            return sum(map(abs, weights))
    if op in ("sobel", "scharr", "laplacian"):
        try:
            pos, neg = derivative_kernel(
                op, args.get("dx", 0), args.get("dy", 0), args.get("ksize")
            )
        except (cv2.error, TypeError):
            return None
        if finite_number(factor := args.get("scale", 1)):
            return (pos - neg) * abs(factor)
    return None

def following_error(call, rule, result, inputs, args, port, error):
    commutation = call.get("commutation") or {}
    model = commutation.get("model")
    if (
        not model
        or port != (rule or {}).get("source", "src")
        or result.get("dtype") != "u8"
        or args.get("delta", 0) != 0
        or args.get("borderType") in ("cv2.BORDER_CONSTANT", 0)
        and args.get("borderValue", 0) != 0
    ):
        return None
    if model == "selection":
        return error
    if model == "threshold":
        interval = inputs[port].get("range")
        threshold = args.get("thresh")
        maximum = args.get("maxval")
        if (
            interval is None
            or not finite_number(threshold)
            or not (type(maximum) is int and 0 <= maximum <= 255)
        ):
            return None
        actual = relation("gt", interval, (math.floor(threshold),) * 2)
        before = relation(
            "gt", (interval[0] - error, interval[1] + error), (threshold,) * 2
        )
        return 0 if actual is not None and actual == before else None
    if model == "box":
        size = args.get("ksize")

        if isinstance(size, (list, tuple)) and 0 < math.prod(size) <= 4096:
            return error + 1
        return error + 255
    if model == "normalized":

        return error + 255
    if model == "kernel":
        gain = kernel_gain(rule, inputs, args)
        predicted, _ = calculation(rule, inputs, args, "u8")
        if (
            gain is not None
            and math.isfinite(gain)
            and gain <= 255
            and predicted is not None
            and not outside(predicted, (0, 255))
        ):
            return gain * error + 1
    return None

def quantization_result(call, rule, result, inputs, args, diagnostics):
    conversion = (rule or {}).get("quantization")
    if conversion and conversion["direction"] == "narrow":
        bounds = inputs["src"].get("range")
        domain = conversion["domain"]
        unclipped = bounds is not None and not outside(bounds, domain)

        state = (
            conversion["pair"],
            conversion["rounding_error"],
            None if unclipped else call["id"],
        )
        return result | {"_quantization": state}
    paths = [
        (port, spec["_quantization"])
        for port, spec in inputs.items()
        if "_quantization" in spec
    ]
    if not paths:
        return result
    port, (pair, error, failed_at) = paths[0]
    if (
        conversion
        and conversion["direction"] == "restore"
        and conversion["pair"] == pair
    ):
        if diagnostics is not None:
            if failed_at is None:
                diagnostics.append(
                    {
                        "kind": "quantization_bound",
                        "call": call["id"],
                        "pair": pair,
                        "max_abs_error": error / conversion["scale"] + 2**-25,
                        "reason": "元の強度単位での最大絶対誤差",
                    }
                )
            else:
                diagnostics.append(
                    {
                        "kind": "quantization_changed",
                        "call": call["id"],
                        "operation": failed_at,
                        "reason": "変換の前後で処理の結果が変わりうる",
                    }
                )
        return result
    if failed_at is None:
        next_error = following_error(call, rule, result, inputs, args, port, error)
        if len(paths) == 1 and next_error is not None:
            error = next_error
        else:
            failed_at = call["id"]
    return result | {"_quantization": (pair, error, failed_at)}
