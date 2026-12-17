import type {
  Board,
  BoardConversionAnalysis,
  BoardConversionStrategy,
  BoardGraph,
  BoardType,
  Card,
  CardAttachment,
  CardDisplayMode,
  CardStatus,
  CardType,
  ConflictRecord,
  ConflictResolutionAction,
  DeleteProjectResult,
  DuplicateBoardOptions,
  Edge,
  EdgeDirection,
  EdgeStyleVariant,
  ExportTheme,
  GraphEvent,
  GraphvizExportOptions,
  GraphvizExportResult,
  ImageAttachmentResult,
  ImportProjectJsonOptions,
  ImportProjectJsonResult,
  JsonExportResult,
  ListBoardsOptions,
  MarkdownExportResult,
  MermaidExportOptions,
  MermaidExportResult,
  MermaidImportOptions,
  MermaidImportResult,
  Project,
  ProjectJsonExportResult,
  RelationType,
  SnapshotViewMode,
  SplitCardResult,
  SplitEdgeInheritance,
  SplitSubCardInput,
  SvgExportResult,
  SyncBoardResult,
  TimelineSortResult,
} from '@ariadeck/core';

export interface MarkdownExportApiOptions {
  includeTranscripts?: boolean;
  includeMermaid?: boolean;
}

export interface SnapshotExportApiOptions {
  view?: SnapshotViewMode;
  theme?: ExportTheme;
  includeHeader?: boolean;
  includeContent?: boolean;
  includeTags?: boolean;
  includeEdgeLabels?: boolean;
  includeBackgroundGrid?: boolean;
  embedImages?: boolean;
}

export interface PngExportApiOptions extends SnapshotExportApiOptions {
  scale?: number;
}

export interface PngExportApiResult {
  filename: string;
  mimeType: 'image/png';
  width: number;
  height: number;
  base64: string;
}

export function buildMediaThumbUrl(attachmentId: string, baseUrl = ''): string {
  return `${baseUrl}/api/media/attachments/${encodeURIComponent(attachmentId)}/thumb`;
}

