import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

export function localDirectory(base, localAlias) {
  if (base?.kind !== 'directory') return undefined
  return base.host === undefined || base.host === localAlias ? base.path : undefined
}

export async function noteBlock(directory, { file, maxBytes }) {
  if (directory === undefined) return undefined
  const path = join(directory, file)
  const open = `<local_notes file="${file}">`
  const notice = (why) => `${open}\n${file} in this skill's directory was not loaded (${why}). Read it with a file tool.\n</local_notes>`
  try {
    const info = await stat(path)
    if (!info.isFile()) return undefined
    if (info.size > maxBytes) return notice(`${info.size} bytes, over the ${maxBytes} byte limit`)
    const text = (await readFile(path, 'utf8')).trimEnd()
    if (!text.trim()) return undefined
    return `${open}\nThis is ${file} from the skill's directory, already loaded: no need to read it again.\n\n${text}\n</local_notes>`
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined
    return notice(error.code ?? 'read failed')
  }
}

export function appendBlock(text, block) {
  return `${text.replace(/\n+$/, '')}\n\n${block}`
}
