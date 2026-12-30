/** Parse boolean from JSON body, query strings, or numeric flags. */
export function parseOptionalBoolean(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  if (value === false || value === 'false' || value === 0 || value === '0') return false;
  return undefined;
}

export function parseRequiredBoolean(value: unknown): boolean | undefined {
  const parsed = parseOptionalBoolean(value);
  return parsed;
}

const TRACKING_PARAMS = /^(utm_[a-z]+|fbclid|gclid|igsh|igshid|si|ref|ref_src|mibextid|_t|_r|share_id)$/i;

/**
 * Canonical form used only to detect duplicates: lowercase host without www,
 * no hash, no tracking params, sorted query, no trailing slash, http == https.
 */
export function normalizeUrlForCompare(raw: string): string {
  try {
    const url = new URL(raw.trim());
    const host = url.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '');
    // TikTok exports leave out the author, so compare its videos by id alone.
    const tiktokId = /(^|\.)tiktok\.com$/.test(host) && url.pathname.match(/\/video\/(\d+)/)?.[1];
    if (tiktokId) return `tiktok.com/video/${tiktokId}`;
    const params = [...url.searchParams.entries()]
      .filter(([key]) => !TRACKING_PARAMS.test(key))
      .sort(([a], [b]) => a.localeCompare(b));
    const query = params.length ? `?${new URLSearchParams(params).toString()}` : '';
    const path = url.pathname.replace(/\/+$/, '') || '';
    return `${host}${path}${query}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}
