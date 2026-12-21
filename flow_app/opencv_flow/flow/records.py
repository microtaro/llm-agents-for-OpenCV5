import hashlib
import json
import uuid

from agent_app.annotation_sets import fill, new_set
from agent_app.datasets import check_in_dataset
from agent_app.db import encoded, now
from agent_app.drafts import draft_write_id, version_from_write, write_row
from agent_app.errors import invalid, not_found
from agent_app.instructions import latest_revision, version_payload, version_row
from agent_app.label_colors import dataset_colors
from agent_app.run_queries import insert_result, next_number, requested_items
from agent_app.shapes import Create

METHOD = "opencv_flow"

def write_record(
    db, dataset_id, results, *, settings, actor, revision=None, method=METHOD
):

    revision = latest_revision(db, dataset_id) if revision is None else revision
    if revision is None:
        raise invalid("The plan has no version yet: save one before results are kept")
    version = version_row(db, dataset_id, revision)
    if version is None:
        raise not_found("Instruction version")
    definitions = version_payload(db, dataset_id, revision)["label_definitions"]
    for item in results:
        check_in_dataset(db, dataset_id, item["image_id"])
    colors = dataset_colors(db, dataset_id)
    kept = {
        **settings,
        "method": method,
        "by": actor,
        "label_colors": {d["name"]: colors[d["name"]] for d in definitions},
    }
    run_id = str(uuid.uuid4())
    made = []
    with db.transaction():
        failed = any(item.get("objects") is None for item in results)
        db.execute(
            "INSERT INTO runs(id,dataset_id,status,instruction_revision,requirement_key,"
            "requested_json,worker_prompt,worker_prompt_sha256,settings_json,request_json,"
            "started_at,ended_at,elapsed_ms,number) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                run_id,
                dataset_id,
                "failed" if failed else "succeeded",
                revision,
                version["requirement_key"],
                encoded(requested_items(definitions)),
                "",
                hashlib.sha256(b"").hexdigest(),
                encoded(kept),
                encoded({"image_ids": [item["image_id"] for item in results]}),
                now(),
                now(),
                0,
                next_number(db, dataset_id),
            ),
        )
        for position, item in enumerate(results):
            set_id = new_set(db, item["image_id"])
            objects = item.get("objects")
            if objects is None:
                result_id = f"res-{uuid.uuid4().hex}"
                db.execute(
                    "INSERT INTO results(id,run_id,image_id,set_id,position,status,"
                    "message,started_at,elapsed_ms) VALUES(?,?,?,?,?,'failed',?,?,0)",
                    (
                        result_id,
                        run_id,
                        item["image_id"],
                        set_id,
                        position,
                        item.get("message") or "failed",
                        now(),
                    ),
                )
                made.append(
                    {
                        "image_id": item["image_id"],
                        "result_id": result_id,
                        "status": "failed",
                    }
                )
                continue
            creates = [
                o if isinstance(o, Create) else Create.model_validate(o)
                for o in objects
            ]
            fill(db, set_id, creates, definitions)
            result_id = insert_result(
                db, "run", run_id, item["image_id"], set_id, position, creates
            )
            made.append(
                {
                    "image_id": item["image_id"],
                    "result_id": result_id,
                    "status": "detected" if creates else "not_detected",
                }
            )
    number = db.one("SELECT number FROM runs WHERE id=?", (run_id,))[0]
    return {"id": run_id, "number": number, "results": made}

def plan_ref(db, dataset_id):
    """Anchor the meaning of an output to the plan that defined it, even on
    an exploratory run with no gallery record."""
    write = draft_write_id(db, dataset_id)
    return {"write": write} if write else {"revision": latest_revision(db, dataset_id)}

def graph_plan(db, dataset, run, write, revision):
    """Only accept a run of the exact flow being displayed."""
    anchor = db.one(
        "SELECT * FROM flow_runs WHERE dataset_id=? AND id=? AND trial_id IS NULL",
        (dataset, run),
    )
    if not anchor or not (
        (write and anchor["write_id"] == write)
        or (revision and anchor["revision"] == revision)
    ):
        raise not_found("Run of this flow")
    return plan_for_run(db, anchor)

def plan_for_run(db, run):
    """Prefer the gallery's exact plan. Older trials have neither link."""
    from agent_app.run_queries import ran_plan

    dataset = run["dataset_id"]
    if run["record_id"]:
        row = db.one(
            "SELECT instruction_revision,settings_json FROM runs WHERE dataset_id=? AND id=?",
            (dataset, run["record_id"]),
        )
        if row:
            return ran_plan(
                db,
                dataset,
                row["instruction_revision"],
                json.loads(row["settings_json"] or "{}"),
            )
    ref = json.loads(run["settings_json"] or "{}").get("plan_ref")
    if ref is None:
        return None
    if ref.get("write"):
        row = write_row(db, dataset, ref["write"])
        return json.loads(row["payload_json"]) if row else {}
    return (
        (version_payload(db, dataset, ref["revision"]) or {})
        if ref.get("revision")
        else {}
    )

def plan_now(db, dataset_id):

    write = draft_write_id(db, dataset_id)
    if write is not None:
        payload = json.loads(write_row(db, dataset_id, write)["payload_json"])
        return write, None, payload.get("label_definitions") or []
    revision = latest_revision(db, dataset_id)
    if revision is None:
        return None, None, []
    return (
        None,
        revision,
        version_payload(db, dataset_id, revision)["label_definitions"],
    )

def output_goals(db, dataset_id, plan):
    write, revision, _ = plan
    if write is not None:
        payload = json.loads(write_row(db, dataset_id, write)["payload_json"])
    elif revision is not None:
        payload = version_payload(db, dataset_id, revision)
    else:
        return []
    return payload.get("output_goals") or []

def record_by_plan(db, dataset_id, plan, results, *, settings, actor, method=METHOD):
    """write_record by the plan plan_now gave: the draft's write becomes its version first."""
    write, revision, _ = plan
    if write is not None:
        revision = version_from_write(db, dataset_id, write, actor, None)
    return write_record(
        db,
        dataset_id,
        results,
        settings=settings,
        actor=actor,
        revision=revision,
        method=method,
    )
