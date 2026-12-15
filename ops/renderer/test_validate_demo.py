"""Behaviour tests for validate_demo.py. Run: python3 product-demo-video/tests/test_validate_demo.py

Each test renders a short synthetic video with ffmpeg and checks the verdict of one check.
Tests that need tesseract are skipped when it is missing.
"""

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "validate_demo.py"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
HAS_FFMPEG = shutil.which("ffmpeg") is not None and shutil.which("ffprobe") is not None
HAS_TESSERACT = shutil.which("tesseract") is not None


def make_video(path, filters, size="1080x1350", seconds=20, pix_fmt="yuv420p", source=None):
    src = source or f"color=c=0x20242c:s={size}:r=30:d={seconds}"
    cmd = ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", src]
    if filters:
        cmd += ["-vf", filters]
    cmd += ["-c:v", "libx264", "-pix_fmt", pix_fmt, "-t", str(seconds), str(path)]
    subprocess.run(cmd, check=True)


def run(video, channel, *extra):
    proc = subprocess.run(
        [sys.executable, str(SCRIPT), str(video), "--channel", channel, "--json", *extra],
        capture_output=True, text=True,
    )
    report = json.loads(proc.stdout) if proc.stdout.strip() else {}
    return proc.returncode, {c["check"]: c for c in report.get("checks", [])}


def words(text, size):
    return f"drawtext=fontfile={FONT}:text='{text}':fontsize={size}:fontcolor=white:x=60:y=(h-text_h)/2"


