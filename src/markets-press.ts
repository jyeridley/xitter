// BSE Press: /press, /press/{slug}, /press/rss.xml, and staff tools under /admin/press.
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Viewer } from "./auth";
import { BSE_NAME, BSE_SHORT, isOwnOrigin, requestOrigin } from "./config";
import { sql } from "./db";
import { newId } from "./ids";
import { MEDIA_DIR } from "./media";
import { ImageError, processImage } from "./markets-images";
import { renderMarkdown, slugify, validSlug } from "./markets-md";

export type PressDeps = {
	page: (
		title: string,
		main: string,
		opts?: {
			status?: number;
			description?: string;
			wide?: boolean;
			viewer?: Viewer;
			extraCss?: string;
			page?: string;
			canonical?: string;
			image?: string;
			ogType?: string;
			extraHead?: string;
			siteFooter?: boolean;
		},
	) => Promise<Response>;
	isAdmin: (v: Viewer | undefined) => boolean;
	log: (action: string, viewer?: Viewer) => Promise<void>;
	png: (svg: string) => Promise<Buffer>;
	logoMark: (x: number, y: number, height: number, light?: boolean) => string;
	esc: (t: string) => string;
	csrfOk: (req: Request, viewer: Viewer, token: string) => boolean;
};

type Row = {
	id: string;
	slug: string;
	title: string;
	excerpt: string;
	body: string;
	author_name: string;
	author_id: string | null;
	cover_url: string | null;
	published: boolean;
	published_at: Date | null;
	created_at: Date;
	updated_at: Date;
};

const TITLE_MAX = 120, EXCERPT_MAX = 400, AUTHOR_MAX = 80, BODY_MAX = 80_000;
const FIRST_SLUG = "why-bloxburg-politics-needs-a-centralised-trading-database";
const FIRST_STEP = "press_centralised_database";
const FIRST_FILE = join(import.meta.dir, "press", `${FIRST_SLUG}.md`);

