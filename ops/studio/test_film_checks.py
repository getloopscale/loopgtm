"""Behaviour tests for film_checks.py. Run: python3 ops/studio/test_film_checks.py

The media tests render short synthetic clips with ffmpeg; the numbers tests build a throwaway git
repository. Both skip when their tool is missing.
"""

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import film_checks  # noqa: E402

HAS_FFMPEG = shutil.which("ffmpeg") is not None and shutil.which("ffprobe") is not None
HAS_GIT = shutil.which("git") is not None


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *args], check=True)


class NumbersOnScreen(unittest.TestCase):
    def test_keeps_tokens_with_digits_and_their_signs(self):
        self.assertEqual(
            film_checks.numbers_in("Refunded $49.00 to the card ending 4242. Commit f27a9b3"),
            ["$49.00", "4242", "f27a9b3"],
        )

    def test_ignores_words_without_digits(self):
        self.assertEqual(film_checks.numbers_in("See what your agent did"), [])


class OnScreenFile(unittest.TestCase):
    def test_rejects_a_missing_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(ValueError, "did not write its on-screen text"):
                film_checks.read_onscreen(Path(tmp) / "onscreen.json")

    def test_rejects_items_without_a_time(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "onscreen.json"
            path.write_text(json.dumps([{"text": "Refunded"}]))
            with self.assertRaisesRegex(ValueError, "must be a list"):
                film_checks.read_onscreen(path)


@unittest.skipUnless(HAS_GIT, "git is missing")
class NumbersInTheRepository(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = Path(self.tmp.name)
        git = lambda *a: subprocess.run(["git", "-C", str(self.repo), *a], check=True, capture_output=True)
        git("init", "-q")
        (self.repo / "page.md").write_text("Refunded $49.00 for order 1042.\n")
        git("add", "page.md")
        git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "page")
        self.commit = subprocess.run(
            ["git", "-C", str(self.repo), "rev-parse", "HEAD"], check=True, capture_output=True, text=True
        ).stdout.strip()

    def tearDown(self):
        self.tmp.cleanup()

    def test_passes_when_every_number_is_written_in_the_repository(self):
        result = film_checks.check_numbers([{"at": 3, "text": "Refunded $49.00"}], self.repo, self.commit)
        self.assertEqual(result["status"], "pass")

    def test_passes_a_number_shown_on_an_approved_screen(self):
        result = film_checks.check_numbers(
            [{"at": 20, "text": "Gauge 06:01"}], self.repo, self.commit, shown="Gauge 06:01 Signups 13 27"
        )
        self.assertEqual(result["status"], "pass")

    def test_fails_on_a_number_neither_the_repository_nor_a_screen_holds(self):
        result = film_checks.check_numbers(
            [{"at": 4, "text": "Up 18%"}], self.repo, self.commit, shown="Gauge 06:01"
        )
        self.assertEqual(result["status"], "fail")

    def test_fails_on_a_number_only_a_file_written_after_the_commit_holds(self):
        (self.repo / "film.json").write_text("Saved 999 hours")
        result = film_checks.check_numbers([{"at": 7.5, "text": "Saved 999 hours"}], self.repo, self.commit)
        self.assertEqual(result["status"], "fail")
        self.assertIn("999 (at 7.5 s)", result["detail"])


@unittest.skipUnless(HAS_FFMPEG, "ffmpeg is missing")
class Loudness(unittest.TestCase):
    def tone(self, path, filters):
        ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-af", filters, "-c:a", "aac", str(path))

    def test_passes_a_mix_mastered_to_minus_14(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "loud.m4a"
            self.tone(path, "loudnorm=I=-14:TP=-1.5:LRA=7")
            self.assertEqual(film_checks.check_loudness(path)["status"], "pass")

    def test_fails_a_quiet_mix(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "quiet.m4a"
            self.tone(path, "volume=-30dB")
            self.assertEqual(film_checks.check_loudness(path)["status"], "fail")


@unittest.skipUnless(HAS_FFMPEG, "ffmpeg is missing")
class EndHold(unittest.TestCase):
    def test_passes_when_the_last_seconds_are_still(self):
        with tempfile.TemporaryDirectory() as tmp:
            moving = Path(tmp) / "moving.mp4"
            still = Path(tmp) / "still.mp4"
            out = Path(tmp) / "film.mp4"
            ffmpeg("-f", "lavfi", "-i", "testsrc2=s=270x480:r=30:d=3", "-pix_fmt", "yuv420p", str(moving))
            ffmpeg("-f", "lavfi", "-i", "color=c=0x111415:s=270x480:r=30:d=3", "-pix_fmt", "yuv420p", str(still))
            ffmpeg("-i", str(moving), "-i", str(still), "-filter_complex", "[0:v][1:v]concat=n=2:v=1[v]", "-map", "[v]", str(out))
            self.assertEqual(film_checks.check_end_hold(out)["status"], "pass")

    def test_fails_when_the_picture_moves_to_the_end(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "film.mp4"
            ffmpeg("-f", "lavfi", "-i", "testsrc2=s=270x480:r=30:d=6", "-pix_fmt", "yuv420p", str(out))
            self.assertEqual(film_checks.check_end_hold(out)["status"], "fail")


if __name__ == "__main__":
    unittest.main()
