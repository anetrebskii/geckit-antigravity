// Live Antigravity CLI conversations: one `agy acp` process per held conversation.
import { tmpdir } from 'node:os'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { agyPath, fromAgyPath, openAcp, runAgy, usesApiKey } from './acp.mjs'

const FRESH_FOR = 10 * 60_000

/** GeckIt's permission mode in Antigravity's words (`agy acp` offers default, accept-edits, auto and plan), and back. */
const WANTED_MODE = { manual: 'default', auto: 'auto', plan: 'plan' }
const geckitMode = (agy) => (agy === 'plan' ? 'plan' : agy === 'accept-edits' || agy === 'auto' ? 'auto' : 'manual')
const sameMode = (one, other) => String(one).replace(/[_-]/g, '').toLowerCase() === String(other).replace(/[_-]/g, '').toLowerCase()

/** "Gemini 4 Neon (High)" -> "4"; "Claude Opus 5.5 (Low)" -> "5.5". */
const modelVersion = (name) => /\b(\d+(?:\.\d+)*)\b/.exec(name)?.[1]

/** Why a turn ended badly, in GeckIt's words. `agy acp` answers -32000 "Authentication required" when signed out. */
export function failure(error) {
  const message = String(error?.message ?? error ?? '')
  if (error?.code === 429 || /rate limit|quota|exhausted|RESOURCE_EXHAUSTED/i.test(message)) return 'limit'
  if (error?.code === -32000 || /auth|sign in|log ?in|credential|api key/i.test(message)) return 'signedOut'
  return 'failed'
}

const signInHelp = 'Sign in to Antigravity CLI: run agy in a terminal and choose Log in with Google, or run agy acp --login.'

const textOf = (content) => (content?.type === 'text' && typeof content.text === 'string' ? content.text : '')
const contentText = (content) => (Array.isArray(content) ? content.map((one) => (one?.type === 'content' ? textOf(one.content) : one?.type === 'diff' ? `${fromAgyPath(one.path) ?? ''}` : '')).filter((one) => one !== '').join('\n') : '')

/** A path as GeckIt shows it: relative inside the project, whole outside it. */
export const shown = (root, path) => {
  const plain = fromAgyPath(path)
  if (typeof plain !== 'string' || plain === '') return undefined
  const inside = relative(root, resolve(root, plain))
  return inside === '' || inside.startsWith('..') || isAbsolute(inside) ? plain : inside.split(sep).join('/')
}

/** One tool call as a GeckIt row. */
export const toolItem = (root, call) => {
  const path = shown(root, call.locations?.[0]?.path)
  const said = contentText(call.content)
  const detail = said === fromAgyPath(call.locations?.[0]?.path) ? '' : said
  const what =typeof call.title === 'string' && call.title !== '' ? call.title.replace(/\/([A-Za-z]:\/)/g, '$1') : call.name || 'Tool'
  return { kind: 'did', id: `tool:${call.toolCallId}`, what, ...(detail === '' ? {} : { detail }), ...(path === undefined ? {} : { path }), live: call.status === 'pending' || call.status === 'in_progress' }
}

/** What a tool call asking permission wants, as GeckIt draws it. */
export function wantedOf(root, call) {
  const title = typeof call?.title === 'string' ? call.title : 'Tool'
  const detail = contentText(call?.content)
  const paths = [...(call?.locations ?? []).map((one) => one?.path), ...(call?.content ?? []).map((one) => (one?.type === 'diff' ? one.path : undefined))].filter((one) => typeof one === 'string' && one !== '').map(fromAgyPath)
  switch (call?.kind) {
    // UNVERIFIED: no command ran in the live test, so the title is used as the command, as other ACP agents do.
    case 'execute': return { kind: 'command', command: title }
    case 'edit':
    case 'delete':
    case 'move': return { kind: 'write', paths: [...new Set(paths.length === 0 ? [root] : paths)] }
    case 'fetch': {
      const url = /https?:\/\/\S+/.exec(`${title} ${detail}`)?.[0]
      return url === undefined ? { kind: 'other', tool: title, detail } : { kind: 'web', url }
    }
    case 'read':
    case 'search': return { kind: 'read', path: paths[0] ?? title }
    case 'switch_mode': return { kind: 'start', plan: detail || title }
    default: return { kind: 'other', tool: call?.name || title, detail: [title, detail].filter((one) => one !== '' && one !== call?.name).join('\n') }
  }
}

