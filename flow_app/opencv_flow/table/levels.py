import os
import sqlite3
import threading
import time
from functools import lru_cache

from agent_app.config import APP
from agent_app.errors import ApiError, invalid

from .table import TABLES

VARIANTS = {
    "case1": {"sql", "plan", "run", "look"},
    "case3": {"sql", "plan", "run", "look"},
    "case4": {"read", "find", "plan", "run", "look"},
    "case5": {"read", "find", "sql", "plan", "run", "look"},
    "all": {"read", "find", "sql", "plan", "run", "look"},
}

VARIANT_FILE = APP / "data/tool_variant"

def variant():
    """Read the active set of tools, defaulting to the full catalog."""
    name = (
        VARIANT_FILE.read_text("utf-8").strip()
        if VARIANT_FILE.exists()
        else os.environ.get("FLOW_TOOL_VARIANT", "all")
    )
    if name not in VARIANTS:
        raise ValueError(f"FLOW_TOOL_VARIANT is one of {', '.join(VARIANTS)}")
    return name

def with_next_sql():
    return variant() == "case1"

NOT_AXES = ("frame", "to_frame", "from_frame", "state")
SWAP_LIMIT = 200

VIEWS = {
    "v_category": """
        SELECT g.id AS category, g.title, g.parent_id AS parent,
               (SELECT count(DISTINCT c.python_name) FROM s.call c WHERE c.api_group = g.id)
                 AS functions
        FROM v5.api_group g
        UNION ALL
        SELECT 'other', 'Outside OpenCV (NumPy and the like)', NULL,
               (SELECT count(DISTINCT python_name) FROM s.call WHERE api_group IS NULL)""",
    "v_function": """
        SELECT c.python_name AS function, coalesce(c.api_group, 'other') AS category,
               min(c.does) AS does, b.brief, count(*) AS calls
        FROM s.call c LEFT JOIN v5.binding b ON b.name = c.python_name
        GROUP BY c.python_name""",
    "v_pending": "SELECT name AS function, reason, detail FROM s.api_pending",
    "v_axis": f"""
        SELECT DISTINCT c.python_name AS function, p.call_id AS call, j.key AS axis,
               a.meaning AS axis_meaning, j.value AS value
        FROM s.provides p JOIN s.call c ON c.id = p.call_id, json_each(p.attributes) j
        LEFT JOIN s.attribute a ON a.id = j.key
        WHERE j.value NOT LIKE '$%' AND j.key NOT IN ({",".join(f"'{k}'" for k in NOT_AXES)})""",
    "v_call": """
        SELECT id AS call, python_name AS function, does, fixed_args, free_args,
               preconditions, note,
               json_extract(execution, '$.same') AS same_origin,
               json_extract(execution, '$.distinct') AS different_origins,
               json_extract(execution, '$.frames') AS frame_roles,
               json_extract(execution, '$.origins') AS output_origins,
               json_extract(execution, '$.limits') AS setting_limits,
               json_extract(execution, '$.isolated') AS isolated,
               coalesce(json_extract(execution, '$.explicit_only'), 0) AS explicit_only,
               json_extract(execution, '$.array_shapes') AS array_shapes,
               json_extract(execution, '$.min_rows') AS min_rows,
               json_extract(execution, '$.required_models') AS required_models,
               json_extract(execution, '$.artifact') AS artifact
        FROM s.call""",
    "v_port": """
        SELECT call_id AS call, port, info_id AS value_kind,
               coalesce(unit_id, CASE applies WHEN 'whole' THEN 'image' END) AS unit,
               attributes AS attrs, applies, is_argument, direction
        FROM s.call_input""",
    "v_port_type": """
        SELECT call_id AS call, port, info_id AS value_kind, dtype_contract
        FROM s.call_input""",
    "v_output": """
        SELECT p.call_id AS call, p.id AS output, p.port, p.info_id AS value_kind,
               CASE p.unit_id WHEN 'inherit' THEN 'inherit:' || coalesce(
                 (SELECT i.port FROM s.call_input i
                  WHERE i.call_id = p.call_id AND i.applies = 'each' LIMIT 1), '?')
               ELSE p.unit_id END AS unit,
               p.attributes AS attrs, p.inherit_attrs, p.extract
        FROM s.provides p""",
    "v_param_doc": """
        SELECT c.id AS call, p.name AS param, p.description
        FROM s.call c JOIN v5.parameter p ON p.overload_id = c.overload_id""",
    "v_value_kind": """
        SELECT id AS value_kind, meaning, parent_id AS parent FROM s.info""",
    "v_attribute": """
        SELECT id AS attribute, meaning, values_json AS "values" FROM s.attribute""",
    "v_swap": """SELECT call, axis, value, other, other_value FROM temp.swap_pairs""",
    "v_purpose": """
        SELECT pp.purpose_id AS purpose, u.meaning, c.python_name AS function,
               p.call_id AS call, p.id AS output, p.info_id AS value_kind
        FROM s.provides_purpose pp JOIN s.purpose u ON u.id = pp.purpose_id
        JOIN s.provides p ON p.id = pp.provides_id JOIN s.call c ON c.id = p.call_id""",
}

