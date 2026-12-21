import json
import threading
import weakref

from agent_app.db import encoded, new_id, now
from agent_app.errors import ApiError, invalid, not_found

from . import changes as flow_changes
from . import section_checks

PERSON_DRAFT = ""

SCHEMA = """
CREATE TABLE IF NOT EXISTS flow_display_choices(
  dataset_id TEXT NOT NULL REFERENCES datasets(id), source TEXT NOT NULL,
  answer INTEGER NOT NULL, selection_json TEXT NOT NULL, model TEXT NOT NULL,
  elapsed_ms INTEGER NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY(dataset_id, source, answer));
CREATE TABLE IF NOT EXISTS flow_logic_views(
  dataset_id TEXT NOT NULL REFERENCES datasets(id), source TEXT NOT NULL,
  fingerprint TEXT NOT NULL, view_json TEXT NOT NULL, model TEXT NOT NULL,
  elapsed_ms INTEGER NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY(dataset_id, source, fingerprint));
CREATE TABLE IF NOT EXISTS flow_function_pins(
  dataset_id TEXT NOT NULL REFERENCES datasets(id),version TEXT NOT NULL,
  item TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(dataset_id,version));
CREATE TABLE IF NOT EXISTS flow_bookmarks(
  dataset_id TEXT NOT NULL REFERENCES datasets(id),source TEXT NOT NULL,
  snapshot TEXT NOT NULL, resolved INTEGER NOT NULL,comment TEXT NOT NULL,
  updated_at TEXT NOT NULL,PRIMARY KEY(dataset_id,source));
CREATE TABLE IF NOT EXISTS flow_reference_images(
  dataset_id TEXT NOT NULL REFERENCES datasets(id),
  image_id TEXT NOT NULL REFERENCES images(id),
  PRIMARY KEY(dataset_id,image_id));
CREATE VIEW IF NOT EXISTS flow_image_owners AS
  SELECT dataset_id,image_id FROM dataset_images UNION
  SELECT dataset_id,image_id FROM flow_reference_images;
CREATE TABLE IF NOT EXISTS flow_draft_writes(id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset_id TEXT NOT NULL REFERENCES datasets(id), draft TEXT NOT NULL,
  flow_json TEXT NOT NULL, written_by TEXT NOT NULL, job_id TEXT, operation_json TEXT,
  reason TEXT, changes_json TEXT, written_at TEXT NOT NULL, from_revision INTEGER,
  from_write_id INTEGER, change_id TEXT);
CREATE TABLE IF NOT EXISTS flow_drafts(dataset_id TEXT NOT NULL REFERENCES datasets(id),
  draft TEXT NOT NULL, flow_json TEXT NOT NULL, written_by TEXT NOT NULL,
  updated_at TEXT NOT NULL, created_at TEXT NOT NULL, write_id INTEGER NOT NULL,
  from_revision INTEGER, note TEXT, PRIMARY KEY(dataset_id, draft));
CREATE TABLE IF NOT EXISTS flow_versions(dataset_id TEXT NOT NULL REFERENCES datasets(id),
  revision INTEGER NOT NULL, parent INTEGER, created_by TEXT NOT NULL, note TEXT,
  flow_json TEXT NOT NULL, write_id INTEGER, created_at TEXT NOT NULL,
  PRIMARY KEY(dataset_id, revision));
CREATE TABLE IF NOT EXISTS flow_in_use(id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset_id TEXT NOT NULL REFERENCES datasets(id), revision INTEGER NOT NULL,
  set_by TEXT NOT NULL, set_at TEXT NOT NULL,
  decision_id TEXT, run_id TEXT);
CREATE TABLE IF NOT EXISTS flow_runs(id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id), revision INTEGER, write_id INTEGER,
  started_by TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT,
  state TEXT NOT NULL CHECK(state IN ('running','done','failed')), images INTEGER NOT NULL,
  failed INTEGER NOT NULL DEFAULT 0, ms REAL, warnings_json TEXT, settings_json TEXT,
  job_id TEXT, record_id TEXT, trial_id TEXT, variant INTEGER, value_specs_json TEXT);
CREATE TABLE IF NOT EXISTS flow_goals(
  id INTEGER PRIMARY KEY AUTOINCREMENT, dataset_id TEXT NOT NULL REFERENCES datasets(id),
  actor TEXT NOT NULL, job_id TEXT, opened_at TEXT NOT NULL, images_json TEXT NOT NULL,
  plan_json TEXT NOT NULL, review_json TEXT);
CREATE INDEX IF NOT EXISTS flow_goals_dataset ON flow_goals(dataset_id,id);
CREATE TABLE IF NOT EXISTS flow_goal_runs(
  run_id TEXT PRIMARY KEY REFERENCES flow_runs(id) ON DELETE CASCADE,
  goal_id INTEGER NOT NULL REFERENCES flow_goals(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS flow_goal_runs_goal ON flow_goal_runs(goal_id);
CREATE TABLE IF NOT EXISTS flow_goal_searches(
  id INTEGER PRIMARY KEY AUTOINCREMENT, goal_id INTEGER NOT NULL REFERENCES flow_goals(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES flow_runs(id) ON DELETE CASCADE, entry_json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS flow_goal_searches_goal ON flow_goal_searches(goal_id,id);
CREATE TABLE IF NOT EXISTS flow_results(run_id TEXT NOT NULL REFERENCES flow_runs(id),
  image_id TEXT NOT NULL, outputs_json TEXT, steps_json TEXT NOT NULL, refusal TEXT,
  ms REAL NOT NULL, PRIMARY KEY(run_id, image_id));
CREATE TABLE IF NOT EXISTS flow_section_results(run_id TEXT NOT NULL REFERENCES flow_runs(id),
  image_id TEXT NOT NULL, section_id TEXT NOT NULL, status TEXT NOT NULL,
  checks_json TEXT NOT NULL, PRIMARY KEY(run_id, image_id, section_id));
CREATE TABLE IF NOT EXISTS flow_trials(id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id),
  kind TEXT NOT NULL CHECK(kind IN ('range','way','before_after')), flow TEXT,
  write_id INTEGER, revision INTEGER, at TEXT, arg TEXT, section TEXT, images_json TEXT,
  tried_by TEXT NOT NULL, job_id TEXT, finding_id TEXT, answer_json TEXT,
  tried_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS flow_trial_variants(trial_id TEXT NOT NULL
  REFERENCES flow_trials(id), number INTEGER NOT NULL, label TEXT NOT NULL,
  change_json TEXT NOT NULL, run_id TEXT, PRIMARY KEY(trial_id, number));
CREATE TABLE IF NOT EXISTS flow_inspections(
  run_id TEXT NOT NULL REFERENCES flow_runs(id) ON DELETE CASCADE,
  image_id TEXT NOT NULL, actor TEXT NOT NULL, output TEXT NOT NULL, detail_json TEXT NOT NULL,
  at TEXT NOT NULL, PRIMARY KEY(run_id,image_id,actor,output,detail_json));
CREATE TABLE IF NOT EXISTS flow_studies(
  id INTEGER PRIMARY KEY AUTOINCREMENT, dataset_id TEXT NOT NULL REFERENCES datasets(id),
  run_id TEXT NOT NULL REFERENCES flow_runs(id) ON DELETE CASCADE,
  actor TEXT NOT NULL, job_id TEXT, at TEXT NOT NULL, assessment_json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS flow_studies_dataset ON flow_studies(dataset_id,id);
CREATE TABLE IF NOT EXISTS flow_report_evidence(
  study_id INTEGER PRIMARY KEY REFERENCES flow_studies(id) ON DELETE CASCADE,
  facts_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS flow_study_choices(
  study_id INTEGER NOT NULL REFERENCES flow_studies(id) ON DELETE CASCADE,
  trial_id TEXT NOT NULL REFERENCES flow_trials(id) ON DELETE CASCADE,
  variant INTEGER, review_json TEXT NOT NULL, PRIMARY KEY(study_id,trial_id),
  FOREIGN KEY(trial_id,variant) REFERENCES flow_trial_variants(trial_id,number) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS flow_study_comparisons(
  study_id INTEGER NOT NULL, trial_id TEXT NOT NULL, image_id TEXT NOT NULL,
  output TEXT NOT NULL, recorded_at TEXT NOT NULL, supplement INTEGER NOT NULL,
  comparison_json TEXT NOT NULL, PRIMARY KEY(study_id,trial_id,image_id,output),
  FOREIGN KEY(study_id,trial_id) REFERENCES flow_study_choices(study_id,trial_id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS flow_trials_dataset ON flow_trials(dataset_id, tried_at);
CREATE TABLE IF NOT EXISTS flow_findings(id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id), found_by TEXT NOT NULL, job_id TEXT,
  run_id TEXT NOT NULL, image_id TEXT NOT NULL, section_id TEXT NOT NULL, step TEXT,
  box_json TEXT, text TEXT NOT NULL, found_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS flow_findings_dataset ON flow_findings(dataset_id, found_at);
CREATE TABLE IF NOT EXISTS flow_changes(id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id), draft TEXT NOT NULL,
  changed_by TEXT NOT NULL, job_id TEXT, from_write_id INTEGER, from_revision INTEGER,
  run_id TEXT, started_at TEXT NOT NULL, trial_id TEXT);
CREATE INDEX IF NOT EXISTS flow_changes_dataset ON flow_changes(dataset_id, started_at);
CREATE TABLE IF NOT EXISTS flow_change_reasons(change_id TEXT NOT NULL
  REFERENCES flow_changes(id), kind TEXT NOT NULL CHECK(kind IN ('finding','plan')),
  ref TEXT NOT NULL, PRIMARY KEY(change_id, kind, ref));
CREATE TABLE IF NOT EXISTS flow_change_judgments(id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id), change_id TEXT NOT NULL,
  judgment TEXT NOT NULL CHECK(judgment IN ('agree','disagree')), words TEXT,
  judged_by TEXT NOT NULL, judged_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS flow_change_judgments_change
  ON flow_change_judgments(change_id, judged_at);
CREATE TABLE IF NOT EXISTS flow_change_grounds(change_id TEXT NOT NULL
  REFERENCES flow_changes(id), trial_id TEXT NOT NULL, variant INTEGER,
  PRIMARY KEY(change_id, trial_id));
CREATE TABLE IF NOT EXISTS flow_sweeps(id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset_id TEXT NOT NULL REFERENCES datasets(id), swept_by TEXT NOT NULL,
  flow TEXT, write_id INTEGER, at TEXT NOT NULL, arg TEXT NOT NULL,
  answer_json TEXT NOT NULL, swept_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS flow_surveys(id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id), flow TEXT, write_id INTEGER,
  revision INTEGER, images_json TEXT NOT NULL, tried_by TEXT NOT NULL, job_id TEXT,
  answer_json TEXT NOT NULL, tried_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS flow_surveys_dataset ON flow_surveys(dataset_id, tried_at);
CREATE INDEX IF NOT EXISTS flow_draft_writes_dataset ON flow_draft_writes(dataset_id, id);
CREATE INDEX IF NOT EXISTS flow_sweeps_dataset ON flow_sweeps(dataset_id, id);
CREATE INDEX IF NOT EXISTS flow_runs_dataset ON flow_runs(dataset_id, started_at);
"""