export const PRESS_CSS = `
html[data-page=press] .wrap,html[data-page=press-admin] .wrap{display:block;place-items:unset;padding:28px 16px 72px;min-height:0;background:#fff}
html[data-page=press] .card,html[data-page=press-admin] .card{width:min(800px,100%);margin:0 auto;border:0;padding:0;background:transparent;box-shadow:none}
html[data-page=press-admin] .card{width:min(880px,100%)}
html[data-page=press] .wrap,html[data-page=press-admin] .wrap{background:#fff}
.press-kicker{font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);margin:0 0 8px}
.press-kicker a{color:inherit}
.press h1{font-size:clamp(1.8rem,4vw,2.4rem);line-height:1.2;letter-spacing:-.03em;margin:0 0 12px}
.press .meta{color:var(--mut);font-size:15px;margin:0 0 22px}
.press .meta span+span::before{content:"·";margin:0 8px;color:var(--line2,#c8c8c8)}
.press .excerpt{font-size:1.15rem;line-height:1.5;color:var(--txt);margin:0 0 28px}
.press .cover{display:block;width:100%;max-height:420px;object-fit:cover;border:1px solid var(--line);margin:0 0 28px;background:var(--band)}
.press-body{font-size:1.05rem;line-height:1.7;color:var(--txt)}
.press-body h2{font-size:1.35rem;margin:2em 0 .6em;padding:0;border:0;letter-spacing:-.02em}
.press-body h3{font-size:1.15rem;margin:1.6em 0 .4em;padding:0;border:0}
.press-body p{margin:0 0 1.1em}
.press-body a{font-weight:600}
.press-body ul,.press-body ol{margin:0 0 1.1em;padding-left:1.3em}
.press-body li{margin:.25em 0}
.press-body blockquote{margin:0 0 1.1em;padding:4px 0 4px 16px;border-left:4px solid #000;color:var(--mut)}
.press-body pre{background:var(--band);border:1px solid var(--line);padding:14px 16px;overflow:auto;font-size:.92rem;line-height:1.5}
.press-body hr{border:0;border-top:1px solid var(--line);margin:2em 0}
.press-end{margin-top:36px;padding-top:22px;border-top:1px solid var(--line);color:var(--mut);font-size:14px}
.plist{display:flex;flex-direction:column;gap:0;margin:10px 0 0}
.pcard{display:block;padding:22px 0;border-top:1px solid var(--line);color:inherit;text-decoration:none}
.pcard:first-child{border-top:0}
.pcard:hover{text-decoration:none;background:transparent}
.pcard:hover h2{text-decoration:underline}
.pcard h2{font-size:1.35rem;margin:0 0 6px;letter-spacing:-.02em;line-height:1.3}
.pcard .meta{margin:0 0 8px;font-size:14px}
.pcard .ex{margin:0;color:var(--txt);font-size:1rem;line-height:1.5}
.pcard .cover{width:100%;height:200px;object-fit:cover;border:1px solid var(--line);margin:0 0 14px}
.press-admin table{width:100%;border-collapse:collapse;font-size:14px;margin:12px 0 18px}
.press-admin th,.press-admin td{text-align:left;padding:10px 8px;border-bottom:1px solid var(--line);vertical-align:top}
.press-admin th{color:var(--mut);font-weight:600;font-size:13px}
.press-admin .draft{color:var(--mut)}
.press-admin label>span{display:block;font-size:12.5px;color:var(--mut);margin-bottom:6px;font-weight:600}
.press-admin input[type=text],.press-admin textarea{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:0;background:#fff;color:var(--ink);font:inherit}
.press-admin textarea.body{min-height:420px;font-family:var(--mono);font-size:14px;line-height:1.5}
.press-admin label{display:block;margin:0 0 14px}
.press-admin .row{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;align-items:center}
.press-admin .row button,.press-admin .row a.btn,.press-admin p>a.btn{width:auto;flex:0 0 auto;min-width:120px;min-height:44px;margin:0;display:inline-flex}
.press-admin .error{color:var(--dn);margin:0 0 14px}
.press-admin .ok{color:var(--up);margin:0 0 14px}
.tag-draft{display:inline-block;margin-left:6px;padding:1px 6px;border:1px solid var(--mut);font-size:11px;font-weight:700;letter-spacing:.02em;vertical-align:2px;color:var(--mut)}
@media(max-width:700px){.press h1{font-size:1.7rem}.pcard .cover{height:160px}}
`;

const fmtDate = (d: Date | string | null | undefined) => {
	if (!d) return "";
	const dt = d instanceof Date ? d : new Date(d);
	if (Number.isNaN(+dt)) return "";
	return new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Brisbane", day: "numeric", month: "long", year: "numeric" }).format(dt);
};
const rfc822 = (d: Date | string) => {
	const dt = d instanceof Date ? d : new Date(d);
	return dt.toUTCString().replace("GMT", "+0000");
};
const xml = (t: string) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

function asRow(r: Record<string, unknown>): Row {
	return {
		id: String(r.id),
		slug: String(r.slug),
		title: String(r.title),
		excerpt: String(r.excerpt ?? ""),
		body: String(r.body ?? ""),
		author_name: String(r.author_name ?? "BSE"),
		author_id: r.author_id == null ? null : String(r.author_id),
		cover_url: (r.cover_url as string | null) ?? null,
		published: !!r.published,
		published_at: (r.published_at as Date | null) ?? null,
		created_at: r.created_at as Date,
		updated_at: r.updated_at as Date,
	};
}

