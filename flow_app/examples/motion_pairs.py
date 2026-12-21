"""Two printed tiles move independently on a fixed background."""

from pathlib import Path

import cv2
import numpy as np

OFFSETS = [(6, 0), (12, 3), (-9, -4), (0, 8), (0, 0), (15, -8)]

def build(root: Path):
    folder = root / "images"
    folder.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(51)
    backdrop = rng.integers(26, 58, (240, 320), dtype=np.uint8)
    tiles = []
    for label in ("A", "B"):
        pixels = rng.integers(76, 215, (104, 104), dtype=np.uint8)
        cv2.rectangle(pixels, (3, 3), (100, 100), 232, 3)
        cv2.putText(
            pixels, label, (24, 74), cv2.FONT_HERSHEY_DUPLEX, 2.5, 30, 5, cv2.LINE_AA
        )
        tiles.append(pixels)

    def view(dx, dy):
        image = backdrop.copy()
        for tile, (x, y) in zip(
            tiles, [(28 + dx, 42 + dy), (188 - dx, 94 - dy)], strict=True
        ):
            image[y : y + 104, x : x + 104] = tile
        return image

    for index, (dx, dy) in enumerate(OFFSETS):
        pair = np.hstack([view(0, 0), view(dx, dy)])
        if not cv2.imwrite(str(folder / f"{index:02d}_A_{dx:+d}_{dy:+d}.png"), pair):
            raise OSError(folder)
