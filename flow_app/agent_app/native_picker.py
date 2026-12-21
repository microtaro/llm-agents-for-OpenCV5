import base64
import json
import subprocess
import threading
from pathlib import Path

from pydantic import Field

from .errors import ApiError, Model
from .images import SUFFIXES
from .system import powershell, server_path, windows_path

_open = threading.Lock()

class PickFolderInput(Model):
    detect_archive: bool = Field(
        False,
        description="Check whether this is an exported dataset before automatic import.",
    )
    directory: str | None = Field(
        None,
        max_length=4096,
        description="The folder the window opens in (the one chosen last); default the"
        " server's working folder.",
    )
    title: str = Field(
        max_length=200, description="The window's title, in the UI language."
    )
    whole_folder: str = Field(
        max_length=200,
        description="The file name box's text; Open on it takes every image of the folder.",
    )

class PickedFolder(Model):
    directory: str = Field(
        description="The folder chosen (or opened in, when cancelled)."
    )
    files: list[str] = Field(
        description="Exactly the selected files. Empty for the folder itself or cancellation."
    )
    cancelled: bool
    exported: bool = False

def pick_folder(body: PickFolderInput):
    """An explicit file list or the selected directory. Never infer a directory from a missing file."""
    if not _open.acquire(blocking=False):
        raise ApiError(
            409, "picker_busy", "The window to choose a folder is open already"
        )
    try:
        executable = powershell()
        if executable is None:
            raise ApiError(
                503,
                "native_picker_unavailable",
                "The Windows window needs Windows (or WSL) and PowerShell 7",
            )
        directory = Path(body.directory or Path.cwd()).expanduser()
        if not directory.is_dir():
            directory = Path.cwd()
        options = {
            "directory": windows_path(directory.resolve()),
            "title": body.title,
            "whole_folder": body.whole_folder,
            "patterns": ";".join(f"*{suffix}" for suffix in sorted(SUFFIXES)),
        }
        encoded = base64.b64encode(json.dumps(options).encode()).decode()
        script = Path(__file__).with_suffix(".ps1").read_text(encoding="utf-8")
        command = base64.b64encode(
            script.replace("__OPTIONS__", encoded).encode("utf-16le")
        ).decode()
        completed = subprocess.run(
            [executable, "-NoProfile", "-STA", "-EncodedCommand", command],
            capture_output=True,
            encoding="utf-8",
            check=True,
        )
        chosen = [Path(server_path(p)) for p in json.loads(completed.stdout)["paths"]]
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as exc:
        raise ApiError(
            503,
            "native_picker_failed",
            "The Windows window could not open; check the Windows desktop and PowerShell 7",
        ) from exc
    finally:
        _open.release()
    if not chosen:
        return {"directory": str(directory), "files": [], "cancelled": True}

    first = chosen[0]
    if len(chosen) == 1 and first.is_dir():
        folder, files = first, []
    elif (
        len(chosen) == 1
        and (
            first.name == body.whole_folder
            or (first.stem == body.whole_folder and first.suffix.lower() in SUFFIXES)
        )
        and not first.exists()
        and first.parent.is_dir()
    ):
        folder, files = first.parent, []
    else:
        if any(
            not path.is_file() or path.suffix.lower() not in SUFFIXES for path in chosen
        ):
            raise ApiError(
                422, "picker_missing_file", "Select existing image files or a folder"
            )
        folder = first.parent
        files = list(dict.fromkeys(str(path.resolve()) for path in chosen))
    return {"directory": str(folder.resolve()), "files": files, "cancelled": False}
