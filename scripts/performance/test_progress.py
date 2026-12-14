import io
import subprocess
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

from run import ConsoleProgress, wait_for_app


class ConsoleProgressTests(unittest.TestCase):
    def test_sample_progress_and_timing(self):
        point = {"rows": 50_000, "formulas": 16, "width": 32}
        sample = {
            "fixture": point,
            "sample": 2,
            "status": "running",
            "phase": "startup",
            "operations": [],
        }
        report = {"plan": [point], "samples": [sample], "options": {"samples": 3}}
        progress = ConsoleProgress()
        output = io.StringIO()
        with redirect_stdout(output):
            progress.update(report)
            sample["phase"] = "loading Lookup rows"
            for imported in [0, 250, 12_501, 12_751, 25_001, 37_501, 50_000]:
                sample["fixtureRowsImported"] = imported
                progress.update(report)
            sample["phase"] = "row-loading"
            operation = {"operation": "lookup grid visible", "status": "running"}
            sample["operations"].append(operation)
            progress.update(report)
            operation.update(status="passed", elapsedMs=8448.9)
            progress.update(report)
            sample.update(status="passed", phase="complete")
            progress.update(report)
            progress.update(report)

        prefix = "[Fixture 1/1 · 50,000 rows · 16 formulas · sample 2/3] "
        self.assertEqual(output.getvalue().splitlines(), [
            prefix + "Starting container and waiting for Budibase",
            *(prefix + f"Loading Lookup rows · {n}%" for n in [0, 25, 50, 75, 100]),
            prefix + "Measuring lookup grid visible",
            prefix + "lookup grid visible took 8.45 s",
            prefix + "Sample passed",
        ])

    @patch("run.subprocess.run")
    def test_transient_readiness_errors_are_captured(self, probe):
        probe.return_value = subprocess.CompletedProcess([], 0, "OK", "curl: (7) refused")
        wait_for_app("test-container")
        self.assertTrue(probe.call_args.kwargs["capture_output"])

    @patch("run.subprocess.run")
    def test_readiness_failure_reports_the_last_error(self, probe):
        probe.return_value = subprocess.CompletedProcess([], 22, "", "refused\nHTTP 503\n")
        with self.assertRaisesRegex(RuntimeError, "^App readiness check failed: HTTP 503$"):
            wait_for_app("test-container")
