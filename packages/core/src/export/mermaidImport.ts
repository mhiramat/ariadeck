import { ValidationError } from '../errors.js';
import { canonicalizeEdgeEndpoints } from '../timeline/timelineLayout.js';
import type {
  BoardGraph,
  BoardType,
  CardStatus,
  CardType,
  EdgeDirection,
  EdgeStyleVariant,
  RelationType,
} from '../types/models.js';

export type MermaidImportDirection = 'LR' | 'RL' | 'TD' | 'TB' | 'BT';
export type MermaidImportBoardTypeOption = 'auto' | BoardType;

export interface MermaidExtractedBlock {
  /** Zero-based index among detected flowchart/graph blocks. */
  index: number;
  /** Header line (e.g. "flowchart LR"). */
  header: string;
  /** Parsed orientation keyword. */
  direction: MermaidImportDirection;
  /** Raw Mermaid source for this block. */
  source: string;
  /** Board title hint extracted from Ariadeck header comment, if present. */
  titleHint: string | null;
  /** Board type hint extracted from Ariadeck header comment, if present. */
  boardTypeHint: BoardType | null;
}

export interface MermaidImportOptions {
  /** Override board title when creating a new board. */
  title?: string;
  /** Optional description when creating a new board. */
  description?: string;
  /** Target project ID when creating a new board (defaults to 'default'). */
  projectId?: string;
  /** Target board type when creating a new board: 'auto' (default), 'flow', or 'flat'. */
  boardType?: MermaidImportBoardTypeOption;
  /** Existing board ID to append imported cards and edges into instead of creating a new board. */
  targetBoardId?: string;
  /** Default cardType for nodes without an explicit Ariadeck card_* class (default: 'idea'). */
  defaultCardType?: CardType;
  /** Zero-based index selecting which flowchart/graph block to parse when Markdown has multiple. */
  blockIndex?: number;
}

export interface ParsedMermaidNode {
  mermaidId: string;
  title: string;
  content: string;
  cardType: CardType;
  status: CardStatus;
  tags: string[];
  timelineOrder: number | null;
  posX: number;
  posY: number;
}

export interface ParsedMermaidEdge {
  sourceMermaidId: string;
  targetMermaidId: string;
  relationType: RelationType;
  direction: EdgeDirection;
  label?: string;
  styleVariant: EdgeStyleVariant;
  color: string | null;
}

export interface MermaidParseResult {
  title: string;
  description: string;
  boardType: BoardType;
  direction: MermaidImportDirection;
  nodes: ParsedMermaidNode[];
  edges: ParsedMermaidEdge[];
  warnings: string[];
  blocks: MermaidExtractedBlock[];
  selectedBlockIndex: number;
}

export interface MermaidImportResult {
  graph: BoardGraph;
  importedCardIds: string[];
  importedEdgeIds: string[];
  warnings: string[];
  boardType: BoardType;
  direction: MermaidImportDirection;
  mode: 'create' | 'append';
}

interface SubgraphFrame {
  id: string;
  title: string;
  stepOrder: number | null;
}

interface RawNodeRecord {
  id: string;
  rawLabel: string | null;
  hasExplicitLabel: boolean;
  classes: Set<string>;
  tags: Set<string>;
  stepOrder: number | null;
}

interface RawEdgeRecord {
  sourceId: string;
  targetId: string;
  direction: EdgeDirection;
  styleVariant: EdgeStyleVariant;
  rawLabel: string | null;
  color: string | null;
}

interface ParsedOperatorMatch {
  direction: EdgeDirection;
  styleVariant: EdgeStyleVariant;
  rawLabel: string | null;
  length: number;
}

const VALID_CARD_TYPES = new Set<CardType>(['task', 'idea', 'plot_event', 'note']);
const VALID_CARD_STATUSES = new Set<CardStatus>(['todo', 'in_progress', 'done', 'archived']);
const VALID_BOARD_TYPES = new Set<BoardType>(['flow', 'flat']);

const CARD_CLASS_MAP: Record<string, CardType> = {
  card_task: 'task',
  card_idea: 'idea',
  card_plot_event: 'plot_event',
  card_note: 'note',
};

const KNOWN_RELATION_TYPES = new Set<RelationType>([
  'blocks',
  'causes',
  'relates_to',
  'jump_back',
]);

const DEFAULT_CARD_WIDTH = 256;
const DEFAULT_CARD_HEIGHT = 128;
const LR_COL_PITCH = DEFAULT_CARD_WIDTH + 96;
const LR_ROW_PITCH = DEFAULT_CARD_HEIGHT + 64;
const TD_COL_PITCH = DEFAULT_CARD_WIDTH + 64;
const TD_ROW_PITCH = DEFAULT_CARD_HEIGHT + 80;
const START_X = 80;
const START_Y = 80;

const HEADER_REGEX = /^\s*(?:flowchart|graph)(?:\s+(LR|RL|TD|TB|BT))?\s*;?\s*$/i;
const ARIADECK_COMMENT_REGEX =
  /^\s*%%\s*Ariadeck\s+board:\s*(.+?)(?:\s*\((flow|flat)\))?\s*$/i;
const STEP_SUBGRAPH_ID_REGEX = /^step_(\d+)$/i;
const STEP_SUBGRAPH_TITLE_REGEX = /^step\s+(\d+)$/i;

