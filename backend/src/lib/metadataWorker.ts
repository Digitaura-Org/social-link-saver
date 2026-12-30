import prisma from './prisma.js';
import { extractBulkMetadata } from './aiMetadata.js';
import { hasMicrolinkKey, MicrolinkUnavailableError } from './oembedMetadata.js';

/**
 * Fills in titles and descriptions for bulk-imported links.
 *
 * The queue is the `links` table itself (metadata_status = 'pending'), so it survives restarts.
 * Each round handles at most one link per platform, which keeps requests to any one site slow
 * enough not to get the server blocked.
 *
 * Statuses: pending -> done, failed (nothing public to read), or needs_key (only Microlink could
 * read it and MICROLINK_API_KEY is not set; retried at the first start with a key).
 */
const ROUND_DELAY_MS = 1500;
const IDLE_DELAY_MS = 15_000;
const MAX_ATTEMPTS = 2;
const NEEDS_MICROLINK = ['TikTok', 'Instagram', 'Facebook', 'LinkedIn'];

let timer: NodeJS.Timeout | undefined;
let running = false;
let started = false;
/** Set while the Microlink quota is used up. */
let pausedUntil = 0;

async function processOne(platform: string): Promise<void> {
  // Pick a random user among those waiting, so one large import cannot hold up everyone else.
  const users = await prisma.link.groupBy({
    by: ['userId'],
    where: { metadataStatus: 'pending', platform },
  });
  const user = users[Math.floor(Math.random() * users.length)];
  if (!user) return;

  const link = await prisma.link.findFirst({
    where: { metadataStatus: 'pending', platform, userId: user.userId },
    orderBy: [{ metadataAttempts: 'asc' }, { createdAt: 'desc' }],
    select: { id: true, url: true, metadataAttempts: true },
  });
  if (!link) return;

  const isLastAttempt = link.metadataAttempts + 1 >= MAX_ATTEMPTS;

  // Claim the attempt first; a second server process then finds the count changed and skips it.
  const claimed = await prisma.link.updateMany({
    where: { id: link.id, metadataStatus: 'pending', metadataAttempts: link.metadataAttempts },
    data: { metadataAttempts: { increment: 1 } },
  });
  if (claimed.count === 0) return;

  let found = { title: '', description: '' };
  try {
    found = await extractBulkMetadata(link.url);
  } catch (error) {
    if (error instanceof MicrolinkUnavailableError) {
      // Not the link's fault: hand the attempt back and wait for the quota.
      pausedUntil = error.until.getTime();
      console.warn(`${error.message}; title lookups are paused.`);
      await prisma.link.updateMany({
        where: { id: link.id, metadataStatus: 'pending' },
        data: { metadataAttempts: link.metadataAttempts },
      });
      return;
    }
    console.error('Bulk metadata lookup failed:', error);
  }

  const hasResult = Boolean(found.title || found.description);
  const needsKey = !hasResult && !hasMicrolinkKey() && NEEDS_MICROLINK.includes(platform);
  if (!hasResult && !needsKey && !isLastAttempt) return;

  // Still 'pending' means the user has not edited the link meanwhile; never overwrite their text.
  await prisma.link.updateMany({
    where: { id: link.id, metadataStatus: 'pending' },
    data: {
      ...(found.title && { title: found.title }),
      ...(found.description && { description: found.description }),
      metadataStatus: hasResult ? 'done' : needsKey ? 'needs_key' : 'failed',
    },
  });
}

async function runRound(): Promise<void> {
  if (running) return;
  running = true;
  let delay = IDLE_DELAY_MS;
  try {
    const platforms = await prisma.link.groupBy({
      by: ['platform'],
      where: {
        metadataStatus: 'pending',
        ...(pausedUntil > Date.now() && { platform: { notIn: NEEDS_MICROLINK } }),
      },
    });
    if (platforms.length > 0) {
      await Promise.all(platforms.map((p) => processOne(p.platform)));
      delay = ROUND_DELAY_MS;
    }
  } catch (error) {
    console.error('Metadata worker error:', error);
  } finally {
    running = false;
    schedule(delay);
  }
}

function schedule(delay: number): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void runRound(), delay);
  timer.unref();
}

export function startMetadataWorker(): void {
  if (started) return;
  started = true;
  if (hasMicrolinkKey()) {
    prisma.link
      .updateMany({
        where: { metadataStatus: 'needs_key' },
        data: { metadataStatus: 'pending', metadataAttempts: 0 },
      })
      .catch((error) => console.error('Could not requeue links waiting for a key:', error))
      .finally(() => schedule(0));
  } else {
    schedule(0);
  }
}

/** Start work right away after an import instead of waiting for the idle check. */
export function wakeMetadataWorker(): void {
  if (started && !running) schedule(0);
}
