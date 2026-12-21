"""Show where two executions differ on one image, before preview scaling."""

import json
from functools import lru_cache

import cv2
import numpy as np
from agent_app.errors import invalid, not_found

from .. import pictures
from ..table import table
from . import color_view, outputs, run_values, runner

def _in_run(db, dataset, run, image):
    result = db.one(
        """SELECT f.outputs_json FROM flow_results f
           JOIN flow_runs r ON r.id=f.run_id WHERE r.dataset_id=? AND r.id=? AND f.image_id=?""",
        (dataset, run, image),
    )
    if not result:
        raise not_found("Result")
    return json.loads(result["outputs_json"] or "{}")

def saved_file(db, dataset, run, image, output, item):
    record = _in_run(db, dataset, run, image).get(output) or {}
    if "items" in record:
        if item is None or item < 0 or item >= len(record["items"]):
            raise not_found("Item")
        record = record["items"][item]
    elif item not in (None, 0):
        raise not_found("Item")
    if not record.get("sha256"):
        raise not_found("File")
    return outputs.find(db, record["sha256"], record["ext"])

def _array(path):
    if path.suffix == ".npy":
        if path.stat().st_size > pictures.NPY_BYTES:
            raise invalid("Array is too large for preview")
        return np.load(path, allow_pickle=False, mmap_mode="r")
    if path.suffix != ".png":
        raise not_found("Picture")
    return cv2.imread(str(path), cv2.IMREAD_UNCHANGED)

def _read(db, dataset, run, image, output, step, item):
    if step:
        from . import experiments

        _in_run(db, dataset, run, image)
        flow = experiments._ran_flow(db, dataset, run)
        preview = runner.look(db, dataset, flow, image)
        group = preview.get("picture_groups", {}).get(step)
        if group and item >= len(group):
            raise not_found("Step picture")
        file = group[item] if group else preview["pictures"].get(step)
        if not file:
            raise not_found("Step picture")
        return runner.kept_picture(db, (table.ROOT / file).resolve())
    return _array(saved_file(db, dataset, run, image, output, item))

@lru_cache(maxsize=4096)
def _facts(path):

    return pictures.mask_facts(_array(path))

def mask_stats(db, record):
    if "mask" in record:
        return record["mask"]
    shape = record.get("shape", [])
    if (
        record.get("ext") not in ("png", "npy")
        or "marks" in record
        or len(shape) not in (2, 3)
        or min(shape[:2]) < pictures.MIN_SIDE
        or (len(shape) == 3 and shape[-1] != 1)
        or record.get("max") not in (0, 1, 255)
        or record.get("min") not in (0, 1, 255)
    ):
        return None
    from agent_app.errors import ApiError

    try:
        return _facts(outputs.find(db, record["sha256"], record["ext"]))
    except (ApiError, OSError, ValueError, cv2.error):

        return None

def picture_region(path, boxes=()):
    """Validate coordinates in a saved image, independent of the camera frame."""
    image = _array(path)
    if not pictures.is_picture(image) and not color_view.dual_plane(image):
        raise invalid("The selected result is not an image")
    height, width = image.shape[:2]
    for x, y, w, h in boxes:
        if min(x, y) < 0 or min(w, h) <= 0 or x + w > width or y + h > height:
            raise invalid("The selection is outside the output image")
    return image

def region_values(pixels, boxes, channel=None):
    """Summarize original values, including sub-pixel-sized display details."""
    source = color_view.component(pixels, channel)
    rows = []
    for x, y, w, h in boxes:
        area = source[y : y + h, x : x + w]
        planes = [area] if area.ndim == 2 else np.moveaxis(area, -1, 0)
        measures = []
        for a in planes:
            valid = np.isfinite(a) if a.dtype.kind == "f" else None
            if valid is not None and not valid.all():
                a = a[valid]
            measures.append(
                {
                    "finite": int(a.size),
                    "min": a.min().item() if a.size else None,
                    "max": a.max().item() if a.size else None,
                    "mean": float(np.mean(a, dtype=np.float64)) if a.size else None,
                }
            )
        rows.append({"box": [x, y, w, h], "channels": measures})
    return runner.finite(rows)