@unittest.skipUnless(HAS_FFMPEG, "ffmpeg is not installed")
class ValidateDemoTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_clean_feed_video_passes_format_checks(self):
        video = self.tmp / "ok.mp4"
        make_video(video, None)
        rc, checks = run(video, "feed", "--skip-ocr")
        self.assertEqual(checks["codec"]["status"], "pass")
        self.assertEqual(checks["aspect"]["status"], "pass")
        self.assertEqual(checks["duration"]["status"], "pass")
        self.assertEqual(checks["flash"]["status"], "pass")
        self.assertEqual(rc, 0)

    def test_launch_film_may_run_past_a_minute_but_not_past_90_seconds(self):
        for seconds, status in ((70, "pass"), (95, "fail")):
            video = self.tmp / f"launch-{seconds}.mp4"
            make_video(video, None, seconds=seconds)
            _, checks = run(video, "launch", "--skip-ocr")
            self.assertEqual(checks["duration"]["status"], status)

    def test_yuv444_h264_fails_codec(self):
        video = self.tmp / "yuv444.mp4"
        make_video(video, None, pix_fmt="yuv444p")
        rc, checks = run(video, "feed", "--skip-ocr")
        self.assertEqual(checks["codec"]["status"], "fail")
        self.assertEqual(rc, 1)

    def test_landscape_video_fails_feed_aspect(self):
        video = self.tmp / "wide.mp4"
        make_video(video, None, size="1920x1080")
        rc, checks = run(video, "feed", "--skip-ocr")
        self.assertEqual(checks["aspect"]["status"], "fail")
        self.assertEqual(rc, 1)

    def test_too_long_hero_fails_duration(self):
        video = self.tmp / "long.mp4"
        make_video(video, None, size="1920x1080", seconds=45)
        rc, checks = run(video, "hero", "--skip-ocr")
        self.assertEqual(checks["duration"]["status"], "fail")

    def test_forty_second_youtube_launch_passes_duration(self):
        # Anthropic's launch videos on YouTube run 20 to 120 s, most under 60 s.
        video = self.tmp / "launch.mp4"
        make_video(video, None, size="1920x1080", seconds=40)
        rc, checks = run(video, "youtube", "--skip-ocr")
        self.assertEqual(checks["duration"]["status"], "pass")

    def test_five_full_frame_flashes_per_second_fail(self):
        video = self.tmp / "flash.mp4"
        # 30 fps, white for 3 frames then black for 3: 5 flashes per second.
        make_video(video, None, source="nullsrc=s=1080x1350:r=30:d=4,geq=lum='if(lt(mod(N\\,6)\\,3)\\,235\\,16)':cb=128:cr=128", seconds=4)
        rc, checks = run(video, "feed", "--skip-ocr")
        self.assertEqual(checks["flash"]["status"], "fail")
        self.assertEqual(rc, 1)

    def test_two_flashes_per_second_pass(self):
        video = self.tmp / "slow_flash.mp4"
        make_video(video, None, source="nullsrc=s=1080x1350:r=30:d=4,geq=lum='if(lt(mod(N\\,15)\\,7)\\,235\\,16)':cb=128:cr=128", seconds=4)
        rc, checks = run(video, "feed", "--skip-ocr")
        self.assertEqual(checks["flash"]["status"], "pass")

    def test_small_flashing_dot_passes(self):
        video = self.tmp / "dot.mp4"
        # A 60 px square blinking 5 times per second covers far less than the WCAG area.
        make_video(video, "drawbox=x=500:y=600:w=60:h=60:color=white:t=fill:enable='lt(mod(n\\,6)\\,3)'", seconds=4)
        rc, checks = run(video, "feed", "--skip-ocr")
        self.assertEqual(checks["flash"]["status"], "pass")

    def test_black_hold_fails(self):
        video = self.tmp / "black.mp4"
        make_video(video, "drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='between(t,8,10)'", size="1920x1080", seconds=20)
        rc, checks = run(video, "hero", "--skip-ocr")
        self.assertEqual(checks["black_frames"]["status"], "fail")

    def test_file_over_budget_fails(self):
        video = self.tmp / "big.mp4"
        make_video(video, None, size="1920x1080", seconds=10, source="testsrc2=s=1920x1080:r=30:d=10")
        rc, checks = run(video, "hero", "--skip-ocr", "--max-mb", "0.05")
        self.assertEqual(checks["file_size"]["status"], "fail")

    @unittest.skipUnless(HAS_TESSERACT, "tesseract is not installed")
    def test_tiny_ui_text_on_phone_fails_legibility(self):
        video = self.tmp / "tiny.mp4"
        make_video(video, words("Paid revenue 26580 Outstanding 11950 Overdue 4100", 18), seconds=6)
        rc, checks = run(video, "feed")
        self.assertEqual(checks["legibility"]["status"], "fail")

    @unittest.skipUnless(HAS_TESSERACT, "tesseract is not installed")
    def test_large_ui_text_on_phone_passes_legibility(self):
        video = self.tmp / "large.mp4"
        make_video(video, words("Paid revenue 26580", 64), seconds=6)
        rc, checks = run(video, "feed")
        self.assertEqual(checks["legibility"]["status"], "pass")

    @unittest.skipUnless(HAS_TESSERACT, "tesseract is not installed")
    def test_caption_in_bottom_band_of_vertical_warns(self):
        video = self.tmp / "band.mp4"
        make_video(video, f"drawtext=fontfile={FONT}:text='Create an invoice':fontsize=64:fontcolor=white:x=80:y=h-200", size="1080x1920", seconds=20)
        rc, checks = run(video, "feed")
        self.assertEqual(checks["safe_zone"]["status"], "warn")

    @unittest.skipUnless(HAS_TESSERACT, "tesseract is not installed")
    def test_caption_in_bottom_band_of_four_by_five_is_not_flagged(self):
        video = self.tmp / "band45.mp4"
        make_video(video, f"drawtext=fontfile={FONT}:text='Create an invoice':fontsize=64:fontcolor=white:x=80:y=h-200", size="1080x1350", seconds=20)
        rc, checks = run(video, "feed")
        self.assertEqual(checks["safe_zone"]["status"], "skip")

    def scrolling_page(self, name, y_expr, seconds=4, still_parts=""):
        # A tall page of 32 px blocks of random grey, seen through a 1080x1920 window whose top
        # follows y_expr (pixels, t in seconds). The blocks give every row its own texture.
        video = self.tmp / name
        source = ("nullsrc=s=34x200:r=30:d=1,geq=lum='random(1)*255':cb=128:cr=128,"
                  "scale=1080:6400:flags=neighbor,loop=loop=-1:size=1,"
                  f"crop=1080:1920:0:'{y_expr}',trim=duration={seconds},setpts=PTS-STARTPTS{still_parts}")
        make_video(video, None, seconds=seconds, source=source)
        return video

    def test_pan_faster_than_the_peak_limit_fails(self):
        # 7200 px/s is 240 px per frame at 30 fps, well over 100 px per frame at 1920.
        video = self.scrolling_page("fast_pan.mp4", "min(t*7200\\,4400)")
        rc, checks = run(video, "feed", "--skip-ocr")
        self.assertEqual(checks["pan_speed"]["status"], "fail")
        self.assertEqual(rc, 1)

    def test_fast_pan_inside_a_card_with_a_still_caption_and_margin_fails(self):
        # The layout of a short: a caption band above and a margin beside the moving page.
        still = (",drawbox=x=0:y=0:w=iw:h=520:color=0xf2f0ec:t=fill"
                 ",drawbox=x=0:y=0:w=380:h=ih:color=0xf2f0ec:t=fill")
        video = self.scrolling_page("card_pan.mp4", "min(t*7200\\,4400)", still_parts=still)
        rc, checks = run(video, "feed", "--skip-ocr")
        self.assertEqual(checks["pan_speed"]["status"], "fail")

    def test_pan_under_the_peak_limit_passes(self):
        # 1500 px/s is 50 px per frame.
        video = self.scrolling_page("slow_pan.mp4", "min(t*1500\\,4400)")
        rc, checks = run(video, "feed", "--skip-ocr")
        self.assertEqual(checks["pan_speed"]["status"], "pass")

    def test_hard_cut_between_distant_parts_of_a_page_is_not_a_pan(self):
        video = self.scrolling_page("cut.mp4", "if(lt(t\\,2)\\,0\\,4000)")
        rc, checks = run(video, "feed", "--skip-ocr")
        self.assertEqual(checks["pan_speed"]["status"], "pass")

    def test_missing_file_exits_2(self):
        proc = subprocess.run([sys.executable, str(SCRIPT), str(self.tmp / "nope.mp4"), "--channel", "feed"],
                              capture_output=True, text=True)
        self.assertEqual(proc.returncode, 2)
        self.assertIn("not found", proc.stderr)


if __name__ == "__main__":
    unittest.main()
