import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import * as OpenAICodexProvider from '../src/index.ts'
import { Config } from '../src/index.ts'

async function harness(): Promise<{ ctx: Context; authFile: string }> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-codex-plugin-'))
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  const authFile = join(root, 'auth.json')
  await ctx.plugin(OpenAICodexProvider, { authFile })
  return { ctx, authFile }
}

describe('OpenAI Codex provider plugin', () => {
  it('registers only the Codex catalog', async () => {
    const { ctx } = await harness()
    expect(ctx.llm.listProviders()).toContainEqual({
      id: 'openai-codex',
      name: 'OpenAI Codex (ChatGPT subscription)',
    })
    const models = await ctx.llm.listModels('openai-codex')
    expect(models.map(model => model.id)).toContain('gpt-5.4')
  })

  it('requires an explicit DSH-owned credential path', () => {
    expect(() => Config({} as never)).toThrow(/authFile/)
  })
})

describe('optional profile bundle', () => {
  it('mounts the provider and selects the catalog-pinned primary model', async () => {
    const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
    const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
      dsh: { bundle: { patch: string } }
      dependencies: Record<string, string>
    }
    expect(manifest.dsh.bundle.patch).toBe('./cordis.patch.yml')
    expect(manifest.dependencies).not.toHaveProperty('@earendil-works/pi-coding-agent')
    expect(patch).toContain('provider: openai-codex\n    model: gpt-5.4')
    expect(patch).toContain("name: '@deepseek-ai/dsh-llm-openai-codex'")
  })
})
