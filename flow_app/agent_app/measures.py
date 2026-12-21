import math

from fastapi import APIRouter, Request

from .datasets import dataset_row
from .drafts import plan_now
from .images import image_file, image_info
from .references import resolved

router = APIRouter(prefix="/v1")

def _round(value):
    return round(float(value), 1)

def _polygon(points):
    """(area, perimeter) of a closed outline."""
    n = len(points)
    area = 0.0
    perimeter = 0.0
    for i in range(n):
        x0, y0 = points[i]
        x1, y1 = points[(i + 1) % n]
        area += x0 * y1 - x1 * y0
        perimeter += math.hypot(x1 - x0, y1 - y0)
    return abs(area) / 2, perimeter

def measure(geometry):
    """A drawn shape's sizes in px: width, height, side (the smaller of them) and area; an
    outline also its perimeter, thickness (2 x area / perimeter: a thin strip's width) and length
    (half the perimeter less the thickness: a thin strip's length). None for a whole image."""
    kind = (geometry or {}).get("type")
    if kind == "bbox":
        _, _, w, h = geometry["xywh"]
        return {
            "width": _round(w),
            "height": _round(h),
            "side": _round(min(w, h)),
            "area": _round(w * h),
        }
    if kind == "polygon" and len(geometry.get("points") or []) >= 3:
        points = geometry["points"]
        xs = [p[0] for p in points]
        ys = [p[1] for p in points]
        w, h = max(xs) - min(xs), max(ys) - min(ys)
        area, perimeter = _polygon(points)
        thickness = 2 * area / perimeter if perimeter else 0.0
        return {
            "width": _round(w),
            "height": _round(h),
            "side": _round(min(w, h)),
            "area": _round(area),
            "perimeter": _round(perimeter),
            "thickness": _round(thickness),
            "length": _round(max(perimeter / 2 - thickness, 0.0)),
        }
    return None

def edge_blur(gray, points, reach=8, step=6.0):
    """How wide an outline's edge is on the image, in px: the gray level across the edge, along
    its normal, rises from a tenth to nine tenths of its change over this distance (the median
    of the places along the outline that change by 16 levels or more). None when too few do."""
    import cv2
    import numpy as np

    widths = []
    offsets = np.arange(-reach, reach + 1, 0.5, dtype=np.float32)
    n = len(points)
    for i in range(n):
        x0, y0 = points[i]
        x1, y1 = points[(i + 1) % n]
        length = math.hypot(x1 - x0, y1 - y0)
        if length < 1:
            continue
        nx, ny = -(y1 - y0) / length, (x1 - x0) / length
        for t in np.arange(step / 2, length, step):
            cx = x0 + (x1 - x0) * t / length
            cy = y0 + (y1 - y0) * t / length
            map_x = (cx + nx * offsets).reshape(1, -1).astype(np.float32)
            map_y = (cy + ny * offsets).reshape(1, -1).astype(np.float32)
            profile = cv2.remap(
                gray, map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE
            ).ravel()
            low, high = float(profile[:4].mean()), float(profile[-4:].mean())
            if abs(high - low) < 16:
                continue
            rising = (profile - low) / (high - low)

            above_10 = np.nonzero(rising >= 0.1)[0]
            above_90 = np.nonzero(rising >= 0.9)[0]
            if not len(above_10) or not len(above_90):
                continue
            widths.append(abs(offsets[above_90[0]] - offsets[above_10[0]]))
    if len(widths) < 3:
        return None
    return _round(float(np.median(widths)))

def _gray(db, image_id):
    import cv2
    import numpy as np

    data, _ = image_file(db, image_id)
    image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE)
    return None if image is None else image.astype(np.float32)

def plan_measures(db, dataset_id):
    """{samples: [{image_id, name, objects: [{id, label, shape, measures}]}], smallest: {label:
    {side, length, thickness}}}: the plan's samples (its references) measured, and each
    label's smallest, which a rule's number is set a little below."""
    dataset_row(db, dataset_id)
    plan = resolved(db, plan_now(db, dataset_id))
    samples, smallest = [], {}
    for reference in (plan or {}).get("references") or []:
        gray = None
        objects = []
        for a in reference["annotations"]:
            geometry = a.get("geometry") or {}
            sizes = measure(geometry)
            if sizes is None:
                continue
            if geometry.get("type") == "polygon":
                if gray is None:
                    gray = _gray(db, reference["image_id"])
                if gray is not None:
                    sizes["edge_blur"] = edge_blur(gray, geometry["points"])
            objects.append(
                {
                    "id": a.get("id"),
                    "label": a["label"],
                    "shape": geometry.get("type"),
                    "measures": sizes,
                }
            )
            least = smallest.setdefault(a["label"], {})
            for key in ("side", "length", "thickness"):
                if key in sizes:
                    least[key] = min(least.get(key, sizes[key]), sizes[key])
        samples.append(
            {
                "image_id": reference["image_id"],
                "name": image_info(db, reference["image_id"])["name"],
                "objects": objects,
            }
        )
    return {"samples": samples, "smallest": smallest}

@router.get("/datasets/{dataset_id}/plan/measures")
def get_plan_measures(request: Request, dataset_id: str):
    return plan_measures(request.app.state.db, dataset_id)
