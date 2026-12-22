# Decisions

- Its own plugin, not part of another: nothing else in our plugins is about skills, and a skill with a note beside it is useful to anyone, with no other setup.
- Nothing on npm or in the DSH plugin catalog did this when it was written (2026-12), and DSH 0.3.0-rc.4 still returns `SKILL.md` alone. Asked upstream in deepseek-harness discussion 14706; drop the plugin when DSH does it itself.
- The hook is `tools/post-execute` replacing `value`, the documented way to change a result: DSH validates and renders it again, so the model sees one ordinary skill block. Changing `value` in `tools/execute` would work too, but then the spill policy would cut the middle out of a long skill.
- Passed over: wrapping `ctx.skills.get` (reaches every consumer, including anything that shows or edits a skill's own text) and registering a second skill provider (duplicates every skill).
- The pre-step listener is prepended so it sees the messages DSH's own skill listener injects. Skills a person names don't go through the tool.
- A note is read with `node:fs`, from the directory DSH reports for the skill, only when that is on the local host.
