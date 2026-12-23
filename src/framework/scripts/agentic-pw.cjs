const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..', '..');
const featuresRoot = path.join(root, 'src', 'business', 'features');
const PROTECTED_BRANCHES = new Set(['main', 'master']);
// Agent changes are confined to test code, page objects, feature-adjacent
// business code, and the Playwright project configuration the launcher prompt
// may need to split test directories. Anything else blocks the commit and is
// left on the agent branch for human inspection.
const ALLOWED_PATH_PATTERNS = [
  /^tests\//,
  /^src\/business\/pages\//,
  /^src\/business\/features\//,
  /^playwright\.config\.ts$/,
];

const USAGE = 'Usage: npm run agentic-pw -- [--agent <name>] [--sut <project-name>] [--allow-dirty] [--pr]';
// Thin agent adapters: the skills, guardrails, and completion contract are
// agent-agnostic; only how the agent CLI is invoked differs per agent.
// Each adapter declares the executable, its arguments for a prompt, and the
// first prompt line that points the agent at the spec-driven skill.
const AGENTS = {
  copilot: {
    displayName: 'Copilot',
    command: () => (process.platform === 'win32' ? 'copilot.exe' : 'copilot'),
    args: prompt => [
      '--trust-folder',
      '--allow-all-tools',
      '--allow-all-urls',
      '--no-ask-user',
      '--secret-env-vars=COPILOT_GITHUB_TOKEN,GH_TOKEN,GITHUB_TOKEN',
      '--prompt',
      prompt,
    ],
    skillInstruction: sut => (sut
      ? `Use the /spec-driven-playwright skill to synchronize only SUT "${sut}": src/business/features/${sut}/ and the matching Playwright project and tests. Do not modify or run tests for other SUTs.`
      : 'Use the /spec-driven-playwright skill to synchronize all SUTs and their matching Playwright projects.'),
  },
  claude: {
    displayName: 'Claude Code',
    command: () => (process.platform === 'win32' ? 'claude.exe' : 'claude'),
    args: (prompt, temporaryDirectory) => [
      '-p',
      prompt,
      '--permission-mode',
      'dontAsk',
      '--add-dir',
      temporaryDirectory,
      '--allowedTools',
      'Read',
      'Edit',
      'Write',
      'Glob',
      'Grep',
      'Bash(npm test:*)',
      'Bash(playwright-cli:*)',
      'Bash(npx --no-install playwright:*)',
    ],
    skillInstruction: sut => (sut
      ? `Read and follow .github/skills/spec-driven-playwright/SKILL.md and .github/skills/playwright-cli/SKILL.md to synchronize only SUT "${sut}": src/business/features/${sut}/ and the matching Playwright project and tests. Do not modify or run tests for other SUTs.`
      : 'Read and follow .github/skills/spec-driven-playwright/SKILL.md and .github/skills/playwright-cli/SKILL.md to synchronize all SUTs and their matching Playwright projects.'),
  },
};
const DEFAULT_AGENT = 'copilot';
const CONFIG_FILE = 'agentic.config.json';
// Project input, configured once: agentic.config.json at the repo root
// selects the agent so the everyday command stays the same for everyone.
// Precedence: --agent flag > config file > DEFAULT_AGENT. The flag is the
// one-off override; the file is the standing choice. A missing file means
// the default. An invalid file is a usage error before any side effect:
// no branch is created and no agent is invoked on a typo.
function loadConfig(configPath) {
  let raw;
  try {
    raw = readFileSync(configPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`Cannot read ${CONFIG_FILE}: ${error.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid ${CONFIG_FILE}: ${error.message}. Fix the JSON or delete the file to use the default agent (${DEFAULT_AGENT}).`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid ${CONFIG_FILE}: expected a JSON object like { "agent": "${DEFAULT_AGENT}" }.`);
  }
  for (const key of Object.keys(parsed)) {
    if (key !== 'agent') {
      throw new Error(`Invalid ${CONFIG_FILE}: unknown field "${key}". Supported fields: "agent".`);
    }
  }
  if (parsed.agent !== undefined && !Object.hasOwn(AGENTS, parsed.agent)) {
    throw new Error(
      `Invalid ${CONFIG_FILE}: unknown agent ${JSON.stringify(parsed.agent)}. `
      + `Supported agents: ${Object.keys(AGENTS).join(', ')}.`,
    );
  }
  return parsed;
}
function findFeatures(directory, isRoot = true) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (isRoot && error.code === 'ENOENT') return [];
    throw error;
  }
  return entries.flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return findFeatures(file, false);
    return entry.isFile() && entry.name.endsWith('.feature') ? [file] : [];
  });
}

function parseArgs(args, config = {}) {
  const parsed = { agent: config.agent ?? DEFAULT_AGENT, sut: undefined, allowDirty: false, pr: false };
  let agentSeen = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--agent') {
      const value = args[++index];
      if (!value || agentSeen || !Object.hasOwn(AGENTS, value)) {
        throw new Error(USAGE);
      }
      agentSeen = true;
      parsed.agent = value;
    } else if (arg === '--sut') {
      const value = args[++index];
      if (!value || parsed.sut || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value)) {
        throw new Error(USAGE);
      }
      parsed.sut = value;
    } else if (arg === '--allow-dirty') {
      parsed.allowDirty = true;
    } else if (arg === '--pr') {
      parsed.pr = true;
    } else {
      throw new Error(USAGE);
    }
  }
  return parsed;
}

function agentBranchName(sut, date = new Date(), shortId = randomBytes(3).toString('hex')) {
  const day = date.toISOString().slice(0, 10).replaceAll('-', '');
  return `agent/${sut || 'all'}-${day}-${shortId}`;
}

function isAllowedAgentPath(file) {
  const normalized = file.split(path.sep).join('/');
  return ALLOWED_PATH_PATTERNS.some(pattern => pattern.test(normalized));
}

// Parse `git status --porcelain=v1 -z` output into changed paths. Rename and
// copy entries carry a second NUL-separated field with the original path.
function parsePorcelain(output) {
  const fields = String(output || '').split('\0').filter(Boolean);
  const entries = [];
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index];
    const status = field.slice(0, 2);
    const file = field.slice(3);
    const entry = { status, path: file };
    if (status.includes('R') || status.includes('C')) {
      entry.originalPath = fields[++index];
    }
    entries.push(entry);
  }
  return entries;
}

function defaultGit(args, cwd) {
  return spawnSync('git', args, { cwd, encoding: 'utf8' });
}

function gitOrThrow(git, args, cwd, action) {
  const result = git(args, cwd);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || '').trim();
    throw new Error(`${action} failed${detail ? `: ${detail}` : ''}`);
  }
  return String(result.stdout || '');
}

function scenarioIdsIn(files) {
  const ids = new Set();
  for (const file of files) {
    let content;
    try {
      content = readFileSync(file, 'utf8');
    } catch {
      continue; // Deleted files contribute no IDs.
    }
    for (const match of content.matchAll(/\[([A-Z][A-Z0-9]*-\d+)\]/g)) ids.add(match[1]);
  }
  return [...ids].sort();
}

function buildCommitMessage({ agent = DEFAULT_AGENT, sut, scenarioIds, files, testCommand, branch }) {
  const subject = `test(agent): sync ${sut || 'all'} scenarios`;
  const body = [
    `Scenario IDs: ${scenarioIds.length ? scenarioIds.join(', ') : '(none found in changed files)'}`,
    'Files changed:',
    ...files.map(file => `- ${file}`),
    `Verification: ${testCommand} (passed)`,
    `Branch: ${branch}`,
    `Agent: ${agent}`,
    'Generated by agentic-pw; human review required before merge.',
  ].join('\n');
  return { subject, body };
}

function main(run = spawnSync, featureDirectory = featuresRoot, args = [], deps = {}) {
  const cwd = deps.cwd || root;
  const config = loadConfig(deps.configPath || path.join(cwd, CONFIG_FILE));
  const { agent, sut, allowDirty, pr } = parseArgs(args, config);
  const adapter = AGENTS[agent];
  const git = deps.git || defaultGit;
  const log = deps.log || console.log;

  const selectedFeatures = sut ? path.join(featureDirectory, sut) : featureDirectory;
  const features = findFeatures(selectedFeatures);
  if (!features.length) {
    console.error(`No .feature files found under ${sut ? `src/business/features/${sut}/` : 'src/business/features/'}. Add a feature file before running agentic-pw.`);
    return 1;
  }

  // Branch isolation + dirty-tree refusal, before the agent is invoked.
  const currentBranch = gitOrThrow(git, ['rev-parse', '--abbrev-ref', 'HEAD'], cwd, 'Reading the current git branch').trim();
  if (!currentBranch || currentBranch === 'HEAD') {
    throw new Error('Refusing to run agentic-pw on a detached HEAD. Check out a branch first; the launcher creates an agent/* branch from it.');
  }
  const dirtyBefore = parsePorcelain(gitOrThrow(
    git,
    ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
    cwd,
    'Reading git status',
  ));
  if (dirtyBefore.length && !allowDirty) {
    throw new Error(
      'Refusing to run agentic-pw with a dirty working tree. Commit or stash these changes first, '
      + `or pass --allow-dirty explicitly:\n${dirtyBefore.map(entry => `  ${entry.status} ${entry.path}`).join('\n')}`,
    );
  }
  const preDirtyPaths = new Set(dirtyBefore.flatMap(entry => [entry.path, entry.originalPath].filter(Boolean)));

  let branch;
  let baseBranch;
  if (currentBranch.startsWith('agent/')) {
    branch = currentBranch;
    baseBranch = 'main';
    log(`Already on agent branch ${branch}; reusing it.`);
  } else {
    branch = agentBranchName(sut, deps.now ? deps.now() : new Date(), deps.shortId ? deps.shortId() : undefined);
    baseBranch = currentBranch;
    gitOrThrow(git, ['checkout', '-b', branch], cwd, `Creating agent branch ${branch}`);
    log(`Created agent branch ${branch} from ${baseBranch}. ${adapter.displayName} will not run on ${PROTECTED_BRANCHES.has(baseBranch) ? baseBranch : 'the original branch'}.`);
  }
  if (dirtyBefore.length) {
    log(`Warning: --allow-dirty passed with ${dirtyBefore.length} pre-existing change(s); they will be excluded from the agent commit.`);
  }

  const testCommand = sut ? `npm test -- --project=${sut}` : 'npm test';
  const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'agentic-pw-'));
  const completionFile = path.join(temporaryDirectory, 'complete.txt');
  try {
    log(`Found ${features.length} feature file(s). Starting ${adapter.displayName} in unattended mode on ${branch}.`);
    const prompt = [
      adapter.skillInstruction(sut),
      'Create missing test directories for the selected SUTs. If projects share an empty or nonexistent test directory, configure separate tests/<sut>/ directories for the selected projects; preserve existing tests, project URLs, and other settings.',
      `You are on branch ${branch}. Do not switch branches, commit, or push; the launcher commits after independent verification. Only change files under tests/, src/business/pages/, src/business/features/, or playwright.config.ts.`,
      'This run is unattended. Explore the application to resolve implementation details such as locators, selectable items, and observable assertions; do not ask questions or invent missing requirements.',
      `Only after the entire task is complete and ${testCommand} passes, write exactly success to this completion file:`,
      JSON.stringify(completionFile),
      'If an expected behavior remains genuinely ambiguous after relevant exploration, or validation fails, explain the problem and do not write the completion file.',
    ].join('\n');
    const result = run(adapter.command(), adapter.args(prompt, temporaryDirectory), { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
    if (result.error) throw result.error;
    if (result.status === null) throw new Error(`${adapter.displayName} terminated by ${result.signal}.`);
    if (result.status !== 0) {
      log(`${adapter.displayName} exited with ${result.status}; changes left uncommitted on ${branch} for inspection.`);
      return result.status;
    }

    let completion;
    try {
      completion = readFileSync(completionFile, 'utf8').trim();
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error(`${adapter.displayName} did not confirm successful completion. Review its output.`);
      throw error;
    }
    if (completion !== 'success') throw new Error(`${adapter.displayName} returned an invalid completion status. Review its output.`);

    log('Verifying the generated tests.');
    const executable = process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : 'npm';
    const testArgs = process.platform === 'win32'
      ? ['/d', '/s', '/c', testCommand]
      : sut ? ['test', '--', `--project=${sut}`] : ['test'];
    const verification = run(executable, testArgs, { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
    if (verification.error) throw verification.error;
    if (verification.status === null) throw new Error(`Test verification terminated by ${verification.signal}.`);
    if (verification.status !== 0) {
      log(`Verification failed; changes left uncommitted on ${branch} for inspection.`);
      return verification.status;
    }

    // Commit only newly changed, allowed paths. Pre-existing dirty files
    // (--allow-dirty) are never swept into the agent commit.
    const dirtyAfter = parsePorcelain(gitOrThrow(
      git,
      ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
      cwd,
      'Reading git status after verification',
    ));
    const newEntries = dirtyAfter.filter(entry => !preDirtyPaths.has(entry.path));
    if (!newEntries.length) {
      log(`Verification passed and the agent made no changes on ${branch}; nothing to commit.`);
      return 0;
    }
    const disallowed = newEntries.filter(entry => !isAllowedAgentPath(entry.path)
      || (entry.originalPath && !isAllowedAgentPath(entry.originalPath)));
    if (disallowed.length) {
      console.error(
        'Refusing to commit: the agent changed files outside the allowed test/page-object/feature paths. '
        + `Changes left uncommitted on ${branch} for human review:\n`
        + disallowed.map(entry => `  ${entry.status} ${entry.path}`).join('\n'),
      );
      return 1;
    }

    const files = newEntries.map(entry => entry.path).sort();
    const scenarioIds = scenarioIdsIn(files.map(file => path.join(cwd, file)));
    gitOrThrow(git, ['add', '--', ...files], cwd, 'Staging agent changes');
    const { subject, body } = buildCommitMessage({ agent, sut, scenarioIds, files, testCommand, branch });
    gitOrThrow(git, ['commit', '-m', subject, '-m', body], cwd, 'Committing agent changes');
    log(`Committed agent changes on ${branch}: ${subject}`);

    const prTitle = subject;
    const prBody = `${body}\n\nBase: ${baseBranch}`;
    const prCommand = `git push -u origin ${branch} && gh pr create --base ${baseBranch} --head ${branch} --title ${JSON.stringify(prTitle)} --body ${JSON.stringify(prBody)}`;
    if (!pr) {
      log(`Review the commit, then open a pull request with:\n  ${prCommand}`);
      return 0;
    }
    const push = run('git', ['push', '-u', 'origin', branch], { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
    if (push.error) throw push.error;
    if (push.status !== 0) {
      console.error(`git push failed; the commit is safe on ${branch}. Open the PR manually with:\n  ${prCommand}`);
      return push.status ?? 1;
    }
    const create = run('gh', ['pr', 'create', '--base', baseBranch, '--head', branch, '--title', prTitle, '--body', prBody],
      { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
    if (create.error || create.status !== 0) {
      console.error(`gh pr create ${create.error ? `could not run (${create.error.message})` : `exited with ${create.status}`}; branch ${branch} is pushed. Open the PR manually with:\n  ${prCommand}`);
      return create.status ?? 1;
    }
    return 0;
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try {
    process.exitCode = main(spawnSync, featuresRoot, process.argv.slice(2));
  } catch (error) {
    console.error(`Unable to run agentic-pw: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  AGENTS,
  CONFIG_FILE,
  DEFAULT_AGENT,
  agentBranchName,
  buildCommitMessage,
  findFeatures,
  isAllowedAgentPath,
  loadConfig,
  main,
  parseArgs,
  parsePorcelain,
};
