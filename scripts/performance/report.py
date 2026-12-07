"""Render a standalone HTML report from a benchmark JSON checkpoint."""

import argparse
import json
from collections import defaultdict
from html import escape
from itertools import combinations
from math import log
from pathlib import Path
from statistics import median
from string import Template

from capacity import TIMEOUT_SECONDS, assess, boundaries, capacity_range

TEMPLATE = Template(Path(__file__).with_name("report.html").read_text(encoding="utf-8"))


def fixture_label(point):
    formulas = point["formulas"]
    unit = "formula" if formulas == 1 else "formulas"
    return f"{point['rows']:,} rows · {formulas:g} {unit} · {point['width']:g} B"


def capacity_tables(*, report, operation=None):
    lanes = boundaries(report=report, operation=operation)
    output = []
    for width in sorted({width for _, width in lanes}):
        counts = sorted(count for count, w in lanes if w == width)
        rows = sorted({size for count in counts for size, _, _ in lanes[count, width]})
        cells = {
            (size, count): (status, reason)
            for count in counts
            for size, status, reason in lanes[count, width]
        }
        passing = sorted(
            (p for p, (status, _) in cells.items() if status == "Passed"), reverse=True
        )
        frontier = []
        most_formulas = -1
        for size, count in passing:
            if count > most_formulas:
                frontier.append(
                    f"{size:,} rows with {count:,} {'formula' if count == 1 else 'formulas'}"
                )
                most_formulas = count
        headline = " · ".join(frontier) or "No combination verified within budget"
        body = []
        for size in rows:
            formula_results = []
            columns = []
            for count in counts:
                if (size, count) not in cells:
                    columns.append(
                        '<td class="unplanned" aria-label="Not selected">—</td>'
                    )
                    continue
                status, reason = cells[size, count]
                formula_results.append((count, status, reason))
                style = {
                    "Passed": "ok",
                    "Over budget": "over",
                    "Setup limit": "over",
                    "Error": "bad",
                    "Grid error": "bad",
                }.get(status, "idle")
                columns.append(
                    f'<td class="{style}"><b>{status}</b><small>{escape(reason)}</small></td>'
                )
            bound = capacity_range(cells=formula_results, unit="formulas")
            body.append(
                f'<tr><th scope="row">{size:,}</th>{"".join(columns)}<td>{bound}</td></tr>'
            )
        headers = "".join(
            f'<th scope="col">{c:,} {"formula" if c == 1 else "formulas"}</th>'
            for c in counts
        )
        limits = "".join(
            f"<td>{capacity_range(cells=lanes[c, width], unit='rows')}</td>"
            for c in counts
        )
        output.append(
            f'<div class="scroll"><table class="matrix"><caption>'
            f"<small>Largest measured passing combinations · {width:,}-byte payload field</small>{headline}</caption>"
            f"<thead><tr><th>Lookup rows</th>{headers}<th>Formula capacity at this size</th></tr></thead>"
            f"<tbody>{''.join(body)}<tr><th>Row capacity</th>{limits}<td></td></tr></tbody></table></div>"
        )
    return "".join(output)


def couch_count(*, entries, key):
    counts = [entry[key] for entry in entries if key in entry]
    return f"{median(counts):,g}" if counts else "—"


def growth_table(fixtures):
    rows = []
    for axis, fixed in (("rows", "formulas"), ("formulas", "rows")):
        series = defaultdict(dict)
        for point, samples, _, groups in fixtures:
            if (
                point[axis] <= 0
                or not samples
                or any(s["status"] != "passed" for s in samples)
            ):
                continue
            for name, entries in groups.items():
                series[point[fixed], point["width"], name][point[axis]] = entries
        for (value, width, name), points in sorted(series.items()):
            sizes = sorted(points)
            if len(sizes) < 3 or sizes[-1] < 2 * sizes[0]:
                continue
            factors = []
            for metric in ("elapsedMs", "database_reads", "document_writes"):
                values = [
                    median(e[metric] for e in points[n])
                    for n in sizes
                    if all(metric in e for e in points[n])
                ]
                if len(values) != len(sizes) or min(values) <= 0:
                    factors.append("—")
                    continue
                slopes = [
                    log(b / a) / log(y / x)
                    for (x, a), (y, b) in combinations(zip(sizes, values), 2)
                    if y >= 2 * x
                ]
                factors.append(f"{2 ** median(slopes):.2f}×")
            rows.append(
                f"<tr><th>{escape(name)}</th><td>{sizes[0]:,}–{sizes[-1]:,} {axis}</td>"
                f"<td>{value:,} {fixed} · {width} B</td><td>{len(sizes)}</td>"
                + "".join(f"<td>{factor}</td>" for factor in factors)
                + "</tr>"
            )
    if not rows:
        return "<p>Growth requires three positive sizes on one axis spanning at least one doubling.</p>"
    return (
        '<div class="scroll"><table><thead><tr><th>Operation</th><th>Measured range</th>'
        "<th>Fixed fixture</th><th>Sizes</th><th>Time per doubling</th><th>Reads per doubling</th>"
        "<th>Writes per doubling</th></tr></thead><tbody>"
        + "".join(rows)
        + "</tbody></table></div>"
    )


