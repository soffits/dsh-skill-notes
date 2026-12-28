import { join } from 'node:path'
import { ABSENT, hashOf, realOf } from './writers.js'

export function provenance(writers, session) {
  const reporting = writers.takeReporting(session)
  const short = (id) => id.replace(/^session-/, '').slice(0, 8)
  const judged = (sessions) => sessions && {
    self: sessions.every((id) => id === session),
    sessions: sessions.map(short),
  }
  const current = async (file, now) => {
    const path = await realOf(file.path)
    return { path, folder: now?.folder === true, hash: now?.folder ? undefined : await hashOf(path) }
  }

  return {
    async mark(file, now) {
      const { path, folder, hash } = await current(file, now)
      writers.saw(session, path, hash, { folder })
    },
    async mayArrive(file) {
      return reporting && writers.mayArrive(session, await realOf(file.path))
    },
    async of(file, now, found) {
      const { path, folder, hash } = await current(file, now)
      const seen = writers.lastSeen(session, path)
      if (!seen) return undefined
      if (!folder) return judged(writers.chain(path, seen, hash))
      if (found.list === undefined) return undefined
      const root = await realOf(now.root ?? file.path)
      const all = []
      const lines = []
      for (const line of found.list.split('\n')) {
        const removed = line.startsWith('removed ')
        const target = join(root, line.slice(line.indexOf(' ') + 1))
        const writer = judged(writers.since(target, seen.at, removed ? ABSENT : await hashOf(target)))
        if (writer?.self) continue
        if (!writer && !removed) return { lines: found.list.split('\n'), sessions: undefined }
        lines.push(line)
        for (const id of writer?.sessions ?? []) if (!all.includes(id)) all.push(id)
      }
      return { self: lines.length === 0, lines, sessions: all }
    },
  }
}
