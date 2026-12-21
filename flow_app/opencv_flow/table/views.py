import math
import uuid

import cv2
import numpy as np
from agent_app.errors import invalid

from ..flow.image_pixels import read_pixels
from .table import readable, shown

SMALL, LARGE = 480, 960
MARGIN_LEFT, MARGIN_TOP = 46, 30
COLORS = [(0, 200, 255), (255, 160, 0), (80, 220, 80), (255, 80, 255), (60, 60, 255)]

def stats(values):
    """The brightness of pixels (one channel) as numbers."""
    v = values.astype(np.float64).ravel()
    p = np.percentile(v, [5, 50, 95])
    return {
        "mean": round(float(v.mean()), 3),
        "std": round(float(v.std()), 3),
        "min": float(v.min()),
        "max": float(v.max()),
        "p5": float(p[0]),
        "p50": float(p[1]),
        "p95": float(p[2]),
    }

def channels(image):
    if image.ndim == 2:
        return {"gray": image}
    names = {3: "bgr", 4: "bgra"}.get(image.shape[2], "c" * image.shape[2])
    return {name: image[:, :, i] for i, name in enumerate(names)}

def measured(image, roi=None):
    part = (
        image
        if roi is None
        else image[roi[1] : roi[1] + roi[3], roi[0] : roi[0] + roi[2]]
    )
    out = {"pixels": int(part.shape[0] * part.shape[1])}
    out |= {name: stats(c) for name, c in channels(part).items()}
    return out

def displayable(image):
    """8-bit BGR for drawing; deeper or float images are stretched to their own range."""
    note = None
    if image.dtype != np.uint8:
        lo, hi = float(np.min(image)), float(np.max(image))
        note = f"{image.dtype} を {lo:g}〜{hi:g} から 0〜255 に引き伸ばして表示"
        image = (
            np.zeros(image.shape, np.uint8)
            if hi <= lo
            else ((image.astype(np.float64) - lo) * (255.0 / (hi - lo))).astype(
                np.uint8
            )
        )
    if image.ndim == 2:
        image = cv2.cvtColor(image, cv2.COLOR_GRAY2BGR)
    elif image.shape[2] == 4:
        image = cv2.cvtColor(image, cv2.COLOR_BGRA2BGR)
    return image, note

def tick_step(span, pixels_per_unit):
    """A step of 1, 2 or 5 times a power of ten, at least 40 picture pixels apart."""
    raw = 40 / pixels_per_unit
    power = 10 ** math.floor(math.log10(max(raw, 1e-9)))
    for m in (1, 2, 5, 10):
        if m * power >= raw:
            return max(1, int(m * power))
    return max(1, int(span))

def picture(image, rois, grid):
    h, w = image.shape[:2]
    longest = max(h, w)
    scale = (
        min(8, LARGE // longest)
        if longest < SMALL
        else LARGE / longest
        if longest > LARGE
        else 1
    )
    shown_image, note = displayable(image)
    size = (max(1, round(w * scale)), max(1, round(h * scale)))
    body = cv2.resize(
        shown_image,
        size,
        interpolation=cv2.INTER_NEAREST if scale >= 1 else cv2.INTER_AREA,
    )
    canvas = np.full((size[1] + MARGIN_TOP, size[0] + MARGIN_LEFT, 3), 245, np.uint8)
    canvas[MARGIN_TOP:, MARGIN_LEFT:] = body
    font = cv2.FONT_HERSHEY_SIMPLEX
    if grid:
        step = tick_step(longest, scale)
        for x in range(0, w + 1, step):
            px = MARGIN_LEFT + round(x * scale)
            cv2.line(
                canvas, (px, MARGIN_TOP - 6), (px, MARGIN_TOP - 1), (60, 60, 60), 1
            )
            cv2.line(
                canvas, (px, MARGIN_TOP), (px, canvas.shape[0] - 1), (150, 150, 150), 1
            )
            cv2.putText(
                canvas,
                str(x),
                (px - 8, MARGIN_TOP - 10),
                font,
                0.4,
                (40, 40, 40),
                1,
                cv2.LINE_AA,
            )
        for y in range(0, h + 1, step):
            py = MARGIN_TOP + round(y * scale)
            cv2.line(
                canvas, (MARGIN_LEFT - 6, py), (MARGIN_LEFT - 1, py), (60, 60, 60), 1
            )
            cv2.line(
                canvas, (MARGIN_LEFT, py), (canvas.shape[1] - 1, py), (150, 150, 150), 1
            )
            cv2.putText(
                canvas, str(y), (4, py + 4), font, 0.4, (40, 40, 40), 1, cv2.LINE_AA
            )
        cv2.putText(
            canvas, "x", (MARGIN_LEFT - 18, 12), font, 0.4, (0, 0, 0), 1, cv2.LINE_AA
        )
        cv2.putText(
            canvas, "y", (6, MARGIN_TOP - 2), font, 0.4, (0, 0, 0), 1, cv2.LINE_AA
        )
    for n, (x, y, rw, rh) in enumerate(rois, 1):
        color = COLORS[(n - 1) % len(COLORS)]
        p0 = (MARGIN_LEFT + round(x * scale), MARGIN_TOP + round(y * scale))
        p1 = (
            MARGIN_LEFT + round((x + rw) * scale) - 1,
            MARGIN_TOP + round((y + rh) * scale) - 1,
        )
        cv2.rectangle(canvas, p0, p1, color, 2)
        cv2.putText(
            canvas, str(n), (p0[0] + 3, p0[1] + 14), font, 0.5, color, 1, cv2.LINE_AA
        )
    ok, png = cv2.imencode(".png", canvas)
    if not ok:
        raise invalid("Could not draw the picture")
    return png.tobytes(), (canvas.shape[1], canvas.shape[0]), scale < 1, note

def look(path, rois, grid):
    """The picture of an image and its numbers; rois are [x, y, width, height] in its pixels."""
    where = readable(path)
    image = None if where.suffix == ".npy" else read_pixels(where)
    if image is None:
        if where.suffix == ".npy":
            image = np.load(where, allow_pickle=False)
        else:
            raise invalid(f"Not an image: {path}")
    h, w = image.shape[:2]
    rois = [tuple(int(v) for v in r) for r in rois or []]
    for r in rois:
        x, y, rw, rh = r
        if rw <= 0 or rh <= 0 or x < 0 or y < 0 or x + rw > w or y + rh > h:
            raise invalid(
                f"The region {list(r)} is not inside the image ({w}x{h})",
                region=list(r),
            )
    png, size, shrunk, note = picture(image, rois, grid)
    data = {
        "path": shown(where),
        "size": [w, h],
        "dtype": str(image.dtype),
        "channels": 1 if image.ndim == 2 else int(image.shape[2]),
        "whole": measured(image),
        "regions": [
            {"n": n, "roi": list(r)} | measured(image, r) for n, r in enumerate(rois, 1)
        ],
    }
    if note:
        data["display"] = note
    view = {
        "view_id": uuid.uuid4().hex[:12],
        "image_id": shown(where),
        "output_size": size,
        "shrunk": shrunk,
        "drawn": [{"n": n, "roi": list(r)} for n, r in enumerate(rois, 1)],
    }
    return png, view, data
