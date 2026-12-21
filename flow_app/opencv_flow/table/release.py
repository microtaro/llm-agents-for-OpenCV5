"""Bind the running app to one verified set of tables for its lifetime."""

import hashlib
import json
import os
import re
import sqlite3
import sys
from contextlib import closing
from dataclasses import dataclass
from importlib.metadata import version
from pathlib import Path

import cv2
import numpy as np

class EnvironmentChanged(ValueError):
    """Only environment drift may trigger the automatic rebuild."""

@dataclass(frozen=True)
class Tables:
    identity: str
    commit: str
    catalog: Path
    semantic: Path

def runtime(tables):
    """The pair this process uses, even if a later build selected new tables."""
    return {
        "table_release": tables.identity,
        "opencv_commit": tables.commit,
        "opencv": cv2.__version__,
        "opencv_wheel": version("opencv-python-headless"),
        "numpy": np.__version__,
        "python": sys.version.split()[0],
    }

_API_FORMS = (
    "SELECT python_name,id,does,free_args,json_extract(execution,'$.explicit_only'), json_extract(execution,'$.required_models') "
    "FROM call WHERE kind='opencv' AND execution IS NOT NULL"
)

def api_index(tables, translations=None):
    """Index the active catalog, including names without an executable form."""
    words = translations or {}
    entries = {}
    with closing(
        sqlite3.connect(tables.catalog.as_uri() + "?mode=ro&immutable=1", uri=True)
    ) as db:
        for name, group, brief in db.execute(
            """SELECT b.name,f.api_title,b.brief FROM binding b
               LEFT JOIN function_catalog f ON f.name=b.name ORDER BY b.name COLLATE NOCASE"""
        ):
            entries[name] = {"name": name, "group": group, "brief": brief, "forms": []}
    with closing(
        sqlite3.connect(tables.semantic.as_uri() + "?mode=ro&immutable=1", uri=True)
    ) as db:
        for name, key, does, args, explicit, models in db.execute(
            _API_FORMS + " ORDER BY id"
        ):
            if name in entries:

                required = [
                    {
                        "name": v["name"],
                        "meaning": words.get(v.get("meaning"), v.get("meaning") or ""),
                    }
                    for v in json.loads(args or "[]") or []
                    if not v.get("optional")
                ]
                entries[name]["forms"].append(
                    {
                        "id": key,
                        "does": words.get(does, does),
                        "explicit_only": bool(explicit),
                        "required": required,
                        "models": json.loads(models) if models else [],
                    }
                )

        if db.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='api_pending'"
        ).fetchone():
            for name, reason, detail in db.execute(
                "SELECT name,reason,detail FROM api_pending"
            ):
                if name in entries and not entries[name]["forms"]:
                    entries[name].update(
                        reason=words.get(reason, reason),
                        detail=words.get(detail, detail),
                    )
    return {"table_release": tables.identity, "items": list(entries.values())}

def describe(tables):
    uri = tables.semantic.as_uri() + "?mode=ro&immutable=1"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        total, ok = db.execute(
            "SELECT count(*),sum(passed) FROM check_result"
        ).fetchone()
        calls = db.execute("SELECT count(*) FROM call").fetchone()[0]
        types = db.execute("SELECT count(*) FROM info").fetchone()[0]
        db.execute(
            "ATTACH DATABASE ? AS catalog",
            (tables.catalog.as_uri() + "?mode=ro&immutable=1",),
        )

        total_names, available = db.execute(
            f"""SELECT count(*), count(active.python_name)
               FROM catalog.binding b LEFT JOIN (
                  SELECT DISTINCT python_name FROM ({_API_FORMS})
               ) active ON active.python_name=b.name"""
        ).fetchone()
    return runtime(tables) | {
        "calls": calls,
        "kinds": types,
        "apis": {
            "total": total_names,
            "available": available,
            "missing": total_names - available,
        },
        "checks": total,
        "passed": ok,
        "verification": _verification(tables),
    }

def _verification(tables):
    """Expose only aggregate evidence for this release. Baselines and older
    releases may have no such report. Never return paths, saved IDs or logs."""
    if tables.identity == "baseline":
        return None
    try:
        report = json.loads((tables.catalog.parents[1] / "report.json").read_text())
        if (
            report["release"] != tables.identity
            or report["upstream"]["target"] != tables.commit
            or report["status"] != "passed"
        ):
            return None
        samples = report["samples"]
        saved = report["saved"]
        programs = None
        if saved["status"] == "passed":
            outcomes = saved["outcomes"]
            counts = {
                "compatible": outcomes.get("compatible", 0),
                "previously_invalid": outcomes.get("previously_invalid", 0),
                "newly_valid": outcomes.get("newly_valid", 0),
            }
            if saved["regressions"] or saved["programs"] != sum(counts.values()):
                return None
            programs = {"total": saved["programs"], **counts}
        return {
            "checked_at": report["checked_at"],
            "programs": programs,
            "samples": {
                language: {
                    "connected": samples[language]["connected"],
                    "total": samples[language]["connections"],
                }
                for language in ("python", "cpp")
            },
        }
    except (OSError, ValueError, KeyError, AttributeError, TypeError):
        return None

def _hash(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def select(baseline):
    hashes = {'catalog/opencv-5.1.0.sqlite3': '263c2ddc2525a914c0347d5ef6eeea1bd6fd77b9d2a145c3188b248a4a8e894a', 'semantic/semantic.sqlite3': '87009f48acf15b538feaa7862eb0833b98a35719d781e99da678b2db90f8e25b', 'catalog/sources.json': 'd3946e46fb05ae714b1a9595230e640a49e3bafe5bd5d6815912c88b58a1ab92'}
    for name, expected in hashes.items():
        if _hash(baseline / name) != expected:
            raise ValueError(f"OpenCV table does not match this build: {name}")
    root = baseline
    identity = "bundled-" + hashes["semantic/semantic.sqlite3"][:16]
    info = json.loads((root / "catalog/sources.json").read_text())
    if (np.__version__, sys.version.split()[0]) != ("2.5.5", "3.15.1"):
        raise EnvironmentChanged("Use the Python and NumPy versions pinned in this folder.")
    if (info["opencv"], info["wheel"]) != (
        cv2.__version__,
        version("opencv-python-headless"),
    ):
        raise EnvironmentChanged(
            "OpenCV version mismatch. Run the start script in this folder."
        )
    return Tables(
        identity,
        info["commit"],
        root / f"catalog/opencv-{info['opencv']}.sqlite3",
        root / "semantic/semantic.sqlite3",
    )
