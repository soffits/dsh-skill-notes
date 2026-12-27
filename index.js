import z from '@deepseek-ai/schemastery'
import { invocationHook, toolResultHook, updateHook } from './src/hooks.js'
import { personaWatch } from './src/persona.js'

export const name = 'skill-notes'
export const inject = ['tools']

export const Config = z.object({
  file: z.string().default('local.md')
    .description('Name of the note beside a SKILL.md that is returned with the skill.'),
  maxBytes: z.natural().default(65536)
    .description('A larger note is not inlined; the model is told to read the file.'),
  maxInlineBytes: z.natural().default(4096)
    .description('Changed lines shown in an update notice; beyond this the model is told to load the file again.'),
})

export function apply(ctx, config) {
  const localAlias = () => ctx.get('toolExecHosts')?.localAlias
  ctx.on('tools/post-execute', toolResultHook({ settings: config, localAlias }))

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
    inner.on('agent/pre-step', updateHook({
      settings: config,
      skillLookup,
      persona: () => persona,
      warn: (text) => ctx.logger.warn(text),
    }))
  })
}
