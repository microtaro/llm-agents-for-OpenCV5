import json
import locale
import os
import subprocess
import sys
import time
import traceback
import urllib.request
import webbrowser
from pathlib import Path

from .config import APP, LOG, PACKAGE, REPO, base_url
from .system import (
    APART,
    WINDOWS,
    app_browser,
    close_windows,
    console_python,
    hold_file,
    make_shortcut,
    tell,
    work_area,
)

START_SECONDS = 300
LOCK = APP / "launcher.lock"

NAME = "llm-agents-for-OpenCV5"

SHORTCUT = REPO / f"{NAME}.lnk"

WORDS = {
    "ja": {
        "starting": f"{NAME} を起こしています…",
        "starting_note": "初めての時は、数分かかる事があります。",
        "running": f"{NAME} は動いています。",
        "close": "画面はブラウザで使います。この窓を閉じると、アプリが終了します。",
        "open": "ブラウザで開く",
        "quit": "終了",
        "going": "動いている AI のアノテーションと係の答え {count}件も止まります。終了しますか？",
        "failed": "アプリが起きませんでした。",
        "failed_note": "{log} を、このアプリの作者に送ってください。",
        "stopped": "アプリが途中で止まりました（終了コード {code}）。",
        "window_gone": "アプリの窓が途中で閉じたので、アプリを終了しました（終了コード {code}）。",
        "open_again": "もう一度開いてください。",
        "broken": "起動役が止まりました。{log} を、このアプリの作者に送ってください。",
    },
    "en": {
        "starting": f"Starting {NAME}…",
        "starting_note": "The first start can take a few minutes.",
        "running": f"{NAME} is running.",
        "close": "Its screen is in the browser. Closing this window quits the app.",
        "open": "Open in the browser",
        "quit": "Quit",
        "going": "{count} AI annotations and workers' answers going stop too. Quit?",
        "failed": "The app did not start.",
        "failed_note": "Please send {log} to this app's author.",
        "stopped": "The app stopped unexpectedly (exit code {code}).",
        "window_gone": "The app's window closed unexpectedly (exit code {code}), so the app was quit.",
        "open_again": "Please open it again.",
        "broken": "The launcher stopped. Please send {log} to this app's author.",
    },
}

def launcher_words():
    language = (locale.getlocale()[0] or "").lower()
    return WORDS["ja" if language.startswith(("ja", "japanese")) else "en"]

