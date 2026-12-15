#!/usr/bin/env python3
"""Check a rendered product demo video against the target channel.

Usage:
    validate_demo.py VIDEO --channel {hero,feed,feed-landscape,product-hunt,youtube,sales}
                     [--max-mb N] [--skip-ocr] [--json]

Checks: codec and pixel format, aspect ratio, duration, file size, general flashes
(WCAG 2.3.1, a heuristic, not a PEAT or Harding replacement), black holds, legibility of
on-screen text at the size the viewer sees it (tesseract), text inside the bands a
vertical feed covers with its own interface, and the peak speed of vertical camera pans.

Exit 0 when nothing failed, 1 when a check failed, 2 when the input or a tool is missing.
Needs ffmpeg and ffprobe; legibility and safe zone need tesseract (skipped with a warning
when it is missing). Standard library only.
"""

import argparse
import json
import math
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
from pathlib import Path

# Duration ranges and aspects follow the channel table of the research report
# (Wistia, Vidyard, LinkedIn specs, web.dev). display_width_pt is the width the viewer
# sees the video at: 390 pt is a common phone width, 800 a hero on a laptop.
# max_mb defaults are budgets chosen for this skill, not published standards.
CHANNELS = {
    "hero": {"aspects": ["16:9", "16:10", "21:9"], "duration": (5, 30), "display_width_pt": 800, "max_mb": 4, "vertical_safe_zone": False},
    "feed": {"aspects": ["9:16", "4:5", "1:1"], "duration": (15, 60), "display_width_pt": 390, "max_mb": 30, "vertical_safe_zone": True},
    "launch": {"aspects": ["9:16", "4:5", "1:1"], "duration": (45, 90), "display_width_pt": 390, "max_mb": 30, "vertical_safe_zone": True},
    "feed-landscape": {"aspects": ["16:9"], "duration": (15, 60), "display_width_pt": 550, "max_mb": 30, "vertical_safe_zone": False},
    "product-hunt": {"aspects": ["16:9"], "duration": (30, 120), "display_width_pt": 800, "max_mb": 60, "vertical_safe_zone": False},
    "youtube": {"aspects": ["16:9"], "duration": (20, 300), "display_width_pt": 1280, "max_mb": 300, "vertical_safe_zone": False},
    "sales": {"aspects": ["16:9"], "duration": (20, 120), "display_width_pt": 800, "max_mb": 60, "vertical_safe_zone": False},
}

ASPECT_TOLERANCE = 0.02
FLASH_DELTA = 0.10           # WCAG 2.3.1: change of at least 10% of maximum relative luminance
FLASH_DARK_LIMIT = 0.80      # ... where the darker state is below 0.80
FLASH_MAX_PER_SECOND = 3
GRID = 6                     # 6x6 cells; a 2x2 block is 1/9 of the frame, about the WCAG area
BLACK_MIN_SECONDS = 0.5
MIN_TEXT_PT = 8.0            # displayed word box height; chosen here (about a 11 to 12 pt font)
OCR_SAMPLES = 12
OCR_MIN_CONF = 60
OCR_MIN_WORDS = 3
# Most restrictive vertical safe zone among the sources in the research report. It applies to
# full-screen 9:16 video, where the app draws its buttons and caption over the picture. A 4:5 or
# 1:1 feed post shows likes and caption outside the video, so it gets no band.
SAFE_TOP, SAFE_BOTTOM, SAFE_SIDE = 0.15, 0.35, 0.06
# Peak vertical pan speed, in screen heights per second: 100 px per frame at 1920 px and 30 fps.
# Chosen in the render reviews of LoopGTM's video agent (2026-12-13): a 2.4 screen pan in 1.44 s
# with power2.inOut peaked near 210 px per frame and juddered; moves at or under 100 read cleanly.
PAN_PEAK_SCREENS_PER_SECOND = 100 * 30 / 1920
PAN_BANDS = 8                # vertical strips matched independently of each other
PAN_ROWS = 480               # analysis height; one row is H / 480 output pixels
PAN_SEARCH = 1 / 6           # largest step searched per frame, as a fraction of the height
PAN_STILL = 1.0              # mean grey change under which a frame counts as still
PAN_MATCH = 0.25             # best error / unshifted error; pure pans measured 0.05 to 0.19, zooms 0.29 to 0.59
PAN_RUN = 2                  # frames in a row over the limit before a pan fails


