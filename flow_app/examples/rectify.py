"""Render slanted inspection cards. Import images/ only, keep references separate."""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np

def build(root: Path):
    images = root / "images"
    images.mkdir(exist_ok=True, parents=True)
    rng = np.random.default_rng(722)
    records = {}
    corners = np.array([(0, 0), (319, 0), (319, 179), (0, 179)], np.float32)
    for i in range(1, 9):
        name = f"card_{i:02}.png"
        w, h = 640 + (i % 3) * 40, 408 + (i % 4) * 30
        points = np.array([(96, 88), (w - 110, 88), (w - 110, h - 94), (96, h - 94)])
        points += rng.integers(-49, 50, size=(4, 2))
        card = np.full((180, 320, 3), 216 + i, np.uint8)
        cv2.rectangle(card, (12, 12), (307, 167), (182, 140, 42), 2)
        cv2.putText(
            card,
            f"GRID  /  {i:03}",
            (23, 43),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.75,
            (71, 58, 40),
            2,
            cv2.LINE_AA,
        )
        cv2.line(card, (18, 55), (301, 55), (190, 152, 61), 2)
        for j, v in enumerate(rng.integers(10, 80, 14)):
            x = 24 + j * 20
            cv2.rectangle(card, (x, 149 - int(v)), (x + 11, 149), (98, 145, 39), -1)
        m = cv2.getPerspectiveTransform(corners, points.astype(np.float32))
        board = cv2.warpPerspective(card, m, (w, h), borderValue=(52, 46, 48))
        cv2.circle(board, (w - 38, h // 2), 15, (219, 123, 33), -1)
        for x, y in points:
            cv2.circle(board, (x, y), 6 + i % 4, (18, 17 + i, 222 + i), -1)
        if not cv2.imwrite(str(images / name), board):
            raise OSError(name)
        records[name] = points.tolist()
    (root / "corners.json").write_text(
        json.dumps(records, indent=2) + "\n", encoding="utf-8"
    )

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output)
