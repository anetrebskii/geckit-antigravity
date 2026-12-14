# GeckIt provider for Antigravity CLI

Runs Google's [Antigravity CLI](https://antigravity.google/docs/cli/using/) (`agy`) as an assistant in [GeckIt](https://github.com/anetrebskii/geckit). GeckIt drives `agy acp` over the [Agent Client Protocol](https://agentclientprotocol.com): it starts, resumes, forks and deletes conversations, streams answers, thoughts and tool calls, and passes permission requests to you.

It is a GeckIt provider library as described in [GeckIt's provider plugin guide](https://github.com/anetrebskii/geckit/blob/main/docs/provider-plugins.md), built the same way as the [Claude Code tmux library](https://github.com/anetrebskii/geckit-claude-tmux): a manifest, editable code in `src/`, a committed prebuilt `index.mjs` and fake-CLI tests.

## Requirements

- GeckIt with provider libraries (Settings > Assistants > Add assistant).
- Node 22 or later, only to build and test.
- Antigravity CLI installed (see [Getting started](https://antigravity.google/docs/getting-started/)) and signed in: run `agy` once in a terminal and choose Log in with Google. `agy --version` should work in a new terminal. Tested with agy 1.5.24.
- The plugin finds `agy` on `PATH`, then at `%LOCALAPPDATA%\agy\bin\agy.exe` (Windows) or `~/.local/bin/agy` (macOS and Linux). Set `AGY_CLI_PATH` to use another one.
- Local projects only: it does not run on SSH hosts.

## Install in GeckIt

1. Open **Settings > Assistants**, choose **Add assistant**, paste `https://github.com/anetrebskii/geckit-antigravity` and press **Add**.
2. Turn **Antigravity CLI** on in the same list.
3. Pick it in the composer. **Model details** shows the CLI version, the models from `agy models` and the quotas from `agy usage`.

GeckIt checks for updates on startup and every 24 hours; **Apply update** swaps in a new version while GeckIt stays open. **Remove** moves the library to Trash; Antigravity's own conversations are kept.

## What it does

| GeckIt | Antigravity CLI |
| --- | --- |
| New, held and stopped conversations | `agy acp`: `session/new`, `session/resume`, `session/prompt`, `session/cancel`, `session/close` |
| Permission modes Manual, Auto and Plan | `default`, `accept-edits` and `plan` |
| Conversation list, reading and search | `session/list` and `session/load` (agy's own database is never read directly) |
| Fork and delete | `session/fork` (always the whole conversation) and `agy conversations clean --yes <id>` |
| Models and quota | `agy models` and `agy usage --json`, shown as the percentage left in each window and when it refills |
| Spelling correction | `agy -p ... --output-format json` |
| Open in terminal | `agy --conversation <id>` |
| Instructions about GeckIt | The global rule `~/.gemini/config/rules/geckit.md`, removed again when turned off |

GeckIt's conversation IDs are `plugin:antigravity:<agy conversation id>`; the prefix is removed only when calling `agy`.

Not supported: goals, renaming, Remote Control, MCP and browser lists, compaction and Send now. GeckIt shows these as unavailable for this assistant.

## Code

| File | Role |
| --- | --- |
| `geckit-plugin.json` | Manifest: id, name, icon, sign-in and resume commands |
| `src/provider.mjs` | The GeckIt provider: IDs, logging and every contract method |
| `src/acp.mjs` | Agent Client Protocol connection to `agy acp` |
| `src/sessions.mjs` | Live conversations, models, quota and correction |
| `src/history.mjs` | Conversation list, reading, search, fork and delete |
| `src/guide.mjs` | The GeckIt rule file for Antigravity |
| `index.mjs` | Built entry GeckIt loads, bundled from `src/` and committed |

GeckIt never runs scripts or installs packages from a library, so rebuild and commit `index.mjs` after every change in `src/`.

## Logs

A GeckIt build with plugin logging passes `context.log`; older builds work without it. The file is `<GeckIt userData>/provider-logs/plugin-antigravity.jsonl` with one `.jsonl.1` backup, 2 MiB each: `%APPDATA%\geckit\provider-logs\` on Windows, `~/Library/Application Support/geckit/provider-logs/` on macOS, `~/.config/geckit/provider-logs/` on Linux.

Events include `provider.created`, `acp.ready`, `acp.authenticated`, `session.created`, `session.started`, `message.send.requested`, `session.turn.ended` (with its outcome), `session.closed` and `provider.disposed`, and as warnings `acp.start.failed`, `session.hold.failed`, `session.mode.refused`, `session.model.refused`, `history.list.failed`, `history.load.failed`, `models.failed` and `quotas.failed`. Prompts, answers and tool arguments are never logged.

## Provider icon

Monochrome Antigravity mark from [bb](https://github.com/get-bb/bb).

## Build and test

```
npm ci
npm run build   # bundles src/ into index.mjs, which is committed
npm test        # runs against test/fake-agy.mjs; never calls a model or touches your home folder
```

## References

- [GeckIt provider plugin guide](https://github.com/anetrebskii/geckit/blob/main/docs/provider-plugins.md): manifest fields, the `LlmProvider` contract, quotas, logging and installation.
- [geckit-claude-tmux](https://github.com/anetrebskii/geckit-claude-tmux): an existing GeckIt provider library with the same layout.
- [Antigravity CLI documentation](https://antigravity.google/docs/cli/using/) and the [Agent Client Protocol](https://agentclientprotocol.com).

## License

MIT, see [LICENSE](LICENSE).
