"""Display frames for saved outputs and intermediate views.

A flip can preserve both width and height. Some operations keep the frame
attribute but drop array_geometry. Keep track of such upstream changes for
display only. Never alter the checker, execution, or saved program.
"""

from . import value_views

_MAPPING = {
    "warpPerspective",
    "warpAffine",
    "remap",
    "resize",
    "warpPolar",
    "undistort",
    "flip",
    "rotate",
    "transpose",
    "copyMakeBorder",
    "getRectSubPix",
}

def frames(flow, kinds):
    found = {}
    for key, spec in (flow.get("inputs") or {}).items():
        frame = (spec.get("attrs") or {}).get("frame")
        if frame and frame != "camera":
            found[key] = frame
        elif (
            not frame
            and spec.get("unit") == "image"
            and isinstance(spec.get("value"), str)
        ):

            found[key] = "reference"
    for step in flow.get("steps", []):
        op = (step.get("call") or "").split("/", 1)[0]
        sources = {
            found[n]
            for n in step.get("inputs", {}).values()
            if isinstance(n, str) and n in found
        }
        for ref in step.get("outputs", {}):
            attrs = (kinds.get(ref) or {}).get("attrs") or {}
            frame = attrs.get("frame")
            geometry = attrs.get("array_geometry")
            if frame and frame != "camera":
                found[ref] = frame
            elif geometry and geometry != "axis_split":
                found[ref] = geometry
            elif op in _MAPPING and not frame:
                found[ref] = op
            elif not frame and sources:
                found[ref] = next(iter(sources)) if len(sources) == 1 else "mixed"
    return found

def located(spec, frame):
    if not frame:
        return spec
    return (spec or {}) | {
        "attrs": ((spec or {}).get("attrs") or {}) | {"frame": frame}
    }

def viewed_specs(flow, types):
    """Decorate copies only. Display hints are never inputs to the type checker."""
    local = frames(flow, types)
    layouts = value_views.layouts(flow, types)
    return {
        ref: (located(spec, local.get(ref)) or {})
        | ({"layout": layouts[ref]} if ref in layouts and spec.get("info") else {})
        for ref, spec in types.items()
    }
