'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  analyzeDiff,
  featureScenarioIds,
  testScenarioIds,
  checkScenarioSync,
} = require('./check-assertions.cjs');

const CHECKER = path.join(__dirname, 'check-assertions.cjs');

/** Build a one-file unified diff from removed/added line arrays. */
function diff(file, removed, added) {
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    '@@ -1 +1 @@',
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
    '',
  ].join('\n');
}

const SPEC = 'tests/shop/shop.spec.ts';

test('weakening diff fails: assertion deleted', () => {
  const result = analyzeDiff(
    diff(SPEC, ['    await expect(inventory.title).toHaveText("Products");'], []),
  );
  assert.equal(result.ok, false);
  assert.equal(result.violations[0].type, 'assertion-removed');
  assert.equal(result.summary.assertionsRemoved, 1);
});

test('strengthening diff passes: assertions only added', () => {
  const result = analyzeDiff(
    diff(SPEC, [], [
      '    await expect(inventory.title).toHaveText("Products");',
      '    await expect(inventory.cartBadge).toHaveText("2");',
    ]),
  );
  assert.equal(result.ok, true);
  assert.equal(result.summary.assertionsAdded, 2);
});

test('skip addition fails (test.skip / fixme / fail / describe.skip)', () => {
  for (const line of [
    '  test.skip("[SH-01] Valid login", async () => {});',
    '  test.fixme("[SH-01] Valid login", async () => {});',
    '  test.fail("[SH-01] Valid login", async () => {});',
    '  test.describe.skip("shop", () => {});',
  ]) {
    const result = analyzeDiff(diff(SPEC, [], [line]));
    assert.equal(result.ok, false, line);
    assert.equal(result.violations[0].type, 'skip-added');
  }
});

test('removing a skip is strengthening and passes', () => {
  const result = analyzeDiff(
    diff(SPEC, ['  test.skip("[SH-01] Valid login", async () => {});'], [
      '  test("[SH-01] Valid login", async () => {});',
    ]),
  );
  assert.equal(result.ok, true);
});

test('.not. added to an existing assertion fails as softening', () => {
  const result = analyzeDiff(
    diff(
      SPEC,
      ['    await expect(page).toHaveURL(/\\/inventory$/);'],
      ['    await expect(page).not.toHaveURL(/\\/inventory$/);'],
    ),
  );
  assert.equal(result.ok, false);
  assert.equal(result.violations[0].type, 'assertion-softened');
});

test('brand-new negative assertion passes (locked-out style)', () => {
  const result = analyzeDiff(
    diff(SPEC, [], ['    await expect(page).not.toHaveURL(/\\/inventory$/);']),
  );
  assert.equal(result.ok, true);
});

test('exact string replaced by regex or expect.anything() fails', () => {
  for (const added of [
    '    await expect(inventory.title).toHaveText(/Products/);',
    '    await expect(inventory.title).toHaveText(expect.anything());',
    '    await expect(inventory.title).toHaveText(expect.stringContaining("Prod"));',
  ]) {
    const result = analyzeDiff(
      diff(SPEC, ['    await expect(inventory.title).toHaveText("Products");'], [added]),
    );
    assert.equal(result.ok, false, added);
    assert.equal(result.violations[0].type, 'assertion-softened');
  }
});

test('matcher downgrade toHaveText -> toContainText fails', () => {
  const result = analyzeDiff(
    diff(
      SPEC,
      ['    await expect(inventory.title).toHaveText("Products");'],
      ['    await expect(inventory.title).toContainText("Prod");'],
    ),
  );
  assert.equal(result.ok, false);
  assert.match(result.violations[0].message, /downgraded/);
});

test('expect.soft replacing a hard assertion fails', () => {
  const result = analyzeDiff(
    diff(
      SPEC,
      ['    await expect(inventory.title).toHaveText("Products");'],
      ['    await expect.soft(inventory.title).toHaveText("Products");'],
    ),
  );
  assert.equal(result.ok, false);
  assert.equal(result.violations[0].type, 'assertion-softened');
});

test('toBeVisible removal is reported specifically', () => {
  const result = analyzeDiff(
    diff(SPEC, ['    await expect(checkout.confirmation).toBeVisible();'], []),
  );
  assert.equal(result.ok, false);
  assert.match(result.violations[0].message, /visibility assertion removed/);
});

