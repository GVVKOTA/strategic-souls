export type GlobalView =
  | "DASHBOARD"
  | "INTELLIGENCE"
  | "HEATMAP"
  | "GLOBE_FOCUS"
  | "PORTFOLIO"
  | "WATCHLISTS"
  | "MARKET_EXPLORER"
  | "COMPARE"
  | "MOVERS"
  | "PRICE_ALERTS";
export type IntelligenceSubView = "HEADLINES" | "CALENDAR" | "MARKET_VOX";
export type WorkspaceSubView =
  "WATCHLISTS" | "PORTFOLIO" | "LAB" | "PRICE_ALERTS";
export type SoulScanSubView = "quick" | "advanced" | "ai" | "draw" | "history";
type MenuItem = { id: GlobalView; label: string; sub?: IntelligenceSubView };
export const GLOBAL_SUB_TABS: readonly {
  id: GlobalView;
  sub?: IntelligenceSubView;
  label: string;
}[] = [
  { id: "DASHBOARD", label: "Overview" },
  { id: "HEATMAP", label: "Markets & Sectors" },
  { id: "GLOBE_FOCUS", label: "Macro Globe" },
  { id: "INTELLIGENCE", sub: "CALENDAR", label: "Calendar" },
];
export const SOUL_SCAN_SUB_TABS: readonly {
  id: SoulScanSubView;
  label: string;
}[] = [
  { id: "quick", label: "Quick Scan" },
  { id: "advanced", label: "Advanced Top-8" },
  { id: "ai", label: "AI Builder" },
  { id: "draw", label: "Pattern Draw" },
  { id: "history", label: "History" },
];
export const WORKSPACE_SUB_TABS: readonly {
  id: WorkspaceSubView;
  label: string;
}[] = [
  { id: "WATCHLISTS", label: "Watchlists" },
  { id: "PORTFOLIO", label: "Portfolio" },
  { id: "LAB", label: "Formula Lab" },
  { id: "PRICE_ALERTS", label: "Price Alerts" },
];
export const GLOBAL_MENU_ITEMS: readonly {
  label: string;
  items: readonly MenuItem[];
}[] = [
  {
    label: "Global",
    items: [
      { id: "DASHBOARD", label: "Overview" },
      { id: "HEATMAP", label: "Markets & Sectors" },
      { id: "GLOBE_FOCUS", label: "Macro Globe" },
      { id: "INTELLIGENCE", sub: "CALENDAR", label: "Calendar" },
    ],
  },
  {
    label: "Workspace",
    items: [
      { id: "WATCHLISTS", label: "Watchlists" },
      { id: "PORTFOLIO", label: "Portfolio" },
      { id: "PRICE_ALERTS", label: "Price Alerts" },
    ],
  },
];
export function parseGlobalViewParam(
  raw: string | null | undefined,
): GlobalView {
  switch (raw?.trim().toLowerCase().replaceAll("_", "-")) {
    case "intelligence":
    case "news":
    case "calendar":
    case "market-vox":
      return "INTELLIGENCE";
    case "heatmap":
    case "sectors":
    case "markets-sectors":
    case "market-explorer":
    case "market explorer":
    case "coverage":
    case "compare":
    case "asset-comparison":
    case "movers":
    case "breadth":
      return "HEATMAP";
    case "globe":
    case "globe-focus":
    case "macro-globe":
    case "strategic-globe":
      return "GLOBE_FOCUS";
    case "watchlist":
    case "watchlists":
      return "WATCHLISTS";
    case "portfolio":
      return "PORTFOLIO";
    case "price-alerts":
      return "PRICE_ALERTS";
    default:
      return "DASHBOARD";
  }
}
export function parseIntelligenceSubViewParam(
  raw: string | null | undefined,
): IntelligenceSubView {
  const tab = raw?.trim().toLowerCase().replaceAll("_", "-");
  if (tab === "headlines" || tab === "news") return "HEADLINES";
  if (tab === "calendar") return "CALENDAR";
  if (tab === "market-vox" || tab === "vox" || tab === "polls")
    return "MARKET_VOX";
  return "CALENDAR";
}
export function globalViewUrl(view: GlobalView, sub?: IntelligenceSubView) {
  const search = new URLSearchParams({ view: "global" });
  if (view !== "DASHBOARD")
    search.set("section", view.toLowerCase().replaceAll("_", "-"));
  if (view === "INTELLIGENCE" && sub)
    search.set("tab", sub.toLowerCase().replaceAll("_", "-"));
  return "/?" + search;
}
