from opencv_flow.flow import operations

from . import data_facts
from .actions import DECISIONS
from .images import image_names
from .run_queries import WAITING, result_row

def _results_named(db, image_ids, results):
    """The images by name, each with the record its result now is from and whether that record
    is still annotating it (its result is made, waiting, when the run is decided)."""
    names = image_names(db, image_ids)
    out = []
    for image_id in image_ids:
        found = result_row(db, results[image_id]) if results.get(image_id) else None
        out.append(
            {
                "name": names.get(image_id, image_id),
                "record_number": found["record_number"] if found else None,
                "going": bool(found) and found["status"] in WAITING,
            }
        )
    return out

FACTS = {
    operations.SELECT.decision_tool: operations.selection_facts,
    "confirm": data_facts.confirm_facts,
    "dataset_add_images": data_facts.add_facts,
    "dataset_remove_images": data_facts.remove_facts,
    "task_create": data_facts.task_facts,
    "dataset_rename": data_facts.rename_facts,
    "dataset_create": data_facts.create_facts,
    "dataset_from": data_facts.from_facts,
    "dataset_import": data_facts.import_facts,
    "dataset_delete": data_facts.delete_facts,
}

CHANGED = {
    operations.SELECT.decision_tool: operations.selection_changed,
    "confirm": data_facts.confirm_changed,
    "dataset_add_images": None,
    "dataset_remove_images": data_facts.remove_changed,
    "task_create": None,
    "dataset_rename": data_facts.rename_changed,
    "dataset_create": None,
    "dataset_from": data_facts.from_changed,
    "dataset_import": None,
    "dataset_delete": data_facts.delete_changed,
}
assert set(FACTS) == set(CHANGED) == set(DECISIONS), "Every decision has its facts"

def what_changed(db, dataset_id, tool, args, before, after):

    return CHANGED[tool](db, dataset_id, args, before, after)

def facts(db, dataset_id, tool, args):
    """(preview, premise) of a decision."""
    return FACTS[tool](db, dataset_id, args)
