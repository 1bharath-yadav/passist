import importlib.util
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import threading
import time
import unittest
from unittest import mock

MODULE_PATH = Path(__file__).with_name("pipewire-audio.py")
SPEC = importlib.util.spec_from_file_location("pipewire_audio", MODULE_PATH)
assert SPEC and SPEC.loader
pw = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pw)


def make_pcm(amplitude: int, samples: int = 512) -> bytes:
  return struct.pack(f"<{samples}h", *([amplitude] * samples))


class PipeWireAudioTests(unittest.TestCase):
  def test_pcm_rms_and_preamp_and_normalize(self) -> None:
    quiet = make_pcm(600, 512)
    rms_before = pw.pcm_rms(quiet)
    boosted = pw.soft_preamp_pcm(quiet, gain=4.0)
    self.assertGreater(pw.pcm_rms(boosted), rms_before * 3.0)

    loud = make_pcm(32000, 512)
    saturated = pw.soft_preamp_pcm(loud, gain=4.0)
    self.assertLessEqual(max(abs(s) for s in struct.unpack("<512h", saturated)), 32767)

    normalized = pw.normalize_utterance_pcm(quiet, target_rms=0.08, max_peak=0.85, max_gain=6.0)
    self.assertGreater(pw.pcm_rms(normalized), rms_before * 2.0)

  def test_resolve_hardware_sink_follows_filter_chain(self) -> None:
    links = "\n".join([
      "omarchy_speaker_tuning_output:output_FL",
      "  |-> alsa_output.pci-0000_00_1f.3.analog-stereo:playback_FL",
      "omarchy_speaker_tuning_output:output_FR",
      "  |-> alsa_output.pci-0000_00_1f.3.analog-stereo:playback_FR",
    ])
    resolved = pw.resolve_hardware_sink("omarchy_speaker_tuning", pw_links=links)
    self.assertEqual(resolved, "alsa_output.pci-0000_00_1f.3.analog-stereo")

  def test_is_headphone_output_distinguishes_speaker_and_headset(self) -> None:
    def fake_bt_headset(cmd):
      if cmd == ["pactl", "get-default-sink"]:
        return subprocess.CompletedProcess(cmd, 0, stdout="bluez_output.AA_BB.1\n", stderr="")
      return subprocess.CompletedProcess(
        cmd,
        0,
        stdout='Sink #42\n\tName: bluez_output.AA_BB.1\n\tdevice.icon_name = "audio-headphones"\n',
        stderr="",
      )

    self.assertTrue(pw.is_headphone_output(runner=fake_bt_headset))
    self.assertFalse(
      pw.is_headphone_output(
        runner=lambda cmd: subprocess.CompletedProcess(cmd, 0, stdout="alsa_output.analog-stereo\n", stderr="")
      )
    )

  def test_parse_sink_inputs_and_ducker_excludes_passist_and_restores(self) -> None:
    sample = "\n".join([
      "Sink Input #10",
      "\tVolume: front-left: 45875 / 70% / -9.0 dB, front-right: 45875 / 70% / -9.0 dB",
      '\tapplication.name = "Spotify"',
      "Sink Input #11",
      "\tVolume: front-left: 65536 / 100% / 0.0 dB",
      '\tapplication.name = "Passist"',
      "Sink Input #12",
      "\tVolume: front-left: 65536 / 100% / 0.0 dB",
      '\tnode.name = "omarchy_speaker_tuning"',
    ])
    calls = []

    def runner(cmd):
      calls.append(cmd)
      if cmd == ["pactl", "list", "sink-inputs"]:
        return subprocess.CompletedProcess(cmd, 0, stdout=sample, stderr="")
      return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    with tempfile.TemporaryDirectory() as td:
      ducker = pw.AudioDucker(state_dir=Path(td), duck_pct=15, runner=runner, watch_new=False)
      count = ducker.start()
      self.assertEqual(count, 1)
      self.assertIn(["pactl", "set-sink-input-volume", "10", "15%"], calls)
      self.assertFalse(any("11" in c for c in calls if c[1] == "set-sink-input-volume"))
      ducker.stop()
      self.assertIn(["pactl", "set-sink-input-volume", "10", "70%", "70%"], calls)

  def test_barge_in_detector_thresholds(self) -> None:
    speaker = pw.BargeInDetector(headphones=False)
    quiet_noise = make_pcm(60, 512)
    for _ in range(10):
      self.assertFalse(speaker.observe(quiet_noise, playing=True))
    speech = make_pcm(3000, 512)
    triggers = [speaker.observe(speech, playing=True) for _ in range(pw.SPEAKER_BARGE_IN_FRAMES)]
    self.assertEqual(triggers, [False] * (pw.SPEAKER_BARGE_IN_FRAMES - 1) + [True])

  def test_pipewire_worker_reads_aec_and_duck_env_flags(self) -> None:
    with mock.patch.dict(os.environ, {"PASSIST_AEC_ENABLE": "0", "PASSIST_DUCK_MEDIA": "false"}):
      worker = pw.PipeWireWorker(16000, 24000, "full")
      self.assertFalse(worker.aec.enabled)
      self.assertFalse(worker.ducker.enabled)
    with mock.patch.dict(os.environ, {}, clear=False):
      os.environ.pop("PASSIST_AEC_ENABLE", None)
      os.environ.pop("PASSIST_DUCK_MEDIA", None)
      worker = pw.PipeWireWorker(16000, 24000, "full")
      self.assertTrue(worker.aec.enabled)
      self.assertTrue(worker.ducker.enabled)

  def test_close_play_proc_kills_draining_proc_on_clear(self) -> None:
    worker = pw.PipeWireWorker(16000, 24000, "full")
    entered_wait = threading.Event()
    release_wait = threading.Event()
    killed = threading.Event()

    class FakeProc:
      def __init__(self) -> None:
        self.stdin = mock.Mock()
        self._done = False

      def poll(self):
        return 0 if self._done else None

      def wait(self, timeout=None):
        entered_wait.set()
        release_wait.wait(timeout=1.0)
        return 0

      def kill(self) -> None:
        self._done = True
        killed.set()
        release_wait.set()

    worker._play_proc = FakeProc()
    drain_thread = threading.Thread(target=worker._close_play_proc, kwargs={"wait_drain": True})
    drain_thread.start()
    self.assertTrue(entered_wait.wait(timeout=1.0))

    worker._close_play_proc(wait_drain=False)
    drain_thread.join(timeout=1.0)
    self.assertTrue(killed.is_set())
    self.assertIsNone(worker._draining_proc)

  def test_ducker_sync_locked_keeps_media_ducked_while_playing(self) -> None:
    worker = pw.PipeWireWorker(16000, 24000, "full")
    worker.ducker = mock.Mock()
    worker.capture_enabled = True
    worker.playing = True
    with worker._ducker_lock:
      worker.capture_enabled = False
      worker._sync_ducker_locked()
    worker.ducker.start.assert_called_once()
    worker.ducker.stop.assert_not_called()

    with worker._ducker_lock:
      worker.playing = False
      worker._sync_ducker_locked()
    worker.ducker.stop.assert_called_once()


if __name__ == "__main__":
  unittest.main()
