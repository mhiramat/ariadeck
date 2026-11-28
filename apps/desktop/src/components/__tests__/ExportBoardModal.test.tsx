import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Board, BoardGraph } from '@ariadeck/core';
import { useBoardStore } from '../../store/useBoardStore.ts';
import { ExportBoardModal } from '../ExportBoardModal.tsx';

const NOW = '2026-01-01T00:00:00.000Z';

const sampleBoard: Board = {
  id: 'board-1',
  title: 'Story Arc',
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

describe('ExportBoardModal', () => {
  const fetchExportMarkdown = vi.fn();
  const fetchExportMermaid = vi.fn();
  const fetchExportDot = vi.fn();
  const fetchExportSvg = vi.fn();
  const fetchExportPng = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    fetchExportMarkdown.mockResolvedValue({
      filename: 'ariadeck-story-arc.md',
      markdown: '# Story Arc\n',
    });
    fetchExportMermaid.mockResolvedValue({
      filename: 'ariadeck-story-arc.mmd',
      mermaid: 'flowchart LR\n  c1["Hero"]\n',
    });
    fetchExportDot.mockResolvedValue({
      filename: 'ariadeck-story-arc.dot',
      dot: 'digraph "Story Arc" {\n}\n',
    });
    fetchExportSvg.mockResolvedValue({
      filename: 'ariadeck-story-arc.svg',
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"></svg>',
      width: 600,
      height: 300,
    });
    fetchExportPng.mockResolvedValue({
      filename: 'ariadeck-story-arc.png',
      mimeType: 'image/png' as const,
      width: 1200,
      height: 600,
      base64: 'iVBORw0KGgo=',
    });

    useBoardStore.setState({
      boards: [sampleBoard],
      activeBoardId: sampleBoard.id,
      graph: sampleGraph,
      viewMode: 'graph',
      exportModalOpen: true,
      toasts: [],
      fetchExportMarkdown,
      fetchExportMermaid,
      fetchExportDot,
      fetchExportSvg,
      fetchExportPng,
    });
  });

  it('previews Markdown by default and switches across Mermaid, Graphviz, SVG, and PNG formats', async () => {
    render(<ExportBoardModal />);

    expect(screen.getByRole('dialog', { name: 'Export Board' })).toBeInTheDocument();

    await waitFor(() => {
      expect(fetchExportMarkdown).toHaveBeenCalledWith({
        includeTranscripts: true,
        includeMermaid: false,
      });
      expect(screen.getByTestId('export-text-preview')).toHaveTextContent('# Story Arc');
    });

    // Toggle Mermaid embedding inside Markdown
    fireEvent.click(screen.getByLabelText('Embed Mermaid diagram'));
    await waitFor(() => {
      expect(fetchExportMarkdown).toHaveBeenLastCalledWith({
        includeTranscripts: true,
        includeMermaid: true,
      });
    });

    // Switch to Mermaid tab
    fireEvent.click(screen.getByRole('tab', { name: /Mermaid/i }));
    await waitFor(() => {
      expect(fetchExportMermaid).toHaveBeenCalledWith({
        direction: 'LR',
        groupByStep: false,
        includeStyles: true,
        includeStatus: false,
      });
      expect(screen.getByTestId('export-text-preview')).toHaveTextContent('flowchart LR');
    });

    // Switch to Graphviz DOT tab and enable preservePositions
    fireEvent.click(screen.getByRole('tab', { name: /Graphviz/i }));
    await waitFor(() => {
      expect(fetchExportDot).toHaveBeenCalled();
      expect(screen.getByTestId('export-text-preview')).toHaveTextContent('digraph "Story Arc"');
    });
    fireEvent.click(screen.getByLabelText(/Preserve canvas positions/i));
    await waitFor(() => {
      expect(fetchExportDot).toHaveBeenLastCalledWith(
        expect.objectContaining({ preservePositions: true })
      );
    });

    // Switch to SVG tab
    fireEvent.click(screen.getByRole('tab', { name: /SVG/i }));
    await waitFor(() => {
      expect(fetchExportSvg).toHaveBeenCalledWith(
        expect.objectContaining({ view: 'graph', theme: 'dark', embedImages: true })
      );
      expect(screen.getByText('600 × 300 px')).toBeInTheDocument();
    });

    // Switch to PNG tab and change scale to 3x
    fireEvent.click(screen.getByRole('tab', { name: /PNG/i }));
    await waitFor(() => {
      expect(fetchExportPng).toHaveBeenCalledWith(expect.objectContaining({ scale: 2 }));
      expect(screen.getByText('1200 × 600 px')).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText('Resolution Scale'), { target: { value: '3' } });
    await waitFor(() => {
      expect(fetchExportPng).toHaveBeenLastCalledWith(expect.objectContaining({ scale: 3 }));
    });
  });

  it('closes when the close button is clicked', async () => {
    render(<ExportBoardModal />);
    await waitFor(() => expect(fetchExportMarkdown).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Close export modal' }));
    expect(useBoardStore.getState().exportModalOpen).toBe(false);
  });
});
