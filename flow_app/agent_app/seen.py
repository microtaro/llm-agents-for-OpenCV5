from .coordinates import shrunk, to_view_geometry

KEPT = ("id", "label", "attributes", "parent_id", "number")

def seen(frame, objects=()):
    """The view as the AI is told it; objects: what is drawn on it, in original pixels."""
    return {
        "view_id": frame["view_id"],
        "image_id": frame["image_id"],
        "output_size": frame["output_size"],
        "shrunk": shrunk(frame),
        "drawn": [
            {
                **{k: o[k] for k in KEPT if k in o},
                "geometry": to_view_geometry(o["geometry"], frame),
            }
            for o in objects
            if o.get("geometry")
        ],
    }

def without_geometry(data):
    """A tool's data with every geometry taken out (original pixels are never shown)."""
    if isinstance(data, dict):
        return {k: without_geometry(v) for k, v in data.items() if k != "geometry"}
    if isinstance(data, list):
        return [without_geometry(v) for v in data]
    return data
