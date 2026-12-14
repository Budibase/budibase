import {
  buildHomeUrl,
  normaliseHomeSortColumn,
  type HomeUrlState,
} from "./urlState"

const defaultState: HomeUrlState = {
  searchTerm: "",
  typeFilter: "all",
  selectedProjectId: "",
  sortColumn: "updated",
  sortOrder: "desc",
}

describe("buildHomeUrl", () => {
  it("writes project, type, search, and sort state", () => {
    const result = buildHomeUrl("/builder/workspace/home", "?existing=value", {
      ...defaultState,
      searchTerm: "  invoice  ",
      typeFilter: "app",
      selectedProjectId: "project_1",
      sortColumn: "name",
      sortOrder: "asc",
    })

    expect(result).toBe(
      "/builder/workspace/home?existing=value&q=invoice&type=app&project=project_1&sort=name&order=asc"
    )
  })

  it("omits the default updated sort", () => {
    const result = buildHomeUrl("/builder/workspace/home", "", defaultState)

    expect(result).toBe("/builder/workspace/home")
  })

  it("treats legacy created sort URL params as unsupported", () => {
    expect(normaliseHomeSortColumn("created")).toBeNull()
  })

  it("removes the project parameter when the selection is cleared", () => {
    const result = buildHomeUrl(
      "/builder/workspace/home",
      "?project=project_1&create=app",
      defaultState
    )

    expect(result).toBe("/builder/workspace/home")
  })

  it("preserves the project sort order", () => {
    const result = buildHomeUrl("/builder/workspace/home", "?sort=projects", {
      ...defaultState,
      sortColumn: "projects",
      sortOrder: "asc",
    })

    expect(result).toBe("/builder/workspace/home?sort=projects&order=asc")
  })

  it("writes the data type filter", () => {
    const result = buildHomeUrl("/builder/workspace/home", "", {
      ...defaultState,
      typeFilter: "data",
    })

    expect(result).toBe("/builder/workspace/home?type=data")
  })
})