class ToolMissing(Exception):
    pass


def require(tool):
    if shutil.which(tool) is None:
        raise ToolMissing(f"{tool} is not installed or not on PATH")


def check(name, status, detail):
    return {"check": name, "status": status, "detail": detail}


def probe(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", "-show_format", str(path)],
        capture_output=True, text=True,
    )
    if out.returncode != 0:
        raise ValueError(f"ffprobe could not read {path}: {out.stderr.strip()}")
    data = json.loads(out.stdout)
    video = next((s for s in data["streams"] if s.get("codec_type") == "video"), None)
    if video is None:
        raise ValueError(f"{path} has no video stream")
    num, den = (video.get("avg_frame_rate") or "0/1").split("/")
    fps = float(num) / float(den) if float(den) else 0.0
    return {
        "codec": video.get("codec_name"),
        "pix_fmt": video.get("pix_fmt"),
        "width": int(video["width"]),
        "height": int(video["height"]),
        "fps": fps,
        "duration": float(data["format"].get("duration", 0.0)),
        "bytes": int(data["format"].get("size", Path(path).stat().st_size)),
    }


def check_codec(info):
    problems = []
    if info["codec"] not in ("h264", "vp9", "av1"):
        problems.append(f"codec {info['codec']} (use h264, with vp9 or av1 as extra sources)")
    if info["codec"] == "h264" and info["pix_fmt"] != "yuv420p":
        problems.append(f"pix_fmt {info['pix_fmt']} does not play in Safari and many players; encode with -pix_fmt yuv420p")
    if info["width"] % 2 or info["height"] % 2:
        problems.append(f"odd dimensions {info['width']}x{info['height']}")
    if info["fps"] < 24:
        problems.append(f"{info['fps']:.1f} fps is below 24")
    detail = "; ".join(problems) or f"{info['codec']} {info['pix_fmt']} {info['width']}x{info['height']} {info['fps']:.2f} fps"
    return check("codec", "fail" if problems else "pass", detail)


def check_aspect(info, spec):
    ratio = info["width"] / info["height"]
    for aspect in spec["aspects"]:
        a, b = (int(x) for x in aspect.split(":"))
        if abs(ratio - a / b) / (a / b) <= ASPECT_TOLERANCE:
            return check("aspect", "pass", f"{info['width']}x{info['height']} is {aspect}")
    return check("aspect", "fail", f"{info['width']}x{info['height']} (ratio {ratio:.3f}) is not one of {', '.join(spec['aspects'])}; recompose for this channel instead of letterboxing")


def check_duration(info, spec):
    low, high = spec["duration"]
    d = info["duration"]
    ok = low <= d <= high
    return check("duration", "pass" if ok else "fail", f"{d:.1f} s, channel range {low} to {high} s")


def check_size(info, max_mb):
    mb = info["bytes"] / 1_000_000
    ok = mb <= max_mb
    return check("file_size", "pass" if ok else "fail", f"{mb:.2f} MB, budget {max_mb} MB")


def srgb_to_linear(v):
    c = v / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


LINEAR = [srgb_to_linear(v) for v in range(256)]


