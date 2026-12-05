import type { Card } from '@ariadeck/core';
import {
  computeGridMetrics,
  type CardDimensions,
  type CardLayoutPosition,
} from './autoLayout.ts';

export type CardAlignAction =
  | 'tidy_row'
  | 'tidy_column'
  | 'align_left'
  | 'align_center_x'
  | 'align_right'
  | 'align_top'
  | 'align_middle_y'
  | 'align_bottom'
  | 'distribute_horizontal'
  | 'distribute_vertical';

export interface CardAlignmentOptions {
  gap?: number;
  gridMode?: boolean;
  gridColumnGap?: number;
  gridRowGap?: number;
}

const DEFAULT_TIDY_GAP = 40;
const DEFAULT_CARD_WIDTH = 256;
const DEFAULT_CARD_HEIGHT = 128;

interface MeasuredItem {
  card: Card;
  posX: number;
  posY: number;
  width: number;
  height: number;
  pinned: boolean;
}

function measureCard(
  card: Card,
  nodeDimensions?: ReadonlyMap<string, CardDimensions>
): MeasuredItem {
  const measured = nodeDimensions?.get(card.id);
  let width = DEFAULT_CARD_WIDTH;
  let height = DEFAULT_CARD_HEIGHT;
  if (measured && measured.width > 0 && measured.height > 0) {
    width = Math.ceil(measured.width);
    height = Math.ceil(measured.height);
  } else {
    if (card.content.trim().length > 0) height += 48;
    if (card.tags.length > 0) height += 24;
  }
  return {
    card,
    posX: Math.round(card.posX),
    posY: Math.round(card.posY),
    width,
    height,
    pinned: Boolean(card.isPinned),
  };
}

function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart;
}

/**
 * Computes aligned or evenly distributed positions for a set of selected cards.
 * Pinned cards are never moved and serve as fixed anchors for the remaining cards.
 */
