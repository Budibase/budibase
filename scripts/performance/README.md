# Performance benchmarks

Run one workload on demand from **Actions → Performance benchmarks → Run workflow**, or run `yarn test:performance` locally with Docker running. The local command uses the Node version in `.nvmrc`, Yarn dependencies and Python 3.10 (pinned in `.python-version`) with `venv`. Linux also needs Chromium’s system libraries.

| Workload | Timed operation |
| --- | --- |
| `row-loading` | Open the internal lookup table in a fresh Builder browser context until its first data cell is visible. For every formula count, the fixture saves one row through Budibase, verifies any stored formula values, and seeds the remaining rows through the same CouchDB bulk-write path. This measures the read path independently of bulk formula recalculation. A separate API check verifies the first 50 sorted rows and sampled formula values. |
| `publish` | Publish the workspace with row seeding enabled. Verify the screen edit, production row count and sampled values. |
| `import-export` | Download an edited workspace archive with its rows and import it into a fresh workspace. Time export and import individually and verify the imported data. |

## Choose the fixtures

The default matrix tests **50,000, 100,000 and 200,000 rows**, each with **0, 16, 32, 64, 96 and 128 static formulas**. Every formula column uses the same JavaScript expression, `return [$("[field0]"), $("[field1]"), $("[field2]"), $("[field3]"), $("[field4]")].join("|")`. The grid reads the stored result. Row loading defaults to three independent samples per combination. Other workloads default to one. Each sample runs alone on a fresh instance with two container CPUs and 4 GiB of memory. Choose exact row and formula counts to widen a passing range or narrow a gap. The runner tests their combinations and includes intermediate sizes only when you request them.

```sh
yarn test:performance --plan
ROW_COUNTS=8000 FORMULA_COUNTS=8,12,16 SAMPLES=3 yarn test:performance
SCENARIO=publish ROW_COUNTS=1000,4000,16000 FORMULA_COUNTS=4 yarn test:performance
SCENARIO=import-export yarn test:performance
```

During a local run, the terminal shows the current fixture and sample, startup and readiness checks, row-loading progress in 25% increments, and each timed operation in seconds. If the app never becomes ready, the runner prints the final health-check error.

The target is **60 seconds of measured work per sample**. The grid and publish workloads each time one operation. The archive workload adds its export and import times. Instance startup, fixture preparation and verification run outside the timer. A completed workload over 60 seconds is recorded and the next fixture runs. If an individual operation hits its 60-second deadline or sampled working memory exceeds 3.6 GiB, the runner skips remaining fixtures with at least as many rows **and** formulas. Each skipped cell names the fixture and limit responsible. A correctness or infrastructure error stops the run. The JSON checkpoint preserves the evidence collected so far.

## Read the report

After collecting samples, `yarn test:performance` automatically builds the full report at `performance-results.html` in the repository root. In Actions, download the performance artifact and open its HTML file. Rows run down the matrix and formula columns run across it. Each measured cell shows its elapsed time or stopping reason. A dash means that combination was outside the plan. A setup limit leaves the workload time unknown. Saved measurements are evaluated against the same 60-second target when regenerating HTML. The line chart plots median operation time against formula count, with a series for each measured row count. The capacity table includes every planned row count. The companion JSON contains individual sample timings, memory and CouchDB measurements.

Run `yarn test:performance:report` to rebuild the same offline `performance-results.html` from the root checkpoint and saved runs in `.cache/performance/*.json`. A completed row-loading repeat with more samples updates the matching cells in the broader matrix when the workload settings and runner match. The sampling summary above the table shows how many samples were recorded per measured combination. The table uses the slowest sample and the chart uses the median from the same repeat. A current partial run is also shown. Before starting another benchmark, the runner saves the previous completed root checkpoint in that cache. To render a single run, pass its JSON path explicitly.

For support figures, repeat the specific candidate size and the first missed size with `SAMPLES=3` on representative hardware. Quote the tested workload, table shape, formula type, concurrency and time target alongside the largest verified size.
