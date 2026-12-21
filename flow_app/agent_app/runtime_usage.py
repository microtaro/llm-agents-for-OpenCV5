FIELDS = (
    "input_tokens",
    "output_tokens",
    "cached_input_tokens",
    "cache_write_input_tokens",
    "reasoning_output_tokens",
)

def usage_of(completed):
    """A turn's usage from its turn.completed event (its usage, and usage_raw and
    usage_inclusion when the reader knows them): the same form for every CLI."""
    values = {
        k: v if type(v := completed["usage"].get(k)) is int and v >= 0 else None
        for k in FIELDS
    }
    return {
        **values,
        "raw": completed.get("usage_raw", values),
        "inclusion": completed.get(
            "usage_inclusion", {k: "unknown" for k in FIELDS[2:]}
        ),
        "missing_reasons": {
            k: "CLI did not return this field" for k, v in values.items() if v is None
        },
    }
