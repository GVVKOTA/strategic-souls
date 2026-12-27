"use client";
import { useEffect, useState } from "react";
import { Copy, Plus, MoveUp, MoveDown, Trash2, Info } from "lucide-react";
import {
  type RuleConditionOp,
  type RuleTree,
  type assessEvidence,
} from "../../../backend/services/research/research";
import { api, Panel, number, moment } from "../../components/workspace/shared";
import { EmpiricalProbabilityChart } from "./evidence-charts";
export function ResearchInfo({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <details className="x2-research-info">
      <summary aria-label={label}>
        <Info size={15} />
        <span>{label}</span>
      </summary>
      <div>{children}</div>
    </details>
  );
}
const fields = [
  ["close", "Latest close/reference"],
  ["sma20", "SMA (20)"],
  ["sma50", "SMA (50)"],
  ["sma200", "SMA (200)"],
  ["ema9", "EMA (9)"],
  ["ema20", "EMA (20)"],
  ["ema21", "EMA (21)"],
  ["ema50", "EMA (50)"],
  ["rsi14", "Wilder RSI (14)"],
  ["changepct", "Change (%)"],
  ["macd", "MACD (12,26)"],
  ["macdsignal", "MACD Signal (9)"],
  ["macdhist", "MACD Histogram"],
  ["bbupper20", "Bollinger Upper (20,2)"],
  ["bblower20", "Bollinger Lower (20,2)"],
  ["volume", "Volume"],
  ["volsma20", "Volume SMA (20)"],
  ["atr14", "ATR (14)"],
  ["adx14", "ADX (14)"],
  ["plusdi14", "+DI (14)"],
  ["minusdi14", "-DI (14)"],
  ["mfi14", "MFI (14)"],
  ["pe", "P/E"],
  ["pb", "P/B"],
  ["roe", "ROE (%)"],
  ["roce", "ROCE (%)"],
  ["revenuegrowth", "Revenue growth (%)"],
  ["debtequity", "Debt / equity"],
  ["openinterest", "Open interest"],
  ["iv", "IV (%)"],
  ["earningsindays", "Days to earnings"],
  ["yield10y", "10Y yield (%)"],
] as const;
const RULE_OPS: readonly [RuleConditionOp, string][] = [
  [">", ">"],
  [">=", ">="],
  ["<", "<"],
  ["<=", "<="],
  ["==", "=="],
  ["!=", "!="],
  ["crossesAbove", "Crosses above"],
  ["crossesBelow", "Crosses below"],
];
const leaf = (): RuleTree => ({
  kind: "condition",
  rule: { field: "close", op: ">", value: 0 },
});
export function RuleEditor({
  tree,
  onChange,
  path = "1",
  depth = 0,
  isNegated = false,
  onRemoveNegate,
}: {
  tree: RuleTree;
  onChange: (value: RuleTree) => void;
  path?: string;
  depth?: number;
  isNegated?: boolean;
  onRemoveNegate?: () => void;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  function reorder(from: number, to: number) {
    if (
      (tree.kind !== "ALL" && tree.kind !== "ANY") ||
      to < 0 ||
      to >= tree.children.length
    )
      return;
    const children = [...tree.children],
      item = children.splice(from, 1)[0];
    children.splice(to, 0, item);
    onChange({ ...tree, children });
  }
  return (
    <div className={"x2-rule-node x2-rule-" + tree.kind.toLowerCase()}>
      {tree.kind === "condition" ? (
        <div className="x2-condition-fields">
          <label>
            <span className="ss-rule-label">Indicator</span>
            <select
              aria-label={`Rule ${path} indicator`}
              value={tree.rule.field}
              onChange={(e) =>
                onChange({
                  ...tree,
                  rule: { ...tree.rule, field: e.target.value },
                })
              }
            >
              {fields.map(([value, label]) => (
                <option value={value} key={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="ss-rule-label">Comparison</span>
            <select
              value={tree.rule.op}
              aria-label={`Rule ${path} comparison`}
              onChange={(e) =>
                onChange({
                  ...tree,
                  rule: {
                    ...tree.rule,
                    op: e.target.value as RuleConditionOp,
                  },
                })
              }
            >
              {RULE_OPS.map(([op, label]) => (
                <option value={op} key={op}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {tree.rule.rightField ? (
            <>
              <label>
                <span className="ss-rule-label">Target</span>
                <select
                  aria-label={`Rule ${path} target indicator`}
                  value={tree.rule.rightField}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    if (nextVal === "__NUMBER__") {
                      const {
                        rightField: _removed,
                        rightMultiplier: _removedMult,
                        ...rest
                      } = tree.rule;
                      void _removed;
                      void _removedMult;
                      onChange({
                        ...tree,
                        rule: {
                          ...rest,
                          value: Number.isFinite(rest.value) ? rest.value : 0,
                        },
                      });
                    } else {
                      onChange({
                        ...tree,
                        rule: {
                          ...tree.rule,
                          rightField: nextVal,
                          ...(nextVal === "volsma20" &&
                          !tree.rule.rightMultiplier
                            ? { rightMultiplier: 1.5 }
                            : {}),
                        },
                      });
                    }
                  }}
                >
                  {fields.map(([value, label]) => (
                    <option value={value} key={value}>
                      {label}
                    </option>
                  ))}
                  <option value="__NUMBER__">Numeric threshold…</option>
                </select>
              </label>
              {(tree.rule.rightField === "volsma20" ||
                typeof tree.rule.rightMultiplier === "number") && (
                <label style={{ maxWidth: 96 }}>
                  <span className="ss-rule-label">Multiplier</span>
                  <input
                    type="number"
                    step="0.1"
                    min={0.1}
                    max={20}
                    aria-label={`Rule ${path} multiplier`}
                    value={
                      typeof tree.rule.rightMultiplier === "number" &&
                      Number.isFinite(tree.rule.rightMultiplier)
                        ? tree.rule.rightMultiplier
                        : 1
                    }
                    onChange={(e) => {
                      const parsed = Number(e.target.value);
                      onChange({
                        ...tree,
                        rule: {
                          ...tree.rule,
                          rightMultiplier:
                            Number.isFinite(parsed) && parsed > 0 ? parsed : 1,
                        },
                      });
                    }}
                  />
                </label>
              )}
            </>
          ) : (
            <label>
              <span className="ss-rule-label">Threshold</span>
              <input
                type="number"
                step="any"
                min={-1000000}
                max={1000000}
                aria-label={`Rule ${path} threshold`}
                value={Number.isFinite(tree.rule.value) ? tree.rule.value : ""}
                onChange={(e) =>
                  onChange({
                    ...tree,
                    rule: {
                      ...tree.rule,
                      value:
                        e.target.value === "" ? NaN : Number(e.target.value),
                    },
                  })
                }
              />
            </label>
          )}
        </div>
      ) : tree.kind === "NOT" ? (
        <>
          <div className="x2-rule-group-title">
            <strong>NOT</strong>
            <button
              type="button"
              className="x1-text-button"
              onClick={() => onChange(tree.child)}
            >
              Remove NOT
            </button>
          </div>
          <RuleEditor
            tree={tree.child}
            onChange={(child) => onChange({ kind: "NOT", child })}
            path={path + ".not"}
            depth={depth + 1}
            isNegated
            onRemoveNegate={() => onChange(tree.child)}
          />
        </>
      ) : (
        <>
          <div className="x2-rule-group-title">
            <label>
              <span className="ss-rule-label">Group</span>
              <select
                aria-label={`Group ${path} match`}
                value={tree.kind}
                onChange={(e) =>
                  onChange({ ...tree, kind: e.target.value as "ALL" | "ANY" })
                }
              >
                <option value="ALL">ALL / AND</option>
                <option value="ANY">ANY / OR</option>
              </select>
            </label>
            <span className="ss-rule-count">
              {tree.children.length}{" "}
              {tree.children.length === 1 ? "rule" : "rules"}
            </span>
          </div>
          {tree.children.map((child, i) => (
            <div
              key={i}
              className="x2-rule-child"
              draggable
              onDragStart={() => setDrag(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (drag !== null) reorder(drag, i);
                setDrag(null);
              }}
            >
              <RuleEditor
                tree={child}
                onChange={(next) =>
                  onChange({
                    ...tree,
                    children: tree.children.map((c, j) => (i === j ? next : c)),
                  })
                }
                path={path + "." + (i + 1)}
                depth={depth + 1}
              />
              <div className="x2-rule-tools">
                <button
                  type="button"
                  className="x1-icon-button"
                  disabled={!i}
                  aria-label={`Move rule ${path}.${i + 1} up`}
                  onClick={() => reorder(i, i - 1)}
                >
                  <MoveUp size={14} />
                </button>
                <button
                  type="button"
                  className="x1-icon-button"
                  disabled={i === tree.children.length - 1}
                  aria-label={`Move rule ${path}.${i + 1} down`}
                  onClick={() => reorder(i, i + 1)}
                >
                  <MoveDown size={14} />
                </button>
                <button
                  type="button"
                  className="x1-icon-button"
                  disabled={tree.children.length >= 12}
                  aria-label={`Duplicate rule ${path}.${i + 1}`}
                  onClick={() =>
                    onChange({
                      ...tree,
                      children: [
                        ...tree.children.slice(0, i + 1),
                        structuredClone(child),
                        ...tree.children.slice(i + 1),
                      ],
                    })
                  }
                >
                  <Copy size={14} />
                </button>
                <button
                  type="button"
                  className="x1-icon-button"
                  disabled={tree.children.length === 1}
                  aria-label={`Delete rule ${path}.${i + 1}`}
                  onClick={() =>
                    onChange({
                      ...tree,
                      children: tree.children.filter((_, j) => i !== j),
                    })
                  }
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
          <div className="x1-actions">
            <button
              type="button"
              className="x1-text-button"
              disabled={tree.children.length >= 12}
              onClick={() =>
                onChange({ ...tree, children: [...tree.children, leaf()] })
              }
            >
              <Plus size={14} />
              Add rule
            </button>
            <button
              type="button"
              className="x1-text-button"
              disabled={depth >= 5 || tree.children.length >= 12}
              onClick={() =>
                onChange({
                  ...tree,
                  children: [
                    ...tree.children,
                    { kind: "ANY", children: [leaf()] },
                  ],
                })
              }
            >
              Add group
            </button>
          </div>
        </>
      )}
      {tree.kind !== "NOT" && (isNegated || depth < 6) && (
        <button
          type="button"
          className="x1-text-button x2-negate"
          aria-pressed={isNegated}
          onClick={() =>
            isNegated
              ? onRemoveNegate?.()
              : onChange({ kind: "NOT", child: tree })
          }
        >
          <span className="x2-negate-box" aria-hidden="true">
            {isNegated ? "✓" : ""}
          </span>
          <span>Negate {tree.kind === "condition" ? "rule" : "group"}</span>
        </button>
      )}
    </div>
  );
}
type EvidenceResponse = {
  score: ReturnType<typeof assessEvidence>;
  reusePersonal: boolean;
  similar: {
    id: string;
    name: string;
    created_at: string;
    compatibility: string;
  }[];
  limitation: string;
  historyLimitReached: boolean;
};
export function EvidencePanel({
  scanId,
  selectRun,
}: {
  scanId: string;
  selectRun: (id: string) => void;
}) {
  const [data, setData] = useState<EvidenceResponse | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    queueMicrotask(() => {
      if (alive) {
        setData(null);
        setError("");
      }
    });
    api<EvidenceResponse>(
      "/api/x1/workspace?researchEvidence=" + encodeURIComponent(scanId),
    )
      .then((r) => {
        if (alive) setData(r);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [scanId, nonce]);
  async function preference(value: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/x1/workspace", {
        action: "research-preferences",
        reusePersonal: value,
      });
      setNonce((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel
      title="Evidence & probability"
      kicker="Defined outcome · permission-scoped history"
    >
      {error ? (
        <p role="alert">
          {error}
          <button
            className="x1-text-button"
            onClick={() => setNonce((n) => n + 1)}
          >
            Retry
          </button>
        </p>
      ) : !data ? (
        <p role="status">Retrieving permitted evidence…</p>
      ) : (
        <>
          <div className="x2-evidence-state">
            <strong>{data.score.status}</strong>
            {data.score.probability !== null && (
              <p>
                {number(data.score.probability * 100, 1)}% estimated conditional
                frequency · 95% interval{" "}
                {number(data.score.interval![0] * 100, 1)}–
                {number(data.score.interval![1] * 100, 1)}%
              </p>
            )}
            <span>
              {data.score.descriptive.n} resolved comparable cases ·{" "}
              {data.score.descriptive.dates} dates
            </span>
          </div>
          <EmpiricalProbabilityChart
            status={data.score.status}
            probability={data.score.probability}
            interval={data.score.interval}
            resolvedN={data.score.descriptive.n}
            datesCount={data.score.descriptive.dates}
            labels={data.score.descriptive.labels}
          />
          <details className="x1-small-details">
            <summary>Why this evidence state?</summary>
            <ul>
              {data.score.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
            <p>{data.limitation}</p>
            <p>{data.score.scope}</p>
            <p>{data.score.split.policy}</p>
            <p>
              Train {data.score.split.training} · validation{" "}
              {data.score.split.validation} · holdout {data.score.split.holdout}
            </p>
            <p>{data.score.drift}</p>
            {Object.entries(data.score.exclusions).map(([why, n]) => (
              <p key={why}>
                {why}: {n}
              </p>
            ))}
          </details>
          {data.score.calibration.holdout && (
            <details>
              <summary>Held-out reliability</summary>
              <p>
                Brier {number(data.score.calibration.holdout.brier, 4)} · ECE{" "}
                {number(data.score.calibration.holdout.ece, 4)}
              </p>
              <table>
                <thead>
                  <tr>
                    <th>Bin</th>
                    <th>n</th>
                    <th>Predicted</th>
                    <th>Observed</th>
                  </tr>
                </thead>
                <tbody>
                  {data.score.calibration.holdout.bins
                    .filter((b) => b.n)
                    .map((b) => (
                      <tr key={b.lower}>
                        <td>
                          {number(b.lower, 1)}–{number(b.upper, 1)}
                        </td>
                        <td>{b.n}</td>
                        <td>{number(b.probability, 3)}</td>
                        <td>{number(b.observed, 3)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </details>
          )}
          <label className="x2-privacy-toggle">
            <input
              type="checkbox"
              checked={data.reusePersonal}
              disabled={busy}
              onChange={(e) => preference(e.target.checked)}
            />
            Use my own eligible history for evidence comparisons
          </label>
          <p className="x1-caption">
            Cross-user learning remains disabled. Sharing with a group does not
            opt you in.
          </p>
          <details className="x1-small-details">
            <summary>Similar permitted history ({data.similar.length})</summary>
            {data.similar.length ? (
              data.similar.map((row) => (
                <button
                  className="x1-asset-button"
                  key={row.id}
                  onClick={() => selectRun(row.id)}
                >
                  <strong>{row.name}</strong>
                  <span>
                    {moment(row.created_at)} · {row.compatibility}
                  </span>
                </button>
              ))
            ) : (
              <p>
                No compatible personal cases yet. Negative-only scan reviews do
                not form a probability denominator.
              </p>
            )}
            {data.historyLimitReached && (
              <p>
                Retrieval covers the latest 100 historical runs; older cohorts
                need an operator export.
              </p>
            )}
          </details>
        </>
      )}
    </Panel>
  );
}
