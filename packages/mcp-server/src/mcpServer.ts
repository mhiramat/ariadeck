import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  AriadeckError,
  BoardGraphService,
  DEFAULT_PROJECT_ID,
  computeTopologicalSteps,
  renderBoardGraphToSvg,
  type BoardGraph,
  type CardAttachment,
  type MediaService,
  type MutationContext,
} from '@ariadeck/core';
import {
  collectBoardCoverImageDataUris,
  renderBoardGraphToPng,
} from '@ariadeck/core/export-node';
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from './httpServer.js';
import { resolveImageSourceBytes } from './mediaSource.js';

export const MCP_DEVICE_ID = 'ariadeck-mcp-server';

export interface AriadeckMcpServerOptions {
  mediaService?: MediaService;
  allowedMediaDirs?: string[];
  defaultProjectId?: string;
}

const MCP_MUTATION_CTX: MutationContext = {
  deviceId: MCP_DEVICE_ID,
};

const BoardTypeSchema = z.enum(['flow', 'flat']);
const BoardSortBySchema = z.enum(['updatedAt', 'createdAt', 'title']);
const SortOrderSchema = z.enum(['asc', 'desc']);
const CardTypeSchema = z.enum(['task', 'idea', 'plot_event', 'note']);
const CardDisplayModeSchema = z.enum(['standard', 'image_cover', 'image_only']);
const CardStatusSchema = z.enum(['todo', 'in_progress', 'done', 'archived']);
const RelationTypeSchema = z.enum(['blocks', 'causes', 'relates_to', 'jump_back', 'custom']);
const EdgeDirectionSchema = z.enum(['directed', 'bidirectional', 'undirected']);
const EdgeStyleVariantSchema = z.enum(['solid', 'dashed', 'dotted']);
const SplitEdgeInheritanceSchema = z.enum(['sequential', 'broadcast', 'none']);
const SupportedImageMimeTypeSchema = z.enum(['image/jpeg', 'image/png']);
const ImageSourceSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('file_path'),
    path: z
      .string()
      .describe(
        'Path to a local .jpg or .png file inside ARIADECK_ALLOWED_MEDIA_DIRS (disabled when unset)'
      ),
  }),
  z.object({
    type: z.literal('base64'),
    data: z.string().describe('Raw Base64-encoded JPEG or PNG payload without a data URI prefix'),
    mimeType: SupportedImageMimeTypeSchema.describe('Declared image MIME type'),
  }),
]);

function summarizeAttachmentForMcp(att: CardAttachment) {
  return {
    id: att.id,
    cardId: att.cardId,
    kind: att.kind,
    mimeType: att.mimeType,
    fileSize: att.fileSize,
    width: att.width ?? null,
    height: att.height ?? null,
    caption: att.caption ?? null,
    transcript: att.transcript ?? null,
    isCover: att.isCover ?? false,
    sortOrder: att.sortOrder ?? 0,
    syncStatus: att.syncStatus,
  };
}

function formatBoardSummaryMarkdown(graph: BoardGraph, projectName?: string): string {
  const cardById = new Map(graph.cards.map((c) => [c.id, c]));
  const connectedIds = new Set<string>();
  const conflictedEdges = graph.edges.filter((e) => e.isConflicted);
  const projectId = graph.board.projectId ?? DEFAULT_PROJECT_ID;

  const lines: string[] = [
    `# Ariadeck Board Summary: ${graph.board.title}`,
    '',
    graph.board.description ? `${graph.board.description}\n` : '',
    `- **Board ID**: \`${graph.board.id}\``,
    `- **Project**: ${projectName ? `${projectName} (\`${projectId}\`)` : `\`${projectId}\``}`,
    `- **Board Type**: \`${graph.board.boardType ?? 'flow'}\``,
    ...(graph.board.isArchived ? ['- **Archived**: yes'] : []),
    `- **Active Cards**: ${graph.cards.length}`,
    `- **Active Edges**: ${graph.edges.length}`,
    `- **Conflicted Edges**: ${conflictedEdges.length}`,
    '',
    '## Dependency Edges',
  ];

  if (graph.edges.length === 0) {
    lines.push('_No dependencies defined yet._');
  } else {
    for (const edge of graph.edges) {
      connectedIds.add(edge.sourceCardId);
      connectedIds.add(edge.targetCardId);
      const srcTitle = cardById.get(edge.sourceCardId)?.title ?? edge.sourceCardId;
      const tgtTitle = cardById.get(edge.targetCardId)?.title ?? edge.targetCardId;
      const conflictTag = edge.isConflicted ? ' [CONFLICTED]' : '';
      lines.push(
        `- **${srcTitle}** (\`${edge.sourceCardId}\`) --[${edge.relationType}]--> **${tgtTitle}** (\`${edge.targetCardId}\`)${conflictTag}`
      );
    }
  }

  const orphans = graph.cards.filter((c) => !connectedIds.has(c.id));
  lines.push('', '## Orphan Cards (No Dependencies)');
  if (orphans.length === 0) {
    lines.push('_None._');
  } else {
    for (const card of orphans) {
      lines.push(`- **${card.title}** (\`${card.id}\`, ${card.cardType}, ${card.status})`);
    }
  }

  if (conflictedEdges.length > 0) {
    lines.push('', '## Unresolved Conflicts');
    for (const edge of conflictedEdges) {
      lines.push(
        `- Edge \`${edge.id}\` (${edge.sourceCardId} -> ${edge.targetCardId}): ${edge.conflictReason ?? 'cyclic_dependency'}`
      );
    }
  }

  return lines.filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n');
}

function toolSuccess(payload: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function toolError(error: unknown) {
  const message =
    error instanceof AriadeckError
      ? `[${error.code}] ${error.message}`
      : error instanceof Error
        ? error.message
        : 'An unexpected error occurred while updating the Ariadeck board.';
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: message,
      },
    ],
  };
}

/**
 * Creates and configures an Ariadeck MCP server instance exposing all
 * resources, tools, and prompts defined in DESIGN_MCP.md.
 */