const NODE_SHAPES: ReadonlyArray<{ open: string; close: string }> = [
  { open: '(((', close: ')))' },
  { open: '((', close: '))' },
  { open: '([', close: '])' },
  { open: '[[', close: ']]' },
  { open: '[(', close: ')]' },
  { open: '{{', close: '}}' },
  { open: '[/', close: '/]' },
  { open: '[\\', close: '\\]' },
  { open: '[/', close: '\\]' },
  { open: '[\\', close: '/]' },
  { open: '[', close: ']' },
  { open: '(', close: ')' },
  { open: '{', close: '}' },
  { open: '>', close: ']' },
];

const SIMPLE_ARROWS: ReadonlyArray<{
  token: string;
  direction: EdgeDirection;
  styleVariant: EdgeStyleVariant;
}> = [
  { token: '<-..->', direction: 'bidirectional', styleVariant: 'dashed' },
  { token: '<-.->', direction: 'bidirectional', styleVariant: 'dashed' },
  { token: '<--->', direction: 'bidirectional', styleVariant: 'solid' },
  { token: '<-->', direction: 'bidirectional', styleVariant: 'solid' },
  { token: '<==>', direction: 'bidirectional', styleVariant: 'solid' },
  { token: 'o--o', direction: 'undirected', styleVariant: 'solid' },
  { token: 'x--x', direction: 'undirected', styleVariant: 'solid' },
  { token: '-..->', direction: 'directed', styleVariant: 'dashed' },
  { token: '-.->', direction: 'directed', styleVariant: 'dashed' },
  { token: '-.-o', direction: 'directed', styleVariant: 'dashed' },
  { token: '-.-x', direction: 'directed', styleVariant: 'dashed' },
  { token: '---->', direction: 'directed', styleVariant: 'solid' },
  { token: '--->', direction: 'directed', styleVariant: 'solid' },
  { token: '-->', direction: 'directed', styleVariant: 'solid' },
  { token: '===>', direction: 'directed', styleVariant: 'solid' },
  { token: '==>', direction: 'directed', styleVariant: 'solid' },
  { token: '--o', direction: 'directed', styleVariant: 'solid' },
  { token: '--x', direction: 'directed', styleVariant: 'solid' },
  { token: '-..-', direction: 'undirected', styleVariant: 'dashed' },
  { token: '-.-', direction: 'undirected', styleVariant: 'dashed' },
  { token: '----', direction: 'undirected', styleVariant: 'solid' },
  { token: '---', direction: 'undirected', styleVariant: 'solid' },
  { token: '===', direction: 'undirected', styleVariant: 'solid' },
  { token: '~~~', direction: 'undirected', styleVariant: 'dotted' },
];

/**
 * Decodes Mermaid and HTML character entities produced by Mermaid diagrams
 * (including Ariadeck's own Mermaid exporter).
 */
