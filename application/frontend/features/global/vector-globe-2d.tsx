"use client";
import { useMemo } from "react";
import type {
  GlobalFinancialHub,
  GlobalHubSession,
} from "../../../backend/services/market-data/exchanges";
import {
  MACRO_TRANSMISSION_HUBS,
  SUPPLY_CHOKEPOINTS,
  type EventPulseSignal,
  type HandoffReplayStage,
  type MacroExposureSummary,
  type MacroTransmissionHub,
  type SupplyChokepoint,
} from "../../../backend/engines/macro-exposure";

export type HubSessionSummary = {
  hub: GlobalFinancialHub;
  session: GlobalHubSession;
};

type Props = {
  hubSessions: readonly HubSessionSummary[];
  activeHubId: string;
  selectedChokepointId: string | null;
  showArcs?: boolean;
  eventPulse: readonly EventPulseSignal[];
  handoffStage: HandoffReplayStage | null;
  handoffPlaying: boolean;
  reducedMotion: boolean;
  myExposureActive: boolean;
  exposure: MacroExposureSummary | null;
  onSelectHub: (hub: GlobalFinancialHub) => void;
  onSelectTransmission: (tx: MacroTransmissionHub) => void;
  onSelectChokepoint: (cp: SupplyChokepoint) => void;
};

const WIDTH = 960;
const HEIGHT = 460;

function projectEquirect(lat: number, lon: number): { x: number; y: number } {
  const clampedLat = Math.max(-75, Math.min(82, lat));
  const clampedLon = Math.max(-180, Math.min(180, lon));
  const x = ((clampedLon + 180) / 360) * WIDTH;
  const y = ((82 - clampedLat) / 157) * HEIGHT;
  return {
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
  };
}

// Matte-black institutional vector silhouettes (zero external tiles or imagery).
const CONTINENT_PATHS: readonly { id: string; d: string; highlight?: boolean }[] = [
  {
    id: "north-america",
    d: "M74,64 L132,48 L216,54 L274,78 L286,104 L256,142 L236,162 L214,174 L196,204 L182,216 L160,196 L142,164 L118,136 L98,108 L64,90 Z",
  },
  {
    id: "greenland",
    d: "M294,28 L352,24 L374,48 L354,76 L316,74 Z",
  },
  {
    id: "south-america",
    d: "M212,222 L256,228 L302,260 L316,294 L294,344 L268,386 L248,414 L234,394 L230,336 L216,282 L204,248 Z",
  },
  {
    id: "europe",
    d: "M446,62 L494,48 L548,54 L568,78 L546,112 L526,124 L492,130 L464,124 L444,108 L434,86 Z",
  },
  {
    id: "africa",
    d: "M442,146 L502,144 L554,162 L582,202 L588,248 L566,304 L538,348 L510,354 L492,316 L484,268 L452,238 L430,202 L428,168 Z",
  },
  {
    id: "asia",
    d: "M554,56 L664,46 L768,54 L858,76 L878,102 L848,136 L816,158 L792,194 L758,218 L734,202 L714,226 L690,236 L662,216 L632,194 L594,174 L564,152 L546,118 Z",
  },
  {
    id: "india-subcontinent",
    d: "M658,166 L694,168 L712,194 L694,228 L678,244 L664,218 L652,192 Z",
    highlight: true,
  },
  {
    id: "japan-arc",
    d: "M836,126 L852,120 L858,138 L844,152 L832,148 Z",
  },
  {
    id: "southeast-islands",
    d: "M746,244 L782,248 L804,266 L772,272 L742,262 Z",
  },
  {
    id: "australia",
    d: "M780,300 L842,294 L878,322 L876,364 L836,382 L788,370 L768,338 Z",
  },
];

type LabelPlacement = {
  dx: number;
  dy: number;
  anchor: "start" | "middle" | "end";
  pulseDx: number;
  pulseDy: number;
  displayLabel: string;
};

// Carefully spaced label placements across 960x460 so zero pin boxes overlap.
const HUB_LABEL_PLACEMENTS: Readonly<Record<string, LabelPlacement>> = {
  "hub-new-york": {
    dx: -12,
    dy: -7,
    anchor: "end",
    pulseDx: -12,
    pulseDy: 14,
    displayLabel: "New York",
  },
  "hub-london": {
    dx: -12,
    dy: -12,
    anchor: "end",
    pulseDx: -12,
    pulseDy: -29,
    displayLabel: "London / EU",
  },
  "hub-mumbai": {
    dx: 0,
    dy: 22,
    anchor: "middle",
    pulseDx: 0,
    pulseDy: 39,
    displayLabel: "Mumbai",
  },
  "hub-tokyo": {
    dx: -10,
    dy: -15,
    anchor: "end",
    pulseDx: -10,
    pulseDy: -32,
    displayLabel: "Tokyo",
  },
  "hub-singapore": {
    dx: 12,
    dy: 10,
    anchor: "start",
    pulseDx: 12,
    pulseDy: 27,
    displayLabel: "Singapore",
  },
};

