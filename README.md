# Agentic Playwright Demo

**English** · [Português (BR)](./README.pt-BR.md)

Spec-driven agentic Playwright testing: the QA owns the Gherkin scenario
and its expected behavior, an agent explores the real application and
implements the test, and guardrails make sure the result is reviewed
before it reaches `main`. This is a personal learning and portfolio
project, shared for viewing and reference; see the [license](./LICENSE).

Not chat-and-paste: the scenario is the source of truth, the agent works
on an isolated branch under versioned instructions (skills in
`.github/skills/`), an independent verification re-runs the tests, a
checker in CI blocks assertion weakening, and a human reviews and
merges. The full flow is in [docs/workflow.md](./docs/workflow.md).

## Who does what

| Actor | Responsibility |
| --- | --- |
| **QA** | Decides what to test and what to validate. Writes the scenarios, reviews the PR, merges, signs exceptions. |
| **Launcher** (`npm run agentic-pw`) | Coordinates the run: refuses a dirty tree, creates an `agent/*` branch, invokes the agent, re-runs the tests independently, commits only allowed paths. PR creation is opt-in (`--pr`). |
| **Agent** (selected once in `agentic.config.json`; GitHub Copilot CLI by default, Claude Code supported) | Explores the app, implements or updates tests and page/component objects. Does not author intent, does not change scenarios. |
| **Skills** (`.github/skills/`) | Versioned instructions and code standards the agent reads from the repo. |
| **Checker** (Guardrails workflow) | Deterministic CI script that fails the PR when assertions are removed/weakened, skips are added, or scenario↔test sync breaks. |
| **Label** (`assertion-change-approved`) | The QA's signed exception: turns a checker violation into a visible warning for an intentional change. |

## Targets

- **Automation Test Store (local app)** (`apps/automation-test-store-local/`, default): a tiny deterministic store in
  this repo, 5 scenarios (SH-01…SH-05). `npm test` runs only this
  project; Playwright auto-starts the local fixture via `webServer`, no live
  site and no Docker needed.
- **Automation Test Store (live app)** (opt-in): proves the approach on
  an app we don't control. Runs nightly and on manual dispatch, not as
  a PR gate, so someone else's downtime is not this repo's flake.

The local fixture currently has different products and flows from the live
site; these names do not imply scenario or behavior parity.

## Quickstart

Prerequisites: Node 24 (see `.nvmrc`; `>=22` also works) and, for the
agent commands, one supported agent CLI with an active subscription:
[GitHub Copilot CLI](./docs/setup-copilot.md) (default) or
[Claude Code](./docs/setup-claude.md). Each setup guide covers install,
sign-in, and verification. Configure your agent once in
`agentic.config.json` at the repo root (`{ "agent": "copilot" }` or
`{ "agent": "claude" }`) and the everyday command stays the same;
`--agent <name>` remains as a one-off override. Precedence:
flag > config file > default (`copilot`).

```bash
npm install
npx playwright install chromium

npm test                # default gate: Automation Test Store (local app), auto-started
npm run test:local       # explicitly run the local app suite
npm run test:live       # opt-in live Automation Test Store
```

Run the local app yourself instead of letting Playwright start it — an
already-running local app is reused:

```bash
npm run store:local           # standalone, http://localhost:3000
# or: docker compose up -d --wait   (then: docker compose down)
```

If port 3000 is taken:
`AUTOMATION_TEST_STORE_LOCAL_URL=http://localhost:3001 npm test`
(Playwright starts the local app there; with Compose, keep
`AUTOMATION_TEST_STORE_LOCAL_PORT` in sync). View the HTML report with
`npx playwright show-report .playwright-results/report`.

Contributor commands:

```bash
npm run test:local-app   # local fixture unit tests
npm run test:launcher    # launcher unit tests
npm run test:assertions  # checker unit tests
npm run check:assertions # checker on this branch vs main, like a PR
```

## Create or update a test

1. Test manually first; confirm the behavior and exact expected values.
2. Write or edit the scenario in `src/business/features/<sut>/` with a
   unique ID, for example `[SH-06]`. The scenario is the source of
   truth; the agent never edits it.
