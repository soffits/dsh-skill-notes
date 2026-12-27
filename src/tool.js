import { absolutePath, recordOf, snapshot } from './snapshot.js'
import { applies } from './standing.js'
import { sessionLog } from './log.js'
import { WATCH_TOOL } from './watches.js'

const describe = (standingFile) => `Watch files for this session. You are told at your next step, once per change, when a watched file, folder or glob changed on disk (your own edits are not reported). Files you read and skills you loaded are already covered; add a watch for anything else.
What to watch is your own call: add a watch when something you care about could change under you, and remove it when it stops mattering. Nobody has to ask for it or approve it. "remove" also silences a path you read or one from the standing list, for this session.
The standing list, applied to every new and running session, is ${standingFile}. It is yours to edit on your own judgment, keeping it short, with a reason on each entry.
This only informs you while you work. It never wakes an idle session; use a watcher or scheduler for that.`

export function watchTool({ standingFile, entries, cwdOf, onRemote = () => false }) {
  const listing = async (agent) => {
    const facts = (await sessionLog(agent.session)).facts()
    const own = [...facts.watched.values()].map((watch) => `${watch.path} (${watch.why || 'no reason given'})`)
    const standing = (await entries()).filter((entry) => applies(entry, facts) && !facts.muted.has(entry.path))
      .map((entry) => `${entry.path} (standing: ${entry.why})`)
    const muted = [...facts.muted].map((path) => `${path} (silenced)`)
    return [...own, ...standing, ...muted].join('\n') || 'Nothing is watched beyond what you read and load.'
  }
  return {
    name: WATCH_TOOL,
    description: describe(standingFile),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'remove', 'list'] },
        path: { type: 'string', description: 'File, folder or glob; relative paths start at the working directory, ~ is allowed.' },
        why: { type: 'string', description: 'add: why it matters; shown in the notice.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (args, value) => [{ type: 'text', text: value.text }],
      presentationMeta: (args, value) => value.watch ?? {},
    },
    async execute(args, exec) {
      const agent = exec.agent
      if (agent === undefined) throw new Error(`${WATCH_TOOL} needs a calling agent`)
      if (args.action === 'list') return { text: await listing(agent) }
      if (!args.path) throw new Error(`${args.action} needs a path`)
      if (onRemote(agent)) throw new Error(`${WATCH_TOOL} only watches files on this machine; select the local host first`)
      const path = absolutePath(args.path, await cwdOf(agent, exec.signal))
      if (args.action === 'remove') return { text: `No longer watching ${path} in this session.`, watch: { action: 'remove', path } }
      const shot = await snapshot(path)
      const state = shot === null ? ' It does not exist yet; you will be told when it appears.' : ''
      return {
        text: `Watching ${path}.${state}`,
        watch: { action: 'add', path, why: args.why ?? '', record: recordOf(path, shot) },
      }
    },
  }
}
