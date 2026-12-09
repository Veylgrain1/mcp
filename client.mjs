import { openAsBlob } from 'node:fs'
import { link, open, realpath, stat, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { setTimeout as sleep } from 'node:timers/promises'

export function apiOrigin(value) {
  if (!value) throw new Error('Set VEYLGRAIN_URL to your Veylgrain HTTPS origin.')
  const url = new URL(value)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use an HTTPS site origin, or HTTP on localhost for development.')
  }
  return url.origin
}

export class VeylgrainError extends Error {
  constructor(status, code, message, retryAfter) {
    super('HTTP ' + status + ' · ' + code + ': ' + message + (retryAfter ? ' (Retry-After: ' + retryAfter + ')' : ''))
    this.name = 'VeylgrainError'
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

function checkedId(id, prefix = '') {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/.test(id) || !id.startsWith(prefix)) throw new TypeError('Invalid resource identifier.')
  return id
}

export function checkBudget(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(value * 10000)) || Number(value.toFixed(4)) !== value) {
    throw new TypeError('max_credits must be a non-negative number with up to four decimal places.')
  }
  return value
}

const media = {
  jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', webp:'image/webp', gif:'image/gif', avif:'image/avif',
  mp3:'audio/mpeg', wav:'audio/wav', flac:'audio/flac', m4a:'audio/mp4',
  mp4:'video/mp4', mov:'video/quicktime', webm:'video/webm',
}

export class Veylgrain {
  #key
  #origin
  constructor({origin = process.env.VEYLGRAIN_URL, apiKey = process.env.VEYLGRAIN_KEY} = {}) {
    this.#origin = apiOrigin(origin)
    this.#key = apiKey?.trim()
  }
  get origin() { return this.#origin }

  async #request(endpoint, {body, privateCall, idempotencyKey, binary, signal} = {}) {
    const headers = {Accept:binary ? '*/*' : 'application/json'}
    if (privateCall) {
      if (!this.#key) throw new Error('Set VEYLGRAIN_KEY to use this private operation.')
      headers.Authorization = 'Bearer ' + this.#key
    }
    if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey
    if (body !== undefined && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(body)
    }
    const timeout = AbortSignal.timeout(binary || body instanceof FormData ? 300000 : 105000)
    const response = await fetch(this.origin + endpoint, {
      method:body === undefined ? 'GET' : 'POST', headers, body, redirect:'error',
      signal:signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (binary && response.ok) return response
    const value = await response.json().catch(() => undefined)
    if (!response.ok) throw new VeylgrainError(response.status, value?.error?.code ?? (response.status===413 ? 'upload_too_large' : response.status===524 ? 'gateway_timeout' : 'request_failed'),
      value?.error?.message ?? 'Request failed.', response.headers.get('retry-after'))
    if (!value) throw new Error('Unexpected API response.')
    return value
  }

  listCatalog(signal) { return this.#request('/v1/catalog', {signal}) }
  catalogModel(id, signal, operation) {
    const query = operation===undefined ? '' : '?operation='+encodeURIComponent(operation)
    return this.#request('/v1/catalog/'+checkedId(id)+query,{signal})
  }
  listModels(signal) { return this.#request('/v1/models', {signal}) }
  model(id, signal, operation) { return this.#request('/v1/models/' + checkedId(id) + (operation===undefined?'':'?operation='+encodeURIComponent(operation)), {signal}) }
  schema(id, signal, operation) { return this.#request('/v1/models/' + checkedId(id) + '/schema' + (operation===undefined?'':'?operation='+encodeURIComponent(operation)), {signal}) }
  quote(model, parameters = {}, quantity = 1, signal, operation) {
    const owned = Object.values(parameters).some(values => Array.isArray(values) && values.some(value => typeof value === 'string' && /^(file|ast)_/.test(value)))
    return this.#request('/v1/quotes', {body:{model, operation, parameters, quantity}, privateCall:owned, signal})
  }
  credits(signal) { return this.#request('/v1/credits', {privateCall:true, signal}) }
  generation(id, signal) { return this.#request('/v1/generations/' + checkedId(id, 'gen_'), {privateCall:true, signal}) }
  create({model, operation, prompt, parameters = {}, max_credits}, idempotencyKey, signal) {
    if (typeof idempotencyKey !== 'string' || !/^[\x21-\x7e]{1,128}$/.test(idempotencyKey)) throw new TypeError('Supply an idempotency key for this intended job.')
    const body = {model, operation, prompt, parameters, max_credits:checkBudget(max_credits)}
    return this.#request('/v1/generations', {body, privateCall:true, idempotencyKey, signal})
  }
  // Allow a full video deadline plus time to observe its final receipt.
  async wait(id, {timeoutMs = 960000, intervalMs = 3000, signal} = {}) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || !Number.isSafeInteger(intervalMs) || intervalMs < 1) throw new RangeError('Use positive polling intervals and timeouts in milliseconds.')
    const deadline = Date.now() + timeoutMs
    const timeout = AbortSignal.timeout(timeoutMs)
    const stop = signal ? AbortSignal.any([signal, timeout]) : timeout
    let job
    try {
      while (Date.now() < deadline) {
        let delay = intervalMs
        try {
          job = await this.generation(id, stop)
          if (job.status === 'succeeded' || job.status === 'failed') return job
        } catch (error) {
          const retryable = error.name === 'TimeoutError' || [429, 500, 502, 503, 504, 524].includes(error.status)
          if (stop.aborted || !retryable) throw error
          if (Number(error.retryAfter) > 0) delay = Math.max(delay, Number(error.retryAfter) * 1000)
        }
        await sleep(Math.min(delay, Math.max(0, deadline - Date.now())), undefined, {signal:stop})
      }
    } catch (error) {
      if (!timeout.aborted || signal?.aborted) throw error
    }
    if (job) return job
    throw Object.assign(new Error('Polling ended before a status arrived. Resume generation ' + id + '.'), {
      code:'polling_timeout', task_id:id,
    })
  }
  async upload(filename, signal) {
    const mime = media[path.extname(filename).slice(1).toLowerCase()]
    if (!mime) throw new TypeError('Unsupported media file extension.')
    const info = await stat(filename)
    if (!info.isFile()) throw new TypeError('Select a media file.')
    return this.uploadBlob(await openAsBlob(filename, {type:mime}), path.basename(filename), signal)
  }
  uploadBlob(blob, filename, signal) {
    const mime = media[path.extname(filename).slice(1).toLowerCase()]
    if (!mime || !blob.size || blob.size > {image:20, audio:32, video:100}[mime.split('/')[0]] * 1024 * 1024) throw new TypeError('Unsupported media file type or size.')
    const form = new FormData()
    form.append('file', blob.slice(0, blob.size, mime), path.basename(filename))
    return this.#request('/v1/uploads', {body:form, privateCall:true, signal})
  }
  async download(id, filename, signal) {
    const asset = checkedId(id, 'ast_')
    const dest = path.join(await realpath(path.dirname(path.resolve(filename))), path.basename(filename))
    const temporary = path.join(path.dirname(dest), '.veylgrain-' + randomUUID() + '.part')
    const response = await this.#request('/v1/assets/' + asset + '/content?download=1', {privateCall:true, binary:true, signal})
    const file = await open(temporary, 'wx', 0o600)
    try {
      await pipeline(response.body, file.createWriteStream())
      await link(temporary, dest)
      return {id:asset, path:dest, bytes:(await stat(dest)).size}
    } finally {
      await file.close()
      await unlink(temporary)
    }
  }
}