export function createAriadeckMcpServer(
  service: BoardGraphService,
  options: AriadeckMcpServerOptions = {}
): McpServer {
  const { mediaService, allowedMediaDirs = [], defaultProjectId } = options;
  const server = new McpServer({
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
  });

  const requireMediaService = (): MediaService => {
    if (!mediaService) {
      throw new Error('Media service is not configured on this Ariadeck MCP server.');
    }
    return mediaService;
  };

  // ---------------------------------------------------------------------------
  // MCP Resources (Read-Only Context)
  // ---------------------------------------------------------------------------

  server.registerResource(
    'project-list',
    'ariadeck://project/list',
    {
      title: 'Ariadeck Project List',
      description: 'JSON list of all active Ariadeck projects with active and archived board counts.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const [projects, allBoards] = await Promise.all([
        service.listProjects(),
        service.listBoards({ includeArchived: true }),
      ]);
      const counts = new Map<string, { active: number; archived: number }>();
      for (const b of allBoards) {
        const pid = b.projectId ?? DEFAULT_PROJECT_ID;
        const curr = counts.get(pid) ?? { active: 0, archived: 0 };
        if (b.isArchived) curr.archived += 1;
        else curr.active += 1;
        counts.set(pid, curr);
      }
      const summary = projects.map((p) => {
        const c = counts.get(p.id) ?? { active: 0, archived: 0 };
        return {
          id: p.id,
          name: p.name,
          description: p.description,
          color: p.color ?? null,
          activeBoardCount: c.active,
          archivedBoardCount: c.archived,
          updatedAt: p.updatedAt,
        };
      });
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(summary, null, 2),
          },
        ],
      };
    }
  );

  server.registerResource(
    'project-boards',
    new ResourceTemplate('ariadeck://project/{project_id}/boards', {
      list: async () => {
        const projects = await service.listProjects();
        return {
          resources: projects.map((p) => ({
            uri: `ariadeck://project/${p.id}/boards`,
            name: `${p.name} (Boards)`,
            mimeType: 'application/json',
          })),
        };
      },
    }),
    {
      title: 'Ariadeck Project Boards',
      description: 'JSON list of active boards belonging to the specified Ariadeck project.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const projectId = String(variables.project_id ?? '');
      const project = await service.getProject(projectId);
      const boards = await service.listBoards({ projectId: project.id });
      const summary = boards.map((b) => ({
        id: b.id,
        projectId: b.projectId ?? DEFAULT_PROJECT_ID,
        title: b.title,
        description: b.description,
        boardType: b.boardType ?? 'flow',
        isArchived: Boolean(b.isArchived),
        updatedAt: b.updatedAt,
      }));
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify({ project, boards: summary }, null, 2),
          },
        ],
      };
    }
  );

  server.registerResource(
    'board-list',
    'ariadeck://board/list',
    {
      title: 'Ariadeck Board List',
      description: 'JSON list of all active Ariadeck boards with project metadata.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const [projects, boards] = await Promise.all([
        service.listProjects(),
        service.listBoards(),
      ]);
      const projectNameById = new Map(projects.map((p) => [p.id, p.name]));
      const summary = boards.map((b) => {
        const projectId = b.projectId ?? DEFAULT_PROJECT_ID;
        return {
          id: b.id,
          projectId,
          projectName: projectNameById.get(projectId) ?? projectId,
          title: b.title,
          description: b.description,
          boardType: b.boardType ?? 'flow',
          isArchived: Boolean(b.isArchived),
          updatedAt: b.updatedAt,
        };
      });
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(summary, null, 2),
          },
        ],
      };
    }
  );

  server.registerResource(
    'board-graph',
    new ResourceTemplate('ariadeck://board/{board_id}/graph', {
      list: async () => {
        const boards = await service.listBoards();
        return {
          resources: boards.map((b) => ({
            uri: `ariadeck://board/${b.id}/graph`,
            name: `${b.title} (Graph)`,
            mimeType: 'application/json',
          })),
        };
      },
    }),
    {
      title: 'Ariadeck Board Graph',
      description:
        'Full structured JSON graph of the specified Ariadeck board including active cards, directed edges, conflict flags, and attachment transcripts.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const boardId = String(variables.board_id ?? '');
      const graph = await service.getBoardGraph(boardId);
      const boardType = graph.board.boardType ?? 'flow';
      const ranks =
        boardType === 'flow' ? computeTopologicalSteps(graph.cards, graph.edges) : null;
      const attachmentsByCard = new Map<string, ReturnType<typeof summarizeAttachmentForMcp>[]>();
      const summarizedAttachments = graph.attachments.map((att) => {
        const summary = summarizeAttachmentForMcp(att);
        const list = attachmentsByCard.get(att.cardId);
        if (list) list.push(summary);
        else attachmentsByCard.set(att.cardId, [summary]);
        return summary;
      });
      const enriched = {
        ...graph,
        board: { ...graph.board, boardType },
        cards: graph.cards.map((c) => ({
          ...c,
          displayMode: c.displayMode ?? 'standard',
          isPinned: Boolean(c.isPinned),
          attachments: attachmentsByCard.get(c.id) ?? [],
          ...(ranks ? { timelineRank: ranks.get(c.id) ?? 0 } : {}),
        })),
        attachments: summarizedAttachments,
      };
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(enriched, null, 2),
          },
        ],
      };
    }
  );

  server.registerResource(
    'board-summary',
    new ResourceTemplate('ariadeck://board/{board_id}/summary', {
      list: async () => {
        const boards = await service.listBoards();
        return {
          resources: boards.map((b) => ({
            uri: `ariadeck://board/${b.id}/summary`,
            name: `${b.title} (Summary)`,
            mimeType: 'text/markdown',
          })),
        };
      },
    }),
    {
      title: 'Ariadeck Board Summary',
      description:
        'Concise Markdown overview of an Ariadeck board dependency chains, orphan cards, and unresolved conflicts.',
      mimeType: 'text/markdown',
    },
    async (uri, variables) => {
      const boardId = String(variables.board_id ?? '');
      const graph = await service.getBoardGraph(boardId);
      const project = await service
        .getProject(graph.board.projectId ?? DEFAULT_PROJECT_ID)
        .catch(() => null);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: formatBoardSummaryMarkdown(graph, project?.name),
          },
        ],
      };
    }
  );

  // ---------------------------------------------------------------------------
  // MCP Tools (Project & Board Maintenance + Graph Mutations)
  // ---------------------------------------------------------------------------

  server.registerTool(
    'list_projects',
    {
      description:
        'List all active Ariadeck projects along with their active and archived board counts and configured defaultProjectId.',
      inputSchema: {},
    },
    async () => {
      try {
        const [projects, allBoards] = await Promise.all([
          service.listProjects(),
          service.listBoards({ includeArchived: true }),
        ]);
        const counts = new Map<string, { active: number; archived: number }>();
        for (const b of allBoards) {
          const pid = b.projectId ?? DEFAULT_PROJECT_ID;
          const curr = counts.get(pid) ?? { active: 0, archived: 0 };
          if (b.isArchived) curr.archived += 1;
          else curr.active += 1;
          counts.set(pid, curr);
        }
        return toolSuccess({
          defaultProjectId: defaultProjectId ?? DEFAULT_PROJECT_ID,
          projects: projects.map((p) => {
            const c = counts.get(p.id) ?? { active: 0, archived: 0 };
            return {
              ...p,
              activeBoardCount: c.active,
              archivedBoardCount: c.archived,
            };
          }),
        });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'create_project',
    {
      description: 'Create a new Ariadeck project for grouping boards by repository or workspace.',
      inputSchema: {
        name: z.string().describe('Name of the new project'),
        description: z.string().optional().describe('Optional project description'),
        color: z
          .string()
          .nullable()
          .optional()
          .describe('Optional hex color (#RGB or #RRGGBB) for visual identification'),
      },
    },
    async (args) => {
      try {
        const project = await service.createProject(
          {
            name: args.name,
            description: args.description,
            color: args.color,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(project);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'update_project',
    {
      description: 'Update the name, description, color, or sortOrder of an existing project.',
      inputSchema: {
        projectId: z.string().describe('ID of the project to update'),
        name: z.string().optional().describe('Updated project name'),
        description: z.string().optional().describe('Updated project description'),
        color: z.string().nullable().optional().describe('Updated hex color (#RGB or #RRGGBB) or null'),
        sortOrder: z.number().int().optional().describe('Updated display sort order'),
      },
    },
    async (args) => {
      try {
        const project = await service.updateProject(
          args.projectId,
          {
            ...(args.name !== undefined ? { name: args.name } : {}),
            ...(args.description !== undefined ? { description: args.description } : {}),
            ...(args.color !== undefined ? { color: args.color } : {}),
            ...(args.sortOrder !== undefined ? { sortOrder: args.sortOrder } : {}),
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(project);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'delete_project',
    {
      description:
        'Soft-delete a non-default project and safely reassign all of its boards (including archived boards) to another project (defaults to "default").',
      inputSchema: {
        projectId: z.string().describe('ID of the project to delete (cannot be "default")'),
        reassignToProjectId: z
          .string()
          .optional()
          .describe('Target project ID to receive reassigned boards (defaults to "default")'),
      },
    },
    async (args) => {
      try {
        const result = await service.deleteProject(
          args.projectId,
          { reassignToProjectId: args.reassignToProjectId },
          MCP_MUTATION_CTX
        );
        return toolSuccess(result);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'export_project_json',
    {
      description:
        'Export an entire Ariadeck project and its boards into the versioned ariadeck-project v1 JSON bundle format for sharing across repositories.',
      inputSchema: {
        projectId: z.string().describe('ID of the project to export'),
        includeArchived: z
          .boolean()
          .optional()
          .describe('Include archived boards in the exported bundle (default: false)'),
      },
    },
    async (args) => {
      try {
        const result = await service.exportProjectToJson(args.projectId, {
          includeArchived: args.includeArchived,
        });
        return toolSuccess(result);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'import_project_json',
    {
      description:
        'Validate and import an ariadeck-project v1 JSON bundle either as a new project or by merging its boards into an existing project.',
      inputSchema: {
        json: z.string().describe('Serialized ariadeck-project v1 JSON document'),
        mode: z
          .enum(['create', 'merge'])
          .optional()
          .describe('Import mode: "create" (new project, default) or "merge" (into targetProjectId)'),
        targetProjectId: z
          .string()
          .optional()
          .describe('Existing project ID to merge boards into when mode is "merge"'),
        nameOverride: z
          .string()
          .optional()
          .describe('Optional project name override when mode is "create"'),
      },
    },
    async (args) => {
      try {
        const result = await service.importProjectFromJson(
          args.json,
          {
            mode: args.mode,
            targetProjectId: args.targetProjectId,
            nameOverride: args.nameOverride,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(result);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'list_boards',
    {
      description:
        'List boards filtered by project, archive status, board type, or search query, with configurable sorting.',
      inputSchema: {
        projectId: z
          .string()
          .optional()
          .describe('Filter boards by project ID (defaults to server defaultProjectId when configured unless allProjects is true)'),
        allProjects: z
          .boolean()
          .optional()
          .describe('Set true to ignore defaultProjectId scoping and list boards across all projects'),
        includeArchived: z
          .boolean()
          .optional()
          .describe('Include archived boards (default: false)'),
        boardType: BoardTypeSchema.optional().describe('Filter by boardType: "flow" or "flat"'),
        query: z.string().optional().describe('Case-insensitive substring match against title or description'),
        sortBy: BoardSortBySchema.optional().describe('Sort key: updatedAt, createdAt (default), or title'),
        sortOrder: SortOrderSchema.optional().describe('Sort direction: asc (default) or desc'),
      },
    },
    async (args) => {
      try {
        const effectiveProjectId = args.allProjects
          ? undefined
          : (args.projectId ?? defaultProjectId);
        const boards = await service.listBoards({
          projectId: effectiveProjectId,
          includeArchived: args.includeArchived,
          boardType: args.boardType,
          query: args.query,
          sortBy: args.sortBy,
          sortOrder: args.sortOrder,
        });
        return toolSuccess({ boards });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'create_board',
    {
      description:
        'Create a new Ariadeck board. Choose boardType "flow" (default) for task dependencies, workflows, and timelines, or "flat" for relationship diagrams, character maps, and component networks where cycles and bidirectional/undirected edges are allowed.',
      inputSchema: {
        title: z.string().describe('Title of the new Ariadeck board'),
        description: z.string().optional().describe('Optional board description'),
        boardType: BoardTypeSchema.optional().describe(
          'Board mode: "flow" (temporal DAG + timeline, default) or "flat" (non-temporal relationship network)'
        ),
        projectId: z
          .string()
          .optional()
          .describe('Target project ID (defaults to server defaultProjectId or "default")'),
      },
    },
    async (args) => {
      try {
        const board = await service.createBoard(
          {
            title: args.title,
            description: args.description,
            boardType: args.boardType,
            projectId: args.projectId ?? defaultProjectId,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(board);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'update_board',
    {
      description: 'Update the title, description, project assignment, or archive state of an existing Ariadeck board.',
      inputSchema: {
        boardId: z.string().describe('ID of the Ariadeck board to update'),
        title: z.string().optional().describe('Updated board title'),
        description: z.string().optional().describe('Updated board description'),
        projectId: z.string().optional().describe('Move board to this project ID'),
        isArchived: z.boolean().optional().describe('Archive or restore the board'),
      },
    },
    async (args) => {
      try {
        const board = await service.updateBoard(
          args.boardId,
          {
            ...(args.title !== undefined ? { title: args.title } : {}),
            ...(args.description !== undefined ? { description: args.description } : {}),
            ...(args.projectId !== undefined ? { projectId: args.projectId } : {}),
            ...(args.isArchived !== undefined ? { isArchived: args.isArchived } : {}),
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(board);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'move_board',
    {
      description: 'Move an existing Ariadeck board to a different project.',
      inputSchema: {
        boardId: z.string().describe('ID of the board to move'),
        projectId: z.string().describe('Destination project ID'),
      },
    },
    async (args) => {
      try {
        const board = await service.moveBoardToProject(
          args.boardId,
          args.projectId,
          MCP_MUTATION_CTX
        );
        return toolSuccess(board);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'duplicate_board',
    {
      description:
        'Duplicate an Ariadeck board including its cards, edges, and attachment references with freshly generated UUIDs.',
      inputSchema: {
        boardId: z.string().describe('ID of the source board to duplicate'),
        title: z
          .string()
          .optional()
          .describe('Optional title for the duplicated board (defaults to "<title> (Copy)")'),
        projectId: z
          .string()
          .optional()
          .describe('Optional target project ID (defaults to the source board project)'),
      },
    },
    async (args) => {
      try {
        const graph = await service.duplicateBoard(
          args.boardId,
          {
            title: args.title,
            projectId: args.projectId,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(graph);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'archive_board',
    {
      description: 'Archive or unarchive (restore) an Ariadeck board.',
      inputSchema: {
        boardId: z.string().describe('ID of the board to archive or restore'),
        archived: z
          .boolean()
          .optional()
          .describe('True to archive (default), false to restore'),
      },
    },
    async (args) => {
      try {
        const board = await service.archiveBoard(
          args.boardId,
          args.archived ?? true,
          MCP_MUTATION_CTX
        );
        return toolSuccess(board);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'delete_board',
    {
      description: 'Soft-delete an Ariadeck board.',
      inputSchema: {
        boardId: z.string().describe('ID of the board to soft-delete'),
      },
    },
    async (args) => {
      try {
        await service.deleteBoard(args.boardId, MCP_MUTATION_CTX);
        return toolSuccess({ deleted: true, boardId: args.boardId });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'create_card',
    {
      description: 'Create a new card on an Ariadeck board.',
      inputSchema: {
        boardId: z.string().describe('ID of the target Ariadeck board'),
        title: z.string().describe('Title of the new card'),
        content: z.string().optional().describe('Optional Markdown body content'),
        cardType: CardTypeSchema.optional().describe(
          'Card type: task, idea, plot_event, or note (default: idea)'
        ),
        tags: z.array(z.string()).optional().describe('Optional list of tags'),
        isPinned: z
          .boolean()
          .optional()
          .describe('Pin the card position on the board (locks dragging and auto-layout)'),
      },
    },
    async (args) => {
      try {
        const card = await service.createCard(
          {
            boardId: args.boardId,
            title: args.title,
            content: args.content,
            cardType: args.cardType,
            tags: args.tags,
            isPinned: args.isPinned,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(card);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'update_card',
    {
      description:
        'Update the title, Markdown content, status, tags, or visual displayMode of an existing card on an Ariadeck board.',
      inputSchema: {
        cardId: z.string().describe('ID of the card to update'),
        title: z.string().optional().describe('Updated card title'),
        content: z.string().optional().describe('Updated Markdown body content'),
        status: CardStatusSchema.optional().describe(
          'Updated status: todo, in_progress, done, or archived'
        ),
        tags: z.array(z.string()).optional().describe('Updated list of tags'),
        displayMode: CardDisplayModeSchema.optional().describe(
          'Visual card mode: standard, image_cover, or image_only'
        ),
        isPinned: z
          .boolean()
          .optional()
          .describe('Pin or unpin the card position on the board'),
      },
    },
    async (args) => {
      try {
        const card = await service.updateCard(
          args.cardId,
          {
            title: args.title,
            content: args.content,
            status: args.status,
            tags: args.tags,
            displayMode: args.displayMode,
            isPinned: args.isPinned,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(card);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'delete_card',
    {
      description:
        'Soft-delete a card on an Ariadeck board and cascade soft-deletion to its incident edges.',
      inputSchema: {
        cardId: z.string().describe('ID of the card to soft-delete'),
      },
    },
    async (args) => {
      try {
        await service.deleteCard(args.cardId, MCP_MUTATION_CTX);
        return toolSuccess({ deletedCardId: args.cardId, status: 'deleted' });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'connect_cards',
    {
      description:
        'Create an edge between two cards on an Ariadeck board. On flow boards, blocks/causes enforce DAG acyclicity while jump_back expresses backward loops/retries. On flat boards, cycles as well as bidirectional and undirected edges are allowed.',
      inputSchema: {
        boardId: z.string().describe('ID of the Ariadeck board'),
        sourceCardId: z.string().describe('Source (prerequisite/cause) card ID'),
        targetCardId: z.string().describe('Target (dependent/effect) card ID'),
        relationType: RelationTypeSchema.optional().describe(
          'Relation type: blocks, causes, relates_to, jump_back (flow only), or custom (flat only)'
        ),
        direction: EdgeDirectionSchema.optional().describe(
          'Edge direction: directed (default), bidirectional (flat only), or undirected (flat only)'
        ),
        label: z.string().optional().describe('Optional edge annotation label'),
        styleVariant: EdgeStyleVariantSchema.optional().describe(
          'Line style: solid, dashed, or dotted'
        ),
        color: z.string().optional().describe('Optional hex/CSS color for edge rendering'),
      },
    },
    async (args) => {
      try {
        const edge = await service.connectCards(
          args.boardId,
          args.sourceCardId,
          args.targetCardId,
          args.relationType ?? 'blocks',
          {
            direction: args.direction,
            label: args.label,
            styleVariant: args.styleVariant,
            color: args.color,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(edge);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'update_edge',
    {
      description:
        'Update relationType, direction, label, styleVariant, or color on an existing edge with full board-type and DAG validation.',
      inputSchema: {
        edgeId: z.string().describe('ID of the edge to update'),
        relationType: RelationTypeSchema.optional().describe('Updated relation type'),
        direction: EdgeDirectionSchema.optional().describe(
          'Updated direction: directed, bidirectional, or undirected'
        ),
        label: z
          .string()
          .nullable()
          .optional()
          .describe('Updated edge label (pass null or empty string to clear)'),
        styleVariant: EdgeStyleVariantSchema.optional().describe(
          'Updated line style: solid, dashed, or dotted'
        ),
        color: z
          .string()
          .nullable()
          .optional()
          .describe('Updated edge color (pass null to reset)'),
      },
    },
    async (args) => {
      try {
        const edge = await service.updateEdge(
          args.edgeId,
          {
            relationType: args.relationType,
            direction: args.direction,
            label: args.label,
            styleVariant: args.styleVariant,
            color: args.color,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(edge);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'disconnect_cards',
    {
      description: 'Soft-delete a dependency edge on an Ariadeck board.',
      inputSchema: {
        edgeId: z.string().describe('ID of the edge to soft-delete'),
      },
    },
    async (args) => {
      try {
        await service.disconnectCards(args.edgeId, MCP_MUTATION_CTX);
        return toolSuccess({ deletedEdgeId: args.edgeId, status: 'deleted' });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'split_card',
    {
      description:
        'Split an overly broad task, complex idea, or multi-beat story card on an Ariadeck board into multiple granular child cards while preserving dependencies and lineage.',
      inputSchema: {
        targetCardId: z.string().describe('ID of the card to split'),
        subCards: z
          .array(
            z.object({
              title: z.string().describe('Title of the child card'),
              content: z.string().describe('Markdown content of the child card'),
              cardType: CardTypeSchema.optional().describe('Optional card type override'),
            })
          )
          .min(2)
          .describe('Ordered array of at least 2 child cards'),
        linkMode: z
          .enum(['sequential', 'parallel'])
          .optional()
          .describe(
            'Legacy alias for edgeInheritance (sequential or parallel)'
          ),
        edgeInheritance: SplitEdgeInheritanceSchema.optional().describe(
          'How child cards inherit incident edges: sequential (default on flow), broadcast (default on flat), or none'
        ),
      },
    },
    async (args) => {
      try {
        const result = await service.splitCard(
          {
            targetCardId: args.targetCardId,
            subCards: args.subCards,
            linkMode: args.linkMode,
            edgeInheritance: args.edgeInheritance,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess({
          parentCardId: result.parentCard.id,
          createdCardIds: result.createdCards.map((c) => c.id),
          createdCards: result.createdCards,
          createdEdgeCount: result.createdEdges.length,
          removedEdgeCount: result.removedEdgeIds.length,
        });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'merge_cards',
    {
      description:
        'Merge two or more duplicate or closely related cards on an Ariadeck board into a single consolidated card, re-routing external dependencies and recording lineage.',
      inputSchema: {
        targetCardIds: z
          .array(z.string())
          .min(2)
          .describe('IDs of at least 2 cards to merge'),
        mergedTitle: z.string().describe('Title for the consolidated card'),
        mergedContent: z.string().describe('Consolidated Markdown body'),
        cardType: CardTypeSchema.optional().describe('Optional card type override'),
      },
    },
    async (args) => {
      try {
        const card = await service.mergeCards(
          {
            targetCardIds: args.targetCardIds,
            mergedCard: {
              title: args.mergedTitle,
              content: args.mergedContent,
              cardType: args.cardType,
            },
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(card);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'insert_intermediate_card',
    {
      description:
        'Insert a missing prerequisite step or intermediate event (A -> C -> B) between two already-connected cards (A -> B) on an Ariadeck board.',
      inputSchema: {
        sourceCardId: z.string().describe('Upstream card ID (A)'),
        targetCardId: z.string().describe('Downstream card ID (B)'),
        title: z.string().describe('Title of the intermediate card (C)'),
        content: z.string().optional().describe('Optional Markdown content of the intermediate card'),
      },
    },
    async (args) => {
      try {
        const card = await service.insertIntermediateCard(
          args.sourceCardId,
          args.targetCardId,
          {
            title: args.title,
            content: args.content,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(card);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'compute_timeline_layout',
    {
      description:
        'Compute topological timeline step indices for all cards on a flow board using longest-path layering and persist each card timelineOrder.',
      inputSchema: {
        boardId: z.string().describe('ID of the Ariadeck flow board to sort'),
        applyToCards: z
          .boolean()
          .optional()
          .describe('Whether to persist computed ranks to card timelineOrder (default: true)'),
      },
    },
    async (args) => {
      try {
        const result = await service.computeTimelineLayout(
          args.boardId,
          MCP_MUTATION_CTX,
          { applyToCards: args.applyToCards }
        );
        return toolSuccess(result);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'compute_timeline',
    {
      description:
        'Compute topological timeline ranks, contradiction violations, jump_back return edges, and forward-pointing jump_back warnings for a flow board.',
      inputSchema: {
        boardId: z.string().describe('ID of the Ariadeck flow board'),
        applyToCards: z
          .boolean()
          .optional()
          .describe('Whether to persist computed ranks to card timelineOrder (default: true)'),
      },
    },
    async (args) => {
      try {
        const result = await service.computeTimelineLayout(
          args.boardId,
          MCP_MUTATION_CTX,
          { applyToCards: args.applyToCards }
        );
        return toolSuccess(result);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'convert_board_type',
    {
      description:
        'Analyze (dryRun: true) or execute conversion of an Ariadeck board between "flow" and "flat" modes.',
      inputSchema: {
        boardId: z.string().describe('ID of the Ariadeck board to convert'),
        targetType: BoardTypeSchema.describe('Target board type: "flow" or "flat"'),
        dryRun: z
          .boolean()
          .optional()
          .describe('If true, return conversion analysis without modifying the board'),
        strategy: z
          .enum(['abort', 'demote_incompatible'])
          .optional()
          .describe(
            'Strategy when converting flat -> flow with incompatible edges (default: abort)'
          ),
      },
    },
    async (args) => {
      try {
        if (args.dryRun) {
          const analysis = await service.analyzeBoardTypeConversion(
            args.boardId,
            args.targetType
          );
          return toolSuccess({ analysis });
        }
        const result = await service.convertBoardType(
          args.boardId,
          args.targetType,
          args.strategy ?? 'abort',
          MCP_MUTATION_CTX
        );
        return toolSuccess(result);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'export_board_markdown',
    {
      description:
        'Export an Ariadeck board into a single timeline-ordered Markdown document with YAML frontmatter, dependency links, optional Mermaid diagram, and attachment transcripts.',
      inputSchema: {
        boardId: z.string().describe('ID of the Ariadeck board to export'),
        includeTranscripts: z
          .boolean()
          .optional()
          .describe('Include attachment transcripts as blockquotes (default: true)'),
        includeMermaid: z
          .boolean()
          .optional()
          .describe('Embed a Mermaid flowchart overview block (default: false)'),
      },
    },
    async (args) => {
      try {
        const result = await service.exportBoardToMarkdown(args.boardId, {
          includeTranscripts: args.includeTranscripts ?? true,
          includeMermaid: args.includeMermaid ?? false,
        });
        return toolSuccess(result);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'export_board_mermaid',
    {
      description:
        'Export an Ariadeck board as a Mermaid flowchart (.mmd) diagram supporting both flow (DAG + jump_back loops) and flat (directed / bidirectional / undirected) boards.',
      inputSchema: {
        boardId: z.string().describe('ID of the Ariadeck board to export'),
        direction: z
          .enum(['LR', 'TD'])
          .optional()
          .describe('Mermaid flowchart direction: LR (default) or TD'),
        groupByStep: z
          .boolean()
          .optional()
          .describe('Group flow-board cards into Mermaid subgraphs by step (default: false)'),
        includeStyles: z
          .boolean()
          .optional()
          .describe('Emit classDef and linkStyle color styling (default: true)'),
        includeStatus: z
          .boolean()
          .optional()
          .describe('Append card status labels inside nodes (default: false)'),
      },
    },
    async (args) => {
      try {
        const result = await service.exportBoardToMermaid(args.boardId, {
          direction: args.direction,
          groupByStep: args.groupByStep,
          includeStyles: args.includeStyles,
          includeStatus: args.includeStatus,
        });
        return toolSuccess(result);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'export_board_graphviz',
    {
      description:
        'Export an Ariadeck board as a Graphviz DOT (.dot) digraph compatible with dot, neato, and fdp, with optional step clusters and pinned canvas positions.',
      inputSchema: {
        boardId: z.string().describe('ID of the Ariadeck board to export'),
        rankdir: z
          .enum(['LR', 'TB'])
          .optional()
          .describe('Graphviz rank direction: LR (default) or TB'),
        theme: z
          .enum(['light', 'dark'])
          .optional()
          .describe('Color theme: light (default) or dark'),
        groupByStep: z
          .boolean()
          .optional()
          .describe('Group flow-board cards into Graphviz step clusters (default: false)'),
        preservePositions: z
          .boolean()
          .optional()
          .describe('Embed pinned pos="x,y!" canvas coordinates for neato -n (default: false)'),
        includeMetadata: z
          .boolean()
          .optional()
          .describe('Include card type, status, and tags inside node labels (default: true)'),
      },
    },
    async (args) => {
      try {
        const result = await service.exportBoardToDot(args.boardId, {
          rankdir: args.rankdir,
          theme: args.theme,
          groupByStep: args.groupByStep,
          preservePositions: args.preservePositions,
          includeMetadata: args.includeMetadata,
        });
        return toolSuccess(result);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'export_board_svg',
    {
      description:
        'Render an Ariadeck board directly into a standalone, self-contained SVG (.svg) snapshot supporting spatial graph and flow timeline views, dark/light themes, and embedded cover images.',
      inputSchema: {
        boardId: z.string().describe('ID of the Ariadeck board to snapshot'),
        view: z
          .enum(['graph', 'timeline'])
          .optional()
          .describe('Snapshot layout view: graph (default) or timeline (flow boards)'),
        theme: z
          .enum(['dark', 'light'])
          .optional()
          .describe('Visual theme: dark (default) or light'),
        includeHeader: z
          .boolean()
          .optional()
          .describe('Render top board title banner (default: true)'),
        includeContent: z
          .boolean()
          .optional()
          .describe('Render card body text previews (default: true)'),
        includeTags: z
          .boolean()
          .optional()
          .describe('Render card tag pills (default: true)'),
        includeEdgeLabels: z
          .boolean()
          .optional()
          .describe('Render edge relation and custom label pills (default: true)'),
        includeBackgroundGrid: z
          .boolean()
          .optional()
          .describe('Render subtle dot grid background (default: true)'),
        embedImages: z
          .boolean()
          .optional()
          .describe('Embed cover images from CAS media storage as Base64 data URIs (default: true)'),
      },
    },
    async (args) => {
      try {
        const graph = await service.getBoardGraph(args.boardId);
        const imageDataUris =
          args.embedImages !== false && mediaService
            ? await collectBoardCoverImageDataUris(graph, mediaService.getMediaStorage())
            : undefined;
        const result = renderBoardGraphToSvg(graph, {
          view: args.view,
          theme: args.theme,
          includeHeader: args.includeHeader,
          includeContent: args.includeContent,
          includeTags: args.includeTags,
          includeEdgeLabels: args.includeEdgeLabels,
          includeBackgroundGrid: args.includeBackgroundGrid,
          imageDataUris,
        });
        return toolSuccess(result);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'export_board_png',
    {
      description:
        'Render an Ariadeck board directly into a HiDPI PNG (.png) snapshot image and return it as an MCP image block along with filename and dimensions.',
      inputSchema: {
        boardId: z.string().describe('ID of the Ariadeck board to snapshot'),
        view: z
          .enum(['graph', 'timeline'])
          .optional()
          .describe('Snapshot layout view: graph (default) or timeline (flow boards)'),
        theme: z
          .enum(['dark', 'light'])
          .optional()
          .describe('Visual theme: dark (default) or light'),
        scale: z
          .number()
          .min(1)
          .max(3)
          .optional()
          .describe('Rasterization scale factor 1-3 (default: 2)'),
        includeHeader: z
          .boolean()
          .optional()
          .describe('Render top board title banner (default: true)'),
        includeContent: z
          .boolean()
          .optional()
          .describe('Render card body text previews (default: true)'),
        includeTags: z
          .boolean()
          .optional()
          .describe('Render card tag pills (default: true)'),
        includeEdgeLabels: z
          .boolean()
          .optional()
          .describe('Render edge relation and custom label pills (default: true)'),
        includeBackgroundGrid: z
          .boolean()
          .optional()
          .describe('Render subtle dot grid background (default: true)'),
        embedImages: z
          .boolean()
          .optional()
          .describe('Embed cover images from CAS media storage (default: true)'),
      },
    },
    async (args) => {
      try {
        const graph = await service.getBoardGraph(args.boardId);
        const imageDataUris =
          args.embedImages !== false && mediaService
            ? await collectBoardCoverImageDataUris(graph, mediaService.getMediaStorage())
            : undefined;
        const result = await renderBoardGraphToPng(graph, {
          view: args.view,
          theme: args.theme,
          scale: args.scale,
          includeHeader: args.includeHeader,
          includeContent: args.includeContent,
          includeTags: args.includeTags,
          includeEdgeLabels: args.includeEdgeLabels,
          includeBackgroundGrid: args.includeBackgroundGrid,
          imageDataUris,
        });
        return {
          content: [
            {
              type: 'image' as const,
              data: Buffer.from(result.png).toString('base64'),
              mimeType: result.mimeType,
            },
            {
              type: 'text' as const,
              text: JSON.stringify(
                {
                  filename: result.filename,
                  mimeType: result.mimeType,
                  width: result.width,
                  height: result.height,
                },
                null,
                2
              ),
            },
          ],
        };
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'export_board_json',
    {
      description:
        'Export an Ariadeck board into the lossless versioned ariadeck-board v1 JSON format suitable for backups and re-importing.',
      inputSchema: {
        boardId: z.string().describe('ID of the Ariadeck board to export'),
      },
    },
    async (args) => {
      try {
        const result = await service.exportBoardToJson(args.boardId);
        return toolSuccess(result);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'import_board_json',
    {
      description:
        'Validate and import an ariadeck-board v1 JSON string as a new Ariadeck board with freshly remapped UUIDs.',
      inputSchema: {
        json: z.string().describe('Serialized ariadeck-board v1 JSON document'),
        titleOverride: z
          .string()
          .optional()
          .describe('Optional title override for the newly imported board'),
        projectId: z
          .string()
          .optional()
          .describe('Target project ID for the imported board (defaults to server defaultProjectId or "default")'),
      },
    },
    async (args) => {
      try {
        const graph = await service.importBoardFromJson(
          args.json,
          {
            titleOverride: args.titleOverride,
            projectId: args.projectId ?? defaultProjectId,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(graph);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'import_board_mermaid',
    {
      description:
        'Parse a Mermaid flowchart/graph diagram (or Markdown containing fenced mermaid blocks) and import it as a new Ariadeck board or append its cards and edges to an existing board.',
      inputSchema: {
        mermaid: z
          .string()
          .describe('Mermaid flowchart/graph source text or Markdown containing fenced mermaid blocks'),
        title: z
          .string()
          .optional()
          .describe('Optional board title when creating a new board'),
        description: z
          .string()
          .optional()
          .describe('Optional board description when creating a new board'),
        projectId: z
          .string()
          .optional()
          .describe('Target project ID when creating a new board (defaults to server defaultProjectId or "default")'),
        boardType: z
          .enum(['auto', 'flow', 'flat'])
          .optional()
          .describe('Board type for new boards: "auto" (default), "flow", or "flat"'),
        targetBoardId: z
          .string()
          .optional()
          .describe('Existing board ID to append imported cards and edges into instead of creating a new board'),
        defaultCardType: CardTypeSchema.optional().describe(
          'Default card type for nodes without an explicit Ariadeck card_* class (default: "idea")'
        ),
        blockIndex: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Zero-based index of the flowchart/graph block to import when Markdown has multiple'),
      },
    },
    async (args) => {
      try {
        const result = await service.importBoardFromMermaid(
          args.mermaid,
          {
            title: args.title,
            description: args.description,
            projectId: args.projectId ?? defaultProjectId,
            boardType: args.boardType,
            targetBoardId: args.targetBoardId,
            defaultCardType: args.defaultCardType,
            blockIndex: args.blockIndex,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess(result);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Image Attachment Tools (Phase 3)
  // ---------------------------------------------------------------------------

  server.registerTool(
    'attach_image_to_card',
    {
      description:
        'Attach a JPEG or PNG image to an existing Ariadeck card from a Base64 buffer or allowed local file path, automatically computing its SHA-256 content hash and generating a WebP canvas thumbnail.',
      inputSchema: {
        cardId: z.string().describe('ID of the target Ariadeck card'),
        source: ImageSourceSchema.describe('Image payload source (base64 or allowed file_path)'),
        caption: z.string().optional().describe('Optional searchable image caption'),
        setAsCover: z
          .boolean()
          .optional()
          .describe('Whether to set this image as the card cover (default: true)'),
        displayMode: CardDisplayModeSchema.optional().describe(
          'Optional card displayMode override (standard, image_cover, or image_only)'
        ),
      },
    },
    async (args) => {
      try {
        const media = requireMediaService();
        const { bytes, expectedMimeType } = await resolveImageSourceBytes(args.source, {
          allowedMediaDirs,
          maxImageBytes: media.getMaxImageBytes(),
        });
        const result = await media.attachImageToCard(
          {
            cardId: args.cardId,
            bytes,
            expectedMimeType,
            caption: args.caption,
            setAsCover: args.setAsCover,
            displayMode: args.displayMode,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess({
          card: result.card,
          attachment: summarizeAttachmentForMcp(result.attachment),
        });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'create_image_card',
    {
      description:
        'Create a new Ariadeck card and attach a JPEG or PNG image in a single atomic operation. Ideal for placing illustrations, portraits, or reference screenshots onto a board.',
      inputSchema: {
        boardId: z.string().describe('ID of the target Ariadeck board'),
        title: z.string().describe('Title of the new image card'),
        source: ImageSourceSchema.describe('Image payload source (base64 or allowed file_path)'),
        content: z.string().optional().describe('Optional Markdown body content'),
        caption: z.string().optional().describe('Optional searchable image caption'),
        cardType: CardTypeSchema.optional().describe(
          'Card type: task, idea, plot_event, or note (default: idea)'
        ),
        tags: z.array(z.string()).optional().describe('Optional list of tags'),
        displayMode: CardDisplayModeSchema.optional().describe(
          'Card displayMode: standard, image_cover (default), or image_only'
        ),
        posX: z.number().optional().describe('Optional canvas X coordinate'),
        posY: z.number().optional().describe('Optional canvas Y coordinate'),
      },
    },
    async (args) => {
      try {
        const media = requireMediaService();
        const { bytes, expectedMimeType } = await resolveImageSourceBytes(args.source, {
          allowedMediaDirs,
          maxImageBytes: media.getMaxImageBytes(),
        });
        const result = await media.createImageCard(
          {
            boardId: args.boardId,
            title: args.title,
            bytes,
            expectedMimeType,
            content: args.content,
            caption: args.caption,
            cardType: args.cardType,
            tags: args.tags,
            displayMode: args.displayMode,
            posX: args.posX,
            posY: args.posY,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess({
          card: result.card,
          attachment: summarizeAttachmentForMcp(result.attachment),
        });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'remove_card_attachment',
    {
      description:
        'Soft-delete an attachment from an Ariadeck card, automatically promoting the next image to cover or resetting displayMode to standard if no images remain.',
      inputSchema: {
        attachmentId: z.string().describe('ID of the attachment to soft-delete'),
      },
    },
    async (args) => {
      try {
        const media = requireMediaService();
        await media.removeAttachment(args.attachmentId, MCP_MUTATION_CTX);
        return toolSuccess({ deletedAttachmentId: args.attachmentId, status: 'deleted' });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'set_cover_image',
    {
      description:
        'Mark a specific active image attachment as the cover image of an Ariadeck card.',
      inputSchema: {
        cardId: z.string().describe('ID of the card owning the image attachment'),
        attachmentId: z.string().describe('ID of the image attachment to set as cover'),
      },
    },
    async (args) => {
      try {
        const media = requireMediaService();
        const attachment = await media.setCoverImage(
          args.cardId,
          args.attachmentId,
          MCP_MUTATION_CTX
        );
        return toolSuccess({ attachment: summarizeAttachmentForMcp(attachment) });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'update_card_attachment',
    {
      description:
        'Update editable metadata (such as caption or cover flag) on an existing Ariadeck card attachment.',
      inputSchema: {
        attachmentId: z.string().describe('ID of the attachment to update'),
        caption: z
          .string()
          .nullable()
          .optional()
          .describe('Updated searchable image caption (pass null or empty string to clear)'),
        isCover: z
          .boolean()
          .optional()
          .describe('When true, sets this image attachment as the card cover'),
      },
    },
    async (args) => {
      try {
        const media = requireMediaService();
        const attachment = await media.updateAttachment(
          args.attachmentId,
          {
            caption: args.caption,
            isCover: args.isCover,
          },
          MCP_MUTATION_CTX
        );
        return toolSuccess({ attachment: summarizeAttachmentForMcp(attachment) });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // MCP Prompts (Reusable AI Workflows)
  // ---------------------------------------------------------------------------

  server.registerPrompt(
    'analyze_and_split_complex_cards',
    {
      description:
        'Inspect an Ariadeck board graph, identify overly broad cards, and split them into actionable steps using split_card.',
      argsSchema: {
        board_id: z.string().describe('ID of the Ariadeck board to analyze'),
      },
    },
    ({ board_id }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Read the Ariadeck board graph at ariadeck://board/${board_id}/graph. Identify oversized tasks or multi-beat story cards that combine multiple distinct actions or scenes, and decompose them into granular cards using the split_card tool while preserving dependencies.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'find_and_merge_duplicates',
    {
      description:
        'Scan an Ariadeck board for semantically overlapping or duplicate cards and consolidate them using merge_cards.',
      argsSchema: {
        board_id: z.string().describe('ID of the Ariadeck board to scan'),
      },
    },
    ({ board_id }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Read the Ariadeck board graph at ariadeck://board/${board_id}/graph. Identify redundant or semantically overlapping cards, propose consolidations, and execute merge_cards so no notes or external dependencies are lost.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'check_plot_or_task_gaps',
    {
      description:
        'Traverse an Ariadeck board from root prerequisites to terminal outcomes to spot missing intermediate steps and insert them via insert_intermediate_card.',
      argsSchema: {
        board_id: z.string().describe('ID of the Ariadeck board to check'),
      },
    },
    ({ board_id }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Read the Ariadeck board graph at ariadeck://board/${board_id}/graph and its summary at ariadeck://board/${board_id}/summary. Trace paths from root prerequisites to terminal outcomes to find missing intermediate tasks or plot holes, and bridge them using insert_intermediate_card.`,
          },
        },
      ],
    })
  );

  return server;
}
