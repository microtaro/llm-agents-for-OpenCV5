"""Distributed as verify.py beside pipeline.py in an experiment export."""

import argparse
import hashlib
import io
import json
from pathlib import Path
from zipfile import BadZipFile, ZipFile

import cv2
import numpy as np

def _read(archive, entry):
    payload = archive.read(entry["path"])
    if hashlib.sha256(payload).hexdigest() != entry["sha256"]:
        raise ValueError("SHA-256 mismatch in " + entry["path"])
    ext = Path(entry["path"]).suffix
    if ext == ".png":
        expected = cv2.imdecode(np.frombuffer(payload, np.uint8), cv2.IMREAD_UNCHANGED)
        if expected is None:
            raise ValueError("Cannot decode PNG")
        if entry.get("shape") == [*expected.shape, 1]:
            expected = expected[..., None]
        return expected
    if ext == ".npy":
        return np.load(io.BytesIO(payload), allow_pickle=False)
    if ext == ".json":
        return json.loads(payload)
    raise ValueError("Unknown result format " + ext)

def _matches(actual, expected):
    if isinstance(expected, np.ndarray):
        return (
            isinstance(actual, np.ndarray)
            and expected.dtype == actual.dtype
            and expected.shape == actual.shape
            and np.array_equal(actual, expected, equal_nan=True)
        )

    if isinstance(actual, np.ndarray):
        actual = actual.tolist()
    if isinstance(actual, np.generic):
        actual = actual.item()
    if isinstance(expected, list):
        return (
            isinstance(actual, (tuple, list))
            and len(actual) == len(expected)
            and all(_matches(v, w) for v, w in zip(actual, expected, strict=True))
        )
    if isinstance(expected, dict):
        return (
            isinstance(actual, dict)
            and expected.keys() == actual.keys()
            and all(_matches(actual[k], v) for k, v in expected.items())
        )
    if isinstance(expected, float) and np.isnan(expected):
        return isinstance(actual, float) and np.isnan(actual)
    return type(actual) is type(expected) and actual == expected

def _same(archive, entry, value):
    if entry.get("incomplete"):
        raise ValueError("Result was not saved completely")
    if "items" in entry:
        return (
            isinstance(value, (tuple, list))
            and len(value) == entry["count"]
            and all(
                _same(archive, item, v)
                for item, v in zip(entry["items"], value, strict=True)
            )
        )
    expected = _read(archive, entry) if "path" in entry else entry["value"]
    return _matches(value, expected)

def _inputs(roots, wanted):
    paths = {}
    for root in roots:
        for path in sorted(root.iterdir()) if root.is_dir() else [root]:
            if not path.is_file():
                continue
            with path.open("rb") as stream:
                key = "img-" + hashlib.file_digest(stream, "sha256").hexdigest()
            if key in wanted:
                paths.setdefault(key, path)
                if len(paths) == len(wanted):
                    return paths
    return paths

def check_archive(run, run_id, archive, roots):
    saved = json.loads(archive.read("manifest.json"))
    if saved["schema"] != 1 or saved["runs"]["after"]["id"] != run_id:
        raise ValueError(
            "Choose the results ZIP from the same experiment as pipeline.py"
        )
    images = [r for r in saved["images"] if r["after"]["status"] != "missing"]
    if not images:
        raise ValueError("No saved images")
    paths = _inputs(roots, {r["image_id"] for r in images})
    verified = 0
    outputs = 0
    for image in images:
        row = image["after"]
        name = image["name"]
        path = paths.get(image["image_id"])
        if row["status"] != "done":
            print("FAILED IN APP", name)
            continue
        if path is None:
            print("MISSING INPUT", name)
            continue
        try:
            computed = run(path)
            expected = row["outputs"]
            mismatches = set(computed) ^ set(expected)
            for key in computed.keys() & expected.keys():
                if not _same(archive, expected[key], computed[key]):
                    mismatches.add(key)
            if mismatches:
                print("DIFFERENT", name, sorted(mismatches))
                continue
            outputs += len(expected)
            verified += 1
        except Exception as error:  # noqa: BLE001 - report per-image errors and continue with the rest
            print("ERROR", name, str(error))
    print(f"Matched {verified}/{len(images)} images, {outputs} outputs")
    return verified == len(images)

def main():
    from pipeline import run

    parser = argparse.ArgumentParser(
        description="Check the saved experiment against this flow"
    )
    parser.add_argument("results_zip", type=Path)
    parser.add_argument(
        "images", nargs="+", type=Path, help="Original file(s) or folder(s)"
    )
    args = parser.parse_args()
    source = json.loads(
        Path(__file__).with_name("source.json").read_text(encoding="utf-8")
    )
    try:
        with ZipFile(args.results_zip) as archive:
            return 0 if check_archive(run, source["run"], archive, args.images) else 1
    except (BadZipFile, KeyError, OSError, ValueError) as error:
        parser.error(str(error))

if __name__ == "__main__":
    raise SystemExit(main())
