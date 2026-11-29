// End-to-end B40 page and admin toggle against a running local server:
//   bun scripts/test-markets-b40.ts [base=http://127.0.0.1:3014] [host=trade.localhost:3014]
// Turns the page on and off for a throwaway staff account, then restores the setting and deletes the account.
import { SQL } from "bun";

const base = process.argv[2] ?? "http://127.0.0.1:3014";
const host = process.argv[3] ?? "trade.localhost:3014";
const origin = `http://${host}`;
let fails = 0, passes = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
	if (cond) passes++;
	else {
		fails++;
		console.log("FAIL", what, extra ?? "");
	}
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
async function req(path: string, init: RequestInit & { jar?: Jar; form?: Record<string, string>; json?: unknown; csrf?: string } = {}) {
	const headers = new Headers(init.headers);
	headers.set("host", host);
	headers.set("x-forwarded-host", host);
	if (init.jar?.header) headers.set("cookie", init.jar.header);
	if (init.csrf) headers.set("x-csrf-token", init.csrf);
	if (init.form) {
		headers.set("content-type", "application/x-www-form-urlencoded");
		init.body = new URLSearchParams(init.form).toString();
	}
	if (init.json !== undefined) {
		headers.set("content-type", "application/json");
		init.body = JSON.stringify(init.json);
	}
	if (init.method === "POST" && !headers.has("origin")) headers.set("origin", origin);
	const res = await fetch(base + path, { ...init, headers, redirect: "manual" });
	init.jar?.take(res);
	return res;
}
const hidden = (html: string, name: string) => new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1]?.replaceAll("&amp;", "&").replaceAll("&quot;", '"');
const tradex = (html: string) => {
	const m = /window\.TRADEX=(\{.*?\});<\/script>/s.exec(html);
	return m ? JSON.parse(m[1].replace(/\\u003c/g, "<")) : null;
};

const stamp = Date.now().toString(36).slice(-5);
const adminHandle = `b40a${stamp}`, pass = "Passw0rd!b40" + stamp;
const db = new SQL(process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? undefined as any);
const ids: string[] = [];
let saved: string | null = null;

async function signUp(h: string) {
	const jar = new Jar();
	const csrf = hidden(await (await req("/signup", { jar })).text(), "csrf")!;
	const res = await req("/signup", { method: "POST", jar, form: { csrf, name: "B40 Test", username: h, password: pass, password2: pass } });
	ok(res.status === 303, `sign up ${h}`, res.status);
	return jar;
}

try {
	saved = (await db`select value::text as v from market_state where key = 'b40_on'`)[0]?.v ?? null;
	await db`delete from market_state where key = 'b40_on'`; // default off

	ok((await req("/b40")).status === 404, " /b40 is 404 when the toggle is missing (default off)");
	ok((await req("/b40.json")).status === 404, "/b40.json is 404 when off");
	const visible = (html: string) => html.replace(/<script\b[\s\S]*?<\/script>/gi, "");
	const homeOff = await (await req("/")).text();
	ok(!/href="\/b40"/.test(visible(homeOff)), "no B40 nav or footer link on the home page when off");
	ok(!/firebaseio|ananda-57fbb/i.test(homeOff), "home page does not mention the Firebase host");

	const adminJar = await signUp(adminHandle);
	const people = await db`select id::text from users where screen_name = ${adminHandle}`;
	for (const u of people) ids.push(u.id);
	await db`update users set role = 'admin' where screen_name = ${adminHandle}`;
	const boot = tradex(await (await req("/", { jar: adminJar })).text());
	ok(boot?.csrf && boot?.state?.admin, "staff session");
	ok(boot.state.b40 === false || boot.state.b40 == null, "state.b40 is off by default", boot.state.b40);
	const csrf = boot.csrf as string;

	ok((await req("/i/markets/api/admin/b40Settings", { method: "POST", json: { on: true } })).status >= 400, "toggle without a session is refused");
	const forbidden = await req("/i/markets/api/admin/b40Settings", { method: "POST", jar: adminJar, csrf: "nope", json: { on: true } });
	ok(forbidden.status === 403, "toggle without csrf is refused", forbidden.status);

	const on = await req("/i/markets/api/admin/b40Settings", { method: "POST", jar: adminJar, csrf, json: { on: true } });
	ok(on.status === 200, "staff can turn the page on", on.status);
	const onBody = on.status === 200 ? await on.json() : {};
	ok(onBody.state?.b40 === true, "state.b40 is true immediately after the save", onBody.state?.b40);

	const page = await req("/b40");
	ok(page.status === 200, "/b40 is 200 when on", page.status);
	const html = await page.text();
	ok(html.includes("B40, external market data, read-only, not traded on BSE") || html.includes("not traded on the Bloxburg Stock Exchange"), "page labels itself as external and read-only");
	ok(/href="\/b40"/.test(visible(html)), "nav or footer includes B40 when on");
	ok(!/firebaseio|ananda-57fbb|EventSource\(/i.test(html), "the page never mentions Firebase or opens EventSource to it");
	ok(html.includes("/b40.json"), "the page polls the local proxy");

	const feed = await req("/b40.json");
	ok(feed.status === 200 || feed.status === 503, "proxy responds", feed.status);
	if (feed.status === 200) {
		const data = await feed.json();
		ok(data.ok === true && data.index && Array.isArray(data.companies) && Array.isArray(data.ipos), "payload shape", data.index);
		ok(data.companies.length <= 40, "at most 40 companies");
		const blob = JSON.stringify(data);
		ok(!/"owner"|"approvedBy"|"email"|"uid"|"subs"|"handle"|"user_id"|"firebase"/i.test(blob), "payload has no person-identifying fields");
		ok(typeof data.index.level === "number" && data.index.level >= 0, "index level is a number", data.index.level);
	} else {
		console.log("note: feed was unavailable (503); page should still render an unavailable state");
	}

	const homeOn = tradex(await (await req("/")).text());
	ok(homeOn?.state?.b40 === true, "SPA state exposes b40 so the client can show the link");
	const devOn = await (await req("/developers")).text();
	ok(/href="\/b40"/.test(visible(devOn)), "server-rendered pages gain a B40 nav or footer link when on");

	const off = await req("/i/markets/api/admin/b40Settings", { method: "POST", jar: adminJar, csrf, json: { on: false } });
	ok(off.status === 200 && (await off.json()).state?.b40 === false, "staff can turn the page off immediately");
	ok((await req("/b40")).status === 404, "/b40 is 404 again with no restart");
	ok((await req("/b40.json")).status === 404, "/b40.json is 404 again");
	ok(!/href="\/b40"/.test(visible(await (await req("/")).text())), "home page link disappears when off");
} catch (e) {
	fails++;
	console.log("ERROR", e);
} finally {
	try {
		if (saved == null) await db`delete from market_state where key = 'b40_on'`;
		else await db`update market_state set value = ${Number(saved)} where key = 'b40_on'`;
		for (const id of ids) {
			await db`delete from market_txns where user_id = ${id}::bigint`;
			await db`delete from market_holdings where user_id = ${id}::bigint`;
			await db`delete from market_coin_launches where user_id = ${id}::bigint`;
			await db`delete from sessions where user_id = ${id}::bigint`;
			await db`delete from money_wallets where user_id = ${id}::bigint`;
			await db`delete from market_accounts where user_id = ${id}::bigint`;
			await db`delete from users where id = ${id}::bigint`;
		}
	} catch (e) {
		console.log("cleanup error", e);
	}
	await db.end?.();
	console.log(`${passes} passed, ${fails} failed`);
	if (fails) process.exit(1);
}
