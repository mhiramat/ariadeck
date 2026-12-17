import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { FolderPlus, GitBranch, Plus, Upload, X } from 'lucide-react';
import { useBoardStore, type ToastNotification } from '../store/useBoardStore.ts';
import { AppHeader } from './AppHeader.tsx';
import { AuthGate } from './AuthGate.tsx';
import { BoardListPanel } from './BoardListPanel.tsx';
import { ConflictResolverModal } from './ConflictResolverModal.tsx';
import { ExportBoardModal } from './ExportBoardModal.tsx';
import { GraphCanvas } from './GraphCanvas.tsx';
import { ImageLightboxModal } from './ImageLightboxModal.tsx';
import { ImportMermaidModal } from './ImportMermaidModal.tsx';
import { InspectorPanel } from './InspectorPanel.tsx';
import { ProjectManagerModal } from './ProjectManagerModal.tsx';
import { TimelineView } from './TimelineView.tsx';

const TOAST_FADE_DELAY_MS = 4500;
const TOAST_REMOVE_DELAY_MS = 5000;

export function AutoDismissToast({
  toast,
  onDismiss,
}: {
  toast: ToastNotification;
  onDismiss: (id: string) => void;
}) {
  const [fading, setFading] = useState(false);

  useEffect(() => {
    const fadeTimer = setTimeout(() => setFading(true), TOAST_FADE_DELAY_MS);
    const removeTimer = setTimeout(() => onDismiss(toast.id), TOAST_REMOVE_DELAY_MS);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(removeTimer);
    };
  }, [toast.id, onDismiss]);

  const colorClass =
    toast.kind === 'error'
      ? 'border-rose-500/50 bg-rose-950/95 text-rose-200'
      : toast.kind === 'success'
        ? 'border-emerald-500/50 bg-emerald-950/95 text-emerald-200'
        : 'border-indigo-500/50 bg-slate-900/95 text-indigo-200';

  return (
    <div
      className={`pointer-events-auto flex max-w-sm items-center gap-2 rounded-lg border px-3 py-2 text-xs shadow-lg transition-all duration-500 ${
        fading ? 'pointer-events-none -translate-y-1 opacity-0' : 'translate-y-0 opacity-100'
      } ${colorClass}`}
    >
      <span className="flex-1">{toast.message}</span>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss notification"
        className="rounded p-0.5 opacity-70 hover:opacity-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function DesktopAppShell() {
  const authChecked = useBoardStore((s) => s.authChecked);
  const authRequired = useBoardStore((s) => s.authRequired);
  const authenticated = useBoardStore((s) => s.authenticated);
  const viewMode = useBoardStore((s) => s.viewMode);
  const toasts = useBoardStore((s) => s.toasts);
  const dismissToast = useBoardStore((s) => s.dismissToast);
  const initialize = useBoardStore((s) => s.initialize);
  const startEventStream = useBoardStore((s) => s.startEventStream);
  const selectCard = useBoardStore((s) => s.selectCard);
  const lightboxState = useBoardStore((s) => s.lightboxState);
  const closeLightbox = useBoardStore((s) => s.closeLightbox);
  const exportModalOpen = useBoardStore((s) => s.exportModalOpen);
  const setExportModalOpen = useBoardStore((s) => s.setExportModalOpen);
  const importMermaidModalOpen = useBoardStore((s) => s.importMermaidModalOpen);
  const setImportMermaidModalOpen = useBoardStore((s) => s.setImportMermaidModalOpen);
  const projectModalOpen = useBoardStore((s) => s.projectModalOpen);
  const setProjectModalOpen = useBoardStore((s) => s.setProjectModalOpen);
  const activeBoardId = useBoardStore((s) => s.activeBoardId);
  const projects = useBoardStore((s) => s.projects);
  const activeProjectId = useBoardStore((s) => s.activeProjectId);
  const createBoard = useBoardStore((s) => s.createBoard);
  const importJson = useBoardStore((s) => s.importJson);
  const emptyImportInputRef = useRef<HTMLInputElement>(null);

  const activeProject =
    activeProjectId === 'all'
      ? null
      : (projects.find((p) => p.id === activeProjectId) ?? null);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(() => {
    if (!authChecked || (authRequired && !authenticated)) {
      return;
    }
    const stopStream = startEventStream();
    return () => {
      stopStream();
    };
  }, [authChecked, authRequired, authenticated, startEventStream]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (lightboxState) {
          closeLightbox();
        } else if (projectModalOpen) {
          setProjectModalOpen(false);
        } else if (importMermaidModalOpen) {
          setImportMermaidModalOpen(false);
        } else if (exportModalOpen) {
          setExportModalOpen(false);
        } else {
          selectCard(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    lightboxState,
    closeLightbox,
    projectModalOpen,
    setProjectModalOpen,
    importMermaidModalOpen,
    setImportMermaidModalOpen,
    exportModalOpen,
    setExportModalOpen,
    selectCard,
  ]);

  const handleEmptyImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const text = await file.text();
    await importJson(text);
  };

  if (authRequired && !authenticated) {
    return <AuthGate />;
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      <AppHeader />

      <div className="relative flex flex-1 overflow-hidden">
        <BoardListPanel />

        {activeBoardId === null ? (
          <main className="flex flex-1 items-center justify-center p-8">
            <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-6 text-center shadow-2xl">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600/20 text-indigo-400">
                <FolderPlus className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-white">
                  {activeProject
                    ? `No active boards in "${activeProject.name}"`
                    : 'No active boards'}
                </h2>
                <p className="text-xs text-slate-400">
                  Create a new board or import a board / project JSON bundle to get started.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void createBoard('New Flow Board', '', 'flow')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Flow Board
                </button>
                <button
                  type="button"
                  onClick={() => void createBoard('New Flat Board', '', 'flat')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-600/20 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-600/30"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Flat Board
                </button>
                <button
                  type="button"
                  onClick={() => setImportMermaidModalOpen(true)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:border-indigo-500"
                >
                  <GitBranch className="h-3.5 w-3.5 text-emerald-400" />
                  Import Mermaid
                </button>
                <button
                  type="button"
                  onClick={() => emptyImportInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:border-violet-500"
                >
                  <Upload className="h-3.5 w-3.5 text-violet-400" />
                  Import JSON
                </button>
                <input
                  ref={emptyImportInputRef}
                  type="file"
                  accept=".json,application/json"
                  aria-label="Import JSON into empty project"
                  onChange={(e) => void handleEmptyImportFile(e)}
                  className="hidden"
                />
              </div>
            </div>
          </main>
        ) : viewMode === 'graph' ? (
          <GraphCanvas />
        ) : (
          <TimelineView />
        )}

        <InspectorPanel />
        <ProjectManagerModal />
        <ConflictResolverModal />
        <ExportBoardModal />
        <ImportMermaidModal />
        <ImageLightboxModal />

        {toasts.length > 0 && (
          <div
            aria-live="polite"
            className="pointer-events-none absolute right-4 top-4 z-50 flex flex-col gap-2"
          >
            {toasts.map((toast) => (
              <AutoDismissToast key={toast.id} toast={toast} onDismiss={dismissToast} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