async function bySlug(slug: string): Promise<Row | undefined> {
	const [r] = await sql`select id::text, slug, title, excerpt, body, author_name, author_id::text, cover_url, published, published_at, created_at, updated_at
		from market_press_posts where slug = ${slug}`;
	return r ? asRow(r) : undefined;
}
async function byId(id: string): Promise<Row | undefined> {
	const [r] = await sql`select id::text, slug, title, excerpt, body, author_name, author_id::text, cover_url, published, published_at, created_at, updated_at
		from market_press_posts where id = ${id}::bigint`;
	return r ? asRow(r) : undefined;
}
async function publishedPosts(): Promise<Row[]> {
	const rows = await sql`select id::text, slug, title, excerpt, body, author_name, author_id::text, cover_url, published, published_at, created_at, updated_at
		from market_press_posts where published and published_at is not null order by published_at desc, id desc`;
	return rows.map(asRow);
}
async function allPosts(): Promise<Row[]> {
	const rows = await sql`select id::text, slug, title, excerpt, body, author_name, author_id::text, cover_url, published, published_at, created_at, updated_at
		from market_press_posts order by coalesce(published_at, updated_at) desc, id desc`;
	return rows.map(asRow);
}

function rssLink(req: Request): string {
	return `<link rel="alternate" type="application/rss+xml" title="${xml(BSE_SHORT + " Press")}" href="${xml(requestOrigin(req) + "/press/rss.xml")}">`;
}

async function listPage(req: Request, d: PressDeps): Promise<Response> {
	const posts = await publishedPosts();
	const origin = requestOrigin(req);
	const cards = posts.length
		? posts
				.map((p) => {
					const date = fmtDate(p.published_at ?? p.created_at);
					const cover = p.cover_url ? `<img class="cover" src="${d.esc(p.cover_url)}" alt="">` : "";
					return `<a class="pcard" href="/press/${d.esc(p.slug)}">${cover}<h2>${d.esc(p.title)}</h2><p class="meta"><span>${d.esc(p.author_name)}</span><span>${d.esc(date)}</span></p><p class="ex">${d.esc(p.excerpt)}</p></a>`;
				})
				.join("")
		: `<p class="note">No press posts have been published yet.</p>`;
	const main = `<div class="press"><p class="press-kicker">Press</p><h1>BSE Press</h1><p class="excerpt">News and notes from the Bloxburg Stock Exchange.</p><div class="plist">${cards}</div></div>`;
	return d.page("Press · " + BSE_SHORT, main, {
		description: "News and notes from the Bloxburg Stock Exchange.",
		wide: true,
		page: "press",
		canonical: origin + "/press",
		ogType: "website",
		extraCss: PRESS_CSS,
		extraHead: rssLink(req),
		siteFooter: true,
	});
}

async function postPage(req: Request, slug: string, viewer: Viewer | undefined, d: PressDeps): Promise<Response> {
	const post = await bySlug(slug);
	if (!post) return d.page("Not found · " + BSE_SHORT, `<div class="press"><h1>Not found</h1><p>That press post isn't here.</p><p><a href="/press">Back to Press</a></p></div>`, { status: 404, page: "press", extraCss: PRESS_CSS, siteFooter: true, description: "That press post isn't here." });
	const url = new URL(req.url);
	const preview = url.searchParams.has("preview") && d.isAdmin(viewer);
	if (!post.published && !preview) return d.page("Not found · " + BSE_SHORT, `<div class="press"><h1>Not found</h1><p>That press post isn't here.</p><p><a href="/press">Back to Press</a></p></div>`, { status: 404, page: "press", extraCss: PRESS_CSS, siteFooter: true, description: "That press post isn't here." });
	const origin = requestOrigin(req);
	const canonical = `${origin}/press/${post.slug}`;
	const date = fmtDate(post.published_at ?? post.created_at);
	const v = Math.floor((post.updated_at instanceof Date ? +post.updated_at : Date.now()) / 1000).toString(36);
	const image = `${canonical}/og.png?v=${v}`;
	const cover = post.cover_url ? `<img class="cover" src="${d.esc(post.cover_url)}" alt="">` : "";
	const draft = !post.published ? `<span class="tag-draft">Draft preview</span>` : "";
	const main = `<article class="press"><p class="press-kicker"><a href="/press">Press</a>${draft}</p><h1>${d.esc(post.title)}</h1><p class="meta"><span>${d.esc(post.author_name)}</span><span>${d.esc(date)}</span></p>${post.excerpt ? `<p class="excerpt">${d.esc(post.excerpt)}</p>` : ""}${cover}<div class="press-body">${renderMarkdown(post.body)}</div><p class="press-end"><a href="/press">All press posts</a></p></article>`;
	return d.page(`${post.title} · Press · ${BSE_SHORT}`, main, {
		description: post.excerpt || post.title,
		wide: true,
		viewer,
		page: "press",
		canonical,
		image,
		ogType: "article",
		extraCss: PRESS_CSS,
		extraHead: `${rssLink(req)}${post.published_at ? `\n<meta property="article:published_time" content="${d.esc((post.published_at instanceof Date ? post.published_at : new Date(post.published_at)).toISOString())}">` : ""}`,
		siteFooter: true,
	});
}

