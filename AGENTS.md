# loopgtm

Context for coding agents working **on this repository** — Cursor, Copilot, Claude Code and
LoopZero itself all read this file. It sits at the root and is discovered from any subdirectory, so
it is the right place for what someone needs to know before changing code here.

## Commands

| What                 | Command                                 |
| -------------------- | --------------------------------------- |
| Run in development   | `npm run dev`                           |
| Build for production | `npm run build`                         |
| Serve the build      | `npm start`                             |
| Tests                | `npm test`                              |
| Types                | `npm run typecheck`                     |
| Lint / format        | `npm run lint` · `npm run format:check` |

Run `typecheck` and `test` before proposing a change is finished. `format:check` runs in the same
suite, so a formatting slip fails the build rather than surfacing in review.

## Layout

```
src/app/            frontend — the only half that reaches a browser
src/server/         backend — never leaves the machine
  agents/           the agent, its tools, prompts, skills and hooks
  routes/           file-based HTTP
src/shared/         contracts both sides import
.loopzero/           agent context read at runtime (no rebuild)
```

The paths are declared in `loopzero.config.ts`. Move them there if you move them at all — the framework
reads that file, not a convention.

## Conventions

- **An agent is a file.** `src/server/agents/chat.ts` is served at `POST /api/agents/chat`. Adding
  a second agent means adding a second file, not registering anything.
- **Sub-folders under `agents/` are semantic, not routes.** `tools/`, `skills/`, `prompts/` and
  `hooks/` are skipped by the route scanner, so `tools/cmo.ts` never becomes an endpoint.
- **Validate at the boundary.** A route validates input with Zod once, then trusts it.
- **Side effects get a human.** A tool that touches the real world is gated with `.approval(...)`
  in `chat.ts`, not with a check buried inside the tool.
