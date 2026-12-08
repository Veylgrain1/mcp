#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import { Veylgrain, checkBudget } from './client.mjs'
import { mediaServer } from './tools.mjs'

// Resolve through symlinks before testing membership. Output parents must exist.
async function within(root, requested, output = false) {
  const parts = requested.split(/[\\/]/)
  if (parts.some(part => !part || part === '.' || part === '..' || /[<>:"|?*\u0000-\u001f]/.test(part) ||
      /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part)) || path.isAbsolute(requested)) {
    throw new Error('Use a relative filename under the configured directory.')
  }
  const base = await realpath(root)
  const target = path.resolve(base, ...parts)
  const resolved = output ? path.join(await realpath(path.dirname(target)), path.basename(target)) : await realpath(target)
  const relative = path.relative(base, resolved)
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('File is outside the configured directory.')
  return resolved
}

const env = process.env
const api = new Veylgrain()
const server = mediaServer(api, {
  create:Boolean(env.VEYLGRAIN_KEY?.trim() && env.VEYLGRAIN_ALLOW_GENERATION === '1'),
  creditLimit:env.VEYLGRAIN_MAX_CREDITS === undefined ? undefined : checkBudget(
    env.VEYLGRAIN_MAX_CREDITS.trim() ? Number(env.VEYLGRAIN_MAX_CREDITS) : NaN),
  uploadPath:env.VEYLGRAIN_KEY && env.VEYLGRAIN_INPUT_DIR && (name => within(env.VEYLGRAIN_INPUT_DIR, name)),
  savePath:env.VEYLGRAIN_KEY && env.VEYLGRAIN_OUTPUT_DIR && (name => within(env.VEYLGRAIN_OUTPUT_DIR, name, true)),
})
await server.connect(new StdioServerTransport())
