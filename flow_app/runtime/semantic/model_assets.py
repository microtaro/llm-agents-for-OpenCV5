"""Verified, optional local model inputs. Shared by generation, execution and export."""

import hashlib
import os
import re
from pathlib import Path

def directory():
    here = Path(__file__).resolve().parent
    if here.name != "semantic":

        return here.parent / "models"
    return Path(
        os.environ.get("OPENCV_FLOW_MODELS", here.parents[2] / ".cache/opencv5/models")
    )

def verified(name, spec, *, folder=None, optional=False):
    if not re.fullmatch(r"[\w-]+\.onnx", name):
        raise ValueError("モデル名が不正です")
    path = (folder or directory()) / name
    if not path.is_file():
        if optional:
            return None
        raise ValueError(f"必要なモデルがありません models/{name}")
    if path.is_symlink() or path.stat().st_size != spec["size"]:
        raise ValueError(f"モデルの場所またはサイズが不一致です {name}")
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != spec["sha256"]:
            raise ValueError(f"モデルの SHA-256 が不一致です {name}")
    return path

def inventory(ontology, folder=None):
    return {
        name: spec
        for name, spec in ontology.get("models", {}).items()
        if verified(name, spec, optional=True, folder=folder) is not None
    }

def arguments(execution, args):
    if not execution.get("models"):
        return args
    prepared = dict(args)
    for key, model in execution["models"].items():
        if args[key] is not None:
            raise ValueError(f"外部からモデルの指定はできません {key}")
        path = verified(model["file"], model)
        if model["mode"] == "path":
            prepared[key] = str(path)
        elif model["mode"] == "bytes":
            import numpy as np

            data = path.read_bytes()
            if hashlib.sha256(data).hexdigest() != model["sha256"]:
                raise ValueError("モデルが実行中に変更されました")
            prepared[key] = np.frombuffer(data, dtype=np.uint8)
        else:
            raise ValueError("モデルの渡し方が不正です")
    return prepared
