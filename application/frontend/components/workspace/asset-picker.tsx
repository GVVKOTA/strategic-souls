"use client";
import { useEffect, useId, useMemo, useState } from "react";
import {
  scoreCanonicalInstrument,
  type SearchableInstrument,
} from "../../../backend/services/market-data/instrument-registry";
import { api, Modal } from "./shared";
export type CatalogInstrument = SearchableInstrument & {
  category: string;
  inWatchlist: boolean;
};
const CATEGORIES = [
  "All",
  "Stocks",
  "Indices",
  "Sectors",
  "Commodities",
  "Forex",
  "ETFs",
  "Watchlist",
];
export function useAssetCatalog(enabled: boolean) {
  const [instruments, setInstruments] = useState<CatalogInstrument[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) setLoading(true);
    });
    void api<{ instruments: CatalogInstrument[] }>(
      "/api/compare?catalog=1",
      undefined,
      { signal: controller.signal },
    )
      .then((value) => {
        if (!controller.signal.aborted) setInstruments(value.instruments);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError(
            "Instrument catalog unavailable. Reopen this tool to retry.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [enabled]);
  return { instruments, error, loading };
}
export function formatCompactAssetLabel(
  selected: CatalogInstrument | undefined,
  value: string,
): string {
  if (value === "ECB:USDINR") return "USD/INR (ECB)";
  if (value === "ECB:EURINR") return "EUR/INR (ECB)";
  if (value === "ECB:EURUSD") return "EUR/USD (ECB)";
  if (value === "ECB:GBPINR") return "GBP/INR (ECB)";
  if (value === "ECB:JPYINR") return "JPY/INR (ECB)";
  if (!selected) return value.split(":").at(-1) || value;
  const name = selected.name;
  if (name.length <= 24) return name;
  if (selected.label && selected.label.length <= 24) {
    return selected.market
      ? `${selected.label} (${selected.market})`
      : selected.label;
  }
  return name
    .replace(/\bUS Dollar \/ Indian Rupee\b/i, "USD/INR")
    .replace(/\bEuro \/ Indian Rupee\b/i, "EUR/INR")
    .replace(/\bEuro \/ US Dollar\b/i, "EUR/USD")
    .replace(/\bLimited\b|\bLtd\.?\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}
export function AssetPicker({
  label,
  value,
  onChange,
  instruments,
  onlySectors = false,
  placeholder = "Choose or type to search instrument…",
}: {
  label: string;
  value: string;
  onChange: (id: string) => void;
  instruments: CatalogInstrument[];
  onlySectors?: boolean;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [triggerDraft, setTriggerDraft] = useState("");
  const [category, setCategory] = useState("All");
  const [visible, setVisible] = useState(30);
  const queryId = useId();
  const triggerId = useId();
  const selected = instruments.find((item) => item.id === value);
  const compactDisplay = formatCompactAssetLabel(selected, value);
  const source = useMemo(
    () =>
      instruments.filter((item) => !onlySectors || item.category === "Sectors"),
    [instruments, onlySectors],
  );
  const results = useMemo(
    () =>
      source
        .filter(
          (item) =>
            category === "All" ||
            (category === "Watchlist"
              ? item.inWatchlist
              : item.category === category),
        )
        .map((item) => ({ item, score: scoreCanonicalInstrument(query, item) }))
        .filter(({ score }) => score > 0)
        .sort(
          (a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name),
        ),
    [source, query, category],
  );
  const categories = CATEGORIES.filter(
    (item) =>
      item === "All" ||
      source.some((row) =>
        item === "Watchlist" ? row.inWatchlist : row.category === item,
      ),
  );
  const openWithQuery = (initialQuery: string) => {
    setQuery(initialQuery);
    setCategory("All");
    setVisible(30);
    setOpen(true);
  };
  return (
    <div
      style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}
    >
      <label
        htmlFor={triggerId}
        className="x1-caption"
        style={{
          fontSize: "0.84rem",
          fontWeight: 500,
          color: "#9BA3AE",
          lineHeight: 1.3,
        }}
      >
        {label}
      </label>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input
          id={triggerId}
          type="text"
          aria-haspopup="dialog"
          aria-label={label + ": " + (selected?.name ?? value ?? "")}
          title={selected?.name ?? value}
          placeholder={compactDisplay || placeholder}
          value={open ? query : triggerDraft}
          onChange={(event) => {
            const next = event.target.value;
            setTriggerDraft(next);
            openWithQuery(next);
          }}
          onFocus={() => {
            if (!open && triggerDraft.trim()) {
              openWithQuery(triggerDraft);
            }
          }}
          onClick={() => openWithQuery(triggerDraft)}
          style={{
            width: "100%",
            height: 44,
            minHeight: 44,
            paddingInline: 12,
            borderRadius: 8,
            border: "1px solid #22262c",
            background: "#131518",
            color: "#f0efea",
            cursor: "text",
          }}
        />
      </div>
      {open && (
        <Modal
          title={label}
          onClose={() => {
            setOpen(false);
            setTriggerDraft("");
          }}
        >
          <div className="x1-form">
            <label htmlFor={queryId}>Search ticker, name or exchange</label>
            <input
              id={queryId}
              type="search"
              autoFocus
              value={query}
              placeholder="Search ticker, company name, or exchange…"
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                setOpen(false);
                setTriggerDraft("");
              }}
              onChange={(event) => {
                setQuery(event.target.value);
                setTriggerDraft(event.target.value);
                setVisible(30);
              }}
            />
            {!onlySectors && (
              <div className="x1-actions" aria-label="Asset categories">
                {categories.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className="x1-secondary"
                    aria-pressed={category === item}
                    onClick={() => {
                      setCategory(item);
                      setVisible(30);
                    }}
                  >
                    {item}
                  </button>
                ))}
              </div>
            )}
            <p className="x1-caption" role="status">
              {results.length}{" "}
              {results.length === 1 ? "instrument" : "instruments"}
            </p>
            <div
              className="x1-form ve-dark-scroll"
              style={{ maxHeight: "48dvh", overflowY: "auto" }}
            >
              {results.slice(0, visible).map(({ item }) => (
                <button
                  key={item.id}
                  type="button"
                  className="x1-secondary"
                  aria-pressed={value === item.id}
                  style={{
                    minHeight: 44,
                    textAlign: "left",
                    display: "grid",
                    justifyContent: "start",
                  }}
                  onClick={() => {
                    onChange(item.id);
                    setTriggerDraft("");
                    setQuery("");
                    setOpen(false);
                  }}
                >
                  <strong>{item.name}</strong>
                  <small>
                    {[
                      item.label ?? item.id.split(":").at(-1),
                      item.market,
                      item.currency,
                      item.expiry,
                      item.availabilityState === "ENTITLEMENT_REQUIRED"
                        ? "History access required"
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </button>
              ))}
              {visible < results.length && (
                <button
                  type="button"
                  className="x1-secondary"
                  onClick={() => setVisible(visible + 30)}
                >
                  Show more
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
