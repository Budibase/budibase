import {
  ConnectionInfo,
  DatasourceFeature,
  DatasourceFieldType,
  DatasourcePlus,
  type SqlDatasource,
  DatasourcePlusQueryResponse,
  EnrichedQueryJson,
  Integration,
  Operation,
  QueryType,
  Schema,
  SourceName,
  SqlClient,
  SqlQuery,
  Table,
  TableSchema,
  TableSourceType,
} from "@budibase/types"
import {
  buildExternalTableId,
  checkExternalTables,
  finaliseExternalTables,
  generateColumnDefinition,
  getSqlQuery,
  HOST_ADDRESS,
} from "./utils"
import { MSSQLColumn, MSSQLTablesResponse } from "./base/types"
import type { TransactionQuery } from "./base/query"
import { runTransaction } from "./base/transaction"
import { getReadableErrorMessage } from "./base/errorMapping"
import sqlServer from "mssql"
import { sql, utils as coreUtils } from "@budibase/backend-core"
import { ConfidentialClientApplication } from "@azure/msal-node"
import env from "../environment"
import net from "net"

import { utils } from "@budibase/shared-core"

const Sql = sql.Sql

interface SocketTarget {
  host: string
  port: number
}

export async function connectToSafeHost({
  host,
  port,
  signal,
}: SocketTarget & { signal?: AbortSignal }): Promise<net.Socket> {
  const ip = await coreUtils.requireSafeHostIp(host)
  // A listener added to an already-aborted signal never fires, so an abort
  // during the host check has to be caught here.
  if (signal?.aborted) {
    throw new Error("Connection aborted")
  }
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: ip, port })
    const onAbort = () => socket.destroy(new Error("Connection aborted"))
    signal?.addEventListener("abort", onAbort, { once: true })
    socket.once("error", reject)
    socket.once("connect", () => {
      signal?.removeEventListener("abort", onAbort)
      socket.removeListener("error", reject)
      resolve(socket)
    })
  })
}

const DEFAULT_SCHEMA = "dbo"

enum MSSQLConfigAuthType {
  AZURE_ACTIVE_DIRECTORY = "Azure Active Directory",
  NTLM = "NTLM",
}

interface BasicMSSQLConfig {
  user: string
  password: string
  server: string
  port: number | string
  database: string
  schema: string
  encrypt?: boolean
  authType?: MSSQLConfigAuthType
}

interface AzureADMSSQLConfig extends BasicMSSQLConfig {
  authType: MSSQLConfigAuthType.AZURE_ACTIVE_DIRECTORY
  adConfig: {
    clientId: string
    clientSecret: string
    tenantId: string
  }
}

interface NTLMMSSQLConfig extends BasicMSSQLConfig {
  authType: MSSQLConfigAuthType.NTLM
  ntlmConfig: {
    domain?: string
    trustServerCertificate?: boolean
  }
}

type MSSQLConfig =
  | (BasicMSSQLConfig & { authType?: undefined })
  | AzureADMSSQLConfig
  | NTLMMSSQLConfig

