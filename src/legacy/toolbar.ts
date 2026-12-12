import { App, Menu, Modal, Platform, Setting, setIcon } from "obsidian";
import type { Model } from "../domain/model";
import { parseDeathUnit, type CompletedMapsMode, type DeathRange, type DeathUnit, type ViewMode } from "../domain/view-state";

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
  /** Aquarium only: codefish death on/off and the age past which issues die. */
  death: { enabled: boolean; range: DeathRange };
  /** Aquarium only: #number labels on nodes. */
  nodeLabels: boolean;
  toggleNodeLabels: () => void;
  app: App;
  setDeath: (enabled: boolean, range: DeathRange) => void;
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
  /** Sync what is on screen (a complete sync if one is due anyway). */
  refresh: () => void;
  /** Re-read the whole repo and every dependency edge. */
  fullSync: () => void;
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

  renderSyncControl(right, controls);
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

/** Split button: the main half syncs what is on screen, the arrow offers a full sync. */
function renderSyncControl(right: HTMLElement, controls: ToolbarControls): void {
  const group = right.createDiv({ cls: "wf-sync-group" });
  const refresh = group.createEl("button", {
    cls: `wf-refresh wf-refresh-now${controls.syncing ? " is-syncing" : ""}`,
    attr: { "aria-label": "Sync on-screen maps now" },
  });
  setIcon(refresh, "refresh-cw");
  refresh.addEventListener("click", controls.refresh);
  if (Platform.isMobile) return; // the overflow menu carries the full sync
  const arrow = group.createEl("button", {
    cls: "wf-refresh wf-sync-arrow",
    attr: { "aria-label": "More sync options", "aria-haspopup": "menu" },
  });
  setIcon(arrow, "chevron-down");
  arrow.addEventListener("click", (event: MouseEvent) => {
    const menu = new Menu();
    addSyncItems(menu, controls);
    menu.showAtMouseEvent(event);
  });
}

function addSyncItems(menu: Menu, controls: ToolbarControls): void {
  menu.addItem((item) =>
    item.setTitle("Sync on-screen maps").setIcon("refresh-cw").onClick(controls.refresh),
  );
  menu.addItem((item) =>
    item.setTitle("Full sync (whole repo)").setIcon("refresh-ccw-dot").onClick(controls.fullSync),
  );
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

  renderDeathControl(right, controls);
  if (controls.mode === "aquarium") renderLabelsToggle(right, controls);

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

function renderLabelsToggle(right: HTMLElement, controls: ToolbarControls): void {
  const on = controls.nodeLabels;
  const btn = right.createEl("button", {
    cls: `wf-refresh wf-labels-toggle${on ? " is-active" : ""}`,
    text: "#",
    attr: {
      "aria-label": on ? "Hide issue numbers" : "Show issue numbers",
      "aria-pressed": String(on),
    },
  });
  btn.addEventListener("click", () => controls.toggleNodeLabels());
}

function renderDeathControl(right: HTMLElement, controls: ToolbarControls): void {
  const { enabled, range } = controls.death;
  const aquarium = controls.mode === "aquarium";
  const group = right.createDiv({ cls: "wf-death-group" });
  const skull = group.createEl("button", {
    cls: `wf-refresh wf-death-toggle${enabled ? " is-active" : ""}`,
    attr: {
      "aria-label": aquarium
        ? enabled
          ? "Codefish death on: hide old issues (click to turn off)"
          : `Codefish death off: hide issues older than ${range.amount} ${range.unit}`
        : enabled
        ? "Time filter on: old closed issues are faded (click to turn off)"
        : `Time filter off: fade issues closed more than ${range.amount} ${range.unit} ago`,
      "aria-pressed": String(enabled),
    },
  });
  setIcon(skull, aquarium ? "skull" : "calendar");
  skull.addEventListener("click", () => controls.setDeath(!enabled, range));
  const arrow = group.createEl("button", {
    cls: "wf-refresh wf-death-arrow",
    attr: { "aria-label": aquarium ? "Set codefish death age" : "Set time filter range", "aria-haspopup": "dialog" },
  });
  setIcon(arrow, "chevron-down");
  arrow.addEventListener("click", () =>
    new DeathRangeModal(controls.app, controls.death.range, aquarium, (next) =>
      controls.setDeath(controls.death.enabled, next),
    ).open(),
  );
}

class DeathRangeModal extends Modal {
  private amount: number;
  private unit: DeathUnit;

  constructor(app: App, range: DeathRange, private aquarium: boolean, private onSave: (range: DeathRange) => void) {
    super(app);
    this.amount = range.amount;
    this.unit = range.unit;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle(this.aquarium ? "Codefish death" : "Time filter");
    contentEl.createEl("p", {
      text: this.aquarium
        ? "Issues not updated within this range leave the aquarium."
        : "Issues closed longer ago than this are faded, and maps with nothing newer are hidden.",
      cls: "setting-item-description",
    });
    const row = contentEl.createDiv({ cls: "wf-death-row" });
    const minus = row.createEl("button", { text: "−", attr: { "aria-label": "Decrease" } });
    const input = row.createEl("input", { type: "number", cls: "wf-death-amount" });
    input.min = "1";
    input.value = String(this.amount);
    const plus = row.createEl("button", { text: "+", attr: { "aria-label": "Increase" } });
    const set = (n: number): void => {
      this.amount = Math.max(1, Math.floor(Number.isFinite(n) ? n : 1));
      input.value = String(this.amount);
    };
    minus.addEventListener("click", () => set(this.amount - 1));
    plus.addEventListener("click", () => set(this.amount + 1));
    input.addEventListener("change", () => set(Number(input.value)));
    const select = row.createEl("select", { attr: { "aria-label": "Unit" } });
    for (const unit of ["days", "weeks", "months", "years"] as const) {
      const option = select.createEl("option", { text: unit, value: unit });
      option.selected = unit === this.unit;
    }
    select.addEventListener("change", () => {
      this.unit = parseDeathUnit(select.value) ?? "years";
    });
    new Setting(contentEl).addButton((button) =>
      button
        .setButtonText("Apply")
        .setCta()
        .onClick(() => {
          this.onSave({ amount: this.amount, unit: this.unit });
          this.close();
        }),
    );
  }

  onClose(): void {
    this.contentEl.empty();
  }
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
  addSyncItems(menu, controls);
  menu.addSeparator();
  for (const { type, tally } of model.tallies) {
    menu.addItem((item) => item.setTitle(`${type} ${tally.open}/${tally.total}`).setDisabled(true));
  }
  menu.showAtMouseEvent(event);
}
