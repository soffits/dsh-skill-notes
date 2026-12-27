import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createTwoFilesPatch } from 'diff'
import { parseNote } from './loaded.js'
import { noteBlock } from './notes.js'
import { ownChange } from './own.js'
import { folderDiff, isSecret, recordOf, shaOf, snapshot } from './snapshot.js'

const LINE_LIMIT = 2000

export function linesOf(text) {
  const lines = text.split('\n').map((line) => line.replace(/\r$/, ''))
  if (lines.at(-1) === '') lines.pop()
  return lines
}

export function patch(before, after) {
  const whole = createTwoFilesPatch('before', 'after', `${before.trimEnd()}\n`, `${after.trimEnd()}\n`, '', '', { context: 1 })
  return whole.slice(whole.indexOf('@@')).trimEnd()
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

function compare(file, now) {
  if (now === null) return file.gone ? undefined : { removed: true }
  if (file.gone) return { appeared: true }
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

function othersInFolder(list, now, file, { activity, cwd }) {
  const root = now.root ?? file.path
  const times = new Map(now.text.split('\n').map((row) => {
    const [name, , time] = row.split('\t')
    return [name, Number(time)]
  }))
  return list.split('\n').filter((line) => {
    const name = line.slice(line.indexOf(' ') + 1)
    return !ownChange(activity, { path: join(root, name), time: times.get(name), since: file.time, cwd })
  }).join('\n')
}

function isOwn(found, now, file, sources) {
  if (!sources.activity) return false
  if (found.list !== undefined) {
    found.list = othersInFolder(found.list, now, file, sources)
    return found.list === ''
  }
  return ownChange(sources.activity, { path: file.path, time: now?.time, since: file.time, cwd: sources.cwd })
}

export async function findChanges(files, sources) {
  const changes = []
  for (const file of files) {
    const now = await currentShot(file, sources)
    if (now === undefined) continue
    if (now === null && file.kind === 'read' && !file.skill && !(await mtime(dirname(file.path)))) continue
    const found = compare(file, now)
    if (!found) continue
    if (isOwn(found, now, file, sources)) {
      sources.quiet?.(file.path, now)
      continue
    }
    if (sources.limited?.(file)) continue
    changes.push({
      ...found,
      ...(isSecret(file.path) && !now?.folder ? { diff: undefined } : {}),
      skill: file.skill,
      kind: file.kind,
      why: file.why,
      writer: sources.writerOf?.(file.path, now?.time),
      record: recordOf(file.path, now),
    })
  }
  return changes
}
