import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  FileText,
  GitBranch,
  Image as ImageIcon,
  Loader2,
  Share2,
  X,
} from 'lucide-react';
import type {
  BoardType,
  ExportTheme,
  GraphvizRankDir,
  MermaidDirection,
  SnapshotViewMode,
} from '@ariadeck/core';
import {
  base64ToBlob,
  triggerBrowserDownload,
  useBoardStore,
} from '../store/useBoardStore.ts';

export type ExportFormatTab = 'markdown' | 'mermaid' | 'dot' | 'svg' | 'png';

interface FormatTabDef {
  id: ExportFormatTab;
  label: string;
  ext: string;
  icon: typeof FileText;
}

const FORMAT_TABS: FormatTabDef[] = [
  { id: 'markdown', label: 'Markdown', ext: '.md', icon: FileText },
  { id: 'mermaid', label: 'Mermaid', ext: '.mmd', icon: GitBranch },
  { id: 'dot', label: 'Graphviz', ext: '.dot', icon: Share2 },
  { id: 'svg', label: 'SVG', ext: '.svg', icon: Code2 },
  { id: 'png', label: 'PNG', ext: '.png', icon: ImageIcon },
];

type PreviewPayload =
  | { kind: 'text'; format: 'markdown' | 'mermaid' | 'dot'; filename: string; text: string; mimeType: string }
  | { kind: 'svg'; filename: string; svg: string; width: number; height: number }
  | { kind: 'png'; filename: string; base64: string; mimeType: 'image/png'; width: number; height: number };