/** The option of a permission request that stands for GeckIt's answer. */
export function optionFor(options, answer) {
  const of = (kind) => options.filter((one) => one.kind === kind)
  if (answer === 'no') return (of('reject_once')[0] ?? of('reject_always')[0])?.optionId
  if (answer === 'session') return (of('allow_always').find((one) => /session/i.test(one.name ?? '')) ?? of('allow_always')[0] ?? of('allow_once')[0])?.optionId
  return (of('allow_once')[0] ?? of('allow_always')[0])?.optionId
}

/** The mode a `config_option_update` says it now runs in. */
const modeIn = (options) => (Array.isArray(options) ? options.find((one) => one?.category === 'mode' || one?.id === 'mode')?.currentValue : undefined)

/** `agy models`: one model per line, "<slug>\t<name>" (verified on agy 1.5.24). */
export function parseModels(out) {
  return out.split(/\r?\n/).flatMap((line) => {
    const [value, name] = line.split('\t').map((one) => one?.trim())
    if (!value || name === undefined || !/^[a-z0-9][a-z0-9._-]*$/i.test(value)) return []
    const version = modelVersion(name)
    return [{ value, id: value, name: name || value, ...(version === undefined ? {} : { version }) }]
  })
}

/** `agy usage --json`: quota groups with buckets of the fraction left and when it refills (verified on agy 1.5.24). */
export function parseUsage(out) {
  const data = JSON.parse(out.slice(out.indexOf('{')))?.command?.data
  // GeckIt's chip counts the second of the first two quotas, so each group lists its 5-hour window before its weekly one.
  return (data?.groups ?? []).flatMap((group) => [...(group?.buckets ?? [])].sort((a, b) => Number(b?.window === '5h') - Number(a?.window === '5h')).flatMap((bucket) => {
    if (typeof bucket?.id !== 'string' || typeof bucket.remaining_fraction !== 'number') return []
    const resets = Date.parse(bucket.reset_time ?? '')
    return [{
      id: bucket.id,
      // "Gemini 5h", "Gemini Week": the words Claude and Codex use, so every assistant reads alike; shown as the share used, as theirs is.
      name: `${String(group.name ?? '').replace(/\s+models$/i, '')} ${bucket.window === '5h' ? '5h' : bucket.window === 'weekly' ? 'Week' : bucket.name ?? bucket.id}`.trim(),
      part: Math.min(1, Math.max(0, 1 - bucket.remaining_fraction)),
      ...(Number.isFinite(resets) && resets > 0 ? { resetsAt: resets } : {}),
    }]
  }))
}

export class AgySessions {
  #log
  #fresh = new Map()
  #live = new Set()
  #models
  #program

  constructor(log = () => {}) {
    this.#log = log
  }

  async #open(root) {
    const conn = { listener: undefined, rpc: undefined }
    conn.rpc = await openAcp({
      cwd: root,
      log: this.#log,
      notified: (method, params) => conn.listener?.notified(method, params),
      asked: (method, params, id) => {
        if (conn.listener === undefined) conn.rpc.refuse(id, -32603, 'Nobody is holding this conversation.')
        else conn.listener.asked(method, params, id)
      },
      closed: (error) => { this.#live.delete(conn); conn.listener?.closed(error) },
    })
    this.#live.add(conn)
    return conn
  }

