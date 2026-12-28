import * as setup from "./utilities"

import { datasourceDescribe } from "../../../integrations/tests/utils"

import {
  context,
  InternalTable,
  roles,
  setEnv,
  tenancy,
  utils,
} from "@budibase/backend-core"
import { generator, mocks } from "@budibase/backend-core/tests"
import { quotas } from "@budibase/pro"
import {
  convertToJS,
  helpersToRemoveForJs,
  JsTimeoutError,
} from "@budibase/string-templates"
import { getParsedManifest } from "@budibase/string-templates/test/utils"
import {
  AIOperationEnum,
  AutoFieldSubType,
  BBReferenceFieldSubType,
  Datasource,
  DeleteRow,
  FieldSchema,
  FieldType,
  FormulaResponseType,
  FormulaType,
  INTERNAL_TABLE_SOURCE_ID,
  JsonFieldSubType,
  Operation,
  PermissionLevel,
  QuotaUsageType,
  RelationSchemaField,
  RelationshipType,
  Row,
  RowExportFormat,
  SaveTableRequest,
  SortOrder,
  SSOProviderType,
  StaticQuotaName,
  Table,
  TableSchema,
  TableSourceType,
  UpdatedRowEventEmitter,
  Workspace,
} from "@budibase/types"
import { Knex } from "knex"
import _, { merge } from "lodash"
import nock from "nock"
import tk from "timekeeper"
import * as uuid from "uuid"
import emitter from "../../../../src/events"
import { InternalTables } from "../../../db/utils"
import { withEnv } from "../../../environment"
import { setupDefaultCompletionsAIConfig } from "../../../tests/utilities/aiConfig"
import { mockAISDKChatGPTResponse } from "../../../tests/utilities/mocks/ai/openai"
import { isDate } from "../../../utilities"
import { outputProcessing } from "../../../utilities/rowProcessor"
import { ExternalRequest } from "../../controllers/row/ExternalRequest"

const timestamp = new Date("2023-01-26T11:48:57.597Z").toISOString()
tk.freeze(timestamp)
const manifestTimestamp = "2021-01-21T12:00:00"
const manifestExamples = getParsedManifest()
interface WaitOptions {
  name: string
  matchFn?: (event: any) => boolean
}
async function waitForEvent(
  opts: WaitOptions,
  callback: () => Promise<void>
): Promise<any> {
  const p = new Promise((resolve: any) => {
    const listener = (event: any) => {
      if (opts.matchFn && !opts.matchFn(event)) {
        return
      }
      resolve(event)
      emitter.off(opts.name, listener)
    }
    emitter.on(opts.name, listener)
  })

  await callback()
  return await p
}

function encodeJS(binding: string) {
  return `{{ js "${Buffer.from(binding).toString("base64")}"}}`
}

function escapeRegExp(string: string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") // $& means the whole matched string
}

