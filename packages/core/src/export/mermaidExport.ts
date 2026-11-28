import { computeTopologicalSteps, groupCardsByTimelineStep } from '../timeline/timelineLayout.js';
import type { BoardGraph, BoardType, Card, CardType, Edge } from '../types/models.js';
import { buildBoardExportFilename } from './filename.js';

export type MermaidDirection = 'LR' | 'TD';

export interface MermaidExportOptions {
  /** Flowchart orientation: left-to-right (default) or top-down. */
  direction?: MermaidDirection;
  /** Group flow-board cards into Mermaid subgraphs by timeline step (default: false). */
  groupByStep?: boolean;
  /** Emit classDef / linkStyle styling rules matching Ariadeck colors (default: true). */
  includeStyles?: boolean;
  /** Include card status badge text inside node labels (default: false). */
  includeStatus?: boolean;
}

export interface MermaidExportResult {
  filename: string;
  mermaid: string;
}

const CARD_TYPE_CLASS_STYLES: Record<CardType, string> = {
  task: 'fill:#0f172a,stroke:#38bdf8,color:#f8fafc,stroke-width:2px',
  idea: 'fill:#0f172a,stroke:#fbbf24,color:#f8fafc,stroke-width:2px',
  plot_event: 'fill:#0f172a,stroke:#a78bfa,color:#f8fafc,stroke-width:2px',
  note: 'fill:#0f172a,stroke:#34d399,color:#f8fafc,stroke-width:2px',
};

/**
 * Generates a URL-safe Mermaid export filename: `ariadeck-{board_slug}.mmd`.
 */
export function buildMermaidExportFilename(boardTitle: string): string {
  return buildBoardExportFilename(boardTitle, 'mmd');
}

function escapeMermaidText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '#quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r?\n/g, '<br/>');
}

function formatNodeLabel(card: Card, includeStatus: boolean): string {
  const title = escapeMermaidText(card.title.trim() || 'Untitled');
  if (!includeStatus) {
    return title;
  }
  return `${title}<br/>[${escapeMermaidText(card.status)}]`;
}

function resolveEdgeColor(edge: Edge): string {
  if (edge.isConflicted) return '#f43f5e';
  if (edge.color) return edge.color;
  if (edge.relationType === 'jump_back') return '#f59e0b';
  if (edge.relationType === 'relates_to') return '#2dd4bf';
  const direction = edge.direction ?? 'directed';
  if (direction === 'bidirectional') return '#f43f5e';
  if (direction === 'undirected') return '#94a3b8';
  return '#818cf8';
}

function resolveMermaidOperator(edge: Edge): string {
  const direction = edge.direction ?? 'directed';
  const styleVariant =
    edge.styleVariant ?? (edge.relationType === 'jump_back' ? 'dashed' : 'solid');
  const isDashed =
    styleVariant === 'dashed' ||
    styleVariant === 'dotted' ||
    edge.relationType === 'jump_back' ||
    edge.relationType === 'relates_to';

  if (direction === 'bidirectional') {
    return isDashed ? '<-.->' : '<-->';
  }
  if (direction === 'undirected') {
    return isDashed ? '-.-' : '---';
  }
  return isDashed ? '-.->' : '-->';
}

function formatEdgeLabel(edge: Edge): string | null {
  const rawLabel = edge.label?.trim();
  if (edge.relationType === 'jump_back') {
    const text = rawLabel ? `↩ ${rawLabel}` : '↩ jump_back';
    return escapeMermaidText(text);
  }
  if (rawLabel) {
    return escapeMermaidText(rawLabel);
  }
  if (edge.relationType === 'custom') {
    return null;
  }
  return escapeMermaidText(edge.relationType);
}

function sortCardsDeterministically(
  cards: Card[],
  edges: Edge[],
  boardType: BoardType
): { sortedCards: Card[]; stepMap: Map<string, number> } {
  const stepMap = new Map<string, number>();
  if (boardType === 'flow') {
    const needsFallback = cards.some((c) => c.timelineOrder === null);
    const computed = needsFallback ? computeTopologicalSteps(cards, edges) : null;
    for (const card of cards) {
      stepMap.set(card.id, card.timelineOrder ?? computed?.get(card.id) ?? 0);
    }
    const normalized = cards.map((card) => ({
      ...card,
      timelineOrder: stepMap.get(card.id) ?? 0,
    }));
    const groups = groupCardsByTimelineStep(normalized);
    const ordered: Card[] = [];
    const byId = new Map(cards.map((c) => [c.id, c]));
    for (const group of groups) {
      for (const c of group.cards) {
        const orig = byId.get(c.id);
        if (orig) ordered.push(orig);
      }
    }
    return { sortedCards: ordered, stepMap };
  }

  const sortedFlat = [...cards].sort((a, b) => {
    if (a.posY !== b.posY) return a.posY - b.posY;
    if (a.posX !== b.posX) return a.posX - b.posX;
    const titleCmp = a.title.localeCompare(b.title);
    if (titleCmp !== 0) return titleCmp;
    return a.id.localeCompare(b.id);
  });
  return { sortedCards: sortedFlat, stepMap };
}

