# Workflow: from Gherkin scenario to reviewed test

This document explains how a test is created or updated in this repository,
who does what at each step, and where the guardrails sit. It is written for
someone used to asking an AI assistant in a chat and pasting the result into
the codebase. Here the flow is different on purpose: the scenario is the
source of truth, the agent works on an isolated branch under versioned
instructions (skills), an independent verification re-runs the tests, and a
human reviews and merges. Nothing reaches `main` without a pull request.

## Who does what

| Actor | Responsibility |
| --- | --- |
| **QA** | Decides what to test and what to validate. Writes and owns the Gherkin scenarios and their expected behavior. Reviews the PR and merges. Signs exceptions with the label (see below). |
| **Launcher** (`npm run agentic-pw`) | Coordinates the run. Refuses a dirty working tree or a detached HEAD, creates an isolated `agent/*` branch (never runs the agent on `main`), invokes the agent, independently re-runs the tests, and commits only allowed paths. Opening the PR is opt-in (`--pr`); otherwise it prints the command for the QA. |
| **Agent** (GitHub Copilot CLI or Claude Code CLI) | Explores the real application to resolve implementation details (locators, selectable items, observable outcomes), implements or updates the Playwright tests and page/component objects, and runs them. It does not author test intent and does not change scenarios. Select Claude Code with `--agent claude`; Copilot remains the default. |
| **Skills** (`.github/skills/`) | The versioned instructions the agent reads from the repository: `spec-driven-playwright` defines the synchronization and maintenance rules and the code standards (atomic page-object methods, assertions visible in the spec, semantic locators, no `.locator()` CSS/XPath); `playwright-cli` provides the browser exploration commands. Claude Code is prompted to read these canonical instructions directly. |
| **Checker** (Guardrails workflow) | A deterministic script (`src/framework/scripts/check-assertions.cjs`) that runs in CI on every PR and fails it when assertions are removed or weakened, skips are added, timeouts are inflated, or scenario↔test sync breaks. It is code, not a skill: it runs the same way whether or not the agent cooperates. See [assertion-checker.md](./assertion-checker.md). |
| **Label** (`assertion-change-approved`) | The QA's signed exception. Applying it turns a checker violation into a visible warning so an intentional assertion change can merge. It never overrides a broken checker or a failing test. |

The QA is fully responsible for what to test and what to validate. The agent
implements the scenario's intent, not the behavior it happened to find: if a
scenario says "searching for X finds product X" and the product is not there,
the agent must not substitute another product or assert the empty state to
make the test pass. The test fails, the failure is reported with evidence,
and the decision belongs to the QA.

## Creating a new test

1. **Test manually first.** Explore the application yourself and confirm the
   behavior you want to lock in, including the exact expected values.
2. **Write the scenario.** Add it to the SUT's feature file
   (`src/business/features/<sut>/<sut>.feature`) with a unique bracketed ID,
   for example `[SH-06]`. The scenario states preconditions, actions, and
   expected outcomes; it does not prescribe locators.
3. **Commit or stash your work.** The launcher refuses a dirty working tree
   so your changes never mix with the agent's. (`--allow-dirty` exists, but
   pre-existing changes are then excluded from the agent commit; prefer a
   clean tree.)
4. **Run the launcher.**

   ```bash
   npm run agentic-pw -- --sut automation-test-store-local
   # Or use Claude Code:
   npm run agentic-pw -- --agent claude --sut automation-test-store-local
   ```

   Omit `--sut` to synchronize every SUT. The launcher creates an
   `agent/<sut>-<date>-<shortid>` branch, starts the agent under the skill,
   and the agent explores the app, creates or updates page objects and the
   spec, and runs the tests.

   Claude Code runs in print mode with `dontAsk`; the launcher allows only
   file read/edit tools, `npm test`, and `playwright-cli` commands. Commands
   outside that allowlist are denied rather than prompting. This is not a
   sandbox: branch isolation does not restrict what an allowed command can
   access, so run the launcher only on trusted code.
5. **Independent verification.** After the agent reports success, the
   launcher re-runs the tests itself. Only if they pass does it commit, and
   only files under `tests/`, `src/business/pages/`, `src/business/features/`,
   or `playwright.config.ts`. Anything outside those paths blocks the commit
   and stays on the branch for inspection.
6. **Open the PR.** The launcher prints the `git push` + `gh pr create`
   command; pass `--pr` if you want it to run them. Fill in the PR template,
   especially the agent-change and assertion accounting sections.
7. **Review and merge manually.** CI runs the shop gate and the Guardrails
   checker. Merge is always a human decision; there is no auto-merge.

Two ways a scenario can arrive:

- **Same QA, same branch:** you write the scenario and run the agent; the
  scenario and its test land in the same PR, sync is closed, no label needed.
- **Manual QA first:** a scenario is merged to `main` without a test (signed
  with the label, because sync is intentionally open), and an automation QA
  later runs the launcher to generate the test and close the sync.

## Updating an existing test (maintenance and the healer)

When a scenario's steps or data change, edit the feature file and run the
launcher again; the agent compares every scenario with its test and updates
only what diverged, preserving unrelated tests.

When a test fails, the maintenance flow — the "healer" — is diagnosis with
evidence, not silent auto-repair:

1. The agent investigates with screenshot, trace, console, and network
   evidence, and classifies the cause: test defect, application defect,
   environment failure, or unknown.
2. If the defect is in the test (for example, a changed locator for the same
   control), it fixes the test, keeping every assertion and expected outcome,
   and the fix arrives as a reviewed PR with the root cause declared.
3. If the defect is in the application or environment, the failure is
   preserved and reported. The agent never weakens assertions, adds skips,
   or edits the scenario to match broken behavior.
