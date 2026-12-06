import { Menu, Platform, setIcon } from "obsidian";
import type { Model } from "./model";
import type { CompletedMapsMode, ViewMode } from "./view-state";

export interface MapChoice {
  key: string;
  label: string;
}

export interface ToolbarControls {
  syncStatusText: string;
  mode: ViewMode;
  animate: boolean;
  mapChoices: MapChoice[];
  selectedMapKey: string | null;
  showCompletedMaps: boolean;
  completedMaps: CompletedMapsMode;
  repos: { repo: string; shown: boolean }[];
  syncing: boolean;
  toggleAnimate: () => void;
  /** Fit the whole graph to the view. */
  fit: () => void;
  adjustZoom: (factor: number) => void;
  /** Graph: lay the visible maps out afresh, dropping where their hubs were dragged. */
  respreadMaps: () => void;
  setMode: (mode: ViewMode) => void;
  setSelectedMap: (key: string | null) => void;
  setCompletedMaps: (mode: CompletedMapsMode) => void;
  toggleRepo: (repo: string) => void;
  showAllRepos: () => void;
  refresh: () => void;
}

export function renderToolbar(
  root: HTMLElement,
  model: Model,
  controls: ToolbarControls,
): void {
  const bar = root.createDiv({ cls: "wf-tally" });
  if (controls.repos.length >= 2) renderRepoFilter(bar, controls);
  renderMapPicker(bar, controls);
  if (!Platform.isMobile) {
    for (const { type, tally } of model.tallies) {
      // Spec/impl only appear once a repo has specs under its maps.
      if ((type === "spec" || type === "impl") && tally.total === 0) continue;
      const stat = bar.createDiv({ cls: `wf-stat wf-t-${type}` });
      stat.createSpan({ cls: "wf-swatch" });
      stat.createSpan({ cls: "wf-stat-num", text: `${tally.open}/${tally.total}` });
      stat.createSpan({ cls: "wf-stat-lbl", text: type === "map" ? "maps" : type });
      stat.setAttr("aria-label", `${type}: ${tally.open} open of ${tally.total} total`);
    }
  }

  const right = bar.createDiv({ cls: "wf-tally-right" });
  if (Platform.isMobile) {
    right.createSpan({ cls: "wf-sync-status", text: controls.syncStatusText });
  }
  if (!Platform.isMobile) renderDesktopControls(right, controls);

  const refresh = right.createEl("button", {
    cls: `wf-refresh wf-refresh-now${controls.syncing ? " is-syncing" : ""}`,
    attr: { "aria-label": "Refresh now" },
  });
  setIcon(refresh, "refresh-cw");
  refresh.addEventListener("click", controls.refresh);
  if (!Platform.isMobile) {
    bar.createDiv({ cls: "wf-sync-status wf-sync-row", text: controls.syncStatusText });
  }
  if (Platform.isMobile) {
    const overflow = right.createEl("button", {
      cls: "wf-refresh",
      text: "⋯",
      attr: { "aria-label": "More Wayfinder controls" },
    });
    overflow.addEventListener("click", (event: MouseEvent) =>
      showMobileMenu(event, model, controls),
    );
  }
}

function renderMapPicker(bar: HTMLElement, controls: ToolbarControls): void {
  const select = bar.createEl("select", {
    cls: "wf-map-picker",
    attr: { "aria-label": "Choose a Wayfinder map" },
  });
  select.disabled = controls.mapChoices.length === 0;
  const all = select.createEl("option", { text: "All maps", value: "" });
  all.selected = controls.selectedMapKey === null;
  for (const choice of controls.mapChoices) {
    const option = select.createEl("option", { text: choice.label, value: choice.key });
    option.selected = choice.key === controls.selectedMapKey;
  }
  select.addEventListener("change", () => controls.setSelectedMap(select.value || null));
}

function renderRepoFilter(parent: HTMLElement, controls: ToolbarControls): void {
  const shown = controls.repos.filter((config) => config.shown).length;
  const filter = parent.createEl("button", {
    cls: "wf-refresh wf-repo-filter",
    attr: { "aria-label": "Filter repos" },
  });
  setIcon(filter, "git-branch");
  if (shown < controls.repos.length) {
    filter.createSpan({ text: `${shown}/${controls.repos.length}` });
  }
  filter.addEventListener("click", (event: MouseEvent) => {
    const menu = new Menu();
    for (const config of controls.repos) {
      menu.addItem((item) =>
        item
          .setTitle(config.repo)
          .setChecked(config.shown)
          .onClick(() => controls.toggleRepo(config.repo)),
      );
    }
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("Show all").onClick(controls.showAllRepos));
    menu.showAtMouseEvent(event);
  });
}

/** Hide → show → only → hide. */
function nextCompletedMaps(controls: ToolbarControls): CompletedMapsMode {
  if (controls.completedMaps === "hide") return "show";
  if (controls.completedMaps === "show") return "only";
  return "hide";
}

