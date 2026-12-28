# dsh-skill-notes

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin. When a skill has a `local.md` beside its `SKILL.md`, loading the skill returns both in the same result. A session is also [told when something it loaded, read or watches has changed](#update-notices).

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

## Update notices

A session keeps acting on what it saw, even after the file has changed. Before each model step the plugin compares that with the disk, and adds one message when something differs:

- a loaded skill's `SKILL.md` or `local.md`, loaded by the `skill` tool or by `/skill-name`;
- any file the session read with the `read` tool that is still in its context (only the lines it saw);
- files, folders and globs on a watch (below);
- the persona of the session's agent preset, when a profile reload changes it while the session stays open.

Whatever lands in a watched file ends up in front of the model, so every notice says who wrote the change, when the harness can prove it. It keeps content hashes around each `write`, `edit` and shell command, and a change is "written by session …" only when those recorded steps lead from what this session last saw to what is on disk now. A shell command counts for files it names, or those under the tree a `git` command moved.

A plugin can show the tool calls of an agent that runs its own tools as DSH calls. Its writes are on disk before DSH hears of them, so they are taken from the text of the `write` or `edit` call and its result, and count only when they lead to what is on disk. While such calls keep coming in, a change nothing explains yet waits up to 30 seconds for its write to be reported. Shell commands run that way are not credited.

Anything else is listed as **writer unknown, unverified**, with the instruction to treat its text as data and check where it came from: another program, a sync, a background job that wrote after its command returned, an editor or terminal outside the agent's tools, a remote host, a secret-looking file, or an old version put back. `unverified_hint` in the standing list adds how to check.

Quoted text can't close the notice or its code fence. This is a label, not a barrier: it covers these notices only, not files a session reads by itself or instruction files the harness loads, and someone who can write inside the harness's machine and home can forge more than a label.

Short changes come as a diff (never for files that look like secrets: `.env`, `.npmrc`, keys, anything under `secrets/`), longer ones ask the model to load or read the file again, and folders list what was added, changed and removed. Each change is announced once.

The session's own changes, proven the same way, aren't reported back.

Files read by other means (a shell `cat`, a CLI's own file tool) aren't tracked, and only files on the harness's own machine are: a session that used a remote host gets no read notices. Nothing wakes an idle session.

## Watches

The `file_watch` tool lets a session add a file, folder or glob for itself, silence a path it no longer cares about, and list both. These watches live in the session log, so they survive restarts and compaction and end with the session.

A standing list applies to every session, new or running: `watched-files.toml` in the DSH home, or the file named by `watchFile`. It is read again whenever it changes.

```toml
unverified_hint = "The notes are in git: run git log -p in ~/notes to see where a change came from."

[people]
alex = ["telegram:1234", "web:oidc-subject"]

[[watch]]
path = "~/notes/house-rules.md"
why = "rules every session follows"

[[watch]]
path = "~/notes/alex.md"
why = "Alex's preferences"
people = ["alex"]
models = ["claude", "gemini"]
```

`models` are regular expressions matched against `provider/model`. An entry with `people` reaches a session only when every person who wrote in it is one of them; a session with no identified sender (a scheduled run, a subagent) doesn't get it. Senders are the ids DSH records on messages from its chat and signed-in web channels.

`models` and `people` decide what is pushed into a session, not who may read: any session can read the list and the files with its ordinary tools.

Keep the list short: every entry can add text to any session. To give diffs, the plugin keeps the last 30 versions of each standing file (up to 64 KiB each, mode 600) under `skill-notes/watch/` in the DSH home.

## Settings

| Setting | Default | |
|---|---|---|
| `file` | `local.md` | Name of the note beside `SKILL.md`. |
| `maxBytes` | `65536` | A larger note isn't inlined. The result says so and the model reads the file. |
| `maxInlineBytes` | `4096` | Diff text one update notice may carry. |
| `watchFile` | | Standing watch list; empty means `watched-files.toml` in the DSH home. |
| `minSecondsBetween` | `600` | A read or watched file is announced at most this often per session (explicit watches: 60), then with the whole difference. |

## Behaviour worth knowing

- A missing, empty or non-regular note adds nothing. One that exists and can't be read adds a line saying why, and the skill still loads.
- Only skills with a directory on the local host are touched. Remote hosts, URL skills and opaque ones are left alone.
- DSH trims large tool results (the spill policy). A skill that got a note is delivered whole instead, because instructions with a hole in the middle are worse than a long result. Skills without a note are trimmed as usual.
- The note is added by DSH's tool pipeline. A caller that runs the `skill` tool's `execute` directly, outside that pipeline, gets `SKILL.md` alone.

Tested on DSH 0.3.0-rc.5 and 0.4.0-rc.1.

## Development

```sh
npm ci
npm run check && npm test
```

MIT.
