#!/usr/bin/env node
// A stand-in for Antigravity CLI (`agy`): `--version`, `models`, `usage --json`, `conversations clean`,
// `-p` and `acp`, with no model calls. Shapes follow what agy 1.5.24 printed. Conversations live in
// the JSON file FAKE_AGY_STATE so separate processes see the same ones.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
const log = (line) => { if (process.env.FAKE_AGY_LOG) appendFileSync(process.env.FAKE_AGY_LOG, `${line}\n`) }
const statePath = process.env.FAKE_AGY_STATE
const load = () => (statePath && existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { sessions: {} })
const save = (state) => { if (statePath) writeFileSync(statePath, JSON.stringify(state, null, 2)) }
/** Paths the way agy acp writes them: forward slashes, and "/C:/..." on Windows. */
const agyPath = (path) => { const forward = resolve(path).replaceAll('\\', '/'); return /^[A-Za-z]:\//.test(forward) ? `/${forward}` : forward }
const plain = (path) => { const full = resolve(/^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path).replace(/[\\/]+$/, ''); return process.platform === 'win32' ? full.toLowerCase() : full }

if (args[0] === '--version') { process.stdout.write('1.5.24\n'); process.exit(0) }
if (args[0] === 'models') {
  process.stderr.write('Fetching available models...\n')
  process.stdout.write('gemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)\n')
  process.exit(0)
}
if (args[0] === 'usage') {
  process.stdout.write(JSON.stringify({ conversation_id: '', status: 'SUCCESS', response: '', command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', buckets: [{ id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.75, reset_time: '2026-12-08T08:07:42Z' }] },
    { name: 'Claude and GPT models', buckets: [{ id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' }] },
  ] } } }))
  process.exit(0)
}
if (args[0] === 'conversations' && args[1] === 'clean') {
  log(`CLEAN ${args.slice(2).join(' ')}`)
  const flags = args.slice(2)
  if (flags[0] !== '--yes') { process.stderr.write(`Error: conversation "${flags.at(-1)}" not found\n`); process.exit(1) }
  const state = load()
  for (const id of flags.slice(1)) {
    if (state.sessions[id] === undefined) { process.stderr.write(`Error: conversation "${id}" not found\n`); process.exit(1) }
    delete state.sessions[id]
  }
  save(state)
  process.stdout.write('Deleted.\n')
  process.exit(0)
}
const print = args.indexOf('-p')
if (print !== -1) {
  log(`PRINT ${JSON.stringify(args)}`)
  const prompt = args[print + 1] ?? ''
  process.stdout.write(JSON.stringify({ conversation_id: '11111111-2222-4333-8444-555555555555', status: 'SUCCESS', response: prompt.includes('helo') ? 'hello\n' : 'unchanged', duration_seconds: 0.1, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 2 } }))
  process.exit(0)
}
if (args[0] !== 'acp') { process.stderr.write(`fake agy: unknown ${args.join(' ')}\n`); process.exit(2) }

