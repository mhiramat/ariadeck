import type { BoardType, RelationType } from '../types/models.js';

export type HandleSide = 'left' | 'right' | 'top' | 'bottom';

export interface EdgeHandlePair {
  sourceHandle: HandleSide;
  targetHandle: HandleSide;
}

export interface RectDimensions {
  width: number;
  height: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface RoutedEdgePath {
  path: string;
  labelX: number;
  labelY: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  sourcePoint: Point2D;
  targetPoint: Point2D;
}

const DEFAULT_BEZIER_CURVATURE = 0.25;

/**
 * Selects the handle sides used to render an edge between two cards.
 * Shared across Desktop GraphCanvas, auto-layout occlusion analysis,
 * and deterministic SVG/PNG snapshot rendering.
 */
export function resolveEdgeHandles(
  relationType: RelationType,
  srcPos: Point2D | undefined,
  tgtPos: Point2D | undefined,
  boardType: BoardType = 'flow'
): EdgeHandlePair {
  if (boardType === 'flat' && srcPos && tgtPos) {
    const dx = tgtPos.x - srcPos.x;
    const dy = tgtPos.y - srcPos.y;
    if (Math.abs(dx) >= Math.abs(dy)) {
      return dx >= 0
        ? { sourceHandle: 'right', targetHandle: 'left' }
        : { sourceHandle: 'left', targetHandle: 'right' };
    }
    return dy >= 0
      ? { sourceHandle: 'bottom', targetHandle: 'top' }
      : { sourceHandle: 'top', targetHandle: 'bottom' };
  }

  if (relationType === 'jump_back') {
    return { sourceHandle: 'bottom', targetHandle: 'bottom' };
  }

  if (relationType !== 'relates_to') {
    return { sourceHandle: 'right', targetHandle: 'left' };
  }
  if (!srcPos || !tgtPos) {
    return { sourceHandle: 'bottom', targetHandle: 'top' };
  }
  if (srcPos.y + 40 < tgtPos.y) {
    return { sourceHandle: 'bottom', targetHandle: 'top' };
  }
  if (srcPos.y > tgtPos.y + 40) {
    return { sourceHandle: 'top', targetHandle: 'bottom' };
  }
  return { sourceHandle: 'top', targetHandle: 'top' };
}

/**
 * Computes the absolute anchor coordinate of a card handle side.
 */
export function getHandleAnchor(
  pos: Point2D,
  size: RectDimensions,
  side: HandleSide
): Point2D {
  switch (side) {
    case 'left':
      return { x: pos.x, y: pos.y + size.height / 2 };
    case 'right':
      return { x: pos.x + size.width, y: pos.y + size.height / 2 };
    case 'top':
      return { x: pos.x + size.width / 2, y: pos.y };
    case 'bottom':
      return { x: pos.x + size.width / 2, y: pos.y + size.height };
  }
}

function calculateControlOffset(distance: number, curvature: number): number {
  if (distance >= 0) {
    return 0.5 * distance;
  }
  return curvature * 25 * Math.sqrt(-distance);
}

/**
 * Matches `@xyflow/system`'s cubic Bezier control-point calculation so
 * exported SVG/PNG snapshots follow the exact same curves as the interactive canvas.
 */
export function getBezierControlPoint(
  side: HandleSide,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  curvature = DEFAULT_BEZIER_CURVATURE
): Point2D {
  switch (side) {
    case 'left':
      return { x: x1 - calculateControlOffset(x1 - x2, curvature), y: y1 };
    case 'right':
      return { x: x1 + calculateControlOffset(x2 - x1, curvature), y: y1 };
    case 'top':
      return { x: x1, y: y1 - calculateControlOffset(y1 - y2, curvature) };
    case 'bottom':
      return { x: x1, y: y1 + calculateControlOffset(y2 - y1, curvature) };
  }
}

/**
 * Builds the downward sweeping cubic Bezier arc used for `jump_back` loop edges.
 */
export function buildJumpBackArcPath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number
): RoutedEdgePath {
  const dx = Math.abs(targetX - sourceX);
  const archDepth = Math.max(84, Math.min(200, dx * 0.28 + 64));
  const controlY = Math.max(sourceY, targetY) + archDepth;
  const isSelfLoop = Math.abs(targetX - sourceX) < 4 && Math.abs(targetY - sourceY) < 4;

  const c1x = isSelfLoop ? sourceX + 72 : sourceX;
  const c2x = isSelfLoop ? targetX - 72 : targetX;
  const path = `M ${sourceX.toFixed(1)} ${sourceY.toFixed(1)} C ${c1x.toFixed(1)} ${controlY.toFixed(1)}, ${c2x.toFixed(1)} ${controlY.toFixed(1)}, ${targetX.toFixed(1)} ${targetY.toFixed(1)}`;
  const labelX = (sourceX + targetX) / 2;
  const labelY = 0.125 * sourceY + 0.75 * controlY + 0.125 * targetY;

  return {
    path,
    labelX,
    labelY,
    minX: Math.min(sourceX, targetX, c1x, c2x),
    maxX: Math.max(sourceX, targetX, c1x, c2x),
    minY: Math.min(sourceY, targetY, labelY),
    maxY: Math.max(sourceY, targetY, labelY + 18),
    sourcePoint: { x: sourceX, y: sourceY },
    targetPoint: { x: targetX, y: targetY },
  };
}

/**
 * Builds a cubic Bezier edge SVG path and midpoint label coordinates matching
 * React Flow's `getBezierPath`.
 */
export function buildCubicBezierEdgePath(
  sourceX: number,
  sourceY: number,
  sourceSide: HandleSide,
  targetX: number,
  targetY: number,
  targetSide: HandleSide,
  curvature = DEFAULT_BEZIER_CURVATURE
): RoutedEdgePath {
  const c1 = getBezierControlPoint(sourceSide, sourceX, sourceY, targetX, targetY, curvature);
  const c2 = getBezierControlPoint(targetSide, targetX, targetY, sourceX, sourceY, curvature);

  const path = `M ${sourceX.toFixed(1)} ${sourceY.toFixed(1)} C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${targetX.toFixed(1)} ${targetY.toFixed(1)}`;
  const labelX = 0.125 * sourceX + 0.375 * c1.x + 0.375 * c2.x + 0.125 * targetX;
  const labelY = 0.125 * sourceY + 0.375 * c1.y + 0.375 * c2.y + 0.125 * targetY;

  return {
    path,
    labelX,
    labelY,
    minX: Math.min(sourceX, c1.x, c2.x, targetX),
    maxX: Math.max(sourceX, c1.x, c2.x, targetX),
    minY: Math.min(sourceY, c1.y, c2.y, targetY),
    maxY: Math.max(sourceY, c1.y, c2.y, targetY),
    sourcePoint: { x: sourceX, y: sourceY },
    targetPoint: { x: targetX, y: targetY },
  };
}
