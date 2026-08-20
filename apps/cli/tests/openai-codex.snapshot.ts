/** Assembled keyless snapshot for the optional ChatGPT OAuth Codex bundle. */

import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

const binScript = fileURLToPath(new URL('./fixtures/openai-codex/snapshot.ts', import.meta.url))
const configPath = fileURLToPath(new URL('./fixtures/openai-codex/cordis.yml', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../tsconfig.json', import.meta.url))

describe('OpenAI Codex assembled snapshot', () => {
  it('registers the subscription route and makes its catalog model the deployment default', async () => {
    const result = await runLoaderSmoke({
      label: 'OpenAI Codex bundle snapshot',
      tempDirPrefix: 'headless-snapshot-openai-codex-',
      binScript,
      libBinScript: binScript,
      configPath,
      tsconfigPath,
    })

    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toMatchInlineSnapshot(`
      {
        "model": {
          "id": "gpt-5.4",
          "inputModalities": [
            "text",
            "image",
          ],
          "name": "GPT-5.4",
          "provider": "openai-codex",
          "reasoningEfforts": [
            "off",
            "minimal",
            "low",
            "medium",
            "high",
            "xhigh",
          ],
        },
        "provider": {
          "id": "openai-codex",
          "name": "OpenAI Codex (ChatGPT subscription)",
        },
        "selection": {
          "model": "gpt-5.4",
          "provider": "openai-codex",
        },
      }
    `)
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
