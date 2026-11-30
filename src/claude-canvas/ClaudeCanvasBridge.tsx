"use client";

/**
 * Connects this tab to Claude's CLI (claude-canvas/PLAN.md). Every open tab connects and
 * reports its project; the relay routes each batch to the tab that has its project open.
 */
import { useEffect, useRef, useState } from "react";
import { CropKeeper } from "./CropKeeper";
import { ImageFit } from "./ImageFit";
import { useReactFlow } from "@xyflow/react";
import { useWorkflowStore } from "@/store/workflowStore";
import { runBatch } from "./ops";

type Mode = "connecting" | "connected" | "offline";

export function ClaudeCanvasBridge() {
  const flow = useReactFlow();
  const flowRef = useRef(flow);
  flowRef.current = flow;
  const [mode, setMode] = useState<Mode>("connecting");
  const [lastOps, setLastOps] = useState<string>("");
  const workflowName = useWorkflowStore((s) => s.workflowName);
  const savePath = useWorkflowStore((s) => s.saveDirectoryPath);
  const clientId = useRef(`tab-${Math.random().toString(36).slice(2, 8)}`);
  const modeRef = useRef<Mode>("connecting");

  // Tell the server which project this tab has open
  useEffect(() => {
    if (mode !== "connected") return;
    void fetch("/api/claude-canvas/result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client: clientId.current, info: { project: workflowName, path: savePath } }),
    }).catch(() => {});
  }, [mode, workflowName, savePath]);

  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;

    const set = (m: Mode) => {
      modeRef.current = m;
      setMode(m);
    };

    const connect = () => {
      if (stopped) return;
      es = new EventSource(`/api/claude-canvas/stream?client=${clientId.current}`);
      es.addEventListener("hello", () => set("connected"));
      es.addEventListener("ops", async (ev) => {
        if (modeRef.current !== "connected") return;
        const { batchId, ops } = JSON.parse((ev as MessageEvent).data);
        setLastOps(ops.map((o: { op: string }) => o.op).join(", "));
        const results = await runBatch(ops, flowRef.current);
        await fetch("/api/claude-canvas/result", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ batchId, results, client: clientId.current }),
        });
      });
      es.onerror = () => {
        set("offline");
        es?.close();
        retry = setTimeout(connect, 3000);
      };
    };

    connect();
    return () => {
      stopped = true;
      if (retry) clearTimeout(retry);
      es?.close();
    };
  }, []);

  const label =
    mode === "connected" ? `Claude connected${workflowName ? ` · ${workflowName}` : ""}` :
    mode === "offline" ? "Claude: reconnecting…" : "Claude: connecting…";
  const dot = mode === "connected" ? "#DDF247" : "#f59e0b";

  return (
    <div
      title={lastOps ? `Last from Claude: ${lastOps}` : "Claude Canvas bridge"}
      style={{
        position: "fixed", left: 12, bottom: 12, zIndex: 60, display: "flex", alignItems: "center", gap: 6,
        padding: "4px 10px", borderRadius: 999, background: "rgba(23,23,23,.9)", border: "1px solid #404040",
        color: "#d4d4d4", fontSize: 11, pointerEvents: "auto",
      }}
    >
      <span style={{ width: 7, height: 7, borderRadius: 999, background: dot }} />
      {label}
      <CropKeeper />
      <ImageFit />
    </div>
  );
}
