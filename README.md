# GeckIt provider for Antigravity CLI

Runs Google's [Antigravity CLI](https://antigravity.google/docs/cli/using/) (`agy`) as an assistant in [GeckIt](https://github.com/anetrebskii/geckit). GeckIt drives `agy acp` over the [Agent Client Protocol](https://agentclientprotocol.com): it starts, resumes, forks and deletes conversations, streams answers, thoughts and tool calls, and passes permission requests to you.

## Requirements

- GeckIt with provider plugins.
- Antigravity CLI installed (see [Getting started](https://antigravity.google/docs/getting-started/)) and signed in: run `agy` once in a terminal and choose Log in with Google. `agy --version` should work in a new terminal.
- The plugin finds `agy` on `PATH`, then at `%LOCALAPPDATA%\agy\bin\agy.exe` (Windows) or `~/.local/bin/agy` (macOS and Linux). Set `AGY_CLI_PATH` to use another one.

## Install in GeckIt

Settings > Assistants > Add assistant, then paste this repository's URL.

## What it does

| GeckIt | Antigravity CLI |
| --- | --- |
| New, held and stopped conversations | `agy acp`: `session/new`, `session/resume`, `session/prompt`, `session/cancel`, `session/close` |
| Permission modes Manual, Auto and Plan | `default`, `accept-edits` and `plan` |
| Conversation list, reading and search | `session/list` and `session/load` (agy's own database is never read directly) |
| Fork and delete | `session/fork` (always the whole conversation) and `agy conversations clean --yes <id>` |
| Models and quota | `agy models` and `agy usage --json` |
| Spelling correction | `agy -p ... --output-format json` |
| Instructions about GeckIt | The global rule `~/.gemini/config/rules/geckit.md`, removed again when turned off |

## Build and test

```
npm install
npm run build   # bundles src/ into index.mjs, which is committed
npm test        # runs against test/fake-agy.mjs; never calls a model or touches your home folder
```

## License

MIT, see [LICENSE](LICENSE).
