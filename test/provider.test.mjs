import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { create } from '../index.mjs'
import { optionFor, parseModels, parseUsage, wantedOf } from '../src/sessions.mjs'
import { itemsOf, samePlace } from '../src/history.mjs'

const fake = fileURLToPath(new URL('./fake-agy.mjs', import.meta.url))
const ID = 'abcdef12-0000-4000-8000-000000000001'
const FAMILY = 'plugin:antigravity'
let home
let project
let rpcLog
let state
const saved = {}

/** A path the way agy acp writes it. */
const agyPath = (path) => { const forward = resolve(path).replaceAll('\\', '/'); return /^[A-Za-z]:\//.test(forward) ? `/${forward}` : forward }

before(async () => {
  home = await mkdtemp(join(tmpdir(), 'geckit-agy-home-'))
  project = await mkdtemp(join(tmpdir(), 'geckit-agy-project-'))
  rpcLog = join(home, 'rpc.jsonl')
  state = join(home, 'fake-agy-state.json')
  for (const key of ['HOME', 'USERPROFILE', 'AGY_CLI_PATH', 'FAKE_AGY_LOG', 'FAKE_AGY_STATE', 'GEMINI_API_KEY']) saved[key] = process.env[key]
  process.env.HOME = home
  process.env.USERPROFILE = home
  process.env.AGY_CLI_PATH = fake
  process.env.FAKE_AGY_LOG = rpcLog
  process.env.FAKE_AGY_STATE = state
  delete process.env.GEMINI_API_KEY
  const file = join(project, 'src', 'login.ts')
  await writeFile(state, JSON.stringify({ sessions: {
    [ID]: {
      cwd: agyPath(project),
      title: 'Login bug fix',
      updatedAt: '2026-12-01T10:05:00Z',
      updates: [
        { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Fix the login bug please' } },
        { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Read the file' } },
        { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Looking ' } },
        { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'at it.' } },
        { sessionUpdate: 'tool_call', toolCallId: 'call_1', name: 'write_file', status: 'completed', kind: 'edit', title: `File ${agyPath(file)}`, locations: [{ path: agyPath(file) }], content: [{ type: 'diff', path: agyPath(file), newText: 'x' }] },
        { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'See https://github.com/acme/app/pull/7 too' } },
        { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done, fixed it.' } },
      ],
    },
    'elsewhere-0000-4000-8000-000000000002': { cwd: agyPath(join(project, 'sub')), title: 'In a subfolder', updatedAt: '2026-12-01T09:00:00Z', updates: [] },
  } }))
})

after(async () => {
  for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
  await rm(home, { recursive: true, force: true }).catch(() => undefined)
  await rm(project, { recursive: true, force: true }).catch(() => undefined)
})

const rpcSent = async () => (await readFile(rpcLog, 'utf8')).split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line))

const holdUntilEnded = (provider, options, answer) => new Promise((resolveHeld) => {
  const signals = []
  const items = new Map()
  const driver = provider.hold(options, (heard) => {
    for (const item of heard.items) items.set(item.id, item)
    signals.push(...heard.signals)
    for (const signal of heard.signals) {
      if (signal.kind === 'asks') driver.answer(signal.ask, answer)
      if (signal.kind === 'ended') resolveHeld({ driver, signals, items: [...items.values()] })
    }
  }, () => {})
  driver.send(options.text ?? 'Run the tests')
})

test('account, program, models and limits come from the CLI', async () => {
  const provider = create()
  try {
    const account = await provider.account()
    assert.equal(account.provider, FAMILY)
    assert.equal(account.here, true)
    assert.equal(account.signedIn, true)
    assert.equal(account.key, false)
    assert.equal((await provider.program()).version, '1.5.24')
    const models = await provider.models()
    assert.deepEqual(models.map((one) => one.value), ['gemini-4-neon-high', 'gemini-4-hydrogen-low', 'claude-opus-5-5-low'])
    assert.equal(models[0].name, 'Gemini 4 Neon (High)')
    assert.equal(models[0].version, '4')
    assert.equal(models[2].version, '5.5')
    const limits = await provider.limits(['gemini-4-neon-high'])
    assert.equal(limits.windows.has('gemini-4-neon-high'), true)
    assert.deepEqual(limits.quotas[0], { id: 'gemini-weekly', name: 'Gemini Week', part: 0.25, resetsAt: Date.parse('2026-12-08T08:07:42Z') })
    assert.equal(limits.quotas[1].resetsAt, undefined)
  } finally { provider.dispose() }
})

test('restart retries a transient history failure and never reports a failed list as empty', async () => {
  const data = JSON.parse(await readFile(state, 'utf8'))
  for (const listFailures of [1, 2]) {
    await writeFile(state, JSON.stringify({ ...data, listFailures }))
    const provider = create()
    try {
      if (listFailures === 2) await assert.rejects(provider.list([project]), /History unavailable/)
      assert.deepEqual((await provider.list([project])).map((row) => row.id), [`${FAMILY}:${ID}`])
    } finally { provider.dispose() }
  }
})

test('history: many projects are listed by one agy, not one each', async () => {
  const provider = create()
  try {
    const lists = async () => (await readFile(rpcLog, 'utf8').catch(() => '')).split('\n').filter((line) => line.includes('"session/list"')).length
    const before = await lists()
    const other = join(project, 'sub')
    const rows = await Promise.all([provider.list([project, other, home]), provider.list([project])])
    assert.deepEqual(rows[0].map((one) => one.title).sort(), ['In a subfolder', 'Login bug fix'])
    assert.equal(rows[1].length, 1)
    assert.equal(await lists() - before, 1)
  } finally { provider.dispose() }
})

test('history: list, read, search, links, fork and delete go through agy', async () => {
  const provider = create()
  const id = `${FAMILY}:${ID}`
  const rows = await provider.list([project])
  assert.equal(rows.length, 1, 'only this folder, not its subfolders')
  assert.equal(rows[0].id, id)
  assert.equal(rows[0].title, 'Login bug fix')
  assert.equal(rows[0].at, Date.parse('2026-12-01T10:05:00Z'))
  assert.equal((await provider.list([project], () => false)).length, 0)
  const read = await provider.read(project, id)
  assert.deepEqual(read.items.map((one) => one.kind), ['mine', 'thought', 'theirs', 'did', 'mine', 'theirs'])
  assert.equal(read.items[2].text, 'Looking at it.')
  assert.equal(read.items[3].path, 'src/login.ts')
  assert.equal((await provider.list([project]))[0].stands, 'Done, fixed it.')
  assert.equal(await provider.has(project, id), true)
  assert.equal(await provider.has(project, `${FAMILY}:00000000-dead`), false)
  const found = await provider.search([project], 'login bug')
  assert.equal(found[0].id, id)
  assert.equal(found[0].count, 1)
  assert.deepEqual(await provider.links(project, id), [{ url: 'https://github.com/acme/app/pull/7' }])
  const forked = await provider.fork(project, id, Date.now(), 'manual')
  assert.match(forked.id, /^plugin:antigravity:forked-/)
  assert.equal(forked.begun, true)
  assert.deepEqual((await provider.read(project, forked.id)).items.map((one) => one.kind), ['mine', 'thought', 'theirs', 'did', 'mine', 'theirs'])
  assert.equal((await provider.list([project])).length, 2)
  assert.equal(await provider.delete(project, forked.id), true)
  assert.equal((await provider.list([project])).length, 1)
  assert.equal(await provider.delete(project, `${FAMILY}:not-here`), false)
  assert.match(await readFile(rpcLog, 'utf8'), new RegExp(`CLEAN --yes ${forked.id.slice(FAMILY.length + 1)}`))
  provider.dispose()
})

test('a new conversation streams, asks permission, answers and ends', async () => {
  await writeFile(rpcLog, '')
  const provider = create()
  try {
    const id = await provider.create({ root: project, mode: 'auto', model: 'gemini-4-hydrogen-low' })
    assert.equal(id, `${FAMILY}:fake-session-0001`)
    assert.equal(await provider.has(project, id), true, 'a fresh conversation is known before agy lists it')
    const { driver, signals, items } = await holdUntilEnded(provider, { id, root: project, resume: false, mode: 'auto', model: 'gemini-4-hydrogen-low' }, 'session')
    const started = signals.find((one) => one.kind === 'started')
    assert.equal(started.session, id)
    assert.equal(started.mode, 'auto')
    assert.equal(started.model, 'gemini-4-hydrogen-low')
    assert.equal(started.key, false)
    const asks = signals.find((one) => one.kind === 'asks')
    assert.deepEqual(asks.wanted, { kind: 'command', command: 'npm test' })
    assert.equal(asks.line, 'tool:run-1')
    assert.ok(signals.some((one) => one.kind === 'resolved' && one.ask === asks.ask))
    assert.deepEqual(signals.find((one) => one.kind === 'spend'), { kind: 'spend', used: 1200, window: 1048576 })
    assert.equal(signals.find((one) => one.kind === 'said').text, 'Hello from fake Antigravity.')
    assert.deepEqual(signals.at(-1), { kind: 'ended', how: 'done' })
    assert.equal(items.find((one) => one.kind === 'theirs').text, 'Hello from fake Antigravity.')
    assert.equal(items.find((one) => one.kind === 'thought').text, '**Planning**')
    const tool = items.find((one) => one.id === 'tool:run-1')
    assert.equal(tool.live, false)
    assert.equal(tool.detail, 'ok')
    await driver.end()
    const rpc = await rpcSent()
    assert.ok(!rpc.some((one) => one.method === 'authenticate'), 'agy acp reuses the keyring sign-in')
    assert.ok(rpc.some((one) => one.method === 'session/set_mode' && one.params.modeId === 'auto'))
    assert.ok(rpc.some((one) => one.method === 'session/set_model' && one.params.modelId === 'gemini-4-hydrogen-low'))
    assert.ok(rpc.some((one) => one.result?.outcome?.optionId === 'allow'))
    assert.ok(rpc.some((one) => one.method === 'session/close'))
  } finally { provider.dispose() }
})

test('a held conversation resumes without replay; Stop cancels; rate limits end as limit', async () => {
  await writeFile(rpcLog, '')
  const provider = create()
  try {
    const id = `${FAMILY}:${ID}`
    const items = []
    const signals = []
    let left = false
    const driver = provider.hold({ id, root: project, resume: true, mode: 'manual' }, (heard) => { items.push(...heard.items); signals.push(...heard.signals) }, () => { left = true })
    driver.send('please wait')
    while (!items.some((one) => one.kind === 'theirs')) await new Promise((wake) => setTimeout(wake, 20))
    assert.ok(!items.some((one) => one.text === 'Done, fixed it.'))
    driver.stop()
    while (!signals.some((one) => one.kind === 'ended')) await new Promise((wake) => setTimeout(wake, 20))
    assert.deepEqual(signals.find((one) => one.kind === 'ended'), { kind: 'ended', how: 'stopped' })
    signals.length = 0
    driver.send('now fail')
    while (!signals.some((one) => one.kind === 'ended')) await new Promise((wake) => setTimeout(wake, 20))
    assert.equal(signals.find((one) => one.kind === 'ended').how, 'limit')
    await driver.end()
    assert.equal(left, true)
    const rpc = await rpcSent()
    assert.ok(rpc.some((one) => one.method === 'session/resume'))
    assert.ok(!rpc.some((one) => one.method === 'session/load'))
  } finally { provider.dispose() }
})

test('permission answers pick the matching option; requests and paths read the way GeckIt draws them', () => {
  const agy = [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }]
  assert.equal(optionFor(agy, 'once'), 'allow')
  assert.equal(optionFor(agy, 'session'), 'allow')
  assert.equal(optionFor(agy, 'no'), 'deny')
  const options = [{ optionId: 'always', name: 'Allow for this session', kind: 'allow_always' }, ...agy]
  assert.equal(optionFor(options, 'session'), 'always')
  assert.deepEqual(wantedOf('/p', { kind: 'edit', title: 'Edit', locations: [{ path: '/p/a.ts' }] }), { kind: 'write', paths: ['/p/a.ts'] })
  assert.deepEqual(wantedOf('C:/p', { kind: 'edit', title: 'Edit', locations: [{ path: '/C:/p/a.ts' }] }), { kind: 'write', paths: ['C:/p/a.ts'] })
  assert.deepEqual(wantedOf('/p', { kind: 'fetch', title: 'Fetch https://example.com/x' }), { kind: 'web', url: 'https://example.com/x' })
  assert.equal(samePlace('/C:/Users/x/proj', 'C:\\Users\\x\\proj\\'), process.platform === 'win32')
  assert.equal(samePlace('/tmp/a', '/tmp/a/'), true)
  assert.equal(itemsOf('/p', 's', [{ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '  ' } }]).length, 0)
})

