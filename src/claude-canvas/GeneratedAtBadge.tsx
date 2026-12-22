/**
 * When the picture on a generate node was made (fork-only, claude-canvas, 15 Dec 2026).
 *
 * Boek asked to see at a glance whether a node shows its latest image. Reads the timestamp the
 * executor stores on every carousel entry. Green "Generated 21:20" on the newest picture; amber
 * "Older · 19:02 · 2/3" while the carousel shows an earlier one. A date is added when it is not today.
 * 22 Dec 2026: the status colour is in the text only, on the shared dark overlay pill; the node places it
 * in its bottom row, which shows on hover.
 */
"use client";
import { OVERLAY_PILL } from "./imageOverlay";

type Entry = { timestamp?: number; warning?: string };

function when(ts: number): string {
  const d = new Date(ts);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? time : `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`;
}

/** An inline pill; the node puts it in the bottom row over its image. */
export function GeneratedAtBadge({ history, index }: { history?: Entry[] | null; index?: number | null }) {
  const list = history ?? [];
  const i = index ?? 0;
  const ts = list[i]?.timestamp;
  if (!ts) return null;
  const newest = i === 0;
  const warning = list[i]?.warning; // fork-only, 21 Dec 2026: a Kie file that may hold less detail
  if (warning) {
    const quality = warning.match(/JPEG quality (\d+)/)?.[1];
    return (
      <span
        className={`${OVERLAY_PILL} pointer-events-auto select-none text-red-300`}
        title={warning}
      >
        {`Check file · ${quality ? `JPEG ${quality}` : "Kie name"} · ${when(ts)}`}
      </span>
    );
  }
  return (
    <span
      className={`${OVERLAY_PILL} pointer-events-none select-none ${newest ? "text-emerald-300" : "text-amber-300"}`}
      title={new Date(ts).toLocaleString()}
    >
      {newest ? `Generated ${when(ts)}` : `Older · ${when(ts)} · ${i + 1}/${list.length}`}
    </span>
  );
}
