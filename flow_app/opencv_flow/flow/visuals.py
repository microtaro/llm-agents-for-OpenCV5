"""Bounded human previews. These never replace a saved output or a program value.

Only a declared coordinate type is drawn spatially by default. The browser
can reinterpret a small numeric table on request, e.g. N by 4 as segments.
"""

import hashlib

import cv2
import numpy as np

from . import value_views

_MODES = {
    "rect": {"mser_boxes", "bbox", "roi_list", "roi_rect", "rect", "drawing_rect"},
    "points": {
        "centroid",
        "point_array",
        "pixel_point",
        "float32_points",
        "corner_points",
        "array_points_xy",
        "image_points_2d",
        "shape_points_2d",
        "circle_center",
        "template_best_location",
        "ellipse_closest_points",
        "calibration_points",
        "polygon_vertex_row",
    },
    "polygon": {
        "contour",
        "ordered_contour_points",
        "closed_polygon",
        "qr_corners",
        "qr_many_corners",
        "triangle_vertices",
        "convex_polygon",
        "outer_contour",
        "hole_contour",
        "label_boundary_contour",
        "enclosing_triangle",
        "enclosing_convex_polygon",
        "intersection_polygon",
    },
    "path": {"open_polyline", "edge_trace"},
    "segments": {"hough_segments", "line_vectors", "subdivision_edges"},
    "circles": {"hough_circles"},
    "rotated": {"rotated_bbox", "tracked_rotated_rect", "drawing_rotated_rect"},
    "ellipse": {"ellipse_params"},
}
_KIND = {key: name for name, keys in _MODES.items() for key in keys}
_DIMS = {
    "rect": 4,
    "points": 2,
    "polygon": 2,
    "path": 2,
    "segments": 4,
    "circles": 3,
    "rotated": 5,
    "ellipse": 5,
}
_LIMIT = 1024
_GRID = 48

def _rows(a, mode):
    width = _DIMS[mode]
    if not a.size:
        return a.reshape(0, width)
    if a.shape[-1] != width or a.squeeze().ndim > 2:
        return None
    v = a.reshape(-1, width)
    if not np.isfinite(v).all():
        return None
    if mode in ("rect", "rotated", "ellipse") and (v[:, 2:4] < 0).any():
        return None
    if mode == "circles" and (v[:, 2] < 0).any():
        return None
    return v

