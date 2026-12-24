"""Load the three bundled datasets once, using the app's normal flow runner."""

import hashlib
import json
import logging
from pathlib import Path

from agent_app import datasets, drafts, images, instructions
from agent_app.actors import SERVER
from agent_app.config import APP, REPO
from agent_app.decisions import By
from opencv_flow.flow import check, history, plan_conditions, runner, store

CATALOG = Path(__file__).with_name("catalog.json")
SAMPLES = REPO / "samples"


def _read(folder, relative, expected):
    file = folder / relative
    if not file.resolve().is_relative_to(folder.resolve()):
        raise ValueError("Unexpected sample path")
    data = file.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"Sample differs from the bundled files: {relative}")
    return data


def _install(db, key, sample):
    blob = {name: _read(SAMPLES / key, name, checksum)
            for name, checksum in sample["files"].items()}
    plan = json.loads(blob["plan.json"])
    flow = json.loads(blob["flow.json"])
    instructions.InstructionInput.model_validate(plan)
    if not check.check(flow)["ok"] or plan_conditions.placement_problems(
        flow, plan_conditions.conditions(plan)
    ):
        raise ValueError("Bundled plan and flow do not match")

    origin = datasets.GeneratedOrigin(
        kind="generated", how={"note": f"AI-generated sample images: {key}"}
    )
    ids = [
        images.store_image(db, data, Path(name).name, origin=origin.model_dump())["id"]
        for name, data in blob.items() if name.startswith("images/")
    ]
    dataset = datasets.create_dataset(
        db, datasets.DatasetInput(
            name=sample["name"], purpose=plan["goal"], image_ids=ids, origin=origin
        ), By(SERVER)
    )["id"]
    drafts.write_plan(db, dataset, lambda _: drafts.for_other_images(plan), SERVER, tell=False)
    operation = dict(op="example", key=key, version=1, digest=sample["files"]["flow.json"])
    write = store.write(
        db, dataset, lambda _: flow, SERVER, operation=operation, reason=plan["goal"]
    )["write_id"]
    rev = store.version_from_write(db, dataset, write, SERVER)
    run = runner.run_images(
        db, dataset, flow, None, revision=rev, write_id=write, actor=SERVER, record=True
    )
    if run["failed"]:
        raise ValueError(f"Could not run the bundled sample: {key}")
    history.closed(db, dataset, write, run["id"], SERVER)


def take_in_samples(db):
    if not (db.path == APP / "agent.db" and SAMPLES.is_dir() and datasets.initial_samples_needed(db)):
        return
    store.tables(db)
    for key, sample in json.loads(CATALOG.read_bytes()).items():
        try:
            with db.transaction():
                _install(db, key, sample)
        except Exception:
            logging.getLogger(__name__).exception("Skipping sample %s", key)
