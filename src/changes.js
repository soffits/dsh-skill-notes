import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createTwoFilesPatch } from 'diff'
import { parseNote } from './loaded.js'
import { noteBlock } from './notes.js'
import { folderDiff, isSecret, recordOf, shaOf, snapshot } from './snapshot.js'

const LINE_LIMIT = 2000
const DIFF_CHARS = 512 * 1024
const DIFF_EDITS = 2000

export function linesOf(text) {
  const lines = text.split('\n').map((line) => line.replace(/\r$/, ''))
  if (lines.at(-1) === '') lines.pop()
  return lines
}

export function patch(before, after) {
  if (before.length + after.length > DIFF_CHARS) return undefined
  const whole = createTwoFilesPatch('before', 'after', `${before.trimEnd()}\n`, `${after.trimEnd()}\n`, '', '', { context: 1, maxEditLength: DIFF_EDITS })
  return whole?.slice(whole.indexOf('@@')).trimEnd()
}

const shown = (line) => (line.length > LINE_LIMIT ? `${line.substring(0, LINE_LIMIT)}... (line truncated to ${LINE_LIMIT} chars)` : line)

const mtime = (path) => stat(path).then((info) => Math.floor(info.mtimeMs), () => 0)

async function skillShot(file, { skill, settings }) {
  const found = await skill(file.skill)
  if (found?.resourceBase?.path !== dirname(file.path)) return undefined
  const block = file.kind === 'note' ? await noteBlock(dirname(file.path), settings) : undefined
  const text = file.kind === 'body' ? found.content.trim() : block === undefined ? '' : parseNote(block) ?? undefined
  return text === undefined ? undefined : { text, time: await mtime(file.path) }
}

async function currentShot(file, sources) {
  if (file.kind === 'body' || file.kind === 'note') return skillShot(file, sources)
  return snapshot(file.path, { literal: file.kind === 'read' }).catch(() => undefined)
}

function cameBackUnchanged(file, now) {
  const seenWhole = file.lines ? file.whole : file.text !== undefined || file.sha !== undefined
  return file.kind === 'read' && seenWhole && compare({ ...file, gone: false }, now) === undefined
}

function compare(file, now) {
  if (now === null) return file.gone ? undefined : { removed: true }
  if (file.gone) return cameBackUnchanged(file, now) ? undefined : { appeared: true }
  if (now.large || file.sha !== undefined) {
    if (file.sha !== undefined) return shaOf(now) === file.sha ? undefined : {}
    return now.time > file.time ? {} : undefined
  }
  if (file.lines) {
    const current = linesOf(now.text).map(shown)
    const numbers = [...file.lines.keys()].sort((a, b) => a - b)
    const same = numbers.every((number) => current[number - 1] === file.lines.get(number))
      && (!file.whole || current.length === numbers.length)
    if (same) return undefined
    const before = numbers.map((number) => file.lines.get(number))
    const after = file.whole ? current : numbers.map((number) => current[number - 1]).filter((line) => line !== undefined)
    return { diff: patch(before.join('\n'), after.join('\n')) }
  }
  if (file.text === undefined) return now.time > file.time ? {} : undefined
  if (now.folder) {
    const list = folderDiff(file.text, now.text)
    return list ? { list } : undefined
  }
  if (file.text.trimEnd() === now.text.trimEnd()) return undefined
  if (file.kind === 'note' && file.text === '' && now.time <= file.time) return undefined
  return { diff: patch(file.text, now.text) }
}

async function writerOf(found, now, file, sources) {
  const writer = await sources.provenance?.of(file, now, found).catch(() => undefined)
  if (writer?.lines && writer.sessions) found.list = writer.lines.join('\n')
  return writer?.sessions ? writer : undefined
}

export async function findChanges(files, sources) {
  const changes = []
  for (const file of files) {
    const now = await currentShot(file, sources)
    if (now === undefined) continue
    const found = compare(file, now)
    if (!found) {
      await sources.provenance?.mark(file, now)
      continue
    }
    const writer = await writerOf(found, now, file, sources)
    if (writer?.self) {
      sources.quiet?.(file.path, now)
      await sources.provenance.mark(file, now)
      continue
    }
    if (!writer && await sources.provenance?.mayArrive(file)) continue
    if (sources.limited?.(file)) continue
    await sources.provenance?.mark(file, now)
    changes.push({
      ...found,
      ...(isSecret(file.path) && !now?.folder ? { diff: undefined } : {}),
      skill: file.skill,
      kind: file.kind,
      why: file.why,
      writer,
      unverified: !found.removed && writer === undefined,
      record: recordOf(file.path, now),
    })
  }
  return changes
}
