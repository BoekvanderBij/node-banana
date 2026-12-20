/**
 * Server side of media links (fork-only, PLAN-heavy-projects.md Part 1): before a route
 * passes images on (a provider, a script, a file on disk), every media link in the request
 * body becomes the full file as a data URL, read straight from disk. Never the preview.
 */
import * as fs from "fs/promises";
import { isMediaLink, parseMediaLink } from "@/utils/mediaLink";
import { findMediaFile, type FoundMedia } from "./mediaFiles";

export class MediaLinkError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "MediaLinkError";
  }
}

/** The file behind a media link: where it is and its bytes. Throws MediaLinkError. */
export async function readMediaLink(link: string): Promise<{ media: FoundMedia; buffer: Buffer }> {
  const parsed = parseMediaLink(link);
  if (!parsed) throw new MediaLinkError(`Not a media link: ${link.slice(0, 120)}`, 400);
  const found = await findMediaFile(parsed.workflowPath, parsed.id);
  if (!found.ok) throw new MediaLinkError(`${found.error}: ${parsed.id}`, found.status);
  const buffer = await fs.readFile(found.media.filePath);
  return { media: found.media, buffer };
}

/** The file behind a media link as a data URL. Throws MediaLinkError. */
export async function mediaLinkToDataUrlServer(link: string): Promise<string> {
  const { media, buffer } = await readMediaLink(link);
  return `data:${media.mime};base64,${buffer.toString("base64")}`;
}

/** True when any string in the value is a media link (cheap check before a copy). */
export function containsMediaLink(value: unknown): boolean {
  if (isMediaLink(value)) return true;
  if (Array.isArray(value)) return value.some(containsMediaLink);
  if (value && typeof value === "object") return Object.values(value).some(containsMediaLink);
  return false;
}

/**
 * Deep-walks any JSON value and returns a copy in which every media link is the file's data
 * URL. Values without links come back as they are (same object). Throws MediaLinkError when a
 * link points at a file that is not there.
 */
export async function resolveMediaLinks<T>(value: T): Promise<T> {
  if (!containsMediaLink(value)) return value;
  const cache = new Map<string, Promise<string>>();
  const resolveOne = (link: string) => {
    let p = cache.get(link);
    if (!p) {
      p = mediaLinkToDataUrlServer(link);
      cache.set(link, p);
    }
    return p;
  };
  const walk = async (v: unknown): Promise<unknown> => {
    if (isMediaLink(v)) return resolveOne(v);
    if (Array.isArray(v)) {
      if (!v.some(containsMediaLink)) return v;
      return Promise.all(v.map(walk));
    }
    if (v && typeof v === "object") {
      if (!containsMediaLink(v)) return v;
      const out: Record<string, unknown> = {};
      for (const [k, child] of Object.entries(v)) out[k] = await walk(child);
      return out;
    }
    return v;
  };
  return (await walk(value)) as T;
}
