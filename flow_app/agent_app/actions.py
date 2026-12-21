from dataclasses import dataclass

from opencv_flow.flow.operations import ACTIONS, SELECT

def _production(_args):
    return "production"

def _library_place(_args):
    return "library"

def _none(_args):
    return None

@dataclass(frozen=True)
class Decision:
    kind: str
    scope: str
    stage: object
    step: object

    destructive: bool = False

DECISIONS = {

    SELECT.decision_tool: Decision("use", "dataset", _production, _none),
    "confirm": Decision("confirm", "dataset", _production, _none),
    "task_create": Decision("dataset", "dataset", _production, _none),
    "dataset_add_images": Decision("images", "dataset", _production, _none),
    "dataset_remove_images": Decision("images", "dataset", _production, _none, True),
    "dataset_rename": Decision("dataset", "dataset", _production, _none, True),
    "dataset_create": Decision("dataset", "library", _library_place, _none),
    "dataset_from": Decision("dataset", "library", _library_place, _none),
    "dataset_import": Decision("dataset", "library", _library_place, _none),
    "dataset_delete": Decision("dataset", "library", _library_place, _none, True),
}
DECISION_TOOLS = tuple(DECISIONS)

def place(tool, args):
    """(stage, step) of a decision on the map, from the tool and its arguments by the map's
    rules, not as the AI says (step 23: they could disagree)."""
    decision = DECISIONS[tool]
    return decision.stage(args), decision.step(args)

def action_listing():
    """The list for the screen: per type, each action's name, whether a worker's proposal of it
    is a decision, and how a person's press is done."""
    return {
        kind: [action.describe() for action in actions]
        for kind, actions in ACTIONS.items()
    }
