"""Create shape, edge and profile examples. Import only the images folder."""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np

def build(root):
    images = root / "images"
    answers = root / "reference"
    images.mkdir(parents=True, exist_ok=True)
    (answers / "both").mkdir(parents=True, exist_ok=True)
    reference = {}
    rng = np.random.default_rng(246)
    for i, (cx, cy, w, h) in enumerate(
        [
            (152, 119, 56, 39),
            (465, 276, 67, 45),
            (320, 180, 65, 72),
            (122, 263, 59, 52),
            (498, 108, 75, 44),
            (305, 106, 46, 36),
            (424, 187, 94, 58),
            (171, 173, 45, 65),
            (272, 228, 63, 70),
            (375, 93, 83, 48),
        ],
        1,
    ):
        y, x = np.mgrid[:360, :640]
        base = 64 + 13 * np.sin(y / 46) + x / 34 + rng.normal(0, 1.7, y.shape)
        board = np.stack([base + 7, base + 3, base], axis=-1).astype(np.uint8)
        cv2.rectangle(board, (23, 18), (616, 341), (48, 47, 44), 3)
        for x0 in [45, 594]:
            for y0 in [37, 322]:
                cv2.circle(board, (x0, y0), 8, (32, 36, 37), -1)
                cv2.circle(board, (x0, y0), 5, (154, 151, 148), -1)

        def diamond(x0, y0, a, b):
            return np.array(
                [(x0, y0 - b), (x0 + a, y0), (x0, y0 + b), (x0 - a, y0)], np.int32
            )

        template = diamond(cx, cy, w, h)
        cv2.fillConvexPoly(board, template, (224 + 2 * i, 108 + 3 * i, 20 + i))
        other = 520 if cx < 350 else 120
        yellow = diamond(other, 188, 46, 42)
        cv2.fillConvexPoly(board, yellow, (9, 176, 233))
        cv2.circle(board, (other, 282), 23, (80, 169, 68), -1)
        cv2.putText(
            board,
            f"T-{i:02}",
            (other - 39, 80),
            cv2.FONT_HERSHEY_SIMPLEX,
            1,
            (195, 195, 195),
            2,
            cv2.LINE_AA,
        )
        mask = np.zeros_like(base, dtype=np.uint8)
        cv2.fillConvexPoly(mask, template, 255)
        name = f"sample_{i:02}.png"
        reference[name] = {
            "rect": [cx - w, cy - h, w * 2 + 1, h * 2 + 1],
            "center": [cx, cy],
            "profile": np.count_nonzero(mask, axis=0).tolist(),
        }
        second = np.zeros_like(mask)
        cv2.fillConvexPoly(second, yellow, 255)
        both = mask | second
        ys, xs = np.nonzero(both)
        centers = []
        for part in (mask, second):
            rows, cols = np.nonzero(part)
            centers.append([float(cols.mean()), float(rows.mean())])
        reference[name]["both"] = {
            "rect": [
                int(xs.min()),
                int(ys.min()),
                int(np.ptp(xs) + 1),
                int(np.ptp(ys) + 1),
            ],
            "centers": sorted(centers),
            "profile": np.count_nonzero(both, axis=0).tolist(),
        }
        for folder, data in (
            (images, board),
            (answers, cv2.Canny(mask, 50, 150)),
            (answers / "both", cv2.Canny(both, 50, 150)),
        ):
            if not cv2.imwrite(str(folder / name), data):
                raise OSError(name)
    (root / "reference.json").write_text(
        json.dumps(reference, indent=2) + "\n", encoding="utf-8"
    )

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output)
