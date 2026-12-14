import { env as coreEnv, Duration } from "@budibase/backend-core"
import {
  DEFAULT_FUNCTION_LIMITS,
  getFunctionLimits,
  ServiceType,
  type FunctionLimits,
} from "@budibase/types"
import cloneDeep from "lodash/cloneDeep"
import { join, resolve } from "path"

coreEnv._set("SERVICE_TYPE", ServiceType.APPS)

const TOP_LEVEL_PATH =
  process.env.TOP_LEVEL_PATH ||
  process.env.SERVER_TOP_LEVEL_PATH ||
  resolve(join(__dirname, "..", "..", ".."))
let LOADED = false
if (!LOADED && coreEnv.isDev() && !coreEnv.isTest()) {
  require("dotenv").config({
    path: join(TOP_LEVEL_PATH, ".env"),
  })
  LOADED = true
}

function parseIntSafe(number?: string) {
  if (number) {
    return parseInt(number)
  }
}

function parsePositiveInteger(value: string | undefined, fallback: number) {
  if (!value) {
    return fallback
  }

  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

const getFunctionLimit = (
  envVars: Record<string, string | undefined>,
  name: string,
  fallback: number
) => parsePositiveInteger(envVars[`BUDIBASE_FUNCTIONS_${name}`], fallback)

export const getConfiguredFunctionLimits = (
  envVars: Record<string, string | undefined> = process.env
): FunctionLimits =>
  getFunctionLimits({
    compile: {
      maxSourceBytes: getFunctionLimit(
        envVars,
        "COMPILE_MAX_SOURCE_BYTES",
        DEFAULT_FUNCTION_LIMITS.compile.maxSourceBytes
      ),
      timeoutMs: getFunctionLimit(
        envVars,
        "COMPILE_TIMEOUT_MS",
        DEFAULT_FUNCTION_LIMITS.compile.timeoutMs
      ),
      memoryLimitMb: getFunctionLimit(
        envVars,
        "COMPILE_MEMORY_LIMIT_MB",
        DEFAULT_FUNCTION_LIMITS.compile.memoryLimitMb
      ),
    },
    run: {
      maxInputBytes: getFunctionLimit(
        envVars,
        "RUN_MAX_INPUT_BYTES",
        DEFAULT_FUNCTION_LIMITS.run.maxInputBytes
      ),
      maxInputDepth: getFunctionLimit(
        envVars,
        "RUN_MAX_INPUT_DEPTH",
        DEFAULT_FUNCTION_LIMITS.run.maxInputDepth
      ),
      isolateMemoryLimitMb: getFunctionLimit(
        envVars,
        "RUN_ISOLATE_MEMORY_LIMIT_MB",
        DEFAULT_FUNCTION_LIMITS.run.isolateMemoryLimitMb
      ),
      timeoutMs: getFunctionLimit(
        envVars,
        "RUN_TIMEOUT_MS",
        DEFAULT_FUNCTION_LIMITS.run.timeoutMs
      ),
      maxQueryCalls: getFunctionLimit(
        envVars,
        "RUN_MAX_QUERY_CALLS",
        DEFAULT_FUNCTION_LIMITS.run.maxQueryCalls
      ),
      maxConcurrentQueryCalls: getFunctionLimit(
        envVars,
        "RUN_MAX_CONCURRENT_QUERY_CALLS",
        DEFAULT_FUNCTION_LIMITS.run.maxConcurrentQueryCalls
      ),
      maxQueryResponseBytes: getFunctionLimit(
        envVars,
        "RUN_MAX_QUERY_RESPONSE_BYTES",
        DEFAULT_FUNCTION_LIMITS.run.maxQueryResponseBytes
      ),
      maxQueryResponseDepth: getFunctionLimit(
        envVars,
        "RUN_MAX_QUERY_RESPONSE_DEPTH",
        DEFAULT_FUNCTION_LIMITS.run.maxQueryResponseDepth
      ),
      maxOutputBytes: getFunctionLimit(
        envVars,
        "RUN_MAX_OUTPUT_BYTES",
        DEFAULT_FUNCTION_LIMITS.run.maxOutputBytes
      ),
      maxOutputDepth: getFunctionLimit(
        envVars,
        "RUN_MAX_OUTPUT_DEPTH",
        DEFAULT_FUNCTION_LIMITS.run.maxOutputDepth
      ),
      maxLogEntries: getFunctionLimit(
        envVars,
        "RUN_MAX_LOG_ENTRIES",
        DEFAULT_FUNCTION_LIMITS.run.maxLogEntries
      ),
      maxLogBytes: getFunctionLimit(
        envVars,
        "RUN_MAX_LOG_BYTES",
        DEFAULT_FUNCTION_LIMITS.run.maxLogBytes
      ),
      maxLogEntryBytes: getFunctionLimit(
        envVars,
        "RUN_MAX_LOG_ENTRY_BYTES",
        DEFAULT_FUNCTION_LIMITS.run.maxLogEntryBytes
      ),
    },
    service: {
      maxConcurrentRuns: getFunctionLimit(
        envVars,
        "SERVICE_MAX_CONCURRENT_RUNS",
        DEFAULT_FUNCTION_LIMITS.service.maxConcurrentRuns
      ),
      maxRunSummaryErrorMessageLength: getFunctionLimit(
        envVars,
        "SERVICE_MAX_RUN_SUMMARY_ERROR_MESSAGE_LENGTH",
        DEFAULT_FUNCTION_LIMITS.service.maxRunSummaryErrorMessageLength
      ),
      maxRunSummaryBytes: getFunctionLimit(
        envVars,
        "SERVICE_MAX_RUN_SUMMARY_BYTES",
        DEFAULT_FUNCTION_LIMITS.service.maxRunSummaryBytes
      ),
    },
  })

const DEFAULTS = {
  QUERY_THREAD_TIMEOUT: 15000,
  AUTOMATION_THREAD_TIMEOUT: 120000,
  AUTOMATION_MAX_ITERATIONS: 200,
  LITELLM_READINESS_TIMEOUT_MS: 30000,
  LITELLM_READINESS_POLL_MS: 500,
  JS_PER_EXECUTION_TIME_LIMIT_MS: 1500,
  JS_PER_REQUEST_TIME_LIMIT_MS: 60000,
  SHAREPOINT_SYNC_INTERVAL_MS: Duration.fromDays(1).toMs(),
  SHAREPOINT_SYNC_TIMEOUT_MS: Duration.fromMinutes(15).toMs(),
  TEMPLATE_REPOSITORY: "app",
  PLUGINS_DIR: "/plugins",
  FORKED_PROCESS_NAME: "main",
  JS_RUNNER_MEMORY_LIMIT: 64,
  RECAPTCHA_SESSION_SECONDS: 1800,
  AUTOMATION_MAX_NESTED_LOOPS: 3,
  AUTOMATION_MAX_STORED_LOOP_RESULTS: 50,
  AUTOMATION_MAX_LOG_SIZE_MB: 5,
}

const QUERY_THREAD_TIMEOUT =
  parseIntSafe(process.env.QUERY_THREAD_TIMEOUT) ||
  DEFAULTS.QUERY_THREAD_TIMEOUT
const DEFAULT_AUTOMATION_TIMEOUT =
  QUERY_THREAD_TIMEOUT > DEFAULTS.AUTOMATION_THREAD_TIMEOUT
    ? QUERY_THREAD_TIMEOUT
    : DEFAULTS.AUTOMATION_THREAD_TIMEOUT
const environment = {
  // features
  APP_FEATURES: process.env.APP_FEATURES,
  // important - prefer app port to generic port, APPS_PORT to align with other APPS
  // named environment variables, APP_PORT deprecated
  PORT: process.env.APP_PORT || process.env.APPS_PORT || process.env.PORT,
  COUCH_DB_URL: process.env.COUCH_DB_URL,
  COUCH_DB_SQL_URL: process.env.COUCH_DB_SQL_URL,
  MINIO_URL: process.env.MINIO_URL,
  WORKER_URL: process.env.WORKER_URL,
  AWS_REGION: process.env.AWS_REGION,
  AWS_SESSION_TOKEN: process.env.AWS_SESSION_TOKEN,
  MINIO_ACCESS_KEY: process.env.MINIO_ACCESS_KEY,
  MINIO_SECRET_KEY: process.env.MINIO_SECRET_KEY,
  REDIS_URL: process.env.REDIS_URL,
  REDIS_PASSWORD: process.env.REDIS_PASSWORD,
  REDIS_CLUSTERED: process.env.REDIS_CLUSTERED,
  CLUSTER_MODE: process.env.CLUSTER_MODE,
  API_REQ_LIMIT_PER_SEC: process.env.API_REQ_LIMIT_PER_SEC,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  // atlassian
  ATLASSIAN_API_TOKEN: process.env.ATLASSIAN_API_TOKEN,
  ATLASSIAN_EMAIL: process.env.ATLASSIAN_EMAIL,
  ATLASSIAN_BASE_URL: process.env.ATLASSIAN_BASE_URL,
  // bamboohr
  BAMBOOHR_API_KEY: process.env.BAMBOOHR_API_KEY,
  BAMBOOHR_SUBDOMAIN: process.env.BAMBOOHR_SUBDOMAIN,
  // environment
  NODE_ENV: process.env.NODE_ENV,
  JEST_WORKER_ID: process.env.JEST_WORKER_ID,
  BUDIBASE_ENVIRONMENT: process.env.BUDIBASE_ENVIRONMENT,
  DISABLE_ACCOUNT_PORTAL: process.env.DISABLE_ACCOUNT_PORTAL,
  TEMPLATE_REPOSITORY:
    process.env.TEMPLATE_REPOSITORY || DEFAULTS.TEMPLATE_REPOSITORY,
  DISABLE_AUTO_PROD_APP_SYNC: process.env.DISABLE_AUTO_PROD_APP_SYNC,
  SESSION_UPDATE_PERIOD: process.env.SESSION_UPDATE_PERIOD,
  RECAPTCHA_SITE_KEY: process.env.RECAPTCHA_SITE_KEY,
  RECAPTCHA_SESSION_SECONDS:
    process.env.RECAPTCHA_SESSION_SECONDS || DEFAULTS.RECAPTCHA_SESSION_SECONDS,
  // minor
  APPS_SERVICE: process.env.APPS_SERVICE,
  SALT_ROUNDS: process.env.SALT_ROUNDS,
  LOGGER: process.env.LOGGER,
  CHAT_SDK_LOGGER: process.env.CHAT_SDK_LOGGER,
  ACCOUNT_PORTAL_URL: process.env.ACCOUNT_PORTAL_URL,
  INTERNAL_ACCOUNT_PORTAL_URL:
    process.env.INTERNAL_ACCOUNT_PORTAL_URL || process.env.ACCOUNT_PORTAL_URL,
  AUTOMATION_MAX_ITERATIONS:
    parseIntSafe(process.env.AUTOMATION_MAX_ITERATIONS) ||
    DEFAULTS.AUTOMATION_MAX_ITERATIONS,
  DYNAMO_ENDPOINT: process.env.DYNAMO_ENDPOINT,
  QUERY_THREAD_TIMEOUT: QUERY_THREAD_TIMEOUT,
  AUTOMATION_THREAD_TIMEOUT:
    parseIntSafe(process.env.AUTOMATION_THREAD_TIMEOUT) ||
    DEFAULT_AUTOMATION_TIMEOUT,
  AUTOMATION_MAX_NESTED_LOOPS:
    parseIntSafe(process.env.AUTOMATION_MAX_NESTED_LOOPS) ||
    DEFAULTS.AUTOMATION_MAX_NESTED_LOOPS,
  AUTOMATION_MAX_STORED_LOOP_RESULTS:
    parseIntSafe(process.env.AUTOMATION_MAX_STORED_LOOP_RESULTS) ||
    DEFAULTS.AUTOMATION_MAX_STORED_LOOP_RESULTS,
  AUTOMATION_MAX_LOG_SIZE_MB:
    parseIntSafe(process.env.AUTOMATION_MAX_LOG_SIZE_MB) ||
    DEFAULTS.AUTOMATION_MAX_LOG_SIZE_MB,
  PLUGINS_DIR: process.env.PLUGINS_DIR || DEFAULTS.PLUGINS_DIR,
  MAX_IMPORT_SIZE_MB: process.env.MAX_IMPORT_SIZE_MB,
  SESSION_EXPIRY_SECONDS: process.env.SESSION_EXPIRY_SECONDS,
  XSS_SAFE_MODE: process.env.XSS_SAFE_MODE,
  // SQL
  SQL_MAX_ROWS: process.env.SQL_MAX_ROWS,
  SQL_LOGGING_ENABLE: process.env.SQL_LOGGING_ENABLE,
  SQL_ALIASING_DISABLE: process.env.SQL_ALIASING_DISABLE,
  // flags
  ALLOW_DEV_AUTOMATIONS: process.env.ALLOW_DEV_AUTOMATIONS,
  DISABLE_THREADING: process.env.DISABLE_THREADING,
  MAX_WORKER_RUNS: parseIntSafe(process.env.MAX_WORKER_RUNS),
  DISABLE_AUTOMATION_LOGS: process.env.DISABLE_AUTOMATION_LOGS,
  DISABLE_RATE_LIMITING: process.env.DISABLE_RATE_LIMITING,
  DISABLE_WORKSPACE_MIGRATIONS: process.env.SKIP_WORKSPACE_MIGRATIONS || false,
  MULTI_TENANCY: process.env.MULTI_TENANCY,
  ENABLE_ANALYTICS: process.env.ENABLE_ANALYTICS,
  SELF_HOSTED: process.env.SELF_HOSTED,
  BUDIBASE_FUNCTIONS_ENABLED: process.env.BUDIBASE_FUNCTIONS_ENABLED,
  FUNCTIONS_LIMITS: getConfiguredFunctionLimits(),
  HTTP_MB_LIMIT: process.env.HTTP_MB_LIMIT,
  HTTP_SERVER_TIMEOUT_MS: process.env.HTTP_SERVER_TIMEOUT_MS,
  HTTP_HEADERS_TIMEOUT_MS: process.env.HTTP_HEADERS_TIMEOUT_MS,
  HTTP_REQUEST_TIMEOUT_MS: process.env.HTTP_REQUEST_TIMEOUT_MS,
  HTTP_KEEPALIVE_TIMEOUT_MS: process.env.HTTP_KEEPALIVE_TIMEOUT_MS,
  FORKED_PROCESS_NAME:
    process.env.FORKED_PROCESS_NAME || DEFAULTS.FORKED_PROCESS_NAME,
  JS_PER_INVOCATION_TIMEOUT_MS:
    parseIntSafe(process.env.JS_PER_EXECUTION_TIME_LIMIT_MS) ||
    DEFAULTS.JS_PER_EXECUTION_TIME_LIMIT_MS,
  SHAREPOINT_SYNC_INTERVAL_MS:
    parseIntSafe(process.env.SHAREPOINT_SYNC_INTERVAL_MS) ||
    DEFAULTS.SHAREPOINT_SYNC_INTERVAL_MS,
  SHAREPOINT_SYNC_TIMEOUT_MS:
    parseIntSafe(process.env.SHAREPOINT_SYNC_TIMEOUT_MS) ||
    DEFAULTS.SHAREPOINT_SYNC_TIMEOUT_MS,
  JS_PER_REQUEST_TIMEOUT_MS:
    parseIntSafe(process.env.JS_PER_REQUEST_TIME_LIMIT_MS) ||
    DEFAULTS.JS_PER_REQUEST_TIME_LIMIT_MS,
  TOP_LEVEL_PATH: TOP_LEVEL_PATH,
  APP_MIGRATION_TIMEOUT: parseIntSafe(process.env.APP_MIGRATION_TIMEOUT),
  JS_RUNNER_MEMORY_LIMIT:
    parseIntSafe(process.env.JS_RUNNER_MEMORY_LIMIT) ||
    DEFAULTS.JS_RUNNER_MEMORY_LIMIT,
  LOG_JS_ERRORS: process.env.LOG_JS_ERRORS,
  DISABLE_USER_SYNC: process.env.DISABLE_USER_SYNC,
  ENABLE_PLUGIN_GH_ORIGIN_BACKFILL:
    process.env.ENABLE_PLUGIN_GH_ORIGIN_BACKFILL ?? "true",
  SYNC_MIGRATION_CHECKS_MS:
    parseIntSafe(process.env.SYNC_MIGRATION_CHECKS_MS) || 2000,
  SKIP_MIGRATION_LOCKS_IN_TESTS:
    process.env.SKIP_MIGRATION_LOCKS_IN_TESTS ?? true,
  REST_REJECT_UNAUTHORIZED: process.env.REST_REJECT_UNAUTHORIZED !== "false",
  UPLOAD_APPS_FILES_ON_TEST: process.env.UPLOAD_APPS_FILES_ON_TEST,
  LITELLM_PORT: process.env.LITELLM_PORT || "4000",
  LITELLM_URL:
    process.env.LITELLM_URL ||
    `http://localhost:${process.env.LITELLM_PORT || "4000"}`,
  LITELLM_MASTER_KEY: process.env.LITELLM_MASTER_KEY,
  LITELLM_READINESS_TIMEOUT_MS:
    parseIntSafe(process.env.LITELLM_READINESS_TIMEOUT_MS) ||
    DEFAULTS.LITELLM_READINESS_TIMEOUT_MS,
  LITELLM_READINESS_POLL_MS:
    parseIntSafe(process.env.LITELLM_READINESS_POLL_MS) ||
    DEFAULTS.LITELLM_READINESS_POLL_MS,
  BBAI_LITELLM_KEY: process.env.BBAI_LITELLM_KEY,
  TABLE_GENERATION_TIMEOUT_MS:
    process.env.TABLE_GENERATION_TIMEOUT_MS || "240000",
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  // old
  CLIENT_ID: process.env.CLIENT_ID,
  _set(key: string, value: any) {
    process.env[key] = value
    // @ts-ignore
    environment[key] = value
    cleanVariables()
  },
  isTest: coreEnv.isTest,
  isJest: coreEnv.isJest,
  isDev: coreEnv.isDev,
  isProd: () => {
    return !coreEnv.isDev()
  },
  isInThread: () => {
    return process.env.FORKED_PROCESS
  },
  getDefaults: () => {
    return DEFAULTS
  },
}

export function setEnv(newEnvVars: Partial<typeof environment>): () => void {
  const oldEnv = cloneDeep(environment)

  let key: keyof typeof newEnvVars
  for (key in newEnvVars) {
    environment._set(key, newEnvVars[key])
  }

  return () => {
    for (const [key, value] of Object.entries(oldEnv)) {
      environment._set(key, value)
    }
  }
}

export function withEnv<T>(envVars: Partial<typeof environment>, f: () => T) {
  const cleanup = setEnv(envVars)
  const result = f()
  if (result instanceof Promise) {
    return result.finally(cleanup)
  } else {
    cleanup()
    return result
  }
}

function cleanVariables() {
  // clean up any environment variable edge cases
  for (let [key, value] of Object.entries(environment)) {
    // handle the edge case of "0" to disable an environment variable
    if (value === "0") {
      // @ts-ignore
      environment[key] = 0
    }
    // handle the edge case of "false" to disable an environment variable
    if (value === "false") {
      // @ts-ignore
      environment[key] = 0
    }
  }
}

cleanVariables()

export default environment
