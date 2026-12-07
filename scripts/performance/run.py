"""Dispatch one performance scenario at a time against the checked-out branch image."""

import argparse
import base64
import json
import os
import platform
import secrets
import statistics
import subprocess
import threading
import time
from contextlib import contextmanager
from pathlib import Path

from scenarios import Benchmark

OUTPUT = Path("performance-results.json")
MEMORY_LIMIT = 4 * 1024**3
MEMORY_BUDGET = int(MEMORY_LIMIT * 0.9)


def options():
    return {
        "scenario": os.getenv("SCENARIO", "row-loading"),
        "series": os.getenv("SERIES", "baseline"),
        "formulaCount": int(os.getenv("FORMULA_COUNT", "1")),
        "formulaType": os.getenv("FORMULA_TYPE", "static"),
        "archive": os.getenv("ARCHIVE", "edited"),
        "samples": int(os.getenv("SAMPLES", "1")),
        "deadlineSeconds": int(os.getenv("DEADLINE_SECONDS", "60")),
        "rowCeiling": int(os.getenv("ROW_CEILING", "8000")),
    }


def fixtures(config):
    series = config["series"]
    scenario = config["scenario"]
    if series == "scale-formulas" and scenario not in ("row-loading", "publish"):
        raise ValueError("Formula scaling requires row-loading or publish")
    if series == "scale-width" and scenario != "import-export":
        raise ValueError("Payload width scaling requires import-export")
    if config["formulaType"] == "dynamic" and scenario != "row-loading":
        raise ValueError("Dynamic formulas are supported for row-loading")
    if config["archive"] != "edited" and scenario != "import-export":
        raise ValueError("Archive variants require import-export")
    if config["archive"] == "empty" and series != "baseline":
        raise ValueError("Use the baseline series for the empty control")
    point = {"rows": 1000, "formulas": config["formulaCount"], "width": 32}
    if config["archive"] == "empty":
        return [{"rows": 0, "formulas": 0, "width": 0}]
    ceiling = config["rowCeiling"]
    series_values = {
        "baseline": ("rows", [1000]),
        "5000-rows": ("rows", [5000]),
        "scale-rows": (
            "rows",
            [n for n in (1000, 2000, 4000, 8000, 16000, 32000, 50000) if n <= ceiling],
        ),
        "scale-formulas": ("formulas", [0, 1, 2, 4, 8]),
        "scale-width": ("width", [32, 64, 128, 256, 512]),
    }
    axis, values = series_values[series]
    return [{**point, axis: value} for value in values]


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


@contextmanager
def instance(password):
    container = docker(
        "run",
        "-d",
        "--cpus=2",
        "--memory=4g",
        "--memory-swap=4g",
        "-p",
        "127.0.0.1::80",
        "-e",
        "BB_ADMIN_USER_EMAIL=performance@example.com",
        "-e",
        f"BB_ADMIN_USER_PASSWORD={password}",
        "-e",
        "COUCHDB_USER=benchmark",
        "-e",
        f"COUCHDB_PASSWORD={password}",
        "-e",
        "LC_ALL=C.UTF-8",
        "-e",
        "LITELLM_READY_TIMEOUT_SECONDS=1",
        "-e",
        "LITELLM_READINESS_TIMEOUT_MS=1000",
        "budibase:performance",
    )
    try:
        port = docker("port", container, "80/tcp").split(":")[-1]
        yield container, f"http://127.0.0.1:{port}"
    finally:
        docker("rm", "-fv", container)


