from io import BytesIO
from pathlib import Path

import cv2
import numpy as np
from agent_app.errors import ApiError, not_found
from PIL import Image

SHOWN = {".png", ".jpg", ".jpeg", ".npy"}
NPY_BYTES = 64 * 1024 * 1024
MIN_SIDE = 4

def as_image(array):
    """An array as an 8 bit picture: bool as black and white, other numbers stretched to 0-255,
    three channels taken as BGR (OpenCV's order)."""

    if array.ndim == 3 and array.shape[2] == 2 and min(array.shape[:2]) >= MIN_SIDE:
        array = np.concatenate((array[:, :, 0], array[:, :, 1]), axis=1)
    if array.dtype == bool:
        array = array.astype(np.uint8) * 255
    if array.ndim == 3 and array.shape[2] == 1:
        array = array[:, :, 0]
    if (
        array.ndim not in (2, 3)
        or (array.ndim == 3 and array.shape[2] not in (3, 4))
        or min(array.shape[:2]) < MIN_SIDE
    ):
        raise ApiError(
            415, "not_an_image", f"An array of shape {list(array.shape)} is no image"
        )
    if array.dtype != np.uint8:
        values = array.astype(np.float64)
        low, high = np.nanmin(values), np.nanmax(values)
        scale = 255.0 / (high - low) if high > low else 0.0
        array = np.nan_to_num((values - low) * scale).clip(0, 255).astype(np.uint8)
    if array.ndim == 3:
        array = array[:, :, [2, 1, 0, *([3] if array.shape[2] == 4 else [])]]
    return Image.fromarray(array)

def is_picture(value):
    """Whether an array would be drawn as a picture (as_image takes it)."""
    try:
        as_image_shape(value)
    except ApiError:
        return False
    return True

def as_image_shape(value):
    if not isinstance(value, np.ndarray) or value.dtype.kind not in "biuf":
        raise ApiError(415, "not_an_image", "Not an array of numbers")
    shape = value.shape[:2] if value.ndim >= 2 else (0, 0)
    if value.ndim not in (2, 3) or min(shape) < MIN_SIDE:
        raise ApiError(415, "not_an_image", "No image")
    if value.ndim == 3 and value.shape[2] not in (1, 3, 4):
        raise ApiError(415, "not_an_image", "No image")

def array_picture(array, size, kind="PNG"):

    picture = as_image(array)
    picture.thumbnail((size, size))
    out = BytesIO()
    if kind == "JPEG":
        picture.convert("RGB").save(out, format="JPEG", quality=85)
    else:
        picture.save(out, format="PNG", compress_level=1)
    return out.getvalue()

def file_picture(file, size, places, kind="PNG"):
    """The PNG (or JPEG) of a file under one of places, at most size on a side."""
    file = Path(file).resolve()
    if (
        not any(file.is_relative_to(Path(place).resolve()) for place in places)
        or file.suffix.lower() not in SHOWN
        or not file.is_file()
    ):
        raise not_found(f"File {file.name}")
    if file.suffix.lower() == ".npy":
        if file.stat().st_size > NPY_BYTES:
            raise ApiError(413, "too_large", f"{file.name} is too large to show")
        picture = as_image(np.load(file, allow_pickle=False))
    else:
        picture = Image.open(file)
        picture.load()
    picture.thumbnail((size, size))
    out = BytesIO()
    if kind == "JPEG":
        picture.convert("RGB").save(out, format="JPEG", quality=85)
    else:
        picture.save(out, format="PNG")
    return out.getvalue()

def is_mask(value):
    """A picture of none and the most only, the most 255 or 1 (a mask: 0 and 255, 0 and 1, or
    bools), or none all over (an empty mask); a picture of one other value all over (a gray
    image of a plain sheet) is not."""
    if not isinstance(value, np.ndarray) or not is_picture(value):
        return False
    if value.ndim == 3 and value.shape[2] != 1:
        return False
    if value.dtype == bool:
        return True
    top = value.max()
    return bool(top in (0, 1, 255) and np.all((value == 0) | (value == top)))

def membership(value):
    if not is_mask(value):
        return None
    return np.uint8(value.reshape(value.shape[:2]) != 0) * 255

def mask_facts(value):
    binary = membership(value)
    if binary is None:
        return None
    return {
        "foreground": int(np.count_nonzero(binary)),
        "bounds": list(cv2.boundingRect(binary)),
    }
