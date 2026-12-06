import { issueKey, type Model, type Ticket } from "./model";

/**
 * All modes draw the force-directed graph: hybrid adds the actionability list beside it;
 * aquarium is the same graph with a current and swimming maps, always animated.
 */
export type ViewMode = "graph" | "hybrid" | "aquarium";

/** The completed-maps toggle: hidden, shown beside open maps, or shown alone. */
export type CompletedMapsMode = "hide" | "show" | "only";

export interface ViewFilters {
  selectedMapKey: string | null;
  showCompletedMaps: boolean;
  /** Show only completed maps (implies showCompletedMaps). */
  onlyCompletedMaps?: boolean;
  /** Closed maps to show even when completed maps are hidden (a just-closed map's send-off). */
  keepMaps?: ReadonlySet<string>;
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
  const maps = [...visibleMaps];
  const orphans = selectedMapKey || filters.onlyCompletedMaps ? [] : [...model.orphans];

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
