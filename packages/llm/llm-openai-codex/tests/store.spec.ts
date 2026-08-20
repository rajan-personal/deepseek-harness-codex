import { chmod, lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import type { OAuthCredential } from '@earendil-works/pi-ai'
import {
  CODEX_AUTH_FORMAT_VERSION,
  importPiCredential,
  OpenAICodexCredentialStore,
  OPENAI_CODEX_PROVIDER,
  parseOAuthCredential,
} from '../src/store.ts'

function credential(suffix = 'a', expires = Date.now() + 60_000): OAuthCredential {
  return {
    type: 'oauth',
    access: `access-${suffix}`,
    refresh: `refresh-${suffix}`,
    expires,
    accountId: `account-${suffix}`,
  }
}

async function fixture(): Promise<{ root: string; file: string; store: OpenAICodexCredentialStore }> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-codex-store-'))
  const file = join(root, 'private', 'auth.json')
  return { root, file, store: new OpenAICodexCredentialStore(file) }
}

describe('OpenAICodexCredentialStore', () => {
  it('represents absence and ignores provider ids it does not own', async () => {
    const { store } = await fixture()
    await expect(store.read(OPENAI_CODEX_PROVIDER)).resolves.toBeUndefined()
    await expect(store.read('other')).resolves.toBeUndefined()
    await expect(store.list()).resolves.toEqual([])
    await expect(store.modify(OPENAI_CODEX_PROVIDER, async () => undefined)).resolves.toBeUndefined()
    await expect(store.delete('other')).resolves.toBeUndefined()
    await expect(store.modify('other', async () => credential())).rejects.toThrow(/does not own provider/)
  })

  it('writes owner-only JSON and returns detached credentials', async () => {
    const { file, store } = await fixture()
    const source = credential()
    const committed = await store.modify(OPENAI_CODEX_PROVIDER, async () => source)
    expect(committed).toEqual(source)
    expect(committed).not.toBe(source)
    expect((await lstat(file)).mode & 0o777).toBe(0o600)
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      formatVersion: CODEX_AUTH_FORMAT_VERSION,
      credential: source,
    })
    await expect(store.list()).resolves.toEqual([{ providerId: OPENAI_CODEX_PROVIDER, type: 'oauth' }])
    const first = await store.read(OPENAI_CODEX_PROVIDER) as OAuthCredential
    first.access = 'mutated'
    await expect(store.read(OPENAI_CODEX_PROVIDER)).resolves.toMatchObject({ access: 'access-a' })
  })

  it('keeps the current credential when modify returns undefined', async () => {
    const { store } = await fixture()
    await store.modify(OPENAI_CODEX_PROVIDER, async () => credential())
    await expect(store.modify(OPENAI_CODEX_PROVIDER, async (current) => {
      expect(current).toMatchObject({ access: 'access-a' })
      return undefined
    })).resolves.toMatchObject({ access: 'access-a' })
  })

  it('serializes concurrent stores around the disk re-read', async () => {
    const { file, store } = await fixture()
    const second = new OpenAICodexCredentialStore(file)
    await store.modify(OPENAI_CODEX_PROVIDER, async () => credential('first'))
    const seen: string[] = []
    let entered: () => void = () => {}
    const enteredPromise = new Promise<void>((resolve) => { entered = resolve })
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    const first = store.modify(OPENAI_CODEX_PROVIDER, async (current) => {
      seen.push((current as OAuthCredential).access)
      entered()
      await held
      return credential('one')
    })
    await enteredPromise
    const next = second.modify(OPENAI_CODEX_PROVIDER, async (current) => {
      seen.push((current as OAuthCredential).access)
      return credential('two')
    })
    release()
    await Promise.all([first, next])
    expect(seen).toEqual(['access-first', 'access-one'])
    await expect(store.read(OPENAI_CODEX_PROVIDER)).resolves.toMatchObject({ access: 'access-two' })
  })

  it('deletes the credential while retaining a usable store', async () => {
    const { store } = await fixture()
    await store.modify(OPENAI_CODEX_PROVIDER, async () => credential())
    await store.delete(OPENAI_CODEX_PROVIDER)
    await expect(store.read(OPENAI_CODEX_PROVIDER)).resolves.toBeUndefined()
    await store.modify(OPENAI_CODEX_PROVIDER, async () => credential('again'))
    await expect(store.read(OPENAI_CODEX_PROVIDER)).resolves.toMatchObject({ access: 'access-again' })
  })

  it('refuses malformed, unsupported, unsafe, and invalid documents', async () => {
    const { file, store } = await fixture()
    await mkdir(join(file, '..'), { recursive: true })
    await writeFile(file, '{', { mode: 0o600 })
    await expect(store.read(OPENAI_CODEX_PROVIDER)).rejects.toThrow(/not valid JSON/)
    await writeFile(file, '[]', { mode: 0o600 })
    await expect(store.read(OPENAI_CODEX_PROVIDER)).rejects.toThrow(/invalid document/)
    await writeFile(file, JSON.stringify({ formatVersion: 2, credential: credential() }), { mode: 0o600 })
    await expect(store.read(OPENAI_CODEX_PROVIDER)).rejects.toThrow(/unsupported formatVersion/)
    await writeFile(file, JSON.stringify({ formatVersion: 1, credential: credential(), extra: true }), { mode: 0o600 })
    await expect(store.read(OPENAI_CODEX_PROVIDER)).rejects.toThrow(/unsupported fields/)
    await writeFile(file, JSON.stringify({ formatVersion: 1, credential: { type: 'oauth' } }), { mode: 0o600 })
    await expect(store.read(OPENAI_CODEX_PROVIDER)).rejects.toThrow(/not a valid OAuth credential/)
    if (process.platform !== 'win32') {
      await writeFile(file, JSON.stringify({ formatVersion: 1, credential: credential() }), { mode: 0o600 })
      await chmod(file, 0o644)
      await expect(store.read(OPENAI_CODEX_PROVIDER)).rejects.toThrow(/owner-only/)
    }
  })

  it('refuses directories and invalid callback credentials', async () => {
    const { root } = await fixture()
    const directoryStore = new OpenAICodexCredentialStore(join(root, 'directory'))
    await mkdir(directoryStore.filename)
    await expect(directoryStore.read(OPENAI_CODEX_PROVIDER)).rejects.toThrow(/not a regular file/)
    const { store } = await fixture()
    await expect(store.modify(OPENAI_CODEX_PROVIDER, async () => ({ type: 'oauth' } as OAuthCredential)))
      .rejects.toThrow(/not a valid OAuth credential/)
  })
})

