import { realpath } from 'node:fs/promises'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { findChanges } from './changes.js'
import { rebased, surfaceItems, trackedFiles, usedRemoteHost } from './loaded.js'
import { updateNotice } from './notice.js'
import { appendBlock, localDirectory, noteBlock } from './notes.js'
import { ownActivity } from './own.js'
import { absolutePath, recordOf } from './snapshot.js'
import { sessionFacts, watchedFiles } from './watches.js'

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

const INSTRUCTIONS = 'agent-instructions'
const EXPLICIT_SECONDS = 60

function instructionPaths(events, nodes, cwd) {
  const shown = new Set(nodes)
  const paths = new Set()
  for (const event of events) {
    if (event.type !== 'user/message' || !shown.has(event.seq) || event.data.source?.kind !== INSTRUCTIONS) continue
    for (const change of event.data.source.changes ?? []) if (change.path) paths.add(absolutePath(change.path, cwd))
  }
  return paths
}

export function updateHook({ settings, skillLookup, persona, warn, entries = async () => [], store, cwdOf = async () => undefined, writers, localAlias = () => undefined, onRemote = () => false, now = Date.now }) {
  const quieted = new WeakMap()
  const changesFor = async (agent, signal, context) => {
    const events = await agent.session.readEvents()
    const nodes = agent.session.surface.nodes
    const cwd = await cwdOf(agent, signal).catch(() => undefined)
    const instructions = instructionPaths(events, nodes, cwd)
    const facts = sessionFacts(events, context)
    const read = await trackedFiles(surfaceItems(events, nodes), {
      noteFile: settings.file,
      realpath: (path) => realpath(path).catch(() => path),
      skip: (path) => instructions.has(path),
      remote: onRemote(agent) || usedRemoteHost(events, localAlias() ?? 'local'),
    })
    const files = await watchedFiles(read, facts, { entries: await entries(), store, warn })
    if (!quieted.has(agent.session)) quieted.set(agent.session, new Map())
    const quiet = quieted.get(agent.session)
    const loaded = new Map()
    const skill = (name) => {
      if (!loaded.has(name)) loaded.set(name, skillLookup(name, agent, signal))
      return loaded.get(name)
    }
    const session = agent.session.id?.replace(/^session-/, '').slice(0, 8)
    return findChanges(files.map((file) => {
      const own = quiet.get(file.path)
      return own && own.time >= file.time ? rebased(file, own.record, own.time) : file
    }), {
      skill,
      settings,
      cwd,
      activity: ownActivity(events),
      quiet: (path, shot) => quiet.set(path, { record: recordOf(path, shot), time: now() }),
      limited: (file) => {
        if (file.kind === 'body' || file.kind === 'note') return false
        const last = facts.notified.get(file.path)
        const seconds = file.kind === 'watch' ? Math.min(EXPLICIT_SECONDS, settings.minSecondsBetween) : settings.minSecondsBetween
        return last !== undefined && now() - last.time < seconds * 1000
      },
      writerOf: (path, time) => {
        const writer = writers?.of(path, time)?.replace(/^session-/, '').slice(0, 8)
        return writer === session ? undefined : writer
      },
    })
  }
  return async ({ agent, messages, step, signal, modelSelection }, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted) return decision
    if (decision.messages.length === 0 && (step === 1 || messages.length > 0)) return decision
    try {
      const changes = await changesFor(agent, signal, { pending: [...messages, ...decision.messages], selection: modelSelection })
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
