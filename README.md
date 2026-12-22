# dsh-skill-notes

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin. When a skill has a `local.md` beside its `SKILL.md`, loading the skill returns both in the same result.

The idea is to keep what is true for one install (accounts, house rules, the traps you hit once) out of the skill itself, so the skill can be shared and updated while the notes stay yours. DSH's `skill` tool returns only `SKILL.md`, which leaves it to the model to remember a "read `local.md` too" line. Often enough it doesn't.

The result looks like this:

```
<skill_instructions>
(SKILL.md)

<local_notes file="local.md">
This is local.md from the skill's directory, already loaded: no need to read it again.

(local.md)
</local_notes>
</skill_instructions>
```

A skill named by the user (`/skill-name` in a message) gets the same block after the injected instructions. A skill without a note comes back exactly as before.

## Install

```sh
dsh plugin --profile web add github:soffits/dsh-skill-notes
```

It adds no tools.

## Settings

| Setting | Default | |
|---|---|---|
| `file` | `local.md` | Name of the note beside `SKILL.md`. |
| `maxBytes` | `65536` | A larger note isn't inlined. The result says so and the model reads the file. |

## Behaviour worth knowing

- A missing, empty or non-regular note adds nothing. One that exists and can't be read adds a line saying why, and the skill still loads.
- Only skills with a directory on the local host are touched. Remote hosts, URL skills and opaque ones are left alone.
- DSH trims large tool results (the spill policy). A skill that got a note is delivered whole instead, because instructions with a hole in the middle are worse than a long result. Skills without a note are trimmed as usual.
- The note is added by DSH's tool pipeline. A caller that runs the `skill` tool's `execute` directly, outside that pipeline, gets `SKILL.md` alone.

Tested on DSH 0.3.0-rc.3.

## Development

```sh
npm ci
npm run check && npm test
```

MIT.
