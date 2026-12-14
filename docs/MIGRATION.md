# Gateway cutover

Passist now runs the Node.js qwen-audio-agent gateway on loopback port `3101`. The old Rust service (which previously occupied port `8765`) is no longer part of the project; port `8765` is now used optionally by `passist-s2s.service` (`src/s2s/`) for local speech-to-speech.

Run:

```bash
./install.sh
```

The installer initializes the gateway submodule, installs dependencies, replaces the old local Rust launchers, installs `passist.service`, and verifies `GET http://127.0.0.1:3101/api/health` before reporting success. Gateway configuration is read from `~/.config/qwaudio/config.env`; the installer does not overwrite it. It does not modify Ollama, OpenCode credentials, or provider-owned configuration.

The old Rust source and build output were archived locally before removal. Existing conversation data remains under `~/.local/state/passist/`; the new session importer is available as `scripts/import-legacy-history.mjs` when an older history file must be brought into the new session store.
