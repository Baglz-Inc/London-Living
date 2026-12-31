import { useId, useMemo, useState } from "react";
import type { FactorId } from "../city/schema";
import {
  densityAt,
  densityLinePath,
  densityPath,
  densitySamples,
  domainOf,
  positionOf,
  type DistPoint,
} from "../scoring/distribution";
import { medianOf } from "../scoring/scoreCompare";
import type { AreaScore } from "../scoring/score";
import {
  FACTOR_LABELS,
  FACTOR_TOOLTIPS,
  type Poi,
  type TravelMode,
  type Weights,
} from "../state/types";

export type ScorePop = "london" | "shortlist";
export type ScoreViewMode = "compound" | "individual";
export type CommuteScoreMode = ScoreViewMode;

function money(value: number): string {
  return `£${Math.round(value).toLocaleString("en-GB")}`;
}

function modeName(mode: TravelMode): string {
  if (mode === "transit") return "Transit";
  if (mode === "walk") return "Walk";
  return "Cycle";
}

function rankBest(
  currentId: string,
  points: DistPoint[],
  highGood: boolean,
): { rank: number; of: number } | null {
  const current = points.find((point) => point.id === currentId);
  if (!current || !points.length) return null;
  const better = points.filter((point) =>
    highGood ? point.value > current.value : point.value < current.value,
  ).length;
  return { rank: better + 1, of: points.length };
}

function contribution(row: AreaScore, factorId: FactorId): number | null {
  const usable = row.factors.filter((factor) => factor.weight > 0);
  const weightSum = usable.reduce((sum, factor) => sum + factor.weight, 0);
  const factor = row.factors.find((item) => item.id === factorId);
  if (!factor || weightSum === 0) return null;
  return Math.round((((factor.normalised ?? 0.5) * factor.weight) / weightSum) * 1000) / 10;
}

function placeMinutes(row: AreaScore, poiId: string): number | null {
  return row.poiJourneys.find((journey) => journey.poiId === poiId)?.journey.best?.minutes ?? null;
}

function placeMode(row: AreaScore, poiId: string): TravelMode | null {
  return row.poiJourneys.find((journey) => journey.poiId === poiId)?.journey.best?.mode ?? null;
}

function weightedMinutes(row: AreaScore, pois: Poi[]): number | null {
  let sum = 0;
  let weight = 0;
  for (const poi of pois) {
    if (poi.weight <= 0) continue;
    const minutes = placeMinutes(row, poi.id);
    if (minutes == null) continue;
    sum += minutes * poi.weight;
    weight += poi.weight;
  }
  return weight === 0 ? null : sum / weight;
}

function placeOver(poi: Poi, minutes: number | null): boolean {
  return poi.maxTravelMin != null && minutes != null && minutes > poi.maxTravelMin;
}

function pointsOf(
  pool: AreaScore[],
  read: (row: AreaScore) => number | null | undefined,
): DistPoint[] {
  return pool
    .map((item) => {
      const value = read(item);
      return value == null || !Number.isFinite(value)
        ? null
        : { id: item.id, name: item.name, value };
    })
    .filter((item): item is { id: string; name: string; value: number } => item != null);
}

function combinedScore(raw: number | null | undefined): number | null {
  return raw == null ? null : raw * 100;
}

function extremeNames(points: DistPoint[], value: number): string {
  const names = points.filter((point) => point.value === value).map((point) => point.name ?? point.id);
  if (!names.length) return "";
  if (names.length === 1) return names[0];
  return `${names[0]} and ${names.length - 1} more`;
}

