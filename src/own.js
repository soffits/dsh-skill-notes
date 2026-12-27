import { basename } from 'node:path'
import { absolutePath } from './snapshot.js'

const SLACK = 1000
const SHELLS = new Set(['bash', 'python', 'pwsh'])
const WRITERS = new Set(['edit', 'write'])
const TREE = /\bgit\b[^;&|\n]*\s(checkout|switch|reset|restore|pull|merge|rebase|stash|apply|am|cherry-pick|revert|clone|mv|rm|clean|worktree|submodule)\b/
const REMOVES = /(^|[\s;&|(])(rm|mv|rmdir|trash)\s|worktree\s+remove\s/

export function argumentsOf(call) {
  try {
    return JSON.parse(call.arguments) ?? {}
  } catch {
    return {}
  }
}

const parents = (path) => path.split('/').slice(4, -1).filter((part) => part.length > 2)

export function ownActivity(events) {
  const calls = new Map()
  const activity = []
  for (const event of events) {
    if (event.type === 'tool/call') calls.set(event.data.callId, { ...event.data, time: event.time })
    if (event.type !== 'tool/result') continue
    const call = calls.get(event.data.message.toolCallId)
    if (call === undefined) continue
    const name = call.name.toLowerCase()
    const args = argumentsOf(call)
    const span = { from: call.time - SLACK, to: event.time + SLACK }
    if (WRITERS.has(name) && typeof args.file_path === 'string') activity.push({ ...span, wrote: args.file_path, meta: event.data.meta?.path })
    if (SHELLS.has(name)) activity.push({ ...span, command: String(args.command ?? args.code ?? '') })
  }
  return activity
}

export function ownChange(activity, { path, time, since, cwd }) {
  const name = basename(path)
  return activity.some((act) => {
    if (time === undefined) {
      return act.command !== undefined && act.to >= since && REMOVES.test(act.command)
        && [name, ...parents(path)].some((part) => act.command.includes(part))
    }
    if (time < act.from || time > act.to) return false
    if (act.wrote !== undefined) return act.meta === path || absolutePath(act.wrote, cwd) === path
    return act.command.includes(name) || TREE.test(act.command)
  })
}

export function writerRecord() {
  const writes = new Map()
  return {
    note(path, session, time) {
      writes.delete(path)
      writes.set(path, { session, time })
      if (writes.size > 1000) writes.delete(writes.keys().next().value)
    },
    of(path, time) {
      const write = writes.get(path)
      return write && time !== undefined && Math.abs(write.time - time) <= 2 * SLACK ? write.session : undefined
    },
  }
}
