#!/usr/bin/env node
/** Standalone OpenAI Codex OAuth command. */

import { CodexAuthCliError, runAuthCli } from './cli.ts'

try {
  process.exitCode = await runAuthCli(process.argv.slice(2))
} catch (error) {
  const message = error instanceof CodexAuthCliError
    ? error.message
    : 'OpenAI Codex authentication failed'
  process.stderr.write(`dsh-openai-codex-auth: ${message}\n`)
  process.exitCode = 1
}
