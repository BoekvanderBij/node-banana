import { NextRequest, NextResponse } from "next/server";
import { RelayError, sendBatch, status, type CanvasOp } from "@/claude-canvas/relay";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Which tabs are connected with which project; `?project=` shows the tab a batch would go to. */
export async function GET(request: NextRequest) {
  return NextResponse.json(status(request.nextUrl.searchParams.get("project")));
}

/** Claude's CLI posts a batch of ops for one tab (`project`: name or path); that tab applies them and answers. */
export async function POST(request: NextRequest) {
  let body: { ops?: CanvasOp[]; timeoutMs?: number; project?: string | null };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Body must be JSON: {\"ops\": [...]}" }, { status: 400 });
  }
  const ops = Array.isArray(body.ops) ? body.ops : [];
  if (ops.length === 0 || ops.some((o) => !o || typeof o.op !== "string")) {
    return NextResponse.json({ ok: false, error: "Give a non-empty ops list; every op needs an \"op\" name." }, { status: 400 });
  }
  try {
    const timeout = Math.min(Math.max(body.timeoutMs ?? 30000, 1000), 120000);
    const { results, tab, warning } = await sendBatch(ops, timeout, body.project);
    return NextResponse.json({ ok: results.every((r) => r.ok), results, tab, ...(warning ? { warning } : {}) });
  } catch (e) {
    const code = e instanceof RelayError ? e.status : 504;
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: code });
  }
}
