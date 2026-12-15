# Assertion-weakening diff checker

The core guardrail of this repo: an agent/healer must not silently weaken
or delete assertions to make tests pass. `check-assertions.cjs` enforces
that mechanically on a git diff — no AST, no network, no dependencies.

## Run it

```bash
# Check the current branch against main (merge-base diff, like a PR)
npm run check:assertions

# Explicit refs
node src/framework/scripts/check-assertions.cjs --base origin/main --head HEAD
node src/framework/scripts/check-assertions.cjs origin/main HEAD

# Check a saved diff (scenario sync is read from the working tree)
git diff origin/main...HEAD > /tmp/change.diff
node src/framework/scripts/check-assertions.cjs --diff-file /tmp/change.diff

# Unit tests (fixture diffs: weakening fails, strengthening passes,
# skip addition fails, plus false-positive guards)
npm run test:assertions
```

Exit codes: `0` pass, `1` violations, `2` usage/git error.
`--json` gives machine-readable output; `--help` lists every option.

## What fails

In `tests/**` and `src/business/pages/**`:

- **Removed assertion** — an `expect(` line disappears without a
  same-matcher replacement in the same file. Identical lines moved to
  another scanned file (spec → page object) cancel out; same-matcher
  edits (locator or expected value changed) are reported as *modified*
  warnings for the reviewer instead of failing. Deleting one assertion
  while adding an unrelated one still fails — additions do not mask
  removals.
- **Softened assertion** — `.not.` added to an existing assertion,
  `expect.soft` replacing a hard assertion, an exact string replaced by
  a regex or `expect.anything()`/`expect.any(...)`/
  `expect.stringContaining(...)`, or a matcher downgrade
  (`toHaveText` → `toContainText`, `toBe` → `toBeTruthy`, …).
- **Skip added** — `test.skip` / `test.fixme` / `test.fail`
  (including `it.`/`describe.` forms).
- **Timeout inflated** — an added `timeout: <ms>` above the threshold
  (default 10s, `--timeout-threshold-ms` to change). Waiting longer is
  not a fix for a failing assertion.
- **Scenario removed** — a `[XX-NN]` ID disappears from a feature file
  or test title without being re-added.
- **Scenario drift** — every `[XX-NN]` in `src/business/features/**`
  must have a matching test title under `tests/**`, and vice versa.
  Commented-out Gherkin (`# Scenario: [ATS-04] …`) is ignored.

Pure additions pass with a summary — including a brand-new negative
assertion such as `expect(page).not.toHaveURL(...)` for a locked-out
login. `.not.` only fails when it softens an assertion that already
existed.

## CI gate and intentional removals

The `guardrails` workflow (`.github/workflows/guardrails.yml`, issue
#10) runs this checker on every PR against the base branch, after
running the checker's own unit tests, and posts the result to the job
step summary. Violations fail the PR.

Retiring a scenario or refactoring an assertion into a helper outside
the scanned paths will fail this check **on purpose**. That is the
point: a human overrides explicitly by applying the
**`assertion-change-approved`** label — the label toggle re-runs the
workflow, the failure becomes a warning, and the override stays
visible in the PR history — and accounts for the change in the PR
template's assertions section, instead of the removal slipping
through unnoticed. Only violations (exit `1`) can be overridden; a
checker/git error (exit `2`) always fails, so the label can never mask
a broken gate.

## Known limits (v1, mechanical by design)

- Line-based, not AST-based: a multi-line assertion whose `expect(` line
  is reformatted pairs by matcher; exotic reformatting may need the
  human override.
- A same-matcher edit that quietly loosens the expected value
  (`toHaveText("Products")` → `toHaveText(title)`) is a *modified*
  warning, not a failure — the reviewer reads it in the summary.
- Assertions moved into unscanned paths (fixtures, helpers) count as
  removals and need the override.
