// Read-only B40 market data on the BSE: a proxied, field-allowlisted view of
// an external Firebase feed. This module only GETs companies and IPOs. It
// never writes, and it never fetches users, accounts, ledger, logins, orders
// or bets. Person-identifying fields are stripped before anything is served.
import type { Viewer } from "./auth";
import { sql } from "./db";
import { indexSnapshot } from "./b40-market";

export const B40_SETTING = "b40_on";
export const B40_ROOT = "https://ananda-57fbb-default-rtdb.firebaseio.com/v3";
const CACHE_MS = 3000;
const FETCH_MS = 8000;
const PATHS = ["companies", "ipos"] as const;

const COMPANY_KEYS = ["ticker", "name", "sector", "price", "ref", "ipo", "shares", "hist", "t0", "vf", "b40"] as const;
const IPO_KEYS = ["ticker", "name", "sector", "price", "openPx", "offered", "shares", "sold", "demand", "status", "listed", "closes", "t"] as const;

type Feed = { companies: Record<string, CompanyIn>; ipos: IpoOut[] };
type CompanyIn = {
	ticker?: string; name?: string; sector?: string; price?: number; ref?: number; ipo?: number;
	shares?: number; hist?: [number, number][]; t0?: number; vf?: number; b40?: boolean;
};
type IpoOut = {
	ticker: string; name: string; sector: string; price: number | null; openPx: number | null;
	offered: number | null; shares: number | null; sold: number | null; demand: number | null;
	status: string; listed: number | null; closes: number | null;
};
type Cache = { at: number; ok: boolean; feed: Feed | null; error: string };

let cache: Cache | null = null;
let inflight: Promise<Cache> | null = null;

export async function b40Enabled(): Promise<boolean> {
	const [r] = await sql`select value from market_state where key = ${B40_SETTING}`;
	return Number(r?.value) >= 0.5;
}

export async function setB40Enabled(on: boolean): Promise<void> {
	await sql`insert into market_state (key, value) values (${B40_SETTING}, ${on ? 1 : 0})
		on conflict (key) do update set value = excluded.value`;
}

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number | undefined => {
	const n = Number(v);
	return Number.isFinite(n) ? n : undefined;
};
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function cleanHist(raw: unknown): [number, number][] {
	const list = Array.isArray(raw) ? raw : isRec(raw) ? Object.values(raw) : [];
	const points: [number, number][] = [];
	for (const p of list) {
		if (!Array.isArray(p) || p.length < 2) continue;
		const t = Number(p[0]), price = Number(p[1]);
		if (Number.isFinite(t) && Number.isFinite(price)) points.push([t, price]);
	}
	points.sort((a, b) => a[0] - b[0]);
	return points;
}

export function sanitizeCompanies(raw: unknown): Record<string, CompanyIn> {
	const out: Record<string, CompanyIn> = {};
	if (!isRec(raw)) return out;
	for (const [id, row] of Object.entries(raw)) {
		if (!isRec(row)) continue;
		const ticker = text(row.ticker, 16) || text(id, 16);
		if (!ticker) continue;
		const c: CompanyIn = { ticker };
		const name = text(row.name, 80);
		const sector = text(row.sector, 40);
		if (name) c.name = name;
		if (sector) c.sector = sector;
		const price = num(row.price), ref = num(row.ref), ipo = num(row.ipo), shares = num(row.shares), t0 = num(row.t0), vf = num(row.vf);
		if (price != null) c.price = price;
		if (ref != null) c.ref = ref;
		if (ipo != null) c.ipo = ipo;
		if (shares != null) c.shares = shares;
		if (t0 != null) c.t0 = t0;
		if (vf != null) c.vf = vf;
		if (row.b40 === false) c.b40 = false;
		if (row.b40 === true) c.b40 = true;
		const hist = cleanHist(row.hist);
		if (hist.length) c.hist = hist;
		// only the allowlisted keys above are copied; owner, approvedBy, email, uid, etc. are dropped
		out[ticker] = c;
		void COMPANY_KEYS;
	}
	return out;
}