def region_luminance_series(path, fps):
    """Mean relative luminance per 2x2 block of a GRIDxGRID grid, per frame.

    Luma is read as gray and linearised with the sRGB curve: an approximation of relative
    luminance that ignores chroma, so saturated red flashes are not detected.
    """
    cmd = ["ffmpeg", "-v", "error", "-i", str(path), "-vf", f"scale={GRID}:{GRID}:flags=area,format=gray",
           "-f", "rawvideo", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    frame_size = GRID * GRID
    blocks = []
    for start in range(0, len(raw) - frame_size + 1, frame_size):
        cells = [LINEAR[b] for b in raw[start:start + frame_size]]
        row = []
        for by in range(GRID - 1):
            for bx in range(GRID - 1):
                idx = [by * GRID + bx, by * GRID + bx + 1, (by + 1) * GRID + bx, (by + 1) * GRID + bx + 1]
                row.append(sum(cells[i] for i in idx) / 4)
        blocks.append(row)
    return blocks


def count_transitions(series):
    """Frame indices where luminance reverses after moving by FLASH_DELTA with a dark side under the limit."""
    transitions = []
    anchor = series[0]
    direction = 0
    for i, value in enumerate(series[1:], start=1):
        delta = value - anchor
        if abs(delta) >= FLASH_DELTA and min(value, anchor) < FLASH_DARK_LIMIT:
            new_direction = 1 if delta > 0 else -1
            if new_direction != direction:
                transitions.append(i)
                direction = new_direction
            anchor = value
        elif (direction > 0 and value > anchor) or (direction < 0 and value < anchor):
            anchor = value
    return transitions


def check_flash(path, info):
    series_by_frame = region_luminance_series(path, info["fps"])
    if len(series_by_frame) < 2:
        return check("flash", "skip", "fewer than 2 frames")
    fps = info["fps"] or 30.0
    window = max(1, int(round(fps)))
    worst = (0, 0.0)
    for region in range(len(series_by_frame[0])):
        transitions = count_transitions([frame[region] for frame in series_by_frame])
        for i, t in enumerate(transitions):
            in_window = sum(1 for u in transitions[i:] if u - t < window)
            flashes = in_window / 2
            if flashes > worst[0]:
                worst = (flashes, t / fps)
    flashes, at = worst
    if flashes > FLASH_MAX_PER_SECOND:
        return check("flash", "fail", f"{flashes:g} flashes within 1 s at {at:.2f} s over about 1/9 of the frame; WCAG 2.3.1 allows 3. Heuristic: confirm with PEAT or Harding FPA")
    return check("flash", "pass", f"at most {flashes:g} flashes per second over about 1/9 of the frame (luma heuristic; red flashes not checked)")


def check_black(path):
    out = subprocess.run(
        ["ffmpeg", "-v", "info", "-i", str(path), "-vf", f"blackdetect=d={BLACK_MIN_SECONDS}:pix_th=0.10", "-an", "-f", "null", "-"],
        capture_output=True, text=True,
    )
    spans = re.findall(r"black_start:([\d.]+) black_end:([\d.]+)", out.stderr)
    if spans:
        listed = ", ".join(f"{float(a):.1f} to {float(b):.1f} s" for a, b in spans)
        return check("black_frames", "fail", f"black holds of {BLACK_MIN_SECONDS} s or more: {listed}")
    return check("black_frames", "pass", f"no black hold of {BLACK_MIN_SECONDS} s or more")


def band_profiles(path, rows):
    """Per frame, the mean grey of each row inside PAN_BANDS vertical strips: PAN_BANDS lists of rows."""
    width = PAN_BANDS * 8
    cmd = ["ffmpeg", "-v", "error", "-i", str(path), "-vf", f"scale={width}:{rows}:flags=area,format=gray",
           "-f", "rawvideo", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    size = width * rows
    frames = []
    for start in range(0, len(raw) - size + 1, size):
        frame = raw[start:start + size]
        bands = []
        for b in range(PAN_BANDS):
            bands.append([sum(frame[r * width + b * 8:r * width + b * 8 + 8]) / 8 for r in range(rows)])
        frames.append(bands)
    return frames


def slide_error(a, b, shift, lo, hi, step=1):
    """Mean absolute difference over rows lo..hi when b shows a's rows moved up by shift."""
    start, stop = max(lo, lo + shift), min(hi, hi + shift)
    if stop - start < (hi - lo) // 2:
        return float("inf")
    total, count = 0.0, 0
    for band_a, band_b in zip(a, b):
        for r in range(start, stop, step):
            total += abs(band_a[r] - band_b[r - shift])
            count += 1
    return total / count


def moving_part(a, b):
    """The strips and the rows that changed between two frames: the part of the screen that moved.

    The camera usually moves inside a card while the caption and background stay put, so the
    match is made only there. Returns the two frames cut to the changed strips, and the row span.
    """
    rows = len(a[0])
    keep = [i for i in range(len(a)) if sum(abs(x - y) for x, y in zip(a[i], b[i])) / rows > PAN_STILL]
    if not keep:
        return None
    a, b = [a[i] for i in keep], [b[i] for i in keep]
    changed = [r for r in range(rows) if sum(abs(x[r] - y[r]) for x, y in zip(a, b)) / len(a) > 2 * PAN_STILL]
    if not changed:
        return None
    return a, b, (changed[0], changed[-1] + 1)


def vertical_steps(frames):
    """Rows the content slid between consecutive frames; None where the change is not a slide (cut, fade, zoom)."""
    rows = len(frames[0][0])
    reach = int(rows * PAN_SEARCH)
    steps = []
    for a, b in zip(frames, frames[1:]):
        moving = moving_part(a, b)
        if moving is None or moving[2][1] - moving[2][0] < rows // 8:
            steps.append(0)
            continue
        a, b, (lo, hi) = moving
        still = slide_error(a, b, 0, lo, hi)
        coarse = min(range(-reach, reach + 1, 4), key=lambda s: slide_error(a, b, s, lo, hi, step=4))
        best = min(range(coarse - 4, coarse + 5), key=lambda s: slide_error(a, b, s, lo, hi))
        steps.append(abs(best) if slide_error(a, b, best, lo, hi) <= PAN_MATCH * still else None)
    return steps


def check_pan_speed(path, info):
    fps = info["fps"] or 30.0
    frames = band_profiles(path, PAN_ROWS)
    if len(frames) < 2:
        return check("pan_speed", "skip", "fewer than 2 frames")
    steps = vertical_steps(frames)
    px = info["height"] / PAN_ROWS
    limit = PAN_PEAK_SCREENS_PER_SECOND * info["height"] / fps
    run_start, worst = None, None
    for i, step in enumerate(steps + [None]):
        over = step is not None and step * px > limit
        if over and run_start is None:
            run_start = i
        if not over and run_start is not None:
            if i - run_start >= PAN_RUN:
                peak = max(steps[run_start:i]) * px
                if worst is None or peak > worst[0]:
                    worst = (peak, run_start / fps)
            run_start = None
    if worst:
        peak, at = worst
        return check("pan_speed", "fail", f"a pan peaks at {peak:.0f} px per frame at {at:.2f} s; the limit is {limit:.0f} ({PAN_PEAK_SCREENS_PER_SECOND:.2f} screens per second). Lengthen the move or cut instead")
    pairs = [min(x, y) for x, y in zip(steps, steps[1:]) if x is not None and y is not None]
    peak = max(pairs, default=0) * px
    return check("pan_speed", "pass", f"vertical pans peak at {peak:.0f} px per frame, limit {limit:.0f} (cuts, fades and zooms are not measured)")


def ocr_words(png, scale):
    out = subprocess.run(["tesseract", str(png), "-", "--psm", "11", "tsv"], capture_output=True, text=True)
    if out.returncode != 0:
        raise ValueError(f"tesseract failed on {png}: {out.stderr.strip()}")
    words = []
    for line in out.stdout.splitlines()[1:]:
        cols = line.split("\t")
        if len(cols) < 12:
            continue
        text, conf = cols[11].strip(), float(cols[10])
        if conf < OCR_MIN_CONF or len(re.sub(r"[^0-9A-Za-z]", "", text)) < 2:
            continue
        left, top, width, height = (int(c) / scale for c in cols[6:10])
        words.append({"text": text, "left": left, "top": top, "width": width, "height": height})
    return words


def sample_frames(path, info, workdir):
    count = max(1, min(OCR_SAMPLES, int(info["duration"])))
    frames = []
    for k in range(count):
        t = info["duration"] * (k + 0.5) / count
        png = Path(workdir) / f"frame_{k:02d}.png"
        # Upscaled 2x so tesseract still finds small text; box sizes are divided back.
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{t:.3f}", "-i", str(path), "-frames:v", "1",
                        "-vf", "scale=iw*2:ih*2:flags=lanczos", str(png)], check=True)
        frames.append((t, png))
    return frames


