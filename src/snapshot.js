import { createHash } from 'node:crypto'
import { glob, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { readBounded } from './read.js'

export const KEEP_BYTES = 65536
export const FOLDER_LIMIT = 300
const COMPARE_BYTES = 8 * 1024 * 1024
const SKIPPED = new Set(['.git', 'node_modules'])

const SECRET = new RegExp([
  String.raw`(^|/)(secrets?|\.ssh|\.gnupg|\.aws|\.kube)(/|$)`,
  String.raw`(^|/)\.(env|netrc|npmrc|pypirc|pgpass|git-credentials|htpasswd)(\.[^/]*)?$`,
  String.raw`(^|/)id_(rsa|dsa|ecdsa|ed25519)(\.[^/]*)?$`,
  String.raw`(^|/)[^/]*(credential|password|passwd|secret|token|apikey|api_key)[^/]*$`,
  String.raw`(^|/)(auth\.json|\.docker/config\.json|gh/hosts\.yml)$`,
  String.raw`\.(pem|key|p12|pfx|jks|keystore|env)$`,
].join('|'), 'i')

export const isSecret = (path) => SECRET.test(path)

export const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)

export const expandHome = (path) => (path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(1)) : path)

export function absolutePath(path, cwd) {
  const expanded = expandHome(path)
  return isAbsolute(expanded) ? resolve(expanded) : resolve(cwd ?? homedir(), expanded)
}

export const isGlob = (path) => /[*?[{]/.test(path)

const gone = (error) => error.code === 'ENOENT' || error.code === 'ENOTDIR'

export async function* walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (SKIPPED.has(entry.name)) continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) yield* walk(path)
    else yield path
  }
}

async function* matches(pattern) {
  for await (const path of glob(pattern, { exclude: (path) => SKIPPED.has(String(path.name ?? path)) })) {
    const info = await stat(path).catch(() => undefined)
    if (info && !info.isDirectory()) yield String(path)
  }
}

export function rootOf(pattern) {
  const parts = pattern.split('/')
  const first = parts.findIndex(isGlob)
  return parts.slice(0, first).join('/') || '/'
}

async function manifest(files, root) {
  const rows = []
  let time = 0
  for await (const path of files) {
    if (rows.length === FOLDER_LIMIT) throw Object.assign(new Error(`more than ${FOLDER_LIMIT} files under ${root}`), { code: 'ETOOMANY' })
    const info = await stat(path).catch(() => undefined)
    if (!info) continue
    time = Math.max(time, Math.floor(info.mtimeMs))
    rows.push(`${relative(root, path)}\t${info.size}\t${Math.floor(info.mtimeMs)}`)
  }
  const info = await stat(root).catch(() => undefined)
  if (info) time = Math.max(time, Math.floor(info.mtimeMs))
  return { folder: true, time, text: rows.sort().join('\n') }
}

export async function snapshot(path, { literal = false } = {}) {
  try {
    const info = await stat(path).catch((error) => {
      if (literal || !isGlob(path) || !gone(error)) throw error
    })
    if (!info) return { ...await manifest(matches(path), rootOf(path)), root: rootOf(path) }
    if (info.isDirectory()) return await manifest(walk(path), path)
    const time = Math.floor(info.mtimeMs)
    const bytes = await readBounded(path, COMPARE_BYTES)
    if (bytes === undefined) return { time, large: true }
    return { time, text: bytes.toString('utf8') }
  } catch (error) {
    if (gone(error)) return null
    throw error
  }
}

export const shaOf = (shot) => (shot.large ? `mtime:${shot.time}` : digest(shot.text))

export function recordOf(path, shot) {
  if (shot === null) return { path, gone: true }
  const kept = !shot.large && (shot.folder || !isSecret(path)) && Buffer.byteLength(shot.text) <= KEEP_BYTES
  return { path, sha: shaOf(shot), ...(shot.folder ? { folder: true } : {}), ...(kept ? { text: shot.text } : {}) }
}

const rows = (text) => new Map(text.split('\n').filter(Boolean).map((row) => {
  const [name, ...rest] = row.split('\t')
  return [name, rest.join('\t')]
}))

export function folderDiff(before, after) {
  const old = rows(before)
  const now = rows(after)
  return [
    ...[...now.keys()].filter((name) => !old.has(name)).map((name) => `added ${name}`),
    ...[...now.keys()].filter((name) => old.has(name) && old.get(name) !== now.get(name)).map((name) => `changed ${name}`),
    ...[...old.keys()].filter((name) => !now.has(name)).map((name) => `removed ${name}`),
  ].join('\n')
}
