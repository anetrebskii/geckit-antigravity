// Antigravity CLI over the Agent Client Protocol: `agy acp`, JSON-RPC 2.0 as one JSON object per line on stdio.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

const PROTOCOL_VERSION = 1

/** The folder Antigravity CLI keeps its settings, logs and conversations in. */
export const agyHome = () => join(homedir(), '.gemini', 'antigravity-cli')

/**
 * The `agy` program: `AGY_CLI_PATH` where set, else the first `agy` on PATH, else where the
 * official installers put it (%LOCALAPPDATA%\agy\bin on Windows, ~/.local/bin elsewhere).
 */
export function agyPath(env = process.env) {
  if (env.AGY_CLI_PATH) return env.AGY_CLI_PATH
  const windows = process.platform === 'win32'
  const names = windows ? ['agy.exe', 'agy.cmd', 'agy.bat'] : ['agy']
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH'
  for (const folder of (env[key] ?? '').split(delimiter)) {
    if (folder === '') continue
    for (const name of names) if (existsSync(join(folder, name))) return join(folder, name)
  }
  const known = windows
    ? [join(env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'agy', 'bin', 'agy.exe')]
    : [join(homedir(), '.local', 'bin', 'agy'), '/usr/local/bin/agy', '/opt/homebrew/bin/agy']
  return known.find((path) => existsSync(path))
}

/** Starts `agy` with these arguments. A .js/.mjs path (the test stand-in) runs with node. */
export function launchAgy(args, options = {}) {
  const path = agyPath()
  const common = { cwd: options.cwd ?? homedir(), env: process.env, windowsHide: true, stdio: 'pipe' }
  if (path !== undefined && /\.m?js$/.test(path)) return spawn('node', [path, ...args], common)
  if (path !== undefined && !/\.(cmd|bat)$/i.test(path)) return spawn(path, args, common)
  return spawn(path ?? 'agy', args, { ...common, shell: process.platform === 'win32' })
}

/** Antigravity CLI's own settings file. Undefined where it has none or it cannot be read. */
export function agySettings() {
  try { return JSON.parse(readFileSync(join(agyHome(), 'settings.json'), 'utf8')) } catch { return undefined }
}

/** Whether it is set to sign in with a Gemini API key rather than a Google account (docs: modelProvider "gemini" plus GEMINI_API_KEY). */
export const usesApiKey = (env = process.env) => Boolean(env.GEMINI_API_KEY) && agySettings()?.modelProvider === 'gemini'

export class RpcError extends Error {
  constructor(code, message, data) {
    super(message)
    this.name = 'RpcError'
    this.code = code
    this.data = data
  }
}

/**
 * One `agy acp` process. `notified(method, params)` hears notifications,
 * `asked(method, params, id)` hears requests from the agent and answers them with `reply`/`refuse`.
 */
export class Acp {
  #child
  #waiting = new Map()
  #next = 0
  #closed = false
  #stderr = ''
  info

