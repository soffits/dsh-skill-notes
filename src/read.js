import { constants } from 'node:fs'
import { open, stat } from 'node:fs/promises'

const KERNEL = /^\/(dev|proc|sys)(\/|$)/

export async function readBounded(path, limit) {
  const info = await stat(path)
  if (!info.isFile() || info.size > limit || KERNEL.test(path)) return undefined
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const buffer = Buffer.alloc(info.size + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
      if (bytesRead === 0) break
      length += bytesRead
    }
    return length > info.size ? undefined : buffer.subarray(0, length)
  } finally {
    await handle.close()
  }
}
