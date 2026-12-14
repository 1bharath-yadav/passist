"""PipeWire WebRTC echo canceller and background media ducker."""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
import time
from typing import Callable

from pipewire_dsp import has_webrtc_aec, resolve_hardware_sink

AEC_SOURCE_NAME = "passist_voice_aec_source"

_SINK_INPUT_HDR_RE = re.compile(r"^Sink Input #(\d+)\s*$")
_SINK_INPUT_VOL_RE = re.compile(r"(\d+)%")
_SINK_INPUT_PROP_RE = re.compile(r'^\s*([a-zA-Z0-9_.-]+)\s*=\s*"([^"]*)"\s*$')
_PACTL_NEW_SI_RE = re.compile(r"Event 'new' on sink-input #(\d+)")


class PipeWireAEC:
  """Session-scoped PipeWire WebRTC echo canceller in post-DSP monitor mode."""

  def __init__(self, enabled: bool = True, state_dir: Path | None = None) -> None:
    self.enabled = enabled
    self.state_dir = state_dir
    self._proc: subprocess.Popen[bytes] | None = None
    self._conf_file: Path | None = None
    self.active = False

  @property
  def capture_target(self) -> str | None:
    return AEC_SOURCE_NAME if self.active else None

  def _wait_for_source(self, timeout: float = 1.5) -> bool:
    if not shutil.which("pactl"):
      return True
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
      check = subprocess.run(["pactl", "list", "short", "sources"], capture_output=True, text=True, check=False)
      if AEC_SOURCE_NAME in check.stdout:
        return True
      if self._proc is not None and self._proc.poll() is not None:
        return False
      time.sleep(0.05)
    return False

  def start(self) -> bool:
    if self.active:
      return True
    if not self.enabled or not shutil.which("pipewire") or not shutil.which("pactl") or not has_webrtc_aec():
      return False
    hw_sink = resolve_hardware_sink()
    if not hw_sink:
      return False
    safe_sink = hw_sink.replace("\\", "\\\\").replace('"', '\\"')
    runtime_dir = os.environ.get("XDG_RUNTIME_DIR") or f"/tmp/passist-{os.getuid()}"
    conf_dir = self.state_dir or (Path(runtime_dir) / "passist")
    conf_dir.mkdir(parents=True, exist_ok=True)
    conf_path = conf_dir / "aec.conf"
    conf_path.write_text(
      f"""context.properties = {{ log.level = 0 }}
context.spa-libs = {{
  audio.convert.* = audioconvert/libspa-audioconvert
  support.*       = support/libspa-support
}}
context.modules = [
  {{ name = libpipewire-module-rt flags = [ ifexists nofail ] }}
  {{ name = libpipewire-module-protocol-native }}
  {{ name = libpipewire-module-client-node }}
  {{ name = libpipewire-module-adapter }}
  {{ name = libpipewire-module-echo-cancel
    args = {{
      library.name = aec/libspa-aec-webrtc
      monitor.mode = true
      audio.rate = 48000
      audio.channels = 1
      audio.position = [ MONO ]
      aec.args = {{
        webrtc.gain_control = false
        webrtc.high_pass_filter = true
        webrtc.noise_suppression = false
        webrtc.voice_detection = false
      }}
      capture.props = {{ node.name = "passist_voice_aec_capture" }}
      source.props = {{
        node.name = "{AEC_SOURCE_NAME}"
        node.description = "Passist Voice AEC Mic"
        media.class = Audio/Source
      }}
      sink.props = {{
        node.name = "passist_voice_aec_monitor"
        target.object = "{safe_sink}"
        stream.capture.sink = true
      }}
    }}
  }}
]
""",
      encoding="utf-8",
    )
    self._conf_file = conf_path
    self._proc = subprocess.Popen(
      ["pipewire", "-c", str(conf_path)],
      stdin=subprocess.DEVNULL,
      stdout=subprocess.DEVNULL,
      stderr=subprocess.DEVNULL,
    )
    if self._wait_for_source(timeout=1.5):
      self.active = True
      return True
    self.stop()
    return False

  def stop(self) -> None:
    proc = self._proc
    self._proc = None
    if proc is not None and proc.poll() is None:
      proc.terminate()
      try:
        proc.wait(timeout=0.5)
      except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=0.5)
    if self._conf_file and self._conf_file.exists():
      try:
        self._conf_file.unlink()
      except OSError:
        pass
    self._conf_file = None
    self.active = False


def parse_sink_inputs(text: str) -> list[dict]:
  """Parse `pactl list sink-inputs` text into stream descriptors."""
  streams: list[dict] = []
  cur: dict | None = None
  for raw in text.splitlines():
    m = _SINK_INPUT_HDR_RE.match(raw)
    if m:
      if cur is not None:
        streams.append(cur)
      cur = {"id": m.group(1), "volume_pct": None, "volumes": [], "props": {}}
      continue
    if cur is None:
      continue
    stripped = raw.strip()
    if stripped.startswith("Volume:") and cur["volume_pct"] is None:
      vols = [int(x) for x in _SINK_INPUT_VOL_RE.findall(stripped)]
      if vols:
        cur["volumes"] = vols
        cur["volume_pct"] = max(vols)
    else:
      pm = _SINK_INPUT_PROP_RE.match(raw)
      if pm:
        cur["props"][pm.group(1)] = pm.group(2)
  if cur is not None:
    streams.append(cur)
  return streams


