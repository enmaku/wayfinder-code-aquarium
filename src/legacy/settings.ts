import { App, Notice, PluginSettingTab, Setting, requireApiVersion } from "obsidian";
import type {
  SettingDefinitionControl,
  SettingDefinitionItem,
  SettingDefinitionList,
} from "obsidian";
import {
  DEFAULT_SETTINGS,
  FULL_SYNC_INTERVAL_RANGE,
  POLL_INTERVAL_RANGE,
  clampedNumber,
} from "../domain/config";
import type WayfinderPlugin from "./main";

const VISIBLE_SYNC_NAME = "Visible sync interval (minutes)";
const VISIBLE_SYNC_DESCRIPTION =
  "How often the maps and tickets on screen re-sync while the view is open. " +
  "Cheap: it only reads what changed since the last full sync.";
const FULL_SYNC_NAME = "Full sync interval (minutes)";
const FULL_SYNC_DESCRIPTION =
  "How often the whole repo is re-read, including hidden maps and repos. " +
  "The refresh button always runs a full sync.";

const TOKEN_DESCRIPTION =
  "Fine-grained personal access token with read-only Issues permission for the repo. " +
  "Create one at github.com → Settings → Developer settings → Fine-grained tokens. " +
  "Stored in plain text in this vault's plugin data.";

export class WayfinderSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: WayfinderPlugin) {
    super(app, plugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const repos: SettingDefinitionList = {
      type: "list",
      heading: "Repositories",
      emptyState: "No repositories configured yet.",
      addItem: {
        name: "Add repository",
        action: () => {
          this.plugin.settings.repos.push({ repo: "", token: "" });
          void this.plugin.saveSettings();
          if (requireApiVersion("1.13.0")) this.update();
        },
      },
      onDelete: (index) => {
        this.plugin.settings.repos.splice(index, 1);
        void this.plugin.saveSettings();
        if (requireApiVersion("1.13.0")) this.update();
      },
      items: this.plugin.settings.repos.map((config) => ({
        name: config.repo || "New repository",
        desc: TOKEN_DESCRIPTION,
        searchable: false,
        render: (setting) => {
          setting
            .addText((text) =>
              text
                .setPlaceholder("owner/name")
                .setValue(config.repo)
                .onChange(async (value) => {
                  config.repo = value.trim();
                  await this.plugin.saveSettings();
                }),
            )
            .addText((text) => {
              text
                .setPlaceholder("github_pat_…")
                .setValue(config.token)
                .onChange(async (value) => {
                  config.token = value.trim();
                  await this.plugin.saveSettings();
                });
              text.inputEl.type = "password";
              text.inputEl.addClass("wf-token-input");
            })
            .addButton((button) =>
              button.setButtonText("Test connection").onClick(async () => {
                try {
                  const fullName = await this.plugin.testConnection(config);
                  new Notice(`Connected: ${fullName} — issues readable`);
                } catch (e) {
                  new Notice(e instanceof Error ? e.message : String(e));
                }
              }),
            );
        },
      })),
    };
    const syncInterval: SettingDefinitionControl = {
      name: VISIBLE_SYNC_NAME,
      desc: VISIBLE_SYNC_DESCRIPTION,
      control: {
        type: "number",
        key: "pollIntervalMinutes",
        ...POLL_INTERVAL_RANGE,
      },
    };
    const fullSyncInterval: SettingDefinitionControl = {
      name: FULL_SYNC_NAME,
      desc: FULL_SYNC_DESCRIPTION,
      control: {
        type: "number",
        key: "fullSyncIntervalMinutes",
        ...FULL_SYNC_INTERVAL_RANGE,
      },
    };
    const copyTemplate: SettingDefinitionControl = {
      name: "Copy template",
      desc: "What clicking a ticket copies. {url} is replaced with the issue URL.",
      control: {
        type: "text",
        key: "copyTemplate",
        defaultValue: DEFAULT_SETTINGS.copyTemplate,
      },
    };
    return [repos, syncInterval, fullSyncInterval, copyTemplate];
  }

