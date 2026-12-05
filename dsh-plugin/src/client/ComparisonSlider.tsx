import React, { useRef } from "react";
import { MoveHorizontalIcon } from "./icons.tsx";

export function ComparisonSlider({ value, onChange, label, testId }: {
  value: number;
  onChange: (value: number) => void;
  label: string;
  testId?: string;
}) {
  const pointer = useRef<number | null>(null);
  const setValue = (next: number) => onChange(Math.min(100, Math.max(0, Math.round(next))));
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width > 0) setValue((event.clientX - bounds.left) / bounds.width * 100);
  };

  return (
    <div
      className="os-compare-scrubber"
      data-testid={testId}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-valuetext={value + "%"}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        pointer.current = event.pointerId;
        move(event);
      }}
      onPointerMove={event => {
        if (pointer.current === event.pointerId) move(event);
      }}
      onPointerUp={event => {
        if (pointer.current === event.pointerId) move(event);
      }}
      onLostPointerCapture={() => { pointer.current = null; }}
      onKeyDown={event => {
        let next: number;
        switch (event.key) {
          case "ArrowLeft":
          case "ArrowDown":
            next = value - 5;
            break;
          case "ArrowRight":
          case "ArrowUp":
            next = value + 5;
            break;
          case "Home":
            next = 0;
            break;
          case "End":
            next = 100;
            break;
          default:
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        setValue(next);
      }}
    >
      <div className="os-compare-divider" style={{ left: value + "%" }} aria-hidden="true">
        <div className="os-compare-line" />
        <div className="os-compare-handle"><MoveHorizontalIcon size={15} /></div>
      </div>
    </div>
  );
}
