// Antigravity CLI's record of conversations, read through `agy acp` itself.
//
// agy keeps each conversation as a SQLite database of protobuf blobs under
// ~/.gemini/antigravity-cli/conversations/<id>.db (seen on agy 1.5.24). That format is not
// documented, so it is never read here. Instead (all verified on agy 1.5.24):
//   session/list  -> id, cwd ("/C:/..." on Windows), title, updatedAt; its cwd filter also matches subfolders
//   session/load  -> replays user_message_chunk, agent_message_chunk, agent_thought_chunk and tool_call updates
//   session/fork  -> a copy of the whole conversation under a new id
//   `agy conversations clean --yes <id>` -> deletes one (ACP has no session/delete in agy 1.5.24)
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { fromAgyPath, openAcp, runAgy } from './acp.mjs'
import { toolItem } from './sessions.mjs'

const SAFE_ID = /^[A-Za-z0-9_-]+$/
const LISTED_FOR = 15_000
const SEARCHED_MOST = 40

/** A folder in one spelling, so agy's "/C:/a/b" and GeckIt's "C:\a\b" compare equal. */
export const samePlace = (one, other) => {
  const plain = (path) => {
    const full = resolve(fromAgyPath(path)).replace(/[\\/]+$/, '')
    return process.platform === 'win32' ? full.toLowerCase() : full
  }
  return plain(one) === plain(other)
}

const firstLine = (text, most = 120) => {
  const line = text.split('\n').map((one) => one.trim()).find((one) => one !== '') ?? ''
  return line.length > most ? `${line.slice(0, most - 1)}…` : line
}

const textOf = (content) => (content?.type === 'text' && typeof content.text === 'string' ? content.text : '')

/** The replayed updates of one conversation, as GeckIt's items. Replay carries no times, so items have no `at`. */
export function itemsOf(root, id, updates) {
  const items = []
  const tools = new Map()
  let current
  let count = 0
  for (const update of updates) {
    const kind = { user_message_chunk: 'mine', agent_message_chunk: 'theirs', agent_thought_chunk: 'thought' }[update.sessionUpdate]
    if (kind !== undefined) {
      const text = textOf(update.content)
      const image = update.content?.type === 'image' && typeof update.content.data === 'string' ? { media: update.content.mimeType, data: update.content.data } : undefined
      if (current?.kind !== kind) {
        current = { kind, id: `agy:${id}:${count++}`, text: '' }
        items.push(current)
      }
      current.text += text
      if (image !== undefined && kind === 'mine') current.images = [...(current.images ?? []), image]
      continue
    }
    if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
      current = undefined
      const call = { ...tools.get(update.toolCallId), ...Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined && value !== null)) }
      const at = tools.has(update.toolCallId) ? items.findIndex((one) => one.id === `tool:${update.toolCallId}`) : -1
      tools.set(update.toolCallId, call)
      const { live: _live, ...item } = toolItem(root, call)
      if (at === -1) items.push(item)
      else items[at] = item
    }
  }
  return items.filter((one) => one.kind === 'did' || one.text.trim() !== '' || (one.images?.length ?? 0) > 0)
}

export class AgyHistory {
  #log
  #listed
  #read = new Map()

  constructor(log = () => {}) {
    this.#log = log
  }

