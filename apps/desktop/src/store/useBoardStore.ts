import { create } from 'zustand';
import {
  DEFAULT_PROJECT_ID,
  DEFAULT_PROJECT_NAME,
  type Board,
  type BoardConversionStrategy,
  type BoardGraph,
  type BoardSortBy,
  type BoardType,
  type Card,
  type CardAttachment,
  type CardDisplayMode,
  type CardStatus,
  type CardType,
  type ConflictRecord,
  type ConflictResolutionAction,
  type EdgeDirection,
  type EdgeStyleVariant,
  type GraphEvent,
  type GraphvizExportOptions,
  type GraphvizExportResult,
  type ImageAttachmentResult,
  type ImportProjectJsonOptions,
  type ImportProjectJsonResult,
  type JsonExportResult,
  type MarkdownExportResult,
  type MermaidExportOptions,
  type MermaidExportResult,
  type MermaidImportOptions,
  type MermaidImportResult,
  type Project,
  type ProjectJsonExportResult,
  type RelationType,
  type SortOrder,
  type SplitSubCardInput,
  type SvgExportResult,
} from '@ariadeck/core';
import {
  createAriadeckApiClient,
  type AriadeckApiClient,
  type MarkdownExportApiOptions,
  type PngExportApiOptions,
  type PngExportApiResult,
  type ProjectBoardCounts,
  type SnapshotExportApiOptions,
} from '../api/client.ts';

export type DesktopViewMode = 'graph' | 'timeline';
export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface ToastNotification {
  id: string;
  kind: 'info' | 'error' | 'success';
  message: string;
}

export interface LightboxState {
  cardId: string;
  attachmentId: string;
}

export interface CardPositionSnapshot {
  cardId: string;
  posX: number;
  posY: number;
}

export interface PositionHistoryEntry {
  label: string;
  before: CardPositionSnapshot[];
  after: CardPositionSnapshot[];
}

export interface BoardPositionHistory {
  undo: PositionHistoryEntry[];
  redo: PositionHistoryEntry[];
}

const MAX_POSITION_HISTORY = 50;
const ACTIVE_PROJECT_STORAGE_KEY = 'ariadeck:activeProjectId';

function buildFallbackDefaultProject(): Project {
  const now = new Date().toISOString();
  return {
    id: DEFAULT_PROJECT_ID,
    name: DEFAULT_PROJECT_NAME,
    description: 'Default project for Ariadeck boards.',
    color: null,
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
    updatedByDeviceId: 'local',
    version: 1,
    deletedAt: null,
  };
}

function readPersistedProjectId(): string | 'all' {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_PROJECT_ID;
  }
  try {
    const raw = window.localStorage.getItem(ACTIVE_PROJECT_STORAGE_KEY)?.trim();
    return raw || DEFAULT_PROJECT_ID;
  } catch {
    return DEFAULT_PROJECT_ID;
  }
}

function writePersistedProjectId(projectId: string | 'all'): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, projectId);
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function getBoardProjectId(board: Board): string {
  return board.projectId && board.projectId.trim() ? board.projectId.trim() : DEFAULT_PROJECT_ID;
}

export function isBoardVisibleInProject(
  board: Board,
  activeProjectId: string | 'all',
  includeArchived = false
): boolean {
  if (!includeArchived && board.isArchived) {
    return false;
  }
  if (activeProjectId === 'all') {
    return true;
  }
  return getBoardProjectId(board) === activeProjectId;
}

export interface BoardStoreState {
  projects: Project[];
  projectBoardCounts: Record<string, ProjectBoardCounts>;
  activeProjectId: string | 'all';
  boards: Board[];
  activeBoardId: string | null;
  graph: BoardGraph | null;
  selectedCardId: string | null;
  selectedCardIds: string[];
  positionHistoryByBoard: Record<string, BoardPositionHistory>;
  lightboxState: LightboxState | null;
  boardListOpen: boolean;
  boardSearchQuery: string;
  boardTypeFilter: 'all' | BoardType;
  showArchivedBoards: boolean;
  boardSortBy: BoardSortBy;
  boardSortOrder: SortOrder;
  projectModalOpen: boolean;
  conflictModalOpen: boolean;
  exportModalOpen: boolean;
  importMermaidModalOpen: boolean;
  conflicts: ConflictRecord[];
  syncConfigured: boolean;
  syncing: boolean;
  authChecked: boolean;
  authRequired: boolean;
  authenticated: boolean;
  authError: string | null;
  viewMode: DesktopViewMode;
  connectionStatus: ConnectionStatus;
  loading: boolean;
  toasts: ToastNotification[];

  initialize: () => Promise<void>;
  login: (token: string) => Promise<boolean>;
  logout: () => Promise<void>;
  selectProject: (projectId: string | 'all') => Promise<void>;
  createProject: (input: {
    name: string;
    description?: string;
    color?: string | null;
  }) => Promise<Project | null>;
  updateProject: (
    projectId: string,
    patch: { name?: string; description?: string; color?: string | null; sortOrder?: number }
  ) => Promise<Project | null>;
  deleteProject: (projectId: string, reassignToProjectId?: string) => Promise<boolean>;
  selectBoard: (boardId: string) => Promise<void>;
  createBoard: (
    title: string,
    description?: string,
    boardType?: BoardType,
    projectId?: string
  ) => Promise<Board | null>;
  updateBoard: (
    boardId: string,
    patch: { title?: string; description?: string; projectId?: string; isArchived?: boolean }
  ) => Promise<Board | null>;
  moveBoardToProject: (boardId: string, targetProjectId: string) => Promise<Board | null>;
  duplicateBoard: (
    boardId: string,
    options?: { title?: string; projectId?: string }
  ) => Promise<BoardGraph | null>;
  archiveBoard: (boardId: string, archived?: boolean) => Promise<Board | null>;
  convertBoardType: (
    boardId: string,
    targetType: BoardType,
    strategy?: BoardConversionStrategy
  ) => Promise<boolean>;
  deleteBoard: (boardId: string) => Promise<void>;
  refreshActiveBoard: () => Promise<void>;

  setProjectModalOpen: (open: boolean) => void;
  setBoardSearchQuery: (query: string) => void;
  setBoardTypeFilter: (filter: 'all' | BoardType) => void;
  setShowArchivedBoards: (show: boolean) => void;
  setBoardSortBy: (sortBy: BoardSortBy) => void;
  setBoardSortOrder: (sortOrder: SortOrder) => void;
  toggleBoardList: () => void;
  setBoardListOpen: (open: boolean) => void;
  selectCard: (cardId: string | null) => void;
  setSelectedCardIds: (cardIds: string[]) => void;
  openLightbox: (cardId: string, attachmentId: string) => void;
  closeLightbox: () => void;
  setViewMode: (mode: DesktopViewMode) => void;

