import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import { readBounded } from './read.js'
import { absolutePath, FOLDER_LIMIT, isSecret, walk } from './snapshot.js'

export const ABSENT = 'absent'
const WRITES = 3000
const SEEN = 6000
const CANDIDATES = 400
const HASH_BYTES = 8 * 1024 * 1024
const CATCH_UP_MS = 30_000
const TREE = /\bgit\b[^;&|\n]*\s(checkout|switch|reset|restore|pull|merge|rebase|stash|apply|am|cherry-pick|revert|clone|mv|rm|clean|worktree|submodule)\b/

export const realOf = async (path) => {
  try {
    return await realpath(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(await realOf(parent), basename(path))
  }
}

const sha = (data) => createHash('sha256').update(data).digest('hex')

function hashOfText(text) {
  if (text === null) return ABSENT
  return typeof text === 'string' ? sha(text) : undefined
}

export async function hashOf(path) {
  try {
    const bytes = await readBounded(path, HASH_BYTES)
    return bytes && sha(bytes)
  } catch (error) {
    return error.code === 'ENOENT' || error.code === 'ENOTDIR' ? ABSENT : undefined
  }
}

const under = (path, directory) => path === directory || path.startsWith(directory + sep)

const wordsOf = (command) => command.split(/[\s'"`=;|&<>(),]+/).filter(Boolean)

function load(file) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    const writes = data.writes.filter((write) => typeof write?.path === 'string' && typeof write.session === 'string')
    const seen = data.seen.filter((pair) => Array.isArray(pair) && typeof pair[1]?.hash === 'string')
    return { writes, seen: new Map(seen) }
  } catch {
    return { writes: [], seen: new Map() }
  }
}

export function writerRecords(file, { now = Date.now } = {}) {
  let records
  const state = () => (records ??= file ? load(file) : { writes: [], seen: new Map() })
  const reporting = new Set()
  const waiting = new Map()
  let order = 0
  const tick = () => {
    order = Math.max(now() * 1000, order + 1)
    return order
  }

  const save = () => {
    if (!file) return
    const { writes, seen } = state()
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    const temporary = `${file}.${process.pid}.tmp`
    writeFileSync(temporary, JSON.stringify({
      writes: writes.filter((write) => !isSecret(write.path)),
      seen: [...seen].filter(([, mark]) => !isSecret(mark.path)),
    }), { mode: 0o600 })
    renameSync(temporary, file)
  }

  async function candidates(command, directory) {
    const words = wordsOf(command)
    const names = new Set(words.map((word) => basename(word)))
    const elsewhere = words.filter((word) => word.startsWith('/') || word.startsWith('~')).map((word) => absolutePath(word))
    const roots = !TREE.test(command) ? [] : elsewhere.length > 0 ? elsewhere : [directory].filter(Boolean)
    const found = new Set()
    for (const mark of state().seen.values()) {
      const named = names.has(basename(mark.path)) || roots.some((root) => under(mark.path, root))
      if (!named) continue
      if (!mark.folder) found.add(mark.path)
      else for (const path of await listed(mark.path)) found.add(path)
      if (found.size >= CANDIDATES) break
    }
    for (const word of words) {
      if (found.size >= CANDIDATES) break
      if (word.includes('/') || word.includes('.')) found.add(await realOf(absolutePath(word, directory)))
    }
    return found
  }

  async function listed(folder) {
    const found = []
    try {
      for await (const path of walk(folder)) {
        if (found.length === FOLDER_LIMIT) break
        found.push(path)
      }
    } catch {
      return found
    }
    return found
  }

  async function hashes(paths) {
    const result = new Map()
    for (const path of paths) {
      const hash = await hashOf(path)
      if (hash !== undefined) result.set(path, hash)
    }
    return result
  }

  function record(path, before, after, session) {
    if (before === undefined || after === undefined || before === after) return false
    const { writes } = state()
    writes.push({ path, before, after, session, at: tick() })
    writes.splice(0, writes.length - WRITES)
    return true
  }

  return {
    async around({ tool, path, command, directory, session }, run) {
      let paths = new Set()
      let before = new Map()
      try {
        if ((tool === 'write' || tool === 'edit' || tool === 'read') && typeof path === 'string') {
          paths = new Set([await realOf(absolutePath(path, directory))])
        }
        if (tool === 'bash' && typeof command === 'string') paths = await candidates(command, directory)
        before = await hashes(paths)
      } catch {
        paths = new Set()
      }
      const result = await run()
      if (result?.isError && tool !== 'bash') return result
      const after = await hashes(paths).catch(() => new Map())
      let changed = false
      if (tool !== 'read') for (const [target, hash] of after) changed = record(target, before.get(target) ?? (tool === 'bash' ? ABSENT : undefined), hash, session) || changed
      try {
        if (changed) save()
      } catch {
        return result
      }
      return result
    },
    async reported({ tool, path, content, directory, session }, value) {
      reporting.add(session)
      if ((tool !== 'write' && tool !== 'edit') || value === undefined) return
      const target = await realOf(absolutePath(value.path || path, directory))
      const after = tool === 'write' ? content : value.after
      if (record(target, hashOfText(value.before), hashOfText(after), session)) save()
    },
    takeReporting(session) {
      return reporting.delete(session)
    },
    mayArrive(session, path) {
      const key = `${session}\n${path}`
      if (!state().seen.has(key)) return false
      if (!waiting.has(key)) waiting.set(key, now())
      return now() - waiting.get(key) < CATCH_UP_MS
    },
    saw(session, path, hash, { folder = false } = {}) {
      if (hash === undefined && !folder) return
      const { seen } = state()
      const key = `${session}\n${path}`
      waiting.delete(key)
      const old = seen.get(key)
      seen.delete(key)
      const same = old !== undefined && old.hash === (hash ?? '')
      seen.set(key, { path, hash: hash ?? '', at: folder ? tick() : same ? old.at : tick(), folder })
      if (seen.size > SEEN) seen.delete(seen.keys().next().value)
      if (!same) save()
    },
    lastSeen(session, path) {
      return state().seen.get(`${session}\n${path}`)
    },
    chain(path, from, to) {
      let hash = from.hash
      const sessions = []
      for (const write of state().writes) {
        if (write.path !== path || write.at <= from.at || write.before !== hash) continue
        hash = write.after
        if (!sessions.includes(write.session)) sessions.push(write.session)
      }
      return hash === to && sessions.length > 0 ? sessions : undefined
    },
    since(path, at, hash) {
      const write = state().writes.findLast((item) => item.path === path && item.at > at && item.after === hash)
      return write && [write.session]
    },
  }
}
