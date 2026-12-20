"use client";

/**
 * fork-only: a refresh reopens the project this tab had open, at the same view.
 * Each tab keeps its own entry in sessionStorage (it survives a reload but not
 * closing the tab), so two tabs on two projects each come back to their own.
 * The project is read from disk, so a refresh shows the last saved state.
 */
import { useEffect } from "react";
import { useReactFlow, type Viewport } from "@xyflow/react";
import { useWorkflowStore } from "@/store/workflowStore";

const KEY = "node-banana-tab-project";

interface TabEntry {
  path: string;
  viewport?: Viewport;
}

function read(): TabEntry | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as TabEntry) : null;
  } catch {
    return null;
  }
}

function write(entry: TabEntry | null) {
  try {
    if (entry) sessionStorage.setItem(KEY, JSON.stringify(entry));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage full or blocked: a refresh simply opens the start screen */
  }
}

export function TabRestore() {
  const flow = useReactFlow();

  // Restore once, on page load.
  useEffect(() => {
    const entry = read();
    if (!entry?.path || useWorkflowStore.getState().saveDirectoryPath) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/workflow?path=${encodeURIComponent(entry.path)}&load=true`);
        const out = await res.json();
        if (cancelled) return;
        if (!out.success) {
          write(null);
          return;
        }
        await useWorkflowStore.getState().loadWorkflow(out.workflow, entry.path);
        if (!entry.viewport) return;
        // Wait until the nodes are measured (React Flow's initial fitView runs then), then put the view back.
        const start = Date.now();
        while (!cancelled && Date.now() - start < 4000) {
          const nodes = flow.getNodes();
          if (nodes.length && nodes.every((n) => n.measured?.width)) break;
          await new Promise((r) => setTimeout(r, 50));
        }
        await new Promise((r) => setTimeout(r, 150));
        if (!cancelled) flow.setViewport(entry.viewport);
      } catch {
        /* folder gone or server down: leave the start screen */
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Remember the open project, and the view as the page goes away.
  useEffect(() => {
    // A project already open when this mounts (hot reload) is remembered too.
    const open = useWorkflowStore.getState().saveDirectoryPath;
    if (open && read()?.path !== open) write({ path: open });
    const unsub = useWorkflowStore.subscribe((s, prev) => {
      if (s.saveDirectoryPath === prev.saveDirectoryPath) return;
      write(s.saveDirectoryPath ? { path: s.saveDirectoryPath } : null);
    });
    const onHide = () => {
      const path = useWorkflowStore.getState().saveDirectoryPath;
      if (path) write({ path, viewport: flow.getViewport() });
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      unsub();
      window.removeEventListener("pagehide", onHide);
    };
  }, [flow]);

  return null;
}
