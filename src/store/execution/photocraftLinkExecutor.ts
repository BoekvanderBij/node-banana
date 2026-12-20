/**
 * PhotoCraft live link executor (fork-only). Running the node puts the connected image into the
 * bottom layer of the node's PhotoCraft document (created on the first run) and shows the
 * flattened document as the output. Free: no provider is called. Afterwards the node follows
 * saves in PhotoCraft by itself (PhotoCraftLinkNode polls).
 */
import type { NodeExecutionContext } from "./types";
import {
  syncPhotoCraftLink, dataFromAnswer, blocksRun, type PhotoCraftLinkNodeData,
} from "@/claude-canvas/photocraftLink/photocraftLinkNode";

export async function executePhotoCraftLink(ctx: NodeExecutionContext): Promise<void> {
  const { node, getConnectedInputs, updateNodeData, getFreshNode, saveDirectoryPath, signal } = ctx;
  updateNodeData(node.id, { status: "loading", error: null });
  try {
    if (!saveDirectoryPath) throw new Error("Save the project first: the PhotoCraft document lives in the project folder.");
    const data = (getFreshNode(node.id)?.data ?? node.data) as PhotoCraftLinkNodeData;
    const input = getConnectedInputs(node.id).images[0] ?? null;
    if (!input) throw new Error("Connect an image to the PhotoCraft node.");
    const answer = await syncPhotoCraftLink({ workflowPath: saveDirectoryPath, nodeId: node.id, data, input, signal });
    const patch = dataFromAnswer(answer, input);
    if (blocksRun(answer.status)) {
      updateNodeData(node.id, { ...patch, status: "error", error: answer.message });
      throw new Error(answer.message ?? "The PhotoCraft document could not take this input.");
    }
    updateNodeData(node.id, { ...patch, status: "complete", error: null });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateNodeData(node.id, { status: "error", error: message });
    throw err instanceof Error ? err : new Error(message);
  }
}
