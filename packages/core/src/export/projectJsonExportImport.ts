import { CyclicDependencyError, ValidationError } from '../errors.js';
import { buildProjectExportFilename } from './filename.js';
import {
  parseAndValidateBoardJson,
  renderBoardGraphToJson,
  type BoardJsonExport,
} from './jsonExportImport.js';
import type { BoardGraph, Project } from '../types/models.js';

export const PROJECT_JSON_FORMAT = 'ariadeck-project' as const;
export const PROJECT_JSON_SCHEMA_VERSION = 1 as const;

const HEX_COLOR_PATTERN = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export interface ProjectJsonMetadata {
  name: string;
  description: string;
  color?: string | null;
}

export interface ProjectJsonExport {
  format: typeof PROJECT_JSON_FORMAT;
  schemaVersion: typeof PROJECT_JSON_SCHEMA_VERSION;
  exportedAt: string;
  project: ProjectJsonMetadata;
  boards: BoardJsonExport[];
}

export interface ProjectJsonExportResult {
  filename: string;
  payload: ProjectJsonExport;
  json: string;
  boardCount: number;
}

export interface ExportProjectJsonOptions {
  includeArchived?: boolean;
}

export interface ImportProjectJsonOptions {
  mode?: 'create' | 'merge';
  targetProjectId?: string;
  nameOverride?: string;
  descriptionOverride?: string;
  colorOverride?: string | null;
}

export interface ImportProjectJsonResult {
  project: Project;
  graphs: BoardGraph[];
  importedBoardCount: number;
  mode: 'create' | 'merge';
}

/**
 * Generates a URL-safe JSON export filename: ariadeck-project-{project_slug}.json
 */
export function buildProjectJsonExportFilename(projectName: string): string {
  return buildProjectExportFilename(projectName, 'json');
}

/**
 * Serializes a Project and its BoardGraphs into the versioned
 * ariadeck-project v1 JSON bundle format for repository sharing and backup.
 */
export function renderProjectToJson(
  project: Project,
  graphs: BoardGraph[],
  exportedAt = new Date().toISOString()
): ProjectJsonExportResult {
  const orderedGraphs = [...graphs].sort(
    (a, b) =>
      a.board.createdAt.localeCompare(b.board.createdAt) ||
      a.board.title.localeCompare(b.board.title)
  );

  const boards: BoardJsonExport[] = orderedGraphs.map(
    (graph) => renderBoardGraphToJson(graph, exportedAt).payload
  );

  const payload: ProjectJsonExport = {
    format: PROJECT_JSON_FORMAT,
    schemaVersion: PROJECT_JSON_SCHEMA_VERSION,
    exportedAt,
    project: {
      name: project.name,
      description: project.description,
      ...(project.color ? { color: project.color } : {}),
    },
    boards,
  };

  return {
    filename: buildProjectJsonExportFilename(project.name),
    payload,
    json: JSON.stringify(payload, null, 2),
    boardCount: boards.length,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Strictly parses and validates an ariadeck-project v1 JSON string or object.
 * Validates the envelope, project metadata, and every embedded board payload.
 */
export function parseAndValidateProjectJson(input: string | unknown): ProjectJsonExport {
  let raw: unknown = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Syntax error';
      throw new ValidationError(`Invalid JSON syntax: ${detail}`);
    }
  }

  if (!isPlainObject(raw)) {
    throw new ValidationError('Root value must be a JSON object.');
  }

  const errors: string[] = [];

  if (raw.format !== PROJECT_JSON_FORMAT) {
    errors.push(`format: expected "${PROJECT_JSON_FORMAT}".`);
  }
  if (raw.schemaVersion !== PROJECT_JSON_SCHEMA_VERSION) {
    errors.push(
      `schemaVersion: expected ${PROJECT_JSON_SCHEMA_VERSION}, received ${String(raw.schemaVersion)}.`
    );
  }

  let projectName = '';
  let projectDescription = '';
  let projectColor: string | null | undefined;

  if (!isPlainObject(raw.project)) {
    errors.push('project: must be an object.');
  } else {
    if (typeof raw.project.name !== 'string' || !raw.project.name.trim()) {
      errors.push('project.name: must be a non-empty string.');
    } else {
      projectName = raw.project.name.trim();
    }

    if (
      raw.project.description !== undefined &&
      typeof raw.project.description !== 'string'
    ) {
      errors.push('project.description: must be a string.');
    } else {
      projectDescription = (raw.project.description as string | undefined) ?? '';
    }

    if (raw.project.color !== undefined) {
      if (raw.project.color === null) {
        projectColor = null;
      } else if (
        typeof raw.project.color === 'string' &&
        HEX_COLOR_PATTERN.test(raw.project.color.trim())
      ) {
        projectColor = raw.project.color.trim();
      } else {
        errors.push('project.color: must be a valid hex color (#RGB or #RRGGBB) or null.');
      }
    }
  }

  const validatedBoards: BoardJsonExport[] = [];
  if (!Array.isArray(raw.boards)) {
    errors.push('boards: must be an array.');
  } else {
    for (let i = 0; i < raw.boards.length; i++) {
      try {
        validatedBoards.push(parseAndValidateBoardJson(raw.boards[i]));
      } catch (error) {
        if (error instanceof CyclicDependencyError) {
          throw new CyclicDependencyError(
            error.sourceCardId,
            error.targetCardId,
            `boards[${i}]: ${error.message}`
          );
        }
        const detail = error instanceof Error ? error.message : String(error);
        errors.push(`boards[${i}]: ${detail}`);
      }
    }
  }

  if (errors.length > 0) {
    throw new ValidationError(`Invalid Ariadeck project JSON:\n- ${errors.join('\n- ')}`);
  }

  return {
    format: PROJECT_JSON_FORMAT,
    schemaVersion: PROJECT_JSON_SCHEMA_VERSION,
    exportedAt:
      typeof raw.exportedAt === 'string' ? raw.exportedAt : new Date().toISOString(),
    project: {
      name: projectName,
      description: projectDescription,
      ...(projectColor !== undefined ? { color: projectColor } : {}),
    },
    boards: validatedBoards,
  };
}
