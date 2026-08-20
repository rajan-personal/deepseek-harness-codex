import { mkdir, writeFile } from 'node:fs/promises'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AuthInteraction, OAuthCredential } from '@earendil-works/pi-ai'
import {
  CodexAuthCliError,
  defaultAuthCliDependencies,
  defaultCodexAuthFile,
  runAuthCli,
} from '../src/cli.ts'
import type { AuthCliDependencies } from '../src/cli.ts'
import { OPENAI_CODEX_PROVIDER } from '../src/store.ts'

function credential(expires = Date.now() + 60_000): OAuthCredential {
  return { type: 'oauth', access: 'access', refresh: 'refresh', expires, accountId: 'account' }
}

async function fixture(): Promise<{ authFile: string; output: string[]; dependencies: AuthCliDependencies }> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-codex-cli-'))
  const authFile = join(root, 'auth.json')
  const output: string[] = []
  return {
    authFile,
    output,
    dependencies: {
      output: { write: (text) => { output.push(text) } },
      openUrl: vi.fn(() => Promise.resolve()),
      question: vi.fn(() => Promise.resolve('manual-code')),
      login: vi.fn(),
    },
  }
}

async function writeAuth(authFile: string, value: OAuthCredential): Promise<void> {
  await mkdir(join(authFile, '..'), { recursive: true })
  await writeFile(authFile, JSON.stringify({ formatVersion: 1, credential: value }), { mode: 0o600 })
}

describe('runAuthCli', () => {
  it('prints help for an empty command or --help', async () => {
    const first = await fixture()
    await expect(runAuthCli([], first.dependencies)).resolves.toBe(0)
    expect(first.output.join('')).toContain('Usage:')
    const second = await fixture()
    await expect(runAuthCli(['--help'], second.dependencies)).resolves.toBe(0)
    expect(second.output.join('')).toContain('import-pi')
  })

  it('returns signed-out, valid, and refresh-required status without secrets', async () => {
    const state = await fixture()
    await runAuthCli(['status', '--auth-file', state.authFile], state.dependencies)
    expect(state.output.pop()).toBe('OpenAI Codex: signed out\n')
    await writeAuth(state.authFile, credential())
    await runAuthCli(['status', '--auth-file', state.authFile], state.dependencies)
    expect(state.output.pop()).toBe('OpenAI Codex: signed in (valid)\n')
    await writeAuth(state.authFile, credential(Date.now() - 1))
    await runAuthCli(['status', '--auth-file', state.authFile], state.dependencies)
    expect(state.output.pop()).toBe('OpenAI Codex: signed in (refresh required on next request)\n')
    expect(state.output.join('')).not.toContain('access')
  })

  it('logs out through the store', async () => {
    const state = await fixture()
    await writeAuth(state.authFile, credential())
    await expect(runAuthCli(['logout', '--auth-file', state.authFile], state.dependencies)).resolves.toBe(0)
    expect(state.output.pop()).toBe('OpenAI Codex: signed out\n')
    await runAuthCli(['status', '--auth-file', state.authFile], state.dependencies)
    expect(state.output.pop()).toBe('OpenAI Codex: signed out\n')
  })

  it('imports the pi credential with explicit source and force options', async () => {
    const state = await fixture()
    const source = join(state.authFile, '..', 'pi.json')
    await writeFile(source, JSON.stringify({ [OPENAI_CODEX_PROVIDER]: credential() }), { mode: 0o600 })
    await expect(runAuthCli([
      'import-pi', '--from', source, '--auth-file', state.authFile,
    ], state.dependencies)).resolves.toBe(0)
    expect(state.output.pop()).toContain('imported one credential')
    await expect(runAuthCli([
      'import-pi', '--from', source, '--force', '--auth-file', state.authFile,
    ], state.dependencies)).resolves.toBe(0)
  })

  it.each([
    ['browser', 'browser'],
    ['device-code', 'device_code'],
  ] as const)('runs %s login through pi-ai interaction id %s', async (method, expectedId) => {
    const state = await fixture()
    state.dependencies.login = vi.fn(async (_store, interaction: AuthInteraction) => {
      await expect(interaction.prompt({
        type: 'select', message: 'method', options: [],
      })).resolves.toBe(expectedId)
      interaction.notify({ type: 'auth_url', url: 'https://auth.test/browser' })
      interaction.notify({
        type: 'device_code', userCode: 'ABCD', verificationUri: 'https://auth.test/device',
      })
      interaction.notify({ type: 'info', message: 'Info' })
      interaction.notify({ type: 'progress', message: 'Progress' })
      await expect(interaction.prompt({ type: 'manual_code', message: 'paste' })).resolves.toBe('manual-code')
    })
    await expect(runAuthCli([
      'login', '--method', method, '--auth-file', state.authFile,
    ], state.dependencies)).resolves.toBe(0)
    expect(state.dependencies.openUrl).toHaveBeenCalledTimes(2)
    expect(state.dependencies.question).toHaveBeenCalledWith('paste', undefined)
    expect(state.output.join('')).toContain('signed in')
  })

  it('prints manual instructions when the host browser cannot open', async () => {
    const state = await fixture()
    state.dependencies.openUrl = vi.fn(() => Promise.reject(new Error('no desktop')))
    state.dependencies.login = vi.fn(async (_store, interaction: AuthInteraction) => {
      interaction.notify({ type: 'auth_url', url: 'https://auth.test' })
      interaction.notify({
        type: 'device_code', userCode: 'ABCD', verificationUri: 'https://auth.test/device',
      })
    })
    await runAuthCli(['login', '--auth-file', state.authFile], state.dependencies)
    expect(state.output.join('').match(/could not be opened automatically/g)).toHaveLength(2)
  })

  it('rejects secret prompts and wraps login failures without provider details', async () => {
    const state = await fixture()
    state.dependencies.login = vi.fn(async (_store, interaction: AuthInteraction) => {
      await interaction.prompt({ type: 'secret', message: 'secret' })
    })
    await expect(runAuthCli(['login', '--auth-file', state.authFile], state.dependencies))
      .rejects.toThrow('OpenAI Codex login failed')
    state.dependencies.login = vi.fn(() => Promise.reject(new Error('token=do-not-print')))
    const failure = runAuthCli(['login', '--auth-file', state.authFile], state.dependencies)
    await expect(failure).rejects.toBeInstanceOf(CodexAuthCliError)
    await expect(failure).rejects.not.toThrow(/do-not-print/)
  })

  it('rejects invalid methods, commands, option syntax, and extra positionals', async () => {
    const state = await fixture()
    await expect(runAuthCli(['login', '--method', 'magic'], state.dependencies)).rejects.toThrow(/browser or device-code/)
    await expect(runAuthCli(['unknown'], state.dependencies)).rejects.toThrow(/Unknown command/)
    await expect(runAuthCli(['status', 'extra'], state.dependencies)).rejects.toThrow(/exactly one command/)
    await expect(runAuthCli(['--unknown'], state.dependencies)).rejects.toThrow(/Invalid arguments/)
  })
})

describe('default auth CLI configuration', () => {
  it('uses the DSH home and provides every process dependency', () => {
    expect(defaultCodexAuthFile()).toMatch(/openai-codex[/\\]auth\.json$/)
    const dependencies = defaultAuthCliDependencies()
    expect(dependencies.output).toBeDefined()
    expect(dependencies.openUrl).toBeTypeOf('function')
    expect(dependencies.question).toBeTypeOf('function')
    expect(dependencies.login).toBeTypeOf('function')
  })
})
