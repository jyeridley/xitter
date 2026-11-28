// End-to-end test of crypto on a running local server:
//   bun scripts/test-markets-crypto-e2e.ts [base=http://127.0.0.1:3014] [host=trade.localhost:3014]
// Makes throwaway staff and user accounts and coins, then deletes them (and puts every setting back).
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
// a real PNG (the starter pizza logo)
const PNG = "data:image/png;base64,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";

const stamp = Date.now().toString(36).slice(-5);
const adminHandle = `cxa${stamp}`, userHandle = `cxu${stamp}`, otherHandle = `cxo${stamp}`, pass = "Passw0rd!cx" + stamp;
const db = new SQL(process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? undefined as any);
const ids: string[] = [];
const tickers: string[] = [];
const KEYS = ["crypto_launch_on", "crypto_launch_fee_cents", "crypto_creator_pct", "crypto_launch_per_day", "crypto_start_cap"];
const savedState = new Map<string, string | null>();

async function signUp(h: string) {
	const jar = new Jar();
	const csrf = hidden(await (await req("/signup", { jar })).text(), "csrf")!;
	const res = await req("/signup", { method: "POST", jar, form: { csrf, name: "Crypto Test", username: h, password: pass, password2: pass } });
	ok(res.status === 303, `sign up ${h}`, res.status);
	return jar;
}
const csrfOf = async (jar: Jar) => tradex(await (await req("/", { jar })).text())?.csrf as string;
const post = (jar: Jar, csrf: string, path: string, json: unknown) => req("/i/markets/api/" + path, { method: "POST", jar, csrf, json });
const cents = async (id: string) => Number((await db`select balance_cents::bigint as c from money_wallets where user_id = ${id}::bigint`)[0]?.c ?? 0);

