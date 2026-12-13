# Wayfinder Aquarium

Live app: **https://codeaquarium.com/**

An art-project take on [Wayfinder Maps](https://github.com/ocuclaw/obsidian-wayfinder): it reads the
`wayfinder:map` issues in a GitHub repo and draws them as a living aquarium. Each map is a hub, its
tickets are color-coded circles, and dashed links mean a blocker is still open. Edges come from
GitHub's native issue-dependency (blocked-by) relationships. The workflow it visualizes (maps,
tickets, frontier, AFK/HITL) comes from [Matt Pocock's skills repo](https://github.com/mattpocock/skills).

It runs entirely in your browser as an installable PWA: no server, no backend.

## Using it

1. Create a **fine-grained personal access token** (GitHub, Settings, Developer settings) for your
   repo with read-only **Issues** access (Metadata read is added automatically).
2. Open the app, go to **Settings**, add the repo (`owner/name`) and paste the token.
3. The token is stored in **this browser's localStorage only** and is sent only to `api.github.com`.
   The last snapshot is cached in IndexedDB, so the app opens offline.

**Install as an app:** in Chrome or Edge use the install icon in the address bar; in Safari use
File, Add to Dock (or Share, Add to Home Screen on iOS).

## View modes

- **Work**: the graph beside a list of tickets grouped by actionability (frontier, blocked, resolved).
- **Aquarium**: the same graph as a living tank. Maps drift on a slow current and swim now and
  then. Click empty water to feed them; the camera only moves when you pan and zoom.

Hover a ticket for a summary, click for details (rendered description, blockers, comments, copy
`/wayfinder` command), right-click for copy/open/unpin. Drag a ticket to pin it; drag the background
to pan, scroll to zoom, **Fit** to re-enable auto-fit.

## Keyboard shortcuts

| Key               | Action                          |
| ----------------- | ------------------------------- |
| `R` / `Shift+R`   | Sync on-screen maps / full sync |
| `N`               | Copy next takeable command      |
| `F`               | Fit graph to screen             |
| `+` / `-`         | Zoom in / out                   |
| `M`               | Cycle view mode                 |
| `,`               | Open settings                   |
| `?`               | Show help and shortcuts         |
| `Esc`             | Close dialogs                   |
| `Enter` / `Space` | Open the focused card or node   |

## Development

```bash
npm install
npm run dev          # Quasar dev server
npm test             # Vitest, offline
npm run lint && npm run typecheck
npm run build        # PWA into dist/pwa
GH_TOKEN=$(gh auth token) SMOKE_REPO=owner/name npm run smoke   # live data-pipeline check
```

Pushing to `main` deploys to GitHub Pages via `.github/workflows/publish.yml`.

## Credits

Fork and rewrite of Wayfinder Maps by Matthew Ford (MIT, see `LICENSE`). The last Obsidian plugin
version is at git tag `obsidian-plugin-final`.

## Also by the author

Listed in the Projects menu of [focusdisorder.com](https://focusdisorder.com), whose source is
[enmaku/portfolio-site](https://github.com/enmaku/portfolio-site).
