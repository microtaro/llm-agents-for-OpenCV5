"""Runtime shipped in a flow export. The bundle supplies engine.py and the
frozen call contracts. This module deliberately has no dependency on the app.
"""

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

import cv2
import numpy as np

from .image_pixels import read_pixels

def _array(path):
    if path.suffix == ".npy":
        return np.load(path, allow_pickle=False)
    value = read_pixels(path)
    if value is None:
        raise ValueError(f"Could not read {path}")
    return value

class Execution:
    """One input. Preserve the caller's array, and the app's planned copies and types."""

    def __init__(self, image):
        from . import engine

        self.root = Path(__file__).resolve().parent
        self.engine = engine
        config = json.loads((self.root / "contracts.json").read_text(encoding="utf-8"))
        self.facts = SimpleNamespace(**config["facts"])
        self.copies = engine.Copies(None)
        self.values = {}
        for name, spec in config["inputs"].items():
            if name == config["image"]:
                if isinstance(image, (str, Path)):
                    path = Path(image).resolve(strict=True)
                    value = str(path) if spec.get("path") else _array(path)
                elif not spec.get("path") and isinstance(image, np.ndarray):
                    value = image.copy()
                else:
                    raise ValueError(
                        "Expected an image path"
                        if spec.get("path")
                        else "Expected a NumPy array or image path"
                    )
            elif "file" in spec:
                path = self.root / spec["file"]
                value = str(path) if spec.get("path") else _array(path)
            else:
                value = spec["value"]
                if spec.get("info") == "roi_rect":
                    value = value[0], tuple(value[1])
            self.values[name] = value
        engine.check_inputs({"inputs": config["inputs"]}, self.values)

    def block(self, steps):
        return self.engine.run_block(self.facts, steps, self.values, self.copies)

    def separate(self):
        for name, item in self.values.items():
            if isinstance(item, np.ndarray):
                self.values[name] = item.copy()

    def supplement(self, code, inputs, args, outputs):

        from . import supplement_child

        values = args | {port: self.values[ref] for port, ref in inputs.items()}
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp).resolve()
            supplement_child.write(folder, "inputs", values)
            (folder / "job.json").write_text(
                json.dumps({"code": code}), encoding="utf-8"
            )
            root = self.root / "steps_src"
            child = subprocess.run(
                [
                    sys.executable,
                    "-I",
                    "-X",
                    "utf8",
                    str(self.root / "supplement_child.py"),
                    str(root),
                ],
                input=str(folder) + "\n",
                capture_output=True,
                encoding="utf-8",
                cwd=root,
                timeout=60,
                check=False,
            )
            if child.returncode or child.stdout.strip() != "ok":
                raise RuntimeError(f"{code}: {child.stdout} {child.stderr[-2000:]}")
            result = supplement_child.read(folder, "result")
        for ref, name in outputs.items():
            self.values[ref] = result if len(outputs) == 1 else result[name]

def save(outputs, folder):
    """Keep arrays losslessly, plus a PNG for directly displayable output."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    index = 0

    def encode(value):
        nonlocal index
        if isinstance(value, np.ndarray):
            index += 1
            stem = f"output_{index:03d}"
            np.save(folder / (stem + ".npy"), value, allow_pickle=False)
            item = {
                "array": stem + ".npy",
                "shape": list(value.shape),
                "dtype": str(value.dtype),
            }
            if (
                value.size
                and value.dtype in (np.uint8, np.uint16)
                and (value.ndim == 2 or value.ndim == 3 and value.shape[2] in (1, 3, 4))
            ):
                ok, png = cv2.imencode(".png", value)
                if ok:
                    item["preview"] = stem + ".png"
                    (folder / item["preview"]).write_bytes(png.tobytes())
            return item
        if isinstance(value, (cv2.KeyPoint, cv2.DMatch)):
            from .engine import json_result

            return encode(json_result(value))
        if isinstance(value, np.generic):
            return encode(value.item())
        if isinstance(value, (tuple, list)):
            return [encode(v) for v in value]
        if isinstance(value, dict):
            return {k: encode(v) for k, v in value.items()}
        if isinstance(value, float) and not np.isfinite(value):
            return None
        return value

    manifest = folder / "results.json"
    manifest.write_text(
        json.dumps(encode(outputs), ensure_ascii=False, allow_nan=False, indent=2),
        encoding="utf-8",
    )
    return manifest

def main(run):
    parser = argparse.ArgumentParser(description="Run the exported OpenCV flow")
    parser.add_argument("image", type=Path, nargs="+")
    parser.add_argument("-o", "--output", type=Path, default=Path("result"))
    args = parser.parse_args()
    for i, path in enumerate(args.image, 1):
        dest = (
            args.output
            if len(args.image) == 1
            else args.output / f"{i:04d}_{path.stem}"
        )
        print(save(run(path), dest))

def named_outputs(outputs, names, attributes):
    """Display bundled labels only. Leave detected text and user data untouched."""

    def named_item(item):
        if not isinstance(item, dict) or not isinstance(item.get("attributes"), dict):
            return item
        raw = item["attributes"]
        translated = {attributes.get(k, k): v for k, v in raw.items()}
        return (
            item | {"attributes": translated} if len(translated) == len(raw) else item
        )

    return {
        names.get(key, key): [named_item(item) for item in value]
        if attributes and isinstance(value, list)
        else value
        for key, value in outputs.items()
    }
