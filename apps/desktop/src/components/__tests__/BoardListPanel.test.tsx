import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DEFAULT_PROJECT_ID, type Board, type Project } from '@ariadeck/core';
import { useBoardStore } from '../../store/useBoardStore.ts';
import { BoardListPanel } from '../BoardListPanel.tsx';

const NOW = '2026-01-01T00:00:00.000Z';

const projects: Project[] = [
  {
    id: DEFAULT_PROJECT_ID,
    name: 'Default',
    description: 'Default project',
    color: null,
    sortOrder: 0,
    createdAt: NOW,
    updatedAt: NOW,
    updatedByDeviceId: 'ariadeck-test',
    version: 1,
    deletedAt: null,
  },
  {
    id: 'proj-2',
    name: 'Novel Repo',
    description: 'Fiction workspace',
    color: '#10b981',
    sortOrder: 1,
    createdAt: NOW,
    updatedAt: NOW,
    updatedByDeviceId: 'ariadeck-test',
    version: 1,
    deletedAt: null,
  },
];

const boards: Board[] = [
  {
    id: 'board-1',
    projectId: DEFAULT_PROJECT_ID,
    title: 'Product Roadmap',
    description: 'Q2 engineering deliverables',
    boardType: 'flow',
    isArchived: false,
    createdAt: NOW,
    updatedAt: NOW,
    updatedByDeviceId: 'ariadeck-test',
    version: 1,
    deletedAt: null,
  },
  {
    id: 'board-2',
    projectId: DEFAULT_PROJECT_ID,
    title: 'Story Plot',
    description: 'Chapter outline',
    boardType: 'flat',
    isArchived: false,
    createdAt: NOW,
    updatedAt: NOW,
    updatedByDeviceId: 'ariadeck-test',
    version: 1,
    deletedAt: null,
  },
  {
    id: 'board-3',
    projectId: DEFAULT_PROJECT_ID,
    title: 'Archived Ideas',
    description: 'Old notes',
    boardType: 'flow',
    isArchived: true,
    createdAt: NOW,
    updatedAt: NOW,
    updatedByDeviceId: 'ariadeck-test',
    version: 1,
    deletedAt: null,
  },
];

describe('BoardListPanel', () => {
  beforeEach(() => {
    useBoardStore.setState({
      projects,
      activeProjectId: DEFAULT_PROJECT_ID,
      boards,
      activeBoardId: 'board-1',
      boardListOpen: true,
      boardSearchQuery: '',
      boardTypeFilter: 'all',
      showArchivedBoards: false,
      boardSortBy: 'updatedAt',
      boardSortOrder: 'desc',
    });
  });

  it('lists active boards for the active project and switches active board on click', () => {
    const selectBoardSpy = vi.fn().mockResolvedValue(undefined);
    useBoardStore.setState({ selectBoard: selectBoardSpy });

    render(<BoardListPanel />);

    expect(screen.getByText('Boards (2)')).toBeInTheDocument();
    expect(screen.getByText('Product Roadmap')).toBeInTheDocument();
    expect(screen.getByText('Story Plot')).toBeInTheDocument();
    expect(screen.queryByText('Archived Ideas')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Story Plot'));
    expect(selectBoardSpy).toHaveBeenCalledWith('board-2');
  });

  it('renames a board inline, updates description, and moves project when changed', async () => {
    const updateBoardSpy = vi.fn().mockResolvedValue(boards[0]);
    useBoardStore.setState({ updateBoard: updateBoardSpy });

    render(<BoardListPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Rename Product Roadmap' }));

    const titleInput = screen.getByLabelText('Board title');
    const descInput = screen.getByLabelText('Board description');
    fireEvent.change(titleInput, { target: { value: 'Q3 Roadmap' } });
    fireEvent.change(descInput, { target: { value: 'Updated scope' } });

    fireEvent.click(screen.getByRole('button', { name: /Save/i }));

    await waitFor(() => {
      expect(updateBoardSpy).toHaveBeenCalledWith('board-1', {
        title: 'Q3 Roadmap',
        description: 'Updated scope',
      });
    });

    // Edit again and move board to Novel Repo
    fireEvent.click(screen.getByRole('button', { name: 'Rename Product Roadmap' }));
    fireEvent.change(screen.getByLabelText('Board project'), {
      target: { value: 'proj-2' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save/i }));

    await waitFor(() => {
      expect(updateBoardSpy).toHaveBeenLastCalledWith('board-1', {
        title: 'Product Roadmap',
        description: 'Q2 engineering deliverables',
        projectId: 'proj-2',
      });
    });
  });

  it('creates a new board and requires confirmation before deleting an existing board', async () => {
    const createBoardSpy = vi.fn().mockResolvedValue(boards[0]);
    const deleteBoardSpy = vi.fn().mockResolvedValue(undefined);
    useBoardStore.setState({
      createBoard: createBoardSpy,
      deleteBoard: deleteBoardSpy,
    });

    render(<BoardListPanel />);

    fireEvent.change(screen.getByLabelText('New board title'), {
      target: { value: 'Research Notes' },
    });
    fireEvent.change(screen.getByLabelText('New board description'), {
      target: { value: 'Literature links' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add Board/i }));

    await waitFor(() => {
      expect(createBoardSpy).toHaveBeenCalledWith('Research Notes', 'Literature links', 'flow');
    });

    // First click opens confirmation without calling deleteBoard
    fireEvent.click(screen.getByRole('button', { name: 'Delete Story Plot' }));
    expect(deleteBoardSpy).not.toHaveBeenCalled();

    // Cancel dismisses confirmation
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(deleteBoardSpy).not.toHaveBeenCalled();

    // Confirm Delete executes deletion
    fireEvent.click(screen.getByRole('button', { name: 'Delete Story Plot' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    expect(deleteBoardSpy).toHaveBeenCalledWith('board-2');
  });

  it('supports search, type filter, archived toggle, duplicate, and archive/restore actions', () => {
    const duplicateBoardSpy = vi.fn().mockResolvedValue(null);
    const archiveBoardSpy = vi.fn().mockResolvedValue(boards[0]);
    useBoardStore.setState({
      duplicateBoard: duplicateBoardSpy,
      archiveBoard: archiveBoardSpy,
    });

    render(<BoardListPanel />);

    // Search filters boards
    fireEvent.change(screen.getByLabelText('Search boards'), { target: { value: 'Story' } });
    expect(screen.queryByText('Product Roadmap')).not.toBeInTheDocument();
    expect(screen.getByText('Story Plot')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear board search' }));
    expect(screen.getByText('Product Roadmap')).toBeInTheDocument();

    // Type filter
    fireEvent.click(screen.getByRole('button', { name: 'flat' }));
    expect(screen.queryByText('Product Roadmap')).not.toBeInTheDocument();
    expect(screen.getByText('Story Plot')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'all' }));

    // Duplicate and Archive
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate Product Roadmap' }));
    expect(duplicateBoardSpy).toHaveBeenCalledWith('board-1');

    fireEvent.click(screen.getByRole('button', { name: 'Archive Product Roadmap' }));
    expect(archiveBoardSpy).toHaveBeenCalledWith('board-1', true);

    // Toggle archived boards on and restore
    fireEvent.click(screen.getByRole('button', { name: 'Toggle archived boards' }));
    expect(screen.getByText('Archived Ideas')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Restore Archived Ideas' }));
    expect(archiveBoardSpy).toHaveBeenCalledWith('board-3', false);
  });
});
