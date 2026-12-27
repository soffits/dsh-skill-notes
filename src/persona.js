import { parse } from 'yaml'

const PERSONA = '@deepseek-ai/dsh-persona'

function rowsOf(node) {
  if (Array.isArray(node)) return node.flatMap(rowsOf)
  if (node === null || typeof node !== 'object') return []
  return node.name === PERSONA ? [node] : Object.values(node).flatMap(rowsOf)
}

export function personaText(document) {
  const rows = rowsOf(parse(document, { logLevel: 'error' }))
  if (rows.length === 0) return undefined
  return rows.map((row) => [row.config?.prefix, row.config?.suffix].filter(Boolean).join('\n\n')).join('\n\n')
}

export function personaWatch(presets) {
  const baselines = new WeakMap()
  const read = async (agent) => {
    const preset = presets.composedPreset(agent.ctx)
    if (preset === undefined) return undefined
    const text = personaText((await presets.readDocument(preset)).content)
    return text === undefined ? undefined : { preset, text }
  }
  return {
    async remember(agent) {
      const now = await read(agent)
      if (now && !baselines.has(agent)) baselines.set(agent, now)
    },
    async change(agent) {
      const now = await read(agent)
      if (!now) return undefined
      const before = baselines.get(agent)
      baselines.set(agent, now)
      if (!before || before.preset !== now.preset || before.text === now.text) return undefined
      return { preset: now.preset, before: before.text, after: now.text }
    },
  }
}
