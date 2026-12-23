---
name: sonarqube-quality
description: "Review code quality with SonarQube for IDE, collect file-level diagnostics, and verify focused fixes. Use when the user requests SonarQube analysis, a Sonar-backed quality review, or remediation of Sonar findings."
---

# SonarQube code quality

Use SonarQube findings as evidence, not as a substitute for understanding
behavior. Review by default; change code only when the user requests fixes.
Keep the scope small and preserve the project's Clean Code, SOLID, XP,
TypeScript, and Playwright conventions.

## Scope and tools

1. Use the files, folder, or diff the user selected. For a diff, establish
   the requested base and include relevant untracked source files. If no
   scope is given, ask before scanning the whole repository.
2. Read the selected code, directly related callers/tests, and applicable
   repository guidance. Separate existing findings from new regressions.
   Do not expand the task into unrelated refactoring.
3. Discover the available SonarQube and IDE diagnostic tools before using
   them. If they are unavailable, report the blocker. A manual review is
   an alternative only when clearly labeled as not SonarQube analysis.

| Tool | Use |
| --- | --- |
| `sonarqube_analyzeFile` | Analyze one supported source file; diagnostics appear in the IDE Problems view. |
| `problems` | Retrieve diagnostics for the analyzed files using their absolute paths. |
| `sonarqube_getPotentialSecurityIssues` | Inspect security findings when requested or relevant to a reported quality issue. A hotspot requires review; it is not automatically a confirmed vulnerability. |
| `sonarqube_setUpConnectedMode` | Configure an explicitly requested Server/Cloud connection, with the user's destination and approval. |
| `sonarqube_excludeFiles` | Change exclusions only when explicitly requested and justified, never to hide findings. |

Do not analyze Jupyter notebooks with `sonarqube_analyzeFile`. Exclude
dependencies, generated output, downloaded skills, and test artifacts from
scope selection unless the user specifically requests them; do not modify
the IDE's exclusion settings to implement this selection.

Do not upload code, logs, or credentials, provision a server, install tools,
or change a quality profile as part of a review. Connected Mode is not a
prerequisite for local analysis. Explain missing tooling before requesting
installation; never record credentials in files or reports.

## Analyze and interpret

1. Analyze each selected supported source file with its absolute path.
   Confirm the tool completed; then retrieve its Problems diagnostics.
   When completion or diagnostic freshness cannot be established, mark that
   file's result unverified rather than treating an empty list as a pass.
2. Identify Sonar diagnostics by their reported source or rule information.
   Keep compiler and other linter diagnostics separate. Preserve the rule
   ID, severity, message, and location when provided; do not invent them
   when the tool exposes less information.
3. Read the surrounding code and relevant callers before accepting a
   finding. Explain the concrete failure mode or maintenance cost.
   Clearly label false positives, disputed findings, and unresolved causes.
4. Review the following only where the selected code gives evidence:
   - Reliability: explicit errors, invalid inputs, async races, cancellation,
     resource cleanup, and observable behavior.
   - Type safety: useful contracts and narrowing, without unnecessary
     assertions, `any`, or success-shaped fallbacks.
   - Maintainability: cohesive responsibilities, readable control flow,
     meaningful names, justified complexity, and genuine duplication.
   - Design: appropriate dependency injection and composition; apply
     patterns only to concrete problems, not to increase abstraction.
   - Performance: repeated work, avoidable waits, allocation, and I/O.
     Measure suspected regressions against a relevant baseline before
     claiming an improvement.

Label observations from manual reasoning separately from Sonar findings.
IDE analysis does not prove project-wide coverage, duplication metrics,
test coverage, absence of vulnerabilities, or a Server/Cloud Quality Gate
pass. Report those as unknown unless the corresponding evidence is
actually available.

## Fix and verify

When fixes are requested:

1. Prioritize demonstrated correctness defects, then maintainability
   findings with a clear benefit. Make surgical changes; do not silence
   rules with exclusions, suppression comments, unsafe casts, or weakened
   tests merely to obtain a clean report.
2. For a behavioral fix, establish a focused failing test or reproduction
   when feasible, then fix the root cause. Use the existing TypeScript
   skills for compiler/dependency work and the existing Playwright skills
   for scenario maintenance; do not duplicate those workflows.
3. Preserve QA-owned Gherkin requirements, assertions, test independence,
   guarded actions, and public contracts. Do not raise timeouts or retry
   counts to mask a regression.
4. Reanalyze changed source files and retrieve their diagnostics again.
   Run the smallest existing validation covering the change: TypeScript
   type-checking, relevant Node tests, or the selected Playwright project.
   Read the current package scripts/configuration before choosing commands.
5. Compare before/after diagnostics and behavior. If analysis, tests, or
   measurements fail or cannot run, report the actual result and remaining
   risk; never claim remediation based only on an edit.

## Report

Return a concise summary containing:

- Scope, analysis completion, and local/Connected Mode status when known.
- Findings with file/line, rule and severity when available, concrete
  impact, evidence source (Sonar or manual), and a focused recommendation.
- Changes made, if authorized, and each exact validation command/result.
- Remaining findings, disputed diagnostics, unverified files, and limits
  of the available analysis. Distinguish "no diagnostics observed" from
  "analysis verified with no reported findings."

Do not create a report file unless requested. Keep evidence local and
redact secrets from any quoted diagnostics.
