// Hard floor and ceiling for every BSE price: trades, the tick, news shocks,
// fair value, admin edits and new listings all clamp through clampPrice().
export const PRICE_FLOOR = 100;
export const MAX_PRICE = 1e12;
// a buy or sell: Δln(price) = IMPACT_K × (qty / shares) × (1 + MOMENTUM_PER × other
// distinct investors on this side in the last 15 minutes), capped at 5× per order.
// The order fills at the midpoint of the pre- and post-trade price, so a round trip
// of the same size prints no profit — unless a sell is stopped by the floor, in
// which case the fill is the midpoint of the pre-trade price and the floor.
export const IMPACT_K = 2000, MOMENTUM_PER = 0.55, IMPACT_CAP = Math.log(5);

export function clampPrice(p: number): number {
	if (!Number.isFinite(p) || p <= PRICE_FLOOR) return PRICE_FLOOR;
	if (p >= MAX_PRICE) return MAX_PRICE;
	return Number(p.toFixed(6));
}

// Compute the move first, then clamp, so a sale at or near the floor still
// fills and just cannot take the price under $100.
export function impactOf(side: "buy" | "sell", qty: number, shares: number, price: number, recentSameSide: number): { post: number; fill: number } {
	const momentum = 1 + MOMENTUM_PER * Math.max(0, recentSameSide);
	const logMove = Math.min(IMPACT_K * (qty / Math.max(shares, 1)) * momentum, IMPACT_CAP);
	const post = clampPrice(price * Math.exp((side === "buy" ? 1 : -1) * logMove));
	return { post, fill: clampPrice((price + post) / 2) };
}

// ---------- crypto ----------
// Coins share the stock impact model (Δln(price) = K × qty / supply × momentum,
// capped at 5× an order, filled at the midpoint) with fractional quantities and
// their own $1 floor, so a coin is never lifted to the $100 a share floor
// and never trades under a dollar. Regular coins move moderately; memecoins
// take much more impact, a much wider random walk and, now and then, a pump
// or a dump (see PUMP_ODDS in markets.ts).
export const COIN_FLOOR = 1;
export const COIN_QTY_DP = 4;
export const COIN_QTY_MIN = 0.0001;
export type AssetType = "stock" | "crypto" | "memecoin";
export type AssetProfile = { floor: number; dp: number; impactK: number; step: number; pull: number; drift: number; qtyDp: number };
// a stable-ish coin (one with a peg) barely moves and is pulled back to its peg
export const ASSET_PROFILES: Record<AssetType, AssetProfile> = {
	stock: { floor: PRICE_FLOOR, dp: 6, impactK: IMPACT_K, step: 0.0004, pull: 0.02, drift: 0.00015, qtyDp: 0 },
	crypto: { floor: COIN_FLOOR, dp: 6, impactK: 3000, step: 0.0012, pull: 0.015, drift: 0.0004, qtyDp: COIN_QTY_DP },
	memecoin: { floor: COIN_FLOOR, dp: 6, impactK: 9000, step: 0.004, pull: 0.008, drift: 0.0012, qtyDp: COIN_QTY_DP },
};
export const PEG_PROFILE: AssetProfile = { floor: COIN_FLOOR, dp: 6, impactK: 300, step: 0.0001, pull: 0.1, drift: 0, qtyDp: COIN_QTY_DP };
export const isAssetType = (t: unknown): t is AssetType => t === "stock" || t === "crypto" || t === "memecoin";
export const profileOf = (type: unknown, peg?: number | null): AssetProfile => (peg ? PEG_PROFILE : ASSET_PROFILES[isAssetType(type) ? type : "stock"]);

export function clampFor(p: number, prof: AssetProfile): number {
	if (!Number.isFinite(p) || p <= prof.floor) return prof.floor;
	if (p >= MAX_PRICE) return MAX_PRICE;
	return Number(p.toFixed(prof.dp));
}
export function impactFor(side: "buy" | "sell", qty: number, supply: number, price: number, recentSameSide: number, prof: AssetProfile): { post: number; fill: number } {
	const momentum = 1 + MOMENTUM_PER * Math.max(0, recentSameSide);
	const logMove = Math.min(prof.impactK * (qty / Math.max(supply, 1)) * momentum, IMPACT_CAP);
	const post = clampFor(price * Math.exp((side === "buy" ? 1 : -1) * logMove), prof);
	return { post, fill: clampFor((price + post) / 2, prof) };
}
// coin quantities are whole multiples of 0.0001
export const coinQty = (q: number) => Math.round(q * 10 ** COIN_QTY_DP) / 10 ** COIN_QTY_DP;
// a price for people: more decimals the smaller it is
export function fmtCoinPrice(n: number): string {
	if (!Number.isFinite(n)) return "$0";
	// with a $1 floor, coin prices display like money: two decimal places
	if (n >= 1) return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	if (n >= 0.01) return "$" + n.toFixed(4);
	if (n >= 0.0001) return "$" + n.toFixed(6);
	return "$" + n.toFixed(8);
}
