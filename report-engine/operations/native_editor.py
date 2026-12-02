"""Scoped Superset Explore sessions for charts owned by the workbench account."""

import json
import re
import sqlite3
import time
from math import isfinite
from pathlib import Path
from secrets import token_urlsafe

from flask import abort, current_app, g, jsonify, request, session
from flask_login import current_user, login_user
from superset.extensions import csrf

PREFIX = "/native-chart"
SCOPE_HEADER = "X-Shulianke-Explore"
EDITOR = re.compile(r"[a-f0-9]{32}")
VIEW_MOUNT = re.compile(r"^(/native-chart/view/([a-f0-9]{32}))(?=/|$)")
FIELD = re.compile(r"c[0-9]{1,2}")
LIFETIME = 1800

PERMISSIONS = {
    "Api": ("can_query", "can_query_form_data", "can_time_range"),
    "Chart": ("can_read", "can_write", "can_export"),
    "CurrentUserRestApi": ("can_read",),
    "Dashboard": ("can_read",),
    "Dataset": ("can_read",),
    "Datasource": ("can_get", "can_external_metadata"),
    "Explore": ("can_read",),
    "ExploreFormDataRestApi": ("can_read", "can_write"),
    "SecurityRestApi": ("can_read",),
    "Superset": ("can_explore", "can_explore_json", "can_fetch_datasource_metadata",
                 "can_language_pack", "can_slice", "can_log", "can_csv"),
}


class ExploreMount:
    def __init__(self, app):
        self.app = app

    def __call__(self, environ, start_response):
        path = environ.get("PATH_INFO", "")
        if path.startswith(PREFIX + "/"):
            view = VIEW_MOUNT.match(path)
            mount = view[1] if view else PREFIX
            environ["PATH_INFO"] = path[len(mount):]
            environ["SCRIPT_NAME"] = mount
        return self.app(environ, start_response)


def directory():
    target = Path(current_app.config["DATA_DIR"]) / "bookln_editors"
    target.mkdir(mode=0o700, parents=True, exist_ok=True)
    return target


def actor(editor):
    return "bookln_editor_" + editor


def scope_for(editor):
    if not isinstance(editor, str) or not EDITOR.fullmatch(editor):
        abort(403)
    path = directory() / (editor + ".json")
    try:
        scope = json.loads(path.read_text())
    except (OSError, ValueError):
        abort(410)
    if scope["expires"] < int(time.time()):
        abort(410)
    return scope


def prune_scopes(target, now):
    from superset import db
    from superset.connectors.sqla.models import SqlaTable
    from superset.models.core import Database
    from superset.models.slice import Slice

    for path in target.glob("*.json"):
        if path.stat().st_mtime >= now - LIFETIME - 120 or not EDITOR.fullmatch(path.stem):
            continue
        manager = current_app.appbuilder.sm
        try:
            record = json.loads(path.read_text())
            user = manager.find_user(username=actor(path.stem))
            charts = db.session.query(Slice).filter_by(datasource_id=record["dataset"], datasource_type="table").all()
            for chart in charts:
                db.session.delete(chart)
            dataset = db.session.get(SqlaTable, record["dataset"])
            if dataset:
                db.session.delete(dataset)
            database = db.session.get(Database, record["database"])
            if database:
                db.session.delete(database)
            db.session.commit()
            if user:
                role = manager.find_role(actor(path.stem))
                manager.get_session.delete(user)
                if role:
                    manager.get_session.delete(role)
                manager.get_session.commit()
            (target / (path.stem + ".sqlite")).unlink(missing_ok=True)
            path.unlink(missing_ok=True)
        except Exception:
            db.session.rollback()
            current_app.logger.warning("Expired Explore workspace could not be pruned")


def scalar(value):
    return (value is None or isinstance(value, str) and len(value) <= 220 or
            type(value) in (int, float) and abs(value) < 1e100 and isfinite(value))


