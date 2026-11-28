import { computeTopologicalSteps, groupCardsByTimelineStep } from '../timeline/timelineLayout.js';
import type { BoardGraph, BoardType, Card, CardType, Edge } from '../types/models.js';
import { buildBoardExportFilename } from './filename.js';

export type GraphvizRankDir = 'LR' | 'TB';
export type ExportTheme = 'dark' | 'light';

export interface GraphvizExportOptions {
  /** Graphviz rank direction for hierarchical layouts (default: 'LR'). */
  rankdir?: GraphvizRankDir;
  /** Color theme for background, nodes, and typography (default: 'light'). */
  theme?: ExportTheme;
  /** Group flow-board cards into Graphviz step clusters (default: false). */
  groupByStep?: boolean;
  /**
   * Embed Ariadeck canvas coordinates as pinned `pos="x,y!"` attributes
   * suitable for rendering with `neato -n` (default: false).
   */
  preservePositions?: boolean;
  /** Append cardType / status / tags metadata beneath card titles (default: true). */
  includeMetadata?: boolean;
}

export interface GraphvizExportResult {
  filename: string;
  dot: string;
}

interface ThemePalette {
  graphBg: string;
  nodeFill: string;
  nodeFont: string;
  edgeFont: string;
  clusterFill: string;
  clusterBorder: string;
  clusterFont: string;
  cardBorder: Record<CardType, string>;
}

const THEME_PALETTES: Record<ExportTheme, ThemePalette> = {
  light: {
    graphBg: '#ffffff',
    nodeFill: '#f8fafc',
    nodeFont: '#0f172a',
    edgeFont: '#334155',
    clusterFill: '#f1f5f9',
    clusterBorder: '#cbd5e1',
    clusterFont: '#475569',
    cardBorder: {
      task: '#0284c7',
      idea: '#d97706',
      plot_event: '#7c3aed',
      note: '#059669',
    },
  },
  dark: {
    graphBg: '#020617',
    nodeFill: '#0f172a',
    nodeFont: '#f8fafc',
    edgeFont: '#cbd5e1',
    clusterFill: '#0b1120',
    clusterBorder: '#334155',
    clusterFont: '#94a3b8',
    cardBorder: {
      task: '#38bdf8',
      idea: '#fbbf24',
      plot_event: '#a78bfa',
      note: '#34d399',
    },
  },
};

/**
 * Generates a URL-safe Graphviz DOT export filename: `ariadeck-{board_slug}.dot`.
 */
export function buildGraphvizExportFilename(boardTitle: string): string {
  return buildBoardExportFilename(boardTitle, 'dot');
}

function escapeDotString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, '\\n');
}

function resolveEdgeColor(edge: Edge, theme: ExportTheme): string {
  if (edge.isConflicted) return '#f43f5e';
  if (edge.color) return edge.color;
  if (edge.relationType === 'jump_back') return theme === 'light' ? '#d97706' : '#f59e0b';
  if (edge.relationType === 'relates_to') return theme === 'light' ? '#0d9488' : '#2dd4bf';
  const direction = edge.direction ?? 'directed';
  if (direction === 'bidirectional') return '#e11d48';
  if (direction === 'undirected') return '#64748b';
  return theme === 'light' ? '#4f46e5' : '#818cf8';
}

function resolveDotEdgeStyle(edge: Edge): 'solid' | 'dashed' | 'dotted' {
  if (edge.styleVariant === 'dotted') return 'dotted';
  if (
    edge.styleVariant === 'dashed' ||
    edge.relationType === 'jump_back' ||
    edge.relationType === 'relates_to'
  ) {
    return 'dashed';
  }
  return 'solid';
}

function resolveDotEdgeDir(edge: Edge): 'forward' | 'both' | 'none' {
  const direction = edge.direction ?? 'directed';
  if (direction === 'bidirectional') return 'both';
  if (direction === 'undirected') return 'none';
  return 'forward';
}

function formatDotNodeLabel(card: Card, includeMetadata: boolean): string {
  const parts: string[] = [card.title.trim() || 'Untitled'];
  if (includeMetadata) {
    parts.push(`[${card.cardType} | ${card.status}]`);
    if (card.tags.length > 0) {
      parts.push(card.tags.map((t) => `#${t}`).join(' '));
    }
  }
  return parts.map(escapeDotString).join('\\n');
}

function formatDotEdgeLabel(edge: Edge): string | null {
  const rawLabel = edge.label?.trim();
  if (edge.relationType === 'jump_back') {
    return rawLabel ? `↩ ${rawLabel}` : '↩ jump_back';
  }
  if (rawLabel) {
    return rawLabel;
  }
  if (edge.relationType === 'custom') {
    return null;
  }
  return edge.relationType;
}