  /** Fallback for Obsidian < 1.13, where getSettingDefinitions() is never called. */
  display(): void {
    this.renderImperative();
  }

  private renderImperative(): void {
    const { containerEl } = this;
    containerEl.empty();

    this.plugin.settings.repos.forEach((config, index) => {
      new Setting(containerEl)
        .setName(`Repository ${index + 1}`)
        .setDesc("owner/name of the repo holding the wayfinder maps.")
        .addText((text) =>
          text
            .setPlaceholder("owner/name")
            .setValue(config.repo)
            .onChange(async (value) => {
              config.repo = value.trim();
              await this.plugin.saveSettings();
            }),
        );

      new Setting(containerEl).setName("GitHub token").setDesc(TOKEN_DESCRIPTION).addText((text) => {
        text
          .setPlaceholder("github_pat_…")
          .setValue(config.token)
          .onChange(async (value) => {
            config.token = value.trim();
            await this.plugin.saveSettings();
          });
        text.inputEl.type = "password";
        text.inputEl.addClass("wf-token-input");
      });

      new Setting(containerEl)
        .setName("Repository actions")
        .setDesc("Check access or remove this repository.")
        .addButton((button) =>
          button.setButtonText("Test connection").onClick(async () => {
            try {
              const fullName = await this.plugin.testConnection(config);
              new Notice(`Connected: ${fullName} — issues readable`);
            } catch (e) {
              new Notice(e instanceof Error ? e.message : String(e));
            }
          }),
        )
        .addButton((button) =>
          button.setButtonText("Remove").onClick(async () => {
            this.plugin.settings.repos.splice(index, 1);
            await this.plugin.saveSettings();
            this.renderImperative();
          }),
        );
    });

    new Setting(containerEl)
      .setName("Repositories")
      .setDesc("Sync another repository into the combined Wayfinder view.")
      .addButton((button) =>
        button.setButtonText("Add repository").onClick(async () => {
          this.plugin.settings.repos.push({ repo: "", token: "" });
          await this.plugin.saveSettings();
          this.renderImperative();
        }),
      );

    for (const [key, name, desc] of [
      ["pollIntervalMinutes", VISIBLE_SYNC_NAME, VISIBLE_SYNC_DESCRIPTION],
      ["fullSyncIntervalMinutes", FULL_SYNC_NAME, FULL_SYNC_DESCRIPTION],
    ] as const) {
      new Setting(containerEl)
        .setName(name)
        .setDesc(desc)
        .addText((text) =>
          text.setValue(String(this.plugin.settings[key])).onChange(async (value) => {
            await this.setControlValue(key, value);
          }),
        );
    }

    new Setting(containerEl)
      .setName("Copy template")
      .setDesc("What clicking a ticket copies. {url} is replaced with the issue URL.")
      .addText((text) =>
        text.setValue(this.plugin.settings.copyTemplate).onChange(async (value) => {
          this.plugin.settings.copyTemplate = value || DEFAULT_SETTINGS.copyTemplate;
          await this.plugin.saveSettings();
        }),
      );
  }

  getControlValue(key: string): unknown {
    return this.plugin.settings[key as keyof typeof this.plugin.settings];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === "pollIntervalMinutes" || key === "fullSyncIntervalMinutes") {
      const range = key === "pollIntervalMinutes" ? POLL_INTERVAL_RANGE : FULL_SYNC_INTERVAL_RANGE;
      const n = clampedNumber(value, Number.NaN, range);
      if (!Number.isFinite(n)) return;
      this.plugin.settings[key] = n;
    } else if (key === "copyTemplate" && typeof value === "string") {
      this.plugin.settings.copyTemplate = value || DEFAULT_SETTINGS.copyTemplate;
    } else {
      return;
    }
    await this.plugin.saveSettings();
  }
}
