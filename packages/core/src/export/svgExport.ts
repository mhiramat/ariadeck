import {
  buildCubicBezierEdgePath,
  buildJumpBackArcPath,
  getHandleAnchor,
  resolveEdgeHandles,
  type RoutedEdgePath,
} from '../layout/edgeRouting.js';
import { computeTopologicalSteps, groupCardsByTimelineStep } from '../timeline/timelineLayout.js';
import type {
  BoardGraph,
  BoardType,
  Card,
  CardAttachment,
  CardDisplayMode,
  CardStatus,
  CardType,
  Edge,
} from '../types/models.js';
import { buildBoardExportFilename } from './filename.js';
import type { ExportTheme } from './graphvizExport.js';

export type SnapshotViewMode = 'graph' | 'timeline';

export interface SvgExportOptions {
  /** Snapshot layout mode: spatial 'graph' (default) or 'timeline' (flow boards). */
  view?: SnapshotViewMode;
  /** Color theme for canvas and cards (default: 'dark'). */
  theme?: ExportTheme;
  /** Outer margin in pixels around board content (default: 48). */
  padding?: number;
  /** Render the board title and summary header strip (default: true). */
  includeHeader?: boolean;
  /** Include card body text excerpts on standard/image_cover cards (default: true). */
  includeContent?: boolean;
  /** Include card tag pills (default: true). */
  includeTags?: boolean;
  /** Include edge relation/custom label pills (default: true). */
  includeEdgeLabels?: boolean;
  /** Include subtle dot-grid background pattern (default: true). */
  includeBackgroundGrid?: boolean;
  /**
   * Optional map of `attachmentId -> data:image/...;base64,...` URIs used to
   * embed cover images directly inside `image_cover` and `image_only` cards.
   */
  imageDataUris?: Record<string, string>;
}

export interface SvgExportResult {
  filename: string;
  svg: string;
  width: number;
  height: number;
}

interface SvgThemePalette {
  bg: string;
  gridDot: string;
  headerBg: string;
  headerBorder: string;
  cardBg: string;
  cardShadow: string;
  titleText: string;
  bodyText: string;
  mutedText: string;
  tagBg: string;
  tagText: string;
  tagBorder: string;
  edgeLabelBg: string;
  edgeLabelBorder: string;
  edgeLabelText: string;
  columnBg: string;
  columnBorder: string;
  columnHeaderBg: string;
  imagePlaceholderBg: string;
  cardType: Record<CardType, { label: string; border: string; badgeBg: string; badgeText: string }>;
  statusDot: Record<CardStatus, string>;
}

const SVG_PALETTES: Record<ExportTheme, SvgThemePalette> = {
  dark: {
    bg: '#020617',
    gridDot: '#1e293b',
    headerBg: '#0f172a',
    headerBorder: '#1e293b',
    cardBg: '#0f172a',
    cardShadow: 'rgba(2, 6, 23, 0.55)',
    titleText: '#f8fafc',
    bodyText: '#cbd5e1',
    mutedText: '#94a3b8',
    tagBg: '#1e293b',
    tagText: '#cbd5e1',
    tagBorder: '#334155',
    edgeLabelBg: '#0f172a',
    edgeLabelBorder: '#334155',
    edgeLabelText: '#e2e8f0',
    columnBg: '#0b1120',
    columnBorder: '#1e293b',
    columnHeaderBg: '#0f172a',
    imagePlaceholderBg: '#1e293b',
    cardType: {
      task: { label: 'Task', border: '#38bdf8', badgeBg: '#0c4a6e', badgeText: '#7dd3fc' },
      idea: { label: 'Idea', border: '#fbbf24', badgeBg: '#78350f', badgeText: '#fcd34d' },
      plot_event: {
        label: 'Plot Event',
        border: '#a78bfa',
        badgeBg: '#4c1d95',
        badgeText: '#ddd6fe',
      },
      note: { label: 'Note', border: '#34d399', badgeBg: '#064e3b', badgeText: '#6ee7b7' },
    },
    statusDot: {
      todo: '#94a3b8',
      in_progress: '#38bdf8',
      done: '#34d399',
      archived: '#475569',
    },
  },
  light: {
    bg: '#ffffff',
    gridDot: '#cbd5e1',
    headerBg: '#f8fafc',
    headerBorder: '#e2e8f0',
    cardBg: '#ffffff',
    cardShadow: 'rgba(15, 23, 42, 0.12)',
    titleText: '#0f172a',
    bodyText: '#334155',
    mutedText: '#64748b',
    tagBg: '#f1f5f9',
    tagText: '#334155',
    tagBorder: '#cbd5e1',
    edgeLabelBg: '#ffffff',
    edgeLabelBorder: '#cbd5e1',
    edgeLabelText: '#1e293b',
    columnBg: '#f8fafc',
    columnBorder: '#e2e8f0',
    columnHeaderBg: '#f1f5f9',
    imagePlaceholderBg: '#e2e8f0',
    cardType: {
      task: { label: 'Task', border: '#0284c7', badgeBg: '#e0f2fe', badgeText: '#0369a1' },
      idea: { label: 'Idea', border: '#d97706', badgeBg: '#fef3c7', badgeText: '#b45309' },
      plot_event: {
        label: 'Plot Event',
        border: '#7c3aed',
        badgeBg: '#ede9fe',
        badgeText: '#6d28d9',
      },
      note: { label: 'Note', border: '#059669', badgeBg: '#d1fae5', badgeText: '#047857' },
    },
    statusDot: {
      todo: '#94a3b8',
      in_progress: '#0284c7',
      done: '#059669',
      archived: '#64748b',
    },
  },
};