  /** Sets the permission mode and model asked for. Resolves with what it actually runs as. */
  async #configure(rpc, sessionId, started, mode, model) {
    let current = started?.modes?.currentModeId
    const wanted = (started?.modes?.availableModes ?? []).find((one) => sameMode(one.id, WANTED_MODE[mode] ?? 'default'))
    if (wanted !== undefined && !sameMode(wanted.id, current)) {
      try { await rpc.request('session/set_mode', { sessionId, modeId: wanted.id }); current = wanted.id }
      catch (error) { this.#log('warn', 'session.mode.refused', { mode: wanted.id, errorKind: error?.name ?? 'Error' }) }
    }
    let running = started?.models?.currentModelId
    if (model !== undefined && model !== '' && model !== running) {
      try { await rpc.request('session/set_model', { sessionId, modelId: model }); running = model }
      catch (error) { this.#log('warn', 'session.model.refused', { errorKind: error?.name ?? 'Error' }) }
    }
    return { mode: geckitMode(current), model: running }
  }

  /** Whether this conversation was just made here and has not been said anything yet (agy lists it only once it has). */
  fresh(id) { return this.#fresh.has(id) }

  /**
   * Signed in is judged by `agy usage --json`, which needs the account and spends no quota.
   * UNVERIFIED: what it prints when signed out; any failure that reads like sign-in counts as signed out.
   */
  async account() {
    const program = await this.program().catch(() => undefined)
    if (program === undefined) return { here: false, signedIn: undefined }
    const key = usesApiKey()
    let signedIn
    try { await this.quotas(); signedIn = true }
    catch (error) { signedIn = failure(error) === 'signedOut' || /not (logged|signed) in/i.test(String(error?.stdout ?? '')) ? false : undefined }
    return { here: true, signedIn, key, program }
  }

  async program() {
    if (this.#program !== undefined) return this.#program
    const version = (await runAgy(['--version'], { timeout: 20_000 })).trim().split('\n').pop()?.trim()
    if (!version) return undefined
    const path = agyPath()
    this.#program = { version, ...(path === undefined ? {} : { path, from: 'Antigravity CLI' }) }
    return this.#program
  }

  /** What `agy models` lists, kept for ten minutes. */
  async models() {
    if (this.#models !== undefined && Date.now() - this.#models.at < 10 * 60_000) return this.#models.list
    const list = parseModels(await runAgy(['models'], { cwd: tmpdir(), timeout: 30_000 }))
    this.#models = { at: Date.now(), list }
    return list
  }

  /** The account's quota as `agy usage --json` reports it. */
  async quotas() {
    return parseUsage(await runAgy(['usage', '--json'], { cwd: tmpdir(), timeout: 30_000 }))
  }

  /** Starts a conversation now and keeps it ready for `hold`, so GeckIt knows its real id from the start. */
  async create(root, mode, model) {
    const conn = await this.#open(root)
    try {
      const started = await conn.rpc.request('session/new', { cwd: root, mcpServers: [] })
      const applied = await this.#configure(conn.rpc, started.sessionId, started, mode, model)
      const timer = setTimeout(() => { if (this.#fresh.get(started.sessionId)?.conn === conn) { this.#fresh.delete(started.sessionId); void conn.rpc.close() } }, FRESH_FOR)
      timer.unref?.()
      this.#fresh.set(started.sessionId, { conn, applied, timer })
      this.#log('info', 'session.created')
      return started.sessionId
    } catch (error) {
      await conn.rpc.close()
      if (failure(error) === 'signedOut') throw new Error(signInHelp)
      throw error
    }
  }

  hold(options, hear, left) {
    const sessionId = options.id
    const root = options.root
    let conn
    let loading = false
    let active = false
    let stopped = false
    let over = false
    let sequence = 0
    let message
    let thought
    const tools = new Map()
    const asks = new Map()
    const written = new Set()
    const signals = (...said) => hear({ items: [], gone: [], signals: said })
    /** The message being said is finished: the card shows its first line. */
    const finish = () => {
      if (message !== undefined && message.text.trim() !== '') signals({ kind: 'said', text: message.text })
      message = undefined
    }

    const settleAsks = () => {
      for (const [ask, asked] of asks) {
        conn?.rpc.reply(asked.rpcId, { outcome: { outcome: 'cancelled' } })
        hear({ items: [], gone: [`card:${ask}`], signals: [{ kind: 'resolved', ask }] })
      }
      asks.clear()
    }
    const ended = (how, text) => {
      settleAsks()
      if (!active) return
      active = false
      signals({ kind: 'ended', how, ...(text === undefined || text === '' ? {} : { text }) })
    }

    const listener = {
      closed: (error) => {
        if (over) return
        ended('failed', error?.message)
        over = true
        left()
      },
      notified: (method, params) => {
        if (over || loading || method !== 'session/update' || params.sessionId !== sessionId) return
        const update = params.update ?? {}
        switch (update.sessionUpdate) {
          case 'agent_message_chunk': {
            const text = textOf(update.content)
            thought = undefined
            if (message === undefined) message = { kind: 'theirs', id: `agy:live:${Date.now()}:${sequence++}`, text: '', at: Date.now() }
            message = { ...message, text: `${message.text}${text}` }
            hear({ items: [message], gone: [], signals: [] })
            return
          }
          case 'agent_thought_chunk': {
            finish()
            if (thought === undefined) thought = { kind: 'thought', id: `agy:live:${Date.now()}:${sequence++}`, text: '' }
            thought = { ...thought, text: `${thought.text}${textOf(update.content)}` }
            hear({ items: [thought], gone: [], signals: [] })
            return
          }
          case 'tool_call':
          case 'tool_call_update': {
            finish()
            thought = undefined
            const call = { ...tools.get(update.toolCallId), ...Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined && value !== null)) }
            tools.set(update.toolCallId, call)
            const item = toolItem(root, call)
            const said = []
            if (update.sessionUpdate === 'tool_call') said.push({ kind: 'doing', what: item.what })
            if (['edit', 'delete', 'move'].includes(call.kind) && (call.status === 'in_progress' || call.status === 'completed') && !written.has(call.toolCallId)) {
              written.add(call.toolCallId)
              const paths = wantedOf(root, call).paths ?? []
              if (paths.length > 0) said.push({ kind: 'writing', paths: paths.map((one) => resolve(root, one)) })
            }
            hear({ items: [item], gone: [], signals: said })
            return
          }
          case 'plan': {
            const entries = (update.entries ?? []).map((one) => `${one.status === 'completed' ? '[x]' : '[ ]'} ${one.content}`)
            hear({ items: [{ kind: 'did', id: `plan:${sessionId}`, what: 'Plan', detail: entries.join('\n') }], gone: [], signals: [] })
            return
          }
          case 'usage_update':
            signals({ kind: 'spend', ...(typeof update.used === 'number' ? { used: update.used } : {}), ...(typeof update.size === 'number' ? { window: update.size } : {}) })
            return
          case 'current_mode_update':
            signals({ kind: 'mode', mode: geckitMode(update.currentModeId) })
            return
          case 'config_option_update': {
            const mode = modeIn(update.configOptions)
            if (typeof mode === 'string') signals({ kind: 'mode', mode: geckitMode(mode) })
            return
          }
          default:
        }
      },
      asked: (method, params, rpcId) => {
        if (method !== 'session/request_permission' || over) { conn.rpc.refuse(rpcId, -32601, `GeckIt does not offer ${method}.`); return }
        const ask = `agy-ask:${String(rpcId)}`
        const call = params.toolCall ?? {}
        asks.set(ask, { rpcId, options: params.options ?? [] })
        signals({ kind: 'asks', ask, wanted: wantedOf(root, call), ...(call.toolCallId === undefined ? {} : { line: `tool:${call.toolCallId}` }) })
      },
    }

    const ready = (async () => {
      const fresh = this.#fresh.get(sessionId)
      let applied
      if (fresh !== undefined) {
        this.#fresh.delete(sessionId)
        clearTimeout(fresh.timer)
        conn = fresh.conn
        conn.listener = listener
        applied = fresh.applied
        if (fresh.applied.mode !== options.mode || (options.model !== undefined && options.model !== fresh.applied.model)) {
          applied = await this.#configure(conn.rpc, sessionId, { modes: { availableModes: [{ id: WANTED_MODE[options.mode] }], currentModeId: WANTED_MODE[fresh.applied.mode] }, models: { currentModelId: fresh.applied.model } }, options.mode, options.model)
        }
      } else {
        conn = await this.#open(root)
        conn.listener = listener
        if (over) { await conn.rpc.close(); return }
        // session/resume reopens it without replaying the history (verified on agy 1.5.24); session/load replays it, so that is heard quietly.
        loading = true
        let started
        try {
          started = conn.rpc.can('resume')
            ? await conn.rpc.request('session/resume', { sessionId, cwd: root, mcpServers: [] })
            : await conn.rpc.request('session/load', { sessionId, cwd: root, mcpServers: [] })
        } finally { loading = false }
        applied = await this.#configure(conn.rpc, sessionId, started, options.mode, options.model)
      }
      if (!over) signals({ kind: 'started', session: sessionId, key: usesApiKey(), mode: applied.mode, ...(applied.model === undefined ? {} : { model: applied.model }) })
    })()
    ready.catch((error) => {
      this.#log('warn', 'session.hold.failed', { errorKind: error?.name ?? 'Error' })
    })

    return {
      send: (text, images = [], before = []) => {
        active = true
        stopped = false
        void ready.then(async () => {
          if (over || stopped) { ended('stopped'); return }
          message = undefined
          thought = undefined
          const prompt = [
            { type: 'text', text: [...before, text].join('\n\n') },
            ...images.filter((one) => one.data !== '').map((one) => ({ type: 'image', mimeType: one.media, data: one.data })),
          ]
          const result = await conn.rpc.request('session/prompt', { sessionId, prompt })
          finish()
          switch (result?.stopReason) {
            case 'cancelled': ended('stopped'); return
            case 'refusal': ended('failed', 'Antigravity declined to answer.'); return
            case 'max_tokens': ended('failed', 'The conversation is too long for the model to answer.'); return
            case 'max_turn_requests': ended('failed', 'Antigravity stopped after too many steps in one turn.'); return
            default: ended('done')
          }
        }).catch((error) => {
          const how = failure(error)
          ended(how, how === 'signedOut' ? signInHelp : error?.message)
        })
      },
      answer: (ask, answer) => {
        const asked = asks.get(ask)
        if (asked === undefined || conn === undefined) return
        const optionId = optionFor(asked.options, answer === 'no' || answer === 'session' ? answer : 'once')
        conn.rpc.reply(asked.rpcId, optionId === undefined ? { outcome: { outcome: 'cancelled' } } : { outcome: { outcome: 'selected', optionId } })
        asks.delete(ask)
        hear({ items: [], gone: [`card:${ask}`], signals: [{ kind: 'resolved', ask }] })
      },
      stop: () => {
        stopped = true
        settleAsks()
        if (conn !== undefined && active) conn.rpc.notify('session/cancel', { sessionId })
      },
      end: async () => {
        if (over) return
        over = true
        settleAsks()
        if (conn !== undefined) {
          if (active) conn.rpc.notify('session/cancel', { sessionId })
          conn.listener = undefined
        }
        await ready.catch(() => undefined)
        if (conn !== undefined) {
          if (conn.rpc.can('close')) await Promise.race([conn.rpc.request('session/close', { sessionId }).catch(() => undefined), new Promise((wake) => setTimeout(wake, 2000))])
          await conn.rpc.close()
        }
        active = false
        left()
      },
    }
  }

  /**
   * Rewrites or answers a short text with `agy -p` in headless mode, outside any project, then
   * deletes the conversation that made. `agentMode: ""` keeps it in default mode, where anything
   * that needs approval is refused rather than run.
   * UNVERIFIED on a real run (it spends quota): the docs' JSON envelope, `--settings` with agentMode "".
   */
  async correct(text, instruction, model) {
    try {
      const prompt = `${instruction}\n\nText:\n${text}\n\nFollow the instruction above. Answer with the resulting text only, without any comment.`
      const args = ['--output-format', 'json', '--disable-slash-commands', '--settings', JSON.stringify({ agentMode: '' })]
      if (typeof model === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(model)) args.push('--model', model)
      args.push('-p', prompt)
      const out = await runAgy(args, { cwd: tmpdir(), timeout: 120_000 })
      const answer = JSON.parse(out.slice(out.indexOf('{')))
      if (typeof answer?.conversation_id === 'string' && /^[0-9a-f-]{36}$/i.test(answer.conversation_id)) {
        void runAgy(['conversations', 'clean', '--yes', answer.conversation_id], { cwd: tmpdir(), timeout: 30_000 }).catch(() => undefined)
      }
      if (typeof answer?.response === 'string' && (answer.status === undefined || answer.status === 'SUCCESS')) return { ok: true, text: answer.response.trim() }
      return { ok: false, error: typeof answer?.error === 'string' ? answer.error : 'Antigravity CLI gave no answer.' }
    } catch (error) {
      return { ok: false, error: error?.message ?? 'Antigravity CLI failed.' }
    }
  }

  dispose() {
    for (const { timer } of this.#fresh.values()) clearTimeout(timer)
    this.#fresh.clear()
    for (const conn of this.#live) { conn.listener = undefined; conn.rpc.kill() }
    this.#live.clear()
  }
}
