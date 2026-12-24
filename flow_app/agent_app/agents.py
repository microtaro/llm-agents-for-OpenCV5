from dataclasses import dataclass
from typing import Literal

from fastapi import APIRouter, Request

from .datasets import dataset_row
from .errors import not_found
from .jobs import active_jobs, bound_answers
from .mcp_general import GENERAL

router = APIRouter(prefix="/v1")

NOT_HERE_WORDS = (
    "A request that is not about this app's work (its datasets, images, plans, OpenCV flows and"
    " their results, its settings, or how to use it), such as general knowledge, the weather,"
    " writing code apart from a dataset's flow, recommendations or other services: kind=answer,"
    " one short sentence that you are this app's worker and do not take it here, then one or"
    " two requests the person can make of you here, as they would write them. Do not answer it,"
    " even when you could."
)
KEEP_WORDS = (
    "What waits in this chat is what your answer asks or proposes last. When it asks a"
    " question, the server withdraws the proposals made before in this chat that still wait"
    " (the person asks again for one they want). When it makes a new proposal, it withdraws"
    " them except the ids you give in keep: give every one the person still wants (asked for"
    " one thing after another without deciding, make A, then make B too, they want them all),"
    " and leave out one they turned from and one your new proposal takes the place of. keep is"
    " [] with a question, or when none waits. Kept proposals appear before your new ones."
    " Never execute a pending decision based on chat text, even a request to do both."
    " Direct the person to the displayed numbers or buttons. Do not assign numbers yourself."
)

TOOLS = tuple(
    name for name, tool in GENERAL.items() if tool.kind in ("read", "write", "propose")
)

@dataclass(frozen=True)
class Agent:

    key: str
    icon: str
    tools: tuple
    place: str
    kinds: tuple

    does: str

AGENTS = {

    "reception": Agent(
        "reception",
        "受",
        TOOLS,
        "library",
        ("answer", "question", "handoff", "open"),
        "the library's: makes, takes in, combines, writes out and deletes datasets",
    ),

    "steward": Agent(
        "steward",
        "担",
        TOOLS,
        "dataset",
        ("answer", "question", "handoff"),
        "the dataset's: its plan (what to find or measure in its images: the outputs and how"
        " they are judged), its OpenCV flow (built, run on every image and checked: flow_* and"
        " opencv_* tools) and its results (shown in the gallery; a person's checks and fixes are"
        " the expected results)",
    ),
}
ORDER = list(AGENTS)

AgentName = Literal["reception", "steward"]

def workers():
    """Every worker and what it is for, as a worker reads them."""
    return [{"agent": key, "does": AGENTS[key].does} for key in ORDER]

def place_kind(dataset_id):
    """A place's kind: a dataset (its id), or the library (None)."""
    return "dataset" if dataset_id else "library"

def worker_at(dataset_id):

    return next(key for key in ORDER if AGENTS[key].place == place_kind(dataset_id))

def worker_of(agent, dataset_id):

    found = AGENTS.get(agent)
    if found is None or found.place != place_kind(dataset_id):
        raise not_found("Worker")
    return found

def counts(db, dataset_id):

    found = {
        a: {
            "running": 0,
            "queued": 0,
            "answering": 0,
            "boxes": 0,
            "questions": 0,
            "trouble": 0,

            "bound": 0,
        }
        for a in AGENTS
    }
    from .agent_chat import last_lines, waiting_lines
    from .proposals import unseen_trouble, waiting_boxes

    for r in active_jobs(db, dataset_id):
        if r["agent"] in found:
            found[r["agent"]][r["state"]] += 1

            if r["kind"] != "run":
                found[r["agent"]]["answering"] += 1
    for r in bound_answers(db, dataset_id):
        if r["agent"] in found:
            found[r["agent"]]["bound"] += 1
    for key, boxes in (
        ("boxes", waiting_boxes(db, dataset_id)),
        ("trouble", unseen_trouble(db, dataset_id)),
    ):
        for r in boxes:
            if r["agent"] in found:
                found[r["agent"]][key] += 1
    for r in waiting_lines(db, dataset_id):
        if r["agent"] in found:
            key = "questions" if r["kind"] == "question" else "trouble"
            found[r["agent"]][key] += 1
    for count in found.values():
        count["waiting"] = count["boxes"] + count["questions"]
        count["last_event"] = None
        count["last_event_chat"] = None

    for agent, r in last_lines(db, dataset_id).items():
        if agent in found:
            found[agent]["last_event"] = r["id"]
            found[agent]["last_event_chat"] = r["chat_id"]
    return found

def state_of(count):
    if count["trouble"]:
        return "trouble"
    if count["waiting"]:
        return "you"
    if count["running"] or count["queued"]:
        return "working"
    return "idle"

def agent_list(db, dataset_id):
    """Every worker's counts in a place (a dataset, or the library: None)."""
    if dataset_id:
        dataset_row(db, dataset_id)
    found = counts(db, dataset_id)
    return {
        "agents": [
            {
                "agent": key,
                "icon": AGENTS[key].icon,

                "place": AGENTS[key].place,
                "state": state_of(found[key]),
                **found[key],
            }
            for key in ORDER
        ]
    }

@router.get("/datasets/{dataset_id}/agents")
@router.get("/library/agents")
def list_agents_route(request: Request):
    return agent_list(request.app.state.db, request.path_params.get("dataset_id"))
