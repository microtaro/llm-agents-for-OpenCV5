import json
import os
import queue
import selectors
import subprocess
import sys
import threading
from pathlib import Path

from . import supplement_child

CHILD = Path(supplement_child.__file__)
SECONDS = 60
MEMORY_MB = 4096

PIPE_READER = os.name == "nt"
def _read_replies(stream, replies):
    try:
        for line in stream:
            replies.put(line)
    finally:
        replies.put("")
class StepFailed(Exception):
    """A supplement step that did not give its outputs: the step's refusal."""

def _limit(memory_mb):
    def apply():
        import resource

        size = memory_mb * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_AS, (size, size))

    return apply

class Supplements:
    """with Supplements(files, folder) as s: s.call("steps/x.py:run", {"mask": array})."""

    def __init__(self, files, folder, seconds=None, memory_mb=None):
        self.files = files or {}
        self.folder = Path(folder)
        self.seconds = seconds or SECONDS
        self.memory_mb = memory_mb or MEMORY_MB
        self.process = None
        self.jobs = 0
        self.replies = None
        self.log = None

        self.kept = {}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    def _code_root(self):
        root = self.folder / "code"
        if not root.exists():
            for path, text in self.files.items():
                where = (root / path).resolve()
                if not where.is_relative_to(root.resolve()):
                    raise StepFailed(
                        f"{path}: a file of the flow is outside its folder"
                    )
                where.parent.mkdir(parents=True, exist_ok=True)
                where.write_text(text, "utf-8")
        return root

    def _start(self):
        root = self._code_root()
        self.folder.mkdir(parents=True, exist_ok=True)
        self.log = open(self.folder / "supplements.log", "ab")  # noqa: SIM115 — closed in close()
        env = {
            k: v
            for k, v in os.environ.items()
            if k in ("PATH", "HOME", "LANG", "TMPDIR")
        } | {"OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"}
        self.process = subprocess.Popen(
            [sys.executable, "-I", str(CHILD), str(root)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=self.log,
            cwd=root,
            env=env,
            text=True,
            preexec_fn=_limit(self.memory_mb) if os.name == "posix" else None,  # noqa: PLW1509
        )

        if PIPE_READER:
            self.replies = queue.SimpleQueue()
            threading.Thread(
                target=_read_replies,
                args=(self.process.stdout, self.replies),
                daemon=True,
            ).start()
    def _readline(self):
        if self.replies is not None:
            try:
                return self.replies.get(timeout=self.seconds)
            except queue.Empty:
                return None
        with selectors.DefaultSelector() as selector:
            selector.register(self.process.stdout, selectors.EVENT_READ)
            if not selector.select(self.seconds):
                return None
        return self.process.stdout.readline()
    def _stop(self):
        if self.process is not None:
            self.process.kill()
            self.process.wait()
            self.process = None

    def _log_tail(self):
        if self.log is None:
            return ""
        self.log.flush()
        text = (self.folder / "supplements.log").read_bytes()[-2000:]
        return text.decode("utf-8", "replace").strip()

    def call(self, code, inputs):
        """The step's value as its function returned it."""
        if self.process is None or self.process.poll() is not None:
            self._start()
        self.jobs += 1
        job = self.folder / "jobs" / str(self.jobs)
        job.mkdir(parents=True)
        try:
            supplement_child.write(job, "inputs", inputs)
        except TypeError as exc:
            raise StepFailed(f"{code}: {exc}") from exc
        (job / "job.json").write_text(json.dumps({"code": code}), "utf-8")
        self.process.stdin.write(f"{job}\n")
        self.process.stdin.flush()
        line = self._readline()
        if line is None:
            self._stop()
            raise StepFailed(
                f"{code}: stopped after {self.seconds} s (the step's time limit)"
            )
        if not line:
            self._stop()
            tail = self._log_tail()
            raise StepFailed(
                f"{code}: the step's process ended (memory limit {self.memory_mb} MB?)"
                + (f"\n{tail}" if tail else "")
            )
        if line.startswith("error "):
            told = json.loads(line[6:])
            raise StepFailed(f"{code}: {told['error']}\n" + "\n".join(told["trace"]))
        try:
            return supplement_child.read(job, "result")
        finally:
            for file in job.iterdir():
                file.unlink()
            job.rmdir()

    def close(self):
        if self.process is not None:
            try:
                self.process.stdin.close()
                self.process.wait(timeout=5)
            except (OSError, subprocess.TimeoutExpired):
                self._stop()
            self.process = None
        if self.log is not None:
            self.log.close()
            self.log = None