export function unescapeMermaidText(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/#quot;/gi, '"')
    .replace(/&quot;/gi, '"')
    .replace(/#39;|&#39;|&apos;/gi, "'")
    .replace(/#35;/gi, '#')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/\\n/g, '\n');
}

function stripOuterQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function stripInitDirectives(source: string, warnings: string[]): string {
  return source.replace(/%%\{[\s\S]*?\}%%/g, () => {
    warnings.push('Ignored unsupported Mermaid %%{init}%% directive.');
    return '';
  });
}

function stripInlineComment(line: string): string {
  let inQuotes = false;
  for (let i = 0; i < line.length - 1; i++) {
    const ch = line[i]!;
    if (ch === '"' && line[i - 1] !== '\\') {
      inQuotes = !inQuotes;
    } else if (!inQuotes && ch === '%' && line[i + 1] === '%') {
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * Splits a single line by `;` statement separators while preserving semicolons
 * inside quotes, brackets, pipe labels, and HTML/Mermaid entities (e.g. `#quot;`, `&amp;`).
 */
function splitLineStatements(line: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inQuotes = false;
  let inPipe = false;
  let bracketDepth = 0;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;

    if (ch === '"' && line[i - 1] !== '\\') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }

    if (!inQuotes) {
      if (ch === '|') {
        inPipe = !inPipe;
        current += ch;
        continue;
      }
      if (!inPipe) {
        if (ch === '[' || ch === '(' || ch === '{') {
          bracketDepth += 1;
          current += ch;
          continue;
        }
        if ((ch === ']' || ch === ')' || ch === '}') && bracketDepth > 0) {
          bracketDepth -= 1;
          current += ch;
          continue;
        }
      }
    }

    if (ch === ';' && !inQuotes && !inPipe && bracketDepth === 0) {
      // Do not split on HTML/Mermaid character entities like &amp; or #quot;
      if (/(?:&[A-Za-z0-9#]+|#[A-Za-z0-9]+)$/.test(current)) {
        current += ch;
        continue;
      }
      const trimmed = current.trim();
      if (trimmed) {
        statements.push(trimmed);
      }
      current = '';
      continue;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail) {
    statements.push(tail);
  }
  return statements;
}

function inspectCandidateBlock(rawBlock: string): {
  header: string;
  direction: MermaidImportDirection;
  titleHint: string | null;
  boardTypeHint: BoardType | null;
} | null {
  const lines = rawBlock.replace(/\r\n?/g, '\n').split('\n');
  let titleHint: string | null = null;
  let boardTypeHint: BoardType | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const metaMatch = ARIADECK_COMMENT_REGEX.exec(trimmed);
    if (metaMatch) {
      titleHint = metaMatch[1]!.trim() || null;
      const typeCandidate = metaMatch[2]?.toLowerCase() as BoardType | undefined;
      if (typeCandidate && VALID_BOARD_TYPES.has(typeCandidate)) {
        boardTypeHint = typeCandidate;
      }
      continue;
    }

    if (trimmed.startsWith('%%')) {
      continue;
    }

    const headerMatch = HEADER_REGEX.exec(trimmed);
    if (headerMatch) {
      const dir = (headerMatch[1]?.toUpperCase() ?? 'TD') as MermaidImportDirection;
      return {
        header: trimmed.replace(/;\s*$/, ''),
        direction: dir,
        titleHint,
        boardTypeHint,
      };
    }

    return null;
  }

  return null;
}

/**
 * Extracts all Mermaid `flowchart` / `graph` blocks from either raw Mermaid text
 * or a Markdown document containing fenced ` ```mermaid ` code blocks.
 */
export function extractMermaidFlowchartBlocks(
  input: string
): { blocks: MermaidExtractedBlock[]; warnings: string[] } {
  const warnings: string[] = [];
  const normalized = input.replace(/\r\n?/g, '\n');
  const fenceRegex = /^[ \t]*(`{3,}|~{3,})[ \t]*mermaid[ \t]*\n([\s\S]*?)^[ \t]*\1[ \t]*$/gim;

  const rawFencedBlocks: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(normalized)) !== null) {
    rawFencedBlocks.push(match[2]!);
  }

  const candidates = rawFencedBlocks.length > 0 ? rawFencedBlocks : [normalized];
  const blocks: MermaidExtractedBlock[] = [];
  let skippedNonFlowchart = 0;

  for (const candidate of candidates) {
    const inspected = inspectCandidateBlock(candidate);
    if (!inspected) {
      if (rawFencedBlocks.length > 0) {
        skippedNonFlowchart += 1;
      }
      continue;
    }
    blocks.push({
      index: blocks.length,
      header: inspected.header,
      direction: inspected.direction,
      source: candidate,
      titleHint: inspected.titleHint,
      boardTypeHint: inspected.boardTypeHint,
    });
  }

  if (skippedNonFlowchart > 0) {
    warnings.push(
      `Skipped ${skippedNonFlowchart} non-flowchart Mermaid code block${skippedNonFlowchart === 1 ? '' : 's'}.`
    );
  }

  return { blocks, warnings };
}

function parseSubgraphHeader(rest: string): SubgraphFrame {
  const trimmed = rest.trim();
  if (!trimmed) {
    return { id: 'subgraph', title: '', stepOrder: null };
  }

  // Case 1: subgraph id ["Title"] or subgraph id [Title]
  const idWithBracket = /^([A-Za-z0-9_.-]+)\s*\[([\s\S]+)\]\s*$/.exec(trimmed);
  if (idWithBracket) {
    const id = idWithBracket[1]!;
    const title = unescapeMermaidText(stripOuterQuotes(idWithBracket[2]!)).trim();
    const stepMatch = STEP_SUBGRAPH_ID_REGEX.exec(id);
    const stepOrder =
      stepMatch && (!title || STEP_SUBGRAPH_TITLE_REGEX.test(title))
        ? Math.max(0, Number.parseInt(stepMatch[1]!, 10) - 1)
        : null;
    return { id, title, stepOrder };
  }

  // Case 2: subgraph "Title"
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    const title = unescapeMermaidText(trimmed.slice(1, -1)).trim();
    return { id: title || 'subgraph', title, stepOrder: null };
  }

  // Case 3: subgraph id_or_title
  const stepMatch = STEP_SUBGRAPH_ID_REGEX.exec(trimmed);
  const stepOrder = stepMatch
    ? Math.max(0, Number.parseInt(stepMatch[1]!, 10) - 1)
    : null;
  const title = unescapeMermaidText(trimmed).trim();
  return { id: trimmed, title, stepOrder };
}

function findMatchingClose(
  input: string,
  startIndex: number,
  openDelim: string,
  closeDelim: string
): number {
  let inQuotes = false;
  let depth = 1;
  let i = startIndex;

  while (i < input.length) {
    const ch = input[i]!;
    if (ch === '"' && input[i - 1] !== '\\') {
      inQuotes = !inQuotes;
      i += 1;
      continue;
    }

    if (!inQuotes) {
      if (input.startsWith(closeDelim, i)) {
        depth -= 1;
        if (depth === 0) {
          return i;
        }
        i += closeDelim.length;
        continue;
      }
      if (openDelim !== closeDelim && input.startsWith(openDelim, i)) {
        depth += 1;
        i += openDelim.length;
        continue;
      }
    }

    i += 1;
  }

  return -1;
}

function consumeWhitespace(input: string, pos: number): number {
  let i = pos;
  while (i < input.length && /\s/.test(input[i]!)) {
    i += 1;
  }
  return i;
}

/**
 * Parses a single Mermaid node expression starting at `pos`:
 * `nodeId[optional shape label][optional :::className...]`
 */
function parseNodeAt(
  input: string,
  startPos: number
): {
  id: string;
  rawLabel: string | null;
  hasExplicitLabel: boolean;
  classes: string[];
  nextPos: number;
} | null {
  let pos = consumeWhitespace(input, startPos);
  if (pos >= input.length) return null;

  // Match node identifier: alphanumeric/underscore, allowing single hyphens/dots
  // inside identifiers without consuming edge operators like `--`, `-.`, or `==>`.
  const idStart = pos;
  if (!/[A-Za-z0-9_]/.test(input[pos]!)) {
    return null;
  }
  pos += 1;
  while (pos < input.length) {
    const ch = input[pos]!;
    if (/[A-Za-z0-9_]/.test(ch)) {
      pos += 1;
      continue;
    }
    if (ch === '-' || ch === '.') {
      const next = input[pos + 1];
      if (next && /[A-Za-z0-9_]/.test(next)) {
        pos += 1;
        continue;
      }
    }
    break;
  }

  const id = input.slice(idStart, pos);
  if (!id) return null;

  let rawLabel: string | null = null;
  let hasExplicitLabel = false;

  // Optional shape label directly attached to the node id
  for (const shape of NODE_SHAPES) {
    if (input.startsWith(shape.open, pos)) {
      const contentStart = pos + shape.open.length;
      const closeIndex = findMatchingClose(input, contentStart, shape.open, shape.close);
      if (closeIndex !== -1) {
        rawLabel = input.slice(contentStart, closeIndex);
        hasExplicitLabel = true;
        pos = closeIndex + shape.close.length;
        break;
      }
    }
  }

  // Optional inline class annotations (`:::className`)
  const classes: string[] = [];
  while (input.startsWith(':::', pos)) {
    pos += 3;
    const clsStart = pos;
    while (pos < input.length && /[A-Za-z0-9_-]/.test(input[pos]!)) {
      pos += 1;
    }
    const clsName = input.slice(clsStart, pos);
    if (clsName) {
      classes.push(clsName);
    } else {
      break;
    }
  }

  return {
    id,
    rawLabel,
    hasExplicitLabel,
    classes,
    nextPos: pos,
  };
}

/**
 * Parses a Mermaid edge operator starting at `startPos`, supporting both
 * pipe labels (`-->|label|`) and inline labels (`-- label -->`, `-. label .->`).
 */
function parseEdgeOperatorAt(input: string, startPos: number): ParsedOperatorMatch | null {
  const pos = consumeWhitespace(input, startPos);
  if (pos >= input.length) return null;
  const slice = input.slice(pos);

  // 1. Inline-labeled edge operators (must be tested before bare `--` / `-.` tokens)
  const inlinePatterns: ReadonlyArray<{
    regex: RegExp;
    direction: EdgeDirection;
    styleVariant: EdgeStyleVariant;
  }> = [
    { regex: /^<--\s+([^|]+?)\s+-->/, direction: 'bidirectional', styleVariant: 'solid' },
    { regex: /^<-\.\s+([^|]+?)\s+\.->/, direction: 'bidirectional', styleVariant: 'dashed' },
    { regex: /^--\s+([^|]+?)\s+-->/, direction: 'directed', styleVariant: 'solid' },
    { regex: /^--\s+([^|]+?)\s+---/, direction: 'undirected', styleVariant: 'solid' },
    { regex: /^-\.\s+([^|]+?)\s+\.->/, direction: 'directed', styleVariant: 'dashed' },
    { regex: /^-\.\s+([^|]+?)\s+\.-/, direction: 'undirected', styleVariant: 'dashed' },
    { regex: /^==\s+([^|]+?)\s+==>/, direction: 'directed', styleVariant: 'solid' },
    { regex: /^==\s+([^|]+?)\s+===/, direction: 'undirected', styleVariant: 'solid' },
  ];

  for (const pat of inlinePatterns) {
    const m = pat.regex.exec(slice);
    if (m) {
      const labelText = stripOuterQuotes(m[1]!.trim());
      return {
        direction: pat.direction,
        styleVariant: pat.styleVariant,
        rawLabel: labelText || null,
        length: pos - startPos + m[0].length,
      };
    }
  }

  // 2. Standard arrow tokens with optional `|label|` suffix
  for (const arrow of SIMPLE_ARROWS) {
    if (slice.startsWith(arrow.token)) {
      let consumed = arrow.token.length;
      let labelPos = consumed;
      while (labelPos < slice.length && /\s/.test(slice[labelPos]!)) {
        labelPos += 1;
      }

      let rawLabel: string | null = null;
      if (slice[labelPos] === '|') {
        const pipeEnd = findClosingPipe(slice, labelPos + 1);
        if (pipeEnd !== -1) {
          rawLabel = stripOuterQuotes(slice.slice(labelPos + 1, pipeEnd));
          consumed = pipeEnd + 1;
        }
      }

      return {
        direction: arrow.direction,
        styleVariant: arrow.styleVariant,
        rawLabel,
        length: pos - startPos + consumed,
      };
    }
  }

  return null;
}

function findClosingPipe(input: string, startPos: number): number {
  let inQuotes = false;
  for (let i = startPos; i < input.length; i++) {
    const ch = input[i]!;
    if (ch === '"' && input[i - 1] !== '\\') {
      inQuotes = !inQuotes;
    } else if (!inQuotes && ch === '|') {
      return i;
    }
  }
  return -1;
}

function parseNodeGroupAt(
  input: string,
  startPos: number
): {
  nodes: Array<{
    id: string;
    rawLabel: string | null;
    hasExplicitLabel: boolean;
    classes: string[];
  }>;
  nextPos: number;
} | null {
  const first = parseNodeAt(input, startPos);
  if (!first) return null;

  const nodes = [first];
  let pos = first.nextPos;

  while (true) {
    const afterWs = consumeWhitespace(input, pos);
    if (input[afterWs] !== '&') {
      break;
    }
    const nextNode = parseNodeAt(input, afterWs + 1);
    if (!nextNode) {
      return null;
    }
    nodes.push(nextNode);
    pos = nextNode.nextPos;
  }

  return { nodes, nextPos: pos };
}

function upsertRawNode(
  nodeMap: Map<string, RawNodeRecord>,
  nodeOrder: string[],
  parsed: {
    id: string;
    rawLabel: string | null;
    hasExplicitLabel: boolean;
    classes: string[];
  },
  subgraphStack: SubgraphFrame[]
): void {
  let record = nodeMap.get(parsed.id);
  if (!record) {
    record = {
      id: parsed.id,
      rawLabel: parsed.rawLabel,
      hasExplicitLabel: parsed.hasExplicitLabel,
      classes: new Set<string>(),
      tags: new Set<string>(),
      stepOrder: null,
    };
    nodeMap.set(parsed.id, record);
    nodeOrder.push(parsed.id);
  } else if (parsed.hasExplicitLabel && !record.hasExplicitLabel) {
    record.rawLabel = parsed.rawLabel;
    record.hasExplicitLabel = true;
  }

  for (const cls of parsed.classes) {
    record.classes.add(cls);
  }

  for (const frame of subgraphStack) {
    if (frame.stepOrder !== null) {
      record.stepOrder = frame.stepOrder;
    } else if (frame.title) {
      record.tags.add(frame.title);
    }
  }
}

function parseNodeLabelToCardFields(
  mermaidId: string,
  rawLabel: string | null
): { title: string; content: string; status: CardStatus } {
  if (rawLabel === null) {
    return { title: mermaidId, content: '', status: 'todo' };
  }

  const unquoted = stripOuterQuotes(rawLabel);
  const decoded = unescapeMermaidText(unquoted);
  const lines = decoded.split('\n').map((l) => l.trimEnd());

  let status: CardStatus = 'todo';
  if (lines.length >= 2) {
    const lastLine = lines[lines.length - 1]!.trim();
    const statusMatch = /^\[(todo|in_progress|done|archived)\]$/i.exec(lastLine);
    if (statusMatch) {
      const candidate = statusMatch[1]!.toLowerCase() as CardStatus;
      if (VALID_CARD_STATUSES.has(candidate)) {
        status = candidate;
        lines.pop();
      }
    }
  }

  const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0);
  if (firstNonEmptyIdx === -1) {
    return { title: mermaidId, content: '', status };
  }

  const title = lines[firstNonEmptyIdx]!.trim();
  const restLines = lines.slice(firstNonEmptyIdx + 1);
  // Trim leading/trailing blank lines from content while preserving internal formatting
  while (restLines.length > 0 && restLines[0]!.trim() === '') {
    restLines.shift();
  }
  while (restLines.length > 0 && restLines[restLines.length - 1]!.trim() === '') {
    restLines.pop();
  }

  return {
    title,
    content: restLines.join('\n'),
    status,
  };
}

function extractStrokeColor(styleSpec: string): string | null {
  const match = /(?:^|[,\s])stroke\s*:\s*([^,\s;]+)/i.exec(styleSpec);
  return match ? match[1]!.trim() : null;
}

function resolveCardType(classes: Set<string>, defaultCardType: CardType): CardType {
  for (const cls of classes) {
    const mapped = CARD_CLASS_MAP[cls];
    if (mapped) {
      return mapped;
    }
  }
  return defaultCardType;
}

function hasDirectedPathInAdjacency(
  adjacency: Map<string, Set<string>>,
  startId: string,
  goalId: string
): boolean {
  if (startId === goalId) return true;
  const visited = new Set<string>([startId]);
  const stack: string[] = [startId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    const neighbors = adjacency.get(current);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (next === goalId) return true;
      if (!visited.has(next)) {
        visited.add(next);
        stack.push(next);
      }
    }
  }
  return false;
}

function resolveDefaultMermaidEdgeColor(
  relationType: RelationType,
  direction: EdgeDirection
): string {
  if (relationType === 'jump_back') return '#f59e0b';
  if (relationType === 'relates_to') return '#2dd4bf';
  if (direction === 'bidirectional') return '#f43f5e';
  if (direction === 'undirected') return '#94a3b8';
  return '#818cf8';
}

function normalizeEdgesForBoardType(
  rawEdges: RawEdgeRecord[],
  boardType: BoardType,
  warnings: string[]
): ParsedMermaidEdge[] {
  const normalized: ParsedMermaidEdge[] = [];
  const seenTuples = new Set<string>();
  const temporalAdj = new Map<string, Set<string>>();

  const addTemporalAdjacency = (src: string, tgt: string) => {
    let set = temporalAdj.get(src);
    if (!set) {
      set = new Set<string>();
      temporalAdj.set(src, set);
    }
    set.add(tgt);
  };

  for (const raw of rawEdges) {
    let direction: EdgeDirection = raw.direction;
    let styleVariant: EdgeStyleVariant = raw.styleVariant;
    const decodedLabel =
      raw.rawLabel !== null ? unescapeMermaidText(raw.rawLabel).trim() : '';

    let relationType: RelationType;
    let label: string | undefined;

    if (decodedLabel.startsWith('↩')) {
      relationType = 'jump_back';
      const stripped = decodedLabel.slice(1).trim();
      label = stripped && stripped.toLowerCase() !== 'jump_back' ? stripped : undefined;
      styleVariant = 'dashed';
    } else if (KNOWN_RELATION_TYPES.has(decodedLabel as RelationType)) {
      relationType = decodedLabel as RelationType;
      label = undefined;
    } else {
      label = decodedLabel || undefined;
      if (direction !== 'directed') {
        relationType = 'relates_to';
      } else if (styleVariant === 'dashed' || styleVariant === 'dotted') {
        relationType = 'relates_to';
      } else {
        relationType = boardType === 'flow' ? 'blocks' : 'custom';
      }
    }

    if (boardType === 'flow') {
      if (direction !== 'directed') {
        warnings.push(
          `Converted ${direction} edge "${raw.sourceId} -> ${raw.targetId}" to directed for flow board.`
        );
        direction = 'directed';
      }

      if (relationType === 'custom') {
        relationType = 'blocks';
      }

      if (raw.sourceId === raw.targetId && relationType !== 'jump_back') {
        warnings.push(
          `Converted self-loop edge on "${raw.sourceId}" to jump_back for flow board.`
        );
        relationType = 'jump_back';
        styleVariant = 'dashed';
      }

      if (relationType === 'blocks' || relationType === 'causes') {
        if (hasDirectedPathInAdjacency(temporalAdj, raw.targetId, raw.sourceId)) {
          warnings.push(
            `Converted cyclic edge "${raw.sourceId} -> ${raw.targetId}" to jump_back to preserve DAG ordering.`
          );
          relationType = 'jump_back';
          styleVariant = 'dashed';
        } else {
          addTemporalAdjacency(raw.sourceId, raw.targetId);
        }
      }
    } else {
      // flat board rules
      if (relationType === 'jump_back') {
        warnings.push(
          `Converted jump_back edge "${raw.sourceId} -> ${raw.targetId}" to relates_to for flat board.`
        );
        relationType = 'relates_to';
        styleVariant = 'dashed';
      }
      if (
        raw.sourceId === raw.targetId &&
        (relationType === 'blocks' || relationType === 'causes')
      ) {
        warnings.push(
          `Converted self-loop "${raw.sourceId} -> ${raw.targetId}" to relates_to for flat board.`
        );
        relationType = 'relates_to';
      }
    }

    const canonical = canonicalizeEdgeEndpoints(raw.sourceId, raw.targetId, direction);
    const tupleKey = `${canonical.sourceCardId}\0${canonical.targetCardId}\0${relationType}\0${direction}`;
    if (seenTuples.has(tupleKey)) {
      warnings.push(
        `Skipped duplicate ${relationType} (${direction}) edge between "${raw.sourceId}" and "${raw.targetId}".`
      );
      continue;
    }
    seenTuples.add(tupleKey);

    const defaultColor = resolveDefaultMermaidEdgeColor(relationType, direction);
    const normalizedColor =
      raw.color && raw.color.toLowerCase() !== defaultColor.toLowerCase()
        ? raw.color
        : null;

    normalized.push({
      sourceMermaidId: canonical.sourceCardId,
      targetMermaidId: canonical.targetCardId,
      relationType,
      direction,
      ...(label !== undefined ? { label } : {}),
      styleVariant,
      color: normalizedColor,
    });
  }

  return normalized;
}

function computeLayeredPositions(
  nodeOrder: string[],
  nodeMap: Map<string, RawNodeRecord>,
  edges: ParsedMermaidEdge[],
  direction: MermaidImportDirection,
  boardType: BoardType
): Map<string, { posX: number; posY: number }> {
  const positions = new Map<string, { posX: number; posY: number }>();
  if (nodeOrder.length === 0) return positions;

  // Compute DAG layers via Kahn's algorithm on non-jump_back directed/oriented edges
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  const layerById = new Map<string, number>();

  for (const id of nodeOrder) {
    inDegree.set(id, 0);
    adjacency.set(id, []);
    layerById.set(id, 0);
  }

  const dagAdj = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (edge.relationType === 'jump_back') continue;
    if (edge.sourceMermaidId === edge.targetMermaidId) continue;
    if (hasDirectedPathInAdjacency(dagAdj, edge.targetMermaidId, edge.sourceMermaidId)) {
      continue;
    }
    let set = dagAdj.get(edge.sourceMermaidId);
    if (!set) {
      set = new Set<string>();
      dagAdj.set(edge.sourceMermaidId, set);
    }
    if (!set.has(edge.targetMermaidId)) {
      set.add(edge.targetMermaidId);
      adjacency.get(edge.sourceMermaidId)!.push(edge.targetMermaidId);
      inDegree.set(edge.targetMermaidId, (inDegree.get(edge.targetMermaidId) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const id of nodeOrder) {
    if (inDegree.get(id) === 0) {
      queue.push(id);
    }
  }

  for (let head = 0; head < queue.length; head++) {
    const id = queue[head]!;
    const currentLayer = layerById.get(id) ?? 0;
    for (const next of adjacency.get(id) ?? []) {
      const candidate = currentLayer + 1;
      if (candidate > (layerById.get(next) ?? 0)) {
        layerById.set(next, candidate);
      }
      const rem = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, rem);
      if (rem === 0) {
        queue.push(next);
      }
    }
  }

  // Respect explicit step_N subgraph orders on flow boards when present
  if (boardType === 'flow') {
    for (const id of nodeOrder) {
      const rec = nodeMap.get(id)!;
      if (rec.stepOrder !== null) {
        layerById.set(id, rec.stepOrder);
      }
    }
  }

  // If there are no edges and no explicit steps, arrange cleanly in a compact grid
  const hasAnyLayerSpread = Array.from(layerById.values()).some((l) => l > 0);
  if (edges.length === 0 && !hasAnyLayerSpread && nodeOrder.length > 1) {
    const cols = Math.min(4, Math.ceil(Math.sqrt(nodeOrder.length)));
    nodeOrder.forEach((id, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      positions.set(id, {
        posX: START_X + col * TD_COL_PITCH,
        posY: START_Y + row * LR_ROW_PITCH,
      });
    });
    return positions;
  }

  const buckets = new Map<number, string[]>();
  let maxLayer = 0;
  for (const id of nodeOrder) {
    const layer = layerById.get(id) ?? 0;
    if (layer > maxLayer) maxLayer = layer;
    const list = buckets.get(layer);
    if (list) list.push(id);
    else buckets.set(layer, [id]);
  }

  const isHorizontal = direction === 'LR' || direction === 'RL';
  const isReversed = direction === 'RL' || direction === 'BT';

  let maxCrossCount = 1;
  for (const list of buckets.values()) {
    if (list.length > maxCrossCount) {
      maxCrossCount = list.length;
    }
  }

  for (const [layer, ids] of buckets) {
    const effectiveLayer = isReversed ? maxLayer - layer : layer;
    const crossOffset = ((maxCrossCount - ids.length) / 2);

    ids.forEach((id, idx) => {
      const crossIndex = crossOffset + idx;
      if (isHorizontal) {
        positions.set(id, {
          posX: Math.round(START_X + effectiveLayer * LR_COL_PITCH),
          posY: Math.round(START_Y + crossIndex * LR_ROW_PITCH),
        });
      } else {
        positions.set(id, {
          posX: Math.round(START_X + crossIndex * TD_COL_PITCH),
          posY: Math.round(START_Y + effectiveLayer * TD_ROW_PITCH),
        });
      }
    });
  }

  return positions;
}

/**
 * Parses Mermaid `flowchart` / `graph` text (or Markdown containing fenced
 * `mermaid` blocks) into a validated, layout-ready intermediate representation.
 * Safe to call in both Node.js and browser environments for live previews.
 */
export function parseMermaidFlowchart(
  input: string,
  options: Omit<MermaidImportOptions, 'targetBoardId'> & { forcedBoardType?: BoardType } = {}
): MermaidParseResult {
  if (typeof input !== 'string' || !input.trim()) {
    throw new ValidationError('Mermaid input must be a non-empty string.');
  }

  const defaultCardType: CardType = options.defaultCardType ?? 'idea';
  if (!VALID_CARD_TYPES.has(defaultCardType)) {
    throw new ValidationError(`Invalid defaultCardType: "${String(defaultCardType)}".`);
  }

  const requestedBoardType: MermaidImportBoardTypeOption = options.boardType ?? 'auto';
  if (requestedBoardType !== 'auto' && !VALID_BOARD_TYPES.has(requestedBoardType)) {
    throw new ValidationError(`Invalid boardType option: "${String(requestedBoardType)}".`);
  }

  const { blocks, warnings } = extractMermaidFlowchartBlocks(input);
  if (blocks.length === 0) {
    throw new ValidationError(
      'No valid Mermaid flowchart or graph block found. Expected a header such as "flowchart LR" or "graph TD".'
    );
  }

  const selectedBlockIndex = options.blockIndex ?? 0;
  if (
    !Number.isInteger(selectedBlockIndex) ||
    selectedBlockIndex < 0 ||
    selectedBlockIndex >= blocks.length
  ) {
    throw new ValidationError(
      `blockIndex ${selectedBlockIndex} is out of range (found ${blocks.length} flowchart block${blocks.length === 1 ? '' : 's'}).`
    );
  }

  if (blocks.length > 1 && options.blockIndex === undefined) {
    warnings.push(
      `Found ${blocks.length} Mermaid flowchart blocks; importing block #1 (${blocks[0]!.header}).`
    );
  }

  const block = blocks[selectedBlockIndex]!;
  const cleanedSource = stripInitDirectives(block.source, warnings);
  const lines = cleanedSource.replace(/\r\n?/g, '\n').split('\n');

  const nodeMap = new Map<string, RawNodeRecord>();
  const nodeOrder: string[] = [];
  const rawEdges: RawEdgeRecord[] = [];
  const classAssignments: Array<{ nodeIds: string[]; className: string }> = [];
  const linkStyleColors = new Map<number, string>();
  let defaultLinkColor: string | null = null;
  const subgraphStack: SubgraphFrame[] = [];
  let headerSeen = false;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx]!;
    const stripped = stripInlineComment(rawLine).trim();
    if (!stripped) continue;

    if (!headerSeen) {
      if (HEADER_REGEX.test(stripped)) {
        headerSeen = true;
        continue;
      }
      // Lines before header other than comments/blank should not happen because
      // inspectCandidateBlock already validated the block.
      continue;
    }

    const statements = splitLineStatements(stripped);
    for (const stmt of statements) {
      if (!stmt) continue;

      if (/^subgraph\b/i.test(stmt)) {
        const rest = stmt.slice('subgraph'.length).trim();
        subgraphStack.push(parseSubgraphHeader(rest));
        continue;
      }

      if (/^end$/i.test(stmt)) {
        if (subgraphStack.length === 0) {
          warnings.push(`Line ${lineIdx + 1}: Unexpected "end" without matching subgraph.`);
        } else {
          subgraphStack.pop();
        }
        continue;
      }

      if (/^direction\s+(LR|RL|TD|TB|BT)$/i.test(stmt)) {
        continue;
      }

      if (/^classDef\s+/i.test(stmt)) {
        continue;
      }

      const classMatch = /^class\s+([^\s]+)\s+([A-Za-z0-9_-]+)\s*$/i.exec(stmt);
      if (classMatch) {
        const ids = classMatch[1]!
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        classAssignments.push({ nodeIds: ids, className: classMatch[2]! });
        continue;
      }

      const linkStyleMatch = /^linkStyle\s+(default|[0-9,\s]+?)\s+(.+)$/i.exec(stmt);
      if (linkStyleMatch) {
        const color = extractStrokeColor(linkStyleMatch[2]!);
        if (color) {
          const targetSpec = linkStyleMatch[1]!.trim().toLowerCase();
          if (targetSpec === 'default') {
            defaultLinkColor = color;
          } else {
            for (const part of targetSpec.split(',')) {
              const idx = Number.parseInt(part.trim(), 10);
              if (Number.isInteger(idx) && idx >= 0) {
                linkStyleColors.set(idx, color);
              }
            }
          }
        }
        continue;
      }

      if (/^(?:style|click|callback|accTitle|accDescr)\b/i.test(stmt)) {
        const directive = stmt.split(/\s+/)[0]!;
        warnings.push(`Line ${lineIdx + 1}: Skipped unsupported Mermaid directive "${directive}".`);
        continue;
      }

      // Attempt to parse node declaration or chained edge statement
      const firstGroup = parseNodeGroupAt(stmt, 0);
      if (!firstGroup) {
        warnings.push(`Line ${lineIdx + 1}: Skipped unrecognized statement "${stmt}".`);
        continue;
      }

      let cursor = consumeWhitespace(stmt, firstGroup.nextPos);
      if (cursor >= stmt.length) {
        // Standalone node declaration(s)
        for (const node of firstGroup.nodes) {
          upsertRawNode(nodeMap, nodeOrder, node, subgraphStack);
        }
        continue;
      }

      // Chained edge statement: Group (EdgeOp Group)+
      const groups = [firstGroup.nodes];
      const operators: ParsedOperatorMatch[] = [];
      let parseFailed = false;

      while (cursor < stmt.length) {
        const op = parseEdgeOperatorAt(stmt, cursor);
        if (!op) {
          parseFailed = true;
          break;
        }
        cursor += op.length;
        const nextGroup = parseNodeGroupAt(stmt, cursor);
        if (!nextGroup) {
          parseFailed = true;
          break;
        }
        operators.push(op);
        groups.push(nextGroup.nodes);
        cursor = consumeWhitespace(stmt, nextGroup.nextPos);
      }

      if (parseFailed || operators.length === 0) {
        warnings.push(`Line ${lineIdx + 1}: Skipped unrecognized statement "${stmt}".`);
        continue;
      }

      for (const group of groups) {
        for (const node of group) {
          upsertRawNode(nodeMap, nodeOrder, node, subgraphStack);
        }
      }

      for (let i = 0; i < operators.length; i++) {
        const leftGroup = groups[i]!;
        const rightGroup = groups[i + 1]!;
        const op = operators[i]!;
        for (const src of leftGroup) {
          for (const tgt of rightGroup) {
            rawEdges.push({
              sourceId: src.id,
              targetId: tgt.id,
              direction: op.direction,
              styleVariant: op.styleVariant,
              rawLabel: op.rawLabel,
              color: null,
            });
          }
        }
      }
    }
  }

  if (subgraphStack.length > 0) {
    warnings.push(
      `Closed ${subgraphStack.length} unclosed subgraph block${subgraphStack.length === 1 ? '' : 's'} automatically.`
    );
  }

  // Apply deferred class assignments and linkStyle colors
  for (const assignment of classAssignments) {
    for (const id of assignment.nodeIds) {
      const rec = nodeMap.get(id);
      if (rec) {
        rec.classes.add(assignment.className);
      }
    }
  }

  rawEdges.forEach((edge, idx) => {
    const color = linkStyleColors.get(idx) ?? defaultLinkColor;
    if (color) {
      edge.color = color;
    }
  });

  if (nodeOrder.length === 0) {
    throw new ValidationError('Mermaid diagram contains no nodes to import.');
  }

  const hasNonDirectedEdge = rawEdges.some((e) => e.direction !== 'directed');
  const resolvedBoardType: BoardType =
    options.forcedBoardType ??
    (requestedBoardType !== 'auto'
      ? requestedBoardType
      : block.boardTypeHint ?? (hasNonDirectedEdge ? 'flat' : 'flow'));

  const edges = normalizeEdgesForBoardType(rawEdges, resolvedBoardType, warnings);
  const positions = computeLayeredPositions(
    nodeOrder,
    nodeMap,
    edges,
    block.direction,
    resolvedBoardType
  );

  const nodes: ParsedMermaidNode[] = nodeOrder.map((id) => {
    const rec = nodeMap.get(id)!;
    const { title, content, status } = parseNodeLabelToCardFields(id, rec.rawLabel);
    const pos = positions.get(id) ?? { posX: START_X, posY: START_Y };
    return {
      mermaidId: id,
      title,
      content,
      cardType: resolveCardType(rec.classes, defaultCardType),
      status,
      tags: Array.from(rec.tags),
      timelineOrder: resolvedBoardType === 'flow' ? rec.stepOrder : null,
      posX: pos.posX,
      posY: pos.posY,
    };
  });

  const resolvedTitle =
    options.title?.trim() || block.titleHint || 'Imported Mermaid Board';
  const resolvedDescription = options.description?.trim() ?? '';

  return {
    title: resolvedTitle,
    description: resolvedDescription,
    boardType: resolvedBoardType,
    direction: block.direction,
    nodes,
    edges,
    warnings,
    blocks,
    selectedBlockIndex,
  };
}