async function rssFeed(req: Request): Promise<Response> {
	const origin = requestOrigin(req);
	const posts = (await publishedPosts()).slice(0, 20);
	const items = posts
		.map((p) => {
			const link = `${origin}/press/${p.slug}`;
			const when = p.published_at ?? p.created_at;
			return `<item><title>${xml(p.title)}</title><link>${xml(link)}</link><guid isPermaLink="true">${xml(link)}</guid><pubDate>${xml(rfc822(when))}</pubDate><description>${xml(p.excerpt || p.title)}</description><dc:creator>${xml(p.author_name)}</dc:creator></item>`;
		})
		.join("");
	const body = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>${xml(BSE_SHORT + " Press")}</title><link>${xml(origin + "/press")}</link><description>${xml("News and notes from the " + BSE_NAME + ".")}</description>${items}</channel></rss>\n`;
	return new Response(body, { headers: { "content-type": "application/rss+xml; charset=utf-8", "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" } });
}

// share card: BSE logo and name, title and excerpt. No site URL.
function textW(t: string, size: number): number {
	let w = 0;
	for (const ch of t) {
		if (/[ilj'|.,:;!]/.test(ch)) w += 0.34;
		else if (/[ftrI ]/.test(ch)) w += 0.45;
		else if (/[mwMW]/.test(ch)) w += 1.04;
		else if (/[A-Z]/.test(ch)) w += 0.77;
		else if (/[0-9a-z]/.test(ch)) w += 0.68;
		else w += 0.8;
	}
	return w * size;
}
function wrap(t: string, size: number, max: number, maxLines: number): string[] {
	const words = t.split(/\s+/).filter(Boolean);
	const lines: string[] = [];
	let cur = "";
	for (const word of words) {
		const next = cur ? cur + " " + word : word;
		if (textW(next, size) <= max) cur = next;
		else {
			if (cur) lines.push(cur);
			cur = word;
		}
	}
	if (cur) lines.push(cur);
	if (lines.length <= maxLines) return lines;
	const kept = lines.slice(0, maxLines);
	let last = kept[maxLines - 1] ?? "";
	while (last.length > 1 && textW(last + "…", size) > max) last = last.slice(0, -1);
	kept[maxLines - 1] = last.trimEnd() + "…";
	return kept;
}
function pressOgSvg(post: Row, d: PressDeps): string {
	const FONT = "DejaVu Sans, Helvetica, Arial, sans-serif";
	const titleLines = wrap(post.title, 44, 1088, 3);
	const excerptLines = wrap(post.excerpt || "", 24, 1088, 4);
	let y = 200;
	const title = titleLines
		.map((line, i) => `<text x="56" y="${y + i * 56}" font-size="44" font-weight="800" fill="#000000">${d.esc(line)}</text>`)
		.join("");
	y += titleLines.length * 56 + 24;
	const meta = `<text x="56" y="160" font-size="20" fill="#5b5b5b">${d.esc(post.author_name)}${post.published_at ? `  ·  ${d.esc(fmtDate(post.published_at))}` : ""}</text>`;
	const excerpt = excerptLines
		.map((line, i) => `<text x="56" y="${y + i * 36}" font-size="24" fill="#5b5b5b">${d.esc(line)}</text>`)
		.join("");
	return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="${FONT}">
<rect width="1200" height="630" fill="#ffffff"/>
<rect width="1200" height="10" fill="#7bcdee"/>
${d.logoMark(56, 36, 34)}
<text x="1144" y="78" font-size="22" fill="#5b5b5b" text-anchor="end">${d.esc(BSE_NAME)}</text>
<text x="56" y="128" font-size="18" font-weight="700" letter-spacing="2" fill="#5b5b5b">PRESS</text>
${meta}${title}${excerpt}
</svg>`;
}
const ogCache = new Map<string, Promise<Buffer>>();
async function ogPng(slug: string, d: PressDeps): Promise<Response> {
	const post = await bySlug(slug);
	if (!post || !post.published) return new Response("not found", { status: 404 });
	const key = `${post.slug}:${post.updated_at instanceof Date ? +post.updated_at : post.updated_at}`;
	let p = ogCache.get(key);
	if (!p) {
		p = d.png(pressOgSvg(post, d));
		ogCache.set(key, p);
		p.catch(() => ogCache.delete(key));
		if (ogCache.size > 20) ogCache.delete(ogCache.keys().next().value!);
	}
	return new Response(await p, { headers: { "content-type": "image/png", "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" } });
}

