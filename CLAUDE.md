# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Context

runostty is the terminal server that powers RunOS workspaces. Each user in a RunOS cluster gets their own dedicated pod running this container — an Ubuntu 24.04 environment with pre-installed AI coding agents (Claude Code, Codex, Gemini, OpenCode) and DevOps tools (kubectl, k9s). It serves WebSocket terminals and HTTP file management on port 7681. There is no shared secret: the pod verifies a signed, single-use session pass forwarded by the in-cluster session gate, against a mounted PUBLIC key. Docker images are pushed to `ghcr.io/runos-official/runostty` via GitHub Actions.

## Build & Development Commands

```bash
npm run build          # Compile TypeScript (tsc) → dist/
npm run check          # Full quality gate: tsc --noEmit && eslint && prettier --check
npm run lint           # ESLint only
npm run lint:fix       # ESLint with auto-fix
npm run format         # Prettier write
npm run format:check   # Prettier check only
npm test               # Unit tests (vitest, fast, no Docker)
npm run test:integration  # Integration tests (testcontainers, requires Docker)
```

Unit tests (`npm test`) cover pathguard, auth, users, file routes, and download routes using temp directories. Integration tests (`npm run test:integration`) spin up a real container via `Dockerfile.test` (lightweight, no CLI tools) and test HTTP endpoints, WebSocket auth, terminal sessions, and file operations end-to-end. One of them runs `scripts/entrypoint_test.sh`, which checks `entrypoint.sh` as root in a container of its own. Pre-build the test image with `docker build -f Dockerfile.test -t runostty-test .` to speed up first runs.

### CI/CD

GitHub Actions handles CI and deployment (`.github/workflows/`):
- **ci.yml** — lint, type check, unit tests, integration tests on every push/PR
- **deploy.yml** — builds and pushes to `ghcr.io/runos-official/runostty` on push to `main` or version tags (`v*`)

The `RUNOS_ENV` build arg (set via GitHub repo variable) controls which RunOS CLI environment gets baked into the image.

## Architecture

runostty is a terminal server that exposes both **WebSocket** (PTY terminals) and **HTTP** (file management) on a single port (7681), using Hono with `@hono/node-server`.

### Request flow

```
Port 7681
  ├─ HTTP → Hono app
  │    ├─ GET /files          → directory listing (JSON)
  │    ├─ GET /files/content  → file content (with MIME type)
  │    ├─ GET /download       → streaming tar.gz of a project dir
  │    └─ GET /health         → health check
  └─ WS upgrade → ws library
       └─ PTY shell (node-pty) with uid/gid isolation
```

All endpoints authenticate a SESSION PASS carried in a header, never in
the URL: `Authorization: Bearer <pass>` for HTTP, and a `runos.pass.<token>` entry in
`Sec-WebSocket-Protocol` for the websocket (the only request header a browser's `WebSocket`
constructor can influence). A token in the query string is REFUSED; it used to be accepted and was
removed once every client sent headers, because a URL secret lands in the ingress access log, the
browser's history and any leaked `Referer`.

### Key modules (`src/lib/`)

- **auth.ts** — session-pass admission: `authenticateWs()` for the WebSocket, `authMiddleware` for HTTP (sets `userCfg` on context), both delegating to `sessionPass.ts`, which verifies the Ed25519 signature against the mounted gate keys and checks the pass names THIS workspace
- **terminal.ts** — `handleConnection()`: spawns PTY as the target user, sanitised env (allowlist only), validated resize messages (clamped to 500x200), 1MB message size limit, kills process group on close
- **files.ts** — directory listing and file content endpoints, scoped to user's home dir, proper error handling on fs operations; the reads run in a child process with the target user's uid and gid
- **userFiles.ts**, **fileWorker.ts** — start that child process and the script it runs; the script imports only Node.js built-ins, because the unit tests start it as TypeScript
- **download.ts** — streams `tar czf` of `/home/<user>/project/<name>` directly to response, 60s tar timeout, sanitised Content-Disposition
- **pathguard.ts** — `safePath()` validates paths stay within allowed base (resolves symlinks)
- **users.ts** — user config: `dev` (uid 1001) and `devops` (uid 1002)
- **types.ts** — Hono `AppEnv` type for typed context variables
- **logger.ts** — pino structured JSON logger, configurable via `LOG_LEVEL` env
- **middleware.ts** — HTTP request logging (method, path, status, duration)

### Container lifecycle

The Dockerfile builds TS during `docker build`, then prunes devDeps. At runtime, `entrypoint.sh` fills empty home directories from `/opt/runostty-skel*` (in RunOS they are `emptyDir` volumes: a container restart keeps them, a new pod starts empty), makes the passphrase file of the RunOS CLI for each user (`image/lib/cli-passphrase.sh`, read by `image/profile.d/runos-cli.sh`), generates kubeconfig for devops, then execs `node /app/dist/server.js`.

## Code Style

- **TypeScript strict mode**, ES2022 target, CommonJS modules
- **Prettier**: single quotes, trailing commas, 100 char width, semicolons
- **ESLint**: typescript-eslint recommended; `no-explicit-any` is warn, unused vars prefixed with `_` are allowed
- Use `createMiddleware<AppEnv>()` from `hono/factory` for typed Hono middleware
- Hono sub-apps use `new Hono<AppEnv>()` to get typed `c.get('userCfg')` without casts
