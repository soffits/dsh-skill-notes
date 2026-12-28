import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import * as plugin from '../index.js'

const AGENT = 'session-aaaaaaaa-1'
const OTHER = 'session-bbbbbbbb-2'

function harness(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const dir = mkdtempSync(join(tmpdir(), 'reported-'))
  const home = join(dir, 'home')
  const saved = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const listeners = new Map()
  const services = {
    skills: { get: async () => undefined },
    workingDirectory: { host: () => undefined, get: () => dir, ensure: async () => dir },
    tools: { register: () => {} },
  }
  const ctx = {
    ...services,
    logger: { warn: (text) => assert.fail(text) },
    get: (name) => services[name],
    inject: (names, use) => { if (names.every((name) => name in services)) use(ctx) },
    on(name, listener, { prepend = false } = {}) {
      const all = listeners.get(name) ?? []
      listeners.set(name, prepend ? [listener, ...all] : [...all, listener])
    },
  }
  const waterfall = (name, args, last) => {
    const run = (index) => {
      const listener = listeners.get(name)?.[index]
      return listener ? listener(...args, () => run(index + 1)) : last()
    }
    return run(0)
  }
  plugin.apply(ctx, plugin.Config({ minSecondsBetween: 0 }))
  if (saved === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = saved
  const elsewhere = new Map()
  ctx.on('tools/execute', async (exec, next) => elsewhere.get(exec) ?? next(), { prepend: true })

  const session = (id) => {
    const events = []
    const nodes = []
    const agent = { session: { id, readEvents: async (from = 0) => events.slice(from), surface: { nodes } } }
    const add = (type, data) => {
      nodes.push(events.length)
      events.push({ seq: events.length, type, data, time: Date.now() })
    }
    const call = async (name, args, { result, act, meta } = {}) => {
      const exec = { name, arguments: args, agent }
      if (result) elsewhere.set(exec, result)
      const callId = `c${events.length}`
      add('tool/call', { callId, name, arguments: JSON.stringify(args) })
      const outcome = await waterfall('tools/execute', [exec], async () => {
        act?.()
        return { isError: false, value: {}, content: [] }
      })
      await waterfall('tools/post-execute', [exec, outcome], async () => ({ kind: 'accept' }))
      add('tool/result', { message: { toolCallId: callId, isError: outcome.isError, content: [] }, meta })
    }
    const step = async () => {
      const decision = await waterfall('agent/pre-step', [{ agent, messages: [], step: 2, signal: new AbortController().signal }], async () => ({ kind: 'continue', messages: [] }))
      const [notice] = decision.messages
      if (notice) add('user/message', { source: notice.source, content: notice.content })
      return notice?.content[0].text
    }
    const read = (path, text) => call('read', { file_path: path }, {
      meta: { path, offset: 1, totalLines: text.trimEnd().split('\n').length, lines: text.trimEnd().split('\n').map((line, at) => ({ number: at + 1, text: line })) },
    })
    const reported = (name, args, value) => call(name, args, { result: { isError: false, value, content: [] } })
    return {
      call,
      read,
      step,
      reportEdit: (path, before, after) => reported('edit', { file_path: path, old_string: '', new_string: '' }, { path, before, after }),
      reportWrite: (path, before, content, after = content) => reported('write', { file_path: path, content }, { path, operation: before === null ? 'create' : 'update', before, after }),
      reportRead: (path) => reported('read', { file_path: path }, { path, offset: 1, lines: [], totalLines: 0 }),
      reportFailure: () => call('edit', { file_path: 'x' }, { result: { isError: true, error: { message: 'no' }, content: [] } }),
    }
  }
  const file = (name, text) => {
    const path = join(dir, name)
    writeFileSync(path, text)
    return path
  }
  const writes = () => {
    try {
      return JSON.parse(readFileSync(join(home, 'skill-notes', 'writers.json'), 'utf8')).writes
    } catch {
      return []
    }
  }
  return { dir, file, session, writes, pass: (ms) => t.mock.timers.tick(ms) }
}

async function readers(h, name, text) {
  const path = h.file(name, text)
  const [mine, other] = [h.session(AGENT), h.session(OTHER)]
  for (const each of [mine, other]) {
    await each.read(path, text)
    assert.equal(await each.step(), undefined)
  }
  return { path, mine, other }
}

const BY_AGENT = /a\.txt changed, written by session aaaaaaaa:/
const UNKNOWN = /Writer unknown, unverified/

test('a reported edit or write is quiet for its session and named to others', async (t) => {
  for (const kind of ['reportEdit', 'reportWrite']) {
    for (const [before, after] of [['one\n', 'two\n'], ['one\r\n', 'two\r\n'], ['één', '二']]) {
      const h = harness(t)
      const { path, mine, other } = await readers(h, 'a.txt', before)
      h.file('a.txt', after)
      await mine[kind](path, before, after)
      assert.equal(await mine.step(), undefined)
      const text = await other.step()
      assert.match(text, BY_AGENT)
      assert.doesNotMatch(text, UNKNOWN)
      t.mock.timers.reset()
    }
  }
})

test('a reported write counts by its content, not by the text made for the diff', async (t) => {
  const h = harness(t)
  const { path, mine, other } = await readers(h, 'a.txt', 'one\n')
  h.file('a.txt', 'two')
  await mine.reportWrite(path, 'one\n', 'two', 'two\n')
  assert.equal(await mine.step(), undefined)
  assert.match(await other.step(), BY_AGENT)
})

test('a file created by a reported write is credited in a watched folder', async (t) => {
  const h = harness(t)
  const folder = join(h.dir, 'inbox')
  mkdirSync(folder)
  mkdirSync(join(h.dir, 'home'), { recursive: true })
  h.file('home/watched-files.toml', `[[watch]]\npath = ${JSON.stringify(folder)}\nwhy = "news"\n`)
  const [mine, other] = [h.session(AGENT), h.session(OTHER)]
  for (const each of [mine, other]) {
    await each.call('ls', {})
    assert.equal(await each.step(), undefined)
  }
  const path = h.file('inbox/new.txt', 'hello\n')
  await mine.reportWrite(path, null, 'hello\n')
  assert.equal(h.writes().at(-1).before, 'absent')
  assert.equal(await mine.step(), undefined)
  assert.match(await other.step(), /inbox[^\n]*, written by session aaaaaaaa:\n```\nadded new\.txt/)
})

test('a call that ran here is recorded once, from the disk', async (t) => {
  const h = harness(t)
  const { path, mine, other } = await readers(h, 'a.txt', 'one\r\n')
  await mine.call('edit', { file_path: path }, { act: () => h.file('a.txt', 'two\r\n') })
  assert.equal(h.writes().length, 1)
  assert.equal(await mine.step(), undefined)
  assert.match(await other.step(), BY_AGENT)
})

test('writes already on disk are waited for while their reports arrive', async (t) => {
  const h = harness(t)
  const paths = ['a.txt', 'b.txt', 'c.txt'].map((name) => h.file(name, 'one\n'))
  const mine = h.session(AGENT)
  for (const path of paths) await mine.read(path, 'one\n')
  assert.equal(await mine.step(), undefined)
  h.file('a.txt', 'three\n')
  h.file('b.txt', 'two\n')
  h.file('c.txt', 'two\n')
  const reports = [
    () => mine.reportRead(paths[0]),
    () => mine.reportEdit(paths[0], 'one\n', 'two\n'),
    () => mine.reportFailure(),
    () => mine.reportEdit(paths[1], 'one\n', 'two\n'),
    () => mine.reportEdit(paths[2], 'one\n', 'two\n'),
    () => mine.reportEdit(paths[0], 'two\n', 'three\n'),
  ]
  for (const report of reports) {
    await report()
    assert.equal(await mine.step(), undefined)
  }
  assert.equal(await mine.step(), undefined)
})

test('an outside change is told once the reports stop, or after the limit while they go on', async (t) => {
  for (const goesOn of [false, true]) {
    const h = harness(t)
    const { path, mine } = await readers(h, 'a.txt', 'one\n')
    h.file('a.txt', 'injected\n')
    await mine.reportEdit(path, 'one\n', 'two\n')
    assert.equal(await mine.step(), undefined)
    if (goesOn) {
      h.pass(31_000)
      await mine.reportRead(path)
    }
    assert.match(await mine.step(), UNKNOWN)
    t.mock.timers.reset()
  }
})

test('a session that reports nothing hears of an unknown change at once', async (t) => {
  const h = harness(t)
  const { path, mine, other } = await readers(h, 'a.txt', 'one\n')
  h.file('a.txt', 'injected\n')
  await mine.reportEdit(path, 'one\n', 'two\n')
  assert.match(await other.step(), UNKNOWN)
})
