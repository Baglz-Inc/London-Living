import { useMemo, useState } from "react";
import type { FactorId } from "../city/schema";
import { medianOf } from "../scoring/scoreCompare";
import type { AreaScore } from "../scoring/score";
import { FACTOR_LABELS, FACTOR_TOOLTIPS, type Poi, type Weights } from "../state/types";

type ScorePop = "london" | "shortlist";

interface StripPoint {
  id: string;
  value: number;
}

function money(value: number): string {
  return `£${Math.round(value).toLocaleString("en-GB")}`;
}

function rankBest(
  currentId: string,
  points: StripPoint[],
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

function Strip({
  label,
  points,
  currentId,
  highGood,
  format,
  tick,
  warn,
}: {
  label: string;
  points: StripPoint[];
  currentId: string;
  highGood: boolean;
  format: (value: number) => string;
  tick?: { value: number; label: string } | null;
  warn?: boolean;
}) {
  const current = points.find((point) => point.id === currentId) ?? null;
  const values = points.map((point) => point.value);
  if (tick) values.push(tick.value);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  const span = max - min || 1;
  const pos = (value: number) => Math.max(0, Math.min(100, ((value - min) / span) * 100));

  return (
    <div className="score-strip">
      <div className="score-strip-head">
        <span>{label}</span>
        <strong className={warn ? "score-warn" : ""}>
          {current ? format(current.value) : "Not published"}
        </strong>
      </div>
      <div className="score-strip-track" aria-hidden="true">
        <i className={`score-strip-good ${highGood ? "high" : "low"}`} />
        {points.map((point) => (
          <b
            key={point.id}
            className={`score-strip-dot ${point.id === currentId ? "here" : ""} ${
              warn && point.id === currentId ? "warn" : ""
            }`}
            style={{ left: `${pos(point.value)}%` }}
          />
        ))}
        {tick ? (
          <em
            className={`score-strip-tick ${pos(tick.value) > 82 ? "end" : ""} ${
              pos(tick.value) < 18 ? "start" : ""
            }`}
            style={{ left: `${pos(tick.value)}%` }}
          >
            <span>{tick.label}</span>
          </em>
        ) : null}
      </div>
      <div className="score-strip-ends">
        <span>{format(min)}</span>
        <span className="score-better">{highGood ? "better →" : "← better"}</span>
        <span>{format(max)}</span>
      </div>
    </div>
  );
}

function GroceryCheck({
  ok,
  label,
  detail,
}: {
  ok: boolean;
  label: string;
  detail: string;
}) {
  return (
    <li className={ok ? "ok" : "no"}>
      <i aria-hidden="true">{ok ? "✓" : "✕"}</i>
      <span>{label}</span>
      <strong>{detail}</strong>
    </li>
  );
}

export default function ScorePanel({
  row,
  viewRows,
  rank,
  openCount,
  pois,
  weights,
}: {
  row: AreaScore;
  viewRows: AreaScore[];
  rank: number | null;
  openCount: number;
  pois: Poi[];
  weights: Weights;
}) {
  const [population, setPopulation] = useState<ScorePop>("london");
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
              londonRows={viewRows}
              factorId={factor.id}
              pois={pois}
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
      return raw == null ? null : { id: item.id, value: raw };
    })
    .filter((item): item is StripPoint => item != null);
  const ranked = rankBest(row.id, points, highGood);
  if (!ranked) return <span className="score-rank">No rank</span>;
  return (
    <span className="score-rank">
      #{ranked.rank} of {ranked.of}
    </span>
  );
}

