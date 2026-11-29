// Pure B40 index math, ported from the read-only reference viewer.
// Live quotes are computed here and never written back to the external feed.

/**
 * Live B40 preview.
 *
 * The book stores a mark on each company (`price`) taken at `t0`. This module
 * recomputes the quote the staff console shows, from the companies tree only.
 * It never writes that quote back.
 *
 * Live price
 *   mood(t) is a shared wave in about [-1, 1].
 *   wave(ticker, t) is a smaller per-name wave, also about [-1, 1].
 *   Both are measured as a change since t0, so a new mark starts flat.
 *   swing = vf * (0.02 * Δmood + 0.005 * Δwave)
 *   swing is clamped to [-90%, +300%] so a bad vf cannot print a negative price.
 *   live = price * (1 + swing)
 *   Missing t0 means "anchored now" (no drift). Missing vf means 1.
 *   vf 0 freezes the name. A negative vf inverts the drift.
 *
 * Reference price, used as the index base for that name
 *   ref, if set and positive
 *   else the earliest hist print
 *   else ipo
 *   else the current mark
 *
 * Day open
 *   last hist print strictly before 00:00 UTC
 *   else the first print of the current UTC day
 *   else the mark
 *
 * B40
 *   Names with b40 === false are left out.
 *   Of the rest, keep the 40 with the largest reference market cap
 *   (reference price × shares). Names without a positive reference or share
 *   count are left out.
 *   level = 1000 × Σ(live × shares) / Σ(reference × shares)
 *   The day change is that level divided by the same index scored at day-open
 *   prices, minus one.
 */

export const MOOD_PRICE = 0.02;
export const NAME_PRICE = 0.005;
export const SWING_FLOOR = -0.9;
export const SWING_CAP = 3;
export const INDEX_BASE = 1000;
export const INDEX_LIMIT = 40;

export function marketMood(nowMs) {
  const s = Number(nowMs) / 1000;
  return (
    0.55 * Math.sin(s / 180) +
    0.3 * Math.sin(s / 470 + 1.1) +
    0.15 * Math.sin(s / 55 + 0.4)
  );
}

export function nameWave(ticker, nowMs) {
  let hash = 2166136261;
  const text = String(ticker ?? "");
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const phase = ((hash >>> 0) / 4294967296) * Math.PI * 2;
  const s = Number(nowMs) / 1000;
  return 0.7 * Math.sin(s / 23 + phase) + 0.3 * Math.sin(s / 71 + phase * 1.3);
}

export function anchorTime(company, nowMs) {
  const t0 = Number(company?.t0);
  return Number.isFinite(t0) && t0 > 0 ? t0 : nowMs;
}

export function volatility(company) {
  const vf = Number(company?.vf);
  return Number.isFinite(vf) ? vf : 1;
}

export function swing(company, nowMs) {
  const t0 = anchorTime(company, nowMs);
  const vf = volatility(company);
  const moodDelta = marketMood(nowMs) - marketMood(t0);
  const nameDelta = nameWave(company?.ticker, nowMs) - nameWave(company?.ticker, t0);
  let value = vf * (MOOD_PRICE * moodDelta + NAME_PRICE * nameDelta);
  if (value < SWING_FLOOR) value = SWING_FLOOR;
  if (value > SWING_CAP) value = SWING_CAP;
  return value;
}

export function livePrice(company, nowMs = Date.now()) {
  const anchor = Number(company?.price);
  if (!Number.isFinite(anchor) || anchor <= 0) return 0;
  return anchor * (1 + swing(company, nowMs));
}

export function histPoints(company) {
  const raw = company?.hist;
  if (raw == null) return [];
  const list = Array.isArray(raw) ? raw : typeof raw === "object" ? Object.values(raw) : [];
  const points = [];
  for (const point of list) {
    if (!Array.isArray(point) || point.length < 2) continue;
    const t = Number(point[0]);
    const price = Number(point[1]);
    if (!Number.isFinite(t) || !Number.isFinite(price)) continue;
    points.push([t, price]);
  }
  points.sort((a, b) => a[0] - b[0]);
  return points;
}

