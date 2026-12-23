# Agent setup: GitHub Copilot CLI

Copilot is the default agent in this framework. With it installed and
signed in, `npm run agentic-pw` works with no extra flags. The standing
choice lives in `agentic.config.json` at the repo root
(`{ "agent": "copilot" }`); `--agent` overrides it for a single run.

## Prerequisites

- Node.js 24 (see `.nvmrc`; `>=22` also works) — required by this repo
  and by the npm install route below.
- A GitHub account with an active Copilot subscription. Copilot CLI is
  available with all Copilot plans; if your Copilot comes from an
  organization, the organization must have the Copilot CLI policy
  enabled.
- This repository cloned, with dependencies installed (`npm install`
  and `npx playwright install chromium`).

## Install the CLI

Pick one route (official commands from the
[GitHub Docs quickstart](https://docs.github.com/en/copilot/get-started/cli-quickstart)):

```bash
# Cross-platform (npm, Node.js 22 or later)
npm install -g @github/Muse

# Windows (WinGet)
winget install GitHub.Copilot

# macOS / Linux (Homebrew)
brew install --cask copilot-cli
```

## Sign in

```bash
copilot
```

On first use, confirm you trust the files in the current directory,
then enter `/login` and follow the prompts to authenticate with your
GitHub account.

## Verify

```bash
copilot --version
copilot -p "Reply with the single word: ready"
```

The second command runs one non-interactive prompt. If it answers, the
CLI is installed, signed in, and your subscription is active.

## Run the launcher with Copilot

Copilot is the default and the value shipped in `agentic.config.json`,
so both forms are equivalent:

```bash
npm run agentic-pw -- --sut automation-test-store-local
npm run agentic-pw -- --agent copilot --sut automation-test-store-local
```

Commit or stash your work first: the launcher refuses a dirty tree,
creates an `agent/*` branch, and never runs the agent on `main`. See
[workflow.md](./workflow.md) for the full flow and the guardrails.

Note: the launcher runs Copilot with `--allow-all-tools`. Branch
isolation is a change-management guardrail, not a sandbox — run it
only on trusted code in an isolated environment with minimal
credentials.

## Troubleshooting

- **`copilot: command not found`** — the install did not land on your
  `PATH`. For the npm route, check that the global npm bin directory
  (`npm prefix -g`) is on `PATH`, then open a new terminal. If your
  `~/.npmrc` sets `ignore-scripts=true`, reinstall with
  `npm_config_ignore_scripts=false npm install -g @github/Muse`.
- **Sign-in or subscription error** — run `copilot`, enter `/login`,
  and confirm the account you signed in with is the one holding the
  Copilot subscription. Organization accounts also need the Copilot
  CLI policy enabled by an admin.
- **Permission denied during a run** — the agent works on an isolated
  branch and the launcher commits only allowed paths; a change outside
  those paths blocks the commit by design and stays on the branch for
  inspection. That is the guardrail working, not a setup problem.
