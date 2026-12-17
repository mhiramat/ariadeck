import { useMemo, useState, type FormEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDownUp,
  Check,
  Copy,
  FolderKanban,
  Pencil,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_PROJECT_ID,
  type Board,
  type BoardSortBy,
  type BoardType,
} from '@ariadeck/core';
import {
  getBoardProjectId,
  isBoardVisibleInProject,
  useBoardStore,
} from '../store/useBoardStore.ts';

export function BoardListPanel() {
  const boardListOpen = useBoardStore((s) => s.boardListOpen);
  const setBoardListOpen = useBoardStore((s) => s.setBoardListOpen);
  const projects = useBoardStore((s) => s.projects);
  const activeProjectId = useBoardStore((s) => s.activeProjectId);
  const selectProject = useBoardStore((s) => s.selectProject);
  const setProjectModalOpen = useBoardStore((s) => s.setProjectModalOpen);
  const boards = useBoardStore((s) => s.boards);
  const activeBoardId = useBoardStore((s) => s.activeBoardId);
  const boardSearchQuery = useBoardStore((s) => s.boardSearchQuery);
  const setBoardSearchQuery = useBoardStore((s) => s.setBoardSearchQuery);
  const boardTypeFilter = useBoardStore((s) => s.boardTypeFilter);
  const setBoardTypeFilter = useBoardStore((s) => s.setBoardTypeFilter);
  const showArchivedBoards = useBoardStore((s) => s.showArchivedBoards);
  const setShowArchivedBoards = useBoardStore((s) => s.setShowArchivedBoards);
  const boardSortBy = useBoardStore((s) => s.boardSortBy);
  const setBoardSortBy = useBoardStore((s) => s.setBoardSortBy);
  const boardSortOrder = useBoardStore((s) => s.boardSortOrder);
  const setBoardSortOrder = useBoardStore((s) => s.setBoardSortOrder);
  const selectBoard = useBoardStore((s) => s.selectBoard);
  const createBoard = useBoardStore((s) => s.createBoard);
  const updateBoard = useBoardStore((s) => s.updateBoard);
  const duplicateBoard = useBoardStore((s) => s.duplicateBoard);
  const archiveBoard = useBoardStore((s) => s.archiveBoard);
  const deleteBoard = useBoardStore((s) => s.deleteBoard);

  const [editingBoardId, setEditingBoardId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editProjectId, setEditProjectId] = useState(DEFAULT_PROJECT_ID);
  const [initialEditProjectId, setInitialEditProjectId] = useState(DEFAULT_PROJECT_ID);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newBoardType, setNewBoardType] = useState<BoardType>('flow');
  const [newBoardProjectId, setNewBoardProjectId] = useState(DEFAULT_PROJECT_ID);

  const projectById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const archivedCountInScope = useMemo(
    () =>
      boards.filter(
        (b) =>
          Boolean(b.isArchived) &&
          (activeProjectId === 'all' || getBoardProjectId(b) === activeProjectId)
      ).length,
    [boards, activeProjectId]
  );

  const filteredBoards = useMemo(() => {
    const q = boardSearchQuery.trim().toLowerCase();
    const dir = boardSortOrder === 'desc' ? -1 : 1;
    const list = boards.filter((board) => {
      if (!isBoardVisibleInProject(board, activeProjectId, showArchivedBoards)) {
        return false;
      }
      if (boardTypeFilter !== 'all' && (board.boardType ?? 'flow') !== boardTypeFilter) {
        return false;
      }
      if (q) {
        const matchesTitle = board.title.toLowerCase().includes(q);
        const matchesDesc = board.description.toLowerCase().includes(q);
        if (!matchesTitle && !matchesDesc) {
          return false;
        }
      }
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (boardSortBy === 'title') {
        cmp = a.title.localeCompare(b.title);
      } else if (boardSortBy === 'createdAt') {
        cmp = a.createdAt.localeCompare(b.createdAt);
      } else {
        cmp = a.updatedAt.localeCompare(b.updatedAt);
      }
      if (cmp === 0) {
        cmp = a.createdAt.localeCompare(b.createdAt);
      }
      return cmp * dir;
    });
    return list;
  }, [
    boards,
    activeProjectId,
    showArchivedBoards,
    boardTypeFilter,
    boardSearchQuery,
    boardSortBy,
    boardSortOrder,
  ]);

  if (!boardListOpen) {
    return null;
  }

  const startEditing = (board: Board) => {
    const projId = getBoardProjectId(board);
    setEditingBoardId(board.id);
    setEditTitle(board.title);
    setEditDescription(board.description);
    setEditProjectId(projId);
    setInitialEditProjectId(projId);
    setConfirmDeleteId(null);
  };

  const cancelEditing = () => {
    setEditingBoardId(null);
    setEditTitle('');
    setEditDescription('');
  };

  const handleSaveEdit = async (e: FormEvent, boardId: string) => {
    e.preventDefault();
    const trimmed = editTitle.trim();
    if (!trimmed) return;
    const patch: {
      title: string;
      description: string;
      projectId?: string;
    } = {
      title: trimmed,
      description: editDescription.trim(),
    };
    if (editProjectId !== initialEditProjectId) {
      patch.projectId = editProjectId;
    }
    await updateBoard(boardId, patch);
    cancelEditing();
  };

  const handleCreateBoard = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    if (activeProjectId === 'all') {
      await createBoard(trimmed, newDescription.trim(), newBoardType, newBoardProjectId);
    } else {
      await createBoard(trimmed, newDescription.trim(), newBoardType);
    }
    setNewTitle('');
    setNewDescription('');
    setNewBoardType('flow');
  };

  const activeProject =
    activeProjectId === 'all' ? null : (projectById.get(activeProjectId) ?? null);

  return (
    <aside
      aria-label="Board list"
      className="flex h-full w-80 shrink-0 flex-col border-r border-slate-800 bg-slate-900/95 text-slate-100 shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <FolderKanban className="h-4 w-4 text-indigo-400" />
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Boards ({filteredBoards.length})
          </span>
        </div>
        <button
          type="button"
          onClick={() => setBoardListOpen(false)}
          aria-label="Close board list"
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Project Scope & Maintenance Controls */}
      <div className="space-y-2 border-b border-slate-800 p-3">
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Filter by project"
            value={activeProjectId}
            onChange={(e) => void selectProject(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-100 outline-none focus:border-indigo-500"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="all">All Projects</option>
          </select>
          <button
            type="button"
            onClick={() => setProjectModalOpen(true)}
            aria-label="Manage projects"
            title="Manage projects"
            className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:border-indigo-500 hover:text-white"
          >
            <Settings2 className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            aria-label="Search boards"
            placeholder="Search boards..."
            value={boardSearchQuery}
            onChange={(e) => setBoardSearchQuery(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-7 text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
          {boardSearchQuery && (
            <button
              type="button"
              aria-label="Clear board search"
              onClick={() => setBoardSearchQuery('')}
              className="absolute right-2 top-1.5 rounded p-0.5 text-slate-400 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[10px]">
            {(['all', 'flow', 'flat'] as const).map((typeOpt) => (
              <button
                key={typeOpt}
                type="button"
                onClick={() => setBoardTypeFilter(typeOpt)}
                className={`rounded-md px-2 py-0.5 font-medium capitalize transition ${
                  boardTypeFilter === typeOpt
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {typeOpt}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <select
              aria-label="Sort boards"
              value={boardSortBy}
              onChange={(e) => setBoardSortBy(e.target.value as BoardSortBy)}
              className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-200 outline-none"
            >
              <option value="updatedAt">Updated</option>
              <option value="createdAt">Created</option>
              <option value="title">Title</option>
            </select>
            <button
              type="button"
              aria-label="Toggle sort order"
              title={`Sort order: ${boardSortOrder.toUpperCase()}`}
              onClick={() =>
                setBoardSortOrder(boardSortOrder === 'desc' ? 'asc' : 'desc')
              }
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:text-white"
            >
              <ArrowDownUp className="h-3 w-3" />
            </button>
          </div>
        </div>

        <button
          type="button"
          aria-label="Toggle archived boards"
          onClick={() => setShowArchivedBoards(!showArchivedBoards)}
          className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1 text-[11px] transition ${
            showArchivedBoards
              ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
              : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <Archive className="h-3 w-3" />
            Show archived boards
          </span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
            {archivedCountInScope}
          </span>
        </button>
      </div>

      {/* Board Items */}
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {filteredBoards.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400">
            No matching boards.
          </div>
        ) : (
          filteredBoards.map((board) => {
            const isActive = board.id === activeBoardId;
            const isEditing = editingBoardId === board.id;
            const isConfirmingDelete = confirmDeleteId === board.id;
            const boardProject = projectById.get(getBoardProjectId(board));

            if (isEditing) {
              return (
                <form
                  key={board.id}
                  onSubmit={(e) => void handleSaveEdit(e, board.id)}
                  className="space-y-2 rounded-lg border border-indigo-500 bg-slate-950 p-2.5"
                >
                  <input
                    type="text"
                    aria-label="Board title"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    autoFocus
                    className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-white outline-none focus:border-indigo-500"
                  />
                  <textarea
                    aria-label="Board description"
                    rows={2}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    placeholder="Optional description..."
                    className="w-full resize-none rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 outline-none focus:border-indigo-500"
                  />
                  {projects.length > 1 && (
                    <select
                      aria-label="Board project"
                      value={editProjectId}
                      onChange={(e) => setEditProjectId(e.target.value)}
                      className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 outline-none focus:border-indigo-500"
                    >
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          Project: {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={cancelEditing}
                      className="rounded px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500"
                    >
                      <Check className="h-3 w-3" />
                      Save
                    </button>
                  </div>
                </form>
              );
            }

            return (
              <div
                key={board.id}
                onClick={() => void selectBoard(board.id)}
                className={`group cursor-pointer rounded-lg border p-2.5 transition ${
                  isActive
                    ? 'border-indigo-500/70 bg-indigo-600/15'
                    : 'border-slate-800 bg-slate-950/60 hover:border-slate-700 hover:bg-slate-800/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-xs font-semibold text-slate-100">
                        {board.title}
                      </p>
                      <span
                        className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold uppercase ${
                          (board.boardType ?? 'flow') === 'flat'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-indigo-500/20 text-indigo-300'
                        }`}
                      >
                        {board.boardType ?? 'flow'}
                      </span>
                      {board.isArchived && (
                        <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-semibold uppercase text-amber-300">
                          archived
                        </span>
                      )}
                    </div>
                    {activeProjectId === 'all' && boardProject && (
                      <div className="mt-1 flex items-center gap-1 text-[10px] text-slate-400">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: boardProject.color ?? '#64748b' }}
                        />
                        <span className="truncate">{boardProject.name}</span>
                      </div>
                    )}
                    {board.description && (
                      <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-400">
                        {board.description}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void duplicateBoard(board.id);
                      }}
                      aria-label={`Duplicate ${board.title}`}
                      title="Duplicate board"
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void archiveBoard(board.id, !board.isArchived);
                      }}
                      aria-label={
                        board.isArchived
                          ? `Restore ${board.title}`
                          : `Archive ${board.title}`
                      }
                      title={board.isArchived ? 'Restore board' : 'Archive board'}
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-amber-300"
                    >
                      {board.isArchived ? (
                        <ArchiveRestore className="h-3 w-3" />
                      ) : (
                        <Archive className="h-3 w-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        startEditing(board);
                      }}
                      aria-label={`Rename ${board.title}`}
                      title="Edit board"
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDeleteId(isConfirmingDelete ? null : board.id);
                      }}
                      aria-label={`Delete ${board.title}`}
                      title="Delete board"
                      className="rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {isConfirmingDelete && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="mt-2 space-y-2 rounded border border-rose-500/40 bg-rose-950/40 p-2"
                  >
                    <p className="text-[11px] text-rose-200">
                      Delete &ldquo;{board.title}&rdquo;? This cannot be undone from the UI.
                    </p>
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded px-2 py-0.5 text-[11px] text-slate-300 hover:text-white"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          void deleteBoard(board.id);
                        }}
                        className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-500"
                      >
                        Confirm Delete
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Create New Board */}
      <form
        onSubmit={(e) => void handleCreateBoard(e)}
        className="space-y-2 border-t border-slate-800 p-3"
      >
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-medium text-slate-400">Create New Board</p>
          {activeProject && (
            <span className="truncate text-[10px] text-slate-400">
              in {activeProject.name}
            </span>
          )}
        </div>
        {activeProjectId === 'all' && projects.length > 0 && (
          <select
            aria-label="New board project"
            value={newBoardProjectId}
            onChange={(e) => setNewBoardProjectId(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 outline-none focus:border-indigo-500"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                Project: {p.name}
              </option>
            ))}
          </select>
        )}
        <input
          type="text"
          aria-label="New board title"
          placeholder="Board title..."
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-white outline-none focus:border-indigo-500"
        />
        <input
          type="text"
          aria-label="New board description"
          placeholder="Description (optional)"
          value={newDescription}
          onChange={(e) => setNewDescription(e.target.value)}
          className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500"
        />
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setNewBoardType('flow')}
            className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
              newBoardType === 'flow'
                ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
                : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            Flow (Timeline)
          </button>
          <button
            type="button"
            onClick={() => setNewBoardType('flat')}
            className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
              newBoardType === 'flat'
                ? 'border-emerald-500 bg-emerald-600/20 text-emerald-200'
                : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            Flat (Network)
          </button>
        </div>
        <button
          type="submit"
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Board
        </button>
      </form>
    </aside>
  );
}
