// GeckIt provider library for Antigravity CLI (`agy`).
import manifest from '../geckit-plugin.json' with { type: 'json' }
import { keepAgyGuide } from './guide.mjs'
import { AgyHistory } from './history.mjs'
import { AgySessions } from './sessions.mjs'

const family = 'plugin:antigravity'
/** GeckIt's id for an Antigravity CLI conversation id. */
export const external = (id) => (id.startsWith(`${family}:`) ? id : `${family}:${id}`)
/** Antigravity CLI's own conversation id, from GeckIt's id or the bare id. */
export const native = (id) => (id.startsWith(`${family}:`) ? id.slice(family.length + 1) : id)

const NAMED = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g
const BARE = /https?:\/\/[^\s<>"'`)\]]+/g

/** The web links the person or Antigravity wrote, newest first and each once. */
export function linksIn(items) {
  const found = new Map()
  for (const item of [...items].reverse()) {
    if (item.kind !== 'mine' && item.kind !== 'theirs') continue
    for (const [, text = '', url = ''] of item.text.matchAll(NAMED)) if (!found.has(url)) found.set(url, text === url ? { url } : { url, text })
    for (const [bare] of item.text.matchAll(BARE)) {
      const url = bare.replace(/[.,;:!?]+$/, '')
      if (!found.has(url)) found.set(url, { url })
    }
  }
  return [...found.values()]
}

export function create(context = {}) {
  const log = (level, event, fields) => { try { context?.log?.write(level, event, fields) } catch {} }
  const agy = new AgySessions(log)
  const history = new AgyHistory(log)
  log('info', 'provider.created')
  return {
    id: family,
    family,
    name: 'Antigravity CLI',
    shortName: 'Antigravity',
    icon: manifest.provider.icon,
    iconPath: manifest.provider.iconPath,
    browser: 'none',
    loginCommand: 'agy',
    planName: '',
    available: true,
    localOnly: true,
    subscriptionOnly: false,
    images: true,
    remoteControl: false,
    nativeGoals: false,
    idleMs: 10 * 60_000,
    waitForExit: true,
    account: async () => ({ ...await agy.account(), provider: family }),
    program: () => agy.program().catch(() => undefined),
    models: () => agy.models().catch((error) => { log('warn', 'models.failed', { errorKind: error?.name ?? 'Error' }); return undefined }),
    limits: async (models) => {
      const quotas = await agy.quotas().catch((error) => { log('warn', 'quotas.failed', { errorKind: error?.name ?? 'Error' }); return undefined })
      return {
        windows: new Map(models.map((id) => [id, undefined])),
        ...(quotas === undefined ? { unavailableReason: 'Antigravity CLI did not report its quota (agy usage).' } : { quotas }),
      }
    },
    list: async (roots, include) => {
      const rows = []
      for (const root of roots) {
        for (const session of await history.sessions(root).catch((error) => { log('warn', 'history.list.failed', { errorKind: error?.name ?? 'Error' }); throw error })) {
          const id = external(session.sessionId)
          if (include !== undefined && !include(id)) continue
          rows.push({ ...history.rowOf(root, session), id })
        }
      }
      return rows
    },
    search: async (roots, asked) => (await history.search(roots, asked)).map((row) => ({ ...row, id: external(row.id) })),
    hidden: async () => [],
    create: async ({ root, mode, model }) => {
      const id = await agy.create(root, mode, model)
      history.forget(root)
      return external(id)
    },
    fork: async (root, id) => ({ id: external(await history.fork(root, native(id))), begun: true, items: [] }),
    has: async (root, id) => agy.fresh(native(id)) || (await history.find(root, native(id)).catch(() => undefined)) !== undefined,
    read: (root, id) => history.read(root, native(id)),
    links: async (root, id) => linksIn((await history.read(root, native(id)))?.items ?? []),
    goal: async () => undefined,
    setGoal: async () => undefined,
    clearGoal: async () => undefined,
    hold: (options, hear, left) => {
      const session = external(options.id)
      const driver = agy.hold({ ...options, id: native(options.id) }, (heard) => {
        for (const signal of heard.signals) {
          if (signal.kind === 'started') log('info', 'session.started', { session })
          if (signal.kind === 'ended') {
            history.forget(options.root)
            log(signal.how === 'done' || signal.how === 'stopped' ? 'info' : 'warn', 'session.turn.ended', { session, outcome: signal.how })
          }
        }
        hear({ ...heard, signals: heard.signals.map((signal) => (signal.kind === 'started' && signal.session !== '' ? { ...signal, session: external(signal.session) } : signal)) })
      }, () => { log('info', 'session.closed', { session }); left() })
      return {
        ...driver,
        send: (...args) => { log('info', 'message.send.requested', { session }); driver.send(...args) },
      }
    },
    rename: async () => undefined,
    remote: async () => { throw new Error('Antigravity CLI does not support remote control from GeckIt.') },
    mcp: async () => undefined,
    browsers: async () => undefined,
    correct: (text, instruction, model) => agy.correct(text, instruction, model),
    setInstructions: (enabled) => keepAgyGuide(enabled),
    delete: (root, id) => history.delete(root, native(id)),
    dispose: () => { log('info', 'provider.disposed'); agy.dispose() },
  }
}
