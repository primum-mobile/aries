// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

/**
 * Nested chart-collection tree. Reusable: it renders the daemon's collection
 * list (with `parentPath`) and forwards intent (select, expand, nest, rename,
 * new inside); callers own persistence and daemon calls.
 */

import * as React from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight } from "lucide-react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  buildCollectionTree,
  canNestCollection,
  flattenCollectionTree,
  type CollectionTreeItem,
  type FlatCollectionNode,
} from "@/lib/collection-tree";
import { useT } from "@/lib/i18n/i18n";
import { sidebarRowPaddingLeft } from "@/lib/sidebar-tree-indent";
import { cn } from "@/lib/utils";

const ALL_ID = "\u0000all";
const CHART_DRAG_PREFIX = "\u0000chart:";

/** Drag id for a chart row dropped onto a collection. */
export function chartDragId(key: string): string {
  return CHART_DRAG_PREFIX + key;
}

function chartKeyOf(id: string | null): string | null {
  return id?.startsWith(CHART_DRAG_PREFIX) ? id.slice(CHART_DRAG_PREFIX.length) : null;
}

export type ChartDropHandlers = {
  /** A chart row started dragging at this pointer; the caller decides which charts travel with it. */
  onStart: (key: string, pointer: { x: number; y: number }) => void;
  onDrop: (key: string, collectionPath: string) => void;
  /** The drag finished without a drop on a collection. */
  onEnd: () => void;
  /** What follows the pointer while charts are dragged; `overTarget` while a collection takes the drop. */
  renderGhost: (key: string, overTarget: boolean) => React.ReactNode;
};

type DragScope = {
  activeId: string | null;
  overId: string | null;
  dropAllowed: (activeId: string | null, targetId: string) => boolean;
};

const DragScopeContext = React.createContext<DragScope | null>(null);

// Chart rows are wide; their target is the collection under the pointer.
const collisionDetection: CollisionDetection = (args) =>
  chartKeyOf(String(args.active.id)) !== null ? pointerWithin(args) : rectIntersection(args);

/**
 * One drag world for the collection tree and anything dropped onto it. Wrap
 * the tree and the chart list in it to let chart rows land on collections;
 * a tree outside a scope makes its own (nesting only).
 */
export function CollectionDragScope({
  collections,
  onNest,
  charts,
  children,
}: {
  collections: readonly CollectionTreeItem[];
  onNest?: (source: string, parent: string | null) => void;
  charts?: ChartDropHandlers;
  children: React.ReactNode;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [overId, setOverId] = React.useState<string | null>(null);

  const dropAllowed = React.useCallback((active: string | null, targetId: string) => {
    if (active === null) return false;
    if (chartKeyOf(active) !== null) {
      return !!charts && targetId !== ALL_ID && collections.some((item) => item.path === targetId);
    }
    return !!onNest && canNestCollection(collections, active, targetId === ALL_ID ? null : targetId);
  }, [charts, collections, onNest]);

  const scope = React.useMemo(() => ({ activeId, overId, dropAllowed }), [activeId, overId, dropAllowed]);
  const end = () => {
    setActiveId(null);
    setOverId(null);
  };
  const onDragEnd = (event: DragEndEvent) => {
    end();
    const source = String(event.active.id);
    const target = event.over ? String(event.over.id) : null;
    const chartKey = chartKeyOf(source);
    if (!target || !dropAllowed(source, target)) {
      if (chartKey !== null) charts?.onEnd();
      return;
    }
    if (chartKey !== null) charts?.onDrop(chartKey, target);
    else onNest?.(source, target === ALL_ID ? null : target);
  };
  const chartKey = chartKeyOf(activeId);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={(event) => {
        const id = String(event.active.id);
        setActiveId(id);
        const key = chartKeyOf(id);
        const pointer = event.activatorEvent as PointerEvent;
        if (key !== null) charts?.onStart(key, { x: pointer.clientX, y: pointer.clientY });
      }}
      onDragOver={(event) => setOverId(event.over ? String(event.over.id) : null)}
      onDragEnd={onDragEnd}
      onDragCancel={(event) => {
        end();
        if (chartKeyOf(String(event.active.id)) !== null) charts?.onEnd();
      }}
    >
      <DragScopeContext.Provider value={scope}>{children}</DragScopeContext.Provider>
      {charts && typeof document !== "undefined"
        ? createPortal(
            <DragOverlay dropAnimation={null}>
              {chartKey !== null ? charts.renderGhost(chartKey, overId !== null && dropAllowed(activeId, overId)) : null}
            </DragOverlay>,
            document.body,
          )
        : null}
    </DndContext>
  );
}

