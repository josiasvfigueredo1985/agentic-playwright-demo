# Agent setup: Claude Code

Claude Code is supported as an alternative agent in this framework.
Select it once in `agentic.config.json` at the repo root
(`{ "agent": "claude" }`) and the everyday command stays the same;
`--agent claude` remains as a one-off override. Copilot stays the
default when no config selects Claude.

## Prerequisites

- Node.js 24 (see `.nvmrc`; `>=22` also works) — required by this repo.
- A Claude account that includes Claude Code: a Pro, Max, Ultra, Team,
  or Enterprise subscription, or a Claude Console account (API access
  with pre-paid credits). The free claude.ai plan does **not** include
  Claude Code.
- This repository cloned, with dependencies installed (`npm install`
  and `npx playwright install chromium`).
- On native Windows, Git for Windows is recommended so Claude Code can
  use the Bash tool.

## Install the CLI

The native installer is the recommended route (official commands from
the [Claude Code quickstart](https://code.claude.com/docs/en/quickstart)):

```bash
# macOS, Linux, WSL
curl -fsSL https://claude.ai/install.sh | bash
```

```powershell
# Windows PowerShell
irm https://claude.ai/install.ps1 | iex
```

Alternatives: `brew install --cask claude-code` (macOS),
`winget install Anthropic.ClaudeCode` (Windows), or
`npm install -g @anthropic-ai/claude-code` (Node.js 22 or later; never
with `sudo`). Native installations update automatically in the
background.

## Sign in

```bash
claude
```

Claude Code prompts you to log in on first use; follow the browser
prompts with your subscription or Console account. To switch accounts
or re-authenticate later, type `/login` inside the session. If you
have `ANTHROPIC_API_KEY` set and approve it when asked, Claude Code
bills that API key instead of your subscription — approve it only if
that is what you intend.

## Verify

```bash
claude --version
claude -p "Reply with the single word: ready"
```

The second command runs one non-interactive prompt. If it answers, the
CLI is installed, signed in, and your plan includes Claude Code.

## Run the launcher with Claude

Set `"agent": "claude"` in `agentic.config.json`, then run the usual
command — or override for a single run with the flag:

```bash
npm run agentic-pw -- --sut automation-test-store-local
npm run agentic-pw -- --agent claude --sut automation-test-store-local
```

Commit or stash your work first: the launcher refuses a dirty tree,
creates an `agent/*` branch, and never runs the agent on `main`. The
agent reads the same canonical skills in `.github/skills/` as Copilot
does — the standards live in the repo, not in the agent. See
[workflow.md](./workflow.md) for the full flow and the guardrails.

The launcher invokes Claude with an explicit tool allowlist and
`dontAsk` permission mode: commands outside the allowlist are denied,
not prompted. That is a restriction, not a sandbox — run it only on
trusted code in an isolated environment with minimal credentials.

## Troubleshooting

- **`claude: command not found`** — open a new terminal first; if it
  persists, the install directory is not on your `PATH` (the native
  installer uses `~/.local/bin` on macOS/Linux). The
  [setup guide](https://code.claude.com/docs/en/setup.md) covers the
  per-platform fixes.
- **Plan or subscription error** — the free plan does not include
  Claude Code. Confirm your subscription is active, or sign in with a
  Console account with pre-paid credits. On Team/Enterprise, an admin
  may need to grant you access.
- **Permission denied during a run** — commands outside the launcher's
  allowlist are denied by design. If a legitimate step is blocked, that
  is a launcher allowlist change to propose in a PR, not something to
  bypass locally. Changes outside the allowed commit paths also block
  the commit and stay on the branch for inspection.
