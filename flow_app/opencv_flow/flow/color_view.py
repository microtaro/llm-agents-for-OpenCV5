"""Display conversions for typed color rasters. Never change a stored result."""

from typing import Literal, get_args

import cv2
import numpy as np
from agent_app.errors import invalid

from .. import pictures

ColorSpace = Literal[
    "bgr",
    "bgra",
    "rgb",
    "rgba",
    "xyz",
    "ycrcb",
    "yuv",
    "hsv",
    "hsv_full",
    "hls",
    "hls_full",
    "lab",
    "luv",
]
_DEFAULTS = {"bgr_image": "bgr", "bgr_u16_image": "bgr", "w5_bgra_image": "bgra"}
_TO_BGR = {
    "rgb": cv2.COLOR_RGB2BGR,
    "rgba": cv2.COLOR_RGBA2BGRA,
    "xyz": cv2.COLOR_XYZ2BGR,
    "ycrcb": cv2.COLOR_YCrCb2BGR,
    "yuv": cv2.COLOR_YUV2BGR,
    "hsv": cv2.COLOR_HSV2BGR,
    "hsv_full": cv2.COLOR_HSV2BGR_FULL,
    "hls": cv2.COLOR_HLS2BGR,
    "hls_full": cv2.COLOR_HLS2BGR_FULL,
    "lab": cv2.COLOR_Lab2BGR,
    "luv": cv2.COLOR_Luv2BGR,
}

def channel_count(space):
    return 4 if space in ("bgra", "rgba") else 3

def space_of(spec, shape):
    """Do not infer a color model from an output's name or channel count."""
    if not spec or not shape or len(shape) != 3:
        return None
    color = (spec.get("attrs") or {}).get("color_space") or _DEFAULTS.get(
        spec.get("info")
    )
    if color in get_args(ColorSpace) and shape[2] == channel_count(color):
        return color
    return None

def color_facts(spec, record):
    space = space_of(spec, record.get("shape"))
    return {"color_space": space} if space else {}

def component(image, channel):
    if channel is None:
        return image
    if not dual_plane(image):
        pictures.as_image_shape(image)
    if image.ndim != 3 or not 0 <= channel < image.shape[2]:
        raise invalid("No such channel")
    return image[:, :, channel]

def as_bgr(image, space):
    if space is None or space in ("bgr", "bgra"):
        return image
    pictures.as_image_shape(image)
    if (
        image.ndim != 3
        or image.shape[2] != (4 if space == "rgba" else 3)
        or space not in _TO_BGR
    ):
        raise invalid("Invalid color model or channel count")
    try:
        return cv2.cvtColor(image, _TO_BGR[space])
    except cv2.error as exc:
        raise invalid(
            "Cannot display this data type in the selected color space"
        ) from exc

def color_picture(image, space, channel, size, kind="PNG"):

    if channel is not None:
        image = component(image, channel)
    else:
        image = as_bgr(image, space)
        if (
            space in _TO_BGR
            and image.dtype == np.float32
            and space not in ("rgb", "rgba")
        ):

            image = np.rint(np.nan_to_num(image).clip(0, 1) * 255).astype(np.uint8)
    return pictures.array_picture(image, size, kind)

def plane_sources(flow, kinds):
    """Track explicit splits and merges by port, never by names in the prose."""
    grouped = {}
    sources = {}
    for step in flow.get("steps", []):
        refs = list(step.get("outputs", {}))
        if len(refs) != 1:
            continue
        ref = refs[0]
        call = step.get("call")
        args = step.get("args", {})
        inputs = step.get("inputs", {})
        if call == "numpy/channel_plane":
            index = args.get("index")
            parent = inputs.get("src")
            if not isinstance(index, int) or not isinstance(parent, str):
                continue
            spec = kinds.get(parent)
            if parent in sources and 0 <= index < len(sources[parent]):
                sources[ref] = [sources[parent][index]]
            elif (
                space := space_of(spec, [1, 1, 3]) or space_of(spec, [1, 1, 4])
            ) and 0 <= index < (4 if space in ("bgra", "rgba") else 3):
                sources[ref] = [[space, index]]
        elif call == "python/group_arrays" and set(inputs) == {"first", "second"}:
            names = [inputs["first"], inputs["second"]]
            if all(isinstance(n, str) and len(sources.get(n, [])) == 1 for n in names):
                grouped[ref] = [sources[n][0] for n in names]
                sources[ref] = grouped[ref]
        elif call == "merge/channels":
            name = inputs.get("mv")
            if isinstance(name, str) and name in grouped:
                sources[ref] = grouped[name]
    return sources

def tuning_sources(flow, kinds, planes, steps):
    """Label a tuned color bound using the planes at that step, even for
    historical runs whose input channels differ from today's draft."""
    from . import sweep

    sources = {}
    for at in set(steps):
        step = sweep.step_at(flow.get("steps"), at) or {}
        if step.get("call") not in (
            "inRange/bgr",
            "inRange/scalar_scalar",
            "numpy/channel_plane",
        ):
            continue
        src = step.get("inputs", {}).get("src")
        if not isinstance(src, str):
            continue
        if src in planes:
            sources[at] = {"planes": planes[src]}
        elif space := space_of(kinds.get(src), [1, 1, 3]) or space_of(
            kinds.get(src), [1, 1, 4]
        ):
            sources[at] = {"space": space}
    return sources

def dual_plane(value):
    """Two-channel intermediates are not valid color images or PNG outputs."""
    return (
        isinstance(value, np.ndarray)
        and value.ndim == 3
        and value.shape[2] == 2
        and pictures.is_picture(value[:, :, 0])
    )
