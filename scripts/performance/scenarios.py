"""Performance scenarios against a fresh Budibase single-image instance."""

import base64
import json
import re
from contextlib import contextmanager
from pathlib import Path
from time import monotonic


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
            assert monotonic() - started <= self.timeout / 1000, (
                f"{name} exceeded deadline"
            )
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
        if self.options["archive"] == "empty":
            return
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
        self.small = self.create_table("Small", 50, 0)
        self.lookup = self.create_table(
            "Lookup", self.point["rows"], self.point["formulas"]
        )

    def create_table(self, name, size, formulas):
        schema = {key: text_field(key) for key in row(0, 0)}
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
        for start in range(0, size, 250):
            self.sampler.check()
            rows = [
                row(i, self.point["width"] if name == "Lookup" else 32)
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
        if formulas:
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
            self.edit_table(table["_id"], columns)
        return table["_id"]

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

    def grid(self, page, table, name):
        with self.measure(name):
            page.goto(
                f"/builder/workspace/{self.workspace}/data/table/{table}",
                wait_until="domcontentloaded",
            )
            # The grid's default order is independent of our API sort.
            page.locator(".text-cell .value").filter(
                has_text=re.compile(r"^\s*f0-\d{6}\s*$")
            ).first.wait_for(state="visible")

    def row_loading(self):
        page = self.context.new_page()
        page.set_default_timeout(self.timeout)
        for table, label in [
            (self.small, "small"),
            (self.lookup, "lookup"),
            (self.small, "small-revisit"),
        ]:
            with self.measure(f"{label} first API page") as result:
                body = self.search(table)
                result["responseBytes"] = len(body)
                data = json.loads(body)
                assert [r["field0"] for r in data["rows"]] == [
                    row(i, 0)["field0"] for i in range(50)
                ]
                if table == self.lookup:
                    bookmark = data["bookmark"]
                    first_ids = {r["_id"] for r in data["rows"]}
                    if self.point["formulas"]:
                        assert data["rows"][0]["search0"] == search_value(0)
            self.grid(page, table, f"{label} grid visible")
        with self.measure("lookup second API page") as result:
            body = self.search(self.lookup, bookmark=bookmark)
            result["responseBytes"] = len(body)
            rows = json.loads(body)["rows"]
            assert [r["field0"] for r in rows] == [
                row(i, 0)["field0"] for i in range(50, 100)
            ]
            assert first_ids.isdisjoint(r["_id"] for r in rows)
        last = self.point["rows"] - 1
        filters = {"field0": row(last, 0)["field0"]}
        if self.point["formulas"] and self.options["formulaType"] == "static":
            filters["search0"] = search_value(last)
        for field, value in filters.items():
            with self.measure(f"lookup API page filtered by {field}") as result:
                body = self.search(self.lookup, query={"equal": {field: value}})
                result["responseBytes"] = len(body)
                assert [r["field0"] for r in json.loads(body)["rows"]] == [
                    row(last, 0)["field0"]
                ]
        for i in range(3):
            field = f"schemaEdit{i}"
            self.edit_table(self.lookup, {field: text_field(field)})
            self.grid(page, self.lookup, f"grid after schema edit {i + 1}")
            page.get_by_text(field, exact=True).first.wait_for(state="attached")
        page.close()

    def publish_workspace(self):
        self.request("POST", f"/api/applications/{self.workspace}/publish", data={})

    def publish_table(self, table, seed):
        self.request(
            "POST", f"/api/tables/{table}/publish", data={"seedProductionTables": seed}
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

    def verify_rows(self, workspace, table, count, formulas=False):
        docs = self.documents(workspace, table)
        assert len(docs) == count, f"Expected {count} rows, got {len(docs)}"
        if count:
            ordered = sorted((r["doc"] for r in docs), key=lambda r: r["field0"])
            for i in [0, count // 2, count - 1]:
                assert ordered[i]["field0"] == row(i, 0)["field0"]
                if formulas:
                    assert ordered[i]["search0"] == search_value(i)
        return {r["id"]: r["value"]["rev"] for r in docs}

    def publish(self):
        with self.measure("seed and publish lookup"):
            self.publish_table(self.lookup, True)
        original = self.verify_rows(
            self.prod, self.lookup, self.point["rows"], self.point["formulas"]
        )
        self.publish_table(self.small, True)
        self.edit_table(self.small, {"added": text_field("added")})
        with self.measure("publish small schema edit"):
            self.publish_table(self.small, False)
        assert (
            "added"
            in self.request("GET", f"/api/tables/{self.small}", workspace=self.prod)[
                "schema"
            ]
        )
        self.verify_rows(self.prod, self.small, 50)
        self.rename_screen()
        with self.measure("screen-only workspace publish") as result:
            self.publish_workspace()
        self.check_screen(self.prod, "Edited screen")
        current = self.verify_rows(
            self.prod, self.lookup, self.point["rows"], self.point["formulas"]
        )
        result["lookupRowsRewritten"] = sum(
            rev != current[key] for key, rev in original.items()
        )
        if self.point["formulas"]:
            table = self.request("GET", f"/api/tables/{self.lookup}")
            formula = table["schema"]["search0"]
            self.edit_table(
                self.lookup,
                {"search0": {**formula, "formula": formula_binding("-edited")}},
            )
            with self.measure("publish changed static formula") as result:
                self.publish_workspace()
            docs = self.documents(self.prod, self.lookup)
            result["lookupRowsRewritten"] = sum(
                r["value"]["rev"] != current[r["id"]] for r in docs
            )
            assert len(docs) == len(current)
            assert all(
                r["doc"]["search0"]
                == search_value(int(r["doc"]["field0"][3:])) + "-edited"
                for r in docs
            )

    def seed_recovery(self):
        source = self.documents(self.workspace, self.lookup)
        # Seed copies sorted IDs in batches of 500. Reject one row in the second batch.
        rejected = json.dumps(source[500]["id"])
        path = f"/{self.prod}/_design/benchmark_seed_failure"
        installed = self.couch(
            path,
            method="PUT",
            data={
                "validate_doc_update": f'function(doc) {{ if (doc._id === {rejected}) throw({{forbidden:"fixture"}}); }}'
            },
        )
        try:
            try:
                self.publish_table(self.lookup, True)
            except RuntimeError:
                pass
            else:
                raise AssertionError("Expected a partial seed failure")
            assert 500 <= len(self.documents(self.prod, self.lookup)) < len(source)
        finally:
            self.couch(path, method="DELETE", params={"rev": installed["rev"]})
        with self.measure("resume partial seed"):
            self.publish_table(self.lookup, True)
        actual = self.verify_rows(
            self.prod, self.lookup, len(source), self.point["formulas"]
        )
        assert set(actual) == {r["id"] for r in source}
        with self.measure("publish after recovery"):
            self.publish_workspace()

    def import_export(self):
        variant = self.options["archive"]
        if variant != "empty":
            self.publish_table(self.small, True)
            self.publish_table(self.lookup, True)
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
        version = "published" if variant == "published" else "edited"
        page.get_by_role("button", name=f"Export latest {version} workspace").click()
        if variant == "exclude-rows":
            page.locator(
                ".spectrum-Switch", has_text="Export rows from internal tables"
            ).get_by_role("checkbox").uncheck()
        if variant == "encrypted":
            fields["encryptionPassword"] = "benchmark-archive-password"
            page.get_by_role("button", name="Continue", exact=True).click()
            page.locator("input[type=password]").fill(fields["encryptionPassword"])
        else:
            page.locator(".spectrum-Switch", has_text="Encrypt my export").get_by_role(
                "checkbox"
            ).uncheck()
        confirm = "Export published" if variant == "published" else "Export latest"
        with self.measure("download workspace archive") as result:
            with page.expect_download() as download:
                page.get_by_role("button", name=confirm, exact=True).click()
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
        if variant == "empty":
            names = {t["name"] for t in self.request("GET", "/api/tables")}
            assert names.isdisjoint({"Small", "Lookup"})
        else:
            screen = self.check_screen(
                self.workspace,
                "Published screen" if variant == "published" else "Edited screen",
            )
            page = self.context.new_page()
            page.set_default_timeout(self.timeout)
            page.goto(
                f"/builder/workspace/{self.workspace}/design/{screen['workspaceAppId']}/{screen['_id']}",
                wait_until="domcontentloaded",
            )
            page.frame_locator('iframe[title="componentPreview"]').get_by_text(
                "Benchmark screen content", exact=True
            ).first.wait_for(state="visible")
            page.close()
            tables = {t["name"]: t["_id"] for t in self.request("GET", "/api/tables")}
            include = variant != "exclude-rows"
            self.verify_rows(self.workspace, tables["Small"], 50 if include else 0)
            self.verify_rows(
                self.workspace,
                tables["Lookup"],
                self.point["rows"] if include else 0,
                self.point["formulas"],
            )
