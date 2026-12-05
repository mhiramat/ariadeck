import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Board, BoardGraph, Card } from '@ariadeck/core';
import { useBoardStore } from '../../store/useBoardStore.ts';
import { createDefaultLayoutSettings } from '../../utils/layoutSettings.ts';
import { AutoLayoutPopover } from '../AutoLayoutPopover.tsx';
import { MultiSelectAlignBar } from '../MultiSelectAlignBar.tsx';
import { CanvasQuickToolbar } from '../CanvasQuickToolbar.tsx';
import { InspectorPanel } from '../InspectorPanel.tsx';

const NOW = '2026-06-01T00:00:00.000Z';

const sampleBoard: Board = {
  id: 'board-1',
  title: 'Layout Demo',
  description: '',
  boardType: 'flow',
  createdAt: NOW,
  updatedAt: NOW,
  updatedByDeviceId: 'ariadeck-test',
  version: 1,
  deletedAt: null,
};

const sampleCard: Card = {
  id: 'card-1',
  boardId: 'board-1',
  title: 'Anchor Card',
  content: '',
  cardType: 'idea',
  status: 'todo',
  tags: [],
  posX: 100,
  posY: 100,
  isPinned: false,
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

describe('Layout, Pin, Undo/Redo, and Multi-Select Alignment UI', () => {
  beforeEach(() => {
    const graph: BoardGraph = {
      board: sampleBoard,
      cards: [sampleCard],
      edges: [],
      attachments: [],
    };
    useBoardStore.setState({
      boards: [sampleBoard],
      activeBoardId: sampleBoard.id,
      graph,
      selectedCardId: sampleCard.id,
      selectedCardIds: [sampleCard.id],
    });
  });

  it('renders AutoLayoutPopover and forwards grid, drag-snap, weight, reset, and apply actions', () => {
    const onChange = vi.fn();
    const onReset = vi.fn();
    const onApply = vi.fn();
    const onClose = vi.fn();
    const settings = createDefaultLayoutSettings();

    render(
      <AutoLayoutPopover
        open
        boardType="flat"
        pinnedCount={2}
        settings={settings}
        onChangeSettings={onChange}
        onResetSettings={onReset}
        onApply={onApply}
        onClose={onClose}
      />
    );

    expect(screen.getByRole('dialog', { name: 'Auto-Arrange Settings' })).toBeInTheDocument();
    expect(screen.getByText('2 pinned')).toBeInTheDocument();

    // Sample line previews are rendered next to every relationType label
    for (const rel of ['blocks', 'causes', 'relates_to', 'jump_back', 'custom']) {
      expect(document.querySelector(`[data-sample-line="${rel}"]`)).not.toBeNull();
    }

    fireEvent.click(screen.getByLabelText(/Grid Layout/i));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ gridMode: true })
    );

    fireEvent.click(screen.getByLabelText(/Snap Drag to Grid/i));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ snapDragToGrid: true })
    );

    const blocksSlider = screen.getByLabelText('Blocks link weight');
    fireEvent.change(blocksSlider, { target: { value: '2.5' } });
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        edgeWeights: expect.objectContaining({ blocks: 2.5 }),
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /Reset/i }));
    expect(onReset).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Apply Layout/i }));
    expect(onApply).toHaveBeenCalledTimes(1);
  });

  it('renders MultiSelectAlignBar only for 2+ cards and dispatches align/distribute/pin actions', () => {
    const onAlign = vi.fn();
    const onPin = vi.fn();
    const onClear = vi.fn();

    const { rerender } = render(
      <MultiSelectAlignBar
        selectedCount={1}
        pinnedSelectedCount={0}
        allSelectedPinned={false}
        onAlign={onAlign}
        onTogglePinSelected={onPin}
        onClearSelection={onClear}
      />
    );
    expect(screen.queryByRole('toolbar', { name: 'Multi-card alignment toolbar' })).toBeNull();

    // 2 selected: tidy/align enabled, distribute disabled
    rerender(
      <MultiSelectAlignBar
        selectedCount={2}
        pinnedSelectedCount={0}
        allSelectedPinned={false}
        onAlign={onAlign}
        onTogglePinSelected={onPin}
        onClearSelection={onClear}
      />
    );
    expect(screen.getByRole('button', { name: 'Distribute horizontally' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Tidy horizontal row' }));
    expect(onAlign).toHaveBeenCalledWith('tidy_row');

    // 3 selected: distribute enabled
    rerender(
      <MultiSelectAlignBar
        selectedCount={3}
        pinnedSelectedCount={1}
        allSelectedPinned={false}
        onAlign={onAlign}
        onTogglePinSelected={onPin}
        onClearSelection={onClear}
      />
    );
    expect(screen.getByText('(1 pinned)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Distribute vertically' }));
    expect(onAlign).toHaveBeenCalledWith('distribute_vertical');

    fireEvent.click(screen.getByRole('button', { name: 'Pin selected cards' }));
    expect(onPin).toHaveBeenCalledTimes(1);
  });

  it('exposes Undo/Redo buttons and Auto-Layout dialog trigger in CanvasQuickToolbar', () => {
    const onUndo = vi.fn();
    const onRedo = vi.fn();
    const onOpenAutoLayout = vi.fn();

    render(
      <CanvasQuickToolbar
        boardType="flow"
        flatEdgeDirection="directed"
        onFlatEdgeDirectionChange={vi.fn()}
        jumpBackMode={false}
        onToggleJumpBackMode={vi.fn()}
        onCreateCard={vi.fn()}
        onOpenAutoLayout={onOpenAutoLayout}
        layoutPopoverOpen={false}
        gridModeActive
        canUndo
        canRedo={false}
        onUndo={onUndo}
        onRedo={onRedo}
        hasCards
      />
    );

    const undoBtn = screen.getByRole('button', { name: 'Undo layout change' });
    const redoBtn = screen.getByRole('button', { name: 'Redo layout change' });
    expect(undoBtn).not.toBeDisabled();
    expect(redoBtn).toBeDisabled();

    fireEvent.click(undoBtn);
    expect(onUndo).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Auto-Layout/i }));
    expect(onOpenAutoLayout).toHaveBeenCalledTimes(1);
  });

  it('toggles card isPinned from InspectorPanel', () => {
    const updateCardSpy = vi.fn().mockResolvedValue(undefined);
    useBoardStore.setState({ updateCard: updateCardSpy });

    render(<InspectorPanel />);
    const pinBtn = screen.getByRole('button', { name: /^Pin$/i });
    expect(pinBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(pinBtn);
    expect(updateCardSpy).toHaveBeenCalledWith('card-1', { isPinned: true });
  });
});
