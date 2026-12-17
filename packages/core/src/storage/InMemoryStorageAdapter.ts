import {
  DEFAULT_PROJECT_ID,
  DEFAULT_PROJECT_NAME,
  type Board,
  type Card,
  type CardAttachment,
  type ConflictRecord,
  type Edge,
  type Project,
  type SyncOutboxEntry,
} from '../types/models.js';
import type { NewSyncOutboxEntry, StorageAdapter } from './StorageAdapter.js';

function clone<T>(value: T): T {
  return structuredClone(value);
}

/**
 * In-memory StorageAdapter implementation for fast unit testing and
 * browser-only previews without native SQLite dependencies.
 */
export class InMemoryStorageAdapter implements StorageAdapter {
  private projects = new Map<string, Project>();
  private boards = new Map<string, Board>();
  private cards = new Map<string, Card>();
  private edges = new Map<string, Edge>();
  private attachments = new Map<string, CardAttachment>();
  private outbox: SyncOutboxEntry[] = [];
  private conflicts = new Map<string, ConflictRecord>();
  private nextOutboxSeq = 1;

  async initialize(): Promise<void> {
    if (!this.projects.has(DEFAULT_PROJECT_ID)) {
      const nowIso = new Date().toISOString();
      this.projects.set(DEFAULT_PROJECT_ID, {
        id: DEFAULT_PROJECT_ID,
        name: DEFAULT_PROJECT_NAME,
        description: 'Default project for Ariadeck boards.',
        color: null,
        sortOrder: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
        updatedByDeviceId: 'system',
        version: 1,
        deletedAt: null,
      });
    }
  }

  async close(): Promise<void> {
    // No-op for in-memory storage.
  }

  async runInTransaction<T>(fn: () => Promise<T>): Promise<T> {
    const snapshot = {
      projects: clone(this.projects),
      boards: clone(this.boards),
      cards: clone(this.cards),
      edges: clone(this.edges),
      attachments: clone(this.attachments),
      outbox: clone(this.outbox),
      conflicts: clone(this.conflicts),
      nextOutboxSeq: this.nextOutboxSeq,
    };

    try {
      return await fn();
    } catch (error) {
      this.projects = snapshot.projects;
      this.boards = snapshot.boards;
      this.cards = snapshot.cards;
      this.edges = snapshot.edges;
      this.attachments = snapshot.attachments;
      this.outbox = snapshot.outbox;
      this.conflicts = snapshot.conflicts;
      this.nextOutboxSeq = snapshot.nextOutboxSeq;
      throw error;
    }
  }

  async listProjects(includeDeleted = false): Promise<Project[]> {
    return Array.from(this.projects.values())
      .filter((p) => includeDeleted || p.deletedAt === null)
      .sort((a, b) => {
        if (a.id === DEFAULT_PROJECT_ID && b.id !== DEFAULT_PROJECT_ID) return -1;
        if (b.id === DEFAULT_PROJECT_ID && a.id !== DEFAULT_PROJECT_ID) return 1;
        const orderCmp = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
        if (orderCmp !== 0) return orderCmp;
        return a.createdAt.localeCompare(b.createdAt);
      })
      .map(clone);
  }

  async getProject(projectId: string, includeDeleted = false): Promise<Project | null> {
    const project = this.projects.get(projectId);
    if (!project || (!includeDeleted && project.deletedAt !== null)) {
      return null;
    }
    return clone(project);
  }

  async saveProject(project: Project): Promise<void> {
    this.projects.set(project.id, {
      ...clone(project),
      color: project.color ?? null,
      sortOrder: project.sortOrder ?? 0,
    });
  }

  async listBoards(includeDeleted = false): Promise<Board[]> {
    return Array.from(this.boards.values())
      .filter((b) => includeDeleted || b.deletedAt === null)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((b) => ({
        ...clone(b),
        projectId: b.projectId && b.projectId.trim() ? b.projectId.trim() : DEFAULT_PROJECT_ID,
        isArchived: Boolean(b.isArchived),
      }));
  }

  async getBoard(boardId: string, includeDeleted = false): Promise<Board | null> {
    const board = this.boards.get(boardId);
    if (!board || (!includeDeleted && board.deletedAt !== null)) {
      return null;
    }
    return {
      ...clone(board),
      projectId:
        board.projectId && board.projectId.trim() ? board.projectId.trim() : DEFAULT_PROJECT_ID,
      isArchived: Boolean(board.isArchived),
    };
  }