export function ExportBoardModal() {
  const open = useBoardStore((s) => s.exportModalOpen);
  const setOpen = useBoardStore((s) => s.setExportModalOpen);
  const graph = useBoardStore((s) => s.graph);
  const activeBoardId = useBoardStore((s) => s.activeBoardId);
  const currentViewMode = useBoardStore((s) => s.viewMode);
  const fetchExportMarkdown = useBoardStore((s) => s.fetchExportMarkdown);
  const fetchExportMermaid = useBoardStore((s) => s.fetchExportMermaid);
  const fetchExportDot = useBoardStore((s) => s.fetchExportDot);
  const fetchExportSvg = useBoardStore((s) => s.fetchExportSvg);
  const fetchExportPng = useBoardStore((s) => s.fetchExportPng);
  const pushToast = useBoardStore((s) => s.pushToast);

  const boardType: BoardType = graph?.board.boardType ?? 'flow';
  const isFlowBoard = boardType === 'flow';

  const [format, setFormat] = useState<ExportFormatTab>('markdown');

  // Markdown options
  const [mdIncludeTranscripts, setMdIncludeTranscripts] = useState(true);
  const [mdIncludeMermaid, setMdIncludeMermaid] = useState(false);

  // Mermaid options
  const [mmdDirection, setMmdDirection] = useState<MermaidDirection>('LR');
  const [mmdGroupByStep, setMmdGroupByStep] = useState(false);
  const [mmdIncludeStyles, setMmdIncludeStyles] = useState(true);
  const [mmdIncludeStatus, setMmdIncludeStatus] = useState(false);

  // Graphviz DOT options
  const [dotRankdir, setDotRankdir] = useState<GraphvizRankDir>('LR');
  const [dotTheme, setDotTheme] = useState<ExportTheme>('light');
  const [dotGroupByStep, setDotGroupByStep] = useState(false);
  const [dotPreservePositions, setDotPreservePositions] = useState(false);
  const [dotIncludeMetadata, setDotIncludeMetadata] = useState(true);

  // SVG / PNG snapshot options
  const [snapView, setSnapView] = useState<SnapshotViewMode>('graph');
  const [snapTheme, setSnapTheme] = useState<ExportTheme>('dark');
  const [snapIncludeHeader, setSnapIncludeHeader] = useState(true);
  const [snapIncludeContent, setSnapIncludeContent] = useState(true);
  const [snapIncludeTags, setSnapIncludeTags] = useState(true);
  const [snapIncludeEdgeLabels, setSnapIncludeEdgeLabels] = useState(true);
  const [snapIncludeGrid, setSnapIncludeGrid] = useState(true);
  const [snapEmbedImages, setSnapEmbedImages] = useState(true);
  const [pngScale, setPngScale] = useState<number>(2);

  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [copied, setCopied] = useState(false);

  // Sync default snapshot view with active desktop view whenever modal opens
  useEffect(() => {
    if (open) {
      setSnapView(isFlowBoard && currentViewMode === 'timeline' ? 'timeline' : 'graph');
      setCopied(false);
    }
  }, [open, isFlowBoard, currentViewMode]);

  // Fetch live preview whenever modal is open or format/options change
  useEffect(() => {
    if (!open || !activeBoardId) {
      setPreview(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setCopied(false);

    const run = async () => {
      try {
        if (format === 'markdown') {
          const res = await fetchExportMarkdown({
            includeTranscripts: mdIncludeTranscripts,
            includeMermaid: mdIncludeMermaid,
          });
          if (!cancelled) {
            setPreview(
              res
                ? {
                    kind: 'text',
                    format: 'markdown',
                    filename: res.filename,
                    text: res.markdown,
                    mimeType: 'text/markdown;charset=utf-8',
                  }
                : null
            );
          }
        } else if (format === 'mermaid') {
          const res = await fetchExportMermaid({
            direction: mmdDirection,
            groupByStep: isFlowBoard ? mmdGroupByStep : false,
            includeStyles: mmdIncludeStyles,
            includeStatus: mmdIncludeStatus,
          });
          if (!cancelled) {
            setPreview(
              res
                ? {
                    kind: 'text',
                    format: 'mermaid',
                    filename: res.filename,
                    text: res.mermaid,
                    mimeType: 'text/plain;charset=utf-8',
                  }
                : null
            );
          }
        } else if (format === 'dot') {
          const res = await fetchExportDot({
            rankdir: dotRankdir,
            theme: dotTheme,
            groupByStep: isFlowBoard && !dotPreservePositions ? dotGroupByStep : false,
            preservePositions: dotPreservePositions,
            includeMetadata: dotIncludeMetadata,
          });
          if (!cancelled) {
            setPreview(
              res
                ? {
                    kind: 'text',
                    format: 'dot',
                    filename: res.filename,
                    text: res.dot,
                    mimeType: 'text/vnd.graphviz;charset=utf-8',
                  }
                : null
            );
          }
        } else if (format === 'svg') {
          const res = await fetchExportSvg({
            view: isFlowBoard ? snapView : 'graph',
            theme: snapTheme,
            includeHeader: snapIncludeHeader,
            includeContent: snapIncludeContent,
            includeTags: snapIncludeTags,
            includeEdgeLabels: snapIncludeEdgeLabels,
            includeBackgroundGrid: snapIncludeGrid,
            embedImages: snapEmbedImages,
          });
          if (!cancelled) {
            setPreview(
              res
                ? {
                    kind: 'svg',
                    filename: res.filename,
                    svg: res.svg,
                    width: res.width,
                    height: res.height,
                  }
                : null
            );
          }
        } else {
          const res = await fetchExportPng({
            view: isFlowBoard ? snapView : 'graph',
            theme: snapTheme,
            scale: pngScale,
            includeHeader: snapIncludeHeader,
            includeContent: snapIncludeContent,
            includeTags: snapIncludeTags,
            includeEdgeLabels: snapIncludeEdgeLabels,
            includeBackgroundGrid: snapIncludeGrid,
            embedImages: snapEmbedImages,
          });
          if (!cancelled) {
            setPreview(
              res
                ? {
                    kind: 'png',
                    filename: res.filename,
                    base64: res.base64,
                    mimeType: res.mimeType,
                    width: res.width,
                    height: res.height,
                  }
                : null
            );
          }
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [
    open,
    activeBoardId,
    format,
    isFlowBoard,
    mdIncludeTranscripts,
    mdIncludeMermaid,
    mmdDirection,
    mmdGroupByStep,
    mmdIncludeStyles,
    mmdIncludeStatus,
    dotRankdir,
    dotTheme,
    dotGroupByStep,
    dotPreservePositions,
    dotIncludeMetadata,
    snapView,
    snapTheme,
    snapIncludeHeader,
    snapIncludeContent,
    snapIncludeTags,
    snapIncludeEdgeLabels,
    snapIncludeGrid,
    snapEmbedImages,
    pngScale,
    fetchExportMarkdown,
    fetchExportMermaid,
    fetchExportDot,
    fetchExportSvg,
    fetchExportPng,
  ]);

  // Safely render SVG preview via object URL (no inline SVG ID collisions)
  const svgPreviewUrl = useMemo(() => {
    if (!preview || preview.kind !== 'svg' || typeof URL.createObjectURL !== 'function') {
      return null;
    }
    return URL.createObjectURL(new Blob([preview.svg], { type: 'image/svg+xml;charset=utf-8' }));
  }, [preview]);

  useEffect(() => {
    return () => {
      if (svgPreviewUrl && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(svgPreviewUrl);
      }
    };
  }, [svgPreviewUrl]);

  const copyableText = useMemo(() => {
    if (!preview) return null;
    if (preview.kind === 'text') return preview.text;
    if (preview.kind === 'svg') return preview.svg;
    return null;
  }, [preview]);

  const handleCopy = useCallback(async () => {
    if (!copyableText || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(copyableText);
      setCopied(true);
      pushToast('success', 'Copied export output to clipboard.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      pushToast('error', 'Failed to copy to clipboard.');
    }
  }, [copyableText, pushToast]);

  const handleDownload = useCallback(() => {
    if (!preview) return;
    if (preview.kind === 'text') {
      triggerBrowserDownload(new Blob([preview.text], { type: preview.mimeType }), preview.filename);
    } else if (preview.kind === 'svg') {
      triggerBrowserDownload(
        new Blob([preview.svg], { type: 'image/svg+xml;charset=utf-8' }),
        preview.filename
      );
    } else {
      triggerBrowserDownload(base64ToBlob(preview.base64, preview.mimeType), preview.filename);
    }
    pushToast('success', `Exported ${preview.filename}`);
  }, [preview, pushToast]);

  if (!open) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export Board"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-bold text-white">Export Board</h2>
            <p className="text-xs text-slate-400">
              {graph?.board.title ?? 'Active Board'} · Choose format, customize options, and
              preview before downloading.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close export modal"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Format Tabs */}
        <div
          role="tablist"
          aria-label="Export format"
          className="flex items-center gap-1.5 border-b border-slate-800 bg-slate-950/60 px-5 py-2.5"
        >
          {FORMAT_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = format === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFormat(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                <span
                  className={`rounded px-1 py-0.5 text-[10px] ${
                    active ? 'bg-indigo-500/70 text-indigo-50' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {tab.ext}
                </span>
              </button>
            );
          })}
        </div>

        {/* Body: Left Options + Right Live Preview */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[260px_1fr]">
          {/* Options Sidebar */}
          <div className="overflow-y-auto border-b border-slate-800 bg-slate-900/70 p-4 md:border-b-0 md:border-r">
            <h3 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Options
            </h3>

            {format === 'markdown' && (
              <div className="space-y-3 text-xs text-slate-200">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={mdIncludeTranscripts}
                    onChange={(e) => setMdIncludeTranscripts(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                  />
                  <span>Include transcripts</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={mdIncludeMermaid}
                    onChange={(e) => setMdIncludeMermaid(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                  />
                  <span>Embed Mermaid diagram</span>
                </label>
              </div>
            )}

            {format === 'mermaid' && (
              <div className="space-y-3.5 text-xs text-slate-200">
                <div>
                  <label
                    htmlFor="export-mmd-direction"
                    className="mb-1 block text-[11px] font-medium text-slate-400"
                  >
                    Direction
                  </label>
                  <select
                    id="export-mmd-direction"
                    value={mmdDirection}
                    onChange={(e) => setMmdDirection(e.target.value as MermaidDirection)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                  >
                    <option value="LR">Left to Right (LR)</option>
                    <option value="TD">Top to Down (TD)</option>
                  </select>
                </div>

                {isFlowBoard && (
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={mmdGroupByStep}
                      onChange={(e) => setMmdGroupByStep(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                    />
                    <span>Group cards by step</span>
                  </label>
                )}

                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={mmdIncludeStyles}
                    onChange={(e) => setMmdIncludeStyles(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                  />
                  <span>Include card & edge styles</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={mmdIncludeStatus}
                    onChange={(e) => setMmdIncludeStatus(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                  />
                  <span>Show card status labels</span>
                </label>
              </div>
            )}

            {format === 'dot' && (
              <div className="space-y-3.5 text-xs text-slate-200">
                <div>
                  <label
                    htmlFor="export-dot-rankdir"
                    className="mb-1 block text-[11px] font-medium text-slate-400"
                  >
                    Rank Direction
                  </label>
                  <select
                    id="export-dot-rankdir"
                    disabled={dotPreservePositions}
                    value={dotRankdir}
                    onChange={(e) => setDotRankdir(e.target.value as GraphvizRankDir)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500 disabled:opacity-40"
                  >
                    <option value="LR">Left to Right (LR)</option>
                    <option value="TB">Top to Bottom (TB)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="export-dot-theme"
                    className="mb-1 block text-[11px] font-medium text-slate-400"
                  >
                    Theme
                  </label>
                  <select
                    id="export-dot-theme"
                    value={dotTheme}
                    onChange={(e) => setDotTheme(e.target.value as ExportTheme)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                  >
                    <option value="light">Light (Docs / Print)</option>
                    <option value="dark">Dark (Ariadeck UI)</option>
                  </select>
                </div>

                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={dotPreservePositions}
                    onChange={(e) => setDotPreservePositions(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                  />
                  <span>Preserve canvas positions (neato -n)</span>
                </label>

                {isFlowBoard && !dotPreservePositions && (
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={dotGroupByStep}
                      onChange={(e) => setDotGroupByStep(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                    />
                    <span>Cluster cards by step</span>
                  </label>
                )}

                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={dotIncludeMetadata}
                    onChange={(e) => setDotIncludeMetadata(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                  />
                  <span>Include type, status & tags</span>
                </label>
              </div>
            )}

            {(format === 'svg' || format === 'png') && (
              <div className="space-y-3.5 text-xs text-slate-200">
                {isFlowBoard && (
                  <div>
                    <label
                      htmlFor="export-snap-view"
                      className="mb-1 block text-[11px] font-medium text-slate-400"
                    >
                      Snapshot View
                    </label>
                    <select
                      id="export-snap-view"
                      value={snapView}
                      onChange={(e) => setSnapView(e.target.value as SnapshotViewMode)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                    >
                      <option value="graph">Graph Canvas</option>
                      <option value="timeline">Timeline Steps</option>
                    </select>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="export-snap-theme"
                    className="mb-1 block text-[11px] font-medium text-slate-400"
                  >
                    Theme
                  </label>
                  <select
                    id="export-snap-theme"
                    value={snapTheme}
                    onChange={(e) => setSnapTheme(e.target.value as ExportTheme)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                  >
                    <option value="dark">Dark (Ariadeck UI)</option>
                    <option value="light">Light (Docs / Print)</option>
                  </select>
                </div>

                {format === 'png' && (
                  <div>
                    <label
                      htmlFor="export-png-scale"
                      className="mb-1 block text-[11px] font-medium text-slate-400"
                    >
                      Resolution Scale
                    </label>
                    <select
                      id="export-png-scale"
                      value={pngScale}
                      onChange={(e) => setPngScale(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                    >
                      <option value={1}>1x (Standard)</option>
                      <option value={2}>2x (HiDPI / Retina)</option>
                      <option value={3}>3x (Ultra High-Res)</option>
                    </select>
                  </div>
                )}

                <div className="space-y-2 pt-1">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={snapIncludeHeader}
                      onChange={(e) => setSnapIncludeHeader(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                    />
                    <span>Include board header</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={snapIncludeContent}
                      onChange={(e) => setSnapIncludeContent(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                    />
                    <span>Include card body preview</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={snapIncludeTags}
                      onChange={(e) => setSnapIncludeTags(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                    />
                    <span>Include tags</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={snapIncludeEdgeLabels}
                      onChange={(e) => setSnapIncludeEdgeLabels(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                    />
                    <span>Include edge labels</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={snapIncludeGrid}
                      onChange={(e) => setSnapIncludeGrid(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                    />
                    <span>Background dot grid</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={snapEmbedImages}
                      onChange={(e) => setSnapEmbedImages(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                    />
                    <span>Embed cover images</span>
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Preview Area */}
          <div className="flex min-h-[320px] flex-col overflow-hidden bg-slate-950">
            <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-2 text-[11px] text-slate-400">
              <span>Live Preview</span>
              {preview && (preview.kind === 'svg' || preview.kind === 'png') && (
                <span>
                  {preview.width} × {preview.height} px
                </span>
              )}
              {preview && preview.kind === 'text' && (
                <span>{preview.text.split('\n').length} lines</span>
              )}
            </div>

            <div className="relative flex flex-1 items-center justify-center overflow-auto p-4">
              {loading && (
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                  <span>Rendering export preview...</span>
                </div>
              )}

              {!loading && preview?.kind === 'text' && (
                <pre
                  data-testid="export-text-preview"
                  className="h-full w-full overflow-auto rounded-lg border border-slate-800 bg-slate-900/90 p-3 font-mono text-[11px] leading-relaxed text-slate-200"
                >
                  {preview.text}
                </pre>
              )}

              {!loading && preview?.kind === 'svg' && (
                <div className="flex h-full w-full items-center justify-center overflow-auto rounded-lg border border-slate-800 bg-slate-900/50 p-3">
                  {svgPreviewUrl ? (
                    <img
                      src={svgPreviewUrl}
                      alt={`SVG preview of ${graph?.board.title ?? 'board'}`}
                      className="max-h-[420px] max-w-full rounded shadow-lg"
                    />
                  ) : (
                    <pre
                      data-testid="export-svg-fallback"
                      className="max-h-[420px] w-full overflow-auto font-mono text-[11px] text-slate-300"
                    >
                      {preview.svg}
                    </pre>
                  )}
                </div>
              )}

              {!loading && preview?.kind === 'png' && (
                <div className="flex h-full w-full items-center justify-center overflow-auto rounded-lg border border-slate-800 bg-slate-900/50 p-3">
                  <img
                    src={`data:${preview.mimeType};base64,${preview.base64}`}
                    alt={`PNG preview of ${graph?.board.title ?? 'board'}`}
                    className="max-h-[420px] max-w-full rounded shadow-lg"
                  />
                </div>
              )}

              {!loading && !preview && (
                <p className="text-xs text-slate-500">No preview available.</p>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-800 bg-slate-900/95 px-5 py-3">
          <span className="truncate font-mono text-xs text-slate-400">
            {preview?.filename ?? ''}
          </span>
          <div className="flex items-center gap-2">
            {copyableText !== null && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-indigo-500 hover:text-white disabled:opacity-40"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              disabled={loading || !preview}
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow transition hover:bg-indigo-500 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
