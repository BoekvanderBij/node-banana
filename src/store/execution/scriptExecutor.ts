/**
 * Script node executor (fork-only, claude-canvas/PLAN.md phase 3).
 * Sends the connected images, text and the node's params to /api/claude-canvas/script and
 * shows what the script returns. Runs locally; never calls a paid API.
 */
import type { NodeExecutionContext } from "./types";
import type { ScriptNodeData } from "@/types";

export async function executeScript(ctx: NodeExecutionContext): Promise<void> {
  const { node, getConnectedInputs, updateNodeData, getFreshNode } = ctx;
  updateNodeData(node.id, { status: "loading", error: null });
  try {
    const fresh = (getFreshNode(node.id)?.data ?? node.data) as ScriptNodeData;
    if (!fresh.script) throw new Error("Pick a script first.");
    const { images, text } = getConnectedInputs(node.id);
    const res = await fetch("/api/claude-canvas/script", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ script: fresh.script, images, text, params: fresh.params ?? {} }),
    });
    const out = await res.json();
    if (!out.success) throw new Error(out.error || `Script failed (${res.status}).`);
    updateNodeData(node.id, {
      outputImage: out.images?.[0] ?? null,
      outputImages: out.images ?? [],
      outputText: out.text ?? null,
      status: "complete",
      error: null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateNodeData(node.id, { status: "error", error: message });
    throw err instanceof Error ? err : new Error(message);
  }
}
