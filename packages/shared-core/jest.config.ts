export default {
  testEnvironment: "node",
  transform: {
    "^.+\\.ts?$": "@swc/jest",
    "^.+\\.js$": "@swc/jest",
  },
  transformIgnorePatterns: [
    "^(?!.*?/node_modules/sanitize-html/node_modules/).*?/node_modules/",
  ],
  moduleNameMapper: {
    "@budibase/types": "<rootDir>/../types/src",
  },
}
