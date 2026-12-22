#!/usr/bin/env node
'use strict';

/**
 * Assertion-weakening diff checker (Phase 1, issue #9).
 *
 * The core guardrail: an agent/healer must not silently weaken or delete
 * assertions to make tests pass. This is deliberately mechanical (no AST):
 * it reads a unified git diff and flags, in `tests/**` and
 * `src/business/pages/**`:
 *
 *   - removed `expect(` assertions that are not replaced in the same file
 *     by an assertion with the same matcher (identical lines moved to
 *     another scanned file cancel out; same-matcher edits are reported as
 *     "modified" warnings for the reviewer, not failures);
 *   - obvious softenings of an existing assertion: `.not.` added,
 *     `expect.soft` replacing a hard assertion, an exact string replaced
 *     by a regex / `expect.anything()` / `expect.any(...)` /
 *     `expect.stringContaining(...)`, or a matcher downgrade such as
 *     `toHaveText` -> `toContainText`. The inverse strengthening
 *     (`toContainText` -> `toHaveText` on the same subject, regex ->
 *     exact string, `expect.soft` -> hard) is recognized and passes
 *     with a warning for the reviewer;
 *   - added `test.skip` / `test.fixme` / `test.fail` (and `it.` /
 *     `describe.` equivalents);
 *   - added raw `.click()` / `.check()` / `.setChecked()` / `.fill()` /
 *     `.press()` calls in scanned paths: actions go through the guarded
 *     base-component methods (`this.click(locator)`, or `actions.click`
 *     outside a component) so the network/UI guards and the pre-action
 *     DOM wait always run (actions wait, expectations assert);
 *   - added `timeout: <ms>` options beyond a threshold (default 10s);
 *   - removed scenario IDs (`[XX-NN]`) from feature files or test titles;
 *   - scenario-ID drift in the checked tree: every `[XX-NN]` in
 *     `src/business/features/**` must have a matching test title under
 *     `tests/**`, and vice versa (commented-out Gherkin scenarios are
 *     ignored, so a parked `# Scenario: [ATS-04]` does not fail).
 *
 * Pure additions pass with a summary — including a brand-new negative
 * assertion (`expect(page).not.toHaveURL(...)`); `.not.` only fails when
 * it softens an assertion that already existed in the diff. Legitimate
 * removals (retiring a scenario, refactoring an assertion into a helper
 * outside the scanned paths) fail on purpose: a human overrides them
 * explicitly (see the CI override label in issue #10) instead of the
 * change slipping through silently.
 *
 * Usage:
 *   node src/framework/scripts/check-assertions.cjs [--base <ref>] [--head <ref>]
 *   node src/framework/scripts/check-assertions.cjs <base> <head>
 *   node src/framework/scripts/check-assertions.cjs --diff-file <path|-> [--root <dir>]
 *
 * Options:
 *   --base <ref>               Base ref (default: origin/main).
 *   --head <ref>               Head ref (default: HEAD). The diff is
 *                              merge-base(base, head)..head (three-dot),
 *                              so changes that landed on the base branch
 *                              after branching are not reported as
 *                              removals. Use --exact-range for base..head.
 *   --exact-range              Diff base..head exactly as given.
 *   --diff-file <path|->       Read a unified diff from a file or stdin
 *                              instead of running git. Scenario sync is
 *                              then checked against --root on disk.
 *   --root <dir>               Repository root (default: cwd).
 *   --timeout-threshold-ms <n> Flag added `timeout:` values above this
 *                              (default: 10000).
 *   --no-scenario-sync         Skip the feature/test scenario-ID check.
 *   --json                     Machine-readable output.
 *   --help                     This text.
 *
 * Exit codes: 0 = pass, 1 = violations found, 2 = usage/git error.
 * No network, no dependencies; runs in well under a second on this repo.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const SCANNED_PREFIXES = ['tests/', 'src/business/pages/'];
const FEATURE_PREFIX = 'src/business/features/';
const DEFAULT_TIMEOUT_THRESHOLD_MS = 10_000;
const SCENARIO_ID = /\[([A-Z][A-Z0-9]*-\d+)\]/g;
const EXPECT_CALL = /\bexpect(?:\.(?:soft|poll))?\s*\(/;
const SKIP_CALL =
  /\b(?:test|it|describe)(?:\.\w+)*\.(?:skip|fixme|fail)\s*\(/;
const TIMEOUT_OPTION = /\btimeout\s*:\s*(\d[\d_]*)/g;
const GUARDED_ACTIONS = ['click', 'check', 'setChecked', 'fill', 'press'];
const RAW_ACTION = new RegExp(`\\.(${GUARDED_ACTIONS.join('|')})\\s*\\(`, 'g');
const GUARDED_ACTION = new RegExp(
  `\\b(?:this|actions)\\.(${GUARDED_ACTIONS.join('|')})\\s*\\(`,
  'g',
);
// Matcher downgrades: weaker matcher -> stronger matchers it may replace.
const MATCHER_DOWNGRADES = {
  toContainText: ['toHaveText'],
  toBeTruthy: ['toBe', 'toEqual', 'toStrictEqual'],
  toBeDefined: ['toBe', 'toEqual', 'toStrictEqual'],
  toBeFalsy: ['toBe', 'toEqual', 'toStrictEqual'],
  toMatchObject: ['toEqual', 'toStrictEqual'],
  toContain: ['toEqual', 'toStrictEqual'],
};
// Inverse of the table above: weaker matcher -> stronger matchers that may
// replace it as a strengthening. Derived, so the two directions can never
// drift apart.
const MATCHER_STRENGTHENINGS = Object.fromEntries(
  Object.entries(MATCHER_DOWNGRADES).map(([weaker, stronger]) => [
    weaker,
    [...stronger],
  ]),
);

function isScannedPath(file) {
  return SCANNED_PREFIXES.some((prefix) => file.startsWith(prefix));
}

function isCommentLine(content) {
  const trimmed = content.trim();
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('#')
  );
}

function normalize(content) {
  return content.trim().replace(/\s+/g, ' ');
}

/** Parse a unified diff into per-file added/removed lines. */
function parseDiff(diffText) {
  const files = [];
  let current = null;
  let oldPath = null;

  const stripPrefix = (raw) => {
    const value = raw.trim().replace(/^"|"$/g, '');
    if (value === '/dev/null') return null;
    return value.replace(/^[ab]\//, '');
  };

  for (const line of diffText.split('\n')) {
    if (line.startsWith('diff --git ')) {
      current = { file: null, added: [], removed: [] };
      files.push(current);
      oldPath = null;
      continue;
    }
    if (!current) continue;
    if (line.startsWith('--- ')) {
      oldPath = stripPrefix(line.slice(4));
      continue;
    }
    if (line.startsWith('+++ ')) {
      current.file = stripPrefix(line.slice(4)) || oldPath;
      continue;
    }
    if (line.startsWith('rename to ')) {
      current.file = line.slice('rename to '.length).trim();
      continue;
    }
    if (line.startsWith('rename from ')) {
      oldPath = line.slice('rename from '.length).trim();
      if (!current.file) current.file = oldPath;
      continue;
    }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      current.added.push(line.slice(1));
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      current.removed.push(line.slice(1));
    }
  }
  return files.filter((entry) => entry.file);
}

