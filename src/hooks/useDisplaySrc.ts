/**
 * fork-only (media links, PLAN-heavy-projects.md Part 1c): the preview of a stored image sized to
 * how large its node is on screen (node size x zoom x devicePixelRatio, in fixed steps so the
 * server's preview cache hits). For DISPLAY only; see displaySrc.
 */
import { useCallback } from "react";
import { useStore, type ReactFlowState } from "@xyflow/react";
import { displaySrc, displayStep } from "@/utils/mediaLink";

const DEFAULT_NODE_SIZE = 350;

export function useDisplayWidth(nodeId: string): number {
  return useStore(
    useCallback(
      (state: ReactFlowState) => {
        const node = state.nodeLookup.get(nodeId);
        const w = node?.measured?.width ?? DEFAULT_NODE_SIZE;
        const h = node?.measured?.height ?? 0;
        const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
        return displayStep(Math.max(w, h) * state.transform[2] * dpr);
      },
      [nodeId]
    )
  );
}

export function useDisplaySrc<T extends string | null | undefined>(src: T, nodeId: string): T | string {
  return displaySrc(src, useDisplayWidth(nodeId));
}
