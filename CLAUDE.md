# Budibase Agent Guide

## Architecture

- Workspace uses Lerna monorepo with packages in `packages/`
- Main packages: server, worker, backend-core, frontend-core, client, builder, shared-core, bbui
- Use `@budibase/` scoped imports between packages
- Backend packages (NodeJS): server, worker, backend-core
- Frontend packages (browser): builder, frontend-core, bbui
- Shared (NodeJS and browser): shared-core

## Build/Test Commands

- Build: `yarn build`
- Lint: `yarn lint` (check) or `yarn lint:fix` (fix)
- Test: `yarn test <filename>` run inside of a packages/\* directory
- Type check: `yarn check:types`
- packages/server tests: if you're working on a test that uses the
  `datasourceDescribe` function, that means you can pass `DATASOURCE=` as an env
  var to the test to narrow it down to one specific database. The database strings
  you can use can be found on `DatabaseName` in `packages/server/src/integrations/tests/utils/index.ts`

## Code Style

- No semicolons, double quotes, 2-space tabs (see .prettierrc.json)
- Use TypeScript strict mode with consistent-type-imports
- Imports: Group external imports first, then internal `@budibase/*` packages
- Assume the target Node version from the repo root `.nvmrc` when writing or reviewing code
- Variables: camelCase, prefix unused with `_`
- Functions: Prefer arrow functions, use async/await over Promises
- Error handling: Use try/catch
- Types: Use `interface` for objects, `type` for unions/primitives, do NOT cast to any or unknown.
- Prefer importing and using named domain types directly instead of deriving them
  through indexed access when a named type already exists. For example, use
  `RestTemplateId` instead of `TemplateSelectionContext["restTemplateId"]`.
- Do not add backwards compatibility paths or broad "handle every scenario" logic unless explicitly instructed to do so for the task.
- Testing: Jest framework, use describe/it structure, mock external services
  using `nock`.
- Prefer separate tests for distinct scenarios over conditional branches in tests.
  Use `it.each` for variations within a scenario and avoid `if` statements where possible.
- Only comment when it's really necessary to explain an unclear behaviour.
- Never use console.log in tests, the output will not be visible in STDOUT
  when you run the tests. It is a waste of time.
- In application code use console.log instead of pino the logging framework.
  We have made it so that console.log statements are redirected to pino.
- When you're writing tests, you don't need to assert or do conditional checks
  on intermediate states. Just assert the final outcome
  against, provided there are no type errors.
- Avoid adding nested ternary statements.
- Prefer a svelte5 approach over svelte4.
- Builder code runs in a browser context, so do not guard browser globals such
  as `window` with `typeof window === "undefined"` checks.
- Don't use // @ts-nocheck when asked to fix type errors.
- When writing tests involving a URL, use example.com as the domain.
- Use object parameters for functions with multiple inputs. This is required for
  new or refactored functions; only retain positional parameters when preserving
  an existing external API.

## Test style - packages/server

- When building automations utilise the `createAutomationBuilder` function
  found in `packages/server/src/automations/tests/utilities/AutomationTestBuilder.ts`
- When building tables, datasources, queries and various other Budibase resources check for functions like `basicTable`
  found in `packages/server/src/tests/utilities/structures.ts` - use these to create a basic table, you can provide
  extended configuration if required through the `extra` prop.
- Use `TestConfiguration` in `packages/server/src/tests/TestConfiguration.ts` for every API test case -
  this can be used to access the test API under `new TestConfiguration().api`, a list of functions and
  request/response types can be found in `packages/server/src/tests/utilities/api`.

## GitHub

- Upload videos inline with `gh pr edit <number> --attach ./demo.mp4`. This
  appends a video player to the existing PR description. To place it within
  the description, include `![Demo](./demo.mp4)` in the full body and pass
  `--body-file body.md` alongside `--attach ./demo.mp4`. Check
  `gh pr edit --help` for attachment support. No media branch is needed.
- Never create an issue unless explicitly asked to do so.

## Git

Never auto-commit changes unless explicitly asked to do so. You may ask permission to commit.
Each commit requires permission.

Never auto-push changes unless explicitly asked to do so. You may ask permission to push.
Each push requires permission.

Never auto-stage or add changes unless explicitly asked to do so. As a developer I want to review the changes that the LLM has made.
Never unstage changes.

For example, if I command `git add, commit, push` go ahead and do that once. Any subsequent changes will require permission. You may ask for permission on a per commit basis.

### Rebasing

- Prefer rebasing over merging when updating feature branches and stacked PRs.
- Preserve original commit authors and author dates when rebasing.
- Use Git's default behaviour for committer identity and commit dates.
- When pushing rewritten history, use `--force-with-lease` with an explicit expected remote commit ID for each branch.
- Preserve individual commits unless explicitly asked to squash them.

