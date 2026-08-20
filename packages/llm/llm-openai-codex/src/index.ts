/**
 * ChatGPT OAuth-backed `openai-codex` provider for the Harness LLM registry.
 * @module @deepseek-ai/dsh-llm-openai-codex
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { PiAiAdapter, resolveProfiles } from '@deepseek-ai/dsh-llm-pi-ai'
import { OpenAICodexCredentialStore, OPENAI_CODEX_PROVIDER } from './store.ts'

/** Cordis plugin name. */
export const name = 'llm-openai-codex'
/** Services required by the provider plugin. */
export const inject = ['llm']

/** Plugin configuration. */
export interface Config {
  /** DSH-owned OAuth credential file. */
  authFile: string
}

/** Runtime configuration schema. */
export const Config: z<Config> = z.object({
  authFile: z.string().required(),
})

/** Register the OAuth-authenticated Codex catalog route. */
export function apply(ctx: Context, config: Config): void {
  const credentials = new OpenAICodexCredentialStore(config.authFile)
  const profiles = resolveProfiles({
    [OPENAI_CODEX_PROVIDER]: { displayName: 'OpenAI Codex (ChatGPT subscription)' },
  })
  const adapter = new PiAiAdapter({
    profiles: () => profiles,
    credentials,
    /* v8 ignore next -- OAuth resolution belongs to the injected store, so no API-key branch exists */
    resolveApiKey: () => Promise.resolve(undefined),
    /* v8 ignore next -- attachment lookup is exercised by PiAiAdapter's own conversion tests */
    resolveAttachments: () => ctx.get('attachments'),
  })
  ctx.effect(() => ctx.llm.registerAdapter([OPENAI_CODEX_PROVIDER], adapter))
}

export { OpenAICodexCredentialStore, OPENAI_CODEX_PROVIDER } from './store.ts'
