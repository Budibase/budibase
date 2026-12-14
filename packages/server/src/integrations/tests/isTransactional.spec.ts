import { SourceName, type Datasource } from "@budibase/types"
import { isTransactional } from "../index"

describe("isTransactional", () => {
  it.each([
    [SourceName.POSTGRES, true],
    [SourceName.MYSQL, true],
    [SourceName.SQL_SERVER, true],
    [SourceName.ORACLE, true],
    [SourceName.SNOWFLAKE, false],
    [SourceName.REST, false],
    [SourceName.BUDIBASE, false],
  ])("returns whether %s implements transactions", (source, supported) => {
    const datasource: Datasource = {
      source,
      type: "datasource_plus",
      isSQL: true,
    }
    expect(isTransactional(datasource)).toBe(supported)
  })
})
