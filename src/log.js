import { argumentsOf, itemOf, rebased, SKILL_UPDATE } from './loaded.js'
import { absolutePath } from './snapshot.js'
import { WATCH_TOOL } from './watches.js'

const INSTRUCTIONS = 'agent-instructions'
const PEOPLE_SOURCES = new Set(['user', 'im'])
const MACHINES = new Set(['dsh-session', 'cron-job'])

function senderOf(source) {
  if (!PEOPLE_SOURCES.has(source?.kind)) return undefined
  const { principal } = source
  if (MACHINES.has(principal?.kind)) return undefined
  return principal?.channel && principal.id ? `${principal.channel}:${principal.id}` : 'unknown'
}

export function logState() {
  let next = 0
  let model
  let started
  const calls = new Map()
  const items = new Map()
  const instructions = new Map()
  const senders = new Set()
  const notified = new Map()
  const watched = new Map()
  const muted = new Set()
  const hosts = new Set()

  function message(event) {
    const { source } = event.data
    const sender = senderOf(source)
    if (sender) senders.add(sender)
    if (source?.kind === INSTRUCTIONS) instructions.set(event.seq, (source.changes ?? []).map((change) => change.path).filter(Boolean))
    if (source?.kind !== SKILL_UPDATE) return
    for (const record of source.files ?? []) {
      notified.set(record.path, { record, time: event.time })
      const watch = watched.get(record.path)
      if (watch) watched.set(record.path, rebased(watch, record, event.time))
    }
  }

  function watch(event) {
    const { action, path, why, record } = event.data.meta ?? {}
    if (action === 'add') {
      muted.delete(path)
      watched.set(path, rebased({ path, why, kind: 'watch' }, record, event.time))
    }
    if (action === 'remove') {
      watched.delete(path)
      muted.add(path)
    }
  }

  function add(event) {
    const { type, data, time } = event
    started ??= time
    if (type === 'request/context') model = `${data.provider}/${data.model}`
    if (type === 'tool/call') {
      calls.set(data.callId, { ...data, time })
      const { host } = argumentsOf(data)
      if (typeof host === 'string') hosts.add(host)
    }
    if (type === 'user/message') message(event)
    if (type !== 'user/message' && type !== 'tool/result') return
    const item = itemOf(event, calls)
    if (item) items.set(event.seq, item)
    if (type !== 'tool/result') return
    const call = calls.get(data.message.toolCallId)
    calls.delete(data.message.toolCallId)
    if (call?.name === WATCH_TOOL && !data.message.isError) watch(event)
  }

  return {
    get next() {
      return next
    },
    add(events) {
      for (const event of events) {
        if (event.seq < next) continue
        add(event)
        next = event.seq + 1
      }
    },
    items(nodes) {
      const found = []
      for (const seq of nodes) {
        const item = items.get(seq)
        if (item) found.push(item)
      }
      return found
    },
    instructions(nodes, cwd) {
      const shown = new Set(nodes)
      const paths = new Set()
      for (const [seq, changed] of instructions) {
        if (shown.has(seq)) for (const path of changed) paths.add(absolutePath(path, cwd))
      }
      return paths
    },
    remote(localAlias) {
      return [...hosts].some((host) => host !== localAlias)
    },
    facts({ pending = [], selection } = {}) {
      const all = new Set(senders)
      for (const message of pending) {
        const sender = senderOf(message.source)
        if (sender) all.add(sender)
      }
      return {
        model: selection?.model ? `${selection.provider}/${selection.model}` : model,
        senders: all,
        notified,
        watched,
        muted,
        started: started ?? 0,
      }
    },
  }
}

const cache = new WeakMap()

export async function sessionLog(session) {
  if (!cache.has(session)) cache.set(session, logState())
  const log = cache.get(session)
  log.add(await session.readEvents(log.next))
  return log
}