export function buildMediaOriginalUrl(attachmentId: string, baseUrl = ''): string {
  return `${baseUrl}/api/media/attachments/${encodeURIComponent(attachmentId)}/original`;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export interface ProjectBoardCounts {
  active: number;
  archived: number;
}

export interface ListProjectsResponse {
  projects: Project[];
  boardCounts: Record<string, ProjectBoardCounts>;
}

export interface AuthStatus {
  authRequired: boolean;
  authenticated: boolean;
}

export interface AriadeckApiClient {
  checkHealth(): Promise<{ status: string; service: string; version: string }>;
  getAuthStatus(): Promise<AuthStatus>;
  login(token: string): Promise<AuthStatus>;
  logout(): Promise<AuthStatus>;
  listProjects(): Promise<ListProjectsResponse>;
  createProject(input: {
    name: string;
    description?: string;
    color?: string | null;
  }): Promise<Project>;
  updateProject(
    projectId: string,
    patch: { name?: string; description?: string; color?: string | null; sortOrder?: number }
  ): Promise<Project>;
  deleteProject(projectId: string, reassignToProjectId?: string): Promise<DeleteProjectResult>;
  exportProjectJson(projectId: string, includeArchived?: boolean): Promise<ProjectJsonExportResult>;
  importProjectJson(
    json: string,
    options?: ImportProjectJsonOptions
  ): Promise<ImportProjectJsonResult>;
  listBoards(options?: ListBoardsOptions): Promise<Board[]>;
  createBoard(input: {
    title: string;
    description?: string;
    boardType?: BoardType;
    projectId?: string;
    isArchived?: boolean;
  }): Promise<Board>;
  updateBoard(
    boardId: string,
    patch: { title?: string; description?: string; projectId?: string; isArchived?: boolean }
  ): Promise<Board>;
  duplicateBoard(boardId: string, options?: DuplicateBoardOptions): Promise<BoardGraph>;
  convertBoardType(
    boardId: string,
    input: { targetType: BoardType; dryRun?: boolean; strategy?: BoardConversionStrategy }
  ): Promise<{ board?: Board; analysis: BoardConversionAnalysis }>;
  deleteBoard(boardId: string): Promise<void>;
  getBoardGraph(boardId: string): Promise<BoardGraph>;
  createCard(input: {
    boardId: string;
    title: string;
    content?: string;
    cardType?: CardType;
    displayMode?: CardDisplayMode;
    status?: CardStatus;
    tags?: string[];
    posX?: number;
    posY?: number;
    isPinned?: boolean;
  }): Promise<Card>;
  updateCard(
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
  ): Promise<Card>;
  deleteCard(cardId: string): Promise<void>;
  attachImageToCard(
    cardId: string,
    file: Blob,
    options?: {
      caption?: string;
      setAsCover?: boolean;
      displayMode?: CardDisplayMode;
    }
  ): Promise<ImageAttachmentResult>;
  createImageCard(input: {
    boardId: string;
    title: string;
    file: Blob;
    content?: string;
    caption?: string;
    cardType?: CardType;
    displayMode?: CardDisplayMode;
    posX?: number;
    posY?: number;
  }): Promise<ImageAttachmentResult>;
  updateAttachment(
    attachmentId: string,
    patch: {
      caption?: string | null;
      isCover?: boolean;
      sortOrder?: number;
    }
  ): Promise<CardAttachment>;
  reorderCardAttachments(cardId: string, attachmentIds: string[]): Promise<CardAttachment[]>;
  removeAttachment(attachmentId: string): Promise<void>;
  connectCards(input: {
    boardId: string;
    sourceCardId: string;
    targetCardId: string;
    relationType?: RelationType;
    direction?: EdgeDirection;
    label?: string;
    styleVariant?: EdgeStyleVariant;
    color?: string | null;
  }): Promise<Edge>;
  updateEdge(
    edgeId: string,
    patch: {
      relationType?: RelationType;
      direction?: EdgeDirection;
      label?: string | null;
      styleVariant?: EdgeStyleVariant;
      color?: string | null;
    }
  ): Promise<Edge>;
  disconnectCards(edgeId: string): Promise<void>;
  splitCard(
    cardId: string,
    input: {
      subCards: SplitSubCardInput[];
      linkMode?: 'sequential' | 'parallel';
      edgeInheritance?: SplitEdgeInheritance;
    }
  ): Promise<SplitCardResult>;
  computeTimelineLayout(boardId: string): Promise<TimelineSortResult>;
  exportBoardMarkdown(
    boardId: string,
    options?: boolean | MarkdownExportApiOptions
  ): Promise<MarkdownExportResult>;
  exportBoardMermaid(
    boardId: string,
    options?: MermaidExportOptions
  ): Promise<MermaidExportResult>;
  exportBoardDot(
    boardId: string,
    options?: GraphvizExportOptions
  ): Promise<GraphvizExportResult>;
  exportBoardSvg(
    boardId: string,
    options?: SnapshotExportApiOptions
  ): Promise<SvgExportResult>;
  exportBoardPng(
    boardId: string,
    options?: PngExportApiOptions
  ): Promise<PngExportApiResult>;
  exportBoardJson(boardId: string): Promise<JsonExportResult>;
  importBoardJson(
    json: string,
    options?: string | { titleOverride?: string; projectId?: string }
  ): Promise<BoardGraph>;
  importBoardMermaid(
    mermaid: string,
    options?: MermaidImportOptions
  ): Promise<MermaidImportResult>;
  listConflicts(boardId: string): Promise<{ conflicts: ConflictRecord[]; syncConfigured: boolean }>;
  resolveConflict(
    boardId: string,
    conflictId: string,
    action: ConflictResolutionAction
  ): Promise<ConflictRecord>;
  syncBoard(boardId: string): Promise<SyncBoardResult>;
  subscribeEvents(handlers: {
    onConnected?: () => void;
    onEvent: (event: GraphEvent) => void;
    onError?: () => void;
  }): () => void;
}

const DESKTOP_DEVICE_ID = 'ariadeck-desktop-web';

export function createAriadeckApiClient(baseUrl = ''): AriadeckApiClient {
  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${baseUrl}${path}`, {
      credentials: 'include',
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'x-ariadeck-device-id': DESKTOP_DEVICE_ID,
        ...(init?.headers ?? {}),
      },
    });

    if (!res.ok) {
      let code = 'HTTP_ERROR';
      let message = `Request failed with status ${res.status}`;
      try {
        const body = (await res.json()) as { error?: { code?: string; message?: string } };
        if (body.error?.code) code = body.error.code;
        if (body.error?.message) message = body.error.message;
      } catch {
        // Ignore JSON parsing failure for non-JSON error responses.
      }
      throw new ApiError(res.status, code, message);
    }

    if (res.status === 204) {
      return undefined as T;
    }
    return (await res.json()) as T;
  }

  return {
    checkHealth: () => request('/api/health'),
    getAuthStatus: () => request<AuthStatus>('/api/auth/status'),
    login: (token) =>
      request<AuthStatus>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ token }),
      }),
    logout: () =>
      request<AuthStatus>('/api/auth/logout', {
        method: 'POST',
      }),
    listProjects: () => request<ListProjectsResponse>('/api/projects'),
    createProject: async (input) => {
      const data = await request<{ project: Project }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return data.project;
    },
    updateProject: async (projectId, patch) => {
      const data = await request<{ project: Project }>(
        `/api/projects/${encodeURIComponent(projectId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }
      );
      return data.project;
    },
    deleteProject: async (projectId, reassignToProjectId) => {
      const qs = reassignToProjectId
        ? `?reassignToProjectId=${encodeURIComponent(reassignToProjectId)}`
        : '';
      const data = await request<{ result: DeleteProjectResult }>(
        `/api/projects/${encodeURIComponent(projectId)}${qs}`,
        { method: 'DELETE' }
      );
      return data.result;
    },
    exportProjectJson: (projectId, includeArchived = false) =>
      request<ProjectJsonExportResult>(
        `/api/projects/${encodeURIComponent(projectId)}/export/json?includeArchived=${String(includeArchived)}`
      ),
    importProjectJson: (json, options = {}) =>
      request<ImportProjectJsonResult>('/api/projects/import/json', {
        method: 'POST',
        body: JSON.stringify({ json, ...options }),
      }),
    listBoards: async (options = {}) => {
      const params = new URLSearchParams();
      if (options.projectId) params.set('projectId', options.projectId);
      if (options.includeArchived !== undefined) {
        params.set('includeArchived', String(options.includeArchived));
      }
      if (options.boardType) params.set('boardType', options.boardType);
      if (options.query) params.set('q', options.query);
      if (options.sortBy) params.set('sortBy', options.sortBy);
      if (options.sortOrder) params.set('sortOrder', options.sortOrder);
      const qs = params.toString();
      const data = await request<{ boards: Board[] }>(`/api/boards${qs ? `?${qs}` : ''}`);
      return data.boards;
    },
    createBoard: async (input) => {
      const data = await request<{ board: Board }>('/api/boards', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return data.board;
    },
    updateBoard: async (boardId, patch) => {
      const data = await request<{ board: Board }>(`/api/boards/${boardId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      return data.board;
    },
    duplicateBoard: async (boardId, options = {}) => {
      const data = await request<{ graph: BoardGraph }>(
        `/api/boards/${encodeURIComponent(boardId)}/duplicate`,
        {
          method: 'POST',
          body: JSON.stringify(options),
        }
      );
      return data.graph;
    },
    deleteBoard: async (boardId) => {
      await request<void>(`/api/boards/${boardId}`, { method: 'DELETE' });
    },
    convertBoardType: (boardId, input) =>
      request<{ board?: Board; analysis: BoardConversionAnalysis }>(
        `/api/boards/${boardId}/convert-type`,
        {
          method: 'POST',
          body: JSON.stringify(input),
        }
      ),
    getBoardGraph: (boardId) => request<BoardGraph>(`/api/boards/${boardId}/graph`),
    createCard: async (input) => {
      const data = await request<{ card: Card }>('/api/cards', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return data.card;
    },
    updateCard: async (cardId, patch) => {
      const data = await request<{ card: Card }>(`/api/cards/${cardId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      return data.card;
    },
    deleteCard: async (cardId) => {
      await request<void>(`/api/cards/${cardId}`, { method: 'DELETE' });
    },
    attachImageToCard: async (cardId, file, options = {}) => {
      const params = new URLSearchParams();
      if (options.caption !== undefined) params.set('caption', options.caption);
      if (options.setAsCover !== undefined) params.set('setAsCover', String(options.setAsCover));
      if (options.displayMode !== undefined) params.set('displayMode', options.displayMode);
      const qs = params.toString();
      const contentType =
        file.type === 'image/jpeg' || file.type === 'image/png'
          ? file.type
          : 'application/octet-stream';
      return request<ImageAttachmentResult>(
        `/api/cards/${encodeURIComponent(cardId)}/attachments/image${qs ? `?${qs}` : ''}`,
        {
          method: 'POST',
          headers: { 'Content-Type': contentType },
          body: file,
        }
      );
    },
    createImageCard: async (input) => {
      const params = new URLSearchParams({
        boardId: input.boardId,
        title: input.title,
      });
      if (input.content !== undefined) params.set('content', input.content);
      if (input.caption !== undefined) params.set('caption', input.caption);
      if (input.cardType !== undefined) params.set('cardType', input.cardType);
      if (input.displayMode !== undefined) params.set('displayMode', input.displayMode);
      if (input.posX !== undefined) params.set('posX', String(Math.round(input.posX)));
      if (input.posY !== undefined) params.set('posY', String(Math.round(input.posY)));
      const contentType =
        input.file.type === 'image/jpeg' || input.file.type === 'image/png'
          ? input.file.type
          : 'application/octet-stream';
      return request<ImageAttachmentResult>(`/api/cards/image?${params.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': contentType },
        body: input.file,
      });
    },
    updateAttachment: async (attachmentId, patch) => {
      const data = await request<{ attachment: CardAttachment }>(
        `/api/attachments/${encodeURIComponent(attachmentId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }
      );
      return data.attachment;
    },
    reorderCardAttachments: async (cardId, attachmentIds) => {
      const data = await request<{ attachments: CardAttachment[] }>(
        `/api/cards/${encodeURIComponent(cardId)}/attachments/reorder`,
        {
          method: 'PUT',
          body: JSON.stringify({ attachmentIds }),
        }
      );
      return data.attachments;
    },
    removeAttachment: async (attachmentId) => {
      await request<void>(`/api/attachments/${encodeURIComponent(attachmentId)}`, {
        method: 'DELETE',
      });
    },
    connectCards: async (input) => {
      const data = await request<{ edge: Edge }>('/api/edges', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return data.edge;
    },
    updateEdge: async (edgeId, patch) => {
      const data = await request<{ edge: Edge }>(`/api/edges/${edgeId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      return data.edge;
    },
    disconnectCards: async (edgeId) => {
      await request<void>(`/api/edges/${edgeId}`, { method: 'DELETE' });
    },
    splitCard: (cardId, input) =>
      request<SplitCardResult>(`/api/cards/${cardId}/split`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    computeTimelineLayout: (boardId) =>
      request<TimelineSortResult>(`/api/boards/${boardId}/timeline/compute`, {
        method: 'POST',
      }),
    exportBoardMarkdown: (boardId, options = true) => {
      const normalized: MarkdownExportApiOptions =
        typeof options === 'boolean' ? { includeTranscripts: options } : options;
      const params = new URLSearchParams();
      if (normalized.includeTranscripts !== undefined) {
        params.set('includeTranscripts', String(normalized.includeTranscripts));
      }
      if (normalized.includeMermaid !== undefined) {
        params.set('includeMermaid', String(normalized.includeMermaid));
      }
      const qs = params.toString();
      return request<MarkdownExportResult>(
        `/api/boards/${boardId}/export/markdown${qs ? `?${qs}` : ''}`
      );
    },
    exportBoardMermaid: (boardId, options = {}) => {
      const params = new URLSearchParams();
      if (options.direction) params.set('direction', options.direction);
      if (options.groupByStep !== undefined) params.set('groupByStep', String(options.groupByStep));
      if (options.includeStyles !== undefined) {
        params.set('includeStyles', String(options.includeStyles));
      }
      if (options.includeStatus !== undefined) {
        params.set('includeStatus', String(options.includeStatus));
      }
      const qs = params.toString();
      return request<MermaidExportResult>(
        `/api/boards/${boardId}/export/mermaid${qs ? `?${qs}` : ''}`
      );
    },
    exportBoardDot: (boardId, options = {}) => {
      const params = new URLSearchParams();
      if (options.rankdir) params.set('rankdir', options.rankdir);
      if (options.theme) params.set('theme', options.theme);
      if (options.groupByStep !== undefined) params.set('groupByStep', String(options.groupByStep));
      if (options.preservePositions !== undefined) {
        params.set('preservePositions', String(options.preservePositions));
      }
      if (options.includeMetadata !== undefined) {
        params.set('includeMetadata', String(options.includeMetadata));
      }
      const qs = params.toString();
      return request<GraphvizExportResult>(
        `/api/boards/${boardId}/export/dot${qs ? `?${qs}` : ''}`
      );
    },
    exportBoardSvg: (boardId, options = {}) => {
      const params = new URLSearchParams();
      if (options.view) params.set('view', options.view);
      if (options.theme) params.set('theme', options.theme);
      if (options.includeHeader !== undefined) {
        params.set('includeHeader', String(options.includeHeader));
      }
      if (options.includeContent !== undefined) {
        params.set('includeContent', String(options.includeContent));
      }
      if (options.includeTags !== undefined) params.set('includeTags', String(options.includeTags));
      if (options.includeEdgeLabels !== undefined) {
        params.set('includeEdgeLabels', String(options.includeEdgeLabels));
      }
      if (options.includeBackgroundGrid !== undefined) {
        params.set('includeBackgroundGrid', String(options.includeBackgroundGrid));
      }
      if (options.embedImages !== undefined) {
        params.set('embedImages', String(options.embedImages));
      }
      const qs = params.toString();
      return request<SvgExportResult>(`/api/boards/${boardId}/export/svg${qs ? `?${qs}` : ''}`);
    },
    exportBoardPng: (boardId, options = {}) => {
      const params = new URLSearchParams();
      if (options.view) params.set('view', options.view);
      if (options.theme) params.set('theme', options.theme);
      if (options.scale !== undefined) params.set('scale', String(options.scale));
      if (options.includeHeader !== undefined) {
        params.set('includeHeader', String(options.includeHeader));
      }
      if (options.includeContent !== undefined) {
        params.set('includeContent', String(options.includeContent));
      }
      if (options.includeTags !== undefined) params.set('includeTags', String(options.includeTags));
      if (options.includeEdgeLabels !== undefined) {
        params.set('includeEdgeLabels', String(options.includeEdgeLabels));
      }
      if (options.includeBackgroundGrid !== undefined) {
        params.set('includeBackgroundGrid', String(options.includeBackgroundGrid));
      }
      if (options.embedImages !== undefined) {
        params.set('embedImages', String(options.embedImages));
      }
      const qs = params.toString();
      return request<PngExportApiResult>(`/api/boards/${boardId}/export/png${qs ? `?${qs}` : ''}`);
    },
    exportBoardJson: (boardId) =>
      request<JsonExportResult>(`/api/boards/${boardId}/export/json`),
    importBoardJson: async (json, titleOrOptions) => {
      const opts =
        typeof titleOrOptions === 'string'
          ? { titleOverride: titleOrOptions }
          : (titleOrOptions ?? {});
      const data = await request<{ graph: BoardGraph }>('/api/boards/import', {
        method: 'POST',
        body: JSON.stringify({
          json,
          ...(opts.titleOverride !== undefined ? { titleOverride: opts.titleOverride } : {}),
          ...(opts.projectId !== undefined ? { projectId: opts.projectId } : {}),
        }),
      });
      return data.graph;
    },
    importBoardMermaid: async (mermaid, options = {}) => {
      if (options.targetBoardId) {
        return request<MermaidImportResult>(
          `/api/boards/${options.targetBoardId}/import/mermaid`,
          {
            method: 'POST',
            body: JSON.stringify({
              mermaid,
              ...(options.defaultCardType !== undefined
                ? { defaultCardType: options.defaultCardType }
                : {}),
              ...(options.blockIndex !== undefined ? { blockIndex: options.blockIndex } : {}),
            }),
          }
        );
      }
      return request<MermaidImportResult>('/api/boards/import/mermaid', {
        method: 'POST',
        body: JSON.stringify({
          mermaid,
          ...(options.title !== undefined ? { title: options.title } : {}),
          ...(options.description !== undefined ? { description: options.description } : {}),
          ...(options.projectId !== undefined ? { projectId: options.projectId } : {}),
          ...(options.boardType !== undefined ? { boardType: options.boardType } : {}),
          ...(options.defaultCardType !== undefined
            ? { defaultCardType: options.defaultCardType }
            : {}),
          ...(options.blockIndex !== undefined ? { blockIndex: options.blockIndex } : {}),
        }),
      });
    },
    listConflicts: (boardId) =>
      request<{ conflicts: ConflictRecord[]; syncConfigured: boolean }>(
        `/api/boards/${boardId}/conflicts`
      ),
    resolveConflict: async (boardId, conflictId, action) => {
      const data = await request<{ conflict: ConflictRecord }>(
        `/api/boards/${boardId}/conflicts/${conflictId}/resolve`,
        {
          method: 'POST',
          body: JSON.stringify(action),
        }
      );
      return data.conflict;
    },
    syncBoard: (boardId) =>
      request<SyncBoardResult>(`/api/boards/${boardId}/sync`, {
        method: 'POST',
      }),
    subscribeEvents: ({ onConnected, onEvent, onError }) => {
      if (typeof EventSource === 'undefined') {
        return () => undefined;
      }
      const source = new EventSource(`${baseUrl}/api/events`, {
        withCredentials: true,
      });
      source.addEventListener('connected', () => {
        onConnected?.();
      });
      source.addEventListener('graph', (evt) => {
        try {
          const parsed = JSON.parse((evt as MessageEvent<string>).data) as GraphEvent;
          onEvent(parsed);
        } catch {
          // Ignore malformed event payloads.
        }
      });
      source.onerror = () => {
        onError?.();
      };
      return () => {
        source.close();
      };
    },
  };
}
