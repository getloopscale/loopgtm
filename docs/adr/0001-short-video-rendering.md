# 1. Render short videos from code, with paid generation only for single shots

Date: 2026-12-04. Status: accepted by the owner.

## Context

Module 18 of `docs/SPEC.md` asked for TikTok and Reels videos "rendered through a video generation
API". The owner asked for a professional result without the generic look of generated video, and
for a paid API to be used sparingly.

LoopGTM is MIT and other companies will install it, so the renderer has to be free to use at any
company size. Production runs on a VPS with 2 CPUs and no GPU; the app container is capped at 1.5
CPU and 2 GB.

## What we looked at (read on 2026-12-04)

| Option                               | License           | Activity                     | Why it fits or not                                                                      |
| ------------------------------------ | ----------------- | ---------------------------- | --------------------------------------------------------------------------------------- |
| HyperFrames (heygen-com/hyperframes) | Apache-2.0        | 95.6k stars, pushed that day | HTML, CSS and GSAP to deterministic MP4, local CLI render, made for coding agents       |
| Remotion                             | Own license       | 77.5k stars, active          | Free only up to 3 employees; larger companies running LoopGTM would need a paid license |
| Revideo, Motion Canvas               | MIT               | last commits in July 2026    | Same scene model, slower maintenance                                                    |
| Wan 2.2, LTX-Video, HunyuanVideo     | Apache-2.0 or own | active                       | Generative, need a GPU, and produce the look the owner wants to avoid                   |
| Clip tools (openshorts, autoclip)    | MIT               | active                       | Need long source footage, which LoopScale does not have yet                             |

On X, the most saved posts on agent made video in November 2026 describe the same workflow: a
style reference, scenes written as code with HyperFrames or Remotion, real UI and brand assets, and
generated footage only where nothing real exists.

## Decision

- The video agent writes the brief, the script and the scenes as a HyperFrames composition, using
  real material: screenshots of the project's own site and app, its copy, colors and fonts.
- HyperFrames renders the MP4 in every aspect ratio from the same composition.
- A paid generation API is called only for a shot the script cannot show with real material. Each
  such shot is cached and reused, a text change never pays again, and the monthly spend has a cap.
- Rendering runs in its own container with its own memory limit, never inside the app container.

## Spike (observed on the production VPS, container capped at 1.5 CPU and 2 GB)

A 15 second 1080x1920 composition at 30 fps with an animated hook, a scrolling screenshot of
getloopscale.com, a caption and a closing card rendered in 27.0 s and 28.7 s on two runs, to a 2.5 MB
H.264 file. Memory peaked at 1,815 and 1,821 MB, with about 820 MB of that already in use before the
render started. HyperFrames 0.10.14, Node 22.23, Debian 12. Chrome headless needed the system
libraries `libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0
libatspi2.0-0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 libcairo2
libasound2`.

The spike also showed that a full page screenshot of the site misses the sections that appear on
scroll, so the material has to be captured section by section after scrolling.

## Consequences

- No video cost for most videos; paid shots stay rare and capped.
- The app needs Node 22.19 or newer for the HyperFrames CLI, and a render container with Chrome
  headless and FFmpeg.
- HyperFrames is young (0.10.x). It sits behind one render interface, so it can be replaced.
- The compositions load GSAP and fonts from a CDN; the render container needs network access, or
  these files have to be vendored.

## Revisit when

- Renders of longer videos stop fitting in the container's memory.
- HyperFrames changes its license or stops being maintained.
- The owner wants real footage cut from long recordings, which adds a clipping step.
