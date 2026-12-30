import { BlobReader, TextWriter, ZipReader, configure, type FileEntry } from "@zip.js/zip.js";

/**
 * Finds saved links in the data exports of social apps.
 *
 * Runs entirely in the browser: exports can also contain private messages, so only the links
 * found here ever leave the device. Files that are not about saved posts are never opened.
 */

export interface FoundLink {
  url: string;
  /** Readable placeholder; the server replaces it when it can find the real title. */
  title: string;
  description?: string;
  /** The export itself had a real title, so no lookup is needed. */
  titled?: boolean;
  savedAt?: string;
}

export type BulkImportErrorCode = "NO_LINKS" | "UNREADABLE";

export class BulkImportError extends Error {
  constructor(readonly code: BulkImportErrorCode) {
    super(code);
    this.name = "BulkImportError";
  }
}

// The site's CSP allows no blob: workers.
configure({ useWebWorkers: false });

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
/** Only used where a file is known to list saved videos, never on a whole export. */
const TIKTOK_FAVORITES_KEY = /^favou?rite ?videos?$/i;
const MEDIA_HOST_RE = /(^|\.)(fbcdn\.net|cdninstagram\.com|akamaihd\.net|tiktokcdn\.com)$/i;

/** Meta exports write UTF-8 bytes as separate characters, which garbles Arabic and emoji. */
export function repairMetaText(value: string): string {
  let high = false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code > 0xff) return value;
    if (code >= 0x80) high = true;
  }
  if (!high) return value;
  try {
    const bytes = Uint8Array.from(value, (ch) => ch.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return value;
  }
}

function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./, "");
}

function onDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Valid http(s) link in the form we store, or null. */
export function cleanUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim().replace(/[),.;\]}]+$/, ""));
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = hostOf(url);
  if (MEDIA_HOST_RE.test(host)) return null;
  // TikTok exports use a share host that its own title lookup does not accept.
  if (onDomain(host, "tiktokv.com")) {
    const id = url.pathname.match(/\/video\/(\d+)/)?.[1];
    if (id) return `https://www.tiktok.com/@/video/${id}`;
  }
  return url.toString();
}

