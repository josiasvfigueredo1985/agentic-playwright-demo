const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  AGENTS,
  DEFAULT_AGENT,
  agentBranchName,
  isAllowedAgentPath,
  loadConfig,
  main,
  parseArgs,
  parsePorcelain,
} = require("./agentic-pw.cjs");

function fakeGit({ branch = "main", before = "", after = "", checkoutStatus = 0 } = {}) {
  const calls = [];
  let statusCalls = 0;
  const git = (args) => {
    calls.push(args);
    if (args[0] === "rev-parse") return { status: 0, stdout: `${branch}\n` };
    if (args[0] === "status") return { status: 0, stdout: statusCalls++ === 0 ? before : after };
    if (args[0] === "checkout") return { status: checkoutStatus, stderr: checkoutStatus ? "branch exists" : "" };
    return { status: 0, stdout: "" };
  };
  git.calls = calls;
  return git;
}

function deps(git, extra = {}) {
  return {
    git,
    now: () => new Date("2026-12-14T00:00:00Z"),
    shortId: () => "abc123",
    log: () => {},
    configPath: path.join(os.tmpdir(), `agentic-pw-missing-config-${process.pid}.json`),
    ...extra,
  };
}

function withDirectory(run) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "agentic-pw-"));
  try {
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function complete(prompt, status = "success") {
  const lines = prompt.split("\n");
  const file = JSON.parse(lines[lines.length - 2]);
  writeFileSync(file, status);
}

test("stops without starting Copilot when features are absent or empty", () => {
  withDirectory((directory) => {
    const calls = [];
    const run = (...args) => calls.push(args);
    assert.equal(main(run, path.join(directory, "missing"), [], deps(fakeGit())), 1);
    assert.equal(main(run, directory, [], deps(fakeGit())), 1);
    assert.equal(calls.length, 0);
  });
});

test("starts Copilot for a feature even when no test directory exists", () => {
  withDirectory((directory) => {
    const features = path.join(directory, "features");
    mkdirSync(path.join(features, "nested"), { recursive: true });
    writeFileSync(
      path.join(features, "nested", "example.feature"),
      "Scenario: [EX-01] Example\n",
    );
    const calls = [];
    const result = main((command, args, options) => {
      calls.push({ command, args, options });
      if (calls.length === 1) complete(args.at(-1));
      return { status: 0 };
    }, features, [], deps(fakeGit()));
    assert.equal(result, 0);
    assert.equal(calls.length, 2);
    assert.match(calls[0].command, /^copilot(?:\.exe)?$/);
    assert.deepEqual(calls[0].args.slice(0, -1), [
      "--trust-folder",
      "--allow-all-tools",
      "--allow-all-urls",
      "--no-ask-user",
      "--secret-env-vars=COPILOT_GITHUB_TOKEN,GH_TOKEN,GITHUB_TOKEN",
      "--prompt",
    ]);
    assert.match(
      calls[0].args.at(-1),
      /^Use the \/spec-driven-playwright skill to synchronize all SUTs/,
    );
    assert.ok(calls[0].args.includes("--prompt"));
    assert.ok(calls[0].args.includes("--trust-folder"));
    assert.ok(calls[0].args.includes("--allow-all-tools"));
    assert.ok(calls[0].args.includes("--allow-all-urls"));
    assert.ok(calls[0].args.includes("--no-ask-user"));
    assert.match(calls[0].args.at(-1), /spec-driven-playwright/);
    assert.match(calls[0].args.at(-1), /Create missing test directories for the selected SUTs/);
    assert.match(calls[0].args.at(-1), /projects share an empty or nonexistent test directory/);
    assert.match(calls[0].args.at(-1), /Explore the application to resolve implementation details/);
    assert.match(calls[0].args.at(-1), /genuinely ambiguous after relevant exploration/);
    assert.deepEqual(calls[0].options.stdio, ["ignore", "inherit", "inherit"]);
    assert.equal(
      calls[1].args.at(-1),
      process.platform === "win32" ? "npm test" : "test",
    );
  });
});

test("starts Claude Code with project skills and a bounded unattended tool allowlist", () => {
  withDirectory((directory) => {
    mkdirSync(path.join(directory, "nested"), { recursive: true });
    writeFileSync(
      path.join(directory, "nested", "example.feature"),
      "Scenario: [EX-01] Example\n",
    );
    const calls = [];
    const result = main((command, args, options) => {
      calls.push({ command, args, options });
      if (calls.length === 1) complete(args[args.indexOf("-p") + 1]);
      return { status: 0 };
    }, directory, ["--agent", "claude", "--sut", "nested"], deps(fakeGit()));
    const prompt = calls[0].args[1];
    assert.equal(result, 0);
    assert.equal(calls.length, 2);
    assert.match(calls[0].command, /^claude(?:\.exe)?$/);
    assert.equal(calls[0].args[0], "-p");
    assert.match(prompt, /only SUT "nested"/);
    assert.equal(calls[0].args[calls[0].args.indexOf("--permission-mode") + 1], "dontAsk");
    assert.ok(calls[0].args.includes("--add-dir"));
    assert.ok(calls[0].args.includes("Read"));
    assert.ok(calls[0].args.includes("Edit"));
    assert.ok(calls[0].args.includes("Write"));
    assert.ok(calls[0].args.includes("Bash(npm test:*)"));
    assert.ok(calls[0].args.includes("Bash(playwright-cli:*)"));
    assert.ok(calls[0].args.includes("Bash(npx --no-install playwright:*)"));
    assert.equal(calls[0].args.at(-1), "Bash(npx --no-install playwright:*)");
    assert.match(prompt, /\.github\/skills\/spec-driven-playwright\/SKILL\.md/);
    assert.match(prompt, /\.github\/skills\/playwright-cli\/SKILL\.md/);
    assert.match(prompt, /Only after the entire task is complete/);
    assert.equal(
      calls[1].args.at(-1),
      process.platform === "win32" ? "npm test -- --project=nested" : "--project=nested",
    );
  });
});

test("starts Copilot even when an existing feature changes without changing its ID", () => {
  withDirectory((directory) => {
    const feature = path.join(directory, "example.feature");
    const run = (command, args) => {
      if (/^copilot(?:\.exe)?$/.test(command)) complete(args.at(-1));
      return { status: 0 };
    };
    writeFileSync(feature, "Scenario: [EX-01] Example\n  Then value is 1\n");
    assert.equal(main(run, directory, [], deps(fakeGit())), 0);
    writeFileSync(feature, "Scenario: [EX-01] Example\n  Then value is 2\n");
    let calls = 0;
    assert.equal(
      main((command, args) => {
        calls++;
        return run(command, args);
      }, directory, [], deps(fakeGit())),
      0,
    );
    assert.equal(calls, 2);
  });
});

test("limits a selected SUT to its feature folder, prompt, and Playwright project", () => {
  withDirectory((directory) => {
    mkdirSync(path.join(directory, "first"));
    mkdirSync(path.join(directory, "second"));
    writeFileSync(
      path.join(directory, "first", "example.feature"),
      "Scenario: [A-01] Example\n",
    );
    writeFileSync(
      path.join(directory, "second", "example.feature"),
      "Scenario: [B-01] Example\n",
    );
    const calls = [];
    assert.equal(
      main(
        (command, args) => {
          calls.push({ command, args });
          if (calls.length === 1) complete(args.at(-1));
          return { status: 0 };
        },
        directory,
        ["--sut", "second"],
        deps(fakeGit()),
      ),
      0,
    );
    assert.match(calls[0].args.at(-1), /only SUT "second"/);
    assert.match(calls[0].args.at(-1), /src\/business\/features\/second\//);
    assert.match(calls[1].args.join(" "), /--project=second/);
  });
});

test("uses the repository root and relocated features by default", () => {
  const calls = [];
  assert.equal(
    main((command, args, options) => {
      calls.push({ command, args, options });
      if (calls.length === 1) complete(args.at(-1));
      return { status: 0 };
    }, undefined, [], deps(fakeGit())),
    0,
  );
  assert.equal(calls[0].options.cwd, path.resolve(__dirname, "..", "..", ".."));
  assert.equal(calls[1].options.cwd, path.resolve(__dirname, "..", "..", ".."));
});

test("processes all SUTs and runs all projects by default", () => {
  withDirectory((directory) => {
    for (const sut of ["first", "second"]) {
      mkdirSync(path.join(directory, sut));
      writeFileSync(
        path.join(directory, sut, "example.feature"),
        "Scenario: [A-01] Example\n",
      );
    }
    const calls = [];
    assert.equal(
      main((command, args) => {
        calls.push({ command, args });
        if (calls.length === 1) complete(args.at(-1));
        return { status: 0 };
      }, directory, [], deps(fakeGit())),
      0,
    );
    assert.match(calls[0].args.at(-1), /all SUTs/);
    assert.doesNotMatch(calls[1].args.join(" "), /--project/);
  });
});

test("rejects invalid selection and missing SUT features before starting Copilot", () => {
  withDirectory((directory) => {
    const run = () => {
      throw new Error("Copilot should not start");
    };
    assert.throws(
      () => main(run, directory, ["--sut", "../outside"]),
      /Usage:/,
    );
    assert.throws(() => main(run, directory, ["--sut"]), /Usage:/);
    assert.equal(main(run, directory, ["--sut", "missing"]), 1);
  });
});

test("fails closed without confirmation and propagates independent test failures", () => {
  withDirectory((directory) => {
    writeFileSync(
      path.join(directory, "example.feature"),
      "Feature: Example\n",
    );
    assert.throws(
      () => main(() => ({ status: 0 }), directory, [], deps(fakeGit())),
      /did not confirm successful completion/,
    );
    assert.throws(
      () =>
        main((command, args) => {
          complete(args.at(-1), "failure");
          return { status: 0 };
        }, directory, [], deps(fakeGit())),
      /invalid completion status/,
    );
    let calls = 0;
    assert.equal(
      main((command, args) => {
        calls++;
        if (calls === 1) complete(args.at(-1));
        return { status: calls === 1 ? 0 : 4 };
      }, directory, [], deps(fakeGit())),
      4,
    );
    assert.equal(calls, 2);
  });
});

test("surfaces Copilot failures", () => {
  withDirectory((directory) => {
    writeFileSync(
      path.join(directory, "example.feature"),
      "Feature: Example\n",
    );
    assert.equal(
      main(() => ({ status: 7 }), directory, [], deps(fakeGit())),
      7,
    );
    assert.throws(
      () => main(() => ({ error: new Error("Copilot not found") }), directory, [], deps(fakeGit())),
      /Copilot not found/,
    );
  });
});

test("creates an agent branch from main and commits allowed changes with a structured message", () => {
  withDirectory((directory) => {
    mkdirSync(path.join(directory, "shop"));
    writeFileSync(path.join(directory, "shop", "shop.feature"), "Scenario: [SH-01] Login\n");
    mkdirSync(path.join(directory, "tests", "shop"), { recursive: true });
    writeFileSync(path.join(directory, "tests", "shop", "shop.spec.ts"), "test('[SH-01] login', () => {});\n");
    const git = fakeGit({ branch: "main", after: "?? tests/shop/shop.spec.ts\0" });
    const logs = [];
    const prompts = [];
    const result = main((command, args) => {
      if (/^copilot/.test(command)) {
        prompts.push(args.at(-1));
        complete(args.at(-1));
      }
      return { status: 0 };
    }, directory, ["--sut", "shop"], deps(git, { cwd: directory, log: (line) => logs.push(line) }));
    assert.equal(result, 0);
    assert.deepEqual(
      git.calls.find((args) => args[0] === "checkout"),
      ["checkout", "-b", "agent/shop-20261214-abc123"],
    );
    assert.match(prompts[0], /You are on branch agent\/shop-20261214-abc123/);
    assert.match(prompts[0], /Do not switch branches, commit, or push/);
    assert.deepEqual(
      git.calls.find((args) => args[0] === "add"),
      ["add", "--", "tests/shop/shop.spec.ts"],
    );
    const commit = git.calls.find((args) => args[0] === "commit");
    assert.equal(commit[2], "test(agent): sync shop scenarios");
    assert.match(commit[4], /Scenario IDs: SH-01/);
    assert.match(commit[4], /- tests\/shop\/shop\.spec\.ts/);
    assert.match(commit[4], /Verification: npm test -- --project=shop \(passed\)/);
    assert.match(commit[4], /Agent: copilot/);
    assert.match(logs.join("\n"), /gh pr create --base main --head agent\/shop-20261214-abc123/);
  });
});

test("refuses a dirty tree and a detached HEAD before starting Copilot", () => {
  withDirectory((directory) => {
    writeFileSync(path.join(directory, "example.feature"), "Feature: Example\n");
    let started = false;
    const run = () => { started = true; return { status: 0 }; };
    assert.throws(
      () => main(run, directory, [], deps(fakeGit({ before: " M README.md\0" }))),
      /dirty working tree[\s\S]*README\.md/,
    );
    assert.throws(
      () => main(run, directory, [], deps(fakeGit({ branch: "HEAD" }))),
      /detached HEAD/,
    );
    assert.equal(started, false);
  });
});

test("refuses to run when the agent branch cannot be created", () => {
  withDirectory((directory) => {
    writeFileSync(path.join(directory, "example.feature"), "Feature: Example\n");
    let started = false;
    assert.throws(
      () => main(() => { started = true; return { status: 0 }; }, directory, [],
        deps(fakeGit({ checkoutStatus: 1 }))),
      /Creating agent branch agent\/all-20261214-abc123 failed: branch exists/,
    );
    assert.equal(started, false);
  });
});

test("--allow-dirty runs but excludes pre-existing changes from the agent commit", () => {
  withDirectory((directory) => {
    mkdirSync(path.join(directory, "tests"), { recursive: true });
    writeFileSync(path.join(directory, "example.feature"), "Scenario: [EX-01] Example\n");
    writeFileSync(path.join(directory, "tests", "example.spec.ts"), "test('[EX-01] x', () => {});\n");
    const git = fakeGit({
      before: " M README.md\0",
      after: " M README.md\0?? tests/example.spec.ts\0",
    });
    const result = main((command, args) => {
      if (/^copilot/.test(command)) complete(args.at(-1));
      return { status: 0 };
    }, directory, ["--allow-dirty"], deps(git, { cwd: directory }));
    assert.equal(result, 0);
    assert.deepEqual(
      git.calls.find((args) => args[0] === "add"),
      ["add", "--", "tests/example.spec.ts"],
    );
  });
});

test("refuses to commit changes outside the allowed paths", () => {
  withDirectory((directory) => {
    writeFileSync(path.join(directory, "example.feature"), "Feature: Example\n");
    const git = fakeGit({ after: " M package.json\0" });
    const result = main((command, args) => {
      if (/^copilot/.test(command)) complete(args.at(-1));
      return { status: 0 };
    }, directory, [], deps(git, { cwd: directory }));
    assert.equal(result, 1);
    assert.equal(git.calls.some((args) => args[0] === "commit"), false);
  });
});

test("reuses an existing agent branch and --pr pushes and creates the PR", () => {
  withDirectory((directory) => {
    mkdirSync(path.join(directory, "tests"), { recursive: true });
    writeFileSync(path.join(directory, "example.feature"), "Scenario: [EX-01] Example\n");
    writeFileSync(path.join(directory, "tests", "example.spec.ts"), "test('[EX-01] x', () => {});\n");
    const git = fakeGit({ branch: "agent/shop-20261214-abc123", after: "?? tests/example.spec.ts\0" });
    const commands = [];
    const result = main((command, args) => {
      commands.push([command, ...args]);
      if (/^copilot/.test(command)) complete(args.at(-1));
      return { status: 0 };
    }, directory, ["--pr"], deps(git, { cwd: directory }));
    assert.equal(result, 0);
    assert.equal(git.calls.some((args) => args[0] === "checkout"), false);
    assert.ok(commands.some((args) => args.join(" ") === "git push -u origin agent/shop-20261214-abc123"));
    assert.ok(commands.some((args) => args[0] === "gh" && args[1] === "pr" && args.includes("--base") && args.includes("main")));
  });
});

test("parses launcher arguments, branch names, porcelain status, and allowed paths", () => {
  assert.deepEqual(parseArgs([]), { agent: "copilot", sut: undefined, allowDirty: false, pr: false });
  assert.deepEqual(
    parseArgs(["--allow-dirty", "--sut", "shop", "--pr"]),
    { agent: "copilot", sut: "shop", allowDirty: true, pr: true },
  );
  assert.equal(parseArgs(["--agent", "copilot"]).agent, "copilot");
  assert.equal(DEFAULT_AGENT, "copilot");
  assert.deepEqual(Object.keys(AGENTS), ["copilot", "claude"]);
  assert.throws(() => parseArgs(["--agent"]), /Usage:/);
  assert.equal(parseArgs(["--agent", "claude"]).agent, "claude");
  assert.throws(() => parseArgs(["--agent", "unknown"]), /Usage:/);
  assert.throws(() => parseArgs(["--agent", "copilot", "--agent", "copilot"]), /Usage:/);
  assert.throws(() => parseArgs(["--unknown"]), /Usage:/);
  assert.throws(() => parseArgs(["--sut", "shop", "--sut", "other"]), /Usage:/);
  assert.equal(
    agentBranchName("shop", new Date("2026-12-14T00:00:00Z"), "abc123"),
    "agent/shop-20261214-abc123",
  );
  assert.deepEqual(parsePorcelain(" M README.md\0R  tests/new.spec.ts\0tests/old.spec.ts\0"), [
    { status: " M", path: "README.md" },
    { status: "R ", path: "tests/new.spec.ts", originalPath: "tests/old.spec.ts" },
  ]);
  assert.equal(isAllowedAgentPath("tests/shop/shop.spec.ts"), true);
  assert.equal(isAllowedAgentPath("src/business/pages/shop/login.page.ts"), true);
  assert.equal(isAllowedAgentPath("playwright.config.ts"), true);
  assert.equal(isAllowedAgentPath("package.json"), false);
  assert.equal(isAllowedAgentPath("src/framework/fixtures/base.ts"), false);
});

test("config file selects the agent; flag overrides it; absence means default", () => {
  withDirectory((directory) => {
    const configPath = path.join(directory, "agentic.config.json");
    assert.deepEqual(loadConfig(configPath), {});
    assert.equal(parseArgs([], loadConfig(configPath)).agent, "copilot");
    writeFileSync(configPath, JSON.stringify({ agent: "claude" }));
    assert.equal(parseArgs([], loadConfig(configPath)).agent, "claude");
    assert.equal(parseArgs(["--agent", "copilot"], loadConfig(configPath)).agent, "copilot");
    writeFileSync(configPath, "{}");
    assert.equal(parseArgs([], loadConfig(configPath)).agent, "copilot");
  });
});

test("invalid config is a usage error before any side effect", () => {
  withDirectory((directory) => {
    const configPath = path.join(directory, "agentic.config.json");
    writeFileSync(configPath, "{ not json");
    assert.throws(() => loadConfig(configPath), /Invalid agentic\.config\.json/);
    writeFileSync(configPath, JSON.stringify({ agent: "unknown" }));
    assert.throws(() => loadConfig(configPath), /unknown agent "unknown".*Supported agents: copilot, claude/);
    writeFileSync(configPath, JSON.stringify({ agnet: "claude" }));
    assert.throws(() => loadConfig(configPath), /unknown field "agnet"/);
    writeFileSync(configPath, JSON.stringify(["claude"]));
    assert.throws(() => loadConfig(configPath), /expected a JSON object/);

    const git = fakeGit();
    const calls = [];
    writeFileSync(configPath, JSON.stringify({ agent: "unknown" }));
    assert.throws(
      () => main((...args) => calls.push(args), directory, [], deps(git, { configPath })),
      /Invalid agentic\.config\.json/,
    );
    assert.equal(calls.length, 0);
    assert.equal(git.calls.length, 0);
  });
});

test("main runs the agent selected in the config file with no flag", () => {
  withDirectory((directory) => {
    mkdirSync(path.join(directory, "nested"), { recursive: true });
    writeFileSync(path.join(directory, "nested", "example.feature"), "Scenario: [EX-01] Example\n");
    const configPath = path.join(directory, "agentic.config.json");
    writeFileSync(configPath, JSON.stringify({ agent: "claude" }));
    const calls = [];
    const result = main((command, args) => {
      calls.push({ command, args });
      if (calls.length === 1) complete(args[args.indexOf("-p") + 1]);
      return { status: 0 };
    }, directory, ["--sut", "nested"], deps(fakeGit(), { configPath }));
    assert.equal(result, 0);
    assert.match(calls[0].command, /^claude(?:\.exe)?$/);
  });
});
