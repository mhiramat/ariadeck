import {
  computeTopologicalSteps,
  resolveEdgeHandles,
  type Card,
  type Edge,
  type EdgeHandlePair,
  type HandleSide,
  type RelationType,
} from '@ariadeck/core';

export { resolveEdgeHandles, type EdgeHandlePair, type HandleSide };

export interface CardLayoutPosition {
  cardId: string;
  posX: number;
  posY: number;
}

export interface CardDimensions {
  width: number;
  height: number;
}

export type EdgeRelationWeights = Record<RelationType, number>;

export const DEFAULT_EDGE_WEIGHTS: EdgeRelationWeights = {
  blocks: 1.5,
  causes: 1.5,
  relates_to: 1.0,
  jump_back: 0.5,
  custom: 1.0,
};

export interface AutoLayoutOptions {
  edgeWeights?: Partial<EdgeRelationWeights>;
  gridMode?: boolean;
  gridColumnGap?: number;
  gridRowGap?: number;
}

export interface GridMetrics {
  colPitch: number;
  rowPitch: number;
  maxCardWidth: number;
  maxCardHeight: number;
}

export interface EdgeOcclusionOptions {
  relationType?: RelationType;
  sourceSize?: CardDimensions;
  targetSize?: CardDimensions;
  obstacleSize?: CardDimensions;
  padding?: number;
}

const DEFAULT_CARD_WIDTH = 256;
const DEFAULT_CARD_HEIGHT = 128;
const COLUMN_GAP = 96;
const MIN_VERTICAL_GAP = 48;
const GRID_COLUMN_GAP = 64;
const GRID_ROW_GAP = 56;
const DUMMY_LANE_GAP = 88;
const START_X = 80;
const BASELINE_Y = 80;
const OCCLUSION_PADDING = 14;
const CLEARANCE_PADDING = 22;
const BEZIER_CURVATURE = 0.25;
const BEZIER_SAMPLES = 24;

function resolveEdgeWeight(
  relationType: RelationType,
  weights?: Partial<EdgeRelationWeights>
): number {
  const candidate = weights?.[relationType];
  if (typeof candidate === 'number' && Number.isFinite(candidate)) {
    return Math.max(0, Math.min(3, candidate));
  }
  return DEFAULT_EDGE_WEIGHTS[relationType] ?? 1.0;
}

function rectsOverlap(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  pad = 0
): boolean {
  return (
    ax - pad < bx + bw &&
    ax + aw + pad > bx &&
    ay - pad < by + bh &&
    ay + ah + pad > by
  );
}

/**
 * Computes consistent orthogonal grid cell pitches from the active cards' dimensions.
 */
export function computeGridMetrics(
  cards: Card[],
  nodeDimensions?: ReadonlyMap<string, CardDimensions>,
  options?: { gridColumnGap?: number; gridRowGap?: number }
): GridMetrics {
  let maxCardWidth = DEFAULT_CARD_WIDTH;
  let maxCardHeight = DEFAULT_CARD_HEIGHT;
  for (const card of cards) {
    if (card.deletedAt !== null) continue;
    const dims = estimateCardDimensions(card, nodeDimensions);
    if (dims.width > maxCardWidth) maxCardWidth = dims.width;
    if (dims.height > maxCardHeight) maxCardHeight = dims.height;
  }
  const colGap = options?.gridColumnGap ?? GRID_COLUMN_GAP;
  const rowGap = options?.gridRowGap ?? GRID_ROW_GAP;
  return {
    colPitch: Math.round(maxCardWidth + colGap),
    rowPitch: Math.round(maxCardHeight + rowGap),
    maxCardWidth,
    maxCardHeight,
  };
}

interface LayoutNode {
  id: string;
  isDummy: boolean;
  step: number;
  targetStep: number; // Used as tie-breaker so shorter edges sit cleanly above/beside longer chords
  order: number;
  height: number;
  y: number;
}

interface DirectedLink {
  source: string;
  target: string;
  weight: number;
}

