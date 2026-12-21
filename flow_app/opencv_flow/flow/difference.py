import json
from io import BytesIO

import numpy as np
from agent_app.datasets import image_id_of
from agent_app.errors import ApiError, invalid
from agent_app.images import image_file, image_row
from agent_app.imaging import rgb, shown_image
from PIL import Image

from . import runner, store

def _flows(db, dataset_id):
    store.tables(db)
    person = store.draft_row(db, dataset_id)
    if person:
        yield json.loads(person["flow_json"])
    for row in reversed(store.version_rows(db, dataset_id)):
        yield json.loads(row["flow_json"])
    for row in db.execute(
        "SELECT flow_json FROM flow_drafts WHERE dataset_id=? AND draft<>?"
        " ORDER BY updated_at DESC",
        (dataset_id, store.PERSON_DRAFT),
    ):
        yield json.loads(row["flow_json"])

def flow_reference(db, dataset_id):
    """The image id a flow of the dataset names as its reference, or None."""
    for flow in _flows(db, dataset_id):
        for spec in (flow.get("inputs") or {}).values():
            if not isinstance(spec, dict):
                continue
            value = spec.get("value")
            if (spec.get("attrs") or {}).get("role") != "reference" or not isinstance(
                value, str
            ):
                continue
            try:
                return runner.fixed_image(db, dataset_id, value)
            except ApiError:
                continue
    return None

def _pixels(db, image_id):
    data, _ = image_file(db, image_id)
    return np.asarray(rgb(shown_image(data)), dtype=np.int16)

def picture(db, dataset_id, image_id, reference=None, gain=None):
    """(PNG bytes, the largest difference before it was stretched, the gain used, the
    reference's id and name) of the image's difference from the reference."""
    image_id = image_id_of(db, dataset_id, image_id)
    reference_id = (
        runner.fixed_image(db, dataset_id, reference)
        if reference
        else flow_reference(db, dataset_id)
    )
    if reference_id is None:
        raise invalid(
            "No reference image: name one (reference), or give a flow an input whose role"
            " is reference"
        )
    shown, base = _pixels(db, image_id), _pixels(db, reference_id)
    if shown.shape != base.shape:
        raise invalid(
            "The image and the reference differ in size",
            image=list(shown.shape[1::-1]),
            reference=list(base.shape[1::-1]),
        )
    difference = np.abs(shown - base)
    top = int(difference.max())
    used = gain if gain else (255.0 / top if top else 1.0)
    out = BytesIO()
    Image.fromarray(
        (difference * used).round().clip(0, 255).astype(np.uint8), "RGB"
    ).save(out, format="PNG")
    return out.getvalue(), top, used, reference_id, image_row(db, reference_id)["name"]