## Pull requests

- Always respect the format of pull_request_template.md. Some sections may not
  be required, you are free to ignore them. Don't add new sections, though.
- Do not include validation sections or paragraphs in PR descriptions, including
  summaries of tests, lint, formatting checks, or browser verification, unless
  explicitly requested by the user.
- When you open a pull request, always open it as a draft so that it can be
  reviewed by a human.
- Before opening a pull request, always make sure that the branch you're pushing
  is up to date with master.
- If you're working on a bug, the name of the PR should start with the bug ID
  in square brackets, e.g. [BUDI-1234]. The link to the bug should go into the
  "Addresses" section of pull_request_template.md.

### Public Cloud hotfixes

- Fetch the deployed release branch with `git fetch origin cloud` and create the hotfix branch with `git switch -c hotfix/<name> origin/cloud`.
- Implement and test the smallest safe fix. Push the hotfix branch and open a draft PR targeting `cloud`. For this flow, use `origin/cloud` as the base throughout and do not update the hotfix branch from `master`.
- After checks and human review pass, merging into `cloud` triggers automatic merge-back to public and private `master` and dispatches the Cloud hotfix workflow. The workflow selects the revision and deploys it. The manual trigger is available for recovery.

See the [public Cloud hotfix release flow](https://github.com/Budibase/budibase-deploys/blob/master/docs/RELEASE_FLOW.md#3-public-cloud-hotfix).

## Browser use

- If you're browsing the Budibase product in a browser, you can find
  comprehensive documentation at https://docs.budibase.com
- The local URL for the development server is http://localhost:10000. Before
  running `yarn dev`, check to see if the development server is already running.
- The default login for local development is email "local@budibase.com" and
  password "cheekychuckles".
- The product is split up by app, so to find things like data sources and
  automations you must first make sure to select an app.

## LiteLLM

- The LiteLLM API is available when in local development at localhost:4000
- The auth token is `budibase`

## Misc

- When creating or switching branches, make sure the branch is up to date with
  the remote on GitHub. Don't work on old code.

## Cursor Cloud specific instructions

### Services overview

| Service                  | Port  | Notes                                                          |
| ------------------------ | ----- | -------------------------------------------------------------- |
| Nginx proxy (main entry) | 10000 | Routes to builder, server, worker, CouchDB, MinIO              |
| Builder (Vite/Svelte)    | 3000  | Frontend dev server                                            |
| Server (Koa)             | 4001  | Backend API for apps                                           |
| Worker                   | 4002  | Background jobs; note `.env` sets `WORKER_PORT=4002`, not 4003 |
| CouchDB                  | 4005  | Primary database                                               |
| CouchDB SQS              | 4006  |                                                                |
| Redis                    | 6379  | Cache, sessions, queues                                        |
| MinIO                    | 4004  | S3-compatible object storage                                   |
| LiteLLM (optional)       | 4000  | AI proxy; see `## LiteLLM` section above for auth token        |

### Starting the dev environment

1. Docker must be running before `yarn dev`. The dev stack (CouchDB, Redis, MinIO, Nginx, optionally LiteLLM) is started automatically by `yarn dev` via `packages/server/scripts/dev/manage.js`.
2. `yarn dev` runs: `dev:init` (generates `.env`), `kill-all` (frees ports), `clean:build`, then starts server + worker + builder via `lerna run --stream dev`.
3. The worker listens on port **4002** (set by `WORKER_PORT` in `.env`), not 4003. Health check: `curl http://localhost:4002/health`.
4. Server health check: `curl http://localhost:4001/health`.
5. Full app is accessible at `http://localhost:10000` via the Nginx proxy.

### Running tests

- Run package-specific tests from inside the package directory: `cd packages/<pkg> && yarn test <filename>`.
- `packages/server` and `packages/backend-core` tests use `scripts/test.sh` wrappers around Jest.
- `shared-core` and `string-templates` tests run directly via `jest`.

### Docker in Cloud VM

Docker is installed and configured with `fuse-overlayfs` storage driver and `iptables-legacy` for the nested container environment. The Docker daemon must be started with `sudo dockerd` before use. Socket permissions are set via `chmod 666 /var/run/docker.sock` so `docker` commands work without `sudo`.

### Gotchas

- `lerna` is a devDependency and not globally installed. The `yarn dev` script works because `yarn` resolves local bins, but if running `lerna` directly, use `npx lerna` or `yarn lerna`.
- The `postinstall` hook runs `husky install` for git hooks. Pre-push hook requires `git-lfs`.
- Build is required before `yarn dev` for the first time: `yarn build`. Subsequent runs use nodemon for hot-reload of server/worker, but changes to shared packages (types, shared-core, backend-core) may require a rebuild.
