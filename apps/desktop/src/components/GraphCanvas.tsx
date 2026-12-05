import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
} from 'react';
import {
  Background,
  ConnectionMode,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useNodesState,
  useReactFlow,
  type Connection,
  type NodeMouseHandler,
  type OnNodeDrag,
  type OnSelectionChangeParams,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type {
  BoardType,
  CardAttachment,
  CardType,
  EdgeDirection,
  EdgeStyleVariant,
  RelationType,
} from '@ariadeck/core';
import { useBoardStore, type CardPositionSnapshot } from '../store/useBoardStore.ts';
import {
  computeAutoGraphLayout,
  computeForceDirectedLayout,
  resolveEdgeHandles,
  type CardDimensions,
} from '../utils/autoLayout.ts';
import {
  computeCardAlignment,
  type CardAlignAction,
} from '../utils/cardAlignment.ts';
import {
  loadBoardLayoutSettings,
  resetBoardLayoutSettings,
  saveBoardLayoutSettings,
  type BoardLayoutSettings,
} from '../utils/layoutSettings.ts';
import {
  filterSupportedImageFiles,
  titleFromImageFilename,
} from '../utils/imageFiles.ts';
import { IdeaCardNode, type IdeaCardFlowNode } from './IdeaCardNode.tsx';
import { DependencyEdge, type DependencyFlowEdge } from './DependencyEdge.tsx';
import { CanvasQuickToolbar } from './CanvasQuickToolbar.tsx';
import { AutoLayoutPopover } from './AutoLayoutPopover.tsx';
import { MultiSelectAlignBar } from './MultiSelectAlignBar.tsx';

const nodeTypes = {
  ideaCard: IdeaCardNode,
};

const edgeTypes = {
  dependency: DependencyEdge,
};

const SNAP_GRID_SIZE: [number, number] = [40, 40];

const ALIGN_ACTION_LABELS: Record<CardAlignAction, string> = {
  tidy_row: 'tidy horizontal row',
  tidy_column: 'tidy vertical column',
  align_left: 'align left',
  align_center_x: 'align center horizontally',
  align_right: 'align right',
  align_top: 'align top',
  align_middle_y: 'align middle vertically',
  align_bottom: 'align bottom',
  distribute_horizontal: 'distribute horizontally',
  distribute_vertical: 'distribute vertically',
};

function sameIdSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  for (const id of b) {
    if (!setA.has(id)) return false;
  }
  return true;
}

