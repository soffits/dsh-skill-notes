import { realpath } from 'node:fs/promises'
import { rebased, SKILL_UPDATE } from './loaded.js'
import { applies, versionAt } from './standing.js'
import { snapshot } from './snapshot.js'

export const WATCH_TOOL = 'file_watch'

const PEOPLE_SOURCES = new Set(['user', 'im'])
const MACHINES = new Set(['dsh-session', 'cron-job'])

function senderOf(source) {
  if (!PEOPLE_SOURCES.has(source?.kind)) return undefined
  const { principal } = source
  if (MACHINES.has(principal?.kind)) return undefined
  return principal?.channel && principal.id ? `${principal.channel}:${principal.id}` : 'unknown'
}

export function sessionFacts(events, { pending = [], selection } = {}) {
  const senders = new Set()
  const notified = new Map()
  const watched = new Map()
  const muted = new Set()
  const calls = new Set()
  let model
  for (const event of events) {
    const { type, data, time } = event
    if (type === 'request/context') model = `${data.provider}/${data.model}`
    if (type === 'tool/call' && data.name === WATCH_TOOL) calls.add(data.callId)
    if (type === 'user/message') {
      const { source } = data
      const sender = senderOf(source)
      if (sender) senders.add(sender)
      if (source?.kind === SKILL_UPDATE) {
        for (const record of source.files ?? []) {
          notified.set(record.path, { record, time })
          const watch = watched.get(record.path)
          if (watch) watched.set(record.path, rebased(watch, record, time))
        }
      }
    }
    if (type === 'tool/result' && calls.has(data.message.toolCallId) && !data.message.isError) {
      const { action, path, why, record } = data.meta ?? {}
      if (action === 'add') {
        muted.delete(path)
        watched.set(path, rebased({ path, why, kind: 'watch' }, record, time))
      }
      if (action === 'remove') {
        watched.delete(path)
        muted.add(path)
      }
    }
  }
  for (const message of pending) {
    const sender = senderOf(message.source)
    if (sender) senders.add(sender)
  }
  if (selection?.model) model = `${selection.provider}/${selection.model}`
  return { model, senders, notified, watched, muted, started: events.find((event) => event.time !== undefined)?.time ?? 0 }
}

const warned = new Set()

function warnOnce(warn, text) {
  if (warned.has(text)) return
  warned.add(text)
  warn(text)
}

async function standingFile(entry, facts, store) {
  const shot = await snapshot(entry.path)
  const versions = await store.observe(entry.path, shot)
  const base = { path: entry.path, why: entry.why, kind: 'standing' }
  const notified = facts.notified.get(entry.path)
  if (notified) return rebased(base, notified.record, notified.time)
  const version = versionAt(versions, facts.started)
  if (version) return { ...base, time: facts.started, text: version.text, sha: version.text === undefined ? version.sha : undefined }
  if (versions.length === 0 && !shot?.large) return undefined
  return { ...base, time: facts.started }
}

export async function watchedFiles(files, facts, { entries, store, warn }) {
  const all = new Map(files.map((file) => [file.path, file]))
  const add = async (watch) => {
    const real = await realpath(watch.path).catch(() => watch.path)
    const read = all.get(watch.path) ?? all.get(real)
    if (read?.kind === 'body' || read?.kind === 'note') return
    const fresher = read?.whole && read.time > watch.time
    all.delete(real)
    all.set(watch.path, fresher ? { ...read, path: watch.path, kind: watch.kind, why: watch.why } : watch)
  }
  for (const entry of entries) {
    if (facts.muted.has(entry.path) || facts.watched.has(entry.path) || !applies(entry, facts)) continue
    try {
      const file = await standingFile(entry, facts, store)
      if (file) await add(file)
    } catch (error) {
      warnOnce(warn, `skill-notes: watching ${entry.path}: ${error.message}`)
    }
  }
  for (const watch of facts.watched.values()) await add(watch)
  return [...all.values()].filter((file) => !facts.muted.has(file.path))
}
