import {
  FieldType,
  FormulaType,
  INTERNAL_TABLE_SOURCE_ID,
  TableSourceType,
  type Table,
} from "@budibase/types"
import { updateAllFormulasInTable } from "../../row/staticFormula"
import { runStaticFormulaChecks } from "../bulkFormula"

jest.mock("@budibase/backend-core", () => ({
  context: { getWorkspaceDB: jest.fn() },
}))
jest.mock("../../../../sdk", () => ({
  tables: { getAllInternalTables: jest.fn().mockResolvedValue([]) },
}))
jest.mock("../../../../db/utils", () => ({ isRelationshipColumn: () => false }))
jest.mock("../../row/staticFormula", () => ({
  updateAllFormulasInTable: jest.fn(),
}))
jest.mock("../utils", () => ({ clearColumns: jest.fn() }))

describe("static formula checks on table save", () => {
  const oldTable: Table = {
    name: "Orders",
    type: "table",
    sourceId: INTERNAL_TABLE_SOURCE_ID,
    sourceType: TableSourceType.INTERNAL,
    schema: {
      total: {
        name: "total",
        type: FieldType.FORMULA,
        formulaType: FormulaType.STATIC,
        formula: "{{ amount }}",
      },
    },
  }

  beforeEach(() => jest.clearAllMocks())

  it.each([{ width: 200 }, { order: 2 }])(
    "skips recalculation for a layout change %j",
    async change => {
      const table = {
        ...oldTable,
        schema: { total: { ...oldTable.schema.total, ...change } },
      }
      await runStaticFormulaChecks(table, { oldTable })
      expect(updateAllFormulasInTable).not.toHaveBeenCalled()
    }
  )

  it.each([
    { formula: "{{ price }}" },
    { responseType: FieldType.NUMBER as const },
  ])("recalculates when a formula setting changes %j", async change => {
    const table = {
      ...oldTable,
      schema: { total: { ...oldTable.schema.total, ...change } },
    }
    await runStaticFormulaChecks(table, { oldTable })
    expect(updateAllFormulasInTable).toHaveBeenCalledWith(table)
  })
})
