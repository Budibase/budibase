# Performance benchmarks

In GitHub Actions, select **Performance benchmarks → Run workflow**, choose the branch, and select one scenario. The default uses one browser client and a 1,000-row lookup table with a static JavaScript formula over five text fields. A separate 50-row table stays fixed. Each sample gets a fresh local Budibase instance capped at two CPUs and 4 GiB. AI model provisioning is disabled for these fixtures.

| Scenario        | Measured operations                                                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `row-loading`   | Sorted 50-row pages, filters, navigation to a visible Builder grid cell, revisiting a small table, and grid loads after schema edits                     |
| `publish`       | Table seed, publishing an unrelated schema edit, a screen-only publish, and publishing a changed static formula                                          |
| `seed-recovery` | Resume after a deliberate partial write in the second seed batch, verify production IDs, and publish again                                               |
| `import-export` | Download through the Builder export dialog and import into a fresh workspace. Select edited, published, encrypted, rows excluded, or an empty workspace. |

Use **baseline** or **5000-rows** for individual fixtures. **scale-rows** doubles from 1,000 to the selected ceiling, with 50,000 as an optional final point after 32,000. **scale-formulas** varies formula count from 0 to 8 at 1,000 rows for publish or row loading. Set a fixed formula count on a row series to check a combined row/column workload. Select static or dynamic for row loading. **scale-width** varies the lookup table’s payload field from 32 to 512 ASCII bytes for archive tests. The other fixture fields stay fixed.

## Run locally

From the branch checkout, use the Node version in `.nvmrc`, install dependencies with `yarn install --frozen-lockfile`, and start Docker. The command also needs Python 3 with `venv`. On Linux, Chromium's system libraries must be installed. Playwright can install them with `python -m playwright install-deps chromium` from an environment with the dependencies in [requirements.txt](requirements.txt).

```sh
yarn test:performance
SCENARIO=publish SERIES=scale-rows ROW_CEILING=2000 SAMPLES=3 yarn test:performance
```

The command builds the Docker image from your checkout and runs the same benchmark against a disposable instance. It uses a temporary Python environment and Playwright caches Chromium for subsequent runs. The summary prints in the terminal and the detailed results go to `performance-results.json` at the repository root. Each run overwrites that file.

Use `yarn test:performance --plan` to print the selected fixture sizes without building the image or starting Docker. Use the same environment variables as the workflow to change the scenario (`SCENARIO`), scaling series (`SERIES`), row ceiling (`ROW_CEILING`), formula settings (`FORMULA_COUNT` and `FORMULA_TYPE`), export variant (`ARCHIVE`), sample count (`SAMPLES`), or operation deadline (`DEADLINE_SECONDS`).

## Interpreting a run

The Actions summary compares each operation with the preceding fixture size. The JSON artifact contains individual samples, deadlines, host resources, commit, and measurements. Memory is the sampled container working set, including the database and app processes, excluding inactive file cache and the external browser. CouchDB read/write counters cover the isolated node over the measurement interval. The publish scenario also counts lookup rows whose revisions changed. Publish timings cover the end-to-end request. Formula evaluation can take time even when every stored value stays the same. First visits and revisits appear as separate operations.

Use three independent samples when establishing a support figure. A workload that doubles in size and takes roughly 2× the reads at several consecutive points shows linear growth in reads over that range. Check elapsed time and its spread separately. A first failure marks a boundary to investigate. The artifact records whether it was a timeout, incorrect data, a memory-budget failure, or fixture setup.

Record support results as **verified through** a size, with the operation, dataset shape, page size, formula count/type, concurrency, hardware, version and latency budget. Loading one page from 50,000 rows and recalculating a formula on 50,000 rows need separate figures. Validate Cloud capacity claims on representative Cloud hardware.
