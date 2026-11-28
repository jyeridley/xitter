import { expect, test } from "bun:test";
import { COIN_TICKER, CRYPTO_DEFAULTS, SETTING_KEYS, crudeIn, nameKey, nameProblem, pumpMove, settingsFrom, startPrice, tickerProblem } from "../src/markets-crypto";

test("settings fall back to the defaults and stay inside their limits", () => {
	expect(settingsFrom({})).toEqual({ launchOn: true, feeCents: 5000, creatorPct: 0, perDay: 1, startCap: CRYPTO_DEFAULTS.start_cap });
	const s = settingsFrom({ [SETTING_KEYS.creatorPct]: 99, [SETTING_KEYS.launchOn]: 0, [SETTING_KEYS.feeCents]: -4, [SETTING_KEYS.perDay]: 2.9 });
	expect(s.creatorPct).toBe(20);
	expect(s.launchOn).toBe(false);
	expect(s.feeCents).toBe(0);
	expect(s.perDay).toBe(2);
});
test("start price is the cap over the supply, or $1 if that would go under the floor", () => {
	expect(startPrice(2_000_000, 1_000_000)).toBe(2);
	expect(startPrice(2_000_000, 1_000_000_000)).toBe(1);
	expect(startPrice(2_000_000, 1_000_000_000_000)).toBe(1);
});
test("tickers: shape, reserved real coins, look-alike crude words, impersonation", () => {
	expect(tickerProblem("MOON")).toBeNull();
	expect(tickerProblem("moon9")).toBeNull();
	expect(tickerProblem("AB")).not.toBeNull();
	expect(tickerProblem("9ABC")).not.toBeNull();
	expect(tickerProblem("TOOLONGTICKER")).not.toBeNull();
	for (const t of ["BTC", "DOGE", "USDT", "BSE", "ADMIN", "BLX"]) expect(tickerProblem(t)).not.toBeNull();
	expect(tickerProblem("SH1T")).not.toBeNull();
	expect(tickerProblem("F4G")).not.toBeNull();
	expect(tickerProblem("OFFICIALX")).not.toBeNull();
	expect(tickerProblem("CLASS")).toBeNull();
	expect(COIN_TICKER.test("PZZA")).toBe(true);
});
test("names: crude, impersonating and odd ones are refused", () => {
	expect(nameProblem("Moon Rocket")).toBeNull();
	expect(nameProblem("Cat's Pyjamas")).toBeNull();
	expect(nameProblem("x")).not.toBeNull();
	expect(nameProblem("<script>")).not.toBeNull();
	expect(nameProblem("Official BSE Coin")).not.toBeNull();
	expect(nameProblem("Bloxburg Stock Exchange Token")).not.toBeNull();
	expect(nameProblem("Sh1t Coin")).not.toBeNull();
	expect(nameKey("Blox Coin!")).toBe("bloxcoin");
	expect(crudeIn("Assassin")).toBe(false);
});
test("pumps and dumps are sized by coin kind", () => {
	for (let i = 0; i < 200; i++) {
		const m = pumpMove("memecoin");
		expect(m.pct).toBeGreaterThanOrEqual(10);
		expect(m.pct).toBeLessThanOrEqual(70);
		const c = pumpMove("crypto");
		expect(c.pct).toBeLessThanOrEqual(18);
	}
});
