import { useEffect, useRef } from 'react';
import { Grid3x3, LayoutGrid, Magnet, Pin, RotateCcw, Sparkles, X } from 'lucide-react';
import type { BoardType, RelationType } from '@ariadeck/core';
import {
  RELATION_TYPES_ORDER,
  type BoardLayoutSettings,
} from '../utils/layoutSettings.ts';

export interface AutoLayoutPopoverProps {
  open: boolean;
  boardType: BoardType;
  pinnedCount: number;
  settings: BoardLayoutSettings;
  onChangeSettings: (next: BoardLayoutSettings) => void;
  onResetSettings: () => void;
  onApply: () => void;
  onClose: () => void;
}

const RELATION_LABELS: Record<RelationType, { label: string; hint: string }> = {
  blocks: { label: 'Blocks', hint: 'Strong prerequisite dependency' },
  causes: { label: 'Causes', hint: 'Causal ordering link' },
  relates_to: { label: 'Relates To', hint: 'Weak association / context' },
  jump_back: { label: 'Jump-Back', hint: 'Return loop / retry arc' },
  custom: { label: 'Custom', hint: 'Custom flat-board relation' },
};

function LinkSampleLine({
  relationType,
  muted,
}: {
  relationType: RelationType;
  muted: boolean;
}) {
  const strokeColor =
    relationType === 'jump_back'
      ? '#f59e0b'
      : relationType === 'relates_to'
        ? '#2dd4bf'
        : '#818cf8';
  const dashed = relationType === 'relates_to' || relationType === 'jump_back';

  return (
    <svg
      width="48"
      height="14"
      viewBox="0 0 48 14"
      aria-hidden="true"
      data-sample-line={relationType}
      className={`shrink-0 transition-opacity ${muted ? 'opacity-35' : 'opacity-100'}`}
    >
      {relationType === 'jump_back' ? (
        <>
          <path
            d="M 44 4 C 37 12.5, 13 12.5, 6 5.5"
            fill="none"
            stroke={strokeColor}
            strokeWidth="2"
            strokeDasharray="5 3"
            strokeLinecap="round"
          />
          <polygon points="3.5,3.5 9.8,4.3 6.2,9.3" fill={strokeColor} />
        </>
      ) : (
        <>
          <line
            x1="2"
            y1="7"
            x2="39"
            y2="7"
            stroke={strokeColor}
            strokeWidth="2"
            strokeDasharray={dashed ? '5 3' : undefined}
            strokeLinecap="round"
          />
          <polygon points="38,3.5 45,7 38,10.5" fill={strokeColor} />
        </>
      )}
    </svg>
  );
}

export function AutoLayoutPopover({
  open,
  boardType,
  pinnedCount,
  settings,
  onChangeSettings,
  onResetSettings,
  onApply,
  onClose,
}: AutoLayoutPopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const handlePointerDown = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        const target = e.target as HTMLElement;
        if (target.closest('[data-layout-trigger="true"]')) return;
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const updateWeight = (rel: RelationType, raw: number) => {
    const clamped = Math.round(Math.max(0, Math.min(3, raw)) * 10) / 10;
    onChangeSettings({
      ...settings,
      edgeWeights: {
        ...settings.edgeWeights,
        [rel]: clamped,
      },
    });
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={boardType === 'flat' ? 'Auto-Arrange Settings' : 'Auto-Layout Settings'}
      className="pointer-events-auto absolute bottom-20 left-1/2 z-30 w-80 -translate-x-1/2 rounded-2xl border border-slate-700/90 bg-slate-900/95 p-4 text-slate-100 shadow-2xl backdrop-blur"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {boardType === 'flat' ? (
            <Sparkles className="h-4 w-4 text-emerald-400" />
          ) : (
            <LayoutGrid className="h-4 w-4 text-indigo-400" />
          )}
          <h3 className="text-sm font-semibold text-white">
            {boardType === 'flat' ? 'Auto-Arrange Settings' : 'Auto-Layout Settings'}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close layout settings"
          className="rounded p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mb-3 flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-xs">
        <span className="text-slate-400">
          {boardType === 'flat' ? 'Force-directed network' : 'Layered DAG flow'}
        </span>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
            pinnedCount > 0
              ? 'bg-amber-500/20 text-amber-300'
              : 'bg-slate-800 text-slate-400'
          }`}
        >
          <Pin className="h-3 w-3" />
          {pinnedCount > 0 ? `${pinnedCount} pinned` : 'No pins'}
        </span>
      </div>

      {/* Grid options */}
      <div className="mb-3 space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-2.5">
        <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
          <span className="flex items-center gap-2">
            <Grid3x3 className="h-3.5 w-3.5 text-indigo-300" />
            <span>
              <span className="block font-medium text-slate-200">Grid Layout</span>
              <span className="block text-[10px] text-slate-400">
                Align cards onto orthogonal rows &amp; columns
              </span>
            </span>
          </span>
          <input
            type="checkbox"
            checked={settings.gridMode}
            onChange={(e) =>
              onChangeSettings({ ...settings, gridMode: e.target.checked })
            }
            className="h-4 w-4 accent-indigo-500"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-2 border-t border-slate-800/80 pt-2 text-xs">
          <span className="flex items-center gap-2">
            <Magnet className="h-3.5 w-3.5 text-sky-300" />
            <span>
              <span className="block font-medium text-slate-200">Snap Drag to Grid</span>
              <span className="block text-[10px] text-slate-400">
                Snap manual card dragging onto grid points
              </span>
            </span>
          </span>
          <input
            type="checkbox"
            checked={settings.snapDragToGrid}
            onChange={(e) =>
              onChangeSettings({ ...settings, snapDragToGrid: e.target.checked })
            }
            className="h-4 w-4 accent-sky-500"
          />
        </label>
      </div>

      {/* Link weights */}
      <div className="mb-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-300">
            Link Weights (0 = ignore)
          </span>
          <button
            type="button"
            onClick={onResetSettings}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        </div>

        <div className="space-y-2">
          {RELATION_TYPES_ORDER.map((rel) => {
            const weight = settings.edgeWeights[rel];
            const meta = RELATION_LABELS[rel];
            return (
              <div key={rel} className="space-y-0.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex min-w-0 items-center gap-2">
                    <label
                      htmlFor={`layout-weight-${rel}`}
                      title={meta.hint}
                      className="shrink-0 font-medium text-slate-300"
                    >
                      {meta.label}
                    </label>
                    <LinkSampleLine relationType={rel} muted={weight === 0} />
                  </div>
                  <span
                    className={`shrink-0 font-mono text-[11px] ${
                      weight === 0 ? 'text-slate-500' : 'text-indigo-300'
                    }`}
                  >
                    {weight === 0 ? '0.0 (off)' : weight.toFixed(1)}
                  </span>
                </div>
                <input
                  id={`layout-weight-${rel}`}
                  type="range"
                  min={0}
                  max={3}
                  step={0.1}
                  value={weight}
                  onChange={(e) => updateWeight(rel, Number(e.target.value))}
                  aria-label={`${meta.label} link weight`}
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-indigo-500"
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-700 hover:text-white"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onApply}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
        >
          {boardType === 'flat' ? (
            <Sparkles className="h-3.5 w-3.5" />
          ) : (
            <LayoutGrid className="h-3.5 w-3.5" />
          )}
          Apply Layout
        </button>
      </div>
    </div>
  );
}
