import { useState } from "react";
import type { Itinerary, ItineraryStep } from "../scoring/itinerary";
import { formatKm } from "../scoring/geo";

function ModeGlyph({ mode }: { mode: Itinerary["mode"] }) {
  if (mode === "walk") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="13" cy="5" r="2" />
        <path d="M10 21l2-6 2 2 2 4M8 13l3-4 3 2 3-1" />
      </svg>
    );
  }
  if (mode === "cycle") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="6.5" cy="16.5" r="3" />
        <circle cx="17.5" cy="16.5" r="3" />
        <path d="M6.5 16.5 10 8h4l3.5 8.5M10 8l2 4h5" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="6" y="3" width="12" height="14" rx="3" />
      <path d="M8 17.5 6.5 21M16 17.5 17.5 21M8 8h8" />
    </svg>
  );
}

function SummaryStrip({ itinerary }: { itinerary: Itinerary }) {
  const pills: Array<{ key: string; label: string; colour?: string; mode?: Itinerary["mode"] }> = [];
  for (const step of itinerary.steps) {
    if (step.kind === "ride") {
      pills.push({ key: `${step.line}-${step.boardId}`, label: step.lineName, colour: step.colour });
    } else if (step.kind === "walk" || step.kind === "cycle") {
      pills.push({
        key: `${step.kind}-${step.label}`,
        label: step.kind === "cycle" ? "Cycle" : "Walk",
        mode: step.kind,
      });
    }
  }
  return (
    <div className="itinerary-strip">
      {pills.map((pill, index) => (
        <span key={pill.key} className="itinerary-strip-item">
          {index > 0 ? <span className="itinerary-chevron">›</span> : null}
          {pill.colour ? (
            <span className="line-pill" style={{ background: pill.colour }}>
              {pill.label}
            </span>
          ) : (
            <span className="mode-pill">
              <ModeGlyph mode={pill.mode ?? "walk"} />
              {pill.label}
            </span>
          )}
        </span>
      ))}
    </div>
  );
}

function stepStation(step: ItineraryStep): string | null {
  if (step.kind === "ride") return step.boardId;
  if (step.kind === "change" || step.kind === "wait") return step.stationId;
  return step.stationId;
}

