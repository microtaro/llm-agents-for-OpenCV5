"""The HTTP app: the API under /v1 and the built screen (ui/dist) at /."""

import asyncio
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from opencv_flow.app_routes import include as include_opencv_flow
from opencv_flow.flow.display_choices import DisplayChoices
from opencv_flow.flow.logic_views import LogicViews
from starlette.datastructures import Headers
from starlette.routing import Route

from . import errors
from .agent_answer import Answers
from .agent_chat import router as agent_chat_router
from .agents import router as agents_router
from .annotation_sets import number_missing
from .config import APP, UI_DIST
from .confirmations import router as confirm_router
from .dataset_export import router as export_router
from .dataset_import import router as import_router
from examples.showcase import take_in_samples
from .db import Database
from .draft_routes import router as draft_router
from .fixes import router as fixes_router
from .handoff import router as handoff_router
from .instruction_sources import router as sources_router
from .jobs import JobQueue
from .jobs import router as jobs_router
from .mcp_worker import create_mcp_app
from .measures import router as measures_router
from .notes import router as notes_router
from .object_types import router as objects_router
from .plan_questions import router as plan_questions_router
from .plan_starts import router as starts_router
from .plan_state import router as plan_state_router
from .proposals import router as proposals_router
from .proposals import settle, settle_applying
from .references import router as references_router
from .routes import router
from .run_routes import router as run_router
from .screen_routes import router as screen_router
from .sheets import router as sheets_router
from .turns import router as turns_router

# Windows file associations can map JavaScript to text/plain. Only pin the
# built screen's responses, leaving the host and other downloads untouched.
_SCREEN_TYPES = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".css": "text/css",
    ".png": "image/png",
}


class ScreenAssets(StaticFiles):
    def file_response(self, full_path, stat_result, scope, status_code=200):
        response = super().file_response(full_path, stat_result, scope, status_code)
        media_type = _SCREEN_TYPES.get(Path(full_path).suffix.lower())
        if media_type:
            response.headers["content-type"] = media_type
        return response


def _names_this_machine(place):
    try:
        return urlsplit(f"//{place}").hostname in ("127.0.0.1", "localhost", "::1")
    except ValueError:
        return False

class OnlyThisMachine:

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)
        origin = headers.get("origin")
        if not _names_this_machine(headers.get("host", "")):
            refused = (421, "not_this_machine", "This app answers only on this machine")
        elif origin and not (
            origin.startswith("http://")
            and _names_this_machine(origin[len("http://") :])
        ):
            refused = (403, "not_this_machine", "This app answers only its own pages")
        else:
            await self.app(scope, receive, send)
            return
        status, code, message = refused
        await JSONResponse(errors.body(code, message), status)(scope, receive, send)

class SettleAfterWrites:

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if (
            scope["type"] != "http"
            or scope["method"] in ("GET", "HEAD", "OPTIONS")
            or not scope["path"].startswith("/v1/")
        ):
            return await self.app(scope, receive, send)
        status = 500

        async def sending(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            elif (
                message["type"] == "http.response.body"
                and not message.get("more_body")
                and status < 400
            ):
                settle(scope["app"].state.db)
            await send(message)

        await self.app(scope, receive, sending)

def create_app(db_path=None):
    @asynccontextmanager
    async def lifespan(app):
        app.state.db = Database(db_path)
        number_missing(app.state.db)
        take_in_samples(app.state.db)
        settle_applying(app.state.db)
        db = app.state.db
        app.state.display_choices = DisplayChoices(db)
        app.state.logic_views = LogicViews(db)

        answers = Answers(db, None)
        app.state.jobs = jobs = JobQueue(db, {"answer_heavy": answers.heavy})
        answers.jobs = jobs

        for job in jobs.restarted:
            if job["kind"] == "answer_heavy":
                answers.cut_off(job)
        jobs.kick()
        try:
            async with mcp_app.router.lifespan_context(mcp_app):
                yield
        finally:
            await app.state.logic_views.close()
            await app.state.display_choices.close()
            await jobs.close()
            db.close()

    app = FastAPI(title="agent-app", lifespan=lifespan)
    app.add_middleware(SettleAfterWrites)
    app.add_middleware(OnlyThisMachine)
    errors.install(app)
    app.include_router(router)
    include_opencv_flow(app)
    app.include_router(run_router)
    app.include_router(fixes_router)
    app.include_router(objects_router)
    app.include_router(draft_router)
    app.include_router(screen_router)
    app.include_router(confirm_router)
    app.include_router(plan_state_router)
    app.include_router(plan_questions_router)
    app.include_router(sheets_router)
    app.include_router(turns_router)
    app.include_router(sources_router)
    app.include_router(starts_router)
    app.include_router(references_router)
    app.include_router(measures_router)
    app.include_router(proposals_router)
    app.include_router(agents_router)
    app.include_router(handoff_router)
    app.include_router(agent_chat_router)
    app.include_router(jobs_router)
    app.include_router(notes_router)
    app.include_router(export_router)
    app.include_router(import_router)
    mcp_app = create_mcp_app(app)
    app.router.routes.append(Route("/mcp", mcp_app, methods=["GET", "POST", "DELETE"]))

    @app.post("/v1/quit", status_code=202)
    async def quit_app(request: Request):

        if not hasattr(request.app.state, "quit"):
            raise errors.ApiError(
                409, "quit_not_here", "This server is not quit from its screen"
            )
        request.app.state.quitting = True
        asyncio.get_running_loop().call_later(0.5, request.app.state.quit)
        return {"quitting": True}

    @app.get("/health")
    def health(request: Request):

        if getattr(request.app.state, "quitting", False):
            return JSONResponse({"ok": False, "quitting": True}, 503)
        return {"ok": True, "app": "agent-app", "folder": str(APP)}

    if (UI_DIST / "index.html").is_file():
        app.mount("/assets", ScreenAssets(directory=UI_DIST / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def serve_screen(path: str):

            if path.startswith(("v1/", "mcp")):
                return JSONResponse(errors.body("not_found", "No such endpoint"), 404)

            found = (UI_DIST / path).resolve()
            if found.parent == UI_DIST.resolve() and found.is_file():
                return FileResponse(
                    found, media_type=_SCREEN_TYPES.get(found.suffix.lower())
                )
            return FileResponse(UI_DIST / "index.html", media_type="text/html")
    else:

        @app.get("/", include_in_schema=False)
        def no_screen():
            return PlainTextResponse(
                "The screen is not built. Run: npm ci, then npm run build",
                status_code=503,
            )

    return app
