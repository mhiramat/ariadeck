import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  BoardGraphService,
  DEFAULT_PROJECT_ID,
  InMemoryStorageAdapter,
  type Board,
  type Project,
  type SyncOutboxEntry,
} from '@ariadeck/core';
import { coalesceOutboxEntriesToGraphEvents } from '../externalChangeWatcher.js';
import { createHttpApp } from '../httpServer.js';
import { createAriadeckMcpServer, MCP_DEVICE_ID } from '../mcpServer.js';

function parseToolText(result: Awaited<ReturnType<Client['callTool']>>): unknown {
  const content = result.content as Array<{ type: string; text?: string }>;
  return JSON.parse(content[0]?.text ?? '{}');
}

describe('Projects and Board Maintenance (REST, ExternalChangeWatcher, MCP)', () => {
  let service: BoardGraphService;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.initialize();
    service = new BoardGraphService(storage, { deviceId: 'ariadeck-test' });
    const app = createHttpApp(service);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('serves project CRUD, board filtering/sorting, duplicate/archive, and project JSON export/import over REST', async () => {
    // Create two projects
    const p1Res = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Repo Alpha', description: 'Main repo', color: '#10b981' }),
    });
    expect(p1Res.status).toBe(201);
    const { project: p1 } = (await p1Res.json()) as { project: Project };

    const p2Res = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Repo Beta' }),
    });
    expect(p2Res.status).toBe(201);
    const { project: p2 } = (await p2Res.json()) as { project: Project };

    // Create boards in Repo Alpha
    const b1Res = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Architecture', projectId: p1.id, boardType: 'flat' }),
    });
    expect(b1Res.status).toBe(201);
    const { board: b1 } = (await b1Res.json()) as { board: Board };

    const b2Res = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Old Spec', projectId: p1.id, isArchived: true }),
    });
    expect(b2Res.status).toBe(201);
    const { board: b2 } = (await b2Res.json()) as { board: Board };

    // List projects includes board counts
    const listProjRes = await fetch(`${baseUrl}/api/projects`);
    expect(listProjRes.status).toBe(200);
    const listProjBody = (await listProjRes.json()) as {
      projects: Project[];
      boardCounts: Record<string, { active: number; archived: number }>;
    };
    expect(listProjBody.boardCounts[p1.id]).toEqual({ active: 1, archived: 1 });

    // Query boards filtered by projectId & query & includeArchived
    const filteredBoardsRes = await fetch(
      `${baseUrl}/api/boards?projectId=${encodeURIComponent(p1.id)}&includeArchived=true&sortBy=title&sortOrder=asc`
    );
    expect(filteredBoardsRes.status).toBe(200);
    const { boards: filteredBoards } = (await filteredBoardsRes.json()) as { boards: Board[] };
    expect(filteredBoards.map((b) => b.id)).toEqual([b1.id, b2.id]);

    // Duplicate board into Repo Beta
    const dupRes = await fetch(`${baseUrl}/api/boards/${b1.id}/duplicate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Architecture Copy', projectId: p2.id }),
    });
    expect(dupRes.status).toBe(201);
    const dupBody = (await dupRes.json()) as { graph: { board: Board } };
    expect(dupBody.graph.board.projectId).toBe(p2.id);
    expect(dupBody.graph.board.title).toBe('Architecture Copy');

    // Export Repo Alpha project JSON (active only)
    const expRes = await fetch(`${baseUrl}/api/projects/${p1.id}/export/json`);
    expect(expRes.status).toBe(200);
    const expBody = (await expRes.json()) as {
      filename: string;
      json: string;
      boardCount: number;
    };
    expect(expBody.filename).toBe('ariadeck-project-repo-alpha.json');
    expect(expBody.boardCount).toBe(1);

    // Import exported bundle as a new project
    const impRes = await fetch(`${baseUrl}/api/projects/import/json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        json: expBody.json,
        mode: 'create',
        nameOverride: 'Imported Repo Alpha',
      }),
    });
    expect(impRes.status).toBe(201);
    const impBody = (await impRes.json()) as {
      project: Project;
      importedBoardCount: number;
    };
    expect(impBody.project.name).toBe('Imported Repo Alpha');
    expect(impBody.importedBoardCount).toBe(1);

    // Delete Repo Beta and verify its board is reassigned to Default
    const delProjRes = await fetch(`${baseUrl}/api/projects/${p2.id}`, {
      method: 'DELETE',
    });
    expect(delProjRes.status).toBe(200);
    const defaultBoardsRes = await fetch(
      `${baseUrl}/api/boards?projectId=${encodeURIComponent(DEFAULT_PROJECT_ID)}`
    );
    const { boards: defaultBoards } = (await defaultBoardsRes.json()) as { boards: Board[] };
    expect(defaultBoards.some((b) => b.id === dupBody.graph.board.id)).toBe(true);
  });

  it('coalesces external project outbox mutations into project:* GraphEvents', () => {
    const entries: SyncOutboxEntry[] = [
      {
        seq: 1,
        entityType: 'project',
        entityId: 'proj-1',
        boardId: '',
        operation: 'create',
        payloadJson: JSON.stringify({ id: 'proj-1', updatedByDeviceId: MCP_DEVICE_ID }),
        createdAt: '2026-12-17T00:00:00.000Z',
        syncedAt: null,
      },
      {
        seq: 2,
        entityType: 'project',
        entityId: 'proj-2',
        boardId: '',
        operation: 'delete',
        payloadJson: JSON.stringify({ id: 'proj-2', updatedByDeviceId: MCP_DEVICE_ID }),
        createdAt: '2026-12-17T00:00:00.000Z',
        syncedAt: null,
      },
    ];

    const events = coalesceOutboxEntriesToGraphEvents(entries);
    expect(events).toEqual([
      {
        type: 'project:created',
        boardId: '',
        entityIds: ['proj-1'],
        deviceId: MCP_DEVICE_ID,
        timestamp: '2026-12-17T00:00:00.000Z',
      },
      {
        type: 'project:deleted',
        boardId: '',
        entityIds: ['proj-2'],
        deviceId: MCP_DEVICE_ID,
        timestamp: '2026-12-17T00:00:00.000Z',
      },
    ]);
  });

  it('exposes project resources, maintenance tools, and defaultProjectId scoping via MCP', async () => {
    const scopedProj = await service.createProject({ name: 'Scoped Workspace' });
    const mcpServer = createAriadeckMcpServer(service, { defaultProjectId: scopedProj.id });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'proj-test-client', version: '0.1.0' });
    await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);

    try {
      // create_board without projectId defaults to scopedProj.id
      const createdRes = await client.callTool({
        name: 'create_board',
        arguments: { title: 'Scoped Board' },
      });
      const createdBoard = parseToolText(createdRes) as Board;
      expect(createdBoard.projectId).toBe(scopedProj.id);

      // create_project + duplicate_board + move_board + archive_board
      const otherProjRes = await client.callTool({
        name: 'create_project',
        arguments: { name: 'External Repo', color: '#6366f1' },
      });
      const otherProj = parseToolText(otherProjRes) as Project;

      const dupRes = await client.callTool({
        name: 'duplicate_board',
        arguments: { boardId: createdBoard.id, projectId: otherProj.id },
      });
      const dupGraph = parseToolText(dupRes) as { board: Board };
      expect(dupGraph.board.projectId).toBe(otherProj.id);

      // list_boards respects defaultProjectId unless allProjects: true
      const scopedListRes = await client.callTool({
        name: 'list_boards',
        arguments: {},
      });
      const scopedList = parseToolText(scopedListRes) as { boards: Board[] };
      expect(scopedList.boards.map((b) => b.id)).toEqual([createdBoard.id]);

      const allListRes = await client.callTool({
        name: 'list_boards',
        arguments: { allProjects: true },
      });
      const allList = parseToolText(allListRes) as { boards: Board[] };
      expect(allList.boards).toHaveLength(2);

      // Archive and delete duplicated board
      const archRes = await client.callTool({
        name: 'archive_board',
        arguments: { boardId: dupGraph.board.id, archived: true },
      });
      const archivedBoard = parseToolText(archRes) as Board;
      expect(archivedBoard.isArchived).toBe(true);

      // Export & import project JSON via MCP
      const expRes = await client.callTool({
        name: 'export_project_json',
        arguments: { projectId: scopedProj.id },
      });
      const expPayload = parseToolText(expRes) as { json: string; boardCount: number };
      expect(expPayload.boardCount).toBe(1);

      const impRes = await client.callTool({
        name: 'import_project_json',
        arguments: { json: expPayload.json, nameOverride: 'Imported via MCP' },
      });
      const impPayload = parseToolText(impRes) as { project: Project; importedBoardCount: number };
      expect(impPayload.project.name).toBe('Imported via MCP');
      expect(impPayload.importedBoardCount).toBe(1);

      // Read project resources
      const projListRes = await client.readResource({ uri: 'ariadeck://project/list' });
      const projList = JSON.parse((projListRes.contents[0] as { text: string }).text) as Array<{
        id: string;
        activeBoardCount: number;
      }>;
      expect(projList.some((p) => p.id === scopedProj.id && p.activeBoardCount === 1)).toBe(true);

      const projBoardsRes = await client.readResource({
        uri: `ariadeck://project/${scopedProj.id}/boards`,
      });
      const projBoards = JSON.parse((projBoardsRes.contents[0] as { text: string }).text) as {
        boards: Board[];
      };
      expect(projBoards.boards.map((b) => b.id)).toEqual([createdBoard.id]);

      // delete_board
      const delBoardRes = await client.callTool({
        name: 'delete_board',
        arguments: { boardId: dupGraph.board.id },
      });
      expect(parseToolText(delBoardRes)).toEqual({ deleted: true, boardId: dupGraph.board.id });

      // list_projects & update_project & delete_project
      const listProjToolRes = await client.callTool({ name: 'list_projects', arguments: {} });
      const listProjTool = parseToolText(listProjToolRes) as {
        defaultProjectId: string;
        projects: Project[];
      };
      expect(listProjTool.defaultProjectId).toBe(scopedProj.id);

      const updProjRes = await client.callTool({
        name: 'update_project',
        arguments: { projectId: otherProj.id, name: 'External Repo Renamed' },
      });
      expect((parseToolText(updProjRes) as Project).name).toBe('External Repo Renamed');

      const delProjToolRes = await client.callTool({
        name: 'delete_project',
        arguments: { projectId: otherProj.id },
      });
      expect(
        (parseToolText(delProjToolRes) as { deletedProjectId: string }).deletedProjectId
      ).toBe(otherProj.id);
    } finally {
      await client.close();
      await mcpServer.close();
    }
  });
});
