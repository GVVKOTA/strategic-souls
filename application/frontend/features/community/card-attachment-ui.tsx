"use client";
import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  LineChart,
  Paperclip,
  Play,
  Search,
  X,
} from "lucide-react";
import type {
  MessageCardAttachment,
  ScanCardAttachment,
  StockCardAttachment,
} from "../../../backend/services/community/card-attachments";
import { NIFTY_50_UNIVERSE } from "../../../src/lib/nifty50-universe";
import type { ScanRun } from "../../components/workspace/shared";

export function MessageCardList({
  cards,
  onOpenAsset,
  onCloneScan,
}: {
  cards: readonly MessageCardAttachment[];
  onOpenAsset?: (symbol: string) => void;
  onCloneScan?: (formula: string, name?: string) => void;
}) {
  if (!cards.length) return null;
  return (
    <div className="ve-chat-cards-stack">
      {cards.map((card, idx) =>
        card.type === "stock" ? (
          <StockCardView
            key={`stk-${card.symbol}-${idx}`}
            card={card}
            onOpenAsset={onOpenAsset}
          />
        ) : (
          <ScanCardView
            key={`scn-${card.scanId ?? card.name}-${idx}`}
            card={card}
            onCloneScan={onCloneScan}
          />
        ),
      )}
    </div>
  );
}

