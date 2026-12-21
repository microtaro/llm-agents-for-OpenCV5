"""One monotonic time limit per requested answer, shared by its CLI and tools."""

import math
from dataclasses import dataclass
from time import monotonic

@dataclass(frozen=True)
class TurnBudget:
    limit: int
    started: float

    @property
    def deadline(self):
        return self.started + self.limit

    def status(self):
        left = max(0, math.ceil(self.deadline - monotonic()))

        phase = "work"
        if left <= min(60, self.limit * 0.05):
            phase = "report"
        elif left <= min(180, self.limit * 0.15):
            phase = "finish"
        return {"limit_seconds": self.limit, "remaining_seconds": left, "phase": phase}

    def timeout(self):
        return TimeoutError(f"Exceeded the time limit ({self.limit} s).")
