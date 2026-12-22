import { appendBlock, localDirectory, noteBlock } from './notes.js'

const INVOCATION = 'skill-invocation'

export function toolResultHook({ settings, localAlias }) {
  return async (exec, result, next) => {
    const decision = await next()
    if (exec.name !== 'skill' || decision.kind !== 'accept' || result.isError) return decision
    const value = Object.hasOwn(decision, 'value') ? decision.value : result.value
    if (typeof value?.content !== 'string') return decision
    const block = await noteBlock(localDirectory(value.resourceBase, localAlias()), settings)
    if (block === undefined) return decision
    if (Object.hasOwn(decision, 'content')) {
      return { ...decision, content: [...decision.content, { type: 'text', text: block }] }
    }
    return { ...decision, value: { ...value, content: appendBlock(value.content, block) } }
  }
}

export function invocationHook({ settings, localAlias, skillBase }) {
  return async ({ agent, signal }, next) => {
    const decision = await next()
    if (decision.kind === 'reject') return decision
    let changed = false
    const messages = await Promise.all(decision.messages.map(async (message) => {
      if (message.source?.kind !== INVOCATION) return message
      const base = await skillBase(message.source.name, agent, signal).catch(() => undefined)
      const block = await noteBlock(localDirectory(base, localAlias()), settings)
      const last = message.content.at(-1)
      if (block === undefined || last?.type !== 'text') return message
      changed = true
      return { ...message, content: [...message.content.slice(0, -1), { ...last, text: appendBlock(last.text, block) }] }
    }))
    return changed ? { ...decision, messages } : decision
  }
}
