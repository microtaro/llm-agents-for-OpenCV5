"""Two short component IDs, plus degraded and blank controls."""

from pathlib import Path

import cv2
import numpy as np

def symbol(text):
    cells = cv2.QRCodeEncoder.create().encode(text)
    return np.pad(np.kron(cells, np.ones((5, 5), np.uint8)), 24, constant_values=255)

def build(root: Path):
    folder = root / "images"
    folder.mkdir(parents=True, exist_ok=True)
    a, b = symbol("LED-A17"), symbol("CAP-202")
    empty = np.full_like(a, 255)
    for name, left, right in [
        ("00_pair", a, b),
        ("01_blurred", a, cv2.GaussianBlur(b, (7, 7), 1.5)),
        ("02_reverse", b, cv2.rotate(a, cv2.ROTATE_90_CLOCKWISE)),
        ("03_single", empty, b),
        ("04_blank", empty, empty),
    ]:
        if not cv2.imwrite(str(folder / f"{name}.png"), np.hstack([left, right])):
            raise OSError(name)