NEXT_SQL = {
    "v_category": "'SELECT function, does, brief, calls FROM v_function WHERE category = '''"
    " || category || ''''",
    "v_function": "'SELECT axis, axis_meaning, value, call FROM v_axis WHERE function = '''"
    " || function || ''''",
    "v_axis": "'SELECT * FROM v_call WHERE call = ''' || call || '''; SELECT port,"
    " value_kind, unit, attrs FROM v_port WHERE call = ''' || call || ''''",
    "v_call": "'SELECT port, value_kind, unit, attrs, is_argument FROM v_port WHERE call = '''"
    " || call || '''; SELECT output, port, value_kind, unit, attrs, inherit_attrs FROM v_output"
    " WHERE call = ''' || call ||"
    " '''; SELECT param, description FROM v_param_doc WHERE call = ''' || call || ''''",
}

COLUMNS = {
    "v_category": "category, title, parent (the group above), functions (how many)",
    "v_function": "function (cv2.X), category, does (one line), brief (official), calls",
    "v_pending": "function, reason, detail (no executable call on this release)",
    "v_axis": "function, call, axis, axis_meaning, value",
    "v_call": "call (call id), function, does, fixed_args, free_args, preconditions, note, same_origin, different_origins, frame_roles, output_origins, setting_limits, isolated, explicit_only (specify call id for the planner), array_shapes, min_rows, required_models, artifact (only data saved during this run)",
    "v_port": "call, port, value_kind, unit (null: any), attrs (JSON; a value $X is any value,"
    " the same $X across a call's ports and outputs is the same value), applies (whole: the"
    " port takes the whole value, each: one item at a time), is_argument, direction",
    "v_port_type": "call, port, value_kind, dtype_contract (JSON, long)",
    "v_output": "call, output (output id), port, value_kind, unit (inherit:<port>: the unit"
    " of that input), attrs (JSON, $X as in v_port), inherit_attrs (JSON: input port ->"
    " attributes it passes on), extract",
    "v_param_doc": "call, param, description (official)",
    "v_value_kind": "value_kind, meaning, parent",
    "v_attribute": "attribute, meaning, values (JSON: value -> meaning; null: any)",
    "v_swap": "call, axis, value, other (a call to swap in), other_value",
    "v_purpose": "purpose (what the output is used for; one output may have several),"
    " meaning, function, call, output (output id), value_kind",
}

@lru_cache(maxsize=1)
def swap_pairs():
    """Calls giving the same value kind that differ only in the value of one axis."""
    db = sqlite3.connect(f"file:{TABLES.semantic}?mode=ro", uri=True)
    rows = db.execute(
        f"""SELECT p.call_id, p.info_id, j.key, j.value FROM provides p, json_each(p.attributes) j
            WHERE j.value NOT LIKE '$%' AND j.key NOT IN ({",".join(f"'{k}'" for k in NOT_AXES)})"""
    ).fetchall()
    db.close()
    by = {}
    for call, info, axis, value in rows:
        by.setdefault((info, axis), {}).setdefault(str(value), set()).add(call)
    pairs = set()
    for (_info, axis), values in by.items():
        if len(values) < 2:
            continue
        for v1, calls1 in values.items():
            for v2, calls2 in values.items():
                if v1 != v2:
                    pairs.update(
                        (c1, axis, v1, c2, v2) for c1 in calls1 for c2 in calls2
                    )
    return sorted(pairs)

