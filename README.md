# Wayfinder Code Aquarium

> **Wayfinder Code Aquarium** is an art-project fork of
> [Wayfinder Maps](https://github.com/ocuclaw/obsidian-wayfinder) by Matthew Ford (MIT, see
> `LICENSE`). It is more graphical and a little less useful than the original: wayfinder maps
> from GitHub issues are drawn as a living **aquarium**. Each map is a hub, its tickets are
> colour-coded circles, and dashed links mean the blocker is still open. Maps drift toward each
> other and the middle of the view under a gentle gravity, settle into the shape of the window,
> and when a map completes it celebrates, fades out, and the rest re-settle around the gap.
> Hover shows the ticket summary, click opens the detail modal, and right-click gives
> copy/open/unpin. Drag a ticket to pin it, or drag a map to push it somewhere and let it settle
> back. Drag the background to pan (this pauses the auto-fit), scroll to zoom, and press Fit to
> resume auto-fit. Hybrid mode is the graph plus the actionability list. Code Aquarium mode is the same graph as a living tank: a slowly changing current carries the maps along while their tails trail behind, and maps swim now and then (gravity is gentler than in the other modes). The camera never moves on its own: you pan and zoom it, and the edges of the view are a wall that nothing can swim out of. Click empty water to feed them: a scatter of glowing food (tiny graphs of dots and edges) lands, the maps swim to it and eat it, each stopping after three pellets in a minute, and anything uneaten fades away after a minute.
>
> The basic force-directed graph is a separate pull request to the original project
> ([ocuclaw/obsidian-wayfinder#2](https://github.com/ocuclaw/obsidian-wayfinder/pull/2)); this
> repository carries on from there and is not intended to be merged back. Plugin id
> `wayfinder-code-aquarium`; deploy with `npm run deploy`, which installs into
> `<vault>/.obsidian/plugins/wayfinder-code-aquarium`. Remotes: `origin` is this repo, `upstream`
> is the original project, `fork` is the author's fork that carries the pull request.

Visualizes wayfinder maps from a GitHub repo's issues inside Obsidian: each `wayfinder:map` issue renders as a hub with its tickets orbiting it in a living, gravity-driven graph, with edges drawn from GitHub's native issue-dependency (blocked-by) relationships.

The wayfinder skill and methodology this plugin visualizes — maps, tickets, frontier, AFK/HITL delegation — come from [Matt Pocock's skills repo](https://github.com/mattpocock/skills); this plugin just draws what that workflow puts in your issues. Plugin 1.x is aligned to the v1.1.0 skills release.

## What it shows

- **Global tally bar** — open/total chips per `wayfinder:*` type, plus takeable, need-you, agent-ready, and either delegation chips, last-sync time, refresh, view-mode, zoom, and fit controls. Tallies always cover the shown repositories, independent of map focus and display filters.
- **Map navigation + filters** — choose All maps or one repository-qualified map or include or hide completed maps. Click/tap a map hub to open its details.
- **Graph, hybrid + Code Aquarium modes** — the dependency graph and the aquarium share one canvas; hybrid puts the graph beside a compact list that groups tickets by actionability. Pick a mode with the view-mode button.
- **Ticket state** — the **frontier** (open + verified unblocked + unassigned) glows; blocked tickets are dashed; resolved tickets are dimmed.
- **Type + mode badges** — the `wayfinder:*` label colors each node; AFK/HITL is derived per the wayfinder skill (research→AFK, prototype/grilling→HITL, task→`ready-for-agent`/`ready-for-human` labels, else "either").
- **Orphan warnings** — `wayfinder:*` tickets whose "Part of #N" parent is missing or isn't a map get flagged instead of silently vanishing.
- **Ticket details + actions** — click/tap a ticket for a modal with its rendered Markdown description, linked blockers, assignee, live-fetched comments, and Copy `/wayfinder` / Open-on-GitHub buttons. Right-click a node to copy or open it; copying a takeable ticket first checks for a new claim or resolution and warns when necessary.
- **Per-device view state** — map focus, display filters, and view mode are stored locally on each device.

## Setup

1. Install **Wayfinder Code Aquarium** (manually, see below) and enable it.
2. Create a **fine-grained personal access token** (github.com → Settings → Developer settings → Fine-grained tokens) scoped to your repo with read-only **Issues** permission — the plugin only ever reads issues.
3. In Settings → Wayfinder Code Aquarium, set the repo (`owner/name`) and paste the token, then open the view via the compass ribbon icon or the "Open Wayfinder view" command.

The view syncs when opened, re-polls every 2 minutes (configurable) while open, and syncs on window focus when stale. Commands cover **Open Wayfinder view**, **Sync now**, and **Copy /wayfinder for the next takeable ticket**. The manual refresh button forces a full relationship re-fetch. Note: the token is stored in plain text in the vault's plugin `data.json`, so treat that file (and anything that syncs it) accordingly.

## Development

```bash
npm install
npm run dev      # watch build
npm run build    # typecheck + production build
npm run deploy   # build + copy into the vault (set VAULT via env or deploy.env)
GH_TOKEN=$(gh auth token) SMOKE_REPO=owner/name npm run smoke   # run the data pipeline against a live repo
```

Manual install (without the community directory): copy `main.js`, `manifest.json`, `styles.css` into `<vault>/.obsidian/plugins/wayfinder-code-aquarium/`, then enable the plugin in Settings → Community plugins.
