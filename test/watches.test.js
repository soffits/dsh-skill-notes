import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import * as plugin from '../index.js'
import { updateHook } from '../src/hooks.js'
import { writerRecord } from '../src/own.js'
import { history, parseStanding, standingList } from '../src/standing.js'
import { watchTool } from '../src/tool.js'

function put(path, text, at) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  if (at !== undefined) utimesSync(path, at / 1000, at / 1000)
}

function world({ list = '', settings = { minSecondsBetween: 0 }, writers = writerRecord(), id = 'session-aaaaaaaa-1' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'watches-'))
  const events = []
  const nodes = []
  const listFile = join(dir, 'watched-files.toml')
  put(listFile, list)
  const add = (type, data, visible = true) => {
    const seq = events.length
    events.push({ seq, type, data, time: Date.now() })
    if (visible) nodes.push(seq)
    return seq
  }
  const call = (name, args, result = {}) => {
    const callId = `c${events.length}`
    add('tool/call', { callId, name, arguments: JSON.stringify(args) }, false)
    result.act?.()
    add('tool/result', { message: { toolCallId: callId, content: [{ type: 'text', text: 'ok' }] }, meta: result.meta })
  }
  const entries = standingList(listFile, (text) => assert.fail(text))
  const hook = updateHook({
    settings: plugin.Config(settings),
    skillLookup: async () => undefined,
    persona: () => undefined,
    warn: (text) => assert.fail(text),
    entries,
    store: history(join(dir, '.history')),
    cwdOf: async () => dir,
    writers,
  })
  const agent = { session: { id, readEvents: async () => events, surface: { nodes } } }
  const step = async () => {
    const decision = await hook({ agent, messages: [], step: 2, signal: new AbortController().signal }, async () => ({ kind: 'continue', messages: [] }))
    const [notice] = decision.messages
    if (notice) add('user/message', { source: notice.source, content: notice.content })
    return notice?.content[0].text
  }
  const tool = watchTool({ standingFile: listFile, entries, cwdOf: async () => dir })
  const watch = async (args) => {
    const value = await tool.execute(args, { agent })
    call('file_watch', args, { meta: tool.output.presentationMeta(args, value) })
    return value.text
  }
  const read = (path, text) => call('read', { file_path: path }, {
    meta: { path, offset: 1, totalLines: text.split('\n').length - 1, lines: text.trimEnd().split('\n').map((line, at) => ({ number: at + 1, text: line })) },
  })
  const message = (source) => add('user/message', { source, content: [] })
  add('request/context', { provider: 'acme', model: 'large-1' }, false)
  return { dir, events, nodes, add, call, step, watch, read, message, path: (name) => join(dir, name) }
}

const later = () => Date.now() + 5000

test('any file the session read is watched, wherever it lives', async () => {
  const w = world()
  put(w.path('a.txt'), 'one\n')
  w.read(w.path('a.txt'), 'one\n')
  assert.equal(await w.step(), undefined)
  put(w.path('a.txt'), 'two\n', later())
  assert.match(await w.step(), /Read earlier: .*a\.txt changed:\n```diff\n@@.*\n-one\n\+two/)
})

test('the session is not told about its own edits and shell commands', async () => {
  const w = world()
  for (const name of ['a.txt', 'b.txt', 'c.txt']) {
    put(w.path(name), 'one\n')
    w.read(w.path(name), 'one\n')
  }
  w.call('edit', { file_path: w.path('a.txt') }, { act: () => put(w.path('a.txt'), 'two\n') })
  w.call('bash', { command: 'sed -i s/one/two/ b.txt' }, { act: () => put(w.path('b.txt'), 'two\n') })
  w.call('bash', { command: 'git checkout other-branch' }, { act: () => put(w.path('c.txt'), 'two\n') })
  assert.equal(await w.step(), undefined)
  put(w.path('a.txt'), 'three\n', later())
  assert.match(await w.step(), /-two\n\+three/)
})

test('a change during an unrelated command is still told', async () => {
  const w = world()
  put(w.path('a.txt'), 'one\n')
  w.read(w.path('a.txt'), 'one\n')
  w.call('bash', { command: 'ls' }, { act: () => put(w.path('a.txt'), 'two\n') })
  assert.match(await w.step(), /a\.txt changed/)
})

test('the writer is named only when another session recorded that write', async () => {
  const writers = writerRecord()
  const w = world({ writers })
  put(w.path('a.txt'), 'one\n')
  w.read(w.path('a.txt'), 'one\n')
  const at = later()
  put(w.path('a.txt'), 'two\n', at)
  writers.note(w.path('a.txt'), 'session-bbbbbbbb-2', at)
  assert.match(await w.step(), /a\.txt changed, written by session bbbbbbbb:/)
  put(w.path('a.txt'), 'three\n', at + 60000)
  assert.doesNotMatch(await w.step(), /written by/)
})

test('a watched file and folder are reported until the watch is removed', async () => {
  const w = world()
  put(w.path('config.ini'), 'a=1\n')
  put(w.path('inbox/first'), 'x')
  await w.watch({ action: 'add', path: 'config.ini', why: 'the build reads it' })
  await w.watch({ action: 'add', path: 'inbox' })
  assert.equal(await w.step(), undefined)
  put(w.path('config.ini'), 'a=2\n', later())
  put(w.path('inbox/second'), 'y', later())
  rmSync(w.path('inbox/first'))
  const text = await w.step()
  assert.match(text, /Watched: .*config\.ini \(the build reads it\) changed:\n```diff\n@@.*\n-a=1\n\+a=2/)
  assert.match(text, /Watched: .*inbox changed:\nadded second\nremoved first/)
  assert.equal(await w.step(), undefined)
  assert.match(await w.watch({ action: 'list' }), /config\.ini \(the build reads it\)/)
  await w.watch({ action: 'remove', path: 'config.ini' })
  put(w.path('config.ini'), 'a=3\n', later() + 5000)
  assert.equal(await w.step(), undefined)
})

