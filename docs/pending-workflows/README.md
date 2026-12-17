# Pending workflow files

Workflow files parked here because the Muse GitHub App cannot push to
`.github/workflows/` (GitHub returns `403 Resource not accessible by
integration` — same limitation as issue #5). A human moves them into
place; nothing in this folder runs as CI while it sits here.

Three files are waiting, and they can be activated in **one manual
pass** (see the combined steps at the bottom):

1. `guardrails.yml` (issue #10) — new workflow.
2. `playwright.yml` — **replaces** the existing
   `.github/workflows/playwright.yml` (Pages deploy fix + Node/actions
   update, below).
3. `external-tests.yml` — **replaces** the existing
   `.github/workflows/external-tests.yml` (Node/actions update, below).

## `guardrails.yml` (issue #10)

Assertion-weakening gate: runs the checker from issue #9
(`src/framework/scripts/check-assertions.cjs`) on every PR, posts the
result to the job step summary, and fails the PR if assertions were
removed or softened. Applying the `assertion-change-approved` label
turns the failure into a warning (the label toggle re-runs the
workflow, and the override stays visible in PR history).

## Node 24 / actions update (all three files)

Clears the "Node.js 20 is deprecated" warnings on every run:

- `actions/checkout` v4 → v7, `actions/setup-node` v4 → v7,
  `actions/upload-artifact` v4 → v7, `actions/download-artifact`
  v4 → v8 (all Node 24 runtime)
- Pages actions: `actions/configure-pages` v5 → v6,
  `actions/upload-pages-artifact` v3 → v5, `actions/deploy-pages`
  v4 → v5 (Node 24 runtime; the deploy job also gains
  `actions: read`, which deploy-pages v5 uses to look up the artifact)
- `node-version: 22` → `24` in every setup-node step
  (`engines: >=22` in package.json is a floor and stays as is;
  `.nvmrc` and the shop Dockerfile move to 24 in the same PR)

`external-tests.yml` also drops the stale Sauce Demo comment (Sauce
was removed in PR #26; the external target is Automation Test Store).

## `playwright.yml` (Pages deploy fix)

Same as the current `.github/workflows/playwright.yml` plus the
Node/actions update above and one line in the `deploy-report` job:

```diff
-    if: ${{ always() && needs.merge-reports.result == 'success' && github.event_name != 'pull_request' }}
+    if: ${{ always() && needs.merge-reports.result == 'success' && github.ref == 'refs/heads/main' }}
```

Why: the old condition let **every non-PR push** deploy to GitHub
Pages, so each feature-branch push tried to publish the report too.
Simultaneous runs collided on the Pages deployment, and the
"Publish report to GitHub Pages" job failed even though both test
shards and Merge reports passed — making green PRs look unstable and
sending "Run failed" emails. Deploying only from `main` fixes that;
manual `workflow_dispatch` runs on `main` still deploy, branch
dispatches run tests without publishing.

## Manual steps to activate all three (one pass)

1. Create the override label (once):

   ```bash
   gh label create assertion-change-approved \
     --repo josiasvfigueredo1985/agentic-playwright-demo \
     --color D93F0B \
     --description "Human-approved intentional assertion removal/weakening (overrides the guardrails check)"
   ```

   Or in the GitHub UI: Issues → Labels → New label, name
   `assertion-change-approved`.

2. Move all three workflows into place and push:

   ```bash
   git pull
   mkdir -p .github/workflows
   git mv docs/pending-workflows/guardrails.yml .github/workflows/guardrails.yml
   git mv -f docs/pending-workflows/playwright.yml .github/workflows/playwright.yml
   git mv -f docs/pending-workflows/external-tests.yml .github/workflows/external-tests.yml
   git rm docs/pending-workflows/README.md
   git commit -m "ci: assertion guardrails job + Pages deploy only from main + Node 24 actions"
   git push
   ```

   Note `git mv -f` for `playwright.yml` and `external-tests.yml`:
   they replace existing workflow files rather than adding new ones.
   After this, `docs/pending-workflows/` is gone.

3. Verify the guardrails acceptance criteria with a throwaway demo PR:

   - Branch off `main`, delete one `expect(...)` line from a spec under
     `tests/`, open a PR → the **Assertion guardrails** check fails
     with the checker's message in the step summary.
   - Apply the `assertion-change-approved` label to that PR → the
     check re-runs and passes with a warning.
   - Close the demo PR without merging and delete its branch.

4. Verify the Pages fix and the Node update: the push to `main` in
   step 2 should publish the report successfully with no Node 20
   deprecation warnings, and the next feature-branch push should show
   **Publish report to GitHub Pages** as skipped (not failed). The
   next External run (nightly or manual dispatch) should also be
   warning-free.
