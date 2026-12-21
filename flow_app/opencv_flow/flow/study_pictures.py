"""Compare saved output crops. Descriptions come from observations, never from a pixel count."""

import cv2
import numpy as np
from agent_app.errors import invalid

from . import trial_differences

def validate(db, picture, saved):
    if (
        any(
            not s or s.get("preview") or s.get("signed") or s.get("color_space")
            for s in saved.values()
        )
        or len({s.get("frame") for s in saved.values()}) != 1
    ):
        raise invalid("Use saved pictures in the same output coordinates")
    frames, error = trial_differences._raster(db, saved)
    if error:
        raise invalid("Use comparable saved PNG outputs")
    height, width = next(iter(frames.values())).shape[:2]
    seen = set()
    for row in picture.regions:
        x, y, w, h = row.box
        if (
            tuple(row.box) in seen
            or min(w, h) < 1
            or x + w > width
            or y + h > height
            or len(row.captions) != len(frames)
        ):
            raise invalid(
                "Give distinct areas inside the output and one caption per value"
            )
        seen.add(tuple(row.box))

        crops = []
        for frame, caption in zip(frames.values(), row.captions, strict=True):
            crop = frame[y : y + h, x : x + w]
            if any(
                text != caption and np.array_equal(crop, other) for other, text in crops
            ):
                raise invalid("Use the same caption for identical crops")
            crops.append((crop, caption))

def match(pictures, candidates, center, image, output):
    """Only the exact tested values and output bytes support the recorded claims."""
    for p in pictures:
        if (
            center not in p["values"]
            or (image is not None and image != p["image_id"])
            or (output is not None and output != p["output"])
        ):
            continue
        for n, sha in zip(p["values"], p["hashes"], strict=True):
            c = candidates.get(n)
            sig = c and c.cells.get(p["image_id"], {}).get(p["output"])
            if not sig or sig[1][:2] != ("png", sha):
                break
        else:
            return p
    return None

def separate_sites(site, union, deltas):
    """An old inspection may cover several small, distant changes. Prefer a
    close-up for each candidate's largest change within that inspection.
    Leave a single continuous change or a dense texture together."""
    x, y, w, h = site
    view = np.s_[y : y + h, x : x + w]
    mask = union[view].astype(np.uint8)
    if not mask.any():
        return [site]

    count, labels, stats, _ = cv2.connectedComponentsWithStats(
        cv2.dilate(mask, np.ones((7, 7), np.uint8))
    )
    if count <= 2:
        return [site]
    amounts = [np.bincount(labels[m[view]], minlength=count) for m in deltas]
    picked = []
    total = sum(amounts)
    for scores in [*amounts, total]:

        def rank(j, scores=scores):

            return (-scores[j], -total[j] if picked else 0, stats[j, 0])

        for i in sorted(range(1, count), key=rank):
            if not scores[i]:
                break
            left, top, width, height = map(int, stats[i, :4])
            if picked:
                a, b, c, d = picked[0]
                if (
                    max(left - a - c, a - left - width, top - b - d, b - top - height)
                    < 24
                ):
                    continue
            picked.append((left, top, width, height))
            break
        if len(picked) == 2:
            return [(x + a, y + b, c, d) for a, b, c, d in picked]
    return [site]

def area(frames, center, union, box):
    """The same numbered area, margins and differences at every value and zoom."""
    x, y, w, h = box
    view = np.s_[y : y + h, x : x + w]
    changed = union[view]
    dx, dy, bw, bh = cv2.boundingRect(changed.astype(np.uint8))

    pad_x, pad_y = max(3, round(w * 0.055)), max(3, round(h * 0.09))
    left, top = max(0, dx - pad_x), max(0, dy - pad_y)
    right, bottom = min(w, dx + bw + pad_x), min(h, dy + bh + pad_y)
    focus = [x + left, y + top, right - left, bottom - top] if bw else box
    ref = frames[center][view]
    parts = [im[view] for im in frames.values()]
    counts = [int(trial_differences._mask(part, ref).sum()) for part in parts]
    result = {"box": box, "focus": focus, "pixels": counts}

    if ref.ndim == 2 and all(np.all((a == 0) | (a == 255)) for a in parts):
        result["white"] = [int(np.count_nonzero(a)) for a in parts]
        if sum(counts) <= 2048 and any(counts):

            def points(mask):
                rows, cols = np.nonzero(mask)
                return np.column_stack([cols + x, rows + y]).tolist()

            result["changes"] = [
                {"added": points(a > ref), "lost": points(a < ref)} for a in parts
            ]
    return result
