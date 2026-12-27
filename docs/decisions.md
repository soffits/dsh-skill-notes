# Decisions

- Its own plugin, not part of another: nothing else in our plugins is about skills, and a skill with a note beside it is useful to anyone, with no other setup.
- Nothing on npm or in the DSH plugin catalog did this when it was written (2026-12), and DSH 0.3.0-rc.4 still returns `SKILL.md` alone. Asked upstream in deepseek-harness discussion 14706; drop the plugin when DSH does it itself.
- The hook is `tools/post-execute` replacing `value`, the documented way to change a result: DSH validates and renders it again, so the model sees one ordinary skill block. Changing `value` in `tools/execute` would work too, but then the spill policy would cut the middle out of a long skill.
- Passed over: wrapping `ctx.skills.get` (reaches every consumer, including anything that shows or edits a skill's own text) and registering a second skill provider (duplicates every skill).
- The pre-step listener is prepended so it sees the messages DSH's own skill listener injects. Skills a person names don't go through the tool.
- A note is read with `node:fs`, from the directory DSH reports for the skill, only when that is on the local host.
- Loads, reads, own watches and earlier notices come from the session log, so compaction and restarts need no handling. Only standing files keep versions on disk: no session has their earlier text otherwise.
- The check runs before a model step, with no file watcher or timer: a session can only act on news at a step, and waking idle sessions belongs to schedulers.
- Watches are files, folders and globs, never commands: a command would run outside the sandbox at every step, and what one would poll (git refs) is usually a file.
- "Own change" uses the same proof: a wrong guess of "own" hides news.
- A writer is proven by a chain of content hashes recorded around `write`, `edit` and shell calls, from what the session last saw to what is on disk. Timing alone credited outside text to a failed edit, an unrelated `git pull` or a rolled-back file. Commands are not stored.
- A shell command's claim is only as good as its window: something else writing the same named file while it runs is credited to it.
- No scoring of how unusual a change looks: a heuristic filter would be wrong in both directions, and who wrote it is the signal.
- A person limit needs every known sender to match, so one person's notes never enter a chat with someone else.
- Referenced files are compared with the lines in the `read` result's `meta`, not by modification time, so a checkout that only touches files stays quiet.
- A persona baseline lives in memory: after a restart the system prompt is rendered anew, so there is nothing older to compare with.
- Session history is read with `session.readEvents()`; `eventAt` is deprecated.