ADDED = {
    "flow_in_use": {"decision_id": "TEXT", "run_id": "TEXT"},
    "flow_draft_writes": {"change_id": "TEXT"},
    "flow_changes": {"trial_id": "TEXT"},
    "flow_runs": {
        "job_id": "TEXT",
        "record_id": "TEXT",
        "trial_id": "TEXT",
        "variant": "INTEGER",
        "value_specs_json": "TEXT",
    },
}

_made = weakref.WeakSet()
_making = threading.Lock()

def tables(db):
    """db, its flow tables made the first time it is used here."""
    if db not in _made:
        with _making, db.lock:
            if db not in _made:
                db.connection.executescript(SCHEMA)
                _upgrade(db.connection)
                _made.add(db)
    return db

def _upgrade(connection):

    added = []
    for name, columns in ADDED.items():
        have = {r[1] for r in connection.execute(f"PRAGMA table_info({name})")}
        for column, kind in columns.items():
            if column not in have:
                connection.execute(f"ALTER TABLE {name} ADD COLUMN {column} {kind}")
                added.append((name, column))
    if ("flow_runs", "record_id") in added:
        connection.execute(
            "UPDATE flow_runs SET record_id=(SELECT r.id FROM runs r WHERE"
            " json_extract(r.settings_json,'$.flow_run')=flow_runs.id)"
        )
    if ("flow_runs", "job_id") in added:
        connection.execute(
            f"UPDATE flow_runs SET job_id={_job_at('flow_runs.started_by', 'flow_runs.started_at', 'flow_runs.dataset_id')}"
            " WHERE started_by LIKE 'agent:%'"
        )

        connection.execute(
            f"UPDATE flow_draft_writes SET job_id={_job_at('flow_draft_writes.written_by', 'flow_draft_writes.written_at', 'flow_draft_writes.dataset_id')}"
            " WHERE job_id IS NULL AND written_by LIKE 'agent:%'"
        )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS flow_runs_trial ON flow_runs(trial_id, variant)"
    )
    _sweeps_as_trials(connection)
    connection.commit()

def _sweeps_as_trials(connection):
    """Each range kept before trials were, made a trial of kind range (once: its id is the
    sweep's): its variants the values it answered, with no run (their runs were not kept)."""
    rows = connection.execute(
        "SELECT id, dataset_id, swept_by, flow, write_id, at, arg, answer_json, swept_at"
        " FROM flow_sweeps WHERE CAST(id AS TEXT) NOT IN (SELECT id FROM flow_trials)"
        " ORDER BY id"
    ).fetchall()
    for sweep_id, dataset_id, by, flow, write_id, at, arg, answer, at_time in rows:
        said = json.loads(answer)
        job = (
            connection.execute(
                f"SELECT {_job_at('?', '?', '?')}", (dataset_id, by, at_time, at_time)
            ).fetchone()[0]
            if by.startswith("agent:")
            else None
        )
        connection.execute(
            "INSERT INTO flow_trials(id, dataset_id, kind, flow, write_id, revision, at,"
            " arg, tried_by, job_id, answer_json, tried_at)"
            " VALUES(?,?,'range',?,?,?,?,?,?,?,?,?)",
            (
                str(sweep_id),
                dataset_id,
                flow,
                write_id,
                int(flow) if flow and flow.isdigit() else None,
                at,
                arg,
                by,
                job,
                answer,
                at_time,
            ),
        )
        for number, row in enumerate(said.get("values") or []):
            connection.execute(
                "INSERT INTO flow_trial_variants(trial_id, number, label, change_json)"
                " VALUES(?,?,?,?)",
                (
                    str(sweep_id),
                    number,
                    value_label(row["value"]),
                    encoded({"at": at, "arg": arg, "value": row["value"]}),
                ),
            )

def value_label(value):
    """A range's value as its variant is named: 3, 0.5."""
    return f"{value:g}" if isinstance(value, (int, float)) else str(value)

def _job_at(actor, at, dataset):
    """SQL of the job of the worker actor ("agent:<name>") in dataset running at the time at."""
    return (
        "(SELECT j.id FROM jobs j WHERE j.dataset_id="
        f"{dataset} AND 'agent:'||j.agent={actor} AND j.started_at<={at}"
        f" AND {at}<=COALESCE(j.ended_at,'9999') ORDER BY j.started_at DESC LIMIT 1)"
    )

