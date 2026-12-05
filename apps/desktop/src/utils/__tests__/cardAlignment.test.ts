import { describe, it, expect } from 'vitest';
import type { Card } from '@ariadeck/core';
import type { CardDimensions } from '../autoLayout.ts';
import { computeCardAlignment } from '../cardAlignment.ts';

const NOW = '2026-06-01T00:00:00.000Z';

function makeCard(
  id: string,
  posX: number,
  posY: number,
  isPinned = false
): Card {
  return {
    id,
    boardId: 'b1',
    title: `Card ${id}`,
    content: '',
    cardType: 'idea',
    status: 'todo',
    tags: [],
    posX,
    posY,
    isPinned,
    timelineOrder: null,
    startAt: null,
    endAt: null,
    splitFromCardId: null,
    mergedFromCardIds: null,
    replacedByCardIds: null,
    createdAt: NOW,
    updatedAt: NOW,
    updatedByDeviceId: 'ariadeck-test',
    version: 1,
    deletedAt: null,
  };
}

describe('computeCardAlignment', () => {
  const uniformDims = new Map<string, CardDimensions>([
    ['a', { width: 200, height: 100 }],
    ['b', { width: 200, height: 100 }],
    ['c', { width: 200, height: 100 }],
    ['d', { width: 200, height: 100 }],
  ]);

  it('arranges selected cards in a tidy horizontal row or vertical column with fixed gaps', () => {
    const cards = [makeCard('a', 100, 120), makeCard('b', 420, 210), makeCard('c', 780, 90)];

    const row = computeCardAlignment(cards, 'tidy_row', uniformDims, { gap: 40 });
    const rowMap = new Map(row.map((p) => [p.cardId, p]));
    expect(rowMap.get('a')!.posX).toBe(100);
    expect(rowMap.get('b')!.posX).toBe(340); // 100 + 200 + 40
    expect(rowMap.get('c')!.posX).toBe(580); // 340 + 200 + 40
    expect(rowMap.get('a')!.posY).toBe(rowMap.get('b')!.posY);
    expect(rowMap.get('b')!.posY).toBe(rowMap.get('c')!.posY);

    const col = computeCardAlignment(cards, 'tidy_column', uniformDims, { gap: 40 });
    const colMap = new Map(col.map((p) => [p.cardId, p]));
    // Sorted by original posY: c (90), a (120), b (210)
    expect(colMap.get('c')!.posY).toBe(90);
    expect(colMap.get('a')!.posY).toBe(230); // 90 + 100 + 40
    expect(colMap.get('b')!.posY).toBe(370); // 230 + 100 + 40
    expect(colMap.get('a')!.posX).toBe(colMap.get('b')!.posX);
    expect(colMap.get('b')!.posX).toBe(colMap.get('c')!.posX);
  });

  it('uses grid pitches in tidy_row and tidy_column when gridMode is enabled', () => {
    const cards = [makeCard('a', 100, 100), makeCard('b', 200, 140), makeCard('c', 500, 220)];
    const row = computeCardAlignment(cards, 'tidy_row', uniformDims, {
      gridMode: true,
      gridColumnGap: 64,
    });
    const rowMap = new Map(row.map((p) => [p.cardId, p]));
    // maxCardWidth defaults to at least 256, so colPitch = 256 + 64 = 320
    expect(rowMap.get('b')!.posX - rowMap.get('a')!.posX).toBe(320);
    expect(rowMap.get('c')!.posX - rowMap.get('b')!.posX).toBe(320);
  });

  it('aligns edges and centers while treating pinned cards as fixed anchors', () => {
    const cards = [makeCard('a', 100, 50), makeCard('b', 300, 220, true), makeCard('c', 520, 400)];

    const left = computeCardAlignment(cards, 'align_left', uniformDims);
    const leftMap = new Map(left.map((p) => [p.cardId, p]));
    expect(leftMap.get('b')).toEqual({ cardId: 'b', posX: 300, posY: 220 });
    expect(leftMap.get('a')!.posX).toBe(300);
    expect(leftMap.get('c')!.posX).toBe(300);

    const top = computeCardAlignment(cards, 'align_top', uniformDims);
    const topMap = new Map(top.map((p) => [p.cardId, p]));
    expect(topMap.get('b')).toEqual({ cardId: 'b', posX: 300, posY: 220 });
    expect(topMap.get('a')!.posY).toBe(220);
    expect(topMap.get('c')!.posY).toBe(220);

    const right = computeCardAlignment(cards, 'align_right', uniformDims);
    const rightMap = new Map(right.map((p) => [p.cardId, p]));
    expect(rightMap.get('a')!.posX).toBe(300);

    const middle = computeCardAlignment(cards, 'align_middle_y', uniformDims);
    const middleMap = new Map(middle.map((p) => [p.cardId, p]));
    expect(middleMap.get('a')!.posY).toBe(220);
  });

  it('distributes cards evenly between endpoints and preserves intermediate pinned anchors', () => {
    const cards = [
      makeCard('a', 0, 100),
      makeCard('b', 220, 100),
      makeCard('c', 250, 100),
      makeCard('d', 900, 100),
    ];

    const distH = computeCardAlignment(cards, 'distribute_horizontal', uniformDims);
    const mapH = new Map(distH.map((p) => [p.cardId, p]));
    expect(mapH.get('a')!.posX).toBe(0);
    expect(mapH.get('d')!.posX).toBe(900);
    // Available space between a.right (200) and d.left (900) is 700. Inner widths = 400. Gap = 100.
    expect(mapH.get('b')!.posX).toBe(300);
    expect(mapH.get('c')!.posX).toBe(600);

    // Intermediate pinned anchor splits distribution into independent spans
    const pinnedMid = [
      makeCard('a', 0, 0),
      makeCard('b', 50, 0),
      makeCard('c', 500, 0, true),
      makeCard('d', 1000, 0),
    ];
    const distPinned = computeCardAlignment(pinnedMid, 'distribute_horizontal', uniformDims);
    const mapP = new Map(distPinned.map((p) => [p.cardId, p]));
    expect(mapP.get('a')!.posX).toBe(0);
    expect(mapP.get('c')!.posX).toBe(500);
    expect(mapP.get('d')!.posX).toBe(1000);
    // Between a.right (200) and c.left (500): available 300, width 200 -> gap 50 -> b at 250
    expect(mapP.get('b')!.posX).toBe(250);
  });

  it('keeps pinned card anchored during tidy_row and tidy_column without overlapping', () => {
    const cards = [
      makeCard('a', 100, 50),
      makeCard('b', 400, 260, true),
      makeCard('c', 750, 420),
    ];

    const row = computeCardAlignment(cards, 'tidy_row', uniformDims, { gap: 40 });
    const rowMap = new Map(row.map((p) => [p.cardId, p]));
    expect(rowMap.get('b')).toEqual({ cardId: 'b', posX: 400, posY: 260 });
    expect(rowMap.get('a')).toEqual({ cardId: 'a', posX: 160, posY: 260 });
    expect(rowMap.get('c')).toEqual({ cardId: 'c', posX: 640, posY: 260 });

    const col = computeCardAlignment(cards, 'tidy_column', uniformDims, { gap: 40 });
    const colMap = new Map(col.map((p) => [p.cardId, p]));
    expect(colMap.get('b')).toEqual({ cardId: 'b', posX: 400, posY: 260 });
    expect(colMap.get('a')).toEqual({ cardId: 'a', posX: 400, posY: 120 });
    expect(colMap.get('c')).toEqual({ cardId: 'c', posX: 400, posY: 400 });
  });
});