function DistChart({
  label,
  points,
  currentId,
  highGood,
  format,
  ticks = [],
  warn,
  hideValue,
}: {
  label: string;
  points: DistPoint[];
  currentId: string;
  highGood: boolean;
  format: (value: number) => string;
  ticks?: Array<{ value: number; label: string }>;
  warn?: boolean;
  hideValue?: boolean;
}) {
  const clipId = useId().replace(/:/g, "");
  const current = points.find((point) => point.id === currentId) ?? null;
  const median = medianOf(points.map((point) => point.value));
  const medianTick =
    median == null ? [] : [{ value: median, label: `Median ${format(median)}` }];
  const allTicks = [...medianTick, ...ticks];
  const extras = allTicks.map((tick) => tick.value);
  const { min, max } = domainOf(points, extras, true);
  const samples = densitySamples(
    points.map((point) => point.value),
    min,
    max,
  );
  const width = 280;
  const height = 118;
  const top = 34;
  const bottom = 78;
  const path = densityPath(samples, width, height, top, bottom);
  const line = densityLinePath(samples, width, top, bottom);
  const hereX = current ? (positionOf(current.value, min, max) / 100) * width : null;
  const hereY =
    current == null
      ? null
      : bottom - densityAt(samples, positionOf(current.value, min, max)) * (bottom - top);
  const labelSide = hereX != null && hereX > width * 0.72 ? "end" : hereX != null && hereX < width * 0.28 ? "start" : "mid";
  const values = points.map((point) => point.value);
  const lowName = values.length ? extremeNames(points, Math.min(...values)) : "";
  const highName = values.length ? extremeNames(points, Math.max(...values)) : "";

  return (
    <div className="score-dist">
      <div className="score-dist-head">
        <span>{label}</span>
        {hideValue ? null : (
          <strong className={warn ? "score-warn" : ""}>
            {current ? format(current.value) : "Not published"}
          </strong>
        )}
      </div>
      <svg
        className="score-dist-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={
          current
            ? `${label}: ${format(current.value)}`
            : `${label}: not published`
        }
      >
        <defs>
          <clipPath id={clipId}>
            <rect x="0" y="0" width={width} height={height} />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <path className="score-dist-fill" d={path} />
          <path className="score-dist-line" d={line} />
        </g>
        {allTicks.map((tick) => {
          const x = (positionOf(tick.value, min, max) / 100) * width;
          const side = x > width * 0.78 ? "end" : x < width * 0.22 ? "start" : "mid";
          return (
            <g key={`${tick.label}-${tick.value}`} className="score-dist-tick">
              <line x1={x} x2={x} y1={top - 2} y2={bottom} />
              <text
                x={side === "end" ? x - 3 : side === "start" ? x + 3 : x}
                y={height - 8}
                textAnchor={side === "end" ? "end" : side === "start" ? "start" : "middle"}
              >
                {tick.label}
              </text>
            </g>
          );
        })}
        {current && hereX != null && hereY != null ? (
          <g className={`score-dist-here ${warn ? "warn" : ""}`}>
            <line x1={hereX} x2={hereX} y1={18} y2={bottom} />
            <circle cx={hereX} cy={hereY} r="4.6" />
            <text
              x={labelSide === "end" ? hereX - 6 : labelSide === "start" ? hereX + 6 : hereX}
              y={14}
              textAnchor={labelSide === "end" ? "end" : labelSide === "start" ? "start" : "middle"}
            >
              {current.name ? `${current.name} · ${format(current.value)}` : format(current.value)}
            </text>
          </g>
        ) : null}
      </svg>
      <div className="score-dist-ends">
        <span className="score-dist-end" title={lowName ? `${lowName}: ${format(min)}` : format(min)}>
          {format(min)}
        </span>
        <span className="score-better">{highGood ? "better →" : "← better"}</span>
        <span className="score-dist-end" title={highName ? `${highName}: ${format(max)}` : format(max)}>
          {format(max)}
        </span>
      </div>
    </div>
  );
}

