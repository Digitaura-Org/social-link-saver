/**
 * Fetch title/description via platform oEmbed / Open Graph APIs.
 * Social sites often block HTML scrapers; these endpoints are the reliable path.
 */

export interface OEmbedMeta {
	title: string;
	description: string;
}

function getMetaAccessToken(): string | null {
	const direct = process.env.FACEBOOK_APP_ACCESS_TOKEN?.trim();
	if (direct) return direct;
	const id = process.env.FACEBOOK_APP_ID?.trim();
	const secret = process.env.FACEBOOK_APP_SECRET?.trim();
	if (id && secret) return `${id}|${secret}`;
	return null;
}

function decodeBasicEntities(value: string): string {
	return value
		.replace(/&amp;/g, "&")
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&nbsp;/g, " ")
		.trim();
}

function stripHtml(value: string): string {
	return decodeBasicEntities(value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
}

/** Pull caption-like text from Meta oEmbed HTML when `title` is absent. */
function captionFromEmbedHtml(html: string): string {
	if (!html) return "";
	const paragraph = html.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1];
	if (paragraph) {
		const text = stripHtml(paragraph);
		if (text && !/^view this post on instagram/i.test(text)) return text;
	}
	const blockquote = html.match(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/i)?.[1];
	if (blockquote) {
		const text = stripHtml(blockquote);
		if (text && !/^view this post on instagram/i.test(text)) return text;
	}
	return "";
}

async function fetchJson(url: string, timeoutMs = 8000): Promise<Record<string, unknown> | null> {
	try {
		const response = await fetch(url, {
			headers: {
				Accept: "application/json",
				"User-Agent":
					"Mozilla/5.0 (compatible; SocialSaverBot/1.0; +https://link-nest.digitaura.net)",
			},
			signal: AbortSignal.timeout(timeoutMs),
		});
		if (!response.ok) return null;
		return (await response.json()) as Record<string, unknown>;
	} catch {
		return null;
	}
}

