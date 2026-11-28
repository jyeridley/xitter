// Rules for crypto on the BSE that need no database: what a coin ticker or name
// may be, the launch settings and their limits, and the pump and dump odds.
// Anything that touches a table lives in markets.ts next to trade().

import { COIN_FLOOR } from "./markets-price";

// ---------- launch settings (market_state keys, set by staff in /admin) ----------
export const CRYPTO_DEFAULTS = {
	launch_on: 1, // 1: signed-in users can launch a memecoin
	launch_fee_cents: 5000, // $50, taken from the creator's balance and not returned
	creator_pct: 0, // % of the supply the creator starts with
	per_day: 1, // launches per user in 24 hours
	start_cap: 2_000_000, // starting market cap in dollars: the price is this / supply
} as const;
export type CryptoSettings = { launchOn: boolean; feeCents: number; creatorPct: number; perDay: number; startCap: number };
export const SETTING_KEYS = { launchOn: "crypto_launch_on", feeCents: "crypto_launch_fee_cents", creatorPct: "crypto_creator_pct", perDay: "crypto_launch_per_day", startCap: "crypto_start_cap" } as const;
export const LIMITS = { feeCentsMax: 100_000_00, creatorPctMax: 20, perDayMax: 50, startCapMin: 10_000, startCapMax: 1e10 };
export const SUPPLY_MIN = 1_000_000, SUPPLY_MAX = 1_000_000_000_000;

export function settingsFrom(rows: Record<string, number | undefined>): CryptoSettings {
	const n = (k: string, d: number) => (Number.isFinite(rows[k]) ? (rows[k] as number) : d);
	return {
		launchOn: n(SETTING_KEYS.launchOn, CRYPTO_DEFAULTS.launch_on) >= 0.5,
		feeCents: Math.max(0, Math.round(n(SETTING_KEYS.feeCents, CRYPTO_DEFAULTS.launch_fee_cents))),
		creatorPct: Math.min(LIMITS.creatorPctMax, Math.max(0, n(SETTING_KEYS.creatorPct, CRYPTO_DEFAULTS.creator_pct))),
		perDay: Math.max(0, Math.floor(n(SETTING_KEYS.perDay, CRYPTO_DEFAULTS.per_day))),
		startCap: Math.min(LIMITS.startCapMax, Math.max(LIMITS.startCapMin, n(SETTING_KEYS.startCap, CRYPTO_DEFAULTS.start_cap))),
	};
}

// the starting price of a launch: the starting market cap spread over the supply,
// but never under the $1 coin floor
export const startPrice = (cap: number, supply: number) => Math.max(COIN_FLOOR, Number((cap / Math.max(supply, 1)).toPrecision(6)));

// ---------- tickers and names ----------
export const COIN_TICKER = /^[A-Z][A-Z0-9]{2,7}$/;
// real coins, the exchange's own words and staff words: nobody launches these
const RESERVED = new Set(
	`BTC XBT ETH USDT USDC BUSD DAI TUSD USDD PYUSD FDUSD BNB XRP SOL ADA DOGE SHIB PEPE FLOKI BONK WIF TRX TON DOT MATIC POL LTC AVAX LINK XMR XLM BCH ATOM UNI NEAR APT ARB OP SUI HBAR ICP ETC FIL VET ALGO AAVE MKR CRO TRUMP MELANIA
	BSE BLOX BLX BLOXBURG BURG ROBLOX RBX ROBUX ADMIN STAFF MOD MODS OFFICIAL SUPPORT BSEBOT MONEY CASH USD AUD EUR GBP NYSE NASDAQ SEC FED GOV TREASURY MAYOR POLICE DOJ NULL NONE TEST`.split(/\s+/),
);
// words that read as a coin pretending to be the exchange, staff or a verified thing
const IMPERSONATION = ["OFFICIAL", "VERIFIED", "ADMIN", "STAFF", "MODERATOR", "SUPPORT", "BSEOFFICIAL", "BLOXBURGSTOCKEXCHANGE", "ROBLOX", "WELCOMETOBLOXBURG", "NYSE", "NASDAQ"];
// crude words, matched after folding look-alike digits back to letters
const CRUDE = ["FUCK", "SHIT", "CUNT", "DICK", "COCK", "PUSSY", "BITCH", "WHORE", "SLUT", "PORN", "RAPE", "NAZI", "HITLER", "PEDO", "NIGG", "FAG", "RETARD", "TWAT", "WANK", "ANUS", "PENIS", "VAGINA", "BOOB", "TITS", "KKK", "JIHAD", "SUICIDE"];
const CRUDE_EXACT = new Set(["ASS", "SEX", "TIT", "XXX", "POO", "PIS", "FAP", "JEW", "GAY", "DIE", "ISIS", "CUM", "KILL"]);