export function referencePrice(company) {
  const ref = Number(company?.ref);
  if (Number.isFinite(ref) && ref > 0) return ref;
  const hist = histPoints(company);
  if (hist.length && hist[0][1] > 0) return hist[0][1];
  const ipo = Number(company?.ipo);
  if (Number.isFinite(ipo) && ipo > 0) return ipo;
  const price = Number(company?.price);
  return Number.isFinite(price) && price > 0 ? price : 0;
}

export function utcDayStart(nowMs) {
  const date = new Date(nowMs);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function dayOpenPrice(company, dayStartMs) {
  const hist = histPoints(company);
  let prior = null;
  let firstInDay = null;
  for (const [t, price] of hist) {
    if (!(price > 0)) continue;
    if (t < dayStartMs) prior = price;
    else if (firstInDay == null) firstInDay = price;
  }
  if (prior != null) return prior;
  if (firstInDay != null) return firstInDay;
  const mark = Number(company?.price);
  return Number.isFinite(mark) && mark > 0 ? mark : 0;
}

function companyEntries(companies) {
  if (!companies || typeof companies !== "object") return [];
  return Object.entries(companies).filter(([, row]) => row && typeof row === "object");
}

export function indexSnapshot(companies, nowMs = Date.now()) {
  const dayStart = utcDayStart(nowMs);
  const eligible = [];
  let excluded = 0;
  let skipped = 0;
  for (const [id, company] of companyEntries(companies)) {
    if (company.b40 === false) {
      excluded += 1;
      continue;
    }
    const ref = referencePrice(company);
    const shares = Number(company.shares);
    if (!(ref > 0) || !(shares > 0)) {
      skipped += 1;
      continue;
    }
    eligible.push({ id, company, ref, shares, refCap: ref * shares });
  }
  eligible.sort(
    (a, b) => b.refCap - a.refCap || String(a.company.ticker).localeCompare(String(b.company.ticker)),
  );
  const kept = eligible.slice(0, INDEX_LIMIT);
  const dropped = eligible.length - kept.length;

  let liveCap = 0;
  let refCap = 0;
  let openCap = 0;
  const rows = [];
  for (const item of kept) {
    const { id, company, ref, shares } = item;
    const live = livePrice(company, nowMs);
    const open = dayOpenPrice(company, dayStart);
    const cap = live * shares;
    liveCap += cap;
    refCap += ref * shares;
    openCap += (open > 0 ? open : ref) * shares;
    const anchor = Number(company.price);
    rows.push({
      id,
      ticker: company.ticker || id,
      name: company.name || company.ticker || "",
      sector: company.sector || "",
      live,
      anchor,
      open,
      dayPct: open > 0 ? live / open - 1 : Number.NaN,
      vsMark: anchor > 0 ? live / anchor - 1 : Number.NaN,
      cap,
      vf: volatility(company),
      shares,
    });
  }
  rows.sort((a, b) => b.cap - a.cap || a.ticker.localeCompare(b.ticker));
  const level = refCap > 0 ? (INDEX_BASE * liveCap) / refCap : 0;
  const openLevel = refCap > 0 ? (INDEX_BASE * openCap) / refCap : 0;
  return {
    level,
    openLevel,
    dayPct: openLevel > 0 ? level / openLevel - 1 : Number.NaN,
    liveCap,
    mood: marketMood(nowMs),
    rows,
    count: rows.length,
    excluded,
    skipped,
    dropped,
  };
}

export function moodLabel(mood) {
  if (mood >= 0.45) return "risk-on";
  if (mood >= 0.15) return "firm";
  if (mood > -0.15) return "mixed";
  if (mood > -0.45) return "soft";
  return "risk-off";
}
