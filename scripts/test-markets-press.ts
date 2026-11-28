// End-to-end Press pages and admin against a running local server:
//   bun scripts/test-markets-press.ts [base=http://127.0.0.1:3014] [host=trade.localhost:3014]
// Signs up a throwaway admin, drafts / publishes / unpublishes / deletes a post, then removes the account.
import { SQL } from "bun";

const base = process.argv[2] ?? "http://127.0.0.1:3014";
const host = process.argv[3] ?? "trade.localhost:3014";
const origin = `http://${host}`;
let fails = 0, passes = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
	if (cond) { passes++; console.log("ok", what); }
	else { fails++; console.log("FAIL", what, extra ?? ""); }
};

class Jar {
	c = new Map<string, string>();
	take(res: Response) {
		for (const line of res.headers.getSetCookie()) {
			const [kv] = line.split(";"), i = kv.indexOf("=");
			const k = kv.slice(0, i), v = kv.slice(i + 1);
			if (!v || /max-age=0/i.test(line)) this.c.delete(k);
			else this.c.set(k, v);
		}
	}
	get header() { return [...this.c].map(([k, v]) => `${k}=${v}`).join("; "); }
}
async function req(path: string, init: RequestInit & { jar?: Jar; form?: Record<string, string>; multipart?: Record<string, string>; xorigin?: string } = {}) {
	const headers = new Headers(init.headers);
	headers.set("host", host);
	headers.set("x-forwarded-host", host);
	if (init.jar?.header) headers.set("cookie", init.jar.header);
	if (init.form) {
		headers.set("content-type", "application/x-www-form-urlencoded");
		init.body = new URLSearchParams(init.form).toString();
	}
	if (init.multipart) {
		const fd = new FormData();
		for (const [k, v] of Object.entries(init.multipart)) fd.set(k, v);
		init.body = fd;
	}
	if (init.method === "POST" && !headers.has("origin")) headers.set("origin", init.xorigin ?? origin);
	const res = await fetch(base + path, { ...init, headers, redirect: "manual" });
	init.jar?.take(res);
	return res;
}
const hidden = (html: string, name: string) => new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1]?.replaceAll("&amp;", "&").replaceAll("&quot;", '"');

const stamp = Date.now().toString(36).slice(-6);
const handle = `e2p${stamp}`, pass = "Passw0rd!e2e" + stamp;
const slug = `e2e-press-${stamp}`;
const db = new SQL(process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? undefined as any);
const FIRST = "why-bloxburg-politics-needs-a-centralised-trading-database";

async function cleanup() {
	await db`delete from market_press_posts where slug = ${slug}`;
	const users = await db`select id::text as id from users where lower(screen_name) = lower(${handle})`;
	for (const u of users) {
		await db`delete from market_txns where user_id = ${u.id}::bigint`;
		await db`delete from market_holdings where user_id = ${u.id}::bigint`;
		await db`delete from money_wallets where user_id = ${u.id}::bigint`;
		await db`delete from sessions where user_id = ${u.id}::bigint`;
		await db`delete from users where id = ${u.id}::bigint`;
	}
}