const SCHEMA: Integration = {
  docs: "https://github.com/tediousjs/node-mssql",
  plus: true,
  description:
    "Microsoft SQL Server is a relational database management system developed by Microsoft. ",
  friendlyName: "MS SQL Server",
  type: "Relational",
  features: {
    [DatasourceFeature.CONNECTION_CHECKING]: true,
    [DatasourceFeature.FETCH_TABLE_NAMES]: true,
  },
  datasource: {
    user: {
      type: DatasourceFieldType.STRING,
      required: true,
    },
    password: {
      type: DatasourceFieldType.PASSWORD,
      required: true,
    },
    server: {
      type: DatasourceFieldType.STRING,
      default: HOST_ADDRESS,
    },
    port: {
      type: DatasourceFieldType.NUMBER,
      required: false,
      default: 1433,
    },
    database: {
      type: DatasourceFieldType.STRING,
      default: "root",
    },
    schema: {
      type: DatasourceFieldType.STRING,
      default: DEFAULT_SCHEMA,
    },
    encrypt: {
      type: DatasourceFieldType.BOOLEAN,
      default: true,
    },
    authType: {
      type: DatasourceFieldType.SELECT,
      display: "Advanced auth",
      config: {
        options: [
          MSSQLConfigAuthType.AZURE_ACTIVE_DIRECTORY,
          MSSQLConfigAuthType.NTLM,
        ],
      },
    },
    adConfig: {
      type: DatasourceFieldType.FIELD_GROUP,
      default: true,
      display: "Configure Active Directory",
      hidden: `'{{authType}}' !== '${MSSQLConfigAuthType.AZURE_ACTIVE_DIRECTORY}'`,
      config: {
        openByDefault: true,
        nestedFields: true,
      },
      fields: {
        clientId: {
          type: DatasourceFieldType.STRING,
          required: true,
          display: "Client ID",
        },
        clientSecret: {
          type: DatasourceFieldType.PASSWORD,
          required: true,
          display: "Client secret",
        },
        tenantId: {
          type: DatasourceFieldType.STRING,
          required: true,
          display: "Tenant ID",
        },
      },
    },
    ntlmConfig: {
      type: DatasourceFieldType.FIELD_GROUP,
      default: true,
      display: "Configure NTLM",
      hidden: `'{{authType}}' !== '${MSSQLConfigAuthType.NTLM}'`,
      config: {
        openByDefault: true,
        nestedFields: true,
      },
      fields: {
        domain: {
          type: DatasourceFieldType.STRING,
          required: true,
          display: "Domain",
        },
        trustServerCertificate: {
          type: DatasourceFieldType.BOOLEAN,
          required: false,
          display: "Trust server certificate",
        },
      },
    },
  },
  query: {
    create: {
      type: QueryType.SQL,
    },
    read: {
      type: QueryType.SQL,
    },
    update: {
      type: QueryType.SQL,
    },
    delete: {
      type: QueryType.SQL,
    },
  },
}

interface MSSQLColumnDefinition {
  TableName: string
  ColumnName: string
  DataType: string
  MaxLength: number
  IsNullable: boolean
  IsIdentity: boolean
  Precision: number
  Scale: number
}

interface ColumnDefinitionMetadata {
  usesMaxLength?: boolean
  usesPrecision?: boolean
}

const COLUMN_DEFINITION_METADATA: Record<string, ColumnDefinitionMetadata> = {
  DATETIME2: { usesMaxLength: true },
  TIME: { usesMaxLength: true },
  DATETIMEOFFSET: { usesMaxLength: true },
  NCHAR: { usesMaxLength: true },
  NVARCHAR: { usesMaxLength: true },
  BINARY: { usesMaxLength: true },
  VARBINARY: { usesMaxLength: true },
  DECIMAL: { usesPrecision: true },
  NUMERIC: { usesPrecision: true },
}

