"""The app's SQLite database and file store (step 1 design 3-4, steps 2-4 design 3)."""

import json
import logging
import os
import shutil
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

from .config import APP
from .files import KINDS, Files, files_root

VERSION = 7

SCHEMA = """
CREATE TABLE images(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
  byte_size INTEGER NOT NULL, format TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT 'real' CHECK(origin IN ('real','generated')),
  origin_json TEXT, created_at TEXT NOT NULL);
CREATE TABLE image_sources(image_id TEXT NOT NULL REFERENCES images(id), path TEXT NOT NULL,
  PRIMARY KEY(image_id, path));
CREATE TABLE datasets(id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE, name TEXT NOT NULL,
  purpose TEXT NOT NULL, created_at TEXT NOT NULL, decision_id TEXT);
CREATE TABLE dataset_numbers(last INTEGER NOT NULL);
CREATE TABLE dataset_images(
  dataset_id TEXT NOT NULL REFERENCES datasets(id), image_id TEXT NOT NULL REFERENCES images(id),
  position INTEGER NOT NULL, added_at TEXT NOT NULL, source_path TEXT, decision_id TEXT,
  PRIMARY KEY(dataset_id, image_id));
CREATE TABLE instructions(
  dataset_id TEXT NOT NULL REFERENCES datasets(id), revision INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT NOT NULL, payload_json TEXT NOT NULL,
  requirement_key TEXT NOT NULL, decision_id TEXT, draft_write_id INTEGER, from_kind TEXT,
  from_dataset_id TEXT, from_revision INTEGER, PRIMARY KEY(dataset_id, revision));
CREATE TABLE annotation_sets(id TEXT PRIMARY KEY, image_id TEXT NOT NULL REFERENCES images(id),
  revision INTEGER NOT NULL DEFAULT 0, numbers_json TEXT NOT NULL DEFAULT '{}');
CREATE TABLE annotations(id TEXT PRIMARY KEY, set_id TEXT NOT NULL REFERENCES annotation_sets(id),
  label TEXT NOT NULL, kind TEXT NOT NULL, geometry_json TEXT NOT NULL, mask_sha256 TEXT,
  parent_id TEXT, attributes_json TEXT NOT NULL DEFAULT '{}', number INTEGER);
CREATE TABLE set_revisions(set_id TEXT NOT NULL REFERENCES annotation_sets(id),
  revision INTEGER NOT NULL, snapshot_json TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY(set_id, revision));
CREATE TABLE batch_requests(set_id TEXT NOT NULL REFERENCES annotation_sets(id),
  request_id TEXT NOT NULL, body_sha256 TEXT NOT NULL, response_json TEXT NOT NULL,
  PRIMARY KEY(set_id, request_id));
CREATE TABLE views(id TEXT PRIMARY KEY, image_id TEXT NOT NULL REFERENCES images(id),
  set_id TEXT, revision INTEGER, request_json TEXT NOT NULL, frame_json TEXT NOT NULL,
  run_id TEXT, result_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE runs(id TEXT PRIMARY KEY, dataset_id TEXT NOT NULL REFERENCES datasets(id),
  status TEXT NOT NULL, instruction_revision INTEGER NOT NULL, requirement_key TEXT NOT NULL,
  requested_json TEXT NOT NULL, worker_prompt TEXT NOT NULL, worker_prompt_sha256 TEXT NOT NULL,
  settings_json TEXT NOT NULL, request_json TEXT NOT NULL, budget_per_image_usd TEXT,
  started_at TEXT NOT NULL, ended_at TEXT, elapsed_ms REAL, error TEXT, error_code TEXT,
  number INTEGER, decision_id TEXT, stop_decision_id TEXT, recipe_id TEXT);
CREATE TABLE results(id TEXT PRIMARY KEY, run_id TEXT REFERENCES runs(id),
  fix_id TEXT REFERENCES fixes(id), image_id TEXT NOT NULL REFERENCES images(id),
  set_id TEXT NOT NULL UNIQUE REFERENCES annotation_sets(id), position INTEGER NOT NULL,
  status TEXT NOT NULL, message TEXT, started_at TEXT, elapsed_ms REAL, usage_json TEXT,
  cost_json TEXT, final_view_id TEXT, import_id TEXT REFERENCES imports(id),
  copy_id TEXT REFERENCES copies(id),
  UNIQUE(run_id, image_id),
  CHECK((run_id IS NOT NULL) + (fix_id IS NOT NULL) + (import_id IS NOT NULL)
    + (copy_id IS NOT NULL) = 1));
CREATE TABLE imports(id TEXT PRIMARY KEY, dataset_id TEXT NOT NULL REFERENCES datasets(id),
  number INTEGER NOT NULL, instruction_revision INTEGER NOT NULL, requirement_key TEXT NOT NULL,
  source_json TEXT NOT NULL, imported_by TEXT NOT NULL, imported_at TEXT NOT NULL);
CREATE TABLE copies(id TEXT PRIMARY KEY, dataset_id TEXT NOT NULL REFERENCES datasets(id),
  number INTEGER NOT NULL, instruction_revision INTEGER NOT NULL, requirement_key TEXT NOT NULL,
  decision_id TEXT, reason TEXT NOT NULL CHECK(reason IN ('label','carry')),
  content_json TEXT NOT NULL, copied_by TEXT NOT NULL, copied_at TEXT NOT NULL);
CREATE TABLE copy_results(result_id TEXT PRIMARY KEY REFERENCES results(id),
  from_result_id TEXT REFERENCES results(id),
  from_by TEXT NOT NULL CHECK(from_by IN ('ai','human','import')), from_criteria TEXT NOT NULL);
CREATE TABLE run_logs(seq INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES runs(id), result_id TEXT, at TEXT NOT NULL,
  kind TEXT NOT NULL, payload_json TEXT NOT NULL);
CREATE TABLE app_settings(key TEXT PRIMARY KEY, value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL);
CREATE TABLE drafts(dataset_id TEXT NOT NULL REFERENCES datasets(id),
  kind TEXT NOT NULL CHECK(kind IN ('instruction','fix')),
  image_id TEXT NOT NULL DEFAULT '', requirement_key TEXT, payload_json TEXT NOT NULL,
  written_by TEXT NOT NULL, updated_at TEXT NOT NULL, created_at TEXT, write_id INTEGER,
  from_kind TEXT, from_dataset_id TEXT, from_revision INTEGER,
  PRIMARY KEY(dataset_id, kind, image_id));
CREATE INDEX annotations_set ON annotations(set_id);
CREATE INDEX results_image ON results(image_id);
CREATE INDEX runs_dataset ON runs(dataset_id, started_at);
CREATE INDEX run_logs_run ON run_logs(run_id, seq);
CREATE TABLE progress_events(id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset_id TEXT NOT NULL REFERENCES datasets(id), kind TEXT NOT NULL, text TEXT NOT NULL,
  look TEXT, by_actor TEXT NOT NULL, created_at TEXT NOT NULL, model TEXT, elapsed_ms REAL,
  cost_json TEXT, tools_json TEXT, changes_json TEXT, plan_json TEXT, session_id TEXT,
  prompt_sha TEXT, pick TEXT, chat_id TEXT);
CREATE TABLE label_colors(dataset_id TEXT NOT NULL REFERENCES datasets(id), label TEXT NOT NULL,
  color TEXT NOT NULL, PRIMARY KEY(dataset_id, label));
CREATE TABLE proposals(id TEXT PRIMARY KEY, dataset_id TEXT REFERENCES datasets(id),
  bot TEXT NOT NULL, tool TEXT NOT NULL, args_json TEXT NOT NULL, title TEXT NOT NULL,
  reason TEXT NOT NULL, made_by TEXT NOT NULL, state TEXT NOT NULL, created_at TEXT NOT NULL,
  decided_at TEXT, decided_by TEXT, outcome_json TEXT, agent TEXT, premise_json TEXT,
  preview_json TEXT, changed_json TEXT, from_event_id TEXT, seen_at TEXT, step TEXT,
  chat_id INTEGER);
CREATE TABLE notes(id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset_id TEXT NOT NULL REFERENCES datasets(id), agent TEXT, text TEXT NOT NULL,
  created_at TEXT NOT NULL);
CREATE TABLE jobs(id TEXT PRIMARY KEY, dataset_id TEXT REFERENCES datasets(id), agent TEXT,
  kind TEXT NOT NULL, state TEXT NOT NULL, title TEXT NOT NULL, request_event_id INTEGER,
  run_id TEXT, wait_reason TEXT, error TEXT, created_at TEXT NOT NULL, started_at TEXT,
  ended_at TEXT, chat_id INTEGER, bound_dataset_id TEXT, said_json TEXT);
CREATE TABLE agent_events(id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset_id TEXT REFERENCES datasets(id), agent TEXT NOT NULL, kind TEXT NOT NULL,
  text TEXT NOT NULL, by_actor TEXT NOT NULL, created_at TEXT NOT NULL, model TEXT,
  elapsed_ms REAL, cost_json TEXT, tools_json TEXT, session_id TEXT, prompt_sha TEXT,
  job_id TEXT, data_json TEXT, closed_at TEXT, chat_id INTEGER);
CREATE TABLE agent_chats(id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset_id TEXT REFERENCES datasets(id), agent TEXT NOT NULL, created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL, deleted_at TEXT, deleted_by TEXT);
CREATE TABLE decisions(id TEXT PRIMARY KEY, dataset_id TEXT REFERENCES datasets(id),
  kind TEXT NOT NULL CHECK(kind IN
    ('run','stop','use','dataset','images','label','confirm','carry')),
  content_json TEXT NOT NULL, decided_by TEXT NOT NULL, requested_by TEXT NOT NULL,
  proposal_id TEXT UNIQUE REFERENCES proposals(id), outcome_json TEXT, decided_at TEXT NOT NULL);
CREATE TABLE fixes(id TEXT PRIMARY KEY, dataset_id TEXT NOT NULL REFERENCES datasets(id),
  image_id TEXT NOT NULL REFERENCES images(id), from_result_id TEXT REFERENCES results(id),
  requirement_key TEXT NOT NULL, instruction_revision INTEGER NOT NULL, fixed_by TEXT NOT NULL,
  fixed_at TEXT NOT NULL, number INTEGER NOT NULL);
CREATE TABLE uses(id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset_id TEXT NOT NULL REFERENCES datasets(id), image_id TEXT NOT NULL REFERENCES images(id),
  kind TEXT NOT NULL CHECK(kind IN ('pick','rule','out','in','fix')),
  result_id TEXT REFERENCES results(id), decision_id TEXT REFERENCES decisions(id),
  fix_id TEXT REFERENCES fixes(id));
CREATE INDEX uses_image ON uses(dataset_id, image_id, id);
CREATE TABLE draft_writes(id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset_id TEXT NOT NULL REFERENCES datasets(id), payload_json TEXT NOT NULL,
  written_by TEXT NOT NULL, job_id TEXT, written_at TEXT NOT NULL, from_event_id INTEGER,
  from_kind TEXT, from_dataset_id TEXT, from_revision INTEGER);
CREATE TABLE training_snapshots(dataset_id TEXT NOT NULL REFERENCES datasets(id),
  number INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL,
  items_json TEXT NOT NULL, note TEXT, PRIMARY KEY(dataset_id, number));
CREATE TABLE recipes(id TEXT PRIMARY KEY, dataset_id TEXT NOT NULL REFERENCES datasets(id),
  instruction_revision INTEGER NOT NULL, model TEXT NOT NULL, effort TEXT NOT NULL,
  shared_revision INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE(dataset_id, instruction_revision, model, effort, shared_revision));
CREATE TABLE dataset_sources(dataset_id TEXT NOT NULL REFERENCES datasets(id),
  from_dataset_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('copy','images')),
  made_by TEXT NOT NULL, made_at TEXT NOT NULL);
CREATE TABLE dataset_image_removals(dataset_id TEXT NOT NULL REFERENCES datasets(id),
  image_id TEXT NOT NULL REFERENCES images(id), removed_by TEXT NOT NULL,
  removed_at TEXT NOT NULL, decision_id TEXT);
CREATE TABLE shared_notes(revision INTEGER PRIMARY KEY, text TEXT NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT NOT NULL);
CREATE TABLE labels(id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, created_by TEXT NOT NULL);
CREATE TABLE label_aliases(alias_key TEXT PRIMARY KEY, alias TEXT NOT NULL,
  label_id TEXT NOT NULL REFERENCES labels(id), created_at TEXT NOT NULL,
  created_by TEXT NOT NULL);
CREATE TABLE confirmations(id TEXT PRIMARY KEY, dataset_id TEXT NOT NULL REFERENCES datasets(id),
  image_id TEXT NOT NULL REFERENCES images(id), result_id TEXT NOT NULL REFERENCES results(id),
  revision INTEGER NOT NULL, decision_id TEXT, confirmed_by TEXT NOT NULL,
  confirmed_at TEXT NOT NULL);
CREATE TABLE sheets(key TEXT PRIMARY KEY, sha256 TEXT NOT NULL, tiles_json TEXT NOT NULL,
  created_at TEXT NOT NULL);
"""

