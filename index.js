import { homedir } from 'node:os'
import { join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { invocationHook, toolResultHook, updateHook } from './src/hooks.js'
import { writerRecord } from './src/own.js'
import { personaWatch } from './src/persona.js'
import { absolutePath } from './src/snapshot.js'
import { history, standingList } from './src/standing.js'
import { watchTool } from './src/tool.js'

export const name = 'skill-notes'
export const inject = ['tools']

export const Config = z.object({
  file: z.string().default('local.md')
    .description('Name of the note beside a SKILL.md that is returned with the skill.'),
  maxBytes: z.natural().default(65536)
    .description('A larger note is not inlined; the model is told to read the file.'),
  maxInlineBytes: z.natural().default(4096)
    .description('Changed lines shown in an update notice; beyond this the model is told to load the file again.'),
  watchFile: z.string().default('')
    .description('TOML file listing what every session watches; empty means watched-files.toml in the DSH home.'),
  minSecondsBetween: z.natural().default(600)
    .description('A session is told about the same read or watched file at most this often; the next notice carries the whole difference.'),
})

export function apply(ctx, config) {
  const localAlias = () => ctx.get('toolExecHosts')?.localAlias
  ctx.on('tools/post-execute', toolResultHook({ settings: config, localAlias }))

  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const standingFile = config.watchFile ? absolutePath(config.watchFile, home) : join(home, 'watched-files.toml')
  const warn = (text) => ctx.logger.warn(text)
  const entries = standingList(standingFile, warn)
  const store = history(join(home, 'skill-notes', 'watch'))
  const writers = writerRecord()

  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    const path = exec.arguments?.file_path
    if ((exec.name === 'write' || exec.name === 'edit') && !result.isError && typeof path === 'string') {
      writers.note(absolutePath(path, undefined), exec.agent?.session.id, Date.now())
    }
    return decision
  })

  let persona
  ctx.inject(['agentPresets'], (inner) => {
    persona = personaWatch(inner.agentPresets)
    inner.on('agent/created', async ({ agent }) => {
      await persona.remember(agent).catch((error) => ctx.logger.warn(`skill-notes: ${error}`))
    })
    inner.effect(() => () => { persona = undefined })
  })

  ctx.inject(['skills', 'workingDirectory'], (inner) => {
    const skillLookup = async (skillName, agent, signal) => {
      const host = inner.workingDirectory.host(agent.session)
      const lookup = host === undefined
        ? { cwd: await inner.workingDirectory.ensure(agent, signal), signal, scope: agent }
        : { cwd: host.cwd, host: host.id, signal, scope: agent }
      return inner.skills.get(skillName, lookup)
    }
    const skillBase = async (...args) => (await skillLookup(...args))?.resourceBase
    inner.on('agent/pre-step', invocationHook({ settings: config, localAlias, skillBase }), { prepend: true })
    const cwdOf = async (agent, signal) => inner.workingDirectory.host(agent.session)?.cwd
      ?? await inner.workingDirectory.ensure(agent, signal)
    const onRemote = (agent) => inner.workingDirectory.host(agent.session) !== undefined
    inner.tools.register(watchTool({ standingFile, entries, cwdOf, onRemote }))
    inner.on('agent/pre-step', updateHook({
      entries,
      store,
      cwdOf,
      writers,
      localAlias,
      onRemote,
      settings: config,
      skillLookup,
      persona: () => persona,
      warn,
    }))
  })
}
