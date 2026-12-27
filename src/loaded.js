import { isAbsolute, join, resolve, sep } from 'node:path'

export const SKILL_UPDATE = 'skill-update'

const BODY = /<skill_instructions>\n([\s\S]*)\n<\/skill_instructions>/
const NOTE = /\n*<local_notes file="[^"]*">\n([\s\S]*?)\n<\/local_notes>/
const BASE = /^Base directory for this skill: (.*)$/m
const INTACT = /<\/(skill_content|local_notes)>\s*$/
const PRUNED = '[... tool result middle pruned ...]'

export function parseNote(block) {
  const inner = block?.match(NOTE)?.[1]
  if (inner === undefined) return undefined
  const intro = /^This is .* already loaded: no need to read it again\.\n\n/
  return intro.test(inner) ? inner.replace(intro, '') : null
}

function unescapeText(text) {
  return text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')
}

function textOf(content) {
  return content.filter((block) => block.type === 'text').map((block) => block.text).join('\n')
}

function loadOf(name, text, time) {
  if (!text.includes(`<skill_content name="${name}">`)) return undefined
  const base = text.match(BASE)?.[1]
  const intact = INTACT.test(text) && !text.includes(PRUNED)
  return {
    name,
    time,
    base: base === undefined || base.includes(' on host ') ? undefined : unescapeText(base),
    body: intact ? text.match(BODY)?.[1].replace(NOTE, '') : undefined,
    note: intact ? (parseNote(text) ?? (text.includes('<local_notes') ? null : '')) : undefined,
  }
}

export function argumentsOf(call) {
  try {
    return JSON.parse(call.arguments)
  } catch {
    return {}
  }
}

export function itemOf(event, calls) {
  if (event.type === 'user/message') {
    const { source, content } = event.data
    if (source?.kind === SKILL_UPDATE) return { type: 'notice', time: event.time, files: source.files ?? [] }
    if (source?.kind !== 'skill-invocation') return undefined
    const load = loadOf(source.name, textOf(content), event.time)
    return load && { type: 'load', ...load }
  }
  const call = calls.get(event.data.message.toolCallId)
  if (call === undefined || event.data.message.isError || event.data.error) return undefined
  if (call.name === 'skill') {
    const load = loadOf(argumentsOf(call).name, textOf(event.data.message.content), call.time)
    return load && { type: 'load', ...load }
  }
  if (call.name === 'read' && Array.isArray(event.data.meta?.lines)) {
    return { type: 'read', time: call.time, asked: argumentsOf(call).file_path, ...event.data.meta }
  }
  return undefined
}

export function within(path, directory) {
  return typeof path === 'string' && resolve(path).startsWith(resolve(directory) + sep)
}

function withLines(seen, item) {
  const whole = item.offset === 1 && item.lines.length === item.totalLines
  const lines = new Map(whole || !seen?.lines ? [] : seen.lines)
  for (const line of item.lines) lines.set(line.number, line.text)
  return { time: item.time, lines, whole }
}

export function rebased(file, record, time) {
  if (record.gone) return { ...file, time, gone: true }
  const sha = record.text === undefined ? record.sha : undefined
  return { ...file, time, text: record.text, sha, lines: undefined, gone: undefined }
}

export async function trackedFiles(items, { noteFile, realpath, skip = () => false, remote = false }) {
  const skills = new Map()
  const files = new Map()
  for (const item of items) {
    if (item.type === 'load') {
      skills.set(item.name, item)
      if (item.base === undefined) continue
      const body = join(item.base, 'SKILL.md')
      const note = join(item.base, noteFile)
      files.set(body, { path: body, skill: item.name, kind: 'body', time: item.time, text: item.body })
      if (item.note !== null) files.set(note, { path: note, skill: item.name, kind: 'note', time: item.time, text: item.note })
    } else if (item.type === 'notice') {
      for (const record of item.files) {
        const seen = files.get(record.path)
        if (seen) files.set(record.path, rebased(seen, record, item.time))
      }
    } else if (!remote) {
      let owner
      for (const skill of skills.values()) {
        if (skill.base === undefined) continue
        if (!within(item.asked, skill.base) && !within(item.path, await realpath(skill.base))) continue
        owner = skill
        break
      }
      const asked = owner && within(item.asked, owner.base) ? resolve(item.asked) : item.path
      if (owner && (asked === join(owner.base, 'SKILL.md') || asked === join(owner.base, noteFile))) continue
      if (!owner && (typeof item.path !== 'string' || !isAbsolute(item.path) || skip(item.path))) continue
      files.set(asked, { path: asked, skill: owner?.name, kind: 'read', ...withLines(files.get(asked), item) })
    }
  }
  return [...files.values()]
}
