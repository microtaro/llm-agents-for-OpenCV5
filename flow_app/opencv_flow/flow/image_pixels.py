import struct

import cv2
import numpy as np

def _orientation(metadata):

    data = memoryview(metadata).cast("B")
    if data[:6] == b"Exif\0\0":
        data = data[6:]
    if len(data) < 8 or data[:4] not in (b"MM\0*", b"II*\0"):
        return 1
    order = ">" if data[:2] == b"MM" else "<"

    (start,) = struct.unpack_from(order + "I", data, 4)
    if start < 8 or start + 2 > len(data):
        return 1
    (count,) = struct.unpack_from(order + "H", data, start)
    entries = start + 2
    for i in range(min(count, (len(data) - entries) // 12)):
        tag, kind, size, value = struct.unpack_from(
            order + "HHIH", data, entries + i * 12
        )
        if (tag, kind, size) == (0x112, 3, 1):
            return value
    return 1

def _orient(image, orientation):
    if orientation == 2:
        return cv2.flip(image, 1)
    if orientation == 3:
        return cv2.rotate(image, cv2.ROTATE_180)
    if orientation == 4:
        return cv2.flip(image, 0)
    if orientation == 5:
        return cv2.transpose(image)
    if orientation == 6:
        return cv2.rotate(image, cv2.ROTATE_90_CLOCKWISE)
    if orientation == 7:
        return cv2.flip(cv2.transpose(image), -1)
    if orientation == 8:
        return cv2.rotate(image, cv2.ROTATE_90_COUNTERCLOCKWISE)
    return image

def read_pixels(path):

    raw = np.fromfile(path, dtype=np.uint8)
    if not raw.size:
        return None
    image, kinds, metadata = cv2.imdecodeWithMetadata(raw, flags=cv2.IMREAD_UNCHANGED)
    if image is not None:
        for kind, data in zip(kinds, metadata):
            if kind == cv2.IMAGE_METADATA_EXIF:
                return _orient(image, _orientation(data))
    return image
