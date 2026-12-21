"""Rasterise slotted plates from analytical coordinates. Import images/ only."""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np

def build(root: Path, dim=False):
    images = root / "images"
    images.mkdir(exist_ok=True, parents=True)
    rng = np.random.default_rng(2912 if dim else 2812)
    records = {}
    if dim:
        angles_by_image = [
            (51,),
            (-76, 8),
            (),
            (64, 13, -51),
            (86,),
            (0, -38),
            (39,),
            (-10, 73),
        ]
    else:
        angles_by_image = [
            (18, -56),
            (-12,),
            (0, 37, 88),
            (),
            (-89, 47),
            (45, -45, 0),
            (62, -6),
            (-30,),
            (82, -12, 23),
            (),
            (28, 90),
            (-78, -38, 77),
        ]
    for i, angles in enumerate(angles_by_image, 1):
        width, height = (720, 320) if i % 2 else (660, 360)
        y, x = np.mgrid[:height, :width]
        gray = 45 + 0.035 * x + 15 * np.cos(y / 50) + rng.normal(0, 2, (height, width))
        scene = np.stack([gray + 14, gray + 5, gray], axis=2).astype(np.uint8)
        for xx in (22, width - 23):
            for yy in (22, height - 23):
                cv2.circle(scene, (xx, yy), 9, (50, 45, 38), -1)
                cv2.line(scene, (xx - 4, yy + 1), (xx + 4, yy - 1), (110, 106, 102), 2)
        name = f"dim_{i:02}.png" if dim else f"plate_{i:02}.png"
        cv2.putText(
            scene,
            f"L / {i:02}",
            (44, 30),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.53,
            (138, 141, 142),
            1,
            cv2.LINE_AA,
        )
        records[name] = []
        for j, angle in enumerate(angles):
            cx = int((j + 0.5) * width / len(angles)) + int(rng.integers(-8, 9))
            cy = height // 2 + int(rng.integers(-25, 26))
            theta = np.deg2rad(angle)
            a = (x - cx) * np.cos(theta) + (y - cy) * np.sin(theta)
            b = (y - cy) * np.cos(theta) - (x - cx) * np.sin(theta)
            length = 2 * int(rng.integers(70, 94))
            thickness = 2 * int(rng.integers(18, 34))
            plate = (np.abs(a) <= length / 2 + 1e-8) & (
                np.abs(b) <= thickness / 2 + 1e-8
            )
            holes = (np.abs(a) - length / 2 + 16) ** 2 + b**2 < 8**2

            if dim:
                level = [194, 171, 158, 156, 181, 167, 199, 170][i - 1] + 14 * j
                scene[plate & ~holes] = [level - 5, level, level + 3]
            else:
                scene[plate & ~holes] = [218 + 2 * i, 227 + 2 * j, 232]
            records[name].append(
                {
                    "center": [cx, cy],
                    "size": [length, thickness],
                    "angle": angle if angle < 90 else -90,
                }
            )
        if not cv2.imwrite(str(images / name), scene):
            raise OSError(name)
    (root / "reference.json").write_text(
        json.dumps(records, indent=2) + "\n", encoding="utf-8"
    )

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--dim", action="store_true")
    args = parser.parse_args()
    build(args.output, dim=args.dim)
