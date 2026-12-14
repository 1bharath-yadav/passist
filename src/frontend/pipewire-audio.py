#!/usr/bin/env python3
"""Full-duplex PipeWire audio helper for Passist with WebRTC AEC, media ducking, and barge-in."""

from __future__ import annotations

import argparse
import base64
import json
import os
from pathlib import Path
import queue
import shutil
import signal
import subprocess
import sys
import threading

_HERE = str(Path(__file__).resolve().parent)
if _HERE not in sys.path:
  sys.path.insert(0, _HERE)

from pipewire_control import AEC_SOURCE_NAME, AudioDucker, PipeWireAEC, parse_sink_inputs
from pipewire_dsp import (
  BARGE_IN_FRAMES,
  BARGE_IN_RMS,
  BargeInDetector,
  PREAMP_GAIN,
  SPEAKER_BARGE_IN_FRAMES,
  SPEAKER_BARGE_IN_RMS,
  has_webrtc_aec,
  is_headphone_output,
  normalize_utterance_pcm,
  pcm_rms,
  resolve_hardware_sink,
  soft_preamp_pcm,
)

PLAYBACK_SAMPLE_RATE = 24000


def env_flag(name: str, default: bool = True) -> bool:
  raw = os.environ.get(name)
  if raw is None or not raw.strip():
    return default
  return raw.strip().lower() not in {"0", "false", "no", "off"}


