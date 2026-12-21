import json
import threading
from collections import OrderedDict

import numpy as np

BUDGET = 1024 * 1024 * 1024

def size_of(value):
    """The bytes a value holds: its arrays', and a little for anything else."""
    if isinstance(value, np.ndarray):
        return value.nbytes
    if isinstance(value, (list, tuple)):
        return 64 + sum(size_of(v) for v in value)
    if isinstance(value, dict):
        return 64 + sum(size_of(v) for v in value.values())
    if isinstance(value, str):
        return 64 + len(value)
    return 64

def json_size(value):
    return len(json.dumps(value, ensure_ascii=False, default=str))

class Kept:
    """Values by key, up to budget bytes in all; got, a value is the newest again."""

    def __init__(self, budget=BUDGET):
        self.budget = budget
        self.items = OrderedDict()
        self.size = 0
        self.lock = threading.Lock()

    def get(self, key):
        with self.lock:
            found = self.items.get(key)
            if found is None:
                return None
            self.items.move_to_end(key)
            return found[0]

    def put(self, key, value, size):
        with self.lock:
            old = self.items.pop(key, None)
            if old is not None:
                self.size -= old[1]
            if size > self.budget:
                return
            self.items[key] = (value, size)
            self.size += size
            while self.size > self.budget:
                _, (_, dropped) = self.items.popitem(last=False)
                self.size -= dropped

    def resize(self, budget):
        """A new limit (the settings', read at each look): past it, the oldest go now."""
        with self.lock:
            self.budget = budget
            while self.size > self.budget and self.items:
                _, (_, dropped) = self.items.popitem(last=False)
                self.size -= dropped

    def clear(self):
        with self.lock:
            self.items.clear()
            self.size = 0

KEPT = Kept()
