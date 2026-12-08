"""Render a standalone HTML report from a benchmark JSON checkpoint."""

import argparse
import json
from collections import defaultdict
from html import escape
from math import ceil, floor, log10
from pathlib import Path
from statistics import median
from string import Template

from capacity import TIMEOUT_SECONDS, assess, boundaries, capacity_range

TEMPLATE = Template(Path(__file__).with_name("report.html").read_text(encoding="utf-8"))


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


def timing_chart(*, plan, measurements, timeouts, deadline):
    series = defaultdict(dict)
    for point, operation, seconds in measurements:
        series[point["rows"], operation, point["width"]][point["formulas"]] = seconds
    for key in timeouts:
        series.setdefault(key, {})
    if not series:
        return "<p>No timings available for the plotted row counts.</p>"

    sizes = sorted({point["formulas"] for point in plan})
    left, right, top, bottom = 54, 454, 38, 226

    if len(sizes) == 1:
        positions = {sizes[0]: (left + right) / 2}
    else:
        spacing = (right - left) / (len(sizes) - 1)
        positions = {size: left + index * spacing for index, size in enumerate(sizes)}

    peak = max((seconds for _, _, seconds in measurements), default=0)
    if timeouts:
        peak = max(peak, deadline)
    rough_step = (peak or 1) / 4
    base = 10 ** floor(log10(rough_step))
    step = next(n * base for n in (1, 2, 5, 10) if n * base >= rough_step)
    ticks = max(1, ceil(peak / step))

    def y(seconds):
        return bottom - (bottom - top) * seconds / (ticks * step)

    chart = ['<text x="8" y="18">Median time (s)</text>']
    for i in range(ticks + 1):
        seconds = i * step
        pos = y(seconds)
        chart.append(
            f'<line class="gridline" x1="{left}" x2="{right}" y1="{pos}" y2="{pos}"/>'
            f'<text x="{left - 9}" y="{pos + 4}" text-anchor="end">{seconds:g}</text>'
        )
    last_tick = float("-inf")
    for size in sizes:
        pos = positions[size]
        if size != sizes[-1] and (pos - last_tick < 38 or right - pos < 38):
            continue
        chart.append(f'<text x="{pos}" y="247" text-anchor="middle">{size:,}</text>')
        last_tick = pos
    chart.append('<text x="254" y="274" text-anchor="middle">Formula columns</text>')

    colors = ("#176c89", "#b55219", "#7154a0", "#007b60", "#aa4167", "#635c28")
    operations = {name for _, name, _ in series}
    widths = {width for _, _, width in series}
    legend = []
    for index, ((rows, name, width), points) in enumerate(sorted(series.items())):
        color = colors[index % len(colors)]
        label = f"{rows:,} rows"
        if len(operations) > 1:
            label += f" · {name}"
        if len(widths) > 1:
            label += f" · {width} B"
        legend.append(f'<li><i style="background:{color}"></i>{escape(label)}</li>')
        segments = []
        dots = []
        command = "M"
        for size in sizes:
            if size not in points:
                command = "M"
                continue
            seconds = points[size]
            px, py = positions[size], y(seconds)
            segments.append(f"{command}{px:.2f},{py:.2f}")
            command = "L"
            tooltip = escape(f"{size:,} formulas · {label} · {name} · {seconds:.2f} s")
            dots.append(
                f'<circle cx="{px:.2f}" cy="{py:.2f}" r="4" fill="{color}">'
                f'<title>{tooltip}</title></circle>'
            )
        path = " ".join(segments)
        chart.append(f'<path d="{path}" fill="none" stroke="{color}" stroke-width="2.5"/>')
        chart.extend(dots)
        for size in sorted(timeouts.get((rows, name, width), ())):
            px, py = positions[size], y(deadline)
            tooltip = escape(f"{size:,} formulas · {label} · {name} · {deadline:g} s deadline")
            chart.append(
                f'<path d="M{px-4},{py-4}l8,8m-8,0l8,-8" fill="none" stroke="{color}" '
                f'stroke-width="3"><title>{tooltip}</title></path>'
            )
    if timeouts:
        legend.append(f"<li>× Reached {deadline:g} s deadline</li>")
    return (
        '<svg viewBox="0 0 490 284" role="img" aria-label="Median operation time by formula count">'
        + "".join(chart)
        + '</svg><ul class="legend">' + "".join(legend) + "</ul>"
    )


def render(report):
    config = report["options"]
    container = report["container"]
    measurements = []
    timeouts = defaultdict(set)
    statuses = []
    for point in report["plan"]:
        status, _ = assess(point=point, report=report)
        statuses.append(status)
        samples = [s for s in report["samples"] if s["fixture"] == point]
        groups = defaultdict(list)
        for sample in samples:
            for op in sample["operations"]:
                if op["status"] == "passed":
                    groups[op["operation"]].append(op)
                elif (
                    sample.get("limitOperation") == op["operation"]
                    and "deadline" in sample.get("limit", "").lower()
                ):
                    key = (point["rows"], op["operation"], point["width"])
                    timeouts[key].add(point["formulas"])

        for name, entries in groups.items():
            seconds = median(e["elapsedMs"] for e in entries) / 1000
            measurements.append((point, name, seconds))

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
        formula_chart=timing_chart(
            plan=report["plan"],
            measurements=measurements,
            timeouts=timeouts,
            deadline=config["deadlineSeconds"],
        ),
        target=TIMEOUT_SECONDS,
        page_context="The grid reads stored formula values. Timing starts when a fresh Builder session navigates to the table and ends when the first data cell is visible. A separate check verifies a 50-row API page."
        if config["scenario"] == "row-loading"
        else "",
        formula_type=escape(config["formulaType"]),
        budget=f"{container['memoryBudgetBytes'] / 1024**3:.1f}",
        confidence=confidence,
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