describe('parseOAuthCredential', () => {
  it('rejects non-objects and every missing canonical field', () => {
    for (const value of [null, [], 'x', {},
      { type: 'api_key', access: 'a', refresh: 'r', expires: 1 },
      { type: 'oauth', access: '', refresh: 'r', expires: 1 },
      { type: 'oauth', access: 'a', refresh: '', expires: 1 },
      { type: 'oauth', access: 'a', refresh: 'r', expires: 0 },
      { type: 'oauth', access: 'a', refresh: 'r', expires: 1.5 }]) {
      expect(() => parseOAuthCredential(value, 'fixture')).toThrow()
    }
  })
})

describe('importPiCredential', () => {
  it('copies once, refuses overwrite, and permits explicit replacement', async () => {
    const { root, store } = await fixture()
    const source = join(root, 'pi-auth.json')
    await writeFile(source, JSON.stringify({ [OPENAI_CODEX_PROVIDER]: credential('pi') }), { mode: 0o600 })
    await importPiCredential(source, store, false)
    await expect(store.read(OPENAI_CODEX_PROVIDER)).resolves.toMatchObject({ access: 'access-pi' })
    await writeFile(source, JSON.stringify({ [OPENAI_CODEX_PROVIDER]: credential('new') }), { mode: 0o600 })
    await expect(importPiCredential(source, store, false)).rejects.toThrow(/already exists/)
    await importPiCredential(source, store, true)
    await expect(store.read(OPENAI_CODEX_PROVIDER)).resolves.toMatchObject({ access: 'access-new' })
  })

  it('rejects invalid source documents and missing provider entries', async () => {
    const { root, store } = await fixture()
    const source = join(root, 'pi-auth.json')
    await writeFile(source, '{', { mode: 0o600 })
    await expect(importPiCredential(source, store, false)).rejects.toThrow(/not valid JSON/)
    await writeFile(source, '[]', { mode: 0o600 })
    await expect(importPiCredential(source, store, false)).rejects.toThrow(/invalid document/)
    await writeFile(source, '{}', { mode: 0o600 })
    await expect(importPiCredential(source, store, false)).rejects.toThrow(/must be an OAuth credential object/)
  })
})