def is_nine_by_sixteen(info):
    return abs(info["width"] / info["height"] - 9 / 16) / (9 / 16) <= ASPECT_TOLERANCE


def check_text(path, info, spec):
    if shutil.which("tesseract") is None:
        reason = "tesseract is not installed; legibility not checked"
        return [check("legibility", "warn", reason), check("safe_zone", "skip", reason)]
    scale_pt = spec["display_width_pt"] / info["width"]
    banded = spec["vertical_safe_zone"] and is_nine_by_sixteen(info)
    small_frames, read_frames, in_band = [], 0, []
    with tempfile.TemporaryDirectory() as workdir:
        for t, png in sample_frames(path, info, workdir):
            words = ocr_words(png, 2)
            if len(words) >= OCR_MIN_WORDS:
                read_frames += 1
                median_pt = statistics.median(w["height"] for w in words) * scale_pt
                if median_pt < MIN_TEXT_PT:
                    small_frames.append(f"{t:.1f} s ({median_pt:.1f} pt)")
            if banded:
                for w in words:
                    cy = (w["top"] + w["height"] / 2) / info["height"]
                    cx0, cx1 = w["left"] / info["width"], (w["left"] + w["width"]) / info["width"]
                    if cy < SAFE_TOP or cy > 1 - SAFE_BOTTOM or cx0 < SAFE_SIDE or cx1 > 1 - SAFE_SIDE:
                        in_band.append(f"'{w['text']}' at {t:.1f} s")
    results = []
    if read_frames == 0:
        results.append(check("legibility", "warn", "no frame had readable text; check by eye that the product UI is visible"))
    elif len(small_frames) * 2 > read_frames:
        results.append(check("legibility", "fail",
                             f"median text height under {MIN_TEXT_PT} pt as displayed ({spec['display_width_pt']} pt wide) in {len(small_frames)} of {read_frames} frames: {', '.join(small_frames[:6])}. Zoom or crop into the part of the UI the scene is about"))
    else:
        results.append(check("legibility", "pass", f"text readable at {spec['display_width_pt']} pt wide in {read_frames - len(small_frames)} of {read_frames} frames with text"))
    if not banded:
        results.append(check("safe_zone", "skip", "applies to full-screen 9:16 video only"))
    elif in_band:
        results.append(check("safe_zone", "warn", f"text in bands the feed interface covers (top {SAFE_TOP:.0%}, bottom {SAFE_BOTTOM:.0%}, sides {SAFE_SIDE:.0%}): {', '.join(in_band[:6])}"))
    else:
        results.append(check("safe_zone", "pass", "no text in the covered bands"))
    return results


