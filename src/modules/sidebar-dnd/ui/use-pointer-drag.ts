import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { pfDebug } from "../../../shared/ui/debug-log";
import {
  evaluateDrop,
  type DropEvaluation,
  type DropRuleContext,
} from "../models/drop-rules";
import {
  planChatDrop,
  type ChatDrop,
  type ChatTarget,
  type DropTargetEntry,
} from "../models/tree-order";
import { hitRow, useDragGesture, type DragPoint } from "./use-drag-gesture";

export type { DropTargetEntry } from "../models/tree-order";

export interface ActivePointerDrag extends DragPoint {
  threads: readonly PluginSidebarThread[];
  dropKey: string | null;
  evaluation: DropEvaluation | null;
  insertion: ChatDrop | null;
}

export interface UsePointerDragOptions {
  scrollElement: HTMLElement | null | undefined;
  disabled: boolean;
  context: DropRuleContext;
  getDropTarget: (key: string) => DropTargetEntry | undefined;
  chatTargets: ReadonlyMap<string, ChatTarget>;
  onInsert: (drop: ChatDrop) => void;
  onDrop: (
    threads: readonly PluginSidebarThread[],
    target: DropTargetEntry,
    evaluation: DropEvaluation,
  ) => void;
}

export function usePointerDrag(options: UsePointerDragOptions) {
  const { getDropTarget, context, onDrop, chatTargets, onInsert } = options;
  const { begin, ...state } = useDragGesture<
    readonly PluginSidebarThread[],
    ActivePointerDrag
  >({
    ...options,
    resolve(threads, point) {
      const row = point.outsideSidebar ? null : hitRow(point.x, point.y);
      const entry = row && !row.thread ? getDropTarget(row.key) : undefined;
      return {
        ...point,
        threads,
        dropKey: entry?.key ?? null,
        evaluation: entry
          ? evaluateDrop(threads, entry.folder, entry.root, context)
          : null,
        insertion: row?.thread
          ? planChatDrop(threads, row, chatTargets, context)
          : null,
      };
    },
    onDrop({ threads, insertion, dropKey, evaluation }) {
      if (insertion) return onInsert(insertion);
      const target = dropKey && getDropTarget(dropKey);
      if (target && evaluation) {
        pfDebug("dnd", "drop", { count: threads.length, target: dropKey });
        onDrop(threads, target, evaluation);
      }
    },
  });
  return {
    ...state,
    onPointerDown(
      event: React.PointerEvent<HTMLElement>,
      threads: readonly PluginSidebarThread[],
    ) {
      if (
        !threads.length ||
        (event.target instanceof Element &&
          event.target.closest(
            'button, input, textarea, select, [role="menu"], [role="menuitem"]',
          ))
      )
        return;
      begin(event, threads);
    },
  };
}