const FONT_STACK = "Inter, 'Noto Sans JP', 'Hiragino Sans', 'Segoe UI', Helvetica, Arial, sans-serif";
const CARD_WIDTH = 256;
const CARD_RADIUS = 12;
const HEADER_HEIGHT = 56;
const COVER_HEIGHT = 116;
const IMAGE_ONLY_HEIGHT = 188;

interface MeasuredCardLayout {
  card: Card;
  x: number;
  y: number;
  width: number;
  height: number;
  effectiveMode: CardDisplayMode;
  coverAttachment: CardAttachment | null;
  coverDataUri: string | null;
  titleLines: string[];
  bodyLines: string[];
  visibleTags: string[];
  overflowTagCount: number;
}

/**
 * Generates a URL-safe SVG export filename: `ariadeck-{board_slug}.svg`.
 */
export function buildSvgExportFilename(boardTitle: string): string {
  return buildBoardExportFilename(boardTitle, 'svg');
}

/**
 * Generates a URL-safe PNG export filename: `ariadeck-{board_slug}.png`.
 */
export function buildPngExportFilename(boardTitle: string): string {
  return buildBoardExportFilename(boardTitle, 'png');
}

function escapeXml(value: string): string {
  return value
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isWideCharacter(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  );
}

function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (isWideCharacter(code)) {
      width += fontSize * 1.0;
    } else if (text[i] === ' ') {
      width += fontSize * 0.32;
    } else {
      width += fontSize * 0.58;
    }
  }
  return width;
}

function truncateLine(text: string, maxWidthPx: number, fontSize: number): string {
  if (estimateTextWidth(text, fontSize) <= maxWidthPx) return text;
  const ellipsis = '…';
  const ellipsisWidth = estimateTextWidth(ellipsis, fontSize);
  let out = '';
  let used = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const chWidth = estimateTextWidth(ch, fontSize);
    if (used + chWidth + ellipsisWidth > maxWidthPx) {
      break;
    }
    out += ch;
    used += chWidth;
  }
  return `${out.trimEnd()}${ellipsis}`;
}

function wrapText(text: string, maxWidthPx: number, fontSize: number, maxLines: number): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized || maxLines <= 0) return [];

  const paragraphs = normalized.split('\n').map((p) => p.trim()).filter(Boolean);
  const result: string[] = [];

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const para = paragraphs[pIdx]!;
    let current = '';

    // Tokenize into words/spaces/CJK chars so both English and Japanese wrap cleanly.
    const tokens = para.match(/[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]|[^\s\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]+|\s+/g) ?? [para];

    for (const token of tokens) {
      const candidate = current ? `${current}${token}` : token.trimStart();
      if (estimateTextWidth(candidate, fontSize) <= maxWidthPx) {
        current = candidate;
        continue;
      }

      if (current.trim()) {
        if (result.length === maxLines - 1) {
          result.push(truncateLine(`${current}${token}`, maxWidthPx, fontSize));
          return result;
        }
        result.push(current.trimEnd());
        current = token.trimStart();
      } else {
        // Single token wider than maxWidthPx: split character by character
        let slice = '';
        for (const ch of token.trimStart()) {
          if (estimateTextWidth(slice + ch, fontSize) > maxWidthPx && slice) {
            if (result.length === maxLines - 1) {
              result.push(truncateLine(slice + ch, maxWidthPx, fontSize));
              return result;
            }
            result.push(slice);
            slice = ch;
          } else {
            slice += ch;
          }
        }
        current = slice;
      }
    }

    if (current.trim()) {
      const hasMore = pIdx < paragraphs.length - 1;
      if (result.length === maxLines - 1 && hasMore) {
        result.push(truncateLine(`${current} …`, maxWidthPx, fontSize));
        return result;
      }
      result.push(truncateLine(current.trimEnd(), maxWidthPx, fontSize));
      if (result.length >= maxLines) {
        return result;
      }
    }
  }

  return result;
}

