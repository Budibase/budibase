import { Config } from "jest"

const config: Config = {
  globalSetup: "./../../globalSetup.ts",
  setupFiles: ["./src/tests/jestEnv.ts"],
  setupFilesAfterEnv: ["./src/tests/jestSetup.ts"],
  collectCoverageFrom: ["src/**/*.{js,ts}", "../backend-core/src/**/*.{js,ts}"],
  coverageReporters: ["lcov", "json", "clover"],
  transform: {
    "^.+\\.ts?$": "@swc/jest",
    "^.+\\.js$": "@swc/jest",
  },
  transformIgnorePatterns: [
    "^(?!.*?/node_modules/sanitize-html/node_modules/).*?/node_modules/(?!uuid/|ai/|@ai-sdk/|@workflow/|@smithy/|@aws-sdk/|zod/).*",
  ],
  moduleNameMapper: {
    "@budibase/backend-core/(.*)": "<rootDir>/../backend-core/$1",
    "@budibase/backend-core": "<rootDir>/../backend-core/src",
    "@budibase/types": "<rootDir>/../types/src",
    "@budibase/shared-core": ["<rootDir>/../shared-core/src"],
    "@budibase/string-templates": ["<rootDir>/../string-templates/src"],
    "@budibase/pro/(.*)": "<rootDir>/../pro/$1",
    "@budibase/pro": "<rootDir>/../pro/src",
  },
}

export default config
