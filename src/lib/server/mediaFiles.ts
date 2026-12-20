/**
 * Finds a stored media file in a project folder (fork-only, PLAN-heavy-projects.md Part 1).
 * The same lookup as GET /api/workflow-images: inputs/, then generations/, then the legacy
 * .images/ folder; the known image extensions first, then any extension.
 */
import * as fs from "fs/promises";
import * as path from "path";
import { validateWorkflowPath } from "@/utils/pathValidation";

const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp"];
const FOLDERS = ["inputs", "generations", ".images"];

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  glb: "model/gltf-binary",
};

export function mimeForExtension(ext: string): string {
  return MIME_BY_EXT[ext.toLowerCase()] ?? "application/octet-stream";
}

export interface FoundMedia {
  filePath: string;
  ext: string;
  mime: string;
  size: number;
  mtimeMs: number;
}

export type MediaLookup =
  | { ok: true; media: FoundMedia }
  | { ok: false; status: 400 | 404; error: string };

/** Validates the folder and the id, then finds the file. Never throws for a missing file. */
export async function findMediaFile(workflowPath: string | null, id: string | null): Promise<MediaLookup> {
  if (!workflowPath || !id) return { ok: false, status: 400, error: "Missing workflowPath or id" };
  const valid = validateWorkflowPath(workflowPath);
  if (!valid.valid) return { ok: false, status: 400, error: valid.error ?? "Invalid path" };
  const safeId = path.basename(id);
  if (safeId !== id || id.includes("..") || id.includes("/") || id.includes("\\")) {
    return { ok: false, status: 400, error: "Invalid id" };
  }

  for (const folder of FOLDERS) {
    const dir = path.join(workflowPath, folder);
    for (const ext of IMAGE_EXTENSIONS) {
      const found = await statFile(path.join(dir, `${safeId}.${ext}`), ext);
      if (found) return { ok: true, media: found };
    }
  }
  // Any other extension (a video or audio id, an odd image type).
  for (const folder of FOLDERS) {
    const dir = path.join(workflowPath, folder);
    let names: string[];
    try {
      names = await fs.readdir(dir);
    } catch {
      continue;
    }
    const name = names.find((n) => n.startsWith(`${safeId}.`) && !n.slice(safeId.length + 1).includes("."));
    if (name) {
      const found = await statFile(path.join(dir, name), name.slice(safeId.length + 1));
      if (found) return { ok: true, media: found };
    }
  }
  return { ok: false, status: 404, error: "Media not found" };
}

async function statFile(filePath: string, ext: string): Promise<FoundMedia | null> {
  try {
    const st = await fs.stat(filePath);
    if (!st.isFile()) return null;
    return { filePath, ext: ext.toLowerCase(), mime: mimeForExtension(ext), size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}
