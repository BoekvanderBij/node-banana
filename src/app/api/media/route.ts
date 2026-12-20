/**
 * GET /api/media?workflowPath=…&id=…[&w=N] (fork-only, PLAN-heavy-projects.md Part 1)
 *
 * Streams a stored media file from a project folder (inputs/, generations/, legacy .images/),
 * so the store holds a link instead of a base64 copy. With `w`, a JPEG preview whose long side
 * is N px, made once with sharp and cached on disk under os.tmpdir()/nodebanana-previews.
 *
 * An id can be written again (a history id saved twice), so the response is revalidated with
 * an ETag from the file's mtime and size rather than cached blindly.
 */
import { NextRequest, NextResponse } from "next/server";
import { createReadStream } from "fs";
import * as fs from "fs/promises";
import { Readable } from "stream";
import { findMediaFile, type FoundMedia } from "@/lib/server/mediaFiles";
import { ensurePreview, PREVIEWABLE, PREVIEW_MAX, PREVIEW_MIN } from "@/lib/server/mediaPreview";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function etagFor(media: FoundMedia, width: number | null): string {
  return `"${Math.round(media.mtimeMs).toString(36)}-${media.size.toString(36)}${width ? `-w${width}` : ""}"`;
}

function streamFile(filePath: string): ReadableStream {
  return Readable.toWeb(createReadStream(filePath)) as unknown as ReadableStream;
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const found = await findMediaFile(params.get("workflowPath"), params.get("id"));
  if (!found.ok) {
    return NextResponse.json({ success: false, error: found.error }, { status: found.status });
  }
  const media = found.media;

  const wRaw = params.get("w");
  let width: number | null = null;
  if (wRaw !== null) {
    const n = Math.round(Number(wRaw));
    if (!Number.isFinite(n) || n <= 0) {
      return NextResponse.json({ success: false, error: "Invalid w" }, { status: 400 });
    }
    width = Math.min(PREVIEW_MAX, Math.max(PREVIEW_MIN, n));
    if (!PREVIEWABLE.has(media.ext)) width = null; // not an image: send the file itself
  }

  const etag = etagFor(media, width);
  const headers: Record<string, string> = {
    "Cache-Control": "private, no-cache",
    ETag: etag,
    "Last-Modified": new Date(media.mtimeMs).toUTCString(),
  };
  if (request.headers.get("if-none-match") === etag) {
    return new NextResponse(null, { status: 304, headers });
  }

  try {
    if (width) {
      const previewPath = await ensurePreview(media, width);
      const st = await fs.stat(previewPath);
      return new NextResponse(streamFile(previewPath), {
        status: 200,
        headers: { ...headers, "Content-Type": previewPath.endsWith(".webp") ? "image/webp" : "image/jpeg", "Content-Length": String(st.size) },
      });
    }
    return new NextResponse(streamFile(media.filePath), {
      status: 200,
      headers: { ...headers, "Content-Type": media.mime, "Content-Length": String(media.size) },
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Could not read media" },
      { status: 500 }
    );
  }
}
