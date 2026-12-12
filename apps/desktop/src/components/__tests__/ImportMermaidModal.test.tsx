import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Board, BoardGraph } from '@ariadeck/core';
import { useBoardStore } from '../../store/useBoardStore.ts';
import { AppHeader } from '../AppHeader.tsx';
import { ImportMermaidModal } from '../ImportMermaidModal.tsx';

const NOW = '2026-01-01T00:00:00.000Z';

const sampleBoard: Board = {
  id: 'board-1',
  title: 'Current Flow',
  description: '',
  boardType: 'flow',
  createdAt: NOW,
  updatedAt: NOW,
  updatedByDeviceId: 'ariadeck-test',
  version: 1,
  deletedAt: null,
};

const sampleGraph: BoardGraph = {
  board: sampleBoard,
  cards: [],
  edges: [],
  attachments: [],
};

describe('ImportMermaidModal', () => {
  const importMermaid = vi.fn();
  const pushToast = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    importMermaid.mockResolvedValue({
      graph: sampleGraph,
      importedCardIds: ['c1', 'c2'],
      importedEdgeIds: ['e1'],
      warnings: [],
      boardType: 'flow',
      direction: 'LR',
      mode: 'create',
    });

    useBoardStore.setState({
      boards: [sampleBoard],
      activeBoardId: sampleBoard.id,
      graph: sampleGraph,
      viewMode: 'graph',
      importMermaidModalOpen: true,
      toasts: [],
      importMermaid,
      pushToast,
    });
  });

  it('shows live preview counts, warnings, and submits a new board import', async () => {
    render(<ImportMermaidModal />);

    expect(screen.getByRole('dialog', { name: 'Import Mermaid' })).toBeInTheDocument();

    const importBtn = screen.getByRole('button', { name: 'Import Board' });
    expect(importBtn).toBeDisabled();

    const textarea = screen.getByLabelText('Mermaid source text');
    fireEvent.change(textarea, {
      target: {
        value: 'flowchart LR\n  A[Start] --> B[End]\n  B -->|loop| A',
      },
    });

    const preview = screen.getByTestId('mermaid-import-preview');
    expect(preview).toHaveTextContent('Start');
    expect(preview).toHaveTextContent('End');
    expect(preview).toHaveTextContent('Warnings (1)');
    expect(preview).toHaveTextContent('Converted cyclic edge');
    expect(importBtn).not.toBeDisabled();

    fireEvent.change(screen.getByLabelText('Board Title'), {
      target: { value: 'Release Flow' },
    });
    fireEvent.change(screen.getByLabelText('Default Card Type'), {
      target: { value: 'task' },
    });

    fireEvent.click(importBtn);

    await waitFor(() => {
      expect(importMermaid).toHaveBeenCalledWith(
        'flowchart LR\n  A[Start] --> B[End]\n  B -->|loop| A',
        {
          title: 'Release Flow',
          boardType: 'auto',
          defaultCardType: 'task',
        }
      );
    });
  });

  it('disables submit and shows an error alert for invalid Mermaid input', () => {
    render(<ImportMermaidModal />);

    fireEvent.change(screen.getByLabelText('Mermaid source text'), {
      target: { value: 'sequenceDiagram\n  Alice->>Bob: Hi' },
    });

    expect(screen.getByRole('alert')).toHaveTextContent('No valid Mermaid flowchart');
    expect(screen.getByRole('button', { name: 'Import Board' })).toBeDisabled();
  });

  it('supports appending to the current board and switching between multiple Markdown blocks', async () => {
    render(<ImportMermaidModal />);

    const markdown = [
      '```mermaid',
      'flowchart LR',
      '  A[Block One] --> B[Done One]',
      '```',
      '',
      '```mermaid',
      'graph TD',
      '  X[Block Two] <--> Y[Done Two]',
      '```',
    ].join('\n');

    fireEvent.change(screen.getByLabelText('Mermaid source text'), {
      target: { value: markdown },
    });

    // Switch to block #2
    const blockSelect = screen.getByLabelText(/Mermaid Block/);
    fireEvent.change(blockSelect, { target: { value: '1' } });
    expect(screen.getByTestId('mermaid-import-preview')).toHaveTextContent('Block Two');

    // Switch destination to Append to Current (which is a flow board -> warns about bidirectional edge)
    fireEvent.click(screen.getByRole('button', { name: 'Append to Current' }));
    expect(screen.getByTestId('mermaid-import-preview')).toHaveTextContent(
      'Converted bidirectional edge'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Append to Board' }));

    await waitFor(() => {
      expect(importMermaid).toHaveBeenCalledWith(markdown, {
        targetBoardId: sampleBoard.id,
        defaultCardType: 'idea',
        blockIndex: 1,
      });
    });
  });

  it('loads a .mmd file into the editor and opens from the AppHeader brand menu', async () => {
    useBoardStore.setState({ importMermaidModalOpen: false });
    render(
      <>
        <AppHeader />
        <ImportMermaidModal />
      </>
    );

    // Open brand menu and click Import Mermaid...
    fireEvent.click(screen.getByRole('button', { name: /Ariadeck/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Import Mermaid...' }));

    expect(screen.getByRole('dialog', { name: 'Import Mermaid' })).toBeInTheDocument();

    const fileInput = screen.getByLabelText('Upload Mermaid or Markdown file') as HTMLInputElement;
    const file = new File(['flowchart LR\n  S[Start] --> F[Finish]'], 'pipeline.mmd', {
      type: 'text/plain',
    });
    // Ensure File.text() works in jsdom
    Object.defineProperty(file, 'text', {
      value: () => Promise.resolve('flowchart LR\n  S[Start] --> F[Finish]'),
    });

    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText('Loaded: pipeline.mmd')).toBeInTheDocument();
      expect(screen.getByLabelText('Board Title')).toHaveValue('pipeline');
      expect(screen.getByTestId('mermaid-import-preview')).toHaveTextContent('Finish');
    });
  });
});