def draft_row(db, dataset_id, draft=PERSON_DRAFT):
    return tables(db).one(
        "SELECT * FROM flow_drafts WHERE dataset_id=? AND draft=?", (dataset_id, draft)
    )

def version_row(db, dataset_id, revision):
    return tables(db).one(
        "SELECT * FROM flow_versions WHERE dataset_id=? AND revision=?",
        (dataset_id, revision),
    )

def version_rows(db, dataset_id):
    return tables(db).execute(
        "SELECT * FROM flow_versions WHERE dataset_id=? ORDER BY revision",
        (dataset_id,),
    )

def latest_revision(db, dataset_id):
    row = tables(db).one(
        "SELECT MAX(revision) AS r FROM flow_versions WHERE dataset_id=?", (dataset_id,)
    )
    return row["r"] if row else None

def example_key(db, dataset_id):
    """Only the first write identifies a bundled example, even after edits or a rename."""

    if db not in _made and not db.one(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='flow_draft_writes'"
    ):
        return None
    row = db.one(
        "SELECT operation_json FROM flow_draft_writes WHERE dataset_id=? ORDER BY id LIMIT 1",
        (dataset_id,),
    )
    operation = json.loads(row[0]) if row and row[0] else None
    if isinstance(operation, dict) and operation.get("op") == "example":
        return operation.get("key")
    return None

def write_row(db, dataset_id, write_id):
    return tables(db).one(
        "SELECT * FROM flow_draft_writes WHERE id=? AND dataset_id=?",
        (write_id, dataset_id),
    )

def in_use(db, dataset_id):
    row = tables(db).one(
        "SELECT revision FROM flow_in_use WHERE dataset_id=? ORDER BY id DESC LIMIT 1",
        (dataset_id,),
    )
    return row["revision"] if row else None

def public_draft(row):
    return {
        "draft": row["draft"],
        "flow": json.loads(row["flow_json"]),
        "written_by": row["written_by"],
        "updated_at": row["updated_at"],
        "created_at": row["created_at"],
        "write_id": row["write_id"],
        "from_revision": row["from_revision"],
        "note": row["note"],
    }

def public_version(row, with_flow=True):
    out = {
        "revision": row["revision"],
        "parent": row["parent"],
        "created_by": row["created_by"],
        "note": row["note"],
        "write_id": row["write_id"],
        "created_at": row["created_at"],
    }
    return out | ({"flow": json.loads(row["flow_json"])} if with_flow else {})

def flow_now(db, dataset_id, draft=PERSON_DRAFT):
    """The flow as it is now, with where it stands: the draft's, else the version in use,
    else the latest version; None before any."""
    row = draft_row(db, dataset_id, draft)
    if row is not None:
        return json.loads(row["flow_json"])
    revision = in_use(db, dataset_id) or latest_revision(db, dataset_id)
    if revision is None:
        return None
    return json.loads(version_row(db, dataset_id, revision)["flow_json"])

def _opening_draft(db, dataset_id, drafts, active, version):
    """Open the person's work first. With no explicit choice, show a tested
    edit of the latest version instead of silently reverting to its parent."""
    if person := next((d for d in drafts if d["draft"] == PERSON_DRAFT), None):
        return person
    if active or not drafts:
        return None
    if not version:
        return max(drafts, key=lambda d: d["write_id"])
    for row in sorted(drafts, key=lambda d: -d["write_id"]):
        if row["from_revision"] != version["revision"]:
            continue
        if db.one(
            "SELECT 1 FROM flow_runs WHERE dataset_id=? AND write_id=?"
            " AND state='done' AND failed=0 AND images>0 AND trial_id IS NULL LIMIT 1",
            (dataset_id, row["write_id"]),
        ):
            return row
    return None

def overview(db, dataset_id):
    """What the screen and the tools read first: the person's draft, the versions (without
    their flows), the version in use and the agents' drafts."""
    tables(db)
    draft = draft_row(db, dataset_id)
    proposals = db.execute(
        "SELECT * FROM flow_drafts WHERE dataset_id=? AND draft<>? ORDER BY created_at",
        (dataset_id, PERSON_DRAFT),
    )
    versions = version_rows(db, dataset_id)
    active = in_use(db, dataset_id)
    opening = (
        None
        if draft
        else _opening_draft(
            db, dataset_id, proposals, active, versions[-1] if versions else None
        )
    )
    return {
        **({"opening_worker": opening["draft"]} if opening else {}),
        "draft": public_draft(draft) if draft else None,
        "versions": [public_version(r, False) for r in versions],
        "in_use": active,
        "proposals": [public_draft(r) for r in proposals],
    }

def history(db, dataset_id, limit=50):
    """The latest writes of the dataset's flow, newest first, without their flows."""
    rows = tables(db).execute(
        "SELECT * FROM flow_draft_writes WHERE dataset_id=? ORDER BY id DESC LIMIT ?",
        (dataset_id, limit),
    )
    return [public_write(r) for r in rows]

def public_write(r):
    """One write as it is told: by whom, the operation, why, what it changed, from where."""
    return {
        "write_id": r["id"],
        "draft": r["draft"],
        "written_by": r["written_by"],
        "job_id": r["job_id"],
        "operation": json.loads(r["operation_json"]) if r["operation_json"] else None,
        "reason": r["reason"],
        "changes": json.loads(r["changes_json"]) if r["changes_json"] else None,
        "written_at": r["written_at"],
        "from_revision": r["from_revision"],
        "from_write_id": r["from_write_id"],
    }

def writes_to(db, dataset_id, write_id):
    """The writes of a draft up to write_id, oldest first: back along from_write_id to the
    draft's first write (the version it began from is the next step back)."""
    out = []
    while write_id is not None:
        row = write_row(db, dataset_id, write_id)
        if row is None:
            break
        out.append(public_write(row))
        write_id = row["from_write_id"]
    return out[::-1]

def lineage(db, dataset_id, revision):
    """How a version came to be, from the first version: each version back along its parents,
    with the writes that made it from its parent (by whom, why, what changed) and its last
    run's counts. What a person reads to choose how much of a flow to reuse (design 4.1)."""
    chain = []
    seen = set()
    while revision is not None and revision not in seen:
        seen.add(revision)
        row = version_row(db, dataset_id, revision)
        if row is None:
            raise not_found("Flow version")
        run = db.one(
            "SELECT id, images, failed, state, started_at FROM flow_runs"
            " WHERE dataset_id=? AND revision=? AND trial_id IS NULL"
            " ORDER BY started_at DESC LIMIT 1",
            (dataset_id, revision),
        )
        chain.append(
            public_version(row, with_flow=False)
            | {
                "writes": writes_to(db, dataset_id, row["write_id"]),
                "last_run": dict(run) if run else None,
            }
        )
        revision = row["parent"]
    return chain[::-1]

def _start_revision(db, dataset_id):
    """Where a draft begun with none before starts: the version in use, else the latest."""
    return in_use(db, dataset_id) or latest_revision(db, dataset_id)

