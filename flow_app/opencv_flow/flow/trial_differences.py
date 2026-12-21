"""Compare saved candidates without running the flow again.

Only like-for-like output pixels are comparable. Equality is exact, not an
acceptance test. Select crops on the union of all changes, independent of the
order in which the worker tried the settings.
"""

import json

import cv2
import numpy as np
from agent_app.errors import ApiError, invalid, not_found

from . import comparison, outputs, store, sweep

MAX_BYTES = 128 * 1024**2
SIDE = 208
MAX_REGIONS = 3

def _groups(entries):
    by_content = {}
    for number, key in entries:
        by_content.setdefault(key, []).append(number)
    return list(by_content.values())

def _mask(left, right):
    diff = left != right
    return np.any(diff, axis=2) if diff.ndim == 3 else diff

def _boxes(mask):
    """Pick high-change regions plus a small isolated change when available."""
    h, w = mask.shape
    cells = []
    for y in range(0, h, SIDE):
        for x in range(0, w, SIDE):
            area = mask[y : y + SIDE, x : x + SIDE]
            count = int(np.count_nonzero(area))
            if count:
                cells.append((count, x, y))
    cells.sort(key=lambda c: -c[0])
    chosen = cells[:MAX_REGIONS]
    if len(cells) > MAX_REGIONS and cells[-1][0] < chosen[-1][0]:
        chosen[-1] = cells[-1]
    result = []
    for _, x, y in chosen:
        area = mask[y : y + SIDE, x : x + SIDE]
        dy, dx = np.nonzero(area)

        left = min(
            max(0, x + (int(dx.min()) + int(dx.max()) + 1 - SIDE) // 2),
            max(0, w - SIDE),
        )
        top = min(
            max(0, y + (int(dy.min()) + int(dy.max()) + 1 - SIDE) // 2),
            max(0, h - SIDE),
        )
        box = [left, top, min(w, SIDE), min(h, SIDE)]
        if box not in result:
            result.append(box)
    return result

def _patches(frames, boxes, mask):
    regions = []
    for x, y, w, h in boxes:
        parts = {n: a[y : y + h, x : x + w] for n, a in frames.items()}
        groups = _groups((n, p.tobytes()) for n, p in parts.items())
        regions.append(
            {
                "box": [x, y, w, h],
                "varying_pixels": int(mask[y : y + h, x : x + w].sum()),
                "groups": groups,
            }
        )
    return regions

def _display(frame):
    if frame.dtype == np.uint16:
        frame = (frame >> 8).astype(np.uint8)
    if frame.ndim == 2:
        return cv2.cvtColor(frame, cv2.COLOR_GRAY2BGR)
    return frame

def _draw(frames, regions, base, ref):
    """The labels identify the exact local groups in the response, in value order."""
    width = SIDE + 6
    height = SIDE + 27
    cols = min(5, max(len(r["groups"]) for r in regions))
    rows = sum((len(r["groups"]) + cols - 1) // cols for r in regions)
    canvas = np.full((height * rows, cols * width, 3), 245, np.uint8)
    row = 0
    for i, region in enumerate(regions):
        x, y, w, h = region["box"]
        for j, group in enumerate(region["groups"]):
            left = (j % cols) * width + 3
            top = (row + j // cols) * height
            label = f"{i + 1}.{j + 1}  {group[0]:g}"
            if len(group) > 1:
                label += f" +{len(group) - 1}"
            if base in group:
                label += " B"
            if ref != base and ref in group:
                label += " R"
            cv2.putText(
                canvas,
                label,
                (left, top + 16),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.48,
                (117, 55, 39),
                1,
                cv2.LINE_AA,
            )
            crop = _display(frames[group[0]][y : y + h, x : x + w])
            canvas[top + 22 : top + 22 + h, left : left + w] = crop
        row += (len(region["groups"]) + cols - 1) // cols
    return canvas

def _raster(db, entries):
    """Display only ordinary, spatial PNGs with matching shape and type."""
    specs = list(entries.values())
    if not specs or any(v.get("ext") != "png" for v in specs):
        return {}, "not_raster"
    shape = specs[0].get("shape") or []
    dtype = specs[0].get("dtype")
    if any(v.get("shape") != shape or v.get("dtype") != dtype for v in specs):
        return {}, "incompatible"
    if not (
        len(shape) == 2 or (len(shape) == 3 and shape[2] in (1, 3))
    ) or dtype not in ("uint8", "uint16"):
        return {}, "not_raster"
    hashes = {v["sha256"] for v in specs}
    if len(hashes) * int(np.prod(shape)) * np.dtype(dtype).itemsize > MAX_BYTES:
        return {}, "large"
    loaded = {}
    for sha in hashes:
        try:
            path = outputs.find(db, sha, "png")
            frame = cv2.imread(str(path), cv2.IMREAD_UNCHANGED)
        except (ApiError, cv2.error, OSError):
            return {}, "missing"
        if (
            frame is None
            or list(frame.shape) != shape[: frame.ndim]
            or str(frame.dtype) != dtype
        ):
            return {}, "missing"
        loaded[sha] = frame
    return {n: loaded[v["sha256"]] for n, v in entries.items()}, None

def _analyze(db, entries, result, reference, box):
    frames, error = _raster(db, entries)
    if error:
        result["reason"] = error
        return
    first = next(iter(frames.values()))
    h, w = first.shape[:2]
    result["size"] = [w, h]
    if box is not None:
        x, y, bw, bh = box
        if (
            x < 0
            or y < 0
            or min(bw, bh) < 1
            or max(bw, bh) > SIDE
            or x + bw > w
            or y + bh > h
        ):
            raise invalid(
                f"Use [x,y,width,height] within the output, at most {SIDE} pixels on each side"
            )
    base = result["baseline"]
    other = frames.get(reference)
    original = frames.get(base)
    changes = np.zeros((h, w), dtype=bool)
    previous = None

    def different(a, b):
        if a is None or b is None:
            return None
        return 0 if a is b else int(np.count_nonzero(_mask(a, b)))

    for item in result["values"]:
        a = frames.get(item["value"])
        if a is not None:
            if a is not first:
                changes |= _mask(a, first)
            item["baseline_pixels"] = different(a, original)
            item["adjacent_pixels"] = different(a, previous)
            if reference != base:
                item["reference_pixels"] = different(a, other)
        previous = a
    result["varying_pixels"] = int(changes.sum())
    result["common_pixels"] = int(changes.size) - result["varying_pixels"]
    if not result["varying_pixels"] and not box:
        return
    boxes = [box] if box else _boxes(changes)
    regions = _patches(frames, boxes, changes)
    result["regions"] = regions
    visible = np.zeros_like(changes)
    for x, y, bw, bh in boxes:
        visible[y : y + bh, x : x + bw] = True
    result["outside_pixels"] = int(np.count_nonzero(changes & ~visible))
    if not box and max(w, h) <= sweep.TILE:
        return
    facts = {
        "version": 1,
        "baseline": base,
        "reference": reference,
        "regions": regions,
        "files": [[n, v["sha256"]] for n, v in entries.items()],
    }
    result["detail_sheet"] = sweep._kept_sheet(
        db, "sweep-regions", facts, lambda: _draw(frames, regions, base, reference)
    )["image"]

def describe(
    db, dataset, trial, *, image_id=None, output=None, reference=None, box=None
):
    answer = trial.get("answer") or {}
    images = trial.get("image_ids") or []
    if not images or not trial.get("variants") or "now" not in answer:
        return {"reason": "no_runs", "trial_id": trial["id"]}
    image_id = image_id or images[0]
    if image_id not in images:
        raise invalid("Image is not in this trial")
    variants = sorted(
        (
            v
            for v in trial["variants"]
            if isinstance(v["change"].get("value"), (int, float))
        ),
        key=lambda v: v["change"]["value"],
    )
    values = [v["change"]["value"] for v in variants]
    base = answer["now"]
    if reference is not None and reference not in values:
        raise invalid("Choose a tested reference value")
    if reference is None:
        reference = base
    saved = {}
    available = []
    for v in variants:
        run = v["run"]
        if not run or run["state"] != "done":
            continue
        row = db.one(
            """SELECT f.outputs_json FROM flow_results f JOIN flow_runs r ON r.id=f.run_id
               WHERE f.run_id=? AND r.dataset_id=? AND f.image_id=? AND f.refusal IS NULL""",
            (run["id"], dataset, image_id),
        )
        if row:
            record = json.loads(row[0] or "{}")
            for key in record:
                if key not in available:
                    available.append(key)
            saved[v["change"]["value"]] = record
    selected = (answer.get("sheet") or {}).get("show") or (
        answer.get("tiles") or {}
    ).get("show")
    if output is None:
        output = (
            selected
            if selected in available
            else next(
                (
                    key
                    for key in available
                    if any(s.get(key, {}).get("ext") == "png" for s in saved.values())
                ),
                next(iter(available), None),
            )
        )
    elif output not in available and saved:
        return {
            "trial_id": trial["id"],
            "output": output,
            "available": available,
            "image_id": image_id,
            "reason": "not_saved",
        }
    entries = {}
    for n, record in saved.items():
        v = record.get(output)
        if not v or ("items" in v and v.get("len") != len(v["items"])):
            continue
        entries[n] = v
    image = db.one("SELECT name FROM images WHERE id=?", (image_id,))
    result = {
        "trial_id": trial["id"],
        "write": trial["write_id"],
        "image_id": image_id,
        "name": image[0] if image else image_id,
        "output": output,
        "available": available,
        "images": len(images),
        "held": answer.get("held") or [],
        "baseline": base,
        "reference": reference,
        "groups": _groups((n, comparison.signature(v)) for n, v in entries.items()),
        "values": [
            {
                "value": v["change"]["value"],
                "variant": v["number"],
                "saved_run": v["run"]["id"] if v.get("run") else None,
                "available": v["change"]["value"] in entries,
            }
            for v in variants
        ],
        "unavailable": [n for n in values if n not in entries],
    }
    if len(entries) < 2:
        result["reason"] = "no_runs"
    elif len(entries) > 32:
        result["reason"] = "large"
    else:
        _analyze(db, entries, result, reference, box)
    return result

def for_trial(db, dataset, trial_id, **kwargs):
    kept = store.trials(db, dataset, kind="range", ids=[trial_id])
    if not kept:
        raise not_found("Range trial")
    return describe(db, dataset, kept[0], **kwargs) | {
        "image_ids": kept[0].get("image_ids") or []
    }