def render(report):
    config = report["options"]
    container = report["container"]
    cards, measurements = [], []
    comparison = None
    previous = {}
    fixtures = []
    for point in report["plan"]:
        samples = [s for s in report["samples"] if s["fixture"] == point]
        status, _ = assess(point=point, report=report)
        groups = defaultdict(list)
        for sample in samples:
            for op in sample["operations"]:
                if op["status"] == "passed":
                    groups[op["operation"]].append(op)
        fixtures.append((point, samples, status, groups))

    for point, samples, status, groups in fixtures:
        label = fixture_label(point)
        requested = config["samples"]
        passed = sum(s["status"] == "passed" for s in samples)
        details = []
        for s in samples:
            error = f"<pre>{escape(s['error'])}</pre>" if s.get("error") else ""
            details.append(
                f"<details><summary>Sample {s['sample']:d} · {escape(s['status'])}"
                f" · {escape(s.get('phase', 'sample details'))}</summary>"
                f"<pre>{escape(json.dumps(s, indent=2))}</pre></details>{error}"
            )
        cards.append(
            f'<article><h3>{label}</h3><p><strong class="{status.lower()}">{status}</strong>'
            f" · {passed} of {requested:d} samples completed without error</p>{''.join(details)}</article>"
        )
        lane = (
            (point["formulas"], point["width"])
            if config["series"] == "capacity"
            else ()
        )
        if lane != comparison or not groups:
            previous.clear()
            comparison = lane
        rows = []
        current = {}
        for name, entries in groups.items():
            times = [e["elapsedMs"] for e in entries]
            ms = current[name] = median(times)
            ratio = f"{ms / previous[name]:.2f}×" if previous.get(name) else "—"
            peak = max(e["sampledContainerPeakBytes"] for e in entries) / 1024**2
            rows.append(
                f'<tr><th scope="row">{escape(name)}</th><td>{len(times)}</td><td>{ms:,.1f}</td>'
                f"<td>{min(times):,.1f}–{max(times):,.1f}</td><td>{ratio}</td><td>{peak:,.0f}</td>"
                f"<td>{couch_count(entries=entries, key='database_reads')}</td>"
                f"<td>{couch_count(entries=entries, key='document_writes')}</td></tr>"
            )
        if rows:
            measurements.append(
                f'<div class="scroll"><table><caption>{label}</caption><thead><tr>'
                "<th>Operation</th><th>Samples</th><th>Median ms</th><th>Min–max ms</th>"
                "<th>Time ratio</th><th>Peak MiB</th><th>DB reads</th><th>Doc writes</th>"
                f"</tr></thead><tbody>{''.join(rows)}</tbody></table></div>"
            )
        previous = current

    statuses = [status for _, _, status, _ in fixtures]
    run_status = (
        "Passed" if statuses and all(s == "Passed" for s in statuses) else "Incomplete"
    )
    if "Over budget" in statuses or "Setup limit" in statuses:
        run_status = "Budget reached"
    if report.get("completed") is False or "Incomplete" in statuses:
        run_status = "Incomplete"
    if "Error" in statuses or "Grid error" in statuses:
        run_status = "Error"
    # Archived multi-operation sweeps can still be inspected using their original timings.
    operation_names = sorted(
        {op["operation"] for s in report["samples"] for op in s["operations"]}
    )
    choices = ['<option value="capacity-0">Total measured time</option>']
    matrices = [f'<div id="capacity-0">{capacity_tables(report=report)}</div>']
    if "rowCounts" not in config:
        for index, name in enumerate(operation_names, start=1):
            choices.append(f'<option value="capacity-{index}">{escape(name)}</option>')
            matrices.append(
                f'<div id="capacity-{index}" hidden>{capacity_tables(report=report, operation=name)}</div>'
            )
    selector = (
        '<label>Workload <select id="workload">'
        + "".join(choices)
        + "</select></label>"
        if len(choices) > 1
        else ""
    )
    count = config["samples"]
    confidence = f"{count} {'sample' if count == 1 else 'samples'} per combination"
    return TEMPLATE.substitute(
        scenario=escape(config["scenario"].replace("-", " ").capitalize()),
        series=escape(config["series"]),
        commit=escape(report["commit"][:12]),
        status=run_status,
        status_class=run_status.lower(),
        matrix="".join(matrices),
        selector=selector,
        growth=growth_table(fixtures),
        target=TIMEOUT_SECONDS,
        page_context="Timing starts when a fresh Builder session navigates to the table and ends when the first data cell is visible. A separate check verifies a 50-row API page."
        if config["scenario"] == "row-loading"
        else "",
        formula_type=escape(config["formulaType"]),
        budget=f"{container['memoryBudgetBytes'] / 1024**3:.1f}",
        confidence=confidence,
        measurements="".join(measurements),
        cards="".join(cards),
        deadline=int(config["deadlineSeconds"]),
        cpus=int(container["cpus"]),
        memory=f"{container['memoryLimitBytes'] / 1024**3:g}",
        platform=escape(report["runner"]["platform"]),
        config=escape(json.dumps(config, indent=2)),
    )


def write_report(*, results_path, report):
    output = results_path.with_suffix(".html")
    output.write_text(render(report), encoding="utf-8")
    print(f"HTML report: {output.resolve()}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "results", nargs="?", type=Path, default=Path("performance-results.json")
    )
    args = parser.parse_args()
    output = args.results.with_suffix(".html")
    if args.results == output:
        parser.error("Choose the benchmark JSON file as input")
    try:
        write_report(
            results_path=args.results,
            report=json.loads(args.results.read_text(encoding="utf-8")),
        )
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f"Could not generate report: {error}\n")


if __name__ == "__main__":
    main()