async function storeCover(userId: string, data: Buffer): Promise<{ url: string } | { error: string }> {
	let photo: { bytes: Buffer; type: string; width: number; height: number };
	try {
		photo = await processImage(data, "banner");
	} catch (e) {
		return { error: e instanceof ImageError ? e.message : "That image couldn't be read." };
	}
	const id = newId();
	mkdirSync(MEDIA_DIR, { recursive: true });
	const file = join(MEDIA_DIR, id);
	writeFileSync(file, photo.bytes);
	try {
		await sql`insert into media (id, user_id, kind, mime, size, width, height, compressed)
			values (${id}::bigint, ${userId}::bigint, 'photo', ${photo.type}, ${photo.bytes.length}, ${photo.width}, ${photo.height}, true)`;
	} catch {
		if (existsSync(file)) rmSync(file, { force: true });
		return { error: "The image couldn't be saved." };
	}
	return { url: `/press/cover/${id}` };
}

function field(form: FormData, name: string, max: number): string {
	return String(form.get(name) ?? "").trim().slice(0, max);
}
async function readCover(form: FormData): Promise<Buffer | undefined> {
	const f = form.get("cover");
	if (f && typeof f !== "string" && "arrayBuffer" in f && (f as Blob).size > 0) return Buffer.from(await (f as Blob).arrayBuffer());
	return undefined;
}

function editorForm(d: PressDeps, opts: { post?: Row; csrf: string; error?: string; notice?: string }): string {
	const p = opts.post;
	const title = p?.title ?? "";
	const slug = p?.slug ?? "";
	const excerpt = p?.excerpt ?? "";
	const author = p?.author_name ?? "BSE";
	const body = p?.body ?? "";
	const cover = p?.cover_url
		? `<p class="note">Current cover:</p><img class="cover" src="${d.esc(p.cover_url)}" alt="" style="max-height:160px"><label><input type="checkbox" name="remove_cover" value="1"> Remove cover</label>`
		: "";
	const err = opts.error ? `<p class="error">${d.esc(opts.error)}</p>` : "";
	const ok = opts.notice ? `<p class="ok">${d.esc(opts.notice)}</p>` : "";
	const action = p ? `/admin/press/${p.id}` : "/admin/press/new";
	const pub = p?.published
		? `<button type="submit" name="action" value="unpublish" class="alt">Unpublish</button>`
		: `<button type="submit" name="action" value="publish">Publish</button>`;
	const del = p ? `<button type="submit" name="action" value="delete" class="danger" onclick="return confirm('Delete this press post? This cannot be undone.')">Delete</button>` : "";
	const view = p ? `<a class="btn alt" href="/press/${d.esc(p.slug)}${p.published ? "" : "?preview=1"}">${p.published ? "View" : "Preview"}</a>` : "";
	return `<div class="press-admin"><p class="press-kicker"><a href="/admin/press">Press</a></p><h1>${p ? "Edit post" : "New post"}</h1>${err}${ok}
<form method="post" action="${d.esc(action)}" enctype="multipart/form-data">
<input type="hidden" name="csrf" value="${d.esc(opts.csrf)}">
<label><span>Title</span><input type="text" name="title" required maxlength="${TITLE_MAX}" value="${d.esc(title)}"></label>
<label><span>Slug</span><input type="text" name="slug" maxlength="80" value="${d.esc(slug)}" placeholder="generated-from-the-title"></label>
<label><span>Author</span><input type="text" name="author_name" required maxlength="${AUTHOR_MAX}" value="${d.esc(author)}"></label>
<label><span>Excerpt</span><textarea name="excerpt" maxlength="${EXCERPT_MAX}" rows="3">${d.esc(excerpt)}</textarea></label>
<label><span>Body (Markdown)</span><textarea class="body" name="body" required maxlength="${BODY_MAX}">${d.esc(body)}</textarea></label>
<label><span>Cover image (optional)</span><input type="file" name="cover" accept="image/png,image/jpeg,image/gif,image/webp"></label>
${cover}
<div class="row"><button type="submit" name="action" value="save">Save</button>${pub}${view}${del}<a class="btn alt" href="/admin/press">Back to list</a></div>
</form></div>`;
}