def output_view(
    path, box=None, size=1024, *, space=None, channel=None, signed_limit=None
):
    """The exact saved output or its crop, reduced only for display."""
    image = picture_region(path, [box] if box is not None else [])
    mask = (
        pictures.membership(image) if signed_limit is None and channel is None else None
    )
    if mask is not None:
        image = mask
    if box is not None:
        x, y, w, h = box
        image = image[y : y + h, x : x + w]
        if min(w, h) < pictures.MIN_SIDE:

            image = np.repeat(
                np.repeat(image, max(1, (pictures.MIN_SIDE + h - 1) // h), 0),
                max(1, (pictures.MIN_SIDE + w - 1) // w),
                1,
            )
    if signed_limit is not None:
        return signed_picture(image, signed_limit, size)
    return color_view.color_picture(image, space, channel, size)

def mask_picture(path, overlay, *, size=2048, thumbnail=False):
    return mask_array(_array(path), overlay, size=size, thumbnail=thumbnail)

def mask_array(value, overlay, *, size, thumbnail=False):
    """Give an in-memory preview and a stored mask the same display convention."""
    binary = pictures.membership(value)
    if binary is None:
        raise invalid("Not a binary image")
    if not overlay:
        if thumbnail and max(binary.shape) > size:

            height, width = binary.shape
            scale = size / max(width, height)
            small = cv2.resize(
                binary.astype(np.float32),
                (max(1, round(width * scale)), max(1, round(height * scale))),
                interpolation=cv2.INTER_AREA,
            )
            ok, encoded = cv2.imencode(".png", np.uint8(small > 0) * 255)
            if not ok:
                raise invalid("Cannot create mask thumbnail")
            return encoded.tobytes()
        return pictures.array_picture(binary, size)
    visual = np.zeros((*binary.shape, 4), np.uint8)
    visual[binary != 0] = (77, 80, 255, 255)
    return pictures.array_picture(visual, 2048)

def _regions(delta):
    """Original pixel coordinates; small isolated differences can disappear
    when the overview is reduced. These markers are never written into a mask."""
    binary = delta.astype(np.uint8)
    bounds = cv2.boundingRect(binary)
    points = []
    total = cv2.countNonZero(binary)
    if 0 < total <= min(12000, delta.size // 100):
        contours, _ = cv2.findContours(
            binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
        )
        if len(contours) <= 32:
            points = sorted(
                (cv2.boundingRect(c) for c in contours), key=lambda b: (b[1], b[0])
            )
    return json.dumps(
        {"shape": delta.shape, "bounds": bounds, "spots": points}, separators=(",", ":")
    )

def _different(before, after):
    delta = before != after
    if before.dtype.kind == "f" and after.dtype.kind == "f":
        delta &= ~(np.isnan(before) & np.isnan(after))
    return delta

def difference_counts(before, after, unit, channel=None, plane=None):
    """Count changed positions before scaling. Several altered color channels
    still count as one pixel. Arrays use literal per-element comparisons."""
    picture = unit == "pixels"
    if before is None or after is None:
        return None
    if plane is not None:
        if picture or before.ndim < 3 or before.shape != after.shape or not before.size:
            return None
        if not 0 <= plane < before.size // (before.shape[-2] * before.shape[-1]):
            return None
        indices = np.unravel_index(plane, before.shape[:-2])
        before, after = before[indices], after[indices]
    if channel is not None:
        if not picture:
            raise invalid("Choose a channel only for images")
        before, after = (color_view.component(v, channel) for v in (before, after))
    if picture:
        for v in (before, after):
            if not color_view.dual_plane(v):
                pictures.as_image_shape(v)
        before, after = (
            v[:, :, 0] if v.ndim == 3 and v.shape[2] == 1 else v
            for v in (before, after)
        )
    if (
        before.shape != after.shape
        or before.size == 0
        or before.ndim < 1
        or any(v.dtype.kind not in "biuf" for v in (before, after))
    ):
        return None
    binary = (
        channel is None and picture and runner.is_mask(before) and runner.is_mask(after)
    )

    stripe = max(1, 1_048_576 // (before.size // len(before)))
    total = changed = 0
    for i in range(0, len(before), stripe):
        a, b = before[i : i + stripe], after[i : i + stripe]
        delta = (a != 0) != (b != 0) if binary else _different(a, b)
        if picture and delta.ndim == 3:
            delta = delta.any(axis=2)
        total += delta.size
        changed += int(np.count_nonzero(delta))
    return {"changed": changed, "total": total}

@lru_cache(maxsize=4096)
def _measured(old, new, unit, channel, plane=None):

    a = _array(old)
    return difference_counts(a, a if old == new else _array(new), unit, channel, plane)

def _pair_basis(db, dataset, run, body):
    old, new = (
        run_values.of_run(db, dataset, key).outputs.get(body.output, {})
        for key in (body.against, run)
    )
    axes = run_values.basis(old)
    if axes != run_values.basis(new):
        raise invalid("The two outputs have different axes, frames or channels")
    return axes

def change_counts(db, dataset, run, body):
    """Read a bounded batch of saved files. A skipped row is not zero."""
    from agent_app.errors import ApiError

    try:
        basis = _pair_basis(db, dataset, run, body)
    except ApiError:
        return dict.fromkeys(body.images)
    if basis["raster"] is not None and (body.unit == "pixels") != basis["raster"]:
        return dict.fromkeys(body.images)
    result = {}
    for image in dict.fromkeys(body.images):
        try:
            old = saved_file(db, dataset, body.against, image, body.output, None)
            new = saved_file(db, dataset, run, image, body.output, None)
            if old.suffix not in (".npy", ".png") or new.suffix not in (".npy", ".png"):
                result[image] = None
                continue
            result[image] = _measured(old, new, body.unit, body.channel, body.plane)
        except (ApiError, OSError, ValueError, cv2.error):
            result[image] = None
    return result

def render(before, after, *, overlay=False, channel=None, space=None):
    """Use inequalities, never unsigned subtraction. For a pair of binary
    masks compare membership even if their two foreground codes differ."""
    if channel is not None:
        before, after = (color_view.component(v, channel) for v in (before, after))
    for v in before, after:
        if not color_view.dual_plane(v):
            pictures.as_image_shape(v)
    before, after = (
        a[:, :, 0] if a.ndim == 3 and a.shape[2] == 1 else a for a in (before, after)
    )
    if before.shape != after.shape:
        raise invalid("Different image dimensions or channel counts")
    meta = {"X-Pixels": str(after.shape[0] * after.shape[1])}
    binary = channel is None and runner.is_mask(before) and runner.is_mask(after)
    if binary:
        added = (before == 0) & (after != 0)
        removed = (before != 0) & (after == 0)
        delta = added | removed
        meta["X-Added"] = str(np.count_nonzero(added))
        meta["X-Removed"] = str(np.count_nonzero(removed))
    else:
        delta = _different(before, after)
        if delta.ndim == 3:
            delta = delta.any(axis=2)
    meta["X-Changed"] = str(np.count_nonzero(delta))
    backdrop = (
        after[:, :, 0]
        if color_view.dual_plane(after)
        else color_view.as_bgr(after, space)
        if channel is None
        else after
    )
    gray = np.asarray(pictures.as_image(backdrop).convert("L"))
    view = cv2.cvtColor(18 + gray // 3, cv2.COLOR_GRAY2BGR)
    view[delta] = (240, 225, 38)
    if binary:
        view[removed] = (66, 155, 255)
    meta["X-Regions"] = _regions(delta)
    if binary and overlay:
        view = cv2.cvtColor(view, cv2.COLOR_BGR2BGRA)
        view[~delta, 3] = 130
    return pictures.array_picture(view, 2048), meta

def picture(db, dataset, run, body):
    if bool(body.output) == bool(body.step) or (body.against_step and not body.step):
        raise invalid("Specify one output or step")
    if body.output:
        axes = _pair_basis(db, dataset, run, body)
        if axes["raster"] is False:
            raise invalid("Two pixel outputs required")
    before = _read(
        db,
        dataset,
        body.against,
        body.image,
        body.output,
        body.against_step or body.step,
        body.item,
    )
    after = _read(db, dataset, run, body.image, body.output, body.step, body.item)
    return render(
        before,
        after,
        overlay=body.overlay and bool(body.output),
        channel=body.channel,
        space=body.space,
    )

def signed_pixels(array, limit, size):
    """Display negative responses in orange, positive in mint and zero in dark slate.
    Preserve narrow boundaries on reduction, and never write to the saved array.
    """
    return signed_colors(signed_sample(array, size), limit)

def signed_sample(array, size):
    pictures.as_image_shape(array)
    if array.ndim == 3 and array.shape[2] == 1:
        array = array[:, :, 0]
    if array.ndim != 2:
        raise invalid("A single-channel field is required")
    h, w = array.shape

    if max(h, w) > size:
        scale = max(h, w) / size
        radius = int(np.ceil(scale))
        dims = (max(1, round(w / scale)), max(1, round(h / scale)))
        kernel = np.ones((radius, radius), np.uint8)
        data = array.astype(np.float32, copy=False)
        low = cv2.resize(cv2.erode(data, kernel), dims, interpolation=cv2.INTER_NEAREST)
        high = cv2.resize(
            cv2.dilate(data, kernel), dims, interpolation=cv2.INTER_NEAREST
        )
        return np.where(np.abs(low) > np.abs(high), low, high)
    return array

def signed_colors(array, limit):
    if not np.isfinite(limit) or limit <= 0:
        raise invalid("A positive finite scale is required")
    finite = np.isfinite(array)

    x = np.sqrt(np.clip(np.abs(array.astype(np.float64)) / limit, 0, 1)).astype(
        np.float32
    )
    x[~finite] = 0
    result = np.empty((*array.shape, 3), np.uint8)
    for i, (zero, negative, positive) in enumerate(
        ((63, 64, 204), (48, 157, 245), (35, 255, 70))
    ):
        result[:, :, i] = zero + x * np.where(
            array < 0, negative - zero, positive - zero
        )
    result[~finite] = (125, 90, 146)
    return result

def signed_picture(array, limit, size, kind="PNG"):
    result = signed_pixels(array, limit, size)
    ok, data = cv2.imencode(".jpg" if kind == "JPEG" else ".png", result)
    if not ok:
        raise invalid("Preview unavailable")
    return data.tobytes()
