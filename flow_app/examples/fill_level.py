"""Deterministic inspection fixture for measuring fill, with separate answers."""

import csv
from pathlib import Path

import cv2
import numpy as np

def render(i, level):

    rng = np.random.default_rng(3200 + i)
    x = np.linspace(0, 1, 512)[None, :, None]
    y = np.linspace(0, 1, 360)[:, None, None]
    pixels = np.uint8(np.array([48, 37, 28]) + 22 * x + 11 * y)
    gray = (210, 208, 196)
    for cx in (62, 450):
        for cy in (54, 306):
            cv2.circle(pixels, (cx, cy), 11, (41, 35, 32), -1, cv2.LINE_AA)
            cv2.circle(pixels, (cx - 1, cy - 1), 9, (155, 145, 130), -1, cv2.LINE_AA)
            cv2.line(
                pixels, (cx - 5, cy - 4), (cx + 4, cy + 5), (78, 72, 66), 2, cv2.LINE_AA
            )
    cv2.rectangle(pixels, (156, 64), (355, 295), (48, 41, 38), -1)
    cv2.rectangle(pixels, (159, 67), (352, 292), gray, 3)
    cv2.rectangle(pixels, (172, 78), (339, 281), (169, 166, 158), -1)
    pixels[80:280, 174:338] = [104, 92, 77]
    n = round(level * 2)
    if n:
        a = np.linspace(0, 1, 164)[None, :, None]
        tint = rng.integers(-16, 18)
        pixels[280 - n : 280, 174:338] = np.uint8(
            np.array([202, 165, 19]) + tint + [16, 14, 10] * np.sin(a * 3.14)
        )
    for j in range(11):
        yy = 280 - j * 20
        cv2.line(
            pixels, (363, yy), (380 if j % 5 == 0 else 372, yy), gray, 2, cv2.LINE_AA
        )
        if j % 5 == 0:
            cv2.putText(
                pixels,
                str(10 * j),
                (389, yy + 6),
                cv2.FONT_HERSHEY_DUPLEX,
                0.5,
                gray,
                1,
                cv2.LINE_AA,
            )
    gain = 0.87 + rng.random() * 0.24
    noise = rng.normal(0, 2.2, pixels.shape)
    return np.uint8(np.clip(pixels * gain + noise, 0, 255))

def build(root):
    output = root / "images"
    output.mkdir(exist_ok=True, parents=True)
    levels = [62, 88.5, 47, 15, 100, 70, 53.5, 0, 91, 27.5, 69.5, 35, 72, 1, 98.5, 80]
    with (output.parent / "reference.csv").open("w") as f:
        writer = csv.writer(f)
        writer.writerow(["name", "fill", "status"])
        for i, level in enumerate(levels):
            name = f"sample_{i + 1:02d}.png"
            if not cv2.imwrite(str(output / name), render(i, level)):
                raise OSError(name)
            writer.writerow([name, level, "OK" if level >= 70 else "NG"])

if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output)
