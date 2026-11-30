import { NextRequest } from "next/server";
import { registerClient } from "@/claude-canvas/relay";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** SSE channel to one Node Banana tab. Every tab keeps its own; batches are routed by project. */
export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("client") || `tab-${Date.now()}`;
  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let unregister: () => void = () => {};

  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      const close = () => {
        if (heartbeat) clearInterval(heartbeat);
        unregister();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      unregister = registerClient({ id, send, close, connectedAt: Date.now(), info: {} });
      send("hello", { client: id });
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {
          close();
        }
      }, 15000);
      request.signal.addEventListener("abort", close);
    },
    cancel() {
      if (heartbeat) clearInterval(heartbeat);
      unregister();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