class Views:
    """One read-only connection with the views; an AI's SQL reaches the views and nothing else."""

    def __init__(self, with_next_sql=False):
        self.lock = threading.Lock()

        self.db = sqlite3.connect(
            f"file:levels{id(self)}?mode=memory", uri=True, check_same_thread=False
        )
        self.db.execute("ATTACH DATABASE ? AS s", (f"file:{TABLES.semantic}?mode=ro",))
        self.db.execute("ATTACH DATABASE ? AS v5", (f"file:{TABLES.catalog}?mode=ro",))
        self.db.execute(
            "CREATE TEMP TABLE swap_pairs (call, axis, value, other, other_value)"
        )
        self.db.executemany(
            "INSERT INTO temp.swap_pairs VALUES (?,?,?,?,?)", swap_pairs()
        )
        reviewed = self.db.execute(
            "SELECT 1 FROM s.sqlite_master WHERE type='table' AND name='api_pending'"
        ).fetchone()
        for name, body in VIEWS.items():
            if name == "v_pending" and not reviewed:
                body = """SELECT b.name AS function, '未分類' AS reason, '' AS detail
                    FROM v5.binding b WHERE NOT EXISTS (
                        SELECT 1 FROM s.call c WHERE c.python_name=b.name
                        AND c.kind='opencv' AND c.execution IS NOT NULL)"""
            if with_next_sql and name in NEXT_SQL:
                body = f"SELECT *, {NEXT_SQL[name]} AS next_sql FROM ({body})"
            self.db.execute(f"CREATE TEMP VIEW {name} AS {body}")
        self.with_next_sql = with_next_sql
        self.names = set(VIEWS)

    def schema(self):
        extra = " + next_sql (SQL that takes the next level for this row)"
        return {
            name: COLUMNS[name]
            + (extra if self.with_next_sql and name in NEXT_SQL else "")
            for name in VIEWS
        }

    def _authorize(self, action, arg1, arg2, dbname, source):
        """Reading is allowed in the views (and in what they read); nothing else."""
        if action in (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_FUNCTION):
            return sqlite3.SQLITE_OK
        if action == sqlite3.SQLITE_READ:

            if (
                arg1 in self.names
                or arg1 == "swap_pairs"
                or source in self.names
                or not arg2
            ):
                return sqlite3.SQLITE_OK
            return sqlite3.SQLITE_DENY
        if action == sqlite3.SQLITE_RECURSIVE:
            return sqlite3.SQLITE_OK
        return sqlite3.SQLITE_DENY

    def query(self, sql, params=(), limit=200, seconds=5.0, chars=20000):
        """Rows of one SELECT on the views, at most limit rows, at most chars characters."""
        if ";" in sql.strip().rstrip(";"):
            raise invalid("One statement at a time")
        deadline = time.monotonic() + seconds
        with self.lock:
            self.db.set_authorizer(self._authorize)
            self.db.set_progress_handler(
                lambda: int(time.monotonic() > deadline), 10000
            )
            try:
                cur = self.db.execute(sql, params)
                names = [d[0] for d in cur.description or []]
                rows, size, cut = [], 0, False
                for row in cur:
                    if len(rows) >= limit or size > chars:
                        cut = True
                        break
                    rows.append(dict(zip(names, row, strict=True)))
                    size += sum(len(str(v)) for v in row)
            except sqlite3.DatabaseError as exc:
                text = str(exc)
                if "interrupted" in text:
                    raise ApiError(
                        422, "query_too_long", f"Stopped after {seconds} s"
                    ) from exc
                if "not authorized" in text or "prohibited" in text:
                    raise ApiError(
                        403, "not_a_view", "Only SELECT on the views (v_...) is allowed"
                    ) from exc
                raise invalid(text) from exc
            finally:
                self.db.set_authorizer(None)
                self.db.set_progress_handler(None, 0)
        return {"columns": names, "rows": rows, "cut": cut}

@lru_cache(maxsize=2)
def views(with_next_sql=False):
    return Views(with_next_sql)

READS = {
    "pending": (
        (
            "SELECT function,reason,detail FROM v_pending WHERE reason=:id OR function=:id "
            "OR function='cv2.' || :id ORDER BY function"
        ),
    ),
    "category": (
        (
            "SELECT category, title, parent, functions FROM v_category"
            " WHERE (:id IS NULL AND functions > 0) OR parent = :id OR category = :id"
        ),
        "SELECT function, does, brief, calls FROM v_function WHERE category = :id",
    ),
    "axes": (
        (
            "SELECT axis, axis_meaning, value, group_concat(call, ', ') AS calls FROM v_axis"
            " WHERE function = :id OR function = 'cv2.' || :id GROUP BY axis, value"
        ),
    ),
    "call": (
        "SELECT * FROM v_call WHERE call = :id",
        (
            "SELECT port, value_kind, unit, attrs, applies, is_argument FROM v_port"
            " WHERE call = :id"
        ),
        (
            "SELECT output, port, value_kind, unit, attrs, inherit_attrs, extract FROM v_output"
            " WHERE call = :id"
        ),
    ),
    "type": (
        "SELECT port, value_kind, dtype_contract FROM v_port_type WHERE call = :id",
    ),
    "parameter": (
        (
            "SELECT param, description FROM v_param_doc WHERE call = :id"
            " AND (:name IS NULL OR param = :name)"
        ),
    ),

    "swap": (
        (
            "SELECT s.axis, s.value, s.other, s.other_value, c.does AS other_does,"
            " c.note AS other_note, (SELECT does FROM v_call WHERE call = :id) AS does"
            " FROM v_swap s LEFT JOIN v_call c ON c.call = s.other WHERE s.call = :id"
            f" LIMIT {SWAP_LIMIT}"
        ),
    ),
}

def typed(kind, id=None, name=None, limit=200):
    out = {}
    if kind == "pending" and not id:
        totals = views().query(
            "SELECT reason,count(*) AS functions FROM v_pending GROUP BY reason ORDER BY 2 DESC,1",
            limit=limit,
        )
        return {"items": totals["rows"], "cut": totals["cut"]}
    for n, sql in enumerate(READS[kind]):
        if kind == "category" and n == 1 and not id:
            break
        got = views().query(sql, {"id": id, "name": name}, limit=limit)
        out[
            ["items", "functions", "outputs"][n]
            if kind in ("category", "call")
            else "items"
        ] = got["rows"]
        if kind == "pending":
            out["cut"] = got["cut"]
        if kind == "call" and n == 0:
            out["call"] = got["rows"][0] if got["rows"] else None
            del out["items"]
        if kind == "call" and n == 1:
            out["ports"] = out.pop("functions")
    return out
