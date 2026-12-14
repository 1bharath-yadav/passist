"""DSP utilities, device topology probes, and barge-in detector for PipeWire audio."""

from __future__ import annotations

import math
from pathlib import Path
import shutil
import struct
import subprocess
from typing import Callable

BARGE_IN_FRAMES = 4
BARGE_IN_RMS = 0.008
SPEAKER_BARGE_IN_FRAMES = 5
SPEAKER_BARGE_IN_RMS = 0.015
PREAMP_GAIN = 4.0


def pcm_rms(pcm_bytes: bytes) -> float:
  """Return normalized RMS amplitude in [0.0, 1.0] for mono s16le PCM."""
  n = len(pcm_bytes) // 2
  if n == 0:
    return 0.0
  samples = struct.unpack(f"<{n}h", pcm_bytes[: n * 2])
  mean_sq = sum(s * s for s in samples) / n
  return (mean_sq ** 0.5) / 32768.0


def soft_preamp_pcm(pcm_bytes: bytes, gain: float = PREAMP_GAIN) -> bytes:
  """Apply soft-limited tanh gain for VAD / barge-in detection on quiet mics."""
  if gain <= 1.0 or len(pcm_bytes) < 2:
    return pcm_bytes
  n = len(pcm_bytes) // 2
  samples = struct.unpack(f"<{n}h", pcm_bytes[: n * 2])
  scale = gain / 32768.0
  out = [int(math.tanh(s * scale) * 32767.0) for s in samples]
  return struct.pack(f"<{n}h", *out)


def normalize_utterance_pcm(
  pcm_bytes: bytes,
  target_rms: float = 0.08,
  max_peak: float = 0.85,
  max_gain: float = 6.0,
) -> bytes:
  """Linearly normalize PCM without nonlinear distortion or clipping."""
  n = len(pcm_bytes) // 2
  if n == 0:
    return pcm_bytes
  samples = struct.unpack(f"<{n}h", pcm_bytes[: n * 2])
  peak = max(abs(s) for s in samples) / 32768.0
  if peak < 1e-4:
    return pcm_bytes
  rms = (sum(s * s for s in samples) / n) ** 0.5 / 32768.0
  if rms < 1e-4:
    return pcm_bytes
  gain = min(target_rms / rms, max_peak / peak, max_gain)
  if gain <= 1.05:
    return pcm_bytes
  out = [max(-32768, min(32767, int(round(s * gain)))) for s in samples]
  return struct.pack(f"<{n}h", *out)


def has_webrtc_aec() -> bool:
  return Path("/usr/lib/pipewire-0.3/libpipewire-module-echo-cancel.so").exists() and (
    Path("/usr/lib/spa-0.2/aec/libspa-aec-webrtc.so").exists()
  )


def is_headphone_output(runner: Callable[[list[str]], subprocess.CompletedProcess[str]] | None = None) -> bool:
  """Return True when the default sink is headphones/headset/earbuds."""
  run = runner or (lambda cmd: subprocess.run(cmd, capture_output=True, text=True, check=False))
  if runner is None and not shutil.which("pactl"):
    return False
  proc = run(["pactl", "get-default-sink"])
  if proc.returncode != 0:
    return False
  sink = proc.stdout.strip().lower()
  if not sink:
    return False
  tokens = ("headphone", "headset", "earbud", "airpod", "handsfree")
  if any(tok in sink for tok in tokens):
    return True
  if "bluez" in sink:
    info = run(["pactl", "list", "sinks"])
    if info.returncode == 0:
      for block in info.stdout.split("Sink #"):
        if sink in block.lower():
          low = block.lower()
          return any(tok in low for tok in tokens)
  return False


def resolve_hardware_sink(default_sink: str | None = None, pw_links: str | None = None) -> str | None:
  """Resolve downstream physical speaker sink behind virtual DSP filter chains."""
  sink = default_sink
  if sink is None:
    if not shutil.which("pactl"):
      return None
    proc = subprocess.run(["pactl", "get-default-sink"], capture_output=True, text=True, check=False)
    if proc.returncode != 0:
      return None
    sink = proc.stdout.strip()
  if not sink:
    return None

  links_text = pw_links
  if links_text is None and shutil.which("pw-link"):
    proc = subprocess.run(["pw-link", "-l"], capture_output=True, text=True, check=False)
    links_text = proc.stdout if proc.returncode == 0 else ""

  if links_text:
    output_prefix = f"{sink}_output:"
    in_filter_out = False
    for line in links_text.splitlines():
      if not line.startswith(" "):
        in_filter_out = line.strip().startswith(output_prefix)
      elif in_filter_out and "|->" in line:
        target = line.split("|->", 1)[1].strip()
        node = target.split(":", 1)[0].strip()
        if node and node != sink:
          return node
  return sink


class BargeInDetector:
  """Detects sustained user speech onset during active assistant playback."""

  def __init__(self, headphones: bool = False) -> None:
    self.headphones = headphones
    self._streak = 0

  def reset(self) -> None:
    self._streak = 0

  def observe(self, pcm_bytes: bytes, playing: bool) -> bool:
    if not playing or len(pcm_bytes) < 2:
      self._streak = 0
      return False
    threshold = BARGE_IN_RMS if self.headphones else SPEAKER_BARGE_IN_RMS
    needed = BARGE_IN_FRAMES if self.headphones else SPEAKER_BARGE_IN_FRAMES
    boosted = soft_preamp_pcm(pcm_bytes, gain=PREAMP_GAIN)
    if pcm_rms(boosted) >= threshold:
      self._streak += 1
      if self._streak >= needed:
        self._streak = 0
        return True
    else:
      self._streak = 0
    return False
