import { issueKey, type Model, type Ticket } from "./model";

/**
 * All modes draw the force-directed graph: hybrid adds the actionability list beside it;
 * aquarium is the same graph with a current and swimming maps, always animated.
 */
export type ViewMode = "graph" | "hybrid" | "aquarium";

/** The completed-maps toggle: hidden, shown beside open maps, or shown alone. */
export type CompletedMapsMode = "hide" | "show" | "only";

/** Codefish "death": issues untouched for longer than this leave the aquarium. */
export type DeathUnit = "days" | "weeks" | "months" | "years";
export interface DeathRange {
  amount: number;
  unit: DeathUnit;
}
export const DEFAULT_DEATH_RANGE: DeathRange = { amount: 1, unit: "years" };

export function parseDeathUnit(value: string | null): DeathUnit | null {
  return value === "days" || value === "weeks" || value === "months" || value === "years"
    ? value
    : null;
}

/** Epoch ms before which an issue counts as dead, counting back from `now` by calendar units. */
export function deathCutoff(range: DeathRange, now: number): number {
  const date = new Date(now);
  const n = Math.max(1, Math.floor(range.amount));
  if (range.unit === "days") date.setDate(date.getDate() - n);
  else if (range.unit === "weeks") date.setDate(date.getDate() - 7 * n);
  else if (range.unit === "months") date.setMonth(date.getMonth() - n);
  else date.setFullYear(date.getFullYear() - n);
  return date.getTime();
}

export interface ViewFilters {
  selectedMapKey: string | null;
  showCompletedMaps: boolean;
  /** Show only completed maps (implies showCompletedMaps). */
  onlyCompletedMaps?: boolean;
  /** Closed maps to show even when completed maps are hidden (a just-closed map's send-off). */
  keepMaps?: ReadonlySet<string>;
  /** Drop closed tickets closed before this epoch ms, and maps left with none (aquarium death). */
  deathCutoff?: number;
}

export interface ViewProjection {
  model: Model;
  selectedMapKey: string | null;
}

export interface ActionabilityGroup {
  label: "Takeable" | "Claimed" | "Blocked" | "Specs" | "Resolved";
  tickets: Ticket[];
}

export function parseViewMode(value: string | null): ViewMode | null {
  return value === "graph" || value === "hybrid" || value === "aquarium" ? value : null;
}

export function projectView(model: Model, filters: ViewFilters): ViewProjection {
  const eligibleMaps = filters.onlyCompletedMaps
    ? model.maps.filter((map) => map.issue.state === "closed")
    : filters.showCompletedMaps
    ? model.maps
    : model.maps.filter(
        (map) =>
          map.issue.state === "open" ||
          (filters.keepMaps?.has(issueKey(map.repo, map.issue.number)) ?? false),
      );
  const focusedMap = filters.selectedMapKey
    ? eligibleMaps.find(
        (map) => issueKey(map.repo, map.issue.number) === filters.selectedMapKey,
      )
    : undefined;
  const selectedMapKey = focusedMap
    ? issueKey(focusedMap.repo, focusedMap.issue.number)
    : null;
  const visibleMaps = focusedMap ? [focusedMap] : eligibleMaps;
  let maps = [...visibleMaps];
  let orphans = selectedMapKey || filters.onlyCompletedMaps ? [] : [...model.orphans];
  const cutoff = filters.deathCutoff;
  // A closed node past the cutoff is not drawn; open nodes always are. A map with no remaining
  // nodes is not drawn either, whatever its own dates say.
  if (cutoff !== undefined) {
    const alive = (ticket: Ticket): boolean => {
      const closedAt = ticket.issue.closed_at ? Date.parse(ticket.issue.closed_at) : NaN;
      return Number.isNaN(closedAt) || closedAt >= cutoff;
    };
    orphans = orphans.filter(alive);
    maps = maps.flatMap((map) => {
      const tickets = map.tickets.filter(alive);
      if (tickets.length === 0) return [];
      if (tickets.length === map.tickets.length) return [map];
      return [{ ...map, tickets, layers: map.layers.map((layer) => layer.filter(alive)).filter((layer) => layer.length > 0) }];
    });
  }

  return {
    selectedMapKey,
    model: { ...model, maps, orphans },
  };
}

export function groupTicketsByActionability(all: Ticket[]): ActionabilityGroup[] {
  // Open specs are containers, not work: they get their own group.
  const openSpecs = all.filter((t) => t.type === "spec" && t.issue.state === "open");
  const tickets = all.filter((t) => !(t.type === "spec" && t.issue.state === "open"));
  return [
    { label: "Takeable", tickets: tickets.filter((ticket) => ticket.frontier) },
    {
      label: "Claimed",
      tickets: tickets.filter(
        (ticket) =>
          ticket.issue.state === "open" &&
          !ticket.frontier &&
          !ticket.unverified &&
          ticket.openBlockers.length === 0,
      ),
    },
    {
      label: "Blocked",
      tickets: tickets.filter(
        (ticket) =>
          ticket.issue.state === "open" &&
          (ticket.openBlockers.length > 0 || ticket.unverified),
      ),
    },
    { label: "Specs", tickets: openSpecs },
    { label: "Resolved", tickets: tickets.filter((ticket) => ticket.issue.state === "closed") },
  ];
}
