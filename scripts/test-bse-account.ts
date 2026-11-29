// Account settings on BSE: banner and bio stay out of the UI, profile save
// still works, and /account/banner is gone. Local servers only: it signs up
// a throwaway account and deletes it at the end.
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
async function req(path: string, init: RequestInit & { jar?: Jar; form?: Record<string, string> } = {}) {
	const headers = new Headers(init.headers);
	headers.set("host", host);
	headers.set("x-forwarded-host", host);
	if (init.jar?.header) headers.set("cookie", init.jar.header);
	if (init.form) {
		headers.set("content-type", "application/x-www-form-urlencoded");
		init.body = new URLSearchParams(init.form).toString();
	}
	if (init.method === "POST" && !headers.has("origin")) headers.set("origin", origin);
	const res = await fetch(base + path, { ...init, headers, redirect: "manual" });
	init.jar?.take(res);
	return res;
}
const hidden = (html: string, name: string) => new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1]?.replaceAll("&amp;", "&").replaceAll("&quot;", '"');
const visible = (html: string) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

const stamp = Date.now().toString(36).slice(-6);
const handle = `aset${stamp}`, pass = "Passw0rd!acct" + stamp;
const db = new SQL(process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? undefined as any);
let userId: string | undefined;

async function signUp() {
	const jar = new Jar();
	const page = await req("/signup", { jar });
	const csrf = hidden(await page.text(), "csrf")!;
	const res = await req("/signup", { method: "POST", jar, form: { csrf, name: "Account Settings", username: handle, password: pass, password2: pass } });
	ok(res.status === 303 || res.status === 200 || res.headers.has("set-cookie"), `sign up ${handle}`, res.status);
	const [u] = await db`select id::text from users where lower(screen_name) = ${handle.toLowerCase()}`;
	userId = u?.id;
	ok(!!userId, "throwaway account exists");
	return jar;
}

try {
	const jar = await signUp();
	if (userId) {
		await db`update users set bse_banner_url = ${"/media/banner/1"}, bse_bio = ${"keep this bio"} where id = ${userId}::bigint`;
	}
	const page = await req("/account", { jar });
	ok(page.status === 200, "/account is 200", page.status);
	const html = await page.text();
	const vis = visible(html);
	ok(!/Upload banner|Remove banner|name="banner"|name="bio"|banner-edit|<textarea/i.test(vis), "banner and bio are off the page");
	ok(!/action="\/account\/banner"/.test(html), "no form posts to /account/banner");
	ok(!/\bbse_bio\b|\bbse_banner_url\b/.test(html), "page source does not mention banner or bio columns");
	ok(/Account settings/.test(vis) && /Display name/.test(vis) && /Avatar/.test(vis) && /Password/.test(vis) && /Connected apps/.test(vis), "sections are present");
	ok(/name="name"/.test(html) && /name="username"/.test(html) && /action="\/account\/avatar"/.test(html) && /action="\/account\/profile"/.test(html), "name, handle and avatar forms remain");
	ok(!/Trades burgers|keep this bio/.test(html), "existing bio is not shown");

	const csrf = hidden(html, "csrf")!;
	const banner = await req("/account/banner", { method: "POST", jar, form: { csrf, remove: "1" } });
	ok(banner.status === 404, "POST /account/banner is 404", banner.status);
	const [still] = await db`select bse_banner_url, bse_bio from users where id = ${userId}::bigint`;
	ok(still?.bse_banner_url === "/media/banner/1" && still?.bse_bio === "keep this bio", "banner and bio columns are left alone");

	const saved = await req("/account/profile", { method: "POST", jar, form: { csrf, name: "Settings Remix", username: handle, bio: "should not be stored" } });
	ok(saved.status === 303, "saving the profile redirects", saved.status);
	ok((saved.headers.get("location") ?? "").includes("m=saved"), "save lands on the success note", saved.headers.get("location"));
	const [after] = await db`select name, bse_name, bse_bio from users where id = ${userId}::bigint`;
	ok(after?.name === "Settings Remix" && after?.bse_bio === "keep this bio", "name updates and bio is unchanged", after);

	const again = await (await req("/account?m=saved", { jar })).text();
	ok(/Your profile is saved/.test(visible(again)) && /Settings Remix/.test(visible(again)), "success note and new name show");
	ok(!/should not be stored/.test(again), "posted bio is not stored or shown");
} finally {
	if (userId) {
		await db`delete from sessions where user_id = ${userId}::bigint`;
		await db`delete from users where id = ${userId}::bigint`;
	}
	await db.end();
}
console.log(passes + " passed,", fails + " failed");
if (fails) process.exit(1);