  createCard: (input: {
    title: string;
    content?: string;
    cardType?: CardType;
    displayMode?: CardDisplayMode;
    posX?: number;
    posY?: number;
    isPinned?: boolean;
  }) => Promise<Card | null>;
  updateCard: (
    cardId: string,
    patch: {
      title?: string;
      content?: string;
      cardType?: CardType;
      displayMode?: CardDisplayMode;
      status?: CardStatus;
      tags?: string[];
      posX?: number;
      posY?: number;
      isPinned?: boolean;
      timelineOrder?: number | null;
      startAt?: string | null;
      endAt?: string | null;
    }
  ) => Promise<void>;
  updateCardPositions: (
    positions: Array<{ cardId: string; posX: number; posY: number }>
  ) => Promise<void>;
  commitPositionChanges: (
    nextPositions: CardPositionSnapshot[],
    options?: {
      label?: string;
      beforePositions?: CardPositionSnapshot[];
    }
  ) => Promise<boolean>;
  undoPositionChange: () => Promise<boolean>;
  redoPositionChange: () => Promise<boolean>;
  togglePinCards: (cardIds: string[], pinned?: boolean) => Promise<void>;
  deleteCard: (cardId: string) => Promise<void>;
  attachImageToCard: (
    cardId: string,
    file: Blob,
    options?: {
      caption?: string;
      setAsCover?: boolean;
      displayMode?: CardDisplayMode;
    }
  ) => Promise<ImageAttachmentResult | null>;
  createImageCard: (input: {
    title: string;
    file: Blob;
    content?: string;
    caption?: string;
    cardType?: CardType;
    displayMode?: CardDisplayMode;
    posX?: number;
    posY?: number;
  }) => Promise<ImageAttachmentResult | null>;
  updateAttachment: (
    attachmentId: string,
    patch: {
      caption?: string | null;
      isCover?: boolean;
      sortOrder?: number;
    }
  ) => Promise<CardAttachment | null>;
  reorderCardAttachments: (cardId: string, attachmentIds: string[]) => Promise<void>;
  removeAttachment: (attachmentId: string) => Promise<void>;
  connectCards: (
    sourceCardId: string,
    targetCardId: string,
    relationType?: RelationType,
    options?: {
      direction?: EdgeDirection;
      label?: string;
      styleVariant?: EdgeStyleVariant;
      color?: string | null;
    }
  ) => Promise<void>;
  updateEdge: (
    edgeId: string,
    patch: {
      relationType?: RelationType;
      direction?: EdgeDirection;
      label?: string | null;
      styleVariant?: EdgeStyleVariant;
      color?: string | null;
    }
  ) => Promise<void>;
  disconnectCards: (edgeId: string) => Promise<void>;
  splitCard: (
    cardId: string,
    subCards: SplitSubCardInput[],
    linkMode: 'sequential' | 'parallel'
  ) => Promise<void>;
  computeTimelineLayout: () => Promise<void>;
  moveCardToTimelineStep: (cardId: string, step: number) => Promise<void>;
  setConflictModalOpen: (open: boolean) => void;
  setExportModalOpen: (open: boolean) => void;
  setImportMermaidModalOpen: (open: boolean) => void;
  triggerSync: () => Promise<void>;
  resolveConflict: (conflictId: string, action: ConflictResolutionAction) => Promise<void>;
  fetchExportMarkdown: (options?: MarkdownExportApiOptions) => Promise<MarkdownExportResult | null>;
  fetchExportMermaid: (options?: MermaidExportOptions) => Promise<MermaidExportResult | null>;
  fetchExportDot: (options?: GraphvizExportOptions) => Promise<GraphvizExportResult | null>;
  fetchExportSvg: (options?: SnapshotExportApiOptions) => Promise<SvgExportResult | null>;
  fetchExportPng: (options?: PngExportApiOptions) => Promise<PngExportApiResult | null>;
  exportMarkdown: (options?: MarkdownExportApiOptions) => Promise<MarkdownExportResult | null>;
  exportMermaid: (options?: MermaidExportOptions) => Promise<MermaidExportResult | null>;
  exportDot: (options?: GraphvizExportOptions) => Promise<GraphvizExportResult | null>;
  exportSvg: (options?: SnapshotExportApiOptions) => Promise<SvgExportResult | null>;
  exportPng: (options?: PngExportApiOptions) => Promise<PngExportApiResult | null>;
  exportJson: () => Promise<JsonExportResult | null>;
  exportProjectJson: (
    projectId: string,
    includeArchived?: boolean
  ) => Promise<ProjectJsonExportResult | null>;
  importProjectJson: (
    jsonText: string,
    options?: ImportProjectJsonOptions
  ) => Promise<ImportProjectJsonResult | null>;
  importJson: (jsonText: string) => Promise<BoardGraph | null>;
  importMermaid: (
    mermaidText: string,
    options?: MermaidImportOptions
  ) => Promise<MermaidImportResult | null>;

  startEventStream: () => () => void;
  pushToast: (kind: ToastNotification['kind'], message: string) => void;
  dismissToast: (id: string) => void;
}

export function triggerBrowserDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function consumeUrlFragmentToken(): string | null {
  if (typeof window === 'undefined' || !window.location?.hash) {
    return null;
  }
  const rawHash = window.location.hash.startsWith('#')
    ? window.location.hash.slice(1)
    : window.location.hash;
  if (!rawHash) return null;

  const params = new URLSearchParams(rawHash);
  const token = params.get('token')?.trim();
  if (!token) return null;

  params.delete('token');
  const nextHash = params.toString();
  const nextUrl =
    `${window.location.pathname}${window.location.search}` +
    (nextHash ? `#${nextHash}` : '');
  window.history.replaceState(null, '', nextUrl);
  return token;
}