function completedLabel(controls: ToolbarControls): string {
  const next = nextCompletedMaps(controls);
  return next === "show"
    ? "Show completed maps"
    : next === "only"
    ? "Show only completed maps"
    : "Hide completed maps";
}

function renderDesktopControls(right: HTMLElement, controls: ToolbarControls): void {
  const completedBtn = right.createEl("button", {
    cls: `wf-refresh wf-filter-toggle${
      controls.completedMaps === "show" ? " is-active" : controls.completedMaps === "only" ? " is-outlined" : ""
    }`,
    text: "Completed maps",
    attr: {
      "aria-label": completedLabel(controls),
      "aria-pressed": controls.completedMaps === "only" ? "mixed" : String(controls.showCompletedMaps),
    },
  });
  completedBtn.addEventListener("click", () =>
    controls.setCompletedMaps(nextCompletedMaps(controls)),
  );

  if (controls.mode !== "aquarium") {
    // The aquarium is always animated, so it has no animation toggle.
    const animBtn = right.createEl("button", {
      cls: `wf-refresh wf-anim-toggle${controls.animate ? " is-active" : ""}`,
      attr: {
        "aria-label": controls.animate ? "Turn graph animation off" : "Turn graph animation on",
        "aria-pressed": String(controls.animate),
      },
    });
    setIcon(animBtn, "waves");
    animBtn.addEventListener("click", controls.toggleAnimate);
  }

  const zoomOut = right.createEl("button", {
    cls: "wf-refresh",
    attr: { "aria-label": "Zoom out" },
  });
  setIcon(zoomOut, "zoom-out");
  zoomOut.addEventListener("click", () => controls.adjustZoom(1 / 1.15));
  const zoomLabel = right.createEl("button", {
    cls: "wf-refresh wf-zoom-label",
    text: "Fit",
    attr: { "aria-label": "Fit graph to view" },
  });
  zoomLabel.addEventListener("click", controls.fit);
  const zoomIn = right.createEl("button", {
    cls: "wf-refresh",
    attr: { "aria-label": "Zoom in" },
  });
  setIcon(zoomIn, "zoom-in");
  zoomIn.addEventListener("click", () => controls.adjustZoom(1.15));
  const respread = right.createEl("button", {
    cls: "wf-refresh",
    attr: { "aria-label": "Spread maps out again (resets moved map hubs)" },
  });
  setIcon(respread, "orbit");
  respread.addEventListener("click", controls.respreadMaps);

  const modeBtn = right.createEl("button", {
    cls: "wf-refresh wf-mode-picker",
    attr: {
      "aria-label": "Choose view mode",
      "aria-haspopup": "menu",
    },
  });
  setIcon(modeBtn, modeIcon(controls.mode));
  modeBtn.createSpan({ text: modeLabel(controls.mode) });
  modeBtn.addEventListener("click", (event: MouseEvent) => showModeMenu(event, controls));
}

function showModeMenu(event: MouseEvent, controls: ToolbarControls): void {
  const menu = new Menu();
  for (const mode of ["graph", "hybrid", "aquarium"] as const) {
    menu.addItem((item) =>
      item
        .setTitle(modeLabel(mode))
        .setIcon(modeIcon(mode))
        .setChecked(controls.mode === mode)
        .onClick(() => controls.setMode(mode)),
    );
  }
  menu.showAtMouseEvent(event);
}

function modeLabel(mode: ViewMode): string {
  if (mode === "aquarium") return "Code Aquarium";
  if (mode === "hybrid") return "Hybrid";
  return "Dependency graph";
}

function modeIcon(mode: ViewMode): string {
  if (mode === "aquarium") return "fish";
  if (mode === "hybrid") return "columns-2";
  return "network";
}

function showMobileMenu(event: MouseEvent, model: Model, controls: ToolbarControls): void {
  const menu = new Menu();
  for (const mode of ["graph", "hybrid", "aquarium"] as const) {
    menu.addItem((item) =>
      item
        .setTitle(modeLabel(mode))
        .setIcon(modeIcon(mode))
        .setChecked(controls.mode === mode)
        .onClick(() => controls.setMode(mode)),
    );
  }
  menu.addSeparator();
  menu.addItem((item) =>
    item
      .setTitle(completedLabel(controls))
      .setChecked(controls.showCompletedMaps)
      .onClick(() => controls.setCompletedMaps(nextCompletedMaps(controls))),
  );
  menu.addItem((item) =>
    item
      .setTitle("Zoom in")
      .setIcon("zoom-in")
      .onClick(() => controls.adjustZoom(1.15)),
  );
  menu.addItem((item) =>
    item
      .setTitle("Zoom out")
      .setIcon("zoom-out")
      .onClick(() => controls.adjustZoom(1 / 1.15)),
  );
  menu.addItem((item) =>
    item.setTitle("Fit graph to view").setIcon("rotate-ccw").onClick(controls.fit),
  );
  menu.addSeparator();
  for (const { type, tally } of model.tallies) {
    menu.addItem((item) => item.setTitle(`${type} ${tally.open}/${tally.total}`).setDisabled(true));
  }
  menu.showAtMouseEvent(event);
}