function Timeline({
  itinerary,
  originName,
  destinationName,
  onHoverStation,
}: {
  itinerary: Itinerary;
  originName: string;
  destinationName: string;
  onHoverStation: (id: string | null) => void;
}) {
  const [openStops, setOpenStops] = useState<Record<string, boolean>>({});
  return (
    <ol className="itinerary-timeline">
      <li
        className="itinerary-step"
        onMouseEnter={() => onHoverStation(null)}
        onMouseLeave={() => onHoverStation(null)}
      >
        <span className="itinerary-dot" />
        <div>
          <strong>{originName}</strong>
          <span className="muted">Start</span>
        </div>
      </li>
      {itinerary.steps.map((step, index) => {
        const stationId = stepStation(step);
        if (step.kind === "ride") {
          const stopKey = `${step.line}-${step.boardId}-${index}`;
          const open = Boolean(openStops[stopKey]);
          return (
            <li
              key={stopKey}
              className="itinerary-step ride"
              onMouseEnter={() => onHoverStation(step.boardId)}
              onMouseLeave={() => onHoverStation(null)}
            >
              <span className="itinerary-bar" style={{ background: step.colour }} />
              <div>
                <span className="line-pill" style={{ background: step.colour }}>
                  {step.lineName}
                </span>
                <strong>
                  {step.boardName} to {step.alightName}
                </strong>
                <span className="muted">
                  {step.towards ? `Towards ${step.towards} · ` : ""}
                  {step.stops.length} stop{step.stops.length === 1 ? "" : "s"} · {step.minutes} min
                </span>
                {step.stops.length > 1 ? (
                  <button
                    type="button"
                    className="ghost stop-toggle"
                    onClick={() => setOpenStops((current) => ({ ...current, [stopKey]: !open }))}
                  >
                    {open ? "Hide stops" : "Show stops"}
                  </button>
                ) : null}
                {open ? (
                  <ul className="stop-list">
                    {step.stops.map((stop) => (
                      <li
                        key={stop.id}
                        onMouseEnter={() => onHoverStation(stop.id)}
                        onMouseLeave={() => onHoverStation(null)}
                      >
                        {stop.name}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </li>
          );
        }
        if (step.kind === "change" || step.kind === "wait") {
          return (
            <li
              key={`${step.kind}-${step.stationId}-${index}`}
              className="itinerary-step"
              onMouseEnter={() => onHoverStation(stationId)}
              onMouseLeave={() => onHoverStation(null)}
            >
              <span className="itinerary-dot change" />
              <div>
                <strong>
                  {step.kind === "wait" ? "Wait" : "Change"} at {step.stationName}
                </strong>
                <span className="muted">
                  {step.walkToName ? `Walk to ${step.walkToName} · ` : ""}
                  {step.minutes} min
                </span>
              </div>
            </li>
          );
        }
        if (step.kind !== "walk" && step.kind !== "cycle") return null;
        return (
          <li
            key={`${step.kind}-${index}`}
            className="itinerary-step"
            onMouseEnter={() => onHoverStation(stationId)}
            onMouseLeave={() => onHoverStation(null)}
          >
            <span className="itinerary-dot walk" />
            <div>
              <strong>{step.label}</strong>
              <span className="muted">
                {step.minutes} min
                {step.km != null ? ` · ${formatKm(step.km)}` : ""}
              </span>
            </div>
          </li>
        );
      })}
      <li className="itinerary-step">
        <span className="itinerary-dot end" />
        <div>
          <strong>{destinationName}</strong>
          <span className="muted">Arrive</span>
        </div>
      </li>
    </ol>
  );
}

export default function ItineraryCard({
  destination,
  itinerary,
  limitMin,
  originName,
  expanded,
  onToggle,
  onOpenPlace,
  onHoverStation,
}: {
  destination: string;
  itinerary: Itinerary;
  limitMin: number | null;
  originName: string;
  expanded: boolean;
  onToggle?: () => void;
  onOpenPlace?: () => void;
  onHoverStation: (id: string | null) => void;
}) {
  const pass = limitMin == null || Math.round(itinerary.totalMinutes) <= limitMin;
  return (
    <article className="itinerary-card">
      <header className="itinerary-head">
        <div>
          <strong>{destination}</strong>
          <div className="itinerary-meta">
            <span className="itinerary-mode">
              <ModeGlyph mode={itinerary.mode} />
            </span>
            <span>
              {itinerary.changes === 0
                ? "No changes"
                : `${itinerary.changes} change${itinerary.changes === 1 ? "" : "s"}`}
            </span>
            <span className={`limit-badge ${pass ? "pass" : "fail"}`} title={itinerary.sourceNote}>
              {limitMin == null ? "No limit" : pass ? `Pass · ${limitMin} min` : `Over · ${limitMin} min`}
            </span>
          </div>
        </div>
        <div className="itinerary-total">
          <b>{Math.round(itinerary.totalMinutes)}</b>
          <span>min</span>
        </div>
      </header>
      <SummaryStrip itinerary={itinerary} />
      {expanded ? (
        <Timeline
          itinerary={itinerary}
          originName={originName}
          destinationName={destination}
          onHoverStation={onHoverStation}
        />
      ) : null}
      <div className="itinerary-actions">
        {onToggle ? (
          <button type="button" className="ghost" onClick={onToggle}>
            {expanded ? "Hide steps" : "Show steps"}
          </button>
        ) : null}
        {onOpenPlace ? (
          <button type="button" className="ghost" onClick={onOpenPlace}>
            Open {destination}
          </button>
        ) : null}
      </div>
    </article>
  );
}