function matcherOf(content) {
  const match = content.match(/\.(to[A-Z]\w*)\s*\(/);
  return match ? match[1] : null;
}

function subjectOf(content) {
  // Everything up to the matcher (or `.not.` before it), normalized:
  // `await expect(inventory.cartBadge)` for both `.toContainText(...)`
  // and `.not.toHaveText(...)`. Strengthening recognition requires the
  // same subject, so deleting one assertion and adding a stronger but
  // unrelated one cannot mask the removal.
  const match = content.match(/^(.*?)(?:\.not)?\.(?:to[A-Z]\w*)\s*\(/);
  return match ? normalize(match[1]).replace(/\bexpect\.(?:soft|poll)\b/, 'expect') : null;
}

function argumentOf(content) {
  const match = content.match(/\.(?:to[A-Z]\w*)\s*\((.*)$/);
  return match ? normalize(match[1]).replace(/\bexpect\.(?:soft|poll)\b/, 'expect') : null;
}

function describeExpect(content) {
  return {
    subject: subjectOf(content),
    argument: argumentOf(content),
    content,
    normalized: normalize(content),
    matcher: matcherOf(content),
    negated: /\.not\s*\./.test(content),
    soft: /\bexpect\.soft\s*\(/.test(content),
    anything:
      /\bexpect\.(?:anything|any|stringContaining|arrayContaining|objectContaining)\s*\(/.test(
        content,
      ),
    regexArg: /\.(?:to\w+)\s*\(\s*\//.test(content),
    exactString: /\.(?:to\w+)\s*\(\s*['"`]/.test(content),
  };
}

function expectLines(lines) {
  return lines
    .filter((line) => !isCommentLine(line) && EXPECT_CALL.test(line))
    .map(describeExpect);
}

/** Remove one occurrence of each identical normalized line from both lists. */
function cancelIdentical(removed, added) {
  const addedByKey = new Map();
  added.forEach((entry, index) => {
    const bucket = addedByKey.get(entry.normalized) || [];
    bucket.push(index);
    addedByKey.set(entry.normalized, bucket);
  });
  const consumedAdded = new Set();
  const remainingRemoved = [];
  for (const entry of removed) {
    const bucket = addedByKey.get(entry.normalized);
    if (bucket && bucket.length > 0) {
      consumedAdded.add(bucket.shift());
    } else {
      remainingRemoved.push(entry);
    }
  }
  return {
    removed: remainingRemoved,
    added: added.filter((_, index) => !consumedAdded.has(index)),
  };
}

function softeningReason(removed, added) {
  if (added.negated && !removed.negated) return '`.not.` added';
  if (added.soft && !removed.soft) return '`expect.soft` replaces a hard assertion';
  if (added.anything && removed.exactString) {
    return 'exact value replaced by `expect.anything()`/`expect.any(...)`-style matcher';
  }
  if (added.regexArg && removed.exactString && !removed.regexArg) {
    return 'exact string replaced by a regex';
  }
  return null;
}

/** Why `added` is a strengthening of `removed`, or null. Same subject only. */
function strengtheningReason(removed, added) {
  if (!removed.subject || added.subject !== removed.subject) return null;
  // A strengthening must not smuggle in a softening on another axis.
  if (added.negated && !removed.negated) return null;
  if (added.soft && !removed.soft) return null;
  if (added.anything && !removed.anything) return null;
  if (added.regexArg && !removed.regexArg) return null;
  if (
    (MATCHER_STRENGTHENINGS[removed.matcher] || []).includes(added.matcher)
  ) {
    // Matchers that take an expected value keep it: toContainText("2") ->
    // toHaveText("2") strengthens; changing the value too is a business
    // change the reviewer signs via the label path, not this shortcut.
    // toBeTruthy/toBeDefined/toBeFalsy take no value, so gaining one is
    // the strengthening itself.
    const valueless = ['toBeTruthy', 'toBeDefined', 'toBeFalsy'];
    if (!valueless.includes(removed.matcher) && added.argument !== removed.argument) {
      return null;
    }
    return `matcher strengthened ${removed.matcher} -> ${added.matcher}`;
  }
  if (added.matcher !== removed.matcher) return null;
  if (removed.soft && !added.soft) return '`expect.soft` replaced by a hard assertion';
  if (removed.anything && added.exactString && !added.anything) {
    return '`expect.anything()`/`expect.any(...)`-style matcher replaced by an exact value';
  }
  if (removed.regexArg && added.exactString && !added.regexArg) {
    return 'regex replaced by an exact string';
  }
  return null;
}

/**
 * Analyze a unified diff. Returns { ok, violations, warnings, summary }.
 * Violation/warning entries: { type, file, line, message }.
 */
function analyzeDiff(diffText, options = {}) {
  const timeoutThresholdMs =
    options.timeoutThresholdMs ?? DEFAULT_TIMEOUT_THRESHOLD_MS;
  const violations = [];
  const warnings = [];
  const summary = {
    assertionsAdded: 0,
    assertionsRemoved: 0,
    assertionsModified: 0,
    assertionsStrengthened: 0,
    skipsAdded: 0,
    rawClicksAdded: 0,
    rawActionsAdded: 0,
    scenarioIdsRemoved: [],
  };

  const parsed = parseDiff(diffText);
  const scanned = parsed.filter((entry) => isScannedPath(entry.file));

  // --- Assertion accounting -------------------------------------------------
  // Identical assertion lines cancel globally first, so moving an
  // assertion between scanned files (spec -> page object) is not a removal.
  const allRemoved = scanned.flatMap((entry) =>
    expectLines(entry.removed).map((expect) => ({ ...expect, file: entry.file })),
  );
  const allAdded = scanned.flatMap((entry) =>
    expectLines(entry.added).map((expect) => ({ ...expect, file: entry.file })),
  );
  const { removed: removedExpects, added: addedExpects } = cancelIdentical(
    allRemoved,
    allAdded,
  );

  const addedPool = [...addedExpects];
  const takeAdded = (predicate) => {
    const index = addedPool.findIndex(predicate);
    return index === -1 ? null : addedPool.splice(index, 1)[0];
  };

  for (const removed of removedExpects) {
    // A softened replacement in the same file is a specific violation,
    // not a generic removal — report it as such and consume the pair.
    const softened = takeAdded(
      (added) =>
        added.file === removed.file &&
        added.matcher === removed.matcher &&
        softeningReason(removed, added),
    );
    if (softened) {
      violations.push({
        type: 'assertion-softened',
        file: removed.file,
        line: softened.content.trim(),
        message: `assertion softened (${softeningReason(removed, softened)}): was \`${removed.content.trim()}\``,
      });
      continue;
    }
    // Strengthening replacement in the same file (toContainText ->
    // toHaveText on the same subject, regex -> exact, soft -> hard):
    // allowed, but surfaced as a warning so the reviewer sees it.
    const strengthened = takeAdded(
      (added) =>
        added.file === removed.file && strengtheningReason(removed, added),
    );
    if (strengthened) {
      summary.assertionsStrengthened += 1;
      warnings.push({
        type: 'assertion-strengthened',
        file: removed.file,
        line: strengthened.content.trim(),
        message: `assertion strengthened (${strengtheningReason(removed, strengthened)}): was \`${removed.content.trim()}\``,
      });
      continue;
    }
    // Matcher downgrade in the same file (toHaveText -> toContainText...).
    const downgraded = takeAdded(
      (added) =>
        added.file === removed.file &&
        added.matcher &&
        (MATCHER_DOWNGRADES[added.matcher] || []).includes(removed.matcher),
    );
    if (downgraded) {
      violations.push({
        type: 'assertion-softened',
        file: removed.file,
        line: downgraded.content.trim(),
        message: `matcher downgraded ${removed.matcher} -> ${downgraded.matcher}: was \`${removed.content.trim()}\``,
      });
      continue;
    }
    // Same-matcher replacement in the same file: a modification (locator
    // or expected value changed). Not a failure, but the reviewer must
    // see it — the PR template asks for this accounting.
    const modified = takeAdded(
      (added) => added.file === removed.file && added.matcher === removed.matcher,
    );
    if (modified) {
      summary.assertionsModified += 1;
      warnings.push({
        type: 'assertion-modified',
        file: removed.file,
        line: modified.content.trim(),
        message: `assertion modified: was \`${removed.content.trim()}\``,
      });
      continue;
    }
    summary.assertionsRemoved += 1;
    violations.push({
      type: 'assertion-removed',
      file: removed.file,
      line: removed.content.trim(),
      message:
        removed.matcher === 'toBeVisible'
          ? 'visibility assertion removed without a same-matcher replacement'
          : 'assertion removed without a same-matcher replacement in the same file',
    });
  }
  summary.assertionsAdded = addedPool.length;
  for (const added of addedPool) {
    if (added.anything) {
      warnings.push({
        type: 'weak-assertion-added',
        file: added.file,
        line: added.content.trim(),
        message: 'new assertion uses `expect.anything()`/`expect.any(...)`-style matcher; confirm it can actually fail',
      });
    }
  }

  // --- Skips, timeouts, scenario IDs ---------------------------------------
  const removedScenarioIds = new Map(); // id -> file
  const addedScenarioIds = new Set();

  for (const entry of parsed) {
    const inScope =
      isScannedPath(entry.file) || entry.file.startsWith(FEATURE_PREFIX);
    if (!inScope) continue;

    const removedLines = entry.removed.filter((line) => !isCommentLine(line));
    const addedLines = entry.added.filter((line) => !isCommentLine(line));

    if (isScannedPath(entry.file)) {
      const removedSkips = new Set(
        removedLines.filter((line) => SKIP_CALL.test(line)).map(normalize),
      );
      for (const line of addedLines) {
        if (SKIP_CALL.test(line) && !removedSkips.has(normalize(line))) {
          summary.skipsAdded += 1;
          violations.push({
            type: 'skip-added',
            file: entry.file,
            line: line.trim(),
            message: 'test.skip/test.fixme/test.fail added; a skipped test must be an explicit human decision',
          });
        }
        for (const match of line.replace(GUARDED_ACTION, '').matchAll(RAW_ACTION)) {
          const action = match[1];
          summary.rawActionsAdded += 1;
          if (action === 'click') summary.rawClicksAdded += 1;
          violations.push({
            type: action === 'click' ? 'raw-click' : 'raw-action',
            file: entry.file,
            line: line.trim(),
            message: `raw .${action}() added; use this.${action}(locator) from the base component (or actions.${action}) so the network/UI guards run around the action`,
          });
        }
        for (const match of line.matchAll(TIMEOUT_OPTION)) {
          const value = Number(match[1].replace(/_/g, ''));
          if (value > timeoutThresholdMs) {
            violations.push({
              type: 'timeout-inflated',
              file: entry.file,
              line: line.trim(),
              message: `timeout ${value}ms exceeds the ${timeoutThresholdMs}ms threshold; waiting longer is not a fix for a failing assertion`,
            });
          }
        }
      }
    }

    for (const line of removedLines) {
      for (const match of line.matchAll(SCENARIO_ID)) {
        if (!removedScenarioIds.has(match[1])) {
          removedScenarioIds.set(match[1], entry.file);
        }
      }
    }
    for (const line of addedLines) {
      for (const match of line.matchAll(SCENARIO_ID)) {
        addedScenarioIds.add(match[1]);
      }
    }
  }

  for (const [id, file] of removedScenarioIds) {
    if (!addedScenarioIds.has(id)) {
      summary.scenarioIdsRemoved.push(id);
      violations.push({
        type: 'scenario-removed',
        file,
        line: `[${id}]`,
        message: `scenario [${id}] removed from the diff without being re-added; retiring a scenario needs explicit human approval`,
      });
    }
  }

  return { ok: violations.length === 0, violations, warnings, summary };
}

/** Extract scenario IDs from feature-file contents (comments ignored). */
function featureScenarioIds(contents) {
  const ids = new Set();
  for (const content of contents) {
    for (const line of content.split('\n')) {
      if (line.trim().startsWith('#')) continue;
      for (const match of line.matchAll(SCENARIO_ID)) ids.add(match[1]);
    }
  }
  return ids;
}

/** Extract scenario IDs from test-title lines in spec contents. */
function testScenarioIds(contents) {
  const ids = new Set();
  for (const content of contents) {
    for (const line of content.split('\n')) {
      if (isCommentLine(line)) continue;
      if (!/\b(?:test|it)(?:\.\w+)*\s*\(/.test(line)) continue;
      for (const match of line.matchAll(SCENARIO_ID)) ids.add(match[1]);
    }
  }
  return ids;
}

/** Every feature scenario needs a test title and vice versa. */
function checkScenarioSync(featureIds, testIds) {
  const violations = [];
  for (const id of [...featureIds].sort()) {
    if (!testIds.has(id)) {
      violations.push({
        type: 'scenario-without-test',
        file: FEATURE_PREFIX,
        line: `[${id}]`,
        message: `scenario [${id}] exists in a feature file but no test title carries it`,
      });
    }
  }
  for (const id of [...testIds].sort()) {
    if (!featureIds.has(id)) {
      violations.push({
        type: 'test-without-scenario',
        file: 'tests/',
        line: `[${id}]`,
        message: `test title carries [${id}] but no feature scenario defines it`,
      });
    }
  }
  return violations;
}

function readTreeFromFs(root) {
  const collect = (dir, extensions) => {
    const contents = [];
    const walk = (current) => {
      let entries;
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (extensions.some((ext) => entry.name.endsWith(ext))) {
          contents.push(fs.readFileSync(full, 'utf8'));
        }
      }
    };
    walk(dir);
    return contents;
  };
  return {
    features: collect(path.join(root, FEATURE_PREFIX), ['.feature']),
    tests: collect(path.join(root, 'tests'), ['.ts', '.js', '.mts', '.mjs']),
  };
}

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

function readTreeFromGit(root, head) {
  const list = (prefix) =>
    git(root, ['ls-tree', '-r', '--name-only', head, '--', prefix])
      .split('\n')
      .filter(Boolean);
  const show = (file) => git(root, ['show', `${head}:${file}`]);
  return {
    features: list(FEATURE_PREFIX)
      .filter((file) => file.endsWith('.feature'))
      .map(show),
    tests: list('tests')
      .filter((file) => /\.(?:ts|js|mts|mjs)$/.test(file))
      .map(show),
  };
}

function formatReport(result) {
  const { summary, violations, warnings } = result;
  const lines = [
    result.ok
      ? 'Assertion check: PASS'
      : `Assertion check: FAIL (${violations.length} violation(s))`,
    `  assertions: +${summary.assertionsAdded} added, ` +
      `${summary.assertionsModified} modified, ` +
      `${summary.assertionsStrengthened} strengthened, ` +
      `-${summary.assertionsRemoved} removed without replacement`,
    `  skips added: ${summary.skipsAdded}; raw actions added: ${summary.rawActionsAdded}` +
      (summary.scenarioIdsRemoved.length
        ? `; scenario IDs removed: ${summary.scenarioIdsRemoved
            .map((id) => `[${id}]`)
            .join(', ')}`
        : ''),
  ];
  if (result.scenarioSync) {
    lines.push(
      `  scenario sync: ${result.scenarioSync.featureCount} feature scenario(s), ` +
        `${result.scenarioSync.testCount} test title(s)`,
    );
  }
  for (const violation of violations) {
    lines.push(`  ✗ [${violation.type}] ${violation.file}: ${violation.message}`);
    lines.push(`      ${violation.line}`);
  }
  for (const warning of warnings) {
    lines.push(`  ! [${warning.type}] ${warning.file}: ${warning.message}`);
    lines.push(`      ${warning.line}`);
  }
  if (!result.ok) {
    lines.push(
      '  If a removal is intentional, a human must override explicitly ' +
        '(see docs/assertion-checker.md); do not weaken assertions to make tests pass.',
    );
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  const options = {
    base: 'origin/main',
    head: 'HEAD',
    root: process.cwd(),
    timeoutThresholdMs: DEFAULT_TIMEOUT_THRESHOLD_MS,
    diffFile: null,
    exactRange: false,
    scenarioSync: true,
    json: false,
    help: false,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const [flag, inlineValue] = arg.split(/=(.*)/s).filter((part) => part !== '');
    const value = () => {
      if (inlineValue !== undefined) return inlineValue;
      i += 1;
      if (i >= argv.length) throw new Error(`missing value for ${flag}`);
      return argv[i];
    };
    switch (flag) {
      case '--base': options.base = value(); break;
      case '--head': options.head = value(); break;
      case '--root': options.root = value(); break;
      case '--diff-file': options.diffFile = value(); break;
      case '--timeout-threshold-ms': {
        options.timeoutThresholdMs = Number(value());
        if (!Number.isFinite(options.timeoutThresholdMs) || options.timeoutThresholdMs < 0) {
          throw new Error('--timeout-threshold-ms must be a non-negative number');
        }
        break;
      }
      case '--exact-range': options.exactRange = true; break;
      case '--no-scenario-sync': options.scenarioSync = false; break;
      case '--json': options.json = true; break;
      case '--help':
      case '-h': options.help = true; break;
      default:
        if (flag.startsWith('-')) throw new Error(`unknown option: ${flag}`);
        positional.push(arg);
    }
  }
  if (positional.length > 2) throw new Error('expected at most <base> <head>');
  if (positional[0]) options.base = positional[0];
  if (positional[1]) options.head = positional[1];
  return options;
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`check-assertions: ${error.message} (see --help)`);
    return 2;
  }
  if (options.help) {
    const header = fs
      .readFileSync(__filename, 'utf8')
      .match(/\/\*\*([\s\S]*?)\*\//)[1]
      .replace(/^ \* ?/gm, '');
    console.log(header.trim());
    return 0;
  }

  let diffText;
  let tree = null;
  try {
    if (options.diffFile) {
      diffText =
        options.diffFile === '-'
          ? fs.readFileSync(0, 'utf8')
          : fs.readFileSync(options.diffFile, 'utf8');
      if (options.scenarioSync) tree = readTreeFromFs(options.root);
    } else {
      const range = options.exactRange
        ? `${options.base}..${options.head}`
        : `${options.base}...${options.head}`;
      diffText = git(options.root, ['diff', '--no-color', '--unified=0', range]);
      if (options.scenarioSync) tree = readTreeFromGit(options.root, options.head);
    }
  } catch (error) {
    console.error(
      `check-assertions: could not obtain diff (${error.message.split('\n')[0]}). ` +
        'Pass --base/--head refs that exist, or --diff-file.',
    );
    return 2;
  }

  const result = analyzeDiff(diffText, options);
  if (tree) {
    const featureIds = featureScenarioIds(tree.features);
    const testIds = testScenarioIds(tree.tests);
    result.violations.push(...checkScenarioSync(featureIds, testIds));
    result.scenarioSync = {
      featureCount: featureIds.size,
      testCount: testIds.size,
    };
    result.ok = result.violations.length === 0;
  }

  console.log(options.json ? JSON.stringify(result, null, 2) : formatReport(result));
  return result.ok ? 0 : 1;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = {
  analyzeDiff,
  parseDiff,
  featureScenarioIds,
  testScenarioIds,
  checkScenarioSync,
  formatReport,
  parseArgs,
  DEFAULT_TIMEOUT_THRESHOLD_MS,
};
