import io
import json

import cv2
import numpy as np
from agent_app.errors import not_found
from agent_app.files import Files

KIND = "flow-outputs"
EXTENSIONS = ("png", "npy", "json")

LIST_MAX = 200

class OutputFiles(Files):
    def path(self, kind, sha256, ext="png"):
        if kind != KIND or ext not in EXTENSIONS:
            raise ValueError("Unknown file kind")
        return self.root / kind / sha256[:2] / f"{sha256}.{ext}"

def files(db):
    return OutputFiles(db.files.root)

def encoded(value):
    """(bytes, extension) of an output: an 8 or 16 bit image as PNG, another array as .npy, the
    rest JSON (as table.saved writes them)."""
    import execute

    if isinstance(value, np.ndarray):
        image = (
            value.size
            and value.dtype in (np.uint8, np.uint16)
            and (value.ndim == 2 or (value.ndim == 3 and value.shape[2] in (1, 3, 4)))
        )
        if image:
            ok, data = cv2.imencode(".png", value)
            if ok:
                return data.tobytes(), "png"
        out = io.BytesIO()
        np.save(out, value, allow_pickle=False)
        return out.getvalue(), "npy"
    text = json.dumps(
        value, ensure_ascii=False, sort_keys=True, default=execute.json_result
    )
    return text.encode(), "json"

def picture_list(value):
    """The images of a list (or tuple) of 8 or 16 bit (or bool) images, each one drawn as a
    picture; None for any other value (an empty list, a list of numbers, of contours, or of
    arrays of boxes, which are no images though as wide)."""
    from .. import pictures

    images = (
        isinstance(value, (list, tuple))
        and len(value) > 0
        and all(
            pictures.is_picture(item) and item.dtype in (np.uint8, np.uint16, bool)
            for item in value
        )
    )
    return list(value) if images else None

def described(value):
    """What a record says of an output besides its file: table.described, or for a list of
    images their count and sizes (not the start of their numbers as JSON)."""
    from ..table import table

    items = picture_list(value)
    if items is None:
        from .. import pictures

        description = table.described(value)
        facts = pictures.mask_facts(value)
        if facts is not None:
            description["mask"] = facts
        return description
    return {"len": len(items), "shapes": [list(i.shape) for i in items[:LIST_MAX]]}

def put(db, value):
    """The output kept: {"sha256", "ext", "bytes"}; a list of images, {"items": [{"sha256",
    "ext", "bytes", "shape"}]} (the first LIST_MAX)."""
    items = picture_list(value)
    if items is not None:
        return {
            "items": [
                _put_one(db, item) | {"shape": list(item.shape)}
                for item in items[:LIST_MAX]
            ]
        }
    return _put_one(db, value)

def _put_one(db, value):
    data, ext = encoded(value)
    return {"sha256": files(db).put(KIND, data, ext), "ext": ext, "bytes": len(data)}

def find(db, sha256, ext):
    if (
        ext not in EXTENSIONS
        or len(sha256) != 64
        or not all(c in "0123456789abcdef" for c in sha256)
    ):
        raise not_found("Output")
    path = files(db).path(KIND, sha256, ext)
    if not path.is_file():
        raise not_found("Output")
    return path
