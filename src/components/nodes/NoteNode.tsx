"use client";

// fork-only: claude-canvas. A plain coloured note: no handles, never runs.
// The text is sized to fill the note; Claude reads it through the `state` op.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Node, NodeProps, NodeResizer } from "@xyflow/react";
import { useWorkflowStore } from "@/store/workflowStore";
import { NoteNodeData } from "@/types";

type NoteNodeType = Node<NoteNodeData, "note">;

export const NOTE_COLORS: Record<string, { bg: string; ink: string }> = {
  yellow: { bg: "#F3E08A", ink: "#1A1A1C" },
  orange: { bg: "#F2C089", ink: "#1A1A1C" },
  pink: { bg: "#F0B6C8", ink: "#1A1A1C" },
  green: { bg: "#BCE0B0", ink: "#1A1A1C" },
  blue: { bg: "#B5D3F0", ink: "#1A1A1C" },
  purple: { bg: "#D2C3EE", ink: "#1A1A1C" },
  white: { bg: "#ECECEC", ink: "#1A1A1C" },
  graphite: { bg: "#3A3A3F", ink: "#F2F2F2" },
};

const MIN_FONT = 11;
const MAX_FONT = 80;
const LINE_HEIGHT = 1.2;

const padFor = (w: number, h: number) => Math.round(Math.min(24, Math.max(10, Math.min(w, h) * 0.07)));

/** Largest font size at which `text` fits the box without breaking words. */
function fitFont(measure: HTMLDivElement, text: string, w: number, h: number): number {
  const pad = padFor(w, h);
  const innerW = w - pad * 2;
  const innerH = h - pad * 2;
  if (innerW <= 0 || innerH <= 0) return MIN_FONT;
  measure.style.width = `${innerW}px`;
  // A trailing newline adds a line the textarea shows but a div does not.
  measure.textContent = text.endsWith("\n") ? text + " " : text;
  let lo = MIN_FONT;
  let hi = Math.min(MAX_FONT, innerH);
  const fits = (size: number) => {
    measure.style.fontSize = `${size}px`;
    return measure.scrollHeight <= innerH + 0.5 && measure.scrollWidth <= innerW + 0.5;
  };
  if (fits(hi)) return Math.floor(hi);
  for (let i = 0; i < 9; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return Math.max(MIN_FONT, Math.floor(lo));
}

export function NoteNode({ id, data, selected, dragging }: NodeProps<NoteNodeType>) {
  const updateNodeData = useWorkflowStore((state) => state.updateNodeData);
  const color = NOTE_COLORS[data.color] ?? NOTE_COLORS.yellow;

  // A note just added opens ready for typing (Boek, 11 Dec 2026).
  const [editing, setEditing] = useState(() => !!data.startEditing && !data.text);
  const [text, setText] = useState(data.text ?? "");
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [font, setFont] = useState(24);

  const boxRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  // Follow outside changes (Claude writing into the note) while not typing.
  useEffect(() => {
    if (!editing) setText(data.text ?? "");
  }, [data.text, editing]);

  // Layout size, untransformed by the canvas zoom.
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const read = () => setSize({ w: el.offsetWidth, h: el.offsetHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!measureRef.current || !size.w || !size.h) return;
    setFont(fitFont(measureRef.current, text || "Note", size.w, size.h));
  }, [text, size.w, size.h]);

  useEffect(() => {
    if (!editing) return;
    // A node just added stays hidden until the canvas has measured it, and a hidden element
    // cannot take focus: keep trying for a few frames.
    let frame = 0;
    let raf = 0;
    const tryFocus = () => {
      const el = areaRef.current;
      if (!el) return;
      el.focus();
      if (document.activeElement === el) el.setSelectionRange(el.value.length, el.value.length);
      else if (frame++ < 30) raf = requestAnimationFrame(tryFocus);
    };
    tryFocus();
    return () => cancelAnimationFrame(raf);
  }, [editing]);

  useEffect(() => {
    if (data.startEditing) updateNodeData(id, { startEditing: undefined });
  }, [data.startEditing, id, updateNodeData]);

  // Leave edit mode when the note is deselected (click on the canvas). Only on a real deselect:
  // a note just added may never have been selected.
  const wasSelected = useRef(selected);
  useEffect(() => {
    if (wasSelected.current && !selected) setEditing(false);
    wasSelected.current = selected;
  }, [selected]);

  const onChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setText(e.target.value);
      updateNodeData(id, { text: e.target.value });
    },
    [id, updateNodeData]
  );

  const pad = padFor(size.w || 260, size.h || 260);
  const textStyle: React.CSSProperties = {
    fontSize: font,
    lineHeight: LINE_HEIGHT,
    fontWeight: 500,
    letterSpacing: font > 32 ? "-0.01em" : undefined,
    whiteSpace: "pre-wrap",
    color: color.ink,
  };

  return (
    <>
      <NodeResizer
        isVisible={selected}
        minWidth={100}
        minHeight={60}
        lineClassName="!border-transparent"
        handleClassName="!w-5 !h-5 !bg-transparent !border-none"
      />

      {selected && !dragging && (
        <div
          className="nodrag nopan absolute left-0 -top-9 flex items-center gap-1.5 rounded-md bg-neutral-900/90 px-2 py-1.5 shadow-lg"
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {Object.entries(NOTE_COLORS).map(([key, c]) => (
            <button
              key={key}
              title={key}
              aria-label={`Note colour ${key}`}
              onClick={() => updateNodeData(id, { color: key })}
              className={`h-4 w-4 rounded-full transition-transform hover:scale-110 ${
                (data.color ?? "yellow") === key ? "ring-2 ring-white ring-offset-1 ring-offset-neutral-900" : "ring-1 ring-black/20"
              }`}
              style={{ background: c.bg }}
            />
          ))}
        </div>
      )}

      <div
        ref={boxRef}
        className={`relative h-full w-full overflow-hidden rounded-[2px] shadow-md ${
          selected ? "ring-2 ring-blue-500/70" : ""
        }`}
        style={{ background: color.bg, padding: pad }}
        onDoubleClick={() => setEditing(true)}
      >
        {/* Off-screen copy used only to measure the text. */}
        <div
          ref={measureRef}
          aria-hidden
          className="pointer-events-none absolute left-0 top-0 invisible"
          style={{ ...textStyle, overflowWrap: "normal", wordBreak: "normal" }}
        />

        {editing ? (
          <textarea
            ref={areaRef}
            value={text}
            onChange={onChange}
            onBlur={() => setEditing(false)}
            onKeyDown={(e) => {
              if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur();
            }}
            spellCheck={false}
            className="nodrag nopan nowheel block h-full w-full resize-none overflow-hidden border-none bg-transparent p-0 outline-none"
            style={{ ...textStyle, overflowWrap: "break-word" }}
          />
        ) : (
          <div className="h-full w-full overflow-hidden select-none" style={{ ...textStyle, overflowWrap: "break-word" }}>
            {text || <span style={{ opacity: 0.35 }}>Note</span>}
          </div>
        )}
      </div>
    </>
  );
}
