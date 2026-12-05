import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  Columns3,
  Pin,
  PinOff,
  Rows3,
  X,
} from 'lucide-react';
import type { CardAlignAction } from '../utils/cardAlignment.ts';

export interface MultiSelectAlignBarProps {
  selectedCount: number;
  pinnedSelectedCount: number;
  allSelectedPinned: boolean;
  onAlign: (action: CardAlignAction) => void;
  onTogglePinSelected: () => void;
  onClearSelection: () => void;
}

export function MultiSelectAlignBar({
  selectedCount,
  pinnedSelectedCount,
  allSelectedPinned,
  onAlign,
  onTogglePinSelected,
  onClearSelection,
}: MultiSelectAlignBarProps) {
  if (selectedCount < 2) return null;

  const canDistribute = selectedCount >= 3;
  const allLocked = pinnedSelectedCount === selectedCount;

  return (
    <div
      role="toolbar"
      aria-label="Multi-card alignment toolbar"
      className="pointer-events-auto absolute left-1/2 top-4 z-20 flex -translate-x-1/2 flex-wrap items-center gap-1.5 rounded-2xl border border-slate-700/90 bg-slate-900/95 px-3 py-1.5 text-slate-200 shadow-2xl backdrop-blur"
    >
      <span className="mr-1 inline-flex items-center gap-1.5 rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-xs font-semibold text-indigo-200">
        {selectedCount} selected
        {pinnedSelectedCount > 0 && (
          <span className="text-[10px] font-medium text-amber-300">
            ({pinnedSelectedCount} pinned)
          </span>
        )}
      </span>

      {/* Tidy Row / Column (evenly spaced with fixed or grid gap) */}
      <div className="flex items-center gap-1 border-l border-slate-700/80 pl-1.5">
        <button
          type="button"
          disabled={allLocked}
          onClick={() => onAlign('tidy_row')}
          title="Line up selected cards horizontally with equal spacing"
          aria-label="Tidy horizontal row"
          className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 transition hover:bg-indigo-600 hover:text-white disabled:opacity-40"
        >
          <Columns3 className="h-3.5 w-3.5" />
          Row
        </button>
        <button
          type="button"
          disabled={allLocked}
          onClick={() => onAlign('tidy_column')}
          title="Line up selected cards vertically with equal spacing"
          aria-label="Tidy vertical column"
          className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 transition hover:bg-indigo-600 hover:text-white disabled:opacity-40"
        >
          <Rows3 className="h-3.5 w-3.5" />
          Column
        </button>
      </div>

      {/* Edge & Center Align */}
      <div className="flex items-center gap-0.5 border-l border-slate-700/80 pl-1.5">
        <button
          type="button"
          disabled={allLocked}
          onClick={() => onAlign('align_left')}
          title="Align left edges"
          aria-label="Align left"
          className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
        >
          <AlignStartVertical className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={allLocked}
          onClick={() => onAlign('align_center_x')}
          title="Align horizontal centers"
          aria-label="Align center horizontally"
          className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
        >
          <AlignCenterVertical className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={allLocked}
          onClick={() => onAlign('align_right')}
          title="Align right edges"
          aria-label="Align right"
          className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
        >
          <AlignEndVertical className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={allLocked}
          onClick={() => onAlign('align_top')}
          title="Align top edges"
          aria-label="Align top"
          className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
        >
          <AlignStartHorizontal className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={allLocked}
          onClick={() => onAlign('align_middle_y')}
          title="Align vertical centers"
          aria-label="Align middle vertically"
          className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
        >
          <AlignCenterHorizontal className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={allLocked}
          onClick={() => onAlign('align_bottom')}
          title="Align bottom edges"
          aria-label="Align bottom"
          className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
        >
          <AlignEndHorizontal className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Even Distribution (endpoint-preserving) */}
      <div className="flex items-center gap-0.5 border-l border-slate-700/80 pl-1.5">
        <button
          type="button"
          disabled={!canDistribute || allLocked}
          onClick={() => onAlign('distribute_horizontal')}
          title={
            canDistribute
              ? 'Distribute horizontally between leftmost and rightmost cards'
              : 'Select at least 3 cards to distribute evenly'
          }
          aria-label="Distribute horizontally"
          className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
        >
          <AlignHorizontalDistributeCenter className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={!canDistribute || allLocked}
          onClick={() => onAlign('distribute_vertical')}
          title={
            canDistribute
              ? 'Distribute vertically between topmost and bottommost cards'
              : 'Select at least 3 cards to distribute evenly'
          }
          aria-label="Distribute vertically"
          className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
        >
          <AlignVerticalDistributeCenter className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Bulk Pin / Unpin */}
      <div className="flex items-center gap-1 border-l border-slate-700/80 pl-1.5">
        <button
          type="button"
          onClick={onTogglePinSelected}
          title={
            allSelectedPinned
              ? 'Unpin all selected cards'
              : 'Pin selected cards to lock their positions'
          }
          aria-label={allSelectedPinned ? 'Unpin selected cards' : 'Pin selected cards'}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition ${
            allSelectedPinned
              ? 'bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
              : 'bg-slate-800 text-slate-200 hover:bg-amber-600/80 hover:text-white'
          }`}
        >
          {allSelectedPinned ? (
            <>
              <PinOff className="h-3.5 w-3.5" />
              Unpin
            </>
          ) : (
            <>
              <Pin className="h-3.5 w-3.5" />
              Pin
            </>
          )}
        </button>
        <button
          type="button"
          onClick={onClearSelection}
          title="Clear selection"
          aria-label="Clear selection"
          className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