function GroceryIcon({ kind }: { kind: "store" | "tag" | "late" | "chains" }) {
  if (kind === "store") {
    return (
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path
          d="M4 7h16l-1.4 9.2A2 2 0 0 1 16.6 18H7.4a2 2 0 0 1-2-1.8L4 7Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        />
        <path d="M8 7V6a4 4 0 0 1 8 0v1" fill="none" stroke="currentColor" strokeWidth="1.8" />
      </svg>
    );
  }
  if (kind === "tag") {
    return (
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path
          d="M3 12.5 12.5 3H20v7.5L10.5 20 3 12.5Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        />
        <circle cx="16.2" cy="7.8" r="1.2" fill="currentColor" />
      </svg>
    );
  }
  if (kind === "late") {
    return (
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path
          d="M15.5 4.2A7.8 7.8 0 1 0 19.8 14 6.2 6.2 0 0 1 15.5 4.2Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        />
        <circle cx="17.5" cy="17.5" r="4" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="M17.5 15.6v2.1l1.4.8" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <rect x="4" y="4" width="7" height="7" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <rect x="13" y="4" width="7" height="7" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <rect x="4" y="13" width="7" height="7" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <rect x="13" y="13" width="7" height="7" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function GroceryCheck({
  ok,
  label,
  detail,
  icon,
}: {
  ok: boolean;
  label: string;
  detail: string;
  icon: "store" | "tag" | "late" | "chains";
}) {
  return (
    <li className={ok ? "ok" : "no"}>
      <span className="score-grocery-icon">
        <GroceryIcon kind={icon} />
      </span>
      <span>{label}</span>
      <strong>{detail}</strong>
      <i aria-hidden="true">{ok ? "✓" : "✕"}</i>
    </li>
  );
}

function GroceryChecklist({ row }: { row: AreaScore }) {
  const grocery = row.grocery;
  if (!grocery) return <p className="muted">Grocery data is not available for this place.</p>;
  return (
    <ul className="score-grocery">
      <GroceryCheck
        ok={grocery.largeWalkMin != null}
        icon="store"
        label="Big store"
        detail={grocery.largeWalkMin == null ? "None found" : `${Math.round(grocery.largeWalkMin)} min`}
      />
      <GroceryCheck
        ok={grocery.discounterWalkMin != null}
        icon="tag"
        label="Discounter"
        detail={
          grocery.discounterWalkMin == null
            ? "None found"
            : `${Math.round(grocery.discounterWalkMin)} min`
        }
      />
      <GroceryCheck
        ok={grocery.lateWalkMin != null}
        icon="late"
        label="Late opening"
        detail={grocery.lateWalkMin == null ? "None found" : `${Math.round(grocery.lateWalkMin)} min`}
      />
      <GroceryCheck
        ok={grocery.fasciaCount > 0}
        icon="chains"
        label="Distinct chains"
        detail={`${grocery.fasciaCount} within 800 m`}
      />
    </ul>
  );
}

export default function ScorePanel({
  row,
  viewRows,
  rank,
  openCount,
  pois,
  weights,
  viewMode,
  commutePoiId,
  onViewMode,
  onCommutePoiId,
}: {
  row: AreaScore;
  viewRows: AreaScore[];
  rank: number | null;
  openCount: number;
  pois: Poi[];
  weights: Weights;
  viewMode: ScoreViewMode;
  commutePoiId: string | null;
  onViewMode: (mode: ScoreViewMode) => void;
  onCommutePoiId: (id: string) => void;
}) {
  const [population, setPopulation] = useState<ScorePop>("shortlist");
  const pool = useMemo(
    () => (population === "shortlist" ? viewRows.filter((item) => !item.excluded) : viewRows),
    [population, viewRows],
  );

  return (
    <section>
      <h3>Why this score</h3>
      <p>
        Score <strong>{row.excluded ? "Excluded" : row.score.toFixed(1)}</strong>
        {rank != null ? ` · rank ${rank} of ${openCount}` : ""}
      </p>
      <div className="score-controls">
        <div className="score-pop" role="tablist" aria-label="Score population">
          <button
            type="button"
            role="tab"
            aria-selected={population === "london"}
            className={population === "london" ? "active" : ""}
            onClick={() => setPopulation("london")}
          >
            All London
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={population === "shortlist"}
            className={population === "shortlist" ? "active" : ""}
            onClick={() => setPopulation("shortlist")}
          >
            Shortlist
          </button>
        </div>
        <div className="score-pop" role="tablist" aria-label="Score view">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "compound"}
            className={viewMode === "compound" ? "active" : ""}
            onClick={() => onViewMode("compound")}
          >
            Compound
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "individual"}
            className={viewMode === "individual" ? "active" : ""}
            onClick={() => onViewMode("individual")}
          >
            Individual
          </button>
        </div>
      </div>
      {row.factors.map((factor) => {
        const added = contribution(row, factor.id);
        return (
          <div className="score-compare" key={factor.id}>
            <div className="score-compare-head">
              <strong title={FACTOR_TOOLTIPS[factor.id]}>{FACTOR_LABELS[factor.id]}</strong>
              <FactorRank row={row} pool={pool} factorId={factor.id} />
            </div>
            <p className="score-weight muted">
              Weight {weights[factor.id]}%
              {added == null ? "" : ` · adds ${added.toFixed(1)}`}
            </p>
            <FactorBody
              row={row}
              pool={pool}
              factorId={factor.id}
              pois={pois}
              viewMode={viewMode}
              commutePoiId={commutePoiId}
              onCommutePoiId={onCommutePoiId}
            />
          </div>
        );
      })}
      <details className="score-footnote">
        <summary>How the total is calculated</summary>
        <p className="muted">
          The total is a weighted mean of the factor scores. The priority list sets the
          weights. A factor that is off has weight 0.
        </p>
        <ul>
          {row.factors.map((factor) => (
            <li key={factor.id}>
              {FACTOR_LABELS[factor.id]} · weight {weights[factor.id]}%
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function FactorRank({
  row,
  pool,
  factorId,
}: {
  row: AreaScore;
  pool: AreaScore[];
  factorId: FactorId;
}) {
  const highGood = factorId !== "affordability" && factorId !== "safety";
  const points = pool
    .map((item) => {
      const raw = item.factors.find((factor) => factor.id === factorId)?.raw;
      return raw == null ? null : { id: item.id, name: item.name, value: raw };
    })
    .filter((item): item is { id: string; name: string; value: number } => item != null);
  const ranked = rankBest(row.id, points, highGood);
  if (!ranked) return <span className="score-rank">No rank</span>;
  return (
    <span className="score-rank">
      #{ranked.rank} of {ranked.of}
    </span>
  );
}

function CommuteBody({
  row,
  pool,
  pois,
  viewMode,
  commutePoiId,
  onCommutePoiId,
}: {
  row: AreaScore;
  pool: AreaScore[];
  pois: Poi[];
  viewMode: ScoreViewMode;
  commutePoiId: string | null;
  onCommutePoiId: (id: string) => void;
}) {
  const selectedPoi = pois.find((poi) => poi.id === commutePoiId) ?? pois[0] ?? null;
  const compound = weightedMinutes(row, pois);
  const compoundPoints = pointsOf(pool, (item) => weightedMinutes(item, pois));
  const anyOver = pois.some((poi) => placeOver(poi, placeMinutes(row, poi.id)));
  const allWithin =
    pois.length > 0 &&
    pois.every((poi) => {
      const minutes = placeMinutes(row, poi.id);
      return minutes != null && (poi.maxTravelMin == null || minutes <= poi.maxTravelMin);
    });

  if (!pois.length) {
    return <p className="muted">No places are on.</p>;
  }

  if (viewMode === "compound") {
    return (
      <div className="score-commute">
        <div className="score-commute-hero">
          <strong>{compound == null ? "—" : `${Math.round(compound)} min`}</strong>
          <span className={`score-status ${anyOver ? "over" : allWithin ? "ok" : ""}`}>
            {anyOver ? "Over limit" : allWithin ? "Within limit" : "No full time"}
          </span>
        </div>
        <p className="score-commute-note">Weighted average minutes of the places that are on.</p>
        <DistChart
          label="Weighted average minutes"
          points={compoundPoints}
          currentId={row.id}
          highGood={false}
          format={(value) => `${Math.round(value)} min`}
          hideValue
        />
        <div className="score-commute-chips">
          {pois.map((poi) => {
            const minutes = placeMinutes(row, poi.id);
            const over = placeOver(poi, minutes);
            const within = minutes != null && !over;
            return (
              <span
                key={poi.id}
                className={`score-place-chip ${over ? "over" : within ? "ok" : ""}`}
              >
                {poi.name} {minutes == null ? "—" : `${Math.round(minutes)} min`}
              </span>
            );
          })}
        </div>
      </div>
    );
  }

  if (!selectedPoi) return null;
  const minutes = placeMinutes(row, selectedPoi.id);
  const mode = placeMode(row, selectedPoi.id);
  const over = placeOver(selectedPoi, minutes);
  const within =
    minutes != null &&
    (selectedPoi.maxTravelMin == null || minutes <= selectedPoi.maxTravelMin);
  const points = pointsOf(pool, (item) => placeMinutes(item, selectedPoi.id));
  return (
    <div className="score-commute">
      <label className="sort-field score-commute-pick">
        Place
        <select
          value={selectedPoi.id}
          onChange={(event) => onCommutePoiId(event.target.value)}
        >
          {pois.map((poi) => (
            <option key={poi.id} value={poi.id}>
              {poi.name}
            </option>
          ))}
        </select>
      </label>
      <div className="score-commute-hero">
        <strong>{minutes == null ? "—" : `${Math.round(minutes)} min`}</strong>
        <span className={`score-status ${over ? "over" : within ? "ok" : ""}`}>
          {over ? "Over limit" : within ? "Within limit" : "No time"}
        </span>
        {mode ? <span className="score-mode-chip">{modeName(mode)}</span> : null}
      </div>
      <DistChart
        label={`${selectedPoi.name} minutes`}
        points={points}
        currentId={row.id}
        highGood={false}
        format={(value) => `${Math.round(value)} min`}
        ticks={
          selectedPoi.maxTravelMin == null
            ? []
            : [{ value: selectedPoi.maxTravelMin, label: "Limit" }]
        }
        warn={over}
        hideValue
      />
    </div>
  );
}

function FactorBody({
  row,
  pool,
  factorId,
  pois,
  viewMode,
  commutePoiId,
  onCommutePoiId,
}: {
  row: AreaScore;
  pool: AreaScore[];
  factorId: FactorId;
  pois: Poi[];
  viewMode: ScoreViewMode;
  commutePoiId: string | null;
  onCommutePoiId: (id: string) => void;
}) {
  if (factorId === "affordability") {
    return (
      <DistChart
        label="Rent per bed"
        points={pointsOf(pool, (item) => item.rentPerBed)}
        currentId={row.id}
        highGood={false}
        format={money}
      />
    );
  }

  if (factorId === "proximity") {
    return (
      <CommuteBody
        row={row}
        pool={pool}
        pois={pois}
        viewMode={viewMode}
        commutePoiId={commutePoiId}
        onCommutePoiId={onCommutePoiId}
      />
    );
  }

  if (factorId === "wellbeing") {
    if (viewMode === "compound") {
      return (
        <DistChart
          label="Character score"
          points={pointsOf(pool, (item) => combinedScore(item.character?.raw))}
          currentId={row.id}
          highGood
          format={(value) => value.toFixed(1)}
        />
      );
    }
    return (
      <>
        <DistChart
          label="Listed buildings per km²"
          points={pointsOf(pool, (item) => item.character?.heritageDensity)}
          currentId={row.id}
          highGood
          format={(value) => value.toFixed(1)}
        />
        <DistChart
          label="Conservation area"
          points={pointsOf(pool, (item) => item.character?.conservationPct)}
          currentId={row.id}
          highGood
          format={(value) => `${value.toFixed(0)}%`}
        />
        <DistChart
          label="Scenic rating"
          points={pointsOf(pool, (item) => item.character?.scenicScore)}
          currentId={row.id}
          highGood
          format={(value) => value.toFixed(2)}
        />
      </>
    );
  }

  if (factorId === "safety") {
    return (
      <DistChart
        label="Offences per 1,000"
        points={pointsOf(pool, (item) => item.factors.find((factor) => factor.id === "safety")?.raw)}
        currentId={row.id}
        highGood={false}
        format={(value) => value.toFixed(1)}
      />
    );
  }

  if (factorId === "transit") {
    if (viewMode === "compound") {
      return (
        <DistChart
          label="Zone 1 score"
          points={pointsOf(pool, (item) => combinedScore(item.zone1?.raw))}
          currentId={row.id}
          highGood
          format={(value) => value.toFixed(1)}
        />
      );
    }
    const zone1Count = row.zone1?.zone1Count ?? 71;
    return (
      <>
        <DistChart
          label="Average minutes to Zone 1"
          points={pointsOf(pool, (item) => item.zone1?.meanMinutes)}
          currentId={row.id}
          highGood={false}
          format={(value) => `${Math.round(value)} min`}
        />
        <DistChart
          label="Zone 1 stations within 30 min"
          points={pointsOf(pool, (item) => item.zone1?.reachable30)}
          currentId={row.id}
          highGood
          format={(value) => `${Math.round(value)} of ${zone1Count}`}
        />
      </>
    );
  }

  if (factorId === "grocery") {
    if (!row.grocery) return <p className="muted">Grocery data is not available for this place.</p>;
    if (viewMode === "compound") {
      return (
        <>
          <DistChart
            label="Grocery score"
            points={pointsOf(pool, (item) => item.grocery?.index)}
            currentId={row.id}
            highGood
            format={(value) => value.toFixed(1)}
          />
          <GroceryChecklist row={row} />
        </>
      );
    }
    return (
      <>
        <DistChart
          label="Walk to nearest big store"
          points={pointsOf(pool, (item) => item.grocery?.largeWalkMin)}
          currentId={row.id}
          highGood={false}
          format={(value) => `${Math.round(value)} min`}
        />
        <DistChart
          label="Walk to nearest discounter"
          points={pointsOf(pool, (item) => item.grocery?.discounterWalkMin)}
          currentId={row.id}
          highGood={false}
          format={(value) => `${Math.round(value)} min`}
        />
        <DistChart
          label="Walk to nearest late store"
          points={pointsOf(pool, (item) => item.grocery?.lateWalkMin)}
          currentId={row.id}
          highGood={false}
          format={(value) => `${Math.round(value)} min`}
        />
        <DistChart
          label="Distinct chains"
          points={pointsOf(pool, (item) => item.grocery?.fasciaCount)}
          currentId={row.id}
          highGood
          format={(value) => `${Math.round(value)}`}
        />
        <GroceryChecklist row={row} />
      </>
    );
  }

  if (factorId === "green") {
    if (viewMode === "compound") {
      return (
        <DistChart
          label="Green cover score"
          points={pointsOf(pool, (item) => combinedScore(item.green?.raw))}
          currentId={row.id}
          highGood
          format={(value) => value.toFixed(1)}
        />
      );
    }
    return (
      <>
        <DistChart
          label="Green cover"
          points={pointsOf(pool, (item) => item.green?.greenSharePct)}
          currentId={row.id}
          highGood
          format={(value) => `${value.toFixed(1)}%`}
        />
        <DistChart
          label={row.green?.parkName ? `Walk to ${row.green.parkName}` : "Walk to nearest park"}
          points={pointsOf(pool, (item) => item.green?.parkWalkMin)}
          currentId={row.id}
          highGood={false}
          format={(value) => `${Math.round(value)} min`}
        />
      </>
    );
  }

  return null;
}