  async saveBoard(board: Board): Promise<void> {
    this.boards.set(board.id, {
      ...clone(board),
      projectId:
        board.projectId && board.projectId.trim() ? board.projectId.trim() : DEFAULT_PROJECT_ID,
      isArchived: Boolean(board.isArchived),
    });
  }

  async listCardsByBoard(boardId: string, includeDeleted = false): Promise<Card[]> {
    return Array.from(this.cards.values())
      .filter((c) => c.boardId === boardId && (includeDeleted || c.deletedAt === null))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(clone);
  }

  async getCard(cardId: string, includeDeleted = false): Promise<Card | null> {
    const card = this.cards.get(cardId);
    if (!card || (!includeDeleted && card.deletedAt !== null)) {
      return null;
    }
    return clone(card);
  }

  async saveCard(card: Card): Promise<void> {
    this.cards.set(card.id, clone(card));
  }

  async listEdgesByBoard(boardId: string, includeDeleted = false): Promise<Edge[]> {
    return Array.from(this.edges.values())
      .filter((e) => e.boardId === boardId && (includeDeleted || e.deletedAt === null))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(clone);
  }

  async getEdge(edgeId: string, includeDeleted = false): Promise<Edge | null> {
    const edge = this.edges.get(edgeId);
    if (!edge || (!includeDeleted && edge.deletedAt !== null)) {
      return null;
    }
    return clone(edge);
  }

  async saveEdge(edge: Edge): Promise<void> {
    this.edges.set(edge.id, clone(edge));
  }

  async listAllAttachments(includeDeleted = false): Promise<CardAttachment[]> {
    return Array.from(this.attachments.values())
      .filter((a) => includeDeleted || a.deletedAt === null)
      .sort(
        (a, b) =>
          (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.createdAt.localeCompare(b.createdAt)
      )
      .map(clone);
  }

  async listAttachmentsByBoard(boardId: string, includeDeleted = false): Promise<CardAttachment[]> {
    return Array.from(this.attachments.values())
      .filter((a) => a.boardId === boardId && (includeDeleted || a.deletedAt === null))
      .sort(
        (a, b) =>
          (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.createdAt.localeCompare(b.createdAt)
      )
      .map(clone);
  }

  async listAttachmentsByCard(cardId: string, includeDeleted = false): Promise<CardAttachment[]> {
    return Array.from(this.attachments.values())
      .filter((a) => a.cardId === cardId && (includeDeleted || a.deletedAt === null))
      .sort(
        (a, b) =>
          (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.createdAt.localeCompare(b.createdAt)
      )
      .map(clone);
  }

  async getAttachment(attachmentId: string, includeDeleted = false): Promise<CardAttachment | null> {
    const att = this.attachments.get(attachmentId);
    if (!att || (!includeDeleted && att.deletedAt !== null)) {
      return null;
    }
    return clone(att);
  }

  async saveAttachment(attachment: CardAttachment): Promise<void> {
    this.attachments.set(attachment.id, clone(attachment));
  }

  async appendOutbox(entry: NewSyncOutboxEntry): Promise<SyncOutboxEntry> {
    const created: SyncOutboxEntry = {
      ...clone(entry),
      seq: this.nextOutboxSeq++,
    };
    this.outbox.push(created);
    return clone(created);
  }

  async listUnsyncedOutbox(boardId: string): Promise<SyncOutboxEntry[]> {
    return this.outbox
      .filter((entry) => entry.boardId === boardId && entry.syncedAt === null)
      .map(clone);
  }

  async markOutboxSynced(seqIds: number[], syncedAt: string): Promise<void> {
    const idSet = new Set(seqIds);
    for (const entry of this.outbox) {
      if (idSet.has(entry.seq)) {
        entry.syncedAt = syncedAt;
      }
    }
  }

  async listConflicts(boardId: string, includeResolved = false): Promise<ConflictRecord[]> {
    return Array.from(this.conflicts.values())
      .filter((c) => c.boardId === boardId && (includeResolved || c.resolvedAt === null))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(clone);
  }

  async saveConflict(conflict: ConflictRecord): Promise<void> {
    this.conflicts.set(conflict.id, clone(conflict));
  }
}
