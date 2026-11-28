import sharp from 'sharp';
import type { MediaStorageAdapter } from '../media/MediaStorageAdapter.js';
import type { BoardGraph, CardAttachment } from '../types/models.js';
import {
  buildPngExportFilename,
  renderBoardGraphToSvg,
  type SvgExportOptions,
} from './svgExport.js';

export const DEFAULT_PNG_SCALE = 2;
export const MAX_PNG_SCALE = 3;
export const MAX_PNG_DIMENSION_PX = 8192;
const COVER_EMBED_MAX_EDGE_PX = 512;

export interface PngRenderOptions {
  /** Rasterization scale multiplier (1-3, default: 2 for HiDPI). */
  scale?: number;
}

export interface PngExportOptions extends SvgExportOptions, PngRenderOptions {}

export interface PngExportResult {
  filename: string;
  mimeType: 'image/png';
  png: Uint8Array;
  width: number;
  height: number;
}

/**
 * Resolves cover image attachments from CAS storage into resized JPEG/PNG
 * Base64 Data URIs compatible with both standalone SVG viewers and librsvg/sharp.
 */
export async function collectBoardCoverImageDataUris(
  graph: BoardGraph,
  mediaStorage: MediaStorageAdapter
): Promise<Record<string, string>> {
  const imagesByCard = new Map<string, CardAttachment[]>();
  for (const att of graph.attachments) {
    if (att.deletedAt !== null || att.kind !== 'image') continue;
    const list = imagesByCard.get(att.cardId);
    if (list) list.push(att);
    else imagesByCard.set(att.cardId, [att]);
  }

  const result: Record<string, string> = {};

  for (const card of graph.cards) {
    if (card.deletedAt !== null) continue;
    if (card.displayMode !== 'image_cover' && card.displayMode !== 'image_only') {
      continue;
    }
    const list = imagesByCard.get(card.id);
    if (!list || list.length === 0) continue;
    list.sort(
      (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.createdAt.localeCompare(b.createdAt)
    );
    const cover = list.find((att) => att.isCover) ?? list[0]!;

    const originalBytes = await mediaStorage.readOriginal(cover.localUri);
    if (!originalBytes) continue;

    try {
      const pipeline = sharp(originalBytes, { failOn: 'none' })
        .rotate()
        .resize({
          width: COVER_EMBED_MAX_EDGE_PX,
          height: COVER_EMBED_MAX_EDGE_PX,
          fit: 'inside',
          withoutEnlargement: true,
        });

      const isPng = cover.mimeType === 'image/png';
      const encoded = isPng
        ? await pipeline.png({ compressionLevel: 8 }).toBuffer()
        : await pipeline.jpeg({ quality: 82 }).toBuffer();
      const mime = isPng ? 'image/png' : 'image/jpeg';
      result[cover.id] = `data:${mime};base64,${encoded.toString('base64')}`;
    } catch {
      // Skip unreadable or corrupted media gracefully rather than aborting export.
    }
  }

  return result;
}

/**
 * Rasterizes an Ariadeck SVG string to a PNG byte buffer using `sharp`.
 * Automatically clamps the effective density so huge boards stay within
 * `MAX_PNG_DIMENSION_PX`.
 */
export async function renderSvgToPng(
  svg: string,
  svgWidth: number,
  svgHeight: number,
  options: PngRenderOptions = {}
): Promise<{ png: Uint8Array; width: number; height: number }> {
  const requestedScale = Number.isFinite(options.scale)
    ? Math.max(1, Math.min(MAX_PNG_SCALE, options.scale!))
    : DEFAULT_PNG_SCALE;

  const maxSide = Math.max(1, svgWidth, svgHeight);
  const clampedScale = Math.min(requestedScale, MAX_PNG_DIMENSION_PX / maxSide);
  const density = Math.max(36, Math.round(72 * clampedScale));

  const buffer = await sharp(Buffer.from(svg, 'utf-8'), {
    density,
    limitInputPixels: MAX_PNG_DIMENSION_PX * MAX_PNG_DIMENSION_PX,
  })
    .png({ compressionLevel: 9 })
    .toBuffer();

  const meta = await sharp(buffer).metadata();
  return {
    png: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
    width: meta.width ?? Math.round(svgWidth * clampedScale),
    height: meta.height ?? Math.round(svgHeight * clampedScale),
  };
}

/**
 * Renders a BoardGraph directly into a PNG snapshot buffer via Ariadeck's
 * deterministic SVG renderer and `sharp`.
 */
export async function renderBoardGraphToPng(
  graph: BoardGraph,
  options: PngExportOptions = {}
): Promise<PngExportResult> {
  const svgResult = renderBoardGraphToSvg(graph, options);
  const { png, width, height } = await renderSvgToPng(
    svgResult.svg,
    svgResult.width,
    svgResult.height,
    { scale: options.scale }
  );

  return {
    filename: buildPngExportFilename(graph.board.title),
    mimeType: 'image/png',
    png,
    width,
    height,
  };
}
