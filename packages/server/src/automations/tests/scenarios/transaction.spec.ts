import { Datasource, Table, AutomationActionStepId } from "@budibase/types"
import { Knex } from "knex"
import {
  DatabaseName,
  datasourceDescribe,
} from "../../../integrations/tests/utils"
import { createAutomationBuilder } from "../utilities/AutomationTestBuilder"

describe.each(datasourceDescribe({ only: [DatabaseName.POSTGRES] }))(
  "SQL transaction automation ($dbName)",
  ({ config, dsProvider }) => {
    let client: Knex
    let datasource: Datasource
    let invoices: Table
    let files: Table
    let otherInvoices: Table

    beforeAll(async () => {
      const fixture = await dsProvider()
      client = fixture.client!
      datasource = fixture.datasource!
      await client.schema.createTable("test_invoices", table => {
        table.increments("id")
        table.string("name").notNullable()
      })
      await client.schema.createTable("test_files", table => {
        table.increments("id")
        table
          .integer("invoice_id")
          .notNullable()
          .references("id")
          .inTable("test_invoices")
        table.string("filename").notNullable()
        table.check("filename <> 'blocked'")
      })
      const { datasource: imported } = await config.api.datasource.fetchSchema({
        datasourceId: datasource._id!,
      })
      invoices = imported.entities!.test_invoices
      files = imported.entities!.test_files
      const otherDatasource = await config.api.datasource.create(
        fixture.rawDatasource!
      )
      const { datasource: otherImported } =
        await config.api.datasource.fetchSchema({
          datasourceId: otherDatasource._id!,
          tablesFilter: ["test_invoices"],
        })
      otherInvoices = otherImported.entities!.test_invoices
    })

    it("commits an invoice and file and binds the generated invoice ID", async () => {
      const results = await createAutomationBuilder(config)
        .onAppAction()
        .transaction(group => {
          group.createRow({
            row: { tableId: invoices._id!, name: "committed" },
          })
          group.createRow({
            row: {
              tableId: files._id!,
              invoice_id: "{{ previous.response.id }}",
              filename: "allowed",
            },
          })
        })
        .test({ fields: {} })

      expect(results.steps.at(-1)?.outputs.success).toBe(true)
      const [invoice] = await client(invoices.name).where({ name: "committed" })
      expect(
        await client(files.name).where({ invoice_id: invoice.id })
      ).toEqual([expect.objectContaining({ filename: "allowed" })])
    })

    it("rolls back a create and update when a later insert fails", async () => {
      const original = await config.api.row.save(invoices._id!, {
        name: "original",
      })
      const results = await createAutomationBuilder(config)
        .onAppAction()
        .transaction(group => {
          group.updateRow({
            rowId: original._id!,
            meta: { fields: { name: {} } },
            row: { tableId: invoices._id!, name: "updated" },
          })
          group.createRow({
            row: { tableId: invoices._id!, name: "rolled back" },
          })
          group.createRow({
            row: {
              tableId: files._id!,
              invoice_id: "{{ previous.response.id }}",
              filename: "blocked",
            },
          })
        })
        .test({ fields: {} })

      expect(results.steps.at(-1)).toMatchObject({
        stepId: AutomationActionStepId.TRANSACTION,
        outputs: {
          success: false,
          error: expect.stringMatching(/constraint violation/i),
        },
      })
      expect(await client(invoices.name).where({ id: original.id })).toEqual([
        expect.objectContaining({ name: "original" }),
      ])
      expect(
        await client(invoices.name).where({ name: "rolled back" })
      ).toEqual([])
      expect(await client(files.name).where({ filename: "blocked" })).toEqual(
        []
      )
    })

    it("rejects steps across datasource connections before running the group", async () => {
      const results = await createAutomationBuilder(config)
        .onAppAction()
        .transaction(group => {
          group.createRow({
            row: { tableId: invoices._id!, name: "mixed first" },
          })
          group.createRow({
            row: { tableId: otherInvoices._id!, name: "mixed second" },
          })
        })
        .test({ fields: {} })

      expect(results.steps.at(-1)).toMatchObject({
        stepId: AutomationActionStepId.TRANSACTION,
        outputs: {
          success: false,
          error: "Error: All transaction steps must use the same datasource",
        },
      })
      expect(
        await client(invoices.name).whereIn("name", [
          "mixed first",
          "mixed second",
        ])
      ).toEqual([])
    })

    it("rejects unsupported steps before running the group", async () => {
      const results = await createAutomationBuilder(config)
        .onAppAction()
        .transaction(group => {
          group.createRow({
            row: { tableId: invoices._id!, name: "not attempted" },
          })
          group.serverLog({ text: "unsupported step" })
        })
        .test({ fields: {} })

      expect(results.steps.at(-1)).toMatchObject({
        stepId: AutomationActionStepId.TRANSACTION,
        outputs: {
          success: false,
          error: expect.stringContaining("support Create Row and Update Row"),
        },
      })
      expect(
        await client(invoices.name).where({ name: "not attempted" })
      ).toEqual([])
    })
  }
)
