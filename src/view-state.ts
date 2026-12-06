import { issueKey, type Model, type Ticket } from "./model";

export type ViewMode = "graph" | "tree" | "list" | "hybrid" | "aquarium";

/**
 * Modes that draw the force-directed graph (hybrid = graph + actionability list; aquarium = the
 * same graph with a current and swimming maps, always animated).
 */
export function isGraphMode(mode: ViewMode): boolean {
  return mode === "graph" || mode === "hybrid" || mode === "aquarium";
}

export interface ViewFilters {
  selectedMapKey: string | null;
  showCompletedMaps: boolean;
  incompleteTicketsOnly: boolean;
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
  return value === "graph" ||
    value === "tree" ||
    value === "list" ||
    value === "hybrid" ||
    value === "aquarium"
    ? value
    : null;
}

export function projectView(model: Model, filters: ViewFilters): ViewProjection {
  const eligibleMaps = filters.showCompletedMaps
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
  const maps = filters.incompleteTicketsOnly
    ? visibleMaps.map((map) => ({
        ...map,
        tickets: map.tickets.filter((ticket) => ticket.issue.state === "open"),
        layers: map.layers
          .map((layer) => layer.filter((ticket) => ticket.issue.state === "open"))
          .filter((layer) => layer.length > 0),
      }))
    : [...visibleMaps];
  const orphans = selectedMapKey
    ? []
    : filters.incompleteTicketsOnly
      ? model.orphans.filter((ticket) => ticket.issue.state === "open")
      : [...model.orphans];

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