class SqlServerIntegration
  extends Sql
  implements DatasourcePlus, SqlDatasource
{
  private readonly config: MSSQLConfig
  private index = 0

  MASTER_TABLES = [
    "spt_fallback_db",
    "spt_fallback_dev",
    "spt_fallback_usg",
    "spt_monitor",
    "MSreplication_options",
  ]
  TABLES_SQL = `SELECT
      ist.*,
      st.temporal_type AS TEMPORAL_TYPE
    FROM INFORMATION_SCHEMA.TABLES ist
    INNER JOIN sys.tables st
      ON st.object_id = OBJECT_ID(
        QUOTENAME(ist.TABLE_SCHEMA) + '.' + QUOTENAME(ist.TABLE_NAME)
      )
    WHERE ist.TABLE_TYPE='BASE TABLE'`

  constructor(config: MSSQLConfig) {
    super(SqlClient.MS_SQL)
    this.config = config
  }

  async testConnection() {
    const response: ConnectionInfo = {
      connected: false,
    }
    try {
      const pool = await this.connect()
      await pool.close()
      response.connected = true
    } catch (e: any) {
      response.error = e.message
    }
    return response
  }

  getBindingIdentifier(): string {
    return `@p${this.index++}`
  }

  getStringConcat(parts: string[]): string {
    return `concat(${parts.join(", ")})`
  }

  private async connect() {
    try {
      // if encrypt is undefined, then default is to encrypt
      const encrypt = this.config.encrypt === undefined || this.config.encrypt
      const port = +this.config.port
      const namedServer = /^(.*)\\(.*)$/.exec(this.config.server)
      const host = namedServer ? namedServer[1] : this.config.server
      const ip = await coreUtils.requireSafeHostIp(host)
      const clientCfg: sqlServer.config = {
        user: this.config.user,
        password: this.config.password,
        // The instance lookup is a UDP request the connector below does not
        // see, so a named instance is addressed by its checked IP.
        server: namedServer ? `${ip}\\${namedServer[2]}` : this.config.server,
        database: this.config.database,
        port,
        options: {
          ...(namedServer && !net.isIP(host) && { serverName: host }),
          // Every socket the driver opens goes through here, including the
          // one for a routing redirect sent by the server after login.
          connector: (
            target?: SocketTarget,
            _lookup?: unknown,
            signal?: AbortSignal
          ) =>
            connectToSafeHost({
              host: target?.host ?? host,
              port: target?.port ?? port,
              signal,
            }),
          encrypt,
          enableArithAbort: true,
          requestTimeout: env.QUERY_THREAD_TIMEOUT,
          connectTimeout: env.QUERY_THREAD_TIMEOUT,
        },
      }
      if (encrypt) {
        clientCfg.options!.trustServerCertificate = true
      }

      switch (this.config.authType) {
        case MSSQLConfigAuthType.AZURE_ACTIVE_DIRECTORY: {
          const { clientId, tenantId, clientSecret } =
            this.config.adConfig || {}
          const clientApp = new ConfidentialClientApplication({
            auth: {
              clientId,
              authority: `https://login.microsoftonline.com/${tenantId}`,
              clientSecret,
            },
          })

          const response = await clientApp.acquireTokenByClientCredential({
            scopes: ["https://database.windows.net/.default"],
            azureRegion: "DisableMsalForceRegion",
          })

          clientCfg.authentication = {
            type: "azure-active-directory-access-token",
            options: {
              token: response!.accessToken,
            },
          }
          break
        }
        case MSSQLConfigAuthType.NTLM: {
          const { domain, trustServerCertificate } =
            this.config.ntlmConfig || {}

          if (!domain) {
            throw Error("Domain must be provided for NTLM config")
          }

          clientCfg.authentication = {
            type: "ntlm",
            // @ts-expect-error - username and password not required for NTLM
            options: {
              domain,
            },
          }
          clientCfg.options ??= {}
          clientCfg.options.trustServerCertificate = !!trustServerCertificate
          break
        }
        case null:
        case undefined:
          break
        default:
          utils.unreachable(this.config)
      }

      const pool = new sqlServer.ConnectionPool(clientCfg)

      return await pool.connect()
    } catch (err: any) {
      if (err?.originalError?.errors?.length) {
        const messages = []
        if (err.message) {
          messages.push(err.message)
        }
        messages.push(...err.originalError.errors.map((e: any) => e.message))
        throw new Error(messages.join("\n"))
      }

      throw err
    }
  }

  private async withPool<T>(
    run: (pool: sqlServer.ConnectionPool) => Promise<T>
  ) {
    const pool = await this.connect()
    try {
      return await run(pool)
    } finally {
      await pool.close()
    }
  }

  private async internalQuery({
    query,
    client,
    operation,
  }: {
    query: SqlQuery
    client: sqlServer.ConnectionPool | sqlServer.Transaction
    operation?: Operation
  }) {
    const request = client.request()
    this.index = 0
    try {
      if (Array.isArray(query.bindings)) {
        let count = 0
        for (let binding of query.bindings) {
          request.input(`p${count++}`, binding)
        }
      }
      // this is a hack to get the inserted ID back,
      //  no way to do this with Knex nicely
      const sql =
        operation === Operation.CREATE
          ? `${query.sql}; SELECT SCOPE_IDENTITY() AS id;`
          : query.sql
      this.log(sql, query.bindings)
      return await request.query(sql)
    } catch (err: any) {
      let readableMessage = getReadableErrorMessage(
        SourceName.SQL_SERVER,
        err.number
      )
      if (readableMessage) {
        throw new Error(readableMessage, { cause: err })
      } else {
        throw new Error(err.message as string, { cause: err })
      }
    }
  }

  getDefinitionSQL(tableName: string, schemaName: string): SqlQuery {
    return {
      sql: `select *
            from INFORMATION_SCHEMA.COLUMNS
            where TABLE_NAME=@p0 AND TABLE_SCHEMA=@p1`,
      bindings: [tableName, schemaName],
    }
  }

  getConstraintsSQL(tableName: string, schemaName: string): SqlQuery {
    return {
      sql: `SELECT * FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS AS TC
            INNER JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE AS KU
              ON TC.CONSTRAINT_TYPE = 'PRIMARY KEY' 
              AND TC.CONSTRAINT_NAME = KU.CONSTRAINT_NAME 
              AND TC.TABLE_SCHEMA = KU.TABLE_SCHEMA
            WHERE KU.TABLE_NAME=@p0 AND KU.TABLE_SCHEMA=@p1
            ORDER BY 
              KU.TABLE_NAME,
              KU.ORDINAL_POSITION`,
      bindings: [tableName, schemaName],
    }
  }

  getAutoColumnsSQL(tableName: string, schemaName: string): SqlQuery {
    return {
      sql: `SELECT
            COLUMNPROPERTY(OBJECT_ID(QUOTENAME(c.TABLE_SCHEMA)+'.'+QUOTENAME(c.TABLE_NAME)), c.COLUMN_NAME, 'IsComputed')
              AS IS_COMPUTED,
            COLUMNPROPERTY(OBJECT_ID(QUOTENAME(c.TABLE_SCHEMA)+'.'+QUOTENAME(c.TABLE_NAME)), c.COLUMN_NAME, 'IsIdentity')
              AS IS_IDENTITY,
            sc.generated_always_type AS GENERATED_ALWAYS_TYPE,
            c.*
            FROM INFORMATION_SCHEMA.COLUMNS c
            INNER JOIN sys.columns sc
              ON sc.object_id = OBJECT_ID(QUOTENAME(c.TABLE_SCHEMA) + '.' + QUOTENAME(c.TABLE_NAME))
              AND sc.name = c.COLUMN_NAME
            WHERE c.TABLE_NAME=@p0 AND c.TABLE_SCHEMA=@p1`,
      bindings: [tableName, schemaName],
    }
  }

  private async runSQL({
    query,
    pool,
  }: {
    query: SqlQuery | string
    pool: sqlServer.ConnectionPool
  }) {
    return (
      await this.internalQuery({ query: getSqlQuery(query), client: pool })
    ).recordset
  }

  /**
   * Fetches the tables from the sql server database and assigns them to the datasource.
   * @param datasourceId - datasourceId to fetch
   * @param entities - the tables that are to be built
   */
  async buildSchema(
    datasourceId: string,
    entities: Record<string, Table>
  ): Promise<Schema> {
    return this.withPool(pool =>
      this.describeSchema({ datasourceId, entities, pool })
    )
  }

  private async describeSchema({
    datasourceId,
    entities,
    pool,
  }: {
    datasourceId: string
    entities: Record<string, Table>
    pool: sqlServer.ConnectionPool
  }): Promise<Schema> {
    const tableInfo: MSSQLTablesResponse[] = await this.runSQL({
      query: this.TABLES_SQL,
      pool,
    })
    if (tableInfo == null || !Array.isArray(tableInfo)) {
      throw "Unable to get list of tables in database"
    }

    const schemaName = this.config.schema || DEFAULT_SCHEMA
    const tableNames = tableInfo
      .filter(
        record =>
          record.TABLE_SCHEMA === schemaName && record.TEMPORAL_TYPE !== 1
      )
      .map((record: any) => record.TABLE_NAME)
      .filter((name: string) => this.MASTER_TABLES.indexOf(name) === -1)

    const tables: Record<string, Table> = {}
    for (let tableName of tableNames) {
      // get the column definition (type)
      const definition = await this.runSQL({
        query: this.getDefinitionSQL(tableName, schemaName),
        pool,
      })
      // find primary key constraints
      const constraints = await this.runSQL({
        query: this.getConstraintsSQL(tableName, schemaName),
        pool,
      })
      // find the computed and identity columns (auto columns)
      const columns: MSSQLColumn[] = await this.runSQL({
        query: this.getAutoColumnsSQL(tableName, schemaName),
        pool,
      })
      const primaryKeys = constraints
        .filter(
          (constraint: any) => constraint.CONSTRAINT_TYPE === "PRIMARY KEY"
        )
        .map((constraint: any) => constraint.COLUMN_NAME)
      const autoColumns = columns
        .filter(
          col =>
            col.IS_COMPUTED || col.IS_IDENTITY || col.GENERATED_ALWAYS_TYPE > 0
        )
        .map(col => col.COLUMN_NAME)
      const requiredColumns = columns
        .filter(col => col.IS_NULLABLE === "NO")
        .map(col => col.COLUMN_NAME)

      let schema: TableSchema = {}
      for (let def of definition) {
        const name = def.COLUMN_NAME
        if (typeof name !== "string") {
          continue
        }
        const hasDefault = def.COLUMN_DEFAULT
        const isAuto = !!autoColumns.find(col => col === name)
        const required = !!requiredColumns.find(col => col === name)
        schema[name] = generateColumnDefinition({
          autocolumn: isAuto,
          name,
          presence: required && !isAuto && !hasDefault,
          externalType: def.DATA_TYPE,
        })
      }
      tables[tableName] = {
        _id: buildExternalTableId(datasourceId, tableName),
        type: "table",
        sourceId: datasourceId,
        sourceType: TableSourceType.EXTERNAL,
        primary: primaryKeys,
        name: tableName,
        schema,
      }
    }
    let externalTables = finaliseExternalTables(tables, entities)
    let errors = checkExternalTables(externalTables)
    return {
      tables: externalTables,
      errors,
    }
  }

  async getTableNames() {
    return this.withPool(async pool => {
      const tableInfo: MSSQLTablesResponse[] = await this.runSQL({
        query: this.TABLES_SQL,
        pool,
      })
      const schema = this.config.schema || DEFAULT_SCHEMA
      return tableInfo
        .filter(
          record => record.TABLE_SCHEMA === schema && record.TEMPORAL_TYPE !== 1
        )
        .map(record => record.TABLE_NAME)
        .filter(name => this.MASTER_TABLES.indexOf(name) === -1)
    })
  }

  async read(query: SqlQuery | string) {
    return this.withPool(pool => this.runSQL({ query, pool }))
  }

  async create(query: SqlQuery | string) {
    return (await this.read(query)) || [{ created: true }]
  }

  async update(query: SqlQuery | string) {
    return (await this.read(query)) || [{ updated: true }]
  }

  async delete(query: SqlQuery | string) {
    return (await this.read(query)) || [{ deleted: true }]
  }

  async transaction<T>(
    run: (query: TransactionQuery) => Promise<T>
  ): Promise<T> {
    const pool = await this.connect()
    const transaction = pool.transaction()
    return runTransaction({
      begin: () => transaction.begin(),
      run: () => run(json => this.query(json, transaction)),
      commit: () => transaction.commit(),
      rollback: () => transaction.rollback(),
      close: () => pool.close(),
    })
  }

  async query(
    json: EnrichedQueryJson,
    transaction?: sqlServer.Transaction
  ): Promise<DatasourcePlusQueryResponse> {
    const run = (client: sqlServer.ConnectionPool | sqlServer.Transaction) => {
      const schema = this.config.schema
      if (schema && schema !== DEFAULT_SCHEMA) {
        json.schema = schema
      }
      const operation = this._operation(json)
      const queryFn = (query: SqlQuery | SqlQuery[], op: Operation) =>
        this.internalQuery({ query: query as SqlQuery, operation: op, client })
      const processFn = (result: any) => {
        if (result.recordset) {
          return this.convertJsonStringColumns(
            json.table,
            result.recordset,
            json.tableAliases
          )
        }
        return [{ [operation]: true }]
      }
      return this.queryWithReturning(json, queryFn, processFn)
    }
    return transaction ? run(transaction) : this.withPool(run)
  }

  private async getColumnDefinitions(): Promise<MSSQLColumnDefinition[]> {
    // Query to retrieve table schema
    const query = `
  SELECT
    t.name AS TableName,
    c.name AS ColumnName,
    ty.name AS DataType,
    ty.precision AS Precision,
    ty.scale AS Scale,
    c.max_length AS MaxLength,
    c.is_nullable AS IsNullable,
    c.is_identity AS IsIdentity
  FROM
    sys.tables t
    INNER JOIN sys.columns c ON t.object_id = c.object_id
    INNER JOIN sys.types ty 
      ON c.system_type_id = ty.system_type_id 
      AND c.user_type_id = ty.user_type_id
  WHERE
    t.is_ms_shipped = 0
  ORDER BY
    t.name, c.column_id
`

    const rows = await this.read(query)
    return rows as MSSQLColumnDefinition[]
  }

  private getDataType(columnDef: MSSQLColumnDefinition): string {
    const { DataType, MaxLength, Precision, Scale } = columnDef
    const { usesMaxLength = false, usesPrecision = false } =
      COLUMN_DEFINITION_METADATA[DataType] || {}

    let dataType = DataType

    if (usesMaxLength) {
      if (MaxLength === -1) {
        dataType += `(MAX)`
      } else {
        dataType += `(${MaxLength})`
      }
    }
    if (usesPrecision) {
      dataType += `(${Precision}, ${Scale})`
    }

    return dataType
  }
}

export default {
  schema: SCHEMA,
  integration: SqlServerIntegration,
}
