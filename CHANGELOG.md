# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the version follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-14

### Added

- ZenMux providers for pi on both API surfaces, Responses and Anthropic Messages.
- A live catalog read from `GET /models`: context, output cap, modalities,
  reasoning and per-million prices with their context tiers, with superseded
  families folded to their newest member.
- Quota and balance reporting, and a settings menu.

### Fixed

- The quota panels print their lines as a notice when there is no TUI (`-p`,
  RPC) instead of returning silently.
