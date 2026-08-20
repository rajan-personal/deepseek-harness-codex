import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { afterEach, describe, expect, it } from 'vitest'

const bin = fileURLToPath(new URL('../lib/bin.js', import.meta.url))
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe.skipIf(!existsSync(bin))('OpenAI Codex built auth bin', () => {
  it('runs the published entry without Pi Coding Agent', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-codex-built-bin-'))
    roots.push(root)
    const result = await execa(process.execPath, [bin, 'status', '--auth-file', join(root, 'auth.json')], {
      reject: false,
      timeout: 10_000,
    })
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toBe('OpenAI Codex: signed out')
    expect(result.stderr).toBe('')
  })
})