def validate(path, channel, max_mb=None, skip_ocr=False):
    spec = CHANNELS[channel]
    info = probe(path)
    results = [
        check_codec(info),
        check_aspect(info, spec),
        check_duration(info, spec),
        check_size(info, max_mb if max_mb is not None else spec["max_mb"]),
        check_flash(path, info),
        check_black(path),
        check_pan_speed(path, info),
    ]
    if skip_ocr:
        results += [check("legibility", "skip", "--skip-ocr"), check("safe_zone", "skip", "--skip-ocr")]
    else:
        results += check_text(path, info, spec)
    return info, results


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("video")
    parser.add_argument("--channel", required=True, choices=sorted(CHANNELS))
    parser.add_argument("--max-mb", type=float)
    parser.add_argument("--skip-ocr", action="store_true")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)

    path = Path(args.video)
    if not path.is_file():
        print(f"error: video not found: {path}", file=sys.stderr)
        return 2
    try:
        require("ffmpeg")
        require("ffprobe")
        info, results = validate(path, args.channel, args.max_mb, args.skip_ocr)
    except (ToolMissing, ValueError, subprocess.CalledProcessError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    failed = any(r["status"] == "fail" for r in results)
    if args.json:
        print(json.dumps({"video": str(path), "channel": args.channel, "info": info, "checks": results, "ok": not failed}, indent=2))
    else:
        for r in results:
            print(f"{r['status'].upper():5} {r['check']:13} {r['detail']}")
        print("FAILED" if failed else "OK")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