RESULT_RECORDS = """CREATE VIEW result_records AS SELECT r.*,
  coalesce(r.run_id, r.fix_id, r.import_id, r.copy_id) AS record_id,
  coalesce(u.number, f.number, m.number, c.number) AS record_number,
  coalesce(u.dataset_id, f.dataset_id, m.dataset_id, c.dataset_id) AS dataset_id,
  coalesce(u.started_at, f.fixed_at, m.imported_at, c.copied_at) AS record_at,
  u.settings_json AS settings_json,
  coalesce(u.instruction_revision, f.instruction_revision, m.instruction_revision,
  c.instruction_revision) AS instruction_revision,
  coalesce(u.requirement_key, f.requirement_key, m.requirement_key, c.requirement_key)
  AS requirement_key,
  CASE WHEN r.fix_id IS NOT NULL THEN 'fix' WHEN r.import_id IS NOT NULL THEN 'import'
  WHEN r.copy_id IS NOT NULL THEN (CASE c.reason WHEN 'label' THEN 'relabel' ELSE 'carry' END)
  ELSE 'run' END AS record_kind,
  CASE WHEN r.fix_id IS NOT NULL THEN 'human' WHEN r.import_id IS NOT NULL THEN 'import'
  WHEN r.copy_id IS NOT NULL THEN cr.from_by ELSE 'ai' END AS result_by,
  cr.from_criteria AS copied_criteria,
  coalesce(f.from_result_id, cr.from_result_id) AS fixed_from
  FROM results r LEFT JOIN runs u ON u.id=r.run_id LEFT JOIN fixes f ON f.id=r.fix_id
  LEFT JOIN imports m ON m.id=r.import_id LEFT JOIN copies c ON c.id=r.copy_id
  LEFT JOIN copy_results cr ON cr.result_id=r.id"""

