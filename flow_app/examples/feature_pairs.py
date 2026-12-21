"""Fixed reference and independent target images for the matching example."""

from pathlib import Path

import cv2
import numpy as np

def build(root: Path):
    folder = root / "images"
    folder.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(50)
    image = rng.integers(0, 256, (320, 400), dtype=np.uint8)

    def shifted(dx, dy):
        return cv2.warpAffine(image, np.float32([[1, 0, dx], [0, 1, dy]]), (400, 320))

    occluded = shifted(17, -11)
    occluded[:, 235:] = 72
    for name, data in [
        ("00_reference", image),
        ("01_translate", shifted(12, 8)),
        ("02_reverse", shifted(-18, -13)),
        ("03_partial", occluded),
        ("04_dim", cv2.convertScaleAbs(shifted(-6, 14), alpha=0.65, beta=12)),
        ("05_blank", np.full_like(image, 96)),
    ]:
        if not cv2.imwrite(str(folder / f"{name}.png"), data):
            raise OSError(name)