function prepareManifestFormula(hbs: string) {
  const rowValues: Record<string, any> = {}
  const arrays = hbs.match(/\[[^/\]]+\]/g)
  arrays?.forEach((arrayString, index) => {
    const fieldName = `array${index}`
    rowValues[fieldName] = JSON.parse(arrayString.replace(/'/g, '"'))
    hbs = hbs.replace(new RegExp(escapeRegExp(arrayString)), fieldName)
  })
  return { formula: hbs, rowValues }
}

function wrapJsWithFixedDate(js: string, isoDate: string) {
  return `
  const __RealDate = Date;
  const __fixed = new __RealDate("${isoDate}");
  class __MockDate extends __RealDate {
    constructor(...args) {
      return args.length ? new __RealDate(...args) : new __RealDate(__fixed);
    }
    static now() {
      return __fixed.getTime();
    }
    static parse = __RealDate.parse;
    static UTC = __RealDate.UTC;
  }
  Date = __MockDate;
  const __fn = () => {
${js}
  };
  let __result;
  try {
    __result = __fn();
  } finally {
    Date = __RealDate;
  }
  return __result;
  `
}

function assertManifestResult(
  key: string,
  hbs: string,
  result: unknown,
  expected: unknown
) {
  if (key === "random") {
    const match = hbs.match(/{{\s*random\s+([-\d.]+)\s+([-\d.]+)\s*}}/)
    const min = match ? Number(match[1]) : 0
    const max = match ? Number(match[2]) : 0
    const numericResult = Number(result)
    expect(numericResult).toBeGreaterThanOrEqual(min)
    expect(numericResult).toBeLessThanOrEqual(max)
    return
  }

  if (key === "uuid") {
    const UUID_REGEX =
      /^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/i

    expect(String(result)).toMatch(UUID_REGEX)
    return
  }

  expect(result).toEqual(expected)
}

const descriptions = datasourceDescribe({ plus: true })

if (descriptions.length) {
  describe.each(descriptions)(
    "/rows ($dbName)",
    ({
      config,
      dsProvider,
      isInternal,
      isMySQL,
      isMariaDB,
      isMSSQL,
      isOracle,
      isSql,
    }) => {
      let table: Table
      let datasource: Datasource | undefined
      let client: Knex | undefined

      beforeAll(async () => {
        const ds = await dsProvider()
        datasource = ds.datasource
        client = ds.client

        mocks.licenses.useCloudFree()
      })

      afterAll(async () => {
        setup.afterAll()
      })

      function saveTableRequest(
        // We omit the name field here because it's generated in the function with a
        // high likelihood to be unique. Tests should not have any reason to control
        // the table name they're writing to.
        ...overrides: Partial<Omit<SaveTableRequest, "name">>[]
      ): SaveTableRequest {
        const defaultSchema: TableSchema = {
          id: {
            type: FieldType.NUMBER,
            name: "id",
            autocolumn: true,
            constraints: {
              presence: true,
            },
          },
        }

        for (const override of overrides) {
          if (override.primary) {
            delete defaultSchema.id
          }
        }

        const req: SaveTableRequest = {
          name: uuid.v4().substring(0, 10),
          type: "table",
          sourceType: datasource
            ? TableSourceType.EXTERNAL
            : TableSourceType.INTERNAL,
          sourceId: datasource ? datasource._id! : INTERNAL_TABLE_SOURCE_ID,
          primary: ["id"],
          schema: defaultSchema,
        }
        const merged = merge(req, ...overrides)
        return merged
      }

      function defaultTable(
        // We omit the name field here because it's generated in the function with a
        // high likelihood to be unique. Tests should not have any reason to control
        // the table name they're writing to.
        ...overrides: Partial<Omit<SaveTableRequest, "name">>[]
      ): SaveTableRequest {
        return saveTableRequest(
          {
            primaryDisplay: "name",
            schema: {
              name: {
                type: FieldType.STRING,
                name: "name",
                constraints: {
                  type: "string",
                },
              },
              description: {
                type: FieldType.STRING,
                name: "description",
                constraints: {
                  type: "string",
                },
              },
            },
          },
          ...overrides
        )
      }

      const getRowUsage = async () => {
        const { total } = await config.doInContext(undefined, () =>
          quotas.getCurrentUsageValues(
            QuotaUsageType.STATIC,
            StaticQuotaName.ROWS
          )
        )
        return total
      }

      async function expectRowUsage(expected: number, f: () => Promise<void>) {
        const before = await getRowUsage()
        await f()
        const after = await getRowUsage()
        const usage = after - before

        // Because our quota tracking is not perfect, we allow a 10% margin of
        // error.  This is to account for the fact that parallel writes can
        // result in some quota updates getting lost. We don't have any need
        // to solve this right now, so we just allow for some error.
        if (expected === 0) {
          expect(usage).toEqual(0)
          return
        }
        if (usage < 0) {
          expect(usage).toBeGreaterThan(expected * 1.1)
          expect(usage).toBeLessThan(expected * 0.9)
        } else {
          expect(usage).toBeGreaterThan(expected * 0.9)
          expect(usage).toBeLessThan(expected * 1.1)
        }
      }

      const defaultRowFields = isInternal
        ? {
            type: "row",
            createdAt: timestamp,
            updatedAt: timestamp,
          }
        : undefined

      beforeAll(async () => {
        table = await config.api.table.save(defaultTable())
      })

      describe("create", () => {
        it("creates a new row successfully", async () => {
          await expectRowUsage(isInternal ? 1 : 0, async () => {
            const row = await config.api.row.save(table._id!, {
              name: "Test Contact",
            })
            expect(row.name).toEqual("Test Contact")
            expect(row._rev).toBeDefined()
          })
        })

        it("fails to create a row for a table that does not exist", async () => {
          await expectRowUsage(0, async () => {
            await config.api.row.save("ta_unknown", {}, { status: 404 })
          })
        })

        it("fails to create a row if required fields are missing", async () => {
          await expectRowUsage(0, async () => {
            const table = await config.api.table.save(
              saveTableRequest({
                schema: {
                  required: {
                    type: FieldType.STRING,
                    name: "required",
                    constraints: {
                      type: "string",
                      presence: true,
                    },
                  },
                },
              })
            )
            await config.api.row.save(
              table._id!,
              {},
              {
                status: 500,
                body: {
                  validationErrors: {
                    required: ["can't be blank"],
                  },
                },
              }
            )
          })
        })

        isInternal &&
          it("increment row autoId per create row request", async () => {
            await expectRowUsage(isInternal ? 10 : 0, async () => {
              const newTable = await config.api.table.save(
                saveTableRequest({
                  schema: {
                    "Row ID": {
                      name: "Row ID",
                      type: FieldType.NUMBER,
                      subtype: AutoFieldSubType.AUTO_ID,
                      icon: "ri-magic-line",
                      autocolumn: true,
                      constraints: {
                        type: "number",
                        presence: true,
                        numericality: {
                          greaterThanOrEqualTo: "",
                          lessThanOrEqualTo: "",
                        },
                      },
                    },
                  },
                })
              )

              let previousId = 0
              for (let i = 0; i < 10; i++) {
                const row = await config.api.row.save(newTable._id!, {})
                expect(row["Row ID"]).toBeGreaterThan(previousId)
                previousId = row["Row ID"]
              }
            })
          })

        isInternal &&
          it("should increment auto ID correctly when creating rows in parallel", async () => {
            const table = await config.api.table.save(
              saveTableRequest({
                schema: {
                  "Row ID": {
                    name: "Row ID",
                    type: FieldType.NUMBER,
                    subtype: AutoFieldSubType.AUTO_ID,
                    icon: "ri-magic-line",
                    autocolumn: true,
                    constraints: {
                      type: "number",
                      presence: true,
                      numericality: {
                        greaterThanOrEqualTo: "",
                        lessThanOrEqualTo: "",
                      },
                    },
                  },
                },
              })
            )

            const sequence = Array(50)
              .fill(0)
              .map((_, i) => i + 1)

            // This block of code is simulating users creating auto ID rows at the
            // same time. It's expected that this operation will sometimes return
            // a document conflict error (409), but the idea is to retry in those
            // situations. The code below does this a large number of times with
            // small, random delays between them to try and get through the list
            // as quickly as possible.
            await Promise.all(
              sequence.map(async () => {
                const attempts = 30
                for (let attempt = 0; attempt < attempts; attempt++) {
                  try {
                    await config.api.row.save(table._id!, {})
                    return
                  } catch (e) {
                    await new Promise(r => setTimeout(r, Math.random() * 50))
                  }
                }
                throw new Error(
                  `Failed to create row after ${attempts} attempts`
                )
              })
            )

            const rows = await config.api.row.fetch(table._id!)
            expect(rows).toHaveLength(50)

            // The main purpose of this test is to ensure that even under pressure,
            // we maintain data integrity. An auto ID column should hand out
            // monotonically increasing unique integers no matter what.
            const ids = rows.map(r => r["Row ID"])
            expect(ids).toEqual(expect.arrayContaining(sequence))
          })

        isInternal &&
          it("does not update the table document when creating rows", async () => {
            const table = await config.api.table.save(
              saveTableRequest({
                schema: {
                  "Row ID": {
                    name: "Row ID",
                    type: FieldType.NUMBER,
                    subtype: AutoFieldSubType.AUTO_ID,
                    icon: "ri-magic-line",
                    autocolumn: true,
                    constraints: {
                      type: "number",
                      presence: true,
                      numericality: {
                        greaterThanOrEqualTo: "",
                        lessThanOrEqualTo: "",
                      },
                    },
                  },
                },
              })
            )

            const persistedTable = await config.api.table.get(table._id!)
            const initialRev = persistedTable._rev
            const initialSchema = JSON.parse(
              JSON.stringify(persistedTable.schema["Row ID"])
            ) as {
              name?: string
              type?: FieldType
              subtype?: AutoFieldSubType
              icon?: string
              autocolumn?: boolean
              constraints?: FieldSchema["constraints"]
              lastID?: number
            }
            const initialLastId = initialSchema.lastID ?? 0

            const row = await config.api.row.save(table._id!, {})
            expect(row["Row ID"]).toEqual(initialLastId + 1)

            const updatedTable = await config.api.table.get(table._id!)
            expect(updatedTable._rev).toEqual(initialRev)

            const updatedSchema = updatedTable.schema["Row ID"]
            expect(updatedSchema).toEqual(initialSchema)
          })

        isInternal &&
          it("doesn't allow creating in user table", async () => {
            const response = await config.api.row.save(
              InternalTable.USER_METADATA,
              {
                firstName: "Joe",
                lastName: "Joe",
                email: "joe@joe.com",
                roles: {},
              },
              { status: 400 }
            )
            expect(response.message).toBe("Cannot create new user entry.")
          })

        it("should not mis-parse date string out of JSON", async () => {
          const table = await config.api.table.save(
            saveTableRequest({
              schema: {
                name: {
                  type: FieldType.STRING,
                  name: "name",
                },
              },
            })
          )

          const row = await config.api.row.save(table._id!, {
            name: `{ "foo": "2023-01-26T11:48:57.000Z" }`,
          })

          expect(row.name).toEqual(`{ "foo": "2023-01-26T11:48:57.000Z" }`)
        })

        describe("default values", () => {
          let table: Table

          describe("string column", () => {
            beforeAll(async () => {
              table = await config.api.table.save(
                saveTableRequest({
                  schema: {
                    description: {
                      name: "description",
                      type: FieldType.STRING,
                      default: "default description",
                    },
                  },
                })
              )
            })

            it("creates a new row with a default value successfully", async () => {
              const row = await config.api.row.save(table._id!, {})
              expect(row.description).toEqual("default description")
            })

            it("does not use default value if value specified", async () => {
              const row = await config.api.row.save(table._id!, {
                description: "specified description",
              })
              expect(row.description).toEqual("specified description")
            })

            it("uses the default value if value is null", async () => {
              const row = await config.api.row.save(table._id!, {
                description: null,
              })
              expect(row.description).toEqual("default description")
            })

            it("uses the default value if value is undefined", async () => {
              const row = await config.api.row.save(table._id!, {
                description: undefined,
              })
              expect(row.description).toEqual("default description")
            })
          })

          describe("number column", () => {
            beforeAll(async () => {
              table = await config.api.table.save(
                saveTableRequest({
                  schema: {
                    age: {
                      name: "age",
                      type: FieldType.NUMBER,
                      default: "25",
                    },
                  },
                })
              )
            })

            it("creates a new row with a default value successfully", async () => {
              const row = await config.api.row.save(table._id!, {})
              expect(row.age).toEqual(25)
            })

            it("does not use default value if value specified", async () => {
              const row = await config.api.row.save(table._id!, {
                age: 30,
              })
              expect(row.age).toEqual(30)
            })
          })

          describe("date column", () => {
            it("creates a row with a default value successfully", async () => {
              const table = await config.api.table.save(
                saveTableRequest({
                  schema: {
                    date: {
                      name: "date",
                      type: FieldType.DATETIME,
                      default: "2023-01-26T11:48:57.000Z",
                    },
                  },
                })
              )
              const row = await config.api.row.save(table._id!, {})
              expect(row.date).toEqual("2023-01-26T11:48:57.000Z")
            })

            it("gives an error if the default value is invalid", async () => {
              const table = await config.api.table.save(
                saveTableRequest({
                  schema: {
                    date: {
                      name: "date",
                      type: FieldType.DATETIME,
                      default: "invalid",
                    },
                  },
                })
              )
              await config.api.row.save(
                table._id!,
                {},
                {
                  status: 400,
                  body: {
                    message: `Invalid default value for field 'date' - Invalid date value: "invalid"`,
                  },
                }
              )
            })
          })

          describe("options column", () => {
            beforeAll(async () => {
              table = await config.api.table.save(
                saveTableRequest({
                  schema: {
                    status: {
                      name: "status",
                      type: FieldType.OPTIONS,
                      default: "requested",
                      constraints: {
                        inclusion: ["requested", "approved"],
                      },
                    },
                  },
                })
              )
            })

            it("creates a new row with a default value successfully", async () => {
              const row = await config.api.row.save(table._id!, {})
              expect(row.status).toEqual("requested")
            })

            it("does not use default value if value specified", async () => {
              const row = await config.api.row.save(table._id!, {
                status: "approved",
              })
              expect(row.status).toEqual("approved")
            })
          })

          describe("array column", () => {
            beforeAll(async () => {
              table = await config.api.table.save(
                saveTableRequest({
                  schema: {
                    food: {
                      name: "food",
                      type: FieldType.ARRAY,
                      default: ["apple", "orange"],
                      constraints: {
                        type: JsonFieldSubType.ARRAY,
                        inclusion: ["apple", "orange", "banana"],
                      },
                    },
                  },
                })
              )
            })

            it("creates a new row with a default value successfully", async () => {
              const row = await config.api.row.save(table._id!, {})
              expect(row.food).toEqual(["apple", "orange"])
            })

            it("creates a new row with a default value when given an empty list", async () => {
              const row = await config.api.row.save(table._id!, { food: [] })
              expect(row.food).toEqual(["apple", "orange"])
            })

            it("does not use default value if value specified", async () => {
              const row = await config.api.row.save(table._id!, {
                food: ["orange"],
              })
              expect(row.food).toEqual(["orange"])
            })

            it("resets back to its default value when empty", async () => {
              let row = await config.api.row.save(table._id!, {
                food: ["orange"],
              })
              row = await config.api.row.save(table._id!, { ...row, food: [] })
              expect(row.food).toEqual(["apple", "orange"])
            })
          })

          describe("user column", () => {
            beforeAll(async () => {
              table = await config.api.table.save(
                saveTableRequest({
                  schema: {
                    user: {
                      name: "user",
                      type: FieldType.BB_REFERENCE_SINGLE,
                      subtype: BBReferenceFieldSubType.USER,
                      default: "{{ [Current User]._id }}",
                    },
                  },
                })
              )
            })

            it("creates a new row with a default value successfully", async () => {
              const row = await config.api.row.save(table._id!, {})
              expect(row.user._id).toEqual(config.getUser()._id)
            })

            it("does not use default value if value specified", async () => {
              const id = `us_${utils.newid()}`
              await config.createUser({ _id: id })
              const row = await config.api.row.save(table._id!, {
                user: id,
              })
              expect(row.user._id).toEqual(id)
            })
          })

          describe("multi-user column", () => {
            beforeAll(async () => {
              table = await config.api.table.save(
                saveTableRequest({
                  schema: {
                    users: {
                      name: "users",
                      type: FieldType.BB_REFERENCE,
                      subtype: BBReferenceFieldSubType.USER,
                      default: ["{{ [Current User]._id }}"],
                    },
                  },
                })
              )
            })

            it("creates a new row with a default value successfully", async () => {
              const row = await config.api.row.save(table._id!, {})
              expect(row.users).toHaveLength(1)
              expect(row.users[0]._id).toEqual(config.getUser()._id)
            })

            it("does not use default value if value specified", async () => {
              const id = `us_${utils.newid()}`
              await config.createUser({ _id: id })
              const row = await config.api.row.save(table._id!, {
                users: [id],
              })
              expect(row.users).toHaveLength(1)
              expect(row.users[0]._id).toEqual(id)
            })
          })

          describe("boolean column", () => {
            beforeAll(async () => {
              table = await config.api.table.save(
                saveTableRequest({
                  schema: {
                    active: {
                      name: "active",
                      type: FieldType.BOOLEAN,
                      default: "true",
                    },
                  },
                })
              )
            })

            it("creates a new row with a default value successfully", async () => {
              const row = await config.api.row.save(table._id!, {})
              expect(row.active).toEqual(true)
            })

            it("does not use default value if value specified", async () => {
              const row = await config.api.row.save(table._id!, {
                active: false,
              })
              expect(row.active).toEqual(false)
            })
          })

          describe("bigint column", () => {
            beforeAll(async () => {
              table = await config.api.table.save(
                saveTableRequest({
                  schema: {
                    bigNumber: {
                      name: "bigNumber",
                      type: FieldType.BIGINT,
                      default: "1234567890",
                    },
                  },
                })
              )
            })

            it("creates a new row with a default value successfully", async () => {
              const row = await config.api.row.save(table._id!, {})
              expect(row.bigNumber).toEqual("1234567890")
            })

            it("does not use default value if value specified", async () => {
              const row = await config.api.row.save(table._id!, {
                bigNumber: "9876543210",
              })
              expect(row.bigNumber).toEqual("9876543210")
            })
          })

          describe("bindings", () => {
            describe("string column", () => {
              beforeAll(async () => {
                table = await config.api.table.save(
                  saveTableRequest({
                    schema: {
                      description: {
                        name: "description",
                        type: FieldType.STRING,
                        default: `{{ date now "YYYY-MM-DDTHH:mm:ss" }}`,
                      },
                    },
                  })
                )
              })

              it("can use bindings in default values", async () => {
                const row = await config.api.row.save(table._id!, {})
                expect(row.description).toMatch(
                  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/
                )
              })

              it("does not use default value if value specified", async () => {
                const row = await config.api.row.save(table._id!, {
                  description: "specified description",
                })
                expect(row.description).toEqual("specified description")
              })

              it("can bind the current user", async () => {
                const table = await config.api.table.save(
                  saveTableRequest({
                    schema: {
                      user: {
                        name: "user",
                        type: FieldType.STRING,
                        default: `{{ [Current User]._id }}`,
                      },
                    },
                  })
                )
                const row = await config.api.row.save(table._id!, {})
                expect(row.user).toEqual(config.getUser()._id)
              })

              it("can bind the current user full name", async () => {
                const table = await config.api.table.save(
                  saveTableRequest({
                    schema: {
                      userFullName: {
                        name: "userFullName",
                        type: FieldType.STRING,
                        default: `{{ [Current User].[fullName] }}`,
                      },
                    },
                  })
                )
                const currentUser = config.getUser()
                const row = await config.api.row.save(table._id!, {})
                const expectedFullName =
                  [currentUser.firstName, currentUser.lastName]
                    .filter(part => !!part)
                    .join(" ") || currentUser.email
                expect(row.userFullName).toEqual(expectedFullName)
              })

              it("cannot access current user password", async () => {
                const table = await config.api.table.save(
                  saveTableRequest({
                    schema: {
                      user: {
                        name: "user",
                        type: FieldType.STRING,
                        default: `{{ user.password }}`,
                      },
                    },
                  })
                )
                const row = await config.api.row.save(table._id!, {})
                // For some reason it's null for internal tables, and undefined for
                // external.
                expect(row.user == null).toBe(true)
              })

              it("cannot copy SSO tokens through either current user binding", async () => {
                const table = await config.api.table.save(
                  saveTableRequest({
                    schema: {
                      userToken: {
                        name: "userToken",
                        type: FieldType.STRING,
                        default: "{{ user.oauth2.accessToken }}",
                      },
                      currentUserToken: {
                        name: "currentUserToken",
                        type: FieldType.STRING,
                        default: "{{ [Current User].oauth2.accessToken }}",
                      },
                    },
                  })
                )
                const originalUser = config.getUser()
                const ssoUser = {
                  ...originalUser,
                  provider: "example",
                  providerType: SSOProviderType.OIDC,
                  oauth2: { accessToken: "private-access-token" },
                }
                await config.globalUser(ssoUser)

                try {
                  const row = await config.api.row.save(table._id!, {})
                  expect(row.userToken == null).toBe(true)
                  expect(row.currentUserToken == null).toBe(true)
                } finally {
                  const restoredUser = {
                    ...originalUser,
                    provider: undefined,
                    providerType: undefined,
                    oauth2: undefined,
                  }
                  await config.globalUser(restoredUser)
                }
              })
            })

            describe("number column", () => {
              beforeAll(async () => {
                table = await config.api.table.save(
                  saveTableRequest({
                    schema: {
                      age: {
                        name: "age",
                        type: FieldType.NUMBER,
                        default: `{{ sum 10 10 5 }}`,
                      },
                    },
                  })
                )
              })

              it("can use bindings in default values", async () => {
                const row = await config.api.row.save(table._id!, {})
                expect(row.age).toEqual(25)
              })

              describe("invalid default value", () => {
                beforeAll(async () => {
                  table = await config.api.table.save(
                    saveTableRequest({
                      schema: {
                        age: {
                          name: "age",
                          type: FieldType.NUMBER,
                          default: `{{ capitalize "invalid" }}`,
                        },
                      },
                    })
                  )
                })

                it("throws an error when invalid default value", async () => {
                  await config.api.row.save(
                    table._id!,
                    {},
                    {
                      status: 400,
                      body: {
                        message:
                          "Invalid default value for field 'age' - Invalid number value \"Invalid\"",
                      },
                    }
                  )
                })
              })
            })
          })
        })

        describe("relations to same table", () => {
          let relatedRows: Row[]

          beforeAll(async () => {
            const relatedTable = await config.api.table.save(
              defaultTable({
                schema: {
                  name: { name: "name", type: FieldType.STRING },
                },
              })
            )
            const relatedTableId = relatedTable._id!
            table = await config.api.table.save(
              defaultTable({
                schema: {
                  name: { name: "name", type: FieldType.STRING },
                  related1: {
                    type: FieldType.LINK,
                    name: "related1",
                    fieldName: "main1",
                    tableId: relatedTableId,
                    relationshipType: RelationshipType.MANY_TO_MANY,
                  },
                  related2: {
                    type: FieldType.LINK,
                    name: "related2",
                    fieldName: "main2",
                    tableId: relatedTableId,
                    relationshipType: RelationshipType.MANY_TO_MANY,
                  },
                },
              })
            )
            relatedRows = await Promise.all([
              config.api.row.save(relatedTableId, { name: "foo" }),
              config.api.row.save(relatedTableId, { name: "bar" }),
              config.api.row.save(relatedTableId, { name: "baz" }),
              config.api.row.save(relatedTableId, { name: "boo" }),
            ])
          })

          it("can create rows with both relationships", async () => {
            const row = await config.api.row.save(table._id!, {
              name: "test",
              related1: [relatedRows[0]._id!],
              related2: [relatedRows[1]._id!],
            })

            expect(row).toEqual(
              expect.objectContaining({
                name: "test",
                related1: [
                  {
                    _id: relatedRows[0]._id,
                    primaryDisplay: relatedRows[0].name,
                  },
                ],
                related2: [
                  {
                    _id: relatedRows[1]._id,
                    primaryDisplay: relatedRows[1].name,
                  },
                ],
              })
            )
          })

          it("can create rows with no relationships", async () => {
            const row = await config.api.row.save(table._id!, {
              name: "test",
            })

            expect(row.related1).toBeUndefined()
            expect(row.related2).toBeUndefined()
          })

          it("can create rows with only one relationships field", async () => {
            const row = await config.api.row.save(table._id!, {
              name: "test",
              related1: [],
              related2: [relatedRows[1]._id!],
            })

            expect(row).toEqual(
              expect.objectContaining({
                name: "test",
                related2: [
                  {
                    _id: relatedRows[1]._id,
                    primaryDisplay: relatedRows[1].name,
                  },
                ],
              })
            )
            expect(row.related1).toBeUndefined()
          })
        })
      })

      describe("get", () => {
        it("reads an existing row successfully", async () => {
          const existing = await config.api.row.save(table._id!, {
            name: "foo",
          })

          const res = await config.api.row.get(table._id!, existing._id!)

          expect(res).toEqual({
            ...existing,
            ...defaultRowFields,
          })
        })

        it("returns 404 when row does not exist", async () => {
          const table = await config.api.table.save(defaultTable())
          await config.api.row.save(table._id!, { name: "foo" })
          await config.api.row.get(table._id!, "1234567", {
            status: 404,
          })
        })

        isInternal &&
          it("can search row from user table", async () => {
            const res = await config.api.row.get(
              InternalTables.USER_METADATA,
              config.userMetadataId!
            )
            const { roles: _roles, ...userWithoutRoles } = config.getUser()

            expect(res).toEqual({
              ...userWithoutRoles,
              fullName: expect.any(String),
              _id: config.userMetadataId!,
              _rev: expect.any(String),
              roleId: "ADMIN",
              tableId: InternalTables.USER_METADATA,
            })
          })
      })

      describe("fetch", () => {
        it("fetches all rows for given tableId", async () => {
          const table = await config.api.table.save(defaultTable())
          const rows = await Promise.all([
            config.api.row.save(table._id!, { name: "foo" }),
            config.api.row.save(table._id!, { name: "bar" }),
          ])

          const res = await config.api.row.fetch(table._id!)
          expect(res.map(r => r._id)).toEqual(
            expect.arrayContaining(rows.map(r => r._id))
          )
        })

        it("returns 404 when table does not exist", async () => {
          await config.api.row.fetch("ta_unknown", { status: 404 })
        })
      })

      describe("update", () => {
        it("updates an existing row successfully", async () => {
          const existing = await config.api.row.save(table._id!, {
            name: "foo",
          })

          await expectRowUsage(0, async () => {
            const res = await config.api.row.save(table._id!, {
              _id: existing._id,
              _rev: existing._rev,
              name: "Updated Name",
            })

            expect(res.name).toEqual("Updated Name")
          })
        })

        !isInternal &&
          it("can update a row on an external table with a primary key", async () => {
            const tableName = uuid.v4().substring(0, 10)
            await client!.schema.createTable(tableName, table => {
              table.increments("id").primary()
              table.string("name")
            })

            const res = await config.api.datasource.fetchSchema({
              datasourceId: datasource!._id!,
            })
            const table = res.datasource.entities![tableName]

            const row = await config.api.row.save(table._id!, {
              id: 1,
              name: "Row 1",
            })

            const updatedRow = await config.api.row.save(table._id!, {
              _id: row._id!,
              name: "Row 1 Updated",
            })

            expect(updatedRow.name).toEqual("Row 1 Updated")

            const rows = await config.api.row.fetch(table._id!)
            expect(rows).toHaveLength(1)
          })

        isMSSQL &&
          it("can create and update rows for temporal external tables", async () => {
            const tableName = uuid.v4().replaceAll("-", "").substring(0, 20)
            await client!.raw(`
              CREATE TABLE [dbo].[${tableName}](
                [email] NVARCHAR(255) NOT NULL,
                [first_name] NVARCHAR(100) NOT NULL,
                [last_name] NVARCHAR(100) NOT NULL,
                [ValidFrom] DATETIME2(7) GENERATED ALWAYS AS ROW START NOT NULL,
                [ValidTo] DATETIME2(7) GENERATED ALWAYS AS ROW END NOT NULL,
                CONSTRAINT [PK_${tableName}] PRIMARY KEY CLUSTERED ([email]),
                PERIOD FOR SYSTEM_TIME ([ValidFrom], [ValidTo])
              )
              WITH (
                SYSTEM_VERSIONING = ON (HISTORY_TABLE = [dbo].[${tableName}_History])
              )
            `)

            const schemaRes = await config.api.datasource.fetchSchema({
              datasourceId: datasource!._id!,
            })
            const temporalTable = schemaRes.datasource.entities![tableName]

            const createdRow = await config.api.row.save(temporalTable._id!, {
              email: "john.doe@example.com",
              first_name: "John",
              last_name: "Doe",
            })

            const updatedRow = await config.api.row.save(temporalTable._id!, {
              _id: createdRow._id!,
              first_name: "Johnny",
              last_name: "Doe",
            })

            expect(updatedRow.first_name).toEqual("Johnny")

            const rows = await config.api.row.fetch(temporalTable._id!)
            expect(rows).toHaveLength(1)
            expect(rows[0].first_name).toEqual("Johnny")
            expect(
              schemaRes.datasource.entities![`${tableName}_History`]
            ).toBeUndefined()
          })

        describe("relations to same table", () => {
          let relatedRows: Row[]

          beforeAll(async () => {
            const relatedTable = await config.api.table.save(
              defaultTable({
                schema: {
                  name: { name: "name", type: FieldType.STRING },
                },
              })
            )
            const relatedTableId = relatedTable._id!
            table = await config.api.table.save(
              defaultTable({
                schema: {
                  name: { name: "name", type: FieldType.STRING },
                  related1: {
                    type: FieldType.LINK,
                    name: "related1",
                    fieldName: "main1",
                    tableId: relatedTableId,
                    relationshipType: RelationshipType.MANY_TO_MANY,
                  },
                  related2: {
                    type: FieldType.LINK,
                    name: "related2",
                    fieldName: "main2",
                    tableId: relatedTableId,
                    relationshipType: RelationshipType.MANY_TO_MANY,
                  },
                },
              })
            )
            relatedRows = await Promise.all([
              config.api.row.save(relatedTableId, { name: "foo" }),
              config.api.row.save(relatedTableId, { name: "bar" }),
              config.api.row.save(relatedTableId, { name: "baz" }),
              config.api.row.save(relatedTableId, { name: "boo" }),
            ])
          })

          it("can edit rows with both relationships", async () => {
            let row = await config.api.row.save(table._id!, {
              name: "test",
              related1: [relatedRows[0]._id!],
              related2: [relatedRows[1]._id!],
            })

            row = await config.api.row.save(table._id!, {
              ...row,
              related1: [relatedRows[0]._id!, relatedRows[1]._id!],
              related2: [relatedRows[2]._id!],
            })

            expect(row).toEqual(
              expect.objectContaining({
                name: "test",
                related1: expect.arrayContaining([
                  {
                    _id: relatedRows[0]._id,
                    primaryDisplay: relatedRows[0].name,
                  },
                  {
                    _id: relatedRows[1]._id,
                    primaryDisplay: relatedRows[1].name,
                  },
                ]),
                related2: [
                  {
                    _id: relatedRows[2]._id,
                    primaryDisplay: relatedRows[2].name,
                  },
                ],
              })
            )
          })

          it("can drop existing relationship", async () => {
            let row = await config.api.row.save(table._id!, {
              name: "test",
              related1: [relatedRows[0]._id!],
              related2: [relatedRows[1]._id!],
            })

            row = await config.api.row.save(table._id!, {
              ...row,
              related1: [],
              related2: [relatedRows[2]._id!],
            })

            expect(row).toEqual(
              expect.objectContaining({
                name: "test",
                related2: [
                  {
                    _id: relatedRows[2]._id,
                    primaryDisplay: relatedRows[2].name,
                  },
                ],
              })
            )
            expect(row.related1).toBeUndefined()
          })

          it("can drop both relationships", async () => {
            let row = await config.api.row.save(table._id!, {
              name: "test",
              related1: [relatedRows[0]._id!],
              related2: [relatedRows[1]._id!],
            })

            row = await config.api.row.save(table._id!, {
              ...row,
              related1: [],
              related2: [],
            })

            expect(row).toEqual(
              expect.objectContaining({
                name: "test",
              })
            )
            expect(row.related1).toBeUndefined()
            expect(row.related2).toBeUndefined()
          })
        })

        isSql &&
          describe("date", () => {
            it("should be able to write back a date fetched directly from the DB", async () => {
              const table = await config.api.table.save(
                saveTableRequest({
                  schema: {
                    date: {
                      name: "date",
                      type: FieldType.DATETIME,
                      dateOnly: true,
                    },
                  },
                })
              )

              const row = await config.api.row.save(table._id!, {
                date: "2023-01-26",
              })

              const rawRows = await client!(table.name)
                .select("*")
                .where({ id: row.id })

              await config.api.row.save(table._id!, {
                ...row,
                date: rawRows[0].date,
              })

              const fetchedRow = await config.api.row.get(table._id!, row._id!)

              expect(fetchedRow.date).toEqual("2023-01-26")
            })
          })
      })

      describe("patch", () => {
        let otherTable: Table

        beforeAll(async () => {
          table = await config.api.table.save(defaultTable())
          otherTable = await config.api.table.save(
            defaultTable({
              schema: {
                relationship: {
                  name: "relationship",
                  relationshipType: RelationshipType.ONE_TO_MANY,
                  type: FieldType.LINK,
                  tableId: table._id!,
                  fieldName: "relationship",
                },
              },
            })
          )
        })

        it("should update only the fields that are supplied", async () => {
          const existing = await config.api.row.save(table._id!, {
            name: "foo",
          })

          await expectRowUsage(0, async () => {
            const row = await config.api.row.patch(table._id!, {
              _id: existing._id!,
              _rev: existing._rev!,
              tableId: table._id!,
              name: "Updated Name",
            })

            expect(row.name).toEqual("Updated Name")
            expect(row.description).toEqual(existing.description)

            const savedRow = await config.api.row.get(table._id!, row._id!)

            expect(savedRow.description).toEqual(existing.description)
            expect(savedRow.name).toEqual("Updated Name")
          })
        })

        it("should not require the primary display", async () => {
          const existing = await config.api.row.save(table._id!, {
            name: "foo",
            description: "bar",
          })
          await expectRowUsage(0, async () => {
            const row = await config.api.row.patch(table._id!, {
              _id: existing._id!,
              _rev: existing._rev!,
              tableId: table._id!,
              description: "baz",
            })
            expect(row.description).toEqual("baz")
          })
        })

        it("should update only the fields that are supplied and emit the correct oldRow", async () => {
          let beforeRow = await config.api.row.save(table._id!, {
            name: "test",
            description: "test",
          })
          const opts = {
            name: "row:update",
            matchFn: (event: UpdatedRowEventEmitter) =>
              event.row._id === beforeRow._id,
          }
          const event = await waitForEvent(opts, async () => {
            await config.api.row.patch(table._id!, {
              _id: beforeRow._id!,
              _rev: beforeRow._rev!,
              tableId: table._id!,
              name: "Updated Name",
            })
          })

          expect(event.oldRow).toBeDefined()
          expect(event.oldRow.name).toEqual("test")
          expect(event.row.name).toEqual("Updated Name")
          expect(event.oldRow.description).toEqual(beforeRow.description)
          expect(event.row.description).toEqual(beforeRow.description)
        })

        it("should throw an error when given improper types", async () => {
          const existing = await config.api.row.save(table._id!, {
            name: "foo",
          })

          await expectRowUsage(0, async () => {
            await config.api.row.patch(
              table._id!,
              {
                _id: existing._id!,
                _rev: existing._rev!,
                tableId: table._id!,
                name: 1,
              },
              { status: 400 }
            )
          })
        })

        it("should not overwrite links if those links are not set", async () => {
          let linkField: FieldSchema = {
            type: FieldType.LINK,
            name: "",
            fieldName: "",
            constraints: {
              type: "array",
              presence: false,
            },
            relationshipType: RelationshipType.ONE_TO_MANY,
            tableId: InternalTable.USER_METADATA,
          }

          let table = await config.api.table.save({
            name: "TestTable",
            type: "table",
            sourceType: TableSourceType.INTERNAL,
            sourceId: INTERNAL_TABLE_SOURCE_ID,
            schema: {
              user1: { ...linkField, name: "user1", fieldName: "user1" },
              user2: { ...linkField, name: "user2", fieldName: "user2" },
            },
          })

          let user1 = await config.createUser()
          let user2 = await config.createUser()

          let row = await config.api.row.save(table._id!, {
            user1: [{ _id: user1._id }],
            user2: [{ _id: user2._id }],
          })

          let getResp = await config.api.row.get(table._id!, row._id!)
          expect(getResp.user1[0]._id).toEqual(user1._id)
          expect(getResp.user2[0]._id).toEqual(user2._id)

          let patchResp = await config.api.row.patch(table._id!, {
            _id: row._id!,
            _rev: row._rev!,
            tableId: table._id!,
            user1: [{ _id: user2._id }],
          })
          expect(patchResp.user1[0]._id).toEqual(user2._id)
          expect(patchResp.user2[0]._id).toEqual(user2._id)

          getResp = await config.api.row.get(table._id!, row._id!)
          expect(getResp.user1[0]._id).toEqual(user2._id)
          expect(getResp.user2[0]._id).toEqual(user2._id)
        })

        it("should be able to remove a relationship from many side", async () => {
          const row = await config.api.row.save(otherTable._id!, {
            name: "test",
            description: "test",
          })
          const row2 = await config.api.row.save(otherTable._id!, {
            name: "test",
            description: "test",
          })
          const { _id } = await config.api.row.save(table._id!, {
            name: "test",
            relationship: [{ _id: row._id }, { _id: row2._id }],
          })
          const relatedRow = await config.api.row.get(table._id!, _id!, {
            status: 200,
          })
          expect(relatedRow.relationship.length).toEqual(2)
          await config.api.row.save(table._id!, {
            ...relatedRow,
            relationship: [{ _id: row._id }],
          })
          const afterRelatedRow = await config.api.row.get(table._id!, _id!, {
            status: 200,
          })
          expect(afterRelatedRow.relationship.length).toEqual(1)
          expect(afterRelatedRow.relationship[0]._id).toEqual(row._id)
        })

        it("should be able to update relationships when both columns are same name", async () => {
          let row = await config.api.row.save(table._id!, {
            name: "test",
            description: "test",
          })
          let row2 = await config.api.row.save(otherTable._id!, {
            name: "test",
            description: "test",
            relationship: [row._id],
          })
          row = await config.api.row.get(table._id!, row._id!)
          expect(row.relationship.length).toBe(1)
          const resp = await config.api.row.patch(table._id!, {
            _id: row._id!,
            _rev: row._rev!,
            tableId: row.tableId!,
            name: "test2",
            relationship: [row2._id],
          })
          expect(resp.relationship.length).toBe(1)
        })

        it("should be able to keep linked data when updating from views that trims links from the main table", async () => {
          let row = await config.api.row.save(table._id!, {
            name: "main",
            description: "main description",
          })
          const row2 = await config.api.row.save(otherTable._id!, {
            name: "link",
            description: "link description",
            relationship: [row._id],
          })

          const view = await config.api.viewV2.create({
            tableId: table._id!,
            name: "view",
            schema: {
              name: { visible: true },
            },
          })
          const resp = await config.api.row.patch(view.id, {
            _id: row._id!,
            _rev: row._rev!,
            tableId: row.tableId!,
            name: "test2",
            relationship: [row2._id],
          })
          expect(resp.relationship).toBeUndefined()

          const updatedRow = await config.api.row.get(table._id!, row._id!)
          expect(updatedRow.relationship.length).toBe(1)
        })

        it("should be able to keep linked data when updating from views that trims links from the foreign table", async () => {
          let row = await config.api.row.save(table._id!, {
            name: "main",
            description: "main description",
          })
          const row2 = await config.api.row.save(otherTable._id!, {
            name: "link",
            description: "link description",
            relationship: [row._id],
          })

          const view = await config.api.viewV2.create({
            tableId: otherTable._id!,
            name: "view",
          })
          await config.api.row.patch(view.id, {
            _id: row2._id!,
            _rev: row2._rev!,
            tableId: row2.tableId!,
          })

          const updatedRow = await config.api.row.get(table._id!, row._id!)
          expect(updatedRow.relationship.length).toBe(1)
        })

        !isInternal &&
          // MSSQL needs a setting called IDENTITY_INSERT to be set to ON to allow writing
          // to identity columns. This is not something Budibase does currently.
          !isMSSQL &&
          it("should support updating fields that are part of a composite key", async () => {
            const tableRequest = saveTableRequest({
              primary: ["number", "string"],
              schema: {
                string: {
                  type: FieldType.STRING,
                  name: "string",
                },
                number: {
                  type: FieldType.NUMBER,
                  name: "number",
                },
              },
            })

            delete tableRequest.schema.id

            const table = await config.api.table.save(tableRequest)

            const stringValue = generator.word()

            // MySQL and MariaDB auto-increment fields have a minimum value of 1. If
            // you try to save a row with a value of 0 it will use 1 instead.
            const naturalValue = generator.integer({ min: 1, max: 1000 })

            const existing = await config.api.row.save(table._id!, {
              string: stringValue,
              number: naturalValue,
            })

            expect(existing._id).toEqual(
              `%5B${naturalValue}%2C'${stringValue}'%5D`
            )

            const row = await config.api.row.patch(table._id!, {
              _id: existing._id!,
              _rev: existing._rev!,
              tableId: table._id!,
              string: stringValue,
              number: 1500,
            })

            expect(row._id).toEqual(`%5B${"1500"}%2C'${stringValue}'%5D`)
          })
      })

      describe("destroy", () => {
        beforeAll(async () => {
          table = await config.api.table.save(defaultTable())
        })

        it("should be able to delete a row", async () => {
          const createdRow = await config.api.row.save(table._id!, {
            name: "foo",
          })

          await expectRowUsage(isInternal ? -1 : 0, async () => {
            const res = await config.api.row.bulkDelete(table._id!, {
              rows: [createdRow],
            })
            expect(res[0]._id).toEqual(createdRow._id)
          })
        })

        it("should be able to delete a row with ID only", async () => {
          const createdRow = await config.api.row.save(table._id!, {
            name: "foo",
          })

          await expectRowUsage(isInternal ? -1 : 0, async () => {
            const res = await config.api.row.bulkDelete(table._id!, {
              rows: [createdRow._id!],
            })
            expect(res[0]._id).toEqual(createdRow._id)
            expect(res[0].tableId).toEqual(table._id!)
          })
        })

        isInternal &&
          it("does not bulk delete documents outside the requested table", async () => {
            const getMetadata = () =>
              config.doInContext(config.getDevWorkspaceId(), () =>
                context.getWorkspaceDB().get<Workspace>("app_metadata")
              )
            const metadataBefore = await getMetadata()

            await config.api.row.bulkDelete(
              table._id!,
              { rows: [{ _id: "app_metadata" }] },
              { status: 500 }
            )

            const metadataAfter = await getMetadata()
            expect(metadataAfter._rev).toEqual(metadataBefore._rev)
          })

        it("should be able to bulk delete rows, including a row that doesn't exist", async () => {
          const createdRow = await config.api.row.save(table._id!, {
            name: "foo",
          })
          const createdRow2 = await config.api.row.save(table._id!, {
            name: "bar",
          })

          const res = await config.api.row.bulkDelete(table._id!, {
            rows: [createdRow, createdRow2, { _id: "9999999" }],
          })

          expect(res.map(r => r._id)).toEqual(
            expect.arrayContaining([createdRow._id, createdRow2._id])
          )
          expect(res.length).toEqual(2)
        })

        describe("relations to same table", () => {
          let relatedRows: Row[]

          beforeAll(async () => {
            const relatedTable = await config.api.table.save(
              defaultTable({
                schema: {
                  name: { name: "name", type: FieldType.STRING },
                },
              })
            )
            const relatedTableId = relatedTable._id!
            table = await config.api.table.save(
              defaultTable({
                schema: {
                  name: { name: "name", type: FieldType.STRING },
                  related1: {
                    type: FieldType.LINK,
                    name: "related1",
                    fieldName: "main1",
                    tableId: relatedTableId,
                    relationshipType: RelationshipType.MANY_TO_MANY,
                  },
                  related2: {
                    type: FieldType.LINK,
                    name: "related2",
                    fieldName: "main2",
                    tableId: relatedTableId,
                    relationshipType: RelationshipType.MANY_TO_MANY,
                  },
                },
              })
            )
            relatedRows = await Promise.all([
              config.api.row.save(relatedTableId, { name: "foo" }),
              config.api.row.save(relatedTableId, { name: "bar" }),
              config.api.row.save(relatedTableId, { name: "baz" }),
              config.api.row.save(relatedTableId, { name: "boo" }),
            ])
          })

          it("can delete rows with both relationships", async () => {
            const row = await config.api.row.save(table._id!, {
              name: "test",
              related1: [relatedRows[0]._id!],
              related2: [relatedRows[1]._id!],
            })

            await config.api.row.delete(table._id!, { _id: row._id! })

            await config.api.row.get(table._id!, row._id!, { status: 404 })
          })

          it("can delete rows with empty relationships", async () => {
            const row = await config.api.row.save(table._id!, {
              name: "test",
              related1: [],
              related2: [],
            })

            await config.api.row.delete(table._id!, { _id: row._id! })

            await config.api.row.get(table._id!, row._id!, { status: 404 })
          })
        })
      })

      describe("validate", () => {
        beforeAll(async () => {
          table = await config.api.table.save(defaultTable())
        })

        it("should return no errors on valid row", async () => {
          await expectRowUsage(0, async () => {
            const res = await config.api.row.validate(table._id!, {
              name: "ivan",
            })

            expect(res.valid).toBe(true)
            expect(Object.keys(res.errors)).toEqual([])
          })
        })

        it("should errors on invalid row", async () => {
          await expectRowUsage(0, async () => {
            const res = await config.api.row.validate(table._id!, { name: 1 })

            if (isInternal) {
              expect(res.valid).toBe(false)
              expect(Object.keys(res.errors)).toEqual(["name"])
            } else {
              // Validation for external is not implemented, so it will always return valid
              expect(res.valid).toBe(true)
              expect(Object.keys(res.errors)).toEqual([])
            }
          })
        })
      })

      describe("bulkDelete", () => {
        beforeAll(async () => {
          table = await config.api.table.save(defaultTable())
        })

        it("should be able to delete a bulk set of rows", async () => {
          const row1 = await config.api.row.save(table._id!, { name: "foo" })
          const row2 = await config.api.row.save(table._id!, { name: "bar" })

          await expectRowUsage(isInternal ? -2 : 0, async () => {
            const res = await config.api.row.bulkDelete(table._id!, {
              rows: [row1, row2],
            })

            expect(res.length).toEqual(2)
            await config.api.row.get(table._id!, row1._id!, { status: 404 })
          })
        })

        it("should be able to delete a variety of row set types", async () => {
          const [row1, row2, row3] = await Promise.all([
            config.api.row.save(table._id!, { name: "foo" }),
            config.api.row.save(table._id!, { name: "bar" }),
            config.api.row.save(table._id!, { name: "baz" }),
          ])

          await expectRowUsage(isInternal ? -3 : 0, async () => {
            const res = await config.api.row.bulkDelete(table._id!, {
              rows: [row1, row2._id!, { _id: row3._id }],
            })

            expect(res.length).toEqual(3)
            await config.api.row.get(table._id!, row1._id!, { status: 404 })
          })
        })

        it("should accept a valid row object and delete the row", async () => {
          const row1 = await config.api.row.save(table._id!, { name: "foo" })

          await expectRowUsage(isInternal ? -1 : 0, async () => {
            const res = await config.api.row.delete(
              table._id!,
              row1 as DeleteRow
            )

            expect(res.id).toEqual(row1._id)
            await config.api.row.get(table._id!, row1._id!, { status: 404 })
          })
        })

        it.each([{ not: "valid" }, { rows: 123 }, "invalid"])(
          "should ignore malformed/invalid delete request: %s",
          async (request: any) => {
            await expectRowUsage(0, async () => {
              await config.api.row.delete(table._id!, request, {
                status: 400,
                body: {
                  message: "Invalid delete rows request",
                },
              })
            })
          }
        )
      })

      describe("bulkImport", () => {
        isInternal &&
          it("should update Auto ID field after bulk import", async () => {
            const table = await config.api.table.save(
              saveTableRequest({
                primary: ["autoId"],
                schema: {
                  autoId: {
                    name: "autoId",
                    type: FieldType.NUMBER,
                    subtype: AutoFieldSubType.AUTO_ID,
                    autocolumn: true,
                    constraints: {
                      type: "number",
                      presence: false,
                    },
                  },
                },
              })
            )

            let row = await config.api.row.save(table._id!, {})
            expect(row.autoId).toEqual(1)

            await config.api.row.bulkImport(table._id!, {
              rows: [{ autoId: 2 }],
            })

            row = await config.api.row.save(table._id!, {})
            expect(row.autoId).toEqual(3)
          })

        isInternal &&
          it("should reject bulkImporting relationship fields", async () => {
            const table1 = await config.api.table.save(saveTableRequest())
            const table2 = await config.api.table.save(
              saveTableRequest({
                schema: {
                  relationship: {
                    name: "relationship",
                    type: FieldType.LINK,
                    tableId: table1._id!,
                    relationshipType: RelationshipType.ONE_TO_MANY,
                    fieldName: "relationship",
                  },
                },
              })
            )

            const table1Row1 = await config.api.row.save(table1._id!, {})
            await config.api.row.bulkImport(
              table2._id!,
              {
                rows: [{ relationship: [table1Row1._id!] }],
              },
              {
                status: 400,
                body: {
                  message:
                    'Can\'t bulk import relationship fields for internal databases, found value in field "relationship"',
                },
              }
            )
          })

        it("should be able to bulkImport rows", async () => {
          const table = await config.api.table.save(
            saveTableRequest({
              schema: {
                name: {
                  type: FieldType.STRING,
                  name: "name",
                },
                description: {
                  type: FieldType.STRING,
                  name: "description",
                },
              },
            })
          )

          await expectRowUsage(isInternal ? 2 : 0, async () => {
            await config.api.row.bulkImport(table._id!, {
              rows: [
                {
                  name: "Row 1",
                  description: "Row 1 description",
                },
                {
                  name: "Row 2",
                  description: "Row 2 description",
                },
              ],
            })

            const rows = await config.api.row.fetch(table._id!)
            expect(rows.length).toEqual(2)

            rows.sort((a, b) => a.name.localeCompare(b.name))
            expect(rows[0].name).toEqual("Row 1")
            expect(rows[0].description).toEqual("Row 1 description")
            expect(rows[1].name).toEqual("Row 2")
            expect(rows[1].description).toEqual("Row 2 description")
          })
        })

        isInternal &&
          it("should be able to update existing rows on bulkImport", async () => {
            const table = await config.api.table.save(
              saveTableRequest({
                schema: {
                  name: {
                    type: FieldType.STRING,
                    name: "name",
                  },
                  description: {
                    type: FieldType.STRING,
                    name: "description",
                  },
                },
              })
            )

            const existingRow = await config.api.row.save(table._id!, {
              name: "Existing row",
              description: "Existing description",
            })

            await expectRowUsage(2, async () => {
              await config.api.row.bulkImport(table._id!, {
                rows: [
                  {
                    name: "Row 1",
                    description: "Row 1 description",
                  },
                  { ...existingRow, name: "Updated existing row" },
                  {
                    name: "Row 2",
                    description: "Row 2 description",
                  },
                ],
                identifierFields: ["_id"],
              })

              const rows = await config.api.row.fetch(table._id!)
              expect(rows.length).toEqual(3)

              rows.sort((a, b) => a.name.localeCompare(b.name))
              expect(rows[0].name).toEqual("Row 1")
              expect(rows[0].description).toEqual("Row 1 description")
              expect(rows[1].name).toEqual("Row 2")
              expect(rows[1].description).toEqual("Row 2 description")
              expect(rows[2].name).toEqual("Updated existing row")
              expect(rows[2].description).toEqual("Existing description")
            })
          })

        isInternal &&
          it("should create new rows if not identifierFields are provided", async () => {
            const table = await config.api.table.save(
              saveTableRequest({
                schema: {
                  name: {
                    type: FieldType.STRING,
                    name: "name",
                  },
                  description: {
                    type: FieldType.STRING,
                    name: "description",
                  },
                },
              })
            )

            const existingRow = await config.api.row.save(table._id!, {
              name: "Existing row",
              description: "Existing description",
            })

            await expectRowUsage(3, async () => {
              await config.api.row.bulkImport(table._id!, {
                rows: [
                  {
                    name: "Row 1",
                    description: "Row 1 description",
                  },
                  { ...existingRow, name: "Updated existing row" },
                  {
                    name: "Row 2",
                    description: "Row 2 description",
                  },
                ],
              })

              const rows = await config.api.row.fetch(table._id!)
              expect(rows.length).toEqual(4)

              rows.sort((a, b) => a.name.localeCompare(b.name))
              expect(rows[0].name).toEqual("Existing row")
              expect(rows[0].description).toEqual("Existing description")
              expect(rows[1].name).toEqual("Row 1")
              expect(rows[1].description).toEqual("Row 1 description")
              expect(rows[2].name).toEqual("Row 2")
              expect(rows[2].description).toEqual("Row 2 description")
              expect(rows[3].name).toEqual("Updated existing row")
              expect(rows[3].description).toEqual("Existing description")
            })
          })

        // Upserting isn't yet supported in MSSQL / Oracle, see:
        //   https://github.com/knex/knex/pull/6050
        !isMSSQL &&
          !isOracle &&
          it("should be able to update existing rows with bulkImport", async () => {
            const table = await config.api.table.save(
              saveTableRequest({
                primary: ["userId"],
                schema: {
                  userId: {
                    type: FieldType.NUMBER,
                    name: "userId",
                    constraints: {
                      presence: true,
                    },
                  },
                  name: {
                    type: FieldType.STRING,
                    name: "name",
                  },
                  description: {
                    type: FieldType.STRING,
                    name: "description",
                  },
                },
              })
            )

            const row1 = await config.api.row.save(table._id!, {
              userId: 1,
              name: "Row 1",
              description: "Row 1 description",
            })

            const row2 = await config.api.row.save(table._id!, {
              userId: 2,
              name: "Row 2",
              description: "Row 2 description",
            })

            await config.api.row.bulkImport(table._id!, {
              identifierFields: ["userId"],
              rows: [
                {
                  userId: row1.userId,
                  name: "Row 1 updated",
                  description: "Row 1 description updated",
                },
                {
                  userId: row2.userId,
                  name: "Row 2 updated",
                  description: "Row 2 description updated",
                },
                {
                  userId: 3,
                  name: "Row 3",
                  description: "Row 3 description",
                },
              ],
            })

            const rows = await config.api.row.fetch(table._id!)
            expect(rows.length).toEqual(3)

            rows.sort((a, b) => a.name.localeCompare(b.name))
            expect(rows[0].name).toEqual("Row 1 updated")
            expect(rows[0].description).toEqual("Row 1 description updated")
            expect(rows[1].name).toEqual("Row 2 updated")
            expect(rows[1].description).toEqual("Row 2 description updated")
            expect(rows[2].name).toEqual("Row 3")
            expect(rows[2].description).toEqual("Row 3 description")
          })

        // Upserting isn't yet supported in MSSQL or Oracle, see:
        //   https://github.com/knex/knex/pull/6050
        !isMSSQL &&
          !isOracle &&
          !isInternal &&
          it("should be able to update existing rows with composite primary keys with bulkImport", async () => {
            const tableName = uuid.v4()
            await client?.schema.createTable(tableName, table => {
              table.integer("companyId")
              table.integer("userId")
              table.string("name")
              table.string("description")
              table.primary(["companyId", "userId"])
            })

            const resp = await config.api.datasource.fetchSchema({
              datasourceId: datasource!._id!,
            })
            const table = resp.datasource.entities![tableName]

            const row1 = await config.api.row.save(table._id!, {
              companyId: 1,
              userId: 1,
              name: "Row 1",
              description: "Row 1 description",
            })

            const row2 = await config.api.row.save(table._id!, {
              companyId: 1,
              userId: 2,
              name: "Row 2",
              description: "Row 2 description",
            })

            await config.api.row.bulkImport(table._id!, {
              identifierFields: ["companyId", "userId"],
              rows: [
                {
                  companyId: 1,
                  userId: row1.userId,
                  name: "Row 1 updated",
                  description: "Row 1 description updated",
                },
                {
                  companyId: 1,
                  userId: row2.userId,
                  name: "Row 2 updated",
                  description: "Row 2 description updated",
                },
                {
                  companyId: 1,
                  userId: 3,
                  name: "Row 3",
                  description: "Row 3 description",
                },
              ],
            })

            const rows = await config.api.row.fetch(table._id!)
            expect(rows.length).toEqual(3)

            rows.sort((a, b) => a.name.localeCompare(b.name))
            expect(rows[0].name).toEqual("Row 1 updated")
            expect(rows[0].description).toEqual("Row 1 description updated")
            expect(rows[1].name).toEqual("Row 2 updated")
            expect(rows[1].description).toEqual("Row 2 description updated")
            expect(rows[2].name).toEqual("Row 3")
            expect(rows[2].description).toEqual("Row 3 description")
          })

        // Upserting isn't yet supported in MSSQL/Oracle, see:
        //   https://github.com/knex/knex/pull/6050
        !isMSSQL &&
          !isOracle &&
          !isInternal &&
          it("should be able to update existing rows an autoID primary key", async () => {
            const tableName = uuid.v4()
            await client!.schema.createTable(tableName, table => {
              table.increments("userId").primary()
              table.string("name")
            })

            const resp = await config.api.datasource.fetchSchema({
              datasourceId: datasource!._id!,
            })
            const table = resp.datasource.entities![tableName]

            const row1 = await config.api.row.save(table._id!, {
              name: "Clare",
            })

            const row2 = await config.api.row.save(table._id!, {
              name: "Jeff",
            })

            await config.api.row.bulkImport(table._id!, {
              identifierFields: ["userId"],
              rows: [
                {
                  userId: row1.userId,
                  name: "Clare updated",
                },
                {
                  userId: row2.userId,
                  name: "Jeff updated",
                },
              ],
            })

            const rows = await config.api.row.fetch(table._id!)
            expect(rows.length).toEqual(2)

            rows.sort((a, b) => a.name.localeCompare(b.name))
            expect(rows[0].name).toEqual("Clare updated")
            expect(rows[1].name).toEqual("Jeff updated")
          })

        it("should reject bulkImport date only fields with wrong format", async () => {
          const table = await config.api.table.save(
            saveTableRequest({
              schema: {
                date: {
                  type: FieldType.DATETIME,
                  dateOnly: true,
                  name: "date",
                },
              },
            })
          )

          await config.api.row.bulkImport(
            table._id!,
            {
              rows: [
                {
                  date: "01.02.2024",
                },
              ],
            },
            {
              status: 400,
              body: {
                message:
                  'Invalid format for field "date": "01.02.2024". Date-only fields must be in the format "YYYY-MM-DD".',
              },
            }
          )
        })

        it("should reject bulkImport date time fields with wrong format", async () => {
          const table = await config.api.table.save(
            saveTableRequest({
              schema: {
                date: {
                  type: FieldType.DATETIME,
                  name: "date",
                },
              },
            })
          )

          await config.api.row.bulkImport(
            table._id!,
            {
              rows: [
                {
                  date: "01.02.2024",
                },
              ],
            },
            {
              status: 400,
              body: {
                message:
                  'Invalid format for field "date": "01.02.2024". Datetime fields must be in ISO format, e.g. "YYYY-MM-DDTHH:MM:SSZ".',
              },
            }
          )
        })

        it("should reject bulkImport time fields with wrong format", async () => {
          const table = await config.api.table.save(
            saveTableRequest({
              schema: {
                time: {
                  type: FieldType.DATETIME,
                  timeOnly: true,
                  name: "time",
                },
              },
            })
          )

          await config.api.row.bulkImport(
            table._id!,
            {
              rows: [
                {
                  time: "3pm",
                },
              ],
            },
            {
              status: 400,
              body: {
                message:
                  'Invalid format for field "time": "3pm". Time-only fields must be in the format "HH:MM:SS".',
              },
            }
          )
        })
      })

      describe("enrich", () => {
        beforeAll(async () => {
          table = await config.api.table.save(defaultTable())
        })

        it("should allow enriching some linked rows", async () => {
          const { linkedTable, firstRow, secondRow } = await tenancy.doInTenant(
            config.getTenantId(),
            async () => {
              const linkedTable = await config.api.table.save(
                defaultTable({
                  schema: {
                    link: {
                      name: "link",
                      fieldName: "link",
                      type: FieldType.LINK,
                      relationshipType: RelationshipType.ONE_TO_MANY,
                      tableId: table._id!,
                    },
                  },
                })
              )
              const firstRow = await config.api.row.save(table._id!, {
                name: "Test Contact",
                description: "original description",
              })
              const secondRow = await config.api.row.save(linkedTable._id!, {
                name: "Test 2",
                description: "og desc",
                link: [{ _id: firstRow._id }],
              })
              return { linkedTable, firstRow, secondRow }
            }
          )

          await expectRowUsage(0, async () => {
            // test basic enrichment
            const resBasic = await config.api.row.get(
              linkedTable._id!,
              secondRow._id!
            )
            expect(resBasic.link.length).toBe(1)
            expect(resBasic.link[0]).toEqual({
              _id: firstRow._id,
              primaryDisplay: firstRow.name,
            })

            // test full enrichment
            const resEnriched = await config.api.row.getEnriched(
              linkedTable._id!,
              secondRow._id!
            )
            expect(resEnriched.link.length).toBe(1)
            expect(resEnriched.link[0]._id).toBe(firstRow._id)
            expect(resEnriched.link[0].name).toBe("Test Contact")
            expect(resEnriched.link[0].description).toBe("original description")
          })
        })
      })

      describe("attachments and signatures", () => {
        function generateAttachment(value: string) {
          return {
            key: `${config.getProdWorkspaceId()}/attachments/${value}`,
          }
        }
        const newCsv = () => `${uuid.v4()}.csv`

        const coreAttachmentEnrichment = async (
          schema: TableSchema,
          field: string,
          attachmentCfg: string | string[]
        ) => {
          const testTable = await config.api.table.save(
            defaultTable({
              schema,
            })
          )
          const draftRow = {
            name: "test",
            description: "test",
            [field]:
              typeof attachmentCfg === "string"
                ? generateAttachment(attachmentCfg)
                : attachmentCfg.map(generateAttachment),
            tableId: testTable._id,
          }
          const row = await config.api.row.save(testTable._id!, draftRow)

          await withEnv({ SELF_HOSTED: "true" }, async () => {
            return context.doInWorkspaceContext(
              config.getDevWorkspaceId(),
              async () => {
                const enriched: Row[] = await outputProcessing(testTable, [row])
                const [targetRow] = enriched
                const attachmentEntries = Array.isArray(targetRow[field])
                  ? targetRow[field]
                  : [targetRow[field]]

                for (const entry of attachmentEntries) {
                  const attachmentId = entry.key.split("/").pop()
                  expect(entry.url.split("?")[0]).toBe(
                    `/files/signed/prod-budi-app-assets/${config.getProdWorkspaceId()}/attachments/${attachmentId}`
                  )
                }
              }
            )
          })
          return { row, table: testTable }
        }

        it("should allow enriching single attachment rows", async () => {
          await coreAttachmentEnrichment(
            {
              attachment: {
                type: FieldType.ATTACHMENT_SINGLE,
                name: "attachment",
                constraints: { presence: false },
              },
            },
            "attachment",
            newCsv()
          )
        })

        it("should allow updating single attachment row", async () => {
          const { row, table } = await coreAttachmentEnrichment(
            {
              attachment: {
                type: FieldType.ATTACHMENT_SINGLE,
                name: "attachment",
                constraints: { presence: false },
              },
            },
            "attachment",
            newCsv()
          )

          const newAttachment = generateAttachment(newCsv())
          row["attachment"] = newAttachment
          const updated = await config.api.row.save(table._id!, row)
          expect(updated.attachment.key).toBe(newAttachment.key)
        })

        it("should allow updating signature row", async () => {
          const { table, row } = await coreAttachmentEnrichment(
            {
              signature: {
                type: FieldType.SIGNATURE_SINGLE,
                name: "signature",
                constraints: { presence: false },
              },
            },
            "signature",
            `${uuid.v4()}.png`
          )

          const newSignature = generateAttachment(`${uuid.v4()}.png`)
          row["signature"] = newSignature
          const updated = await config.api.row.save(table._id!, row)
          expect(updated.signature.key).toBe(newSignature.key)
        })

        it("should allow enriching attachment list rows", async () => {
          await coreAttachmentEnrichment(
            {
              attachments: {
                type: FieldType.ATTACHMENTS,
                name: "attachments",
                constraints: { type: "array", presence: false },
              },
            },
            "attachments",
            [newCsv()]
          )
        })

        it("should allow enriching signature rows", async () => {
          await coreAttachmentEnrichment(
            {
              signature: {
                type: FieldType.SIGNATURE_SINGLE,
                name: "signature",
                constraints: { presence: false },
              },
            },
            "signature",
            `${uuid.v4()}.png`
          )
        })

        !isInternal &&
          describe("external database attachment authorization", () => {
            it("should allow non-creator users to update attachment fields", async () => {
              // Create a table with attachment field
              const attachmentTable = await config.api.table.save(
                defaultTable({
                  schema: {
                    name: {
                      type: FieldType.STRING,
                      name: "name",
                      constraints: { presence: true },
                    },
                    attachment: {
                      type: FieldType.ATTACHMENT_SINGLE,
                      name: "attachment",
                      constraints: { presence: false },
                    },
                  },
                })
              )

              // Create a row with initial attachment as a creator user
              const initialAttachment = generateAttachment(newCsv())
              const createdRow = await config.api.row.save(
                attachmentTable._id!,
                {
                  name: "test row",
                  attachment: initialAttachment,
                }
              )
              await config.publish()

              // Switch to a non-creator user context (use admin role but not creator)
              await config.loginAsRole(
                "ADMIN", // Admin role but not creator
                async () => {
                  // Try to update the row with a new attachment
                  const newAttachment = generateAttachment(newCsv())
                  const updatedRowData = {
                    ...createdRow,
                    attachment: newAttachment,
                  }

                  // This should NOT fail with "Not Authorized" error
                  const updatedRow = await config.api.row.save(
                    attachmentTable._id!,
                    updatedRowData
                  )

                  expect(updatedRow.attachment.key).toBe(newAttachment.key)
                  expect(updatedRow.name).toBe("test row")
                }
              )
            })

            it("should allow non-creator users to upload attachments to tables", async () => {
              const attachmentTable = await config.api.table.save(
                defaultTable({
                  schema: {
                    name: {
                      type: FieldType.STRING,
                      name: "name",
                      constraints: { presence: true },
                    },
                    attachment: {
                      type: FieldType.ATTACHMENT_SINGLE,
                      name: "attachment",
                      constraints: { presence: false },
                    },
                  },
                })
              )
              await config.publish()

              // Switch to a non-creator user context
              await config.loginAsRole("ADMIN", async () => {
                const response = await config.api.attachment.upload(
                  attachmentTable._id!,
                  "test.txt",
                  Buffer.from("test content")
                )

                expect(response).toBeDefined()
                expect(Array.isArray(response)).toBe(true)
                expect(response.length).toBe(1)
                expect(response[0]).toHaveProperty("key")
                expect(response[0]).toHaveProperty("url")
              })
            })
          })
      })

      describe("exportRows", () => {
        beforeEach(async () => {
          table = await config.api.table.save(defaultTable())
        })

        isInternal &&
          it("should not export internal couchdb fields", async () => {
            const existing = await config.api.row.save(table._id!, {
              name: generator.guid(),
              description: generator.paragraph(),
            })
            const res = await config.api.row.exportRows(table._id!, {
              rows: [existing._id!],
            })
            const results = JSON.parse(res)
            expect(results.length).toEqual(1)
            const row = results[0]

            expect(Object.keys(row)).toEqual(["_id", "name", "description"])
          })

        isInternal &&
          it("excludes rows belonging to a different table", async () => {
            const otherTable = await config.api.table.save(defaultTable())
            const ownRow = await config.api.row.save(table._id!, {
              name: "Own row",
            })
            const foreignRow = await config.api.row.save(otherTable._id!, {
              name: "Foreign row",
            })

            const exported = await config.api.row.exportRows(table._id!, {
              rows: [foreignRow._id!, ownRow._id!],
            })
            expect(JSON.parse(exported)).toEqual([
              { _id: ownRow._id, name: "Own row" },
            ])
          })

        !isInternal &&
          it("should allow exporting all columns", async () => {
            const existing = await config.api.row.save(table._id!, {
              name: "foo",
            })
            const res = await config.api.row.exportRows(table._id!, {
              rows: [existing._id!],
            })
            const results = JSON.parse(res)
            expect(results.length).toEqual(1)
            const row = results[0]

            // Ensure all original columns were exported
            expect(Object.keys(row).length).toBe(Object.keys(existing).length)
            Object.keys(existing).forEach(key => {
              expect(row[key]).toEqual(existing[key])
            })
          })

        it("should allow exporting without filtering", async () => {
          const existing = await config.api.row.save(table._id!, {
            name: "foo",
          })
          const res = await config.api.row.exportRows(table._id!)
          const results = JSON.parse(res)
          expect(results.length).toEqual(1)
          const row = results[0]

          expect(row._id).toEqual(existing._id)
        })

        isInternal &&
          it("should export rows using multiple sort columns", async () => {
            await config.api.row.save(table._id!, {
              name: "A",
              description: "1",
            })
            await config.api.row.save(table._id!, {
              name: "B",
              description: "1",
            })
            await config.api.row.save(table._id!, {
              name: "A",
              description: "2",
            })

            const response = await config.api.row.exportRows(table._id!, {
              sort: {
                name: {
                  direction: SortOrder.ASCENDING,
                },
                description: {
                  direction: SortOrder.DESCENDING,
                },
              },
            })

            expect(
              JSON.parse(response).map(
                (row: Row) => `${row.name}-${row.description}`
              )
            ).toEqual(["A-2", "A-1", "B-1"])
          })

        it("exports only selected column metadata with JSON schema", async () => {
          const existing = await config.api.row.save(table._id!, {
            name: "Exported",
            description: "Hidden",
          })
          const exported = await config.api.row.exportRows(
            table._id!,
            { rows: [existing._id!], columns: ["name"] },
            RowExportFormat.JSON_WITH_SCHEMA
          )
          const result = JSON.parse(exported)
          expect(Object.keys(result.schema)).toEqual(["name"])
          expect(result.rows).toEqual([{ name: "Exported" }])
        })

        it("should allow exporting only certain columns", async () => {
          const existing = await config.api.row.save(table._id!, {
            name: "foo",
          })
          const res = await config.api.row.exportRows(table._id!, {
            rows: [existing._id!],
            columns: ["_id"],
          })
          const results = JSON.parse(res)
          expect(results.length).toEqual(1)
          const row = results[0]

          // Ensure only the _id column was exported
          expect(Object.keys(row).length).toEqual(1)
          expect(row._id).toEqual(existing._id)
        })

        it("should handle single quotes in row filtering", async () => {
          const existing = await config.api.row.save(table._id!, {
            name: "foo",
          })
          const res = await config.api.row.exportRows(table._id!, {
            rows: [`['${existing._id!}']`],
          })
          const results = JSON.parse(res)
          expect(results.length).toEqual(1)
          const row = results[0]
          expect(row._id).toEqual(existing._id)
        })

        it("should return an error if no table is found", async () => {
          const existing = await config.api.row.save(table._id!, {
            name: "foo",
          })
          await config.api.row.exportRows(
            "ta_unknown",
            { rows: [existing._id!] },
            RowExportFormat.JSON,
            { status: 404 }
          )
        })

        // MSSQL needs a setting called IDENTITY_INSERT to be set to ON to allow writing
        // to identity columns. This is not something Budibase does currently.
        !isMSSQL &&
          it("should handle filtering by composite primary keys", async () => {
            const tableRequest = saveTableRequest({
              primary: ["number", "string"],
              schema: {
                string: {
                  type: FieldType.STRING,
                  name: "string",
                },
                number: {
                  type: FieldType.NUMBER,
                  name: "number",
                },
              },
            })
            delete tableRequest.schema.id

            const table = await config.api.table.save(tableRequest)
            const toCreate = generator
              .unique(() => generator.integer({ min: 0, max: 10000 }), 10)
              .map(number => ({
                number,
                string: generator.word({ length: 30 }),
              }))

            const rows = await Promise.all(
              toCreate.map(d => config.api.row.save(table._id!, d))
            )

            const res = await config.api.row.exportRows(table._id!, {
              rows: _.sampleSize(rows, 3).map(r => r._id!),
            })
            const results = JSON.parse(res)
            expect(results.length).toEqual(3)
          })

        describe("should allow exporting all column types", () => {
          let tableId: string
          let expectedRowData: Row

          const workspaceAttachment = () => {
            const attachment = setup.structures.basicAttachment()
            attachment.key = `${config.getProdWorkspaceId()}/attachments/${attachment.key}.${attachment.extension}`
            return attachment
          }

          beforeAll(async () => {
            const fullSchema = setup.structures.fullSchemaWithoutLinks({
              allRequired: true,
            })

            const table = await config.api.table.save(
              saveTableRequest({
                ...setup.structures.basicTable(),
                schema: fullSchema,
                primary: ["string"],
              })
            )
            tableId = table._id!

            const rowValues: Record<keyof typeof fullSchema, any> = {
              [FieldType.STRING]: generator.guid(),
              [FieldType.LONGFORM]: generator.paragraph(),
              [FieldType.OPTIONS]: "option 2",
              [FieldType.ARRAY]: ["options 2", "options 4"],
              [FieldType.NUMBER]: generator.natural(),
              [FieldType.BOOLEAN]: generator.bool(),
              [FieldType.DATETIME]: generator.date().toISOString().slice(0, 10),
              [FieldType.ATTACHMENTS]: [workspaceAttachment()],
              [FieldType.ATTACHMENT_SINGLE]: workspaceAttachment(),
              [FieldType.FORMULA]: undefined, // generated field
              [FieldType.AUTO]: undefined, // generated field
              [FieldType.AI]: "LLM Output",
              [FieldType.JSON]: { name: generator.guid() },
              [FieldType.INTERNAL]: generator.guid(),
              [FieldType.BARCODEQR]: generator.guid(),
              [FieldType.SIGNATURE_SINGLE]: workspaceAttachment(),
              [FieldType.BIGINT]: generator.integer().toString(),
              [FieldType.BB_REFERENCE]: [{ _id: config.getUser()._id }],
              [FieldType.BB_REFERENCE_SINGLE]: { _id: config.getUser()._id },
            }
            const row = await config.api.row.save(table._id!, rowValues)
            expectedRowData = {
              _id: row._id,
              [FieldType.STRING]: rowValues[FieldType.STRING],
              [FieldType.LONGFORM]: rowValues[FieldType.LONGFORM],
              [FieldType.OPTIONS]: rowValues[FieldType.OPTIONS],
              [FieldType.ARRAY]: rowValues[FieldType.ARRAY],
              [FieldType.NUMBER]: rowValues[FieldType.NUMBER],
              [FieldType.BOOLEAN]: rowValues[FieldType.BOOLEAN],
              [FieldType.DATETIME]: rowValues[FieldType.DATETIME],
              [FieldType.ATTACHMENTS]: rowValues[FieldType.ATTACHMENTS].map(
                (a: any) =>
                  expect.objectContaining({
                    ...a,
                    url: expect.any(String),
                  })
              ),
              [FieldType.ATTACHMENT_SINGLE]: expect.objectContaining({
                ...rowValues[FieldType.ATTACHMENT_SINGLE],
                url: expect.any(String),
              }),
              [FieldType.FORMULA]: fullSchema[FieldType.FORMULA].formula,
              [FieldType.AUTO]: expect.any(Number),
              [FieldType.AI]: expect.any(String),
              [FieldType.JSON]: rowValues[FieldType.JSON],
              [FieldType.INTERNAL]: rowValues[FieldType.INTERNAL],
              [FieldType.BARCODEQR]: rowValues[FieldType.BARCODEQR],
              [FieldType.SIGNATURE_SINGLE]: expect.objectContaining({
                ...rowValues[FieldType.SIGNATURE_SINGLE],
                url: expect.any(String),
              }),
              [FieldType.BIGINT]: rowValues[FieldType.BIGINT],
              [FieldType.BB_REFERENCE]: rowValues[FieldType.BB_REFERENCE].map(
                expect.objectContaining
              ),
              [FieldType.BB_REFERENCE_SINGLE]: expect.objectContaining(
                rowValues[FieldType.BB_REFERENCE_SINGLE]
              ),
            }
          })

          it("as csv", async () => {
            const exportedValue = await config.api.row.exportRows(
              tableId,
              { query: {} },
              RowExportFormat.CSV
            )

            const jsonResult = await config.api.table.csvToJson({
              csvString: exportedValue,
            })

            const stringified = (value: string) => JSON.stringify(value)

            const matchingObject = (
              key: string,
              value: any,
              isArray: boolean
            ) => {
              const objectMatcher = `{"${key}":"${value[key]}".*?}`
              if (isArray) {
                return expect.stringMatching(
                  new RegExp(`^\\[${objectMatcher}\\]$`)
                )
              }
              return expect.stringMatching(new RegExp(`^${objectMatcher}$`))
            }

            expect(jsonResult).toEqual([
              {
                ...expectedRowData,
                auto: expect.any(String),
                array: stringified(expectedRowData["array"]),
                attachment: matchingObject(
                  "key",
                  expectedRowData["attachment"][0].sample,
                  true
                ),
                attachment_single: matchingObject(
                  "key",
                  expectedRowData["attachment_single"].sample,
                  false
                ),
                boolean: stringified(expectedRowData["boolean"]),
                json: stringified(expectedRowData["json"]),
                number: stringified(expectedRowData["number"]),
                signature_single: matchingObject(
                  "key",
                  expectedRowData["signature_single"].sample,
                  false
                ),
                bb_reference: matchingObject(
                  "_id",
                  expectedRowData["bb_reference"][0].sample,
                  true
                ),
                bb_reference_single: matchingObject(
                  "_id",
                  expectedRowData["bb_reference_single"].sample,
                  false
                ),
                ai: "LLM Output",
              },
            ])
          })

          it("as json", async () => {
            const exportedValue = await config.api.row.exportRows(
              tableId,
              { query: {} },
              RowExportFormat.JSON
            )

            const json = JSON.parse(exportedValue)
            expect(json).toEqual([expectedRowData])
          })

          it("as json with schema", async () => {
            const exportedValue = await config.api.row.exportRows(
              tableId,
              { query: {} },
              RowExportFormat.JSON_WITH_SCHEMA
            )

            const json = JSON.parse(exportedValue)
            expect(json).toEqual({
              schema: expect.any(Object),
              rows: [expectedRowData],
            })
          })

          it("can handle csv-special characters in strings", async () => {
            const badString = 'test":, wow", "test": "wow"'
            const table = await config.api.table.save(
              saveTableRequest({
                schema: {
                  string: {
                    type: FieldType.STRING,
                    name: "string",
                  },
                },
              })
            )

            await config.api.row.save(table._id!, { string: badString })

            const exportedValue = await config.api.row.exportRows(
              table._id!,
              { query: {} },
              RowExportFormat.CSV
            )

            const json = await config.api.table.csvToJson(
              {
                csvString: exportedValue,
              },
              {
                status: 200,
              }
            )

            expect(json).toHaveLength(1)
            expect(json[0].string).toEqual(badString)
          })

          it("exported data can be re-imported", async () => {
            // export all
            const exportedValue = await config.api.row.exportRows(
              tableId,
              { query: {} },
              RowExportFormat.CSV
            )

            // import all twice
            const rows = await config.api.table.csvToJson({
              csvString: exportedValue,
            })
            await config.api.row.bulkImport(tableId, {
              rows,
            })
            await config.api.row.bulkImport(tableId, {
              rows,
            })

            const { rows: allRows } = await config.api.row.search(tableId)

            const expectedRow = {
              ...expectedRowData,
              _id: expect.any(String),
              _rev: expect.any(String),
              type: "row",
              tableId: tableId,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }
            expect(allRows).toEqual([expectedRow, expectedRow, expectedRow])
          })
        })
      })

      let o2mTable: Table
      let m2mTable: Table
      beforeAll(async () => {
        o2mTable = await config.api.table.save(defaultTable())
        m2mTable = await config.api.table.save(defaultTable())
      })

      describe.each([
        [
          "relationship fields",
          (): Record<string, FieldSchema> => ({
            user: {
              name: "user",
              relationshipType: RelationshipType.ONE_TO_MANY,
              type: FieldType.LINK,
              tableId: o2mTable._id!,
              fieldName: "fk_o2m",
            },
            users: {
              name: "users",
              relationshipType: RelationshipType.MANY_TO_MANY,
              type: FieldType.LINK,
              tableId: m2mTable._id!,
              fieldName: "fk_m2m",
            },
          }),
          (tableId: string) =>
            config.api.row.save(tableId, {
              name: uuid.v4(),
              description: generator.paragraph(),
              tableId,
            }),
          (row: Row) => ({
            _id: row._id,
            primaryDisplay: row.name,
          }),
        ],
        [
          "bb reference fields",
          (): Record<string, FieldSchema> => ({
            user: {
              name: "user",
              type: FieldType.BB_REFERENCE,
              subtype: BBReferenceFieldSubType.USER,
            },
            users: {
              name: "users",
              type: FieldType.BB_REFERENCE,
              subtype: BBReferenceFieldSubType.USERS,
            },
          }),
          () => config.createUser(),
          (row: Row) => ({
            _id: row._id,
            primaryDisplay: row.email,
            email: row.email,
            firstName: row.firstName,
            lastName: row.lastName,
            fullName: expect.any(String),
          }),
        ],
      ])("links - %s", (__, relSchema, dataGenerator, resultMapper) => {
        let tableId: string
        let o2mData: Row[]
        let m2mData: Row[]

        beforeAll(async () => {
          o2mTable = await config.api.table.save(defaultTable())
          m2mTable = await config.api.table.save(defaultTable())

          const table = await config.api.table.save(
            defaultTable({ schema: relSchema() })
          )
          tableId = table._id!

          o2mData = [
            await dataGenerator(o2mTable._id!),
            await dataGenerator(o2mTable._id!),
            await dataGenerator(o2mTable._id!),
            await dataGenerator(o2mTable._id!),
          ]

          m2mData = [
            await dataGenerator(m2mTable._id!),
            await dataGenerator(m2mTable._id!),
            await dataGenerator(m2mTable._id!),
            await dataGenerator(m2mTable._id!),
          ]
        })

        it("can save a row when relationship fields are empty", async () => {
          const row = await config.api.row.save(tableId, {
            name: "foo",
            description: "bar",
          })

          expect(row).toEqual({
            _id: expect.any(String),
            _rev: expect.any(String),
            id: isInternal ? undefined : expect.any(Number),
            type: isInternal ? "row" : undefined,
            name: "foo",
            description: "bar",
            tableId,
            createdAt: isInternal ? new Date().toISOString() : undefined,
            updatedAt: isInternal ? new Date().toISOString() : undefined,
          })
        })

        it("can save a row with a single relationship field", async () => {
          const user = _.sample(o2mData)!
          const row = await config.api.row.save(tableId, {
            name: "foo",
            description: "bar",
            user: [user],
          })

          expect(row).toEqual({
            name: "foo",
            description: "bar",
            tableId,
            user: [user].map(u => resultMapper(u)),
            _id: expect.any(String),
            _rev: expect.any(String),
            id: isInternal ? undefined : expect.any(Number),
            type: isInternal ? "row" : undefined,
            [`fk_${o2mTable.name}_fk_o2m`]: isInternal ? undefined : user.id,
            createdAt: isInternal ? new Date().toISOString() : undefined,
            updatedAt: isInternal ? new Date().toISOString() : undefined,
          })
        })

        it("can save a row with a multiple relationship field", async () => {
          const selectedUsers = _.sampleSize(m2mData, 2)
          const row = await config.api.row.save(tableId, {
            name: "foo",
            description: "bar",
            users: selectedUsers,
          })

          expect(row).toEqual({
            name: "foo",
            description: "bar",
            tableId,
            users: expect.arrayContaining(
              selectedUsers.map(u => resultMapper(u))
            ),
            _id: expect.any(String),
            _rev: expect.any(String),
            id: isInternal ? undefined : expect.any(Number),
            type: isInternal ? "row" : undefined,
            createdAt: isInternal ? new Date().toISOString() : undefined,
            updatedAt: isInternal ? new Date().toISOString() : undefined,
          })
        })

        it("can retrieve rows with no populated relationships", async () => {
          const row = await config.api.row.save(tableId, {
            name: "foo",
            description: "bar",
          })

          const retrieved = await config.api.row.get(tableId, row._id!)
          expect(retrieved).toEqual({
            name: "foo",
            description: "bar",
            tableId,
            user: undefined,
            users: undefined,
            _id: row._id,
            _rev: expect.any(String),
            id: isInternal ? undefined : expect.any(Number),
            ...defaultRowFields,
          })
        })

        it("can retrieve rows with populated relationships", async () => {
          const user1 = _.sample(o2mData)!
          const [user2, user3] = _.sampleSize(m2mData, 2)

          const row = await config.api.row.save(tableId, {
            name: "foo",
            description: "bar",
            users: [user2, user3],
            user: [user1],
          })

          const retrieved = await config.api.row.get(tableId, row._id!)
          expect(retrieved).toEqual({
            name: "foo",
            description: "bar",
            tableId,
            user: expect.arrayContaining([user1].map(u => resultMapper(u))),
            users: expect.arrayContaining(
              [user2, user3].map(u => resultMapper(u))
            ),
            _id: row._id,
            _rev: expect.any(String),
            id: isInternal ? undefined : expect.any(Number),
            [`fk_${o2mTable.name}_fk_o2m`]: isInternal ? undefined : user1.id,
            ...defaultRowFields,
          })
        })

        it("can update an existing populated row", async () => {
          const user = _.sample(o2mData)!
          const [users1, users2, users3] = _.sampleSize(m2mData, 3)

          const row = await config.api.row.save(tableId, {
            name: "foo",
            description: "bar",
            users: [users1, users2],
          })

          const updatedRow = await config.api.row.save(tableId, {
            ...row,
            user: [user],
            users: [users3, users1],
          })
          expect(updatedRow).toEqual({
            name: "foo",
            description: "bar",
            tableId,
            user: expect.arrayContaining([user].map(u => resultMapper(u))),
            users: expect.arrayContaining(
              [users3, users1].map(u => resultMapper(u))
            ),
            _id: row._id,
            _rev: expect.any(String),
            id: isInternal ? undefined : expect.any(Number),
            type: isInternal ? "row" : undefined,
            [`fk_${o2mTable.name}_fk_o2m`]: isInternal ? undefined : user.id,
            createdAt: isInternal ? new Date().toISOString() : undefined,
            updatedAt: isInternal ? new Date().toISOString() : undefined,
          })
        })

        it("can wipe an existing populated relationships in row", async () => {
          const [user1, user2] = _.sampleSize(m2mData, 2)
          const row = await config.api.row.save(tableId, {
            name: "foo",
            description: "bar",
            users: [user1, user2],
          })

          const updatedRow = await config.api.row.save(tableId, {
            ...row,
            user: null,
            users: null,
          })
          expect(updatedRow.user).toBeUndefined()
          expect(updatedRow.users).toBeUndefined()
        })

        it("fetch all will populate the relationships", async () => {
          const [user1] = _.sampleSize(o2mData, 1)
          const [users1, users2, users3] = _.sampleSize(m2mData, 3)

          const rows = [
            {
              name: generator.name(),
              description: generator.name(),
              users: [users1, users2],
            },
            {
              name: generator.name(),
              description: generator.name(),
              user: [user1],
              users: [users1, users3],
            },
            {
              name: generator.name(),
              description: generator.name(),
              users: [users3],
            },
          ]

          await config.api.row.save(tableId, rows[0])
          await config.api.row.save(tableId, rows[1])
          await config.api.row.save(tableId, rows[2])

          const res = await config.api.row.fetch(tableId)

          expect(res).toEqual(
            expect.arrayContaining(
              rows.map(r => ({
                name: r.name,
                description: r.description,
                tableId,
                user: r.user?.map(u => resultMapper(u)),
                users: r.users?.length
                  ? expect.arrayContaining(r.users?.map(u => resultMapper(u)))
                  : undefined,
                _id: expect.any(String),
                _rev: expect.any(String),
                id: isInternal ? undefined : expect.any(Number),
                [`fk_${o2mTable.name}_fk_o2m`]:
                  isInternal || !r.user?.length ? undefined : r.user[0].id,
                ...defaultRowFields,
              }))
            )
          )
        })

        it("search all will populate the relationships", async () => {
          const [user1] = _.sampleSize(o2mData, 1)
          const [users1, users2, users3] = _.sampleSize(m2mData, 3)

          const rows = [
            {
              name: generator.name(),
              description: generator.name(),
              users: [users1, users2],
            },
            {
              name: generator.name(),
              description: generator.name(),
              user: [user1],
              users: [users1, users3],
            },
            {
              name: generator.name(),
              description: generator.name(),
              users: [users3],
            },
          ]

          await config.api.row.save(tableId, rows[0])
          await config.api.row.save(tableId, rows[1])
          await config.api.row.save(tableId, rows[2])

          const res = await config.api.row.search(tableId)

          expect(res).toEqual({
            rows: expect.arrayContaining(
              rows.map(r => ({
                name: r.name,
                description: r.description,
                tableId,
                user: r.user?.map(u => resultMapper(u)),
                users: r.users?.length
                  ? expect.arrayContaining(r.users?.map(u => resultMapper(u)))
                  : undefined,
                _id: expect.any(String),
                _rev: expect.any(String),
                id: isInternal ? undefined : expect.any(Number),
                [`fk_${o2mTable.name}_fk_o2m`]:
                  isInternal || !r.user?.length ? undefined : r.user[0].id,
                ...defaultRowFields,
              }))
            ),
            ...(isInternal
              ? {}
              : {
                  hasNextPage: false,
                }),
          })
        })
      })

      isSql &&
        describe("imported many-to-many", () => {
          let table1: Table
          let table2: Table
          let joinTable: Table

          beforeAll(async () => {
            const table1Id = "table1_" + generator.guid()
            const table2Id = "table2_" + generator.guid()

            await client!.schema.createTable(table1Id, table => {
              table.increments("table1_id_foo").primary()
              table.string("name")
            })

            await client!.schema.createTable(table2Id, table => {
              table.increments("table2_id_bar").primary()
              table.string("name")
            })

            await client!.schema.createTable("table1_table2", table => {
              table.increments("id").primary()

              // For some reason MySQL and MariaDB use a different types for
              // `.increments(...)` and `.integer(...)` fields, making it
              // invalid to create a foreign key reference to them. We use
              // `.specificType(...)` to ensure the types match.
              if (isMariaDB || isMySQL) {
                table
                  .specificType("table1_id", "int(10) unsigned")
                  .references("table1_id_foo")
                  .inTable(table1Id)
                table
                  .specificType("table2_id", "int(10) unsigned")
                  .references("table2_id_bar")
                  .inTable(table2Id)
              } else {
                table
                  .integer("table1_id")
                  .references("table1_id_foo")
                  .inTable(table1Id)
                table
                  .integer("table2_id")
                  .references("table2_id_bar")
                  .inTable(table2Id)
              }
              table.unique(["table1_id", "table2_id"])
            })

            const resp = await config.api.datasource.fetchSchema({
              datasourceId: datasource!._id!,
            })

            table1 = resp.datasource.entities![table1Id]!
            table2 = resp.datasource.entities![table2Id]!
            joinTable = resp.datasource.entities!["table1_table2"]!

            table1.schema.relation = {
              name: "relation",
              type: FieldType.LINK,
              tableId: table2._id!,
              relationshipType: RelationshipType.MANY_TO_MANY,
              fieldName: "table2_id_bar",
              through: joinTable._id!,
              throughFrom: "table2_id",
              throughTo: "table1_id",
            }

            await config.api.table.save(table1)
          })

          it("should allow creation of rows", async () => {
            const row1 = await config.api.row.save(table2._id!, { name: "one" })
            const row2 = await config.api.row.save(table2._id!, { name: "two" })

            await config.api.row.save(table1._id!, {
              name: "foo",
              relation: [row1],
            })

            await config.api.row.save(table1._id!, {
              name: "foo",
              relation: [row2],
            })

            await config.api.row.save(table1._id!, {
              name: "foo",
              relation: [row1, row2],
            })
          })

          it("rolls back the main row and earlier junction inserts when a junction insert fails", async () => {
            const target = await config.api.row.save(table2._id!, {
              name: "rollback target",
            })
            const name = "rollback create"
            const mainRows = () => client!(table1.name).where({ name })
            const junctionRows = () =>
              client!(joinTable.name).where({ table2_id: target.table2_id_bar })
            await config.doInContext(config.getDevWorkspaceId(), async () => {
              const request = await ExternalRequest.for(
                Operation.CREATE,
                table1
              )
              await expect(
                request.run({ row: { name, relation: [target, "2147483647"] } })
              ).rejects.toThrow()
            })

            expect(await mainRows()).toEqual([])
            expect(await junctionRows()).toEqual([])
          })

          it("rolls back an update when a junction insert fails", async () => {
            const target = await config.api.row.save(table2._id!, {
              name: "existing target",
            })
            const original = await config.api.row.save(table1._id!, {
              name: "original name",
              relation: [target],
            })
            await config.doInContext(config.getDevWorkspaceId(), async () => {
              const request = await ExternalRequest.for(
                Operation.UPDATE,
                table1
              )
              await expect(
                request.run({
                  id: [original.table1_id_foo],
                  row: {
                    name: "updated name",
                    relation: [target, "2147483647"],
                  },
                })
              ).rejects.toThrow()
            })

            const [parent] = await client!(table1.name).where({
              table1_id_foo: original.table1_id_foo,
            })
            const links = await client!(joinTable.name).where({
              table1_id: original.table1_id_foo,
            })
            expect(parent.name).toBe("original name")
            expect(links).toEqual([
              expect.objectContaining({ table2_id: target.table2_id_bar }),
            ])
          })

          it("does not evaluate template expressions in relationship IDs", async () => {
            const related = await config.api.row.save(table2._id!, {
              name: "target",
            })

            await config.api.row.save(
              table1._id!,
              {
                name: "unsafe",
                relation: [`{{ js "return ${related.table2_id_bar}" }}`],
              },
              { status: 400 }
            )
          })

          it("extracts a literal text ID from an object-form relationship", async () => {
            const textTarget: Table = {
              ...table2,
              primary: ["code"],
              schema: {
                code: { name: "code", type: FieldType.STRING },
              },
            }
            const request = await ExternalRequest.for(
              Operation.CREATE,
              table1,
              {
                datasource: {
                  ...datasource!,
                  entities: {
                    ...datasource!.entities,
                    [table2.name]: textTarget,
                  },
                },
              }
            )

            const result = request.inputProcessing(
              { relation: [{ _id: "ACME-{{name}}" }] },
              table1
            )

            expect(result.manyRelationships).toEqual([
              expect.objectContaining({
                relatedValues: { table2_id: "ACME-{{name}}" },
              }),
            ])
          })

          it("preserves literal text relationship IDs when patching another field", async () => {
            const suffix = generator.guid().substring(0, 8)
            const parentName = `parents_${suffix}`
            const targetName = `targets_${suffix}`
            const joinName = `links_${suffix}`
            await client!.schema
              .createTable(parentName, table => {
                table.increments("id").primary()
                table.string("name")
              })
              .createTable(targetName, table => {
                table.string("code").primary()
              })
              .createTable(joinName, table => {
                table.integer("parent_id")
                table.string("target_code")
                table.primary(["parent_id", "target_code"])
              })

            const { datasource: imported } =
              await config.api.datasource.fetchSchema({
                datasourceId: datasource!._id!,
              })
            const parent = imported.entities![parentName]
            const target = imported.entities![targetName]
            parent.schema.targets = {
              name: "targets",
              type: FieldType.LINK,
              tableId: target._id!,
              relationshipType: RelationshipType.MANY_TO_MANY,
              fieldName: "code",
              through: imported.entities![joinName]._id!,
              throughFrom: "target_code",
              throughTo: "parent_id",
            }
            await config.api.table.save(parent)

            const related = await config.api.row.save(target._id!, {
              code: "ACME-{{name}}",
            })
            const row = await config.api.row.save(parent._id!, {
              name: "original",
              targets: [related._id!],
            })
            await config.api.row.patch(parent._id!, {
              _id: row._id!,
              _rev: row._rev!,
              tableId: parent._id!,
              name: "updated",
            })

            const updated = await config.api.row.get(parent._id!, row._id!)
            expect(updated).toMatchObject({
              name: "updated",
              targets: [{ _id: related._id }],
            })
          })

          it("should allow updating of rows", async () => {
            const table2_row1 = await config.api.row.save(table2._id!, {
              name: "one",
            })
            const table2_row2 = await config.api.row.save(table2._id!, {
              name: "two",
            })

            const row2 = await config.api.row.save(table1._id!, {
              name: "foo",
              relation: [table2_row2],
            })

            await config.api.row.save(table1._id!, {
              ...row2,
              relation: [table2_row1, table2_row2],
            })
          })

          it("should not mismatch existing links when the junction primary key starts with the related row id", async () => {
            const table1Id = "table1_" + generator.guid()
            const table2Id = "table2_" + generator.guid()
            const joinTableId = "table1_table2_" + generator.guid()

            await client!.schema.createTable(table1Id, table => {
              table.increments("table1_id").primary()
              table.string("name")
            })

            await client!.schema.createTable(table2Id, table => {
              table.increments("table2_id").primary()
              table.string("name")
            })

            await client!.schema.createTable(joinTableId, table => {
              if (isMariaDB || isMySQL) {
                table.specificType("table2_id", "int(10) unsigned")
                table.specificType("table1_id", "int(10) unsigned")
              } else {
                table.integer("table2_id")
                table.integer("table1_id")
              }
              table.primary(["table2_id", "table1_id"])
            })

            const resp = await config.api.datasource.fetchSchema({
              datasourceId: datasource!._id!,
            })

            const primaryOrderTable1 = resp.datasource.entities![table1Id]!
            const primaryOrderTable2 = resp.datasource.entities![table2Id]!
            const primaryOrderJoin = resp.datasource.entities![joinTableId]!

            primaryOrderTable1.schema.relation = {
              name: "relation",
              type: FieldType.LINK,
              tableId: primaryOrderTable2._id!,
              relationshipType: RelationshipType.MANY_TO_MANY,
              fieldName: "table2_id",
              through: primaryOrderJoin._id!,
              throughFrom: "table2_id",
              throughTo: "table1_id",
            }

            await config.api.table.save(primaryOrderTable1)

            const table2_row1 = await config.api.row.save(
              primaryOrderTable2._id!,
              {
                name: "one",
              }
            )
            const table2_row2 = await config.api.row.save(
              primaryOrderTable2._id!,
              {
                name: "two",
              }
            )
            const table2_row3 = await config.api.row.save(
              primaryOrderTable2._id!,
              {
                name: "three",
              }
            )

            const row = await config.api.row.save(primaryOrderTable1._id!, {
              name: "foo",
              relation: [table2_row1, table2_row3],
            })

            await config.api.row.save(primaryOrderTable1._id!, {
              ...row,
              relation: [table2_row1, table2_row2, table2_row3],
            })

            const updatedRow = await config.api.row.get(
              primaryOrderTable1._id!,
              row._id!
            )
            expect(updatedRow.relation).toEqual(
              expect.arrayContaining([
                expect.objectContaining({ _id: table2_row1._id }),
                expect.objectContaining({ _id: table2_row2._id }),
                expect.objectContaining({ _id: table2_row3._id }),
              ])
            )
            expect(updatedRow.relation).toHaveLength(3)
          })
        })

      // Upserting isn't yet supported in MSSQL or Oracle, see:
      //   https://github.com/knex/knex/pull/6050
      !isMSSQL &&
        !isOracle &&
        describe("relationships", () => {
          let tableId: string
          let viewId: string

          let auxData: Row[] = []

          beforeAll(async () => {
            const aux2Table = await config.api.table.save(saveTableRequest())
            const aux2Data = await config.api.row.save(aux2Table._id!, {})

            const auxTable = await config.api.table.save(
              saveTableRequest({
                primaryDisplay: "name",
                schema: {
                  name: {
                    name: "name",
                    type: FieldType.STRING,
                    constraints: { presence: true },
                  },
                  age: {
                    name: "age",
                    type: FieldType.NUMBER,
                    constraints: { presence: true },
                  },
                  address: {
                    name: "address",
                    type: FieldType.STRING,
                    constraints: { presence: true },
                    visible: false,
                  },
                  link: {
                    name: "link",
                    type: FieldType.LINK,
                    tableId: aux2Table._id!,
                    relationshipType: RelationshipType.MANY_TO_MANY,
                    fieldName: "fk_aux",
                    constraints: { presence: true },
                  },
                  formula: {
                    name: "formula",
                    type: FieldType.FORMULA,
                    formula: "{{ any }}",
                    constraints: { presence: true },
                  },
                },
              })
            )
            const auxTableId = auxTable._id!

            for (const name of generator.unique(() => generator.name(), 10)) {
              auxData.push(
                await config.api.row.save(auxTableId, {
                  name,
                  age: generator.age(),
                  address: generator.address(),
                  link: [aux2Data],
                })
              )
            }

            const table = await config.api.table.save(
              saveTableRequest({
                schema: {
                  title: {
                    name: "title",
                    type: FieldType.STRING,
                    constraints: { presence: true },
                  },
                  relWithNoSchema: {
                    name: "relWithNoSchema",
                    relationshipType: RelationshipType.ONE_TO_MANY,
                    type: FieldType.LINK,
                    tableId: auxTableId,
                    fieldName: "fk_relWithNoSchema",
                    constraints: { presence: true },
                  },
                  relWithEmptySchema: {
                    name: "relWithEmptySchema",
                    relationshipType: RelationshipType.ONE_TO_MANY,
                    type: FieldType.LINK,
                    tableId: auxTableId,
                    fieldName: "fk_relWithEmptySchema",
                    constraints: { presence: true },
                  },
                  relWithFullSchema: {
                    name: "relWithFullSchema",
                    relationshipType: RelationshipType.ONE_TO_MANY,
                    type: FieldType.LINK,
                    tableId: auxTableId,
                    fieldName: "fk_relWithFullSchema",
                    constraints: { presence: true },
                  },
                  relWithHalfSchema: {
                    name: "relWithHalfSchema",
                    relationshipType: RelationshipType.ONE_TO_MANY,
                    type: FieldType.LINK,
                    tableId: auxTableId,
                    fieldName: "fk_relWithHalfSchema",
                    constraints: { presence: true },
                  },
                  relWithIllegalSchema: {
                    name: "relWithIllegalSchema",
                    relationshipType: RelationshipType.ONE_TO_MANY,
                    type: FieldType.LINK,
                    tableId: auxTableId,
                    fieldName: "fk_relWithIllegalSchema",
                    constraints: { presence: true },
                  },
                },
              })
            )
            tableId = table._id!
            const view = await config.api.viewV2.create({
              name: generator.guid(),
              tableId,
              schema: {
                title: {
                  visible: true,
                },
                relWithNoSchema: {
                  visible: true,
                },
                relWithEmptySchema: {
                  visible: true,
                  columns: {},
                },
                relWithFullSchema: {
                  visible: true,
                  columns: Object.keys(auxTable.schema).reduce<
                    Record<string, RelationSchemaField>
                  >((acc, c) => ({ ...acc, [c]: { visible: true } }), {}),
                },
                relWithHalfSchema: {
                  visible: true,
                  columns: {
                    name: { visible: true },
                    age: { visible: false, readonly: true },
                  },
                },
                relWithIllegalSchema: {
                  visible: true,
                  columns: {
                    name: { visible: true },
                    address: { visible: true },
                    unexisting: { visible: true },
                  },
                },
              },
            })

            viewId = view.id
          })

          const testScenarios: [string, (row: Row) => Promise<Row> | Row][] = [
            ["get row", (row: Row) => config.api.row.get(viewId, row._id!)],
            [
              "from view search",
              async (row: Row) => {
                const { rows } = await config.api.viewV2.search(viewId)
                return rows.find(r => r._id === row._id!)
              },
            ],
            ["from original saved row", (row: Row) => row],
            [
              "from updated row",
              (row: Row) => config.api.row.save(viewId, row),
            ],
          ]

          it.each(testScenarios)(
            "can retrieve rows with populated relationships (via %s)",
            async (__, retrieveDelegate) => {
              const otherRows = _.sampleSize(auxData, 5)

              const row = await config.api.row.save(viewId, {
                title: generator.word(),
                relWithNoSchema: [otherRows[0]],
                relWithEmptySchema: [otherRows[1]],
                relWithFullSchema: [otherRows[2]],
                relWithHalfSchema: [otherRows[3]],
                relWithIllegalSchema: [otherRows[4]],
              })

              const retrieved = await retrieveDelegate(row)

              expect(retrieved).toEqual(
                expect.objectContaining({
                  title: row.title,
                  relWithNoSchema: [
                    {
                      _id: otherRows[0]._id,
                      primaryDisplay: otherRows[0].name,
                    },
                  ],
                  relWithEmptySchema: [
                    {
                      _id: otherRows[1]._id,
                      primaryDisplay: otherRows[1].name,
                    },
                  ],
                  relWithFullSchema: [
                    {
                      _id: otherRows[2]._id,
                      primaryDisplay: otherRows[2].name,
                      name: otherRows[2].name,
                      age: otherRows[2].age,
                      id: otherRows[2].id,
                    },
                  ],
                  relWithHalfSchema: [
                    {
                      _id: otherRows[3]._id,
                      primaryDisplay: otherRows[3].name,
                      name: otherRows[3].name,
                    },
                  ],
                  relWithIllegalSchema: [
                    {
                      _id: otherRows[4]._id,
                      primaryDisplay: otherRows[4].name,
                      name: otherRows[4].name,
                    },
                  ],
                })
              )
            }
          )

          it.each([
            [
              "from table fetch",
              async (row: Row) => {
                const rows = await config.api.row.fetch(tableId)
                return rows.find(r => r._id === row._id!)
              },
            ],
            [
              "from table search",
              async (row: Row) => {
                const { rows } = await config.api.row.search(tableId)
                return rows.find(r => r._id === row._id!)
              },
            ],
          ])(
            "does not enrich when fetching from the table (via %s)",
            async (__, retrieveDelegate) => {
              const otherRows = _.sampleSize(auxData, 5)

              const row = await config.api.row.save(viewId, {
                title: generator.word(),
                relWithNoSchema: [otherRows[0]],
                relWithEmptySchema: [otherRows[1]],
                relWithFullSchema: [otherRows[2]],
                relWithHalfSchema: [otherRows[3]],
                relWithIllegalSchema: [otherRows[4]],
              })

              const retrieved = await retrieveDelegate(row)

              expect(retrieved).toEqual(
                expect.objectContaining({
                  title: row.title,
                  relWithNoSchema: [
                    {
                      _id: otherRows[0]._id,
                      primaryDisplay: otherRows[0].name,
                    },
                  ],
                  relWithEmptySchema: [
                    {
                      _id: otherRows[1]._id,
                      primaryDisplay: otherRows[1].name,
                    },
                  ],
                  relWithFullSchema: [
                    {
                      _id: otherRows[2]._id,
                      primaryDisplay: otherRows[2].name,
                    },
                  ],
                  relWithHalfSchema: [
                    {
                      _id: otherRows[3]._id,
                      primaryDisplay: otherRows[3].name,
                    },
                  ],
                  relWithIllegalSchema: [
                    {
                      _id: otherRows[4]._id,
                      primaryDisplay: otherRows[4].name,
                    },
                  ],
                })
              )
            }
          )
        })

      isInternal &&
        describe("AI fields", () => {
          let table: Table
          let envCleanup: () => void
          let cleanupDefaultAIConfig: (() => Promise<void>) | undefined

          beforeAll(async () => {
            mocks.licenses.useBudibaseAI()
            mocks.licenses.useAICustomConfigs()
            envCleanup = setEnv({ SELF_HOSTED: false })
            cleanupDefaultAIConfig =
              await setupDefaultCompletionsAIConfig(config)

            // Ensure MockAgent is installed for OpenAI interceptors
            const { installHttpMocking } = require("../../../tests/jestEnv")
            installHttpMocking()

            //We need to supply multiple interceptors.
            mockAISDKChatGPTResponse("Mock LLM Response", { times: 2 })

            table = await config.api.table.save(
              saveTableRequest({
                schema: {
                  ai: {
                    name: "ai",
                    type: FieldType.AI,
                    operation: AIOperationEnum.PROMPT,
                    prompt: "Convert the following to German: '{{ product }}'",
                  },
                  product: {
                    name: "product",
                    type: FieldType.STRING,
                  },
                },
              })
            )

            await config.api.row.save(table._id!, {
              product: generator.word(),
            })
          })

          afterAll(async () => {
            nock.cleanAll()
            envCleanup()
            mocks.licenses.useCloudFree()
            if (cleanupDefaultAIConfig) {
              await cleanupDefaultAIConfig()
            }
          })

          it("should be able to save a row with an AI column", async () => {
            const { rows } = await config.api.row.search(table._id!)
            expect(rows.length).toBe(1)
            expect(rows[0].ai).toEqual("Mock LLM Response")
          })

          it("should be able to update a row with an AI column", async () => {
            const { rows } = await config.api.row.search(table._id!)
            expect(rows.length).toBe(1)
            await config.api.row.save(table._id!, {
              product: generator.word(),
              ...rows[0],
            })
            expect(rows.length).toBe(1)
            expect(rows[0].ai).toEqual("Mock LLM Response")
          })
        })

      describe("Formula fields", () => {
        let table: Table
        let otherTable: Table
        let relatedRow: Row, mainRow: Row

        beforeAll(async () => {
          otherTable = await config.api.table.save(defaultTable())
          table = await config.api.table.save(
            saveTableRequest({
              schema: {
                links: {
                  name: "links",
                  fieldName: "links",
                  type: FieldType.LINK,
                  tableId: otherTable._id!,
                  relationshipType: RelationshipType.ONE_TO_MANY,
                },
                formula: {
                  name: "formula",
                  type: FieldType.FORMULA,
                  formula: "{{ links.0.name }}",
                  formulaType: FormulaType.DYNAMIC,
                },
              },
            })
          )

          relatedRow = await config.api.row.save(otherTable._id!, {
            name: generator.word(),
            description: generator.paragraph(),
          })
          mainRow = await config.api.row.save(table._id!, {
            name: generator.word(),
            description: generator.paragraph(),
            tableId: table._id!,
            links: [relatedRow._id],
          })
        })

        async function updateFormulaColumn(
          formula: string,
          opts?: {
            responseType?: FormulaResponseType
            formulaType?: FormulaType
          }
        ) {
          table = await config.api.table.save({
            ...table,
            schema: {
              ...table.schema,
              formula: {
                name: "formula",
                type: FieldType.FORMULA,
                formula,
                responseType: opts?.responseType,
                formulaType: opts?.formulaType || FormulaType.DYNAMIC,
              },
            },
          })
        }

        it("should be able to search for rows containing formulas", async () => {
          const { rows } = await config.api.row.search(table._id!)
          expect(rows.length).toBe(1)
          expect(rows[0].links.length).toBe(1)
          const row = rows[0]
          expect(row.formula).toBe(relatedRow.name)
        })

        it("should coerce - number response type", async () => {
          await updateFormulaColumn(encodeJS("return 1"), {
            responseType: FieldType.NUMBER,
          })
          const { rows } = await config.api.row.search(table._id!)
          expect(rows[0].formula).toBe(1)
        })

        it("should coerce - boolean response type", async () => {
          await updateFormulaColumn(encodeJS("return true"), {
            responseType: FieldType.BOOLEAN,
          })
          const { rows } = await config.api.row.search(table._id!)
          expect(rows[0].formula).toBe(true)
        })

        it("should coerce - datetime response type", async () => {
          await updateFormulaColumn(encodeJS("return new Date()"), {
            responseType: FieldType.DATETIME,
          })
          const { rows } = await config.api.row.search(table._id!)
          expect(isDate(rows[0].formula)).toBe(true)
        })

        it("should coerce - datetime with invalid value", async () => {
          await updateFormulaColumn(encodeJS("return 'a'"), {
            responseType: FieldType.DATETIME,
          })
          const { rows } = await config.api.row.search(table._id!)
          expect(rows[0].formula).toBeUndefined()
        })

        it("should coerce handlebars", async () => {
          await updateFormulaColumn("{{ add 1 1 }}", {
            responseType: FieldType.NUMBER,
          })
          const { rows } = await config.api.row.search(table._id!)
          expect(rows[0].formula).toBe(2)
        })

        it("should coerce handlebars to string (default)", async () => {
          await updateFormulaColumn("{{ add 1 1 }}", {
            responseType: FieldType.STRING,
          })
          const { rows } = await config.api.row.search(table._id!)
          expect(rows[0].formula).toBe("2")
        })

        isInternal &&
          describe("manifest examples via formula columns", () => {
            beforeAll(() => {
              tk.freeze(manifestTimestamp)
            })

            afterAll(() => {
              tk.freeze(timestamp)
            })

            describe.each(Object.keys(manifestExamples))("%s", collection => {
              const examplesToRun = manifestExamples[collection].filter(
                ([key, { requiresHbsBody }]) =>
                  !requiresHbsBody && !["map"].includes(key)
              )

              examplesToRun.length &&
                it.each(examplesToRun)("%s", async (key, { hbs, js }) => {
                  const { formula, rowValues } = prepareManifestFormula(hbs)
                  const schema: TableSchema = {
                    formula: {
                      name: "formula",
                      type: FieldType.FORMULA,
                      formula,
                      formulaType: FormulaType.DYNAMIC,
                    },
                  }

                  for (const fieldName of Object.keys(rowValues)) {
                    schema[fieldName] = {
                      name: fieldName,
                      type: FieldType.JSON,
                    }
                  }

                  const manifestTable = await config.api.table.save(
                    saveTableRequest({ schema })
                  )
                  await config.api.row.save(manifestTable._id!, rowValues)
                  const { rows } = await config.api.row.search(
                    manifestTable._id!
                  )
                  const result =
                    typeof rows[0].formula === "string"
                      ? rows[0].formula.replace(/&nbsp;/g, " ")
                      : rows[0].formula

                  assertManifestResult(key, hbs, result, js)
                })
            })
          })

        isInternal &&
          describe("manifest examples via JS formula columns", () => {
            beforeAll(() => {
              tk.freeze(manifestTimestamp)
            })

            afterAll(() => {
              tk.freeze(timestamp)
            })

            describe.each(Object.keys(manifestExamples))("%s", collection => {
              const examplesToRun = manifestExamples[collection].filter(
                ([key, { requiresHbsBody }]) =>
                  !requiresHbsBody && !helpersToRemoveForJs.includes(key)
              )

              examplesToRun.length &&
                it.each(examplesToRun)("%s", async (key, { hbs, js }) => {
                  const { formula, rowValues } = prepareManifestFormula(hbs)
                  let jsBody = convertToJS(formula)
                  if (
                    hbs.includes("durationFromNow") ||
                    hbs.includes("date now")
                  ) {
                    jsBody = wrapJsWithFixedDate(jsBody, manifestTimestamp)
                  }
                  const jsFormula = encodeJS(jsBody)
                  const schema: TableSchema = {
                    formula: {
                      name: "formula",
                      type: FieldType.FORMULA,
                      formula: jsFormula,
                      formulaType: FormulaType.DYNAMIC,
                    },
                  }

                  for (const fieldName of Object.keys(rowValues)) {
                    schema[fieldName] = {
                      name: fieldName,
                      type: FieldType.JSON,
                    }
                  }

                  const manifestTable = await config.api.table.save(
                    saveTableRequest({ schema })
                  )
                  await config.api.row.save(manifestTable._id!, rowValues)
                  const { rows } = await config.api.row.search(
                    manifestTable._id!
                  )
                  const result =
                    typeof rows[0].formula === "string"
                      ? rows[0].formula.replace(/&nbsp;/g, " ")
                      : rows[0].formula
                  assertManifestResult(key, hbs, result, js)
                })
            })
          })

        isInternal &&
          it("should coerce a static handlebars formula", async () => {
            await updateFormulaColumn(encodeJS("return 1"), {
              responseType: FieldType.NUMBER,
              formulaType: FormulaType.STATIC,
            })
            // save the row to store the static value
            await config.api.row.save(table._id!, mainRow)
            const { rows } = await config.api.row.search(table._id!)
            expect(rows[0].formula).toBe(1)
          })

        isInternal &&
          it("should expose relationship primary display values to static formulas", async () => {
            await updateFormulaColumn("{{ links.0.primaryDisplay }}", {
              formulaType: FormulaType.STATIC,
            })
            const { rows } = await config.api.row.search(table._id!)
            expect(rows[0].formula).toBe(relatedRow.name)
          })
      })

      describe("Formula JS protection", () => {
        it("should evaluate ordinary formulas within the aggregate timeout", async () => {
          const js = encodeJS(`return $("[text]").toUpperCase()`)
          const table = await config.api.table.save(
            saveTableRequest({
              schema: {
                text: {
                  name: "text",
                  type: FieldType.STRING,
                },
                formula: {
                  name: "formula",
                  type: FieldType.FORMULA,
                  formula: js,
                  formulaType: FormulaType.DYNAMIC,
                },
              },
            })
          )

          await config.api.row.save(table._id!, { text: "ordinary" })
          const { rows } = await config.api.row.search(table._id!)

          expect(rows).toHaveLength(1)
          expect(rows[0].formula).toBe("ORDINARY")
        })

        it("should time out JS execution if a single cell takes too long", async () => {
          await withEnv({ JS_PER_INVOCATION_TIMEOUT_MS: 40 }, async () => {
            const js = encodeJS(
              `
              let i = 0;
              while (true) {
                i++;
              }
              return i;
            `
            )

            const table = await config.api.table.save(
              saveTableRequest({
                schema: {
                  text: {
                    name: "text",
                    type: FieldType.STRING,
                  },
                  formula: {
                    name: "formula",
                    type: FieldType.FORMULA,
                    formula: js,
                    formulaType: FormulaType.DYNAMIC,
                  },
                },
              })
            )

            await config.api.row.save(table._id!, { text: "foo" })
            const { rows } = await config.api.row.search(table._id!)
            expect(rows).toHaveLength(1)
            const row = rows[0]
            expect(row.text).toBe("foo")
            expect(row.formula).toBe("Timed out while executing JS")
          })
        })

        it("should apply an explicit aggregate timeout across formula cells", async () => {
          await withEnv(
            {
              JS_PER_INVOCATION_TIMEOUT_MS: 40,
              // Leave headroom for VM setup while ensuring the request still times out.
              JS_PER_REQUEST_TIMEOUT_MS: 500,
            },
            async () => {
              const js = encodeJS(
                `
              let i = 0;
              while (true) {
                i++;
              }
              return i;
            `
              )
              const rowCount = 20

              const table = await config.api.table.save(
                saveTableRequest({
                  schema: {
                    text: {
                      name: "text",
                      type: FieldType.STRING,
                    },
                    formula: {
                      name: "formula",
                      type: FieldType.FORMULA,
                      formula: js,
                      formulaType: FormulaType.DYNAMIC,
                    },
                  },
                })
              )

              for (let i = 0; i < rowCount; i++) {
                await config.api.row.save(table._id!, { text: "foo" })
              }

              // Run this test 3 times to make sure that there's no cross-request
              // pollution of the execution time tracking.
              for (let reqs = 0; reqs < 3; reqs++) {
                const { rows } = await config.api.row.search(table._id!)
                expect(rows).toHaveLength(rowCount)

                const invocationTimeouts = rows.filter(
                  row => row.formula === JsTimeoutError.message
                )
                const requestTimeouts = rows.filter(
                  row =>
                    typeof row.formula === "string" &&
                    row.formula.startsWith("CPU time limit exceeded ")
                )

                expect(invocationTimeouts.length).toBeGreaterThan(0)
                expect(requestTimeouts.length).toBeGreaterThan(0)
                expect(rows.every(row => row.text === "foo")).toBe(true)
                expect(
                  rows.every(
                    row =>
                      row.formula === JsTimeoutError.message ||
                      (typeof row.formula === "string" &&
                        row.formula.startsWith("CPU time limit exceeded "))
                  )
                ).toBe(true)
              }
            }
          )
        })

        it("should not carry over context between formulas", async () => {
          const js = encodeJS(`return $("[text]");`)
          const table = await config.api.table.save(
            saveTableRequest({
              schema: {
                text: {
                  name: "text",
                  type: FieldType.STRING,
                },
                formula: {
                  name: "formula",
                  type: FieldType.FORMULA,
                  formula: js,
                  formulaType: FormulaType.DYNAMIC,
                },
              },
            })
          )

          for (let i = 0; i < 10; i++) {
            await config.api.row.save(table._id!, { text: `foo${i}` })
          }

          const { rows } = await config.api.row.search(table._id!)
          expect(rows).toHaveLength(10)

          const formulaValues = rows.map(r => r.formula)
          expect(formulaValues).toEqual(
            expect.arrayContaining([
              "foo0",
              "foo1",
              "foo2",
              "foo3",
              "foo4",
              "foo5",
              "foo6",
              "foo7",
              "foo8",
              "foo9",
            ])
          )
        })
      })

      describe("datetime fields", () => {
        it("should save and retrieve datetime fields", async () => {
          const table = await config.api.table.save(
            saveTableRequest({
              schema: {
                date: {
                  name: "date",
                  type: FieldType.DATETIME,
                },
              },
            })
          )

          const row = await config.api.row.save(table._id!, {
            date: "2023-01-01T00:00:00.000Z",
          })
          expect(row.date).toEqual("2023-01-01T00:00:00.000Z")

          const fetchedRow = await config.api.row.get(table._id!, row._id!)
          expect(fetchedRow.date).toEqual("2023-01-01T00:00:00.000Z")
        })

        it("should save and retrieve datetime fields without timezone", async () => {
          const table = await config.api.table.save(
            saveTableRequest({
              schema: {
                date: {
                  name: "date",
                  type: FieldType.DATETIME,
                  ignoreTimezones: true,
                },
              },
            })
          )

          const row = await config.api.row.save(table._id!, {
            date: "2023-01-01T00:00:00",
          })
          expect(row.date).toEqual("2023-01-01T00:00:00.000")

          const fetchedRow = await config.api.row.get(table._id!, row._id!)
          expect(fetchedRow.date).toEqual("2023-01-01T00:00:00.000")
        })

        it("should be able to save a date with a timezone in an ignore timezone field", async () => {
          const table = await config.api.table.save(
            saveTableRequest({
              schema: {
                date: {
                  name: "date",
                  type: FieldType.DATETIME,
                  ignoreTimezones: true,
                },
              },
            })
          )

          const row = await config.api.row.save(table._id!, {
            date: "2023-01-01T00:00:00.000Z",
          })
          expect(row.date).toEqual("2023-01-01T00:00:00.000")

          const fetchedRow = await config.api.row.get(table._id!, row._id!)
          expect(fetchedRow.date).toEqual("2023-01-01T00:00:00.000")
        })

        if (isSql) {
          it("should accept time-only values without seconds for SQL datasources", async () => {
            const table = await config.api.table.save(
              saveTableRequest({
                schema: {
                  time: {
                    name: "time",
                    type: FieldType.DATETIME,
                    timeOnly: true,
                  },
                },
              })
            )

            const row = await config.api.row.save(table._id!, {
              time: "09:30",
            })
            expect(row.time).toEqual("09:30:00")

            const fetchedRow = await config.api.row.get(table._id!, row._id!)
            expect(fetchedRow.time).toEqual("09:30:00")
          })
        }
      })

      if (isInternal || isMSSQL) {
        describe("Fields with spaces", () => {
          let table: Table
          let otherTable: Table
          let relatedRow: Row

          beforeAll(async () => {
            otherTable = await config.api.table.save(defaultTable())
            table = await config.api.table.save(
              saveTableRequest({
                schema: {
                  links: {
                    name: "links",
                    fieldName: "links",
                    type: FieldType.LINK,
                    tableId: otherTable._id!,
                    relationshipType: RelationshipType.ONE_TO_MANY,
                  },
                  "nameWithSpace ": {
                    name: "nameWithSpace ",
                    type: FieldType.STRING,
                  },
                },
              })
            )
            relatedRow = await config.api.row.save(otherTable._id!, {
              name: generator.word(),
              description: generator.paragraph(),
            })
            await config.api.row.save(table._id!, {
              "nameWithSpace ": generator.word(),
              tableId: table._id!,
              links: [relatedRow._id],
            })
          })

          it("Successfully returns rows that have spaces in their field names", async () => {
            const { rows } = await config.api.row.search(table._id!)
            expect(rows.length).toBe(1)
            const row = rows[0]
            expect(row["nameWithSpace "]).toBeDefined()
          })
        })
      }

      if (isInternal) {
        describe("user table (ta_users) access control", () => {
          it("denies BASIC users from searching the user table", async () => {
            await config.loginAsRole("BASIC", async () => {
              await config.api.row.search(
                InternalTables.USER_METADATA,
                {},
                { status: 403 }
              )
            })
          })

          it("denies POWER users from searching the user table", async () => {
            await config.loginAsRole("POWER", async () => {
              await config.api.row.search(
                InternalTables.USER_METADATA,
                {},
                { status: 403 }
              )
            })
          })

          it("allows ADMIN workspace role users to search the user table", async () => {
            await config.loginAsRole("ADMIN", async () => {
              const { rows } = await config.api.row.search(
                InternalTables.USER_METADATA,
                {},
                { status: 200 }
              )
              expect(rows.length).toBeGreaterThan(0)
            })
          })

          it("allows builder users to search the user table", async () => {
            const { rows } = await config.api.row.search(
              InternalTables.USER_METADATA,
              {},
              { status: 200 }
            )
            expect(rows.length).toBeGreaterThan(0)
          })

          it("blocks PUBLIC access even when explicitly configured", async () => {
            await config.api.permission.add({
              roleId: roles.BUILTIN_ROLE_IDS.PUBLIC,
              resourceId: InternalTables.USER_METADATA,
              level: PermissionLevel.READ,
            })
            await config.loginAsRole("BASIC", async () => {
              await config.api.row.search(
                InternalTables.USER_METADATA,
                {},
                { status: 403 }
              )
            })
          })

          it("allows BASIC users when a builder explicitly grants access", async () => {
            await config.api.permission.add({
              roleId: roles.BUILTIN_ROLE_IDS.BASIC,
              resourceId: InternalTables.USER_METADATA,
              level: PermissionLevel.READ,
            })
            await config.publish()
            await config.loginAsRole("BASIC", async () => {
              const { rows } = await config.api.row.search(
                InternalTables.USER_METADATA,
                {},
                { status: 200 }
              )
              expect(rows.length).toBeGreaterThan(0)
            })
          })

          it("allows POWER users when a builder explicitly grants access", async () => {
            await config.api.permission.add({
              roleId: roles.BUILTIN_ROLE_IDS.POWER,
              resourceId: InternalTables.USER_METADATA,
              level: PermissionLevel.READ,
            })
            await config.publish()
            await config.loginAsRole("POWER", async () => {
              const { rows } = await config.api.row.search(
                InternalTables.USER_METADATA,
                {},
                { status: 200 }
              )
              expect(rows.length).toBeGreaterThan(0)
            })
          })
        })
      }

      if (!isInternal && !isOracle) {
        describe("bigint ids", () => {
          let table1: Table, table2: Table
          let table1Name: string, table2Name: string

          beforeAll(async () => {
            table1Name = `table1-${generator.guid().substring(0, 5)}`
            await client!.schema.createTable(table1Name, table => {
              table.bigInteger("table1Id").primary()
            })

            table2Name = `table2-${generator.guid().substring(0, 5)}`
            await client!.schema.createTable(table2Name, table => {
              table.bigInteger("table2Id").primary()
              table
                .bigInteger("table1Ref")
                .references("table1Id")
                .inTable(table1Name)
            })

            const resp = await config.api.datasource.fetchSchema({
              datasourceId: datasource!._id!,
            })

            const tables = Object.values(resp.datasource.entities || {})
            table1 = tables.find(t => t.name === table1Name)!
            table2 = tables.find(t => t.name === table2Name)!

            await config.api.datasource.addExistingRelationship({
              one: {
                tableId: table2._id!,
                relationshipName: "one",
                foreignKey: "table1Ref",
              },
              many: {
                tableId: table1._id!,
                relationshipName: "many",
                primaryKey: "table1Id",
              },
            })
          })

          it("should be able to fetch rows with related bigint ids", async () => {
            const row = await config.api.row.save(table1._id!, {
              table1Id: "1",
            })
            await config.api.row.save(table2._id!, {
              table2Id: "2",
              table1Ref: row.table1Id,
            })

            let resp = await config.api.row.search(table1._id!)
            expect(resp.rows).toHaveLength(1)
            expect(resp.rows[0]._id).toBe("%5B'1'%5D")
            expect(resp.rows[0].many).toHaveLength(1)
            expect(resp.rows[0].many[0]._id).toBe("%5B'2'%5D")

            resp = await config.api.row.search(table2._id!)
            expect(resp.rows).toHaveLength(1)
            expect(resp.rows[0]._id).toBe("%5B'2'%5D")
            expect(resp.rows[0].one).toHaveLength(1)
            expect(resp.rows[0].one[0]._id).toBe("%5B'1'%5D")
          })
        })
      }
    }
  )
}