function StockCardView({
  card,
  onOpenAsset,
}: {
  card: StockCardAttachment;
  onOpenAsset?: (symbol: string) => void;
}) {
  const shortSym = card.symbol.includes(":")
    ? card.symbol.split(":", 2)[1]
    : card.symbol;
  const pct =
    typeof card.changePct === "number" && Number.isFinite(card.changePct)
      ? `${card.changePct > 0 ? "+" : ""}${card.changePct.toFixed(2)}%`
      : null;
  const tone =
    typeof card.changePct === "number"
      ? card.changePct > 0
        ? "is-pos"
        : card.changePct < 0
          ? "is-neg"
          : ""
      : "";
  return (
    <button
      type="button"
      className="ve-msg-card ve-msg-stock-card"
      onClick={() => onOpenAsset?.(card.symbol)}
    >
      <div className="ve-msg-card-head">
        <span className="ve-msg-card-badge">
          <LineChart size={12} aria-hidden="true" />
          <span>Stock</span>
        </span>
        <span className="ve-msg-card-cta">
          Open Chart <ArrowUpRight size={12} aria-hidden="true" />
        </span>
      </div>
      <div className="ve-msg-stock-main">
        <div>
          <strong>{shortSym}</strong>
          <small>{card.name}</small>
        </div>
        <div className="ve-msg-stock-stats">
          {typeof card.close === "number" && (
            <strong>₹{card.close.toLocaleString("en-IN")}</strong>
          )}
          {pct && <span className={`ve-msg-delta ${tone}`}>{pct}</span>}
          {typeof card.rsi14 === "number" && (
            <span className="ve-msg-rsi-pill">
              RSI {Math.round(card.rsi14)}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

function ScanCardView({
  card,
  onCloneScan,
}: {
  card: ScanCardAttachment;
  onCloneScan?: (formula: string, name?: string) => void;
}) {
  return (
    <div className="ve-msg-card ve-msg-scan-card">
      <div className="ve-msg-card-head">
        <span className="ve-msg-card-badge is-scan">
          <Play size={11} aria-hidden="true" />
          <span>
            {card.matchCount > 0
              ? `Soul Scan · ${card.matchCount} match${card.matchCount === 1 ? "" : "es"}`
              : "Formula Blueprint"}
          </span>
        </span>
        {onCloneScan && (
          <button
            type="button"
            className="ve-msg-clone-btn"
            onClick={() => onCloneScan(card.formula, card.name)}
          >
            <Play size={11} aria-hidden="true" />
            <span>Clone to Scan</span>
          </button>
        )}
      </div>
      <strong className="ve-msg-scan-title">{card.name}</strong>
      <code className="ve-msg-scan-formula">{card.formula}</code>
      {card.topSymbols.length > 0 && (
        <div className="ve-msg-scan-syms">
          {card.topSymbols.slice(0, 3).map((sym) => (
            <span key={sym} className="ve-msg-sym-chip">
              {sym.includes(":") ? sym.split(":", 2)[1] : sym}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function CardAttachPicker({
  savedScans = [],
  attached,
  onAttach,
  disabled = false,
}: {
  savedScans?: readonly ScanRun[];
  attached: MessageCardAttachment | null;
  onAttach: (card: MessageCardAttachment | null) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"stock" | "scan">("stock");
  const [query, setQuery] = useState("");

  const filteredStocks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return NIFTY_50_UNIVERSE.filter(
      (s) =>
        !q ||
        s.symbol.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.sector.toLowerCase().includes(q),
    ).slice(0, 12);
  }, [query]);

  const filteredScans = useMemo(() => {
    const q = query.trim().toLowerCase();
    return savedScans
      .filter((scan) => Boolean(scan.payload.rule?.formula))
      .filter(
        (scan) =>
          !q ||
          scan.name.toLowerCase().includes(q) ||
          (scan.payload.rule?.formula ?? "").toLowerCase().includes(q),
      )
      .slice(0, 10);
  }, [savedScans, query]);

  return (
    <div className="ve-attach-picker-wrap">
      {attached && (
        <div className="ve-attached-preview-pill">
          <span>
            {attached.type === "stock"
              ? `Attached Stock: ${attached.symbol.includes(":") ? attached.symbol.split(":", 2)[1] : attached.symbol}`
              : `Attached Scan: ${attached.name}`}
          </span>
          <button
            type="button"
            aria-label="Remove attached card"
            onClick={() => onAttach(null)}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      )}
      <button
        type="button"
        className="ve-attach-trigger-btn"
        disabled={disabled}
        aria-expanded={open}
        aria-label="Attach Stock or Scan card"
        title="Attach Stock / Scan"
        onClick={() => setOpen((v) => !v)}
      >
        <Paperclip size={15} aria-hidden="true" />
        <span>Attach Stock / Scan</span>
      </button>
      {open && (
        <div
          className="ve-attach-popover"
          role="dialog"
          aria-label="Attach Stock or Scan card"
        >
          <div className="ve-attach-pop-head">
            <div className="ve-attach-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "stock"}
                className={tab === "stock" ? "is-active" : ""}
                onClick={() => setTab("stock")}
              >
                Stock (Nifty 50)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "scan"}
                className={tab === "scan" ? "is-active" : ""}
                onClick={() => setTab("scan")}
              >
                Saved Scan ({savedScans.length})
              </button>
            </div>
            <button
              type="button"
              className="x54-mini-close"
              aria-label="Close attachment picker"
              onClick={() => setOpen(false)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          <label className="ve-attach-search">
            <Search size={13} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                tab === "stock"
                  ? "Search Nifty 50 ticker or sector…"
                  : "Search saved scans…"
              }
            />
          </label>
          <div className="ve-attach-list">
            {tab === "stock" ? (
              filteredStocks.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className="ve-attach-option"
                  onClick={() => {
                    onAttach({
                      type: "stock",
                      symbol: st.id,
                      name: st.name,
                    });
                    setOpen(false);
                    setQuery("");
                  }}
                >
                  <strong>{st.symbol}</strong>
                  <span>
                    {st.name} · {st.sector}
                  </span>
                </button>
              ))
            ) : filteredScans.length > 0 ? (
              filteredScans.map((scan) => {
                const topSymbols = (scan.payload.results?.results ?? [])
                  .filter((r) => r.status === "PASS")
                  .slice(0, 3)
                  .map((r) => r.instrumentId);
                return (
                  <button
                    key={scan.id}
                    type="button"
                    className="ve-attach-option"
                    onClick={() => {
                      onAttach({
                        type: "scan",
                        scanId: scan.id,
                        name: scan.name,
                        formula: scan.payload.rule?.formula ?? "",
                        matchCount:
                          scan.payload.results?.matches ?? topSymbols.length,
                        topSymbols,
                      });
                      setOpen(false);
                      setQuery("");
                    }}
                  >
                    <strong>{scan.name}</strong>
                    <span>
                      {scan.payload.results?.matches ?? 0} matches ·{" "}
                      {(scan.payload.rule?.formula ?? "").slice(0, 48)}
                    </span>
                  </button>
                );
              })
            ) : (
              <p className="x1-caption" style={{ margin: "6px 4px" }}>
                No saved scans yet. Run a scan in Soul Scan to attach it here.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
