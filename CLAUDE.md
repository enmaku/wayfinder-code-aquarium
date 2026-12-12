# Wayfinder Code Aquarium — agent runbook

Standalone PWA (Quasar 2 + Vue 3 + TypeScript, Vitest) that renders `wayfinder:map` GitHub issues
as a living, force-directed graph / aquarium. Hosted on GitHub Pages at
https://codeaquarium.com/ (custom domain; the old
enmaku.github.io URL redirects there). Formerly an Obsidian plugin (final version at
git tag `obsidian-plugin-final`); see README.md for user-facing docs.

## Commands

```bash
npm test            # Vitest units, offline; must pass before any ship
npm run lint        # eslint over src/ and test/
npm run typecheck   # vue-tsc --noEmit
npm run build       # quasar build -m pwa -> dist/pwa
npm run build:pages # same as build (site is served at the domain root)
npm run icons       # regenerate PNG icons in public/ from icon-src/*.svg (sharp)
GH_TOKEN=$(gh auth token) SMOKE_REPO=owner/name npm run smoke   # live invariant checks
```

Run all of test, lint, typecheck and `build:pages` before reporting work done.

## Layout

- `src/domain/`: pure logic (models, graph layout, gravity, shortcuts, config). No DOM, no Vue; unit-tested.
- `src/canvas/`: hand-written DOM/SVG graph and aquarium rendering (not a Vue/chart library).
- `src/services/`: GitHub HTTP, sync, storage (localStorage settings, IndexedDB snapshots), emitter.
- `src/stores/`: Pinia stores (`wayfinder`, `view`).
- `src/components/`, `src/layouts/`, `src/pages/`: Vue UI. `src/css/wayfinder.css` holds the graph styles.
- `src-pwa/`: custom service worker (workbox InjectManifest) and manifest. It precaches the app
  shell only; `api.github.com` is network-only.
- History-mode router with a single route (`/`), so Pages needs no rewrites; any other path redirects to `/`. `GH_PAGES_BASE` sets the public path (unset = `/`, correct for codeaquarium.com).

## Hard constraints

- Relationship-fetch failures must fail closed: a ticket with unverifiable blockers is
  `unverified` and excluded from the frontier. Never treat a fetch error as "no blockers".
- The GitHub token is a user secret: never log it or put it in error messages or URLs.
- Markdown from GitHub is untrusted: always render it through the sanitizer in
  `src/utils/markdown.ts` (marked + DOMPurify); never `v-html` raw issue text.
- Prefer CSS classes over inline styles; `setProperty`/`setCssStyles` only for genuinely dynamic
  values in canvas code.
- Keep the service worker from caching GitHub API responses.

- **Framework CSS must not reach the viewport.** The graph (`.wf-graph-host` and everything
  inside it) is an island: toolbar, side panel and viewport stay logically separate. Quasar's
  reset `*, ::before, ::after { box-sizing: inherit }` made every per-frame node move a ~900 ms
  style recalculation over ~2,300 SVG elements (about 2 fps; 17 ms per frame once overridden).
  The override and `contain: layout style paint` live in `src/css/wayfinder.css`. Do not read
  layout (`getBoundingClientRect`) inside the simulation or frame loop: use `viewSize()`.
  To profile, use a trace and per-stylesheet bisection on the live page, not guesses.

## Dev servers and processes

- NEVER kill, restart or signal the user's dev servers or any process you did not start. Port 9000
  is the user's: do not use it. Use your own port 9100+ and stop only the PID you started.
- Do not `pkill`/kill by port or name.

## Git and GitHub

- `gh` here defaults to the upstream repo: always pass `-R enmaku/wayfinder-code-aquarium`.
- Remotes: `origin` = this repo. `upstream` (ocuclaw/obsidian-wayfinder) and `fork` are other
  repos: never push there.
- Deploy: push to `main` -> GitHub Actions (`.github/workflows/publish.yml`: lint, test, build,
  `dist/pwa`) -> GitHub Pages. Do not push or change repo settings unless asked.
