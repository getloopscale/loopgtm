"""The LoopGTM video studio: one film per call, directed by Codex with the Astra model on Modal.

LoopGTM calls `make_film` through the Modal SDK with a job: the project's repository (cloned here
with a token the GitHub App minted for that repository alone), the brand files, the brief and the
model. Codex works on a fresh clone, writes the film, and this function measures it before any of
it goes back. Only one film runs at a time, because the studio's ChatGPT login lives in the
`loopgtm-studio-codex` volume and refreshes its token as it runs.

Deploy: modal deploy ops/studio/studio.py (needs ops/renderer/validate_demo.py beside it).
"""

import base64
import json
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

import modal

HERE = Path(__file__).resolve().parent
CODEX_VERSION = "0.177.4"
FILM_TIMEOUT_SECONDS = 45 * 60
STUDIO_DIR = ".loopgtm-studio"
OUT = f"{STUDIO_DIR}/out"

app = modal.App("loopgtm-studio")
codex_home = modal.Volume.from_name("loopgtm-studio-codex")

image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install(
        "ffmpeg", "git", "curl", "wget", "ca-certificates", "gnupg", "tesseract-ocr",
        "fonts-dejavu-core", "fonts-noto-core", "fonts-noto-color-emoji", "g++", "make",
    )
    .run_commands(
        "wget -q https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb -O /tmp/chrome.deb "
        "&& apt-get install -y /tmp/chrome.deb && rm /tmp/chrome.deb",
        "curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs",
        f"npm install -g @openai/codex@{CODEX_VERSION}",
    )
    .pip_install("numpy", "scipy", "pillow")
    .env({"HYPERFRAMES_TELEMETRY": "0", "DO_NOT_TRACK": "1"})
    .add_local_file(HERE / "film_checks.py", "/studio/film_checks.py")
    .add_local_file(HERE.parent / "renderer" / "validate_demo.py", "/studio/validate_demo.py")
)

# The checks a film must pass to reach LoopGTM. validate_demo.py's black-hold and pan-speed
# heuristics read a dark brand ground and a drawn outline growing as defects, so they only warn.
BLOCKING = {"codec", "aspect", "duration", "file_size", "flash", "numbers", "loudness", "end-hold"}


class StudioError(Exception):
    """A film the studio could not make, with the reason LoopGTM shows on the video."""


def sh(cmd, cwd=None, env=None, timeout=600):
    done = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True, timeout=timeout)
    if done.returncode != 0:
        raise StudioError(f"{cmd[0]} {cmd[1] if len(cmd) > 1 else ''} failed: {(done.stderr or done.stdout).strip()[-600:]}")
    return done.stdout


def clone(repo, work):
    # A public repository needs no token; a private one gets the App's token for it alone.
    auth = f"x-access-token:{repo['token']}@" if repo.get("token") else ""
    url = f"https://{auth}github.com/{repo['owner']}/{repo['name']}.git"
    target = work / "repo"
    sh(["git", "clone", "--quiet", "--depth", "1", "--branch", repo["ref"], url, str(target)], timeout=300)
    # The token never stays in the clone, so nothing Codex runs can push with it.
    sh(["git", "-C", str(target), "remote", "remove", "origin"])
    return target, sh(["git", "-C", str(target), "rev-parse", "HEAD"]).strip()


def write_files(repo, files):
    for rel, data in files.items():
        path = (repo / STUDIO_DIR / rel).resolve()
        if not str(path).startswith(str((repo / STUDIO_DIR).resolve()) + os.sep):
            raise StudioError(f"The job names a file outside {STUDIO_DIR}: {rel}")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(base64.b64decode(data))


def direct(repo, brief, model, timeout):
    env = {
        "PATH": os.environ["PATH"], "HOME": "/root", "CODEX_HOME": "/codex",
        "HYPERFRAMES_TELEMETRY": "0", "DO_NOT_TRACK": "1",
    }
    log = repo / STUDIO_DIR / "codex.log"
    # Modal's container is the sandbox: Codex's own one cannot nest inside gVisor.
    with open(log, "w") as out:
        done = subprocess.run(
            ["codex", "exec", "-m", model, "--skip-git-repo-check",
             "--dangerously-bypass-approvals-and-sandbox", "-C", str(repo), brief],
            cwd=repo, env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT, timeout=timeout,
        )
    tail = log.read_text(errors="replace")[-1500:]
    if done.returncode != 0:
        raise StudioError(f"Codex stopped with exit {done.returncode}: {tail[-600:]}")
    return tail


def measure(repo, commit, video):
    import sys

    sys.path.insert(0, "/studio")
    import film_checks

    report = json.loads(subprocess.run(
        ["python3", "/studio/validate_demo.py", str(video), "--channel", "launch", "--json"],
        capture_output=True, text=True,
    ).stdout or "{}")
    if "checks" not in report:
        raise StudioError("validate_demo.py did not report on the film")
    checks = report["checks"]
    onscreen = film_checks.read_onscreen(repo / OUT / "onscreen.json")
    words = repo / STUDIO_DIR / "screens" / "words.txt"
    shown = words.read_text() if words.exists() else ""
    checks.append(film_checks.check_numbers(onscreen, repo, commit, shown))
    checks.append(film_checks.check_loudness(video))
    checks.append(film_checks.check_end_hold(video))
    for c in checks:
        if c["status"] == "fail" and c["check"] not in BLOCKING:
            c["status"] = "warn"
    total = film_checks.duration(video)
    times = [round(t, 2) for t in (0.5, total * 0.25, total * 0.5, total * 0.75, total - 0.1)]
    stills = film_checks.stills(video, times, repo / STUDIO_DIR / "stills")
    return checks, onscreen, total, stills


@app.function(image=image, volumes={"/codex": codex_home}, cpu=8, memory=16384,
              timeout=FILM_TIMEOUT_SECONDS + 15 * 60, max_containers=1)
def make_film(job: dict) -> dict:
    """job: {repo: {owner, name, ref, token?}, files: {path: base64}, brief, model}."""
    started = time.time()
    work = Path(tempfile.mkdtemp(prefix="film-"))
    try:
        codex_home.reload()
        repo, commit = clone(job["repo"], work)
        write_files(repo, job["files"])
        tail = direct(repo, job["brief"], job["model"], FILM_TIMEOUT_SECONDS)
        video = repo / OUT / "film.mp4"
        if not video.exists():
            raise StudioError(f"Codex finished without writing {OUT}/film.mp4: {tail[-400:]}")
        checks, onscreen, total, stills = measure(repo, commit, video)
        notes = repo / OUT / "NOTES.md"
        return {
            "video": video.read_bytes(),
            "seconds": total,
            "commit": commit,
            "checks": checks,
            "onscreen": onscreen,
            "notes": notes.read_text()[:20000] if notes.exists() else "",
            "stills": [{"at": s["at"], "png": s["file"].read_bytes()} for s in stills],
            "elapsed": round(time.time() - started),
        }
    except StudioError:
        raise
    except subprocess.TimeoutExpired as error:
        raise StudioError(f"The film took longer than {round(error.timeout / 60)} minutes")
    finally:
        codex_home.commit()
        shutil.rmtree(work, ignore_errors=True)