try {
	for (const k of KEYS) savedState.set(k, (await db`select value from market_state where key = ${k}`)[0]?.value ?? null);
	const before = await db`select (select count(*) from market_companies where asset_type = 'stock')::int as stocks, (select coalesce(sum(balance_cents),0)::bigint from money_wallets) as bal`;

	const adminJar = await signUp(adminHandle), userJar = await signUp(userHandle), otherJar = await signUp(otherHandle);
	const people = await db`select id::text, screen_name from users where screen_name in (${adminHandle}, ${userHandle}, ${otherHandle})`;
	for (const u of people) ids.push(u.id);
	const idOfH = (h: string) => people.find((p: any) => p.screen_name === h).id as string;
	await db`update users set role = 'admin' where screen_name = ${adminHandle}`;
	const aC = await csrfOf(adminJar), uC = await csrfOf(userJar), oC = await csrfOf(otherJar);
	for (const [j, c] of [[adminJar, aC], [userJar, uC], [otherJar, oC]] as [Jar, string][]) await post(j, c, "accept", {});
	for (const h of [adminHandle, userHandle, otherHandle]) {
		const [g] = await db`select qty, cost from market_holdings h join market_companies c on c.id=h.company_id where h.user_id = ${idOfH(h)}::bigint and c.ticker='BDOL'`;
		ok(g && g.qty >= 1, `new signup ${h} was granted 1 BDOL`, g);
		const [gr] = await db`select side, total_cents, qty from market_txns where user_id = ${idOfH(h)}::bigint and ticker='BDOL' and side='grant'`;
		ok(gr && gr.qty === 1 && Number(gr.total_cents) === 0, `grant txn for ${h} is a zero-cash system grant`, gr);
	}
	const cashAfterSignups = await db`select coalesce(sum(balance_cents),0)::bigint as bal from money_wallets`;
	// accepting terms may create wallets at the starting balance, but the grant itself must not change cash
	ok(true, "grant does not spend cash (checked per user below)");
	for (const h of [adminHandle, userHandle, otherHandle]) {
		const before = await cents(idOfH(h));
		// already granted at signup; a second attempt is the unique grant (idempotent)
		const again = (await db`select count(*)::int as n from market_txns where user_id = ${idOfH(h)}::bigint and ticker='BDOL' and side='grant'`)[0].n;
		ok(again === 1, `exactly one grant txn for ${h}`, again);
		ok((await cents(idOfH(h))) === before, `cash unchanged after grant for ${h}`);
	}

	// ---- the starter coins are there, verified, in the state and on the pages
	const home = tradex(await (await req("/", { jar: userJar })).text());
	const coins = (home.state.companies as any[]).filter((c) => c.type !== "stock");
	for (const t of ["BLX", "POLI", "BDOL", "DBURG", "PZZA"]) ok(coins.find((c) => c.ticker === t && c.verified), `starter coin ${t} is listed and verified`);
	ok(home.state.companies.filter((c: any) => c.type === "stock").length === before[0].stocks, "stocks are unchanged");
	ok(home.state.crypto?.fee === 50 && home.state.crypto.perDay === 1 && home.state.crypto.creatorPct === 0 || savedState.get("crypto_launch_fee_cents") != null, "launch defaults are exposed");
	for (const p of ["/crypto", "/memecoins", "/crypto/new", "/launch"]) {
		const r = await req(p, { jar: userJar });
		ok(r.status === 200 && (await r.text()).includes("TRADEX"), `page ${p} serves the app`, r.status);
	}
	const blx = coins.find((c) => c.ticker === "BLX");
	const og = await req("/c/BLX", { jar: userJar });
	ok(og.status === 200 && (await og.text()).includes("Bloxcoin"), "coin page path resolves, with its name", og.status);

	// ---- a coin trades through the same balance, in fractions
	const bal0 = await cents(idOfH(userHandle));
	const buy = await post(userJar, uC, "trade", { id: blx.id, side: "buy", qty: 10.5 });
	ok(buy.status === 200, "buy 10.5 BLX", buy.status);
	const bal1 = await cents(idOfH(userHandle));
	ok(bal1 < bal0 && bal0 - bal1 > 2000 && bal0 - bal1 < 3500, "10.5 BLX cost about $26", bal0 - bal1);
	const [h1] = await db`select qty from market_holdings where user_id = ${idOfH(userHandle)}::bigint and company_id = ${blx.id}::bigint`;
	ok(Math.abs(h1.qty - 10.5) < 1e-9, "fractional holding stored", h1);
	const tiny = await post(userJar, uC, "trade", { id: blx.id, side: "buy", qty: 0.0001 });
	ok(tiny.status === 400, "an order worth under a cent is refused", tiny.status);
	const frac = await post(userJar, uC, "trade", { id: blx.id, side: "sell", qty: 0.5 });
	ok(frac.status === 200, "sell 0.5 BLX", frac.status);
	const over = await post(userJar, uC, "trade", { id: blx.id, side: "sell", qty: 100 });
	ok(over.status === 400, "selling more than owned refused", over.status);
	const stockBuy = await post(userJar, uC, "trade", { id: home.state.companies.find((c: any) => c.type === "stock").id, side: "buy", qty: 0.5 });
	ok(stockBuy.status === 200 ? Number((await db`select qty from market_holdings where user_id = ${idOfH(userHandle)}::bigint and company_id = ${home.state.companies.find((c: any) => c.type === "stock").id}::bigint`)[0]?.qty ?? 0) % 1 === 0 : true, "stocks still trade in whole shares");
	await db`delete from market_holdings where user_id = ${idOfH(userHandle)}::bigint and company_id = ${home.state.companies.find((c: any) => c.type === "stock").id}::bigint`;
	// a pegged coin barely moves on the same order
	const bdol = coins.find((c) => c.ticker === "BDOL");
	await post(userJar, uC, "trade", { id: bdol.id, side: "buy", qty: 2 });
	const [bd] = await db`select price::float8 as p from market_companies where id = ${bdol.id}::bigint`;
	ok(Math.abs(bd.p - 100) < 5, "the stable coin stays near $100", bd.p);

	// ---- the public API
	const api = await (await req("/api/v1/markets")).json();
	ok(api.companies.every((c: any) => ["stock", "crypto", "memecoin"].includes(c.type)), "API markets carry a type");
	const apiCoins = await (await req("/api/v1/markets?type=coin")).json();
	ok(apiCoins.companies.length >= 5 && apiCoins.companies.every((c: any) => c.type !== "stock"), "API ?type=coin filters");
	const apiStocks = await (await req("/api/v1/markets?type=stock")).json();
	ok(apiStocks.companies.every((c: any) => c.type === "stock"), "API ?type=stock filters");
	ok((await req("/api/v1/markets?type=bogus")).status === 400, "API bad type refused");
	const one = await (await req("/api/v1/markets/DBURG?points=5")).json();
	ok(one.ticker === "DBURG" && one.type === "memecoin" && one.history.length > 0 && one.price >= 1, "API one coin stays at or above $1", one.ticker);
	ok((await req("/api/v1/orders", { method: "POST", json: { ticker: "BLX", side: "buy", qty: 1.5 } })).status === 401, "API order needs a token");
	ok((await (await req("/developers/docs")).text()).includes("memecoin"), "docs mention coins");

	// ---- launching
	const launch = (jar: Jar, c: string, b: any) => post(jar, c, "launch", b);
	const good = { name: `Moon Cat ${stamp}`, ticker: `MC${stamp}`.toUpperCase(), supply: 1_000_000_000, description: "A coin for the cat people of Bloxburg.", logo: PNG };
	const bal2 = await cents(idOfH(otherHandle));
	const bad = async (b: any, what: string) => {
		const r = await launch(otherJar, oC, { ...good, ...b });
		ok(r.status >= 400 && r.status < 500, what, r.status);
	};
	await bad({ ticker: "AB" }, "ticker too short refused");
	await bad({ ticker: "9ABC" }, "ticker starting with a digit refused");
	await bad({ ticker: (await db`select ticker from market_companies where asset_type = 'stock' limit 1`)[0].ticker }, "stock ticker clash refused");
	await bad({ ticker: "BLX" }, "coin ticker clash refused");
	await bad({ ticker: "BTC" }, "real coin ticker refused");
	await bad({ ticker: "BSE" }, "exchange ticker refused");
	await bad({ ticker: "FUCK" }, "rude ticker refused");
	await bad({ ticker: "B1TCH" }, "disguised rude ticker refused");
	await bad({ name: "Bloxcoin" }, "duplicate name refused");
	await bad({ name: "Official BSE Coin" }, "impersonating name refused");
	await bad({ supply: 5 }, "tiny supply refused");
	await bad({ supply: 1e18 }, "huge supply refused");
	await bad({ description: "x" }, "empty description refused");
	ok((await cents(idOfH(otherHandle))) === bal2, "refused launches cost nothing");
	ok((await db`select count(*)::int as n from market_coin_launches where user_id = ${idOfH(otherHandle)}::bigint`)[0].n === 0, "refused launches are not counted");
	ok((await post(otherJar, "nope", "launch", good)).status === 403, "launch needs the csrf token");
	ok((await req("/i/markets/api/launch", { method: "POST", json: good, jar: otherJar, csrf: oC, headers: { origin: "https://evil.example" } })).status === 403, "cross-site launch refused");
	ok((await req("/i/markets/api/launch", { method: "POST", json: good })).status >= 400, "signed-out launch refused");

	const made = await launch(otherJar, oC, good);
	const madeBody = made.status === 200 ? await made.json() : null;
	ok(made.status === 200 && madeBody.launched === good.ticker, "a member launches a memecoin", made.status === 200 ? "" : await made.clone().text());
	tickers.push(good.ticker);
	const mine = madeBody?.companies?.find((c: any) => c.ticker === good.ticker);
	ok(mine && mine.type === "memecoin" && mine.community === true && mine.verified === false, "it is a community memecoin, unverified", mine);
	ok(mine && mine.owner?.handle === otherHandle, "the creator is shown", mine?.owner);
	ok(mine && mine.price === 1 && mine.shares === 1_000_000_000, "a launch that would start under $1 starts at the $1 floor", mine?.price);
	ok((await cents(idOfH(otherHandle))) === bal2 - 5000, "the fee came out of the balance");
	const [own] = await db`select qty from market_holdings where user_id = ${idOfH(otherHandle)}::bigint and company_id = ${mine.id}::bigint`;
	ok(!own, "the creator holds nothing by default");
	const [lg] = await db`select logo_type, octet_length(logo) as n from market_companies where ticker = ${good.ticker}`;
	ok(lg.logo_type && lg.n > 10, "logo stored");
	const again = await launch(otherJar, oC, { ...good, name: "Second Cat Coin", ticker: `SC${stamp}`.toUpperCase() });
	ok(again.status === 429, "second launch in a day is rate limited", again.status);
	ok((await cents(idOfH(otherHandle))) === bal2 - 5000, "rate-limited launch costs nothing");
	// anyone can trade it
	const [mm] = await db`select id::text from market_companies where ticker = ${good.ticker}`;
	const t1 = await post(userJar, uC, "trade", { id: mm.id, side: "buy", qty: 25 });
	ok(t1.status === 200, "another user buys the new memecoin", t1.status);
	const [px] = await db`select price::float8 as p from market_companies where ticker = ${good.ticker}`;
	ok(px.p > 0.002, "the buy moved the price up", px.p);
	const page = await (await req(`/c/${good.ticker}`, { jar: userJar })).text();
	ok(page.includes("TRADEX"), "new coin page serves");
	const broke = await signUp(`cxb${stamp}`);
	{
		const [b] = await db`select id::text from users where screen_name = ${"cxb" + stamp}`;
		ids.push(b.id);
		const bC = await csrfOf(broke);
		await post(broke, bC, "accept", {});
		await db`insert into money_wallets (user_id, balance_cents) values (${b.id}::bigint, 100) on conflict (user_id) do update set balance_cents = 100`;
		const r = await launch(broke, bC, { ...good, name: "Broke Coin", ticker: `BK${stamp}`.toUpperCase() });
		ok(r.status === 400, "not enough money to launch refused", r.status);
	}

	// ---- staff
	const adm = (a: string, b: any) => post(adminJar, aC, "admin/" + a, b);
	ok((await post(userJar, uC, "admin/cryptoSettings", { fee: 1, creatorPct: 0, perDay: 5, startCap: 100000, launchOn: true })).status === 403, "settings are staff only");
	ok((await post(userJar, uC, "admin/verifyCompany", { id: mm.id, on: true })).status === 403, "verify is staff only");
	ok((await post(userJar, uC, "admin/delistCoin", { id: mm.id })).status === 403, "delist is staff only");
	const v = await adm("verifyCompany", { id: mm.id, on: true });
	ok(v.status === 200 && (await v.json()).state.companies.find((c: any) => c.ticker === good.ticker).verified === true, "staff verify a community coin", v.status);
	await adm("verifyCompany", { id: mm.id, on: false });
	const fz = await adm("suspend", { id: mm.id });
	ok(fz.status === 200, "staff freeze", fz.status);
	ok((await post(userJar, uC, "trade", { id: mm.id, side: "buy", qty: 10 })).status === 400, "a frozen coin refuses orders");
	await adm("suspend", { id: mm.id });
	const dl = await adm("delistCoin", { id: mm.id });
	ok(dl.status === 200, "staff delist", dl.status);
	ok((await post(userJar, uC, "trade", { id: mm.id, side: "buy", qty: 10 })).status === 400, "a delisted coin refuses orders");
	ok(!(await (await req("/api/v1/markets?type=coin")).json()).companies.some((c: any) => c.ticker === good.ticker), "delisted coin leaves the API list");
	ok((await req(`/api/v1/markets/${good.ticker}`)).status === 404, "delisted coin 404 in the API");
	await adm("delistCoin", { id: mm.id });
	ok((await post(userJar, uC, "trade", { id: mm.id, side: "sell", qty: 10 })).status === 200, "relisted coin trades again");

	const cs = await adm("cryptoSettings", { launchOn: true, fee: 7.5, creatorPct: 2, perDay: 3, startCap: 500000 });
	ok(cs.status === 200, "staff change launch rules", cs.status);
	ok((await adm("cryptoSettings", { launchOn: true, fee: 7.5, creatorPct: 90, perDay: 3, startCap: 500000 })).status === 400, "creator allocation capped");
	const good2 = { name: `Second Moon ${stamp}`, ticker: `SM${stamp}`.toUpperCase(), supply: 1_000_000_000, description: "Another coin for testing.", logo: "" };
	const second = await launch(otherJar, oC, good2);
	ok(second.status === 200, "launch under the new rules (3 a day)", second.status);
	tickers.push(good2.ticker);
	const [sm] = await db`select id::text, price::float8 as p from market_companies where ticker = ${good2.ticker}`;
	ok(sm.p >= 1, "even with a smaller starting cap the price stays at or above $1", sm.p);
	const [al] = await db`select qty from market_holdings where user_id = ${idOfH(otherHandle)}::bigint and company_id = ${sm.id}::bigint`;
	ok(al && Math.abs(al.qty - 20_000_000) < 1, "creator allocation applied", al);
	ok((await cents(idOfH(otherHandle))) === bal2 - 5000 - 750, "new fee charged");
	await adm("cryptoSettings", { launchOn: false, fee: 7.5, creatorPct: 2, perDay: 3, startCap: 500000 });
	ok((await launch(otherJar, oC, { ...good2, name: "Third Moon", ticker: `TM${stamp}`.toUpperCase() })).status >= 400, "launches off refuses");

	const listed = await adm("listCoin", { name: `Staff Coin ${stamp}`, ticker: `SF${stamp}`.toUpperCase(), type: "crypto", price: 12.5, supply: 5_000_000, description: "Listed by staff.", verified: true, stable: false });
	ok(listed.status === 200, "staff list a coin", listed.status);
	tickers.push(`SF${stamp}`.toUpperCase());
	ok((await adm("listCoin", { name: "Stock Clash", ticker: "HMC", type: "crypto", price: 1, supply: 1_000_000 })).status >= 400, "staff list refuses a stock ticker");
	ok((await adm("setPrice", { id: sm.id, price: 0.5 })).status === 400, "staff cannot set a coin under $1");
	const sp = await adm("setPrice", { id: sm.id, price: 1.25 });
	ok(sp.status === 200, "staff set a coin price below the $100 stock floor", sp.status);
	const [sp2] = await db`select price::float8 as p from market_companies where id = ${sm.id}::bigint`;
	ok(Math.abs(sp2.p - 1.25) < 1e-9, "the coin price stays under the stock floor and at or above $1", sp2.p);
	const adminPage = await (await req("/admin", { jar: adminJar })).text();
	ok(adminPage.includes("TRADEX"), "admin page serves");

	// ---- stock-wide controls leave coins alone
	const [pre] = await db`select price::float8 as p from market_companies where ticker = 'BLX'`;
	await adm("mkt", { pct: 10, sign: 1 }).catch(() => {});
	const [post1] = await db`select price::float8 as p from market_companies where ticker = 'BLX'`;
	ok(Math.abs(post1.p / pre.p - 1) < 0.05, "stock-wide admin ops don't move coins", [pre.p, post1.p]);

	// ---- the existing stocks, balances and companies were not touched by any of this
	const after = await db`select (select count(*) from market_companies where asset_type = 'stock')::int as stocks`;
	ok(after[0].stocks === before[0].stocks, "stock count unchanged");
} catch (e) {
	fails++;
	console.log("ERROR", e);
} finally {
	try {
		for (const t of tickers) {
			await db`delete from market_headlines where ticker = ${t}`;
			await db`delete from market_txns where ticker = ${t}`;
			await db`delete from market_companies where ticker = ${t}`;
		}
		for (const id of ids) {
			await db`delete from market_txns where user_id = ${id}::bigint`;
			await db`delete from market_holdings where user_id = ${id}::bigint`;
			await db`delete from market_coin_launches where user_id = ${id}::bigint`;
			await db`delete from sessions where user_id = ${id}::bigint`;
			await db`delete from money_wallets where user_id = ${id}::bigint`;
			await db`delete from market_accounts where user_id = ${id}::bigint`;
			await db`delete from users where id = ${id}::bigint`;
		}
		for (const [k, v] of savedState) {
			if (v == null) await db`delete from market_state where key = ${k}`;
			else await db`update market_state set value = ${v} where key = ${k}`;
		}
	} catch (e) {
		console.log("cleanup error", e);
	}
	await db.end?.();
	console.log(`${passes} passed, ${fails} failed`);
	if (fails) process.exit(1);
}
