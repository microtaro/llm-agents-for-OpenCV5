import hashlib
import json
from io import BytesIO
from itertools import zip_longest
from typing import Annotated

from fastapi import APIRouter, Query, Request
from fastapi.responses import Response
from PIL import Image, ImageDraw, ImageFont

from .datasets import dataset_row, image_rows, source_folder
from .db import encoded, now
from .errors import invalid, not_found
from .images import image_file, image_names
from .imaging import rgb, shown_image

router = APIRouter(prefix="/v1")
MOST = 16
COLUMNS = 4
BAND = 24

IMAGE_TILE = (256, 171)

def _evenly(items):
    """The items in an order spread over them (van der Corput: the first, the middle, the
    quarters, ...), so its first part is taken from all of them."""
    size = 1 << max(len(items) - 1, 0).bit_length()
    bits = size.bit_length() - 1
    order = {}
    for j in range(size):
        at = int(format(j, f"0{bits}b")[::-1], 2) if bits else 0
        order.setdefault(at * len(items) // size, None)
    return [items[i] for i in order]

def spread(groups):

    evenly = [_evenly(items) for items in groups.values()]
    return [x for row in zip_longest(*evenly) for x in row if x is not None]

def _draw(tiles, size):
    width, height = size
    rows = (len(tiles) + COLUMNS - 1) // COLUMNS
    out = Image.new(
        "RGB", (COLUMNS * width, max(rows, 1) * (height + BAND)), (250, 251, 252)
    )
    draw = ImageDraw.Draw(out)
    font = ImageFont.load_default(size=16)
    for index, picture in enumerate(tiles):
        picture.thumbnail((width - 4, height - 4), Image.Resampling.LANCZOS)
        x, y = (index % COLUMNS) * width, (index // COLUMNS) * (height + BAND)
        out.paste(
            picture,
            (x + (width - picture.width) // 2, y + (height - picture.height) // 2),
        )
        draw.text((x + 6, y + height + 3), str(index + 1), fill=(60, 70, 84), font=font)
    data = BytesIO()
    out.save(data, format="JPEG", quality=85)
    return data.getvalue()

def _kept(db, kind, facts, make):
    """The sheet of these facts: made once, then read (its tiles and its file)."""
    key = hashlib.sha256(encoded({"kind": kind, "facts": facts}).encode()).hexdigest()
    row = db.one("SELECT sha256, tiles_json FROM sheets WHERE key=?", (key,))
    if row is None:
        data, tiles = make()
        sha256 = db.files.put("sheets", data, "jpg")
        with db.transaction():
            db.execute(
                "INSERT OR IGNORE INTO sheets(key, sha256, tiles_json, created_at)"
                " VALUES(?,?,?,?)",
                (key, sha256, encoded(tiles), now()),
            )
        row = {"sha256": sha256, "tiles_json": encoded(tiles)}
    tiles = json.loads(row["tiles_json"])

    names = image_names(db, [t["image_id"] for t in tiles])
    return {
        "image": f"/v1/sheets/{row['sha256']}",
        "tiles": [{**t, "name": names.get(t["image_id"])} for t in tiles],
    }

def _tile_image(db, image_id, cache):
    if image_id not in cache:
        cache[image_id] = rgb(shown_image(image_file(db, image_id)[0]))
    return cache[image_id]

def dataset_order(db, dataset_id):
    """The dataset's images in the order its sheets show them: from each folder they came from
    in turn (datasets.source_folder, as its card counts them), spread over each (definition
    42.1)."""
    dataset_row(db, dataset_id)
    groups = {}
    for r in image_rows(db, dataset_id):
        groups.setdefault(source_folder(db, r), []).append(r["id"])
    return spread(groups)

def dataset_sheet(db, dataset_id, page=1):

    order = dataset_order(db, dataset_id)
    pages = max(1, -(-len(order) // MOST))
    if page > pages:
        raise invalid(f"The dataset's sheets are pages 1 to {pages}", pages=pages)
    picked = order[(page - 1) * MOST : page * MOST]

    def draw_sheet():
        cache = {}
        tiles = [_tile_image(db, i, cache) for i in picked]
        return _draw(tiles, IMAGE_TILE), [
            {"n": n, "image_id": i} for n, i in enumerate(picked, 1)
        ]

    sheet = _kept(db, "dataset", picked, draw_sheet)
    return {**sheet, "page": page, "pages": pages, "count": len(order)}

@router.get("/datasets/{dataset_id}/sheet")
def get_dataset_sheet(
    request: Request, dataset_id: str, page: Annotated[int, Query(ge=1)] = 1
):
    return dataset_sheet(request.app.state.db, dataset_id, page)

@router.get("/sheets/{sha256}")
def get_sheet(request: Request, sha256: str):
    db = request.app.state.db
    if db.one("SELECT 1 FROM sheets WHERE sha256=?", (sha256,)) is None:
        raise not_found("Sheet")
    return Response(
        db.files.read("sheets", sha256),
        media_type="image/jpeg",
        headers={"Cache-Control": "max-age=31536000, immutable"},
    )