test('a watch on a file that does not exist yet reports when it appears', async () => {
  const w = world()
  await w.watch({ action: 'add', path: 'result.log' })
  assert.equal(await w.step(), undefined)
  put(w.path('result.log'), 'done\n', later())
  assert.match(await w.step(), /result\.log now exists/)
})

test('a removed path stays quiet even when it was read', async () => {
  const w = world()
  put(w.path('a.txt'), 'one\n')
  w.read(w.path('a.txt'), 'one\n')
  await w.watch({ action: 'remove', path: 'a.txt' })
  put(w.path('a.txt'), 'two\n', later())
  assert.equal(await w.step(), undefined)
})

test('the same file is told at most once per interval, then with the whole difference', async () => {
  const w = world({ settings: {} })
  put(w.path('a.txt'), 'one\n')
  w.read(w.path('a.txt'), 'one\n')
  put(w.path('a.txt'), 'two\n', later())
  assert.match(await w.step(), /\+two/)
  put(w.path('a.txt'), 'three\n', later())
  assert.equal(await w.step(), undefined)
  w.events.findLast((event) => event.type === 'user/message').time -= 601000
  assert.match(await w.step(), /-two\n\+three/)
})

test('a standing list reaches every session, within its model and people limits', async () => {
  const list = [
    '[people]',
    'alex = ["telegram:1"]',
    '[[watch]]',
    'path = "shared.md"',
    'why = "house rules"',
    '[[watch]]',
    'path = "private.md"',
    'why = "preferences"',
    'people = ["alex"]',
    '[[watch]]',
    'path = "other-model.md"',
    'why = "not for this model"',
    'models = ["^other/"]',
  ].join('\n')
  const send = (w, id) => w.message({ kind: 'user', principal: { kind: 'telegram-user', channel: 'telegram', id } })
  for (const [sender, sees] of [[undefined, false], ['1', true], ['2', false]]) {
    const w = world({ list })
    for (const name of ['shared.md', 'private.md', 'other-model.md']) put(w.path(name), 'old\n', Date.now() - 60000)
    if (sender) send(w, sender)
    assert.equal(await w.step(), undefined)
    for (const name of ['shared.md', 'private.md', 'other-model.md']) put(w.path(name), 'new\n', later())
    const text = await w.step()
    assert.match(text, /Watched: .*shared\.md \(house rules\) changed:\n```diff\n@@.*\n-old\n\+new/)
    assert.equal(/private\.md/.test(text), sees)
    assert.doesNotMatch(text, /other-model\.md/)
    assert.equal(await w.step(), undefined)
  }
})

test('a bad standing list is reported and does not break the step', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'standing-'))
  const file = join(dir, 'list.toml')
  writeFileSync(file, '[[watch]\n')
  const warnings = []
  assert.deepEqual(await standingList(file, (text) => warnings.push(text))(), [])
  assert.equal(warnings.length, 1)
  assert.equal(parseStanding('[[watch]]\npath = "~/x"\n', dir)[0].path.startsWith('/'), true)
})

test('a file that looks like a secret is announced without its text', async () => {
  const w = world()
  put(w.path('.env'), 'TOKEN=old\n')
  w.read(w.path('.env'), 'TOKEN=old\n')
  put(w.path('.env'), 'TOKEN=new\n', later())
  const text = await w.step()
  assert.match(text, /\.env changed\./)
  assert.doesNotMatch(text, /TOKEN/)
  assert.doesNotMatch(JSON.stringify(w.events.at(-1).data.source), /TOKEN/)
})

test('a read path with brackets is a file, not a glob', async () => {
  const w = world()
  put(w.path('app/[slug]/page.js'), 'one\n')
  w.read(w.path('app/[slug]/page.js'), 'one\n')
  assert.equal(await w.step(), undefined)
  put(w.path('app/[slug]/page.js'), 'two\n', later())
  assert.match(await w.step(), /-one\n\+two/)
})

test('reads are left alone once a session has used a remote host', async () => {
  const w = world()
  put(w.path('a.txt'), 'local\n')
  w.call('change_host', { host: 'build-box' })
  w.read(w.path('a.txt'), 'remote\n')
  assert.equal(await w.step(), undefined)
})

test('a sender nobody can identify keeps private entries out', async () => {
  const list = ['[people]', 'alex = ["telegram:1"]', '[[watch]]', 'path = "private.md"', 'why = "preferences"', 'people = ["alex"]'].join('\n')
  const w = world({ list })
  put(w.path('private.md'), 'old\n', Date.now() - 60000)
  w.message({ kind: 'user', principal: { kind: 'telegram-user', channel: 'telegram', id: '1' } })
  assert.equal(await w.step(), undefined)
  w.message({ kind: 'user', rpcId: 'x' })
  put(w.path('private.md'), 'new\n', later())
  assert.equal(await w.step(), undefined)
})
