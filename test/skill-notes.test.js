import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import * as plugin from '../index.js'
import { invocationHook, toolResultHook } from '../src/hooks.js'

const settings = plugin.Config({})
const BODY = '# Demo\n\nDo the thing.\n'

function skillDir(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'skill-notes-'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return dir
}

const value = (path, extra) => ({ name: 'demo', provider: 'filesystem', resourceBase: { kind: 'directory', path, ...extra }, content: BODY })

function run(input, { decision = { kind: 'accept' }, exec = { name: 'skill' }, result, localAlias, options = settings } = {}) {
  const hook = toolResultHook({ settings: options, localAlias: () => localAlias })
  return hook(exec, result ?? { isError: false, value: input, content: [] }, async () => decision)
}

test('a note beside SKILL.md comes back with the skill, under its own tag', async () => {
  const input = value(skillDir({ 'local.md': 'Open pull requests as the team account.\n\n' }))
  const decision = await run(input)
  assert.equal(decision.kind, 'accept')
  assert.deepEqual(Object.keys(decision.value), Object.keys(input))
  assert.equal(decision.value.content, [
    '# Demo\n\nDo the thing.',
    '',
    '<local_notes file="local.md">',
    'This is local.md from the skill\'s directory, already loaded: no need to read it again.',
    '',
    'Open pull requests as the team account.',
    '</local_notes>',
  ].join('\n'))
})

test('everything that has no note to add is passed through as the very same decision', async () => {
  const withNote = skillDir({ 'local.md': 'note' })
  const folder = skillDir()
  mkdirSync(join(folder, 'local.md'))
  const cases = [
    [value(skillDir())],
    [value(skillDir({ 'local.md': '  \n' }))],
    [value(folder)],
    [value(join(withNote, 'gone'))],
    [value(withNote, { host: 'build-box' }), { localAlias: 'here' }],
    [{ ...value(withNote), resourceBase: { kind: 'url', url: 'https://example.com/skill' } }],
    [{ ...value(withNote), resourceBase: undefined }],
    [value(withNote), { exec: { name: 'read' } }],
    [value(withNote), { decision: { kind: 'block', feedback: [] } }],
    [value(withNote), { result: { isError: true, error: { message: 'no' }, content: [] } }],
  ]
  for (const [input, options = {}] of cases) {
    const decision = options.decision ?? { kind: 'accept' }
    assert.equal(await run(input, { ...options, decision }), decision)
  }
  assert.match((await run(value(withNote, { host: 'here' }), { localAlias: 'here' })).value.content, /note/)
  assert.match((await run(value(withNote), { options: plugin.Config({ file: 'other.md' }) })).value?.content ?? 'untouched', /untouched/)
})

test('a note that cannot be inlined says so and the skill still loads', async () => {
  const big = await run(value(skillDir({ 'local.md': 'x'.repeat(40) })), { options: plugin.Config({ maxBytes: 8 }) })
  assert.ok(big.value.content.startsWith('# Demo'))
  assert.match(big.value.content, /local\.md in this skill's directory was not loaded \(40 bytes, over the 8 byte limit\)/)
  assert.doesNotMatch(big.value.content, /xxxx/)
})

test('an unreadable note says so', { skip: process.getuid?.() === 0 }, async () => {
  const dir = skillDir({ 'local.md': 'secret' })
  chmodSync(join(dir, 'local.md'), 0o000)
  const decision = await run(value(dir))
  assert.match(decision.value.content, /was not loaded \(EACCES\)/)
})

test('a replaced value is extended, and replaced content gets the note as one more block', async () => {
  const dir = skillDir({ 'local.md': 'note' })
  const replaced = await run(value(dir), { decision: { kind: 'accept', value: { ...value(dir), content: 'Other.' } } })
  assert.match(replaced.value.content, /^Other\.\n\n<local_notes/)
  const content = await run(value(dir), { decision: { kind: 'accept', content: [{ type: 'text', text: 'Trimmed.' }] } })
  assert.equal(content.value, undefined)
  assert.equal(content.content.length, 2)
  assert.match(content.content[1].text, /^<local_notes/)
})

test('a skill a person names directly gets its note too, and a failed lookup changes nothing', async () => {
  const dirs = { noted: skillDir({ 'local.md': 'note' }), bare: skillDir() }
  const skillBase = async (name) => {
    if (name === 'broken') throw new Error('provider down')
    return { kind: 'directory', path: dirs[name] }
  }
  const hook = invocationHook({ settings, localAlias: () => undefined, skillBase })
  const injected = (name) => ({ id: name, content: [{ type: 'text', text: `<skill_content name="${name}">` }], source: { kind: 'skill-invocation', name } })
  const typed = { id: 'typed', content: [{ type: 'text', text: 'hi /noted' }], source: { kind: 'web' } }
  const messages = [typed, injected('noted'), injected('bare'), injected('broken')]
  const decision = await hook({ agent: {} }, async () => ({ kind: 'continue', messages }))
  assert.equal(decision.messages[0], typed)
  assert.match(decision.messages[1].content[0].text, /^<skill_content name="noted">\n\n<local_notes file="local\.md">/)
  assert.equal(decision.messages[2], messages[2])
  assert.equal(decision.messages[3], messages[3])
  const quiet = { kind: 'continue', messages: [typed] }
  assert.equal(await hook({ agent: {} }, async () => quiet), quiet)
})
