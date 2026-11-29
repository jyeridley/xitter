import { expect, test } from "bun:test";
import { INDEX_BASE, INDEX_LIMIT, livePrice, referencePrice, indexSnapshot } from "../src/b40-market";
import { sanitizeCompanies, sanitizeIpos, publicPayload } from "../src/markets-b40";

test("live price starts flat at t0 and stays positive", () => {
	const now = 1_700_000_000_000;
	const c = { ticker: "AC", price: 10, t0: now, vf: 1, shares: 100, ref: 10 };
	expect(livePrice(c, now)).toBeCloseTo(10, 10);
	const later = livePrice(c, now + 60_000);
	expect(later).toBeGreaterThan(0);
	expect(later).not.toBe(10);
});

test("reference price prefers ref, then hist, then ipo, then the mark", () => {
	expect(referencePrice({ ref: 5, hist: [[1, 2]], ipo: 3, price: 4 })).toBe(5);
	expect(referencePrice({ hist: [[2, 8], [1, 7]], ipo: 3, price: 4 })).toBe(7);
	expect(referencePrice({ ipo: 3, price: 4 })).toBe(3);
	expect(referencePrice({ price: 4 })).toBe(4);
});

test("B40 keeps the 40 largest by reference cap and levels at 1000 × live/ref cap", () => {
	const companies: Record<string, any> = {};
	for (let i = 0; i < 45; i++) {
		const ticker = "T" + String(i).padStart(2, "0");
		companies[ticker] = { ticker, name: ticker, price: 10, ref: 10, shares: 1000 + i * 10, t0: 1, vf: 0, b40: true };
	}
	companies.OUT = { ticker: "OUT", name: "Out", price: 999, ref: 999, shares: 1e9, t0: 1, vf: 0, b40: false };
	companies.SKIP = { ticker: "SKIP", name: "Skip", price: 0, ref: 0, shares: 0, t0: 1, vf: 0 };
	const snap = indexSnapshot(companies, 2);
	expect(snap.count).toBe(INDEX_LIMIT);
	expect(snap.rows.some((r) => r.ticker === "OUT")).toBe(false);
	expect(snap.rows[0].ticker).toBe("T44"); // largest ref cap
	expect(snap.level).toBeCloseTo(INDEX_BASE, 6); // vf 0 freezes live = mark = ref
});

test("sanitize drops person-identifying fields and unknown collections of people", () => {
	const clean = sanitizeCompanies({
		AC: {
			ticker: "AC", name: "Ānanda Capital", sector: "Financials", price: 0.5, ref: 1, ipo: 57, shares: 350000,
			t0: 1, vf: 2, b40: true, hist: [[1, 2], [2, 3]],
			owner: "secret-uid", approvedBy: "admin-uid", email: "a@b.c", uid: "u1",
			repName: "Someone", subs: { "u:abc": 1 }, about: "keep? no, not allowlisted for output math",
		},
	});
	const ac = clean.AC;
	expect(ac.ticker).toBe("AC");
	expect(ac.name).toBe("Ānanda Capital");
	expect(ac.price).toBe(0.5);
	expect(ac.hist).toEqual([[1, 2], [2, 3]]);
	expect(JSON.stringify(ac)).not.toMatch(/secret-uid|admin-uid|a@b\.c|"uid"|"owner"|"email"|"subs"|"repName"/);
});

test("IPO sanitize drops owner, approvedBy and subscriber maps", () => {
	const rows = sanitizeIpos({
		ABC: {
			ticker: "ABC", name: "American Broadcasting Company", sector: "Media", price: 9.5,
			openPx: 11.3, offered: 50000, shares: 200000, sold: 49999, demand: 51057,
			status: "delisted", listed: 1, closes: 2, t: 3,
			owner: "uid-1", approvedBy: "uid-2", subs: { "u:zz": { qty: 1 } }, repName: "IR person",
		},
	});
	expect(rows).toHaveLength(1);
	expect(rows[0].ticker).toBe("ABC");
	expect(rows[0].sold).toBe(49999);
	expect(JSON.stringify(rows)).not.toMatch(/uid-1|uid-2|"subs"|"owner"|"approvedBy"|"repName"/);
});

test("the public payload only includes the index table and IPO list fields", () => {
	const companies = sanitizeCompanies({
		AA: { ticker: "AA", name: "Alpha", price: 10, ref: 10, shares: 100, t0: 1, vf: 0, owner: "nope" },
		BB: { ticker: "BB", name: "Beta", price: 5, ref: 5, shares: 50, t0: 1, vf: 0 },
	});
	const ipos = sanitizeIpos({ AA: { ticker: "AA", name: "Alpha", status: "listed", price: 10, owner: "nope" } });
	const body = publicPayload({ companies, ipos }, 2);
	expect(body.ok).toBe(true);
	expect(body.companies).toHaveLength(2);
	expect(body.index.count).toBe(2);
	const blob = JSON.stringify(body);
	expect(blob).not.toMatch(/nope|"owner"|"t0"|"vf"|"hist"|"uid"/);
	expect(body.companies[0]).toHaveProperty("ticker");
	expect(body.companies[0]).toHaveProperty("price");
	expect(body.companies[0]).toHaveProperty("change");
	expect(body.companies[0]).toHaveProperty("cap");
});