function asString(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

function fromOEmbedPayload(data: Record<string, unknown>): OEmbedMeta | null {
	const title = asString(data.title);
	const description =
		asString(data.description) ||
		captionFromEmbedHtml(asString(data.html)) ||
		asString(data.author_name);
	if (!title && !description) return null;

	// Prefer real caption as title when oEmbed title is missing.
	const resolvedTitle = title || (description ? description.slice(0, 120) : "");
	const resolvedDescription =
		description && description !== resolvedTitle
			? description.slice(0, 500)
			: description
				? description.slice(0, 500)
				: "";

	return {
		title: resolvedTitle,
		description: resolvedDescription,
	};
}

async function fetchTikTokOEmbed(url: string): Promise<OEmbedMeta | null> {
	const data = await fetchJson(
		`https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`,
	);
	return data ? fromOEmbedPayload(data) : null;
}

async function fetchYouTubeOEmbed(url: string): Promise<OEmbedMeta | null> {
	const data = await fetchJson(
		`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`,
	);
	if (!data) return null;
	const title = asString(data.title);
	const author = asString(data.author_name);
	if (!title) return null;
	return {
		title,
		description: author ? `By ${author}` : "",
	};
}

async function fetchMetaOEmbed(
	url: string,
	endpoint: "instagram_oembed" | "oembed_post" | "oembed_video",
): Promise<OEmbedMeta | null> {
	const token = getMetaAccessToken();
	const params = new URLSearchParams({
		url,
		omitscript: "true",
	});
	if (token) params.set("access_token", token);

	const data = await fetchJson(
		`https://graph.facebook.com/v22.0/${endpoint}?${params.toString()}`,
	);
	return data && !data.error ? fromOEmbedPayload(data) : null;
}

/** Facebook Graph can return og_object title/description when an app token is configured. */
async function fetchFacebookGraphOg(url: string): Promise<OEmbedMeta | null> {
	const token = getMetaAccessToken();
	if (!token) return null;

	const params = new URLSearchParams({
		id: url,
		fields: "og_object{title,description,url}",
		access_token: token,
	});
	const data = await fetchJson(`https://graph.facebook.com/v22.0/?${params.toString()}`);
	if (!data || data.error) return null;

	const og = data.og_object as { title?: string; description?: string } | undefined;
	if (!og) return null;
	const title = asString(og.title);
	const description = asString(og.description);
	if (!title && !description) return null;
	return {
		title: title || description.slice(0, 120),
		description: description.slice(0, 500),
	};
}

/** Thrown when Microlink refuses to serve us (quota used up or bad key); `until` is when to retry. */
export class MicrolinkUnavailableError extends Error {
	constructor(
		readonly until: Date,
		reason = "quota used up",
	) {
		super(`Microlink ${reason}, next try ${until.toISOString()}`);
		this.name = "MicrolinkUnavailableError";
	}
}

function microlinkKey(): string {
	return process.env.MICROLINK_API_KEY?.trim() ?? "";
}

/** The free tier allows only a handful of lookups a day, so bulk work needs a key. */
export function hasMicrolinkKey(): boolean {
	return process.env.MICROLINK_ENABLED !== "false" && Boolean(microlinkKey());
}

function shorten(text: string, max: number): string {
	const line = text.split(/\n/)[0].replace(/\s+/g, " ").trim();
	if (line.length <= max) return line;
	const cut = line.slice(0, max);
	const space = cut.lastIndexOf(" ");
	return `${cut.slice(0, space > max / 2 ? space : max).trim()}…`;
}

/**
 * TikTok and Instagram previews put the account in the title and the caption in the description
 * (Instagram also wraps it in like counts). Use the caption as the title instead.
 */
function captionAsTitle(host: string, title: string, description: string): OEmbedMeta {
	const isTikTok = host.endsWith("tiktok.com");
	if (!isTikTok && !host.endsWith("instagram.com")) return { title, description };

	const account = title
		.replace(/\s+on (TikTok|Instagram)\b.*$/is, "")
		.replace(/\s+[•|]\s+Instagram.*$/is, "")
		.trim();
	const caption = isTikTok
		? description
		: (description.match(/:\s*["“]([\s\S]+?)["”]\.?\s*$/)?.[1] ?? "");
	if (!caption.trim()) return { title: account, description: "" };

	const short = shorten(caption, 120);
	return {
		title: short,
		description: short === caption.trim() ? (account ? `By ${account}` : "") : caption.trim(),
	};
}

/**
 * General unfurler (microlink.io). Works for TikTok, Instagram, LinkedIn and many other sites.
 * MICROLINK_API_KEY switches from the small free allowance to the paid plan.
 */
async function fetchMicrolink(url: string): Promise<OEmbedMeta | null> {
	if (process.env.MICROLINK_ENABLED === "false") return null;

	const key = microlinkKey();
	const endpoint = key ? "https://pro.microlink.io/" : "https://api.microlink.io/";
	let data: Record<string, unknown>;
	try {
		const response = await fetch(`${endpoint}?url=${encodeURIComponent(url)}`, {
			headers: { Accept: "application/json", ...(key && { "x-api-key": key }) },
			signal: AbortSignal.timeout(20000),
		});
		if (response.status === 429) {
			const reset = Number(response.headers.get("x-rate-limit-reset")) * 1000;
			throw new MicrolinkUnavailableError(new Date(reset > Date.now() ? reset : Date.now() + 60 * 60 * 1000));
		}
		data = (await response.json()) as Record<string, unknown>;
		if (data.code === "EAUTH") {
			throw new MicrolinkUnavailableError(new Date(Date.now() + 60 * 60 * 1000), "rejected MICROLINK_API_KEY");
		}
		if (!response.ok) return null;
	} catch (error) {
		if (error instanceof MicrolinkUnavailableError) throw error;
		return null;
	}

	if (data.status !== "success") return null;
	const payload = data.data as { title?: string; description?: string } | undefined;
	const meta = captionAsTitle(hostOf(url), asString(payload?.title), asString(payload?.description));
	if (!meta.title && !meta.description) return null;
	return {
		title: meta.title || shorten(meta.description, 120),
		description: meta.description.slice(0, 500),
	};
}

function hostOf(url: string): string {
	try {
		return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
	} catch {
		return "";
	}
}

/**
 * Best-effort metadata from official/public APIs for the given URL.
 */
export async function fetchOEmbedMetadata(
	url: string,
	options: { bulk?: boolean } = {},
): Promise<OEmbedMeta | null> {
	const host = hostOf(url);

	const canUseMicrolink = !options.bulk || hasMicrolinkKey();
	const attempts: Array<() => Promise<OEmbedMeta | null>> = [];

	if (host.includes("tiktok.com")) {
		attempts.push(() => fetchTikTokOEmbed(url));
		if (canUseMicrolink) attempts.push(() => fetchMicrolink(url));
	} else if (host.includes("youtube.com") || host.includes("youtu.be")) {
		attempts.push(() => fetchYouTubeOEmbed(url));
	} else if (host.includes("instagram.com")) {
		attempts.push(() => fetchMetaOEmbed(url, "instagram_oembed"));
		if (canUseMicrolink) attempts.push(() => fetchMicrolink(url));
	} else if (
		host.includes("facebook.com") ||
		host.includes("fb.com") ||
		host.includes("fb.watch")
	) {
		attempts.push(() => fetchFacebookGraphOg(url));
		const isVideo =
			/\/(reel|watch|videos?)\//i.test(url) || host.includes("fb.watch");
		attempts.push(() =>
			fetchMetaOEmbed(url, isVideo ? "oembed_video" : "oembed_post"),
		);
		if (canUseMicrolink) attempts.push(() => fetchMicrolink(url));
	} else if (host.includes("linkedin.com") || host.includes("lnkd.in")) {
		if (canUseMicrolink) attempts.push(() => fetchMicrolink(url));
	} else if (!options.bulk) {
		// Ordinary sites can be read directly, so bulk work keeps the quota for social posts.
		attempts.push(() => fetchMicrolink(url));
	}

	for (const attempt of attempts) {
		try {
			const result = await attempt();
			if (result?.title || result?.description) return result;
		} catch (error) {
			// A single link just goes without; bulk work waits for the quota to reset.
			if (options.bulk || !(error instanceof MicrolinkUnavailableError)) throw error;
		}
	}

	return null;
}