def write(
    db,
    dataset_id,
    change,
    actor,
    *,
    draft=PERSON_DRAFT,
    if_updated_at=None,
    operation=None,
    job_id=None,
    from_revision=None,
    from_write=None,
    note=None,
    reason=None,
    because=(),
    grounds=(),
):

    from agent_app.datasets import dataset_row

    tables(db)
    with db.transaction():
        dataset_row(db, dataset_id)
        old = draft_row(db, dataset_id, draft)
        if if_updated_at is not None and (
            old is None or old["updated_at"] != if_updated_at
        ):
            raise ApiError(
                409,
                "draft_conflict",
                "The draft changed since you read it; read it again",
                {"draft": public_draft(old) if old else None},
            )
        if from_write is not None:

            if old is not None:
                raise ApiError(409, "draft_conflict", "A draft already exists")
            source = write_row(db, dataset_id, from_write)
            if not source:
                raise not_found("Flow write")
            old = {
                "write_id": from_write,
                "from_revision": source["from_revision"],
                "flow_json": source["flow_json"],
            }
            from_revision = source["from_revision"]
        elif from_revision is None:
            from_revision = (
                old["from_revision"] if old else _start_revision(db, dataset_id)
            )
        before = (
            json.loads(old["flow_json"])
            if old
            else (
                json.loads(version_row(db, dataset_id, from_revision)["flow_json"])
                if from_revision is not None
                else None
            )
        )
        flow = change(before)
        if not isinstance(flow, dict):
            raise invalid("A flow is a JSON object")
        at = now()
        change_id = _change_for(
            db, dataset_id, draft, actor, job_id, old, from_revision, at
        )
        for ref in because:
            db.execute(
                "INSERT OR IGNORE INTO flow_change_reasons(change_id, kind, ref)"
                " VALUES(?,?,?)",
                (change_id, "finding" if ref.startswith("find-") else "plan", ref),
            )
        for trial_id, variant in grounds:
            db.execute(
                "INSERT OR REPLACE INTO flow_change_grounds(change_id, trial_id, variant)"
                " VALUES(?,?,?)",
                (change_id, trial_id, variant),
            )
        db.execute(
            "INSERT INTO flow_draft_writes(dataset_id,draft,flow_json,written_by,job_id,"
            "operation_json,reason,changes_json,written_at,from_revision,from_write_id,"
            "change_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                dataset_id,
                draft,
                encoded(flow),
                actor,
                job_id,
                encoded(operation) if operation is not None else None,
                (reason or "").strip() or None,
                encoded(flow_changes.changes(before, flow)),
                at,
                from_revision,
                old["write_id"] if old else None,
                change_id,
            ),
        )
        write_id = db.one("SELECT last_insert_rowid()")[0]
        db.execute(
            "INSERT INTO flow_drafts(dataset_id,draft,flow_json,written_by,updated_at,"
            "created_at,write_id,from_revision,note) VALUES(?,?,?,?,?,?,?,?,?)"
            " ON CONFLICT(dataset_id,draft) DO UPDATE SET flow_json=excluded.flow_json,"
            " written_by=excluded.written_by, updated_at=excluded.updated_at,"
            " write_id=excluded.write_id, from_revision=excluded.from_revision,"
            " note=COALESCE(excluded.note, flow_drafts.note)",
            (
                dataset_id,
                draft,
                encoded(flow),
                actor,
                at,
                at,
                write_id,
                from_revision,
                note,
            ),
        )
        return public_draft(draft_row(db, dataset_id, draft))

def _change_for(db, dataset_id, draft, actor, job_id, old, from_revision, at):
    """The change a write belongs to (inside the write's transaction): the open one (not run on
    every image yet) of this draft by this writer in this answer (a worker's job; a person's
    has none), else a new one, begun from the draft's write before."""
    row = db.one(
        "SELECT id FROM flow_changes WHERE dataset_id=? AND draft=? AND changed_by=?"
        " AND job_id IS ? AND run_id IS NULL ORDER BY started_at DESC, rowid DESC LIMIT 1",
        (dataset_id, draft, actor, job_id),
    )
    if row is not None:
        return row["id"]
    change_id = new_id("fchg-")
    db.execute(
        "INSERT INTO flow_changes(id, dataset_id, draft, changed_by, job_id, from_write_id,"
        " from_revision, started_at) VALUES(?,?,?,?,?,?,?,?)",
        (
            change_id,
            dataset_id,
            draft,
            actor,
            job_id,
            old["write_id"] if old else None,
            from_revision,
            at,
        ),
    )
    return change_id

def checked_change(db, write_id, run_id):

    with tables(db).transaction():
        db.execute(
            "UPDATE flow_changes SET run_id=? WHERE run_id IS NULL AND id="
            "(SELECT change_id FROM flow_draft_writes WHERE id=?)",
            (run_id, write_id),
        )

def set_change_trial(db, change_id, trial_id):
    """The trial of before and after of a change, made when it ended (history.closed)."""
    with tables(db).transaction():
        db.execute(
            "UPDATE flow_changes SET trial_id=? WHERE id=? AND trial_id IS NULL",
            (trial_id, change_id),
        )

def change_of_write(db, write_id):
    """The change a write belongs to (its row), or None (a write kept before changes were)."""
    return tables(db).one(
        "SELECT c.* FROM flow_changes c JOIN flow_draft_writes w ON w.change_id = c.id"
        " WHERE w.id=?",
        (write_id,),
    )

def add_judgment(db, dataset_id, change_id, judgment, words, by):

    row = {
        "id": new_id("fjdg-"),
        "change_id": change_id,
        "judgment": judgment,
        "words": words or None,
        "judged_by": by,
        "judged_at": now(),
    }
    with tables(db).transaction():
        db.execute(
            "INSERT INTO flow_change_judgments(id, dataset_id, change_id, judgment, words,"
            " judged_by, judged_at) VALUES(?,?,?,?,?,?,?)",
            (
                row["id"],
                dataset_id,
                change_id,
                judgment,
                row["words"],
                by,
                row["judged_at"],
            ),
        )
    return row

def judgments(db, dataset_id):
    """{change id: its judgments, the latest first}."""
    out = {}
    for r in tables(db).execute(
        "SELECT * FROM flow_change_judgments WHERE dataset_id=?"
        " ORDER BY judged_at DESC, rowid DESC",
        (dataset_id,),
    ):
        out.setdefault(r["change_id"], []).append(
            {
                "id": r["id"],
                "judgment": r["judgment"],
                "words": r["words"],
                "judged_by": r["judged_by"],
                "judged_at": r["judged_at"],
            }
        )
    return out

def same_version(db, dataset_id, flow):

    text = encoded(flow)
    for row in reversed(version_rows(db, dataset_id)):
        if row["flow_json"] == text:
            return row["revision"]
    return None

def version_from_write(db, dataset_id, write_id, actor, note=None):
    """The version a run makes of a draft's write: the version of the same content, else the
    next version, its parent the version the draft started from. The draft goes when it is
    still that write (it became the version); written again since, it stays."""
    tables(db)
    with db.transaction():
        row = write_row(db, dataset_id, write_id)
        if row is None:
            raise not_found("Flow write")
        flow = json.loads(row["flow_json"])
        revision = same_version(db, dataset_id, flow)
        if revision is None:
            revision = (latest_revision(db, dataset_id) or 0) + 1
            db.execute(
                "INSERT INTO flow_versions(dataset_id,revision,parent,created_by,note,"
                "flow_json,write_id,created_at) VALUES(?,?,?,?,?,?,?,?)",
                (
                    dataset_id,
                    revision,
                    row["from_revision"],
                    row["written_by"] if actor is None else actor,
                    note,
                    row["flow_json"],
                    write_id,
                    now(),
                ),
            )
        db.execute(
            "DELETE FROM flow_drafts WHERE dataset_id=? AND draft=? AND write_id=?",
            (dataset_id, row["draft"], write_id),
        )

        db.execute(
            "UPDATE flow_runs SET revision=? WHERE dataset_id=? AND write_id=?"
            " AND revision IS NULL",
            (revision, dataset_id, write_id),
        )
    return revision

