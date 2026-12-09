import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { checkBudget } from './client.mjs'

const model = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,159}$/i)
const parameters = z.record(z.string(), z.unknown()).optional().describe('Consult get_model. Reference fields accept owned file_ and ast_ IDs.')
const operation = z.string().min(1).max(160).optional().describe('An operation key listed for the selected model. Omit to use its primary profile.')
const taskId = z.string().regex(/^gen_[a-zA-Z0-9_-]{1,150}$/)
const assetId = z.string().regex(/^ast_[a-zA-Z0-9_-]{1,150}$/)
const budget = z.number().nonnegative().describe('Maximum credits authorized for one intended generation, in increments of 0.0001.')
const filename = z.string().min(1).max(512)
export const inlineUploadLimit = 2 * 1024 * 1024

export function mediaServer(api, {read = true, create = false, creditLimit, uploadPath, savePath, inlineUpload = false} = {}) {
  const server = new McpServer({name:'veylgrain', version:'1.1.0'})
  function register(name, title, description, inputSchema, run, {write = false, idempotent = true, destructive = false} = {}) {
    server.registerTool(name, {title, description, inputSchema, annotations:{
      readOnlyHint:!write, destructiveHint:destructive, idempotentHint:idempotent, openWorldHint:true,
    }}, async (args, extra) => {
      try {
        const result = await run(args, extra.signal)
        return {content:[{type:'text',text:JSON.stringify(result)}], structuredContent:result}
      } catch (error) {
        return {isError:true, content:[{type:'text',text:error.message}]}
      }
    })
  }
  register('list_models', 'Find models', 'Find models by media type, model name or provider.',
    {type:z.enum(['image','video']).optional(), query:z.string().max(160).optional()}, async ({type,query}, signal) => {
      const directory = await api.listModels(signal)
      const search = (query || '').trim().toLowerCase()
      return {data:directory.data.filter(m => (!type || m.type === type) &&
        [m.id,m.name,m.provider].some(s=>s.toLowerCase().includes(search))).map(m=>({
          id:m.id, name:m.name, provider:m.provider, type:m.type, unit:m.unit, base_credits:m.credits, operations:m.operations,
        }))}
    })
  register('get_model', 'Read model specifications', 'Get accepted parameters, modes, constraints and price tiers.',
    {model, operation, json_schema:z.boolean().optional().describe('Return JSON Schema for a generation request.')},
    ({model,operation,json_schema},signal)=>json_schema ? api.schema(model,signal,operation) : api.model(model,signal,operation))
  register('quote_generation', 'Estimate a generation', 'Get a free quote for the selected settings and quantity.',
    {model, operation, parameters, quantity:z.number().int().min(1).max(10000).optional()},
    ({model,operation,parameters,quantity},signal)=>api.quote(model,parameters,quantity,signal,operation))
  if (read) {
    register('get_credits','Read credit balance','Get available credits for the account that owns this API key.',
      {}, (_,signal)=>api.credits(signal))
    register('get_generation','Check a task','Read status, deadline_at and result paths. Poll the same ID while queued or processing. Only succeeded and failed are final. Download within 30 days of completion. When content_expired is true, only the receipt remains.',
      {id:taskId}, ({id},signal)=>api.generation(id,signal))
  }
  if (create) {
    register('create_generation','Submit a billable generation','Submit one authorized job. Quote first. Reuse the same request ID and payload for retries. Check the returned task ID with get_generation. The server allows 10 minutes for images and 15 for videos, including queue time, and refunds expired jobs.',
      {model, operation, prompt:z.string().optional().describe('Use the selected model’s prompt bounds. Required unless promptRequired is false.'), parameters, max_credits:creditLimit === undefined ? budget : budget.optional(),
        idempotency_key:z.string().regex(/^[\x21-\x7e]{1,128}$/)},
      ({idempotency_key,max_credits,...body}, signal) => {
        const authorized = checkBudget(max_credits ?? creditLimit)
        if (creditLimit !== undefined && authorized > creditLimit) throw new RangeError('Requested budget exceeds VEYLGRAIN_MAX_CREDITS.')
        return api.create({...body,max_credits:authorized}, idempotency_key, signal)
      }, {write:true, destructive:true})
  }
  if (uploadPath) {
    register('upload_media','Upload reference media','Upload one user-selected media file under VEYLGRAIN_INPUT_DIR. Supply its returned id in a supported model parameter.',
      {path:filename}, async ({path},signal)=>api.upload(await uploadPath(path),signal), {write:true,idempotent:false})
  } else if (inlineUpload) {
    register('upload_media','Upload reference media','Upload up to 2 MiB of user-supplied media as base64; for larger files send multipart file to POST /v1/uploads from your client.',
      {filename:z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_ .-]{0,127}$/), data_base64:z.string().min(4).max(Math.ceil(inlineUploadLimit / 3) * 4)},
      ({filename,data_base64},signal)=>{
        const data = Buffer.from(data_base64, 'base64')
        if (!data.length || data.length > inlineUploadLimit || data.toString('base64') !== data_base64) throw new Error('Supply valid base64 for up to 2 MiB.')
        return api.uploadBlob(new Blob([data]), filename, signal)
      }, {write:true,idempotent:false})
  }
  if (savePath) {
    register('save_asset','Save a result','Download one owned asset to a new file under VEYLGRAIN_OUTPUT_DIR.',
      {id:assetId,path:filename}, async ({id,path},signal)=>api.download(id,await savePath(path),signal), {write:true,idempotent:false})
  }
  return server
}