const fold = (t: string) => t.toUpperCase().replace(/0/g, "O").replace(/1/g, "I").replace(/3/g, "E").replace(/4/g, "A").replace(/5/g, "S").replace(/7/g, "T").replace(/8/g, "B").replace(/@/g, "A").replace(/\$/g, "S");
// letters and digits only, lower case: two names with the same key read as the same name
export const nameKey = (t: string) => String(t).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

export function crudeIn(text: string): boolean {
	const f = fold(text).replace(/[^A-Z]/g, "");
	if (CRUDE_EXACT.has(f)) return true;
	return CRUDE.some((w) => f.includes(w));
}
export function tickerProblem(raw: unknown): string | null {
	const t = String(raw ?? "").trim().toUpperCase();
	if (!COIN_TICKER.test(t)) return "Tickers are 3 to 8 letters or numbers, starting with a letter.";
	if (RESERVED.has(t)) return "That ticker is reserved.";
	if (crudeIn(t)) return "That ticker can't be used.";
	if (IMPERSONATION.some((w) => t.includes(w))) return "That ticker looks like it speaks for the exchange or its staff.";
	return null;
}
export function nameProblem(raw: unknown): string | null {
	const n = String(raw ?? "").replace(/\s+/g, " ").trim();
	const len = [...n].length;
	if (len < 2 || len > 40) return "Coin names are 2 to 40 characters.";
	if (!/^[\p{L}\p{N}][\p{L}\p{N} '’.&!+-]*$/u.test(n)) return "Use letters, numbers and simple punctuation in the name.";
	if (crudeIn(n)) return "That name can't be used.";
	const k = nameKey(n).toUpperCase();
	if (IMPERSONATION.some((w) => k.includes(w))) return "That name looks like it speaks for the exchange or its staff.";
	if (/\b(bse|bloxburg stock exchange)\b/i.test(n)) return "Leave the exchange's name out of your coin's name.";
	return null;
}

// ---------- random pumps and dumps ----------
// per tick (two seconds): a memecoin about every 25 minutes, a regular coin about every 8 hours
export const PUMP_ODDS = { memecoin: 0.0013, crypto: 0.00007 } as const;
export const PUMP_SIZE = { memecoin: [0.12, 0.7], crypto: [0.05, 0.18] } as const;
export function pumpMove(type: "memecoin" | "crypto", rand = Math.random): { up: boolean; pct: number } {
	const [lo, hi] = PUMP_SIZE[type];
	// memecoins pump more often than they dump, but dumps are bigger
	const up = rand() < (type === "memecoin" ? 0.55 : 0.5);
	const size = lo + rand() * (hi - lo);
	return { up, pct: Math.round((up ? size : size * (type === "memecoin" ? 0.85 : 1)) * 100) };
}
export const PUMP_UP = [
	(n: string, t: string, p: number) => `${n} (${t}) pumps ${p}% as the community piles in`,
	(n: string, t: string, p: number) => `${t} rips ${p}% higher on a wave of buying`,
	(n: string, t: string, p: number) => `${n} (${t}) rockets ${p}% on meme momentum`,
];
export const PUMP_DOWN = [
	(n: string, t: string, p: number) => `${n} (${t}) dumps ${p}% as holders rush for the exit`,
	(n: string, t: string, p: number) => `${t} slides ${p}% after a heavy sell-off`,
	(n: string, t: string, p: number) => `${n} (${t}) tumbles ${p}% as the hype fades`,
];
