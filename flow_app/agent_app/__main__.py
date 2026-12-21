"""Fixed-port, single-process startup (no reload: a reload would cut runs in progress)."""

import faulthandler
import logging
import os
import sys

import uvicorn

from .app import create_app
from .config import LOG, given, server_socket

def serve():
    if given():

        sys.stdout = sys.stderr = open(LOG, "a", encoding="utf-8", buffering=1)  # noqa: SIM115

    faulthandler.enable()
    logging.basicConfig(level=logging.INFO)
    try:
        sockets = [server_socket()]
        port = sockets[0].getsockname()[1]
    except (OSError, KeyError, ValueError) as exc:
        logging.getLogger("agent_app").error("Cannot start agent-app: %s", exc)
        raise SystemExit(1) from exc

    logging.getLogger("agent_app").info("Listening on 127.0.0.1:%s", port)

    app = create_app()
    server = uvicorn.Server(
        uvicorn.Config(
            app,
            host="127.0.0.1",
            port=port,
            workers=1,
            reload=False,
            access_log=os.environ.get("DEBUG") == "1",

            timeout_graceful_shutdown=3,
        )
    )

    app.state.quit = lambda: setattr(server, "should_exit", True)
    server.run(sockets=sockets)

if __name__ == "__main__":
    serve()
