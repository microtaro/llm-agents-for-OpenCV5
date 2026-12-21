"""Build equal-area tiles and independent reference values for byte HSV.

Only images/ goes into the application. The six hues use ties between
two channels, giving exact multiples of 30 in the default OpenCV range.
"""

import argparse
from pathlib import Path

import cv2
import numpy as np

def charts():
    hues = np.arange(6)
    for chart in range(8):
        y, x = np.mgrid[:4, :6]
        i = x + 6 * y
        hue = hues[(x + chart + y * (chart % 2)) % 6]
        if chart == 0:
            value = np.full_like(x, 255)
            chroma = np.array([255, 101, 100, 99])[y]
        elif chart == 1:
            value = np.array([255, 153, 102, 51])[y]
            chroma = value
        elif chart == 2:
            value = 11 * i
            chroma = np.zeros_like(x)
        elif chart == 3:
            value = np.array([129, 130, 131, 255])[y]
            chroma = value
        else:
            value = np.array([255, 204, 153, 102, 51])[(x + (chart - 3) * y) % 5]
            chroma = (value // 51) * ((chart * 5 + x * 7 + y * 13) % 52)
        low = value - chroma
        b = np.where((hue >= 3), value, low)
        g = np.where((hue >= 1) & (hue <= 3), value, low)
        r = np.where((hue == 0) | (hue == 1) | (hue == 5), value, low)
        sat = np.rint(255 * chroma / np.maximum(value, 1))

        def raster(*channels):
            return (
                np.stack(channels, axis=2).astype(np.uint8).repeat(72, 0).repeat(80, 1)
            )

        yield raster(b, g, r), raster(np.where(chroma, hue * 30, 0), sat, value)

def build(root: Path):
    for folder in ("images", "reference"):
        (root / folder).mkdir(parents=True, exist_ok=True)
    for i, (image, hsv) in enumerate(charts(), 1):
        name = f"tile_{i:02}"
        if not cv2.imwrite(str(root / "images" / (name + ".png")), image):
            raise OSError(name)
        mask = (hsv[:, :, 1] >= 100).astype(np.uint8) * 255
        np.savez_compressed(
            root / "reference" / (name + ".npz"),
            hsv=hsv,
            mask=mask,
            bright=mask * (hsv[:, :, 2] >= 130),
            mean=hsv[:, :, 1].mean(),
        )

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output)
