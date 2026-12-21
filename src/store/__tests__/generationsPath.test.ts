// fork-only (21 Dec 2026): the history arrows load runs from generationsPath; it must follow the project's folder.
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.hoisted(() => {
  const mem: Record<string, string> = {};
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => (k in mem ? mem[k] : null),
      setItem: (k: string, v: string) => { mem[k] = String(v); },
      removeItem: (k: string) => { delete mem[k]; },
      clear: () => { for (const k of Object.keys(mem)) delete mem[k]; },
    },
  });
});
vi.mock("@/components/Toast", () => ({ useToast: { getState: () => ({ show: vi.fn() }) } }));
vi.mock("@/utils/logger", () => ({
  logger: {
    info: vi.fn(), warn: vi.fn(), error: vi.fn(),
    startSession: vi.fn().mockResolvedValue(undefined),
    endSession: vi.fn().mockResolvedValue(undefined),
    getCurrentSession: vi.fn().mockReturnValue(null),
  },
}));

import { useWorkflowStore, generationsDirFor } from "../workflowStore";
import { saveSaveConfig } from "../utils/localStorage";

const workflow = { version: 1, id: "wf-moved", name: "moved", nodes: [], edges: [] };

describe("generationsPath follows the project folder", () => {
  beforeEach(() => localStorage.clear());

  it("ignores a stored path from the folder the project had before it moved", async () => {
    // A save in a stale tab stored the new folder with the old generations path.
    saveSaveConfig({ workflowId: "wf-moved", name: "moved", directoryPath: "/p/new-name", generationsPath: "/p/old-name/generations", lastSavedAt: 1 });
    await useWorkflowStore.getState().loadWorkflow(JSON.parse(JSON.stringify(workflow)), "/p/new-name");
    expect(useWorkflowStore.getState().generationsPath).toBe("/p/new-name/generations");
  });

  it("does not carry the previous project's path into a new project", () => {
    useWorkflowStore.setState({ generationsPath: "/p/other/generations" });
    useWorkflowStore.getState().setWorkflowMetadata("wf-2", "two", "/p/two");
    expect(useWorkflowStore.getState().generationsPath).toBe("/p/two/generations");
  });

  it("keeps Windows separators", () => {
    expect(generationsDirFor("D:\\Files\\proj")).toBe("D:\\Files\\proj\\generations");
    expect(generationsDirFor(null)).toBeNull();
  });
});
