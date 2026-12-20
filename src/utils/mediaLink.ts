/**
 * Media links (fork-only, claude-canvas/PLAN-heavy-projects.md Part 1).
 *
 * A stored image is kept in the store as a same-origin link to the file on disk,
 * `/api/media?workflowPath=<dir>&id=<id>`, instead of a base64 data URL. The browser
 * streams it like any image; server routes that pass an image on (providers, scripts)
 * turn the link back into the file's bytes (src/lib/server/resolveMediaLinks.ts); saving
 * turns it back into a ref (src/utils/mediaStorage.ts). A link never reaches a saved
 * project file: paths differ between the Mac and the PC.
 *
 * Isomorphic: no DOM and no Node APIs, so client and server both import it.
 */

export const MEDIA_ROUTE = "/api/media";

const ABSOLUTE_PREFIX = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/api\/media\?/;

/** True for `/api/media?…` and `http://localhost:<port>/api/media?…`. */
// A string argument gets a plain boolean, so `else` branches keep their `string` type.
export function isMediaLink(value: string): boolean;
export function isMediaLink(value: unknown): value is string;
export function isMediaLink(value: unknown): boolean {
  return typeof value === "string" && (value.startsWith(`${MEDIA_ROUTE}?`) || ABSOLUTE_PREFIX.test(value));
}

/** The link for a stored media id in a project folder. */
export function buildMediaLink(workflowPath: string, id: string, width?: number): string {
  const params = new URLSearchParams({ workflowPath, id });
  if (width) params.set("w", String(width));
  return `${MEDIA_ROUTE}?${params.toString()}`;
}

export interface ParsedMediaLink {
  workflowPath: string;
  id: string;
  width: number | null;
}

/** Reads workflowPath, id and w from a media link; null when it is not one. */
export function parseMediaLink(value: unknown): ParsedMediaLink | null {
  if (!isMediaLink(value)) return null;
  const query = value.slice(value.indexOf("?") + 1);
  const params = new URLSearchParams(query);
  const workflowPath = params.get("workflowPath");
  const id = params.get("id");
  if (!workflowPath || !id) return null;
  const w = Number(params.get("w"));
  return { workflowPath, id, width: Number.isFinite(w) && w > 0 ? w : null };
}

/** Trailing separators and the slash style do not make a different folder. */
export function sameFolder(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/[\\/]+$/, "").replace(/\\/g, "/");
  return norm(a) === norm(b);
}

/**
 * Display widths for previews (fork-only, PLAN-heavy-projects.md Part 1c). A few fixed steps so
 * the server's preview cache hits; 2048 stays sharp in a node zoomed in on a retina screen.
 */
export const DISPLAY_WIDTHS = [512, 1024, 2048] as const;
export const DISPLAY_WIDTH = 2048;

/**
 * For <img> and canvas DISPLAY only: a media link becomes its preview (`&w=`, long side = the
 * smallest step >= width). Data URLs, http URLs and anything else pass through unchanged. Never
 * use it for values that are stored, executed, sent to a route, measured, downloaded or used for
 * pixel work: those need the full file.
 */
/**
 * The smallest display step that covers `px` device pixels. Past the largest step it is Infinity:
 * the node is zoomed in that far, so it shows the full file (fabric detail must stay sharp).
 */
export function displayStep(px: number): number {
  return DISPLAY_WIDTHS.find((s) => s >= px) ?? Infinity;
}

export function displaySrc<T extends string | null | undefined>(src: T, width: number = DISPLAY_WIDTH): T | string {
  const link = parseMediaLink(src);
  if (!link) return src;
  const step = displayStep(width);
  if (step === Infinity) return src;
  if (link.width && link.width <= step) return src as T;
  return buildMediaLink(link.workflowPath, link.id, step);
}
