/**
 * PhotoCraft live link (fork-only): the PhotoCraft node's server side. Design and tests:
 * docs/photocraft-live-link.md, docs/testing/photocraft-live-link.md.
 *
 * POST {action: "sync", workflowPath, nodeId, input?, wantInputHash?, sourceDoc?, layerId?}
 *   → SyncResult + outputImage (a media link to the flattened document).
 *   `input` (media link, data URL or http URL) is sent when the node runs; a poll sends only
 *   wantInputHash, so the node follows saves in PhotoCraft without sending the image again.
 * POST {action: "rebase", …}  starts a new document from the input (after a shape change).
 * POST {action: "open", workflowPath, nodeId}  opens the document in the PhotoCraft window
 *   through the Nano Banana PhotoCraft add-on.
 */
import { NextRequest, NextResponse } from "next/server";
import { existsSync } from "fs";
import path from "path";
import { validateWorkflowPath } from "@/utils/pathValidation";
import { parseMediaLink, buildMediaLink } from "@/utils/mediaLink";
import { readMediaLink } from "@/lib/server/resolveMediaLinks";
import { syncLink } from "@/lib/server/photocraftLink/sync";
import { linkPaths } from "@/lib/server/photocraftLink/link";
import { windowOpen, windowState } from "@/lib/server/photocraftLink/window";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

async function inputBytes(src: string): Promise<Buffer> {
  if (parseMediaLink(src)) return (await readMediaLink(src)).buffer;
  if (src.startsWith("data:")) return Buffer.from(src.split(",", 2)[1] ?? "", "base64");
  if (/^https?:\/\//.test(src)) {
    const r = await fetch(src);
    if (!r.ok) throw new Error(`Could not download the input image (${r.status}).`);
    return Buffer.from(await r.arrayBuffer());
  }
  throw new Error("The input is not an image link.");
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON" }, { status: 400 });
  }
  const action = String(body.action ?? "sync");
  const nodeId = typeof body.nodeId === "string" ? body.nodeId : "";
  const workflowPath = typeof body.workflowPath === "string" ? body.workflowPath : "";
  if (!nodeId || !workflowPath) {
    return NextResponse.json({ success: false, error: "Save the project first: the PhotoCraft document lives in the project folder." }, { status: 400 });
  }
  const valid = validateWorkflowPath(workflowPath);
  if (!valid.valid || !existsSync(workflowPath)) {
    return NextResponse.json({ success: false, error: valid.error ?? "The project folder does not exist." }, { status: 400 });
  }

  try {
    if (action === "open") {
      const paths = await linkPaths(workflowPath, nodeId);
      if (!existsSync(paths.doc)) return NextResponse.json({ success: false, error: "Run the node first: it has no PhotoCraft document yet." }, { status: 409 });
      const r = await windowOpen(paths.doc);
      return NextResponse.json({ success: r.opened, error: r.opened ? null : `Could not open it in PhotoCraft: ${r.reason}`, doc: paths.doc });
    }
    if (action === "state") {
      const paths = await linkPaths(workflowPath, nodeId);
      return NextResponse.json({ success: true, doc: paths.doc, window: await windowState(paths.doc) });
    }
    if (action !== "sync" && action !== "rebase") {
      return NextResponse.json({ success: false, error: `Unknown action ${action}` }, { status: 400 });
    }
    const input = typeof body.input === "string" && body.input ? await inputBytes(body.input) : null;
    const result = await syncLink({
      projectDir: workflowPath,
      nodeId,
      input,
      wantInputHash: typeof body.wantInputHash === "string" ? body.wantInputHash : null,
      sourceDoc: typeof body.sourceDoc === "string" ? body.sourceDoc : null,
      layerId: typeof body.layerId === "number" ? body.layerId : null,
      rebase: action === "rebase",
    });
    return NextResponse.json({
      success: true,
      ...result,
      docPath: path.join(workflowPath, result.doc),
      outputImage: result.output ? buildMediaLink(workflowPath, result.output.id) : null,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
