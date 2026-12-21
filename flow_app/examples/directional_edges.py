"""Calibration patterns with known rising, falling and constant regions.

Build with python directional_edges.py DIRECTORY. Only images/ is input.
The independent reference omits any OpenCV edge or blur calls.
"""

import argparse
from pathlib import Path

import cv2
import numpy as np

def expected(gray, smooth=False):
    """3x3 horizontal Sobel with mirrored borders. Optional binomial blur."""

    def binomial(data, axis):
        pads = [(0, 0), (0, 0)]
        pads[axis] = (1, 1)
        p = np.pad(data, pads, mode="reflect")
        i = np.arange(data.shape[axis])
        return p.take(i, axis) + 2 * data + p.take(i + 2, axis)

    a = gray.astype(np.int32)
    if smooth:
        a = (binomial(binomial(a, 0), 1) + 8) // 16
    p = np.pad(binomial(a, 0), ((0, 0), (1, 1)), mode="reflect")
    grad = (p[:, 2:] - p[:, :-2]).astype(np.float32)
    absolute = np.abs(grad)
    mask = (absolute >= 160).astype(np.uint8) * 255
    return {
        "gradient": grad,
        "mask": mask,
        "count": np.count_nonzero(mask),
        "columns": absolute.mean(axis=0, dtype=np.float64),
    }

def build(root: Path):
    for folder in ("images", "reference"):
        (root / folder).mkdir(parents=True, exist_ok=True)
    y, x = np.mgrid[:256, :512]
    for i, signal in enumerate(
        [
            np.where(x < 256, 96, 136),
            np.where(x < 256, 136, 96),
            np.where(x < 256, 20, 236),
            np.full_like(x, 128),
            np.where((x > 40 + y // 2) & (x < 370 - y // 3), 197, 77),
            np.where((x - 236) ** 2 + (y - 128) ** 2 < 90**2, 0, 255),
            np.where((x // 21 + y // 44) % 2, 148, 109),
            np.clip(46 + 0.31 * x + np.where(x % 32 < 2, 60, 0), 0, 255),
        ],
        1,
    ):
        name = f"edge_{i:02}"
        a = signal.astype(np.uint8)
        if not cv2.imwrite(str(root / "images" / (name + ".png")), a):
            raise OSError(name)
        for smooth in (False, True):
            np.savez_compressed(
                root / "reference" / (name + ("_smooth" if smooth else "") + ".npz"),
                **expected(a, smooth),
            )

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output)