def back_to(db, dataset_id, revision, actor, if_updated_at=None, reason=None):
    """The person's draft made the content of a version (to go back to it, or to start a
    sibling from it)."""
    row = version_row(db, dataset_id, revision)
    if row is None:
        raise not_found("Flow version")
    flow = json.loads(row["flow_json"])
    return write(
        db,
        dataset_id,
        lambda _: flow,
        actor,
        if_updated_at=if_updated_at,
        operation={"op": "back", "revision": revision},
        from_revision=revision,
        reason=reason,
    )

def set_in_use(db, dataset_id, revision, actor, *, decision_id=None, run_id=None):
    """The version in use set, kept with who set it and when (every change is a row)."""
    if version_row(db, dataset_id, revision) is None:
        raise not_found("Flow version")
    with db.transaction():
        db.execute(
            "INSERT INTO flow_in_use(dataset_id,revision,set_by,set_at,decision_id,run_id) VALUES(?,?,?,?,?,?)",
            (dataset_id, revision, actor, now(), decision_id, run_id),
        )
    return in_use(db, dataset_id)

def in_use_history(db, dataset_id):
    return [
        {k: r[k] for k in ("revision", "set_by", "set_at", "decision_id", "run_id")}
        for r in tables(db).execute(
            "SELECT * FROM flow_in_use WHERE dataset_id=? ORDER BY id DESC",
            (dataset_id,),
        )
    ]

def running(db, dataset_id):
    """Whether a run of the dataset's flow is going now (the tables made: see tables)."""
    rows = db.execute(
        "SELECT 1 FROM flow_runs WHERE dataset_id=? AND state='running' LIMIT 1",
        (dataset_id,),
    )
    return bool(rows)

def delete_of_dataset(db, dataset_id):

    for results in ("flow_results", "flow_section_results"):
        db.execute(
            f"DELETE FROM {results} WHERE run_id IN"
            " (SELECT id FROM flow_runs WHERE dataset_id=?)",
            (dataset_id,),
        )
    db.execute(
        "DELETE FROM flow_trial_variants WHERE trial_id IN"
        " (SELECT id FROM flow_trials WHERE dataset_id=?)",
        (dataset_id,),
    )
    for linked in ("flow_change_reasons", "flow_change_grounds"):
        db.execute(
            f"DELETE FROM {linked} WHERE change_id IN"
            " (SELECT id FROM flow_changes WHERE dataset_id=?)",
            (dataset_id,),
        )
    for table in (
        "flow_display_choices",
        "flow_logic_views",
        "flow_function_pins",
        "flow_bookmarks",
        "flow_reference_images",
        "flow_studies",
        "flow_goals",
        "flow_change_judgments",
        "flow_findings",
        "flow_changes",
        "flow_runs",
        "flow_surveys",
        "flow_trials",
        "flow_sweeps",
        "flow_in_use",
        "flow_drafts",
        "flow_versions",
        "flow_draft_writes",
    ):
        db.execute(f"DELETE FROM {table} WHERE dataset_id=?", (dataset_id,))

def start_trial(
    db,
    dataset_id,
    kind,
    actor,
    *,
    flow,
    write_id,
    revision=None,
    at=None,
    arg=None,
    section=None,
    image_ids=None,
    job_id=None,
    finding_id=None,
):
    """A trial begun (its variants and their runs are put as it goes; its answer at its end).
    Returns its id."""
    trial_id = new_id("ftrial-")
    with tables(db).transaction():
        db.execute(
            "INSERT INTO flow_trials(id, dataset_id, kind, flow, write_id, revision, at,"
            " arg, section, images_json, tried_by, job_id, finding_id, tried_at)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                trial_id,
                dataset_id,
                kind,
                flow,
                write_id,
                revision,
                at,
                arg,
                section,
                encoded(image_ids) if image_ids is not None else None,
                actor,
                job_id,
                finding_id,
                now(),
            ),
        )
    return trial_id

def put_variant(db, trial_id, number, label, change, run_id=None):
    with db.transaction():
        db.execute(
            "INSERT INTO flow_trial_variants(trial_id, number, label, change_json, run_id)"
            " VALUES(?,?,?,?,?)",
            (trial_id, number, label, encoded(change), run_id),
        )

def end_trial(db, trial_id, answer):
    with db.transaction():
        db.execute(
            "UPDATE flow_trials SET answer_json=? WHERE id=?",
            (encoded(answer), trial_id),
        )

def public_trial(db, row):
    variants = db.execute(
        "SELECT v.number, v.label, v.change_json, v.run_id, r.state, r.images, r.failed, r.started_by"
        " FROM flow_trial_variants v LEFT JOIN flow_runs r ON r.id = v.run_id"
        " WHERE v.trial_id=? ORDER BY v.number",
        (row["id"],),
    )
    return {
        "id": row["id"],
        "kind": row["kind"],
        "flow": row["flow"],
        "write_id": row["write_id"],
        "revision": row["revision"],
        "at": row["at"],
        "arg": row["arg"],
        "section": row["section"],
        "image_ids": json.loads(row["images_json"]) if row["images_json"] else None,
        "tried_by": row["tried_by"],
        "job_id": row["job_id"],
        "finding_id": row["finding_id"],
        "tried_at": row["tried_at"],
        "answer": json.loads(row["answer_json"]) if row["answer_json"] else None,
        "variants": [
            {
                "number": v["number"],
                "label": v["label"],
                "change": json.loads(v["change_json"]),
                "run": {
                    "id": v["run_id"],
                    "started_by": v["started_by"],
                    "state": v["state"],
                    "images": v["images"],
                    "failed": v["failed"],
                }
                if v["run_id"]
                else None,
            }
            for v in variants
        ],
    }

def trials(db, dataset_id, kind=None, ids=None, limit=100):
    """The trials that answered, the latest first (kind, ids: only those)."""
    tables(db)
    marks = ",".join("?" * len(ids)) if ids else ""
    rows = db.execute(
        "SELECT * FROM flow_trials WHERE dataset_id=? AND answer_json IS NOT NULL"
        + (" AND kind=?" if kind else "")
        + (f" AND id IN ({marks})" if ids else "")
        + " ORDER BY tried_at DESC, rowid DESC LIMIT ?",
        (dataset_id, *([kind] if kind else []), *(ids or ()), limit),
    )
    return [public_trial(db, r) for r in rows]

def add_survey(db, dataset_id, survey_id, keep, image_ids, answer):
    """A survey kept as it answered (survey.py); keep: what it was of, as a trial's."""
    with tables(db).transaction():
        db.execute(
            "INSERT INTO flow_surveys(id, dataset_id, flow, write_id, revision, images_json,"
            " tried_by, job_id, answer_json, tried_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (
                survey_id,
                dataset_id,
                keep["flow"],
                keep["write_id"],
                keep["revision"],
                encoded(list(image_ids)),
                keep["actor"],
                keep.get("job_id"),
                encoded(answer),
                now(),
            ),
        )
    return survey_id

def surveys(db, dataset_id, limit=20):
    """The surveys kept, the latest first: each as it answered, with what it was of."""
    rows = tables(db).execute(
        "SELECT * FROM flow_surveys WHERE dataset_id=? ORDER BY tried_at DESC, rowid DESC"
        " LIMIT ?",
        (dataset_id, limit),
    )
    return [
        {
            "id": r["id"],
            "flow": r["flow"],
            "write_id": r["write_id"],
            "revision": r["revision"],
            "image_ids": json.loads(r["images_json"]),
            "tried_by": r["tried_by"],
            "tried_at": r["tried_at"],
        }
        | json.loads(r["answer_json"])
        for r in rows
    ]

def sweeps(db, dataset_id, ids=None, limit=100):

    return [
        {
            "id": t["id"],
            "swept_by": t["tried_by"],
            "flow": t["flow"],
            "write_id": t["write_id"],
            "revision": t["revision"],
            "swept_at": t["tried_at"],
        }
        | t["answer"]
        | {"variants": t["variants"]}
        for t in trials(db, dataset_id, "range", ids, limit)
    ]