def _is_duckable_stream(stream: dict) -> bool:
  props = stream.get("props") or {}
  app = str(props.get("application.name") or "").strip()
  node = str(props.get("node.name") or "").strip().lower()
  media = str(props.get("media.name") or "").strip().lower()
  if not app:
    return False
  low_app = app.lower()
  if any(tok in low_app for tok in ("passist", "omarchy voice", "pw-play", "paplay")):
    return False
  if node.startswith(("omarchy_speaker_tuning", "passist_", "omarchy_voice_")):
    return False
  if media == "laptop speakers":
    return False
  return True


class AudioDucker:
  """Ducks background media streams while voice is active and restores cleanly."""

  def __init__(
    self,
    state_dir: Path | None = None,
    duck_pct: int = 12,
    enabled: bool = True,
    runner: Callable[[list[str]], subprocess.CompletedProcess[str]] | None = None,
    watch_new: bool = True,
  ) -> None:
    self.state_dir = state_dir
    self.duck_pct = max(5, min(50, int(duck_pct)))
    self.enabled = enabled
    self._run = runner or (
      lambda cmd: subprocess.run(cmd, capture_output=True, text=True, timeout=3.0, check=False)
    )
    self._watch_new = watch_new
    self._state_lock = threading.Lock()
    self._lock = threading.Lock()
    self._saved: dict[str, list[int]] = {}
    self._active = False
    self._sub_proc: subprocess.Popen[str] | None = None
    self._sub_thread: threading.Thread | None = None
    self._stop_ev = threading.Event()

  def _state_file(self) -> Path | None:
    return (self.state_dir / "ducked.json") if self.state_dir else None

  def _persist(self) -> None:
    sf = self._state_file()
    if sf is None:
      return
    try:
      sf.parent.mkdir(parents=True, exist_ok=True)
      if self._saved:
        sf.write_text(json.dumps(self._saved) + "\n", encoding="utf-8")
        os.chmod(sf, 0o600)
      elif sf.exists():
        sf.unlink()
    except OSError:
      pass

  def _restore_entry(self, sid: str, saved_vol) -> None:
    if not str(sid).isdigit():
      return
    if isinstance(saved_vol, int) and 0 <= saved_vol <= 150:
      args = [f"{saved_vol}%"]
    elif isinstance(saved_vol, list) and saved_vol and all(isinstance(v, int) and 0 <= v <= 150 for v in saved_vol):
      args = [f"{v}%" for v in saved_vol]
    else:
      return
    self._run(["pactl", "set-sink-input-volume", str(sid), *args])

  def restore_stale(self) -> None:
    sf = self._state_file()
    if sf is None or not sf.is_file():
      return
    try:
      data = json.loads(sf.read_text(encoding="utf-8"))
      if isinstance(data, dict):
        for sid, pct in data.items():
          self._restore_entry(str(sid), pct)
    except Exception:
      pass
    try:
      sf.unlink(missing_ok=True)
    except OSError:
      pass

  def duck_all(self) -> int:
    if not self.enabled or self._stop_ev.is_set():
      return 0
    proc = self._run(["pactl", "list", "sink-inputs"])
    if proc.returncode != 0:
      return 0
    ducked = 0
    with self._lock:
      if self._stop_ev.is_set():
        return 0
      for stream in parse_sink_inputs(proc.stdout):
        sid = str(stream.get("id") or "")
        vol = stream.get("volume_pct")
        vols = stream.get("volumes") or ([vol] if vol is not None else [])
        if not sid or vol is None or not vols or not _is_duckable_stream(stream):
          continue
        if sid in self._saved or vol <= self.duck_pct:
          continue
        res = self._run(["pactl", "set-sink-input-volume", sid, f"{self.duck_pct}%"])
        if res.returncode == 0:
          self._saved[sid] = list(vols)
          ducked += 1
      if ducked:
        self._persist()
    return ducked

  def _watch_loop(self) -> None:
    try:
      proc = subprocess.Popen(
        ["pactl", "subscribe"],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        bufsize=1,
      )
      self._sub_proc = proc
      assert proc.stdout is not None
      for line in proc.stdout:
        if self._stop_ev.is_set():
          break
        if _PACTL_NEW_SI_RE.search(line):
          self.duck_all()
    except OSError:
      pass

  def start(self) -> int:
    with self._state_lock:
      if self._active:
        return 0
      self._active = True
      self._stop_ev.clear()
      self.restore_stale()
      count = self.duck_all()
      if self.enabled and self._watch_new and shutil.which("pactl"):
        t = threading.Thread(target=self._watch_loop, daemon=True)
        self._sub_thread = t
        t.start()
      return count

  def stop(self) -> None:
    with self._state_lock:
      self._stop_ev.set()
      self._active = False
      proc = self._sub_proc
      self._sub_proc = None
      if proc is not None and proc.poll() is None:
        try:
          proc.terminate()
          proc.wait(timeout=0.3)
        except Exception:
          try:
            proc.kill()
          except Exception:
            pass
      sub_t = self._sub_thread
      self._sub_thread = None
      if sub_t is not None and sub_t.is_alive():
        sub_t.join(timeout=0.5)
      with self._lock:
        saved = dict(self._saved)
        self._saved.clear()
      for sid, orig_vols in saved.items():
        try:
          self._restore_entry(sid, orig_vols)
        except Exception:
          pass
      sf = self._state_file()
      if sf is not None:
        try:
          sf.unlink(missing_ok=True)
        except OSError:
          pass
