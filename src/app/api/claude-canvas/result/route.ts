import { NextRequest, NextResponse } from "next/server";
import { resolveBatch, updateClientInfo, type OpResult } from "@/claude-canvas/relay";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A tab posts the results of a batch here, or (without batchId) which project it has open. */
export async function POST(request: NextRequest) {
  const body = (await request.json()) as {
    batchId?: string;
    results?: OpResult[];
    client?: string;
    info?: Record<string, unknown>;
  };
  if (body.client && body.info) updateClientInfo(body.client, body.info);
  if (body.batchId) {
    const ok = resolveBatch(body.batchId, body.results ?? [], body.client);
    return NextResponse.json({ ok });
  }
  return NextResponse.json({ ok: true });
}
