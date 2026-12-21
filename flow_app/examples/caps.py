"""Small inspection benchmark. Only import the images/ directory into the app."""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np

def render(i, layout):
    rng = np.random.default_rng(550 + i)
    X, Y = np.meshgrid(np.linspace(0, 1, 600), np.linspace(0, 1, 364))
    tray = np.array([67, 55, 46]) + (16 * X - 8 * Y)[:, :, None]
    tray = tray.astype(np.uint8)
    dx, dy = rng.integers(-9, 10, 2)
    cv2.rectangle(tray, (44 + dx, 28 + dy), (556 + dx, 336 + dy), (50, 43, 38), -1)
    cv2.rectangle(tray, (46 + dx, 30 + dy), (554 + dx, 334 + dy), (185, 177, 168), 3)
    good, bad = [], []
    for pos, color in enumerate(layout):
        x = int(142 + 158 * (pos % 3) + dx + rng.integers(-3, 4))
        y = int(111 + 142 * (pos // 3) + dy + rng.integers(-3, 4))
        for radius, paint in [
            (61, (39, 34, 29)),
            (57, (181, 178, 171)),
            (55, (120, 113, 105)),
            (50, (61, 54, 47)),
        ]:
            cv2.circle(tray, (x, y), radius, paint, -1, cv2.LINE_AA)
        if color == "-":
            continue
        r = int(rng.integers(37, 43))
        (good if color == "G" else bad).append([x - r, y - r, 2 * r + 1, 2 * r + 1])
        main, shade, light = (
            ((113, 188, 43), (78, 149, 21), (145, 211, 61))
            if color == "G"
            else ((58, 65, 210), (31, 51, 175), (93, 109, 235))
        )
        cv2.circle(tray, (x, y), r, shade, -1)
        cv2.circle(tray, (x, y), r - 3, main, -1, cv2.LINE_AA)
        cv2.ellipse(tray, (x, y), (r - 7, r - 7), 0, 192, 291, light, 3, cv2.LINE_AA)
        cv2.circle(tray, (x, y), r - 11, shade, 1, cv2.LINE_AA)
        cv2.ellipse(
            tray,
            (x - 13, y - 14),
            (9, 4),
            -35,
            0,
            360,
            (191, 222, 210),
            -1,
            cv2.LINE_AA,
        )
    for y in [73, 287]:
        cv2.circle(
            tray, (25, y), 6, (55, 71, 203) if i % 2 else (92, 176, 52), -1, cv2.LINE_AA
        )
    gain = 0.88 + rng.random() * 0.26
    noise = rng.normal(0, 2, tray.shape)
    pixels = np.uint8(np.clip(tray * gain + noise, 0, 255))
    return pixels, {
        "green": good,
        "red": bad,
        "count": len(good),
        "verdict": "OK" if len(good) == 6 else "NG",
    }

def build(root):
    output = root / "images"
    output.mkdir(parents=True, exist_ok=True)
    reference = {}
    for i, spec in enumerate(
        [
            "GGGGGG",
            "G-GGGG",
            "GGGRGG",
            "RG--GG",
            "GGRGGR",
            "GGGGGG",
            "-GG-GG",
            "------",
            "RRRRRR",
            "GGGG-G",
            "RGGGGG",
            "GGGGGG",
        ]
    ):
        picture, truth = render(i, spec)
        name = f"case_{i + 1:02d}.png"
        reference[name] = truth
        if not cv2.imwrite(str(output / name), picture):
            raise OSError(name)
    (root / "reference.json").write_text(
        json.dumps(reference, indent=2) + "\n", encoding="utf-8"
    )

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output)