def ask_app(path, body=None):
    """The app's answer as JSON, or None when it does not answer."""
    request = urllib.request.Request(
        base_url() + path,
        data=None if body is None else json.dumps(body).encode(),
        headers={"content-type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=2) as answer:
            return json.loads(answer.read().decode("utf-8"))
    except (OSError, ValueError):
        return None

def app_url():
    """Asked when it is wanted: a server just started writes the port it found."""
    return base_url() + "/"

def running():
    """This folder's app's health, or None (the port written down may be another program's or
    another folder's app's by now)."""
    there = ask_app("/health")
    if (
        isinstance(there, dict)
        and there.get("app") == "agent-app"
        and Path(there["folder"]).resolve() == APP.resolve()
    ):
        return there
    return None

def server_ended(server):

    return running() is None if server is None else server.poll() is not None

def stopped_on_its_own(server):

    return server is not None and server.returncode != 0

def note_end(what, code):

    said = f"0x{code & 0xFFFFFFFF:08X}" if code < 0 or code > 255 else str(code)
    with open(LOG, "a", encoding="utf-8") as log:
        when = time.strftime("%Y-%m-%d %H:%M:%S")
        log.write(f"{when} launcher: the {what} ended on its own, exit code {said}\n")
    return said

def window(server):
    """The window kept while the app runs (server: the process started here, else None).
    Without a screen to show it on (no display), the browser opens once the app answers and
    the app runs on, quit from its screen."""
    said = launcher_words()
    try:
        import tkinter as tk
        from tkinter import font, messagebox

        root = tk.Tk()
    except Exception:  # noqa: BLE001 - no display, no Tk: nothing to show it on
        for _ in range(START_SECONDS):
            if running():
                webbrowser.open(app_url())
                return
            if server_ended(server):
                break
            time.sleep(1)

        tell(f"{said['failed']}\n{said['failed_note'].format(log=LOG)}")
        return
    root.title(NAME)

    root.iconphoto(True, tk.PhotoImage(file=str(PACKAGE / "icon.png")))
    root.resizable(False, False)
    frame = tk.Frame(root, padx=18, pady=14)
    frame.pack()

    bold = font.nametofont("TkDefaultFont").copy()
    bold.configure(weight="bold")
    head = tk.Label(frame, text=said["starting"], font=bold)
    head.pack(anchor="w")
    note = tk.Label(frame, text=said["starting_note"], fg="#5c6776", justify="left")
    note.pack(anchor="w", pady=(4, 12))
    row = tk.Frame(frame)
    row.pack(anchor="e")
    state = {"up": False, "failed": False, "since": time.monotonic()}

    def show():

        root.deiconify()
        root.attributes("-topmost", True)
        root.lift()
        root.after(1500, lambda: root.attributes("-topmost", False))

    def quit_app():
        if state["failed"]:
            root.destroy()
            return
        if not state["up"]:

            if server is not None:
                server.kill()
            root.destroy()
            return
        jobs = ask_app("/v1/jobs") or {}
        going = jobs.get("running", 0) + jobs.get("queued", 0)
        if going:

            show()
        if going and not messagebox.askokcancel(
            NAME, said["going"].format(count=going), parent=root
        ):
            return
        ask_app("/v1/quit", {})
        root.destroy()

    open_button = tk.Button(
        row,
        text=said["open"],
        state="disabled",
        command=lambda: webbrowser.open(app_url()),
    )
    open_button.pack(side="left", padx=(0, 8))
    quit_button = tk.Button(row, text=said["quit"], command=quit_app)
    quit_button.pack(side="left")
    root.protocol("WM_DELETE_WINDOW", quit_app)

    def watch_app():
        if state["up"]:
            if server_ended(server):
                if stopped_on_its_own(server):
                    state["failed"] = True
                    code = note_end("server", server.returncode)
                    head.configure(text=said["stopped"].format(code=code))
                    note.configure(text=said["failed_note"].format(log=LOG))
                    show()
                    return
                root.destroy()
                return
            root.after(2000, watch_app)
            return
        if running():
            state["up"] = True
            head.configure(text=said["running"])
            note.configure(text=said["close"])
            open_button.configure(state="normal")
            webbrowser.open(app_url())
            root.after(2000, watch_app)
            return
        if server_ended(server) or time.monotonic() - state["since"] > START_SECONDS:
            state["failed"] = True
            head.configure(text=said["failed"])
            note.configure(text=said["failed_note"].format(log=LOG))
            show()
            return
        root.after(1000, watch_app)

    root.after(200, watch_app)
    root.iconify()
    root.mainloop()

def app_window(browser, url):

    room = work_area()
    placed = []
    if room:
        left, top, width, height = room
        w, h = width * 9 // 10, height * 9 // 10
        placed = [
            f"--window-size={w},{h}",
            f"--window-position={left + (width - w) // 2},{top + (height - h) // 2}",
        ]
    return subprocess.Popen(
        [
            browser,

            f"--app={url}?window=app",
            f"--user-data-dir={APP / 'browser'}",
            "--no-first-run",
            "--no-default-browser-check",
            *placed,
        ]
    )

def in_app_window(browser, server, said):

    since = time.monotonic()
    while running() is None:
        if server_ended(server) or time.monotonic() - since > START_SECONDS:
            tell(f"{said['failed']}\n{said['failed_note'].format(log=LOG)}")
            return
        time.sleep(0.5)
    shown = app_window(browser, app_url())

    while shown.poll() is None:
        if server_ended(server):
            close_windows(shown)
            try:
                shown.wait(timeout=10)
            except subprocess.TimeoutExpired:
                shown.terminate()
            if stopped_on_its_own(server):
                code = note_end("server", server.returncode)
                tell(
                    f"{said['stopped'].format(code=code)}\n"
                    f"{said['failed_note'].format(log=LOG)}"
                )
            return
        time.sleep(1)
    ask_app("/v1/quit", {})

    if shown.returncode != 0:
        code = note_end("app window", shown.returncode)
        tell(f"{said['window_gone'].format(code=code)}\n{said['open_again']}")

def shortcut_target(executable, app):

    executable = Path(executable)
    beside_venv = os.path.normcase(executable.parent) == os.path.normcase(
        app / ".venv" / "Scripts"
    )
    if beside_venv and executable.name.lower() in ("python.exe", "pythonw.exe"):
        return executable.with_name("pythonw.exe")
    return None

def source_shortcut():
    """The shortcut of the app's name in the clone's folder, made again at every start, so a folder
    moved gets its new paths. Not made, the app starts all the same: start.cmd opens it."""
    target = shortcut_target(sys.executable, APP) if WINDOWS else None
    if target is None:
        return
    new = not SHORTCUT.exists()
    try:
        make_shortcut(
            SHORTCUT, target, "-m agent_app.launch", APP, PACKAGE / "icon.ico"
        )
    except (OSError, subprocess.SubprocessError) as error:
        with open(LOG, "a", encoding="utf-8") as log:
            print(f"The shortcut was not made ({SHORTCUT}): {error!r}", file=log)
        return
    if new:

        print(
            f'Made the shortcut "{SHORTCUT.stem}" in {REPO}. Next time, double-click it.'
        )

def open_app():
    said = launcher_words()
    browser = app_browser()

    hold = hold_file(LOCK)
    if hold is None:

        if running():
            if browser:
                app_window(browser, app_url())
            else:
                webbrowser.open(app_url())
        return 0
    server = None
    if running() is None:

        with open(LOG, "a", encoding="utf-8") as log:
            server = subprocess.Popen(
                [console_python(), "-m", "agent_app"],
                cwd=APP,
                stdin=subprocess.DEVNULL,
                stdout=log,
                stderr=log,
                env={**os.environ, "PYTHONIOENCODING": "utf-8"},
                **APART,
            )
    source_shortcut()
    if browser:
        in_app_window(browser, server, said)
    else:
        window(server)
    hold.close()
    return 0

if __name__ == "__main__":
    try:
        sys.exit(open_app())
    except Exception:  # noqa: BLE001 - whatever stopped it, with no console to show it

        with open(LOG, "a", encoding="utf-8") as log:
            traceback.print_exc(file=log)
        tell(launcher_words()["broken"].format(log=LOG))
        sys.exit(1)
