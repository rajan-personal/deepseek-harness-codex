# @deepseek-ai/dsh-llm-openai-codex

English | [中文](README.zh.md)

An optional Profile Bundle and LLM provider that uses a ChatGPT Plus/Pro OAuth credential for the `openai-codex` models shipped by `@earendil-works/pi-ai`. It reuses [`PiAiAdapter`](../llm-pi-ai/README.md) for Harness message conversion, tools, streaming, replay, usage, and cancellation; this package owns login and refresh-token persistence only. It does not depend on Pi Coding Agent or the Codex CLI.

## Install and authenticate

Install the bundle into a profile, then run its profile-local auth command:

```sh
dsh plugin --profile web add @deepseek-ai/dsh-llm-openai-codex
pnpm --dir ~/.dsh/profiles/web exec dsh-openai-codex-auth login
```

Browser login is the default. A headless host can use OpenAI's device-code flow:

```sh
pnpm --dir ~/.dsh/profiles/web exec dsh-openai-codex-auth login --method device-code
```

The command opens the authorization page when the host supports it and always prints the URL. Browser login also accepts a pasted callback URL or authorization code when the localhost callback cannot be reached.

Use `status` to report signed-in state without resolving or printing tokens, and `logout` to delete the local credential:

```sh
pnpm --dir ~/.dsh/profiles/web exec dsh-openai-codex-auth status
pnpm --dir ~/.dsh/profiles/web exec dsh-openai-codex-auth logout
```

An existing pi credential can be copied once into DSH-owned storage:

```sh
pnpm --dir ~/.dsh/profiles/web exec dsh-openai-codex-auth import-pi
```

`import-pi` reads only the `openai-codex` entry from `~/.pi/agent/auth.json`; `--from PATH` selects another source and `--force` replaces an existing DSH credential. Runtime requests never read or modify the source, so Pi is unnecessary after import. Import copies a rotating refresh token: use DSH as the account's credential owner afterward, or expect the source application to require another login after either copy refreshes.

## Configuration and storage

The bundle inserts this plugin configuration and selects `openai-codex/gpt-5.4` as the deployment default for subsequently created Agents:

```yaml
- id: llm-openai-codex
  name: '@deepseek-ai/dsh-llm-openai-codex'
  config:
    authFile: !!js dshHomePath('openai-codex', 'auth.json')
```

`authFile` is required when mounting the plugin directly. The command defaults to the same `$DSH_HOME/openai-codex/auth.json` path and accepts `--auth-file PATH` for another composition.

On POSIX, the versioned JSON file is created with mode `0600` under `0700` directories; reads reject symlinks, non-regular files, another account's file, wider permissions, malformed JSON, unsupported versions, and incomplete OAuth credentials. Every credential commit holds one cross-process writer lock across disk re-read, any refresh exchange, and atomic replacement. The interactive OAuth exchange precedes its commit, so concurrent login and logout use last-commit-wins ordering. A failed refresh or write leaves the last complete document in place. Token values do not enter settings, session logs, model messages, status output, or diagnostics.

ChatGPT subscription OAuth is distinct from `OPENAI_API_KEY` and OpenAI API billing. This provider uses the ChatGPT Codex endpoint and account represented by the OAuth login.

## Model Experience

### Provider request

#### What the model sees

The selected Codex model receives the same system prompt, history, tools, attachments, and supported generation options that `dsh-llm-pi-ai` sends for its catalog route. This package adds no model-visible text. OAuth resolution and refresh happen before the provider request and are not logged into the session.

#### Token effect

The package adds no prompt tokens. Provider tokenization determines the exact input count.

#### KV Cache effect

The package does not alter cache identity. The selected model, recorded conversation, tool definitions, and `PiAiAdapter` replay behavior determine prefix reuse.

### Provider response

#### What the model sees

`PiAiAdapter` converts native Codex reasoning, text, tool calls, usage, replay metadata, and finish events into the Harness LLM stream. The dedicated provider does not run a second agent loop or Codex CLI tools.

#### Token effect

Generated content affects later model inputs only after the Harness loop records it. OAuth metadata never contributes tokens.

#### KV Cache effect

Recorded response content appends to the next request without changing its earlier reusable prefix. Credential refresh does not affect cache identity.

## Known Limitations and Deferred Work

- Authentication is a process-level command rather than a Models-page button; adding login/logout actions to the provider configuration API and Web UI remains separate work.
- The bundle selects `gpt-5.4` from the pi-ai catalog pinned by this release. A later catalog may add models, but changing the deployment default remains an explicit bundle update or user model selection.
- Windows exposes neither POSIX modes nor `getuid()` through Node, so the store verifies only that the credential path is a regular file there and relies on the configured `$DSH_HOME` ACL. Deployments requiring account-isolated Windows storage must place `DSH_HOME` under an ACL restricted to that account.
- The writer lock times out rather than deleting an existing lock. A process killed while holding it can require operator removal of the adjacent `.lock` file after confirming no writer remains.
- Token refresh depends on OpenAI's OAuth endpoints and subscription eligibility. Provider-side account or entitlement failures are reported as authentication/request failures without exposing response bodies that may contain credentials.