interface CubicBezier {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface BezierOcclusionHit {
  occluded: boolean;
  penetrationPx: number;
  curveMinY: number;
  curveMaxY: number;
}

function estimateCardDimensions(
  card: Card,
  nodeDimensions?: ReadonlyMap<string, CardDimensions>
): CardDimensions {
  const measured = nodeDimensions?.get(card.id);
  if (measured && measured.width > 0 && measured.height > 0) {
    return {
      width: Math.ceil(measured.width),
      height: Math.ceil(measured.height),
    };
  }
  let height = DEFAULT_CARD_HEIGHT;
  if (card.content.trim().length > 0) {
    height += 48;
  }
  if (card.tags.length > 0) {
    height += 24;
  }
  return { width: DEFAULT_CARD_WIDTH, height };
}

function getHandleAnchor(
  pos: CardLayoutPosition,
  size: CardDimensions,
  side: HandleSide
): [number, number] {
  switch (side) {
    case 'left':
      return [pos.posX, pos.posY + size.height / 2];
    case 'right':
      return [pos.posX + size.width, pos.posY + size.height / 2];
    case 'top':
      return [pos.posX + size.width / 2, pos.posY];
    case 'bottom':
      return [pos.posX + size.width / 2, pos.posY + size.height];
  }
}

/**
 * Matches @xyflow/system's calculateControlOffset / getControlWithCurvature
 * so occlusion detection tracks the exact cubic Bezier curve rendered on screen.
 */
function calculateControlOffset(distance: number, curvature: number): number {
  if (distance >= 0) {
    return 0.5 * distance;
  }
  return curvature * 25 * Math.sqrt(-distance);
}

function getControlWithCurvature(
  side: HandleSide,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  c = BEZIER_CURVATURE
): [number, number] {
  switch (side) {
    case 'left':
      return [x1 - calculateControlOffset(x1 - x2, c), y1];
    case 'right':
      return [x1 + calculateControlOffset(x2 - x1, c), y1];
    case 'top':
      return [x1, y1 - calculateControlOffset(y1 - y2, c)];
    case 'bottom':
      return [x1, y1 + calculateControlOffset(y2 - y1, c)];
  }
}

function buildEdgeBezier(
  source: CardLayoutPosition,
  target: CardLayoutPosition,
  relationType: RelationType,
  sourceSize: CardDimensions,
  targetSize: CardDimensions
): CubicBezier {
  const { sourceHandle, targetHandle } = resolveEdgeHandles(
    relationType,
    { x: source.posX, y: source.posY },
    { x: target.posX, y: target.posY }
  );
  const [x0, y0] = getHandleAnchor(source, sourceSize, sourceHandle);
  const [x3, y3] = getHandleAnchor(target, targetSize, targetHandle);
  const [x1, y1] = getControlWithCurvature(sourceHandle, x0, y0, x3, y3);
  const [x2, y2] = getControlWithCurvature(targetHandle, x3, y3, x0, y0);

  return {
    x0,
    y0,
    x1,
    y1,
    x2,
    y2,
    x3,
    y3,
    minX: Math.min(x0, x1, x2, x3),
    maxX: Math.max(x0, x1, x2, x3),
    minY: Math.min(y0, y1, y2, y3),
    maxY: Math.max(y0, y1, y2, y3),
  };
}

function evalCubic(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

/**
 * Computes the clipped segment length inside an axis-aligned rectangle using
 * Liang-Barsky clipping. Returns 0 if the segment does not intersect the box.
 */
function segmentBoxOverlapLength(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) {
      return q >= 0;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  if (
    !clip(-dx, ax - minX) ||
    !clip(dx, maxX - ax) ||
    !clip(-dy, ay - minY) ||
    !clip(dy, maxY - ay)
  ) {
    return 0;
  }

  if (t1 < t0) return 0;
  const segLen = Math.hypot(dx, dy);
  return Math.max(1e-3, (t1 - t0) * segLen);
}

function inspectBezierOcclusion(
  bezier: CubicBezier,
  obstacle: CardLayoutPosition,
  obstacleSize: CardDimensions,
  padding = OCCLUSION_PADDING
): BezierOcclusionHit {
  const minX = obstacle.posX - padding;
  const maxX = obstacle.posX + obstacleSize.width + padding;
  const minY = obstacle.posY - padding;
  const maxY = obstacle.posY + obstacleSize.height + padding;

  // Fast convex-hull AABB rejection
  if (
    bezier.maxX < minX ||
    bezier.minX > maxX ||
    bezier.maxY < minY ||
    bezier.minY > maxY
  ) {
    return {
      occluded: false,
      penetrationPx: 0,
      curveMinY: Number.POSITIVE_INFINITY,
      curveMaxY: Number.NEGATIVE_INFINITY,
    };
  }

  let penetrationPx = 0;
  let curveMinY = Number.POSITIVE_INFINITY;
  let curveMaxY = Number.NEGATIVE_INFINITY;

  let prevX = bezier.x0;
  let prevY = bezier.y0;

  for (let i = 1; i <= BEZIER_SAMPLES; i++) {
    const t = i / BEZIER_SAMPLES;
    const currX = evalCubic(bezier.x0, bezier.x1, bezier.x2, bezier.x3, t);
    const currY = evalCubic(bezier.y0, bezier.y1, bezier.y2, bezier.y3, t);

    const segMinX = Math.min(prevX, currX);
    const segMaxX = Math.max(prevX, currX);
    if (segMaxX >= minX && segMinX <= maxX) {
      curveMinY = Math.min(curveMinY, prevY, currY);
      curveMaxY = Math.max(curveMaxY, prevY, currY);

      const overlap = segmentBoxOverlapLength(
        prevX,
        prevY,
        currX,
        currY,
        minX,
        maxX,
        minY,
        maxY
      );
      if (overlap > 0) {
        penetrationPx += overlap;
      }
    }

    prevX = currX;
    prevY = currY;
  }

  return {
    occluded: penetrationPx > 0,
    penetrationPx,
    curveMinY,
    curveMaxY,
  };
}

/**
 * Checks whether the rendered cubic Bezier edge connecting two cards passes
 * through the padded bounding box of an intermediate/neighboring card.
 */
export function doesEdgeOccludeCard(
  source: CardLayoutPosition,
  target: CardLayoutPosition,
  obstacle: CardLayoutPosition,
  paddingOrOptions: number | EdgeOcclusionOptions = OCCLUSION_PADDING
): boolean {
  const opts: EdgeOcclusionOptions =
    typeof paddingOrOptions === 'number'
      ? { padding: paddingOrOptions }
      : paddingOrOptions;

  const defaultSize: CardDimensions = {
    width: DEFAULT_CARD_WIDTH,
    height: DEFAULT_CARD_HEIGHT,
  };
  const bezier = buildEdgeBezier(
    source,
    target,
    opts.relationType ?? 'blocks',
    opts.sourceSize ?? defaultSize,
    opts.targetSize ?? defaultSize
  );
  return inspectBezierOcclusion(
    bezier,
    obstacle,
    opts.obstacleSize ?? defaultSize,
    opts.padding ?? OCCLUSION_PADDING
  ).occluded;
}

/**
 * Computes a Sugiyama-style left-to-right layered DAG layout and then optimizes
 * vertical card positions so rendered cubic Bezier edges (both strong ordering
 * edges and vertical relates_to edges) avoid passing behind cards.
 *
 * Supports per-relationType edge weighting, pinned card anchoring, and optional
 * orthogonal grid alignment.
 */
export function computeAutoGraphLayout(
  cards: Card[],
  edges: Edge[],
  nodeDimensions?: ReadonlyMap<string, CardDimensions>,
  options: AutoLayoutOptions = {}
): CardLayoutPosition[] {
  const activeCards = cards.filter((c) => c.deletedAt === null);
  if (activeCards.length === 0) return [];

  const pinnedIds = new Set<string>(
    activeCards.filter((c) => Boolean(c.isPinned)).map((c) => c.id)
  );
  if (pinnedIds.size === activeCards.length) {
    return activeCards.map((c) => ({
      cardId: c.id,
      posX: Math.round(c.posX),
      posY: Math.round(c.posY),
    }));
  }

  const cardById = new Map(activeCards.map((c) => [c.id, c]));
  const dimsById = new Map<string, CardDimensions>();
  let maxCardWidth = DEFAULT_CARD_WIDTH;
  let maxCardHeight = DEFAULT_CARD_HEIGHT;
  for (const card of activeCards) {
    const dims = estimateCardDimensions(card, nodeDimensions);
    dimsById.set(card.id, dims);
    if (dims.width > maxCardWidth) maxCardWidth = dims.width;
    if (dims.height > maxCardHeight) maxCardHeight = dims.height;
  }

  const edgeWeightMap = new Map<string, number>();
  const allActiveEdges = edges.filter((e) => {
    if (
      e.deletedAt !== null ||
      e.isConflicted ||
      !cardById.has(e.sourceCardId) ||
      !cardById.has(e.targetCardId) ||
      e.sourceCardId === e.targetCardId
    ) {
      return false;
    }
    const w = resolveEdgeWeight(e.relationType, options.edgeWeights);
    if (w <= 0) return false;
    edgeWeightMap.set(e.id, w);
    return true;
  });

  // Dynamically scale board spacing and occlusion search budget as card/edge counts grow
  const cardCount = activeCards.length;
  const sizeScale =
    cardCount <= 12 ? 1 : 1 + Math.min(1.2, Math.sqrt(cardCount - 12) * 0.16);
  const edgeDensity = allActiveEdges.length / Math.max(1, cardCount);
  const densityScale = 1 + Math.min(0.6, Math.max(0, edgeDensity - 1.2) * 0.25);
  const effectiveColumnGap = options.gridMode
    ? (options.gridColumnGap ?? GRID_COLUMN_GAP)
    : Math.round(COLUMN_GAP * sizeScale * densityScale);
  const effectiveMinVerticalGap = options.gridMode
    ? (options.gridRowGap ?? GRID_ROW_GAP)
    : Math.round(MIN_VERTICAL_GAP * sizeScale);
  const effectiveDummyLaneGap = Math.round(DUMMY_LANE_GAP * sizeScale);
  const columnSpacing = maxCardWidth + effectiveColumnGap;
  const rowPitch = maxCardHeight + effectiveMinVerticalGap;

  const stepMap = computeTopologicalSteps(activeCards, allActiveEdges);

  // Only strong ordering edges (blocks / causes) govern horizontal left-to-right columns
  // and Sugiyama dummy corridor lanes. Weak relates_to edges attach via top/bottom handles
  // and are optimized vertically in the occlusion-avoidance pass.
  const strongEdges = allActiveEdges.filter(
    (e) => e.relationType === 'blocks' || e.relationType === 'causes'
  );

  // 1. Build layout nodes (real cards + virtual dummy corridor nodes for strong skip-layer edges)
  const layoutNodes = new Map<string, LayoutNode>();
  const layers = new Map<number, LayoutNode[]>();

  const addNodeToLayer = (node: LayoutNode) => {
    layoutNodes.set(node.id, node);
    const bucket = layers.get(node.step);
    if (bucket) bucket.push(node);
    else layers.set(node.step, [node]);
  };

  for (const card of activeCards) {
    const step = stepMap.get(card.id) ?? 0;
    addNodeToLayer({
      id: card.id,
      isDummy: false,
      step,
      targetStep: step,
      order: 0,
      height: dimsById.get(card.id)!.height,
      y: BASELINE_Y,
    });
  }

  const expandedLinks: DirectedLink[] = [];
  let dummySeq = 0;

  for (const edge of strongEdges) {
    const weight = edgeWeightMap.get(edge.id) ?? 1.0;
    const sStep = stepMap.get(edge.sourceCardId) ?? 0;
    const tStep = stepMap.get(edge.targetCardId) ?? 0;

    const leftId = sStep <= tStep ? edge.sourceCardId : edge.targetCardId;
    const rightId = sStep <= tStep ? edge.targetCardId : edge.sourceCardId;
    const leftStep = Math.min(sStep, tStep);
    const rightStep = Math.max(sStep, tStep);

    if (rightStep - leftStep <= 1) {
      expandedLinks.push({ source: leftId, target: rightId, weight });
      continue;
    }

    let prevId = leftId;
    for (let step = leftStep + 1; step < rightStep; step++) {
      const dummyId = `__dummy_${dummySeq++}`;
      addNodeToLayer({
        id: dummyId,
        isDummy: true,
        step,
        targetStep: rightStep,
        order: 0,
        height: 24,
        y: BASELINE_Y,
      });
      expandedLinks.push({ source: prevId, target: dummyId, weight });
      prevId = dummyId;
    }
    expandedLinks.push({ source: prevId, target: rightId, weight });
  }

  // Build weighted adjacency for barycenter sweeps
  const preds = new Map<string, Array<{ id: string; weight: number }>>();
  const succs = new Map<string, Array<{ id: string; weight: number }>>();
  for (const link of expandedLinks) {
    const p = preds.get(link.target);
    if (p) p.push({ id: link.source, weight: link.weight });
    else preds.set(link.target, [{ id: link.source, weight: link.weight }]);

    const s = succs.get(link.source);
    if (s) s.push({ id: link.target, weight: link.weight });
    else succs.set(link.source, [{ id: link.target, weight: link.weight }]);
  }

  const sortedSteps = Array.from(layers.keys()).sort((a, b) => a - b);

  for (const step of sortedSteps) {
    const bucket = layers.get(step)!;
    bucket.sort((a, b) => {
      if (a.targetStep !== b.targetStep) return a.targetStep - b.targetStep;
      if (a.isDummy !== b.isDummy) return a.isDummy ? 1 : -1;
      return a.id.localeCompare(b.id);
    });
    bucket.forEach((node, idx) => {
      node.order = idx;
    });
  }

  // 2. Weighted barycenter crossing-minimization sweeps (forward and backward)
  const barycenter = (
    nodeId: string,
    neighbors: Map<string, Array<{ id: string; weight: number }>>
  ): number | null => {
    const list = neighbors.get(nodeId);
    if (!list || list.length === 0) return null;
    let weightedSum = 0;
    let totalWeight = 0;
    for (const entry of list) {
      const n = layoutNodes.get(entry.id);
      if (n) {
        weightedSum += n.order * entry.weight;
        totalWeight += entry.weight;
      }
    }
    return totalWeight > 0 ? weightedSum / totalWeight : null;
  };

  for (let pass = 0; pass < 4; pass++) {
    for (let i = 1; i < sortedSteps.length; i++) {
      const bucket = layers.get(sortedSteps[i]!)!;
      bucket.sort((a, b) => {
        const ba = barycenter(a.id, preds) ?? a.order;
        const bb = barycenter(b.id, preds) ?? b.order;
        if (Math.abs(ba - bb) > 1e-6) return ba - bb;
        if (a.targetStep !== b.targetStep) return a.targetStep - b.targetStep;
        return a.order - b.order;
      });
      bucket.forEach((node, idx) => {
        node.order = idx;
      });
    }

    for (let i = sortedSteps.length - 2; i >= 0; i--) {
      const bucket = layers.get(sortedSteps[i]!)!;
      bucket.sort((a, b) => {
        const ba = barycenter(a.id, succs) ?? a.order;
        const bb = barycenter(b.id, succs) ?? b.order;
        if (Math.abs(ba - bb) > 1e-6) return ba - bb;
        if (a.targetStep !== b.targetStep) return a.targetStep - b.targetStep;
        return a.order - b.order;
      });
      bucket.forEach((node, idx) => {
        node.order = idx;
      });
    }
  }

  // Anchor column X origin and baseline Y to pinned cards when present
  let baseStartX = START_X;
  let baseCenterY = BASELINE_Y;
  if (pinnedIds.size > 0) {
    let sumStartX = 0;
    let sumCenterY = 0;
    for (const id of pinnedIds) {
      const card = cardById.get(id)!;
      const step = stepMap.get(id) ?? 0;
      const dims = dimsById.get(id)!;
      sumStartX += card.posX - step * columnSpacing;
      sumCenterY += card.posY + dims.height / 2;
    }
    baseStartX = Math.round(sumStartX / pinnedIds.size);
    baseCenterY = Math.round(sumCenterY / pinnedIds.size);
  }

  // 3. Assign initial Y coordinates per layer using actual card heights
  for (const step of sortedSteps) {
    const bucket = layers.get(step)!;
    const offsets: number[] = [0];
    for (let i = 1; i < bucket.length; i++) {
      const prev = bucket[i - 1]!;
      const curr = bucket[i]!;
      const gap = !prev.isDummy && !curr.isDummy
        ? prev.height + effectiveMinVerticalGap
        : prev.isDummy && curr.isDummy
          ? effectiveDummyLaneGap
          : prev.isDummy
            ? effectiveDummyLaneGap
            : prev.height + effectiveDummyLaneGap / 2;
      offsets.push(offsets[i - 1]! + gap);
    }
    const lastNode = bucket[bucket.length - 1]!;
    const totalHeight = offsets[offsets.length - 1]! + lastNode.height;
    for (let i = 0; i < bucket.length; i++) {
      bucket[i]!.y = Math.round(baseCenterY + offsets[i]! - totalHeight / 2);
    }
  }

  // Extract real card positions and column index (keeping pinned cards strictly fixed)
  const posById = new Map<string, CardLayoutPosition>();
  const columnCardsByStep = new Map<number, CardLayoutPosition[]>();
  const pinnedBoxes: Array<{ id: string; x: number; y: number; w: number; h: number }> = [];

  for (const card of activeCards) {
    const node = layoutNodes.get(card.id)!;
    const isPinned = pinnedIds.has(card.id);
    const pos: CardLayoutPosition = isPinned
      ? {
          cardId: card.id,
          posX: Math.round(card.posX),
          posY: Math.round(card.posY),
        }
      : {
          cardId: card.id,
          posX: Math.round(baseStartX + node.step * columnSpacing),
          posY: node.y,
        };
    posById.set(card.id, pos);
    if (isPinned) {
      const dims = dimsById.get(card.id)!;
      pinnedBoxes.push({ id: card.id, x: pos.posX, y: pos.posY, w: dims.width, h: dims.height });
    }
    const col = columnCardsByStep.get(node.step);
    if (col) col.push(pos);
    else columnCardsByStep.set(node.step, [pos]);
  }

  const pushCardClearOfPinned = (pos: CardLayoutPosition) => {
    if (pinnedIds.has(pos.cardId) || pinnedBoxes.length === 0) return;
    const dims = dimsById.get(pos.cardId)!;
    for (let pass = 0; pass < 8; pass++) {
      let moved = false;
      for (const box of pinnedBoxes) {
        if (
          rectsOverlap(
            pos.posX,
            pos.posY,
            dims.width,
            dims.height,
            box.x,
            box.y,
            box.w,
            box.h,
            effectiveMinVerticalGap / 2
          )
        ) {
          const aboveY = Math.round(box.y - dims.height - effectiveMinVerticalGap);
          const belowY = Math.round(box.y + box.h + effectiveMinVerticalGap);
          pos.posY = Math.abs(aboveY - pos.posY) < Math.abs(belowY - pos.posY) ? aboveY : belowY;
          moved = true;
        }
      }
      if (!moved) break;
    }
  };

  /**
   * Resolves vertical overlaps within a column without ever moving pinned cards.
   */
  const resolveColumnOverlapsRespectingPins = (col: CardLayoutPosition[], anchorId?: string) => {
    if (col.length <= 1) {
      if (col.length === 1) pushCardClearOfPinned(col[0]!);
      return;
    }
    for (const p of col) {
      if (!pinnedIds.has(p.cardId)) pushCardClearOfPinned(p);
    }

    const sorted = [...col].sort((a, b) => {
      if (a.posY !== b.posY) return a.posY - b.posY;
      if (a.cardId === anchorId) return -1;
      if (b.cardId === anchorId) return 1;
      return a.cardId.localeCompare(b.cardId);
    });

    if (pinnedIds.size === 0) {
      const anchorIdx = anchorId ? sorted.findIndex((p) => p.cardId === anchorId) : 0;
      const pivot = anchorIdx >= 0 ? anchorIdx : 0;
      for (let i = pivot - 1; i >= 0; i--) {
        const curr = sorted[i]!;
        const below = sorted[i + 1]!;
        const currHeight = dimsById.get(curr.cardId)!.height;
        const maxAllowedY = below.posY - currHeight - effectiveMinVerticalGap;
        if (curr.posY > maxAllowedY) curr.posY = Math.round(maxAllowedY);
      }
      for (let i = pivot + 1; i < sorted.length; i++) {
        const prev = sorted[i - 1]!;
        const curr = sorted[i]!;
        const prevHeight = dimsById.get(prev.cardId)!.height;
        const minAllowedY = prev.posY + prevHeight + effectiveMinVerticalGap;
        if (curr.posY < minAllowedY) curr.posY = Math.round(minAllowedY);
      }
      return;
    }

    // With pinned cards present, place unpinned cards cleanly around fixed obstacles
    const placed: Array<{ x: number; y: number; w: number; h: number }> = [...pinnedBoxes];
    const unpinned = sorted.filter((p) => !pinnedIds.has(p.cardId));
    for (const p of unpinned) {
      const dims = dimsById.get(p.cardId)!;
      let candidateY = p.posY;
      const collides = (y: number) =>
        placed.some((b) =>
          rectsOverlap(
            p.posX,
            y,
            dims.width,
            dims.height,
            b.x,
            b.y,
            b.w,
            b.h,
            Math.max(12, Math.floor(effectiveMinVerticalGap / 2))
          )
        );
      if (collides(candidateY)) {
        const stepDelta = Math.max(24, Math.round(effectiveMinVerticalGap / 2));
        for (let k = 1; k <= 80; k++) {
          const downY = candidateY + k * stepDelta;
          if (!collides(downY)) {
            candidateY = downY;
            break;
          }
          const upY = candidateY - k * stepDelta;
          if (!collides(upY)) {
            candidateY = upY;
            break;
          }
        }
      }
      p.posY = Math.round(candidateY);
      placed.push({ x: p.posX, y: p.posY, w: dims.width, h: dims.height });
    }
  };

  if (pinnedIds.size > 0) {
    for (const col of columnCardsByStep.values()) {
      resolveColumnOverlapsRespectingPins(col);
    }
  }

  // 4. Bezier occlusion-avoidance pass via vertical card shifting
  // Evaluates every weighted active edge against every other card using the exact cubic Bezier curve.
  interface OcclusionEvent {
    edge: Edge;
    weight: number;
    obstacleId: string;
    curveMinY: number;
    curveMaxY: number;
    penetrationPx: number;
  }

  interface LayoutScore {
    weightedOcclusions: number;
    totalOcclusions: number;
    strongOcclusions: number;
    weightedPenetrationPx: number;
    compactnessCost: number;
  }

  const evaluateLayout = (collectEvents = false): { score: LayoutScore; events: OcclusionEvent[] } => {
    let weightedOcclusions = 0;
    let totalOcclusions = 0;
    let strongOcclusions = 0;
    let weightedPenetrationPx = 0;
    const events: OcclusionEvent[] = [];

    for (const edge of allActiveEdges) {
      const weight = edgeWeightMap.get(edge.id) ?? 1.0;
      const srcPos = posById.get(edge.sourceCardId)!;
      const tgtPos = posById.get(edge.targetCardId)!;
      const bezier = buildEdgeBezier(
        srcPos,
        tgtPos,
        edge.relationType,
        dimsById.get(edge.sourceCardId)!,
        dimsById.get(edge.targetCardId)!
      );

      for (const card of activeCards) {
        if (card.id === edge.sourceCardId || card.id === edge.targetCardId) continue;
        const obsPos = posById.get(card.id)!;
        const hit = inspectBezierOcclusion(
          bezier,
          obsPos,
          dimsById.get(card.id)!,
          OCCLUSION_PADDING
        );
        if (hit.occluded) {
          totalOcclusions += 1;
          weightedOcclusions += weight;
          if (edge.relationType !== 'relates_to') {
            strongOcclusions += 1;
          }
          weightedPenetrationPx += hit.penetrationPx * weight;
          if (collectEvents) {
            events.push({
              edge,
              weight,
              obstacleId: card.id,
              curveMinY: hit.curveMinY,
              curveMaxY: hit.curveMaxY,
              penetrationPx: hit.penetrationPx,
            });
          }
        }
      }
    }

    // Weighted compactness tie-breaker: prefer smaller vertical spread and shorter weighted jumps
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const card of activeCards) {
      const p = posById.get(card.id)!;
      const h = dimsById.get(card.id)!.height;
      if (p.posY < minY) minY = p.posY;
      if (p.posY + h > maxY) maxY = p.posY + h;
    }
    let weightedVerticalSpan = 0;
    let totalWeight = 0;
    for (const edge of allActiveEdges) {
      const weight = edgeWeightMap.get(edge.id) ?? 1.0;
      const srcPos = posById.get(edge.sourceCardId)!;
      const tgtPos = posById.get(edge.targetCardId)!;
      weightedVerticalSpan += Math.abs(srcPos.posY - tgtPos.posY) * weight;
      totalWeight += weight;
    }
    const compactnessCost =
      (maxY - minY) + weightedVerticalSpan / Math.max(1, totalWeight);

    return {
      score: {
        weightedOcclusions,
        totalOcclusions,
        strongOcclusions,
        weightedPenetrationPx,
        compactnessCost,
      },
      events,
    };
  };

  const isScoreBetter = (a: LayoutScore, b: LayoutScore): boolean => {
    if (Math.abs(a.weightedOcclusions - b.weightedOcclusions) > 1e-6) {
      return a.weightedOcclusions < b.weightedOcclusions;
    }
    if (a.totalOcclusions !== b.totalOcclusions) {
      return a.totalOcclusions < b.totalOcclusions;
    }
    if (a.strongOcclusions !== b.strongOcclusions) {
      return a.strongOcclusions < b.strongOcclusions;
    }
    if (Math.abs(a.weightedPenetrationPx - b.weightedPenetrationPx) > 1) {
      return a.weightedPenetrationPx < b.weightedPenetrationPx;
    }
    return a.compactnessCost < b.compactnessCost - 1;
  };

  /**
   * Moves `movedCardId` to `targetY` and resolves any vertical overlaps within
   * its column without disturbing pinned cards.
   */
  const applyColumnSafeShift = (
    movedCardId: string,
    targetY: number
  ): Array<[CardLayoutPosition, number]> => {
    const step = stepMap.get(movedCardId) ?? 0;
    const col = columnCardsByStep.get(step)!;
    const snapshot: Array<[CardLayoutPosition, number]> = col.map((p) => [p, p.posY]);

    if (pinnedIds.has(movedCardId)) {
      return snapshot;
    }

    const movedPos = posById.get(movedCardId)!;
    movedPos.posY = Math.round(targetY);
    resolveColumnOverlapsRespectingPins(col, movedCardId);

    return snapshot;
  };

  const restoreSnapshot = (snapshot: Array<[CardLayoutPosition, number]>) => {
    for (const [pos, prevY] of snapshot) {
      pos.posY = prevY;
    }
  };

  if (allActiveEdges.length > 0) {
    type MoveCandidate = {
      cardId: string;
      y: number;
      score: LayoutScore;
    };

    const tryCandidate = (
      cardId: string,
      candidateY: number,
      best: MoveCandidate | null
    ): MoveCandidate | null => {
      if (pinnedIds.has(cardId)) return best;
      const roundedY = Math.round(candidateY);
      const snapshot = applyColumnSafeShift(cardId, roundedY);
      const { score } = evaluateLayout(false);
      restoreSnapshot(snapshot);

      if (!best || isScoreBetter(score, best.score)) {
        return { cardId, y: roundedY, score };
      }
      return best;
    };

    const maxOcclusionIters = Math.min(120, Math.max(48, Math.round(cardCount * 2.5)));
    const scanMargin = Math.round(220 * sizeScale);
    const scanStep = Math.round(60 * sizeScale);

    for (let iter = 0; iter < maxOcclusionIters; iter++) {
      const { score: currentScore, events } = evaluateLayout(true);
      if (currentScore.totalOcclusions === 0) break;

      let bestMove: MoveCandidate | null = null;
      const involvedCards = new Set<string>();

      for (const ev of events) {
        const obsPos = posById.get(ev.obstacleId)!;
        const obsH = dimsById.get(ev.obstacleId)!.height;
        const srcPos = posById.get(ev.edge.sourceCardId)!;
        const srcH = dimsById.get(ev.edge.sourceCardId)!.height;
        const tgtPos = posById.get(ev.edge.targetCardId)!;
        const tgtH = dimsById.get(ev.edge.targetCardId)!.height;

        if (!pinnedIds.has(ev.obstacleId)) involvedCards.add(ev.obstacleId);
        if (!pinnedIds.has(ev.edge.sourceCardId)) involvedCards.add(ev.edge.sourceCardId);
        if (!pinnedIds.has(ev.edge.targetCardId)) involvedCards.add(ev.edge.targetCardId);

        // 1. Shift the occluded intermediate card completely below or above the Bezier curve
        if (Number.isFinite(ev.curveMaxY)) {
          bestMove = tryCandidate(ev.obstacleId, Math.ceil(ev.curveMaxY + CLEARANCE_PADDING), bestMove);
        }
        if (Number.isFinite(ev.curveMinY)) {
          bestMove = tryCandidate(
            ev.obstacleId,
            Math.floor(ev.curveMinY - CLEARANCE_PADDING - obsH),
            bestMove
          );
        }

        // 2. Shift source or target card vertically to steer the Bezier curve around the obstacle
        const srcTargets = [
          obsPos.posY - CLEARANCE_PADDING - srcH,
          obsPos.posY + obsH + CLEARANCE_PADDING,
          srcPos.posY - (obsH + CLEARANCE_PADDING * 2),
          srcPos.posY + (obsH + CLEARANCE_PADDING * 2),
        ];
        for (const y of srcTargets) {
          bestMove = tryCandidate(ev.edge.sourceCardId, y, bestMove);
        }

        const tgtTargets = [
          obsPos.posY - CLEARANCE_PADDING - tgtH,
          obsPos.posY + obsH + CLEARANCE_PADDING,
          tgtPos.posY - (obsH + CLEARANCE_PADDING * 2),
          tgtPos.posY + (obsH + CLEARANCE_PADDING * 2),
        ];
        for (const y of tgtTargets) {
          bestMove = tryCandidate(ev.edge.targetCardId, y, bestMove);
        }
      }

      // 3. If targeted local shifts cannot reduce occlusions further, scan vertical lanes
      if (
        !bestMove ||
        (bestMove.score.weightedOcclusions >= currentScore.weightedOcclusions &&
          bestMove.score.weightedPenetrationPx >= currentScore.weightedPenetrationPx - 1)
      ) {
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        for (const p of posById.values()) {
          const h = dimsById.get(p.cardId)!.height;
          if (p.posY < minY) minY = p.posY;
          if (p.posY + h > maxY) maxY = p.posY + h;
        }
        const scanStart = Math.floor((minY - scanMargin) / scanStep) * scanStep;
        const scanEnd = Math.ceil((maxY + scanMargin) / scanStep) * scanStep;

        for (const cardId of involvedCards) {
          for (let y = scanStart; y <= scanEnd; y += scanStep) {
            bestMove = tryCandidate(cardId, y, bestMove);
          }
        }
      }

      if (!bestMove || !isScoreBetter(bestMove.score, currentScore)) {
        break;
      }

      applyColumnSafeShift(bestMove.cardId, bestMove.y);
    }
  }

  // 5. Optional orthogonal grid alignment for Flow boards: align every unpinned card's
  // Y coordinate onto shared horizontal row lanes while respecting pinned obstacles.
  if (options.gridMode) {
    const firstPinned = activeCards.find((c) => pinnedIds.has(c.id));
    const rowOriginY = firstPinned ? Math.round(firstPinned.posY) : BASELINE_Y;

    for (const col of columnCardsByStep.values()) {
      const usedRows = new Set<number>();
      const unpinnedInCol = col
        .filter((p) => !pinnedIds.has(p.cardId))
        .sort((a, b) => a.posY - b.posY || a.cardId.localeCompare(b.cardId));

      for (const p of unpinnedInCol) {
        const dims = dimsById.get(p.cardId)!;
        const desiredRow = Math.round((p.posY - rowOriginY) / rowPitch);
        const isRowFree = (r: number) => {
          if (usedRows.has(r)) return false;
          const candidateY = rowOriginY + r * rowPitch;
          return !pinnedBoxes.some((box) =>
            rectsOverlap(p.posX, candidateY, dims.width, dims.height, box.x, box.y, box.w, box.h, 8)
          );
        };

        let chosenRow = desiredRow;
        if (!isRowFree(chosenRow)) {
          for (let d = 1; d <= 100; d++) {
            if (isRowFree(desiredRow + d)) {
              chosenRow = desiredRow + d;
              break;
            }
            if (isRowFree(desiredRow - d)) {
              chosenRow = desiredRow - d;
              break;
            }
          }
        }
        usedRows.add(chosenRow);
        p.posY = Math.round(rowOriginY + chosenRow * rowPitch);
      }
    }
  }

  // 6. Normalize vertical origin so the topmost card starts cleanly at BASELINE_Y
  // (skipped when pinned cards anchor the coordinate space).
  if (pinnedIds.size === 0) {
    let minFinalY = Number.POSITIVE_INFINITY;
    for (const pos of posById.values()) {
      if (pos.posY < minFinalY) minFinalY = pos.posY;
    }
    if (Number.isFinite(minFinalY)) {
      const shiftY = BASELINE_Y - minFinalY;
      for (const pos of posById.values()) {
        pos.posY = Math.round(pos.posY + shiftY);
      }
    }
  }

  return activeCards.map((c) => posById.get(c.id)!);
}

/**
 * Computes a deterministic force-directed layout for flat relationship boards
 * (many-body repulsion + relation-weighted spring attraction + bounding-box collision resolution)
 * with support for pinned anchor cards and optional orthogonal grid snapping.
 */
export function computeForceDirectedLayout(
  cards: Card[],
  edges: Edge[],
  nodeDimensions?: ReadonlyMap<string, CardDimensions>,
  options: AutoLayoutOptions = {}
): CardLayoutPosition[] {
  const activeCards = cards.filter((c) => c.deletedAt === null);
  if (activeCards.length === 0) return [];
  if (activeCards.length === 1) {
    const only = activeCards[0]!;
    return [
      {
        cardId: only.id,
        posX: only.isPinned ? Math.round(only.posX) : START_X,
        posY: only.isPinned ? Math.round(only.posY) : BASELINE_Y,
      },
    ];
  }

  const pinnedIds = new Set<string>(
    activeCards.filter((c) => Boolean(c.isPinned)).map((c) => c.id)
  );
  if (pinnedIds.size === activeCards.length) {
    return activeCards.map((c) => ({
      cardId: c.id,
      posX: Math.round(c.posX),
      posY: Math.round(c.posY),
    }));
  }

  const dimsById = new Map<string, CardDimensions>();
  let maxCardWidth = DEFAULT_CARD_WIDTH;
  let maxCardHeight = DEFAULT_CARD_HEIGHT;
  for (const card of activeCards) {
    const dims = estimateCardDimensions(card, nodeDimensions);
    dimsById.set(card.id, dims);
    if (dims.width > maxCardWidth) maxCardWidth = dims.width;
    if (dims.height > maxCardHeight) maxCardHeight = dims.height;
  }

  // Scale force-directed canvas area, spring length, repulsion, and padding with card count
  const n = activeCards.length;
  const scale = n <= 10 ? 1 : 1 + Math.sqrt(n - 10) * 0.22;
  const radius = Math.max(260, Math.sqrt(n) * 260);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  // Compute centroid of pinned cards so unpinned nodes orbit around anchors
  let anchorCenterX = 0;
  let anchorCenterY = 0;
  if (pinnedIds.size > 0) {
    for (const card of activeCards) {
      if (!pinnedIds.has(card.id)) continue;
      const dims = dimsById.get(card.id)!;
      anchorCenterX += card.posX + dims.width / 2;
      anchorCenterY += card.posY + dims.height / 2;
    }
    anchorCenterX /= pinnedIds.size;
    anchorCenterY /= pinnedIds.size;
  }

  // Deterministic initial placement using card center coordinates (x, y)
  const state = activeCards.map((card, i) => {
    const dims = dimsById.get(card.id)!;
    const pinned = pinnedIds.has(card.id);
    if (pinned) {
      return {
        id: card.id,
        x: Math.round(card.posX) + dims.width / 2,
        y: Math.round(card.posY) + dims.height / 2,
        vx: 0,
        vy: 0,
        w: dims.width,
        h: dims.height,
        pinned: true,
        origPosX: Math.round(card.posX),
        origPosY: Math.round(card.posY),
      };
    }
    const angle = n >= 16 ? i * goldenAngle : (2 * Math.PI * i) / n;
    const r = n >= 16 ? radius * Math.sqrt((i + 0.5) / n) : radius;
    return {
      id: card.id,
      x: anchorCenterX + Math.cos(angle) * r,
      y: anchorCenterY + Math.sin(angle) * r,
      vx: 0,
      vy: 0,
      w: dims.width,
      h: dims.height,
      pinned: false,
      origPosX: Math.round(card.posX),
      origPosY: Math.round(card.posY),
    };
  });
  const byId = new Map(state.map((s) => [s.id, s]));

  const weightedEdges: Array<{ source: string; target: string; weight: number }> = [];
  for (const e of edges) {
    if (
      e.deletedAt !== null ||
      !byId.has(e.sourceCardId) ||
      !byId.has(e.targetCardId) ||
      e.sourceCardId === e.targetCardId
    ) {
      continue;
    }
    const weight = resolveEdgeWeight(e.relationType, options.edgeWeights);
    if (weight <= 0) continue;
    weightedEdges.push({ source: e.sourceCardId, target: e.targetCardId, weight });
  }

  const REPULSION = Math.round(180000 * scale * scale);
  const SPRING_LENGTH = Math.round(360 * Math.min(2.2, 0.85 + scale * 0.35));
  const SPRING_K = 0.04;
  const CENTER_GRAVITY = 0.012 / (scale * scale);
  const DAMPING = 0.82;
  const COLLISION_PAD = Math.round(36 * Math.min(2.2, scale));
  const iterations = Math.min(280, Math.max(160, 140 + n * 4));

  const resolveCollisions = () => {
    for (let i = 0; i < state.length; i++) {
      for (let j = i + 1; j < state.length; j++) {
        const a = state[i]!;
        const b = state[j]!;
        if (a.pinned && b.pinned) continue;
        const minDx = (a.w + b.w) / 2 + COLLISION_PAD;
        const minDy = (a.h + b.h) / 2 + COLLISION_PAD;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overlapX = minDx - Math.abs(dx);
        const overlapY = minDy - Math.abs(dy);
        if (overlapX > 0 && overlapY > 0) {
          if (overlapX < overlapY) {
            const sign = dx >= 0 ? 1 : -1;
            if (a.pinned) {
              b.x += overlapX * sign;
            } else if (b.pinned) {
              a.x -= overlapX * sign;
            } else {
              const push = (overlapX / 2) * sign;
              a.x -= push;
              b.x += push;
            }
          } else {
            const sign = dy >= 0 ? 1 : -1;
            if (a.pinned) {
              b.y += overlapY * sign;
            } else if (b.pinned) {
              a.y -= overlapY * sign;
            } else {
              const push = (overlapY / 2) * sign;
              a.y -= push;
              b.y += push;
            }
          }
        }
      }
    }
  };

  for (let iter = 0; iter < iterations; iter++) {
    // 1. Pairwise Coulomb repulsion
    for (let i = 0; i < state.length; i++) {
      for (let j = i + 1; j < state.length; j++) {
        const a = state[i]!;
        const b = state[j]!;
        if (a.pinned && b.pinned) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = dx * dx + dy * dy + 100;
        const dist = Math.sqrt(distSq);
        const force = REPULSION / distSq;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        if (!a.pinned) {
          a.vx -= fx;
          a.vy -= fy;
        }
        if (!b.pinned) {
          b.vx += fx;
          b.vy += fy;
        }
      }
    }

    // 2. Relation-weighted spring attraction along edges
    for (const edge of weightedEdges) {
      const a = byId.get(edge.source)!;
      const b = byId.get(edge.target)!;
      if (a.pinned && b.pinned) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const targetLen = SPRING_LENGTH / (0.65 + 0.35 * edge.weight);
      const disp = dist - targetLen;
      const k = SPRING_K * edge.weight;
      const fx = (dx / dist) * disp * k;
      const fy = (dy / dist) * disp * k;
      if (!a.pinned) {
        a.vx += fx;
        a.vy += fy;
      }
      if (!b.pinned) {
        b.vx -= fx;
        b.vy -= fy;
      }
    }

    // 3. Mild centering force + velocity integration (skip pinned nodes)
    for (const node of state) {
      if (node.pinned) continue;
      node.vx = (node.vx - (node.x - anchorCenterX) * CENTER_GRAVITY) * DAMPING;
      node.vy = (node.vy - (node.y - anchorCenterY) * CENTER_GRAVITY) * DAMPING;
      node.x += Math.max(-80, Math.min(80, node.vx));
      node.y += Math.max(-80, Math.min(80, node.vy));
    }

    // 4. Axis-aligned bounding-box collision pushout
    resolveCollisions();
  }

  // Final pure collision-resolution passes guarantee zero overlap on large graphs
  for (let pass = 0; pass < 12; pass++) {
    resolveCollisions();
  }

  // Convert center coordinates back to top-left positions
  const results = state.map((node) => ({
    cardId: node.id,
    posX: node.pinned ? node.origPosX : Math.round(node.x - node.w / 2),
    posY: node.pinned ? node.origPosY : Math.round(node.y - node.h / 2),
    w: node.w,
    h: node.h,
    pinned: node.pinned,
  }));

  // Normalize top-left origin to (START_X, BASELINE_Y) when no pinned anchors exist
  if (pinnedIds.size === 0) {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    for (const r of results) {
      if (r.posX < minX) minX = r.posX;
      if (r.posY < minY) minY = r.posY;
    }
    for (const r of results) {
      r.posX = Math.round(r.posX - minX + START_X);
      r.posY = Math.round(r.posY - minY + BASELINE_Y);
    }
  }

  // Optional orthogonal grid snapping: align unpinned cards onto clean rows & columns
  if (options.gridMode) {
    const colGap = options.gridColumnGap ?? GRID_COLUMN_GAP;
    const rowGap = options.gridRowGap ?? GRID_ROW_GAP;
    const colPitch = Math.round(maxCardWidth + colGap);
    const rowPitch = Math.round(maxCardHeight + rowGap);

    const pinnedResults = results.filter((r) => r.pinned);
    const originX = pinnedResults.length > 0 ? pinnedResults[0]!.posX : START_X;
    const originY = pinnedResults.length > 0 ? pinnedResults[0]!.posY : BASELINE_Y;

    const occupiedCells = new Set<string>();
    const cellKey = (c: number, r: number) => `${c},${r}`;
    const cellCoords = new Map<string, { col: number; row: number }>();

    const cellHitsPinned = (col: number, row: number, w: number, h: number): boolean => {
      const px = originX + col * colPitch;
      const py = originY + row * rowPitch;
      return pinnedResults.some((p) =>
        rectsOverlap(px, py, w, h, p.posX, p.posY, p.w, p.h, 8)
      );
    };

    // Assign each unpinned card to its nearest unoccupied orthogonal cell
    const unpinnedResults = results
      .filter((r) => !r.pinned)
      .sort((a, b) => a.posY - b.posY || a.posX - b.posX || a.cardId.localeCompare(b.cardId));

    for (const item of unpinnedResults) {
      const targetCol = Math.round((item.posX - originX) / colPitch);
      const targetRow = Math.round((item.posY - originY) / rowPitch);

      let bestCol = targetCol;
      let bestRow = targetRow;
      let found = false;

      for (let radiusRing = 0; radiusRing <= 30 && !found; radiusRing++) {
        let ringBestDist = Number.POSITIVE_INFINITY;
        for (let dc = -radiusRing; dc <= radiusRing; dc++) {
          for (let dr = -radiusRing; dr <= radiusRing; dr++) {
            if (Math.max(Math.abs(dc), Math.abs(dr)) !== radiusRing) continue;
            const c = targetCol + dc;
            const r = targetRow + dr;
            if (occupiedCells.has(cellKey(c, r))) continue;
            if (cellHitsPinned(c, r, item.w, item.h)) continue;
            const px = originX + c * colPitch;
            const py = originY + r * rowPitch;
            const dist = Math.hypot(px - item.posX, py - item.posY);
            if (dist < ringBestDist) {
              ringBestDist = dist;
              bestCol = c;
              bestRow = r;
              found = true;
            }
          }
        }
      }

      occupiedCells.add(cellKey(bestCol, bestRow));
      cellCoords.set(item.cardId, { col: bestCol, row: bestRow });
      item.posX = Math.round(originX + bestCol * colPitch);
      item.posY = Math.round(originY + bestRow * rowPitch);
    }

    // One-pass pairwise cell swap to shorten total weighted edge lengths
    if (weightedEdges.length > 0 && unpinnedResults.length >= 2 && unpinnedResults.length <= 40) {
      const resById = new Map(results.map((r) => [r.cardId, r]));
      const totalWeightedDistance = () => {
        let sum = 0;
        for (const e of weightedEdges) {
          const a = resById.get(e.source)!;
          const b = resById.get(e.target)!;
          sum += Math.hypot(a.posX - b.posX, a.posY - b.posY) * e.weight;
        }
        return sum;
      };
      let currentDist = totalWeightedDistance();
      for (let i = 0; i < unpinnedResults.length; i++) {
        for (let j = i + 1; j < unpinnedResults.length; j++) {
          const a = unpinnedResults[i]!;
          const b = unpinnedResults[j]!;
          const cellA = cellCoords.get(a.cardId)!;
          const cellB = cellCoords.get(b.cardId)!;
          if (
            cellHitsPinned(cellB.col, cellB.row, a.w, a.h) ||
            cellHitsPinned(cellA.col, cellA.row, b.w, b.h)
          ) {
            continue;
          }
          const prevAX = a.posX;
          const prevAY = a.posY;
          a.posX = b.posX;
          a.posY = b.posY;
          b.posX = prevAX;
          b.posY = prevAY;
          const nextDist = totalWeightedDistance();
          if (nextDist < currentDist - 1) {
            currentDist = nextDist;
            cellCoords.set(a.cardId, cellB);
            cellCoords.set(b.cardId, cellA);
          } else {
            b.posX = a.posX;
            b.posY = a.posY;
            a.posX = prevAX;
            a.posY = prevAY;
          }
        }
      }
    }

    // Re-normalize origin to (START_X, BASELINE_Y) if no pinned cards
    if (pinnedIds.size === 0) {
      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      for (const r of results) {
        if (r.posX < minX) minX = r.posX;
        if (r.posY < minY) minY = r.posY;
      }
      for (const r of results) {
        r.posX = Math.round(r.posX - minX + START_X);
        r.posY = Math.round(r.posY - minY + BASELINE_Y);
      }
    }
  }

  return results.map(({ cardId, posX, posY }) => ({ cardId, posX, posY }));
}
