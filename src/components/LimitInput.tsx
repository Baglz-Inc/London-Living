import { useEffect, useState } from "react";

export default function LimitInput({
  value,
  onApply,
  min,
  step = 1,
  placeholder = "Any",
  ariaLabel,
  suffix,
}: {
  value: number | null;
  onApply: (value: number | null) => void;
  min?: number;
  step?: number;
  placeholder?: string;
  ariaLabel: string;
  suffix?: string;
}) {
  const committed = value == null ? "" : String(value);
  const [draft, setDraft] = useState(committed);
  const pending = draft !== committed;

  useEffect(() => {
    setDraft(committed);
  }, [committed]);

  const apply = () => {
    if (draft.trim() === "") {
      onApply(null);
      return;
    }
    const parsed = Number(draft);
    if (!Number.isFinite(parsed)) {
      setDraft(committed);
      return;
    }
    onApply(parsed);
  };

  return (
    <span className={`limit-input ${pending ? "pending" : ""}`}>
      <input
        type="number"
        min={min}
        step={step}
        placeholder={placeholder}
        value={draft}
        aria-label={ariaLabel}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={apply}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            apply();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setDraft(committed);
          }
        }}
      />
      {suffix ? <span className="limit-suffix">{suffix}</span> : null}
      {pending ? (
        <>
          <button
            className="limit-apply"
            type="button"
            aria-label="Apply limit"
            onMouseDown={(event) => event.preventDefault()}
            onClick={apply}
          >
            ✓
          </button>
          <span className="limit-hint">Press Enter</span>
        </>
      ) : null}
    </span>
  );
}
