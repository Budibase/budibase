"""Render a standalone HTML report from a benchmark JSON checkpoint."""

import argparse
import hashlib
import json
from collections import defaultdict
from html import escape
from math import ceil, floor, log10
from pathlib import Path
from shutil import copy2
from statistics import median
from string import Template

from capacity import TIMEOUT_SECONDS, assess, boundaries, capacity_range

RUN_SECTION = Template(Path(__file__).with_name("report-section.html").read_text(encoding="utf-8"))
TEMPLATE = Template(Path(__file__).with_name("report.html").read_text(encoding="utf-8"))


def capacity_tables(*, report, operation=None, fixture_sources=None):
    lanes = boundaries(report=report, operation=operation, fixture_sources=fixture_sources)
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

    def point_attributes(*, size, label, time):
        return (
            f'class="chart-point" tabindex="0" role="img" data-time="{time}" '
            f'data-category="{size:,} formulas" data-series="{escape(label)}" '
            f'aria-label="{size:,} formulas · {escape(label)}, {time}"'
        )

    colors = ("#176c89", "#b55219", "#7154a0", "#007b60", "#aa4167", "#635c28")
    operations = {name for _, name, _ in series}
    detail_values = {value for _, _, value in series}
    legend = []
    for index, ((group_count, name, detail_value), points) in enumerate(sorted(series.items())):
        color = colors[index % len(colors)]
        label = f"{group_count:,} rows"
        if len(operations) > 1:
            label += f" · {name}"
        if len(detail_values) > 1:
            label += f" · {detail_value} B"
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
            attrs = point_attributes(size=size, label=label, time=f"{seconds:.2f} s")
            dots.append(
                f'<circle cx="{px:.2f}" cy="{py:.2f}" r="4" fill="{color}" {attrs}/>'
            )
        path = " ".join(segments)
        chart.append(f'<path d="{path}" fill="none" stroke="{color}" stroke-width="2.5"/>')
        chart.extend(dots)
        for size in sorted(timeouts.get((group_count, name, detail_value), ())):
            px, py = positions[size], y(deadline)
            attrs = point_attributes(size=size, label=label, time=f"{deadline:g} s deadline")
            chart.append(
                f'<path d="M{px-4},{py-4}l8,8m-8,0l8,-8" fill="none" stroke="{color}" '
                f'stroke-width="3" {attrs}/>'
            )
    if timeouts:
        legend.append(f"<li>× Reached {deadline:g} s deadline</li>")
    return (
        '<svg viewBox="0 0 490 284" role="group" aria-label="Median operation time by formula count">'
        + "".join(chart)
        + '</svg><ul class="legend">' + "".join(legend) + "</ul>"
    )


def render_section(*, report, anchor, label, fixture_sources):
    config = report["options"]
    container = report["container"]
    measurements = []
    timeouts = defaultdict(set)
    statuses = []
    sample_counts = set()
    for point in report["plan"]:
        source = fixture_sources.get(frozenset(point.items()), report)
        status, _ = assess(point=point, report=source)
        statuses.append(status)
        samples = [s for s in source["samples"] if s["fixture"] == point]
        recorded = sum(s["status"] in ("passed", "failed") for s in samples)
        if recorded:
            sample_counts.add(recorded)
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
    choices = ["<option>Total measured time</option>"]
    matrices = [f"<div>{capacity_tables(report=report, fixture_sources=fixture_sources)}</div>"]
    if "rowCounts" not in config:
        for name in operation_names:
            choices.append(f"<option>{escape(name)}</option>")
            matrices.append(
                f'<div hidden>{capacity_tables(report=report, operation=name)}</div>'
            )
    selector = (
        '<label>Workload <select class="workload">'
        + "".join(choices)
        + "</select></label>"
        if len(choices) > 1
        else ""
    )
    counts = sorted(sample_counts) or [config["samples"]]
    unit = "sample" if counts == [1] else "samples"
    qualifier = "measured" if sample_counts else "planned"
    confidence = f"{' or '.join(map(str, counts))} {unit} per {qualifier} combination"
    return RUN_SECTION.substitute(
        anchor=anchor,
        label=escape(label),
        series=escape(config["series"]),
        commit=escape(report["commit"][:12]),
        status=run_status,
        status_class={
            "Passed": "passed",
            "Incomplete": "incomplete",
            "Budget reached": "incomplete",
            "Error": "failed",
        }[run_status],
        matrix="".join(matrices),
        selector=selector,
        formula_type=escape(config["formulaType"]),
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
        budget=f"{container['memoryBudgetBytes'] / 1024**3:.1f}",
        confidence=confidence,
        deadline=int(config["deadlineSeconds"]),
        cpus=int(container["cpus"]),
        memory=f"{container['memoryLimitBytes'] / 1024**3:g}",
        platform=escape(report["runner"]["platform"]),
        config=escape(json.dumps(config, indent=2)),
    )