test('parsers read what agy 1.5.24 prints', () => {
  assert.deepEqual(parseModels('gemini-4-neon-high\tGemini 4 Neon (High)\r\nFetching available models...\n\n'), [{ value: 'gemini-4-neon-high', id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)', version: '4' }])
  assert.deepEqual(parseUsage('{"command":{"data":{"groups":[]}}}'), [])
  const ordered = parseUsage(JSON.stringify({ command: { data: { groups: [{ name: 'G', buckets: [{ id: 'w', window: 'weekly', remaining_fraction: 0.9 }, { id: 'h', window: '5h', remaining_fraction: 0.5 }] }] } } }))
  assert.deepEqual(ordered.map((one) => one.id), ['h', 'w'])
})

test('correction runs headless and setInstructions writes and removes only its own rule file', async () => {
  await writeFile(rpcLog, '')
  const provider = create()
  assert.deepEqual(await provider.correct('helo', 'Fix the spelling', 'gemini-4-hydrogen-low'), { ok: true, text: 'hello' })
  const printed = (await readFile(rpcLog, 'utf8')).split('\n').find((line) => line.startsWith('PRINT '))
  const args = JSON.parse(printed.slice(6))
  assert.deepEqual(args.slice(0, 2), ['--output-format', 'json'])
  assert.ok(args.includes('--model') && args.includes('gemini-4-hydrogen-low'))
  const memory = join(home, '.gemini', 'GEMINI.md')
  await mkdir(join(home, '.gemini'), { recursive: true })
  await writeFile(memory, '# Mine\n')
  const rule = join(home, '.gemini', 'config', 'rules', 'geckit.md')
  await provider.setInstructions(true, {})
  await provider.setInstructions(true, {})
  const written = await readFile(rule, 'utf8')
  assert.match(written, /^---\ntrigger: always_on\n/)
  assert.match(written, /Working in GeckIt/)
  assert.equal(await readFile(memory, 'utf8'), '# Mine\n')
  await provider.setInstructions(false, {})
  assert.ok(!(await readdir(join(home, '.gemini', 'config', 'rules'))).includes('geckit.md'))
  assert.equal(await readFile(memory, 'utf8'), '# Mine\n')
  provider.dispose()
})
