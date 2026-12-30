import type { PoiModes, TravelMode } from "../state/types";

const MODES: Array<{ id: TravelMode; label: string }> = [
  { id: "transit", label: "Public transport" },
  { id: "walk", label: "Walking" },
  { id: "cycle", label: "Cycling" },
];

function ModeIcon({ mode }: { mode: TravelMode }) {
  if (mode === "transit") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="6" y="3" width="12" height="14" rx="3" />
        <path d="M8 17.5 6.5 21M16 17.5 17.5 21M8 8h8M9 12.5h.01M15 12.5h.01" />
      </svg>
    );
  }
  if (mode === "walk") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="13" cy="5" r="2" />
        <path d="M10 21l2-6 2 2 2 4M8 13l3-4 3 2 3-1" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="6.5" cy="16.5" r="3" />
      <circle cx="17.5" cy="16.5" r="3" />
      <path d="M6.5 16.5 10 8h4l3.5 8.5M10 8l2 4h5" />
    </svg>
  );
}

export default function ModeToggles({
  modes,
  onChange,
}: {
  modes: PoiModes;
  onChange: (modes: PoiModes) => void;
}) {
  return (
    <div className="mode-toggles" role="group" aria-label="Allowed travel modes">
      {MODES.map((mode) => {
        const on = modes[mode.id];
        return (
          <button
            key={mode.id}
            type="button"
            className={`mode-btn ${on ? "on" : ""}`}
            aria-pressed={on}
            title={mode.label}
            aria-label={mode.label}
            onClick={() => onChange({ ...modes, [mode.id]: !on })}
          >
            <ModeIcon mode={mode.id} />
          </button>
        );
      })}
    </div>
  );
}