const CHOKEPOINT_LABEL_PLACEMENTS: Readonly<
  Record<
    string,
    {
      pinDx: number;
      pinDy: number;
      labelDx: number;
      labelDy: number;
      anchor: "start" | "middle" | "end";
      pulseDx: number;
      pulseDy: number;
      shortText: string;
    }
  >
> = {
  "chokepoint-hormuz": {
    pinDx: 0,
    pinDy: 0,
    labelDx: 0,
    labelDy: -16,
    anchor: "middle",
    pulseDx: 0,
    pulseDy: -33,
    shortText: "Hormuz · Crude",
  },
  "chokepoint-suez": {
    pinDx: 0,
    pinDy: 0,
    labelDx: -12,
    labelDy: 15,
    anchor: "end",
    pulseDx: -12,
    pulseDy: 31,
    shortText: "Suez · Freight",
  },
  "chokepoint-lme": {
    pinDx: 16,
    pinDy: 16,
    labelDx: 11,
    labelDy: 4,
    anchor: "start",
    pulseDx: 11,
    pulseDy: 20,
    shortText: "LME · Metals",
  },
  "chokepoint-taiwan": {
    pinDx: 0,
    pinDy: 0,
    labelDx: 11,
    labelDy: 11,
    anchor: "start",
    pulseDx: 11,
    pulseDy: 27,
    shortText: "Taiwan · Tech",
  },
};

function arcPath(
  a: { x: number; y: number },
  b: { x: number; y: number },
  lift = 42,
): string {
  const mx = Math.round(((a.x + b.x) / 2) * 10) / 10;
  const my = Math.round((Math.min(a.y, b.y) - lift) * 10) / 10;
  return `M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`;
}

