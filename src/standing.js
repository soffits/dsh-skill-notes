import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parse } from 'smol-toml'
import { absolutePath, digest, isSecret, KEEP_BYTES } from './snapshot.js'

const VERSIONS = 30

const strings = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [])

export function parseStanding(source, directory) {
  const data = parse(source)
  const people = new Map(Object.entries(data.people ?? {}).map(([name, ids]) => [name, strings(ids)]))
  const entries = []
  for (const entry of data.watch ?? []) {
    if (typeof entry.path !== 'string') continue
    entries.push({
      path: absolutePath(entry.path, directory),
      why: typeof entry.why === 'string' ? entry.why : '',
      models: entry.models === undefined ? undefined : strings(entry.models).map((pattern) => new RegExp(pattern, 'i')),
      people: entry.people === undefined ? undefined : new Set(strings(entry.people).flatMap((name) => people.get(name) ?? [])),
    })
  }
  if (typeof data.unverified_hint === 'string') entries.hint = data.unverified_hint
  return entries
}

export function standingList(file, warn) {
  let cached = { mtime: undefined, entries: [] }
  const entries = async () => {
    const info = await stat(file).catch(() => undefined)
    if (!info) return []
    if (info.mtimeMs !== cached.mtime) {
      try {
        cached = { mtime: info.mtimeMs, entries: parseStanding(await readFile(file, 'utf8'), dirname(file)) }
      } catch (error) {
        cached = { mtime: info.mtimeMs, entries: cached.entries }
        warn(`skill-notes: ${file}: ${error.message}`)
      }
    }
    return cached.entries
  }
  entries.hint = () => cached.entries.hint
  return entries
}

export function applies(entry, { model, senders }) {
  if (entry.models && !(model && entry.models.some((pattern) => pattern.test(model)))) return false
  if (entry.people && !(senders.size > 0 && [...senders].every((sender) => entry.people.has(sender)))) return false
  return true
}

export function history(directory) {
  const fileOf = (path) => join(directory, `${digest(path)}.json`)
  const load = (path) => readFile(fileOf(path), 'utf8').then((text) => JSON.parse(text).versions, () => [])
  return {
    load,
    async observe(path, shot) {
      const versions = await load(path)
      if (shot === null || shot.large) return versions
      const sha = digest(shot.text)
      if (versions.at(-1)?.sha === sha) return versions
      const kept = (shot.folder || !isSecret(path)) && Buffer.byteLength(shot.text) <= KEEP_BYTES ? { text: shot.text } : {}
      const next = [...versions, { time: shot.time, sha, ...kept }].slice(-VERSIONS)
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const temporary = `${fileOf(path)}.${process.pid}.tmp`
      await writeFile(temporary, JSON.stringify({ path, versions: next }), { mode: 0o600 })
      await rename(temporary, fileOf(path))
      return next
    },
  }
}

export const versionAt = (versions, time) => versions.findLast((version) => version.time <= time)
