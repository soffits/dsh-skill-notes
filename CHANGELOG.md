# Changelog

## [Unreleased]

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
