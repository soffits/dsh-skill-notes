# Changelog

## [Unreleased]

## [0.4.5]

### Fixed

- Files written by an agent that runs its own tools, shown as `write` and `edit` calls by another plugin, were announced to that session as written by an unknown writer. They now count as its own, and other sessions see who wrote them.

## [0.4.4]

### Changed

- Runs on DSH 0.4 as well: `engines.dsh` and the `@deepseek-ai/dsh-llm` peer now end below 0.5.0. DSH 0.4 calls the service with this machine's host name `execHostPolicy` instead of `toolExecHosts`; the plugin asks for either. Checked on 0.4.0-rc.1.

## [0.4.3]

### Changed

- A file that was read, removed and put back with the same content is no longer announced again.

## [0.4.2]

### Changed

- A step folds in only the session events added since the last one, so long sessions no longer stall the harness on every step.

## [0.4.1]

### Fixed

- A shell command or watch naming a device, pipe or kernel file made the harness read it without end until it ran out of memory. Only regular files are read, and only up to their size.
- Diffs of large, very different texts and listings of huge watched folders are bounded.

## [0.4.0]

### Added

- A change no session was seen writing is marked "writer unknown, unverified" and to be treated as data. The standing list's `unverified_hint` says how to check it.
- Shell commands count towards naming the writer, and records survive restarts.

### Changed

- A writer, the session itself included, is recognised by content hashes recorded around tool calls, no longer by modification time.

### Fixed

- Text in a changed file, file name or reason can no longer close the notice or its code fence.

## [0.3.0]

### Added

- Every file a session read and still has in context is watched, not only files under a skill.
- The `file_watch` tool: a session adds or silences watches on files, folders and globs.
- A standing watch list for every session (`watched-files.toml`), with optional `models` and `people` limits. Settings: `watchFile` and `minSecondsBetween`.

### Changed

- A session is no longer told about its own edits and shell commands.
- A read or watched file is announced at most once per `minSecondsBetween`.

## [0.2.0]

### Added

- A session is told when a skill, its `local.md`, a file it read from the skill's directory, or its persona has changed since it loaded it. Setting: `maxInlineBytes`.

## [0.1.0]

### Added

- Loading a skill returns the `local.md` beside its `SKILL.md` in the same result, for the `skill` tool and for skills a person names in a message. Settings: `file` and `maxBytes`.
