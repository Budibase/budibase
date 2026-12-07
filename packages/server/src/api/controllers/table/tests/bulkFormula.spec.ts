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
  const tableWithStaticFormula = {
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
  } satisfies Table

  beforeEach(() => jest.clearAllMocks())

  it("recalculates when a static formula column is added", async () => {
    const oldTable = { ...tableWithStaticFormula, schema: {} }

    await runStaticFormulaChecks(tableWithStaticFormula, { oldTable })

    expect(updateAllFormulasInTable).toHaveBeenCalledWith(
      tableWithStaticFormula
    )
  })

  it("recalculates when a dynamic formula becomes static", async () => {
    const oldTable: Table = {
      ...tableWithStaticFormula,
      schema: {
        total: {
          ...tableWithStaticFormula.schema.total,
          formulaType: FormulaType.DYNAMIC,
        },
      },
    }

    await runStaticFormulaChecks(tableWithStaticFormula, { oldTable })

    expect(updateAllFormulasInTable).toHaveBeenCalledWith(
      tableWithStaticFormula
    )
  })

  it.each([{ width: 200 }, { order: 2 }])(
    "skips recalculation for a layout change %j",
    async change => {
      const table = {
        ...tableWithStaticFormula,
        schema: {
          total: { ...tableWithStaticFormula.schema.total, ...change },
        },
      }
      await runStaticFormulaChecks(table, { oldTable: tableWithStaticFormula })
      expect(updateAllFormulasInTable).not.toHaveBeenCalled()
    }
  )

  it.each([
    { formula: "{{ price }}" },
    { responseType: FieldType.NUMBER as const },
  ])("recalculates when a formula setting changes %j", async change => {
    const table = {
      ...tableWithStaticFormula,
      schema: { total: { ...tableWithStaticFormula.schema.total, ...change } },
    }
    await runStaticFormulaChecks(table, { oldTable: tableWithStaticFormula })
    expect(updateAllFormulasInTable).toHaveBeenCalledWith(table)
  })
})
