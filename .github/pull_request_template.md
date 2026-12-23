<!--
  Delete sections that do not apply, but do not delete the
  "Agent-generated change" section from an agent-generated PR.
  Replace every placeholder; "none" is a valid answer where noted.
-->

## Summary

<!-- What changed, and why? Link the issue or scenario this PR serves. -->

## Verification

<!-- Commands run and their results (for example: npm test, npm run test:local-app,
     typecheck, launcher tests). Note anything not run and why. -->

- [ ] Local verification passed (commands/results above)
- [ ] CI is green, or failures are explained above

## Agent-generated change

<!-- Required for PRs produced by the agentic launcher / an AI agent.
     For human-authored PRs, write "Not agent-generated" and delete the rest
     of this section. -->

- **Agent / tool:** <!-- e.g. Copilot via agentic-pw launcher, branch name -->
- **Scenarios synced:** <!-- Scenario IDs (e.g. SH-01..SH-04) and the
  `.feature` files they were synced from; write "none" if no scenario changed. -->

### Assertions

<!--
  Account for every assertion touched. Weakening or removing an assertion to
  make a test pass is not allowed without explicit human approval — if the
  application behavior changed, say so and link the evidence.
-->

- **Added:** <!-- list, or "none" -->
- **Changed:** <!-- list with before → after and justification, or "none" -->
- **Removed:** <!-- list with justification and approver, or "none" -->
- **Diff-check output:** <!-- Link to the assertion-weakening diff-check
  result (Phase 1 issues 1.9/1.10). Until that check exists in CI, write
  "not available yet" and confirm the manual assertion review below. -->

### Maintenance report summary

<!--
  Summarize the per-run maintenance report (written under the git-ignored
  `.playwright-results/maintenance/`): root-cause diagnosis, what was fixed,
  and the evidence (traces/screenshots) reviewed. Do not paste sensitive
  artifact contents; link or reference them instead. Write "not applicable"
  for new-scenario generation with no maintenance run.
-->

### Human reviewer checklist

- [ ] Scenarios synced above match the `.feature` files in this diff
- [ ] Every added/changed/removed assertion is accounted for above
- [ ] No assertion was weakened or removed to hide an application error
- [ ] Diff-check output reviewed (or manual assertion review done until 1.9/1.10 lands)
- [ ] Maintenance report summary matches the evidence; no sensitive artifacts committed
- [ ] Only expected paths changed (tests, page objects, features, config)
- [ ] Verification results above are real and reproducible from a clean checkout
