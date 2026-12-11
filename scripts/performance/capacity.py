"""Interpret measured fixtures against the run's latency and memory budgets."""

from collections import defaultdict

TIMEOUT_SECONDS = 60


def unmeasured(*, report, point):
    for skipped in report.get("skipped", []):
        if skipped["fixture"] == point:
            return "Skipped", skipped["reason"]
    # Older capacity checkpoints stopped a sequence at its first latency miss.
    if "skipped" not in report and report["options"]["series"] == "capacity":
        fixed_rows = len({p["rows"] for p in report["plan"]}) == 1
        axis, fixed = ("formulas", "rows") if fixed_rows else ("rows", "formulas")
        for sample in report["samples"]:
            previous = sample["fixture"]
            if (
                sample.get("limit")
                and previous[fixed] == point[fixed]
                and previous["width"] == point["width"]
                and previous[axis] < point[axis]
            ):
                return (
                    "Untested",
                    f"Earlier stop at {previous[axis]:,} {axis} · {sample['limit']}",
                )
    return "Untested", "No sample recorded"


def assess_failures(*, samples, operation=None):
    failures = [
        s for s in samples
        if s["status"] == "failed"
        and (operation is None or s.get("limitOperation") in (None, operation))
    ]
    if failures:
        # A rerun can capture the HTTP error behind an earlier grid timeout.
        sample = next((s for s in failures if s.get("gridSearchError")), failures[0])
        phase = sample.get("phase", "")
        if detail := sample.get("limit"):
            status = "Over budget"
            if phase in (
                "fixture setup",
                "creating lookup table",
                "loading Lookup rows",
                "creating lookup formula columns",
            ) or detail.startswith("Fixture setup"):
                status = "Setup limit"
            if failure := sample.get("gridSearchError"):
                status = "Grid error"
                detail = f"{detail} · {failure}"
        else:
            status = "Error"
            detail = sample.get("error", "Sample failed")
            if phase:
                detail = f"{phase} · {detail}"
        if len(samples) > 1:
            detail = f"{len(failures)}/{len(samples)} samples failed · {detail}"
        return status, detail
    return None


def assess(*, point, report):
    config = report["options"]
    samples = [s for s in report["samples"] if s["fixture"] == point]
    if failure := assess_failures(samples=samples):
        return failure
    if not samples:
        return unmeasured(report=report, point=point)
    if len(samples) != config["samples"] or any(
        s["status"] != "passed" for s in samples
    ):
        return "Incomplete", ""
    totals = []
    for sample in samples:
        operations = sample["operations"]
        if not operations or any(op["status"] != "passed" for op in operations):
            return "Incomplete", ""
        totals.append(sum(op["elapsedMs"] for op in operations))
    worst = max(totals)
    return (
        "Over budget" if worst > TIMEOUT_SECONDS * 1000 else "Passed"
    ), f"{worst / 1000:.2f} s total"


def assess_operation(*, point, report, name):
    samples = [s for s in report["samples"] if s["fixture"] == point]
    if failure := assess_failures(samples=samples, operation=name):
        return failure
    times = []
    config = report["options"]
    for sample in samples:
        if sample["status"] == "passed":
            times.extend(
                op["elapsedMs"]
                for op in sample["operations"]
                if op["operation"] == name and op["status"] == "passed"
            )
    if not samples:
        return unmeasured(report=report, point=point)
    if not times:
        return "Untested", "No verified timing"
    worst = max(times)
    reason = f"{worst / 1000:.3f} s"
    if worst > TIMEOUT_SECONDS * 1000:
        return "Over budget", reason
    if len(times) < config["samples"]:
        return "Incomplete", reason
    return "Passed", reason


def boundaries(*, report, operation=None, fixture_sources=None):
    lanes = defaultdict(list)
    for point in report["plan"]:
        source = (fixture_sources or {}).get(frozenset(point.items()), report)
        status, reason = (
            assess_operation(point=point, report=source, name=operation)
            if operation
            else assess(point=point, report=source)
        )
        lanes[point["formulas"], point["width"]].append((point["rows"], status, reason))
    return lanes


def capacity_range(*, cells, unit):
    passed = [rows for rows, status, _ in cells if status == "Passed"]
    missed = sorted(
        (size, status)
        for size, status, _ in cells
        if status in ("Setup limit", "Grid error", "Over budget")
    )
    lower = max(passed, default=None)
    if missed:
        high, status = missed[0]
        if lower is not None and high < lower:
            return f"Mixed results. Largest pass {lower:,} {unit}"
        reason = status.lower()
        if lower is not None:
            return f"{lower:,} {unit} passed / {high:,} {reason}"
        return f"No passing size measured. {high:,} {unit} {reason}"
    if lower == 0 and unit == "formulas":
        return "Passed without formulas. Formula limit unmeasured"
    if lower is not None:
        return f"At least {lower:,} {unit}. Upper limit unmeasured"
    return "No passing size measured"