/**
 * Renders a BoardGraph into a Mermaid `flowchart` diagram supporting both
 * `flow` (DAG + jump_back loops) and `flat` (directed / bidirectional /
 * undirected relationship map) boards.
 */
export function renderBoardGraphToMermaid(
  graph: BoardGraph,
  options: MermaidExportOptions = {}
): MermaidExportResult {
  const direction: MermaidDirection = options.direction ?? 'LR';
  const boardType: BoardType = graph.board.boardType ?? 'flow';
  const groupByStep = Boolean(options.groupByStep && boardType === 'flow');
  const includeStyles = options.includeStyles ?? true;
  const includeStatus = options.includeStatus ?? false;

  const activeCards = graph.cards.filter((c) => c.deletedAt === null);
  const activeCardIds = new Set(activeCards.map((c) => c.id));
  const activeEdges = graph.edges.filter(
    (e) =>
      e.deletedAt === null &&
      activeCardIds.has(e.sourceCardId) &&
      activeCardIds.has(e.targetCardId)
  );

  const { sortedCards, stepMap } = sortCardsDeterministically(
    activeCards,
    activeEdges,
    boardType
  );

  const nodeIdByCardId = new Map<string, string>();
  sortedCards.forEach((card, index) => {
    nodeIdByCardId.set(card.id, `c${index + 1}`);
  });

  const lines: string[] = [
    `%% Ariadeck board: ${graph.board.title.replace(/\r?\n/g, ' ')} (${boardType})`,
    `flowchart ${direction}`,
  ];

  if (sortedCards.length === 0) {
    lines.push('  %% Empty board');
    return {
      filename: buildMermaidExportFilename(graph.board.title),
      mermaid: `${lines.join('\n')}\n`,
    };
  }

  if (groupByStep) {
    const byStep = new Map<number, Card[]>();
    for (const card of sortedCards) {
      const step = stepMap.get(card.id) ?? 0;
      const list = byStep.get(step);
      if (list) list.push(card);
      else byStep.set(step, [card]);
    }
    const sortedSteps = Array.from(byStep.keys()).sort((a, b) => a - b);
    for (const step of sortedSteps) {
      const groupCards = byStep.get(step) ?? [];
      lines.push(`  subgraph step_${step + 1}["Step ${step + 1}"]`);
      for (const card of groupCards) {
        const nodeId = nodeIdByCardId.get(card.id)!;
        lines.push(`    ${nodeId}["${formatNodeLabel(card, includeStatus)}"]`);
      }
      lines.push('  end');
    }
  } else {
    for (const card of sortedCards) {
      const nodeId = nodeIdByCardId.get(card.id)!;
      lines.push(`  ${nodeId}["${formatNodeLabel(card, includeStatus)}"]`);
    }
  }

  if (activeEdges.length > 0) {
    lines.push('');
    for (const edge of activeEdges) {
      const src = nodeIdByCardId.get(edge.sourceCardId)!;
      const tgt = nodeIdByCardId.get(edge.targetCardId)!;
      const op = resolveMermaidOperator(edge);
      const label = formatEdgeLabel(edge);
      if (label) {
        lines.push(`  ${src} ${op}|"${label}"| ${tgt}`);
      } else {
        lines.push(`  ${src} ${op} ${tgt}`);
      }
    }
  }

  if (includeStyles) {
    const cardsByType = new Map<CardType, string[]>();
    for (const card of sortedCards) {
      const nodeId = nodeIdByCardId.get(card.id)!;
      const list = cardsByType.get(card.cardType);
      if (list) list.push(nodeId);
      else cardsByType.set(card.cardType, [nodeId]);
    }

    lines.push('');
    for (const [cardType, nodeIds] of cardsByType) {
      lines.push(`  classDef card_${cardType} ${CARD_TYPE_CLASS_STYLES[cardType]}`);
      lines.push(`  class ${nodeIds.join(',')} card_${cardType}`);
    }

    activeEdges.forEach((edge, idx) => {
      const stroke = resolveEdgeColor(edge);
      const width = edge.isConflicted ? '2.5px' : '2px';
      lines.push(`  linkStyle ${idx} stroke:${stroke},stroke-width:${width}`);
    });
  }

  return {
    filename: buildMermaidExportFilename(graph.board.title),
    mermaid: `${lines.join('\n')}\n`,
  };
}