test('inflated timeout fails; modest timeout passes; threshold is configurable', () => {
  const inflated = analyzeDiff(
    diff(
      SPEC,
      ['    await expect(inventory.title).toHaveText("Products");'],
      ['    await expect(inventory.title).toHaveText("Products", { timeout: 60000 });'],
    ),
  );
  assert.equal(inflated.ok, false);
  assert.equal(inflated.violations[0].type, 'timeout-inflated');

  const modest = analyzeDiff(
    diff(SPEC, [], [
      '    await expect(inventory.title).toHaveText("Products", { timeout: 5000 });',
    ]),
  );
  assert.equal(modest.ok, true);

  const raised = analyzeDiff(
    diff(SPEC, [], [
      '    await expect(inventory.title).toHaveText("Products", { timeout: 60000 });',
    ]),
    { timeoutThresholdMs: 90_000 },
  );
  assert.equal(raised.ok, true);
});

test('same-matcher edit is a modification warning, not a failure', () => {
  const result = analyzeDiff(
    diff(
      SPEC,
      ['    await expect(firstPrice).toHaveText("$7.99");'],
      ['    await expect(firstPrice).toHaveText("$9.99");'],
    ),
  );
  assert.equal(result.ok, true);
  assert.equal(result.summary.assertionsModified, 1);
  assert.equal(result.warnings[0].type, 'assertion-modified');
});

test('identical assertion moved to a page object cancels out', () => {
  const line = '    await expect(this.title).toHaveText("Products");';
  const text =
    diff(SPEC, [line], []) +
    diff('src/business/pages/shop/inventory.page.ts', [], [line]);
  const result = analyzeDiff(text);
  assert.equal(result.ok, true);
  assert.equal(result.summary.assertionsRemoved, 0);
});

test('deleting one assertion while adding an unrelated one still fails', () => {
  // Net count is unchanged; accounting must not let the addition mask it.
  const result = analyzeDiff(
    diff(
      SPEC,
      ['    await expect(checkout.confirmation).toBeVisible();'],
      ['    await expect(inventory.title).toHaveText("Products");'],
    ),
  );
  assert.equal(result.ok, false);
  assert.equal(result.violations[0].type, 'assertion-removed');
});

test('comments mentioning expect/test.skip are ignored', () => {
  const result = analyzeDiff(
    diff(
      SPEC,
      ['    // await expect(title).toHaveText("Products");'],
      ['    // test.skip would hide this; do not'],
    ),
  );
  assert.equal(result.ok, true);
});

test('changes outside scanned paths are ignored', () => {
  const result = analyzeDiff(
    diff('src/framework/fixtures.ts', ['  expect(x).toBe(1);'], ['  test.skip("x");']),
  );
  assert.equal(result.ok, true);
});

test('removed scenario ID fails; retitling with same ID passes', () => {
  const removed = analyzeDiff(
    diff('src/business/features/shop/shop.feature', [
      '  Scenario: [SH-01] Valid login with standard credentials',
    ], []),
  );
  assert.equal(removed.ok, false);
  assert.deepEqual(removed.summary.scenarioIdsRemoved, ['SH-01']);

  const retitled = analyzeDiff(
    diff(SPEC, ['  test("[SH-01] Valid login", async () => {});'], [
      '  test("[SH-01] Valid login with standard credentials", async () => {});',
    ]),
  );
  assert.equal(retitled.ok, true);
});

test('deleted spec file fails with every assertion listed', () => {
  const text = [
    `diff --git a/${SPEC} b/${SPEC}`,
    'deleted file mode 100644',
    `--- a/${SPEC}`,
    '+++ /dev/null',
    '@@ -1,2 +0,0 @@',
    '-  test("[SH-01] Valid login", async () => {',
    '-    await expect(inventory.title).toHaveText("Products");',
    '',
  ].join('\n');
  const result = analyzeDiff(text);
  assert.equal(result.ok, false);
  assert.ok(result.violations.some((v) => v.type === 'assertion-removed'));
  assert.ok(result.violations.some((v) => v.type === 'scenario-removed'));
});

test('empty diff passes', () => {
  assert.equal(analyzeDiff('').ok, true);
});

test('scenario sync: commented-out Gherkin scenario is ignored', () => {
  const features = featureScenarioIds([
    [
      'Feature: Automation Test Store',
      '  Scenario: [ATS-01] Search for a bronzer',
      '  # Scenario: [ATS-04] Remove a product from the cart',
    ].join('\n'),
  ]);
  const tests = testScenarioIds([
    '  test("[ATS-01] Search for a bronzer", async () => {});',
  ]);
  assert.deepEqual([...features], ['ATS-01']);
  assert.deepEqual(checkScenarioSync(features, tests), []);
});

test('scenario sync: drift in either direction fails', () => {
  const violations = checkScenarioSync(
    new Set(['SH-01', 'SH-02']),
    new Set(['SH-01', 'SH-99']),
  );
  assert.deepEqual(
    violations.map((v) => v.type).sort(),
    ['scenario-without-test', 'test-without-scenario'],
  );
});