function stripMarkdownPreview(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, '[code]')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[-*+]\s+/gm, '• ')
    .replace(/^>\s+/gm, '')
    .replace(/(\*\*|__|\*|_|`)/g, '')
    .trim();
}

function resolveSvgEdgeColor(edge: Edge, theme: ExportTheme): string {
  if (edge.isConflicted) return '#f43f5e';
  if (edge.color) return edge.color;
  if (edge.relationType === 'jump_back') return theme === 'light' ? '#d97706' : '#f59e0b';
  if (edge.relationType === 'relates_to') return theme === 'light' ? '#0d9488' : '#2dd4bf';
  const direction = edge.direction ?? 'directed';
  if (direction === 'bidirectional') return '#f43f5e';
  if (direction === 'undirected') return '#94a3b8';
  return theme === 'light' ? '#4f46e5' : '#818cf8';
}

function resolveStrokeDasharray(edge: Edge): string | null {
  if (edge.styleVariant === 'dotted') return '2 4';
  if (
    edge.styleVariant === 'dashed' ||
    edge.relationType === 'jump_back' ||
    edge.relationType === 'relates_to'
  ) {
    return '6 4';
  }
  return null;
}

function formatSvgEdgeLabel(edge: Edge): string {
  const direction = edge.direction ?? 'directed';
  const dirPrefix =
    direction === 'bidirectional' ? '↔ ' : direction === 'undirected' ? '— ' : '';
  const rawLabel = edge.label?.trim();
  if (edge.relationType === 'jump_back') {
    return rawLabel ? `↩ ${rawLabel}` : '↩ jump_back';
  }
  if (rawLabel) {
    return `${dirPrefix}${rawLabel}`;
  }
  return `${dirPrefix}${edge.relationType}`;
}

function findCoverAttachment(
  cardId: string,
  imagesByCard: Map<string, CardAttachment[]>
): CardAttachment | null {
  const images = imagesByCard.get(cardId);
  if (!images || images.length === 0) return null;
  return images.find((att) => att.isCover) ?? images[0] ?? null;
}

function measureCardLayout(
  card: Card,
  x: number,
  y: number,
  imagesByCard: Map<string, CardAttachment[]>,
  options: {
    includeContent: boolean;
    includeTags: boolean;
    imageDataUris: Record<string, string>;
  }
): MeasuredCardLayout {
  const coverAttachment = findCoverAttachment(card.id, imagesByCard);
  const coverDataUri = coverAttachment ? (options.imageDataUris[coverAttachment.id] ?? null) : null;
  const effectiveMode: CardDisplayMode = coverAttachment
    ? (card.displayMode ?? 'standard')
    : 'standard';

  if (effectiveMode === 'image_only' && coverAttachment) {
    const titleLines = [truncateLine(card.title.trim() || 'Untitled', CARD_WIDTH - 40, 13)];
    return {
      card,
      x,
      y,
      width: CARD_WIDTH,
      height: IMAGE_ONLY_HEIGHT,
      effectiveMode,
      coverAttachment,
      coverDataUri,
      titleLines,
      bodyLines: [],
      visibleTags: [],
      overflowTagCount: 0,
    };
  }

  const innerWidth = CARD_WIDTH - 24;
  const titleLines = wrapText(card.title.trim() || 'Untitled', innerWidth, 13.5, 2);
  const previewText = options.includeContent ? stripMarkdownPreview(card.content) : '';
  const maxBodyLines = effectiveMode === 'image_cover' ? 2 : 4;
  const bodyLines = previewText ? wrapText(previewText, innerWidth, 11.5, maxBodyLines) : [];

  const maxTags = 3;
  const visibleTags = options.includeTags ? card.tags.slice(0, maxTags) : [];
  const overflowTagCount = options.includeTags ? Math.max(0, card.tags.length - maxTags) : 0;

  let height = effectiveMode === 'image_cover' ? COVER_HEIGHT : 0;
  height += 12; // top padding
  height += 22; // header badge + status row
  height += 6;
  height += Math.max(1, titleLines.length) * 18;
  if (bodyLines.length > 0) {
    height += 6 + bodyLines.length * 15;
  }
  if (visibleTags.length > 0) {
    height += 10 + 20;
  }
  height += 12; // bottom padding

  return {
    card,
    x,
    y,
    width: CARD_WIDTH,
    height: Math.max(height, effectiveMode === 'image_cover' ? COVER_HEIGHT + 78 : 88),
    effectiveMode,
    coverAttachment,
    coverDataUri,
    titleLines,
    bodyLines,
    visibleTags,
    overflowTagCount,
  };
}

function renderCardSvg(
  layout: MeasuredCardLayout,
  palette: SvgThemePalette,
  clipPrefix: string,
  cardIndex: number
): { defs: string[]; body: string[] } {
  const { card, x, y, width, height, effectiveMode, coverAttachment, coverDataUri } = layout;
  const typeStyle = palette.cardType[card.cardType];
  const statusColor = palette.statusDot[card.status];
  const defs: string[] = [];
  const body: string[] = [];

  body.push(`  <g transform="translate(${x.toFixed(1)}, ${y.toFixed(1)})">`);

  // Card background & border
  body.push(
    `    <rect x="0" y="0" width="${width}" height="${height}" rx="${CARD_RADIUS}" ry="${CARD_RADIUS}" fill="${palette.cardBg}" stroke="${typeStyle.border}" stroke-width="1.5" filter="url(#ariadeck-card-shadow)" />`
  );

  if (effectiveMode === 'image_only' && coverAttachment) {
    const clipId = `${clipPrefix}-img-only-${cardIndex}`;
    defs.push(
      `    <clipPath id="${clipId}"><rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="${CARD_RADIUS - 1}" ry="${CARD_RADIUS - 1}" /></clipPath>`
    );

    if (coverDataUri) {
      body.push(
        `    <image href="${escapeXml(coverDataUri)}" x="1" y="1" width="${width - 2}" height="${height - 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})" />`
      );
    } else {
      body.push(
        `    <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="${CARD_RADIUS - 1}" fill="${palette.imagePlaceholderBg}" />`,
        `    <text x="${width / 2}" y="${height / 2 - 6}" text-anchor="middle" fill="${palette.mutedText}" font-family="${FONT_STACK}" font-size="11">Image</text>`
      );
    }

    // Bottom gradient overlay for legibility
    body.push(
      `    <rect x="1" y="${height - 56}" width="${width - 2}" height="55" fill="url(#ariadeck-img-overlay)" clip-path="url(#${clipId})" />`,
      `    <text x="12" y="${height - 16}" fill="#f8fafc" font-family="${FONT_STACK}" font-size="13" font-weight="600">${escapeXml(layout.titleLines[0] ?? card.title)}</text>`,
      `    <circle cx="${width - 16}" cy="${height - 20}" r="4" fill="${statusColor}" />`
    );

    body.push('  </g>');
    return { defs, body };
  }

  let cursorY = 0;

  if (effectiveMode === 'image_cover' && coverAttachment) {
    const clipId = `${clipPrefix}-img-cover-${cardIndex}`;
    defs.push(
      `    <clipPath id="${clipId}"><path d="M 1 ${CARD_RADIUS} Q 1 1 ${CARD_RADIUS} 1 L ${width - CARD_RADIUS} 1 Q ${width - 1} 1 ${width - 1} ${CARD_RADIUS} L ${width - 1} ${COVER_HEIGHT} L 1 ${COVER_HEIGHT} Z" /></clipPath>`
    );
    if (coverDataUri) {
      body.push(
        `    <image href="${escapeXml(coverDataUri)}" x="1" y="1" width="${width - 2}" height="${COVER_HEIGHT - 1}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})" />`
      );
    } else {
      body.push(
        `    <rect x="1" y="1" width="${width - 2}" height="${COVER_HEIGHT - 1}" fill="${palette.imagePlaceholderBg}" clip-path="url(#${clipId})" />`,
        `    <text x="${width / 2}" y="${COVER_HEIGHT / 2 + 4}" text-anchor="middle" fill="${palette.mutedText}" font-family="${FONT_STACK}" font-size="11">Cover Image</text>`
      );
    }
    body.push(
      `    <line x1="1" y1="${COVER_HEIGHT}" x2="${width - 1}" y2="${COVER_HEIGHT}" stroke="${typeStyle.border}" stroke-opacity="0.35" stroke-width="1" />`
    );
    cursorY = COVER_HEIGHT;
  }

  cursorY += 12;

  // Type badge + status dot row
  const badgeLabel = typeStyle.label;
  const badgeWidth = Math.max(44, Math.ceil(estimateTextWidth(badgeLabel, 10) + 14));
  body.push(
    `    <rect x="12" y="${cursorY}" width="${badgeWidth}" height="18" rx="5" fill="${typeStyle.badgeBg}" stroke="${typeStyle.border}" stroke-opacity="0.45" stroke-width="0.8" />`,
    `    <text x="${12 + badgeWidth / 2}" y="${cursorY + 12.5}" text-anchor="middle" fill="${typeStyle.badgeText}" font-family="${FONT_STACK}" font-size="10" font-weight="600">${escapeXml(badgeLabel)}</text>`,
    `    <circle cx="${width - 16}" cy="${cursorY + 9}" r="4" fill="${statusColor}" />`
  );

  if (card.timelineOrder !== null) {
    const stepText = `Step ${card.timelineOrder + 1}`;
    const stepWidth = Math.ceil(estimateTextWidth(stepText, 9.5) + 12);
    const stepX = width - 28 - stepWidth;
    body.push(
      `    <rect x="${stepX}" y="${cursorY + 1}" width="${stepWidth}" height="16" rx="4" fill="${palette.tagBg}" stroke="${palette.tagBorder}" stroke-width="0.7" />`,
      `    <text x="${stepX + stepWidth / 2}" y="${cursorY + 12}" text-anchor="middle" fill="${palette.mutedText}" font-family="${FONT_STACK}" font-size="9.5" font-weight="500">${escapeXml(stepText)}</text>`
    );
  }

  cursorY += 26;

  // Card Title
  for (const line of layout.titleLines) {
    body.push(
      `    <text x="12" y="${cursorY + 12}" fill="${palette.titleText}" font-family="${FONT_STACK}" font-size="13.5" font-weight="600">${escapeXml(line)}</text>`
    );
    cursorY += 18;
  }

  // Card Body excerpt
  if (layout.bodyLines.length > 0) {
    cursorY += 4;
    for (const line of layout.bodyLines) {
      body.push(
        `    <text x="12" y="${cursorY + 11}" fill="${palette.bodyText}" font-family="${FONT_STACK}" font-size="11.5">${escapeXml(line)}</text>`
      );
      cursorY += 15;
    }
  }

  // Tags row
  if (layout.visibleTags.length > 0) {
    cursorY += 8;
    let tagX = 12;
    const maxTagRight = width - 12;
    for (const tag of layout.visibleTags) {
      const label = truncateLine(`#${tag}`, 92, 10);
      const pillW = Math.ceil(estimateTextWidth(label, 10) + 12);
      if (tagX + pillW > maxTagRight) break;
      body.push(
        `    <rect x="${tagX}" y="${cursorY}" width="${pillW}" height="18" rx="5" fill="${palette.tagBg}" stroke="${palette.tagBorder}" stroke-width="0.7" />`,
        `    <text x="${tagX + pillW / 2}" y="${cursorY + 12.5}" text-anchor="middle" fill="${palette.tagText}" font-family="${FONT_STACK}" font-size="10">${escapeXml(label)}</text>`
      );
      tagX += pillW + 6;
    }
    if (layout.overflowTagCount > 0 && tagX + 28 <= maxTagRight) {
      const moreLabel = `+${layout.overflowTagCount}`;
      const moreW = Math.ceil(estimateTextWidth(moreLabel, 10) + 10);
      body.push(
        `    <rect x="${tagX}" y="${cursorY}" width="${moreW}" height="18" rx="5" fill="${palette.tagBg}" stroke="${palette.tagBorder}" stroke-width="0.7" />`,
        `    <text x="${tagX + moreW / 2}" y="${cursorY + 12.5}" text-anchor="middle" fill="${palette.mutedText}" font-family="${FONT_STACK}" font-size="10">${escapeXml(moreLabel)}</text>`
      );
    }
  }

  body.push('  </g>');
  return { defs, body };
}