log = logging.getLogger("agent_app")

def now():
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")

def new_id(prefix=""):
    return prefix + str(uuid.uuid4())

def encoded(value):
    """Canonical JSON: sorted keys, no NaN."""
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False)

def default_path():
    return Path(os.environ.get("AGENT_APP_DB") or APP / "agent.db")

class Database:
    """One connection used by one thread at a time (routes run on worker threads)."""

    def __init__(self, path=None):
        path = Path(path or default_path())
        if not path.is_absolute():
            raise ValueError("AGENT_APP_DB must be an absolute path")
        created = not path.exists()
        self.path = path

        self.created = created
        self.files = Files(files_root(path))
        self.lock = threading.RLock()
        self.connection = sqlite3.connect(
            path, check_same_thread=False, isolation_level=None
        )
        self.connection.row_factory = sqlite3.Row
        self.connection.execute("PRAGMA foreign_keys=ON")
        self.connection.execute("PRAGMA journal_mode=WAL")
        version = self.connection.execute("PRAGMA user_version").fetchone()[0]
        if version == 0:
            self.connection.executescript(SCHEMA + f"PRAGMA user_version={VERSION};")
            self.connection.execute("INSERT INTO dataset_numbers(last) VALUES(0)")

            if created:
                log.info("Created a new database at %s", path)
        elif version != VERSION:
            raise RuntimeError(f"Database version {version} is not {VERSION}")

        self.connection.executescript("""
            CREATE TABLE IF NOT EXISTS dataset_tasks(
              id TEXT PRIMARY KEY REFERENCES datasets(id) ON DELETE CASCADE,
              dataset_id TEXT NOT NULL REFERENCES datasets(id), CHECK(id<>dataset_id));
            CREATE INDEX IF NOT EXISTS tasks_by_dataset ON dataset_tasks(dataset_id);
            CREATE VIEW IF NOT EXISTS task_workspaces AS
              SELECT w.id, d.id AS collection_id, d.number, d.name, w.purpose,
                     w.created_at, w.decision_id
              FROM datasets w LEFT JOIN dataset_tasks t ON t.id=w.id
              JOIN datasets d ON d.id=coalesce(t.dataset_id,w.id);
            CREATE VIEW IF NOT EXISTS task_images AS
              SELECT w.id AS dataset_id, i.image_id, i.position, i.added_at,
                     i.source_path, i.decision_id
              FROM task_workspaces w JOIN dataset_images i ON i.dataset_id=w.collection_id;
        """)
        self.connection.execute("DROP VIEW IF EXISTS result_records")
        self.connection.execute(RESULT_RECORDS)

    def storage(self):

        database = sum(
            p.stat().st_size
            for p in (self.path, Path(f"{self.path}-wal"), Path(f"{self.path}-shm"))
            if p.exists()
        )
        room = shutil.disk_usage(
            self.files.root if self.files.root.exists() else self.path.parent
        )
        return {
            "database": {"path": str(self.path), "bytes": database},
            "files": {
                "path": str(self.files.root),
                **{
                    kind: dict(zip(("count", "bytes"), self.files.usage(kind)))
                    for kind in KINDS
                },
            },
            "disk": {"free": room.free, "total": room.total},
        }

    def execute(self, sql, parameters=()):
        with self.lock:
            return self.connection.execute(sql, parameters).fetchall()

    def columns(self, table):
        """The names of a table's columns."""
        return {r["name"] for r in self.execute(f"PRAGMA table_info({table})")}

    def one(self, sql, parameters=()):
        rows = self.execute(sql, parameters)
        return rows[0] if rows else None

    @contextmanager
    def transaction(self):
        """Everything inside commits together; nested use joins the outer one."""
        with self.lock:
            if self.connection.in_transaction:
                yield
                return
            self.connection.execute("BEGIN IMMEDIATE")
            try:
                yield
                self.connection.execute("COMMIT")
            except BaseException:
                self.connection.execute("ROLLBACK")
                raise

    def close(self):
        with self.lock:
            self.connection.close()
