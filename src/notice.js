import { patch } from './changes.js'
import { SKILL_UPDATE } from './loaded.js'

const SECTIONS = 20
const LIST_LINES = 30

const diffBlock = (diff) => `\`\`\`diff\n${diff}\n\`\`\``

function titleOf(change) {
  const { path } = change.record
  if (change.kind === 'standing' || change.kind === 'watch') return `Watched: ${path}${change.why ? ` (${change.why})` : ''}`
  return change.skill ? `Skill \`${change.skill}\`: ${path}` : `Read earlier: ${path}`
}

function again(change) {
  if (change.kind === 'body' || change.kind === 'note') return `Call \`skill\` with \`${change.skill}\` again before you continue with that work.`
  if (change.record.folder) return 'List it again before relying on it.'
  return 'Read it again before you rely on it.'
}

function section(change, room) {
  const title = titleOf(change)
  const by = change.writer ? `, written by session ${change.writer}` : ''
  if (change.removed) return { text: `${title} was removed.`, used: 0 }
  if (change.appeared) return { text: `${title} now exists${by}. ${again(change)}`, used: 0 }
  if (change.list !== undefined) {
    const lines = change.list.split('\n')
    const more = lines.length > LIST_LINES ? `\n... and ${lines.length - LIST_LINES} more` : ''
    return { text: `${title} changed${by}:\n${lines.slice(0, LIST_LINES).join('\n')}${more}`, used: 0 }
  }
  const size = change.diff === undefined ? Infinity : Buffer.byteLength(change.diff)
  if (size <= room) return { text: `${title} changed${by}:\n${diffBlock(change.diff)}`, used: size }
  return { text: `${title} changed${by}. ${again(change)}`, used: 0 }
}

export function updateNotice({ changes, persona }, { maxInlineBytes }) {
  let room = maxInlineBytes
  const parts = []
  if (changes.length > 0) {
    parts.push('Changed on disk since you read them, or since this session began. The new text replaces what you saw before.')
    for (const change of changes.slice(0, SECTIONS)) {
      const { text, used } = section(change, room)
      room -= used
      parts.push(text)
    }
    if (changes.length > SECTIONS) parts.push(`Also changed: ${changes.slice(SECTIONS).map((change) => change.record.path).join(', ')}`)
  }
  if (persona) {
    parts.push(`Your persona (agent preset \`${persona.preset}\`) has changed. Your system prompt keeps the old wording until the harness restarts; follow the new wording from now on:\n${diffBlock(patch(persona.before, persona.after))}`)
  }
  return {
    content: [{ type: 'text', text: `<system-reminder>\n${parts.join('\n\n')}\n</system-reminder>` }],
    source: { kind: SKILL_UPDATE, form: 'instructions', files: changes.map((change) => change.record) },
  }
}