function GraphCanvasInner() {
  const { screenToFlowPosition, fitView } = useReactFlow();
  const graph = useBoardStore((s) => s.graph);
  const activeBoardId = useBoardStore((s) => s.activeBoardId);
  const selectedCardId = useBoardStore((s) => s.selectedCardId);
  const selectedCardIds = useBoardStore((s) => s.selectedCardIds);
  const positionHistoryByBoard = useBoardStore((s) => s.positionHistoryByBoard);
  const selectCard = useBoardStore((s) => s.selectCard);
  const setSelectedCardIds = useBoardStore((s) => s.setSelectedCardIds);
  const openLightbox = useBoardStore((s) => s.openLightbox);
  const createCard = useBoardStore((s) => s.createCard);
  const createImageCard = useBoardStore((s) => s.createImageCard);
  const attachImageToCard = useBoardStore((s) => s.attachImageToCard);
  const updateCard = useBoardStore((s) => s.updateCard);
  const commitPositionChanges = useBoardStore((s) => s.commitPositionChanges);
  const undoPositionChange = useBoardStore((s) => s.undoPositionChange);
  const redoPositionChange = useBoardStore((s) => s.redoPositionChange);
  const togglePinCards = useBoardStore((s) => s.togglePinCards);
  const connectCards = useBoardStore((s) => s.connectCards);
  const updateEdge = useBoardStore((s) => s.updateEdge);
  const disconnectCards = useBoardStore((s) => s.disconnectCards);
  const pushToast = useBoardStore((s) => s.pushToast);

  const [nodes, setNodes, onNodesChange] = useNodesState<IdeaCardFlowNode>([]);
  const [flatEdgeDirection, setFlatEdgeDirection] = useState<EdgeDirection>('directed');
  const [jumpBackMode, setJumpBackMode] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [layoutPopoverOpen, setLayoutPopoverOpen] = useState(false);
  const [layoutSettings, setLayoutSettings] = useState<BoardLayoutSettings>(() =>
    loadBoardLayoutSettings(activeBoardId)
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const lastFittedBoardIdRef = useRef<string | null>(null);
  const dragOriginRef = useRef<Map<string, CardPositionSnapshot>>(new Map());
  const selectedCardIdsRef = useRef<string[]>(selectedCardIds);
  selectedCardIdsRef.current = selectedCardIds;

  const boardType: BoardType = graph?.board.boardType ?? 'flow';

  // Reload per-board layout settings whenever activeBoardId changes
  useEffect(() => {
    setLayoutSettings(loadBoardLayoutSettings(activeBoardId));
    setLayoutPopoverOpen(false);
  }, [activeBoardId]);

  const handleChangeLayoutSettings = useCallback(
    (next: BoardLayoutSettings) => {
      setLayoutSettings(next);
      saveBoardLayoutSettings(activeBoardId, next);
    },
    [activeBoardId]
  );

  const handleResetLayoutSettings = useCallback(() => {
    const defaults = resetBoardLayoutSettings(activeBoardId);
    setLayoutSettings(defaults);
  }, [activeBoardId]);

  const boardHistory = activeBoardId ? positionHistoryByBoard[activeBoardId] : undefined;
  const canUndo = (boardHistory?.undo.length ?? 0) > 0;
  const canRedo = (boardHistory?.redo.length ?? 0) > 0;

  const pinnedCount = useMemo(
    () => (graph?.cards.filter((c) => Boolean(c.isPinned)).length ?? 0),
    [graph]
  );

  const selectedCardIdSet = useMemo(() => {
    const set = new Set(selectedCardIds);
    if (selectedCardId) set.add(selectedCardId);
    return set;
  }, [selectedCardIds, selectedCardId]);

  const selectedCards = useMemo(() => {
    if (!graph) return [];
    return graph.cards.filter((c) => selectedCardIdSet.has(c.id));
  }, [graph, selectedCardIdSet]);

  const pinnedSelectedCount = useMemo(
    () => selectedCards.filter((c) => Boolean(c.isPinned)).length,
    [selectedCards]
  );

  const handleRename = useCallback(
    (cardId: string, title: string) => {
      void updateCard(cardId, { title });
    },
    [updateCard]
  );

  const handleTogglePinCard = useCallback(
    (cardId: string) => {
      void togglePinCards([cardId]);
    },
    [togglePinCards]
  );

  const handleDropImagesOnCard = useCallback(
    (cardId: string, files: File[]) => {
      void (async () => {
        for (const file of files) {
          await attachImageToCard(cardId, file);
        }
      })();
    },
    [attachImageToCard]
  );

  const handleUpdateEdge = useCallback(
    (
      edgeId: string,
      patch: {
        relationType: RelationType;
        direction?: EdgeDirection;
        styleVariant?: EdgeStyleVariant;
        label: string | null;
      }
    ) => {
      void updateEdge(edgeId, patch);
    },
    [updateEdge]
  );

  const handleDeleteEdge = useCallback(
    (edgeId: string) => {
      void disconnectCards(edgeId);
    },
    [disconnectCards]
  );

  const collectMeasuredDimensions = useCallback((): Map<string, CardDimensions> => {
    const measuredDimensions = new Map<string, CardDimensions>();
    for (const node of nodes) {
      if (node.measured?.width && node.measured?.height) {
        measuredDimensions.set(node.id, {
          width: node.measured.width,
          height: node.measured.height,
        });
      }
    }
    return measuredDimensions;
  }, [nodes]);

  // Sync React Flow nodes from domain graph while preserving measured dimensions
  // so MiniMap, multi-selection, pinning, and dragging work accurately.
  useEffect(() => {
    if (!graph) {
      setNodes([]);
      return;
    }
    const attachmentCounts = new Map<string, number>();
    const imagesByCard = new Map<string, CardAttachment[]>();
    for (const att of graph.attachments) {
      attachmentCounts.set(att.cardId, (attachmentCounts.get(att.cardId) ?? 0) + 1);
      if (att.kind === 'image') {
        const list = imagesByCard.get(att.cardId);
        if (list) list.push(att);
        else imagesByCard.set(att.cardId, [att]);
      }
    }
    for (const list of imagesByCard.values()) {
      list.sort(
        (a, b) =>
          (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.createdAt.localeCompare(b.createdAt)
      );
    }

    setNodes((prevNodes) => {
      const prevById = new Map(prevNodes.map((n) => [n.id, n]));
      return graph.cards.map((card) => {
        const existing = prevById.get(card.id);
        return {
          ...(existing ?? {}),
          id: card.id,
          type: 'ideaCard' as const,
          position: { x: card.posX, y: card.posY },
          selected: selectedCardIdSet.has(card.id),
          draggable: !card.isPinned,
          data: {
            card,
            attachmentCount: attachmentCounts.get(card.id) ?? 0,
            imageAttachments: imagesByCard.get(card.id) ?? [],
            onRename: handleRename,
            onTogglePin: handleTogglePinCard,
            onOpenLightbox: openLightbox,
            onDropImageFiles: handleDropImagesOnCard,
          },
        };
      });
    });

    if (lastFittedBoardIdRef.current !== graph.board.id) {
      lastFittedBoardIdRef.current = graph.board.id;
      if (graph.cards.length > 0) {
        requestAnimationFrame(() => {
          void fitView({ padding: 0.25, duration: 250 });
        });
      }
    }
  }, [
    graph,
    selectedCardIdSet,
    handleRename,
    handleTogglePinCard,
    openLightbox,
    handleDropImagesOnCard,
    setNodes,
    fitView,
  ]);

  const edges: DependencyFlowEdge[] = useMemo(() => {
    if (!graph) return [];
    const cardPosById = new Map(graph.cards.map((c) => [c.id, { x: c.posX, y: c.posY }]));

    return graph.edges.map((edge) => {
      const { sourceHandle, targetHandle } = resolveEdgeHandles(
        edge.relationType,
        cardPosById.get(edge.sourceCardId),
        cardPosById.get(edge.targetCardId),
        boardType
      );

      const direction = edge.direction ?? 'directed';
      const strokeColor = edge.isConflicted
        ? '#f43f5e'
        : edge.color
          ? edge.color
          : edge.relationType === 'jump_back'
            ? '#f59e0b'
            : edge.relationType === 'relates_to'
              ? '#2dd4bf'
              : direction === 'bidirectional'
                ? '#f43f5e'
                : direction === 'undirected'
                  ? '#94a3b8'
                  : '#818cf8';

      const arrowMarker = {
        type: MarkerType.ArrowClosed,
        color: strokeColor,
      };

      return {
        id: edge.id,
        source: edge.sourceCardId,
        target: edge.targetCardId,
        sourceHandle,
        targetHandle,
        type: 'dependency',
        ...(direction === 'bidirectional' ? { markerStart: arrowMarker } : {}),
        ...(direction !== 'undirected' ? { markerEnd: arrowMarker } : {}),
        data: {
          boardType,
          relationType: edge.relationType,
          direction,
          styleVariant: edge.styleVariant,
          color: edge.color,
          label: edge.label,
          isConflicted: edge.isConflicted,
          onUpdate: handleUpdateEdge,
          onDelete: handleDeleteEdge,
        },
      };
    });
  }, [graph, boardType, handleUpdateEdge, handleDeleteEdge]);

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;

      if (boardType === 'flat') {
        void connectCards(connection.source, connection.target, 'relates_to', {
          direction: flatEdgeDirection,
        });
        return;
      }

      if (jumpBackMode) {
        void connectCards(connection.source, connection.target, 'jump_back', {
          styleVariant: 'dashed',
        });
        return;
      }

      const isVerticalHandle =
        connection.sourceHandle === 'top' ||
        connection.sourceHandle === 'bottom' ||
        connection.targetHandle === 'top' ||
        connection.targetHandle === 'bottom';
      void connectCards(
        connection.source,
        connection.target,
        isVerticalHandle ? 'relates_to' : 'blocks'
      );
    },
    [boardType, flatEdgeDirection, jumpBackMode, connectCards]
  );

  const onNodeDragStart: OnNodeDrag<IdeaCardFlowNode> = useCallback(
    (_event, node, draggedNodes) => {
      if (!graph) return;
      const targets = draggedNodes && draggedNodes.length > 0 ? draggedNodes : [node];
      const cardById = new Map(graph.cards.map((c) => [c.id, c]));
      const origins = new Map<string, CardPositionSnapshot>();
      for (const n of targets) {
        const card = cardById.get(n.id);
        if (card) {
          origins.set(n.id, {
            cardId: card.id,
            posX: Math.round(card.posX),
            posY: Math.round(card.posY),
          });
        }
      }
      dragOriginRef.current = origins;
    },
    [graph]
  );

  const onNodeDragStop: OnNodeDrag<IdeaCardFlowNode> = useCallback(
    (_event, node, draggedNodes) => {
      if (!graph) return;
      const targets = draggedNodes && draggedNodes.length > 0 ? draggedNodes : [node];
      const cardById = new Map(graph.cards.map((c) => [c.id, c]));
      const nextPositions: CardPositionSnapshot[] = [];
      const beforePositions: CardPositionSnapshot[] = [];

      for (const n of targets) {
        const card = cardById.get(n.id);
        if (!card || card.isPinned) continue;
        nextPositions.push({
          cardId: n.id,
          posX: Math.round(n.position.x),
          posY: Math.round(n.position.y),
        });
        const origin = dragOriginRef.current.get(n.id);
        if (origin) {
          beforePositions.push(origin);
        }
      }
      dragOriginRef.current.clear();

      if (nextPositions.length > 0) {
        void commitPositionChanges(nextPositions, {
          label:
            nextPositions.length > 1
              ? `move ${nextPositions.length} cards`
              : 'card move',
          beforePositions,
        });
      }
    },
    [graph, commitPositionChanges]
  );

  const onNodeClick: NodeMouseHandler<IdeaCardFlowNode> = useCallback(
    (event, node) => {
      if (event.shiftKey) {
        const current = selectedCardIdsRef.current;
        if (current.includes(node.id)) {
          setSelectedCardIds(current.filter((id) => id !== node.id));
        } else {
          setSelectedCardIds([...current, node.id]);
        }
        return;
      }
      selectCard(node.id);
    },
    [selectCard, setSelectedCardIds]
  );

  const handleSelectionChange = useCallback(
    ({ nodes: selectedNodes }: OnSelectionChangeParams) => {
      const nextIds = selectedNodes.map((n) => n.id);
      if (!sameIdSet(nextIds, selectedCardIdsRef.current)) {
        setSelectedCardIds(nextIds);
      }
    },
    [setSelectedCardIds]
  );

  const handlePaneDoubleClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      if (
        target.closest(
          '.react-flow__node, .react-flow__edge, .react-flow__controls, .react-flow__minimap, .react-flow__panel, button, input, textarea, [role="dialog"], [role="toolbar"]'
        )
      ) {
        return;
      }
      const pos = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      void createCard({
        title: 'New Card',
        cardType: 'idea',
        posX: Math.round(pos.x),
        posY: Math.round(pos.y),
      });
    },
    [screenToFlowPosition, createCard]
  );

  const handleQuickCreate = useCallback(
    (cardType: CardType) => {
      const labels: Record<CardType, string> = {
        idea: 'New Idea',
        task: 'New Task',
        plot_event: 'New Plot Event',
        note: 'New Note',
      };
      void createCard({ title: labels[cardType], cardType });
    },
    [createCard]
  );

  const handleApplyAutoLayout = useCallback(async () => {
    if (!graph || graph.cards.length === 0) return;
    const measuredDimensions = collectMeasuredDimensions();
    const layoutOpts = {
      edgeWeights: layoutSettings.edgeWeights,
      gridMode: layoutSettings.gridMode,
    };
    const positions =
      boardType === 'flat'
        ? computeForceDirectedLayout(graph.cards, graph.edges, measuredDimensions, layoutOpts)
        : computeAutoGraphLayout(graph.cards, graph.edges, measuredDimensions, layoutOpts);
    const posMap = new Map(positions.map((p) => [p.cardId, p]));

    setNodes((prev) =>
      prev.map((node) => {
        const next = posMap.get(node.id);
        return next ? { ...node, position: { x: next.posX, y: next.posY } } : node;
      })
    );

    const changed = await commitPositionChanges(positions, {
      label: boardType === 'flat' ? 'auto-arrange' : 'auto-layout',
    });

    setLayoutPopoverOpen(false);
    requestAnimationFrame(() => {
      void fitView({ padding: 0.15, duration: 300 });
    });

    if (changed) {
      const suffix = layoutSettings.gridMode ? ' (grid mode)' : '';
      pushToast(
        'success',
        boardType === 'flat'
          ? `Relationship map arranged with force-directed layout${suffix}.`
          : `Graph layout arranged by dependency order${suffix}.`
      );
    } else {
      pushToast('info', 'No movable cards changed position.');
    }
  }, [
    graph,
    boardType,
    layoutSettings,
    collectMeasuredDimensions,
    setNodes,
    commitPositionChanges,
    fitView,
    pushToast,
  ]);

  const handleAlignSelected = useCallback(
    async (action: CardAlignAction) => {
      if (!graph || selectedCards.length < 2) return;
      const measuredDimensions = collectMeasuredDimensions();
      const positions = computeCardAlignment(selectedCards, action, measuredDimensions, {
        gridMode: layoutSettings.gridMode,
      });
      const posMap = new Map(positions.map((p) => [p.cardId, p]));

      setNodes((prev) =>
        prev.map((node) => {
          const next = posMap.get(node.id);
          return next ? { ...node, position: { x: next.posX, y: next.posY } } : node;
        })
      );

      const changed = await commitPositionChanges(positions, {
        label: ALIGN_ACTION_LABELS[action],
      });
      if (changed) {
        pushToast('success', `Applied ${ALIGN_ACTION_LABELS[action]}.`);
      }
    },
    [
      graph,
      selectedCards,
      layoutSettings.gridMode,
      collectMeasuredDimensions,
      setNodes,
      commitPositionChanges,
      pushToast,
    ]
  );

  // Keyboard shortcuts for position Undo (Ctrl/Cmd+Z) and Redo (Ctrl/Cmd+Shift+Z / Ctrl+Y)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        void undoPositionChange();
      } else if ((key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey)) {
        event.preventDefault();
        void redoPositionChange();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [undoPositionChange, redoPositionChange]);

  // Clipboard paste (Ctrl/Cmd + V) for JPEG/PNG images
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.isContentEditable)
      ) {
        return;
      }

      const items = event.clipboardData?.items;
      const filesFromItems: File[] = [];
      if (items) {
        for (const item of Array.from(items)) {
          if (item.kind === 'file') {
            const f = item.getAsFile();
            if (f) filesFromItems.push(f);
          }
        }
      }
      const candidateFiles =
        filesFromItems.length > 0
          ? filesFromItems
          : Array.from(event.clipboardData?.files ?? []);
      const imageFiles = filterSupportedImageFiles(candidateFiles);
      if (imageFiles.length === 0) return;

      event.preventDefault();
      void (async () => {
        if (selectedCardId) {
          for (const file of imageFiles) {
            await attachImageToCard(selectedCardId, file);
          }
        } else {
          const rect = containerRef.current?.getBoundingClientRect();
          const centerPos = rect
            ? screenToFlowPosition({
                x: rect.left + rect.width / 2,
                y: rect.top + rect.height / 2,
              })
            : { x: 160, y: 160 };
          for (let i = 0; i < imageFiles.length; i++) {
            const file = imageFiles[i]!;
            await createImageCard({
              title: titleFromImageFilename(file.name, 'Pasted Image'),
              file,
              displayMode: 'image_cover',
              posX: Math.round(centerPos.x + i * 36),
              posY: Math.round(centerPos.y + i * 36),
            });
          }
        }
      })();
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [selectedCardId, attachImageToCard, createImageCard, screenToFlowPosition]);

  const handleCanvasDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setIsDraggingFiles(true);
  }, []);

  const handleCanvasDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as globalThis.Node | null)) return;
    setIsDraggingFiles(false);
  }, []);

  const handleCanvasDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!event.dataTransfer?.files?.length) return;
      event.preventDefault();
      setIsDraggingFiles(false);

      const imageFiles = filterSupportedImageFiles(event.dataTransfer.files);
      if (imageFiles.length === 0) {
        pushToast('error', 'Only JPEG (.jpg) and PNG (.png) image files are supported.');
        return;
      }

      const dropPos = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      void (async () => {
        for (let i = 0; i < imageFiles.length; i++) {
          const file = imageFiles[i]!;
          await createImageCard({
            title: titleFromImageFilename(file.name, 'Image Card'),
            file,
            displayMode: 'image_cover',
            posX: Math.round(dropPos.x + i * 36),
            posY: Math.round(dropPos.y + i * 36),
          });
        }
      })();
    },
    [screenToFlowPosition, createImageCard, pushToast]
  );

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full flex-1 bg-slate-950"
      onDoubleClick={handlePaneDoubleClick}
      onDragOver={handleCanvasDragOver}
      onDragLeave={handleCanvasDragLeave}
      onDrop={handleCanvasDrop}
    >
      {isDraggingFiles && (
        <div className="pointer-events-none absolute inset-4 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-sky-400/80 bg-slate-950/70 backdrop-blur-[1px]">
          <div className="rounded-xl border border-sky-400/40 bg-slate-900/95 px-5 py-3 text-sm font-semibold text-sky-200 shadow-xl">
            Drop JPEG or PNG images to create card(s) — or drop onto an existing card to attach
          </div>
        </div>
      )}

      <MultiSelectAlignBar
        selectedCount={selectedCards.length}
        pinnedSelectedCount={pinnedSelectedCount}
        allSelectedPinned={
          selectedCards.length > 0 && pinnedSelectedCount === selectedCards.length
        }
        onAlign={(action) => void handleAlignSelected(action)}
        onTogglePinSelected={() =>
          void togglePinCards(selectedCards.map((c) => c.id))
        }
        onClearSelection={() => selectCard(null)}
      />

      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onConnect={onConnect}
        onNodeDragStart={onNodeDragStart}
        onNodeDragStop={onNodeDragStop}
        onNodeClick={onNodeClick}
        onSelectionChange={handleSelectionChange}
        onPaneClick={() => {
          selectCard(null);
          setLayoutPopoverOpen(false);
        }}
        panOnDrag
        selectionOnDrag={false}
        selectionKeyCode="Shift"
        multiSelectionKeyCode="Shift"
        selectionMode={SelectionMode.Partial}
        snapToGrid={layoutSettings.snapDragToGrid}
        snapGrid={SNAP_GRID_SIZE}
        connectionMode={ConnectionMode.Loose}
        zoomOnDoubleClick={false}
        minZoom={0.1}
        maxZoom={2}
        fitView
        fitViewOptions={{ padding: 0.18 }}
        colorMode="dark"
      >
        <Background
          color={layoutSettings.snapDragToGrid ? '#475569' : '#334155'}
          gap={layoutSettings.snapDragToGrid ? SNAP_GRID_SIZE[0] : 24}
        />
        <Controls />
        <MiniMap
          pannable
          zoomable
          nodeColor={boardType === 'flat' ? '#10b981' : '#6366f1'}
          nodeStrokeColor={boardType === 'flat' ? '#6ee7b7' : '#a5b4fc'}
          nodeBorderRadius={4}
          maskColor="rgba(2, 6, 23, 0.72)"
          maskStrokeColor="#38bdf8"
          maskStrokeWidth={2}
          bgColor="#1e293b"
          className="!rounded-lg !border !border-slate-700/80"
        />
      </ReactFlow>

      <AutoLayoutPopover
        open={layoutPopoverOpen}
        boardType={boardType}
        pinnedCount={pinnedCount}
        settings={layoutSettings}
        onChangeSettings={handleChangeLayoutSettings}
        onResetSettings={handleResetLayoutSettings}
        onApply={() => void handleApplyAutoLayout()}
        onClose={() => setLayoutPopoverOpen(false)}
      />

      <CanvasQuickToolbar
        boardType={boardType}
        flatEdgeDirection={flatEdgeDirection}
        onFlatEdgeDirectionChange={setFlatEdgeDirection}
        jumpBackMode={jumpBackMode}
        onToggleJumpBackMode={() => setJumpBackMode((prev) => !prev)}
        onCreateCard={handleQuickCreate}
        onOpenAutoLayout={() => setLayoutPopoverOpen((prev) => !prev)}
        layoutPopoverOpen={layoutPopoverOpen}
        gridModeActive={layoutSettings.gridMode || layoutSettings.snapDragToGrid}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={() => void undoPositionChange()}
        onRedo={() => void redoPositionChange()}
        hasCards={(graph?.cards.length ?? 0) > 0}
      />
    </div>
  );
}

export function GraphCanvas() {
  return (
    <ReactFlowProvider>
      <GraphCanvasInner />
    </ReactFlowProvider>
  );
}
