import { patch } from './changes.js'
import { SKILL_UPDATE } from './loaded.js'

const diffBlock = (diff) => `\`\`\`diff\n${diff}\n\`\`\``

function section(change, room) {
  const { path } = change.record
  const title = `Skill \`${change.skill}\`: ${path}`
  if (change.record.gone) return { text: `${title} was removed.`, used: 0 }
  const size = change.diff === undefined ? Infinity : Buffer.byteLength(change.diff)
  if (size <= room) return { text: `${title} changed:\n${diffBlock(change.diff)}`, used: size }
  const how = change.kind === 'read' ? 'Read it again' : `Call \`skill\` with \`${change.skill}\` again`
  return { text: `${title} changed. ${how} before you continue with that work.`, used: 0 }
}

export function updateNotice({ changes, persona }, { maxInlineBytes }) {
  let room = maxInlineBytes
  const parts = []
  if (changes.length > 0) {
    parts.push('Skill files you loaded earlier in this session have changed. The new text replaces what you read before.')
    for (const change of changes) {
      const { text, used } = section(change, room)
      room -= used
      parts.push(text)
    }
  }
  if (persona) {
    parts.push(`Your persona (agent preset \`${persona.preset}\`) has changed. Your system prompt keeps the old wording until the harness restarts; follow the new wording from now on:\n${diffBlock(patch(persona.before, persona.after))}`)
  }
  return {
    content: [{ type: 'text', text: `<system-reminder>\n${parts.join('\n\n')}\n</system-reminder>` }],
    source: { kind: SKILL_UPDATE, form: 'instructions', files: changes.map((change) => change.record) },
  }
}