async function savePost(form: FormData, viewer: Viewer, existing?: Row): Promise<{ post: Row } | { error: string }> {
	const title = field(form, "title", TITLE_MAX);
	if (!title) return { error: "Give the post a title." };
	let slug = field(form, "slug", 80) || slugify(title);
	slug = slugify(slug);
	if (!validSlug(slug)) return { error: "The slug can only use lowercase letters, numbers and hyphens." };
	const excerpt = field(form, "excerpt", EXCERPT_MAX);
	const author_name = field(form, "author_name", AUTHOR_MAX) || "BSE";
	const body = String(form.get("body") ?? "").slice(0, BODY_MAX);
	if (!body.trim()) return { error: "Write the post in Markdown." };
	const [taken] = await sql`select id::text from market_press_posts where slug = ${slug} and id <> ${existing?.id ?? "0"}::bigint`;
	if (taken) return { error: "That slug is already used by another post." };
	let cover = existing?.cover_url ?? null;
	if (String(form.get("remove_cover") ?? "") === "1") cover = null;
	const file = await readCover(form);
	if (file) {
		const saved = await storeCover(viewer.id, file);
		if ("error" in saved) return { error: saved.error };
		cover = saved.url;
	}
	if (existing) {
		const [r] = await sql`update market_press_posts set slug = ${slug}, title = ${title}, excerpt = ${excerpt}, body = ${body},
			author_name = ${author_name}, cover_url = ${cover}, updated_at = now()
			where id = ${existing.id}::bigint
			returning id::text, slug, title, excerpt, body, author_name, author_id::text, cover_url, published, published_at, created_at, updated_at`;
		if (!r) return { error: "That post couldn't be saved." };
		return { post: asRow(r) };
	}
	const id = newId();
	const [r] = await sql`insert into market_press_posts (id, slug, title, excerpt, body, author_name, author_id, cover_url, published)
		values (${id}::bigint, ${slug}, ${title}, ${excerpt}, ${body}, ${author_name}, ${viewer.id}::bigint, ${cover}, false)
		returning id::text, slug, title, excerpt, body, author_name, author_id::text, cover_url, published, published_at, created_at, updated_at`;
	return { post: asRow(r) };
}