def row_loading_group(report):
    options = report["options"]
    if not report.get("completed") or options["scenario"] != "row-loading" or "rowCounts" not in options:
        return None
    settings = {k: v for k, v in options.items() if k not in ("samples", "rowCounts", "formulaCounts")}
    return json.dumps([settings, report["runner"], report["container"]], sort_keys=True)


def matrix_sections(reports):
    # Start with the broadest grids so a targeted rerun can supply their cells.
    sections = []
    ordered = sorted(reports, key=lambda r: (
        r["options"]["scenario"] != "row-loading", r["options"]["scenario"],
        -len(r["plan"]), -r["options"]["samples"],
    ))
    for report in ordered:
        group = row_loading_group(report)
        fixtures = {frozenset(point.items()) for point in report["plan"]}
        for base, base_group, base_fixtures, sources in sections:
            if (
                group is not None and group == base_group and fixtures <= base_fixtures
                and report["samples"]
            ):
                if report["options"]["samples"] <= base["options"]["samples"]:
                    break
                for sample in report["samples"]:
                    key = frozenset(sample["fixture"].items())
                    if report["options"]["samples"] >= sources.get(key, base)["options"]["samples"]:
                        sources[key] = report
                break
        else:
            sections.append((report, group, fixtures, {}))
    return [(report, sources) for report, _, _, sources in sections]


def render_reports(reports):
    links = []
    sections = []
    for index, (report, sources) in enumerate(matrix_sections(reports), 1):
        config = report["options"]
        label = config["scenario"].replace("-", " ").capitalize()
        sizes = config.get("rowCounts", [])
        if sizes:
            rows = f"{min(sizes):,}–{max(sizes):,}" if len(sizes) > 1 else f"{sizes[0]:,}"
            label += f" · {rows} rows"
        anchor = f"run-{index}"
        links.append(f'<a href="#{anchor}">{escape(label)}</a>')
        sections.append(render_section(report=report, anchor=anchor, label=label, fixture_sources=sources))
    navigation = '<nav aria-label="Benchmark runs">' + "".join(links) + "</nav>" if len(links) > 1 else ""
    return TEMPLATE.substitute(
        title="Budibase performance report", navigation=navigation, sections="".join(sections)
    )


def write_reports(*, output, reports):
    output.write_text(render_reports(reports), encoding="utf-8")
    print(f"HTML report: {output.resolve()}")


def write_report(*, results_path, report):
    if report["options"]["scenario"] == "publish-screens":
        raise ValueError("This checkpoint belongs to a retired benchmark.")
    write_reports(output=results_path.with_suffix(".html"), reports=[report])


def read_result(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except ValueError as error:
        raise ValueError(f"{path}: {error}") from error


def configuration_key(report):
    return json.dumps([report["options"], report["plan"]], sort_keys=True)


def archive_previous_run(results_path):
    if not results_path.is_file():
        return
    report = read_result(results_path)
    if not report.get("completed"):
        return
    archive = results_path.parent / ".cache/performance"
    archive.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(configuration_key(report).encode()).hexdigest()[:16]
    destination = archive / f"run-{digest}.json"
    temporary = destination.with_suffix(".tmp")
    copy2(results_path, temporary)
    temporary.replace(destination)


def full_report_inputs(results_path):
    archive = results_path.parent / ".cache/performance"
    paths = list(archive.glob("*.json"))
    if results_path.is_file():
        paths.append(results_path)
    latest = {}
    for path in sorted(paths, key=lambda p: (p.stat().st_mtime_ns, p == results_path, p.name)):
        report = read_result(path)
        if report["options"]["scenario"] == "publish-screens":
            continue
        latest[configuration_key(report), report.get("completed", False)] = report
    if not latest:
        raise ValueError("No supported performance results found. Run yarn test:performance first.")
    return sorted(latest.values(), key=lambda r: (
        r["options"]["scenario"] != "row-loading", r["options"]["scenario"], -len(r["plan"])
    ))


def write_full_report(results_path):
    write_reports(output=results_path.with_suffix(".html"), reports=full_report_inputs(results_path))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("results", nargs="?", type=Path, help="Render only this JSON checkpoint")
    args = parser.parse_args()
    try:
        if args.results is None:
            write_full_report(Path("performance-results.json"))
        else:
            if args.results.suffix == ".html":
                parser.error("Choose the benchmark JSON file as input")
            write_report(results_path=args.results, report=read_result(args.results))
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f"Could not generate report: {error}\n")


if __name__ == "__main__":
    main()