export function createBoardStore(api: AriadeckApiClient = createAriadeckApiClient()) {
  let toastSeq = 1;
  let boardSwitchSeq = 0;

  const computeBoardCounts = (
    projects: Project[],
    boards: Board[]
  ): Record<string, ProjectBoardCounts> => {
    const counts: Record<string, ProjectBoardCounts> = {};
    for (const project of projects) {
      counts[project.id] = { active: 0, archived: 0 };
    }
    for (const board of boards) {
      const pid = getBoardProjectId(board);
      const entry = counts[pid] ?? { active: 0, archived: 0 };
      if (board.isArchived) entry.archived += 1;
      else entry.active += 1;
      counts[pid] = entry;
    }
    return counts;
  };

  const fetchProjectsAndBoards = async (): Promise<{
    projects: Project[];
    projectBoardCounts: Record<string, ProjectBoardCounts>;
    boards: Board[];
  }> => {
    const supportsProjects = typeof api.listProjects === 'function';
    const [projectsRes, boards] = await Promise.all([
      supportsProjects ? api.listProjects() : Promise.resolve(null),
      supportsProjects ? api.listBoards({ includeArchived: true }) : api.listBoards(),
    ]);
    const projects = projectsRes?.projects ?? [buildFallbackDefaultProject()];
    const projectBoardCounts =
      projectsRes?.boardCounts ?? computeBoardCounts(projects, boards);
    return { projects, projectBoardCounts, boards };
  };

  return create<BoardStoreState>((set, get) => ({
    projects: [buildFallbackDefaultProject()],
    projectBoardCounts: {},
    activeProjectId: DEFAULT_PROJECT_ID,
    boards: [],
    activeBoardId: null,
    graph: null,
    selectedCardId: null,
    selectedCardIds: [],
    positionHistoryByBoard: {},
    lightboxState: null,
    boardListOpen: false,
    boardSearchQuery: '',
    boardTypeFilter: 'all',
    showArchivedBoards: false,
    boardSortBy: 'updatedAt',
    boardSortOrder: 'desc',
    projectModalOpen: false,
    conflictModalOpen: false,
    exportModalOpen: false,
    importMermaidModalOpen: false,
    conflicts: [],
    syncConfigured: false,
    syncing: false,
    authChecked: false,
    authRequired: false,
    authenticated: true,
    authError: null,
    viewMode: 'graph',
    connectionStatus: 'connecting',
    loading: false,
    toasts: [],

    pushToast: (kind, message) => {
      const id = `toast-${toastSeq++}`;
      set((state) => ({
        toasts: [...state.toasts.slice(-4), { id, kind, message }],
      }));
    },

    dismissToast: (id) => {
      set((state) => ({
        toasts: state.toasts.filter((t) => t.id !== id),
      }));
    },

    initialize: async () => {
      set({ loading: true, authError: null });
      try {
        const fragmentToken = consumeUrlFragmentToken();

        if (typeof api.getAuthStatus === 'function') {
          let authStatus = await api.getAuthStatus();
          if (authStatus.authRequired && !authStatus.authenticated && fragmentToken) {
            try {
              authStatus = await api.login(fragmentToken);
            } catch (error) {
              set({
                authChecked: true,
                authRequired: true,
                authenticated: false,
                authError:
                  error instanceof Error
                    ? error.message
                    : 'Authentication with URL token failed.',
                loading: false,
                connectionStatus: 'disconnected',
              });
              return;
            }
          }
          set({
            authChecked: true,
            authRequired: authStatus.authRequired,
            authenticated: authStatus.authenticated,
          });
          if (authStatus.authRequired && !authStatus.authenticated) {
            set({ loading: false, connectionStatus: 'disconnected' });
            return;
          }
        } else {
          set({ authChecked: true });
        }

        let { projects, projectBoardCounts, boards } = await fetchProjectsAndBoards();
        const persistedProject = readPersistedProjectId();
        const resolvedProjectId: string | 'all' =
          persistedProject === 'all' || projects.some((p) => p.id === persistedProject)
            ? persistedProject
            : DEFAULT_PROJECT_ID;

        if (boards.length === 0) {
          const targetProjectId =
            resolvedProjectId === 'all' ? DEFAULT_PROJECT_ID : resolvedProjectId;
          const defaultBoard = await api.createBoard({
            title: 'My First Board',
            description: 'Double-click the canvas to add cards and connect dependencies.',
            ...(typeof api.listProjects === 'function' ? { projectId: targetProjectId } : {}),
          });
          boards = [defaultBoard];
          projectBoardCounts = computeBoardCounts(projects, boards);
        }

        const visibleBoards = boards.filter((b) =>
          isBoardVisibleInProject(b, resolvedProjectId, false)
        );
        const firstBoardId = visibleBoards[0]?.id ?? null;
        const graph = firstBoardId ? await api.getBoardGraph(firstBoardId) : null;
        let conflicts: ConflictRecord[] = [];
        let syncConfigured = false;
        if (firstBoardId && typeof api.listConflicts === 'function') {
          try {
            const conflictData = await api.listConflicts(firstBoardId);
            conflicts = conflictData.conflicts;
            syncConfigured = conflictData.syncConfigured;
          } catch {
            // Ignore if conflict endpoint is unavailable in mocked tests.
          }
        }
        const nextViewMode =
          graph && (graph.board.boardType ?? 'flow') === 'flat' ? 'graph' : get().viewMode;
        set({
          projects,
          projectBoardCounts,
          activeProjectId: resolvedProjectId,
          boards,
          activeBoardId: firstBoardId,
          graph,
          conflicts,
          syncConfigured,
          viewMode: nextViewMode,
          loading: false,
          connectionStatus: 'connected',
        });
      } catch (error) {
        set({ loading: false, connectionStatus: 'disconnected' });
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to connect to Ariadeck server.'
        );
      }
    },

    login: async (token) => {
      set({ authError: null });
      try {
        const status = await api.login(token);
        set({
          authChecked: true,
          authRequired: status.authRequired,
          authenticated: status.authenticated,
          authError: null,
        });
        if (status.authenticated) {
          await get().initialize();
        }
        return status.authenticated;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Authentication failed.';
        set({ authError: message, authenticated: false });
        return false;
      }
    },

    logout: async () => {
      try {
        await api.logout();
      } catch {
        // Clear local state regardless of network failure.
      }
      set({
        authChecked: true,
        authenticated: false,
        graph: null,
        boards: [],
        activeBoardId: null,
        selectedCardId: null,
        selectedCardIds: [],
        positionHistoryByBoard: {},
        connectionStatus: 'disconnected',
      });
    },

    selectProject: async (projectId) => {
      const switchId = ++boardSwitchSeq;
      writePersistedProjectId(projectId);
      const boards = get().boards;
      const currentActiveId = get().activeBoardId;
      const currentBoard = currentActiveId
        ? boards.find((b) => b.id === currentActiveId) ?? null
        : null;
      const currentStillValid =
        currentBoard !== null &&
        isBoardVisibleInProject(currentBoard, projectId, get().showArchivedBoards);

      if (currentStillValid) {
        set({ activeProjectId: projectId });
        return;
      }

      const candidate =
        boards.find((b) => isBoardVisibleInProject(b, projectId, false)) ??
        (get().showArchivedBoards
          ? boards.find((b) => isBoardVisibleInProject(b, projectId, true))
          : undefined);

      if (!candidate) {
        set({
          activeProjectId: projectId,
          activeBoardId: null,
          graph: null,
          selectedCardId: null,
          selectedCardIds: [],
          lightboxState: null,
        });
        return;
      }

      set({
        activeProjectId: projectId,
        loading: true,
        selectedCardId: null,
        selectedCardIds: [],
        lightboxState: null,
      });
      try {
        const graph = await api.getBoardGraph(candidate.id);
        if (switchId !== boardSwitchSeq) return;
        const nextViewMode =
          (graph.board.boardType ?? 'flow') === 'flat' ? 'graph' : get().viewMode;
        set({
          activeBoardId: candidate.id,
          graph,
          loading: false,
          viewMode: nextViewMode,
        });
      } catch (error) {
        if (switchId !== boardSwitchSeq) return;
        set({ loading: false });
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to switch project.'
        );
      }
    },

    createProject: async (input) => {
      try {
        const project = await api.createProject(input);
        const { projects, projectBoardCounts, boards } = await fetchProjectsAndBoards();
        set({ projects, projectBoardCounts, boards });
        await get().selectProject(project.id);
        get().pushToast('success', `Created project "${project.name}".`);
        return project;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to create project.'
        );
        return null;
      }
    },

    updateProject: async (projectId, patch) => {
      try {
        const updated = await api.updateProject(projectId, patch);
        const { projects, projectBoardCounts, boards } = await fetchProjectsAndBoards();
        set({ projects, projectBoardCounts, boards });
        get().pushToast('success', `Updated project "${updated.name}".`);
        return updated;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to update project.'
        );
        return null;
      }
    },

    deleteProject: async (projectId, reassignToProjectId) => {
      try {
        const result = await api.deleteProject(projectId, reassignToProjectId);
        const { projects, projectBoardCounts, boards } = await fetchProjectsAndBoards();
        set({ projects, projectBoardCounts, boards });
        if (get().activeProjectId === projectId) {
          await get().selectProject(result.reassignedToProjectId);
        }
        get().pushToast('info', 'Project deleted.');
        return true;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to delete project.'
        );
        return false;
      }
    },

    selectBoard: async (boardId) => {
      const switchId = ++boardSwitchSeq;
      set({ loading: true, selectedCardId: null, selectedCardIds: [] });
      try {
        const graph = await api.getBoardGraph(boardId);
        if (switchId !== boardSwitchSeq) return;
        const nextViewMode =
          (graph.board.boardType ?? 'flow') === 'flat' ? 'graph' : get().viewMode;
        const boardProjectId = getBoardProjectId(graph.board);
        const currentProjectId = get().activeProjectId;
        const nextProjectId =
          currentProjectId === 'all' || currentProjectId === boardProjectId
            ? currentProjectId
            : boardProjectId;
        if (nextProjectId !== currentProjectId) {
          writePersistedProjectId(nextProjectId);
        }
        set({
          activeProjectId: nextProjectId,
          activeBoardId: boardId,
          graph,
          loading: false,
          viewMode: nextViewMode,
        });
      } catch (error) {
        if (switchId !== boardSwitchSeq) return;
        set({ loading: false });
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to load board.'
        );
      }
    },

    createBoard: async (title, description = '', boardType = 'flow', projectId) => {
      try {
        const targetProjectId =
          projectId ??
          (get().activeProjectId === 'all' ? DEFAULT_PROJECT_ID : get().activeProjectId);
        const board = await api.createBoard({
          title,
          description,
          boardType,
          ...(typeof api.listProjects === 'function' ? { projectId: targetProjectId } : {}),
        });
        const { projects, projectBoardCounts, boards } = await fetchProjectsAndBoards();
        const graph = await api.getBoardGraph(board.id);
        const nextViewMode = boardType === 'flat' ? 'graph' : get().viewMode;
        set({
          projects,
          projectBoardCounts,
          boards,
          activeBoardId: board.id,
          graph,
          selectedCardId: null,
          viewMode: nextViewMode,
        });
        get().pushToast('success', `Created ${boardType} board "${board.title}".`);
        return board;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to create board.'
        );
        return null;
      }
    },

    convertBoardType: async (boardId, targetType, strategy = 'demote_incompatible') => {
      try {
        await api.convertBoardType(boardId, { targetType, strategy });
        const { projects, projectBoardCounts, boards } = await fetchProjectsAndBoards();
        const isCurrent = get().activeBoardId === boardId;
        const graph = isCurrent ? await api.getBoardGraph(boardId) : get().graph;
        const nextViewMode = isCurrent && targetType === 'flat' ? 'graph' : get().viewMode;
        set({ projects, projectBoardCounts, boards, graph, viewMode: nextViewMode });
        get().pushToast('success', `Converted board to "${targetType}" mode.`);
        return true;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to convert board type.'
        );
        return false;
      }
    },

    updateBoard: async (boardId, patch) => {
      try {
        const updated = await api.updateBoard(boardId, patch);
        const { projects, projectBoardCounts, boards } = await fetchProjectsAndBoards();
        const isCurrent = get().activeBoardId === boardId;
        const graph = isCurrent ? await api.getBoardGraph(boardId) : get().graph;
        set({ projects, projectBoardCounts, boards, graph });
        get().pushToast('success', `Updated board "${updated.title}".`);
        return updated;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to update board.'
        );
        return null;
      }
    },

    moveBoardToProject: async (boardId, targetProjectId) => {
      const updated = await get().updateBoard(boardId, { projectId: targetProjectId });
      if (updated && get().activeBoardId === boardId) {
        const activeProject = get().activeProjectId;
        if (activeProject !== 'all' && activeProject !== targetProjectId) {
          await get().selectProject(activeProject);
        }
      }
      return updated;
    },

    duplicateBoard: async (boardId, options = {}) => {
      try {
        const graph = await api.duplicateBoard(boardId, options);
        const { projects, projectBoardCounts, boards } = await fetchProjectsAndBoards();
        const dupProjectId = getBoardProjectId(graph.board);
        const nextProjectId =
          get().activeProjectId === 'all' || get().activeProjectId === dupProjectId
            ? get().activeProjectId
            : dupProjectId;
        set({
          projects,
          projectBoardCounts,
          activeProjectId: nextProjectId,
          boards,
          activeBoardId: graph.board.id,
          graph,
          selectedCardId: null,
          selectedCardIds: [],
        });
        get().pushToast('success', `Duplicated board "${graph.board.title}".`);
        return graph;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to duplicate board.'
        );
        return null;
      }
    },

    archiveBoard: async (boardId, archived = true) => {
      try {
        const updated = await api.updateBoard(boardId, { isArchived: archived });
        const { projects, projectBoardCounts, boards } = await fetchProjectsAndBoards();
        set({ projects, projectBoardCounts, boards });
        if (archived && get().activeBoardId === boardId && !get().showArchivedBoards) {
          await get().selectProject(get().activeProjectId);
        } else if (get().activeBoardId === boardId) {
          const graph = await api.getBoardGraph(boardId);
          set({ graph });
        }
        get().pushToast(
          'info',
          archived
            ? `Archived "${updated.title}".`
            : `Restored "${updated.title}".`
        );
        return updated;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to update board archive status.'
        );
        return null;
      }
    },

    deleteBoard: async (boardId) => {
      try {
        await api.deleteBoard(boardId);
        let { projects, projectBoardCounts, boards } = await fetchProjectsAndBoards();
        if (boards.length === 0 && typeof api.listProjects !== 'function') {
          const fallback = await api.createBoard({
            title: 'Untitled Board',
            description: '',
          });
          boards = [fallback];
          projectBoardCounts = computeBoardCounts(projects, boards);
        }

        const activeProject = get().activeProjectId;
        const visibleInProject = boards.filter((b) =>
          isBoardVisibleInProject(b, activeProject, get().showArchivedBoards)
        );
        const currentActive = get().activeBoardId;
        const nextBoardId =
          currentActive === boardId
            ? (visibleInProject[0]?.id ?? null)
            : (currentActive ?? visibleInProject[0]?.id ?? null);
        const graph = nextBoardId ? await api.getBoardGraph(nextBoardId) : null;
        set({
          projects,
          projectBoardCounts,
          boards,
          activeBoardId: nextBoardId,
          graph,
          selectedCardId: null,
          selectedCardIds: [],
        });
        get().pushToast('info', 'Board deleted.');
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to delete board.'
        );
      }
    },

    setProjectModalOpen: (open) => set({ projectModalOpen: open }),
    setBoardSearchQuery: (query) => set({ boardSearchQuery: query }),
    setBoardTypeFilter: (filter) => set({ boardTypeFilter: filter }),
    setShowArchivedBoards: (show) => set({ showArchivedBoards: show }),
    setBoardSortBy: (sortBy) => set({ boardSortBy: sortBy }),
    setBoardSortOrder: (sortOrder) => set({ boardSortOrder: sortOrder }),
    toggleBoardList: () => set((state) => ({ boardListOpen: !state.boardListOpen })),
    setBoardListOpen: (open) => set({ boardListOpen: open }),

    refreshActiveBoard: async () => {
      const requestedBoardId = get().activeBoardId;
      const switchId = boardSwitchSeq;
      try {
        const { projects, projectBoardCounts, boards } = await fetchProjectsAndBoards();
        const activeProjectId = get().activeProjectId;
        const resolvedProjectId: string | 'all' =
          activeProjectId === 'all' || projects.some((p) => p.id === activeProjectId)
            ? activeProjectId
            : DEFAULT_PROJECT_ID;

        const visibleInProject = boards.filter((b) =>
          isBoardVisibleInProject(b, resolvedProjectId, get().showArchivedBoards)
        );
        if (visibleInProject.length === 0) {
          if (get().activeBoardId === requestedBoardId && switchId === boardSwitchSeq) {
            set({
              projects,
              projectBoardCounts,
              activeProjectId: resolvedProjectId,
              boards,
              activeBoardId: null,
              graph: null,
              selectedCardId: null,
              selectedCardIds: [],
              lightboxState: null,
            });
          } else {
            set({ projects, projectBoardCounts, boards });
          }
          return;
        }

        const targetBoardId =
          requestedBoardId &&
          boards.some((b) => b.id === requestedBoardId)
            ? requestedBoardId
            : visibleInProject[0]!.id;

        const graph = await api.getBoardGraph(targetBoardId);
        // Ignore stale graph responses if the user switched/imported another board while in flight
        if (get().activeBoardId !== requestedBoardId || switchId !== boardSwitchSeq) {
          set({ projects, projectBoardCounts, boards });
          return;
        }

        const switchedBoard = targetBoardId !== requestedBoardId;
        const cardIdSet = new Set(graph.cards.map((c) => c.id));
        const currentSelectedCardId = switchedBoard ? null : get().selectedCardId;
        const stillExists =
          currentSelectedCardId !== null && cardIdSet.has(currentSelectedCardId);
        const nextSelectedIds = switchedBoard
          ? []
          : get().selectedCardIds.filter((id) => cardIdSet.has(id));
        const nextViewMode =
          (graph.board.boardType ?? 'flow') === 'flat' ? 'graph' : get().viewMode;

        set({
          projects,
          projectBoardCounts,
          activeProjectId: resolvedProjectId,
          boards,
          activeBoardId: targetBoardId,
          graph,
          selectedCardId: stillExists
            ? currentSelectedCardId
            : nextSelectedIds.length === 1
              ? nextSelectedIds[0]!
              : null,
          selectedCardIds: nextSelectedIds,
          lightboxState: switchedBoard ? null : get().lightboxState,
          viewMode: nextViewMode,
        });
      } catch {
        // Ignore transient refresh failures.
      }
    },

    selectCard: (cardId) =>
      set({
        selectedCardId: cardId,
        selectedCardIds: cardId ? [cardId] : [],
      }),

    setSelectedCardIds: (cardIds) => {
      const unique = Array.from(new Set(cardIds.filter(Boolean)));
      set({
        selectedCardIds: unique,
        selectedCardId: unique.length === 1 ? unique[0]! : null,
      });
    },

    openLightbox: (cardId, attachmentId) => set({ lightboxState: { cardId, attachmentId } }),
    closeLightbox: () => set({ lightboxState: null }),

    setViewMode: (mode) => set({ viewMode: mode }),

    createCard: async (input) => {
      const boardId = get().activeBoardId;
      if (!boardId) return null;
      try {
        const card = await api.createCard({ boardId, ...input });
        await get().refreshActiveBoard();
        set({ selectedCardId: card.id, selectedCardIds: [card.id] });
        return card;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to create card.'
        );
        return null;
      }
    },

    updateCard: async (cardId, patch) => {
      try {
        await api.updateCard(cardId, patch);
        await get().refreshActiveBoard();
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to update card.'
        );
      }
    },

    updateCardPositions: async (positions) => {
      if (positions.length === 0) return;
      try {
        await Promise.all(
          positions.map((p) => api.updateCard(p.cardId, { posX: p.posX, posY: p.posY }))
        );
        await get().refreshActiveBoard();
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to save card positions.'
        );
      }
    },

    commitPositionChanges: async (nextPositions, options = {}) => {
      const boardId = get().activeBoardId;
      const graph = get().graph;
      if (!boardId || !graph || nextPositions.length === 0) return false;

      const currentById = new Map(graph.cards.map((c) => [c.id, c]));
      const beforeOverrideById = new Map(
        (options.beforePositions ?? []).map((p) => [p.cardId, p])
      );

      const before: CardPositionSnapshot[] = [];
      const after: CardPositionSnapshot[] = [];

      for (const next of nextPositions) {
        const current = currentById.get(next.cardId);
        if (!current) continue;
        const beforeSource = beforeOverrideById.get(next.cardId);
        const prevX = Math.round(beforeSource ? beforeSource.posX : current.posX);
        const prevY = Math.round(beforeSource ? beforeSource.posY : current.posY);
        const nextX = Math.round(next.posX);
        const nextY = Math.round(next.posY);
        if (prevX === nextX && prevY === nextY) continue;
        before.push({ cardId: next.cardId, posX: prevX, posY: prevY });
        after.push({ cardId: next.cardId, posX: nextX, posY: nextY });
      }

      if (after.length === 0) return false;

      const label = options.label ?? 'layout change';
      const afterMap = new Map(after.map((p) => [p.cardId, p]));

      set((state) => {
        const existing = state.positionHistoryByBoard[boardId] ?? { undo: [], redo: [] };
        const nextUndo = [...existing.undo, { label, before, after }].slice(-MAX_POSITION_HISTORY);
        return {
          graph: state.graph
            ? {
                ...state.graph,
                cards: state.graph.cards.map((c) => {
                  const target = afterMap.get(c.id);
                  return target ? { ...c, posX: target.posX, posY: target.posY } : c;
                }),
              }
            : null,
          positionHistoryByBoard: {
            ...state.positionHistoryByBoard,
            [boardId]: { undo: nextUndo, redo: [] },
          },
        };
      });

      await get().updateCardPositions(after);
      return true;
    },

    undoPositionChange: async () => {
      const boardId = get().activeBoardId;
      const graph = get().graph;
      if (!boardId || !graph) return false;
      const history = get().positionHistoryByBoard[boardId];
      if (!history || history.undo.length === 0) return false;

      const entry = history.undo[history.undo.length - 1]!;
      const activeIds = new Set(graph.cards.map((c) => c.id));
      const restorePositions = entry.before.filter((p) => activeIds.has(p.cardId));
      const restoreMap = new Map(restorePositions.map((p) => [p.cardId, p]));

      set((state) => {
        const curr = state.positionHistoryByBoard[boardId] ?? { undo: [], redo: [] };
        return {
          graph: state.graph
            ? {
                ...state.graph,
                cards: state.graph.cards.map((c) => {
                  const target = restoreMap.get(c.id);
                  return target ? { ...c, posX: target.posX, posY: target.posY } : c;
                }),
              }
            : null,
          positionHistoryByBoard: {
            ...state.positionHistoryByBoard,
            [boardId]: {
              undo: curr.undo.slice(0, -1),
              redo: [...curr.redo, entry].slice(-MAX_POSITION_HISTORY),
            },
          },
        };
      });

      if (restorePositions.length > 0) {
        await get().updateCardPositions(restorePositions);
      }
      get().pushToast('info', `Undid ${entry.label}.`);
      return true;
    },

    redoPositionChange: async () => {
      const boardId = get().activeBoardId;
      const graph = get().graph;
      if (!boardId || !graph) return false;
      const history = get().positionHistoryByBoard[boardId];
      if (!history || history.redo.length === 0) return false;

      const entry = history.redo[history.redo.length - 1]!;
      const activeIds = new Set(graph.cards.map((c) => c.id));
      const applyPositions = entry.after.filter((p) => activeIds.has(p.cardId));
      const applyMap = new Map(applyPositions.map((p) => [p.cardId, p]));

      set((state) => {
        const curr = state.positionHistoryByBoard[boardId] ?? { undo: [], redo: [] };
        return {
          graph: state.graph
            ? {
                ...state.graph,
                cards: state.graph.cards.map((c) => {
                  const target = applyMap.get(c.id);
                  return target ? { ...c, posX: target.posX, posY: target.posY } : c;
                }),
              }
            : null,
          positionHistoryByBoard: {
            ...state.positionHistoryByBoard,
            [boardId]: {
              undo: [...curr.undo, entry].slice(-MAX_POSITION_HISTORY),
              redo: curr.redo.slice(0, -1),
            },
          },
        };
      });

      if (applyPositions.length > 0) {
        await get().updateCardPositions(applyPositions);
      }
      get().pushToast('info', `Redid ${entry.label}.`);
      return true;
    },

    togglePinCards: async (cardIds, pinned) => {
      const graph = get().graph;
      if (!graph || cardIds.length === 0) return;
      const uniqueIds = Array.from(new Set(cardIds));
      const cardById = new Map(graph.cards.map((c) => [c.id, c]));
      const targets = uniqueIds
        .map((id) => cardById.get(id))
        .filter((c): c is Card => Boolean(c));
      if (targets.length === 0) return;

      const nextPinned =
        pinned !== undefined ? pinned : targets.some((c) => !c.isPinned);

      try {
        await Promise.all(
          targets.map((c) => api.updateCard(c.id, { isPinned: nextPinned }))
        );
        await get().refreshActiveBoard();
        get().pushToast(
          'info',
          targets.length === 1
            ? nextPinned
              ? `Pinned "${targets[0]!.title}".`
              : `Unpinned "${targets[0]!.title}".`
            : nextPinned
              ? `Pinned ${targets.length} cards.`
              : `Unpinned ${targets.length} cards.`
        );
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to update pin state.'
        );
      }
    },

    deleteCard: async (cardId) => {
      try {
        await api.deleteCard(cardId);
        set((state) => {
          const nextIds = state.selectedCardIds.filter((id) => id !== cardId);
          return {
            selectedCardIds: nextIds,
            selectedCardId:
              state.selectedCardId === cardId
                ? nextIds.length === 1
                  ? nextIds[0]!
                  : null
                : state.selectedCardId,
            lightboxState: state.lightboxState?.cardId === cardId ? null : state.lightboxState,
          };
        });
        await get().refreshActiveBoard();
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to delete card.'
        );
      }
    },

    attachImageToCard: async (cardId, file, options = {}) => {
      try {
        const result = await api.attachImageToCard(cardId, file, options);
        await get().refreshActiveBoard();
        get().pushToast('success', 'Image attached to card.');
        return result;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to attach image.'
        );
        return null;
      }
    },

    createImageCard: async (input) => {
      const boardId = get().activeBoardId;
      if (!boardId) return null;
      try {
        const result = await api.createImageCard({ boardId, ...input });
        await get().refreshActiveBoard();
        set({ selectedCardId: result.card.id });
        get().pushToast('success', `Created image card "${result.card.title}".`);
        return result;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to create image card.'
        );
        return null;
      }
    },

    updateAttachment: async (attachmentId, patch) => {
      try {
        const updated = await api.updateAttachment(attachmentId, patch);
        await get().refreshActiveBoard();
        return updated;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to update image attachment.'
        );
        return null;
      }
    },

    reorderCardAttachments: async (cardId, attachmentIds) => {
      try {
        await api.reorderCardAttachments(cardId, attachmentIds);
        await get().refreshActiveBoard();
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to reorder image attachments.'
        );
      }
    },

    removeAttachment: async (attachmentId) => {
      try {
        await api.removeAttachment(attachmentId);
        set((state) => ({
          lightboxState:
            state.lightboxState?.attachmentId === attachmentId ? null : state.lightboxState,
        }));
        await get().refreshActiveBoard();
        get().pushToast('info', 'Image attachment removed.');
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to remove attachment.'
        );
      }
    },

    connectCards: async (sourceCardId, targetCardId, relationType = 'blocks', options = {}) => {
      const boardId = get().activeBoardId;
      if (!boardId) return;
      try {
        await api.connectCards({
          boardId,
          sourceCardId,
          targetCardId,
          relationType,
          ...options,
        });
        await get().refreshActiveBoard();
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to connect cards.'
        );
      }
    },

    updateEdge: async (edgeId, patch) => {
      try {
        await api.updateEdge(edgeId, patch);
        await get().refreshActiveBoard();
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to update edge.'
        );
      }
    },

    disconnectCards: async (edgeId) => {
      try {
        await api.disconnectCards(edgeId);
        await get().refreshActiveBoard();
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to remove edge.'
        );
      }
    },

    splitCard: async (cardId, subCards, linkMode) => {
      try {
        await api.splitCard(cardId, { subCards, linkMode });
        set({ selectedCardId: null });
        await get().refreshActiveBoard();
        get().pushToast('success', `Split card into ${subCards.length} child cards.`);
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to split card.'
        );
      }
    },

    computeTimelineLayout: async () => {
      const boardId = get().activeBoardId;
      if (!boardId) return;
      try {
        const result = await api.computeTimelineLayout(boardId);
        await get().refreshActiveBoard();
        get().pushToast(
          'success',
          `Sorted timeline across ${result.steps.length} step(s).`
        );
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to compute timeline layout.'
        );
      }
    },

    moveCardToTimelineStep: async (cardId, step) => {
      const safeStep = Math.max(0, Math.floor(step));
      await get().updateCard(cardId, { timelineOrder: safeStep });
    },

    setConflictModalOpen: (open) => set({ conflictModalOpen: open }),
    setExportModalOpen: (open) => set({ exportModalOpen: open }),
    setImportMermaidModalOpen: (open) => set({ importMermaidModalOpen: open }),

    triggerSync: async () => {
      const boardId = get().activeBoardId;
      if (!boardId) return;
      set({ syncing: true });
      try {
        const result = await api.syncBoard(boardId);
        const conflictData = await api.listConflicts(boardId);
        await get().refreshActiveBoard();
        set({
          syncing: false,
          conflicts: conflictData.conflicts,
          syncConfigured: conflictData.syncConfigured,
        });
        if (result.newConflicts.length > 0) {
          get().pushToast(
            'info',
            `Synced board with ${result.newConflicts.length} conflict(s) to review.`
          );
          set({ conflictModalOpen: true });
        } else {
          get().pushToast('success', 'Board synced with Google Drive.');
        }
      } catch (error) {
        set({ syncing: false });
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to sync board.'
        );
      }
    },

    resolveConflict: async (conflictId, action) => {
      const boardId = get().activeBoardId;
      if (!boardId) return;
      try {
        await api.resolveConflict(boardId, conflictId, action);
        const conflictData = await api.listConflicts(boardId);
        await get().refreshActiveBoard();
        set({ conflicts: conflictData.conflicts });
        get().pushToast('success', 'Conflict resolved.');
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to resolve conflict.'
        );
      }
    },

    fetchExportMarkdown: async (options) => {
      const boardId = get().activeBoardId;
      if (!boardId) return null;
      try {
        return await api.exportBoardMarkdown(boardId, options ?? { includeTranscripts: true });
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to generate Markdown export.'
        );
        return null;
      }
    },

    fetchExportMermaid: async (options) => {
      const boardId = get().activeBoardId;
      if (!boardId) return null;
      try {
        return await api.exportBoardMermaid(boardId, options);
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to generate Mermaid export.'
        );
        return null;
      }
    },

    fetchExportDot: async (options) => {
      const boardId = get().activeBoardId;
      if (!boardId) return null;
      try {
        return await api.exportBoardDot(boardId, options);
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to generate Graphviz DOT export.'
        );
        return null;
      }
    },

    fetchExportSvg: async (options) => {
      const boardId = get().activeBoardId;
      if (!boardId) return null;
      try {
        return await api.exportBoardSvg(boardId, options);
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to generate SVG snapshot.'
        );
        return null;
      }
    },

    fetchExportPng: async (options) => {
      const boardId = get().activeBoardId;
      if (!boardId) return null;
      try {
        return await api.exportBoardPng(boardId, options);
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to generate PNG snapshot.'
        );
        return null;
      }
    },

    exportMarkdown: async (options) => {
      const result = await get().fetchExportMarkdown(options);
      if (!result) return null;
      triggerBrowserDownload(
        new Blob([result.markdown], { type: 'text/markdown;charset=utf-8' }),
        result.filename
      );
      get().pushToast('success', `Exported ${result.filename}`);
      return result;
    },

    exportMermaid: async (options) => {
      const result = await get().fetchExportMermaid(options);
      if (!result) return null;
      triggerBrowserDownload(
        new Blob([result.mermaid], { type: 'text/plain;charset=utf-8' }),
        result.filename
      );
      get().pushToast('success', `Exported ${result.filename}`);
      return result;
    },

    exportDot: async (options) => {
      const result = await get().fetchExportDot(options);
      if (!result) return null;
      triggerBrowserDownload(
        new Blob([result.dot], { type: 'text/vnd.graphviz;charset=utf-8' }),
        result.filename
      );
      get().pushToast('success', `Exported ${result.filename}`);
      return result;
    },

    exportSvg: async (options) => {
      const result = await get().fetchExportSvg(options);
      if (!result) return null;
      triggerBrowserDownload(
        new Blob([result.svg], { type: 'image/svg+xml;charset=utf-8' }),
        result.filename
      );
      get().pushToast('success', `Exported ${result.filename}`);
      return result;
    },

    exportPng: async (options) => {
      const result = await get().fetchExportPng(options);
      if (!result) return null;
      triggerBrowserDownload(base64ToBlob(result.base64, result.mimeType), result.filename);
      get().pushToast('success', `Exported ${result.filename}`);
      return result;
    },

    exportJson: async () => {
      const boardId = get().activeBoardId;
      if (!boardId) return null;
      try {
        const result = await api.exportBoardJson(boardId);
        triggerBrowserDownload(
          new Blob([result.json], { type: 'application/json;charset=utf-8' }),
          result.filename
        );
        get().pushToast('success', `Saved ${result.filename}`);
        return result;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to save board.'
        );
        return null;
      }
    },

    exportProjectJson: async (projectId, includeArchived = false) => {
      try {
        const result = await api.exportProjectJson(projectId, includeArchived);
        triggerBrowserDownload(
          new Blob([result.json], { type: 'application/json;charset=utf-8' }),
          result.filename
        );
        get().pushToast(
          'success',
          `Exported ${result.filename} (${result.boardCount} board${result.boardCount === 1 ? '' : 's'}).`
        );
        return result;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to export project JSON.'
        );
        return null;
      }
    },

    importProjectJson: async (jsonText, options = {}) => {
      const switchId = ++boardSwitchSeq;
      try {
        const result = await api.importProjectJson(jsonText, options);
        const { projects, projectBoardCounts, boards } = await fetchProjectsAndBoards();
        const firstImportedBoard = result.graphs[0]?.board ?? null;
        const freshGraph = firstImportedBoard
          ? await api.getBoardGraph(firstImportedBoard.id).catch(() => result.graphs[0] ?? null)
          : null;

        writePersistedProjectId(result.project.id);
        if (switchId !== boardSwitchSeq) {
          set({ projects, projectBoardCounts, boards });
          return result;
        }
        set({
          projects,
          projectBoardCounts,
          activeProjectId: result.project.id,
          boards,
          activeBoardId: freshGraph ? freshGraph.board.id : null,
          graph: freshGraph,
          selectedCardId: null,
          selectedCardIds: [],
          projectModalOpen: false,
        });
        get().pushToast(
          'success',
          `Imported project "${result.project.name}" (${result.importedBoardCount} board${result.importedBoardCount === 1 ? '' : 's'}).`
        );
        return result;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to import project JSON.'
        );
        return null;
      }
    },

    importJson: async (jsonText) => {
      try {
        const parsed = JSON.parse(jsonText) as { format?: unknown };
        if (parsed && typeof parsed === 'object' && parsed.format === 'ariadeck-project') {
          const importedProject = await get().importProjectJson(jsonText);
          return importedProject?.graphs[0] ?? null;
        }
      } catch {
        // Fall through to board JSON importer for standard validation error reporting.
      }

      const switchId = ++boardSwitchSeq;
      try {
        const targetProjectId =
          get().activeProjectId === 'all' ? DEFAULT_PROJECT_ID : get().activeProjectId;
        const imported = await api.importBoardJson(
          jsonText,
          typeof api.listProjects === 'function' ? { projectId: targetProjectId } : undefined
        );
        const [{ projects, projectBoardCounts, boards }, freshGraph] = await Promise.all([
          fetchProjectsAndBoards(),
          api.getBoardGraph(imported.board.id).catch(() => imported),
        ]);
        if (switchId !== boardSwitchSeq) {
          set({ projects, projectBoardCounts, boards });
          return freshGraph;
        }
        set({
          projects,
          projectBoardCounts,
          boards,
          activeBoardId: freshGraph.board.id,
          graph: freshGraph,
          selectedCardId: null,
        });
        get().pushToast(
          'success',
          `Imported "${freshGraph.board.title}" (${freshGraph.cards.length} cards, ${freshGraph.edges.length} edges).`
        );
        return freshGraph;
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to import board JSON.'
        );
        return null;
      }
    },

    importMermaid: async (mermaidText, options = {}) => {
      const switchId = ++boardSwitchSeq;
      try {
        const targetProjectId =
          get().activeProjectId === 'all' ? DEFAULT_PROJECT_ID : get().activeProjectId;
        const effectiveOptions =
          options.targetBoardId || typeof api.listProjects !== 'function'
            ? options
            : { projectId: targetProjectId, ...options };
        const result = await api.importBoardMermaid(mermaidText, effectiveOptions);
        const targetId = result.graph.board.id;
        const [{ projects, projectBoardCounts, boards }, freshGraph] = await Promise.all([
          fetchProjectsAndBoards(),
          api.getBoardGraph(targetId).catch(() => result.graph),
        ]);
        if (switchId !== boardSwitchSeq) {
          set({ projects, projectBoardCounts, boards });
          return { ...result, graph: freshGraph };
        }
        set({
          projects,
          projectBoardCounts,
          boards,
          activeBoardId: freshGraph.board.id,
          graph: freshGraph,
          selectedCardId: null,
          selectedCardIds: [],
          importMermaidModalOpen: false,
        });
        const warnSuffix =
          result.warnings.length > 0
            ? ` (${result.warnings.length} warning${result.warnings.length === 1 ? '' : 's'})`
            : '';
        const message =
          result.mode === 'append'
            ? `Appended ${result.importedCardIds.length} cards and ${result.importedEdgeIds.length} edges to "${freshGraph.board.title}"${warnSuffix}.`
            : `Imported "${freshGraph.board.title}" (${result.importedCardIds.length} cards, ${result.importedEdgeIds.length} edges)${warnSuffix}.`;
        get().pushToast('success', message);
        return { ...result, graph: freshGraph };
      } catch (error) {
        get().pushToast(
          'error',
          error instanceof Error ? error.message : 'Failed to import Mermaid diagram.'
        );
        return null;
      }
    },

    startEventStream: () => {
      return api.subscribeEvents({
        onConnected: () => {
          const wasDisconnected = get().connectionStatus === 'disconnected';
          set({ connectionStatus: 'connected' });
          if (wasDisconnected) {
            void get().refreshActiveBoard();
          }
        },
        onError: () => set({ connectionStatus: 'disconnected' }),
        onEvent: (event: GraphEvent) => {
          const currentActiveId = get().activeBoardId;
          if (event.type.startsWith('project:')) {
            void get().refreshActiveBoard();
          } else if (
            event.boardId &&
            currentActiveId !== null &&
            event.boardId !== currentActiveId
          ) {
            void fetchProjectsAndBoards()
              .then(({ projects, projectBoardCounts, boards }) =>
                set({ projects, projectBoardCounts, boards })
              )
              .catch(() => undefined);
          } else {
            void get().refreshActiveBoard();
          }
          if (event.deviceId === 'ariadeck-mcp-server') {
            get().pushToast('info', `AI agent updated the board (${event.type}).`);
          }
        },
      });
    },
  }));
}

export const useBoardStore = createBoardStore();