async function adminList(viewer: Viewer, d: PressDeps, notice?: string): Promise<Response> {
	const posts = await allPosts();
	const rows = posts
		.map((p) => {
			const when = fmtDate(p.published_at ?? p.updated_at);
			const status = p.published ? "Published" : "Draft";
			return `<tr><td><a href="/admin/press/${p.id}">${d.esc(p.title)}</a></td><td class="${p.published ? "" : "draft"}">${status}</td><td>${d.esc(p.author_name)}</td><td>${d.esc(when)}</td></tr>`;
		})
		.join("");
	const table = posts.length
		? `<table><thead><tr><th>Title</th><th>Status</th><th>Author</th><th>Date</th></tr></thead><tbody>${rows}</tbody></table>`
		: `<p class="note">No posts yet.</p>`;
	const main = `<div class="press-admin"><p class="press-kicker"><a href="/admin">Admin</a></p><h1>Press posts</h1>${notice ? `<p class="ok">${d.esc(notice)}</p>` : ""}
<p class="note">These appear on <a href="/press">/press</a> when published. Write in Markdown.</p>
<p><a class="btn" href="/admin/press/new">New post</a></p>${table}</div>`;
	return d.page("Press posts · Admin · " + BSE_SHORT, main, { viewer, wide: true, page: "press-admin", extraCss: PRESS_CSS, siteFooter: true, description: "Manage BSE press posts.", robots: "noindex" });
}

async function adminRoute(req: Request, p: string, viewer: Viewer | undefined, d: PressDeps): Promise<Response> {
	if (!viewer) {
		const next = encodeURIComponent(p);
		return new Response(null, { status: 302, headers: { location: `/login?next=${next}` } });
	}
	if (!d.isAdmin(viewer)) return new Response("not found", { status: 404 });
	const url = new URL(req.url);
	if (p === "/admin/press" || p === "/admin/press/") {
		if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
		return adminList(viewer, d, url.searchParams.get("m") ?? undefined);
	}
	if (p === "/admin/press/new") {
		if (req.method === "GET" || req.method === "HEAD") {
			return d.page("New press post · " + BSE_SHORT, editorForm(d, { csrf: viewer.csrf, post: undefined }), { viewer, wide: true, page: "press-admin", extraCss: PRESS_CSS, siteFooter: true, description: "Write a press post.", robots: "noindex" });
		}
		if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
		const form = await req.formData();
		if (!d.csrfOk(req, viewer, String(form.get("csrf") ?? ""))) return new Response("This form expired. Go back and try again.", { status: 403 });
		const saved = await savePost(form, viewer);
		if ("error" in saved) return d.page("New press post · " + BSE_SHORT, editorForm(d, { csrf: viewer.csrf, error: saved.error, post: undefined }), { status: 400, viewer, wide: true, page: "press-admin", extraCss: PRESS_CSS, siteFooter: true, robots: "noindex" });
		const act = String(form.get("action") ?? "save");
		if (act === "publish") {
			await sql`update market_press_posts set published = true, published_at = coalesce(published_at, now()), updated_at = now() where id = ${saved.post.id}::bigint`;
			await d.log("PRESS PUBLISHED " + saved.post.slug, viewer);
		} else await d.log("PRESS DRAFT " + saved.post.slug, viewer);
		return Response.redirect(`/admin/press/${saved.post.id}?m=saved`, 303);
	}
	const edit = /^\/admin\/press\/(\d{1,19})$/.exec(p);
	if (!edit) return new Response("not found", { status: 404 });
	const post = await byId(edit[1]);
	if (!post) return new Response("not found", { status: 404 });
	if (req.method === "GET" || req.method === "HEAD") {
		const notice = url.searchParams.get("m") === "saved" ? "Saved." : url.searchParams.get("m") === "published" ? "Published." : url.searchParams.get("m") === "unpublished" ? "Unpublished." : undefined;
		return d.page(`Edit · ${post.title} · ` + BSE_SHORT, editorForm(d, { csrf: viewer.csrf, post, notice }), { viewer, wide: true, page: "press-admin", extraCss: PRESS_CSS, siteFooter: true, description: "Edit a press post.", robots: "noindex" });
	}
	if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
	const form = await req.formData();
	if (!d.csrfOk(req, viewer, String(form.get("csrf") ?? ""))) return new Response("This form expired. Go back and try again.", { status: 403 });
	const act = String(form.get("action") ?? "save");
	if (act === "delete") {
		await sql`delete from market_press_posts where id = ${post.id}::bigint`;
		await d.log("PRESS DELETED " + post.slug, viewer);
		return Response.redirect("/admin/press?m=deleted", 303);
	}
	if (act === "unpublish") {
		await sql`update market_press_posts set published = false, updated_at = now() where id = ${post.id}::bigint`;
		await d.log("PRESS UNPUBLISHED " + post.slug, viewer);
		return Response.redirect(`/admin/press/${post.id}?m=unpublished`, 303);
	}
	const saved = await savePost(form, viewer, post);
	if ("error" in saved) return d.page(`Edit · ${post.title} · ` + BSE_SHORT, editorForm(d, { csrf: viewer.csrf, post, error: saved.error }), { status: 400, viewer, wide: true, page: "press-admin", extraCss: PRESS_CSS, siteFooter: true, robots: "noindex" });
	if (act === "publish") {
		await sql`update market_press_posts set published = true, published_at = coalesce(published_at, now()), updated_at = now() where id = ${saved.post.id}::bigint`;
		await d.log("PRESS PUBLISHED " + saved.post.slug, viewer);
		return Response.redirect(`/admin/press/${saved.post.id}?m=published`, 303);
	}
	await d.log("PRESS EDITED " + saved.post.slug, viewer);
	return Response.redirect(`/admin/press/${saved.post.id}?m=saved`, 303);
}