test('CLI: --diff-file exit codes and JSON output', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-assertions-'));
  try {
    const weakening = path.join(dir, 'weakening.diff');
    fs.writeFileSync(
      weakening,
      diff(SPEC, ['    await expect(title).toBeVisible();'], []),
    );
    const failed = spawnSync(
      process.execPath,
      [CHECKER, '--diff-file', weakening, '--no-scenario-sync', '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(failed.status, 1);
    assert.equal(JSON.parse(failed.stdout).ok, false);

    const strengthening = path.join(dir, 'strengthening.diff');
    fs.writeFileSync(
      strengthening,
      diff(SPEC, [], ['    await expect(title).toBeVisible();']),
    );
    const passed = spawnSync(
      process.execPath,
      [CHECKER, '--diff-file', strengthening, '--no-scenario-sync'],
      { encoding: 'utf8' },
    );
    assert.equal(passed.status, 0);
    assert.match(passed.stdout, /PASS/);

    const usage = spawnSync(process.execPath, [CHECKER, '--nope'], {
      encoding: 'utf8',
    });
    assert.equal(usage.status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI: git base...head mode with scenario sync at head', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-assertions-git-'));
  const git = (args) =>
    execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  try {
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 'checker@example.invalid']);
    git(['config', 'user.name', 'Checker Test']);
    fs.mkdirSync(path.join(dir, 'src/business/features/shop'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests/shop'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src/business/features/shop/shop.feature'),
      'Feature: Shop\n  Scenario: [SH-01] Valid login\n',
    );
    const specPath = path.join(dir, 'tests/shop/shop.spec.ts');
    fs.writeFileSync(
      specPath,
      'test("[SH-01] Valid login", async () => {\n' +
        '  await expect(title).toHaveText("Products");\n});\n',
    );
    git(['add', '.']);
    git(['commit', '-qm', 'base']);
    git(['checkout', '-qb', 'agent/change']);

    // Strengthening change: passes end to end.
    fs.appendFileSync(specPath, '// extra coverage below\n');
    fs.writeFileSync(
      specPath,
      fs.readFileSync(specPath, 'utf8').replace(
        '});',
        '  await expect(badge).toHaveText("2");\n});',
      ),
    );
    git(['commit', '-qam', 'strengthen']);
    const passed = spawnSync(
      process.execPath,
      [CHECKER, '--root', dir, '--base', 'main', '--head', 'HEAD'],
      { encoding: 'utf8' },
    );
    assert.equal(passed.status, 0, passed.stdout + passed.stderr);
    assert.match(passed.stdout, /scenario sync: 1 feature/);

    // Weakening change on top: deleting the badge assertion fails.
    fs.writeFileSync(
      specPath,
      fs.readFileSync(specPath, 'utf8').replace(
        '  await expect(badge).toHaveText("2");\n',
        '',
      ),
    );
    git(['commit', '-qam', 'weaken']);
    const failed = spawnSync(
      process.execPath,
      [CHECKER, '--root', dir, '--base', 'main', '--head', 'HEAD'],
      { encoding: 'utf8' },
    );
    // main...HEAD still contains the strengthening commit, so the net diff
    // vs main has no removal; check the weakening commit range instead.
    assert.equal(failed.status, 0, failed.stdout + failed.stderr);
    const ranged = spawnSync(
      process.execPath,
      [CHECKER, '--root', dir, '--base', 'HEAD~1', '--head', 'HEAD'],
      { encoding: 'utf8' },
    );
    assert.equal(ranged.status, 1, ranged.stdout + ranged.stderr);
    assert.match(ranged.stdout, /assertion-removed/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('matcher strengthening toContainText -> toHaveText passes (PR #39 case)', () => {
  const result = analyzeDiff(
    diff(
      SPEC,
      ['    await expect(inventory.cartBadge).toContainText("2");'],
      ['    await expect(inventory.cartBadge).toHaveText("2");'],
    ),
  );
  assert.equal(result.ok, true);
  assert.equal(result.summary.assertionsStrengthened, 1);
  assert.equal(result.summary.assertionsRemoved, 0);
  assert.equal(result.warnings[0].type, 'assertion-strengthened');
});

test('other strengthenings pass: truthy -> exact, regex -> exact, soft -> hard', () => {
  for (const [removed, added] of [
    ['    expect(total).toBeTruthy();', '    expect(total).toBe(62.62);'],
    ['    expect(user).toBeDefined();', '    expect(user).toEqual({ id: 1 });'],
    [
      '    await expect(inventory.title).toHaveText(/Products/);',
      '    await expect(inventory.title).toHaveText("Products");',
    ],
    [
      '    await expect(inventory.title).toHaveText(expect.anything());',
      '    await expect(inventory.title).toHaveText("Products");',
    ],
    [
      '    await expect.soft(inventory.title).toHaveText("Products");',
      '    await expect(inventory.title).toHaveText("Products");',
    ],
  ]) {
    const result = analyzeDiff(diff(SPEC, [removed], [added]));
    assert.equal(result.ok, true, `${removed} -> ${added}`);
    assert.equal(result.summary.assertionsStrengthened, 1, added);
  }
});

test('strengthening does not mask an unrelated removal', () => {
  // Different subject: the stronger assertion is about something else.
  const unrelated = analyzeDiff(
    diff(
      SPEC,
      ['    await expect(inventory.cartBadge).toContainText("2");'],
      ['    await expect(inventory.title).toHaveText("2");'],
    ),
  );
  assert.equal(unrelated.ok, false);
  assert.equal(unrelated.violations[0].type, 'assertion-removed');

  // Same subject but the expected value changed too: not a pure
  // strengthening, so it stays on the explicit-override path.
  const valueChanged = analyzeDiff(
    diff(
      SPEC,
      ['    await expect(inventory.cartBadge).toContainText("2");'],
      ['    await expect(inventory.cartBadge).toHaveText("22");'],
    ),
  );
  assert.equal(valueChanged.ok, false);

  // Strengthening the matcher while softening another axis still fails.
  const smuggled = analyzeDiff(
    diff(
      SPEC,
      ['    await expect(inventory.cartBadge).toContainText("2");'],
      ['    await expect.soft(inventory.cartBadge).toHaveText("2");'],
    ),
  );
  assert.equal(smuggled.ok, false);
});

test('weakening still fails after strengthening support', () => {
  for (const [removed, added] of [
    [
      '    await expect(inventory.cartBadge).toHaveText("2");',
      '    await expect(inventory.cartBadge).toContainText("2");',
    ],
    ['    expect(total).toBe(62.62);', '    expect(total).toBeTruthy();'],
    [
      '    await expect(inventory.title).toHaveText("Products");',
      '    await expect(inventory.title).toHaveText(/Products/);',
    ],
  ]) {
    const result = analyzeDiff(diff(SPEC, [removed], [added]));
    assert.equal(result.ok, false, `${removed} -> ${added}`);
    assert.equal(result.violations[0].type, 'assertion-softened');
  }
  // Pure removal with no replacement still fails.
  const removedOnly = analyzeDiff(
    diff(SPEC, ['    await expect(inventory.cartBadge).toContainText("2");'], []),
  );
  assert.equal(removedOnly.ok, false);
  assert.equal(removedOnly.violations[0].type, 'assertion-removed');
  // Unrelated matcher swap is not a strengthening.
  const swap = analyzeDiff(
    diff(
      SPEC,
      ['    await expect(inventory.cartBadge).toContainText("2");'],
      ['    await expect(inventory.cartBadge).toBeVisible();'],
    ),
  );
  assert.equal(swap.ok, false);
});

test('raw .click() addition fails; this.click and actions.click pass', () => {
  const raw = analyzeDiff(
    diff('src/business/pages/shop/login.page.ts', [], [
      '    await this.loginButton.click();',
    ]),
  );
  assert.equal(raw.ok, false);
  assert.equal(raw.violations[0].type, 'raw-click');
  assert.equal(raw.summary.rawClicksAdded, 1);

  for (const line of [
    '    await this.click(this.loginButton);',
    '    await this.actions.click(this.loginButton);',
    '    await actions.click(page.getByRole("button", { name: "Login" }));',
  ]) {
    const guarded = analyzeDiff(
      diff('src/business/pages/shop/login.page.ts', [], [line]),
    );
    assert.equal(guarded.ok, true, line);
  }
});

test('raw sibling actions fail; base-component methods pass', () => {
  for (const [line, type] of [
    ['    await this.terms.check();', 'raw-action'],
    ['    await this.terms.setChecked(true);', 'raw-action'],
    ['    await this.username.fill(username);', 'raw-action'],
    ['    await this.search.press("Enter");', 'raw-action'],
  ]) {
    const raw = analyzeDiff(diff('src/business/pages/shop/login.page.ts', [], [line]));
    assert.equal(raw.ok, false, line);
    assert.equal(raw.violations[0].type, type, line);
    assert.equal(raw.summary.rawActionsAdded, 1, line);
  }

  for (const line of [
    '    await this.check(this.terms);',
    '    await this.setChecked(this.terms, true);',
    '    await this.fill(this.username, username);',
    '    await this.press(this.search, "Enter");',
    '    await actions.fill(page.getByLabel("Username"), username);',
  ]) {
    const guarded = analyzeDiff(
      diff('src/business/pages/shop/login.page.ts', [], [line]),
    );
    assert.equal(guarded.ok, true, line);
  }
});
