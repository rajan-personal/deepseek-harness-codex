/**
 * Process-level login, status, logout, and one-time import commands for Codex OAuth.
 * @module @deepseek-ai/dsh-llm-openai-codex/cli
 */

import { createInterface } from 'node:readline/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { stdin, stdout } from 'node:process'
import { createModels } from '@earendil-works/pi-ai'
import type { AuthEvent, AuthInteraction, AuthPrompt } from '@earendil-works/pi-ai'
import { openaiCodexProvider } from '@earendil-works/pi-ai/providers/openai-codex'
import { dshHomePath, expandHomePath } from '@deepseek-ai/dsh-home-paths'
import open from 'open'
import {
  importPiCredential,
  OpenAICodexCredentialStore,
  OPENAI_CODEX_PROVIDER,
} from './store.ts'

/** Supported interactive login methods. */
export type CodexLoginMethod = 'browser' | 'device-code'

/** Minimal terminal output accepted by the auth command. */
export interface AuthCliOutput {
  /** Write user-visible non-secret text. */
  write(text: string): unknown
}

/** Injectable process operations used by tests and alternative launchers. */
export interface AuthCliDependencies {
  /** Output stream. */
  output: AuthCliOutput
  /** Open an authorization URL in the host browser. */
  openUrl: (url: string) => Promise<void>
  /** Read one terminal answer, honoring cancellation. */
  question: (message: string, signal?: AbortSignal) => Promise<string>
  /** Run pi-ai's OAuth login and persist through the supplied store. */
  login: (store: OpenAICodexCredentialStore, interaction: AuthInteraction) => Promise<void>
}

/** Safe CLI error whose message may be printed without exposing provider responses. */
export class CodexAuthCliError extends Error {}

/**
 * Resolve the default credential path for this standalone provider.
 * @returns `$DSH_HOME/openai-codex/auth.json` as an absolute path.
 */
export function defaultCodexAuthFile(): string {
  return dshHomePath('openai-codex', 'auth.json')
}

/** Ask one question through a short-lived readline interface. */
/* v8 ignore start -- real terminal input and cancellation are exercised by the built auth-command smoke */
async function terminalQuestion(message: string, signal?: AbortSignal): Promise<string> {
  const terminal = createInterface({ input: stdin, output: stdout })
  try {
    return signal === undefined
      ? await terminal.question(`${message} `)
      : await terminal.question(`${message} `, { signal })
  } finally {
    terminal.close()
  }
}
/* v8 ignore stop */

/**
 * Create the production terminal, browser, and pi-ai login operations.
 * @returns process dependencies for {@link runAuthCli}.
 */
export function defaultAuthCliDependencies(): AuthCliDependencies {
  return {
    output: stdout,
    /* v8 ignore next -- opening a real desktop browser belongs to the built auth-command smoke */
    openUrl: async (url) => { await open(url, { wait: false }) },
    question: terminalQuestion,
    /* v8 ignore next -- provider OAuth network behavior is owned and tested by pi-ai */
    login: async (store, interaction) => {
      const models = createModels({ credentials: store })
      models.setProvider(openaiCodexProvider())
      await models.login(OPENAI_CODEX_PROVIDER, 'oauth', interaction)
    },
  }
}

/** Translate the public CLI spelling to pi-ai's provider-owned selection id. */
function loginMethodId(method: CodexLoginMethod): string {
  return method === 'device-code' ? 'device_code' : 'browser'
}