4. A maintenance report is written under `.playwright-results/maintenance/`
   with per-scenario outcomes and evidence paths.

If a test finds a real application bug, the test keeps failing — that is the
test doing its job. Only after the QA confirms the bug and links an issue or
decision may the test be marked `test.fixme(...)` with a comment pointing to
that decision. The checker blocks added `fixme`, so that PR needs the label:
the exception is registered and signed, not hidden. When the bug is fixed,
the `fixme` is removed and the test runs again.

## Pull request, review, and merge

- Every change arrives by PR; `main` is protected and direct pushes are
  blocked.
- The PR template requires: summary, verification commands and results, the
  agent-change section (agent/tool, scenarios synced), assertion accounting
  (added / changed / removed), and a human reviewer checklist.
- CI on the PR: the Playwright workflow runs the local shop project in two
  shards (plus launcher and shop-fixture unit tests); the Guardrails workflow
  runs the checker against the base branch. The live Automation Test Store
  project runs nightly and on manual dispatch, not as a PR gate.
- Review checks what the checker cannot: whether the new test actually
  proves the scenario's intent, whether expected values are the business
  rule (not just what the app currently shows), and whether page objects
  follow the standards. The checker guards tests already on `main`; a new
  test's fidelity to its scenario rests on this review.
- Merge is manual, after review. Closing a PR without merging is a normal
  outcome for experiments and demos.

## The label: when it applies and when it does not

Apply `assertion-change-approved` when the PR **intentionally** checks less
or breaks sync, and the QA has verified the change and accepts
responsibility for it:

- an assertion is removed or weakened on purpose (for example, retiring a
  scenario, or moving an assertion into a helper outside the scanned paths);
- a `test.skip` / `test.fixme` / `test.fail` is added for a confirmed bug,
  with the issue or decision linked;
- a timeout above the threshold is added deliberately;
- a scenario is merged without its test yet, or a scenario/test ID is
  removed.

Do **not** apply it when:

- the agent weakened an assertion to make a failing test pass — that is
  exactly what the checker exists to block; fix the test or report the bug;
- the change is normal healing: fixing a locator or flow while keeping the
  assertions passes the checker without any label;
- the expected value changed because the business rule changed: updating the
  expected result is the QA updating the test, and same-matcher edits are
  reported as warnings for the reviewer, not violations;
- the checker itself errored (exit code 2) or tests are failing: the label
  never overrides a broken gate or a real failure.

Applying the label re-runs the Guardrails workflow; the violation becomes a
warning and stays visible in the PR history and step summary. The label is a
signature, not a rubber stamp: whoever applies it is stating "I verified
this change and I accept its effects."

One known limit, by design: the checker compares the PR's net diff against
`main`, not intermediate commits. An assertion created and removed inside
the same PR never existed as far as the checker is concerned. It guards the
tests already on `main`; new tests are guarded by QA review.

## Step-by-step example

A QA wants to lock in the checkout totals of the local shop.

1. Manual test: add the Fleece Jacket ($49.99) and the Onesie ($7.99), go to
   checkout, and read the overview: item total $57.98, tax $4.64, total
   $62.62.
2. Scenario added to `src/business/features/automation-test-store-local/automation-test-store-local.feature` as
   `[SH-05] Checkout overview shows item total, tax and total`, with the
   three values as expected outcomes.
3. `npm run agentic-pw -- --sut automation-test-store-local` on a clean tree. The launcher creates
   `agent/automation-test-store-local-<date>-<shortid>`, the agent explores the shop, reuses the
   existing page objects, adds the test with the three assertions visible in
   the spec, and runs the suite.
4. The launcher re-runs the tests independently, commits the allowed files
   with a structured message (scenario IDs, files, verification), and prints
   the PR command.
5. PR opened from the template; shop gate green; Guardrails green — sync is
   closed because scenario and test arrived together, so no label.
6. QA reviews the diff against the scenario, confirms the values are the
   intended rule, and merges manually.

If, in step 3, the shop had shown a wrong total, the generated test would
fail against the scenario's expected values. The agent would report the
mismatch with evidence instead of "fixing" the expected total to whatever
the app displayed, and the QA would decide whether it is a bug to file or a
scenario to correct.

## Glossary

- **SUT** — system under test; here, one application target (`automation-test-store-local`,
  `automation-test-store-live`), each with its feature directory, page objects,
  test directory, and Playwright project.
- **Skill** — versioned instructions in `.github/skills/` that the agent
  reads from the repository when it works. Standards, not a one-off prompt.
- **Launcher** — the deterministic script (`src/framework/scripts/agentic-pw.cjs`)
  that isolates the agent on a branch, verifies independently, and commits
  only allowed paths. It is not the agent.
- **Checker** — the deterministic diff checker in CI that blocks assertion
  weakening and scenario drift. It is not a skill; it does not depend on the
  agent's cooperation.
- **Healer** — the maintenance flow: diagnose with evidence, fix the test
  only when the defect is in the test, preserve and report application or
  environment failures. Not silent auto-healing.
- **Guardrails** — the layered restrictions around the agent: launcher at
  entry (clean tree, isolated branch), skill during generation (intent is
  never substituted), checker in the PR (assertions cannot quietly shrink),
  label as the signed exception.
- **Opt-in** — only happens when explicitly requested, for example `--pr`
  for PR creation or the live-site project outside the default gate.
- **Fail fast** — surface the real failure immediately instead of masking
  it: local retries are 0, and unexpected backend/UI errors break the test
  with evidence.
- **Flake** — a test that passes and fails without a code change. A CI pass
  on retry is a flake signal to triage, not a pass to ignore.
- **Sync** — every scenario ID in the feature files has a matching test
  title, and vice versa. The checker enforces it on every PR.
