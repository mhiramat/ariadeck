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