def _curve(a, limit=_LIMIT):
    """Keep peaks when zooming out. Never draw a line over a NaN gap."""
    a = a.reshape(-1)
    n = len(a)
    if n <= limit:
        return {"data": [a.tolist()]}
    indices = {0, n - 1}

    splits = limit // 3
    for i in range(splits):
        lo = i * n // splits
        vals = a[lo : (i + 1) * n // splits]
        good = np.isfinite(vals)
        if not good.all():
            indices.add(lo + int(np.argmax(~good)))
        if good.any():
            valid = lo + np.flatnonzero(good)
            indices.update(
                (int(valid[np.argmin(a[valid])]), int(valid[np.argmax(a[valid])]))
            )
    ids = sorted(indices)
    return {"data": [a[ids].tolist()], "indices": ids, "sampled": True}

def _matrix(a):
    h, w = a.shape
    if max(h, w) <= _GRID:
        return {"data": a.tolist()}
    if min(h, w) <= 4:

        return {"data": a[:_LIMIT, :_GRID].tolist(), "sampled": h > _LIMIT or w > _GRID}
    view = cv2.resize(
        a.astype(np.float64),
        (min(w, _GRID), min(h, _GRID)),
        interpolation=cv2.INTER_AREA,
    )
    return {"data": view.tolist(), "sampled": True}

def _oriented(value):
    """A RotatedRect, fitEllipse result or the list returned by a per-object call."""

    def one(box):
        if len(box) == 5:
            return list(box)
        (x, y), (w, h), angle = box
        return [x, y, w, h, angle]

    if len(value) in (3, 5) and np.isscalar(value[-1]):
        return one(value)
    return [one(box) for box in value]

def _paths(value):
    """Keep contour boundaries even for ragged findContours output. Never
    connect the end of one component to the beginning of another."""
    if not isinstance(value, (list, tuple, np.ndarray)) or len(value) == 0:
        return None

    first = np.asarray(value[0])
    if first.ndim < 2 or first.shape == (1, 2) and not isinstance(value[0], np.ndarray):
        return None
    if isinstance(value, np.ndarray) and value.ndim == 3 and value.shape[1] == 1:
        return None
    paths = []
    budget = max(4, _LIMIT // len(value))
    used = total = 0
    for item in value:
        a = np.asarray(item)
        if a.ndim < 2 or a.dtype.kind not in "iuf":
            return None
        rows = _rows(a, "polygon")
        if rows is None:
            return None
        total += len(rows)
        if used >= _LIMIT or not len(rows):
            continue
        size = min(len(rows), budget, _LIMIT - used)
        if size < len(rows):
            rows = rows[np.linspace(0, len(rows) - 1, size, dtype=int)]
        paths.append(rows)
        used += size
    if not paths:
        return None
    return {
        "data": np.concatenate(paths).tolist(),
        "groups": [len(p) for p in paths],
        "count": total,
        "shape": [total, 2],
        "sampled": total > used,
    }

def _plane_keys(array):

    for idx in np.ndindex(array.shape[:-2]):
        digest = hashlib.sha256(array.dtype.str.encode())
        digest.update(np.ascontiguousarray(array[idx]).view(np.uint8))
        yield digest.hexdigest()

def preview(value, spec=None, *, plane=0):
    spec = spec or {}
    info = spec.get("info") or ""
    mode = _KIND.get(info)
    if (
        info == "roi_rect"
        and isinstance(value, (tuple, list))
        and len(value) == 2
        and np.isscalar(value[0])
    ):
        value = value[1]
    result = {}
    if info:
        result["info"] = info
    frame = (spec.get("attrs") or {}).get("frame")
    if frame:
        result["frame"] = frame
    try:
        if info == "feature_keypoints" and isinstance(value, (tuple, list)):

            points = [
                point.pt if isinstance(point, cv2.KeyPoint) else point["pt"]
                for point in value[:_LIMIT]
            ]
            xy = np.asarray(points, dtype=np.float32).reshape(len(points), 2)
            return result | {
                "mode": "points",
                "data": xy.tolist(),
                "shape": [len(value), 2],
                "count": len(value),
                "sampled": len(value) > _LIMIT,
            }
        if mode in ("polygon", "path"):
            paths = _paths(value)
            if paths:
                return result | paths | {"mode": mode}
        if mode in ("rotated", "ellipse"):
            value = _oriented(value)
        if isinstance(value, np.ndarray) and value_views.is_raster(value.shape, spec):
            return None
        a = np.asarray(value)
    except (ValueError, TypeError, OverflowError, IndexError, KeyError):
        return None
    if a.ndim == 0 or a.dtype.kind not in "biuf":
        return None
    if a.dtype.kind == "b":
        a = a.astype(np.uint8)
    result["shape"] = list(a.shape)
    if axis := value_views.components(spec, a.shape):
        result["components"] = axis
    if mode:
        rows = _rows(a, mode)
        if rows is not None:
            n = len(rows)
            if n > _LIMIT and mode in ("polygon", "path"):
                rows = rows[np.linspace(0, n - 1, _LIMIT, dtype=int)]
            return result | {
                "mode": mode,
                "data": rows[:_LIMIT].tolist(),
                "count": n,
                "sampled": n > _LIMIT,
            }
    if not a.size:
        return result | {"mode": "graph", "data": [[]], "count": 0}
    b = a.squeeze()

    if (
        b.ndim > 2
        or a.ndim > 3
        or (
            a.ndim == 3
            and (
                info == "dense_histogram"
                or result.get("components", {}).get("axis") == 0
            )
        )
    ):
        count = a.size // (a.shape[-2] * a.shape[-1])
        if plane < 0 or plane >= count:
            return None
        indices = tuple(int(i) for i in np.unravel_index(plane, a.shape[:-2]))
        result["slice"] = {"index": plane, "total": count, "indices": list(indices)}
        if plane == 0 and count <= 128 and a.nbytes <= 8 * 1024 * 1024:
            result["plane_keys"] = list(_plane_keys(a))
        a = b = a[indices]
    elif plane:
        return None
    bounds = {}
    finite = a[np.isfinite(a)]
    if finite.size:
        bounds = {"min": float(finite.min()), "max": float(finite.max())}
    if b.ndim <= 1:
        return result | bounds | {"mode": "graph", "count": a.size} | _curve(a)
    return result | bounds | {"mode": "matrix", "count": b.shape[0]} | _matrix(b)

def from_record(db, out, spec, *, plane=0):
    """Read stored numbers only when needed. PNG and NPY can both be matrices."""
    from agent_app.errors import ApiError

    from . import comparison, outputs, visual_delta

    if "items" in out:
        return None

    mode = _KIND.get(spec.get("info"))
    if "marks" in out and mode in (None, "rect", "polygon"):
        frame = (spec.get("attrs") or {}).get("frame")
        if not frame or frame == "camera":
            return None
    try:
        if out.get("ext") in ("png", "npy"):
            if value_views.is_raster(out.get("shape"), spec):
                return None
            value = visual_delta._array(outputs.find(db, out["sha256"], out["ext"]))
        else:
            value = comparison.value(db, out)
        return preview(value, spec, plane=plane)
    except (ApiError, OSError, ValueError, cv2.error):
        return None

def thumbnail(db, out, spec):
    """A compact description for a comparison grid, never the original file or JSON."""
    p = from_record(db, out, spec)
    if p:
        if p["mode"] == "graph" and len(p["data"][0]) > 128:
            tiny = _curve(np.asarray(p["data"][0]), 128)
            if p.get("indices"):
                tiny["indices"] = [p["indices"][i] for i in tiny["indices"]]
            p.update(tiny)
        if p["mode"] == "matrix":
            a = np.array(p["data"], dtype=np.float64)
            h, w = a.shape
            if h * w > 300:
                p["data"] = cv2.resize(
                    a, (min(w, 20), min(h, 15)), interpolation=cv2.INTER_AREA
                ).tolist()
                p["sampled"] = True
        if (
            p["mode"] in {"rect", "rotated", "ellipse", "points", "circles", "segments"}
            and len(p["data"]) > 100
        ):
            p.update(data=p["data"][:100], sampled=True)
        return {"preview": p}
    if "marks" in out:
        marks = out["marks"][:100]
        for m in marks:
            pts = m.get("points", [])
            if len(pts) > 128:
                m["points"] = [
                    pts[i] for i in np.linspace(0, len(pts) - 1, 128, dtype=int)
                ]
        frame = (spec.get("attrs") or {}).get("frame")
        if frame and frame != "camera":
            kind = "bbox" if marks and "xywh" in marks[0] else "closed_polygon"
            key = "xywh" if kind == "bbox" else "points"
            visual = preview(
                [m[key] for m in marks if key in m],
                {"info": kind, "attrs": {"frame": frame}},
            )
            return {"preview": visual} if visual else None
        return {"marks": marks, "objects": out["objects"]}
    if "items" in out:
        return {"items": out["items"][:1], "len": out.get("len", len(out["items"]))}
    if out.get("shape") and out.get("ext") in {"npy", "png"}:
        if signed_image(spec, out):
            return {
                k: out[k] for k in ("sha256", "ext", "shape", "min", "max") if k in out
            } | {"signed": True}
        from . import color_view

        return {
            k: out[k]
            for k in ("sha256", "ext", "shape", "mask")
            if k in out and not (k == "mask" and measured_field(spec))
        } | color_view.color_facts(spec, out)
    return None

def mark_preview(name, tiny, definitions):
    """Use the run's own object type, including for images with no objects."""
    from .to_results import result_of

    label = result_of(name)[0]
    shape = next((d["shape"] for d in definitions if d["name"] == label), None)
    if shape not in ("bbox", "polygon"):
        return None
    field = "xywh" if shape == "bbox" else "points"
    values = [m[field] for m in tiny["marks"] if field in m]
    visual = preview(values, {"info": "bbox" if shape == "bbox" else "closed_polygon"})
    if visual and len(values) < tiny["objects"]:
        visual["sampled"] = True
    return visual

def measured_field(spec):
    """A field with a physical unit is still a measurement when every pixel is zero."""
    spec = spec or {}
    return spec.get("unit") == "image" and bool(
        (spec.get("attrs") or {}).get("length_unit")
    )

def signed_image(spec, facts):
    """A directional response may be nonnegative (or zero) on one image.
    A value pattern alone cannot turn such a field into a binary mask."""
    shape = facts.get("shape", [])
    if not (
        len(shape) == 2 or len(shape) == 3 and shape[2] == 1
    ) or not value_views.is_raster(shape, spec):
        return False
    attrs = (spec or {}).get("attrs") or {}
    if (spec or {}).get("info") in {"movement_x", "movement_y", "stereo_disparity"}:
        return True
    return attrs.get("derivative_value") == "signed" or (
        facts.get("dtype", "").startswith(("int", "float"))
        and (facts.get("min") or 0) < 0
    )