def validate_snapshot(body):
    rows, columns = body.get("rows"), body.get("columns")
    if (not isinstance(rows, list) or not 0 < len(rows) <= 120
            or not isinstance(columns, list) or not 0 < len(columns) <= 18):
        abort(400)
    names = []
    for col in columns:
        if (not isinstance(col, dict) or not isinstance(col.get("name"), str)
                or not FIELD.fullmatch(col["name"]) or col.get("type") not in ("VARCHAR", "DOUBLE", "DATETIME")
                or not isinstance(col.get("label"), str) or len(col["label"]) > 120):
            abort(400)
        names.append(col["name"])
    if len(set(names)) != len(names) or any(not isinstance(row, list) or len(row) != len(names)
                                           or not all(map(scalar, row)) for row in rows):
        abort(400)
    return rows, columns


def grant_role(manager, name, dataset, read_only):
    from superset import db

    role = manager.add_role(name)
    if role is None:
        raise RuntimeError("Explore editor role could not be created")
    grants = [manager.find_permission_view_menu(permission, resource)
              for resource, permissions in PERMISSIONS.items() for permission in permissions
              if not read_only or permission != "can_write"]
    datasource = manager.find_permission_view_menu("datasource_access", dataset.get_perm())
    if not datasource:
        datasource = manager.add_permission_view_menu("datasource_access", dataset.get_perm())
    role.permissions = [*filter(None, grants), datasource]
    db.session.commit()
    return role


def safe_form(form):
    # Superset's main operational dashboards use templates. Scoped charts have no template runtime.
    raw = json.dumps(form, ensure_ascii=False)
    if len(raw) > 140000 or any(token in raw for token in ("{{", "{%", "{#")):
        return False
    for key in ("params", "query_context", "form_data"):
        field = form.get(key)
        if isinstance(field, str):
            try:
                nested = json.dumps(json.loads(field), ensure_ascii=False)
            except ValueError:
                return False
            if any(token in nested for token in ("{{", "{%", "{#")):
                return False
    return True


