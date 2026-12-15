# Pending workflow files

Workflow files parked here because the Muse GitHub App cannot push to
`.github/workflows/` (GitHub returns `403 Resource not accessible by
integration` — same limitation as issue #5). A human moves them into
place; nothing in this folder runs as CI while it sits here.

## `guardrails.yml` (issue #10)

Assertion-weakening gate: runs the checker from issue #9
(`src/framework/scripts/check-assertions.cjs`) on every PR, posts the
result to the job step summary, and fails the PR if assertions were
removed or softened. Applying the `assertion-change-approved` label
turns the failure into a warning (the label toggle re-runs the
workflow, and the override stays visible in PR history).

### Manual steps to activate

1. Create the override label (once):

   ```bash
   gh label create assertion-change-approved \
     --repo josiasvfigueredo1985/agentic-playwright-demo \
     --color D93F0B \
     --description "Human-approved intentional assertion removal/weakening (overrides the guardrails check)"
   ```

   Or in the GitHub UI: Issues → Labels → New label, name
   `assertion-change-approved`.

2. Move the workflow into place and push:

   ```bash
   git pull
   mkdir -p .github/workflows
   git mv docs/pending-workflows/guardrails.yml .github/workflows/guardrails.yml
   git rm docs/pending-workflows/README.md
   git commit -m "ci: assertion guardrails job + override label (#10)"
   git push
   ```

3. Verify the acceptance criteria with a throwaway demo PR:

   - Branch off `main`, delete one `expect(...)` line from a spec under
     `tests/`, open a PR → the **Assertion guardrails** check fails
     with the checker's message in the step summary.
   - Apply the `assertion-change-approved` label to that PR → the
     check re-runs and passes with a warning.
   - Close the demo PR without merging and delete its branch.
