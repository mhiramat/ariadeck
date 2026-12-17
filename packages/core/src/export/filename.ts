/**
 * Generates a URL-safe, ASCII-clean export filename following Ariadeck's
 * convention: `ariadeck-{board_slug}.{ext}`.
 */
export function buildBoardExportFilename(boardTitle: string, extension: string): string {
  const cleanExt = extension.replace(/^\.+/, '').trim() || 'txt';
  const slug = boardTitle
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `ariadeck-${slug || 'board'}.${cleanExt}`;
}

/**
 * Generates a URL-safe, ASCII-clean export filename for a project bundle:
 * `ariadeck-project-{project_slug}.{ext}`.
 */
export function buildProjectExportFilename(projectName: string, extension: string): string {
  const cleanExt = extension.replace(/^\.+/, '').trim() || 'json';
  const slug = projectName
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `ariadeck-project-${slug || 'project'}.${cleanExt}`;
}