async function serveCover(id: string, viewer: Viewer | undefined, d: PressDeps): Promise<Response> {
	const path = `/press/cover/${id}`;
	const [row] = await sql`select published from market_press_posts where cover_url = ${path}`;
	if (!row || (!row.published && !d.isAdmin(viewer))) return new Response("not found", { status: 404 });
	const [media] = await sql`select mime from media where id = ${id}::bigint`;
	const file = join(MEDIA_DIR, id);
	if (!media || !existsSync(file)) return new Response("not found", { status: 404 });
	return new Response(Bun.file(file), { headers: { "content-type": media.mime, "cache-control": row.published ? "public, max-age=86400" : "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" } });
}

export async function pressRoute(req: Request, p: string, viewer: Viewer | undefined, d: PressDeps): Promise<Response | undefined> {
	if (p === "/press/rss.xml") return rssFeed(req);
	if (p === "/press" || p === "/press/") return listPage(req, d);
	const cover = /^\/press\/cover\/(\d{1,19})$/.exec(p);
	if (cover) return serveCover(cover[1], viewer, d);
	const og = /^\/press\/([a-z0-9-]+)\/og\.png$/.exec(p);
	if (og) return ogPng(og[1], d);
	const slug = /^\/press\/([a-z0-9-]+)$/.exec(p);
	if (slug) return postPage(req, slug[1], viewer, d);
	if (p === "/admin/press" || p.startsWith("/admin/press/")) return adminRoute(req, p, viewer, d);
}

export async function seedPressPosts(): Promise<void> {
	const [done] = await sql`select 1 as n from schema_steps where name = ${FIRST_STEP}`;
	if (done) return;
	if (!existsSync(FIRST_FILE)) throw new Error("press seed: missing " + FIRST_FILE);
	const body = readFileSync(FIRST_FILE, "utf8").trim();
	const excerpt =
		"If every server, Discord and website keeps its own ledger, Bloxburg Politics has no single set of numbers everyone can trust. Here's why the Bloxburg Stock Exchange should be that ledger — and why groups don't have to give up their own sites to use it.";
	const id = newId();
	await sql`insert into market_press_posts (id, slug, title, excerpt, body, author_name, published, published_at)
		values (${id}::bigint, ${FIRST_SLUG}, ${"Why Bloxburg Politics Needs a Centralised Trading Database"}, ${excerpt}, ${body}, ${"BSE"}, true, timestamptz '2026-11-29 00:00:00+10')
		on conflict (slug) do nothing`;
	await sql`insert into schema_steps (name) values (${FIRST_STEP})`;
}
