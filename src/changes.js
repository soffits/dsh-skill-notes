import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createTwoFilesPatch } from 'diff'
import { parseNote } from './loaded.js'
import { noteBlock } from './notes.js'

const LINE_LIMIT = 2000
const KEEP_BYTES = 65536

export const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)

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

async function modifiedSince(path, time) {
  return stat(path).then((info) => Math.floor(info.mtimeMs) > time, () => false)
}

async function fileText(path) {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    return undefined
  }
}

async function currentText(file, { skill, settings }) {
  if (file.kind === 'read') return fileText(file.path)
  const found = await skill(file.skill)
  if (found?.resourceBase?.path !== dirname(file.path)) return undefined
  if (file.kind === 'body') return found.content.trim()
  const block = await noteBlock(dirname(file.path), settings)
  return block === undefined ? '' : parseNote(block) ?? undefined
}

async function compare(file, now) {
  if (now === null) return file.gone ? undefined : {}
  if (file.gone) return {}
  if (file.sha !== undefined) return digest(now) === file.sha ? undefined : {}
  if (file.lines) {
    const current = linesOf(now).map(shown)
    const numbers = [...file.lines.keys()].sort((a, b) => a - b)
    const same = numbers.every((number) => current[number - 1] === file.lines.get(number))
      && (!file.whole || current.length === numbers.length)
    if (same) return undefined
    const before = numbers.map((number) => file.lines.get(number))
    const after = file.whole ? current : numbers.map((number) => current[number - 1]).filter((line) => line !== undefined)
    return { diff: patch(before.join('\n'), after.join('\n')) }
  }
  if (file.text === undefined) return (await modifiedSince(file.path, file.time)) ? {} : undefined
  if (file.text.trimEnd() === now.trimEnd()) return undefined
  if (file.kind === 'note' && file.text === '' && !(await modifiedSince(file.path, file.time))) return undefined
  return { diff: patch(file.text, now) }
}

export async function findChanges(files, sources) {
  const changes = []
  for (const file of files) {
    const now = await currentText(file, sources)
    if (now === undefined) continue
    const found = await compare(file, now)
    if (!found) continue
    const record = now === null
      ? { path: file.path, gone: true }
      : { path: file.path, sha: digest(now), ...(Buffer.byteLength(now) <= KEEP_BYTES ? { text: now } : {}) }
    changes.push({ ...found, skill: file.skill, kind: file.kind, record })
  }
  return changes
}
