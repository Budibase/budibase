import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from xml.etree import ElementTree

from capacity import assess, assess_operation, boundaries, capacity_range
from report import archive_previous_run, capacity_tables, full_report_inputs, matrix_sections, render_reports, timing_chart
from run import fixtures, options, summary, sweep


class CapacityTests(unittest.TestCase):
    def setUp(self):
        counts = {"ROW_COUNTS": "1000,8000", "FORMULA_COUNTS": "0,8", "SAMPLES": "1"}
        with patch.dict("os.environ", counts, clear=True):
            self.config = options()
        self.plan = fixtures(self.config)
        self.point = self.plan[0]
        self.report = {
            "options": self.config,
            "plan": self.plan,
            "samples": [],
            "skipped": [],
        }

    def test_full_report_keeps_the_grid_and_the_latest_repeat(self):
        grid = {**self.report, "completed": True}
        repeat = {
            **grid,
            "options": {**self.config, "rowCounts": [8000], "samples": 3},
            "plan": [self.plan[-1]],
        }
        with TemporaryDirectory() as directory:
            current = Path(directory) / "performance-results.json"
            for run in (grid, repeat):
                current.write_text(json.dumps(run))
                archive_previous_run(current)
            latest = {**repeat, "commit": "new-build"}
            current.write_text(json.dumps(latest))
            self.assertEqual(full_report_inputs(current), [grid, latest])

    def test_repeat_replaces_only_the_matching_matrix_timings(self):
        grid = {
            **self.report, "completed": True, "commit": "original",
            "container": {"cpus": 2, "memoryBudgetBytes": 100, "memoryLimitBytes": 120},
            "runner": {"platform": "test"},
        }
        def sample(point, ms):
            return {
                "fixture": point, "status": "passed",
                "operations": [{"operation": "load", "status": "passed", "elapsedMs": ms}],
            }

        grid["samples"] = [sample(point, 12000) for point in self.plan]
        point = self.plan[-1]
        repeat = {
            **grid, "commit": "repeat", "plan": [point],
            "options": {**self.config, "rowCounts": [point["rows"]],
                        "formulaCounts": [point["formulas"]], "samples": 3},
            "samples": [sample(point, ms) for ms in (1000, 2000, 3000)],
        }
        html = render_reports([repeat, grid])
        self.assertEqual(html.count('class="run"'), 1)
        self.assertEqual(html.count("12.00 s total"), 3)
        self.assertIn("3.00 s total", html)
        self.assertIn('data-time="2.00 s"', html)
        self.assertIn("1 or 3 samples per measured combination", html)
        self.assertIn("<b>Passed</b><small>3.00 s total</small></td>", html)

    def test_three_sample_grid_supersedes_older_grid_and_targeted_repeat(self):
        grid = {
            **self.report, "completed": True, "runner": {}, "container": {},
            "samples": [{"fixture": point} for point in self.plan],
        }
        three_sample_grid = {
            **grid,
            "options": {**self.config, "samples": 3},
            "samples": [{"fixture": point} for point in self.plan for _ in range(3)],
        }
        targeted = {
            **three_sample_grid,
            "plan": [self.point],
            "samples": [{"fixture": self.point} for _ in range(3)],
        }
        self.assertEqual(
            matrix_sections([targeted, grid, three_sample_grid]),
            [(three_sample_grid, {})],
        )

    def test_default_matrix(self):
        with patch.dict("os.environ", {}, clear=True):
            config = options()
        self.assertEqual(config["samples"], 3)
        self.assertEqual(config["rowCounts"], [50000, 100000, 200000])
        self.assertEqual(config["formulaCounts"], [0, 16, 32, 64, 96, 128])

    def test_formula_counts_are_equally_spaced_on_the_chart(self):
        plan = [
            {"rows": 50000, "formulas": count, "width": 32}
            for count in (0, 16, 32, 64, 96, 128)
        ]
        chart = timing_chart(
            plan=plan,
            measurements=[(point, "lookup grid visible", 1) for point in plan],
            timeouts={},
            deadline=60,
        )
        points = ElementTree.fromstring(f"<figure>{chart}</figure>").findall(".//circle")
        positions = [float(point.attrib["cx"]) for point in points]
        self.assertEqual(len(positions), len(plan))
        gaps = [b - a for a, b in zip(positions, positions[1:])]
        self.assertGreater(min(gaps), 0)
        self.assertAlmostEqual(max(gaps), min(gaps), places=1)

    def sample(self, times):
        sample = {
            "fixture": self.point,
            "status": "passed",
            "operations": [
                {"operation": name, "status": "passed", "elapsedMs": elapsed}
                for name, elapsed in times.items()
            ],
        }
        self.report["samples"].append(sample)
        return sample

    def test_latency_miss_still_measures_every_selected_combination(self):
        measured = []

        def measure(point):
            measured.append((point["rows"], point["formulas"]))
            return {
                "fixture": point,
                "status": "passed",
                "limit": "lookup grid visible · 3.2 s",
            }

        sweep(report=self.report, measure=measure)
        self.assertEqual(measured, [(1000, 0), (8000, 0), (1000, 8), (8000, 8)])

    def test_hard_limit_skips_only_equal_or_heavier_combinations(self):
        measured = []

        def measure(point):
            measured.append((point["rows"], point["formulas"]))
            if point["rows"] == 8000:
                return {"fixture": point, "status": "failed", "limit": "memory budget"}
            return {"fixture": point, "status": "passed"}

        sweep(report=self.report, measure=measure)
        self.assertEqual(measured, [(1000, 0), (8000, 0), (1000, 8)])
        self.assertEqual(
            assess(point=self.plan[-1], report=self.report),
            ("Skipped", "8,000 rows with 0 formulas: memory budget"),
        )

    def test_archived_grid_view_explains_why_a_larger_size_is_missing(self):
        self.report.pop("skipped")
        self.sample({"lookup": 100, "control": 4700})["limit"] = (
            "small grid visible · 4.70 s"
        )
        status, reason = assess_operation(
            point=self.plan[1], report=self.report, name="lookup"
        )
        self.assertEqual(
            (status, reason),
            ("Untested", "Earlier stop at 1,000 rows · small grid visible · 4.70 s"),
        )

    def test_slowest_sample_controls_the_boundary(self):
        self.config["samples"] = 3
        for export, imported in ((40000, 5000), (5000, 40000), (31000, 31000)):
            self.sample({"export": export, "import": imported})
        self.assertEqual(
            assess(point=self.point, report=self.report),
            ("Over budget", "62.00 s total"),
        )
        self.assertEqual(
            assess_operation(point=self.point, report=self.report, name="export")[0],
            "Passed",
        )

    def test_repetitions_are_independent_at_the_timeout_boundary(self):
        self.config["samples"] = 2
        self.sample({"export": 45000, "import": 15000})
        self.sample({"export": 15000, "import": 45000})
        self.assertEqual(
            assess(point=self.point, report=self.report), ("Passed", "60.00 s total")
        )

    def test_archived_latency_miss_is_reassessed_from_completed_timings(self):
        self.config["targetSeconds"] = 3
        self.sample({"lookup": 4299.2})["limit"] = "lookup grid visible · 4.30 s"
        self.assertEqual(
            assess(point=self.point, report=self.report), ("Passed", "4.30 s total")
        )

    def test_failed_setup_still_blocks_a_pass(self):
        self.sample({}).update(status="failed", limit="Fixture setup hit the deadline")
        self.assertEqual(
            assess(point=self.point, report=self.report),
            ("Setup limit", "Fixture setup hit the deadline"),
        )

    def test_errors_and_missing_repetitions_do_not_establish_capacity(self):
        self.config["samples"] = 3
        self.sample({"lookup": 100})
        self.assertEqual(assess(point=self.point, report=self.report)[0], "Incomplete")
        self.report["samples"][0].update(status="failed", error="incorrect rows")
        self.assertEqual(assess(point=self.point, report=self.report)[0], "Error")
        self.assertEqual(
            capacity_range(cells=boundaries(report=self.report)[0, 32], unit="rows"),
            "No passing size measured",
        )

    def test_sparse_matrix_distinguishes_setup_limits_from_unselected_points(self):
        self.report["plan"] = [self.plan[0], self.plan[-1]]
        self.sample({"lookup": 100})
        self.report["samples"].append(
            {
                "fixture": self.plan[-1],
                "status": "failed",
                "phase": "creating lookup formula columns",
                "limit": "Fixture setup hit the deadline",
                "operations": [],
            }
        )
        matrix = capacity_tables(report=self.report)
        self.assertEqual(matrix.count('aria-label="Not selected"'), 2)
        self.assertIn("<b>Setup limit</b>", matrix)
        self.assertIn("8,000 rows setup limit", matrix)
        operation_matrix = capacity_tables(report=self.report, operation="lookup")
        self.assertIn("8,000 rows setup limit", operation_matrix)
        actions = summary(self.report)
        self.assertIn("| Lookup rows | 0 formulas | 8 formulas |", actions)
        self.assertIn("| 1,000 | 0.10 s | — |", actions)
        self.assertIn("| 8,000 | — | Setup limit |", actions)

    def test_an_untested_ceiling_does_not_become_a_measured_limit(self):
        self.sample({"lookup": 100})
        cells = boundaries(report=self.report)[0, 32]
        self.assertEqual(
            capacity_range(cells=cells, unit="rows"),
            "At least 1,000 rows. Upper limit unmeasured",
        )

    def test_repeat_identifies_row_search_error_behind_a_grid_timeout(self):
        self.config["samples"] = 2
        self.sample({}).update(status="failed", limit="grid hit the deadline")
        self.sample({}).update(
            status="failed",
            limit="grid hit the deadline",
            gridSearchError="Row search returned HTTP 500",
        )
        self.assertEqual(
            assess(point=self.point, report=self.report),
            (
                "Grid error",
                "2/2 samples failed · grid hit the deadline · Row search returned HTTP 500",
            ),
        )
