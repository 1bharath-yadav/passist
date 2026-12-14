# Efficiency and resource policy

Passist keeps one realtime gateway and one client connection alive instead of starting a model or audio process for every turn.

## Current policy

- The gateway (`passist.service`) — plus `passist-s2s.service` when `speech-to-speech` is enabled — binds strictly to loopback.
- `passist-client.mjs` owns one Gateway Client Protocol connection for both voice and typed prompts.
- Audio devices are opened once with the client and playback queues are cleared immediately on interruption.
- Sessions and turns are written locally; the QML panel does not duplicate the full history store in memory.
- OpenCode and Glint remain separate child processes managed by their own protocols.
- Passist does not download model weights automatically; `passist-ctl models pull` runs `ollama pull` only when explicitly invoked.

## Practical checks

```bash
systemctl --user status passist.service
curl -fsS http://127.0.0.1:3101/api/health
ps -o pid,rss,cmd -C node
```

Use the health response to confirm the realtime provider, backend, MCP servers, and connected clients. Measure cold startup, first response, interruption latency, and resident memory on the target machine before changing gateway or provider defaults.

Keep provider credentials in their owner-managed stores. Do not trade loopback privacy or confirmation policy for a small latency gain.
