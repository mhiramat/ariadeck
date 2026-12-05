import type { RelationType } from '@ariadeck/core';
import {
  DEFAULT_EDGE_WEIGHTS,
  type EdgeRelationWeights,
} from './autoLayout.ts';

export interface BoardLayoutSettings {
  edgeWeights: EdgeRelationWeights;
  gridMode: boolean;
  snapDragToGrid: boolean;
}

export const RELATION_TYPES_ORDER: readonly RelationType[] = [
  'blocks',
  'causes',
  'relates_to',
  'jump_back',
  'custom',
];

export const DEFAULT_LAYOUT_SETTINGS: BoardLayoutSettings = {
  edgeWeights: { ...DEFAULT_EDGE_WEIGHTS },
  gridMode: false,
  snapDragToGrid: false,
};

const STORAGE_PREFIX = 'ariadeck:layout-settings:';

export function clampEdgeWeight(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.round(Math.max(0, Math.min(3, value)) * 10) / 10;
}

export function normalizeEdgeWeights(
  partial?: Partial<EdgeRelationWeights> | null
): EdgeRelationWeights {
  return {
    blocks: clampEdgeWeight(partial?.blocks, DEFAULT_EDGE_WEIGHTS.blocks),
    causes: clampEdgeWeight(partial?.causes, DEFAULT_EDGE_WEIGHTS.causes),
    relates_to: clampEdgeWeight(partial?.relates_to, DEFAULT_EDGE_WEIGHTS.relates_to),
    jump_back: clampEdgeWeight(partial?.jump_back, DEFAULT_EDGE_WEIGHTS.jump_back),
    custom: clampEdgeWeight(partial?.custom, DEFAULT_EDGE_WEIGHTS.custom),
  };
}

export function createDefaultLayoutSettings(): BoardLayoutSettings {
  return {
    edgeWeights: { ...DEFAULT_EDGE_WEIGHTS },
    gridMode: false,
    snapDragToGrid: false,
  };
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted storage environments
  }
  return null;
}

export function loadBoardLayoutSettings(boardId: string | null | undefined): BoardLayoutSettings {
  const defaults = createDefaultLayoutSettings();
  if (!boardId) return defaults;
  const storage = getStorage();
  if (!storage) return defaults;
  try {
    const raw = storage.getItem(`${STORAGE_PREFIX}${boardId}`);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<BoardLayoutSettings>;
    return {
      edgeWeights: normalizeEdgeWeights(parsed.edgeWeights),
      gridMode: Boolean(parsed.gridMode),
      snapDragToGrid: Boolean(parsed.snapDragToGrid),
    };
  } catch {
    return defaults;
  }
}

export function saveBoardLayoutSettings(
  boardId: string | null | undefined,
  settings: BoardLayoutSettings
): void {
  if (!boardId) return;
  const storage = getStorage();
  if (!storage) return;
  const normalized: BoardLayoutSettings = {
    edgeWeights: normalizeEdgeWeights(settings.edgeWeights),
    gridMode: Boolean(settings.gridMode),
    snapDragToGrid: Boolean(settings.snapDragToGrid),
  };
  try {
    storage.setItem(`${STORAGE_PREFIX}${boardId}`, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota errors
  }
}

export function resetBoardLayoutSettings(boardId: string | null | undefined): BoardLayoutSettings {
  const defaults = createDefaultLayoutSettings();
  if (boardId) {
    saveBoardLayoutSettings(boardId, defaults);
  }
  return defaults;
}
