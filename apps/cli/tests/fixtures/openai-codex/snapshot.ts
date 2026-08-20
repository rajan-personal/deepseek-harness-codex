import { fileURLToPath } from 'node:url'
import { boot, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'

const overlayPath = process.argv[2]
if (overlayPath === undefined) throw new Error('OpenAI Codex snapshot requires an overlay path')
const rootConfigPath = fileURLToPath(new URL('../../../../../packages/bundle/base/tests/fixtures/root.cordis.yml', import.meta.url))
const basePatchPath = fileURLToPath(new URL('../../../../../packages/bundle/base/cordis.patch.yml', import.meta.url))
const codexPatchPath = fileURLToPath(new URL('../../../../../packages/llm/llm-openai-codex/cordis.patch.yml', import.meta.url))
const ctx = await boot('openai-codex-snapshot', rootConfigPath, [
  ...loadOverlayPatches('openai-codex-snapshot', basePatchPath),
  ...loadOverlayPatches('openai-codex-snapshot', codexPatchPath),
  ...loadOverlayPatches('openai-codex-snapshot', overlayPath),
])

try {
  const selection = ctx.agentDefaultModel.currentSelection()
  const model = await ctx.llm.resolveModelInfo(selection.provider, selection.model)
  process.stdout.write(`${JSON.stringify({
    provider: ctx.llm.listProviders().find(entry => entry.id === selection.provider),
    selection,
    model: {
      provider: model.provider,
      id: model.id,
      name: model.name,
      inputModalities: model.inputModalities,
      reasoningEfforts: model.reasoning?.efforts.map(effort => String(effort.id)),
    },
  })}\n`)
} finally {
  await ctx.fiber.dispose()
}