3. Commit or stash your work (the launcher refuses a dirty tree).
4. Run the launcher:

   ```bash
   npm run agentic-pw -- --sut automation-test-store-local   # omit --sut for every SUT
   ```

   The agent comes from `agentic.config.json`; pass `--agent claude`
   only to override it for a single run.

   The agent explores the app, creates or updates page objects and the
   spec, and runs the tests. The launcher re-runs them independently
   and commits only allowed paths on an `agent/*` branch.
5. Open the PR (the launcher prints the command; `--pr` runs it), fill
   in the template's agent-change and assertion accounting sections,
   review, and merge manually. There is no auto-merge.

Updating works the same way: change the scenario, run the launcher,
and only what diverged is updated. When a test fails, the maintenance
flow (the healer) diagnoses with evidence and fixes the test only when
the defect is in the test; application defects are preserved and
reported, never papered over. Details:
[docs/workflow.md](./docs/workflow.md).

## Guardrails

- **Launcher at entry:** never runs the agent on `main`, refuses a
  dirty tree or detached HEAD, commits only `tests/`,
  `src/business/pages/`, `src/business/features/`, and
  `playwright.config.ts`. It runs Copilot with `--allow-all-tools`:
  branch isolation is a change-management guardrail, not a sandbox —
  run it only on trusted code in an isolated environment with minimal
  credentials.
- **Skill during generation:** intent is never substituted. A product
  the scenario expects and the app does not show is a failure to
  report, not a reason to test something else. Code standards: atomic
  page-object methods, assertions visible in the spec, semantic
  locators, no `.locator()` CSS/XPath, actions only through
  `BaseComponent` methods.
- **Checker in the PR:** the Guardrails workflow runs
  `src/framework/scripts/check-assertions.cjs` on every PR. Removed or
  weakened assertions, added skip/fixme/fail, inflated timeouts, raw
  locator actions, and broken scenario↔test sync fail the PR.
  Reference: [docs/assertion-checker.md](./docs/assertion-checker.md).
- **Label as signed exception:** `assertion-change-approved` turns a
  violation into a visible warning when the change is intentional and
  verified. It never overrides a broken checker or a failing test.

Network behavior is part of the guardrails too: actions wait,
expectations assert — before acting, pending resources of the
application (matched by the project's `baseURL`) are awaited; after
acting, the APIs the action triggered are awaited; backend/UI errors
fail fast with evidence. By default the Automation Test Store REST
endpoint is monitored and GraphQL monitoring is off
(`src/framework/utils/network-config.ts`). Details:
[docs/network-synchronization.md](./docs/network-synchronization.md).

## CI

- **Automation Test Store (local app)** workflow (push, PR, manual): local project in two
  shards, plus launcher and local-app unit tests. One retry in CI, so a
  flaky failure produces a trace; locally retries are 0 — fail fast.
  Runs on `main` publish the merged report to GitHub Pages; PR and
  branch runs do not publish.
- **Guardrails workflow** (PR): checker unit tests, then the assertion
  checker against the base branch, re-run when the label is applied
  or removed.
- **Automation Test Store (live app)** workflow (nightly 06:00 UTC, manual): the live
  Automation Test Store project.

No workflow invokes Copilot or needs a Copilot token.

The renamed workflows change CI check names and publish to new Pages paths:
`automation-test-store-local/` and `automation-test-store-live/`. Update
branch protection and bookmarks as needed; old report paths are not redirected.

## Project structure

```
src/business/features/<sut>/   Gherkin scenarios (source of truth)
src/business/pages/<sut>/      Page/component objects
src/framework/components/      BaseComponent (guarded actions)
src/framework/fixtures/        Shared Playwright fixtures
src/framework/utils/           Network, resource-wait and UI guards
src/framework/scripts/         Launcher and checker (+ unit tests)
apps/automation-test-store-local/   Local fixture (default target)
tests/automation-test-store-local/  Local tests (default project)
tests/automation-test-store-live/   Live-site tests (opt-in)
docs/                          Workflow, checker and network docs
.github/skills/                Agent skills
.github/workflows/             Local, live, reusable Playwright, Guardrails
docker-compose.yml             Local app standalone via Docker
```

## License

Proprietary, for viewing and reference only. See [LICENSE](./LICENSE)
for the full terms.