export function sanitizeIpos(raw: unknown): IpoOut[] {
	if (!isRec(raw)) return [];
	const rows: IpoOut[] = [];
	for (const [id, row] of Object.entries(raw)) {
		if (!isRec(row)) continue;
		const ticker = text(row.ticker, 16) || text(id, 16);
		if (!ticker) continue;
		rows.push({
			ticker,
			name: text(row.name, 80) || ticker,
			sector: text(row.sector, 40),
			price: num(row.price) ?? null,
			openPx: num(row.openPx) ?? null,
			offered: num(row.offered) ?? null,
			shares: num(row.shares) ?? null,
			sold: num(row.sold) ?? null,
			demand: num(row.demand) ?? null,
			status: text(row.status, 24) || "unknown",
			listed: num(row.listed) ?? null,
			closes: num(row.closes) ?? null,
		});
		void IPO_KEYS;
	}
	const rank = (s: string) => (s === "open" || s === "live" ? 0 : s === "listed" ? 1 : 2);
	rows.sort((a, b) => rank(a.status) - rank(b.status) || a.ticker.localeCompare(b.ticker));
	return rows;
}

// GET only the two allowlisted collections. Never PUT/PATCH/DELETE, never other paths.
async function getJson(path: (typeof PATHS)[number]): Promise<unknown> {
	const url = `${B40_ROOT}/${path}.json`;
	const res = await fetch(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(FETCH_MS), headers: { accept: "application/json" } });
	if (!res.ok) throw new Error(`feed ${path} ${res.status}`);
	return await res.json();
}

async function loadFeed(): Promise<Cache> {
	const now = Date.now();
	if (cache && now - cache.at < CACHE_MS) return cache;
	if (inflight) return inflight;
	inflight = (async () => {
		try {
			const [companiesRaw, iposRaw] = await Promise.all([getJson("companies"), getJson("ipos")]);
			const feed: Feed = { companies: sanitizeCompanies(companiesRaw), ipos: sanitizeIpos(iposRaw) };
			cache = { at: Date.now(), ok: true, feed, error: "" };
		} catch (e) {
			// short negative cache so a downed feed is not hammered; the page shows unavailable
			cache = { at: Date.now(), ok: false, feed: null, error: e instanceof Error ? e.message : "unavailable" };
		} finally {
			inflight = null;
		}
		return cache!;
	})();
	return inflight;
}

export function publicPayload(feed: Feed, nowMs = Date.now()) {
	const snap = indexSnapshot(feed.companies, nowMs);
	return {
		ok: true as const,
		asOf: nowMs,
		index: {
			level: snap.level,
			openLevel: snap.openLevel,
			dayPct: Number.isFinite(snap.dayPct) ? snap.dayPct : null,
			count: snap.count,
			liveCap: snap.liveCap,
		},
		companies: snap.rows.map((r) => ({
			ticker: r.ticker,
			name: r.name,
			sector: r.sector,
			price: r.live,
			open: r.open,
			change: Number.isFinite(r.dayPct) ? r.dayPct : null,
			cap: r.cap,
			shares: r.shares,
		})),
		ipos: feed.ipos,
	};
}