/** Build the OAuth interaction and a drain for browser-open attempts. */
function authInteraction(
  method: CodexLoginMethod,
  dependencies: AuthCliDependencies,
): { interaction: AuthInteraction; drain: () => Promise<void> } {
  const opens: Promise<void>[] = []
  const write = (text: string): void => { dependencies.output.write(`${text}\n`) }
  const prompt = async (request: AuthPrompt): Promise<string> => {
    if (request.type === 'select') return loginMethodId(method)
    if (request.type === 'secret') {
      throw new CodexAuthCliError('OpenAI Codex OAuth unexpectedly requested a secret in the terminal')
    }
    return dependencies.question(request.message, request.signal)
  }
  const notify = (event: AuthEvent): void => {
    switch (event.type) {
      case 'auth_url':
        write(`Open this URL to sign in with ChatGPT:\n${event.url}`)
        opens.push(dependencies.openUrl(event.url).catch(() => {
          write('The browser could not be opened automatically; use the URL above.')
        }))
        return
      case 'device_code':
        write(`Open ${event.verificationUri} and enter code ${event.userCode}`)
        opens.push(dependencies.openUrl(event.verificationUri).catch(() => {
          write('The browser could not be opened automatically; use the URL above.')
        }))
        return
      case 'info':
      case 'progress':
        write(event.message)
        return
    }
  }
  return {
    interaction: { prompt, notify },
    drain: async () => { await Promise.all(opens) },
  }
}

/** Print command help. */
function printHelp(output: AuthCliOutput): void {
  output.write(`Usage:
  dsh-openai-codex-auth login [--method browser|device-code] [--auth-file PATH]
  dsh-openai-codex-auth status [--auth-file PATH]
  dsh-openai-codex-auth logout [--auth-file PATH]
  dsh-openai-codex-auth import-pi [--from PATH] [--force] [--auth-file PATH]
`)
}

/**
 * Run the standalone auth command.
 * @param argv - arguments after the executable name.
 * @param dependencies - injected process operations.
 * @returns process exit code.
 */
export async function runAuthCli(
  argv: readonly string[],
  dependencies: AuthCliDependencies = defaultAuthCliDependencies(),
): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        'auth-file': { type: 'string' },
        method: { type: 'string' },
        from: { type: 'string' },
        force: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch {
    throw new CodexAuthCliError('Invalid arguments; run dsh-openai-codex-auth --help')
  }
  if (parsed.values.help === true || parsed.positionals.length === 0) {
    printHelp(dependencies.output)
    return 0
  }
  if (parsed.positionals.length !== 1) {
    throw new CodexAuthCliError('Expected exactly one command; run dsh-openai-codex-auth --help')
  }
  const authFileOption = parsed.values['auth-file']
  const authFile = expandHomePath(typeof authFileOption === 'string' ? authFileOption : defaultCodexAuthFile())
  const store = new OpenAICodexCredentialStore(authFile)
  const command = parsed.positionals[0]
  switch (command) {
    case 'status': {
      const credential = await store.read(OPENAI_CODEX_PROVIDER)
      if (credential?.type !== 'oauth') {
        dependencies.output.write('OpenAI Codex: signed out\n')
      } else {
        const state = credential.expires > Date.now() ? 'valid' : 'refresh required on next request'
        dependencies.output.write(`OpenAI Codex: signed in (${state})\n`)
      }
      return 0
    }
    case 'logout':
      await store.delete(OPENAI_CODEX_PROVIDER)
      dependencies.output.write('OpenAI Codex: signed out\n')
      return 0
    case 'import-pi': {
      const fromOption = parsed.values.from
      const source = expandHomePath(
        /* v8 ignore next -- the real default pi path is covered by the built one-time migration smoke */
        typeof fromOption === 'string' ? fromOption : join(homedir(), '.pi', 'agent', 'auth.json'),
      )
      await importPiCredential(source, store, parsed.values.force === true)
      dependencies.output.write('OpenAI Codex: imported one credential into DSH storage\n')
      return 0
    }
    case 'login': {
      const methodOption = parsed.values.method
      const rawMethod = typeof methodOption === 'string' ? methodOption : 'browser'
      if (rawMethod !== 'browser' && rawMethod !== 'device-code') {
        throw new CodexAuthCliError('--method must be browser or device-code')
      }
      const prepared = authInteraction(rawMethod, dependencies)
      try {
        await dependencies.login(store, prepared.interaction)
      } catch (error) {
        throw new CodexAuthCliError('OpenAI Codex login failed; retry or use --method device-code', { cause: error })
      } finally {
        await prepared.drain()
      }
      dependencies.output.write('OpenAI Codex: signed in\n')
      return 0
    }
    default:
      throw new CodexAuthCliError(`Unknown command "${command}"; run dsh-openai-codex-auth --help`)
  }
}
