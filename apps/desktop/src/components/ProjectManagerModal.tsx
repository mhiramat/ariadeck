import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Check,
  Download,
  FolderKanban,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DEFAULT_PROJECT_ID, PROJECT_COLOR_PRESETS, type Project } from '@ariadeck/core';
import { getBoardProjectId, useBoardStore } from '../store/useBoardStore.ts';

export function ProjectManagerModal() {
  const projectModalOpen = useBoardStore((s) => s.projectModalOpen);
  const setProjectModalOpen = useBoardStore((s) => s.setProjectModalOpen);
  const projects = useBoardStore((s) => s.projects);
  const boards = useBoardStore((s) => s.boards);
  const activeProjectId = useBoardStore((s) => s.activeProjectId);
  const selectProject = useBoardStore((s) => s.selectProject);
  const createProject = useBoardStore((s) => s.createProject);
  const updateProject = useBoardStore((s) => s.updateProject);
  const deleteProject = useBoardStore((s) => s.deleteProject);
  const exportProjectJson = useBoardStore((s) => s.exportProjectJson);
  const importProjectJson = useBoardStore((s) => s.importProjectJson);

  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newColor, setNewColor] = useState<string>(PROJECT_COLOR_PRESETS[0]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editColor, setEditColor] = useState<string | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [reassignTargetId, setReassignTargetId] = useState<string>(DEFAULT_PROJECT_ID);

  const [includeArchivedExport, setIncludeArchivedExport] = useState(false);
  const [importMode, setImportMode] = useState<'create' | 'merge'>('create');
  const [mergeTargetId, setMergeTargetId] = useState<string>(DEFAULT_PROJECT_ID);
  const importInputRef = useRef<HTMLInputElement>(null);

  if (!projectModalOpen) {
    return null;
  }

  const getCounts = (projectId: string) => {
    let active = 0;
    let archived = 0;
    for (const board of boards) {
      if (getBoardProjectId(board) === projectId) {
        if (board.isArchived) archived += 1;
        else active += 1;
      }
    }
    return { active, archived, total: active + archived };
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    await createProject({
      name: trimmed,
      description: newDesc.trim(),
      color: newColor,
    });
    setNewName('');
    setNewDesc('');
  };

  const startEdit = (project: Project) => {
    setEditingId(project.id);
    setEditName(project.name);
    setEditDesc(project.description);
    setEditColor(project.color ?? null);
    setConfirmDeleteId(null);
  };

  const handleSaveEdit = async (e: FormEvent, projectId: string) => {
    e.preventDefault();
    const trimmed = editName.trim();
    if (!trimmed) return;
    await updateProject(projectId, {
      name: trimmed,
      description: editDesc.trim(),
      color: editColor,
    });
    setEditingId(null);
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    await importProjectJson(text, {
      mode: importMode,
      ...(importMode === 'merge' ? { targetProjectId: mergeTargetId } : {}),
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Manage Projects"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2">
            <FolderKanban className="h-5 w-5 text-indigo-400" />
            <h2 className="text-sm font-bold text-white">Manage Projects</h2>
          </div>
          <button
            type="button"
            onClick={() => setProjectModalOpen(false)}
            aria-label="Close project manager"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Create Project */}
          <form
            onSubmit={(e) => void handleCreate(e)}
            className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-4"
          >
            <p className="text-xs font-semibold text-slate-300">Create New Project</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                aria-label="New project name"
                placeholder="Project name (e.g. kernel-next)"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white outline-none focus:border-indigo-500"
              />
              <input
                type="text"
                aria-label="New project description"
                placeholder="Description (optional)"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-slate-400">Color:</span>
                {PROJECT_COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    aria-label={`Project color ${preset}`}
                    onClick={() => setNewColor(preset)}
                    style={{ backgroundColor: preset }}
                    className={`h-5 w-5 rounded-full transition ${
                      newColor === preset
                        ? 'ring-2 ring-white ring-offset-2 ring-offset-slate-950'
                        : 'opacity-75 hover:opacity-100'
                    }`}
                  />
                ))}
              </div>
              <button
                type="submit"
                disabled={!newName.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Create Project
              </button>
            </div>
          </form>

          {/* Existing Projects */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-300">
                Projects ({projects.length})
              </p>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
                <input
                  type="checkbox"
                  aria-label="Include archived boards in project export"
                  checked={includeArchivedExport}
                  onChange={(e) => setIncludeArchivedExport(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                />
                Include archived boards on export
              </label>
            </div>

            <div className="space-y-2">
              {projects.map((project) => {
                const counts = getCounts(project.id);
                const isDefault = project.id === DEFAULT_PROJECT_ID;
                const isCurrent = activeProjectId === project.id;
                const isEditing = editingId === project.id;
                const isConfirmingDelete = confirmDeleteId === project.id;

                if (isEditing) {
                  return (
                    <form
                      key={project.id}
                      onSubmit={(e) => void handleSaveEdit(e, project.id)}
                      className="space-y-2.5 rounded-xl border border-indigo-500 bg-slate-950 p-3"
                    >
                      <div className="grid gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          aria-label="Edit project name"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          autoFocus
                          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white outline-none focus:border-indigo-500"
                        />
                        <input
                          type="text"
                          aria-label="Edit project description"
                          value={editDesc}
                          onChange={(e) => setEditDesc(e.target.value)}
                          placeholder="Description"
                          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditColor(null)}
                            className={`rounded border px-1.5 py-0.5 text-[10px] ${
                              editColor === null
                                ? 'border-white text-white'
                                : 'border-slate-700 text-slate-400'
                            }`}
                          >
                            None
                          </button>
                          {PROJECT_COLOR_PRESETS.map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setEditColor(preset)}
                              style={{ backgroundColor: preset }}
                              className={`h-4 w-4 rounded-full ${
                                editColor === preset
                                  ? 'ring-2 ring-white ring-offset-1 ring-offset-slate-950'
                                  : 'opacity-75 hover:opacity-100'
                              }`}
                            />
                          ))}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded px-2.5 py-1 text-xs text-slate-400 hover:text-white"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-500"
                          >
                            <Check className="h-3 w-3" />
                            Save
                          </button>
                        </div>
                      </div>
                    </form>
                  );
                }

                return (
                  <div
                    key={project.id}
                    className={`rounded-xl border p-3 transition ${
                      isCurrent
                        ? 'border-indigo-500/60 bg-indigo-600/10'
                        : 'border-slate-800 bg-slate-950/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: project.color ?? '#64748b' }}
                          />
                          <p className="truncate text-xs font-semibold text-white">
                            {project.name}
                          </p>
                          {isDefault && (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                              Default
                            </span>
                          )}
                          <span className="text-[11px] text-slate-400">
                            {counts.active} active
                            {counts.archived > 0 ? `, ${counts.archived} archived` : ''}
                          </span>
                        </div>
                        {project.description && (
                          <p className="mt-1 text-[11px] text-slate-400">{project.description}</p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            void selectProject(project.id);
                            setProjectModalOpen(false);
                          }}
                          className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                            isCurrent
                              ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
                              : 'border-slate-700 bg-slate-800 text-slate-200 hover:border-indigo-500'
                          }`}
                        >
                          {isCurrent ? 'Active' : 'Open'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void exportProjectJson(project.id, includeArchivedExport)}
                          aria-label={`Export project ${project.name}`}
                          title="Export project JSON bundle"
                          className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:border-sky-500 hover:text-sky-300"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(project)}
                          aria-label={`Edit project ${project.name}`}
                          title="Edit project"
                          className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:border-indigo-500 hover:text-white"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isDefault}
                          onClick={() => {
                            setConfirmDeleteId(project.id);
                            setReassignTargetId(DEFAULT_PROJECT_ID);
                          }}
                          aria-label={`Delete project ${project.name}`}
                          title={
                            isDefault ? 'Default project cannot be deleted' : 'Delete project'
                          }
                          className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:border-rose-500 hover:text-rose-300 disabled:opacity-30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {isConfirmingDelete && (
                      <div className="mt-3 space-y-2 rounded-lg border border-rose-500/40 bg-rose-950/30 p-2.5">
                        <p className="text-[11px] text-rose-200">
                          Delete project &ldquo;{project.name}&rdquo;?{' '}
                          {counts.total > 0
                            ? `${counts.total} board(s) will be reassigned to:`
                            : 'No boards belong to this project.'}
                        </p>
                        {counts.total > 0 && (
                          <select
                            aria-label="Reassign boards to project"
                            value={reassignTargetId}
                            onChange={(e) => setReassignTargetId(e.target.value)}
                            className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 outline-none"
                          >
                            {projects
                              .filter((p) => p.id !== project.id)
                              .map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                          </select>
                        )}
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded px-2.5 py-1 text-[11px] text-slate-300 hover:text-white"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void deleteProject(project.id, reassignTargetId);
                              setConfirmDeleteId(null);
                            }}
                            className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
                          >
                            Confirm Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Import Project Bundle */}
          <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
            <p className="text-xs font-semibold text-slate-300">
              Import Project JSON Bundle (`ariadeck-project`)
            </p>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-300">
                <input
                  type="radio"
                  name="project-import-mode"
                  checked={importMode === 'create'}
                  onChange={() => setImportMode('create')}
                />
                Create new project
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-300">
                <input
                  type="radio"
                  name="project-import-mode"
                  checked={importMode === 'merge'}
                  onChange={() => setImportMode('merge')}
                />
                Merge boards into existing project
              </label>
            </div>
            {importMode === 'merge' && (
              <select
                aria-label="Merge target project"
                value={mergeTargetId}
                onChange={(e) => setMergeTargetId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] text-slate-400">
                Import shared board sets exported from external repositories.
              </p>
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/50 bg-violet-600/20 px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-600/30"
              >
                <Upload className="h-3.5 w-3.5" />
                Choose Project JSON...
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                aria-label="Import project JSON file"
                onChange={(e) => void handleImportFile(e)}
                className="hidden"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