def add_finding(
    db, dataset_id, actor, *, run_id, image_id, section_id, step, box, text, job_id
):
    """A finding kept (routes check what it names first). Returns its id."""
    finding_id = new_id("find-")
    with tables(db).transaction():
        db.execute(
            "INSERT INTO flow_findings(id, dataset_id, found_by, job_id, run_id, image_id,"
            " section_id, step, box_json, text, found_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (
                finding_id,
                dataset_id,
                actor,
                job_id,
                run_id,
                image_id,
                section_id,
                step,
                encoded(box) if box is not None else None,
                text,
                now(),
            ),
        )
    return finding_id

def findings(db, dataset_id, ids=None, limit=200):
    """The findings, the latest first (ids: only those), each with the changes made for it."""
    tables(db)
    marks = ",".join("?" * len(ids)) if ids else ""
    rows = db.execute(
        "SELECT f.*, r.trial_id, r.variant FROM flow_findings f"
        " LEFT JOIN flow_runs r ON r.id = f.run_id WHERE f.dataset_id=?"
        + (f" AND f.id IN ({marks})" if ids else "")
        + " ORDER BY f.found_at DESC, f.rowid DESC LIMIT ?",
        (dataset_id, *(ids or ()), limit),
    )
    out = []
    for row in rows:
        changes_for = [
            r["change_id"]
            for r in db.execute(
                "SELECT change_id FROM flow_change_reasons WHERE kind='finding' AND ref=?",
                (row["id"],),
            )
        ]
        out.append(
            {
                "id": row["id"],
                "found_by": row["found_by"],
                "job_id": row["job_id"],
                "run_id": row["run_id"],
                "trial": {"id": row["trial_id"], "variant": row["variant"]}
                if row["trial_id"]
                else None,
                "image_id": row["image_id"],
                "section_id": row["section_id"],
                "step": row["step"],
                "box": json.loads(row["box_json"]) if row["box_json"] else None,
                "text": row["text"],
                "found_at": row["found_at"],
                "changes": changes_for,
            }
        )
    return out

def changes(db, dataset_id, ids=None, limit=100):
    """The changes, the latest first (ids: only those): who made them in which answer (and the
    person's line that asked it, the job's), the draft's write before, their writes, what they
    are for (reasons), what they stood on (grounds) and the run on every image that checked
    them, with its record."""
    tables(db)
    marks = ",".join("?" * len(ids)) if ids else ""
    rows = db.execute(
        "SELECT c.*, j.request_event_id, r.record_id FROM flow_changes c"
        " LEFT JOIN jobs j ON j.id = c.job_id LEFT JOIN flow_runs r ON r.id = c.run_id"
        " WHERE c.dataset_id=?"
        + (f" AND c.id IN ({marks})" if ids else "")
        + " ORDER BY c.started_at DESC, c.rowid DESC LIMIT ?",
        (dataset_id, *(ids or ()), limit),
    )
    out = []
    for row in rows:
        writes = db.execute(
            "SELECT id, written_at, reason, operation_json FROM flow_draft_writes"
            " WHERE change_id=? ORDER BY id",
            (row["id"],),
        )
        reasons = db.execute(
            "SELECT kind, ref FROM flow_change_reasons WHERE change_id=? ORDER BY rowid",
            (row["id"],),
        )
        grounds = db.execute(
            "SELECT trial_id, variant FROM flow_change_grounds WHERE change_id=?"
            " ORDER BY rowid",
            (row["id"],),
        )
        out.append(
            {
                "id": row["id"],
                "draft": row["draft"],
                "changed_by": row["changed_by"],
                "job_id": row["job_id"],
                "asked_in": row["request_event_id"],
                "from_write_id": row["from_write_id"],
                "from_revision": row["from_revision"],
                "started_at": row["started_at"],
                "writes": [
                    {
                        "id": w["id"],
                        "written_at": w["written_at"],
                        "reason": w["reason"],
                        "operation": json.loads(w["operation_json"])
                        if w["operation_json"]
                        else None,
                    }
                    for w in writes
                ],
                "reasons": [{"kind": r["kind"], "ref": r["ref"]} for r in reasons],
                "grounds": [
                    {"trial_id": g["trial_id"], "variant": g["variant"]}
                    for g in grounds
                ],
                "run_id": row["run_id"],
                "record_id": row["record_id"],
                "trial_id": row["trial_id"],
            }
        )
    return out

def resume_trials(db, dataset_id, job_id):
    """Small index to saved comparisons, never an assertion they still apply.
    Include only the worker's own complete measurements, not manual additions."""
    from .runner import dataset_images

    trials = {}
    for row in tables(db).execute(
        """WITH latest AS (
            SELECT id, write_id, at, arg, tried_by, tried_at, json_array_length(images_json) AS images,
                   images_json=? AS same_inputs
            FROM flow_trials WHERE dataset_id=? AND job_id=? AND kind='range'
            AND answer_json IS NOT NULL ORDER BY tried_at DESC LIMIT 8)
        SELECT t.*, json_extract(v.change_json, '$.value') AS value FROM latest t
        JOIN flow_trial_variants v ON v.trial_id=t.id
        JOIN flow_runs r ON r.id=v.run_id AND r.dataset_id=? AND r.job_id=?
        WHERE r.started_by=t.tried_by AND r.state='done' AND r.failed=0
        AND r.images=t.images AND t.images>0 ORDER BY t.tried_at DESC,v.number""",
        (
            encoded(dataset_images(db, dataset_id)),
            dataset_id,
            job_id,
            dataset_id,
            job_id,
        ),
    ):
        trial = trials.setdefault(
            row["id"],
            {
                "trial_id": row["id"],
                "write": row["write_id"],
                "at": row["at"],
                "arg": row["arg"],
                "images": row["images"],
                "same_inputs": bool(row["same_inputs"]),
                "tested": [],
            },
        )
        trial["tested"].append(row["value"])
    return list(trials.values())

def work_in_turn(db, dataset_id, job_id):

    tables(db)

    writes = db.one(
        "SELECT count(*) AS n FROM flow_draft_writes WHERE dataset_id=? AND job_id=?",
        (dataset_id, job_id),
    )["n"]
    runs = db.execute(
        "SELECT id, images, failed, finished_at, record_id FROM flow_runs"
        " WHERE dataset_id=? AND job_id=? AND trial_id IS NULL AND state='done'"
        " AND finished_at IS NOT NULL ORDER BY started_at",
        (dataset_id, job_id),
    )
    tried = db.one(
        "SELECT count(*) AS n FROM flow_trials WHERE dataset_id=? AND job_id=?"
        " AND answer_json IS NOT NULL",
        (dataset_id, job_id),
    )["n"]
    if not (writes or runs or tried):
        return None
    last = runs[-1] if runs else None
    return {
        "writes": writes,
        "runs": len(runs),
        "trials": tried,
        "last_run": last
        and {
            "id": last["id"],
            "images": last["images"],
            "failed": last["failed"],
            "at": last["finished_at"],
        },
        "record": last["record_id"] if last else None,
    }