const send = (value) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...value })}\n`)
const update = (sessionId, value) => send({ method: 'session/update', params: { sessionId, update: value } })
const modes = { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'accept-edits', name: 'Accept edits' }, { id: 'auto', name: 'Auto' }, { id: 'plan', name: 'Plan' }] }
const models = { availableModels: [{ modelId: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' }, { modelId: 'gemini-4-hydrogen-low', name: 'Gemini 4 Hydrogen (Low)' }], currentModelId: 'gemini-4-neon-high' }
const capabilities = { loadSession: true, promptCapabilities: { image: true, audio: false, embeddedContext: true }, sessionCapabilities: { resume: {}, close: {}, load: {}, list: {}, additionalDirectories: {}, fork: {} } }
const waiting = new Map()
const open = new Map()
let prompting
let next = 1000
let fresh = 1

for await (const line of createInterface({ input: process.stdin })) {
  log(line)
  const message = JSON.parse(line)
  if (message.method === undefined) { waiting.get(message.id)?.(message.result); waiting.delete(message.id); continue }
  const reply = (result) => send({ id: message.id, result })
  const refuse = (code, text) => send({ id: message.id, error: { code, message: text } })
  const params = message.params ?? {}
  switch (message.method) {
    case 'initialize': reply({ protocolVersion: 1, agentCapabilities: capabilities, agentInfo: { name: 'Antigravity ACP Server', version: '1.5.24' }, authMethods: [{ id: 'oauth-personal', name: 'Log in with Google' }, { id: 'gemini-api-key', name: 'Gemini API key' }] }); break
    case 'session/new': {
      const sessionId = `fake-session-000${fresh++}`
      open.set(sessionId, { cwd: agyPath(params.cwd), updates: [] })
      reply({ sessionId, modes, models })
      break
    }
    case 'session/list': {
      const state = load()
      if (state.listFailures > 0) {
        state.listFailures--
        save(state)
        refuse(-32603, 'History unavailable')
        break
      }
      const sessions = Object.entries(state.sessions)
        .filter(([, one]) => params.cwd === undefined || `${plain(one.cwd)}/`.startsWith(`${plain(params.cwd)}/`) || plain(one.cwd) === plain(params.cwd))
        .map(([sessionId, one]) => ({ sessionId, cwd: one.cwd, title: one.title, updatedAt: one.updatedAt }))
      reply({ sessions })
      break
    }
    case 'session/load':
    case 'session/resume': {
      const kept = load().sessions[params.sessionId]
      if (kept === undefined) { refuse(-32002, `Session not found: ${params.sessionId}`); break }
      open.set(params.sessionId, { cwd: kept.cwd, updates: [] })
      if (message.method === 'session/load') for (const one of kept.updates) update(params.sessionId, one)
      reply({ sessionId: params.sessionId, modes, models })
      break
    }
    case 'session/fork': {
      const state = load()
      const kept = state.sessions[params.sessionId]
      if (kept === undefined) { refuse(-32002, `Session not found: ${params.sessionId}`); break }
      const sessionId = `forked-${Object.keys(state.sessions).length}-0000-4000-8000-000000000000`
      state.sessions[sessionId] = { ...kept, title: kept.updates.find((one) => one.sessionUpdate === 'user_message_chunk')?.content.text ?? '', updatedAt: '2026-12-04T13:00:00Z' }
      save(state)
      reply({ sessionId, modes, models })
      break
    }
    case 'session/close': open.delete(params.sessionId); reply({}); break
    case 'session/set_mode': case 'session/set_model': reply({}); break
    case 'session/cancel': prompting?.({ stopReason: 'cancelled' }); break
    case 'session/prompt': {
      const { sessionId, prompt } = params
      const text = prompt.find((one) => one.type === 'text')?.text ?? ''
      const id = message.id
      void (async () => {
        update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '**Planning**' } })
        update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello ' } })
        update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'from fake Antigravity.' } })
        if (text.includes('wait')) {
          const result = await new Promise((resolveTurn) => { prompting = resolveTurn })
          send({ id, result })
          return
        }
        if (text.includes('fail')) { send({ id, error: { code: 429, message: 'Rate limit exceeded. Try again later.' } }); return }
        update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'run-1', name: 'run_command', status: 'pending', title: 'npm test', kind: 'execute' })
        const ask = next++
        const answered = new Promise((resolveAsk) => waiting.set(ask, resolveAsk))
        send({ id: ask, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId: 'run-1', status: 'pending', title: 'npm test', kind: 'execute' }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] } })
        const outcome = await answered
        log(`OUTCOME ${JSON.stringify(outcome)}`)
        update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'run-1', status: outcome.outcome.optionId === 'deny' ? 'failed' : 'completed', content: [{ type: 'content', content: { type: 'text', text: 'ok' } }] })
        update(sessionId, { sessionUpdate: 'usage_update', used: 1200, size: 1048576 })
        const state = load()
        const was = state.sessions[sessionId] ?? { cwd: open.get(sessionId)?.cwd ?? '', title: 'Fake title', updates: [] }
        state.sessions[sessionId] = { ...was, updatedAt: '2026-12-04T12:00:00Z', updates: [...was.updates, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } }, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello from fake Antigravity.' } }] }
        save(state)
        send({ id, result: { stopReason: 'end_turn' } })
      })()
      break
    }
    default: refuse(-32601, `Method not found: ${message.method}`)
  }
}