class PipeWireWorker:
  def __init__(self, capture_rate: int, playback_rate: int, duplex: str) -> None:
    self.capture_rate = capture_rate
    self.playback_rate = playback_rate
    self.duplex = duplex
    self.capture_enabled = False
    self.running = True
    self.playing = False
    self._out_lock = threading.Lock()
    self._play_lock = threading.Lock()
    self._ducker_lock = threading.Lock()
    self._play_queue: queue.Queue[tuple[str, object]] = queue.Queue()
    self._play_proc: subprocess.Popen[bytes] | None = None
    self._draining_proc: subprocess.Popen[bytes] | None = None
    self._cap_proc: subprocess.Popen[bytes] | None = None
    self._cap_thread: threading.Thread | None = None
    self._cap_stop = threading.Event()

    runtime_dir = os.environ.get("XDG_RUNTIME_DIR") or f"/tmp/passist-{os.getuid()}"
    state_dir = Path(runtime_dir) / "passist"
    self.aec = PipeWireAEC(enabled=env_flag("PASSIST_AEC_ENABLE", True), state_dir=state_dir)
    self.ducker = AudioDucker(state_dir=state_dir, duck_pct=12, enabled=env_flag("PASSIST_DUCK_MEDIA", True))
    self.ducker.restore_stale()
    self.headphones = is_headphone_output()
    self.barge_in = BargeInDetector(headphones=self.headphones)

  def emit(self, payload: dict) -> None:
    line = json.dumps(payload, separators=(",", ":")) + "\n"
    with self._out_lock:
      sys.stdout.write(line)
      sys.stdout.flush()

  def _open_play_proc(self) -> subprocess.Popen[bytes]:
    env = os.environ.copy()
    env["PIPEWIRE_PROPS"] = 'application.name="Passist"'
    return subprocess.Popen(
      [
        "pw-play",
        "--rate", str(self.playback_rate),
        "--channels", "1",
        "--format", "s16",
        "--raw",
        "--latency", "24ms",
        "-",
      ],
      stdin=subprocess.PIPE,
      stdout=subprocess.DEVNULL,
      stderr=subprocess.DEVNULL,
      env=env,
    )

  def _close_play_proc(self, wait_drain: bool = True) -> None:
    if wait_drain:
      with self._play_lock:
        proc = self._play_proc
        self._play_proc = None
        if proc is not None:
          self._draining_proc = proc
      if proc is None:
        return
      try:
        if proc.stdin is not None:
          proc.stdin.close()
      except OSError:
        pass
      try:
        proc.wait()
      finally:
        with self._play_lock:
          if self._draining_proc is proc:
            self._draining_proc = None
      return

    with self._play_lock:
      procs = [p for p in (self._play_proc, self._draining_proc) if p is not None]
      self._play_proc = None
      self._draining_proc = None
    for proc in procs:
      try:
        if proc.stdin is not None:
          proc.stdin.close()
      except OSError:
        pass
      if proc.poll() is None:
        try:
          proc.kill()
          proc.wait(timeout=0.2)
        except Exception:
          pass

  def _playback_loop(self) -> None:
    started_ids: set[str] = set()
    while self.running:
      try:
        kind, payload = self._play_queue.get(timeout=0.2)
      except queue.Empty:
        continue
      if kind == "close":
        self._close_play_proc(wait_drain=False)
        break
      if kind == "clear":
        self._close_play_proc(wait_drain=False)
        started_ids.clear()
        with self._ducker_lock:
          self.playing = False
          self._sync_ducker_locked()
        continue
      if kind == "chunk":
        pcm_bytes, rid = payload  # type: ignore[misc]
        with self._ducker_lock:
          self.playing = True
          self._sync_ducker_locked()
        with self._play_lock:
          if self._play_proc is None or self._play_proc.poll() is not None:
            self._play_proc = self._open_play_proc()
          proc = self._play_proc
        if rid and rid not in started_ids:
          started_ids.add(rid)
          self.emit({"type": "playback.started", "responseId": rid})
        try:
          if proc.stdin is not None:
            proc.stdin.write(pcm_bytes)
            proc.stdin.flush()
        except (BrokenPipeError, OSError):
          self._close_play_proc(wait_drain=False)
      elif kind == "done":
        rid = str(payload)
        self._close_play_proc(wait_drain=True)
        started_ids.discard(rid)
        if rid:
          self.emit({"type": "playback.ended", "responseId": rid})
        with self._ducker_lock:
          self.playing = False
          self._sync_ducker_locked()

  def _sync_ducker_locked(self) -> None:
    if self.capture_enabled or self.playing:
      self.ducker.start()
    else:
      self.ducker.stop()

  def _capture_loop(self) -> None:
    frame_samples = max(160, self.capture_rate * 32 // 1000)
    frame_bytes = frame_samples * 2
    target = self.aec.capture_target
    cmd = [
      "pw-record",
      "--rate", str(self.capture_rate),
      "--channels", "1",
      "--format", "s16",
      "--raw",
      "--latency", "32ms",
    ]
    if target:
      cmd.extend(["--target", target])
    cmd.append("-")
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=frame_bytes)
    self._cap_proc = proc
    assert proc.stdout is not None
    try:
      while not self._cap_stop.is_set() and self.running:
        buf = bytearray()
        while len(buf) < frame_bytes and not self._cap_stop.is_set():
          chunk = proc.stdout.read(frame_bytes - len(buf))
          if not chunk:
            return
          buf.extend(chunk)
        if len(buf) != frame_bytes or not self.capture_enabled:
          continue
        pcm = bytes(buf)
        if self.duplex == "full" and self.barge_in.observe(pcm, self.playing):
          self.emit({"type": "barge_in", "rms": round(pcm_rms(pcm), 4)})
        if self.duplex == "half" and self.playing:
          continue
        self.emit({"type": "audio", "audio": base64.b64encode(pcm).decode("ascii")})
    finally:
      if proc.poll() is None:
        proc.terminate()
        try:
          proc.wait(timeout=0.3)
        except subprocess.TimeoutExpired:
          proc.kill()
      self._cap_proc = None

  def set_capture(self, enabled: bool) -> None:
    with self._ducker_lock:
      if enabled == self.capture_enabled:
        return
    if enabled:
      self.headphones = is_headphone_output()
      self.barge_in = BargeInDetector(headphones=self.headphones)
      if not self.headphones and not self.aec.active:
        self.aec.start()
      with self._ducker_lock:
        self.capture_enabled = True
        self._sync_ducker_locked()
      if self._cap_thread is None or not self._cap_thread.is_alive():
        self._cap_stop.clear()
        self._cap_thread = threading.Thread(target=self._capture_loop, daemon=True)
        self._cap_thread.start()
    else:
      with self._ducker_lock:
        self.capture_enabled = False
        self._sync_ducker_locked()
      self._cap_stop.set()
      proc = self._cap_proc
      if proc is not None and proc.poll() is None:
        proc.terminate()
      if self._cap_thread is not None and self._cap_thread.is_alive():
        self._cap_thread.join(timeout=0.5)
      self._cap_thread = None
      self.aec.stop()

  def clear_playback(self) -> None:
    while not self._play_queue.empty():
      try:
        self._play_queue.get_nowait()
      except queue.Empty:
        break
    self._close_play_proc(wait_drain=False)
    self._play_queue.put(("clear", None))

  def run(self) -> int:
    if not shutil.which("pw-record") or not shutil.which("pw-play"):
      self.emit({"type": "error", "message": "PipeWire tools pw-record and pw-play are required."})
      return 1

    play_thread = threading.Thread(target=self._playback_loop, daemon=True)
    play_thread.start()
    self.emit({
      "type": "ready",
      "backend": "pipewire",
      "aec": has_webrtc_aec(),
      "headphones": self.headphones,
    })

    try:
      for raw in sys.stdin:
        line = raw.strip()
        if not line:
          continue
        try:
          cmd = json.loads(line)
        except json.JSONDecodeError:
          self.emit({"type": "error", "message": "Invalid JSON command"})
          continue
        ctype = cmd.get("type")
        if ctype == "capture":
          self.set_capture(bool(cmd.get("enabled")))
        elif ctype == "configure":
          new_rate = int(cmd.get("captureRate") or self.capture_rate)
          new_duplex = "full" if cmd.get("duplex") == "full" else ("half" if cmd.get("duplex") == "half" else self.duplex)
          rate_changed = new_rate != self.capture_rate
          self.capture_rate = new_rate
          self.duplex = new_duplex
          if rate_changed and self.capture_enabled:
            self.set_capture(False)
            self.set_capture(True)
        elif ctype == "play":
          audio_b64 = cmd.get("audio") or ""
          if audio_b64:
            self._play_queue.put(("chunk", (base64.b64decode(audio_b64), str(cmd.get("responseId") or ""))))
        elif ctype == "done":
          self._play_queue.put(("done", str(cmd.get("responseId") or "")))
        elif ctype == "clear":
          self.clear_playback()
        elif ctype == "close":
          break
    finally:
      self.running = False
      self.set_capture(False)
      self.clear_playback()
      self._play_queue.put(("close", None))
      play_thread.join(timeout=0.8)
      self.aec.stop()
      self.ducker.stop()
    return 0


def main(argv: list[str] | None = None) -> int:
  parser = argparse.ArgumentParser()
  parser.add_argument("--capture-rate", type=int, default=16000)
  parser.add_argument("--playback-rate", type=int, default=PLAYBACK_SAMPLE_RATE)
  parser.add_argument("--mode", choices=["half", "full"], default="full")
  args = parser.parse_args(argv)
  worker = PipeWireWorker(args.capture_rate, args.playback_rate, args.mode)
  signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
  return worker.run()


if __name__ == "__main__":
  raise SystemExit(main())
