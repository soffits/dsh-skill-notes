import { join, resolve, sep } from 'node:path'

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

function argumentsOf(call) {
  try {
    return JSON.parse(call.arguments)
  } catch {
    return {}
  }
}

export function surfaceItems(events, nodes) {
  const bySeq = new Map()
  const calls = new Map()
  for (const event of events) {
    bySeq.set(event.seq, event)
    if (event.type === 'tool/call') calls.set(event.data.callId, { ...event.data, time: event.time })
  }
  const items = []
  for (const seq of nodes) {
    const event = bySeq.get(seq)
    if (event?.type === 'user/message') {
      const { source, content } = event.data
      if (source?.kind === SKILL_UPDATE) items.push({ type: 'notice', files: source.files ?? [] })
      if (source?.kind !== 'skill-invocation') continue
      const load = loadOf(source.name, textOf(content), event.time)
      if (load) items.push({ type: 'load', ...load })
    } else if (event?.type === 'tool/result') {
      const call = calls.get(event.data.message.toolCallId)
      if (call === undefined || event.data.message.isError || event.data.error) continue
      if (call.name === 'skill') {
        const load = loadOf(argumentsOf(call).name, textOf(event.data.message.content), call.time)
        if (load) items.push({ type: 'load', ...load })
      } else if (call.name === 'read' && Array.isArray(event.data.meta?.lines)) {
        items.push({ type: 'read', asked: argumentsOf(call).file_path, ...event.data.meta })
      }
    }
  }
  return items
}

export function within(path, directory) {
  return typeof path === 'string' && resolve(path).startsWith(resolve(directory) + sep)
}

export async function trackedFiles(items, { noteFile, realpath }) {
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
      for (const file of item.files) {
        const seen = files.get(file.path)
        if (!seen) continue
        const sha = file.text === undefined ? file.sha : undefined
        files.set(file.path, { ...seen, text: file.text, sha, lines: undefined, gone: file.gone })
      }
    } else {
      for (const skill of skills.values()) {
        if (skill.base === undefined) continue
        if (!within(item.asked, skill.base) && !within(item.path, await realpath(skill.base))) continue
        const asked = typeof item.asked === 'string' && within(item.asked, skill.base) ? resolve(item.asked) : item.path
        if (asked === join(skill.base, 'SKILL.md') || asked === join(skill.base, noteFile)) break
        const seen = files.get(asked)
        const whole = item.offset === 1 && item.lines.length === item.totalLines
        const lines = new Map(whole || !seen?.lines ? [] : seen.lines)
        for (const line of item.lines) lines.set(line.number, line.text)
        files.set(asked, { path: asked, skill: skill.name, kind: 'read', lines, whole })
        break
      }
    }
  }
  return [...files.values()]
}
