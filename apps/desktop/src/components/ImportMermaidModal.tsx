import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  AlertTriangle,
  FileCode2,
  GitBranch,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  parseMermaidFlowchart,
  type BoardType,
  type CardType,
  type MermaidImportBoardTypeOption,
  type MermaidParseResult,
} from '@ariadeck/core';
import { useBoardStore } from '../store/useBoardStore.ts';

type ImportTargetMode = 'create' | 'append';

const SAMPLE_MERMAID = `flowchart LR
  subgraph Discovery
    A[Define Problem<br/>Clarify user goals] --> B[Explore Options]
  end
  B --> C[Build Prototype]
  C --> D[Validate & Launch]
  C -.->|iterate| B`;

const CARD_TYPE_OPTIONS: ReadonlyArray<{ value: CardType; label: string }> = [
  { value: 'idea', label: 'Idea' },
  { value: 'task', label: 'Task' },
  { value: 'plot_event', label: 'Plot Event' },
  { value: 'note', label: 'Note' },
];

export function ImportMermaidModal() {
  const open = useBoardStore((s) => s.importMermaidModalOpen);
  const setOpen = useBoardStore((s) => s.setImportMermaidModalOpen);
  const boards = useBoardStore((s) => s.boards);
  const activeBoardId = useBoardStore((s) => s.activeBoardId);
  const importMermaid = useBoardStore((s) => s.importMermaid);
  const pushToast = useBoardStore((s) => s.pushToast);

  const activeBoard = boards.find((b) => b.id === activeBoardId) ?? null;
  const activeBoardType: BoardType = activeBoard?.boardType ?? 'flow';

  const [mermaidText, setMermaidText] = useState('');
  const [targetMode, setTargetMode] = useState<ImportTargetMode>('create');
  const [boardTitle, setBoardTitle] = useState('');
  const [boardType, setBoardType] = useState<MermaidImportBoardTypeOption>('auto');
  const [defaultCardType, setDefaultCardType] = useState<CardType>('idea');
  const [blockIndex, setBlockIndex] = useState<number>(0);
  const [loadedFilename, setLoadedFilename] = useState<string | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setSubmitting(false);
      setDraggingFile(false);
      if (!activeBoard) {
        setTargetMode('create');
      }
    }
  }, [open, activeBoard]);

  const previewState = useMemo<{
    result: MermaidParseResult | null;
    error: string | null;
  }>(() => {
    if (!mermaidText.trim()) {
      return { result: null, error: null };
    }
    try {
      const baseOptions = {
        title: boardTitle.trim() || undefined,
        boardType,
        defaultCardType,
        forcedBoardType: targetMode === 'append' ? activeBoardType : undefined,
      };
      // Parse first at block 0 if current blockIndex might be out of bounds after text edits
      let parsed: MermaidParseResult;
      try {
        parsed = parseMermaidFlowchart(mermaidText, {
          ...baseOptions,
          blockIndex,
        });
      } catch {
        parsed = parseMermaidFlowchart(mermaidText, {
          ...baseOptions,
          blockIndex: 0,
        });
      }
      return { result: parsed, error: null };
    } catch (err) {
      return {
        result: null,
        error: err instanceof Error ? err.message : 'Unable to parse Mermaid input.',
      };
    }
  }, [mermaidText, boardTitle, boardType, defaultCardType, blockIndex, targetMode, activeBoardType]);

  // Keep selected blockIndex within range when text changes
  useEffect(() => {
    if (previewState.result && blockIndex >= previewState.result.blocks.length) {
      setBlockIndex(0);
    }
  }, [previewState.result, blockIndex]);

  if (!open) {
    return null;
  }

  const readFileIntoEditor = async (file: File) => {
    try {
      const text = await file.text();
      setMermaidText(text);
      setLoadedFilename(file.name);
      setBlockIndex(0);
      if (!boardTitle.trim()) {
        const stem = file.name.replace(/\.(mmd|mermaid|md|markdown|txt)$/i, '').trim();
        if (stem) {
          setBoardTitle(stem);
        }
      }
    } catch {
      pushToast('error', `Failed to read "${file.name}".`);
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await readFileIntoEditor(file);
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDraggingFile(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    await readFileIntoEditor(file);
  };

  const handleImport = async () => {
    if (!previewState.result || submitting) return;
    setSubmitting(true);
    try {
      const effectiveBlockIndex =
        previewState.result.blocks.length > 1 ? previewState.result.selectedBlockIndex : undefined;

      const res = await importMermaid(
        mermaidText,
        targetMode === 'append' && activeBoard
          ? {
              targetBoardId: activeBoard.id,
              defaultCardType,
              ...(effectiveBlockIndex !== undefined ? { blockIndex: effectiveBlockIndex } : {}),
            }
          : {
              ...(boardTitle.trim() ? { title: boardTitle.trim() } : {}),
              boardType,
              defaultCardType,
              ...(effectiveBlockIndex !== undefined ? { blockIndex: effectiveBlockIndex } : {}),
            }
      );
      if (res) {
        setMermaidText('');
        setBoardTitle('');
        setLoadedFilename(null);
        setBlockIndex(0);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const effectiveTarget = targetMode === 'append' && activeBoard ? 'append' : 'create';
  const parsed = previewState.result;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Import Mermaid"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          setOpen(false);
        }
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-300">
              <GitBranch className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Import Mermaid</h2>
              <p className="text-[11px] text-slate-400">
                Paste a Mermaid flowchart/graph or load a .mmd / .md file
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            disabled={submitting}
            aria-label="Close import mermaid modal"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="grid flex-1 grid-cols-1 overflow-hidden md:grid-cols-12">
          {/* Left pane: Source editor & file upload */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDraggingFile(true);
            }}
            onDragLeave={() => setDraggingFile(false)}
            onDrop={(e) => void handleDrop(e)}
            className={`flex flex-col gap-3 border-b border-slate-800 p-4 md:col-span-7 md:border-b-0 md:border-r ${
              draggingFile ? 'bg-indigo-950/40' : ''
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-indigo-500 hover:bg-slate-700"
                >
                  <Upload className="h-3.5 w-3.5 text-indigo-400" />
                  Load .mmd / .md File
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMermaidText(SAMPLE_MERMAID);
                    setLoadedFilename(null);
                    setBlockIndex(0);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-800/60 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                  Insert Sample
                </button>
              </div>
              {mermaidText && (
                <button
                  type="button"
                  onClick={() => {
                    setMermaidText('');
                    setLoadedFilename(null);
                    setBlockIndex(0);
                  }}
                  className="text-xs text-slate-400 transition hover:text-slate-200"
                >
                  Clear
                </button>
              )}
            </div>

            {loadedFilename && (
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-700/70 bg-slate-800/50 px-2.5 py-1 text-[11px] text-slate-300">
                <FileCode2 className="h-3.5 w-3.5 text-sky-400" />
                <span className="truncate">Loaded: {loadedFilename}</span>
              </div>
            )}

            <textarea
              aria-label="Mermaid source text"
              value={mermaidText}
              onChange={(e) => {
                setMermaidText(e.target.value);
                setBlockIndex(0);
              }}
              placeholder={`flowchart LR\n  A[Start] --> B[Next Step]\n\nOr paste Markdown with \`\`\`mermaid blocks, or drop a .mmd / .md file here...`}
              spellCheck={false}
              className="min-h-[260px] flex-1 resize-none rounded-xl border border-slate-700/80 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-100 outline-none placeholder:text-slate-500 focus:border-indigo-500"
            />

            <input
              ref={fileInputRef}
              type="file"
              accept=".mmd,.mermaid,.md,.markdown,.txt,text/plain,text/markdown"
              aria-label="Upload Mermaid or Markdown file"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
          </div>

          {/* Right pane: Options & live parse preview */}
          <div className="flex flex-col gap-4 overflow-y-auto p-4 md:col-span-5">
            {/* Target Mode */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Destination
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setTargetMode('create')}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                    effectiveTarget === 'create'
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-200'
                      : 'border-slate-700/80 bg-slate-800/50 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  New Board
                </button>
                <button
                  type="button"
                  disabled={!activeBoard}
                  onClick={() => setTargetMode('append')}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                    effectiveTarget === 'append'
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-200'
                      : 'border-slate-700/80 bg-slate-800/50 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  Append to Current
                </button>
              </div>
              {effectiveTarget === 'append' && activeBoard && (
                <p className="text-[11px] text-slate-400">
                  Cards will be added below existing cards on{' '}
                  <span className="font-medium text-slate-200">{activeBoard.title}</span> (
                  {activeBoardType}).
                </p>
              )}
            </div>

            {/* New Board options */}
            {effectiveTarget === 'create' && (
              <>
                <div className="space-y-1.5">
                  <label
                    htmlFor="mermaid-board-title"
                    className="text-[11px] font-semibold uppercase tracking-wider text-slate-400"
                  >
                    Board Title
                  </label>
                  <input
                    id="mermaid-board-title"
                    type="text"
                    value={boardTitle}
                    onChange={(e) => setBoardTitle(e.target.value)}
                    placeholder={parsed?.title ?? 'Auto-detected or Imported Mermaid Board'}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-white outline-none placeholder:text-slate-500 focus:border-indigo-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="mermaid-board-type"
                    className="text-[11px] font-semibold uppercase tracking-wider text-slate-400"
                  >
                    Board Type
                  </label>
                  <select
                    id="mermaid-board-type"
                    value={boardType}
                    onChange={(e) =>
                      setBoardType(e.target.value as MermaidImportBoardTypeOption)
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                  >
                    <option value="auto">Auto (detect from edges / header)</option>
                    <option value="flow">Flow (DAG + Timeline)</option>
                    <option value="flat">Flat (Relationship Map)</option>
                  </select>
                </div>
              </>
            )}

            {/* Default Card Type */}
            <div className="space-y-1.5">
              <label
                htmlFor="mermaid-default-card-type"
                className="text-[11px] font-semibold uppercase tracking-wider text-slate-400"
              >
                Default Card Type
              </label>
              <select
                id="mermaid-default-card-type"
                value={defaultCardType}
                onChange={(e) => setDefaultCardType(e.target.value as CardType)}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
              >
                {CARD_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Block Selector when Markdown has multiple flowchart blocks */}
            {parsed && parsed.blocks.length > 1 && (
              <div className="space-y-1.5">
                <label
                  htmlFor="mermaid-block-select"
                  className="text-[11px] font-semibold uppercase tracking-wider text-slate-400"
                >
                  Mermaid Block ({parsed.blocks.length} detected)
                </label>
                <select
                  id="mermaid-block-select"
                  value={parsed.selectedBlockIndex}
                  onChange={(e) => setBlockIndex(Number.parseInt(e.target.value, 10))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                >
                  {parsed.blocks.map((b) => (
                    <option key={b.index} value={b.index}>
                      Block #{b.index + 1}: {b.header}
                      {b.titleHint ? ` (${b.titleHint})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Live Preview Summary */}
            <div
              data-testid="mermaid-import-preview"
              className="flex-1 space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3"
            >
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Live Preview
              </div>

              {!mermaidText.trim() && (
                <p className="text-xs text-slate-500">
                  Enter Mermaid flowchart syntax or load a file to preview detected cards, edges,
                  and warnings.
                </p>
              )}

              {previewState.error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/50 p-2.5 text-xs text-rose-200"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                  <span>{previewState.error}</span>
                </div>
              )}

              {parsed && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-400">Cards</div>
                      <div className="font-semibold text-white">{parsed.nodes.length}</div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-400">Edges</div>
                      <div className="font-semibold text-white">{parsed.edges.length}</div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-400">Board Type</div>
                      <div className="font-semibold capitalize text-indigo-300">
                        {parsed.boardType}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-400">Orientation</div>
                      <div className="font-semibold text-sky-300">{parsed.direction}</div>
                    </div>
                  </div>

                  {/* Preview first few card titles */}
                  <div className="space-y-1">
                    <div className="text-[10px] font-medium text-slate-400">Detected Cards</div>
                    <ul className="space-y-1 text-xs text-slate-200">
                      {parsed.nodes.slice(0, 5).map((node) => (
                        <li
                          key={node.mermaidId}
                          className="flex items-center justify-between gap-2 rounded bg-slate-900/70 px-2 py-1"
                        >
                          <span className="truncate">{node.title}</span>
                          <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                            {node.cardType}
                          </span>
                        </li>
                      ))}
                      {parsed.nodes.length > 5 && (
                        <li className="px-2 text-[11px] text-slate-500">
                          +{parsed.nodes.length - 5} more card
                          {parsed.nodes.length - 5 === 1 ? '' : 's'}
                        </li>
                      )}
                    </ul>
                  </div>

                  {/* Warnings */}
                  {parsed.warnings.length > 0 && (
                    <div className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-950/30 p-2.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Warnings ({parsed.warnings.length})
                      </div>
                      <ul className="max-h-24 list-disc space-y-0.5 overflow-y-auto pl-4 text-[11px] text-amber-200/90">
                        {parsed.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-800 px-5 py-3">
          <button
            type="button"
            onClick={() => setOpen(false)}
            disabled={submitting}
            className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!parsed || submitting}
            onClick={() => void handleImport()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {effectiveTarget === 'append' ? 'Append to Board' : 'Import Board'}
          </button>
        </div>
      </div>
    </div>
  );
}
