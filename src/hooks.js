import { realpath } from 'node:fs/promises'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { findChanges } from './changes.js'
import { surfaceItems, trackedFiles } from './loaded.js'
import { updateNotice } from './notice.js'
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

export function updateHook({ settings, skillLookup, persona, warn }) {
  const changesFor = async (agent, signal) => {
    const events = await agent.session.readEvents()
    const items = surfaceItems(events, agent.session.surface.nodes)
    const files = await trackedFiles(items, {
      noteFile: settings.file,
      realpath: (path) => realpath(path).catch(() => path),
    })
    const loaded = new Map()
    const skill = (name) => {
      if (!loaded.has(name)) loaded.set(name, skillLookup(name, agent, signal))
      return loaded.get(name)
    }
    return findChanges(files, { skill, settings })
  }
  return async ({ agent, messages, step, signal }, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted) return decision
    if (decision.messages.length === 0 && (step === 1 || messages.length > 0)) return decision
    try {
      const changes = await changesFor(agent, signal)
      const changed = await persona()?.change(agent)
      if (changes.length === 0 && !changed) return decision
      const notice = createUserMessage(updateNotice({ changes, persona: changed }, settings))
      return { ...decision, messages: [...decision.messages, notice] }
    } catch (error) {
      warn(`skill-notes: update check failed: ${error.stack ?? error}`)
      return decision
    }
  }
}
