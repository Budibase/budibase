"""Dispatch one performance scenario at a time against the checked-out branch image."""

import argparse
import base64
import json
import os
import platform
import secrets
import subprocess
import threading
import time
from contextlib import contextmanager
from pathlib import Path

from capacity import TIMEOUT_SECONDS, boundaries
from report import archive_previous_run, write_full_report
from scenarios import Benchmark, BudgetExceeded

OUTPUT = Path("performance-results.json")
MEMORY_LIMIT = 4 * 1024**3
MEMORY_BUDGET = int(MEMORY_LIMIT * 0.9)


def options():
    scenario = os.getenv("SCENARIO", "row-loading")
    default_samples = 3 if scenario == "row-loading" else 1
    return {
        "scenario": scenario,
        "series": "capacity",
        "rowCounts": sorted(
            {int(n) for n in os.getenv("ROW_COUNTS", "50000,100000,200000").split(",")}
        ),
        "formulaCounts": sorted(
            {int(n) for n in os.getenv("FORMULA_COUNTS", "0,16,32,64,96,128").split(",")}
        ),
        "formulaType": "static",
        "samples": int(os.getenv("SAMPLES") or default_samples),
        "deadlineSeconds": TIMEOUT_SECONDS,
        "targetSeconds": TIMEOUT_SECONDS,
    }


def fixtures(config):
    if config["scenario"] not in ("row-loading", "publish", "import-export"):
        raise ValueError("Choose row-loading, publish, or import-export")
    if min(config["rowCounts"]) < 50:
        raise ValueError("ROW_COUNTS must contain sizes of at least 50")
    if min(config["formulaCounts"]) < 0:
        raise ValueError("FORMULA_COUNTS must contain nonnegative counts")
    if config["samples"] < 1:
        raise ValueError("SAMPLES must be positive")
    return [
        {"rows": rows, "formulas": count, "width": 32}
        for count in config["formulaCounts"]
        for rows in config["rowCounts"]
    ]


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def wait_for_app(container):
    probe = subprocess.run(
        [
            "docker", "exec", container, "curl", "--silent", "--show-error", "--fail",
            "--retry", "60", "--retry-all-errors", "--max-time", "5",
            "--retry-max-time", "120", "--retry-delay", "2",
            "http://localhost:4001/health",
        ],
        capture_output=True,
        text=True,
    )
    if probe.returncode:
        errors = probe.stderr.strip().splitlines()
        reason = errors[-1] if errors else f"exit code {probe.returncode}"
        raise RuntimeError(f"App readiness check failed: {reason}")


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
            raise BudgetExceeded(
                f"Peak working set {self.peak / 1024**3:.2f} GiB exceeded the "
                f"{MEMORY_BUDGET / 1024**3:.2f} GiB budget"
            )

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
                if not response.ok:
                    raise RuntimeError(
                        f"CouchDB {path}: HTTP {response.status} {response.text()[:200]}"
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
            record["phase"] = "waiting for app readiness after restart"
            checkpoint()
            wait_for_app(container)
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
        f"## {config['scenario']} capacity",
        "",
        f"One client, 2 CPUs, 4 GiB. Target {TIMEOUT_SECONDS} s total measured time per sample.",
        "",
        "Cells show the slowest sample or the outcome. A dash marks an unselected combination.",
    ]
    lanes = boundaries(report=report)
    for width in sorted({width for _, width in lanes}):
        formulas = sorted(count for count, w in lanes if w == width)
        headings = [f"{n:,} {'formula' if n == 1 else 'formulas'}" for n in formulas]
        lines.extend(
            [
                "",
                f"**{width:,}-byte payload field**",
                "",
                "| Lookup rows | " + " | ".join(headings) + " |",
                "|" + "---:|" * (1 + len(formulas)),
            ]
        )
        matrix = {
            (size, count): reason.removesuffix(" total")
            if status == "Passed"
            else status
            for count in formulas
            for size, status, reason in lanes[count, width]
        }
        for size in sorted({size for size, _ in matrix}):
            cells = [matrix.get((size, count), "—") for count in formulas]
            lines.append(f"| {size:,} | " + " | ".join(cells) + " |")
    lines.extend(
        [
            "",
            "Open performance-results.html for the capacity table and timing chart.",
        ]
    )
    return "\n".join(lines) + "\n"


