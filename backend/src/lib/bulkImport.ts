import { randomUUID } from 'node:crypto';
import prisma from './prisma.js';
import { detectPlatformFromUrl } from './aiMetadata.js';
import { normalizeUrlForCompare } from './linkUtils.js';
import { wakeMetadataWorker } from './metadataWorker.js';

export const BULK_MAX_LINKS = 500;
const URL_MAX = 2048;

const CATEGORY_COLORS: Record<string, string> = {
  Facebook: '#3b82f6',
  Instagram: '#ec4899',
  TikTok: '#06b6d4',
  YouTube: '#ef4444',
  LinkedIn: '#3b82f6',
  Pinterest: '#ef4444',
  Reddit: '#f97316',
};

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function parseHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > URL_MAX) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function parseSavedAt(value: unknown): Date | undefined {
  if (typeof value !== 'string') return undefined;
  const date = new Date(value);
  const time = date.getTime();
  // Ignore zero/garbage timestamps and dates in the future.
  if (Number.isNaN(time) || time < Date.UTC(2004, 0, 1) || time > Date.now()) return undefined;
  return date;
}

export interface BulkImportResult {
  imported: number;
  duplicates: number;
  invalid: number;
}

/** Saves many links at once and queues them for the background title lookup. */
export async function bulkImportLinks(userId: string, items: unknown[]): Promise<BulkImportResult> {
  const existing = await prisma.link.findMany({ where: { userId }, select: { url: true } });
  const seen = new Set(existing.map((l) => normalizeUrlForCompare(l.url)));

  let duplicates = 0;
  let invalid = 0;
  const fresh: Array<{ url: string; platform: string; title: string; description: string | null; titled: boolean; savedAt?: Date }> = [];

  for (const raw of items) {
    const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const url = parseHttpUrl(item.url);
    if (!url) {
      invalid += 1;
      continue;
    }
    const key = normalizeUrlForCompare(url);
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    const platform = detectPlatformFromUrl(url);
    fresh.push({
      url,
      platform,
      title: cleanText(item.title, 300) || new URL(url).hostname.replace(/^www\./, ''),
      description: cleanText(item.description, 1000) || null,
      // The export already had the real title, so there is nothing to look up.
      titled: item.titled === true && Boolean(cleanText(item.title, 300)),
      savedAt: parseSavedAt(item.savedAt),
    });
  }

  if (fresh.length === 0) return { imported: 0, duplicates, invalid };

  // One category per app, reusing the user's own category of that name (same as Add Link).
  const categories = await prisma.category.findMany({ where: { userId }, select: { id: true, name: true } });
  const categoryIds = new Map(categories.map((c) => [c.name.trim().toLowerCase(), c.id]));
  for (const platform of new Set(fresh.map((l) => l.platform))) {
    if (platform === 'Other' || categoryIds.has(platform.toLowerCase())) continue;
    const created = await prisma.category.create({
      data: { name: platform, userId, color: CATEGORY_COLORS[platform] ?? '#8b5cf6' },
    });
    categoryIds.set(platform.toLowerCase(), created.id);
  }

  const { count } = await prisma.link.createMany({
    data: fresh.map((link) => ({
      id: randomUUID(),
      userId,
      url: link.url,
      title: link.title,
      description: link.description,
      platform: link.platform,
      categoryId: link.platform === 'Other' ? null : categoryIds.get(link.platform.toLowerCase()) ?? null,
      metadataStatus: link.titled ? null : 'pending',
      ...(link.savedAt && { createdAt: link.savedAt }),
    })),
  });

  wakeMetadataWorker();
  return { imported: count, duplicates, invalid };
}