export default function VectorGlobe2D({
  hubSessions,
  activeHubId,
  selectedChokepointId,
  showArcs = true,
  eventPulse,
  handoffStage,
  handoffPlaying,
  reducedMotion,
  myExposureActive,
  exposure,
  onSelectHub,
  onSelectTransmission,
  onSelectChokepoint,
}: Props) {
  const hubById = useMemo(
    () => new Map(hubSessions.map((h) => [h.hub.id, h])),
    [hubSessions],
  );
  const pulseByHub = useMemo(
    () => new Map(eventPulse.map((p) => [p.hubId, p])),
    [eventPulse],
  );
  const mumbaiPt = useMemo(() => {
    const m = hubById.get("hub-mumbai")?.hub;
    return projectEquirect(m?.lat ?? 19.07, m?.lon ?? 72.88);
  }, [hubById]);

  const pointById = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    for (const { hub } of hubSessions) {
      map.set(hub.id, projectEquirect(hub.lat, hub.lon));
    }
    for (const cp of SUPPLY_CHOKEPOINTS) {
      const base = projectEquirect(cp.lat, cp.lon);
      const off = CHOKEPOINT_LABEL_PLACEMENTS[cp.id];
      map.set(cp.id, {
        x: base.x + (off?.pinDx ?? 0),
        y: base.y + (off?.pinDy ?? 0),
      });
    }
    return map;
  }, [hubSessions]);

  const activeLegPath = useMemo(() => {
    if (!handoffStage || !handoffStage.fromHubId) return null;
    const fromPt = pointById.get(handoffStage.fromHubId);
    const toPt = pointById.get(handoffStage.toHubId);
    if (!fromPt || !toPt) return null;
    if (handoffStage.fromHubId === handoffStage.toHubId) return null;
    return arcPath(fromPt, toPt, 54);
  }, [handoffStage, pointById]);

  // Render 5 distinct labelled global financial hubs on the 2D canvas
  // (Frankfurt shares the London/EU corridor label to guarantee zero 24px overlap)
  const labelledHubs = useMemo(
    () => hubSessions.filter((h) => h.hub.id !== "hub-frankfurt"),
    [hubSessions],
  );
  const frankfurtEntry = hubById.get("hub-frankfurt") ?? null;

  return (
    <div
      className="ve-vector-globe-shell p4-vector-globe-shell"
      data-globe-renderer="2d-vector"
      data-exposure-active={myExposureActive ? "1" : "0"}
      data-handoff-stage={handoffStage ? handoffStage.id : "idle"}
      aria-label="2D Vector Macro Globe showing Global-to-India transmission arcs and supply chokepoints"
    >
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="ve-vector-globe-svg p4-vector-globe-svg"
        role="img"
        aria-label="Global-to-India Macro Ripple Map with financial hubs, transmission arcs, and 4 supply chokepoints"
      >
        <defs>
          <radialGradient id="ss-vec-bg" cx="56%" cy="46%" r="66%">
            <stop offset="0%" stopColor="#0E1218" />
            <stop offset="60%" stopColor="#07080B" />
            <stop offset="100%" stopColor="#020304" />
          </radialGradient>
          <filter id="p4-arc-glow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="2.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <rect x="0" y="0" width={WIDTH} height={HEIGHT} fill="url(#ss-vec-bg)" />

        {/* Subtle 1px matte-black institutional lat/lon graticule */}
        <g stroke="#171E28" strokeWidth="0.7" opacity="0.72">
          {[-45, -15, 0, 15, 30, 45, 60].map((lat) => {
            const { y } = projectEquirect(lat, 0);
            return (
              <line
                key={`lat-${lat}`}
                x1="0"
                y1={y}
                x2={WIDTH}
                y2={y}
                strokeDasharray={lat === 0 ? "4 4" : undefined}
                stroke={lat === 0 ? "#243040" : "#171E28"}
              />
            );
          })}
          {[-120, -60, 0, 60, 120].map((lon) => {
            const { x } = projectEquirect(0, lon);
            return (
              <line
                key={`lon-${lon}`}
                x1={x}
                y1="0"
                x2={x}
                y2={HEIGHT}
              />
            );
          })}
        </g>

        {/* Vector Continents (India Subcontinent highlighted as destination hub) */}
        <g>
          {CONTINENT_PATHS.map((c) => (
            <path
              key={c.id}
              d={c.d}
              fill={c.highlight ? "#132230" : "#0F1319"}
              stroke={c.highlight ? "#3B6E8C" : "#222A36"}
              strokeWidth={c.highlight ? "1.15" : "0.9"}
              strokeLinejoin="round"
            />
          ))}
        </g>

        {/* 4.2 Global-to-India 1px Glowing Transmission Arcs */}
        {showArcs && (
          <g className="p4-transmission-arcs" fill="none">
            {MACRO_TRANSMISSION_HUBS.map((tx) => {
              const startPt =
                pointById.get(tx.hubId) ?? projectEquirect(tx.lat, tx.lon);
              const d = arcPath(
                startPt,
                mumbaiPt,
                tx.id === "tx-new-york" ? 64 : tx.id === "tx-middle-east-hormuz" ? 26 : 44,
              );
              const isSelected =
                activeHubId === tx.hubId ||
                selectedChokepointId === tx.hubId ||
                (tx.id === "tx-london-frankfurt" && activeHubId === "hub-frankfurt") ||
                (tx.id === "tx-tokyo-singapore" && activeHubId === "hub-tokyo");
              const expIntensity =
                myExposureActive && exposure
                  ? (exposure.hubIntensity[tx.hubId] ?? 0)
                  : 0;
              const dimmedByExposure =
                myExposureActive && exposure && exposure.symbolCount > 0 && expIntensity === 0;
              const strokeWidth = isSelected
                ? 2.1
                : expIntensity > 0
                  ? 1.2 + expIntensity * 1.8
                  : 1.1;
              const strokeOpacity = dimmedByExposure
                ? 0.16
                : isSelected
                  ? 0.96
                  : expIntensity > 0
                    ? 0.55 + expIntensity * 0.45
                    : 0.58;
              return (
                <g
                  key={tx.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`${tx.label} to Mumbai transmission corridor: ${tx.indiaSectors.join(", ")}`}
                  data-transmission-arc={tx.id}
                  style={{ cursor: "pointer" }}
                  onClick={() => onSelectTransmission(tx)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectTransmission(tx);
                    }
                  }}
                >
                  {/* Generous invisible hit area for effortless tap/click */}
                  <path d={d} stroke="transparent" strokeWidth="14" />
                  <path
                    d={d}
                    stroke={tx.arcColor}
                    strokeWidth={strokeWidth}
                    strokeOpacity={strokeOpacity}
                    strokeDasharray={isSelected || expIntensity > 0 ? undefined : "4 4"}
                    filter={isSelected || expIntensity >= 0.25 ? "url(#p4-arc-glow)" : undefined}
                  />
                </g>
              );
            })}
            {/* Secondary Tokyo -> Singapore Asia handoff feeder arc */}
            {pointById.get("hub-tokyo") && pointById.get("hub-singapore") && (
              <path
                d={arcPath(
                  pointById.get("hub-tokyo")!,
                  pointById.get("hub-singapore")!,
                  24,
                )}
                stroke="#A78BFA"
                strokeWidth="1"
                strokeOpacity={
                  myExposureActive && exposure && exposure.symbolCount > 0
                    ? Math.max(0.18, exposure.hubIntensity["hub-tokyo"] ?? 0.18)
                    : 0.45
                }
                strokeDasharray="3 4"
              />
            )}
          </g>
        )}

        {/* 4.3 Active 8:45 AM Handoff Chronological Baton-Pass Leg */}
        {handoffStage && activeLegPath && (
          <g className="p4-handoff-leg" fill="none" pointerEvents="none">
            <path
              d={activeLegPath}
              stroke="#6EE7B7"
              strokeWidth="2.4"
              strokeOpacity="0.95"
              filter="url(#p4-arc-glow)"
              className={
                handoffPlaying && !reducedMotion
                  ? "p4-handoff-arc-animated"
                  : undefined
              }
            />
          </g>
        )}

        {/* Subtle Frankfurt linked node (paired into London / EU label to prevent 24px text collision) */}
        {frankfurtEntry && (() => {
          const fPt = projectEquirect(
            frankfurtEntry.hub.lat,
            frankfurtEntry.hub.lon,
          );
          const lPt = pointById.get("hub-london");
          return (
            <g
              role="button"
              tabIndex={0}
              aria-label="Frankfurt (Xetra / ECB) — linked to London / EU corridor"
              style={{ cursor: "pointer" }}
              onClick={() => onSelectHub(frankfurtEntry.hub)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectHub(frankfurtEntry.hub);
                }
              }}
            >
              {lPt && (
                <line
                  x1={lPt.x}
                  y1={lPt.y}
                  x2={fPt.x}
                  y2={fPt.y}
                  stroke="#94A3B8"
                  strokeWidth="0.9"
                  strokeOpacity="0.5"
                />
              )}
              <circle
                cx={fPt.x}
                cy={fPt.y}
                r="3"
                fill="#CBD5E1"
                stroke="#05070A"
                strokeWidth="1"
              />
            </g>
          );
        })()}

        {/* 4.4 Four Fixed Supply Chokepoints (Hormuz, Suez, LME, Taiwan/Shenzhen) */}
        {SUPPLY_CHOKEPOINTS.map((cp) => {
          const pt = pointById.get(cp.id) ?? projectEquirect(cp.lat, cp.lon);
          const layout = CHOKEPOINT_LABEL_PLACEMENTS[cp.id];
          const isSelected =
            selectedChokepointId === cp.id || activeHubId === cp.id;
          const pulse = pulseByHub.get(cp.id) ?? null;
          const expIntensity =
            myExposureActive && exposure
              ? (exposure.hubIntensity[cp.id] ?? 0)
              : 0;
          const color = isSelected || expIntensity > 0 ? "#F59E0B" : "#D9A441";
          const lx = pt.x + (layout?.labelDx ?? 10);
          const ly = pt.y + (layout?.labelDy ?? 0);
          const px = pt.x + (layout?.pulseDx ?? 0);
          const py = pt.y + (layout?.pulseDy ?? -24);
          return (
            <g
              key={cp.id}
              role="button"
              tabIndex={0}
              data-chokepoint-pin={cp.id}
              aria-label={`${cp.name} (${cp.commodityTag} chokepoint)`}
              style={{ cursor: "pointer" }}
              onClick={() => onSelectChokepoint(cp)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectChokepoint(cp);
                }
              }}
            >
              {(isSelected || pulse || expIntensity >= 0.25) && (
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isSelected ? 11 : 9}
                  fill="none"
                  stroke={color}
                  strokeWidth="1.1"
                  opacity="0.7"
                  className={
                    pulse && !reducedMotion ? "p4-event-pulse-ring" : undefined
                  }
                />
              )}
              {/* Crisp diamond marker for supply chokepoints */}
              <polygon
                points={`${pt.x},${pt.y - 5.2} ${pt.x + 5.2},${pt.y} ${pt.x},${pt.y + 5.2} ${pt.x - 5.2},${pt.y}`}
                fill={color}
                stroke="#05070A"
                strokeWidth="1.2"
              />
              <text
                x={lx}
                y={ly}
                textAnchor={layout?.anchor ?? "start"}
                fill={isSelected ? "#FEF3C7" : "#D4B87A"}
                fontSize="10.2"
                fontWeight={isSelected ? "700" : "600"}
                data-pin-label={cp.id}
                style={{
                  fontFamily: "var(--font-sans, system-ui, sans-serif)",
                  paintOrder: "stroke",
                  stroke: "#05070A",
                  strokeWidth: "3px",
                  strokeLinejoin: "round",
                }}
              >
                {layout?.shortText ?? cp.shortLabel}
              </text>
              {pulse && (
                <text
                  x={px}
                  y={py}
                  textAnchor={layout?.anchor ?? "middle"}
                  fill="#FDE68A"
                  fontSize="9.4"
                  fontWeight="600"
                  data-pulse-pill={cp.id}
                  style={{
                    fontFamily: "var(--font-mono, ui-monospace, monospace)",
                    paintOrder: "stroke",
                    stroke: "#05070A",
                    strokeWidth: "3px",
                    strokeLinejoin: "round",
                  }}
                >
                  {pulse.pillLabel}
                </text>
              )}
            </g>
          );
        })}

        {/* Primary Global Financial Hubs (New York, London/EU, Mumbai, Tokyo, Singapore) */}
        {labelledHubs.map(({ hub, session }) => {
          const pt = pointById.get(hub.id) ?? projectEquirect(hub.lat, hub.lon);
          const layout = HUB_LABEL_PLACEMENTS[hub.id];
          const isHandoffActive = handoffStage?.activeHubId === hub.id;
          const active = hub.id === activeHubId || isHandoffActive;
          const pulse = pulseByHub.get(hub.id) ?? null;
          const expIntensity =
            myExposureActive && exposure
              ? (exposure.hubIntensity[hub.id] ?? 0)
              : 0;
          const dotColor =
            hub.id === "hub-mumbai"
              ? "#42CF91"
              : session.state === "OPEN"
                ? "#42CF91"
                : session.state === "PRE_MARKET" ||
                    session.state === "CLOSING"
                  ? "#F59E0B"
                  : "#76C0FF";
          const lx = pt.x + (layout?.dx ?? 10);
          const ly = pt.y + (layout?.dy ?? -6);
          const px = pt.x + (layout?.pulseDx ?? 10);
          const py = pt.y + (layout?.pulseDy ?? 14);
          return (
            <g
              key={hub.id}
              role="button"
              tabIndex={0}
              data-hub-pin={hub.id}
              aria-label={`${layout?.displayLabel ?? hub.city} (${hub.exchangeLabel}) — ${session.label}`}
              style={{ cursor: "pointer" }}
              onClick={() => onSelectHub(hub)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectHub(hub);
                }
              }}
            >
              {(active || pulse || expIntensity >= 0.25) && (
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isHandoffActive ? 14 : active ? 11.5 : 10}
                  fill="none"
                  stroke={isHandoffActive ? "#6EE7B7" : dotColor}
                  strokeWidth={isHandoffActive ? "1.6" : "1.15"}
                  opacity="0.78"
                  className={
                    (pulse || isHandoffActive) && !reducedMotion
                      ? "p4-event-pulse-ring"
                      : undefined
                  }
                />
              )}
              <circle
                cx={pt.x}
                cy={pt.y}
                r={hub.id === "hub-mumbai" ? 6.2 : active ? 5.6 : 4.5}
                fill={dotColor}
                stroke="#040608"
                strokeWidth="1.5"
              />
              <text
                x={lx}
                y={ly}
                textAnchor={layout?.anchor ?? "start"}
                fill={active ? "#F4F7FA" : "#D6DFEA"}
                fontSize={hub.id === "hub-mumbai" ? "11.5" : "10.8"}
                fontWeight={active || hub.id === "hub-mumbai" ? "700" : "600"}
                data-pin-label={hub.id}
                style={{
                  fontFamily: "var(--font-sans, system-ui, sans-serif)",
                  paintOrder: "stroke",
                  stroke: "#05070A",
                  strokeWidth: "3.2px",
                  strokeLinejoin: "round",
                }}
              >
                {layout?.displayLabel ?? hub.city}
              </text>
              {pulse && (
                <text
                  x={px}
                  y={py}
                  textAnchor={layout?.anchor ?? "start"}
                  fill="#6EE7B7"
                  fontSize="9.4"
                  fontWeight="600"
                  data-pulse-pill={hub.id}
                  style={{
                    fontFamily: "var(--font-mono, ui-monospace, monospace)",
                    paintOrder: "stroke",
                    stroke: "#05070A",
                    strokeWidth: "3px",
                    strokeLinejoin: "round",
                  }}
                >
                  {pulse.pillLabel}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