try {
	const list = await req("/press");
	ok(list.status === 200, "GET /press", list.status);
	const listHtml = await list.text();
	ok(listHtml.includes("BSE Press") && listHtml.includes("Centralised Trading Database"), "list shows the first post");
	ok(listHtml.includes("/press/rss.xml"), "list links to RSS");

	const post = await req(`/press/${FIRST}`);
	ok(post.status === 200, "GET first post", post.status);
	const postHtml = await post.text();
	ok(postHtml.includes("<h2>One ledger, one truth</h2>"), "markdown headings rendered");
	ok(postHtml.includes('property="og:type" content="article"') || postHtml.includes("og:type"), "article OG type");
	ok(postHtml.includes(`/press/${FIRST}/og.png`), "OG image URL");

	const missing = await req("/press/no-such-post");
	ok(missing.status === 404, "unknown slug is 404", missing.status);

	const rss = await req("/press/rss.xml");
	ok(rss.status === 200 && (rss.headers.get("content-type") ?? "").includes("rss"), "RSS content-type", rss.headers.get("content-type"));
	const rssBody = await rss.text();
	ok(rssBody.includes("<rss") && rssBody.includes(FIRST), "RSS includes first post");

	const og = await req(`/press/${FIRST}/og.png`);
	ok(og.status === 200 && (og.headers.get("content-type") ?? "").includes("png"), "OG png", og.status);
	const ogBytes = Buffer.from(await og.arrayBuffer());
	ok(ogBytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "OG is a PNG");

	const adminGate = await req("/admin/press");
	ok(adminGate.status === 302 && (adminGate.headers.get("location") ?? "").startsWith("/login"), "unsigned /admin/press goes to login", adminGate.headers.get("location"));

	const jar = new Jar();
	const signupPage = await req("/signup", { jar });
	const signupCsrf = hidden(await signupPage.text(), "csrf")!;
	const signed = await req("/signup", { method: "POST", jar, form: { csrf: signupCsrf, name: "E2E Press", username: handle, password: pass, password2: pass } });
	ok(signed.status === 303, "sign up throwaway", signed.status);

	const promoted = await db`update users set role = 'admin' where lower(screen_name) = lower(${handle}) returning id::text as id`;
	ok(promoted.length === 1, "promoted throwaway to admin");

	const unpub = await req(`/press/${slug}?preview=1`, { jar });
	ok(unpub.status === 404, "preview of a missing draft is 404", unpub.status);

	const listAdmin = await req("/admin/press", { jar });
	ok(listAdmin.status === 200 && (await listAdmin.clone().text()).includes("Press posts"), "admin list", listAdmin.status);

	const newPage = await req("/admin/press/new", { jar });
	ok(newPage.status === 200, "new post form", newPage.status);
	const csrf = hidden(await newPage.text(), "csrf")!;
	ok(!!csrf, "csrf on editor");

	const badCsrf = await req("/admin/press/new", { method: "POST", jar, multipart: { csrf: "nope", title: "X", slug, excerpt: "e", body: "b", author_name: "BSE", action: "save" } });
	ok(badCsrf.status === 403, "bad csrf refused", badCsrf.status);

	const xsite = await req("/admin/press/new", { method: "POST", jar, xorigin: "https://evil.example", multipart: { csrf, title: "X", slug, excerpt: "e", body: "b", author_name: "BSE", action: "save" } });
	ok(xsite.status === 403, "cross-origin post refused", xsite.status);

	const created = await req("/admin/press/new", { method: "POST", jar, multipart: {
		csrf, title: "E2E Draft Post", slug, excerpt: "A draft excerpt.", body: "## Hello\n\nDraft body with a [link](/press).", author_name: "BSE", action: "save",
	}});
	ok(created.status === 303 && (created.headers.get("location") ?? "").startsWith("/admin/press/"), "save draft", created.status + " " + created.headers.get("location"));
	const editPath = created.headers.get("location")!.split("?")[0];

	const anonDraft = await req(`/press/${slug}`);
	ok(anonDraft.status === 404, "unpublished post is 404 to the public", anonDraft.status);

	const preview = await req(`/press/${slug}?preview=1`, { jar });
	ok(preview.status === 200 && (await preview.text()).includes("<h2>Hello</h2>"), "staff preview of draft", preview.status);

	const editPage = await req(editPath, { jar });
	const csrf2 = hidden(await editPage.text(), "csrf")!;
	const published = await req(editPath, { method: "POST", jar, multipart: {
		csrf: csrf2, title: "E2E Draft Post", slug, excerpt: "A draft excerpt.", body: "## Hello\n\nNow published.", author_name: "BSE", action: "publish",
	}});
	ok(published.status === 303, "publish", published.status);

	const live = await req(`/press/${slug}`);
	ok(live.status === 200 && (await live.text()).includes("Now published."), "published post is public", live.status);

	const rss2 = await (await req("/press/rss.xml")).text();
	ok(rss2.includes(slug), "RSS includes the published test post");

	const editPage2 = await req(editPath, { jar });
	const csrf3 = hidden(await editPage2.text(), "csrf")!;
	const unpublished = await req(editPath, { method: "POST", jar, multipart: {
		csrf: csrf3, title: "E2E Draft Post", slug, excerpt: "A draft excerpt.", body: "Now published.", author_name: "BSE", action: "unpublish",
	}});
	ok(unpublished.status === 303, "unpublish", unpublished.status);
	ok((await req(`/press/${slug}`)).status === 404, "unpublished again is 404 to the public");

	const editPage3 = await req(editPath, { jar });
	const csrf4 = hidden(await editPage3.text(), "csrf")!;
	const deleted = await req(editPath, { method: "POST", jar, multipart: {
		csrf: csrf4, title: "E2E Draft Post", slug, excerpt: "A draft excerpt.", body: "x", author_name: "BSE", action: "delete",
	}});
	ok(deleted.status === 303 && (deleted.headers.get("location") ?? "").startsWith("/admin/press"), "delete", deleted.status);
	ok((await req(`/press/${slug}?preview=1`, { jar })).status === 404, "deleted post is gone");
} finally {
	await cleanup();
	await db.end();
}

console.log(`${passes} passed, ${fails} failed`);
if (fails) process.exit(1);