export function computeCardAlignment(
  cards: Card[],
  action: CardAlignAction,
  nodeDimensions?: ReadonlyMap<string, CardDimensions>,
  options: CardAlignmentOptions = {}
): CardLayoutPosition[] {
  const items = cards.map((c) => measureCard(c, nodeDimensions));
  if (items.length < 2) {
    return items.map((it) => ({ cardId: it.card.id, posX: it.posX, posY: it.posY }));
  }

  const pinnedItems = items.filter((it) => it.pinned);
  const unpinnedCount = items.length - pinnedItems.length;
  if (unpinnedCount === 0) {
    return items.map((it) => ({ cardId: it.card.id, posX: it.posX, posY: it.posY }));
  }

  const gap = options.gap ?? DEFAULT_TIDY_GAP;
  const gridMetrics = options.gridMode
    ? computeGridMetrics(cards, nodeDimensions, {
        gridColumnGap: options.gridColumnGap,
        gridRowGap: options.gridRowGap,
      })
    : null;

  const anchorSource = pinnedItems.length > 0 ? pinnedItems : items;

  switch (action) {
    case 'align_left': {
      const targetX = Math.min(...anchorSource.map((it) => it.posX));
      for (const it of items) {
        if (!it.pinned) it.posX = Math.round(targetX);
      }
      break;
    }
    case 'align_right': {
      const targetRight = Math.max(...anchorSource.map((it) => it.posX + it.width));
      for (const it of items) {
        if (!it.pinned) it.posX = Math.round(targetRight - it.width);
      }
      break;
    }
    case 'align_center_x': {
      const minX = Math.min(...anchorSource.map((it) => it.posX));
      const maxX = Math.max(...anchorSource.map((it) => it.posX + it.width));
      const centerX = (minX + maxX) / 2;
      for (const it of items) {
        if (!it.pinned) it.posX = Math.round(centerX - it.width / 2);
      }
      break;
    }
    case 'align_top': {
      const targetY = Math.min(...anchorSource.map((it) => it.posY));
      for (const it of items) {
        if (!it.pinned) it.posY = Math.round(targetY);
      }
      break;
    }
    case 'align_bottom': {
      const targetBottom = Math.max(...anchorSource.map((it) => it.posY + it.height));
      for (const it of items) {
        if (!it.pinned) it.posY = Math.round(targetBottom - it.height);
      }
      break;
    }
    case 'align_middle_y': {
      const minY = Math.min(...anchorSource.map((it) => it.posY));
      const maxY = Math.max(...anchorSource.map((it) => it.posY + it.height));
      const centerY = (minY + maxY) / 2;
      for (const it of items) {
        if (!it.pinned) it.posY = Math.round(centerY - it.height / 2);
      }
      break;
    }
    case 'tidy_row': {
      const sorted = [...items].sort(
        (a, b) => a.posX - b.posX || a.posY - b.posY || a.card.id.localeCompare(b.card.id)
      );
      const targetY = Math.round(
        anchorSource.reduce((acc, it) => acc + it.posY, 0) / anchorSource.length
      );
      const firstPinnedIdx = sorted.findIndex((it) => it.pinned);

      if (firstPinnedIdx === -1) {
        const startX = sorted[0]!.posX;
        let cursorX = startX;
        for (let i = 0; i < sorted.length; i++) {
          const it = sorted[i]!;
          it.posX = gridMetrics ? Math.round(startX + i * gridMetrics.colPitch) : Math.round(cursorX);
          it.posY = targetY;
          cursorX += it.width + gap;
        }
      } else {
        const anchor = sorted[firstPinnedIdx]!;
        const anchorY = anchor.posY;
        const fixedRanges = sorted
          .filter((it) => it.pinned)
          .map((it) => ({ start: it.posX, end: it.posX + it.width }));

        // Place unpinned cards to the left of the first pinned anchor
        let leftEdge = anchor.posX;
        for (let i = firstPinnedIdx - 1; i >= 0; i--) {
          const it = sorted[i]!;
          if (it.pinned) continue;
          let candidateX = gridMetrics ? leftEdge - gridMetrics.colPitch : leftEdge - gap - it.width;
          while (
            fixedRanges.some((r) =>
              intervalsOverlap(candidateX - gap / 2, candidateX + it.width + gap / 2, r.start, r.end)
            )
          ) {
            const hit = fixedRanges.find((r) =>
              intervalsOverlap(candidateX - gap / 2, candidateX + it.width + gap / 2, r.start, r.end)
            )!;
            candidateX = hit.start - gap - it.width;
          }
          it.posX = Math.round(candidateX);
          it.posY = anchorY;
          leftEdge = it.posX;
        }

        // Place unpinned cards to the right of the first pinned anchor
        let rightEdge = gridMetrics ? anchor.posX + gridMetrics.colPitch : anchor.posX + anchor.width + gap;
        for (let i = firstPinnedIdx + 1; i < sorted.length; i++) {
          const it = sorted[i]!;
          if (it.pinned) {
            rightEdge = Math.max(
              rightEdge,
              gridMetrics ? it.posX + gridMetrics.colPitch : it.posX + it.width + gap
            );
            continue;
          }
          let candidateX = rightEdge;
          while (
            fixedRanges.some((r) =>
              intervalsOverlap(candidateX - gap / 2, candidateX + it.width + gap / 2, r.start, r.end)
            )
          ) {
            const hit = fixedRanges.find((r) =>
              intervalsOverlap(candidateX - gap / 2, candidateX + it.width + gap / 2, r.start, r.end)
            )!;
            candidateX = hit.end + gap;
          }
          it.posX = Math.round(candidateX);
          it.posY = anchorY;
          rightEdge = gridMetrics ? it.posX + gridMetrics.colPitch : it.posX + it.width + gap;
        }
      }
      break;
    }
    case 'tidy_column': {
      const sorted = [...items].sort(
        (a, b) => a.posY - b.posY || a.posX - b.posX || a.card.id.localeCompare(b.card.id)
      );
      const targetX = Math.round(
        anchorSource.reduce((acc, it) => acc + it.posX, 0) / anchorSource.length
      );
      const firstPinnedIdx = sorted.findIndex((it) => it.pinned);

      if (firstPinnedIdx === -1) {
        const startY = sorted[0]!.posY;
        let cursorY = startY;
        for (let i = 0; i < sorted.length; i++) {
          const it = sorted[i]!;
          it.posX = targetX;
          it.posY = gridMetrics ? Math.round(startY + i * gridMetrics.rowPitch) : Math.round(cursorY);
          cursorY += it.height + gap;
        }
      } else {
        const anchor = sorted[firstPinnedIdx]!;
        const anchorX = anchor.posX;
        const fixedRanges = sorted
          .filter((it) => it.pinned)
          .map((it) => ({ start: it.posY, end: it.posY + it.height }));

        // Place unpinned cards above the first pinned anchor
        let topEdge = anchor.posY;
        for (let i = firstPinnedIdx - 1; i >= 0; i--) {
          const it = sorted[i]!;
          if (it.pinned) continue;
          let candidateY = gridMetrics ? topEdge - gridMetrics.rowPitch : topEdge - gap - it.height;
          while (
            fixedRanges.some((r) =>
              intervalsOverlap(candidateY - gap / 2, candidateY + it.height + gap / 2, r.start, r.end)
            )
          ) {
            const hit = fixedRanges.find((r) =>
              intervalsOverlap(candidateY - gap / 2, candidateY + it.height + gap / 2, r.start, r.end)
            )!;
            candidateY = hit.start - gap - it.height;
          }
          it.posX = anchorX;
          it.posY = Math.round(candidateY);
          topEdge = it.posY;
        }

        // Place unpinned cards below the first pinned anchor
        let bottomEdge = gridMetrics
          ? anchor.posY + gridMetrics.rowPitch
          : anchor.posY + anchor.height + gap;
        for (let i = firstPinnedIdx + 1; i < sorted.length; i++) {
          const it = sorted[i]!;
          if (it.pinned) {
            bottomEdge = Math.max(
              bottomEdge,
              gridMetrics ? it.posY + gridMetrics.rowPitch : it.posY + it.height + gap
            );
            continue;
          }
          let candidateY = bottomEdge;
          while (
            fixedRanges.some((r) =>
              intervalsOverlap(candidateY - gap / 2, candidateY + it.height + gap / 2, r.start, r.end)
            )
          ) {
            const hit = fixedRanges.find((r) =>
              intervalsOverlap(candidateY - gap / 2, candidateY + it.height + gap / 2, r.start, r.end)
            )!;
            candidateY = hit.end + gap;
          }
          it.posX = anchorX;
          it.posY = Math.round(candidateY);
          bottomEdge = gridMetrics ? it.posY + gridMetrics.rowPitch : it.posY + it.height + gap;
        }
      }
      break;
    }
    case 'distribute_horizontal': {
      if (items.length < 3) break;
      const sorted = [...items].sort(
        (a, b) => a.posX - b.posX || a.posY - b.posY || a.card.id.localeCompare(b.card.id)
      );
      const anchorIndices: number[] = [];
      for (let i = 0; i < sorted.length; i++) {
        if (i === 0 || i === sorted.length - 1 || sorted[i]!.pinned) {
          anchorIndices.push(i);
        }
      }
      for (let s = 0; s < anchorIndices.length - 1; s++) {
        const startIdx = anchorIndices[s]!;
        const endIdx = anchorIndices[s + 1]!;
        const count = endIdx - startIdx - 1;
        if (count <= 0) continue;
        const leftAnchor = sorted[startIdx]!;
        const rightAnchor = sorted[endIdx]!;
        let innerWidth = 0;
        for (let k = startIdx + 1; k < endIdx; k++) {
          innerWidth += sorted[k]!.width;
        }
        const available = rightAnchor.posX - (leftAnchor.posX + leftAnchor.width);
        const spacing = (available - innerWidth) / (count + 1);
        let cursor = leftAnchor.posX + leftAnchor.width + spacing;
        for (let k = startIdx + 1; k < endIdx; k++) {
          const it = sorted[k]!;
          it.posX = Math.round(cursor);
          cursor += it.width + spacing;
        }
      }
      break;
    }
    case 'distribute_vertical': {
      if (items.length < 3) break;
      const sorted = [...items].sort(
        (a, b) => a.posY - b.posY || a.posX - b.posX || a.card.id.localeCompare(b.card.id)
      );
      const anchorIndices: number[] = [];
      for (let i = 0; i < sorted.length; i++) {
        if (i === 0 || i === sorted.length - 1 || sorted[i]!.pinned) {
          anchorIndices.push(i);
        }
      }
      for (let s = 0; s < anchorIndices.length - 1; s++) {
        const startIdx = anchorIndices[s]!;
        const endIdx = anchorIndices[s + 1]!;
        const count = endIdx - startIdx - 1;
        if (count <= 0) continue;
        const topAnchor = sorted[startIdx]!;
        const bottomAnchor = sorted[endIdx]!;
        let innerHeight = 0;
        for (let k = startIdx + 1; k < endIdx; k++) {
          innerHeight += sorted[k]!.height;
        }
        const available = bottomAnchor.posY - (topAnchor.posY + topAnchor.height);
        const spacing = (available - innerHeight) / (count + 1);
        let cursor = topAnchor.posY + topAnchor.height + spacing;
        for (let k = startIdx + 1; k < endIdx; k++) {
          const it = sorted[k]!;
          it.posY = Math.round(cursor);
          cursor += it.height + spacing;
        }
      }
      break;
    }
  }

  return items.map((it) => ({
    cardId: it.card.id,
    posX: it.posX,
    posY: it.posY,
  }));
}
