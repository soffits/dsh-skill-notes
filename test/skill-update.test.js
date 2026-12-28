import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import * as plugin from '../index.js'
import { updateHook } from '../src/hooks.js'
import { personaText, personaWatch } from '../src/persona.js'
import { noteBlock } from '../src/notes.js'

const settings = plugin.Config({ minSecondsBetween: 0 })

function put(path, text) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

async function world(files = { 'SKILL.md': '# Demo\n\nOld rule.\n' }) {
  const dir = mkdtempSync(join(tmpdir(), 'skill-update-'))
  for (const [name, text] of Object.entries(files)) put(join(dir, name), text)
  const events = []
  const nodes = []
  const add = (type, data, visible = true) => {
    const seq = events.length
    events.push({ seq, type, data, time: Date.now() })
    if (visible) nodes.push(seq)
  }
  const call = (name, args, text, meta) => {
    const callId = `c${events.length}`
    add('tool/call', { callId, name, arguments: JSON.stringify(args) }, false)
    add('tool/result', { message: { toolCallId: callId, content: [{ type: 'text', text }] }, meta })
  }
  const body = () => readFileSync(join(dir, 'SKILL.md'), 'utf8').trim()
  const rendered = async (content = body()) => {
    const note = await noteBlock(dir, settings)
    const inner = note ? `${content}\n\n${note}` : content
    return `<skill_content name="demo">\n<skill_resources>\nBase directory for this skill: ${dir}\n</skill_resources>\n\n<skill_instructions>\n${inner}\n</skill_instructions>\n</skill_content>`
  }
  const load = async (text) => call('skill', { name: 'demo' }, text ?? await rendered())
  const read = (path, offset = 1, limit = 2000) => {
    const all = readFileSync(path, 'utf8').replace(/\n$/, '').split('\n')
    const lines = all.slice(offset - 1, offset - 1 + limit).map((text, at) => ({ number: offset + at, text }))
    call('read', { file_path: path }, 'numbered', { path, offset, lines, totalLines: all.length })
  }
  const hook = updateHook({
    settings,
    skillLookup: async () => ({ content: body(), resourceBase: { kind: 'directory', path: dir } }),
    persona: () => undefined,
    writers: {
      saw: () => {},
      takeReporting: () => false,
      lastSeen: () => ({ hash: 'seen', at: 0 }),
      chain: () => ['session-bbbbbbbb-2'],
      since: () => ['session-bbbbbbbb-2'],
    },
    warn: (text) => assert.fail(text),
  })
  const agent = { session: { readEvents: async (from = 0) => events.slice(from), surface: { nodes } } }
  const step = async () => {
    const decision = await hook({ agent, messages: [], step: 2, signal: new AbortController().signal }, async () => ({ kind: 'continue', messages: [] }))
    const [notice] = decision.messages
    if (notice) add('user/message', { source: notice.source, content: notice.content })
    return notice?.content[0].text
  }
  return { dir, events, nodes, add, load, read, rendered, step }
}

test('a changed body is announced once, with the changed lines', async () => {
  const w = await world()
  await w.load()
  assert.equal(await w.step(), undefined)
  put(join(w.dir, 'SKILL.md'), '# Demo\n\nNew rule.\n')
  const text = await w.step()
  assert.match(text, /^<system-reminder>/)
  assert.match(text, /Skill `demo`: .*SKILL\.md changed, written by session bbbbbbbb:/)
  assert.match(text, /-Old rule\.\n\+New rule\./)
  assert.doesNotMatch(text, /local\.md/)
  assert.equal(await w.step(), undefined)
  put(join(w.dir, 'SKILL.md'), '# Demo\n\nThird rule.\n')
  assert.match(await w.step(), /-New rule\.\n\+Third rule\./)
})

test('the notice file records, not memory, say what was already announced', async () => {
  const w = await world()
  await w.load()
  put(join(w.dir, 'SKILL.md'), 'Changed.\n')
  await w.step()
  assert.equal(w.events.at(-1).data.source.kind, 'skill-update')
  assert.equal(w.events.at(-1).data.source.form, 'instructions')
  assert.equal(await w.step(), undefined)
  await w.load()
  assert.equal(await w.step(), undefined)
})

test('a change to local.md alone is announced, and so is a new local.md', async () => {
  const w = await world({ 'SKILL.md': 'Body.\n', 'local.md': 'Use account A.\n' })
  await w.load()
  assert.equal(await w.step(), undefined)
  put(join(w.dir, 'local.md'), 'Use account B.\n')
  const text = await w.step()
  assert.match(text, /local\.md changed/)
  assert.doesNotMatch(text, /SKILL\.md/)
  const bare = await world()
  await bare.load()
  for (const event of bare.events) event.time -= 10000
  put(join(bare.dir, 'local.md'), 'Fresh note.\n')
  assert.match(await bare.step(), /\+Fresh note\./)
})

test('touched or rewritten with the same text is not a change', async () => {
  const w = await world({ 'SKILL.md': 'Body.\n', 'local.md': 'Note.\n', 'references/a.md': 'one\ntwo\n' })
  await w.load()
  w.read(join(w.dir, 'references/a.md'))
  const later = new Date(Date.now() + 60000)
  for (const name of ['SKILL.md', 'local.md', 'references/a.md']) utimesSync(join(w.dir, name), later, later)
  assert.equal(await w.step(), undefined)
})

