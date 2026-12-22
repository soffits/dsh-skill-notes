import z from '@deepseek-ai/schemastery'
import { invocationHook, toolResultHook } from './src/hooks.js'

export const name = 'skill-notes'
export const inject = ['tools']

export const Config = z.object({
  file: z.string().default('local.md')
    .description('Name of the note beside a SKILL.md that is returned with the skill.'),
  maxBytes: z.natural().default(65536)
    .description('A larger note is not inlined; the model is told to read the file.'),
})

export function apply(ctx, config) {
  const localAlias = () => ctx.get('toolExecHosts')?.localAlias
  ctx.on('tools/post-execute', toolResultHook({ settings: config, localAlias }))

  ctx.inject(['skills', 'workingDirectory'], (inner) => {
    const skillBase = async (skillName, agent, signal) => {
      const host = inner.workingDirectory.host(agent.session)
      const lookup = host === undefined
        ? { cwd: await inner.workingDirectory.ensure(agent, signal), signal, scope: agent }
        : { cwd: host.cwd, host: host.id, signal, scope: agent }
      return (await inner.skills.get(skillName, lookup))?.resourceBase
    }
    inner.on('agent/pre-step', invocationHook({ settings: config, localAlias, skillBase }), { prepend: true })
  })
}
