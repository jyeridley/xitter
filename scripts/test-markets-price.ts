import { expect, test } from "bun:test";
import { PRICE_FLOOR, MAX_PRICE, clampPrice, impactOf } from "../src/markets-price";

test("PRICE_FLOOR is $100", () => {
	expect(PRICE_FLOOR).toBe(100);
});

test("clampPrice floors at $100 and caps at MAX_PRICE", () => {
	expect(clampPrice(100)).toBe(100);
	expect(clampPrice(99.99)).toBe(100);
	expect(clampPrice(0)).toBe(100);
	expect(clampPrice(-50)).toBe(100);
	expect(clampPrice(Number.NEGATIVE_INFINITY)).toBe(100);
	expect(clampPrice(NaN)).toBe(100);
	expect(clampPrice(MAX_PRICE)).toBe(MAX_PRICE);
	expect(clampPrice(MAX_PRICE + 1)).toBe(MAX_PRICE);
	expect(clampPrice(150.1234567)).toBe(150.123457);
});

test("a buy from the floor still lifts the price", () => {
	const { post, fill } = impactOf("buy", 10, 1_000_000, PRICE_FLOOR, 0);
	expect(post).toBeGreaterThan(PRICE_FLOOR);
	expect(fill).toBeGreaterThan(PRICE_FLOOR);
	expect(fill).toBeCloseTo((PRICE_FLOOR + post) / 2, 6);
});

test("a sell at the floor stays at $100 and still fills", () => {
	const { post, fill } = impactOf("sell", 10, 1_000_000, PRICE_FLOOR, 0);
	expect(post).toBe(PRICE_FLOOR);
	expect(fill).toBe(PRICE_FLOOR);
});

test("a sell that would break the floor is clamped after the move", () => {
	// 400 shares of a 1,000,000 book is a large down move (more than 50%)
	const pre = 110;
	const { post, fill } = impactOf("sell", 400, 1_000_000, pre, 0);
	expect(post).toBe(PRICE_FLOOR);
	expect(fill).toBe(clampPrice((pre + PRICE_FLOOR) / 2));
	expect(fill).toBeGreaterThanOrEqual(PRICE_FLOOR);
	expect(fill).toBeLessThan(pre);
});

test("a lone round trip above the floor prints no profit", () => {
	const pre = 200;
	const buy = impactOf("buy", 10, 1_000_000, pre, 0);
	const sell = impactOf("sell", 10, 1_000_000, buy.post, 0);
	expect(sell.fill).toBeCloseTo(buy.fill, 6);
	expect(sell.post).toBeCloseTo(pre, 5);
});

test("new listings and admin edits below the floor clamp to $100", () => {
	expect(clampPrice(0.1)).toBe(PRICE_FLOOR);
	expect(clampPrice(1)).toBe(PRICE_FLOOR);
	expect(clampPrice(99)).toBe(PRICE_FLOOR);
	expect(clampPrice(100)).toBe(PRICE_FLOOR);
	expect(clampPrice(100.5)).toBe(100.5);
});

import { COIN_FLOOR, ASSET_PROFILES, PEG_PROFILE, clampFor, impactFor, coinQty, fmtCoinPrice, profileOf } from "../src/markets-price";

test("coins have a $1 floor, not the $100 stock floor", () => {
	expect(COIN_FLOOR).toBe(1);
	expect(clampFor(0.5, ASSET_PROFILES.crypto)).toBe(COIN_FLOOR);
	expect(clampFor(0, ASSET_PROFILES.memecoin)).toBe(COIN_FLOOR);
	expect(clampFor(1.23456789, ASSET_PROFILES.memecoin)).toBe(1.234568);
	expect(clampFor(50, ASSET_PROFILES.stock)).toBe(100);
	expect(clampFor(2.5, ASSET_PROFILES.crypto)).toBe(2.5);
});
test("memecoins take far more impact than regular coins, and stable ones almost none", () => {
	const args = ["buy", 10_000, 1_000_000_000, 1, 0] as const;
	const reg = impactFor(...args, ASSET_PROFILES.crypto).post / 1;
	const meme = impactFor(...args, ASSET_PROFILES.memecoin).post / 1;
	const stable = impactFor(...args, PEG_PROFILE).post / 1;
	expect(meme).toBeGreaterThan(reg);
	expect(reg).toBeGreaterThan(stable);
	expect(stable).toBeLessThan(1.01);
});
test("a coin sell at the coin floor still fills and stays at the floor", () => {
	const { post, fill } = impactFor("sell", 10, 1_000_000, COIN_FLOOR, 0, ASSET_PROFILES.memecoin);
	expect(post).toBe(COIN_FLOOR);
	expect(fill).toBe(COIN_FLOOR);
});
test("a coin round trip prints no profit", () => {
	const buy = impactFor("buy", 2500.5, 5_000_000, 1.5, 0, ASSET_PROFILES.memecoin);
	const sell = impactFor("sell", 2500.5, 5_000_000, buy.post, 0, ASSET_PROFILES.memecoin);
	expect(sell.fill).toBeCloseTo(buy.fill, 6);
});
test("coin quantities are multiples of 0.0001 and prices at the floor display with two decimals", () => {
	expect(coinQty(1.23456)).toBe(1.2346);
	expect(coinQty(0.00004)).toBe(0);
	expect(fmtCoinPrice(1)).toBe("$1.00");
	expect(fmtCoinPrice(2.5)).toBe("$2.50");
	expect(fmtCoinPrice(100)).toBe("$100.00");
	expect(profileOf("memecoin", null)).toBe(ASSET_PROFILES.memecoin);
	expect(profileOf("crypto", 100)).toBe(PEG_PROFILE);
	expect(profileOf("nonsense")).toBe(ASSET_PROFILES.stock);
});
