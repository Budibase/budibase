"""Performance scenarios against a fresh Budibase single-image instance."""

import base64
import json
import re
from contextlib import contextmanager, suppress
from pathlib import Path
from time import monotonic
from urllib.parse import urlsplit
from uuid import uuid4


def text_field(name):
    return {"name": name, "type": "string"}


def row(index, width):
    return {
        **{f"field{i}": f"f{i}-{index:06}" for i in range(11)},
        "payload": "x" * width,
    }


def search_value(index):
    return "|".join(f"f{i}-{index:06}" for i in range(5))


def formula_binding(suffix=""):
    fields = ",".join(f'$("[field{i}]")' for i in range(5))
    expression = f'return [{fields}].join("|") + {json.dumps(suffix)}'
    encoded = base64.b64encode(expression.encode()).decode()
    return '{{ js "' + encoded + '" }}'


class BudgetExceeded(RuntimeError):
    pass


class Benchmark:
    def __init__(self, *, context, couch, point, options, record, sampler, checkpoint):
        self.context = context
        self.couch = couch
        self.point = point
        self.options = options
        self.record = record
        self.sampler = sampler
        self.checkpoint = checkpoint
        self.workspace = None
        self.csrf = ""
        self.timeout = options["deadlineSeconds"] * 1000

    def request(self, method, path, *, workspace=None, raw=False, **kwargs):
        headers = {"x-csrf-token": self.csrf}
        if workspace or self.workspace:
            headers["x-budibase-app-id"] = workspace or self.workspace
        response = self.context.request.fetch(
            path, method=method, headers=headers, timeout=self.timeout, **kwargs
        )
        try:
            if not response.ok:
                raise RuntimeError(
                    f"{method} {path}: HTTP {response.status} {response.text()[:400]}"
                )
            if raw:
                return response.body()
            return (
                response.json()
                if "json" in response.headers.get("content-type", "")
                else None
            )
        finally:
            response.dispose()

    @contextmanager
    def measure(self, name):
        result = {"operation": name, "status": "running"}
        self.record["operations"].append(result)
        self.checkpoint()
        self.sampler.check()
        before = self.couch("/_node/_local/_stats/couchdb", params={"flush": "true"})
        self.sampler.operation_peak = self.sampler.current
        started = monotonic()
        try:
            yield result
            if monotonic() - started > self.timeout / 1000:
                raise BudgetExceeded("Exceeded operation deadline")
            self.sampler.check()
            result["status"] = "passed"
        finally:
            result["elapsedMs"] = round((monotonic() - started) * 1000, 1)
            if result["status"] == "running":
                result["status"] = "failed"
            result["sampledContainerPeakBytes"] = self.sampler.operation_peak
            self.checkpoint()
        after = self.couch("/_node/_local/_stats/couchdb", params={"flush": "true"})
        for counter in ("document_inserts", "document_writes", "database_reads"):
            if counter in before and counter in after:
                result[counter] = after[counter]["value"] - before[counter]["value"]
        self.checkpoint()

    def setup(self, password):
        self.request(
            "POST",
            "/api/global/auth/default/login",
            data={"username": "performance@example.com", "password": password},
        )
        self.csrf = self.request("GET", "/api/global/self")["csrfToken"]
        app = self.request(
            "POST", "/api/applications", data={"name": "Performance fixture"}
        )
        self.workspace = app["appId"]
        self.prod = self.workspace.replace("app_dev_", "app_", 1)
        self.record["version"] = app.get("version")
        navigation = self.request(
            "POST",
            "/api/workspaceApp",
            data={"name": "Benchmark", "url": "/benchmark", "disabled": False},
        )
        self.screen = self.request(
            "POST",
            "/api/screens",
            data={
                "workspaceAppId": navigation["workspaceApp"]["_id"],
                "name": "Published screen",
                "layoutId": "layout_private_master",
                "routing": {"route": "/", "roleId": "BASIC"},
                "props": {
                    "_component": "@budibase/standard-components/container",
                    "_id": "benchmark-root",
                    "_children": [
                        {
                            "_id": "benchmark-heading",
                            "_component": "@budibase/standard-components/heading",
                            "_instanceName": "Heading",
                            "text": "Benchmark screen content",
                            "_styles": {},
                            "_children": [],
                        }
                    ],
                    "_styles": {},
                },
            },
        )
        self.publish_workspace()
        self.lookup = self.create_table(
            "Lookup", self.point["rows"], self.point["formulas"]
        )

    def create_table(self, name, size, formulas):
        schema = {key: text_field(key) for key in row(0, 0)}
        columns = {
            f"search{i}": {
                "type": "formula",
                "name": f"search{i}",
                "formulaType": self.options["formulaType"],
                "formula": formula_binding(),
                "responseType": "string",
            }
            for i in range(formulas)
        }
        schema_first = self.options["scenario"] == "row-loading"
        if schema_first:
            schema.update(columns)
            self.record["phase"] = "creating lookup table"
            self.checkpoint()
        table = self.request(
            "POST",
            "/api/tables",
            data={
                "name": name,
                "type": "table",
                "sourceType": "internal",
                "sourceId": "bb_internal",
                "primaryDisplay": "field0",
                "schema": schema,
            },
        )
        self.record["phase"] = f"loading {name} rows"
        self.checkpoint()
        if schema_first and formulas:
            self.seed_stored_formulas(
                table_id=table["_id"], size=size, formulas=formulas
            )
        else:
            for start in range(0, size, 250):
                self.sampler.check()
                rows = [
                    row(i, self.point["width"])
                    for i in range(start, min(start + 250, size))
                ]
                self.request(
                    "POST",
                    f"/api/tables/{table['_id']}/import",
                    data={"rows": rows, "identifierFields": []},
                )
                self.record["fixtureRowJsonBytes"] += sum(
                    len(json.dumps(r, separators=(",", ":"))) for r in rows
                )
                self.record["fixtureRowsImported"] = start + len(rows)
                self.checkpoint()
        self.sampler.check()
        if formulas and not schema_first:
            self.record["phase"] = "creating lookup formula columns"
            self.checkpoint()
            self.edit_table(table["_id"], columns)
            self.sampler.check()
        self.record["phase"] = "fixture setup"
        return table["_id"]

    def seed_stored_formulas(self, *, table_id, size, formulas):
        # Row loading measures an existing table. Use a real saved document as
        # the template: the bulk table import does not populate static formula values.
        first = self.request(
            "POST", f"/api/{table_id}/rows", data=row(0, self.point["width"])
        )
        template = self.couch(f"/{self.workspace}/{first['_id']}")
        for column in range(formulas):
            assert template[f"search{column}"] == search_value(0)
        del template["_rev"]
        doc_bytes = len(json.dumps(template, separators=(",", ":")).encode())
        self.record["fixtureRowJsonBytes"] = doc_bytes
        self.record["fixtureRowsImported"] = 1
        batch_size = min(250, max(1, 1024**2 // doc_bytes))
        for start in range(1, size, batch_size):
            self.sampler.check()
            docs = []
            for index in range(start, min(start + batch_size, size)):
                value = search_value(index)
                docs.append(
                    {
                        **template,
                        **row(index, self.point["width"]),
                        "_id": f"ro_{table_id}_{uuid4().hex}",
                        **{f"search{column}": value for column in range(formulas)},
                    }
                )
            result = self.couch(
                f"/{self.workspace}/_bulk_docs", method="POST", data={"docs": docs}
            )
            assert len(result) == len(docs) and all(item.get("ok") for item in result)
            self.record["fixtureRowJsonBytes"] += sum(
                len(json.dumps(doc, separators=(",", ":"))) for doc in docs
            )
            self.record["fixtureRowsImported"] = start + len(docs)
            self.checkpoint()

    def edit_table(self, table, columns):
        definition = self.request("GET", f"/api/tables/{table}")
        definition["schema"].update(columns)
        self.request("POST", "/api/tables", data=definition)

    def search(self, table, **params):
        return self.request(
            "POST",
            f"/api/{table}/search",
            raw=True,
            data={
                "sort": "field0",
                "sortOrder": "ascending",
                "sortType": "string",
                "paginate": True,
                "limit": 50,
                **params,
            },
        )

    def row_loading(self):
        from playwright.sync_api import Error as BrowserError

        page = self.context.new_page()
        page.set_default_timeout(self.timeout)
        failed_searches = []
        search_path = f"/api/{self.lookup}/search"

        def observe(response):
            if response.status >= 400 and urlsplit(response.url).path == search_path:
                failed_searches.append(response)

        page.on("response", observe)
        try:
            with self.measure("lookup grid visible"):
                deadline = monotonic() + self.timeout / 1000
                page.goto(
                    f"/builder/workspace/{self.workspace}/data/table/{self.lookup}",
                    wait_until="domcontentloaded",
                )
                page.locator(".text-cell .value").filter(
                    has_text=re.compile(r"^\s*f0-\d{6}\s*$")
                ).first.wait_for(
                    state="visible", timeout=max(1, (deadline - monotonic()) * 1000)
                )
        except Exception:
            if failed_searches:
                last = failed_searches[-1]
                message = f"Row search returned HTTP {last.status}"
                self.record["gridSearchError"] = message
                with suppress(BrowserError):
                    self.record["gridSearchError"] = f"{message} · {last.text()[:400]}"
            raise
        finally:
            page.close()
        rows = json.loads(self.search(self.lookup))["rows"]
        assert [r["field0"] for r in rows] == [row(i, 0)["field0"] for i in range(50)]
        for index in (0, 49):
            for column in range(self.point["formulas"]):
                assert rows[index][f"search{column}"] == search_value(index)

    def publish_workspace(self, *, seed=False):
        self.request(
            "POST",
            f"/api/applications/{self.workspace}/publish",
            data={"seedProductionTables": seed},
        )

    def rename_screen(self):
        self.request(
            "POST", "/api/screens", data={**self.screen, "name": "Edited screen"}
        )

    def check_screen(self, workspace, name):
        screens = self.request("GET", "/api/screens", workspace=workspace)
        screen = next((s for s in screens if s["name"] == name), None)
        assert screen, f"Missing {name}"
        return screen

    def documents(self, workspace, table):
        prefix = "ro_" + table + "_"
        return self.couch(
            f"/{workspace}/_all_docs",
            params={
                "startkey": json.dumps(prefix),
                "endkey": json.dumps(prefix + "\uffff"),
                "include_docs": "true",
            },
        )["rows"]

    def verify_rows(self, workspace, table, count, formulas=0):
        docs = self.documents(workspace, table)
        assert len(docs) == count, f"Expected {count} rows, got {len(docs)}"
        if count:
            ordered = sorted((r["doc"] for r in docs), key=lambda r: r["field0"])
            for i in [0, count // 2, count - 1]:
                assert ordered[i]["field0"] == row(i, 0)["field0"]
                for column in range(formulas):
                    assert ordered[i][f"search{column}"] == search_value(i)

    def publish(self):
        self.rename_screen()
        with self.measure("publish workspace and seed rows"):
            self.publish_workspace(seed=True)
        self.check_screen(self.prod, "Edited screen")
        self.verify_rows(
            self.prod, self.lookup, self.point["rows"], self.point["formulas"]
        )

    def import_export(self):
        self.rename_screen()
        fields = {"name": "Imported fixture"}
        page = self.context.new_page()
        page.set_default_timeout(self.timeout)
        page.goto(
            f"/builder/workspace/{self.workspace}/home", wait_until="domcontentloaded"
        )
        # The single-workspace plan exposes the export dialog through Settings.
        page.locator(".nav").hover()
        page.get_by_text("Settings", exact=True).click()
        page.get_by_role("button", name="Export latest edited workspace").click()
        page.locator(".spectrum-Switch", has_text="Encrypt my export").get_by_role(
            "checkbox"
        ).uncheck()
        with self.measure("download workspace archive") as result:
            with page.expect_download() as download:
                page.get_by_role("button", name="Export latest", exact=True).click()
            archive = Path(download.value.path()).read_bytes()
            result["archiveBytes"] = len(archive)
            assert archive
        page.close()
        # The disposable self-hosted instance permits one workspace.
        self.request("DELETE", f"/api/applications/{self.workspace}")
        self.workspace = None
        fields["fileToImport"] = {
            "name": "workspace.tar.gz",
            "mimeType": "application/gzip",
            "buffer": archive,
        }
        with self.measure("import workspace archive"):
            imported = self.request("POST", "/api/applications", multipart=fields)
        self.workspace = imported["appId"]
        self.check_screen(self.workspace, "Edited screen")
        tables = {t["name"]: t["_id"] for t in self.request("GET", "/api/tables")}
        self.verify_rows(
            self.workspace, tables["Lookup"], self.point["rows"], self.point["formulas"]
        )