/**
 * Renders a BoardGraph into a standalone, self-contained SVG snapshot
 * (zero DOM dependencies, no `<foreignObject>`, compatible with browsers,
 * Inkscape, Figma, GitHub, and server-side `sharp` PNG rasterization).
 */
export function renderBoardGraphToSvg(
  graph: BoardGraph,
  options: SvgExportOptions = {}
): SvgExportResult {
  const boardType: BoardType = graph.board.boardType ?? 'flow';
  const requestedView: SnapshotViewMode = options.view ?? 'graph';
  const view: SnapshotViewMode =
    requestedView === 'timeline' && boardType === 'flow' ? 'timeline' : 'graph';
  const theme: ExportTheme = options.theme ?? 'dark';
  const padding = Math.max(16, Math.min(160, options.padding ?? 48));
  const includeHeader = options.includeHeader ?? true;
  const includeContent = options.includeContent ?? true;
  const includeTags = options.includeTags ?? true;
  const includeEdgeLabels = options.includeEdgeLabels ?? true;
  const includeBackgroundGrid = options.includeBackgroundGrid ?? true;
  const imageDataUris = options.imageDataUris ?? {};
  const palette = SVG_PALETTES[theme];

  const activeCards = graph.cards.filter((c) => c.deletedAt === null);
  const activeCardIds = new Set(activeCards.map((c) => c.id));
  const activeEdges = graph.edges.filter(
    (e) =>
      e.deletedAt === null &&
      activeCardIds.has(e.sourceCardId) &&
      activeCardIds.has(e.targetCardId)
  );

  // Index active image attachments per card
  const imagesByCard = new Map<string, CardAttachment[]>();
  for (const att of graph.attachments) {
    if (att.deletedAt !== null || att.kind !== 'image') continue;
    const list = imagesByCard.get(att.cardId);
    if (list) list.push(att);
    else imagesByCard.set(att.cardId, [att]);
  }
  for (const list of imagesByCard.values()) {
    list.sort(
      (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.createdAt.localeCompare(b.createdAt)
    );
  }

  const headerOffset = includeHeader ? HEADER_HEIGHT : 0;

  // Empty board fallback
  if (activeCards.length === 0) {
    const width = 600;
    const height = 240 + headerOffset;
    const svg = buildSvgDocument({
      width,
      height,
      palette,
      boardTitle: graph.board.title,
      boardType,
      view,
      cardCount: 0,
      edgeCount: 0,
      includeHeader,
      includeBackgroundGrid,
      extraDefs: [],
      contentLayers: [
        `  <g transform="translate(0, ${headerOffset})">`,
        `    <rect x="140" y="76" width="320" height="88" rx="12" fill="${palette.cardBg}" stroke="${palette.columnBorder}" stroke-width="1.5" stroke-dasharray="6 4" />`,
        `    <text x="300" y="116" text-anchor="middle" fill="${palette.titleText}" font-family="${FONT_STACK}" font-size="14" font-weight="600">Empty board</text>`,
        `    <text x="300" y="138" text-anchor="middle" fill="${palette.mutedText}" font-family="${FONT_STACK}" font-size="11.5">Add cards to capture a board snapshot</text>`,
        '  </g>',
      ],
    });
    return {
      filename: buildSvgExportFilename(graph.board.title),
      svg,
      width,
      height,
    };
  }

  const cardLayouts: MeasuredCardLayout[] = [];
  const layoutByCardId = new Map<string, MeasuredCardLayout>();
  const columnBoxes: Array<{ label: string; x: number; y: number; width: number; height: number; count: number }> = [];

  if (view === 'timeline') {
    const needsFallback = activeCards.some((c) => c.timelineOrder === null);
    const computed = needsFallback ? computeTopologicalSteps(activeCards, activeEdges) : null;
    const normalized = activeCards.map((card) => ({
      ...card,
      timelineOrder: card.timelineOrder ?? computed?.get(card.id) ?? 0,
    }));
    const groups = groupCardsByTimelineStep(normalized);
    const originalById = new Map(activeCards.map((c) => [c.id, c]));

    const colWidth = CARD_WIDTH + 32;
    const colGap = 24;
    const colHeaderH = 40;
    const cardGap = 14;

    groups.forEach((group, colIdx) => {
      const colX = colIdx * (colWidth + colGap);
      let cursorY = colHeaderH + 14;
      for (const normalizedCard of group.cards) {
        const orig = originalById.get(normalizedCard.id) ?? normalizedCard;
        const measured = measureCardLayout(orig, colX + 16, cursorY, imagesByCard, {
          includeContent,
          includeTags,
          imageDataUris,
        });
        cardLayouts.push(measured);
        layoutByCardId.set(orig.id, measured);
        cursorY += measured.height + cardGap;
      }
      const colHeight = Math.max(140, cursorY + 4);
      columnBoxes.push({
        label: `Step ${group.step + 1}`,
        x: colX,
        y: 0,
        width: colWidth,
        height: colHeight,
        count: group.cards.length,
      });
    });

    // Equalize column heights for clean visual rhythm
    const maxColHeight = columnBoxes.reduce((max, col) => Math.max(max, col.height), 140);
    for (const col of columnBoxes) {
      col.height = maxColHeight;
    }
  } else {
    for (const card of activeCards) {
      const measured = measureCardLayout(card, card.posX, card.posY, imagesByCard, {
        includeContent,
        includeTags,
        imageDataUris,
      });
      cardLayouts.push(measured);
      layoutByCardId.set(card.id, measured);
    }
  }

  // Route edges
  const edgesToRender =
    view === 'timeline'
      ? activeEdges.filter((e) => e.relationType === 'jump_back')
      : activeEdges;

  interface RenderedEdge {
    edge: Edge;
    routed: RoutedEdgePath;
    color: string;
    dasharray: string | null;
    label: string;
    markerEndId: string | null;
    markerStartId: string | null;
  }

  const markerIdByColor = new Map<string, string>();
  const getMarkerId = (color: string): string => {
    const existing = markerIdByColor.get(color);
    if (existing) return existing;
    const id = `ariadeck-arrow-${markerIdByColor.size}`;
    markerIdByColor.set(color, id);
    return id;
  };

  const renderedEdges: RenderedEdge[] = [];
  for (const edge of edgesToRender) {
    const src = layoutByCardId.get(edge.sourceCardId);
    const tgt = layoutByCardId.get(edge.targetCardId);
    if (!src || !tgt) continue;

    let routed: RoutedEdgePath;
    if (edge.relationType === 'jump_back') {
      const srcAnchor =
        view === 'timeline'
          ? { x: src.x + src.width / 2, y: (columnBoxes[0]?.height ?? src.y + src.height) }
          : getHandleAnchor({ x: src.x, y: src.y }, { width: src.width, height: src.height }, 'bottom');
      const tgtAnchor =
        view === 'timeline'
          ? { x: tgt.x + tgt.width / 2, y: (columnBoxes[0]?.height ?? tgt.y + tgt.height) }
          : getHandleAnchor({ x: tgt.x, y: tgt.y }, { width: tgt.width, height: tgt.height }, 'bottom');
      routed = buildJumpBackArcPath(srcAnchor.x, srcAnchor.y, tgtAnchor.x, tgtAnchor.y);
    } else {
      const { sourceHandle, targetHandle } = resolveEdgeHandles(
        edge.relationType,
        { x: src.x, y: src.y },
        { x: tgt.x, y: tgt.y },
        boardType
      );
      const srcAnchor = getHandleAnchor(
        { x: src.x, y: src.y },
        { width: src.width, height: src.height },
        sourceHandle
      );
      const tgtAnchor = getHandleAnchor(
        { x: tgt.x, y: tgt.y },
        { width: tgt.width, height: tgt.height },
        targetHandle
      );
      routed = buildCubicBezierEdgePath(
        srcAnchor.x,
        srcAnchor.y,
        sourceHandle,
        tgtAnchor.x,
        tgtAnchor.y,
        targetHandle
      );
    }

    const color = resolveSvgEdgeColor(edge, theme);
    const direction = edge.direction ?? 'directed';
    const markerId = getMarkerId(color);

    renderedEdges.push({
      edge,
      routed,
      color,
      dasharray: resolveStrokeDasharray(edge),
      label: formatSvgEdgeLabel(edge),
      markerStartId: direction === 'bidirectional' ? markerId : null,
      markerEndId: direction !== 'undirected' ? markerId : null,
    });
  }

  // Compute global bounding box across columns, cards, and routed edges
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const col of columnBoxes) {
    minX = Math.min(minX, col.x);
    minY = Math.min(minY, col.y);
    maxX = Math.max(maxX, col.x + col.width);
    maxY = Math.max(maxY, col.y + col.height);
  }
  for (const layout of cardLayouts) {
    minX = Math.min(minX, layout.x);
    minY = Math.min(minY, layout.y);
    maxX = Math.max(maxX, layout.x + layout.width);
    maxY = Math.max(maxY, layout.y + layout.height);
  }
  for (const item of renderedEdges) {
    minX = Math.min(minX, item.routed.minX - 48);
    minY = Math.min(minY, item.routed.minY - 24);
    maxX = Math.max(maxX, item.routed.maxX + 48);
    maxY = Math.max(maxY, item.routed.maxY + 24);
  }

  const contentWidth = Math.max(320, Math.ceil(maxX - minX));
  const contentHeight = Math.max(200, Math.ceil(maxY - minY));
  const width = Math.max(480, contentWidth + padding * 2);
  const height = contentHeight + padding * 2 + headerOffset;

  const translateX = padding - minX;
  const translateY = headerOffset + padding - minY;

  const extraDefs: string[] = [];
  for (const [color, id] of markerIdByColor) {
    extraDefs.push(
      `    <marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`,
      `      <path d="M 0 1 L 10 5 L 0 9 z" fill="${escapeXml(color)}" />`,
      '    </marker>'
    );
  }

  const contentLayers: string[] = [];
  contentLayers.push(
    `  <g transform="translate(${translateX.toFixed(1)}, ${translateY.toFixed(1)})">`
  );

  // Layer 1: Timeline step columns (if timeline view)
  if (columnBoxes.length > 0) {
    contentLayers.push('  <!-- Timeline Columns -->');
    for (const col of columnBoxes) {
      contentLayers.push(
        `    <rect x="${col.x}" y="${col.y}" width="${col.width}" height="${col.height}" rx="14" fill="${palette.columnBg}" stroke="${palette.columnBorder}" stroke-width="1.2" />`,
        `    <rect x="${col.x}" y="${col.y}" width="${col.width}" height="38" rx="14" fill="${palette.columnHeaderBg}" />`,
        `    <line x1="${col.x}" y1="${col.y + 38}" x2="${col.x + col.width}" y2="${col.y + 38}" stroke="${palette.columnBorder}" stroke-width="1" />`,
        `    <text x="${col.x + 14}" y="${col.y + 24}" fill="${palette.titleText}" font-family="${FONT_STACK}" font-size="12" font-weight="700">${escapeXml(col.label)}</text>`,
        `    <text x="${col.x + col.width - 14}" y="${col.y + 24}" text-anchor="end" fill="${palette.mutedText}" font-family="${FONT_STACK}" font-size="11">${col.count} card${col.count === 1 ? '' : 's'}</text>`
      );
    }
  }

  // Layer 2: Edge curves
  if (renderedEdges.length > 0) {
    contentLayers.push('  <!-- Edges -->');
    for (const item of renderedEdges) {
      const strokeWidth = item.edge.isConflicted ? 2.5 : 2;
      const attrs = [
        `d="${item.routed.path}"`,
        'fill="none"',
        `stroke="${escapeXml(item.color)}"`,
        `stroke-width="${strokeWidth}"`,
        'stroke-linecap="round"',
      ];
      if (item.dasharray) {
        attrs.push(`stroke-dasharray="${item.dasharray}"`);
      }
      if (item.markerStartId) {
        attrs.push(`marker-start="url(#${item.markerStartId})"`);
      }
      if (item.markerEndId) {
        attrs.push(`marker-end="url(#${item.markerEndId})"`);
      }
      contentLayers.push(`    <path ${attrs.join(' ')} />`);
    }
  }

  // Layer 3: Cards
  contentLayers.push('  <!-- Cards -->');
  cardLayouts.forEach((layout, index) => {
    const rendered = renderCardSvg(layout, palette, 'ariadeck', index);
    extraDefs.push(...rendered.defs);
    contentLayers.push(...rendered.body);
  });

  // Layer 4: Edge label pills (rendered above curves for readability; wrap at 80% card width)
  if (includeEdgeLabels && renderedEdges.length > 0) {
    contentLayers.push('  <!-- Edge Labels -->');
    const maxPillW = Math.round(CARD_WIDTH * 0.8);
    const pillPadX = 14;
    const maxTextW = maxPillW - pillPadX;
    const lineHeight = 13;
    for (const item of renderedEdges) {
      const wrapped = wrapText(item.label, maxTextW, 10, 4);
      const lines = wrapped.length > 0 ? wrapped : [item.label];
      const maxLineW = Math.max(...lines.map((line) => estimateTextWidth(line, 10)));
      const pillW = Math.min(maxPillW, Math.max(36, Math.ceil(maxLineW + pillPadX)));
      const pillH = Math.max(20, lines.length * lineHeight + 7);
      const px = item.routed.labelX - pillW / 2;
      const py = item.routed.labelY - pillH / 2;
      const firstLineY = item.routed.labelY - ((lines.length - 1) * lineHeight) / 2 + 3.5;

      contentLayers.push(
        `    <rect x="${px.toFixed(1)}" y="${py.toFixed(1)}" width="${pillW}" height="${pillH}" rx="10" fill="${palette.edgeLabelBg}" stroke="${escapeXml(item.color)}" stroke-opacity="0.7" stroke-width="1" />`
      );
      if (lines.length === 1) {
        contentLayers.push(
          `    <text x="${item.routed.labelX.toFixed(1)}" y="${firstLineY.toFixed(1)}" text-anchor="middle" fill="${palette.edgeLabelText}" font-family="${FONT_STACK}" font-size="10" font-weight="500">${escapeXml(lines[0]!)}</text>`
        );
      } else {
        const tspans = lines
          .map((line, idx) =>
            idx === 0
              ? `<tspan x="${item.routed.labelX.toFixed(1)}" y="${firstLineY.toFixed(1)}">${escapeXml(line)}</tspan>`
              : `<tspan x="${item.routed.labelX.toFixed(1)}" dy="${lineHeight}">${escapeXml(line)}</tspan>`
          )
          .join('');
        contentLayers.push(
          `    <text text-anchor="middle" fill="${palette.edgeLabelText}" font-family="${FONT_STACK}" font-size="10" font-weight="500">${tspans}</text>`
        );
      }
    }
  }

  contentLayers.push('  </g>');

  const svg = buildSvgDocument({
    width,
    height,
    palette,
    boardTitle: graph.board.title,
    boardType,
    view,
    cardCount: activeCards.length,
    edgeCount: activeEdges.length,
    includeHeader,
    includeBackgroundGrid,
    extraDefs,
    contentLayers,
  });

  return {
    filename: buildSvgExportFilename(graph.board.title),
    svg,
    width,
    height,
  };
}

