# Agent Note: Standalone OpenAI Codex OAuth provider

Status: implemented

English | [中文](2026-08-20-standalone-openai-codex-oauth.zh.md)

## Problem

The pi-ai catalog includes the ChatGPT subscription-backed `openai-codex` provider, but the generic `dsh-llm-pi-ai` plugin owns only API-key references. Its `Models` collections have no persistent OAuth credential store or login operation, so the Models directory correctly withholds this OAuth-only route. Supplying a copied access token as `apiKeyEnv` works only until expiry and cannot safely rotate a refresh token.

The official Codex app-server integration cannot fill this role. It owns a complete agent runtime and tool loop, while a primary Harness LLM must preserve Harness request assembly, tool execution, session logging, replay, cancellation, and stream events.

## Decision

`@deepseek-ai/dsh-llm-openai-codex` is an optional Profile Bundle and dedicated LLM provider. It registers only `openai-codex`, selects `gpt-5.4` as the bundle's default model, and reuses `PiAiAdapter` for the complete request and response path. `PiAiAdapter` accepts an optional application-owned pi-ai `CredentialStore`; every immutable `Models` snapshot receives the same store instance, while the generic plugin continues to omit one and retains its API-key behavior and OAuth-directory withholding.

The package exposes the process-level `dsh-openai-codex-auth` command for browser or device-code login, status, logout, and explicit one-time import from pi's compatible `openai-codex` entry. Login uses pi-ai's provider-owned OAuth implementation. Runtime code never discovers or reads `~/.pi/agent/auth.json` or `~/.codex/auth.json`.

## Credential persistence

The provider stores one versioned canonical OAuth credential at `$DSH_HOME/openai-codex/auth.json` by default. On POSIX, the file is mode `0600` under `0700` directories. Reads reject symlinks, non-regular files, another account's file, wider POSIX permissions, malformed JSON, unsupported versions, and incomplete credentials without including token values in diagnostics. Node exposes neither comparable mode bits nor `getuid()` on Windows, so that platform relies on the deployment's `$DSH_HOME` ACL rather than claiming an owner-only check.

Every credential mutation is serialized in-process and through the shared atomic-write file lock. The operation re-reads the document after acquiring the lock and retains lock ownership while pi-ai's refresh callback exchanges a rotated token, then commits the complete document by same-directory atomic rename. The interactive OAuth exchange occurs before the login commit; a concurrent login and logout therefore use last-commit-wins ordering. A failed callback or write leaves the last complete credential unchanged. Status and diagnostics expose no access or refresh token.

## Alternatives considered

**Use Pi Coding Agent's `ModelRuntime` and auth file at runtime.** This proved the provider path locally, including locked refresh, but installed a large unrelated application dependency and required an earlier pi login. It also made another application's state part of Harness runtime availability.

**Read the Codex CLI's `~/.codex/auth.json`.** That is another product's private on-disk format and lock protocol. Two processes refreshing the same rotating token could overwrite the winner, and a format change would break Harness without an API change. The explicit pi import is one-way and format-validated; there is no shared runtime ownership.

**Wrap Codex app-server as an `LlmAdapter`.** App-server executes its own tools, permissions, and agent loop and exposes a terminal answer rather than the Harness stream contract. Treating it as a raw model would bypass model-visible logging and tool ownership; it remains a subagent provider.

**Add OAuth fields to `.credentials.yaml`.** The credential seam resolves flat named strings and does not own structured expiry or transactional refresh. OAuth persistence stays with the provider that can hold the read-refresh-write lock.

## Consequences

A profile can use a ChatGPT subscription as its primary model without a DeepSeek or OpenAI API key and without Pi Coding Agent or Codex CLI at runtime. Existing generic pi-ai routes and API-key configuration remain unchanged. The optional bundle does not make subscription login a default requirement for every Harness installation. One-time import copies a rotating refresh token rather than transferring it, so DSH becomes the intended credential owner and the source application may require another login after either copy refreshes.

Authentication is currently a profile-local process command rather than a Models-page action. The Web UI can select and run the registered Codex route after login, but adding provider auth actions to the configuration API remains separate work. The atomic writer deliberately times out instead of guessing that an existing lock is orphaned, so operator recovery may be required after a process dies while holding the lock.

## Testing

Package tests cover POSIX owner-only persistence, strict durable parsing, mutation and deletion, cross-instance refresh serialization, explicit one-time import, secret-free status and failures, both OAuth interaction methods, bundle composition, and provider registration. A built-entry e2e test executes the published auth bin without Pi Coding Agent. The pi-ai adapter test proves an injected store authenticates requests after immutable profile snapshots are replaced, and an assembled keyless snapshot boots the optional bundle through the shipped app composition and pins its provider, catalog model, and deployment default. A real local Web session verifies the DSH-owned credential through the ChatGPT subscription without a DeepSeek credential.