def start_run(
    db,
    dataset_id,
    revision,
    write_id,
    actor,
    images,
    settings=None,
    job_id=None,
    trial=None,
    *,
    program=None,
    kinds=None,
):

    from . import run_values
    from .records import plan_ref

    values = run_values.capture(program, kinds) if program else None
    run_id = new_id("frun-")
    trial_id, variant = trial or (None, None)
    with tables(db).transaction():
        reference = plan_ref(db, dataset_id)
        if trial_id and variant:
            first = db.one(
                "SELECT r.settings_json FROM flow_trial_variants v JOIN flow_runs r ON r.id=v.run_id "
                "WHERE v.trial_id=? AND r.dataset_id=? ORDER BY v.number LIMIT 1",
                (trial_id, dataset_id),
            )
            if first:
                reference = json.loads(first["settings_json"] or "{}").get(
                    "plan_ref", reference
                )
        db.execute(
            "INSERT INTO flow_runs(id,dataset_id,revision,write_id,started_by,started_at,"
            "state,images,settings_json,job_id,trial_id,variant,value_specs_json)"
            " VALUES(?,?,?,?,?,?,'running',?,?,?,?,?,?)",
            (
                run_id,
                dataset_id,
                revision,
                write_id,
                actor,
                now(),
                images,
                encoded({**(settings or {}), "plan_ref": reference}),
                job_id,
                trial_id,
                variant,
                encoded(values) if values else None,
            ),
        )
        from . import goals

        goals.bind(db, dataset_id, actor, job_id, run_id)
    return run_id

def set_record(db, run_id, record_id):

    with tables(db).transaction():
        db.execute("UPDATE flow_runs SET record_id=? WHERE id=?", (record_id, run_id))

def put_result(db, run_id, image_id, outputs, steps, refusal, ms):
    with db.transaction():
        db.execute(
            "INSERT INTO flow_results(run_id,image_id,outputs_json,steps_json,refusal,ms)"
            " VALUES(?,?,?,?,?,?)",
            (
                run_id,
                image_id,
                encoded(outputs) if outputs is not None else None,
                encoded(steps),
                refusal,
                ms,
            ),
        )

def put_sections(db, run_id, image_id, verdicts):
    """One image's sections as section_checks.judge gives them."""
    with db.transaction():
        db.connection.executemany(
            "INSERT INTO flow_section_results(run_id,image_id,section_id,status,checks_json)"
            " VALUES(?,?,?,?,?)",
            [
                (
                    run_id,
                    image_id,
                    sid,
                    v["status"],
                    encoded({k: x for k, x in v.items() if k != "status"}),
                )
                for sid, v in verdicts.items()
            ],
        )

def sections_of(db, run_id, only_image=None):
    """{image id: {section id: {status, checks, missing?}}} of a run (none for a run made
    before the sections were checked, or of a flow whose sections say nothing to check)."""
    out = {}
    for r in db.execute(
        "SELECT image_id, section_id, status, checks_json FROM flow_section_results"
        " WHERE run_id=?"
        + (" AND image_id=?" if only_image else "")
        + " ORDER BY rowid",
        (run_id, only_image) if only_image else (run_id,),
    ):
        out.setdefault(r["image_id"], {})[r["section_id"]] = {
            "status": r["status"]
        } | json.loads(r["checks_json"])
    return out

def end_run(db, run_id, state, failed, ms, warnings):
    with db.transaction():
        db.execute(
            "UPDATE flow_runs SET state=?, failed=?, ms=?, warnings_json=?, finished_at=?"
            " WHERE id=?",
            (state, failed, ms, encoded(warnings), now(), run_id),
        )

def public_run(db, row, with_results=True):
    out = {
        "id": row["id"],
        "revision": row["revision"],
        "write_id": row["write_id"],
        "started_by": row["started_by"],
        "started_at": row["started_at"],
        "finished_at": row["finished_at"],
        "state": row["state"],
        "images": row["images"],
        "failed": row["failed"],
        "ms": row["ms"],
        "warnings": json.loads(row["warnings_json"]) if row["warnings_json"] else [],
        "settings": json.loads(row["settings_json"]) if row["settings_json"] else {},
        "job_id": row["job_id"],
        "record_id": row["record_id"],
        "trial": {"id": row["trial_id"], "variant": row["variant"]}
        if row["trial_id"]
        else None,
    }
    if with_results:
        from . import goals

        if evidence := goals.assessed(db, row):
            out["goal"] = evidence
        judged = sections_of(db, row["id"])
        out["results"] = [
            {
                "image_id": r["image_id"],
                "outputs": json.loads(r["outputs_json"]) if r["outputs_json"] else None,
                "steps": json.loads(r["steps_json"]),
                "refusal": r["refusal"],
                "ms": r["ms"],
            }
            | ({"sections": judged[r["image_id"]]} if r["image_id"] in judged else {})
            for r in db.execute(
                "SELECT * FROM flow_results WHERE run_id=? ORDER BY rowid", (row["id"],)
            )
        ]
        if judged:

            written = write_row(db, row["dataset_id"], row["write_id"])
            flow = json.loads(written["flow_json"]) if written else {}
            out["sections"] = section_checks.summary(flow, judged)
    return out

PICTURE_EXTENSIONS = ("png", "npy")

def _picture(value):
    if not isinstance(value, dict) or not value.get("sha256"):
        return None
    if value.get("ext") not in PICTURE_EXTENSIONS:
        return None
    return {"sha256": value["sha256"], "ext": value["ext"], "shape": value.get("shape")}

def picture_outputs(db, run_id):

    from . import comparison, history, records, run_values, visuals

    run = db.one(
        "SELECT dataset_id,write_id,revision,record_id,settings_json,value_specs_json FROM flow_runs WHERE id=?",
        (run_id,),
    )
    if run is None:
        return {}
    program = (
        None
        if run["value_specs_json"]
        else history._flow_at(db, run["dataset_id"], run["write_id"], run["revision"])
    )
    specs = run_values.resolve(run, program).outputs
    plan = records.plan_for_run(db, run) or {}
    definitions = plan.get("label_definitions") or []
    out = {}
    for row in db.execute(
        "SELECT image_id, outputs_json FROM flow_results WHERE run_id=?", (run_id,)
    ):
        outputs = json.loads(row["outputs_json"]) if row["outputs_json"] else {}
        found = []
        comparison.geometry(db, row["image_id"], outputs, definitions)
        for name, value in outputs.items():
            if isinstance(value, dict) and isinstance(value.get("items"), list):
                items = [_picture(item) for item in value["items"]]
                if items and all(items):
                    found.append({"name": name, "pictures": items, "list": True})
                continue
            if not isinstance(value, dict) or not value.get("sha256"):
                continue

            if (
                "marks" not in value
                and value.get("ext") == "json"
                and "value" in value
                and not isinstance(value["value"], list)
            ):
                continue
            spec = specs.get(name) or {}
            tiny = visuals.thumbnail(db, value, spec)
            if tiny and "preview" in tiny:
                found.append(
                    {
                        "name": name,
                        "pictures": [],
                        "list": False,
                        "preview": tiny["preview"],
                    }
                )
            elif tiny and "marks" in tiny:

                if value.get("notes") or len(value["marks"]) < min(
                    value["objects"], 300
                ):
                    continue
                geometry = visuals.mark_preview(name, tiny, definitions)
                if geometry and (frame := (spec.get("attrs") or {}).get("frame")):
                    geometry["frame"] = frame
                if geometry:
                    found.append(
                        {
                            "name": name,
                            "pictures": [],
                            "list": False,
                            "preview": geometry,
                        }
                    )
            elif picture := _picture(value):
                if len(picture.get("shape") or []) < 2:
                    continue
                item = {"name": name, "pictures": [picture], "list": False}
                if tiny and tiny.get("mask"):
                    item["binary_thumbnail"] = True
                if tiny and tiny.get("color_space"):
                    item["color_space"] = tiny["color_space"]
                if tiny and tiny.get("signed"):
                    item.update(signed=True, min=tiny.get("min"), max=tiny.get("max"))
                if frame := (spec.get("attrs") or {}).get("frame"):
                    item["frame"] = frame
                found.append(item)
        out[row["image_id"]] = found

    lists = {item["name"] for group in out.values() for item in group if item["list"]}
    for group in out.values():
        for item in group:
            if item["name"] in lists and item.get("preview", {}).get("count") == 0:
                item.pop("preview")
                item["list"] = True
    return out