class MemorySampler:
    """Sample the whole instance's cgroup, including CouchDB and the publish worker."""

    def __init__(self, container):
        self.peak = self.current = self.operation_peak = 0
        self.process = subprocess.Popen(
            [
                "docker",
                "exec",
                container,
                "sh",
                "-c",
                (
                    "while read -r total < /sys/fs/cgroup/memory.current; do "
                    "inactive=$(awk '$1 == \"inactive_file\" {print $2}' /sys/fs/cgroup/memory.stat); "
                    "echo $((total - inactive)); sleep 0.5; done"
                ),
            ],
            stdout=subprocess.PIPE,
            text=True,
        )
        self.reader = threading.Thread(target=self.read, daemon=True)
        self.reader.start()

    def read(self):
        for line in self.process.stdout:
            self.current = int(line)
            self.peak = max(self.current, self.peak)
            self.operation_peak = max(self.current, self.operation_peak)

    def check(self):
        if not self.reader.is_alive() or not self.current:
            raise RuntimeError("Container memory sampling unavailable")
        if self.peak > MEMORY_BUDGET:
            raise RuntimeError("Container exceeded the benchmark memory budget")

    def close(self):
        self.process.terminate()
        self.process.wait(timeout=10)


def run_sample(playwright, browser, config, record, checkpoint):
    password = secrets.token_hex(20)
    with instance(password) as (container, url):
        context = browser.new_context(base_url=url)
        token = base64.b64encode(f"benchmark:{password}".encode()).decode()
        db = playwright.request.new_context(
            base_url=url, extra_http_headers={"Authorization": f"Basic {token}"}
        )
        sampler = MemorySampler(container)

        def couch(path, **kwargs):
            response = db.fetch(
                "/db" + path, timeout=config["deadlineSeconds"] * 1000, **kwargs
            )
            try:
                assert response.ok, (
                    f"CouchDB {path}: {response.status} {response.text()[:200]}"
                )
                return response.json()
            finally:
                response.dispose()

        try:
            for _ in range(120):
                health = docker(
                    "inspect", "--format", "{{.State.Health.Status}}", container
                )
                if health == "healthy":
                    break
                time.sleep(2)
            else:
                raise RuntimeError(f"Instance startup timed out ({health})")
            # Model provisioning is outside these fixtures. Use the server's supported
            # no-LiteLLM configuration for imports as well as publish and grid loads.
            docker("exec", container, "pm2", "stop", "litellm", "litellm-postgres")
            docker(
                "exec",
                "-e",
                "LITELLM_MASTER_KEY=",
                container,
                "pm2",
                "restart",
                "app",
                "--update-env",
            )
            docker(
                "exec",
                container,
                "curl",
                "--silent",
                "--show-error",
                "--fail",
                "--retry",
                "60",
                "--retry-connrefused",
                "--max-time",
                "5",
                "--retry-max-time",
                "120",
                "--retry-delay",
                "2",
                "http://localhost:4001/health",
            )
            sampler.peak = sampler.current
            bench = Benchmark(
                context=context,
                couch=couch,
                point=record["fixture"],
                options=config,
                record=record,
                sampler=sampler,
                checkpoint=checkpoint,
            )
            record["phase"] = "fixture setup"
            checkpoint()
            bench.setup(password)
            record["phase"] = config["scenario"]
            checkpoint()
            getattr(bench, config["scenario"].replace("-", "_"))()
            sampler.check()
        finally:
            record["sampledContainerPeakBytes"] = sampler.peak
            sampler.close()
            db.dispose()
            context.close()


