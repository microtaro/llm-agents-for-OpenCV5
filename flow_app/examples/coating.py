"""Deterministic dark coating with bright pinholes and exterior fiducials.
Only images/ belongs to the application. The reference masks are kept separately.
"""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np

def make_panel(index, sizes):
    rng = np.random.default_rng(9712 + index)
    h, w = 400, 640
    y, x = np.mgrid[:h, :w]
    metal = (
        105
        + 22 * np.sin(x * 0.014 + y * 0.02)
        + rng.normal(0, 2, (h, 1))
        + rng.normal(0, 2, (h, w))
    )
    frame = metal[:, :, None] + np.array([9, 0, -10])
    cv2.rectangle(frame, (36, 30), (603, 369), (62, 52, 45), -1)
    cv2.rectangle(frame, (44, 34), (595, 365), (181, 179, 166), 2)
    for cx in (67, 572):
        for cy in (59, 340):
            cv2.circle(frame, (cx, cy), 10, (13, 12, 15), -1)
            cv2.circle(frame, (cx, cy), 7, (193, 190, 181), -1)
            cv2.line(frame, (cx - 3, cy - 4), (cx + 3, cy + 4), (72, 69, 65), 2)
            cv2.circle(frame, (cx + 1, cy - 4), 2, (237, 240, 245), -1)
        cv2.line(frame, (cx, 189), (cx, 211), (231, 233, 235), 3)
    film = (
        24
        + 30 * x / 640
        + 25 * np.exp(-(((y - x * 0.16 - 100) / 65) ** 2))
        + rng.normal(0, 2, (h, w))
    )
    film = film[:, :, None] + np.array([20.0, 9.0, -2.0])
    frame[48:352, 96:544] = film[48:352, 96:544]
    masks = []
    for j, area in enumerate(sizes):
        xx = int(141 + 109 * (j % 4) + rng.integers(-14, 15))
        yy = int(117 + 135 * (j // 4) + rng.integers(-20, 21))

        region = {(xx, yy)}
        while len(region) < area:
            sx, sy = sorted(region)[rng.integers(len(region))]
            dx, dy = ((0, 1), (0, -1), (1, 0), (-1, 0))[rng.integers(4)]
            region.add((sx + dx, sy + dy))
        mask = np.zeros((h, w), np.uint8)
        for px, py in region:
            mask[py, px] = 255
            frame[py, px] = rng.integers(213, 251, size=3)
        masks.append(mask)
    return frame.astype(np.uint8), masks

def build(root):
    (root / "images").mkdir(exist_ok=True, parents=True)
    reference = {}
    for i, sizes in enumerate(
        [
            [],
            [1, 1, 3, 2],
            [19],
            [20],
            [24, 25],
            [11, 14, 25],
            [49],
            [50],
            [1, 2, 3, 5, 80],
            [9, 10, 11, 20],
            [180, 80, 1],
            [8, 9, 17, 12, 19, 2],
        ]
    ):
        image, regions = make_panel(i, sizes)
        name = f"panel_{i + 1:02}.png"
        if not cv2.imwrite(str(root / "images" / name), image):
            raise OSError(name)
        reference[name] = {}
        for low in (1, 20):
            folder = root / "reference" / str(low)
            folder.mkdir(exist_ok=True, parents=True)
            keep = np.zeros(image.shape[:2], np.uint8)
            for mask, size in zip(regions, sizes, strict=True):
                if size >= low:
                    keep |= mask
            if not cv2.imwrite(str(folder / name), keep):
                raise OSError(name)
            n = sum(s for s in sizes if s >= low)
            reference[name][low] = {"area": n, "verdict": "NG" if n >= 50 else "OK"}
    (root / "reference.json").write_text(
        json.dumps(reference, indent=2) + "\n", encoding="utf-8"
    )

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output)