/** e.g. "Instagram reel by @name"; never blank and never a raw link. */
export function placeholderTitle(url: string, author?: string): string {
  const parsed = new URL(url);
  const host = hostOf(parsed);
  const path = parsed.pathname;
  const isVideo = /\/(reels?|watch|videos?|tv|shorts)(\/|$)/i.test(path) || host === "fb.watch";

  let label = "";
  if (onDomain(host, "instagram.com")) label = /\/reels?\//i.test(path) ? "Instagram reel" : "Instagram post";
  else if (onDomain(host, "tiktok.com")) label = "TikTok video";
  else if (onDomain(host, "facebook.com") || host === "fb.watch") label = isVideo ? "Facebook video" : "Facebook post";
  else if (onDomain(host, "youtube.com") || host === "youtu.be") label = "YouTube video";
  else return host;

  const handle = author ?? path.match(/^\/@([\w.-]+)\//)?.[1];
  if (!handle) return label;
  return `${label} by ${/^[\w.-]+$/.test(handle) ? `@${handle}` : handle}`;
}

function toIso(timestamp: unknown): string | undefined {
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp <= 0) return undefined;
  const date = new Date(timestamp > 1e11 ? timestamp : timestamp * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

type Json = null | string | number | boolean | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function visit(node: Json, onValue: (key: string, value: Json, parent: JsonObject) => void): void {
  if (Array.isArray(node)) {
    node.forEach((child) => visit(child, onValue));
  } else if (isObject(node)) {
    for (const [key, value] of Object.entries(node)) {
      onValue(key, value, node);
      visit(value, onValue);
    }
  }
}

const POST_URL_RE =
  /instagram\.com\/(?:[\w.]+\/)?(?:p|reels?|tv)\/|facebook\.com\/(?:.*\/)?(?:posts|videos|reel|watch|permalink|photo|story|share|groups|marketplace|events)|fb\.watch\//i;

/** One saved item of a Facebook or Instagram export. The layouts vary, so it looks inside any shape. */
function linksFromMetaItem(item: JsonObject): FoundLink[] {
  const urls: string[] = [];
  let savedAt: string | undefined;
  let author: string | undefined;
  let name: string | undefined;
  let caption: string | undefined;

  visit(item, (key, value, parent) => {
    if (typeof value === "number" && /timestamp/i.test(key)) {
      savedAt ??= toIso(value);
      return;
    }
    if (typeof value !== "string" || !value.trim()) return;
    if (/^https?:\/\//i.test(value)) {
      const url = cleanUrl(value);
      if (url && !urls.includes(url)) urls.push(url);
      return;
    }
    const text = repairMetaText(value).trim();
    if (key === "value" && typeof parent.label === "string" && /^(username|author|owner)$/i.test(parent.label)) {
      author ??= text;
    }
    if (key === "value" && typeof parent.label === "string" && /^(caption|title|name)$/i.test(parent.label)) {
      caption ??= text;
    }
    // Facebook keeps the saved item's own headline next to its link.
    if (key === "name" && typeof parent.url === "string") name ??= text;
  });

  // Instagram puts the account name in the item's title; Facebook puts a sentence there.
  const title = typeof item.title === "string" ? repairMetaText(item.title).trim() : "";
  if (!author && /^[\w.]{1,30}$/.test(title)) author = title;

  const posts = urls.filter((url) => POST_URL_RE.test(url));
  const chosen = posts.length > 0 ? posts : urls.slice(0, 1);
  const realTitle = chosen.length === 1 ? (name || caption)?.replace(/\s+/g, " ") : undefined;
  return chosen.map((url) =>
    realTitle
      ? {
          url,
          title: realTitle.length > 120 ? `${realTitle.slice(0, 120).trim()}…` : realTitle,
          description: realTitle.length > 120 ? realTitle : undefined,
          titled: true,
          savedAt,
        }
      : { url, title: placeholderTitle(url, author), savedAt },
  );
}

function parseMetaSavedJson(root: Json): FoundLink[] {
  const lists = Array.isArray(root) ? [root] : isObject(root) ? Object.values(root).filter(Array.isArray) : [];
  const items = lists.flat().filter(isObject);
  return (items.length > 0 ? items : isObject(root) ? [root] : []).flatMap(linksFromMetaItem);
}

function parseTikTokJson(root: Json): FoundLink[] {
  const found: FoundLink[] = [];
  visit(root, (key, value) => {
    if (!TIKTOK_FAVORITES_KEY.test(key)) return;
    visit(value, (innerKey, link, entry) => {
      if (!/^(link|videolink)$/i.test(innerKey) || typeof link !== "string") return;
      const url = cleanUrl(link);
      const date = entry.Date ?? entry.date;
      if (url) found.push({ url, title: placeholderTitle(url), savedAt: tiktokDate(date) });
    });
  });
  return found;
}

/** TikTok writes "2024-01-31 18:05:09" in UTC. */
function tiktokDate(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const m = value.match(/(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/);
  if (!m) return undefined;
  const date = new Date(`${m[1]}T${m[2]}Z`);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** TikTok's text export: a "Date:" line followed by a "Link:" line per video. */
function parseTikTokText(text: string): FoundLink[] {
  let savedAt: string | undefined;
  return text.split(/\r?\n/).flatMap((line) => {
    if (/^\s*date\s*:/i.test(line)) savedAt = tiktokDate(line);
    const raw = line.match(URL_RE)?.[0];
    const url = raw && cleanUrl(raw);
    return url ? [{ url, title: placeholderTitle(url), savedAt }] : [];
  });
}

function parseSavedHtml(html: string): FoundLink[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return [...doc.querySelectorAll("a[href]")].flatMap((a) => {
    const url = cleanUrl(a.getAttribute("href") ?? "");
    if (!url || !POST_URL_RE.test(url)) return [];
    return [{ url, title: placeholderTitle(url) }];
  });
}

/** Google Takeout playlists: a "Video ID" column, optionally with the time it was added. */
function parseYouTubeCsv(text: string): FoundLink[] {
  const header = /^\W*video id\b/im;
  if (!header.test(text)) return [];
  return text.split(/\r?\n/).flatMap((line) => {
    const [id, added] = line.split(",").map((cell) => cell.trim().replace(/^"|"$/g, ""));
    if (!/^[\w-]{11}$/.test(id ?? "")) return [];
    const date = added ? new Date(added.replace(" UTC", "Z").replace(" ", "T")) : undefined;
    return [
      {
        url: `https://www.youtube.com/watch?v=${id}`,
        title: "YouTube video",
        savedAt: date && !Number.isNaN(date.getTime()) ? date.toISOString() : undefined,
      },
    ];
  });
}

/** Every link in pasted text, one or many per line. */
export function parsePastedLinks(text: string): FoundLink[] {
  return dedupe(
    (text.match(URL_RE) ?? []).flatMap((raw) => {
      const url = cleanUrl(raw);
      return url ? [{ url, title: placeholderTitle(url) }] : [];
    }),
  );
}

function dedupe(links: FoundLink[]): FoundLink[] {
  const byUrl = new Map<string, FoundLink>();
  for (const link of links) {
    const known = byUrl.get(link.url);
    if (!known) byUrl.set(link.url, link);
    else if (!known.savedAt && link.savedAt) byUrl.set(link.url, { ...known, savedAt: link.savedAt });
  }
  return [...byUrl.values()];
}

/** Whether a file inside an export may list saved links. Everything else is left unopened. */
export function isSavedLinksFile(path: string): boolean {
  if (/(^|\/)(__MACOSX|media|messages|inbox)\//i.test(path)) return false;
  if (!/\.(json|html?|txt|csv)$/i.test(path)) return false;
  const name = path.split("/").pop() ?? "";
  return (
    /saved/i.test(path) ||
    /^user_data.*\.json$/i.test(name) ||
    /favou?rite ?videos?/i.test(name.replace(/_/g, " ")) ||
    /(^|\/)playlists\/[^/]*\.csv$/i.test(path)
  );
}

function parseText(name: string, text: string): FoundLink[] {
  if (/\.json$/i.test(name)) {
    let root: Json;
    try {
      root = JSON.parse(text) as Json;
    } catch {
      throw new BulkImportError("UNREADABLE");
    }
    const tiktok = parseTikTokJson(root);
    if (tiktok.length > 0) return tiktok;
    const looksSaved =
      /saved/i.test(name) || (isObject(root) && Object.keys(root).some((key) => /^saved_/i.test(key)));
    return looksSaved ? parseMetaSavedJson(root) : [];
  }
  if (/\.html?$/i.test(name)) return parseSavedHtml(text);
  if (/\.csv$/i.test(name)) return parseYouTubeCsv(text);
  return parseTikTokText(text);
}

async function parseZip(file: Blob): Promise<FoundLink[]> {
  // Reads the index first, then only the matching entries, so multi-gigabyte exports are fine.
  const reader = new ZipReader(new BlobReader(file));
  try {
    const entries = (await reader.getEntries()).filter(
      (entry): entry is FileEntry => !entry.directory && isSavedLinksFile(entry.filename),
    );
    const found: FoundLink[] = [];
    for (const entry of entries) {
      found.push(...parseText(entry.filename, await entry.getData(new TextWriter())));
    }
    return found;
  } catch (error) {
    if (error instanceof BulkImportError) throw error;
    throw new BulkImportError("UNREADABLE");
  } finally {
    await reader.close().catch(() => undefined);
  }
}

/** Saved links from the export files a user picked (ZIPs or single files). */
export async function parseExportFiles(files: File[]): Promise<FoundLink[]> {
  const found: FoundLink[] = [];
  for (const file of files) {
    found.push(
      ...(/\.zip$/i.test(file.name) ? await parseZip(file) : parseText(file.name, await file.text())),
    );
  }
  const links = dedupe(found);
  if (links.length === 0) throw new BulkImportError("NO_LINKS");
  return links;
}