/** Makes a chart row draggable onto the collection tree of the enclosing scope. */
export function useChartRowDrag(key: string, disabled = false) {
  const drag = useDraggable({ id: chartDragId(key), disabled });
  return { setNodeRef: drag.setNodeRef, listeners: drag.listeners, isDragging: drag.isDragging };
}

export type CollectionTreeProps<T extends CollectionTreeItem> = {
  collections: readonly T[];
  /** null = all charts. */
  selectedPaths: ReadonlySet<string> | null;
  onSelectionChange: (paths: string[] | null) => void;
  expandedPaths: readonly string[];
  onExpandedChange: (paths: string[]) => void;
  onNest?: (source: string, parent: string | null) => void;
  onRename?: (path: string, name: string) => void;
  onNewInside?: (parent: string) => void;
  /** Includes the "All charts" row (default true). */
  showAll?: boolean;
};

export function CollectionTree<T extends CollectionTreeItem>(props: CollectionTreeProps<T>) {
  const scope = React.useContext(DragScopeContext);
  if (scope) return <CollectionTreeBody {...props} />;
  return (
    <CollectionDragScope collections={props.collections} onNest={props.onNest}>
      <CollectionTreeBody {...props} />
    </CollectionDragScope>
  );
}

function CollectionTreeBody<T extends CollectionTreeItem>({
  collections,
  selectedPaths,
  onSelectionChange,
  expandedPaths,
  onExpandedChange,
  onNest,
  onRename,
  onNewInside,
  showAll = true,
}: CollectionTreeProps<T>) {
  const t = useT();
  const expanded = React.useMemo(() => new Set(expandedPaths), [expandedPaths]);
  const roots = React.useMemo(() => buildCollectionTree(collections), [collections]);
  const nodes = React.useMemo(() => flattenCollectionTree(roots, expanded), [roots, expanded]);
  const ids = React.useMemo(
    () => [...(showAll ? [ALL_ID] : []), ...nodes.map((node) => node.item.path)],
    [nodes, showAll],
  );
  const [focusedId, setFocusedId] = React.useState<string | null>(null);
  const [renaming, setRenaming] = React.useState<{ path: string; value: string } | null>(null);
  const [menuPath, setMenuPath] = React.useState<string | null>(null);
  const { activeId: activeDrag, overId, dropAllowed } = React.useContext(DragScopeContext)!;
  const itemRefs = React.useRef(new Map<string, HTMLElement>());
  const registerItem = React.useCallback((id: string, element: HTMLElement | null) => {
    if (element) itemRefs.current.set(id, element);
    else itemRefs.current.delete(id);
  }, []);
  const tabStop = focusedId && ids.includes(focusedId) ? focusedId : ids[0] ?? null;

  const isSelected = (id: string) =>
    id === ALL_ID ? selectedPaths === null : selectedPaths?.has(id) === true;

  const focusId = (id: string) => {
    setFocusedId(id);
    itemRefs.current.get(id)?.focus();
  };

  const selectId = (id: string, additive: boolean) => {
    if (id === ALL_ID) {
      onSelectionChange(null);
      return;
    }
    if (!additive) {
      onSelectionChange([id]);
      return;
    }
    const next = new Set(selectedPaths ?? []);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelectionChange(next.size ? [...next] : null);
  };

  const setNodeExpanded = (path: string, open: boolean) => {
    if (open === expanded.has(path)) return;
    onExpandedChange(open ? [...expandedPaths, path] : expandedPaths.filter((item) => item !== path));
  };

  const nodeById = (id: string) => nodes.find((node) => node.item.path === id) ?? null;

  const startRename = (path: string) => {
    const node = nodeById(path);
    if (!node || !onRename) return;
    setRenaming({ path, value: node.item.name });
  };

  const renamingRef = React.useRef(renaming);
  React.useLayoutEffect(() => {
    renamingRef.current = renaming;
  }, [renaming]);
  const commitRename = () => {
    const current = renamingRef.current;
    if (!current) return;
    renamingRef.current = null;
    const node = nodeById(current.path);
    const name = current.value.trim();
    setRenaming(null);
    if (node && name && name !== node.item.name) onRename?.(current.path, name);
    focusId(current.path);
  };
  const cancelRename = () => {
    const current = renamingRef.current;
    renamingRef.current = null;
    setRenaming(null);
    if (current) focusId(current.path);
  };

  const onTreeKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (renaming || event.target instanceof HTMLInputElement) return;
    const current = tabStop;
    if (!current) return;
    const index = ids.indexOf(current);
    const node = current === ALL_ID ? null : nodeById(current);
    const move = (id: string | undefined) => {
      if (!id) return;
      focusId(id);
      selectId(id, false);
    };
    switch (event.key) {
      case "ArrowDown":
        move(ids[index + 1]);
        break;
      case "ArrowUp":
        move(ids[index - 1]);
        break;
      case "ArrowRight":
        if (node?.hasChildren) {
          if (!expanded.has(node.item.path)) setNodeExpanded(node.item.path, true);
          else move(ids[index + 1]);
        }
        break;
      case "ArrowLeft":
        if (node?.hasChildren && expanded.has(node.item.path)) setNodeExpanded(node.item.path, false);
        else if (node?.parentPath) move(node.parentPath);
        break;
      case "Enter":
      case "F2":
        if (node) startRename(node.item.path);
        break;
      case "Delete":
      case "Backspace":
        // Owned here so the picker does not delete the selected charts.
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const menuNode = menuPath ? nodeById(menuPath) : null;

  return (
    <>
      <ContextMenu onOpenChange={(open) => { if (!open) setMenuPath(null); }}>
        <ContextMenuTrigger
          render={
            <div
              role="tree"
              aria-label={t("picker.collectionTree.heading")}
              aria-multiselectable="true"
              data-collection-tree=""
              className="min-w-0 outline-none"
              onKeyDown={onTreeKeyDown}
            >
              {showAll ? (
                <CollectionTreeRow
                  id={ALL_ID}
                  label={t("picker.collectionTree.allCharts")}
                  depth={0}
                  draggable={false}
                  selected={isSelected(ALL_ID)}
                  tabbable={tabStop === ALL_ID}
                  dropTarget={overId === ALL_ID && dropAllowed(activeDrag, ALL_ID)}
                  registerItem={registerItem}
                  onFocus={() => setFocusedId(ALL_ID)}
                  onClick={() => selectId(ALL_ID, false)}
                />
              ) : null}
              {nodes.map((node) => (
                <CollectionTreeRow
                  key={node.item.path}
                  id={node.item.path}
                  node={node}
                  label={node.item.name}
                  depth={node.depth + (showAll ? 1 : 0)}
                  draggable={!!onNest && !renaming}
                  expanded={node.hasChildren ? expanded.has(node.item.path) : undefined}
                  selected={isSelected(node.item.path)}
                  tabbable={tabStop === node.item.path}
                  dropTarget={overId === node.item.path && dropAllowed(activeDrag, node.item.path)}
                  registerItem={registerItem}
                  onFocus={() => setFocusedId(node.item.path)}
                  onClick={(event) => {
                    setFocusedId(node.item.path);
                    selectId(node.item.path, event.metaKey || event.ctrlKey);
                  }}
                  onToggle={() => setNodeExpanded(node.item.path, !expanded.has(node.item.path))}
                  onContextMenu={() => setMenuPath(node.item.path)}
                  onRename={onRename ? () => startRename(node.item.path) : undefined}
                  renaming={renaming?.path === node.item.path ? renaming.value : null}
                  renameLabel={t("picker.collectionTree.nameLabel")}
                  onRenameChange={(value) => setRenaming((current) => current ? { ...current, value } : current)}
                  onRenameCommit={commitRename}
                  onRenameCancel={cancelRename}
                />
              ))}
            </div>
          }
        />
        {menuNode ? (
          <ContextMenuContent className="w-56">
            <ContextMenuItem
              disabled={!onNewInside}
              onClick={() => onNewInside?.(menuNode.item.path)}
            >
              {t("picker.collectionTree.newInside")}
            </ContextMenuItem>
            <ContextMenuItem
              disabled={!onRename}
              // Let the menu close and restore focus before the inline input takes it.
              onClick={() => { const path = menuNode.item.path; window.setTimeout(() => startRename(path), 0); }}
            >
              {t("picker.collectionTree.rename")}
            </ContextMenuItem>
          </ContextMenuContent>
        ) : null}
      </ContextMenu>
    </>
  );
}

function CollectionTreeRow<T extends CollectionTreeItem>({
  id,
  node,
  label,
  depth,
  draggable,
  expanded,
  selected,
  tabbable,
  dropTarget,
  registerItem,
  onFocus,
  onClick,
  onToggle,
  onContextMenu,
  onRename,
  renaming = null,
  renameLabel,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
}: {
  id: string;
  node?: FlatCollectionNode<T>;
  label: string;
  depth: number;
  draggable: boolean;
  expanded?: boolean;
  selected: boolean;
  tabbable: boolean;
  dropTarget: boolean;
  registerItem: (id: string, element: HTMLElement | null) => void;
  onFocus: () => void;
  onClick: (event: React.MouseEvent) => void;
  onToggle?: () => void;
  onContextMenu?: () => void;
  /** Double-click renames, as in a Finder sidebar; the chevron expands. */
  onRename?: () => void;
  renaming?: string | null;
  renameLabel?: string;
  onRenameChange?: (value: string) => void;
  onRenameCommit?: () => void;
  onRenameCancel?: () => void;
}) {
  const drag = useDraggable({ id, disabled: !draggable });
  const drop = useDroppable({ id });
  const { setNodeRef: setDragRef } = drag;
  const { setNodeRef: setDropRef } = drop;
  const setRef = React.useCallback((element: HTMLElement | null) => {
    setDragRef(element);
    setDropRef(element);
    registerItem(id, element);
  }, [setDragRef, setDropRef, id, registerItem]);
  const count = node?.totalCount ?? 0;
  const Chevron = expanded ? ChevronDown : ChevronRight;

  return (
    <div
      ref={setRef}
      {...drag.attributes}
      {...drag.listeners}
      role="treeitem"
      aria-roledescription={undefined}
      aria-pressed={undefined}
      aria-level={depth + 1}
      aria-expanded={expanded}
      aria-selected={selected}
      tabIndex={tabbable ? 0 : -1}
      data-collection-path={node?.item.path}
      className={cn(
        "flex h-[var(--aries-sidebar-row-height)] cursor-default select-none items-center gap-[var(--aries-control-gap-compact)] rounded-[var(--morinus-row-radius)] pr-[var(--morinus-row-pad-x)] text-[length:var(--aries-font-size-base)] outline-none hover:bg-[color:var(--aries-sidebar-row-soft)] focus-visible:ring-1 focus-visible:ring-[color:var(--aries-focus-ring)]",
        selected && "bg-accent text-accent-foreground hover:bg-accent",
        // A collection that takes the drop fills as the sidebar's drop preview does.
        dropTarget && "bg-[color:var(--aries-sidebar-row-strong)] hover:bg-[color:var(--aries-sidebar-row-strong)]",
        drag.isDragging && "opacity-[var(--aries-sidebar-drag-opacity)]",
      )}
      style={{ paddingLeft: sidebarRowPaddingLeft(depth) }}
      onFocus={(event) => { if (event.target === event.currentTarget) onFocus(); }}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onDoubleClick={onRename}
    >
      <span className="flex size-[var(--aries-sidebar-action-icon-size)] shrink-0 items-center justify-center">
        {expanded !== undefined ? (
          <Chevron
            aria-hidden="true"
            className="size-[var(--aries-sidebar-action-icon-size)]"
            onClick={(event) => {
              event.stopPropagation();
              onToggle?.();
            }}
            onPointerDown={(event) => event.stopPropagation()}
          />
        ) : null}
      </span>
      {renaming !== null ? (
        <input
          autoFocus
          data-aries-surface="control"
          aria-label={renameLabel}
          value={renaming}
          className="h-[var(--aries-control-height-small)] min-w-0 flex-1 rounded-[var(--aries-radius-control-compact)] border border-border bg-background px-[var(--aries-control-padding-x-compact)] text-[length:var(--aries-font-size-base)] outline-none"
          onChange={(event) => onRenameChange?.(event.target.value)}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onBlur={() => onRenameCommit?.()}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter") {
              event.preventDefault();
              onRenameCommit?.();
            } else if (event.key === "Escape") {
              event.preventDefault();
              onRenameCancel?.();
            }
          }}
        />
      ) : (
        <span className="min-w-0 flex-1 truncate">{label}</span>
      )}
      {count > 0 && renaming === null ? (
        <span className="shrink-0 tabular-nums text-[color:var(--aries-text-muted)]">{count}</span>
      ) : null}
    </div>
  );
}
