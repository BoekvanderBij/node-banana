"use client";

/**
 * fork-only (fold groups): the box a folded group draws as. Display-only React Flow node (type
 * "groupCollapsed", id `__fold__:<groupId>`): never in the store, never saved. Ports are
 * computed in src/utils/groupFold.ts; their handles are not connectable (unfold to wire).
 */
import { memo, useEffect, useRef, useState } from "react";
import { Handle, Position, type NodeProps, type Node } from "@xyflow/react";
import { useShallow } from "zustand/shallow";
import { useWorkflowStore, GROUP_COLORS } from "@/store/workflowStore";
import { FOLD_BOX, foldPortCenterY, type FoldNodeData } from "@/utils/groupFold";

type FoldNode = Node<FoldNodeData, "groupCollapsed">;

function useGroupStatus(groupId: string) {
  return useWorkflowStore(
    useShallow((s) => {
      let running = 0, done = 0, error = 0;
      const errors: string[] = [];
      const active = s.isRunning ? new Set(s.currentNodeIds) : null;
      for (const n of s.nodes) {
        if (n.groupId !== groupId) continue;
        const d = n.data as { status?: string; customTitle?: string };
        if (d?.status === "loading" || active?.has(n.id)) running++;
        else if (d?.status === "error") {
          error++;
          errors.push(d.customTitle || n.type || n.id);
        } else if (d?.status === "complete") done++;
      }
      return { running, done, error, errors: errors.join(", "), busy: s.isRunning };
    })
  );
}

export const GroupFoldNode = memo(function GroupFoldNode({ data }: NodeProps<FoldNode>) {
  const { groupId, name, color, memberCount, inputs, outputs } = data;
  const status = useGroupStatus(groupId);
  const setGroupCollapsed = useWorkflowStore((s) => s.setGroupCollapsed);
  const setAllGroupsCollapsed = useWorkflowStore((s) => s.setAllGroupsCollapsed);
  const runGroup = useWorkflowStore((s) => s.runGroup);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as globalThis.Node)) setMenu(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  const bg = GROUP_COLORS[color] ?? GROUP_COLORS.neutral;
  const parts = [
    status.running ? `${status.running} running` : "",
    status.done ? `${status.done} done` : "",
    status.error ? `${status.error} error${status.error > 1 ? "s" : ""}` : "",
  ].filter(Boolean);
  const height = FOLD_BOX.header + Math.max(1, inputs.length, outputs.length) * FOLD_BOX.row + FOLD_BOX.padBottom;

  return (
    <div
      className={`relative rounded-lg bg-neutral-800 shadow-lg border ${
        status.running ? "border-blue-500 ring-1 ring-blue-500/20" : status.error ? "border-red-500" : "border-neutral-700/60"
      }`}
      style={{ width: FOLD_BOX.width, height }}
      data-fold-group={groupId}
      onDoubleClick={(e) => { e.stopPropagation(); setGroupCollapsed(groupId, false); }}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu(true); }}
      title="Folded group: double-click to unfold"
    >
      {/* Header: colour, name, member count, run, unfold */}
      <div
        className="absolute left-0 right-0 top-0 h-9 rounded-t-lg flex items-center gap-2 pl-3 pr-1.5"
        style={{ backgroundColor: bg }}
      >
        <span className="text-xs font-medium text-white truncate flex-1 min-w-0">{name}</span>
        <span className="text-[10px] text-white/60 shrink-0">{memberCount} node{memberCount === 1 ? "" : "s"}</span>
        <button
          className="nodrag nopan h-6 px-2 rounded-md text-[11px] font-medium text-white bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1"
          disabled={status.busy || memberCount === 0}
          title={status.busy ? "A run is already going" : "Run all nodes in this group, in order"}
          onClick={(e) => { e.stopPropagation(); void runGroup(groupId); }}
        >
          <svg className="w-3 h-3" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
          Run
        </button>
        <button
          className="nodrag nopan w-6 h-6 rounded-md flex items-center justify-center text-white/80 hover:bg-white/20"
          title="Unfold group"
          aria-label="Unfold group"
          onClick={(e) => { e.stopPropagation(); setGroupCollapsed(groupId, false); }}
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4" />
          </svg>
        </button>
      </div>

      {/* Status */}
      <div className="absolute left-3 right-3 text-[11px] text-neutral-300 truncate" style={{ top: 42 }}>
        {parts.length ? parts.join(" · ") : "idle"}
      </div>
      {status.errors && (
        <div className="absolute left-3 right-3 text-[10px] text-red-400 truncate" style={{ top: 60 }} title={status.errors}>
          {status.errors}
        </div>
      )}
      <div className="absolute left-3 right-3 border-t border-neutral-700/60" style={{ top: FOLD_BOX.header - 6 }} />

      {/* Port labels */}
      {inputs.map((p, i) => (
        <div
          key={`in-${p.id}`}
          className="absolute left-3 text-[10px] text-neutral-400 truncate"
          style={{ top: foldPortCenterY(i) - 7, maxWidth: FOLD_BOX.width / 2 - 16, lineHeight: "14px" }}
          title={p.label}
        >
          {p.label}
        </div>
      ))}
      {outputs.map((p, i) => (
        <div
          key={`out-${p.id}`}
          className="absolute right-3 text-[10px] text-neutral-400 truncate text-right"
          style={{ top: foldPortCenterY(i) - 7, maxWidth: FOLD_BOX.width / 2 - 16, lineHeight: "14px" }}
          title={p.label}
        >
          {p.label}
        </div>
      ))}

      {/* Handles: positions match the explicit `handles` in groupFold.ts. Not connectable. */}
      {inputs.map((p, i) => (
        <Handle
          key={`h-in-${p.id}`}
          type="target"
          position={Position.Left}
          id={p.id}
          data-handletype={p.kind}
          isConnectable={false}
          title="Unfold the group to connect to its nodes"
          style={{ top: foldPortCenterY(i), zIndex: 10 }}
        />
      ))}
      {outputs.map((p, i) => (
        <Handle
          key={`h-out-${p.id}`}
          type="source"
          position={Position.Right}
          id={p.id}
          data-handletype={p.kind}
          isConnectable={false}
          title="Unfold the group to connect from its nodes"
          style={{ top: foldPortCenterY(i), zIndex: 10 }}
        />
      ))}

      {menu && (
        <div
          ref={menuRef}
          className="nodrag nopan absolute left-2 top-10 z-50 bg-neutral-800/95 backdrop-blur rounded-lg py-1 min-w-[150px] shadow-lg shadow-black/30 border border-neutral-700"
        >
          {[
            { label: "Unfold", run: () => setGroupCollapsed(groupId, false) },
            { label: "Run group", run: () => void runGroup(groupId), disabled: status.busy },
            { label: "Fold all groups", run: () => setAllGroupsCollapsed(true) },
            { label: "Unfold all groups", run: () => setAllGroupsCollapsed(false) },
          ].map((item) => (
            <button
              key={item.label}
              disabled={item.disabled}
              onClick={(e) => { e.stopPropagation(); setMenu(false); item.run(); }}
              className="flex items-center px-3 py-1.5 w-full hover:bg-white/10 text-xs text-white/80 disabled:opacity-40 text-left"
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});