const CSS = `
html[data-page=b40] .wrap{display:block;place-items:unset;padding:28px 16px 72px;min-height:0;background:#fff}
html[data-page=b40] .card{width:min(1100px,100%);margin:0 auto;border:0;padding:0;background:transparent;box-shadow:none}
.b40 .kicker{font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);margin:0 0 8px}
.b40 h1{font-size:clamp(1.8rem,4vw,2.4rem);line-height:1.15;letter-spacing:-.03em;margin:0 0 10px}
.b40 .lede{font-size:1.05rem;line-height:1.5;margin:0 0 18px;color:var(--txt)}
.b40 .warn{display:flex;gap:10px;align-items:flex-start;padding:14px 16px;margin:0 0 22px;background:#fff8e8;border-top:4px solid #c47d00;font-size:13.5px;line-height:1.45}
.b40 .warn b{display:block;font-size:14px;margin-bottom:2px}
.b40 .hero{display:flex;flex-wrap:wrap;gap:28px 48px;align-items:flex-end;margin:0 0 28px;padding-bottom:22px;border-bottom:1px solid var(--line)}
.b40 .lvl{font-size:clamp(2.4rem,6vw,3.4rem);font-weight:800;letter-spacing:-.04em;line-height:1;font-variant-numeric:tabular-nums}
.b40 .chg{font-size:1.15rem;font-weight:700;margin-top:8px;font-variant-numeric:tabular-nums}
.b40 .chg.up{color:var(--up,#0a7a32)}.b40 .chg.dn{color:var(--dn,#c42b2b)}.b40 .chg.flat{color:var(--mut)}
.b40 .meta{color:var(--mut);font-size:14px;margin-top:8px}
.b40 .meta .live{display:inline-flex;align-items:center;gap:6px;font-weight:700;color:#0a7a32}
.b40 .meta .live i{width:8px;height:8px;border-radius:50%;background:#0a7a32}
.b40 .meta .bad{color:var(--dn,#c42b2b);font-weight:700}
.b40 h2{font-size:1.2rem;margin:0 0 12px;letter-spacing:-.02em}
.b40 .tbl{width:100%;border-collapse:collapse;font-size:14.5px}
.b40 .tbl th,.b40 .tbl td{padding:10px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle}
.b40 .tbl th{font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:var(--mut);font-weight:700}
.b40 .tbl .r{text-align:right;font-variant-numeric:tabular-nums}
.b40 .tbl .tk{font-weight:800;letter-spacing:.02em}
.b40 .section{margin:0 0 36px}
.b40 .empty{padding:28px;text-align:center;color:var(--mut);border:1px solid var(--line)}
.b40 .empty h2{margin:0 0 8px}
.b40 .foot{color:var(--mut);font-size:13px;margin-top:8px}
@media(max-width:700px){.b40 .tbl .m{display:none}}
`;