function buildSvgDocument(params: {
  width: number;
  height: number;
  palette: SvgThemePalette;
  boardTitle: string;
  boardType: BoardType;
  view: SnapshotViewMode;
  cardCount: number;
  edgeCount: number;
  includeHeader: boolean;
  includeBackgroundGrid: boolean;
  extraDefs: string[];
  contentLayers: string[];
}): string {
  const {
    width,
    height,
    palette,
    boardTitle,
    boardType,
    view,
    cardCount,
    edgeCount,
    includeHeader,
    includeBackgroundGrid,
    extraDefs,
    contentLayers,
  } = params;

  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `  <title>${escapeXml(boardTitle)} — Ariadeck Snapshot</title>`,
    '  <defs>',
    `    <pattern id="ariadeck-dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">`,
    `      <circle cx="1.5" cy="1.5" r="1.1" fill="${palette.gridDot}" />`,
    '    </pattern>',
    '    <filter id="ariadeck-card-shadow" x="-8%" y="-8%" width="116%" height="122%">',
    `      <feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="${palette.cardShadow}" />`,
    '    </filter>',
    '    <linearGradient id="ariadeck-img-overlay" x1="0" y1="0" x2="0" y2="1">',
    '      <stop offset="0%" stop-color="#020617" stop-opacity="0" />',
    '      <stop offset="55%" stop-color="#020617" stop-opacity="0.72" />',
    '      <stop offset="100%" stop-color="#020617" stop-opacity="0.94" />',
    '    </linearGradient>',
    ...extraDefs,
    '  </defs>',
    `  <rect width="${width}" height="${height}" fill="${palette.bg}" />`,
  ];

  if (includeBackgroundGrid) {
    lines.push(
      `  <rect y="${includeHeader ? HEADER_HEIGHT : 0}" width="${width}" height="${height - (includeHeader ? HEADER_HEIGHT : 0)}" fill="url(#ariadeck-dot-grid)" />`
    );
  }

  if (includeHeader) {
    const typeBadgeBg = boardType === 'flat' ? '#064e3b' : '#312e81';
    const typeBadgeText = boardType === 'flat' ? '#6ee7b7' : '#a5b4fc';
    const titleLabel = truncateLine(boardTitle, Math.max(160, width - 260), 16);
    const metaLabel = `${cardCount} card${cardCount === 1 ? '' : 's'} · ${edgeCount} edge${edgeCount === 1 ? '' : 's'} · ${view}`;

    lines.push(
      `  <rect x="0" y="0" width="${width}" height="${HEADER_HEIGHT}" fill="${palette.headerBg}" />`,
      `  <line x1="0" y1="${HEADER_HEIGHT}" x2="${width}" y2="${HEADER_HEIGHT}" stroke="${palette.headerBorder}" stroke-width="1" />`,
      `  <rect x="20" y="14" width="28" height="28" rx="7" fill="#4f46e5" />`,
      `  <text x="34" y="33" text-anchor="middle" fill="#ffffff" font-family="${FONT_STACK}" font-size="14" font-weight="700">A</text>`,
      `  <text x="58" y="34" fill="${palette.titleText}" font-family="${FONT_STACK}" font-size="16" font-weight="700">${escapeXml(titleLabel)}</text>`,
      `  <rect x="${width - 70}" y="18" width="50" height="20" rx="5" fill="${typeBadgeBg}" />`,
      `  <text x="${width - 45}" y="31.5" text-anchor="middle" fill="${typeBadgeText}" font-family="${FONT_STACK}" font-size="10" font-weight="700">${boardType.toUpperCase()}</text>`,
      `  <text x="${width - 82}" y="32" text-anchor="end" fill="${palette.mutedText}" font-family="${FONT_STACK}" font-size="11">${escapeXml(metaLabel)}</text>`
    );
  }

  lines.push(...contentLayers);
  lines.push('</svg>');

  return `${lines.join('\n')}\n`;
}
