"""Images: stored once by content, imported from server-local files (step 1 design 7)."""

import hashlib
import json
import warnings
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

from .db import encoded, now
from .errors import ApiError, not_found

MAX_SOURCE_BYTES = 256 * 1024 * 1024

MAX_PIXELS = 100_000_000
Image.MAX_IMAGE_PIXELS = MAX_PIXELS

IMAGE_FORMATS = {
    "PNG": ("png", "image/png"),
    "JPEG": ("jpg", "image/jpeg"),
    "BMP": ("bmp", "image/bmp"),
    "PPM": ("pnm", "image/x-portable-anymap"),
}
SUFFIXES = {".png", ".jpg", ".jpeg", ".bmp", ".ppm", ".pgm", ".pbm", ".pnm"}

def decode(data: bytes):
    """(shown width, shown height, format) after the header checks; EXIF rotation applied."""
    if len(data) > MAX_SOURCE_BYTES:
        raise ApiError(413, "image_too_large", "Images must be 256 MiB or smaller")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(data)) as source:
                if source.format not in IMAGE_FORMATS:
                    raise ApiError(
                        422, "invalid_image", "Use PNG, JPEG, BMP or PNM images"
                    )
                if source.size[0] * source.size[1] > MAX_PIXELS:
                    raise ApiError(
                        413, "image_too_large", "Image dimensions exceed the limit"
                    )
                if getattr(source, "n_frames", 1) != 1:
                    raise ApiError(
                        422, "invalid_image", "Animated images are unsupported"
                    )
                shown = ImageOps.exif_transpose(source)
                return shown.size[0], shown.size[1], source.format
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ApiError(
            413, "image_too_large", "Image dimensions exceed the limit"
        ) from exc
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError) as exc:
        raise ApiError(422, "invalid_image", "Cannot decode the image") from exc

def store_image(db, data, name, source_path=None, origin=None):

    return _store_decoded(db, data, name, decode(data), source_path, origin)

def _store_decoded(db, data, name, decoded, source_path, origin):
    width, height, kind = decoded
    image_id = "img-" + hashlib.sha256(data).hexdigest()
    made = "generated" if origin else "real"
    with db.transaction():
        db.files.put("images", data, IMAGE_FORMATS[kind][0])
        db.execute(
            "INSERT OR IGNORE INTO images(id,name,width,height,byte_size,format,origin,"
            "origin_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
            (
                image_id,
                name,
                width,
                height,
                len(data),
                kind,
                made,
                encoded(origin["how"]) if origin else None,
                now(),
            ),
        )
        if source_path:
            db.execute(
                "INSERT OR IGNORE INTO image_sources(image_id,path) VALUES(?,?)",
                (image_id, source_path),
            )
    return image_info(db, image_id)

def received_images(uploads):
    """Validate the batch before writing anything. Uploaded names are labels,
    never filesystem paths. The multipart parser spools large files to disk."""
    entries = []
    for n, file in enumerate(uploads, 1):
        name = Path((file.filename or "").replace(chr(92), "/")).name
        if not name or name in (".", "..") or any(ord(c) < 32 for c in name):
            raise ApiError(
                422, "invalid_image", "Missing or invalid image name", {"position": n}
            )
        try:
            if file.size is not None and file.size > MAX_SOURCE_BYTES:
                raise ApiError(
                    413, "image_too_large", "Images must be 256 MiB or smaller"
                )
            decoded = decode(file.file.read(MAX_SOURCE_BYTES + 1))
        except ApiError as e:
            raise ApiError(
                e.status, e.code, e.message, {"name": name, "position": n}
            ) from e
        entries.append((file, name, decoded))
    return entries

def store_received(db, entries, origin):
    ids = []
    for file, name, decoded in entries:
        file.file.seek(0)
        data = file.file.read(MAX_SOURCE_BYTES + 1)
        saved = _store_decoded(db, data, name, decoded, None, origin)
        ids.append(saved["id"])
    return list(dict.fromkeys(ids))

