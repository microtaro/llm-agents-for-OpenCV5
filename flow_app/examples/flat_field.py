"""Synthetic grayscale fields with separately stored numerical references."""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np

def build(root):
    images = root / "images"
    images.mkdir(exist_ok=True, parents=True)
    answers = {}
    rng = np.random.default_rng(202612)
    for i, (cell_w, cell_h, cx, cy, delta) in enumerate(
        [
            (100, 90, 0, 0, 0),
            (100, 90, 1, 2, 32),
            (80, 80, 5, 1, -47),
            (96, 80, 3, 3, 80),
            (120, 90, 0, 0, -78),
            (90, 88, 4, 0, 48),
            (100, 100, 2, 2, 5),
            (88, 84, 1, 3, -15),
        ],
        1,
    ):

        centre = 108 + 3 * i
        matrix = np.full((4, 6), centre, dtype=np.int16)
        if delta:
            matrix += np.arange(6, dtype=np.int16)[None, :] - 2
            matrix[cy, cx] += delta
        tiles = np.broadcast_to(matrix[:, :, None, None], (4, 6, cell_h, cell_w)).copy()
        noise = rng.integers(-5, 6, (4, 6, cell_h // 2, cell_w), dtype=np.int16)
        tiles[:, :, : cell_h // 2] += noise
        tiles[:, :, cell_h // 2 :] -= noise
        array = (
            tiles.transpose(0, 2, 1, 3).reshape(cell_h * 4, cell_w * 6).astype(np.uint8)
        )
        name = f"field_{i:02}.png"
        if not cv2.imwrite(str(images / name), array):
            raise OSError(name)
        diff = matrix - matrix.mean()
        answers[name] = {
            "mean": float(matrix.mean()),
            "absolute": float(np.max(np.abs(diff))),
            "delta": diff.tolist(),
            "profile": np.repeat(matrix.mean(axis=0), cell_w).tolist(),
        }
    (root / "reference.json").write_text(
        json.dumps(answers, indent=2) + "\n", encoding="utf-8"
    )

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output)
