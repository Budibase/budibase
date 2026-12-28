import { Client } from "pg"
import { blacklist, Header, setEnv } from "@budibase/backend-core"
import { type Datasource, SourceName } from "@budibase/types"
import { BLOCKED } from "../../../integrations/tests/utils/outbound"
import TestConfiguration from "../../../tests/utilities/TestConfiguration"

describe("Cloud datasource tenant IP allowlist", () => {
  const allowedTenant = new TestConfiguration()
  const otherTenant = new TestConfiguration()
  const host = "10.200.3.188"
  const datasource: Datasource = {
    type: "datasource",
    source: SourceName.POSTGRES,
    config: {
      host,
      port: 5432,
      database: "account",
      user: "reader",
      password: "fixture",
    },
  }
  const driverMarker = "Reached the mock Postgres driver"
  let restoreEnv: () => void

  beforeAll(async () => {
    await allowedTenant.init()
    await otherTenant.init()
    restoreEnv = setEnv({
      SELF_HOSTED: false,
      BLACKLIST_IPS: undefined,
      BLACKLIST_IPS_TENANT_ALLOWLIST: `${allowedTenant.getTenantId()}:${host}`,
    })
    await blacklist.refreshBlacklist()
  })

  afterAll(async () => {
    restoreEnv?.()
    await blacklist.refreshBlacklist()
    allowedTenant.end()
    otherTenant.end()
  })

  const mockConnect = () =>
    jest
      .spyOn(Client.prototype, "connect")
      .mockImplementation(() => Promise.reject(new Error(driverMarker)))

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it("allows the configured tenant to reach the Postgres driver", async () => {
    const connect = mockConnect()

    await allowedTenant.api.datasource.verify(
      { datasource },
      { body: { connected: false, error: driverMarker } }
    )

    expect(connect).toHaveBeenCalledTimes(1)
  })

  it("blocks another tenant's builder when the tenant header names the configured tenant", async () => {
    const connect = mockConnect()

    await otherTenant.withHeaders(
      { [Header.TENANT_ID]: allowedTenant.getTenantId() },
      () =>
        otherTenant.api.datasource.verify(
          { datasource },
          { body: { connected: false, error: BLOCKED } }
        )
    )

    expect(connect).not.toHaveBeenCalled()
  })

  it("rejects another tenant's builder when the workspace ID belongs to the configured tenant", async () => {
    const connect = mockConnect()

    await otherTenant.withHeaders(
      { [Header.WORKSPACE_ID]: allowedTenant.getProdWorkspaceId() },
      () =>
        otherTenant.api.datasource.verify(
          { datasource },
          { status: 401, body: { message: "Session not authenticated" } }
        )
    )

    expect(connect).not.toHaveBeenCalled()
  })

  it("rejects another tenant's builder when both headers name the configured tenant and workspace", async () => {
    const connect = mockConnect()

    await otherTenant.withHeaders(
      {
        [Header.TENANT_ID]: allowedTenant.getTenantId(),
        [Header.WORKSPACE_ID]: allowedTenant.getProdWorkspaceId(),
      },
      () =>
        otherTenant.api.datasource.verify(
          { datasource },
          { status: 401, body: { message: "Session not authenticated" } }
        )
    )

    expect(connect).not.toHaveBeenCalled()
  })
})
