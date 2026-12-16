"""Measurements the studio takes on a film before LoopGTM accepts it.

Standard library only, plus ffmpeg, ffprobe and git on PATH. Each function returns a check in the
shape validate_demo.py uses: {"check": name, "status": "pass" | "warn" | "fail", "detail": text}.
"""

import json
import re
import subprocess
from pathlib import Path

TARGET_LUFS = -14.0
LUFS_TOLERANCE = 1.0
MAX_TRUE_PEAK = -1.0
END_HOLD_SECONDS = 2.5

# A token with a digit in it, keeping the signs that belong to a number ($49.00, 12%, f27a9b3).
NUMBER_TOKEN = re.compile(r"[$€£]?[0-9A-Za-z][0-9A-Za-z.,:%/_-]*")


def check(name, status, detail):
    return {"check": name, "status": status, "detail": detail}


def run(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **kw)


def numbers_in(text):
    """Every token of `text` that holds a digit, without the punctuation that ends a sentence."""
    found = []
    for token in NUMBER_TOKEN.findall(text):
        token = token.rstrip(".,:;")
        if any(c.isdigit() for c in token) and token not in found:
            found.append(token)
    return found


def read_onscreen(path):
    """The film's own list of what it shows: [{"at": seconds, "text": "..."}]."""
    try:
        items = json.loads(Path(path).read_text())
    except FileNotFoundError:
        raise ValueError(f"The film did not write its on-screen text to {path}")
    except json.JSONDecodeError as error:
        raise ValueError(f"{path} is not JSON: {error}")
    if not isinstance(items, list) or not all(
        isinstance(i, dict) and isinstance(i.get("text"), str) and isinstance(i.get("at"), (int, float))
        for i in items
    ):
        raise ValueError(f'{path} must be a list of {{"at": seconds, "text": "..."}}')
    return items


def check_numbers(onscreen, repo, commit, shown=""):
    """Fails when a number on screen is written neither in the repository at `commit` nor in `shown`.

    Searching the commit, not the working tree, keeps out every file the film's own tooling wrote.
    `shown` is the text of the screens the owner approved: a number one of them shows, such as the
    time of a message, is as much a fact of the source as a number in the repository.
    """
    shown_numbers = set(numbers_in(shown))
    missing = []
    seen = []
    for item in onscreen:
        for token in numbers_in(item["text"]):
            if token in seen:
                continue
            seen.append(token)
            if token in shown_numbers:
                continue
            found = run(["git", "-C", str(repo), "grep", "-q", "-F", "-e", token, commit])
            if found.returncode == 1:
                missing.append(f'{token} (at {item["at"]:.1f} s)')
            elif found.returncode != 0:
                raise RuntimeError(f"git grep failed for {token!r}: {found.stderr.strip()}")
    if missing:
        return check("numbers", "fail", "Not in the repository as written: " + ", ".join(missing))
    return check("numbers", "pass", f"{len(seen)} numbers on screen, each one in the repository or on an approved screen")


def loudness(video):
    """Integrated loudness (LUFS) and true peak (dBTP) of the film's audio."""
    out = run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(video), "-af", "ebur128=peak=true", "-f", "null", "-"])
    summary = out.stderr[out.stderr.rfind("Summary:"):]
    i = re.search(r"I:\s+(-?[\d.]+) LUFS", summary)
    peak = re.search(r"Peak:\s+(-?[\d.]+|-inf) dBFS", summary)
    if not i or not peak:
        raise RuntimeError(f"ffmpeg did not measure the loudness of {video}: {out.stderr[-400:]}")
    return float(i.group(1)), float("-inf") if peak.group(1) == "-inf" else float(peak.group(1))


def check_loudness(video):
    integrated, peak = loudness(video)
    detail = f"{integrated:.1f} LUFS, true peak {peak:.1f} dBTP"
    if abs(integrated - TARGET_LUFS) > LUFS_TOLERANCE or peak > MAX_TRUE_PEAK:
        return check("loudness", "fail", f"{detail}; needs {TARGET_LUFS:.0f} ±{LUFS_TOLERANCE:.0f} LUFS and at most {MAX_TRUE_PEAK:.0f} dBTP")
    return check("loudness", "pass", detail)


def duration(video):
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(video)])
    if out.returncode != 0:
        raise RuntimeError(f"ffprobe could not read {video}: {out.stderr.strip()}")
    return float(out.stdout.strip())


def check_end_hold(video):
    """Passes when the picture does not change during the last END_HOLD_SECONDS."""
    total = duration(video)
    start = max(0.0, total - END_HOLD_SECONDS)
    out = run([
        "ffmpeg", "-hide_banner", "-nostats", "-ss", f"{start:.3f}", "-i", str(video),
        "-vf", f"freezedetect=n=0.002:d={END_HOLD_SECONDS - 0.2:.2f}", "-map", "0:v", "-f", "null", "-",
    ])
    if "freeze_start" in out.stderr:
        return check("end-hold", "pass", f"The last {END_HOLD_SECONDS:g} s stay still")
    return check("end-hold", "fail", f"The picture still moves in the last {END_HOLD_SECONDS:g} s, so the call to action never settles")


def stills(video, times, folder):
    """One PNG per time, for the review that looks at the film."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    files = []
    for at in times:
        png = folder / f"still-{at:06.2f}.png"
        out = run(["ffmpeg", "-v", "error", "-y", "-ss", f"{at:.3f}", "-i", str(video), "-frames:v", "1", str(png)])
        if out.returncode != 0 or not png.exists():
            raise RuntimeError(f"ffmpeg could not take a still at {at:.2f} s: {out.stderr.strip()}")
        files.append({"at": at, "file": png})
    return files
