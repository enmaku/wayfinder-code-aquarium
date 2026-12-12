export interface RepoConfig {
  repo: string;
  token: string;
}

export interface WayfinderSettings {
  repos: RepoConfig[];
  /** How often the maps and tickets on screen re-sync (the "visible" sync). */
  pollIntervalMinutes: number;
  /** How often the whole repo is re-read, including everything off screen. */
  fullSyncIntervalMinutes: number;
  copyTemplate: string;
}

export const DEFAULT_SETTINGS: WayfinderSettings = {
  repos: [],
  pollIntervalMinutes: 2,
  fullSyncIntervalMinutes: 60,
  copyTemplate: "/wayfinder {url}",
};

/** Bounds, in minutes, for the visible-sync interval. */
export const POLL_INTERVAL_RANGE = { min: 0.5, max: 120 } as const;
/** Bounds, in minutes, for the full-sync interval (5 minutes to a day). */
export const FULL_SYNC_INTERVAL_RANGE = { min: 5, max: 1440 } as const;

/** Clamp `value` into `range`, or return `fallback` when it is not a finite number. */
export function clampedNumber(
  value: unknown,
  fallback: number,
  range: { min: number; max: number },
): number {
  let n: number;
  try {
    n = Number(value);
  } catch {
    return fallback; // e.g. a Symbol, which cannot be converted
  }
  if (value === undefined || value === null || value === "" || !Number.isFinite(n)) return fallback;
  return Math.min(range.max, Math.max(range.min, n));
}

export function sanitizeSettings(value: unknown): WayfinderSettings {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const interval = clampedNumber(
    raw.pollIntervalMinutes,
    DEFAULT_SETTINGS.pollIntervalMinutes,
    POLL_INTERVAL_RANGE,
  );
  const fullInterval = clampedNumber(
    raw.fullSyncIntervalMinutes,
    DEFAULT_SETTINGS.fullSyncIntervalMinutes,
    FULL_SYNC_INTERVAL_RANGE,
  );

  let repos: RepoConfig[] = [];
  if (Array.isArray(raw.repos)) {
    repos = raw.repos.flatMap((value): RepoConfig[] => {
      if (!value || typeof value !== "object") return [];
      const entry = value as Record<string, unknown>;
      if (typeof entry.repo !== "string" || typeof entry.token !== "string") return [];
      const config = { repo: entry.repo.trim(), token: entry.token.trim() };
      return config.repo || config.token ? [config] : [];
    });
  } else if (!("repos" in raw) && typeof raw.repo === "string" && typeof raw.token === "string") {
    const config = { repo: raw.repo.trim(), token: raw.token.trim() };
    if (config.repo || config.token) repos.push(config);
  }

  return {
    repos,
    pollIntervalMinutes: interval,
    fullSyncIntervalMinutes: fullInterval,
    copyTemplate:
      typeof raw.copyTemplate === "string" ? raw.copyTemplate : DEFAULT_SETTINGS.copyTemplate,
  };
}

export function isValidRepoConfig(config: RepoConfig): boolean {
  return config.token.length > 0 && config.repo.includes("/");
}