def _files_of(root, skipped):
    """Visit an explicitly selected file alone, or a folder tree in stable order.
    Do not leave the chosen tree via directory links, junctions or special files.
    """
    if not root.is_dir():
        yield root
        return
    pending = [root]
    while pending:
        folder = pending.pop()
        try:
            entries = sorted(folder.iterdir())
        except OSError:
            skipped.append({"path": str(folder), "reason": "unreadable"})
            continue
        if not entries and folder != root:
            skipped.append({"path": str(folder), "reason": "folder"})
        children = []
        for path in entries:
            try:
                if path.is_symlink() or path.is_junction():
                    skipped.append({"path": str(path), "reason": "unreadable"})
                elif path.is_dir():
                    children.append(path)
                elif path.is_file():
                    yield path
                else:
                    skipped.append({"path": str(path), "reason": "unreadable"})
            except OSError:
                skipped.append({"path": str(path), "reason": "unreadable"})
        pending.extend(reversed(children))

def scan_paths(paths):

    files, skipped, seen = [], [], set()
    for raw in paths:
        try:
            base = Path(raw).expanduser().resolve(strict=True)
        except (OSError, ValueError):
            skipped.append({"path": raw, "reason": "not_found"})
            continue
        for path in _files_of(base, skipped):
            if str(path) in seen:
                continue
            seen.add(str(path))
            if path.suffix.lower() in SUFFIXES and path.is_file():
                files.append({"path": str(path), "name": path.name})
            else:
                skipped.append({"path": str(path), "reason": "invalid_image"})
    return {"files": files, "count": len(files), "skipped": skipped}

def import_paths(db, paths, origin=None):
    """Preview, proposals and actual imports all use the same set of files."""
    found = scan_paths(paths)
    images, skipped, files = [], found["skipped"], []
    for item in found["files"]:
        path = Path(item["path"])
        try:
            image = store_image(db, path.read_bytes(), path.name, str(path), origin)
            images.append(image)
            files.append({"path": str(path), "image_id": image["id"]})
        except ApiError as exc:
            skipped.append({"path": str(path), "reason": exc.code})
        except OSError:
            skipped.append({"path": str(path), "reason": "unreadable"})
    return {"images": images, "skipped": skipped, "files": files}

def source_paths(db, image_id):
    """Every file the image (its content) was imported from, in any dataset."""
    return [
        r["path"]
        for r in db.execute(
            "SELECT path FROM image_sources WHERE image_id=? ORDER BY path", (image_id,)
        )
    ]

def image_from(db, path):
    """The image imported from that file, None when none was."""
    return db.one(
        "SELECT i.* FROM image_sources s JOIN images i ON i.id=s.image_id WHERE s.path=?",
        (path,),
    )

def image_row(db, image_id):
    """An image as stored, None when there is none: the one place an image is read by its id
    (fact inventory 9)."""
    return db.one("SELECT * FROM images WHERE id=?", (image_id,))

def image_names(db, image_ids):
    """image id -> its name."""
    if not image_ids:
        return {}
    marks = ",".join("?" * len(image_ids))
    return {
        r["id"]: r["name"]
        for r in db.execute(
            f"SELECT id, name FROM images WHERE id IN ({marks})", tuple(image_ids)
        )
    }

def stored_totals(db):
    """Every image imported, once each (shared by the datasets that use it): how many, bytes."""
    row = db.one("SELECT count(*), coalesce(sum(byte_size), 0) FROM images")
    return {"images": row[0], "bytes": row[1]}

def image_info(db, image_id):
    row = image_row(db, image_id)
    if row is None:
        raise not_found("Image")
    sources = source_paths(db, image_id)
    keys = ("id", "name", "width", "height", "format", "byte_size", "origin")
    how = json.loads(row["origin_json"]) if row["origin_json"] else None
    return {**{k: row[k] for k in keys}, "origin_how": how, "source_paths": sources}

def display_file(data, media_type):
    """Browsers cannot render PNM. Present those at native dimensions as
    a lossless PNG. All file downloads and image hashes use the original."""
    if media_type != IMAGE_FORMATS["PPM"][1]:
        return data, media_type
    from .imaging import shown_image

    buf = BytesIO()
    shown_image(data).save(buf, format="PNG")
    return buf.getvalue(), "image/png"

def image_file(db, image_id):
    """The original file's bytes and media type, as imported."""
    info = image_info(db, image_id)
    extension, media_type = IMAGE_FORMATS[info["format"]]
    return db.files.path(
        "images", image_id.removeprefix("img-"), extension
    ).read_bytes(), media_type