  /** Runs `job` against a short-lived `agy acp` started in `root`. `heard` gets every session/update. */
  async #with(root, job) {
    const box = { heard: () => {} }
    const rpc = await openAcp({ cwd: root, log: this.#log, notified: (method, params) => { if (method === 'session/update') box.heard(params) } })
    try { return await job(rpc, box) } finally { await rpc.close() }
  }

  /**
   * Every conversation agy keeps, from one `agy acp` whatever the number of projects: each start
   * costs about 3 s, so one per project made a board of 30 projects take a minute and a half.
   * session/list without a cwd lists them all. Kept for a few seconds; callers at once share one read.
   */
  #everything() {
    const kept = this.#listed
    if (kept !== undefined && (kept.at === undefined || Date.now() - kept.at < LISTED_FOR)) return kept.sessions
    const list = () => this.#with(homedir(), async (rpc) => {
      if (!rpc.can('list')) throw new Error('Antigravity CLI cannot list conversations.')
      const all = []
      let cursor
      for (let page = 0; page < 50; page++) {
        const listed = await rpc.request('session/list', cursor === undefined ? {} : { cursor })
        if (!Array.isArray(listed?.sessions)) throw new Error('Antigravity CLI returned an invalid conversation list.')
        all.push(...listed.sessions)
        cursor = listed?.nextCursor
        if (typeof cursor !== 'string' || cursor === '') break
      }
      return all.filter((one) => typeof one?.sessionId === 'string' && typeof one.cwd === 'string')
    })
    // Share one retry across projects. A rejected list lets GeckIt keep the previous board.
    const reading = list().catch(list)
    const entry = { sessions: reading }
    this.#listed = entry
    reading.then(() => { if (this.#listed === entry) entry.at = Date.now() }, () => { if (this.#listed === entry) this.#listed = undefined })
    return reading
  }

  /** This project's conversations, newest first. */
  async sessions(root) {
    return (await this.#everything())
      .filter((one) => samePlace(one.cwd, root))
      .sort((one, other) => (Date.parse(other.updatedAt ?? '') || 0) - (Date.parse(one.updatedAt ?? '') || 0))
  }

  forget() { this.#listed = undefined }

  async find(root, id) {
    if (!SAFE_ID.test(id)) return undefined
    return (await this.sessions(root)).find((one) => one.sessionId === id)
  }

  /** Replays each of these conversations in one `agy acp`, unless it is kept from before and unchanged since. */
  async #load(root, found) {
    const wanted = found.filter((one) => this.#read.get(one.sessionId)?.updatedAt !== one.updatedAt)
    if (wanted.length > 0) {
      await this.#with(root, async (rpc, box) => {
        for (const one of wanted) {
          const updates = []
          box.heard = (params) => { if (params.sessionId === one.sessionId) updates.push(params.update ?? {}) }
          try {
            await rpc.request('session/load', { sessionId: one.sessionId, cwd: root, mcpServers: [] })
            this.#read.set(one.sessionId, { updatedAt: one.updatedAt, items: itemsOf(root, one.sessionId, updates) })
            if (rpc.can('close')) await rpc.request('session/close', { sessionId: one.sessionId }).catch(() => undefined)
          } catch (error) {
            this.#log('warn', 'history.load.failed', { errorKind: error?.name ?? 'Error', code: typeof error?.code === 'number' ? error.code : null })
          }
          box.heard = () => {}
        }
      })
      if (this.#read.size > 200) for (const key of [...this.#read.keys()].slice(0, this.#read.size - 200)) this.#read.delete(key)
    }
    return found.map((one) => this.#read.get(one.sessionId)?.items)
  }

  /** A conversation's row on the board. The last thing said is known only once it has been read. */
  rowOf(root, session) {
    const items = this.#read.get(session.sessionId)?.updatedAt === session.updatedAt ? this.#read.get(session.sessionId).items : undefined
    const said = items === undefined ? undefined : [...items].reverse().find((one) => (one.kind === 'theirs' || one.kind === 'mine') && one.text.trim() !== '')
    const first = items?.find((one) => one.kind === 'mine')
    const title = typeof session.title === 'string' && session.title.trim() !== '' ? session.title : first === undefined ? 'Untitled' : first.text
    const updated = Date.parse(session.updatedAt ?? '')
    return {
      id: session.sessionId,
      root,
      title: firstLine(title, 80),
      stands: said === undefined ? '' : firstLine(said.text),
      at: Number.isFinite(updated) ? updated : 0,
      driven: false,
      cwd: root,
    }
  }

  async read(root, id) {
    const found = await this.find(root, id)
    if (found === undefined) return undefined
    const [items] = await this.#load(root, [found])
    return items === undefined ? undefined : { items, tasks: [] }
  }

  /**
   * The conversations in which a message says every word asked for. Reading means replaying,
   * so only the most recent few dozen of each project are searched.
   */
  async search(roots, asked) {
    const words = asked.toLowerCase().split(/\s+/).filter((word) => word !== '')
    if (words.length === 0) return []
    const found = []
    for (const root of roots) {
      const sessions = (await this.sessions(root).catch(() => [])).slice(0, SEARCHED_MOST)
      const all = await this.#load(root, sessions).catch(() => [])
      for (const [index, session] of sessions.entries()) {
        let count = 0
        let last = ''
        for (const item of all[index] ?? []) {
          if (item.kind !== 'mine' && item.kind !== 'theirs') continue
          const lower = item.text.toLowerCase()
          if (!words.every((word) => lower.includes(word))) continue
          count += 1
          last = item.text
        }
        if (count === 0) continue
        const lower = last.toLowerCase()
        const start = Math.max(0, lower.indexOf(words[0]) - 60)
        found.push({ id: session.sessionId, root, said: `${start > 0 ? '…' : ''}${last.slice(start, start + 160).replace(/\s+/g, ' ').trim()}`, count })
      }
    }
    return found
  }

  /**
   * A copy of the conversation under a new id, through session/fork.
   * agy forks the whole conversation: it takes no point to fork at, so `at` cannot be honoured.
   */
  async fork(root, id) {
    if (!SAFE_ID.test(id)) throw new Error('Antigravity CLI has no record of that conversation.')
    const fresh = await this.#with(root, async (rpc) => {
      if (!rpc.can('fork')) throw new Error('This Antigravity CLI cannot fork conversations.')
      const forked = await rpc.request('session/fork', { sessionId: id, cwd: root, mcpServers: [] })
      if (rpc.can('close')) await rpc.request('session/close', { sessionId: forked.sessionId }).catch(() => undefined)
      return forked.sessionId
    })
    this.forget(root)
    return fresh
  }

  /** Deletes the conversation with `agy conversations clean`, which also removes its backups. */
  async delete(root, id) {
    if ((await this.find(root, id)) === undefined) return false
    await runAgy(['conversations', 'clean', '--yes', id], { cwd: root, timeout: 30_000 })
    this.#read.delete(id)
    this.forget(root)
    return true
  }
}
