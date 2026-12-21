import importlib.util
import json
import sys
import traceback
from pathlib import Path

import numpy as np

def pack(value, arrays):
    if isinstance(value, np.ndarray):
        key = f"a{len(arrays)}"
        arrays[key] = value
        return {"__array__": key}
    if isinstance(value, np.generic):
        return value.item()
    if isinstance(value, tuple):
        return {"__tuple__": [pack(v, arrays) for v in value]}
    if isinstance(value, list):
        return [pack(v, arrays) for v in value]
    if isinstance(value, dict):
        if not all(isinstance(k, str) for k in value):
            raise TypeError("a dict given or returned has keys that are not text")
        return {"__dict__": {k: pack(v, arrays) for k, v in value.items()}}
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    raise TypeError(f"a value of type {type(value).__name__} cannot be passed")

def unpack(tree, arrays):
    if isinstance(tree, list):
        return [unpack(v, arrays) for v in tree]
    if isinstance(tree, dict):
        if "__array__" in tree:
            return arrays[tree["__array__"]]
        if "__tuple__" in tree:
            return tuple(unpack(v, arrays) for v in tree["__tuple__"])
        if "__dict__" in tree:
            return {k: unpack(v, arrays) for k, v in tree["__dict__"].items()}
    return tree

def write(folder, name, value):
    arrays = {}
    tree = pack(value, arrays)
    np.savez(folder / f"{name}.npz", **arrays)
    (folder / f"{name}.json").write_text(json.dumps(tree), "utf-8")

def read(folder, name):
    with np.load(folder / f"{name}.npz", allow_pickle=False) as data:
        arrays = {k: data[k] for k in data.files}
    return unpack(json.loads((folder / f"{name}.json").read_text("utf-8")), arrays)

_loaded = {}

def function(code_root, code):
    path, name = code.rsplit(":", 1)
    if path not in _loaded:
        where = (code_root / path).resolve()
        if not where.is_relative_to(code_root):
            raise ValueError(f"{path} is outside the flow's files")
        spec = importlib.util.spec_from_file_location(
            f"flow_step_{len(_loaded)}", where
        )
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        _loaded[path] = module
    fn = getattr(_loaded[path], name, None)
    if not callable(fn):
        raise TypeError(f"{path} has no function {name}")
    return fn

def main():
    code_root = Path(sys.argv[1]).resolve()
    sys.path.insert(0, str(code_root))

    answer, sys.stdout = sys.stdout, sys.stderr
    for line in sys.stdin:
        folder = Path(line.strip())
        try:
            job = json.loads((folder / "job.json").read_text("utf-8"))
            inputs = read(folder, "inputs")
            value = function(code_root, job["code"])(**inputs)
            write(folder, "result", value)
            print("ok", file=answer, flush=True)
        except Exception as exc:  # noqa: BLE001 — told to the parent as the step's refusal
            tail = traceback.format_exc().strip().splitlines()[-6:]
            message = {"error": f"{type(exc).__name__}: {exc}", "trace": tail}
            print(
                "error " + json.dumps(message, ensure_ascii=False),
                file=answer,
                flush=True,
            )

if __name__ == "__main__":
    main()