def summary(report):
    config = report["options"]
    lines = [
        f"## {config['scenario']} · {config['series']}",
        "",
        f"One client, 2 container CPUs, 4 GiB memory limit. Deadline {config['deadlineSeconds']} s per operation.",
        "",
        "| Rows | Formulas | Payload B | Operation | Timed samples | Median ms (min–max) | Time ratio | Peak MiB | Median CouchDB reads / writes (ratio) |",
        "|---:|---:|---:|---|---:|---:|---:|---:|---|",
    ]
    previous = {}
    previous_work = {}
    verified = None
    for point in report["plan"]:
        samples = [s for s in report["samples"] if s["fixture"] == point]
        if not samples:
            break
        operations = {}
        for sample in samples:
            for op in sample["operations"]:
                if op["status"] == "passed":
                    operations.setdefault(op["operation"], []).append(op)
        for name, entries in operations.items():
            values = [entry["elapsedMs"] for entry in entries]
            work = []
            for counter in ("database_reads", "document_writes"):
                counts = [entry[counter] for entry in entries if counter in entry]
                if not counts:
                    work.append("—")
                    continue
                count = statistics.median(counts)
                prior = previous_work.get((name, counter))
                work.append(
                    f"{count:g} ({count / prior:.2f}×)" if prior else f"{count:g}"
                )
                previous_work[(name, counter)] = count
            peak_mib = (
                max(entry["sampledContainerPeakBytes"] for entry in entries) / 1024**2
            )
            median = statistics.median(values)
            ratio = f"{median / previous[name]:.2f}×" if previous.get(name) else "—"
            lines.append(
                f"| {point['rows']} | {point['formulas']} | {point['width']} | {name} | {len(values)} | "
                f"{median:.1f} ({min(values):.1f}–{max(values):.1f}) | {ratio} | {peak_mib:.0f} | {' / '.join(work)} |"
            )
            previous[name] = median
        if len(samples) == config["samples"] and all(
            s["status"] == "passed" for s in samples
        ):
            verified = point
        else:
            lines.extend(
                [
                    "",
                    f"First incomplete or failing fixture: `{point}`. See JSON for the last operation and error.",
                ]
            )
    lines.extend(
        [
            "",
            f"Largest fully passing fixture in this run: `{verified}`.",
            (
                "At input doublings, work ratios near 2× or 4× are consistent with linear or quadratic growth over that range. "
                "Use three samples and check the spread and operation counts before drawing a conclusion."
            ),
        ]
    )
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--plan",
        action="store_true",
        help="Validate the dispatch and print its fixture sizes",
    )
    args = parser.parse_args()
    config = options()
    plan = fixtures(config)
    if args.plan:
        print(json.dumps(plan, indent=2))
        return

    from playwright.sync_api import sync_playwright

    report = {
        "options": config,
        "plan": plan,
        "commit": os.getenv("GITHUB_SHA")
        or subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
        "runner": {
            "platform": platform.platform(),
            "image": os.getenv("ImageOS"),
            "imageVersion": os.getenv("ImageVersion"),
            "cpus": os.cpu_count(),
            "physicalMemoryBytes": os.sysconf("SC_PAGE_SIZE")
            * os.sysconf("SC_PHYS_PAGES"),
        },
        "container": {
            "cpus": 2,
            "memoryLimitBytes": MEMORY_LIMIT,
            "memoryBudgetBytes": MEMORY_BUDGET,
        },
        "samples": [],
    }

    def checkpoint():
        tmp = OUTPUT.with_suffix(".tmp")
        tmp.write_text(json.dumps(report, indent=2))
        tmp.replace(OUTPUT)

    checkpoint()
    try:
        with sync_playwright() as playwright, playwright.chromium.launch() as browser:
            for point in report["plan"]:
                for index in range(config["samples"]):
                    sample = {
                        "fixture": point,
                        "sample": index + 1,
                        "fixtureRowJsonBytes": 0,
                        "status": "running",
                        "phase": "startup",
                        "operations": [],
                    }
                    report["samples"].append(sample)
                    checkpoint()
                    try:
                        run_sample(playwright, browser, config, sample, checkpoint)
                        sample.update(status="passed", phase="complete")
                    except Exception as error:
                        sample.update(
                            status="failed", error=f"{type(error).__name__}: {error}"
                        )
                        raise
                    finally:
                        checkpoint()
    finally:
        result = summary(report)
        print(result)
        if destination := os.getenv("GITHUB_STEP_SUMMARY"):
            with open(destination, "a") as file:
                file.write(result)


if __name__ == "__main__":
    main()
