"""The value kinds each output can stand for, before checking units and attributes."""

def ancestors(parents):
    result = {}
    for kind in parents:
        names = set()
        node = kind
        while node is not None:
            if node in names or node not in parents:
                raise ValueError(
                    f"値の種類の親子関係を確認してください {kind} → {node}"
                )
            names.add(node)
            node = parents[node]
        result[kind] = frozenset(names)
    return result

def compatible(kinds_out, kinds_in, hierarchy):
    return any(hierarchy[kind] & kinds_in for kind in kinds_out)