def has_flow_run(db, dataset_id, run_id):
    """Whether run_id is a run of the dataset's flow (its own or a trial variant's)."""
    return (
        tables(db).one(
            "SELECT 1 FROM flow_runs WHERE id=? AND dataset_id=?", (run_id, dataset_id)
        )
        is not None
    )

def run_of(db, dataset_id, run_id):
    row = tables(db).one(
        "SELECT * FROM flow_runs WHERE id=? AND dataset_id=?", (run_id, dataset_id)
    )
    if row is None:
        raise not_found("Flow run")
    return public_run(db, row)

def runs_of(db, dataset_id, limit=20):
    rows = tables(db).execute(
        "SELECT * FROM flow_runs WHERE dataset_id=? AND trial_id IS NULL"
        " ORDER BY started_at DESC LIMIT ?",
        (dataset_id, limit),
    )
    return [public_run(db, r, with_results=False) for r in rows]

def notices(flow, judged):
    """Process checks are evidence about a method, separate from the product verdict."""
    names = {
        str(s["id"]): s.get("name") or s["id"]
        for s in flow.get("sections", [])
        if "id" in s
    }
    out = []
    for image_id, items in judged.items():
        for sid, verdict in items.items():
            status = verdict["status"]
            if status not in section_checks.FAILING:
                continue
            out.append(
                {
                    "image_id": image_id,
                    "section": sid,
                    "name": names.get(sid, sid),
                    "status": status,
                    "checks": [
                        c
                        for c in verdict.get("checks", [])
                        if c.get("holds") is not True
                    ],
                    "missing": verdict.get("missing", []),
                }
            )
    return out

def _tile_outputs(value):
    if not value:
        return None

    def short(out):
        kept = {k: out[k] for k in ("shape", "len", "mask") if k in out}
        if "value" in out:
            v = out["value"]
            if isinstance(v, list) and len(v) > 16:
                kept["len"] = len(v)
            elif not isinstance(v, dict):
                kept["value"] = v
        return kept

    return {name: short(out) for name, out in json.loads(value).items()}

def run_report(db, dataset_id, run_id):
    """The summary, warnings and compact filmstrip labels. Successful steps
    and their potentially large arrays are read on demand through a look."""
    row = tables(db).one(
        "SELECT * FROM flow_runs WHERE dataset_id=? AND id=?", (dataset_id, run_id)
    )
    if row is None:
        raise not_found("Flow run")
    from . import operations

    summary = public_run(db, row, with_results=False)
    summary["availability"] = operations.facts(db, row).describe()
    judged = sections_of(db, run_id)
    if judged:
        written = write_row(db, dataset_id, row["write_id"])
        if written is None and row["revision"]:
            written = version_row(db, dataset_id, row["revision"])
        flow = json.loads(written["flow_json"]) if written else {}
        summary["sections"] = section_checks.summary(flow, judged)
        summary["notices"] = notices(flow, judged)
    summary["results"] = [
        {
            "image_id": r["image_id"],
            "ms": r["ms"],
            "refusal": r["refusal"],
            "steps": json.loads(r["steps_json"]) if r["refusal"] else [],
            "outputs": _tile_outputs(r["outputs_json"]),
        }
        for r in db.execute(
            """SELECT image_id,ms,refusal,CASE WHEN refusal IS NOT NULL THEN steps_json END AS steps_json,
           outputs_json FROM flow_results WHERE run_id=? ORDER BY rowid""",
            (run_id,),
        )
    ]
    return summary

def images_of_run(db, run_id):
    return {
        r["image_id"]
        for r in db.execute(
            "SELECT image_id FROM flow_results WHERE run_id=?", (run_id,)
        )
    }

def comparable_run(db, row, ids, earlier=None):
    """A prior ordinary run of a different flow on precisely these images."""
    if not ids or len(ids) != row["images"]:
        return None
    if earlier is None:
        earlier = db.execute(
            """SELECT id,images,failed,state,write_id,revision FROM flow_runs
            WHERE dataset_id=? AND trial_id IS NULL AND images=? AND
              (started_at<? OR (started_at=? AND rowid<(SELECT rowid FROM flow_runs WHERE id=?)))
            ORDER BY started_at DESC,rowid DESC""",
            (
                row["dataset_id"],
                row["images"],
                row["started_at"],
                row["started_at"],
                row["id"],
            ),
        )
    for candidate in earlier:
        if (
            candidate["state"] != "done"
            or candidate["failed"] >= candidate["images"]
            or candidate["images"] != len(ids)
        ):
            continue
        if candidate["write_id"] is not None and row["write_id"] is not None:
            if candidate["write_id"] == row["write_id"]:
                continue
        elif candidate["revision"] == row["revision"]:
            continue
        if images_of_run(db, candidate["id"]) == ids:
            return candidate["id"]
    return None

def _card_run(db, dataset_id, row, earlier, drafts, active, version):
    """Never label a subset or another draft's outputs as the current complete flow."""
    from agent_app.datasets import image_ids

    result = {
        key: row[key]
        for key in (
            "id",
            "images",
            "failed",
            "state",
            "finished_at",
            "write_id",
            "revision",
        )
    }
    current = _opening_draft(db, dataset_id, drafts, active, version)
    if (
        active
        and row["revision"] is None
        and any(
            d["draft"]
            and row["write_id"] == d["write_id"]
            and d["from_revision"] == active
            for d in drafts
        )
    ):
        result["edit_of_active"] = True
    result["current"] = bool(
        current
        and row["write_id"] == current["write_id"]
        or not current
        and version
        and (
            row["revision"] == version["revision"]
            or row["write_id"]
            and row["write_id"] == version["write_id"]
        )
    )
    if row["state"] != "done":
        return result

    ids = images_of_run(db, row["id"])
    result["complete_set"] = bool(ids) and ids == set(image_ids(db, dataset_id))
    item = db.one(
        "SELECT outputs_json FROM flow_results WHERE run_id=? AND outputs_json IS NOT NULL AND refusal IS NULL LIMIT 1",
        (row["id"],),
    )
    result["outputs"] = list(json.loads(item["outputs_json"]) or {}) if item else []
    result["previous"] = comparable_run(db, row, ids, earlier)
    return result

def library_facts(db):
    """Flow cards with run coverage, saved outputs and one directly comparable result."""
    tables(db)
    facts = {}
    for row in db.execute(
        "SELECT dataset_id, MAX(revision) AS latest FROM flow_versions GROUP BY dataset_id"
    ):
        facts[row["dataset_id"]] = {"latest": row["latest"]}
    for row in db.execute(
        "SELECT dataset_id, draft, write_id, from_revision FROM flow_drafts ORDER BY created_at"
    ):
        facts.setdefault(row["dataset_id"], {}).setdefault("drafts", []).append(row)
    for row in db.execute(
        "SELECT dataset_id,id,images,failed,state,finished_at,write_id,revision FROM flow_runs"
        " WHERE trial_id IS NULL ORDER BY started_at DESC,rowid DESC"
    ):
        facts.setdefault(row["dataset_id"], {}).setdefault("runs", []).append(row)
    out = {}
    for dataset_id, data in facts.items():
        active = in_use(db, dataset_id)
        rev = active or data.get("latest")
        version = version_row(db, dataset_id, rev) if rev else None
        drafts = data.get("drafts", [])
        runs = data.get("runs", [])
        out[dataset_id] = {
            "in_use": active,
            "latest": data.get("latest"),
            "drafts": len(drafts),
            "last_run": _card_run(
                db, dataset_id, runs[0], runs[1:], drafts, active, version
            )
            if runs
            else None,
        }
    return out
