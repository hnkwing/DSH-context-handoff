# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-14

### Added

- A per-session **context handoff guard**, armed from a switch in the session
  header or with the `/handoff` slash command.
- Two triggers, selectable per session: a configurable context-occupancy
  percentage (10–99, default 90%), the session's first context compaction, or
  either one.
- An automatic, durable context injection that asks the model to stop at a safe
  checkpoint, write a handoff document, and return a copy-pasteable continuation
  prompt for a new session.
- Once-per-episode pacing: one reminder per span between successful compactions,
  with no retroactive reminder for compactions older than the arming.
- A `contextHandoffGuard` session projection so the browser reads the Host's
  folded state instead of keeping its own.
- A portaled settings panel with the switch, trigger mode, threshold, live
  occupancy, and Host errors; English and Persian UI copy; theme-token styles;
  keyboard, Escape, and screen-reader handling.
- Unit tests for the rules, the prompt, and the Host injection path.

[0.1.0]: https://github.com/hnkwing/dsh-context-handoff-guard/releases/tag/v0.1.0
