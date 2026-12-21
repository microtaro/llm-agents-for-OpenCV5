import base64
import re
from collections.abc import Mapping

import cv2
import numpy as np
from agent_app.errors import ApiError
from agent_app.geometry import validate_geometry
from agent_app.label_rules import check_creates
from agent_app.shapes import Bbox, Create, Polygon

def plain(value):
    """numpy scalars and arrays as Python values."""
    if isinstance(value, np.generic):
        return value.item()
    if isinstance(value, np.ndarray):
        return value.tolist()
    if isinstance(value, Mapping):
        return {str(k): plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    return value

def _number(v):
    return isinstance(v, (int, float, np.integer, np.floating)) and not isinstance(
        v, bool
    )

def _is_rect(v):
    flat = np.asarray(v, dtype=object).ravel() if isinstance(v, np.ndarray) else v
    return (
        isinstance(flat, (list, tuple, np.ndarray))
        and len(flat) == 4
        and all(_number(x) for x in flat)
    )

def _items(value, key):
    """(geometry value, attributes) of each object a result holds."""
    if isinstance(value, Mapping):
        return [(value.get(key, value.get("bbox")), value.get("attributes"))]
    if isinstance(value, np.ndarray):
        if key == "xywh" and value.ndim == 2 and value.shape[1] == 4:
            return [(row, None) for row in value]
        if key == "points" and value.ndim in (2, 3) and value.shape[-1] == 2:
            return [(value, None)]
        if key == "xywh" and value.shape == (4,):
            return [(value, None)]
    if key == "xywh" and _is_rect(value):
        return [(value, None)]
    if key == "points" and isinstance(value, (list, tuple)) and value:
        first = value[0]

        if isinstance(first, (list, tuple)) and len(first) == 2 and _number(first[0]):
            return [(value, None)]
    if isinstance(value, (list, tuple)):
        out = []
        for item in value:
            if isinstance(item, Mapping):
                out.append(
                    (
                        item.get(key, item.get("contour", item.get("bbox"))),
                        item.get("attributes"),
                    )
                )
            else:
                out.append((item, None))
        return out
    return [(value, None)]

def _rect(v, width, height):
    x, y, w, h = (float(n) for n in np.asarray(v, dtype=float).ravel())
    left, top = max(0.0, x), max(0.0, y)
    right, bottom = min(float(width), x + w), min(float(height), y + h)
    if right <= left or bottom <= top:
        return None
    return Bbox(type="bbox", xywh=(left, top, right - left, bottom - top))

def _outline(v, width, height):
    """A polygon of the contour, else a mask of its inside, else None (no area)."""
    points = np.asarray(v, dtype=float).reshape(-1, 2)
    points[:, 0] = points[:, 0].clip(0, width)
    points[:, 1] = points[:, 1].clip(0, height)
    kept = []
    for p in points.tolist():
        if not kept or p != kept[-1]:
            kept.append(p)
    if len(kept) > 1 and kept[0] == kept[-1]:
        kept.pop()
    if len(kept) >= 3:
        try:
            polygon = Polygon(type="polygon", points=kept)
            validate_geometry(polygon, width, height)
            return polygon
        except (ApiError, ValueError):
            pass
    mask = np.zeros((height, width), np.uint8)
    cv2.fillPoly(mask, [np.round(points).astype(np.int32)], 255)
    if not mask.any():
        return None
    ok, data = cv2.imencode(".png", mask)
    if not ok:
        return None
    return {"type": "mask", "png_base64": base64.b64encode(data.tobytes()).decode()}

def _attributes(definition, value):
    """The attributes of an image label's one answer."""
    names = [a["name"] for a in definition.get("attributes") or []]
    if isinstance(value, Mapping):
        return {k: plain(v) for k, v in value.items() if k in names}, [
            k for k in value if k not in names
        ]
    if len(names) == 1:
        return {names[0]: plain(value)}, []
    return None, []

def result_of(name):
    """(label, values) a result's name says: label[attribute=value, ...] gives that label with
    those values; any other name, itself with none."""
    found = re.fullmatch(r"\s*([^\[\]]+?)\s*\[([^\[\]]+)\]\s*", name or "")
    if not found:
        return name, {}
    values = {}
    for part in found.group(2).split(","):
        attribute, equal, value = part.partition("=")
        if not equal or not attribute.strip() or not value.strip():
            return name, {}
        values[attribute.strip()] = value.strip()
    return found.group(1), values

def by_flow(definition):
    """The label's attributes whose values the flow defines (the plan's defined_by)."""
    return {
        a["name"]
        for a in definition.get("attributes") or []
        if a.get("defined_by") == "flow"
    }

def _parts(values, definition):
    """(result name, value, values its name gives) of the results that give the label."""
    return [
        (name, value, given)
        for name, value in values.items()
        for label, given in [result_of(name)]
        if label == definition["name"] and value is not None
    ]

def objects_of(values, definitions, width, height):
    """(creates, notes) of one image: the plan's objects the flow's results give, and what
    could not be turned (each a short sentence)."""
    creates, notes = [], []
    for definition in definitions:
        for name, value, given in _parts(values, definition):
            _objects(name, value, given, definition, width, height, creates, notes)
    return creates, notes

def _named(name, given, definition, notes):
    """The values the result's name gives that the label has."""
    names = {a["name"] for a in definition.get("attributes") or []}
    unknown = [k for k in given if k not in names]
    if unknown:
        notes.append(f"{name}: not attributes of the label: {', '.join(unknown)}")
    return {k: v for k, v in given.items() if k in names}

def _own(attributes, definition, dropped):
    """A step's values of an object, without those the flow defines by name (dropped: their
    names, said once for the result)."""
    if not attributes:
        return {}
    flows = by_flow(definition) & set(attributes)
    dropped |= flows
    return {k: v for k, v in attributes.items() if k not in flows}

def _say_dropped(name, definition, dropped, notes):
    if dropped:
        first = min(dropped)
        notes.append(
            f"{name}: {', '.join(sorted(dropped))} is defined by the flow: its value comes"
            f" from the result's name ({definition['name']}[{first}=value]), not from a"
            " step's items; left out"
        )

def _objects(name, value, given, definition, width, height, creates, notes):
    shape = definition["shape"]
    named = _named(name, given, definition, notes)
    dropped = set()
    if shape == "image":
        attributes, unknown = _attributes(definition, value)
        if attributes is None and not named:
            notes.append(
                f"{name}: an answer for the whole image is a dict of its attributes"
            )
            return
        if unknown:
            notes.append(f"{name}: not attributes of the label: {', '.join(unknown)}")
        attributes = {**_own(attributes, definition, dropped), **named}
        _say_dropped(name, definition, dropped, notes)
        creates.append(
            {
                "op": "create",
                "label": definition["name"],
                "geometry": {"type": "bbox", "xywh": [0, 0, width, height]},
                "attributes": attributes or None,
            }
        )
        return
    key = "xywh" if shape == "bbox" else "points"
    skipped = 0
    for geometry, attributes in _items(value, key):
        try:
            made = (
                _rect(geometry, width, height)
                if shape == "bbox"
                else _outline(geometry, width, height)
            )
        except (TypeError, ValueError):
            made = None
        if made is None:
            skipped += 1
            continue
        attributes = {**_own(plain(attributes), definition, dropped), **named}
        creates.append(
            {
                "op": "create",
                "label": definition["name"],
                "geometry": made
                if isinstance(made, dict)
                else made.model_dump(mode="json"),
                "attributes": attributes or None,
            }
        )
    if skipped:
        notes.append(
            f"{name}: {skipped} not {shape} (or outside the image, or no area)"
        )
    _say_dropped(name, definition, dropped, notes)

def checked(definitions, creates):
    """The creates as the record writes them, or the reason they cannot be."""
    try:
        models = [Create.model_validate(c) for c in creates]
        check_creates(definitions, models)
    except (ApiError, ValueError) as exc:
        detail = getattr(exc, "message", None) or str(exc)
        return None, detail[:600]
    return models, None

def labels_named(flow, definitions):
    """The plan's labels the flow's results name (label, or label[attribute=value, ...])."""
    named = {result_of(name)[0] for name in (flow.get("results") or {})}
    return [d["name"] for d in definitions if d["name"] in named]
