import socket
import tomllib
from pathlib import Path

from .system import REUSE_ADDRESS

PACKAGE = Path(__file__).resolve().parent
APP = PACKAGE.parent
REPO = APP.parent
UI_DIST = APP / "ui" / "dist"

VERSION = tomllib.loads((APP / "pyproject.toml").read_text(encoding="utf-8"))[
    "project"
]["version"]

PORT_GIVEN = 3900
PORTS_TRIED = 100

PORT_FILE = APP / "server.port"

def given():
    return True

LOG = APP / "server.log"

def preferred_port():
    return PORT_GIVEN

def other_projects_ports():
    return set()

def server_port():

    try:
        return int(PORT_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return preferred_port()

def server_socket():

    first, skip = preferred_port(), other_projects_ports()
    for port in range(first, first + PORTS_TRIED):
        if port in skip:
            continue
        held = socket.socket()
        if REUSE_ADDRESS:
            held.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            held.bind(("127.0.0.1", port))
        except OSError:
            held.close()
            continue
        PORT_FILE.write_text(str(port), encoding="utf-8")
        return held
    raise OSError(f"no free port from {first} to {first + PORTS_TRIED - 1}")

def base_url():
    return f"http://127.0.0.1:{server_port()}"

INSIDE = "http://127.0.0.1"
