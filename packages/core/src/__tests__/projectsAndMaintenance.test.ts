import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  BoardGraphService,
  CyclicDependencyError,
  DEFAULT_PROJECT_ID,
  DEFAULT_PROJECT_NAME,
  InMemoryStorageAdapter,
  NotFoundError,
  ValidationError,
  parseAndValidateProjectJson,
  type GraphEvent,
} from '../index.js';
import { SqliteStorageAdapter } from '../storage/SqliteStorageAdapter.js';

describe('Projects, SQLite v5 migration, and Board Maintenance', () => {
  it('migrates legacy v4 SQLite databases to v5 and assigns boards to default project', async () => {
    const db = new Database(':memory:');
    // Re-create a v4-style schema without projects table or boards.project_id / is_archived
    db.exec(`
      CREATE TABLE boards (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        board_type TEXT NOT NULL DEFAULT 'flow',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by_device_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        deleted_at TEXT
      );
      CREATE TABLE cards (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        card_type TEXT NOT NULL DEFAULT 'idea',
        display_mode TEXT NOT NULL DEFAULT 'standard',
        status TEXT NOT NULL DEFAULT 'todo',
        tags_json TEXT NOT NULL DEFAULT '[]',
        pos_x REAL NOT NULL DEFAULT 0,
        pos_y REAL NOT NULL DEFAULT 0,
        is_pinned INTEGER NOT NULL DEFAULT 0,
        timeline_order INTEGER,
        start_at TEXT,
        end_at TEXT,
        split_from_card_id TEXT,
        merged_from_card_ids_json TEXT,
        replaced_by_card_ids_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by_device_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        deleted_at TEXT
      );
      CREATE TABLE edges (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL,
        source_card_id TEXT NOT NULL,
        target_card_id TEXT NOT NULL,
        relation_type TEXT NOT NULL DEFAULT 'blocks',
        direction TEXT NOT NULL DEFAULT 'directed',
        label TEXT,
        style_variant TEXT NOT NULL DEFAULT 'solid',
        color TEXT,
        is_conflicted INTEGER NOT NULL DEFAULT 0,
        conflict_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by_device_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        deleted_at TEXT
      );
      CREATE TABLE card_attachments (
        id TEXT PRIMARY KEY,
        card_id TEXT NOT NULL,
        board_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        local_uri TEXT NOT NULL,
        remote_file_id TEXT,
        mime_type TEXT NOT NULL,
        file_size INTEGER NOT NULL DEFAULT 0,
        sha256 TEXT,
        width INTEGER,
        height INTEGER,
        thumbnail_uri TEXT,
        caption TEXT,
        is_cover INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER,
        transcript TEXT,
        sync_status TEXT NOT NULL DEFAULT 'local_only',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by_device_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        deleted_at TEXT
      );
      CREATE TABLE sync_outbox (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        board_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        synced_at TEXT
      );
      CREATE TABLE conflicts (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        conflict_type TEXT NOT NULL,
        local_snapshot_json TEXT NOT NULL,
        remote_snapshot_json TEXT NOT NULL,
        resolved_at TEXT,
        created_at TEXT NOT NULL
      );
    `);

    const now = '2026-01-01T00:00:00.000Z';
    db.prepare(
      `INSERT INTO boards (id, title, description, board_type, created_at, updated_at, updated_by_device_id, version, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL)`
    ).run('legacy-b1', 'Legacy Board', 'Pre-project board', 'flow', now, now, 'legacy-dev');

    // Run migration via a temporary file-backed SQLite database using backup/serialize
    const serialized = db.serialize();
    db.close();

    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ariadeck-v4-'));
    const tmpDbPath = path.join(tmpDir, 'legacy.db');
    fs.writeFileSync(tmpDbPath, serialized);

    try {
      const storage = new SqliteStorageAdapter(tmpDbPath);
      await storage.initialize();
      const service = new BoardGraphService(storage, { deviceId: 'test-dev' });

      const projects = await service.listProjects();
      expect(projects.map((p) => p.id)).toContain(DEFAULT_PROJECT_ID);
      expect(projects[0]?.name).toBe(DEFAULT_PROJECT_NAME);

      const boards = await service.listBoards();
      expect(boards).toHaveLength(1);
      expect(boards[0]?.id).toBe('legacy-b1');
      expect(boards[0]?.projectId).toBe(DEFAULT_PROJECT_ID);
      expect(boards[0]?.isArchived).toBe(false);

      await storage.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports project CRUD, color validation, default protection, and board reassignment on delete', async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.initialize();
    const service = new BoardGraphService(storage, { deviceId: 'test-dev' });
    const events: GraphEvent[] = [];
    service.eventBus.subscribe((evt) => events.push(evt));

    const initialProjects = await service.listProjects();
    expect(initialProjects).toHaveLength(1);
    expect(initialProjects[0]?.id).toBe(DEFAULT_PROJECT_ID);

    await expect(
      service.createProject({ name: 'Bad Color', color: 'not-a-color' })
    ).rejects.toThrow(ValidationError);

    const alpha = await service.createProject({
      name: 'Alpha App',
      description: 'Core engineering',
      color: '#10b981',
    });
    const beta = await service.createProject({
      name: 'Beta Story',
      color: '#6366f1',
    });

    expect(events.some((e) => e.type === 'project:created' && e.entityIds[0] === alpha.id)).toBe(
      true
    );

    const updatedAlpha = await service.updateProject(alpha.id, {
      name: 'Alpha Platform',
      description: 'Updated scope',
      color: '#0ea5e9',
    });
    expect(updatedAlpha.name).toBe('Alpha Platform');
    expect(updatedAlpha.color).toBe('#0ea5e9');

    const b1 = await service.createBoard({ title: 'Active Flow', projectId: alpha.id });
    const b2 = await service.createBoard({
      title: 'Archived Flat',
      projectId: alpha.id,
      boardType: 'flat',
      isArchived: true,
    });

    await expect(service.deleteProject(DEFAULT_PROJECT_ID)).rejects.toThrow(ValidationError);

    // Delete Alpha and reassign its boards (including archived) to Beta
    const delResult = await service.deleteProject(alpha.id, {
      reassignToProjectId: beta.id,
    });
    expect(delResult.reassignedToProjectId).toBe(beta.id);
    expect(delResult.reassignedBoardIds).toEqual(expect.arrayContaining([b1.id, b2.id]));

    await expect(service.getProject(alpha.id)).rejects.toThrow(NotFoundError);

    const betaBoards = await service.listBoards({
      projectId: beta.id,
      includeArchived: true,
    });
    expect(betaBoards).toHaveLength(2);
    expect(betaBoards.every((b) => b.projectId === beta.id)).toBe(true);
  });

  it('filters, searches, sorts, moves, archives, and duplicates boards cleanly', async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.initialize();
    let tick = 0;
    const service = new BoardGraphService(storage, {
      deviceId: 'test-dev',
      now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++tick)).toISOString(),
    });

    const p1 = await service.createProject({ name: 'Project One' });
    const p2 = await service.createProject({ name: 'Project Two' });

    const bA = await service.createBoard({
      title: 'Zebra Architecture',
      description: 'System diagram',
      boardType: 'flat',
      projectId: p1.id,
    });
    const bB = await service.createBoard({
      title: 'Alpha Sprint',
      description: 'Execution roadmap',
      boardType: 'flow',
      projectId: p1.id,
    });
    const bC = await service.createBoard({
      title: 'Archived Old Plan',
      projectId: p1.id,
      isArchived: true,
    });
    await service.createBoard({ title: 'Other Project Board', projectId: p2.id });

    // Default active list for p1 excludes archived
    const p1Active = await service.listBoards({ projectId: p1.id });
    expect(p1Active.map((b) => b.id)).toEqual([bA.id, bB.id]);

    // Filter by query + boardType + sortBy title
    const searchRes = await service.listBoards({
      projectId: p1.id,
      query: 'roadmap',
      boardType: 'flow',
    });
    expect(searchRes.map((b) => b.id)).toEqual([bB.id]);

    const sortedByTitle = await service.listBoards({
      projectId: p1.id,
      includeArchived: true,
      sortBy: 'title',
      sortOrder: 'asc',
    });
    expect(sortedByTitle.map((b) => b.title)).toEqual([
      'Alpha Sprint',
      'Archived Old Plan',
      'Zebra Architecture',
    ]);

    // Archive and restore
    await service.archiveBoard(bA.id, true);
    expect((await service.listBoards({ projectId: p1.id })).map((b) => b.id)).toEqual([bB.id]);
    await service.archiveBoard(bA.id, false);

    // Populate bB with cards, edges, and attachments, then duplicate into p2
    const c1 = await service.createCard({
      boardId: bB.id,
      title: 'Step 1',
      content: 'Initial',
      isPinned: true,
      posX: 120,
      posY: 220,
    });
    const c2 = await service.createCard({ boardId: bB.id, title: 'Step 2' });
    await service.connectCards(bB.id, c1.id, c2.id, 'blocks', { label: 'then' });
    await service.addAttachment({
      cardId: c1.id,
      boardId: bB.id,
      kind: 'image',
      localUri: 'media/abc.png',
      mimeType: 'image/png',
      fileSize: 512,
      sha256: 'abc',
      isCover: true,
      caption: 'Diagram',
    });

    const dupGraph = await service.duplicateBoard(bB.id, { projectId: p2.id });
    expect(dupGraph.board.id).not.toBe(bB.id);
    expect(dupGraph.board.title).toBe('Alpha Sprint (Copy)');
    expect(dupGraph.board.projectId).toBe(p2.id);
    expect(dupGraph.board.isArchived).toBe(false);
    expect(dupGraph.cards).toHaveLength(2);
    expect(dupGraph.cards[0]?.id).not.toBe(c1.id);
    expect(dupGraph.cards.find((c) => c.title === 'Step 1')?.isPinned).toBe(true);
    expect(dupGraph.edges).toHaveLength(1);
    expect(dupGraph.edges[0]?.label).toBe('then');
    expect(dupGraph.attachments).toHaveLength(1);
    expect(dupGraph.attachments[0]?.localUri).toBe('media/abc.png');
    expect(dupGraph.attachments[0]?.boardId).toBe(dupGraph.board.id);

    // Move duplicated board back to p1
    const moved = await service.moveBoardToProject(dupGraph.board.id, p1.id);
    expect(moved.projectId).toBe(p1.id);
  });

  it('exports and imports project JSON bundles in create and merge modes with strict validation', async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.initialize();
    const service = new BoardGraphService(storage, { deviceId: 'test-dev' });

    const proj = await service.createProject({
      name: 'Kernel Subsystem',
      description: 'Shared repo boards',
      color: '#f59e0b',
    });
    const activeBoard = await service.createBoard({
      title: 'Tracing Flow',
      projectId: proj.id,
      boardType: 'flow',
    });
    const c1 = await service.createCard({ boardId: activeBoard.id, title: 'Probe' });
    const c2 = await service.createCard({ boardId: activeBoard.id, title: 'Ring Buffer' });
    await service.connectCards(activeBoard.id, c1.id, c2.id, 'causes');

    const archivedBoard = await service.createBoard({
      title: 'Old Notes',
      projectId: proj.id,
      boardType: 'flat',
      isArchived: true,
    });
    await service.createCard({ boardId: archivedBoard.id, title: 'Legacy' });

    // Default export excludes archived boards
    const exportedActiveOnly = await service.exportProjectToJson(proj.id);
    expect(exportedActiveOnly.filename).toBe('ariadeck-project-kernel-subsystem.json');
    expect(exportedActiveOnly.boardCount).toBe(1);
    expect(exportedActiveOnly.payload.project).toEqual({
      name: 'Kernel Subsystem',
      description: 'Shared repo boards',
      color: '#f59e0b',
    });

    // Export with archived boards
    const exportedWithArchived = await service.exportProjectToJson(proj.id, {
      includeArchived: true,
    });
    expect(exportedWithArchived.boardCount).toBe(2);
    expect(exportedWithArchived.payload.boards[1]?.board.isArchived).toBe(true);

    // Import into a brand new project (create mode)
    const importedCreate = await service.importProjectFromJson(exportedWithArchived.json, {
      nameOverride: 'Kernel Subsystem Mirror',
    });
    expect(importedCreate.mode).toBe('create');
    expect(importedCreate.project.id).not.toBe(proj.id);
    expect(importedCreate.project.name).toBe('Kernel Subsystem Mirror');
    expect(importedCreate.importedBoardCount).toBe(2);
    expect(importedCreate.graphs[0]?.board.projectId).toBe(importedCreate.project.id);
    expect(importedCreate.graphs[1]?.board.isArchived).toBe(true);

    // Merge into Default project
    const importedMerge = await service.importProjectFromJson(exportedActiveOnly.json, {
      mode: 'merge',
      targetProjectId: DEFAULT_PROJECT_ID,
    });
    expect(importedMerge.mode).toBe('merge');
    expect(importedMerge.project.id).toBe(DEFAULT_PROJECT_ID);
    expect(importedMerge.importedBoardCount).toBe(1);
    const defaultBoards = await service.listBoards({ projectId: DEFAULT_PROJECT_ID });
    expect(defaultBoards).toHaveLength(1);
    expect(defaultBoards[0]?.title).toBe('Tracing Flow');

    // Empty project export & import works cleanly
    const emptyProj = await service.createProject({ name: 'Empty Set' });
    const emptyExport = await service.exportProjectToJson(emptyProj.id);
    expect(emptyExport.boardCount).toBe(0);
    const parsedEmpty = parseAndValidateProjectJson(emptyExport.json);
    expect(parsedEmpty.boards).toEqual([]);

    // Validation errors report exact board indices
    await expect(
      service.importProjectFromJson({
        format: 'ariadeck-project',
        schemaVersion: 1,
        project: { name: 'Broken' },
        boards: [
          {
            format: 'ariadeck-board',
            schemaVersion: 1,
            board: { title: '' },
            cards: [],
          },
        ],
      })
    ).rejects.toThrow(/boards\[0\]/);

    // Cyclic flow board in project bundle rolls back without creating partial project
    const projectsBeforeCycle = await service.listProjects();
    await expect(
      service.importProjectFromJson({
        format: 'ariadeck-project',
        schemaVersion: 1,
        project: { name: 'Should Rollback' },
        boards: [
          {
            format: 'ariadeck-board',
            schemaVersion: 1,
            board: { title: 'Cyclic Flow', boardType: 'flow' },
            cards: [
              { id: 'a', title: 'A' },
              { id: 'b', title: 'B' },
            ],
            edges: [
              { sourceCardId: 'a', targetCardId: 'b', relationType: 'blocks' },
              { sourceCardId: 'b', targetCardId: 'a', relationType: 'blocks' },
            ],
          },
        ],
      })
    ).rejects.toThrow(CyclicDependencyError);
    expect(await service.listProjects()).toHaveLength(projectsBeforeCycle.length);
  });
});
