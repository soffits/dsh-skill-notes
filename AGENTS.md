# Maintainer notes

A DeepSeek Harness plugin with one tool, `file_watch`. `tools/post-execute` adds a skill's note to the `skill` tool's result, a prepended `agent/pre-step` adds it to the instructions DSH injects when a person names a skill, and a second `agent/pre-step` announces changes to what the session loaded, read or watches. Users read `README.md`; this file and `docs/` are for whoever changes the code.

## Layout

- `index.js`: the plugin row. Config schema and listener registration.
- `src/hooks.js`: the listeners.
- `src/loaded.js`: what the session's visible log says it loaded.
- `src/changes.js`: comparing that with the disk.
- `src/log.js`: the session log folded as it grows; a step reads only the new events.
- `src/read.js`: the only way a named file is read.
- `src/snapshot.js`: the current state of a file, folder or glob.
- `src/watches.js`: session facts from the log and the watched set.
- `src/standing.js`: the standing list and the version history.
- `src/writers.js`: content hashes recorded from `tools/execute`, or from the result of a call another agent ran, and what each session last saw.
- `src/provenance.js`: whether a change can be attributed.
- `src/tool.js`: the `file_watch` tool.
- `src/persona.js`: the preset's persona text and its per-agent baseline.
- `src/notice.js`: the message.
- `src/notes.js`: finding, reading and wrapping the note. No DSH imports.

## Rules for changes

- A skill with nothing to add is returned as the very same object: never rebuild a result you don't change.
- Loading a skill never fails because of its note.
- Paths come from commands and tool arguments: read them only through `readBounded`, and bound every listing and diff.
- Replace the tool's `value`, not its `content`: DSH renders it again with its own wrapper, and the spill policy leaves a replaced value whole.
- No comments in code. Names and structure explain it; keep one only when the code cannot be understood without it, or a file header must carry it (licence, tool directive, shebang).

## Working on the project

- Everything in the repo is English.
- Conventional Commits, one-line subjects; squash merges; PR titles are Conventional Commit subjects.
- Versions follow semver from the commit types since the last tag (below 1.0: `feat` or breaking is minor, `fix` patch); `.github/scripts/release-bump-check.py <version>` before tagging.
- Ordinary implementation choices go in `docs/decisions.md` with a one-line reason.
- Releases: after bumping the version and `CHANGELOG.md` and merging, pushing the tag `vX.Y.Z` runs `.github/workflows/publish.yml`, which publishes to npm by trusted publishing and creates the GitHub release. Don't publish by hand.
