/**
 * Persistent OAuth storage for the OpenAI Codex provider.
 * @module @deepseek-ai/dsh-llm-openai-codex/store
 */

import { lstat, mkdir, readFile, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { Credential, CredentialInfo, CredentialStore, OAuthCredential } from '@earendil-works/pi-ai'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { expandHomePath } from '@deepseek-ai/dsh-home-paths'

/** Provider id owned by this credential store and adapter. */
export const OPENAI_CODEX_PROVIDER = 'openai-codex'
/** Current on-disk document version. */
export const CODEX_AUTH_FORMAT_VERSION = 1

interface AuthDocument {
  formatVersion: typeof CODEX_AUTH_FORMAT_VERSION
  credential: OAuthCredential
}

/** Detached credential clone so callers cannot mutate the persisted view. */
function cloneCredential(credential: OAuthCredential): OAuthCredential {
  return structuredClone(credential)
}

/** Assert that a value is a non-empty string. */
function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/**
 * Parse one canonical pi-ai OAuth credential without exposing secret fields in diagnostics.
 * @param value - untrusted credential value.
 * @param subject - safe diagnostic name for the source.
 * @returns a detached, validated OAuth credential.
 */
export function parseOAuthCredential(value: unknown, subject: string): OAuthCredential {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${subject} must be an OAuth credential object`)
  }
  const candidate = value as Record<string, unknown>
  if (candidate.type !== 'oauth'
    || !nonEmptyString(candidate.access)
    || !nonEmptyString(candidate.refresh)
    || typeof candidate.expires !== 'number'
    || !Number.isSafeInteger(candidate.expires)
    || candidate.expires <= 0) {
    throw new Error(`${subject} is not a valid OAuth credential`)
  }
  return cloneCredential(candidate as OAuthCredential)
}

/** Enforce regular-file identity and the owner-only metadata Node exposes on POSIX. */
async function assertPrivateRegularFile(filename: string): Promise<void> {
  const stat = await lstat(filename)
  if (!stat.isFile()) throw new Error(`OpenAI Codex credential path is not a regular file: ${filename}`)
  if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
    throw new Error(`OpenAI Codex credential file must be owner-only (mode 0600): ${filename}`)
  }
  /* v8 ignore next -- changing file ownership requires a privileged cross-account fixture */
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
    throw new Error(`OpenAI Codex credential file is owned by another account: ${filename}`)
  }
}

/** Read and validate a DSH-owned auth document; absence means signed out. */
async function readDocument(filename: string): Promise<AuthDocument | undefined> {
  try {
    await assertPrivateRegularFile(filename)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(filename, 'utf8'))
  } catch (error) {
    throw new Error(`OpenAI Codex credential file is not valid JSON: ${filename}`, { cause: error })
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`OpenAI Codex credential file has an invalid document: ${filename}`)
  }
  const document = parsed as Record<string, unknown>
  const keys = Object.keys(document).sort()
  if (keys.length !== 2 || keys[0] !== 'credential' || keys[1] !== 'formatVersion') {
    throw new Error(`OpenAI Codex credential file has unsupported fields: ${filename}`)
  }
  if (document.formatVersion !== CODEX_AUTH_FORMAT_VERSION) {
    throw new Error(`OpenAI Codex credential file has unsupported formatVersion: ${filename}`)
  }
  return {
    formatVersion: CODEX_AUTH_FORMAT_VERSION,
    credential: parseOAuthCredential(document.credential, `OpenAI Codex credential file ${filename}`),
  }
}

/** Write one complete auth document with owner-only POSIX creation modes. */
async function writeDocument(filename: string, credential: OAuthCredential): Promise<void> {
  const document: AuthDocument = {
    formatVersion: CODEX_AUTH_FORMAT_VERSION,
    credential: cloneCredential(credential),
  }
  await writeFileAtomic(filename, `${JSON.stringify(document, null, 2)}\n`, { mode: 0o600, dirMode: 0o700 })
}

/**
 * A pi-ai credential store dedicated to `openai-codex`. Every mutation holds
 * one cross-process writer lock across disk reconciliation, token refresh, and
 * atomic commit, so a rotated refresh token cannot be overwritten by a stale writer.
 */
export class OpenAICodexCredentialStore implements CredentialStore {
  /** Absolute path of the DSH-owned credential document. */
  readonly filename: string
  private pending: Promise<void> = Promise.resolve()

  /** @param filename - DSH-owned credential document; `~` is expanded. */
  constructor(filename: string) {
    this.filename = resolve(expandHomePath(filename))
  }

  /** Serialize operations in this process before entering the cross-process lock. */
  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation, operation)
    this.pending = result.then(() => {}, () => {})
    return result
  }

  /** @returns a detached stored credential, or undefined for another provider or signed-out state. */
  async read(providerId: string): Promise<Credential | undefined> {
    if (providerId !== OPENAI_CODEX_PROVIDER) return undefined
    const document = await readDocument(this.filename)
    return document === undefined ? undefined : cloneCredential(document.credential)
  }

  /** @returns non-secret metadata for the stored credential. */
  async list(): Promise<readonly CredentialInfo[]> {
    return await readDocument(this.filename) === undefined
      ? []
      : [{ providerId: OPENAI_CODEX_PROVIDER, type: 'oauth' }]
  }

  /**
   * Run a serialized read-modify-write for the owned provider.
   * @param providerId - must be `openai-codex`.
   * @param update - callback that may refresh or replace the current credential.
   * @returns the committed credential, or the unchanged credential when the callback returns undefined.
   */
  modify(
    providerId: string,
    update: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined> {
    if (providerId !== OPENAI_CODEX_PROVIDER) {
      return Promise.reject(new Error(`OpenAI Codex credential store does not own provider: ${providerId}`))
    }
    return this.enqueue(async () => {
      await mkdir(dirname(this.filename), { recursive: true, mode: 0o700 })
      return withFileLock(this.filename, async () => {
        const current = (await readDocument(this.filename))?.credential
        const next = await update(current === undefined ? undefined : cloneCredential(current))
        if (next === undefined) return current === undefined ? undefined : cloneCredential(current)
        const credential = parseOAuthCredential(next, 'OpenAI Codex credential update')
        await writeDocument(this.filename, credential)
        return cloneCredential(credential)
      })
    })
  }

  /** Remove the owned credential while serialized against refresh and login. */
  async delete(providerId: string): Promise<void> {
    if (providerId !== OPENAI_CODEX_PROVIDER) return
    await this.enqueue(async () => {
      await mkdir(dirname(this.filename), { recursive: true, mode: 0o700 })
      await withFileLock(this.filename, async () => {
        await readDocument(this.filename)
        await rm(this.filename, { force: true })
      })
    })
  }
}

/**
 * Copy one canonical credential from a pi auth document into the DSH-owned store.
 * The source is read once and is never used by runtime authentication or refresh.
 * @param source - pi auth.json path.
 * @param destination - destination store.
 * @param force - whether to replace an existing DSH credential.
 */
export async function importPiCredential(
  source: string,
  destination: OpenAICodexCredentialStore,
  force: boolean,
): Promise<void> {
  const filename = resolve(expandHomePath(source))
  await assertPrivateRegularFile(filename)
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(filename, 'utf8'))
  } catch (error) {
    throw new Error(`Pi credential file is not valid JSON: ${filename}`, { cause: error })
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Pi credential file has an invalid document: ${filename}`)
  }
  const credential = parseOAuthCredential(
    (parsed as Record<string, unknown>)[OPENAI_CODEX_PROVIDER],
    `Pi credential file ${filename} entry ${OPENAI_CODEX_PROVIDER}`,
  )
  await destination.modify(OPENAI_CODEX_PROVIDER, (current) => {
    if (current !== undefined && !force) {
      throw new Error('OpenAI Codex credential already exists; pass --force to replace it')
    }
    return Promise.resolve(credential)
  })
}