test('what was compacted away gets no notice', async () => {
  const w = await world()
  await w.load()
  put(join(w.dir, 'SKILL.md'), 'Changed.\n')
  w.nodes.length = 0
  assert.equal(await w.step(), undefined)
})

test('a referenced file the session read is compared line by line', async () => {
  const w = await world({ 'SKILL.md': 'Body.\n', 'references/a.md': 'one\ntwo\nthree\n', 'references/b.md': 'x\ny\nz\n', 'other.md': 'never read\n' })
  await w.load()
  w.read(join(w.dir, 'references/a.md'))
  w.read(join(w.dir, 'references/b.md'), 1, 1)
  put(join(w.dir, 'other.md'), 'changed\n')
  put(join(w.dir, 'references/b.md'), 'x\nchanged outside what was read\n')
  assert.equal(await w.step(), undefined)
  put(join(w.dir, 'references/a.md'), 'one\ntwo\nthree\nfour\n')
  assert.match(await w.step(), /references\/a\.md changed, written by session bbbbbbbb:\n```diff\n[\s\S]*\+four/)
  assert.equal(await w.step(), undefined)
  rmSync(join(w.dir, 'references/a.md'))
  assert.match(await w.step(), /references\/a\.md was removed\./)
  assert.equal(await w.step(), undefined)
})

test('reading a file again moves its baseline', async () => {
  const w = await world({ 'SKILL.md': 'Body.\n', 'references/a.md': 'one\n' })
  await w.load()
  w.read(join(w.dir, 'references/a.md'))
  put(join(w.dir, 'references/a.md'), 'uno\n')
  w.read(join(w.dir, 'references/a.md'))
  assert.equal(await w.step(), undefined)
})

test('a skill reached through a link, read by its real path, is still tracked', async () => {
  const w = await world({ 'SKILL.md': 'Body.\n', 'references/a.md': 'one\n' })
  const link = `${w.dir}-link`
  symlinkSync(w.dir, link)
  await w.load((await w.rendered()).replace(w.dir, link))
  w.read(join(w.dir, 'references/a.md'))
  put(join(w.dir, 'references/a.md'), 'two\n')
  assert.match(await w.step(), /a\.md changed/)
})

test('a skill a person named is tracked like a tool load', async () => {
  const w = await world()
  w.add('user/message', { source: { kind: 'skill-invocation', name: 'demo' }, content: [{ type: 'text', text: await w.rendered() }] })
  put(join(w.dir, 'SKILL.md'), 'Changed.\n')
  assert.match(await w.step(), /SKILL\.md changed/)
})

test('a large change asks for a reload, and a trimmed load falls back to the file time', async () => {
  const w = await world({ 'SKILL.md': 'Body.\n' })
  await w.load()
  put(join(w.dir, 'SKILL.md'), `${'long line of new text\n'.repeat(400)}`)
  const text = await w.step()
  assert.match(text, /Call `skill` with `demo` again/)
  assert.doesNotMatch(text, /long line/)
  const trimmed = await world()
  await trimmed.load(`${(await trimmed.rendered()).replace('Old rule.', 'Ol\n\n[...]\n\nule.')}\n\n(Omitted 9 bytes.)`)
  assert.equal(await trimmed.step(), undefined)
  const later = new Date(Date.now() + 60000)
  utimesSync(join(trimmed.dir, 'SKILL.md'), later, later)
  assert.match(await trimmed.step(), /SKILL\.md changed, written by session bbbbbbbb\. Call `skill`/)
  assert.equal(await trimmed.step(), undefined)
})

test('a step dsh is about to skip stays empty', async () => {
  const hook = updateHook({ settings, persona: () => undefined, warn: assert.fail })
  const decision = { kind: 'continue', messages: [] }
  assert.equal(await hook({ agent: {}, messages: [], step: 1, signal: new AbortController().signal }, async () => decision), decision)
})

test('a persona changed by a profile reload is announced once per agent', async () => {
  const document = (prefix) => `- id: persona\n  name: '@deepseek-ai/dsh-persona'\n  config:\n    prefix: |-\n      ${prefix}\n- id: other\n  name: x\n  config:\n    when: !!js 1 + 1\n`
  assert.equal(personaText(document('Be kind.')), 'Be kind.')
  let prefix = 'Be kind.'
  const watch = personaWatch({
    composedPreset: () => 'demo',
    readDocument: async () => ({ content: document(prefix) }),
  })
  const agent = {}
  await watch.remember(agent)
  assert.equal(await watch.change(agent), undefined)
  prefix = 'Be blunt.'
  const hook = updateHook({
    settings,
    persona: () => watch,
    skillLookup: async () => undefined,
    warn: assert.fail,
  })
  Object.assign(agent, { session: { readEvents: async () => [], surface: { nodes: [] } } })
  const run = () => hook({ agent, messages: [{}], step: 1, signal: new AbortController().signal }, async () => ({ kind: 'continue', messages: [{}] }))
  const first = await run()
  assert.match(first.messages[1].content[0].text, /persona \(agent preset `demo`\)[\s\S]*-Be kind\.\n\+Be blunt\./)
  assert.equal((await run()).messages.length, 1)
})

test('a result the pruner cut in the middle is not mistaken for a change', async () => {
  const w = await world({ 'SKILL.md': 'one\ntwo\nthree\n', 'local.md': 'Note.\n' })
  await w.load((await w.rendered()).replace('two', '\n\n[... tool result middle pruned ...]\n\n'))
  w.events.at(-2).time += 10
  assert.equal(await w.step(), undefined)
})