def enable_native_editor(app):
    from superset import db
    from superset.connectors.sqla.models import SqlaTable, TableColumn
    from superset.models.core import Database
    from superset.models.slice import Slice

    def use_internal_referrer():
        # The signed gateway validates the browser Origin. Flask still checks the
        # native CSRF token against its scoped session behind CloudBase's host rewrite.
        if ((request.script_root == PREFIX or request.script_root.startswith(PREFIX + "/view/"))
                and request.method in ("POST", "PUT", "PATCH", "DELETE")
                and request.environ.get("HTTP_REFERER")):
            request.environ["HTTP_REFERER"] = request.host_url

    app.before_request_funcs.setdefault(None, []).insert(0, use_internal_referrer)

    def owned_chart(chart_id, dataset_id, user):
        if not isinstance(chart_id, (str, int)) or not str(chart_id).isdigit() or len(str(chart_id)) > 12:
            return None
        chart = db.session.get(Slice, int(chart_id))
        return chart if chart and chart.datasource_id == dataset_id and chart.datasource_type == "table" and user in chart.owners else None

    def allowed_form(data, dataset_id, user):
        if not isinstance(data, dict) or not safe_form(data) or data.get("datasource", f"{dataset_id}__table") != f"{dataset_id}__table":
            return False
        return not data.get("slice_id") or owned_chart(data["slice_id"], dataset_id, user) is not None

    @app.before_request
    def authorize_workspace():
        view_mount = VIEW_MOUNT.fullmatch(request.script_root)
        if request.script_root != PREFIX and not view_mount:
            return
        editor = request.headers.get(SCOPE_HEADER)
        scope = scope_for(editor)
        if bool(view_mount) != scope.get("readOnly", False) or view_mount and view_mount[2] != editor:
            abort(403)
        path, method = request.path, request.method
        g.bookln_explore = scope
        if path.startswith(("/static/", "/yunti-explore/")) and method == "GET":
            return
        user = app.appbuilder.sm.find_user(username=actor(editor))
        if not user or not user.active or {role.name for role in user.roles} != {actor(editor)}:
            abort(403)
        if not current_user.is_authenticated or current_user.id != user.id:
            session.pop("_user_id", None)
            if not login_user(user, remember=False):
                abort(403)
        g.user = user
        dataset_id = scope["dataset"]
        per_dataset = re.fullmatch(r"/api/v1/dataset/(\d+)(?:/(?:samples|related))?/?", path)
        per_chart = re.fullmatch(r"/api/v1/chart/(\d+)/?", path)
        if view_mount and method == "PUT" and per_chart and int(per_chart[1]) == scope["chart"]:
            data = request.get_json(silent=True)
            # Explore records its initial query context even in standalone mode.
            # Acknowledge that bookkeeping without changing the saved view.
            if isinstance(data, dict) and data.keys() == {"query_context", "query_context_generation"} and safe_form(data):
                return jsonify(id=scope["chart"])
            abort(403)
        if view_mount and method != "GET" and (method != "POST" or path.rstrip("/") not in {
            "/api/v1/chart/data", "/superset/explore_json", "/superset/log", "/api/v1/log",
        }):
            abort(403)
        if per_dataset and method == "GET" and int(per_dataset[1]) == dataset_id:
            return
        if per_chart:
            if not owned_chart(per_chart[1], dataset_id, user):
                abort(403)
            if method == "GET":
                return
            if method != "PUT":
                abort(403)
            data = request.get_json(silent=True)
            if (not isinstance(data, dict) or data.get("datasource_id", dataset_id) != dataset_id
                    or data.get("dashboards") or data.get("owners") not in (None, [user.id]) or not safe_form(data)):
                abort(403)
            return
        if path.rstrip("/") == "/api/v1/chart/data" and method == "POST":
            data = request.get_json(silent=True)
            if not isinstance(data, dict) or data.get("datasource") != {"id": dataset_id, "type": "table"} or not safe_form(data):
                abort(403)
            return
        if path.rstrip("/") == "/superset/explore_json" and method in ("GET", "POST"):
            raw = [field for field in (request.form.get("form_data"), request.args.get("form_data")) if field]
            try:
                parts = [json.loads(field) for field in raw]
            except ValueError:
                abort(400)
            if not parts or not all(allowed_form(form, dataset_id, user) for form in parts):
                abort(403)
            form = {key: value for part in parts for key, value in part.items()}
            if not form.get("slice_id") and not form.get("datasource"):
                abort(403)
            return
        if path.rstrip("/") == "/api/v1/chart" and method == "POST":
            data = request.get_json(silent=True)
            if (not isinstance(data, dict) or data.get("datasource_id") != dataset_id
                    or data.get("dashboards") or data.get("owners") not in (None, [user.id]) or not safe_form(data)):
                abort(403)
            return
        if path.startswith("/api/v1/explore/form_data") and method in ("GET", "POST", "PUT"):
            data = request.get_json(silent=True)
            if method != "GET" and (
                not isinstance(data, dict) or data.get("datasource_id", dataset_id) != dataset_id
                or data.get("chart_id") and not owned_chart(data["chart_id"], dataset_id, user) or not safe_form(data)
            ):
                abort(403)
            return
        if method == "GET" and path.rstrip("/") in {"/explore", "/superset/explore", "/api/v1/explore"}:
            if request.args.get("permalink_key") or request.args.get("form_data"):
                abort(403)
            if request.args.get("slice_id") and not owned_chart(request.args["slice_id"], dataset_id, user):
                abort(403)
            if request.args.get("datasource_id", str(dataset_id)) != str(dataset_id) or request.args.get("datasource_type", "table") != "table":
                abort(403)
            return
        if method == "GET" and path.rstrip("/") in {
            "/api/v1/dataset", "/api/v1/me",
            "/api/v1/security/csrf_token", "/api/v1/time_range", "/superset/language_pack/zh",
        }:
            return
        if method == "GET" and path.rstrip("/") == "/api/v1/chart/favorite_status":
            return jsonify(result=[])
        if method == "GET" and path.startswith("/api/v1/dashboard"):
            return jsonify(count=0, result=[])
        if method == "POST" and path.rstrip("/") in {"/superset/log", "/api/v1/log"}:
            return jsonify()
        abort(403)

    @app.post("/shulianke/explore-session")
    @csrf.exempt
    def start_session():
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or (request.content_length or 0) > 380000:
            abort(400)
        editor, title, form = data.get("id"), data.get("title"), data.get("form")
        read_only = data.get("readOnly") is True
        if (not isinstance(editor, str) or not EDITOR.fullmatch(editor) or not isinstance(title, str)
                or not 0 < len(title) <= 96 or not isinstance(form, dict) or not safe_form(form)
                or not re.fullmatch(r"[a-zA-Z0-9_]{1,50}", str(form.get("viz_type", "")))):
            abort(400)
        rows, columns = validate_snapshot(data)
        target = directory()
        now = int(time.time())
        prune_scopes(target, now)
        file = target / (editor + ".sqlite")
        if file.exists():
            scope_file = target / (editor + ".json")
            if read_only and scope_file.exists():
                existing = scope_for(editor)
                if existing.get("readOnly"):
                    return jsonify(chartId=existing["chart"], expires=existing["expires"], readOnly=True)
            abort(409)
        table_name = "chart_" + editor
        with sqlite3.connect(file) as connection:
            fields = ", ".join(f'{col["name"]} {col["type"]}' for col in columns)
            placeholders = ", ".join("?" for _ in columns)
            connection.execute(f"CREATE TABLE {table_name} ({fields})")
            connection.executemany(f"INSERT INTO {table_name} VALUES ({placeholders})", rows)
        name = actor(editor)
        database = Database(database_name=name, sqlalchemy_uri=f"sqlite:///file:{file}?mode=ro&uri=true",
                            expose_in_sqllab=False, allow_dml=False)
        db.session.add(database)
        dataset = SqlaTable(table_name=table_name, database=database, description="当前报表授权数据",
                            columns=[TableColumn(column_name=col["name"], type=col["type"], verbose_name=col["label"],
                                                 is_dttm=col["type"] == "DATETIME", groupby=True, filterable=True,
                                                 is_active=True) for col in columns])
        db.session.add(dataset)
        db.session.commit()
        manager = app.appbuilder.sm
        role = grant_role(manager, name, dataset, read_only)
        user = manager.add_user(name, "报表", "编辑者", name + "@example.invalid", role, token_urlsafe(48))
        if not user:
            abort(503)
        form = {**form, "datasource": f"{dataset.id}__table", "slice_name": title}
        for key in ("slice_id", "slice", "query_context", "form_data_key", "url_params"):
            form.pop(key, None)
        chart = Slice(slice_name=title, datasource_id=dataset.id, datasource_type="table", datasource_name="授权数据",
                      viz_type=form["viz_type"], params=json.dumps(form, ensure_ascii=False),
                      owners=[user], created_by=user, changed_by=user)
        db.session.add(chart)
        db.session.commit()
        scope = {"dataset": dataset.id, "database": database.id, "expires": now + LIFETIME,
                 "chart": chart.id, "readOnly": read_only}
        (target / (editor + ".json")).write_text(json.dumps(scope))
        return jsonify(chartId=chart.id, expires=scope["expires"], readOnly=read_only)

    @app.post("/shulianke/explore-state")
    @csrf.exempt
    def saved_state():
        body = request.get_json(silent=True) or {}
        editor = body.get("id")
        scope = scope_for(editor)
        chart_id = body.get("chartId")
        chart = db.session.get(Slice, chart_id) if type(chart_id) is int and chart_id > 0 else None
        if not chart or chart.datasource_id != scope["dataset"] or not any(user.username == actor(editor) for user in chart.owners):
            abort(404)
        form = json.loads(chart.params or "{}")
        return jsonify(form=form, title=chart.slice_name)
