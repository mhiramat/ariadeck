import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  Copy,
  Download,
  FolderKanban,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_PROJECT_ID,
  PROJECT_COLOR_PRESETS,
  type BoardType,
  type Project,
} from '@ariadeck/core';
import {
  getMobileBoardProjectId,
  isMobileBoardInProject,
  useMobileStore,
} from '../store/useMobileStore.ts';

export function MobileBoardManagerModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const projects = useMobileStore((s) => s.projects);
  const activeProjectId = useMobileStore((s) => s.activeProjectId);
  const selectProject = useMobileStore((s) => s.selectProject);
  const createProject = useMobileStore((s) => s.createProject);
  const updateProject = useMobileStore((s) => s.updateProject);
  const deleteProject = useMobileStore((s) => s.deleteProject);
  const boards = useMobileStore((s) => s.boards);
  const activeBoardId = useMobileStore((s) => s.activeBoardId);
  const selectBoard = useMobileStore((s) => s.selectBoard);
  const createBoard = useMobileStore((s) => s.createBoard);
  const moveBoardToProject = useMobileStore((s) => s.moveBoardToProject);
  const duplicateBoard = useMobileStore((s) => s.duplicateBoard);
  const archiveBoard = useMobileStore((s) => s.archiveBoard);
  const deleteBoard = useMobileStore((s) => s.deleteBoard);
  const exportProjectJson = useMobileStore((s) => s.exportProjectJson);
  const importProjectJson = useMobileStore((s) => s.importProjectJson);
  const boardSearchQuery = useMobileStore((s) => s.boardSearchQuery);
  const setBoardSearchQuery = useMobileStore((s) => s.setBoardSearchQuery);
  const showArchivedBoards = useMobileStore((s) => s.showArchivedBoards);
  const setShowArchivedBoards = useMobileStore((s) => s.setShowArchivedBoards);

  const [tab, setTab] = useState<'projects' | 'boards'>('projects');
  const [newProjName, setNewProjName] = useState('');
  const [newProjColor, setNewProjColor] = useState<string>(PROJECT_COLOR_PRESETS[0]);
  const [editingProjId, setEditingProjId] = useState<string | null>(null);
  const [editProjName, setEditProjName] = useState('');
  const [confirmDeleteProjId, setConfirmDeleteProjId] = useState<string | null>(null);
  const [reassignProjId, setReassignProjId] = useState(DEFAULT_PROJECT_ID);

  const [newBoardTitle, setNewBoardTitle] = useState('');
  const [newBoardType, setNewBoardType] = useState<BoardType>('flow');
  const [confirmDeleteBoardId, setConfirmDeleteBoardId] = useState<string | null>(null);

  const importFileRef = useRef<HTMLInputElement>(null);

  const visibleBoards = useMemo(() => {
    const q = boardSearchQuery.trim().toLowerCase();
    return boards.filter((b) => {
      if (!isMobileBoardInProject(b, activeProjectId, showArchivedBoards)) {
        return false;
      }
      if (q && !b.title.toLowerCase().includes(q) && !b.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [boards, activeProjectId, showArchivedBoards, boardSearchQuery]);

  if (!open) {
    return null;
  }

  const countForProject = (pid: string) =>
    boards.filter((b) => getMobileBoardProjectId(b) === pid && !b.isArchived).length;

  const handleCreateProject = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newProjName.trim();
    if (!trimmed) return;
    await createProject({ name: trimmed, color: newProjColor });
    setNewProjName('');
  };

  const handleSaveProjectEdit = async (e: FormEvent, project: Project) => {
    e.preventDefault();
    const trimmed = editProjName.trim();
    if (!trimmed) return;
    await updateProject(project.id, { name: trimmed });
    setEditingProjId(null);
  };

  const handleImportProjectFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    await importProjectJson(text);
  };

  const handleCreateBoard = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newBoardTitle.trim();
    if (!trimmed) return;
    await createBoard(trimmed, newBoardType);
    setNewBoardTitle('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Project and Board Manager"
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-3 sm:items-center"
    >
      <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <FolderKanban className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-bold text-white">Projects &amp; Boards</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close manager"
            className="rounded p-1 text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 border-b border-slate-800 bg-slate-950/60 p-1 text-xs">
          <button
            type="button"
            onClick={() => setTab('projects')}
            className={`rounded-lg py-1.5 font-semibold transition ${
              tab === 'projects'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Projects ({projects.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('boards')}
            className={`rounded-lg py-1.5 font-semibold transition ${
              tab === 'boards'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Boards ({visibleBoards.length})
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {tab === 'projects' ? (
            <>
              <form
                onSubmit={(e) => void handleCreateProject(e)}
                className="space-y-2 rounded-xl border border-slate-800 bg-slate-950 p-3"
              >
                <input
                  type="text"
                  aria-label="Mobile new project name"
                  placeholder="New project name..."
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white outline-none focus:border-indigo-500"
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {PROJECT_COLOR_PRESETS.slice(0, 6).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        aria-label={`Mobile project color ${preset}`}
                        onClick={() => setNewProjColor(preset)}
                        style={{ backgroundColor: preset }}
                        className={`h-4 w-4 rounded-full ${
                          newProjColor === preset ? 'ring-2 ring-white' : 'opacity-75'
                        }`}
                      />
                    ))}
                  </div>
                  <button
                    type="submit"
                    disabled={!newProjName.trim()}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Project
                  </button>
                </div>
              </form>

              <button
                type="button"
                onClick={() => {
                  void selectProject('all');
                  onClose();
                }}
                className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-xs font-medium ${
                  activeProjectId === 'all'
                    ? 'border-indigo-500 bg-indigo-600/20 text-white'
                    : 'border-slate-800 bg-slate-950/60 text-slate-300'
                }`}
              >
                <span>All Projects</span>
                <span className="text-[11px] text-slate-400">
                  {boards.filter((b) => !b.isArchived).length} active
                </span>
              </button>

              {projects.map((project) => {
                const isActive = activeProjectId === project.id;
                const isDefault = project.id === DEFAULT_PROJECT_ID;
                const isEditing = editingProjId === project.id;
                const isConfirmingDel = confirmDeleteProjId === project.id;

                return (
                  <div
                    key={project.id}
                    className={`rounded-xl border p-3 ${
                      isActive
                        ? 'border-indigo-500/70 bg-indigo-600/15'
                        : 'border-slate-800 bg-slate-950/60'
                    }`}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => void handleSaveProjectEdit(e, project)}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          aria-label="Mobile edit project name"
                          value={editProjName}
                          onChange={(e) => setEditProjName(e.target.value)}
                          autoFocus
                          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-white outline-none"
                        />
                        <button
                          type="submit"
                          className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white"
                        >
                          Save
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            void selectProject(project.id);
                            onClose();
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: project.color ?? '#64748b' }}
                          />
                          <span className="truncate text-xs font-semibold text-white">
                            {project.name}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            ({countForProject(project.id)})
                          </span>
                        </button>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void exportProjectJson(project.id)}
                            aria-label={`Export mobile project ${project.name}`}
                            className="rounded p-1.5 text-slate-300 hover:bg-slate-800"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProjId(project.id);
                              setEditProjName(project.name);
                            }}
                            aria-label={`Edit mobile project ${project.name}`}
                            className="rounded p-1.5 text-slate-300 hover:bg-slate-800"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isDefault}
                            onClick={() => {
                              setConfirmDeleteProjId(isConfirmingDel ? null : project.id);
                              setReassignProjId(DEFAULT_PROJECT_ID);
                            }}
                            aria-label={`Delete mobile project ${project.name}`}
                            className="rounded p-1.5 text-slate-300 hover:bg-rose-500/20 hover:text-rose-300 disabled:opacity-30"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                    {isConfirmingDel && (
                      <div className="mt-2 space-y-2 rounded-lg border border-rose-500/40 bg-rose-950/30 p-2">
                        <p className="text-[11px] text-rose-200">
                          Reassign boards and delete &ldquo;{project.name}&rdquo;?
                        </p>
                        <select
                          aria-label="Mobile reassign boards project"
                          value={reassignProjId}
                          onChange={(e) => setReassignProjId(e.target.value)}
                          className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                        >
                          {projects
                            .filter((p) => p.id !== project.id)
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                        </select>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteProjId(null)}
                            className="text-xs text-slate-300"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void deleteProject(project.id, reassignProjId);
                              setConfirmDeleteProjId(null);
                            }}
                            className="rounded bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white"
                          >
                            Confirm Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 p-3">
                <span className="text-xs text-slate-300">Import project JSON bundle</span>
                <button
                  type="button"
                  onClick={() => importFileRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg bg-violet-600/25 px-2.5 py-1.5 text-xs font-semibold text-violet-200"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import JSON
                </button>
                <input
                  ref={importFileRef}
                  type="file"
                  accept=".json,application/json"
                  aria-label="Mobile import project JSON file"
                  onChange={(e) => void handleImportProjectFile(e)}
                  className="hidden"
                />
              </div>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                  <input
                    type="text"
                    aria-label="Mobile search boards"
                    placeholder="Search boards..."
                    value={boardSearchQuery}
                    onChange={(e) => setBoardSearchQuery(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-white outline-none"
                  />
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    aria-label="Mobile show archived boards"
                    checked={showArchivedBoards}
                    onChange={(e) => setShowArchivedBoards(e.target.checked)}
                  />
                  Show archived boards
                </label>
              </div>

              {visibleBoards.map((board) => {
                const isActive = board.id === activeBoardId;
                const isConfirmingDel = confirmDeleteBoardId === board.id;
                return (
                  <div
                    key={board.id}
                    className={`space-y-2 rounded-xl border p-3 ${
                      isActive
                        ? 'border-indigo-500/70 bg-indigo-600/15'
                        : 'border-slate-800 bg-slate-950/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          void selectBoard(board.id);
                          onClose();
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-xs font-semibold text-white">
                          {board.title}
                        </p>
                        <p className="text-[10px] uppercase text-slate-400">
                          {board.boardType ?? 'flow'}
                          {board.isArchived ? ' · archived' : ''}
                        </p>
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void duplicateBoard(board.id)}
                          aria-label={`Mobile duplicate ${board.title}`}
                          className="rounded p-1.5 text-slate-300 hover:bg-slate-800"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void archiveBoard(board.id, !board.isArchived)}
                          aria-label={
                            board.isArchived
                              ? `Mobile restore ${board.title}`
                              : `Mobile archive ${board.title}`
                          }
                          className="rounded p-1.5 text-slate-300 hover:bg-slate-800"
                        >
                          {board.isArchived ? (
                            <ArchiveRestore className="h-3.5 w-3.5" />
                          ) : (
                            <Archive className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteBoardId(isConfirmingDel ? null : board.id)
                          }
                          aria-label={`Mobile delete ${board.title}`}
                          className="rounded p-1.5 text-slate-300 hover:bg-rose-500/20 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {projects.length > 1 && (
                      <select
                        aria-label={`Move ${board.title} to project`}
                        value={getMobileBoardProjectId(board)}
                        onChange={(e) => void moveBoardToProject(board.id, e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                      >
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            Project: {p.name}
                          </option>
                        ))}
                      </select>
                    )}

                    {isConfirmingDel && (
                      <div className="flex items-center justify-between rounded-lg border border-rose-500/40 bg-rose-950/30 p-2">
                        <span className="text-[11px] text-rose-200">Delete board?</span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteBoardId(null)}
                            className="text-xs text-slate-300"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void deleteBoard(board.id);
                              setConfirmDeleteBoardId(null);
                            }}
                            className="rounded bg-rose-600 px-2 py-0.5 text-xs font-semibold text-white"
                          >
                            Confirm Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              <form
                onSubmit={(e) => void handleCreateBoard(e)}
                className="space-y-2 rounded-xl border border-slate-800 bg-slate-950 p-3"
              >
                <input
                  type="text"
                  aria-label="Mobile quick board title"
                  placeholder="New board title..."
                  value={newBoardTitle}
                  onChange={(e) => setNewBoardTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <select
                    aria-label="Mobile quick board type"
                    value={newBoardType}
                    onChange={(e) => setNewBoardType(e.target.value as BoardType)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
                  >
                    <option value="flow">Flow</option>
                    <option value="flat">Flat</option>
                  </select>
                  <button
                    type="submit"
                    disabled={!newBoardTitle.trim()}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Board
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
