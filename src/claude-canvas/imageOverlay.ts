/**
 * Image overlays: hidden until the pointer is over the image, one look for all (fork-only, claude-canvas, 22 Dec 2026).
 *
 * Boek asked for a clean image while judging it: the size pill, the download and clear buttons, the
 * generated-time pill and the previous/next pill show only on hover, in the style of the download/clear
 * buttons. Loading and error overlays report state and stay visible; they do not use these classes.
 */

/** On the box that holds the image. */
export const OVERLAY_HOST = "group/nbimg";

/** On each overlay (or the row that holds them): fades in while the pointer is over the host, or a button in it has focus. */
export const OVERLAY_HOVER =
  "opacity-0 group-hover/nbimg:opacity-100 group-focus-within/nbimg:opacity-100 transition-opacity duration-150";

/** A text pill, the same height, background, corner and text size as the 20 px download/clear buttons. */
export const OVERLAY_PILL =
  "flex h-5 items-center rounded bg-neutral-900/80 px-1.5 text-[10px] font-medium leading-none tabular-nums whitespace-nowrap";

/** A 20 px icon button: the download/clear button style. Add the hover colour (`hover:bg-neutral-700` or `hover:bg-red-600/80`). */
export const OVERLAY_BUTTON =
  "w-5 h-5 bg-neutral-900/80 rounded flex items-center justify-center text-neutral-400 hover:text-white transition-colors";