function esc(t: string) {
	return t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const PAGE_JS = `
(function(){
  var root=document.getElementById('b40');
  if(!root)return;
  var poll=null;
  function esc(t){return String(t??'').replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  function px(n){n=Number(n);return Number.isFinite(n)?n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'}
  function cap(n){n=Number(n);if(!Number.isFinite(n)||n<=0)return '—';if(n>=1e9)return (n/1e9).toFixed(2)+'B';if(n>=1e6)return (n/1e6).toFixed(2)+'M';if(n>=1e3)return (n/1e3).toFixed(1)+'K';return n.toLocaleString('en-US',{maximumFractionDigits:0})}
  function pct(n){n=Number(n);if(!Number.isFinite(n))return '—';return (n>0?'+':'')+(n*100).toFixed(2)+'%'}
  function cls(n){n=Number(n);if(!Number.isFinite(n)||n===0)return 'flat';return n>0?'up':'dn'}
  function num(n){n=Number(n);return Number.isFinite(n)?n.toLocaleString('en-US'):'—'}
  function when(ms){var t=Number(ms);if(!Number.isFinite(t)||t<=0)return '—';var p=new Intl.DateTimeFormat('en-GB',{timeZone:'Australia/Brisbane',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',hour12:true}).formatToParts(new Date(t));var g=function(t){var x=p.find(function(x){return x.type===t});return x?x.value:''};return g('day')+' '+g('month')+' '+g('year')+', '+g('hour')+':'+g('minute')+' '+g('dayPeriod').toLowerCase()+' Australia/Brisbane'}
  function box(){return document.getElementById('b40-live')}
  function unavailable(msg){
    var el=box();if(!el)return;
    el.innerHTML='<div class="empty"><h2>B40 is unavailable</h2><p>'+esc(msg||'The external market feed could not be loaded. Try again in a moment.')+'</p></div>';
  }
  function paint(d){
    if(!d||!d.ok){unavailable(d&&d.error);return}
    var el=box();if(!el)return;
    var ix=d.index||{}, ch=ix.dayPct, live=d.asOf?(' · Updated '+when(d.asOf)):'';
    var rows=(d.companies||[]).map(function(c,i){
      return '<tr><td class="r m">'+(i+1)+'</td><td class=tk>'+esc(c.ticker)+'</td><td>'+esc(c.name)+'</td><td class=r>'+px(c.price)+'</td><td class="r '+cls(c.change)+'">'+pct(c.change)+'</td><td class=r>'+cap(c.cap)+'</td></tr>';
    }).join('')||'<tr><td colspan=6 class=lbl>No companies in the index right now.</td></tr>';
    var ipos=(d.ipos||[]).map(function(c){
      return '<tr><td class=tk>'+esc(c.ticker)+'</td><td>'+esc(c.name)+'</td><td>'+esc(c.status)+'</td><td class="r m">'+px(c.price)+'</td><td class="r m">'+num(c.offered)+'</td><td class=r>'+num(c.sold)+'</td></tr>';
    }).join('')||'<tr><td colspan=6 class=lbl>No IPOs in the feed.</td></tr>';
    el.innerHTML=
      '<div class=hero><div><div class=lvl>'+px(ix.level)+'</div><div class="chg '+cls(ch)+'">'+pct(ch)+' today</div><div class=meta><span class=live><i></i>Live</span> · '+esc(String(ix.count||0))+' constituents'+live+'</div></div></div>'
      +'<div class=section><h2>B40 companies</h2><div style="overflow-x:auto"><table class=tbl><thead><tr><th class="r m">#</th><th>Ticker</th><th>Name</th><th class=r>Price</th><th class=r>Change</th><th class=r>Market cap</th></tr></thead><tbody>'+rows+'</tbody></table></div><p class=foot>The B40 is the 40 largest eligible companies by reference market cap. The level is 1,000 × total live cap / total reference cap. Prices are a read-only live quote from the external feed, not BSE listings.</p></div>'
      +'<div class=section><h2>IPOs</h2><div style="overflow-x:auto"><table class=tbl><thead><tr><th>Ticker</th><th>Name</th><th>Status</th><th class="r m">Price</th><th class="r m">Offered</th><th class=r>Sold</th></tr></thead><tbody>'+ipos+'</tbody></table></div></div>';
  }
  function tick(){
    fetch('/b40.json',{credentials:'same-origin',headers:{accept:'application/json'}}).then(function(r){
      if(r.status===404){location.replace('/b40');return null}
      if(!r.ok)throw new Error('The feed returned '+r.status);
      return r.json();
    }).then(function(d){if(d)paint(d)}).catch(function(){unavailable()});
  }
  tick();
  poll=setInterval(tick,4000);
})();
`;

export async function b40Page(deps: {
	page: (title: string, main: string, opts?: Record<string, unknown>) => Promise<Response>;
	viewer: Viewer | undefined;
}): Promise<Response> {
	const main = `<article class="b40" id="b40">
<p class="kicker">External market data</p>
<h1>B40</h1>
<p class="lede">A live, read-only view of the B40 index and its IPOs. These names are not listed or traded on the Bloxburg Stock Exchange.</p>
<div class="warn" role="note"><div><b>B40, external market data, read-only, not traded on BSE</b>This page only reads a public market feed. Nothing here is a BSE company, coin or order, and nothing you do on the BSE can change these prices.</div></div>
<div id="b40-live"><div class="empty"><h2>Loading the B40…</h2><p>Live quotes update every few seconds.</p></div></div>
</article>
<script>${PAGE_JS}</script>`;
	return deps.page("B40 · BSE", main, {
		wide: true,
		viewer: deps.viewer,
		page: "b40",
		description: "Live, read-only B40 index and IPO data. External market data, not traded on the Bloxburg Stock Exchange.",
		extraCss: CSS,
	});
}

export async function b40Json(): Promise<Response> {
	const c = await loadFeed();
	if (!c.ok || !c.feed) {
		return new Response(JSON.stringify({ ok: false, error: "B40 market data is unavailable right now." }), {
			status: 503,
			headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
		});
	}
	return new Response(JSON.stringify(publicPayload(c.feed)), {
		status: 200,
		headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
	});
}

export async function b40Route(
	req: Request,
	path: string,
	viewer: Viewer | undefined,
	deps: { page: (title: string, main: string, opts?: Record<string, unknown>) => Promise<Response> },
): Promise<Response | undefined> {
	const p = path.replace(/\/+$/, "") || "/";
	if (p !== "/b40" && p !== "/b40.json") return;
	if (!(await b40Enabled())) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
	if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405 });
	if (p === "/b40.json") return b40Json();
	return b40Page({ page: deps.page, viewer });
}
