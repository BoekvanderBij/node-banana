import { NextRequest, NextResponse } from "next/server";
import { cancelJob, checkRender, readJob, startExport, startRender, statBlend } from "@/lib/server/blenderJobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Blender bridge for the 3D camera node (fork-only; src/lib/server/blenderJobs.ts does the work).
 *   POST   {action: "export", workflowPath, blendPath, productCollections?, productRatio?}  -> {job}
 *   POST   {action: "render", workflowPath, blendPath, camera, passes: [{id, script, args}], key} -> {job}
 *   GET    ?job=<id>  -> {job}
 *   GET    ?stat=1&workflowPath=…&blendPath=…  -> {mtime}   (has the .blend changed since the export?)
 *   GET    ?check=<render log id>&workflowPath=…  -> {changed}   (input files changed since that render)
 *   DELETE ?job=<id>  -> {job}   (stops Blender)
 * A job answers at once; the node polls GET until the state is done, error or cancelled.
 */
/**
 * Only the app's own pages (or local tools that send no Origin, such as nb.py) may start or stop Blender: a page on
 * another site always sends its Origin with a POST or DELETE, and cannot send a JSON body without a CORS preflight,
 * which this route never answers.
 */
function refused(request: NextRequest, needJson: boolean): NextResponse | null {
  const origin = request.headers.get("origin");
  if (origin && origin !== request.nextUrl.origin) {
    let host = "";
    try { host = new URL(origin).host; } catch { /* not a URL */ }
    if (host !== request.headers.get("host")) {
      return NextResponse.json({ success: false, error: "Blender runs only for this app's own pages." }, { status: 403 });
    }
  }
  if (needJson && !(request.headers.get("content-type") ?? "").includes("application/json")) {
    return NextResponse.json({ success: false, error: "Send JSON (Content-Type: application/json)." }, { status: 415 });
  }
  return null;
}

export async function POST(request: NextRequest) {
  const no = refused(request, true);
  if (no) return no;
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Body is not JSON." }, { status: 400 });
  }
  const action = body.action;
  const result =
    action === "export"
      ? await startExport(body as never)
      : action === "render"
        ? await startRender(body as never)
        : { ok: false as const, error: "action must be export or render." };
  if (!result.ok) return NextResponse.json({ success: false, error: result.error }, { status: 400 });
  return NextResponse.json({ success: true, job: result.job });
}

export async function GET(request: NextRequest) {
  const no = refused(request, false);
  if (no) return no;
  const q = request.nextUrl.searchParams;
  if (q.get("check")) {
    const r = await checkRender(q.get("workflowPath") ?? "", q.get("check") ?? "");
    if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: 400 });
    return NextResponse.json({ success: true, changed: r.changed });
  }
  if (q.get("stat")) {
    const r = await statBlend(q.get("workflowPath") ?? "", q.get("blendPath") ?? "");
    if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: 400 });
    return NextResponse.json({ success: true, mtime: r.mtime, file: r.file });
  }
  const id = request.nextUrl.searchParams.get("job") ?? "";
  const job = await readJob(id);
  if (!job) return NextResponse.json({ success: false, error: "No such job." }, { status: 404 });
  return NextResponse.json({ success: true, job });
}

export async function DELETE(request: NextRequest) {
  const no = refused(request, false);
  if (no) return no;
  const id = request.nextUrl.searchParams.get("job") ?? "";
  const job = await cancelJob(id);
  if (!job) return NextResponse.json({ success: false, error: "No such job." }, { status: 404 });
  return NextResponse.json({ success: true, job });
}
