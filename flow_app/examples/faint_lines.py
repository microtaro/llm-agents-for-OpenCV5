"""Line segments on faint printed parts, with strong and blank controls."""

from pathlib import Path

import cv2
import numpy as np

def build(root: Path):
    folder = root / "images"
    folder.mkdir(parents=True, exist_ok=True)
    for index, (name, contrast) in enumerate(
        [("clear", 120), ("faint", 9), ("weaker", 6), ("tilt", 15), ("blank", 0)]
    ):
        img = np.full((288, 448), 214, np.uint8)
        ink = 214 - contrast
        cv2.rectangle(img, (42, 36), (405, 251), ink, 2)
        for x in (110, 216, 322):
            cv2.rectangle(img, (x - 38, 86), (x + 38, 170), ink, 2)
            for dx in range(-32, 33, 16):
                cv2.line(img, (x + dx, 175), (x + dx, 207), ink, 2)
        if name == "tilt":
            img = cv2.warpAffine(
                img,
                cv2.getRotationMatrix2D((224, 144), 6, 1),
                (448, 288),
                borderValue=214,
            )
        if not cv2.imwrite(str(folder / f"{index:02}_{name}.png"), img):
            raise OSError(name)