function FactorBody({
  row,
  pool,
  londonRows,
  factorId,
  pois,
}: {
  row: AreaScore;
  pool: AreaScore[];
  londonRows: AreaScore[];
  factorId: FactorId;
  pois: Poi[];
}) {
  if (factorId === "affordability") {
    const points = pool
      .map((item) => (item.rentPerBed == null ? null : { id: item.id, value: item.rentPerBed }))
      .filter((item): item is StripPoint => item != null);
    const londonMedian = medianOf(
      londonRows.map((item) => item.rentPerBed).filter((value): value is number => value != null),
    );
    return (
      <Strip
        label="Rent per bed"
        points={points}
        currentId={row.id}
        highGood={false}
        format={money}
        tick={londonMedian == null ? null : { value: londonMedian, label: "London median" }}
      />
    );
  }

  if (factorId === "proximity") {
    return (
      <>
        {pois.map((poi) => {
          const points = pool
            .map((item) => {
              const minutes = item.poiJourneys.find((journey) => journey.poiId === poi.id)?.journey
                .best?.minutes;
              return minutes == null ? null : { id: item.id, value: minutes };
            })
            .filter((item): item is StripPoint => item != null);
          const current = row.poiJourneys.find((journey) => journey.poiId === poi.id)?.journey.best
            ?.minutes;
          const over = poi.maxTravelMin != null && current != null && current > poi.maxTravelMin;
          return (
            <Strip
              key={poi.id}
              label={poi.name}
              points={points}
              currentId={row.id}
              highGood={false}
              format={(value) => `${Math.round(value)} min`}
              tick={
                poi.maxTravelMin == null ? null : { value: poi.maxTravelMin, label: "Limit" }
              }
              warn={over}
            />
          );
        })}
      </>
    );
  }

  if (factorId === "wellbeing") {
    const density = pool
      .map((item) =>
        item.character?.heritageDensity == null
          ? null
          : { id: item.id, value: item.character.heritageDensity },
      )
      .filter((item): item is StripPoint => item != null);
    const conservation = pool
      .map((item) =>
        item.character?.conservationPct == null
          ? null
          : { id: item.id, value: item.character.conservationPct },
      )
      .filter((item): item is StripPoint => item != null);
    const scenic = pool
      .map((item) =>
        item.character?.scenicScore == null
          ? null
          : { id: item.id, value: item.character.scenicScore },
      )
      .filter((item): item is StripPoint => item != null);
    return (
      <>
        <Strip
          label="Listed buildings per km²"
          points={density}
          currentId={row.id}
          highGood
          format={(value) => value.toFixed(1)}
        />
        <Strip
          label="Conservation area"
          points={conservation}
          currentId={row.id}
          highGood
          format={(value) => `${value.toFixed(0)}%`}
        />
        <Strip
          label="Scenic rating"
          points={scenic}
          currentId={row.id}
          highGood
          format={(value) => value.toFixed(2)}
        />
      </>
    );
  }

  if (factorId === "safety") {
    const points = pool
      .map((item) => {
        const raw = item.factors.find((factor) => factor.id === "safety")?.raw;
        return raw == null ? null : { id: item.id, value: raw };
      })
      .filter((item): item is StripPoint => item != null);
    return (
      <Strip
        label="Offences per 1,000"
        points={points}
        currentId={row.id}
        highGood={false}
        format={(value) => value.toFixed(1)}
      />
    );
  }

  if (factorId === "transit") {
    const minutes = pool
      .map((item) =>
        item.zone1?.meanMinutes == null ? null : { id: item.id, value: item.zone1.meanMinutes },
      )
      .filter((item): item is StripPoint => item != null);
    const reach = pool
      .map((item) =>
        item.zone1?.reachable30 == null ? null : { id: item.id, value: item.zone1.reachable30 },
      )
      .filter((item): item is StripPoint => item != null);
    const zone1Count = row.zone1?.zone1Count ?? 71;
    return (
      <>
        <Strip
          label="Average minutes to Zone 1"
          points={minutes}
          currentId={row.id}
          highGood={false}
          format={(value) => `${Math.round(value)} min`}
        />
        <Strip
          label={`Zone 1 stations within 30 min`}
          points={reach}
          currentId={row.id}
          highGood
          format={(value) => `${Math.round(value)} of ${zone1Count}`}
        />
      </>
    );
  }

  if (factorId === "grocery") {
    const grocery = row.grocery;
    if (!grocery) return <p className="muted">Grocery data is not available for this place.</p>;
    return (
      <ul className="score-grocery">
        <GroceryCheck
          ok={grocery.largeWalkMin != null}
          label="Big store"
          detail={grocery.largeWalkMin == null ? "None found" : `${Math.round(grocery.largeWalkMin)} min`}
        />
        <GroceryCheck
          ok={grocery.discounterWalkMin != null}
          label="Discounter"
          detail={
            grocery.discounterWalkMin == null
              ? "None found"
              : `${Math.round(grocery.discounterWalkMin)} min`
          }
        />
        <GroceryCheck
          ok={grocery.lateWalkMin != null}
          label="Late-opening"
          detail={grocery.lateWalkMin == null ? "None found" : `${Math.round(grocery.lateWalkMin)} min`}
        />
        <GroceryCheck
          ok={grocery.fasciaCount > 0}
          label="Distinct chains"
          detail={`${grocery.fasciaCount} within 800 m`}
        />
      </ul>
    );
  }

  if (factorId === "green") {
    const share = pool
      .map((item) =>
        item.green?.greenSharePct == null ? null : { id: item.id, value: item.green.greenSharePct },
      )
      .filter((item): item is StripPoint => item != null);
    const walk = pool
      .map((item) =>
        item.green?.parkWalkMin == null ? null : { id: item.id, value: item.green.parkWalkMin },
      )
      .filter((item): item is StripPoint => item != null);
    return (
      <>
        <Strip
          label="Green cover"
          points={share}
          currentId={row.id}
          highGood
          format={(value) => `${value.toFixed(1)}%`}
        />
        <Strip
          label={row.green?.parkName ? `Walk to ${row.green.parkName}` : "Walk to nearest park"}
          points={walk}
          currentId={row.id}
          highGood={false}
          format={(value) => `${Math.round(value)} min`}
        />
      </>
    );
  }

  return null;
}