def run_fixture(*, playwright, browser, config, point, report, checkpoint):
    from playwright.sync_api import TimeoutError as BrowserTimeout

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
            sample.update(status="failed", error=f"{type(error).__name__}: {error}")
            last = sample["operations"][-1] if sample["operations"] else {}
            if isinstance(error, BudgetExceeded):
                where = sample["phase"]
                if last.get("status") == "failed":
                    where = sample["limitOperation"] = last["operation"]
                sample["limit"] = f"{where} · {error}"
            elif isinstance(error, BrowserTimeout) and sample["phase"] in (
                "creating lookup table",
                "loading Lookup rows",
                "creating lookup formula columns",
            ):
                sample["limit"] = f"Fixture setup · {sample['phase']} hit the deadline"
            elif isinstance(error, BrowserTimeout) and last.get("status") == "failed":
                sample["limit"] = f"{last['operation']} hit the deadline"
                sample["limitOperation"] = last["operation"]
            else:
                raise
        finally:
            checkpoint()
        if sample["status"] == "failed":
            return sample
    return sample


def sweep(*, report, measure):
    hard_limits = []
    for point in report["plan"]:
        for sample in hard_limits:
            previous = sample["fixture"]
            if (
                point["rows"] >= previous["rows"]
                and point["formulas"] >= previous["formulas"]
            ):
                report["skipped"].append(
                    {
                        "fixture": point,
                        "reason": (
                            f"{previous['rows']:,} rows with {previous['formulas']} formulas: {sample['limit']}"
                        ),
                    }
                )
                break
        else:
            sample = measure(point)
            if sample["status"] == "failed" and sample.get("limit"):
                hard_limits.append(sample)


class ConsoleProgress:
    def __init__(self):
        self.last_update = None

    def update(self, report):
        if not report["samples"]:
            return
        sample = report["samples"][-1]
        point = sample["fixture"]
        phase = sample["phase"]
        operations = sample["operations"]
        if sample["status"] == "failed":
            message = f"Failed during {phase} · {sample.get('limit') or sample['error']}"
        elif sample["status"] == "passed":
            message = "Sample passed"
        elif phase == "startup":
            message = "Starting container and waiting for Budibase"
        elif operations:
            op = operations[-1]
            message = f"Measuring {op['operation']}"
            if op["status"] == "passed":
                message = f"{op['operation']} took {op['elapsedMs'] / 1000:.2f} s"
        elif phase == "loading Lookup rows":
            imported = sample.get("fixtureRowsImported", 0)
            milestone = 25 * (4 * imported // point["rows"])
            message = f"Loading Lookup rows · {milestone}%"
        else:
            message = phase[0].upper() + phase[1:]

        update = (len(report["samples"]), message)
        if update != self.last_update:
            fixture = report["plan"].index(point) + 1
            print(
                f"[Fixture {fixture}/{len(report['plan'])} · {point['rows']:,} rows · "
                f"{point['formulas']} formulas · sample {sample['sample']}/"
                f"{report['options']['samples']}] {message}",
                flush=True,
            )
            self.last_update = update


def physical_memory_bytes():
    try:
        page_size = os.sysconf("SC_PAGE_SIZE")
        pages = os.sysconf("SC_PHYS_PAGES")
    except (AttributeError, OSError, ValueError):
        return None
    return page_size * pages if page_size > 0 and pages > 0 else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--plan",
        action="store_true",
        help="Validate the dispatch and print its fixture sizes",
    )
    parser.add_argument("--progress", action="store_true", help="Print live sample progress")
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
            "physicalMemoryBytes": physical_memory_bytes(),
        },
        "container": {
            "cpus": 2,
            "memoryLimitBytes": MEMORY_LIMIT,
            "memoryBudgetBytes": MEMORY_BUDGET,
        },
        "completed": False,
        "skipped": [],
        "samples": [],
    }

    progress = ConsoleProgress() if args.progress else None

    def checkpoint():
        tmp = OUTPUT.with_suffix(".tmp")
        tmp.write_text(json.dumps(report, indent=2))
        tmp.replace(OUTPUT)
        if progress:
            progress.update(report)

    archive_previous_run(OUTPUT)
    checkpoint()
    try:
        with sync_playwright() as playwright, playwright.chromium.launch() as browser:

            def measure(point):
                return run_fixture(
                    playwright=playwright,
                    browser=browser,
                    config=config,
                    point=point,
                    report=report,
                    checkpoint=checkpoint,
                )

            sweep(report=report, measure=measure)
            report["completed"] = True
            checkpoint()
    finally:
        if progress:
            skipped = len(report["skipped"])
            if skipped:
                print(f"Skipped {skipped} fixture(s) after reaching a capacity limit.", flush=True)
            print("Generating performance-results.html…", flush=True)
        write_full_report(OUTPUT)
        result = summary(report)
        print(result)
        if destination := os.getenv("GITHUB_STEP_SUMMARY"):
            with open(destination, "a") as file:
                file.write(result)


if __name__ == "__main__":
    main()