function sortCardsForDot(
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
    const byId = new Map(cards.map((c) => [c.id, c]));
    const ordered: Card[] = [];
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
 * Renders a BoardGraph into a Graphviz DOT (`digraph`) document compatible with
 * `dot`, `neato`, `fdp`, and other Graphviz engines.
 */
export function renderBoardGraphToDot(
  graph: BoardGraph,
  options: GraphvizExportOptions = {}
): GraphvizExportResult {
  const boardType: BoardType = graph.board.boardType ?? 'flow';
  const rankdir: GraphvizRankDir = options.rankdir ?? 'LR';
  const theme: ExportTheme = options.theme ?? 'light';
  const preservePositions = Boolean(options.preservePositions);
  const groupByStep = Boolean(options.groupByStep && boardType === 'flow' && !preservePositions);
  const includeMetadata = options.includeMetadata ?? true;
  const palette = THEME_PALETTES[theme];

  const activeCards = graph.cards.filter((c) => c.deletedAt === null);
  const activeCardIds = new Set(activeCards.map((c) => c.id));
  const activeEdges = graph.edges.filter(
    (e) =>
      e.deletedAt === null &&
      activeCardIds.has(e.sourceCardId) &&
      activeCardIds.has(e.targetCardId)
  );

  const { sortedCards, stepMap } = sortCardsForDot(activeCards, activeEdges, boardType);

  const nodeIdByCardId = new Map<string, string>();
  sortedCards.forEach((card, index) => {
    nodeIdByCardId.set(card.id, `c${index + 1}`);
  });

  const renderHint = preservePositions
    ? 'neato -n -Tsvg'
    : boardType === 'flat'
      ? 'fdp -Tsvg'
      : 'dot -Tsvg';

  const lines: string[] = [
    `// Ariadeck board: ${graph.board.title.replace(/\r?\n/g, ' ')} (${boardType})`,
    `// Render with: ${renderHint} ${buildGraphvizExportFilename(graph.board.title)} -o board.svg`,
    `digraph "${escapeDotString(graph.board.title)}" {`,
    '  graph [',
    `    bgcolor="${palette.graphBg}",`,
    '    fontname="Helvetica,Arial,sans-serif",',
    '    fontsize=14,',
    `    fontcolor="${palette.nodeFont}",`,
    `    label="${escapeDotString(graph.board.title)}",`,
    '    labelloc="t",',
    '    splines=true,',
    '    pad="0.4",',
    '    nodesep="0.5",',
    '    ranksep="0.8"',
  ];

  if (preservePositions) {
    lines[lines.length - 1] += ',';
    lines.push('    layout=neato,', '    overlap=false');
  } else {
    lines[lines.length - 1] += ',';
    lines.push(`    rankdir=${rankdir}`);
  }
  lines.push('  ];');

  lines.push(
    '  node [',
    '    shape=box,',
    '    style="rounded,filled",',
    '    fontname="Helvetica,Arial,sans-serif",',
    '    fontsize=11,',
    '    margin="0.22,0.14",',
    '    penwidth=1.8,',
    `    fillcolor="${palette.nodeFill}",`,
    `    fontcolor="${palette.nodeFont}"`,
    '  ];',
    '  edge [',
    '    fontname="Helvetica,Arial,sans-serif",',
    '    fontsize=9,',
    '    penwidth=1.6,',
    `    fontcolor="${palette.edgeFont}"`,
    '  ];'
  );

  const formatNodeDecl = (card: Card, indent: string): string => {
    const nodeId = nodeIdByCardId.get(card.id)!;
    const attrs: string[] = [
      `label="${formatDotNodeLabel(card, includeMetadata)}"`,
      `color="${palette.cardBorder[card.cardType]}"`,
    ];
    if (preservePositions) {
      const xInches = (card.posX / 72).toFixed(2);
      const yInches = (-card.posY / 72).toFixed(2);
      attrs.push(`pos="${xInches},${yInches}!"`);
    }
    return `${indent}${nodeId} [${attrs.join(', ')}];`;
  };

  if (sortedCards.length > 0) {
    lines.push('');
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
        lines.push(
          `  subgraph cluster_step_${step + 1} {`,
          `    label="Step ${step + 1}";`,
          '    style="rounded,filled";',
          `    fillcolor="${palette.clusterFill}";`,
          `    color="${palette.clusterBorder}";`,
          `    fontcolor="${palette.clusterFont}";`
        );
        for (const card of groupCards) {
          lines.push(formatNodeDecl(card, '    '));
        }
        lines.push('  }');
      }
    } else {
      for (const card of sortedCards) {
        lines.push(formatNodeDecl(card, '  '));
      }
    }
  }

  if (activeEdges.length > 0) {
    lines.push('');
    for (const edge of activeEdges) {
      const src = nodeIdByCardId.get(edge.sourceCardId)!;
      const tgt = nodeIdByCardId.get(edge.targetCardId)!;
      const attrs: string[] = [];

      const label = formatDotEdgeLabel(edge);
      if (label) {
        attrs.push(`label="${escapeDotString(label)}"`);
      }

      const dir = resolveDotEdgeDir(edge);
      if (dir !== 'forward') {
        attrs.push(`dir=${dir}`);
      }

      const style = resolveDotEdgeStyle(edge);
      if (style !== 'solid') {
        attrs.push(`style=${style}`);
      }

      attrs.push(`color="${resolveEdgeColor(edge, theme)}"`);

      if (
        boardType === 'flow' &&
        (edge.relationType === 'jump_back' || edge.relationType === 'relates_to')
      ) {
        attrs.push('constraint=false');
      }

      lines.push(`  ${src} -> ${tgt} [${attrs.join(', ')}];`);
    }
  }

  lines.push('}');

  return {
    filename: buildGraphvizExportFilename(graph.board.title),
    dot: `${lines.join('\n')}\n`,
  };
}
