import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { patch } from '../src/changes.js'
import { snapshot } from '../src/snapshot.js'
import { hashOf, writerRecords } from '../src/writers.js'

const scratch = () => mkdtempSync(join(tmpdir(), 'bounded-'))

test('devices, pipes and kernel files named in a command are never read', { timeout: 20000 }, async () => {
  const pipe = join(scratch(), 'fifo')
  execFileSync('mkfifo', [pipe])
  const endless = ['/dev/zero', '/dev/urandom', '/proc/kmsg', pipe]
  for (const path of endless) assert.equal(await hashOf(path), undefined)
  const writers = writerRecords()
  for (const path of endless) writers.saw('me', path, 'x')
  const command = `head -c 9 /dev/urandom > /dev/null; cat ${endless.join(' ')} /proc/self/fd/0`
  assert.equal(await writers.around({ tool: 'bash', command, session: 'me' }, async () => 'ran'), 'ran')
})

test('a watch on a device or pipe reads nothing', { timeout: 20000 }, async () => {
  const pipe = join(scratch(), 'fifo')
  execFileSync('mkfifo', [pipe])
  for (const path of ['/dev/zero', pipe]) assert.equal((await snapshot(path)).large, true)
})

test('two large unlike texts give no diff instead of a huge one', () => {
  const lines = (word) => Array.from({ length: 6000 }, (_, at) => `${word} ${at}`).join('\n')
  assert.equal(patch(lines('old'), lines('new')), undefined)
  assert.equal(patch('a'.repeat(600000), 'b'), undefined)
})

test('a huge watched folder is listed only up to the limit', async () => {
  const folder = scratch()
  mkdirSync(join(folder, 'node_modules'))
  for (let at = 0; at < 400; at += 1) writeFileSync(join(folder, `f${at}`), 'x')
  const writers = writerRecords()
  writers.saw('me', folder, undefined, { folder: true })
  assert.equal(await writers.around({ tool: 'bash', command: `ls ${folder}`, session: 'me' }, async () => 'ran'), 'ran')
})