  constructor(child, { notified = () => {}, asked, closed = () => {} } = {}) {
    this.#child = child
    let buffer = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      buffer += chunk
      let at
      while ((at = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, at).trim()
        buffer = buffer.slice(at + 1)
        if (line === '') continue
        let message
        try { message = JSON.parse(line) } catch { continue }
        this.#heard(message, notified, asked)
      }
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk) => { this.#stderr = `${this.#stderr}${chunk}`.slice(-4000) })
    const gone = (error) => {
      if (this.#closed) return
      this.#closed = true
      const failure = error ?? new Error(this.#lastWords() || 'Antigravity CLI stopped.')
      for (const waiting of this.#waiting.values()) waiting.reject(failure)
      this.#waiting.clear()
      closed(failure)
    }
    child.on('error', (error) => gone(error))
    child.on('close', () => gone())
    child.stdin.on('error', () => {})
  }

  get closed() { return this.#closed }

  #lastWords() {
    return this.#stderr.split('\n').map((line) => line.trim()).filter((line) => line !== '').slice(-3).join(' ')
  }

  #heard(message, notified, asked) {
    if (message.method !== undefined && message.id !== undefined) {
      if (asked === undefined) this.refuse(message.id, -32601, `Method not found: ${message.method}`)
      else Promise.resolve().then(() => asked(message.method, message.params ?? {}, message.id)).catch((error) => this.refuse(message.id, -32603, error?.message ?? 'Failed'))
      return
    }
    if (message.method !== undefined) {
      notified(message.method, message.params ?? {})
      return
    }
    const waiting = this.#waiting.get(message.id)
    if (waiting === undefined) return
    this.#waiting.delete(message.id)
    if (message.error !== undefined) waiting.reject(new RpcError(message.error.code, message.error.message ?? 'Antigravity CLI refused the request.', message.error.data))
    else waiting.resolve(message.result ?? null)
  }

  #write(message) {
    if (this.#closed) return false
    this.#child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
    return true
  }

  request(method, params) {
    if (this.#closed) return Promise.reject(new Error('Antigravity CLI is not running.'))
    const id = this.#next++
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject })
      this.#write({ id, method, params })
    })
  }

  notify(method, params) { this.#write({ method, params }) }
  reply(id, result) { this.#write({ id, result }) }
  refuse(id, code, message) { this.#write({ id, error: { code, message } }) }

  /** What the agent said it can do in `initialize`. */
  can(capability) {
    const capabilities = this.info?.agentCapabilities ?? {}
    if (capability === 'load') return capabilities.loadSession === true
    return capabilities.sessionCapabilities?.[capability] !== undefined
  }

  /** Lets it go: closes its input, then kills it if it has not gone within a moment. */
  async close() {
    if (this.#closed) return
    const gone = new Promise((resolve) => this.#child.once('close', resolve))
    try { this.#child.stdin.end() } catch {}
    const timer = setTimeout(() => { try { this.#child.kill() } catch {} }, 2000)
    await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 3000))])
    clearTimeout(timer)
    if (!this.#closed) try { this.#child.kill('SIGKILL') } catch {}
  }

  kill() { try { this.#child.kill() } catch {} }
}

/**
 * Starts `agy acp` in `cwd` and introduces itself. `agy acp` reuses the sign-in kept in the
 * system keyring, so no `authenticate` is sent unless it is set up for a Gemini API key.
 */
export async function openAcp({ cwd, notified, asked, closed, log = () => {} }) {
  const started = Date.now()
  const child = launchAgy(['acp'], { cwd })
  const rpc = new Acp(child, { notified, asked, closed })
  try {
    rpc.info = await rpc.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'geckit', title: 'GeckIt', version: '1' },
    })
    // UNVERIFIED: authenticating with `gemini-api-key` over ACP; only the Google sign-in was tried on agy 1.5.24.
    if (usesApiKey() && (rpc.info?.authMethods ?? []).some((one) => one.id === 'gemini-api-key')) {
      await rpc.request('authenticate', { methodId: 'gemini-api-key' })
      log('info', 'acp.authenticated', { method: 'gemini-api-key' })
    }
    log('info', 'acp.ready', { ms: Date.now() - started })
    return rpc
  } catch (error) {
    log('warn', 'acp.start.failed', { errorKind: error?.name ?? 'Error', code: typeof error?.code === 'number' ? error.code : null })
    rpc.kill()
    throw error
  }
}

/** Runs a short `agy` command and resolves with what it printed on stdout, or rejects. */
export function runAgy(args, { cwd, timeout = 60_000 } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = launchAgy(args, { cwd })
    let out = ''
    let err = ''
    const timer = setTimeout(() => { child.kill(); reject(new Error('Antigravity CLI did not answer in time.')) }, timeout)
    child.stdout.setEncoding('utf8').on('data', (chunk) => { out += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk) => { err += chunk })
    child.on('error', (error) => { clearTimeout(timer); reject(error) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolvePromise(out)
      else {
        const error = new Error(err.trim().split('\n').slice(-2).join(' ') || `Antigravity CLI exited with ${code}.`)
        error.stdout = out
        reject(error)
      }
    })
    child.stdin.on('error', () => {})
    child.stdin.end()
  })
}

/** "/C:/Users/x" as `agy acp` writes Windows paths, back to "C:/Users/x". Other paths are left as they are. */
export const fromAgyPath = (path) => (typeof path === 'string' && /^\/[A-Za-z]:[\\/]/.test(path) ? path.slice(1) : path)
