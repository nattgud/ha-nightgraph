/*! NightGraph v1.9.5 — canvas charts for Home Assistant. MIT License. https://github.com/nattgud/ha-nightgraph */
(() => {
'use strict';
const NG_VERSION = '1.9.5';
// ---- util.js ----
/* ---------------------------------------------------------------------------
 * util.js — colors, numbers, time, ticks, small helpers. No dependencies.
 * ------------------------------------------------------------------------- */

const MIN = 60e3;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const PALETTE = [
  '#4cc9f0', '#f72585', '#80ed99', '#ffb703', '#9d4edd', '#fb8500',
  '#2ec4b6', '#ef476f', '#06d6a0', '#118ab2', '#ffd166', '#c77dff',
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const isNum = (v) => typeof v === 'number' && isFinite(v);
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));

function getPath(obj, path) {
  let cur = obj;
  for (const k of String(path).split('.')) {
    if (cur == null) return undefined;
    cur = cur[k];
  }
  return cur;
}

/** Set a dotted path. `undefined` deletes the key and prunes empty parent objects. */
function setPath(obj, path, value) {
  const keys = String(path).split('.');
  const stack = [];
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    const nextIsIndex = /^\d+$/.test(keys[i + 1]);
    if (cur[k] == null || typeof cur[k] !== 'object') {
      if (value === undefined) return obj;
      cur[k] = nextIsIndex ? [] : {};
    }
    stack.push([cur, k]);
    cur = cur[k];
  }
  const last = keys[keys.length - 1];
  if (value === undefined) {
    if (Array.isArray(cur)) cur[last] = undefined;
    else delete cur[last];
    for (let i = stack.length - 1; i >= 0; i--) {
      const [parent, k] = stack[i];
      const v = parent[k];
      if (v && !Array.isArray(v) && typeof v === 'object' && Object.keys(v).length === 0) delete parent[k];
      else break;
    }
  } else {
    cur[last] = value;
  }
  return obj;
}

/* ----------------------------- colors ---------------------------------- */

let _colorCtx;
function colorCtx() {
  if (!_colorCtx) _colorCtx = document.createElement('canvas').getContext('2d');
  return _colorCtx;
}

/** Turn config color (hex, rgb(), name, [r,g,b], var(--x)) into something canvas understands. */
function resolveColor(el, c, fallback) {
  if (c == null || c === '') return fallback;
  if (Array.isArray(c)) return `rgb(${c.slice(0, 3).join(',')})`;
  c = String(c).trim();
  const m = c.match(/^var\(\s*(--[^,\s)]+)\s*(?:,\s*(.+))?\)$/);
  if (m) {
    const v = el ? getComputedStyle(el).getPropertyValue(m[1]).trim() : '';
    if (v) return resolveColor(el, v, fallback);
    return m[2] ? resolveColor(el, m[2], fallback) : fallback;
  }
  if (/^\d+\s*,\s*\d+\s*,\s*\d+$/.test(c)) return `rgb(${c})`;
  return c;
}

const _parsed = new Map();
function parseColor(c) {
  if (_parsed.has(c)) return _parsed.get(c);
  const ctx = colorCtx();
  ctx.fillStyle = '#000';
  ctx.fillStyle = c;
  const s = ctx.fillStyle;
  let out = [0, 0, 0, 1];
  if (s[0] === '#') {
    out = [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16), 1];
  } else {
    const mm = s.match(/rgba?\(([^)]+)\)/);
    if (mm) {
      const p = mm[1].split(',').map(Number);
      out = [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    }
  }
  if (_parsed.size > 500) _parsed.clear();
  _parsed.set(c, out);
  return out;
}

function rgba(c, a) {
  const p = parseColor(c);
  return `rgba(${p[0]},${p[1]},${p[2]},${+(p[3] * a).toFixed(3)})`;
}

function mixColor(a, b, t) {
  const p = parseColor(a);
  const q = parseColor(b);
  const f = (i) => Math.round(p[i] + (q[i] - p[i]) * t);
  return `rgba(${f(0)},${f(1)},${f(2)},${+(p[3] + (q[3] - p[3]) * t).toFixed(3)})`;
}

/** Interpolate along a list of colors, t in [0,1]. */
function scaleColor(colors, t) {
  if (colors.length === 1) return colors[0];
  t = clamp(isNum(t) ? t : 0, 0, 1) * (colors.length - 1);
  const i = Math.min(Math.floor(t), colors.length - 2);
  return mixColor(colors[i], colors[i + 1], t - i);
}

function toHex(c) {
  const p = parseColor(c);
  return '#' + p.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** The threshold that applies to a value, or null.
 *  direction "above" (default): applies when v >= value; the highest such threshold wins.
 *  direction "below": applies when v <= value; the lowest such threshold wins.
 *  If one of each applies, the one closest to v wins. */
function thresholdMatch(thresholds, v) {
  if (!thresholds || !isNum(v)) return null;
  let up = null;
  let down = null;
  for (const th of thresholds) {
    if (th.direction === 'below') {
      if (v <= th.value && (!down || th.value < down.value)) down = th;
    } else if (v >= th.value && (!up || th.value >= up.value)) up = th;
  }
  if (up && down) return v - up.value <= down.value - v ? up : down;
  return up || down;
}

/** Pick the threshold color for a value, or base when no threshold applies.
 *  strength (0..1) blends from the base color (0) to the full threshold color (1). */
function thresholdColor(thresholds, v, base, strength = 1) {
  const th = thresholdMatch(thresholds, v);
  if (!th) return base;
  return strength >= 1 ? th.color : mixColor(base, th.color, clamp(strength, 0, 1));
}

/** Split [lo, hi] at the threshold values: [[a, b, threshold|null], ...]. */
function thresholdSpans(thresholds, lo, hi) {
  if (!(hi > lo)) return [];
  const pts = [lo, hi];
  for (const th of thresholds || []) if (th.value > lo && th.value < hi) pts.push(th.value);
  pts.sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    if (pts[i + 1] > pts[i]) out.push([pts[i], pts[i + 1], thresholdMatch(thresholds, (pts[i] + pts[i + 1]) / 2)]);
  }
  return out;
}

/** Parse a duration such as 90 (hours), "30min", "6h", "2d" or "1w" into ms. Returns null if invalid. */
function parseDuration(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return isFinite(v) && v > 0 ? v * HOUR : null;
  const mt = String(v).trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(s|sec|m|min|h|hour|hours|d|day|days|w|week|weeks)?$/);
  if (!mt) return null;
  const n = parseFloat(mt[1]);
  const u = mt[2] || 'h';
  const mult = u[0] === 's' ? 1000 : u === 'm' || u === 'min' ? MIN : u[0] === 'h' ? HOUR : u[0] === 'd' ? DAY : 7 * DAY;
  return n > 0 ? n * mult : null;
}

/* ---- own time spans (start / end: today - 7d, this_month, now - 36h, 2026-12-01, today 06:00) ---- */

const SPAN_WORDS = {
  this_hour: ['hour', 0], last_hour: ['hour', -1], next_hour: ['hour', 1],
  today: ['day', 0], yesterday: ['day', -1], tomorrow: ['day', 1],
  this_week: ['week', 0], last_week: ['week', -1], next_week: ['week', 1],
  this_month: ['month', 0], last_month: ['month', -1], next_month: ['month', 1],
  this_year: ['year', 0], last_year: ['year', -1], next_year: ['year', 1],
};

/** Read one edge of a span: a word, a date or now, a time of day if wanted, then + / - any number of durations.
 *  A whole period counts from its beginning as `start` and to its end as `end`.
 *  Returns {t, unit, moving}: unit is the period it names, moving is true when it follows the clock. Null when unknown. */
function parseEdge(v, isEnd, now) {
  let s = (v instanceof Date ? v.toISOString() : String(v == null ? '' : v)).trim().toLowerCase();
  // YAML turns a bare date into midnight UTC: that is the date itself
  s = s.replace(/^(\d{4}-\d{1,2}-\d{1,2})t00:00:00(?:\.0+)?z$/, '$1');
  let unit = null;
  let whole = true;
  let t;
  let rest;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/);
  if (m) {
    unit = 'day';
    t = wallTime(+m[1], +m[2] - 1, +m[3]);
    rest = s.slice(m[0].length);
  } else {
    m = s.match(/^(now|today|yesterday|tomorrow|(?:this|last|next)[\s_]+(?:hour|week|month|year))(?![a-z])/);
    if (!m) return null;
    rest = s.slice(m[0].length);
    const w = SPAN_WORDS[m[1].replace(/\s+/g, '_')];
    if (w) {
      unit = w[0];
      t = floorUnit(now, unit);
      if (w[1]) t = addUnit(t, unit, w[1]);
    } else {
      t = now;
      whole = false;
    }
  }
  const tod = unit === 'day' && rest.match(/^(?:t|\s+)(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?z?/);
  if (tod) {
    if (+tod[1] > 24 || +tod[2] > 59) return null;
    const p = wallParts(t);
    t = wallTime(p.y, p.mo, p.d, +tod[1], +tod[2], +(tod[3] || 0));
    rest = rest.slice(tod[0].length);
    whole = false;
  }
  const step = /^\s*([+-])\s*(\d+(?:\.\d+)?)\s*(seconds?|sec|s|minutes?|min|m|hours?|h|days?|d|weeks?|w|months?|mo|years?|y)(?![a-z])/;
  while (rest.trim()) {
    const o = rest.match(step);
    if (!o) return null;
    rest = rest.slice(o[0].length);
    const n = (o[1] === '-' ? -1 : 1) * +o[2];
    const u = o[3];
    const cal = /^mo/.test(u) ? 'month' : u[0] === 'y' ? 'year' : u[0] === 'w' ? 'week' : u[0] === 'd' ? 'day' : null;
    if (cal && Number.isInteger(n)) {
      const day = wallParts(t).d;
      t = addUnit(t, cal, n);
      // a month back from the 31st: the last day of a shorter month
      if ((cal === 'month' || cal === 'year') && wallParts(t).d !== day) t = addUnit(t, 'day', -wallParts(t).d);
    } else t += n * (cal ? UNIT_MS[cal] : u[0] === 's' ? 1000 : u[0] === 'm' ? MIN : HOUR);
  }
  if (isEnd && whole) t = addUnit(t, unit);
  return isFinite(t) ? { t, unit, moving: !unit } : null;
}

/** The span from `start` to `end`, or null when there is none (or it can't be read).
 *  unit and n: how many whole periods it covers, counted in the periods `start` names (n lengths back is the previous span);
 *  back: how many periods ago a single period lies. */
function customSpan(start, end, now) {
  if (start == null || start === '') return null;
  const a = parseEdge(start, false, now);
  if (!a) return null;
  let b;
  if (end == null || end === '') {
    b = parseEdge(a.moving ? 'now' : 'today', true, now);
    if (b.t <= a.t && a.unit) b = { t: addUnit(floorUnit(a.t, a.unit), a.unit), unit: a.unit, moving: false };
  } else b = parseEdge(end, true, now);
  if (!b || b.t - a.t < 1000) return null;
  const r = { start: a.t, end: b.t, unit: a.unit, n: 1, back: 0, movingStart: a.moving, movingEnd: b.moving };
  if (!a.unit) return r;
  r.n = Math.max(1, Math.floor(((b.t - a.t) / UNIT_MS[a.unit]) * 0.97));
  while (r.n < 1e5 && addUnit(a.t, a.unit, r.n) < b.t) r.n++;
  if (r.n === 1) {
    const x = wallParts(a.t);
    const y = wallParts(now);
    r.back = Math.max(0, a.unit === 'year' ? y.y - x.y
      : a.unit === 'month' ? (y.y - x.y) * 12 + y.mo - x.mo
        : Math.round((toWall(floorUnit(now, a.unit)) - toWall(floorUnit(a.t, a.unit))) / UNIT_MS[a.unit]));
  }
  return r;
}

/** The simple form of a span, as the editor shows it: n whole periods back, with or without the current one. */
const WHOLE_UNITS = { hour: ['this_hour', 'last_hour', 'h'], day: ['today', 'yesterday', 'd'], week: ['this_week', 'last_week', 'w'], month: ['this_month', 'last_month', 'mo'], year: ['this_year', 'last_year', 'y'] };
function wholeSpan(start, end) {
  const s = String(start == null ? '' : start).trim().toLowerCase();
  const e = String(end == null || end === '' ? 'today' : end).trim().toLowerCase();
  for (const [unit, [cur, last, u]] of Object.entries(WHOLE_UNITS)) {
    const m = s.match(new RegExp(`^${cur}(?:\\s*-\\s*(\\d+)\\s*${u})?$`));
    if (m && (e === cur || e === last)) {
      const n = +(m[1] || 0);
      return n || e === cur ? { unit, n, current: e === cur } : null;
    }
  }
  return null;
}
function wholeSpanConfig(unit, n, current) {
  const [cur, last, u] = WHOLE_UNITS[unit] || WHOLE_UNITS.day;
  const k = Math.max(current ? 0 : 1, Math.round(n) || 0);
  return { start: k ? `${cur} - ${k}${u}` : cur, end: current ? cur : last };
}

/* ---- comparison periods (compare: 1d, 7d, 1y, previous, 2026-12-01, or a list) ---- */

const SPAN_UNIT = { today: 'day', yesterday: 'day', this_week: 'week', last_week: 'week', this_month: 'month', last_month: 'month', this_year: 'year' };

/** The comparisons a config value asks for, as [{unit, n, key, date}]: each lies n units before the period shown.
 *  `sp` describes the span shown: {unit, n} for calendar periods, {backMs} for a rolling one; `start` is when it starts.
 *  Unknown values are left out. */
function parseCompare(v, sp, start, now) {
  if (v == null || v === false || v === '') return [];
  const list = (Array.isArray(v) ? v : [v]).flatMap((x) => (typeof x === 'string' ? x.split(',') : [x]));
  const cal = sp.unit === 'hour' ? 'day' : sp.unit;
  const backMs = sp.backMs;
  const out = [];
  for (const raw of list) {
    let c = null;
    const t = (raw instanceof Date ? raw.toISOString() : String(raw == null ? '' : raw)).trim().toLowerCase();
    const date = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/);
    const avg = t.match(/^(?:avg|average|mean)[\s_:]+(.+)$/);
    if (avg) {
      const a = averagePeriod(avg[1], start, now);
      if (a && !out.some((o) => o.key === a.key)) out.push(a);
      continue;
    }
    const cm = t.match(/^-?(\d+)\s*(d|days?|w|weeks?|mo|months?|y|years?)$/);
    if (t === 'true' || t === 'previous') {
      if (sp.unit === 'hour') c = { unit: 'ms', n: sp.n * HOUR };
      else if (cal) c = { unit: cal, n: sp.n };
      else if (!backMs) c = { unit: 'day', n: 1 };
      else c = backMs % DAY === 0 ? { unit: 'day', n: backMs / DAY } : { unit: 'ms', n: backMs };
    } else if (date) {
      // the day, week, month or year that holds the date, against the one shown (rolling: that day against today)
      const d = wallTime(+date[1], +date[2] - 1, +date[3]);
      const a = wallParts(cal ? start : now);
      const b = wallParts(d);
      if (cal === 'year') c = { unit: 'year', n: a.y - b.y };
      else if (cal === 'month') c = { unit: 'month', n: (a.y - b.y) * 12 + a.mo - b.mo };
      else if (cal === 'week') c = { unit: 'week', n: Math.round((startOfWeek(start) - startOfWeek(d)) / (7 * DAY)) };
      else c = { unit: 'day', n: Math.round((startOfDay(cal ? start : now) - d) / DAY) };
      c.date = d;
    } else if (cm) {
      c = { unit: cm[2][0] === 'd' ? 'day' : cm[2][0] === 'w' ? 'week' : cm[2][0] === 'm' ? 'month' : 'year', n: +cm[1] };
    } else {
      const ms = parseDuration(t.replace(/^-/, ''));
      if (ms) c = { unit: 'ms', n: ms };
    }
    if (!c || !(c.n > 0)) continue;
    c.key = c.n + c.unit;
    if (!out.some((o) => o.key === c.key)) out.push(c);
  }
  return out;
}

/** "avg last_month", "avg 30d": the time to average over, as {avg, key, from, to, unit, n}. Null when unknown.
 *  Counted periods end where the period shown starts, so that one is never part of its own average. */
function averagePeriod(v, start, now) {
  const cal = v.trim().match(/^last[\s_]+(week|month|year)$/);
  if (cal) {
    const to = floorUnit(now, cal[1]);
    return { avg: true, key: `avg:last_${cal[1]}`, from: addUnit(to, cal[1], -1), to, unit: cal[1], n: 0 };
  }
  const m = v.trim().match(/^(\d+)\s*(d|days?|w|weeks?|mo|months?|y|years?)$/);
  if (!m || !(+m[1] > 0)) return null;
  const unit = { d: 'day', w: 'week', m: 'month', y: 'year' }[m[2][0]];
  const to = startOfDay(start);
  return { avg: true, key: `avg:${+m[1]}${unit}`, from: addUnit(to, unit, -m[1]), to, unit, n: +m[1] };
}

/** Where in its cycle (a day, week, month or year) a bucket lies: the buckets with the same answer are averaged. */
function cyclePhase(t, cycle, bucket) {
  const p = wallParts(t);
  const h = bucket === 'hour' ? p.h : '';
  if (bucket === 'month') return cycle === 'year' ? `${p.mo}` : '';
  if (bucket === 'week') {
    if (cycle === 'month') return `${Math.floor((p.d - 1) / 7)}`;
    return cycle === 'year' ? `${Math.floor((Date.UTC(p.y, p.mo, p.d) - Date.UTC(p.y, 0, 1)) / (7 * DAY))}` : '';
  }
  if (cycle === 'week') return `${p.wd}|${h}`;
  if (cycle === 'month') return `${p.d}|${h}`;
  if (cycle === 'year') return `${p.mo}|${p.d}|${h}`;
  return `${h}`;
}

/** Average points per phase of the cycle: Map(phase -> mean). */
function cycleAverages(pts, cycle, bucket) {
  const acc = new Map();
  for (const p of pts) {
    if (p[1] == null || !isFinite(p[1])) continue;
    const k = cyclePhase(p[0], cycle, bucket);
    const a = acc.get(k);
    if (a) { a[0] += p[1]; a[1]++; } else acc.set(k, [p[1], 1]);
  }
  return new Map([...acc].map(([k, [sum, n]]) => [k, sum / n]));
}

const AVG_WORD = { en: 'avg', sv: 'medel', nb: 'snitt', nn: 'snitt', no: 'snitt', da: 'gns.', de: 'Ø', nl: 'gem.', fr: 'moy.', es: 'media', it: 'media', pt: 'média', fi: 'ka.' };

/** Move a time n units ahead (dir 1) or back (dir -1), by the clock on the wall: 14:00 stays 14:00. */
function compareShift(cmp, t, dir = 1) {
  return cmp.unit === 'ms' ? t + dir * cmp.n : addUnit(t, cmp.unit, dir * cmp.n);
}

/** "yesterday", "7 days ago", "last month" or a date, in the user's language. */
function compareLabel(cmp, sp, locale) {
  if (cmp.avg) {
    const word = AVG_WORD[String(locale).slice(0, 2).toLowerCase()] || 'ø';
    if (!cmp.n) return `${word} ${compareLabel({ unit: cmp.unit, n: 1 }, {}, locale)}`;
    const o = { style: 'unit', unit: cmp.unit, unitDisplay: 'long' };
    try { return `${word} ${new Intl.NumberFormat(locale, o).format(cmp.n)}`; } catch (e) { return `${word} ${new Intl.NumberFormat('en', o).format(cmp.n)}`; }
  }
  if (cmp.date) return dateFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(cmp.date);
  let { unit, n } = cmp;
  if (unit === 'ms') [unit, n] = n % HOUR === 0 ? ['hour', n / HOUR] : n >= MIN ? ['minute', Math.round(n / MIN)] : ['second', Math.round(n / 1000)];
  // counted from now: a day before yesterday is two days ago
  if (sp.back && sp.unit === unit) n += sp.back;
  const opts = { numeric: 'auto' };
  let f;
  try { f = new Intl.RelativeTimeFormat(locale, opts); } catch (e) { f = new Intl.RelativeTimeFormat('en', opts); }
  return f.format(-n, unit);
}

/** Move points ahead to the period shown. Times always increase (the extra hour when clocks go back is dropped). */
function shiftPoints(pts, cmp) {
  const out = [];
  let last = -Infinity;
  for (const p of pts) {
    const t = compareShift(cmp, p[0]);
    if (t <= last) continue;
    last = t;
    out.push(p.length > 2 ? [t, p[1], compareShift(cmp, p[2])] : [t, p[1]]);
  }
  return out;
}

/** The value of a drawn line at a time: between two points, or held for step lines. Null outside the data or in a gap. */
function valueAt(pts, t, step) {
  const i = binarySearch(pts, t);
  const a = pts[i];
  const b = pts[i + 1];
  if (!a || a[0] > t || a[1] == null) return null;
  if (a[0] === t) return a[1];
  if (!b) return null;
  if (step || b[1] == null) return a[1];
  return a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]);
}

/** Which min / max markers to draw: 'both', 'min', 'max' or 'none'. true = both; null when not set. */
function minMaxMode(v) {
  if (v == null || v === '') return null;
  if (v === true) return 'both';
  if (v === false) return 'none';
  const t = String(v).trim().toLowerCase();
  if (['min', 'max', 'both', 'none'].includes(t)) return t;
  return ['true', 'on', 'yes'].includes(t) ? 'both' : 'none';
}

/** A CSS font size from config: a number (or "14") is pixels, "1.2em" / "90%" / "14px" pass through. Else null. */
function cssSize(v) {
  if (v == null || v === '') return null;
  const t = String(v).trim();
  if (/^\d+(\.\d+)?$/.test(t)) return +t > 0 ? `${t}px` : null;
  return /^\d+(\.\d+)?(px|em|rem|%|pt|vw|vh)$/i.test(t) ? t : null;
}

/** Pixels for canvas text from a config size; em/rem/% are relative to `base`. Else `base`. */
function pxSize(v, base) {
  const t = cssSize(v);
  if (!t) return base;
  const n = parseFloat(t);
  const u = t.replace(/^[\d.]+/, '').toLowerCase();
  const px = u === 'px' ? n : u === '%' ? base * n / 100 : u === 'pt' ? n * 4 / 3 : u === 'em' || u === 'rem' ? base * n : base;
  return clamp(px, 6, 48);
}

/** Where the brush window starts: [from, to] for a window `span` long inside start…end.
 *  where: end (default, the latest part), start, now (from now and ahead), until_now (up to now), center (now in the middle). */
function brushWindow(where, span, start, end, now) {
  const w = String(where || 'end').trim().toLowerCase();
  let a = w === 'start' ? start
    : w === 'now' ? now
      : w === 'until_now' ? now - span
        : w === 'center' ? now - span / 2
          : end - span;
  a = clamp(a, start, Math.max(start, end - span));
  return [a, a + span];
}

/** Threshold color strength from a percentage (0–100). Missing or invalid means 100 %. */
function thStrength(pct) {
  const n = parseFloat(pct);
  return isFinite(n) ? clamp(n / 100, 0, 1) : 1;
}

/* ----------------------------- numbers --------------------------------- */

const _nf = new Map();
function numberFormat(locale, opts) {
  const key = locale + JSON.stringify(opts);
  let f = _nf.get(key);
  if (!f) {
    // Home Assistant's number format (if chosen) instead of the language's
    const loc = NG_LOC.num ? (NG_LOC.num.length ? NG_LOC.num : undefined) : locale;
    const o = NG_LOC.grouping === false ? { ...opts, useGrouping: false } : opts;
    try { f = new Intl.NumberFormat(loc, o); } catch (e) { f = new Intl.NumberFormat('en', o); }
    _nf.set(key, f);
  }
  return f;
}

function autoDecimals(v) {
  const a = Math.abs(v);
  if (a === 0 || a >= 100) return 0;
  if (a >= 10) return 1;
  if (a >= 1) return 2;
  return 3;
}

function fmtNum(v, decimals, locale) {
  if (v == null || !isFinite(v)) return '–';
  const d = decimals == null || decimals === '' ? autoDecimals(v) : +decimals;
  return numberFormat(locale || 'en', { maximumFractionDigits: d, minimumFractionDigits: 0 }).format(v);
}

/** Axis tick label: decimals derived from the step, compact notation for huge numbers. */
function fmtTick(v, step, locale, decimals) {
  if (Math.abs(v) >= 1e5) {
    return numberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(v);
  }
  let d = decimals;
  if (d == null || d === '') {
    d = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
    if (Math.abs(Math.round(step * 10 ** d) - step * 10 ** d) > 1e-6) d++;
  }
  return numberFormat(locale, { maximumFractionDigits: d, minimumFractionDigits: d }).format(v);
}

function niceStep(range, count) {
  const raw = range / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  const s = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return s * mag;
}

/** Nice ticks for [min,max]. fixedMin/fixedMax pin the ends. */
function niceTicks(min, max, count, fixedMin, fixedMax) {
  if (!isFinite(min) || !isFinite(max)) { min = 0; max = 1; }
  if (min === max) {
    const d = Math.abs(min) * 0.1 || 1;
    if (!isNum(fixedMin)) min -= d;
    if (!isNum(fixedMax)) max += d;
  }
  if (isNum(fixedMin)) min = fixedMin;
  if (isNum(fixedMax)) max = fixedMax;
  if (max <= min) max = min + 1;
  const step = niceStep(max - min, count);
  const lo = isNum(fixedMin) ? fixedMin : Math.floor(min / step + 1e-9) * step;
  const hi = isNum(fixedMax) ? fixedMax : Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) {
    ticks.push(+v.toFixed(12));
  }
  return { min: lo, max: hi, step, ticks };
}

/* ------------------------------- time ---------------------------------- */

/* Home Assistant's own localization (profile settings): language, time format (12/24 h), number format,
 * first day of the week and time zone (browser or server). Set from hass by every card; with no
 * hass.locale everything follows the language and the browser's time zone, Monday first, as before. */
const NG_LOC = { key: '', hc: null, num: null, grouping: undefined, firstDay: 1, tz: null };

function setLocale(hass) {
  const l = (hass && hass.locale) || {};
  const lang = l.language || (hass && hass.language) || undefined;
  const tz = l.time_zone === 'server' && hass.config && hass.config.time_zone ? hass.config.time_zone : null;
  const key = JSON.stringify([lang, l.time_format, l.number_format, l.first_weekday, tz]);
  if (key === NG_LOC.key) return;
  NG_LOC.key = key;
  _df.clear(); _nf.clear(); _tzOff.clear();
  // 12 or 24 hours: '12' / '24' as chosen, 'system' as the browser's own locale, 'language' (default) as the language
  const tf = String(l.time_format || 'language');
  NG_LOC.hc = tf === '12' ? 'h12' : tf === '24' ? 'h23'
    : tf === 'system' ? (/h1[12]/.test(new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle || '') ? 'h12' : 'h23')
      : null;
  // numbers, as Home Assistant maps them
  const nf = String(l.number_format || 'language');
  NG_LOC.num = { system: [], comma_decimal: ['en-US', 'en'], decimal_comma: ['de', 'es', 'it'], space_comma: ['fr', 'sv', 'cs'], none: ['en-US'] }[nf] || null;
  NG_LOC.grouping = nf === 'none' ? false : undefined;
  // first day of the week: 1 = Monday … 7 = Sunday
  const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  const fw = String(l.first_weekday || 'language');
  let first = days.indexOf(fw) + 1;
  if (!first && l.first_weekday) {
    try {
      const loc = new Intl.Locale(lang || navigator.language);
      const wi = loc.getWeekInfo ? loc.getWeekInfo() : loc.weekInfo;
      first = (wi && wi.firstDay) || 1;
    } catch (e) { first = 1; }
  }
  NG_LOC.firstDay = first || 1;
  // a time zone name the browser doesn't know: stay with the browser's own
  try { if (tz) new Intl.DateTimeFormat('en', { timeZone: tz }); NG_LOC.tz = tz; } catch (e) { NG_LOC.tz = null; }
}

const _df = new Map();
function dateFormat(locale, opts) {
  const key = locale + JSON.stringify(opts);
  let f = _df.get(key);
  if (!f) {
    let o = { ...opts };
    if (NG_LOC.tz) o.timeZone = NG_LOC.tz;
    if (o.hour && NG_LOC.hc) o.hourCycle = NG_LOC.hc;
    const make = (oo) => { try { return new Intl.DateTimeFormat(locale, oo); } catch (e) { return new Intl.DateTimeFormat('en', oo); } };
    f = make(o);
    // 12-hour clocks: "2:00 PM", not "02:00 PM"
    if (o.hour === '2-digit' && /h1[12]/.test(f.resolvedOptions().hourCycle || '')) f = make({ ...o, hour: 'numeric' });
    _df.set(key, f);
  }
  return f;
}

/* Calendar math in the chosen time zone: "wall" time is a number whose UTC fields are the clock on the wall. */
const _tzOff = new Map();
let _tzFmt = null;
function tzOffset(t) {
  if (!NG_LOC.tz) return -new Date(t).getTimezoneOffset() * MIN;
  const k = Math.floor(t / (15 * MIN));
  let o = _tzOff.get(k);
  if (o === undefined) {
    const p = {};
    if (!_tzFmt || _tzFmt.resolvedOptions().timeZone !== NG_LOC.tz) {
      _tzFmt = new Intl.DateTimeFormat('en-US', { timeZone: NG_LOC.tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' });
    }
    for (const x of _tzFmt.formatToParts(new Date(k * 15 * MIN))) p[x.type] = x.value;
    o = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - k * 15 * MIN;
    if (_tzOff.size > 5000) _tzOff.clear();
    _tzOff.set(k, o);
  }
  return o;
}
function toWall(t) { return t + tzOffset(t); }
function fromWall(w) { let t = w - tzOffset(w); t = w - tzOffset(t); return t; }
/** Clock fields of a time, in the chosen time zone: { y, mo (0–11), d, h, mi, s, wd (0 = Sunday) } */
function wallParts(t) {
  const d = new Date(toWall(t));
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), wd: d.getUTCDay() };
}
function wallTime(y, mo, d, h = 0, mi = 0, s = 0) { return fromWall(Date.UTC(y, mo, d, h, mi, s)); }

function startOfDay(t) { const p = wallParts(t); return wallTime(p.y, p.mo, p.d); }
function startOfWeek(t) {
  const p = wallParts(t);
  return wallTime(p.y, p.mo, p.d - ((p.wd - (NG_LOC.firstDay % 7) + 7) % 7));
}
function startOfMonth(t) { const p = wallParts(t); return wallTime(p.y, p.mo, 1); }
function startOfYear(t) { return wallTime(wallParts(t).y, 0, 1); }
function addUnit(t, unit, n = 1) {
  const p = wallParts(t);
  const ms = toWall(t) % 1000;
  switch (unit) {
    case '5minute': return t + 5 * MIN * n;
    case '15minute': return t + 15 * MIN * n;
    case 'hour': return t + n * HOUR;
    case 'day': return wallTime(p.y, p.mo, p.d + n, p.h, p.mi, p.s) + ms;
    case 'week': return wallTime(p.y, p.mo, p.d + 7 * n, p.h, p.mi, p.s) + ms;
    case 'month': return wallTime(p.y, p.mo + n, p.d, p.h, p.mi, p.s) + ms;
    case 'year': return wallTime(p.y + n, p.mo, p.d, p.h, p.mi, p.s) + ms;
    default: return t + n * HOUR;
  }
}
function floorUnit(t, unit) {
  switch (unit) {
    case '5minute': return Math.floor(t / (5 * MIN)) * 5 * MIN;
    case '15minute': return Math.floor(t / (15 * MIN)) * 15 * MIN;
    case 'hour': return fromWall(Math.floor(toWall(t) / HOUR) * HOUR);
    case 'day': return startOfDay(t);
    case 'week': return startOfWeek(t);
    case 'month': return startOfMonth(t);
    case 'year': return startOfYear(t);
    default: return t;
  }
}
const UNIT_MS = { '5minute': 5 * MIN, '15minute': 15 * MIN, hour: HOUR, day: DAY, week: 7 * DAY, month: 30 * DAY, year: 365 * DAY };

/** Calendar-aligned tick positions for a time range. */
function timeTicks(start, end, maxTicks, opts) {
  const span = end - start;
  // a fixed step from the config (x_axis.interval), unless it would give far too many ticks
  const fixed = opts && opts.step > 0 && span / opts.step <= 500 ? opts.step : 0;
  if (fixed) {
    if (fixed >= DAY && fixed % (7 * DAY) === 0 && fixed / (7 * DAY) === 1) return timeTicksFrom(start, end, [1, 'week']);
    if (fixed >= DAY && fixed % DAY === 0) return timeTicksFrom(start, end, [fixed / DAY, 'day']);
    return timeTicksFrom(start, end, [fixed, 'ms']);
  }
  const steps = [
    // seconds: only reached when zoomed in to a few minutes or less
    [1000, 'ms'], [2000, 'ms'], [5000, 'ms'], [10000, 'ms'], [15000, 'ms'], [30000, 'ms'],
    [MIN, 'ms'], ...(opts && opts.fine ? [[2 * MIN, 'ms']] : []), [5 * MIN, 'ms'], [10 * MIN, 'ms'], [15 * MIN, 'ms'], [30 * MIN, 'ms'],
    [HOUR, 'ms'], [2 * HOUR, 'ms'], [3 * HOUR, 'ms'], [6 * HOUR, 'ms'], [12 * HOUR, 'ms'],
    [1, 'day'], [2, 'day'], [7, 'week'], [1, 'month'], [3, 'month'], [6, 'month'], [1, 'year'],
  ];
  let pick = steps[steps.length - 1];
  for (const s of steps) {
    const approx = s[1] === 'ms' ? s[0] : s[0] * UNIT_MS[s[1] === 'week' ? 'day' : s[1]];
    if (span / approx <= maxTicks) { pick = s; break; }
  }
  return timeTicksFrom(start, end, pick);
}

/** Ticks from start to end for one step: [ms, 'ms'] or [n, 'day' | 'week' | 'month' | 'year']. */
function timeTicksFrom(start, end, pick) {
  const ticks = [];
  const [n, kind] = pick;
  if (kind === 'ms') {
    const off = tzOffset(start);
    for (let t = Math.ceil((start + off) / n) * n - off; t <= end && ticks.length < 500; t += n) ticks.push(t);
    return { ticks, unit: n >= DAY ? 'day' : n % MIN ? 'sec' : 'time' };
  }
  let t;
  if (kind === 'day') { t = startOfDay(start); if (t < start) t = addUnit(t, 'day'); }
  if (kind === 'week') { t = startOfWeek(start); if (t < start) t = addUnit(t, 'week'); }
  if (kind === 'month') {
    t = startOfMonth(start);
    while (t < start || wallParts(t).mo % n) t = addUnit(t, 'month');
  }
  if (kind === 'year') { t = startOfYear(start); if (t < start) t = addUnit(t, 'year'); }
  for (; t <= end && ticks.length < 500; t = addUnit(t, kind === 'week' ? 'week' : kind, kind === 'week' ? 1 : n)) ticks.push(t);
  return { ticks, unit: kind === 'week' ? 'day' : kind };
}

function fmtTimeTick(t, unit, locale) {
  const d = new Date(t);
  const w = wallParts(t);
  if (unit === 'sec') return dateFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(d);
  if (unit === 'time') {
    if (w.h === 0 && w.mi === 0) return dateFormat(locale, { day: 'numeric', month: 'short' }).format(d);
    return dateFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(d);
  }
  if (unit === 'day') return dateFormat(locale, { day: 'numeric', month: 'short' }).format(d);
  if (unit === 'month') {
    return w.mo === 0
      ? dateFormat(locale, { month: 'short', year: 'numeric' }).format(d)
      : dateFormat(locale, { month: 'short' }).format(d);
  }
  return String(w.y);
}

function fmtDateTime(t, locale, unit) {
  const d = new Date(t);
  if (unit === 'month') return dateFormat(locale, { month: 'long', year: 'numeric' }).format(d);
  if (unit === 'year') return String(wallParts(t).y);
  if (unit === 'sec') return dateFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(d);
  if (unit === 'day' || unit === 'week') return dateFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  return dateFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
}

/* ------------------------- state value parsing ------------------------- */

const ON_STATES = new Set(['on', 'open', 'opening', 'home', 'true', 'detected', 'unlocked', 'playing', 'heat', 'cool', 'heat_cool', 'auto', 'active', 'wet', 'motion', 'occupied', 'problem', 'charging']);
const OFF_STATES = new Set(['off', 'closed', 'closing', 'not_home', 'away', 'false', 'clear', 'locked', 'idle', 'paused', 'standby', 'inactive', 'dry', 'not_charging']);

function toNumber(s) {
  if (s == null) return null;
  if (typeof s === 'number') return isFinite(s) ? s : null;
  if (typeof s === 'boolean') return s ? 1 : 0;
  const str = String(s).trim();
  if (str === '' || str === 'unknown' || str === 'unavailable' || str === 'none') return null;
  const n = Number(str);
  if (isFinite(n)) return n;
  const low = str.toLowerCase();
  if (ON_STATES.has(low)) return 1;
  if (OFF_STATES.has(low)) return 0;
  return null;
}

/* ----------------------------- attributes ------------------------------ */

// Common key names in lists of objects (forecasts, price lists, ...)
const ATTR_TIME_KEYS = ['datetime', 'start', 'start_time', 'startsAt', 'starts_at', 'time', 'from', 'date', 'timestamp', 'ts', 'period_start', 'begin', 'dt', 't', 'x'];
const ATTR_VALUE_KEYS = ['value', 'state', 'price', 'total', 'temperature', 'native_value', 'mean', 'avg', 'average', 'amount', 'level', 'v', 'y', 'val'];
const ATTR_REDUCERS = ['mean', 'min', 'max', 'sum', 'median', 'first', 'last', 'count'];

/** A JSON string attribute ("[...]" or "{...}") becomes its parsed value; anything else is returned as is. */
function parseJsonish(v) {
  if (typeof v !== 'string') return v;
  const s = v.trim();
  if (!(s.startsWith('[') || s.startsWith('{'))) return v;
  try { return JSON.parse(s); } catch (e) { return v; }
}

/** Attributes that describe the entity rather than hold data; left out of "all attributes" ('*'). */
const ATTR_META = ['friendly_name', 'icon', 'entity_picture', 'unit_of_measurement', 'device_class', 'state_class', 'supported_features', 'attribution', 'restored', 'editable', 'last_reset', 'options'];

/** All of an entity's data attributes as one object (attribute: '*'), each attribute a row with key and value. */
function allAttrs(attrs) {
  const out = {};
  for (const k of Object.keys(attrs)) if (!ATTR_META.includes(k)) out[k] = attrs[k];
  return out;
}

/** Split an attribute path into keys: "a.b", "a[0].b", "a['x y']", "a[].b" ("[]" is the same as "[*]"). */
function attrTokens(path) {
  return String(path)
    .replace(/\[\s*\]/g, '[*]')
    .replace(/\[([^\]]+)\]/g, (m, k) => '.' + k.trim().replace(/^["']|["']$/g, ''))
    .split('.')
    .filter((k) => k !== '');
}

/** A key that picks one item of a list: a number (negative counts from the end), "first" or "last". */
function attrIndex(list, k) {
  let i = k === 'first' ? 0 : k === 'last' ? list.length - 1 : parseInt(k, 10);
  if (!isFinite(i)) return null;
  if (i < 0) i += list.length;
  return i;
}

/** Read a value inside attributes by path: "a", "a.b", "a[0].b", "a.0.b", "a[-1]" (last), "a.first"/"a.last".
 *  A word that is not an index on a list ("a[*].b", "a[].b", "a[row].b") means every row: the result is a list.
 *  An attribute whose exact name matches the path wins, so names with dots keep working. */
function getAttr(attrs, path) {
  if (!attrs || path == null || path === '') return undefined;
  if (Object.prototype.hasOwnProperty.call(attrs, path)) return attrs[path];
  if (path === '*') return allAttrs(attrs);
  const keys = attrTokens(path);
  let cur = attrs;
  for (let n = 0; n < keys.length; n++) {
    const k = keys[n];
    cur = parseJsonish(cur);
    if (cur == null) return undefined;
    if (Array.isArray(cur)) {
      const i = attrIndex(cur, k);
      if (i == null) {
        const rest = keys.slice(n + 1).join('.');
        return cur.map((it) => (rest ? getAttr(parseJsonish(it), rest) : it));
      }
      cur = cur[i];
    } else if (typeof cur === 'object') {
      cur = cur[k];
    } else {
      return undefined;
    }
  }
  return cur;
}

/** For a path like "data[*].sun": the list ("data") and the path inside each row ("sun").
 *  Null when the path picks single values only. */
function splitRowPath(attrs, path) {
  if (!attrs || path == null || path === '') return null;
  if (Object.prototype.hasOwnProperty.call(attrs, path)) return null;
  const keys = attrTokens(path);
  let cur = attrs;
  for (let n = 0; n < keys.length; n++) {
    cur = parseJsonish(cur);
    if (cur == null || typeof cur !== 'object') return null;
    if (Array.isArray(cur)) {
      const i = attrIndex(cur, keys[n]);
      if (i == null) return { list: keys.slice(0, n).join('.'), row: keys.slice(n + 1).join('.') };
      cur = cur[i];
    } else {
      cur = cur[keys[n]];
    }
  }
  return null;
}

/** How an entity reads its attribute: the path to the value or list, how a list is used
 *  ('' = average, a reducer, or 'series'), and the value / time keys inside each row.
 *  "list[*].key" plots key for every row over time; set attribute_list to reduce the rows instead.
 *  Rows without a time are laid out from now, one per attribute_interval (see attrSeries). */
function attrPlan(attrs, ec) {
  const base = { path: ec.attribute, mode: ec.attribute_list || '', valueKey: ec.attribute_value_key, timeKey: ec.attribute_time_key, rowPath: null };
  const w = splitRowPath(attrs, ec.attribute);
  if (!w || !w.list) return base;
  const rows = parseJsonish(getAttr(attrs, w.list));
  const timed = Array.isArray(rows) && rows.some((r) => attrTimeKey(parseJsonish(r), ec.attribute_time_key));
  return {
    path: w.list,
    mode: ec.attribute_list || 'series',
    valueKey: ec.attribute_value_key || w.row || undefined,
    timeKey: ec.attribute_time_key,
    rowPath: w.row,
    timed,
  };
}

/** A number from any scalar: numbers, numeric text ("21,5", "21.5 °C", "-3"), booleans and on/off-like states. */
function looseNumber(v) {
  const n = toNumber(v);
  if (n != null) return n;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return null; // a date, not a measurement
  const m = s.match(/^[-+]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[-+]?\d+)?/i);
  return m ? parseFloat(m[0].replace(',', '.')) : null;
}

/** The key holding the value in an object: the preferred one, a well-known name, or the first numeric non-time key. */
function attrValueKey(o, pref) {
  if (!o || typeof o !== 'object') return null;
  if (pref && getAttr(o, pref) !== undefined) return pref;
  for (const k of ATTR_VALUE_KEYS) if (k in o && looseNumber(o[k]) != null) return k;
  for (const k of Object.keys(o)) if (!ATTR_TIME_KEYS.includes(k) && typeof o[k] !== 'object' && looseNumber(o[k]) != null) return k;
  return null;
}

function attrTimeKey(o, pref) {
  if (!o || typeof o !== 'object') return null;
  if (pref && getAttr(o, pref) !== undefined) return pref;
  for (const k of ATTR_TIME_KEYS) if (k in o && attrTime(o[k]) != null) return k;
  // any other key holding a date ("2026-12-08T13:00…") or a Date
  for (const k of Object.keys(o)) if (o[k] instanceof Date || (typeof o[k] === 'string' && /^\d{4}-\d{2}-\d{2}/.test(o[k].trim()) && attrTime(o[k]) != null)) return k;
  return null;
}

/** A timestamp in ms from a date string, a Date, or epoch seconds / milliseconds. */
function attrTime(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v === 'number') return isFinite(v) ? (Math.abs(v) < 1e11 ? v * 1000 : v) : null;
  let s = String(v).trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return attrTime(+s);
  // "2026-12-08 6:00" / "2026-12-08T6:00": a space or a one-digit hour trips up some browsers
  s = s.replace(/^(\d{4}-\d{2}-\d{2})[T ](\d)(?=:)/, '$1T0$2').replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:)/, '$1T$2');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += 'T00:00'; // a plain date is local midnight, not UTC
  // a time without a zone is on the wall clock of the chosen time zone (the server's, if Home Assistant uses it)
  if (NG_LOC.tz && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) {
    const w = Date.parse(s + 'Z');
    return isFinite(w) ? fromWall(w) : null;
  }
  const t = Date.parse(s);
  return isFinite(t) ? t : null;
}

function reduceNumbers(vals, how) {
  if (how === 'count') return vals.length;
  if (!vals.length) return null;
  switch (how) {
    case 'min': return Math.min(...vals);
    case 'max': return Math.max(...vals);
    case 'sum': return vals.reduce((a, b) => a + b, 0);
    case 'first': return vals[0];
    case 'last': return vals[vals.length - 1];
    case 'median': {
      const s = vals.slice().sort((a, b) => a - b);
      const h = s.length >> 1;
      return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
    }
    default: return vals.reduce((a, b) => a + b, 0) / vals.length;
  }
}

/** Turn any attribute value into one number.
 *  Lists and objects are reduced with `how` (mean by default; count when nothing in them is numeric). */
function attrNumber(raw, how, valueKey) {
  raw = parseJsonish(raw);
  if (raw == null) return null;
  if (Array.isArray(raw) || typeof raw === 'object') {
    const items = Array.isArray(raw) ? raw : (() => {
      const k = attrValueKey(raw, valueKey);
      return k ? null : Object.values(raw);
    })();
    if (items === null) return looseNumber(getAttr(raw, attrValueKey(raw, valueKey)));
    if (how === 'count') return items.length;
    const vals = [];
    for (const it of items) {
      const v = it != null && typeof it === 'object' ? (Array.isArray(it) ? looseNumber(it[1]) : looseNumber(getAttr(it, attrValueKey(it, valueKey)))) : looseNumber(it);
      if (v != null) vals.push(v);
    }
    if (!vals.length) return how && how !== 'mean' ? null : items.length;
    return reduceNumbers(vals, ATTR_REDUCERS.includes(how) ? how : 'mean');
  }
  return looseNumber(raw);
}

/** Read a list attribute as a time series: [[t, v], ...] sorted by time.
 *  Accepts lists of objects ({start, value}), lists of [time, value] pairs, and {time: value} objects. */
function attrSeries(raw, timeKey, valueKey, spacing) {
  raw = parseJsonish(raw);
  if (raw == null || typeof raw !== 'object') return [];
  let items = raw;
  if (!Array.isArray(raw)) {
    // {time: value} map, or an object holding the list in one of its keys
    const lists = Object.values(raw).filter((v) => Array.isArray(parseJsonish(v)));
    if (lists.length === 1 && !Object.keys(raw).some((k) => attrTime(k) != null)) items = parseJsonish(lists[0]);
    else items = Object.entries(raw).map(([k, v]) => [k, v]);
  }
  const out = [];
  for (let it of items) {
    let t = null;
    let v = null;
    if (Array.isArray(it)) {
      t = attrTime(it[0]);
      v = attrNumber(it[1], 'first', valueKey);
    } else if (it && typeof it === 'object') {
      it = parseJsonish(it);
      const tk = attrTimeKey(it, timeKey);
      const vk = attrValueKey(it, valueKey);
      t = tk ? attrTime(getAttr(it, tk)) : null;
      v = vk ? looseNumber(getAttr(it, vk)) : null;
    }
    if (t != null) out.push([t, v]);
  }
  // no row carries a time: lay the rows out from `spacing.start`, one every `spacing.step` ms
  if (!out.length && spacing && spacing.step > 0 && Array.isArray(items)) {
    items.forEach((it, i) => {
      it = parseJsonish(it);
      let v;
      if (it != null && typeof it === 'object' && !Array.isArray(it)) {
        const vk = attrValueKey(it, valueKey);
        v = vk ? looseNumber(getAttr(it, vk)) : null;
      } else {
        v = looseNumber(it);
      }
      out.push([spacing.start + i * spacing.step, v]);
    });
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/** Where list rows without a time go: the first at the start of the current interval, then one per interval (default 1 h). */
function rowSpacing(interval) {
  const step = parseDuration(interval) || HOUR;
  const now = Date.now();
  const sod = startOfDay(now);
  return { start: step >= DAY ? sod : sod + Math.floor((now - sod) / step) * step, step };
}

/* ---- custom rows: the user's own time and value per row (attribute_list: custom) ---- */

const ROW_EXPR_CACHE = new Map();
const ROW_EXPR_WARNED = new Set();
const JS_RESERVED = new Set(('break case catch class const continue debugger default delete do else enum export extends false finally for function if '
  + 'import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface '
  + 'package private protected public await arguments eval undefined NaN Infinity').split(' '));

/** Evaluate a row expression ("sun", "sun / 1000", "date + ' ' + hour + ':00'") with the row's keys as variables.
 *  Also available: row, i (row number), rows, now, start (this interval), today, MIN, HOUR, DAY.
 *  Returns undefined when the expression fails. */
function rowExpr(expr, row, vars) {
  const obj = row != null && typeof row === 'object' && !Array.isArray(row) ? row : {};
  const own = Object.keys(obj).filter((k) => /^[A-Za-z_$][\w$]*$/.test(k) && !JS_RESERVED.has(k) && !(k in vars));
  const vnames = Object.keys(vars).filter((k) => /^[A-Za-z_$][\w$]*$/.test(k) && !JS_RESERVED.has(k));
  const names = vnames.concat(own);
  const sig = expr + '\u0000' + names.join(',');
  let fn = ROW_EXPR_CACHE.get(sig);
  if (fn === undefined) {
    try {
      // eslint-disable-next-line no-new-func
      fn = new Function(...names, `return (${expr});`);
    } catch (e) {
      fn = null;
      if (!ROW_EXPR_WARNED.has(expr)) { ROW_EXPR_WARNED.add(expr); console.warn('nightgraph-card: cannot read expression', expr, e.message); }
    }
    if (ROW_EXPR_CACHE.size > 500) ROW_EXPR_CACHE.clear();
    ROW_EXPR_CACHE.set(sig, fn);
  }
  if (!fn) return undefined;
  try {
    return fn(...vnames.map((k) => vars[k]), ...own.map((k) => obj[k]));
  } catch (e) {
    return undefined;
  }
}

const ROW_MATCH_CACHE = new Map();
const ROW_MATCH_ERR = new Map();

/* Time parts a pattern can name. Two letters = exactly two digits (as in date formats); the others take any number. */
const PART_NUM = '\\d+(?:[.,]\\d+)?';
const PART_RE = {
  yyyy: '\\d{4}', yy: '\\d{2}', MM: '\\d{2}', dd: '\\d{2}', HH: '\\d{2}', hh: '\\d{2}', mm: '\\d{2}', ss: '\\d{2}',
  year: '\\d{2,4}', month: '\\d{1,2}', h: PART_NUM, hour: PART_NUM, hours: PART_NUM, H: PART_NUM,
  m: PART_NUM, min: PART_NUM, minute: PART_NUM, minutes: PART_NUM,
  s: PART_NUM, sec: PART_NUM, second: PART_NUM, seconds: PART_NUM,
  ampm: '[AaPp]\\.?[Mm]\\.?', unix: PART_NUM, epoch: PART_NUM,
};
const PART_KEYS = {
  year: ['yyyy', 'yy', 'year', 'y'], month: ['MM', 'month', 'mo'], day: ['dd', 'day', 'd'],
  hour: ['h', 'hour', 'hours', 'HH', 'hh', 'H'], min: ['m', 'min', 'minute', 'minutes', 'mm'], sec: ['s', 'sec', 'second', 'seconds', 'ss'],
};

/** The regular expression for a part's format: int (whole number), dec (number with decimals),
 *  a digit count such as 2, or a range such as 1-2. Throws on anything else, so the pattern is reported. */
function partFormat(fmt) {
  if (fmt === 'int') return '\\d+';
  if (fmt === 'dec') return PART_NUM;
  if (/^\d+$/.test(fmt)) return `\\d{${fmt}}`;
  if (/^\d+-\d+$/.test(fmt)) return `\\d{${fmt.replace('-', ',')}}`;
  if (fmt === 'text') return '.+?';
  throw new Error(`unknown format "${fmt}" (use int, dec, text, a digit count such as 2, or 1-2)`);
}

/** The time that a pattern's parts describe, or null when they name none.
 *  Missing date parts are today's; decimals carry over (h 13.75 = 13:45, m 1.5 = 1 min 30 s). */
function partsTime(parts) {
  const P = (ks) => { for (const k of ks) if (parts[k] != null && parts[k] !== '') return parts[k]; return null; };
  const unix = P(['unix', 'epoch']);
  if (unix != null && Number.isFinite(+unix)) return +unix < 1e11 ? +unix * 1000 : +unix;
  let date = P(['date']);
  let day = P(PART_KEYS.day);
  // "day" holding a whole date, as before
  if (day != null && !/^\d{1,2}$/.test(String(day))) { date = date ?? day; day = null; }
  const y = P(PART_KEYS.year), mo = P(PART_KEYS.month);
  let h = P(PART_KEYS.hour);
  const m = P(PART_KEYS.min), s = P(PART_KEYS.sec), ap = P(['ampm']);
  if ([date, day, y, mo, h, m, s].every((x) => x == null)) return null;
  let d0 = date != null ? attrTime(date) : Date.now();
  if (d0 == null) return null;
  if (y != null || mo != null || day != null) {
    const d = wallParts(d0);
    const yr = y == null ? d.y : +y < 100 ? 2000 + +y : +y;
    d0 = wallTime(yr, mo == null ? d.mo : +mo - 1, day == null ? d.d : +day);
  }
  h = +h || 0;
  if (ap != null) {
    const pm = /^p/i.test(String(ap));
    if (pm && h < 12) h += 12;
    if (!pm && h >= 12 && h < 13) h -= 12;
  }
  return fromWall(toWall(startOfDay(d0)) + h * HOUR + (+m || 0) * MIN + (+s || 0) * 1000);
}

/** A row pattern as a RegExp. "t{h}" style: {name} captures a part, everything else is literal, the whole text must match.
 *  Time parts (h, mm, yyyy…) only match digits, so t{h}.{m} reads t13.45 as 13:45. Any other name captures any text.
 *  Anything else is a regular expression ("^t(?<h>[\d.]+)$", or "/…/i" with flags). Null when empty or invalid. */
function rowMatcher(p) {
  if (p == null || String(p).trim() === '') return null;
  p = String(p).trim();
  if (ROW_MATCH_CACHE.has(p)) return ROW_MATCH_CACHE.get(p);
  let re = null;
  try {
    if (/\{[A-Za-z_$][\w$]*(?::[\w-]+)?\}/.test(p)) {
      const seen = new Set();
      const src = p.split(/(\{[A-Za-z_$][\w$]*(?::[\w-]+)?\})/).map((x) => {
        if (!/^\{.+\}$/.test(x)) return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        // {part} or {part:format}: int, dec, a digit count (2) or a range (1-2)
        const [name, fmt] = x.slice(1, -1).split(':');
        const body = fmt ? partFormat(fmt) : PART_RE[name] || '.+?';
        if (seen.has(name)) return `(?:${body})`;
        seen.add(name);
        return `(?<${name}>${body})`;
      }).join('');
      re = new RegExp(`^${src}$`);
    } else {
      const sl = p.match(/^\/(.+)\/([a-z]*)$/);
      re = sl ? new RegExp(sl[1], sl[2]) : new RegExp(p);
    }
  } catch (e) {
    ROW_MATCH_ERR.set(p, e.message);
    if (!ROW_EXPR_WARNED.has(p)) { ROW_EXPR_WARNED.add(p); console.warn('nightgraph-card: cannot read pattern', p, e.message); }
    re = null;
  }
  ROW_MATCH_CACHE.set(p, re);
  return re;
}

/** Why a pattern can't be read, or null. */
function rowMatchError(p) {
  if (p == null || String(p).trim() === '') return null;
  return rowMatcher(p) ? null : ROW_MATCH_ERR.get(String(p).trim()) || 'invalid pattern';
}

/** Names a row pattern captures (for the editor's buttons). */
function rowMatchNames(p) {
  const re = rowMatcher(p);
  if (!re) return [];
  const names = [...re.source.matchAll(/\(\?<([A-Za-z_$][\w$]*)>/g)].map((x) => x[1]);
  const groups = new RegExp(re.source + '|').exec('').length - 1;
  return names.length ? names : Array.from({ length: groups }, (_, i) => `g${i + 1}`);
}

/** The text a pattern is matched against in one row: the name (key) of a {key, value} row, else matchKey or the row's time. */
function rowSubject(row, matchKey) {
  if (row != null && typeof row === 'object' && !Array.isArray(row)) {
    return matchKey ? getAttr(row, matchKey) : row.key !== undefined ? row.key : getAttr(row, attrTimeKey(row));
  }
  return Array.isArray(row) ? row[0] : row;
}

/** Every row's match text, for checking and suggesting patterns. */
function rowSubjects(raw, matchKey) {
  raw = parseJsonish(raw);
  if (raw == null || typeof raw !== 'object') return [];
  const rows = Array.isArray(raw) ? raw.map(parseJsonish) : Object.entries(raw).map(([key, value]) => ({ key, value }));
  return rows.map((r) => rowSubject(r, matchKey)).filter((s) => s != null && typeof s !== 'object').map(String);
}

/** The parts a pattern takes out of one text, or null when it doesn't match. */
function matchParts(re, text) {
  const mm = String(text).match(re);
  if (!mm) return null;
  const parts = {};
  if (mm.groups) for (const g of Object.keys(mm.groups)) parts[g] = capturedValue(mm.groups[g]);
  return parts;
}

/** What is wrong with a part, e.g. a minute of 75. Null when it looks right. */
function partProblem(parts) {
  const P = (ks) => { for (const k of ks) if (parts[k] != null && parts[k] !== '') return +parts[k]; return null; };
  const m = P(PART_KEYS.min), s = P(PART_KEYS.sec), h = P(PART_KEYS.hour), mo = P(PART_KEYS.month);
  const d = parts.dd != null ? +parts.dd : parts.d != null ? +parts.d : /^\d{1,2}$/.test(String(parts.day ?? '')) ? +parts.day : null;
  // a minute or second with more parts after it must be below 60; an hour within a day below 24 (or 24 for "end of day")
  if (m != null && m >= 60 && (h != null || s != null)) return { part: 'minute', value: m };
  if (s != null && s >= 60 && (m != null || h != null)) return { part: 'second', value: s };
  if (h != null && h > 24 && parts.date == null && parts.unix == null) return { part: 'hour', value: h };
  if (mo != null && (mo < 1 || mo > 12)) return { part: 'month', value: mo };
  if (parts.date != null) {
    const t = String(parts.date);
    const looks = /\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|[A-Za-z]{3,}\.? \d{1,2}|\d{1,2}\.? [A-Za-z]{3,}/.test(t);
    if (!looks || attrTime(t) == null) return { part: 'date', value: t };
  }
  if (d != null && (d < 1 || d > 31)) return { part: 'day', value: d };
  return null;
}

/** How a pattern fits the texts: how many match, how many of those read as a sensible time, the first problem, the times. */
function patternCheck(subjects, pattern) {
  const re = rowMatcher(pattern);
  const out = { total: subjects.length, matched: 0, good: 0, problem: null, unmatched: [], times: [] };
  if (!re) return out;
  for (const t of subjects) {
    const parts = matchParts(re, t);
    if (!parts) { out.unmatched.push(t); continue; }
    out.matched++;
    const pr = partProblem(parts);
    if (pr) { if (!out.problem) out.problem = { ...pr, text: t }; continue; }
    out.good++;
    const tm = partsTime(parts);
    if (tm != null) out.times.push(tm);
  }
  return out;
}

/** A pattern that reads the time out of these texts, or null when none fits.
 *  Tries the common ways to write a time (with the texts' own prefix and suffix) and keeps the one that reads
 *  the most texts as sensible times, with the most even steps between them. */
function suggestPattern(subjects) {
  const xs = subjects.filter((s) => /\d/.test(s)).slice(0, 500);
  if (xs.length < 2) return null;
  const common = (arr, rev) => {
    const f = (s) => (rev ? [...s].reverse().join('') : s);
    let p = f(arr[0]);
    for (const s of arr) { const t = f(s); let i = 0; while (i < p.length && i < t.length && p[i] === t[i]) i++; p = p.slice(0, i); }
    return rev ? [...p].reverse().join('') : p;
  };
  // the fixed text before the first digit and after the last one
  const pre = common(xs, false).match(/^\D*/)[0].replace(/[{}]/g, '');
  const suf = common(xs, true).match(/\D*$/)[0].replace(/[{}]/g, '');
  const cores = ['{h:dec}', '{h:int}.{m:2}', '{h:int}.{m:int}', '{h:int}:{m:2}', '{h:int}:{m:int}', '{h:int}_{m:int}', '{h:int}-{m:int}', '{h:int},{m:2}',
    '{h:2}{m:2}', '{h:int}:{m:2}:{s:2}', '{h:int}:{m:2} {ampm}', '{h:int}{ampm}',
    '{date} {h:int}:{m:2}', '{date}T{h:int}:{m:2}', '{date} {h:int}:{m:2}:{s:2}', '{date}T{h:int}:{m:2}:{s:2}', '{date}',
    '{y:4}{mo:2}{d:2}{h:2}{m:2}', '{y:4}{mo:2}{d:2}', '{unix}'];
  let best = null;
  cores.forEach((core, order) => {
    const pat = pre + core + (suf && !/ampm/.test(core) ? suf : '');
    const c = patternCheck(xs, pat);
    if (!c.good) return;
    const ts = [...new Set(c.times)].sort((a, b) => a - b);
    const gaps = new Set(ts.slice(1).map((t, i) => Math.round((t - ts[i]) / 1000)));
    const score = [c.good, ts.length, -gaps.size, -order];
    const i = best ? score.findIndex((v, k) => v !== best.score[k]) : -1;
    if (!best || (i >= 0 && score[i] > best.score[i])) best = { pat, score };
  });
  return best && best.score[0] >= Math.max(2, Math.ceil(xs.length / 2)) ? best.pat : null;
}

/** True when a pattern names a time part, so it gives each row's time on its own. */
function patternHasTime(p) {
  const time = new Set(['date', 'unix', 'epoch', ...Object.values(PART_KEYS).flat()]);
  return rowMatchNames(p).some((n) => time.has(n));
}

/** A captured text as a number when it is one ("13.75", "13,75"), else the text. */
function capturedValue(x) {
  if (x == null) return x;
  const t = String(x).trim();
  return /^[-+]?(\d+([.,]\d*)?|[.,]\d+)$/.test(t) ? parseFloat(t.replace(',', '.')) : x;
}

/** A list attribute drawn with the user's own time and value per row.
 *  timeExpr / valueExpr empty mean automatic (a known key; rows without time are laid out by `spacing`). */
function attrCustomSeries(raw, timeExpr, valueExpr, spacing, match, matchKey) {
  raw = parseJsonish(raw);
  if (raw == null || typeof raw !== 'object') return [];
  // a {key: value} object becomes rows of {key, value}
  const rows = (Array.isArray(raw) ? raw : Object.entries(raw).map(([key, value]) => ({ key, value }))).map(parseJsonish);
  const now = Date.now();
  const sp = spacing || { start: now, step: HOUR };
  const base = { now, start: sp.start, today: startOfDay(now), MIN, HOUR, DAY, rows };
  const out = [];
  const re = rowMatcher(match);
  let n = -1;
  rows.forEach((row, ri) => {
    const isObj = row != null && typeof row === 'object' && !Array.isArray(row);
    // optional pattern: rows that don't match are skipped; captured parts become variables
    const parts = {};
    if (re) {
      const subject = rowSubject(row, matchKey);
      const mm = subject == null ? null : String(subject).match(re);
      if (!mm) return;
      if (mm.groups) for (const g of Object.keys(mm.groups)) parts[g] = capturedValue(mm.groups[g]);
      mm.slice(1).forEach((x, gi) => { parts[`g${gi + 1}`] = capturedValue(x); });
      parts.match = mm;
    }
    n++;
    const i = re ? n : ri;
    const vars = { ...base, row, i, value: isObj ? row.value : row, ...parts };
    let t;
    // time parts in the pattern (date, h, m, yyyy…) make the time on their own
    const pt = re ? partsTime(parts) : null;
    if (timeExpr != null && String(timeExpr).trim() !== '') {
      t = attrTime(rowExpr(timeExpr, row, vars));
    } else if (pt != null) {
      t = pt;
    } else {
      const tk = row && typeof row === 'object' && !Array.isArray(row) ? attrTimeKey(row) : null;
      t = tk ? attrTime(getAttr(row, tk)) : Array.isArray(row) ? attrTime(row[0]) : sp.start + i * sp.step;
    }
    let v;
    if (valueExpr != null && String(valueExpr).trim() !== '') {
      const r = rowExpr(valueExpr, row, vars);
      v = typeof r === 'boolean' ? (r ? 1 : 0) : looseNumber(r);
    } else if (row != null && typeof row === 'object') {
      v = Array.isArray(row) ? looseNumber(row[1]) : looseNumber(getAttr(row, attrValueKey(row)));
    } else {
      v = looseNumber(row);
    }
    if (t != null) out.push([t, v]);
  });
  return out.sort((a, b) => a[0] - b[0]);
}

/* ---- data_generator: the user's own JavaScript that returns the points ---- */

const GEN_CACHE = new Map();

/** Run a data generator. The code gets entity, attributes, hass, now, today, start (this hour), MIN, HOUR, DAY
 *  and returns a list of points: [time, value], {time, value}, {x, y} or {t, v}; time as ms, seconds or a date string.
 *  Code without "return" is taken as one expression. Returns {points, error}. */
function runGenerator(code, entity, hass) {
  const src = String(code || '').trim();
  if (!src) return { points: [], error: null };
  let fn = GEN_CACHE.get(src);
  if (fn === undefined) {
    try {
      // eslint-disable-next-line no-new-func
      fn = new Function('entity', 'attributes', 'hass', 'now', 'today', 'start', 'MIN', 'HOUR', 'DAY', /\breturn\b/.test(src) ? src : `return (${src});`);
    } catch (e) {
      return { points: [], error: e.message };
    }
    if (GEN_CACHE.size > 100) GEN_CACHE.clear();
    GEN_CACHE.set(src, fn);
  }
  const now = Date.now();
  let res;
  try {
    res = fn(entity, (entity && entity.attributes) || {}, hass, now, startOfDay(now), rowSpacing().start, MIN, HOUR, DAY);
  } catch (e) {
    return { points: [], error: e.message };
  }
  if (res && !Array.isArray(res) && typeof res === 'object') res = Object.entries(res); // {time: value}
  if (!Array.isArray(res)) return { points: [], error: 'The code must return a list of [time, value].' };
  const out = [];
  for (const p of res) {
    let t;
    let v;
    if (Array.isArray(p)) { t = p[0]; v = p[1]; } else if (p && typeof p === 'object') {
      t = p.time !== undefined ? p.time : p.x !== undefined ? p.x : p.t;
      v = p.value !== undefined ? p.value : p.y !== undefined ? p.y : p.v;
    } else continue;
    const tm = attrTime(t);
    if (tm != null) out.push([tm, typeof v === 'boolean' ? (v ? 1 : 0) : looseNumber(v)]);
  }
  return { points: out.sort((a, b) => a[0] - b[0]), error: null };
}

/** Y axes per unit (axes_by_unit): the first unit gets the left axis, the second the right one,
 *  every further unit an extra axis named after it. `units` holds one entry per entity, null for one with its own axis. */
function unitAxisKeys(units) {
  const seen = new Map();
  return units.map((u) => {
    if (u == null) return null;
    if (!seen.has(u)) seen.set(u, seen.size === 0 ? 'left' : seen.size === 1 ? 'right' : (u || 'no unit'));
    return seen.get(u);
  });
}

function binarySearch(points, t) {
  // index of last point with p[0] <= t, or -1
  let lo = 0;
  let hi = points.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

function easeOutCubic(t) { return 1 - (1 - t) ** 3; }

// ---- engine.js ----
/* ---------------------------------------------------------------------------
 * engine.js — the canvas chart renderer. Written from scratch, no libraries.
 *
 * A model describes what to draw:
 *   kind: 'time' | 'sparkline' | 'gauge' | 'pie' | 'heatmap'
 *   theme: { text, sub, grid, bg, font }
 *   locale, opt (normalized card config), series[], start, end, ...
 * ------------------------------------------------------------------------- */

/** Which Y axis a series uses: 'left' (default), 'right', or the name of an extra axis. */
function axisKeyOf(s) {
  const a = s && s.axis;
  if (a == null || a === '' || a === 'left') return 'left';
  return a === 'right' ? 'right' : String(a);
}

class NGChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0;
    this.h = 0;
    this.model = null;
    this.pointer = null; // {x, y} css px
    this.drag = null; // {x0, x1}
    this.zoom = null; // [t0, t1]
    this.progress = 1;
    this.onZoom = null;
    this.onClickSeries = null;
    this._raf = 0;
    this._hit = null; // layout info from last draw for hit-testing

    this._touches = new Map(); // pointerId -> {x, y} for active touch pointers
    this._pinch = null; // {d0, a, w, tMid}
    this._pan = null; // {x, a, b, moved}
    this._gesture = false; // a multi-touch gesture ran: ignore taps until all fingers are up
    this._lastTap = null; // {t, x, y} for double-tap detection

    canvas._ngChart = this;
    canvas.style.touchAction = 'pan-y';
    canvas.addEventListener('pointermove', (e) => this._onMove(e));
    canvas.addEventListener('pointerdown', (e) => this._onDown(e));
    canvas.addEventListener('pointerup', (e) => this._onUp(e));
    // a finger lifting also "leaves": the tooltip stays until a tap somewhere else
    canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !this.drag && !this._bd && !this._touches.size) { this.pointer = null; this._setCursor(''); this.request(); } });
    const away = (e) => {
      if (!this.pointer || !this.pointer.touch) return;
      if (!this.canvas.isConnected) return;
      if (e.composedPath && e.composedPath().includes(this.canvas)) return;
      this.pointer = null;
      this.request();
    };
    document.addEventListener('pointerdown', away, true);
    canvas.addEventListener('pointercancel', (e) => this._onCancel(e));
    canvas.addEventListener('dblclick', () => this.resetZoom());
    canvas.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });
    NGChart._watchWheel();
  }

  /** Remember when the wheel was last used outside any chart, so an ongoing page
   *  scroll keeps scrolling when a chart slides in under the mouse pointer. */
  static _watchWheel() {
    if (NGChart._wheelWatched) return;
    NGChart._wheelWatched = true;
    NGChart._outsideWheel = 0;
    window.addEventListener('wheel', (e) => {
      const path = e.composedPath ? e.composedPath() : [];
      if (!path.some((n) => n && n._ngChart)) NGChart._outsideWheel = performance.now();
    }, { capture: true, passive: true });
  }

  setSize(w, h) {
    w = Math.max(10, Math.floor(w));
    h = Math.max(10, Math.floor(h));
    const dpr = window.devicePixelRatio || 1;
    if (w === this.w && h === this.h && this._dpr === dpr) return;
    this.w = w;
    this.h = h;
    this._dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.request();
  }

  setModel(model, animate) {
    this.model = model;
    if (animate && model.opt.animate !== false) {
      this.progress = 0;
      this._animStart = performance.now();
    }
    this.request();
  }

  resetZoom() {
    if (!this.zoom) return;
    this.zoom = null;
    if (this.onZoom) this.onZoom(null);
    this.request();
  }

  request() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this.draw();
    });
  }

  destroy() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
  }

  /* ------------------------------ events ------------------------------- */

  _pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, touch: e.pointerType !== 'mouse' };
  }

  /** Can the current chart zoom at point p (css px)? */
  _canZoom(p) {
    const h = this._hit;
    return !!(h && h.kind === 'time' && this.model && this.model.opt.zoom !== false &&
      p.x >= h.plot.l && p.x <= h.plot.r && p.y >= h.plot.t && p.y <= h.plot.b);
  }

  /** The visible time range: [start, end]. */
  _range() {
    return this.zoom ? this.zoom.slice() : [this.model.start, this.model.end];
  }

  /** Set the zoom range, kept inside the chart's full range. Zooming out to the full range resets. */
  _setZoom(a, b) {
    const s = this.model.start;
    const e = this.model.end;
    const full = e - s;
    if (!(full > 0)) return;
    let w = b - a;
    if (w >= full * 0.999) { this.resetZoom(); return; }
    const minW = Math.min(full, Math.max(1000, full / 1e7));
    if (w < minW) {
      const c = (a + b) / 2;
      a = c - minW / 2;
      w = minW;
    }
    a = clamp(a, s, e - w);
    this.zoom = [a, a + w];
    if (this.onZoom) this.onZoom(this.zoom);
    this.request();
  }

  _onWheel(e) {
    const m = this.model;
    const h = this._hit;
    if (!m || !h) return;
    const mode = m.opt.zoom_wheel;
    if (mode === false || mode === 'off' || mode === 'false' || mode === 'never') return;
    if (mode === 'ctrl' && !(e.ctrlKey || e.metaKey)) return;
    const p = this._pos(e);
    if (!this._canZoom(p)) return;
    const now = performance.now();
    // A page scroll is in progress (it started outside the chart): let it continue.
    if (!e.ctrlKey && now - NGChart._outsideWheel < 400) {
      NGChart._outsideWheel = now;
      return;
    }
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.h : 1;
    let dx = e.deltaX * unit;
    let dy = e.deltaY * unit;
    if (e.shiftKey && !dx) { dx = dy; dy = 0; }
    const [a, b] = this._range();
    const w = b - a;
    if (Math.abs(dx) > Math.abs(dy)) {
      // horizontal scroll pans a zoomed chart
      if (!this.zoom) return;
      e.preventDefault();
      const shift = (dx / h.plot.w) * w;
      this._setZoom(a + shift, b + shift);
      return;
    }
    if (!dy) return;
    if (dy > 0 && !this.zoom) return; // fully zoomed out: let the page scroll
    e.preventDefault();
    const f = Math.exp(clamp(dy, -200, 200) * 0.0025);
    const t = a + ((p.x - h.plot.l) / h.plot.w) * w;
    this.pointer = p;
    this._setZoom(t - (t - a) * f, t + (b - t) * f);
  }

  _onCancel(e) {
    this._bd = null;
    this._touches.delete(e.pointerId);
    this._pinch = null;
    this._pan = null;
    if (!this._touches.size) this._gesture = false;
    this.drag = null;
    this.pointer = null;
    this.request();
  }

  /** Start a pinch from the two current touches. */
  _startPinch() {
    const h = this._hit;
    const [p1, p2] = [...this._touches.values()];
    const [a, b] = this._range();
    const mid = (p1.x + p2.x) / 2;
    this._pinch = {
      d0: Math.max(30, Math.abs(p1.x - p2.x)),
      w: b - a,
      tMid: a + ((mid - h.plot.l) / h.plot.w) * (b - a),
    };
    this._pan = null;
    this._gesture = true;
    this.pointer = null;
  }

  _onMove(e) {
    const p = this._pos(e);
    if (this._bd) {
      this._brushMove(p);
      return;
    }
    if (this._brush && !p.touch) {
      if (this._inBrush(p)) {
        const mode = this._brushMode(p);
        this._setCursor(mode === 'l' || mode === 'r' ? 'ew-resize' : mode === 'move' ? 'grab' : 'crosshair');
        if (this.pointer) { this.pointer = null; this.request(); }
        return;
      }
      this._setCursor('');
    }
    if (p.touch && this._touches.has(e.pointerId)) {
      this._touches.set(e.pointerId, p);
      const h = this._hit;
      if (this._pinch && this._touches.size >= 2 && h && h.kind === 'time') {
        const [p1, p2] = [...this._touches.values()];
        const d = Math.max(30, Math.abs(p1.x - p2.x));
        const w = this._pinch.w * (this._pinch.d0 / d);
        const mid = (p1.x + p2.x) / 2;
        const a = this._pinch.tMid - ((mid - h.plot.l) / h.plot.w) * w;
        this._setZoom(a, a + w);
        return;
      }
      if (this._pan && h && h.kind === 'time') {
        const dx = p.x - this._pan.x;
        if (Math.abs(dx) > 6) this._pan.moved = true;
        if (this._pan.moved) {
          const shift = (-dx / h.plot.w) * (this._pan.b - this._pan.a);
          this.pointer = null;
          this._setZoom(this._pan.a + shift, this._pan.b + shift);
          return;
        }
      }
      if (this._gesture) return;
    }
    this.pointer = p;
    if (this.drag) this.drag.x1 = this.pointer.x;
    this.request();
  }

  _onDown(e) {
    const p = this._pos(e);
    if (this._inBrush(p) && (p.touch || e.button === 0)) {
      this._brushDown(e, p);
      return;
    }
    const h = this._hit;
    if (p.touch && h && this._canZoom(p)) {
      this._touches.set(e.pointerId, p);
      try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (this._touches.size === 2) {
        this._startPinch();
        this.request();
        return;
      }
      if (this._touches.size === 1 && this.zoom) {
        const [a, b] = this._range();
        this._pan = { x: p.x, a, b, moved: false };
      }
    }
    if (this._gesture) return;
    this.pointer = p;
    if (!h) return;
    if (h.kind === 'time' && !p.touch && e.button === 0 && this.model.opt.zoom !== false &&
        p.x >= h.plot.l && p.x <= h.plot.r && p.y >= h.plot.t && p.y <= h.plot.b) {
      this.drag = { x0: p.x, x1: p.x };
      try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
    this.request();
  }

  _onUp(e) {
    const p = this._pos(e);
    if (this._bd) {
      this._brushUp(p);
      return;
    }
    const h = this._hit;
    if (p.touch && this._touches.has(e.pointerId)) {
      this._touches.delete(e.pointerId);
      const panned = this._pan && this._pan.moved;
      this._pan = null;
      if (this._touches.size < 2) this._pinch = null;
      if (this._gesture) {
        if (!this._touches.size) this._gesture = false;
        this._lastTap = null;
        return;
      }
      if (panned) {
        this._lastTap = null;
        return;
      }
      // double-tap resets the zoom
      const now = performance.now();
      const lt = this._lastTap;
      if (lt && now - lt.t < 320 && Math.abs(p.x - lt.x) < 30 && Math.abs(p.y - lt.y) < 30) {
        this._lastTap = null;
        this.resetZoom();
        return;
      }
      this._lastTap = { t: now, x: p.x, y: p.y };
    }
    if (this.drag && h && h.kind === 'time') {
      const a = Math.min(this.drag.x0, this.drag.x1);
      const b = Math.max(this.drag.x0, this.drag.x1);
      this.drag = null;
      if (b - a > 8) {
        const t0 = h.tAt(clamp(a, h.plot.l, h.plot.r));
        const t1 = h.tAt(clamp(b, h.plot.l, h.plot.r));
        if (t1 - t0 > 1000) {
          this.zoom = [t0, t1];
          if (this.onZoom) this.onZoom(this.zoom);
        }
      } else if (h.hoverSeries && this.onClickSeries) {
        this.onClickSeries(h.hoverSeries);
      }
    } else if (h && h.hoverSeries && this.onClickSeries && !p.touch) {
      this.onClickSeries(h.hoverSeries);
    }
    this.request();
  }

  /* ------------------------------- draw -------------------------------- */

  draw() {
    const ctx = this.ctx;
    const m = this.model;
    const dpr = this._dpr || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (!m || !this.w || !this.h) return;

    if (this.progress < 1) {
      const dur = m.opt.animation_duration || 700;
      this.progress = clamp((performance.now() - this._animStart) / dur, 0, 1);
      if (this.progress < 1) this.request();
    }
    const p = easeOutCubic(this.progress);
    this._hit = null;
    this._brush = null;
    ctx.font = `12px ${m.theme.font}`;
    ctx.textBaseline = 'middle';
    switch (m.kind) {
      case 'gauge': this._drawGauges(ctx, m, p); break;
      case 'pie': this._drawPie(ctx, m, p); break;
      case 'heatmap': this._drawHeatmap(ctx, m, p); break;
      case 'sparkline': this._drawTime(ctx, m, p, true); break;
      default: this._drawTime(ctx, m, p, false);
    }
  }

  _font(size, weight = 400) {
    return `${weight} ${size}px ${this.model.theme.font}`;
  }

  /* ---------------------------- time chart ----------------------------- */

  _drawTime(ctx, m, prog, spark) {
    const o = m.opt;
    const show = o.show;
    const T = m.theme;
    const W = this.w;
    // optional brush (overview chart) below the main chart, only when enabled
    const brush = !spark && o.brush && o.brush.enabled ? o.brush : null;
    const brushH = brush ? clamp(+brush.height || 60, 24, 400) : 0;
    const BRUSH_GAP = 10;
    const H = brush ? Math.max(40, this.h - brushH - BRUSH_GAP) : this.h;
    const x0 = this.zoom ? this.zoom[0] : m.start;
    const x1 = this.zoom ? this.zoom[1] : m.end;
    const vis = m.series.filter((s) => !s.hidden && s.points.length);
    const bars = vis.filter((s) => s.type === 'bar');
    const stacked = !!o.stacked;

    /* --- y domains --- */
    const axes = {
      left: { key: 'left', min: Infinity, max: -Infinity, used: false, cfg: o.y_axis || {}, side: 'left' },
      right: { key: 'right', min: Infinity, max: -Infinity, used: false, cfg: o.y_axis_right || {}, side: 'right' },
    };
    // extra, named axes ("axis: power"), in the order their series appear
    for (const s of m.series) {
      const k = axisKeyOf(s);
      if (axes[k]) continue;
      const cfg = (o.y_axes && typeof o.y_axes === 'object' && o.y_axes[k]) || {};
      axes[k] = { key: k, min: Infinity, max: -Infinity, used: false, cfg, named: true, side: cfg.side === 'left' || cfg.side === 'right' ? cfg.side : null };
    }
    const stackAcc = {};
    for (const s of vis) {
      const ax = axes[axisKeyOf(s)];
      ax.used = true;
      (ax.series = ax.series || []).push(s);
      const pts = s.points;
      const iStart = Math.max(0, binarySearch(pts, x0));
      for (let i = iStart; i < pts.length; i++) {
        const pt = pts[i];
        if (pt[0] > x1 && !(s.type !== 'bar' && i > 0 && pts[i - 1][0] < x1)) break;
        const v = pt[1];
        if (v == null) continue;
        if (s.type === 'bar' && stacked) {
          const sk = ax.key + (s.compare || '');
          const acc = stackAcc[sk] || (stackAcc[sk] = new Map());
          const cur = acc.get(pt[0]) || [0, 0];
          if (v >= 0) cur[0] += v; else cur[1] += v;
          acc.set(pt[0], cur);
          ax.min = Math.min(ax.min, cur[1]);
          ax.max = Math.max(ax.max, cur[0]);
        } else {
          if (v < ax.min) ax.min = v;
          if (v > ax.max) ax.max = v;
        }
      }
      if (s.type === 'bar' || (s.type === 'area' && o.area_from_zero !== false && !isNum(ax.cfg.min))) {
        ax.min = Math.min(ax.min, 0);
        ax.max = Math.max(ax.max, 0);
      }
    }
    if (show.thresholds && o.thresholds && o.thresholds.length && o.fit_thresholds) {
      for (const th of o.thresholds) {
        axes.left.min = Math.min(axes.left.min, th.value);
        axes.left.max = Math.max(axes.left.max, th.value);
      }
    }
    if (!axes.left.used && !axes.right.used) axes.left.used = true;

    /* --- layout --- */
    const fontPx = pxSize(o.font_size && o.font_size.axis, 11);
    const showX = show.x_axis && !spark;
    const showY = show.y_axis && !spark;
    const top = spark ? Math.min(52, H * 0.45) : 10;
    const bottom = showX ? Math.round(fontPx * 2) : spark ? 2 : 6;
    const plotH = Math.max(10, H - top - bottom);
    const tickCount = Math.max(2, Math.floor(plotH / 42));
    const named = Object.values(axes).filter((a) => a.named && a.used);
    // named axes without a side go to the side with fewer axes (right on a tie)
    for (const a of named) {
      if (a.side) continue;
      const n = (sd) => Object.values(axes).filter((b) => b.used && b.side === sd).length;
      a.side = n('left') < n('right') ? 'left' : 'right';
    }
    // with several axes, each one gets a title (its label or unit) in its series' color
    const multi = named.length > 0 && !spark;
    for (const k of Object.keys(axes)) {
      const ax = axes[k];
      if (!ax.used) continue;
      const own = (ax.series || []).filter((x, i, l) => !x.compare || l.every((y) => y.compare));
      ax.color = own.length && own.every((x) => x.color === own[0].color) ? own[0].color : null;
      ax.title = multi ? String(ax.cfg.label != null ? ax.cfg.label : ax.cfg.unit || (own[0] && own[0].unit) || (ax.named ? k : '')) : '';
      let mn = ax.min;
      let mx = ax.max;
      if (!isFinite(mn)) { mn = 0; mx = 1; }
      if (spark) {
        const pad = (mx - mn) * 0.08 || 1;
        ax.min = isNum(ax.cfg.min) ? ax.cfg.min : mn - (mn === 0 ? 0 : pad);
        ax.max = isNum(ax.cfg.max) ? ax.cfg.max : mx + pad;
        ax.ticks = [];
        ax.step = 1;
      } else {
        const nt = niceTicks(mn, mx, tickCount, ax.cfg.min, ax.cfg.max);
        Object.assign(ax, nt);
      }
      if (ax.max === ax.min) ax.max = ax.min + 1;
      ctx.font = this._font(fontPx);
      const unit = ax.cfg.unit ? ' ' + ax.cfg.unit : '';
      ax.labels = ax.ticks.map((v) => fmtTick(v, ax.step, m.locale, ax.cfg.decimals) + unit);
      ax.width = showY ? Math.ceil(Math.max(0, ...ax.labels.map((l) => ctx.measureText(l).width))) + 10 : 0;
      if (showY && ax.title) {
        ctx.font = this._font(10, 600);
        ax.width = Math.max(ax.width, Math.ceil(ctx.measureText(ax.title).width) + 6);
      }
    }
    // stack the axes on each side, the main left / right axis innermost
    const sideAxes = (sd) => [axes[sd]].concat(named.filter((a) => a.side === sd)).filter((a) => a.used && a.side === sd);
    const leftAxes = sideAxes('left');
    const rightAxes = sideAxes('right');
    const sideW = (list) => list.reduce((acc, a) => acc + a.width + 4, 0);
    const plot = {
      l: leftAxes.length && showY ? sideW(leftAxes) : spark ? 0 : 6,
      r: W - (rightAxes.length && showY ? sideW(rightAxes) : spark ? 0 : 6),
      t: top + (multi && showY ? 12 : 0),
      b: top + plotH,
    };
    {
      let off = 0;
      for (const a of leftAxes) { a.x = plot.l - off - 6; off += a.width + 4; }
      off = 0;
      for (const a of rightAxes) { a.x = plot.r + off + 6; off += a.width + 4; }
    }
    plot.w = Math.max(1, plot.r - plot.l);
    plot.h = plot.b - plot.t;
    const X = (t) => plot.l + ((t - x0) / (x1 - x0)) * plot.w;
    const tAt = (x) => x0 + ((x - plot.l) / plot.w) * (x1 - x0);
    const Y = (ax, v) => plot.b - ((v - ax.min) / (ax.max - ax.min)) * plot.h;
    const axOf = (s) => axes[axisKeyOf(s)];

    /* --- grid --- */
    const gridAx = axes.left.used ? axes.left : axes.right.used ? axes.right : named[0] || axes.left;
    // x labels: about one per 56 px, or what x_axis.density / x_axis.interval ask for
    const xo = (o.x_axis && typeof o.x_axis === 'object') ? o.x_axis : {};
    const xPx = ({ fewer: 90, more: 36, most: 24 }[xo.density] || 56) * Math.max(1, fontPx / 11);
    const tt = timeTicks(x0, x1, Math.max(2, Math.floor(plot.w / xPx)), { step: parseDuration(xo.interval) || 0, fine: xo.density === 'more' || xo.density === 'most' });
    if (show.grid && !spark) {
      ctx.strokeStyle = T.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const v of gridAx.ticks) {
        const y = Math.round(Y(gridAx, v)) + 0.5;
        ctx.moveTo(plot.l, y);
        ctx.lineTo(plot.r, y);
      }
      ctx.stroke();
      if (o.grid_vertical !== false) {
        ctx.save();
        ctx.strokeStyle = rgba(T.grid, 0.5);
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        for (const t of tt.ticks) {
          const x = Math.round(X(t)) + 0.5;
          ctx.moveTo(x, plot.t);
          ctx.lineTo(x, plot.b);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    /* --- threshold bands --- */
    const ths = (o.thresholds || []).filter((t) => isNum(t.value)).sort((a, b) => a.value - b.value);
    if (ths.length && show.threshold_bands && axes.left.used) {
      const ax = axes.left;
      for (const [a, b, th] of thresholdSpans(ths, ax.min, ax.max)) {
        if (!th) continue;
        const yA = clamp(Y(ax, a), plot.t, plot.b);
        const yB = clamp(Y(ax, b), plot.t, plot.b);
        ctx.fillStyle = rgba(th.color, 0.08);
        ctx.fillRect(plot.l, yB, plot.w, yA - yB);
      }
    }

    // Vertical gradient with hard color changes at the threshold values (above or below).
    const thGradient = (ax, base, alphaTop, alphaBottom, strength = 1) => {
      const g = ctx.createLinearGradient(0, plot.b, 0, plot.t);
      const range = ax.max - ax.min || 1;
      const al = (f) => (alphaBottom == null ? 1 : alphaBottom + (alphaTop - alphaBottom) * f);
      const colOf = (th) => (!th ? base : strength >= 1 ? th.color : mixColor(base, th.color, strength));
      const spans = thresholdSpans(ths, ax.min, ax.max);
      if (!spans.length) spans.push([ax.min, ax.max, thresholdMatch(ths, ax.min)]);
      for (const [a, b, th] of spans) {
        const fa = clamp((a - ax.min) / range, 0, 1);
        const fb = clamp((b - ax.min) / range, 0, 1);
        const col = colOf(th);
        g.addColorStop(fa, rgba(col, al(fa)));
        g.addColorStop(fb, rgba(col, al(fb)));
      }
      return g;
    };
    // Same bands for the outline style: threshold color (alpha = strength) inside a threshold, transparent outside.
    const thOutlineGradient = (ax, strength = 1) => {
      const g = ctx.createLinearGradient(0, plot.b, 0, plot.t);
      const range = ax.max - ax.min || 1;
      const spans = thresholdSpans(ths, ax.min, ax.max);
      if (!spans.length) spans.push([ax.min, ax.max, thresholdMatch(ths, ax.min)]);
      for (const [a, b, th] of spans) {
        const col = th ? rgba(th.color, strength) : 'rgba(0,0,0,0)';
        g.addColorStop(clamp((a - ax.min) / range, 0, 1), col);
        g.addColorStop(clamp((b - ax.min) / range, 0, 1), col);
      }
      return g;
    };

    /* --- clip for animation --- */
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.l - 2, plot.t - 6, (plot.w + 4) * (bars.length && bars.length === vis.length ? 1 : prog), plot.h + 12);
    ctx.clip();

    /* --- bars --- */
    const hoverT = this.pointer && this.pointer.x >= plot.l && this.pointer.x <= plot.r ? tAt(this.pointer.x) : null;
    let hoverBucket = null;
    if (bars.length) {
      // stacked: one stack for the period shown and one for each comparison period
      const stacks = [...new Set(bars.map((s) => s.compare || ''))];
      const nGroups = stacked ? stacks.length : bars.length;
      const acc = new Map();
      bars.forEach((s, gi) => {
        const ax = axOf(s);
        const base = Y(ax, clamp(0, ax.min, ax.max));
        for (const pt of s.points) {
          const [ts, v] = pt;
          const te = pt[2] || ts + (m.bucketMs || HOUR);
          if (te < x0 || ts > x1 || v == null) continue;
          const px0 = X(ts);
          const px1 = X(te);
          const slot = px1 - px0;
          const inner = slot * (o.bar_width != null ? clamp(o.bar_width, 0.05, 1) : 0.78);
          const bw = Math.max(1, inner / nGroups - (nGroups > 1 && inner / nGroups > 4 ? 1 : 0));
          const bx = px0 + (slot - inner) / 2 + (stacked ? stacks.indexOf(s.compare || '') : gi) * (inner / nGroups);
          let yFrom = base;
          let yTo;
          const vv = v * prog;
          if (stacked) {
            const key = s.axis + ':' + ts + (s.compare || '');
            const cur = acc.get(key) || [0, 0];
            const from = v >= 0 ? cur[0] : cur[1];
            yFrom = Y(ax, from);
            yTo = Y(ax, from + vv);
            if (v >= 0) cur[0] += vv; else cur[1] += vv;
            acc.set(key, cur);
          } else {
            yTo = Y(ax, vv);
          }
          const hovered = hoverT != null && hoverT >= ts && hoverT < te;
          if (hovered) hoverBucket = [ts, te];
          let col = s.color;
          const barTh = !s.compare && o.color_by_threshold && ths.length && ax === axes.left;
          const outlineTh = barTh && s.thStyle === 'outline' ? thresholdMatch(ths, v) : null;
          if (barTh && s.thStyle !== 'outline') col = thresholdColor(ths, v, s.color, s.thStrength);
          const yTop = Math.min(yFrom, yTo);
          const hgt = Math.abs(yTo - yFrom);
          const g = ctx.createLinearGradient(0, yTop, 0, yTop + Math.max(1, hgt));
          const a = hoverT != null && !hovered ? 0.55 : 0.95;
          g.addColorStop(0, rgba(col, a));
          g.addColorStop(1, rgba(col, a * (o.bar_gradient === false ? 1 : 0.6)));
          ctx.fillStyle = g;
          const r = o.bar_radius != null ? +o.bar_radius : Math.min(4, bw / 3);
          roundRect(ctx, bx, yTop, bw, hgt, v >= 0 ? [r, r, 0, 0] : [0, 0, r, r]);
          ctx.fill();
          if (outlineTh && hgt > 0) {
            const ow = Math.min(s.thOutlineWidth, bw / 3);
            ctx.lineWidth = ow;
            ctx.strokeStyle = rgba(outlineTh.color, s.thStrength);
            roundRect(ctx, bx + ow / 2, yTop + ow / 2, Math.max(0.5, bw - ow), Math.max(0.5, hgt - ow), v >= 0 ? [r, r, 0, 0] : [0, 0, r, r]);
            ctx.stroke();
          }
        }
      });
    }

    /* --- lines / areas --- */
    // comparison periods go underneath
    const lineSeries = vis.filter((s) => s.type !== 'bar').sort((a, b) => !!b.compare - !!a.compare);
    for (const s of lineSeries) {
      const ax = axOf(s);
      const segs = this._segments(s, X, (v) => Y(ax, v), x0, x1, plot);
      const curve = s.curve || 'smooth';
      const lw = s.lineWidth != null ? +s.lineWidth : 2;
      const anyTh = !s.compare && o.color_by_threshold && ths.length && ax === axes.left;
      const outline = anyTh && s.thStyle === 'outline';
      const useTh = anyTh && !outline;
      if (s.type === 'area' || s.fillOpacity > 0) {
        const fo = s.fillOpacity != null ? +s.fillOpacity : 0.3;
        const baseY = Y(ax, clamp(0, ax.min, ax.max));
        let fill;
        if (useTh) fill = thGradient(ax, s.color, fo, fo * 0.1, s.thStrength);
        else {
          fill = ctx.createLinearGradient(0, plot.t, 0, plot.b);
          fill.addColorStop(0, rgba(s.color, fo));
          fill.addColorStop(1, rgba(s.color, o.area_gradient === false ? fo : fo * 0.05));
        }
        ctx.fillStyle = fill;
        for (const seg of segs) {
          if (seg.length < 2) continue;
          ctx.beginPath();
          tracePath(ctx, seg, curve, true);
          ctx.lineTo(seg[seg.length - 1][0], baseY);
          ctx.lineTo(seg[0][0], baseY);
          ctx.closePath();
          ctx.fill();
        }
      }
      if (lw > 0 && outline) {
        // outline style: a wider stroke in the threshold color underneath the line
        ctx.save();
        ctx.lineWidth = lw + 2 * s.thOutlineWidth;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.strokeStyle = thOutlineGradient(ax, s.thStrength);
        if (s.dash) ctx.setLineDash(String(s.dash).split(/[ ,]+/).map(Number));
        for (const seg of segs) {
          if (seg.length < 2) continue;
          ctx.beginPath();
          tracePath(ctx, seg, curve, true);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (lw > 0) {
        ctx.save();
        ctx.lineWidth = lw;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.strokeStyle = useTh ? thGradient(ax, s.color, undefined, undefined, s.thStrength) : s.color;
        if (s.dash) ctx.setLineDash(String(s.dash).split(/[ ,]+/).map(Number));
        if (show.glow) { ctx.shadowColor = rgba(s.color, 0.8); ctx.shadowBlur = 10; }
        for (const seg of segs) {
          ctx.beginPath();
          if (seg.length === 1) {
            ctx.arc(seg[0][0], seg[0][1], lw, 0, Math.PI * 2);
            ctx.fillStyle = s.color;
            ctx.fill();
            continue;
          }
          tracePath(ctx, seg, curve, true);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (s.showPoints || (show.points && s.showPoints !== false)) {
        ctx.fillStyle = T.bg;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = Math.max(1.5, lw * 0.75);
        for (const seg of segs) {
          if (seg.length > plot.w / 4) continue;
          for (const [px, py, real] of seg) {
            if (!real) continue;
            ctx.beginPath();
            ctx.arc(px, py, Math.max(2.5, lw * 1.2), 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
      }
    }
    ctx.restore();

    /* --- "now" marker (only set when the chart shows future values) --- */
    if (m.nowLine && m.nowLine > x0 && m.nowLine < x1) {
      const nx = Math.round(X(m.nowLine)) + 0.5;
      ctx.save();
      ctx.strokeStyle = rgba(T.sub, 0.7);
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(nx, plot.t);
      ctx.lineTo(nx, plot.b);
      ctx.stroke();
      if (!spark) {
        ctx.setLineDash([]);
        ctx.font = this._font(10, 600);
        ctx.fillStyle = T.sub;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText('now', nx + 4, plot.t + 2);
      }
      ctx.restore();
    }

    /* --- threshold lines --- */
    if (ths.length && show.thresholds && axes.left.used && !spark) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1;
      ctx.font = this._font(10, 600);
      for (const th of ths) {
        if (th.value < axes.left.min || th.value > axes.left.max) continue;
        const y = Math.round(Y(axes.left, th.value)) + 0.5;
        ctx.strokeStyle = rgba(th.color, 0.85);
        ctx.beginPath();
        ctx.moveTo(plot.l, y);
        ctx.lineTo(plot.r, y);
        ctx.stroke();
        if (th.label) {
          ctx.fillStyle = th.color;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'bottom';
          ctx.fillText(th.direction === 'below' ? '▼ ' + th.label : th.label, plot.r - 4, y - 2);
        }
      }
      ctx.restore();
    }

    /* --- min / max / average annotations --- */
    if ((show.average || m.series.some((s) => s.minMax && s.minMax !== 'none')) && prog >= 1 && !spark) {
      ctx.font = this._font(10, 600);
      for (const s of lineSeries.concat(bars)) {
        if (s.compare) continue;
        const ax = axOf(s);
        let mn = null;
        let mx = null;
        let sum = 0;
        let n = 0;
        for (const pt of s.points) {
          if (pt[0] < x0 || pt[0] > x1 || pt[1] == null) continue;
          if (!mn || pt[1] < mn[1]) mn = pt;
          if (!mx || pt[1] > mx[1]) mx = pt;
          sum += pt[1];
          n++;
        }
        if (!n) continue;
        const unit = s.unit ? ' ' + s.unit : '';
        if (show.average) {
          const avg = sum / n;
          const y = Math.round(Y(ax, avg)) + 0.5;
          ctx.save();
          ctx.strokeStyle = rgba(s.color, 0.7);
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(plot.l, y);
          ctx.lineTo(plot.r, y);
          ctx.stroke();
          ctx.restore();
          this._badge(ctx, plot.l + 4, y, 'ø ' + fmtNum(avg, s.decimals, m.locale) + unit, s.color, 'left', plot);
        }
        const mm = s.minMax || (show.min_max ? 'both' : 'none');
        if (mm !== 'none') {
          for (const [pt, up] of [[mx, true], [mn, false]]) {
            if (mm !== 'both' && mm !== (up ? 'max' : 'min')) continue;
            const bx = s.type === 'bar' ? (X(pt[0]) + X(pt[2] || pt[0])) / 2 : X(pt[0]);
            const by = Y(ax, pt[1]);
            ctx.fillStyle = s.color;
            ctx.beginPath();
            ctx.arc(bx, by, 3, 0, Math.PI * 2);
            ctx.fill();
            this._badge(ctx, bx, by + (up ? -11 : 11), fmtNum(pt[1], s.decimals, m.locale) + unit, s.color, 'center', plot);
          }
        }
      }
    }

    /* --- axes labels --- */
    ctx.font = this._font(fontPx);
    ctx.fillStyle = T.sub;
    if (showY) {
      ctx.textBaseline = 'middle';
      for (const ax of leftAxes.concat(rightAxes)) {
        ctx.font = this._font(fontPx);
        ctx.textBaseline = 'middle';
        ctx.textAlign = ax.side === 'left' ? 'right' : 'left';
        ctx.fillStyle = multi && ax.color ? ax.color : T.sub;
        ax.ticks.forEach((v, i) => {
          const y = Y(ax, v);
          if (y < 4 || y > H - 4) return;
          ctx.fillText(ax.labels[i], ax.x, y);
        });
        if (ax.title) {
          ctx.font = this._font(10, 600);
          ctx.textBaseline = 'top';
          ctx.fillText(ax.title, ax.x, 1);
        }
      }
      ctx.font = this._font(fontPx);
      ctx.fillStyle = T.sub;
    }
    if (showX) {
      ctx.textBaseline = 'top';
      ctx.textAlign = 'center';
      let lastR = -Infinity;
      for (const t of tt.ticks) {
        const x = X(t);
        const label = fmtTimeTick(t, tt.unit, m.locale);
        const w = ctx.measureText(label).width;
        if (x - w / 2 < lastR + 6 || x - w / 2 < 0 || x + w / 2 > W) continue;
        ctx.fillText(label, x, plot.b + 6);
        lastR = x + w / 2;
      }
    }

    /* --- sparkline header value --- */
    if (spark && vis.length) {
      const s = vis.find((x) => !x.compare) || vis[0];
      const last = s.current != null ? s.current : lastValue(s.points);
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillStyle = T.text;
      const big = clamp(top * 0.62, 16, 34);
      ctx.font = this._font(big, 600);
      const txt = fmtNum(last, s.decimals, m.locale);
      ctx.fillText(txt, 4, big * 0.95);
      const tw = ctx.measureText(txt).width;
      ctx.font = this._font(Math.max(11, big * 0.45));
      ctx.fillStyle = T.sub;
      if (s.unit) ctx.fillText(s.unit, 8 + tw, big * 0.95);
      if (vis.length > 1) {
        ctx.textAlign = 'right';
        ctx.font = this._font(11);
        let xx = W - 4;
        for (let i = vis.length - 1; i >= 1; i--) {
          const ss = vis[i];
          if (ss.compare || ss === s) continue;
          const lbl = fmtNum(ss.current != null ? ss.current : lastValue(ss.points), ss.decimals, m.locale) + (ss.unit ? ' ' + ss.unit : '');
          ctx.fillStyle = ss.color;
          ctx.fillText(lbl, xx, 14);
          xx -= ctx.measureText(lbl).width + 12;
        }
      }
    }

    /* --- brush --- */
    if (brush) this._drawBrush(ctx, m, plot, H + BRUSH_GAP, this.h - H - BRUSH_GAP);

    /* --- hover --- */
    const hit = { kind: 'time', plot, tAt, hoverSeries: null };
    this._hit = hit;
    if (this.drag) {
      const a = clamp(Math.min(this.drag.x0, this.drag.x1), plot.l, plot.r);
      const b = clamp(Math.max(this.drag.x0, this.drag.x1), plot.l, plot.r);
      ctx.fillStyle = rgba(T.text, 0.08);
      ctx.fillRect(a, plot.t, b - a, plot.h);
      ctx.strokeStyle = rgba(T.text, 0.35);
      ctx.strokeRect(a + 0.5, plot.t + 0.5, b - a, plot.h);
      return;
    }
    if (hoverT == null || show.tooltip === false || prog < 1 || !this.pointer || this.pointer.y < 0 || this.pointer.y > H) return;

    const items = [];
    let hx = this.pointer.x;
    let headerT = hoverT;
    // zoomed in to a few minutes: show seconds too
    let headerUnit = x1 - x0 <= 15 * MIN ? 'sec' : 'time';
    if (hoverBucket) {
      hx = (X(hoverBucket[0]) + X(hoverBucket[1])) / 2;
      headerT = hoverBucket[0];
      headerUnit = m.bucketUnit || 'time';
    }
    for (const s of vis) {
      let pt = null;
      if (s.type === 'bar') {
        if (!hoverBucket) continue;
        pt = s.points.find((p) => p[0] === hoverBucket[0]);
        if (!pt) continue;
      } else {
        const t = hoverBucket ? hoverBucket[0] + (hoverBucket[1] - hoverBucket[0]) / 2 : hoverT;
        const pts = s.points;
        if (s.compare) {
          // another period's points are never at the exact same time: read its line at the pointer
          const v = valueAt(pts, t, s.curve === 'step');
          if (v != null) items.push({ s, pt: [t, v] });
          continue;
        }
        // no value at this time: before the series starts, after it ends, or inside a gap
        const slack = 4 * (x1 - x0) / plot.w;
        if (!pts.length || t < pts[0][0] - slack || t > pts[pts.length - 1][0] + slack) continue;
        const i = binarySearch(pts, t);
        const a = pts[i];
        const b = pts[i + 1];
        if (a && a[1] == null && !(b && b[0] - t <= slack)) continue;
        if (s.curve === 'step' || hoverBucket) pt = a || (b && b[0] - t <= slack ? b : null);
        else pt = !a ? b : !b ? a : t - a[0] < b[0] - t ? a : b;
        if (!pt || pt[0] > x1) continue;
      }
      if (!pt || pt[1] == null) continue;
      items.push({ s, pt });
    }
    // only values at the hovered time: snap to the data point nearest the pointer, and leave out entities
    // with no point there (a step line holds its value, so it has one). tooltip_match: nearest = every
    // entity's nearest point, as before 1.8.10.
    if (!hoverBucket && items.length && String(o.tooltip_match || 'time').toLowerCase() !== 'nearest') {
      const px = (it) => X(it.pt[0]);
      let ref = null;
      for (const it of items) {
        if (it.s.type === 'bar' || it.s.curve === 'step' || it.s.compare) continue;
        const dx = Math.abs(px(it) - this.pointer.x);
        const dy = Math.abs(Y(axOf(it.s), it.pt[1]) - this.pointer.y);
        if (!ref || dx < ref.dx - 0.5 || (Math.abs(dx - ref.dx) <= 0.5 && dy < ref.dy)) ref = { it, dx, dy };
      }
      if (ref) {
        const rx = px(ref.it);
        const rt = ref.it.pt[0];
        const kept = [];
        for (const it of items) {
          if (it.s.compare && it.s.type !== 'bar') {
            const v = valueAt(it.s.points, rt, it.s.curve === 'step');
            if (v != null) kept.push({ s: it.s, pt: [rt, v] });
            continue;
          }
          if (it.s.type === 'bar' || it.s.curve === 'step' || it === ref.it) { kept.push(it); continue; }
          // this entity's own point nearest the snapped time, if it is close enough to count as "at that time"
          const pts = it.s.points;
          const i = binarySearch(pts, rt);
          const c = [pts[i], pts[i + 1]].filter((p) => p && p[1] != null && Math.abs(X(p[0]) - rx) <= 6)
            .sort((p, q) => Math.abs(p[0] - rt) - Math.abs(q[0] - rt))[0];
          if (c) kept.push({ s: it.s, pt: c });
        }
        items.length = 0;
        items.push(...kept);
        hx = rx;
        headerT = ref.it.pt[0];
      }
    }
    if (!items.length) return;
    ctx.save();
    ctx.strokeStyle = rgba(T.text, 0.3);
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.round(hx) + 0.5, plot.t);
    ctx.lineTo(Math.round(hx) + 0.5, plot.b);
    ctx.stroke();
    ctx.restore();
    let nearest = null;
    for (const it of items) {
      if (it.s.type === 'bar') continue;
      const ax = axOf(it.s);
      const px = it.s.curve === 'step' || hoverBucket ? hx : X(it.pt[0]);
      const py = Y(ax, it.pt[1]);
      if (py < plot.t - 2 || py > plot.b + 2) continue;
      ctx.beginPath();
      ctx.arc(px, py, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = T.bg;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = it.s.color;
      ctx.stroke();
      const d = Math.abs(py - this.pointer.y);
      if (!nearest || d < nearest.d) nearest = { d, s: it.s };
    }
    hit.hoverSeries = nearest && nearest.d < 24 ? nearest.s : null;
    if (!hoverBucket && items.length === 1) headerT = items[0].pt[0];
    const rows = items.map((it) => ({
      color: it.s.color,
      label: it.s.name,
      value: fmtNum(it.pt[1], it.s.decimals, m.locale) + (it.s.unit ? ' ' + it.s.unit : ''),
    }));
    if (stacked && bars.filter((s) => !s.compare).length > 1 && hoverBucket && items.some((i) => i.s.type === 'bar' && !i.s.compare)) {
      const tot = items.filter((i) => i.s.type === 'bar' && !i.s.compare).reduce((a, i) => a + i.pt[1], 0);
      rows.push({ label: 'Total', value: fmtNum(tot, items[0].s.decimals, m.locale) + (bars[0].unit ? ' ' + bars[0].unit : ''), bold: true });
    }
    this._tooltip(ctx, hx, this.pointer.y, fmtDateTime(headerT, m.locale, headerUnit), rows);
  }

  /** Turn series points into pixel segments split at gaps, with min/max decimation. */
  /* ------------------------------- brush ------------------------------- */

  /** Map between time and x inside the brush (always the full range). */
  _brushX(t) {
    const b = this._brush;
    const m = this.model;
    return b.l + ((t - m.start) / (m.end - m.start || 1)) * b.w;
  }

  _brushT(x) {
    const b = this._brush;
    const m = this.model;
    return m.start + ((clamp(x, b.l, b.r) - b.l) / b.w) * (m.end - m.start);
  }

  /** Overview of the full range below the main chart, with the visible window marked. */
  _drawBrush(ctx, m, plot, by, bh) {
    if (!(m.end > m.start) || bh < 10) return;
    const T = m.theme;
    const b = { l: plot.l, r: plot.r, w: plot.w, t: by, b: by + bh, h: bh };
    this._brush = b;
    const s0 = m.start;
    const s1 = m.end;
    const series = m.series.filter((s) => !s.hidden && s.points.length && s.inBrush !== false);

    ctx.save();
    roundRect(ctx, b.l, b.t, b.w, b.h, 4);
    ctx.fillStyle = rgba(T.grid, 0.25);
    ctx.fill();
    ctx.clip();

    // y domain per axis over the full range
    const dom = {};
    for (const s of series) {
      const k = axisKeyOf(s);
      const d = dom[k] || (dom[k] = { min: Infinity, max: -Infinity });
      for (const p of s.points) {
        const v = p[1];
        if (v == null || p[0] < s0 || p[0] > s1) continue;
        if (v < d.min) d.min = v;
        if (v > d.max) d.max = v;
      }
      if (s.type === 'bar' || s.type === 'area') {
        d.min = Math.min(d.min, 0);
        d.max = Math.max(d.max, 0);
      }
    }
    for (const d of Object.values(dom)) {
      if (!isFinite(d.min)) { d.min = 0; d.max = 1; }
      if (d.max === d.min) d.max = d.min + 1;
      const pad = (d.max - d.min) * 0.08;
      if (d.min !== 0) d.min -= pad;
      d.max += pad;
    }
    const BX = (t) => b.l + ((t - s0) / (s1 - s0)) * b.w;
    const BY = (s, v) => {
      const d = dom[axisKeyOf(s)];
      return b.b - 3 - ((v - d.min) / (d.max - d.min)) * (b.h - 6);
    };

    for (const s of series) {
      if (s.type === 'bar') {
        ctx.fillStyle = rgba(s.color, 0.6);
        const y0 = BY(s, clamp(0, dom[axisKeyOf(s)].min, Infinity));
        for (const p of s.points) {
          if (p[1] == null) continue;
          const xa = BX(p[0]);
          const xb = BX(p[2] || p[0] + (m.bucketMs || HOUR));
          const y = BY(s, p[1]);
          ctx.fillRect(xa, Math.min(y, y0), Math.max(1, xb - xa - 1), Math.abs(y0 - y));
        }
        continue;
      }
      const segs = this._segments(s, BX, (v) => BY(s, v), s0, s1, b);
      ctx.lineJoin = 'round';
      if (s.type === 'area' || s.fillOpacity > 0) {
        ctx.fillStyle = rgba(s.color, 0.15);
        for (const seg of segs) {
          if (seg.length < 2) continue;
          ctx.beginPath();
          tracePath(ctx, seg, s.curve || 'smooth', true);
          ctx.lineTo(seg[seg.length - 1][0], b.b);
          ctx.lineTo(seg[0][0], b.b);
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.strokeStyle = rgba(s.color, 0.9);
      ctx.lineWidth = 1.25;
      for (const seg of segs) {
        if (seg.length < 2) continue;
        ctx.beginPath();
        tracePath(ctx, seg, s.curve || 'smooth', true);
        ctx.stroke();
      }
    }

    // dim outside the visible window
    const [a, z] = this.zoom || [s0, s1];
    const xa = clamp(BX(a), b.l, b.r);
    const xz = clamp(BX(z), b.l, b.r);
    ctx.fillStyle = rgba(T.bg, 0.65);
    if (xa > b.l) ctx.fillRect(b.l, b.t, xa - b.l, b.h);
    if (xz < b.r) ctx.fillRect(xz, b.t, b.r - xz, b.h);
    ctx.restore();

    // window frame and handles
    ctx.save();
    ctx.strokeStyle = rgba(T.text, this.zoom ? 0.6 : 0.25);
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(xa) + 0.5, b.t + 0.5, Math.max(1, Math.round(xz - xa) - 1), b.h - 1);
    const hh = Math.min(22, b.h - 8);
    ctx.fillStyle = rgba(T.text, 0.85);
    for (const x of [xa, xz]) {
      roundRect(ctx, x - 3, b.t + (b.h - hh) / 2, 6, hh, 3);
      ctx.fill();
    }
    ctx.restore();
  }

  _inBrush(p) {
    const b = this._brush;
    return !!(b && p.x >= b.l - 10 && p.x <= b.r + 10 && p.y >= b.t && p.y <= b.b);
  }

  /** What a press at p would do in the brush: 'l' / 'r' (resize), 'move' or 'new'. */
  _brushMode(p) {
    const [a, z] = this._range();
    const xa = this._brushX(a);
    const xz = this._brushX(z);
    const tol = p.touch ? 14 : 7;
    const dl = Math.abs(p.x - xa);
    const dr = Math.abs(p.x - xz);
    if (dl <= tol || dr <= tol) return dl < dr ? 'l' : 'r';
    if (this.zoom && p.x > xa && p.x < xz) return 'move';
    return 'new';
  }

  _brushDown(e, p) {
    const [a, z] = this._range();
    this._bd = { mode: this._brushMode(p), x0: p.x, a, z, moved: false };
    this.pointer = null;
    try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    this.request();
  }

  _brushMove(p) {
    const bd = this._bd;
    const b = this._brush;
    if (!b) return;
    if (Math.abs(p.x - bd.x0) > 3) bd.moved = true;
    if (!bd.moved) return;
    const m = this.model;
    const minW = Math.min(m.end - m.start, Math.max(1000, (m.end - m.start) / 1e7));
    const t = this._brushT(p.x);
    if (bd.mode === 'move') {
      const shift = ((p.x - bd.x0) / b.w) * (m.end - m.start);
      this._setZoom(bd.a + shift, bd.z + shift);
    } else if (bd.mode === 'l') {
      this._setZoom(Math.min(t, bd.z - minW), bd.z);
    } else if (bd.mode === 'r') {
      this._setZoom(bd.a, Math.max(t, bd.a + minW));
    } else {
      const t0 = this._brushT(bd.x0);
      if (Math.abs(t - t0) >= minW) this._setZoom(Math.min(t, t0), Math.max(t, t0));
    }
  }

  _brushUp(p) {
    const bd = this._bd;
    this._bd = null;
    if (!bd.moved && this.zoom && (bd.mode === 'new' || bd.mode === 'move') && this._brush) {
      // click: center the current window on the clicked time
      const w = bd.z - bd.a;
      const t = this._brushT(p.x);
      this._setZoom(t - w / 2, t + w / 2);
    }
    this.request();
  }

  _setCursor(c) {
    if (this._cursor === c) return;
    this._cursor = c;
    this.canvas.style.cursor = c;
  }

  _segments(s, X, Y, x0, x1, plot) {
    const pts = s.points;
    const segs = [];
    let seg = [];
    let i = Math.max(0, binarySearch(pts, x0));
    const step = s.curve === 'step';
    const decimate = pts.length > plot.w * 2;
    let bucketX = null;
    let bMin = null;
    let bMax = null;
    let bFirst = null;
    let bLast = null;
    const flush = () => {
      if (bucketX == null) return;
      const list = [bFirst];
      const mid = bMin[2] < bMax[2] ? [bMin, bMax] : [bMax, bMin];
      for (const p of mid) if (p !== list[list.length - 1]) list.push(p);
      if (bLast !== list[list.length - 1]) list.push(bLast);
      for (const p of list) seg.push([p[0], p[1], true]);
      bucketX = null;
    };
    for (; i < pts.length; i++) {
      const [t, v] = pts[i];
      if (v == null) {
        flush();
        if (seg.length) segs.push(seg);
        seg = [];
        if (t > x1) break;
        continue;
      }
      const x = X(t);
      const y = Y(v);
      if (decimate) {
        const bx = Math.round(x);
        if (bx !== bucketX) {
          flush();
          bucketX = bx;
          bMin = bMax = bFirst = bLast = [x, y, i];
        } else {
          const p = [x, y, i];
          if (y < bMin[1]) bMin = p;
          if (y > bMax[1]) bMax = p;
          bLast = p;
        }
      } else {
        if (step && seg.length) {
          seg.push([x, seg[seg.length - 1][1], false]);
        }
        seg.push([x, y, true]);
      }
      if (t > x1) break;
    }
    flush();
    if (seg.length) segs.push(seg);
    if (step && decimate) {
      // add horizontal steps after decimation
      return segs.map((sg) => {
        const out = [];
        for (const p of sg) {
          if (out.length) out.push([p[0], out[out.length - 1][1], false]);
          out.push(p);
        }
        return out;
      });
    }
    return segs;
  }

  _badge(ctx, x, y, text, color, align, plot) {
    ctx.font = this._font(10, 600);
    const w = ctx.measureText(text).width + 8;
    let bx = align === 'center' ? x - w / 2 : x;
    bx = clamp(bx, plot.l, plot.r - w);
    const by = clamp(y - 8, plot.t - 4, plot.b - 12);
    ctx.fillStyle = rgba(this.model.theme.bg, 0.85);
    roundRect(ctx, bx, by, w, 16, 4);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + 4, by + 8.5);
  }

  _tooltip(ctx, x, y, title, rows) {
    const T = this.model.theme;
    ctx.save();
    // fit every row inside the chart: first in more columns, then a little smaller
    const availH = Math.max(40, this.h - 8);
    const availW = Math.max(80, this.w - 8);
    let L = null;
    for (const k of [1, 0.9, 0.8, 0.7, 0.6]) {
      ctx.font = this._font(11 * k);
      const tw = ctx.measureText(title).width;
      let rw = 0;
      for (const r of rows) {
        ctx.font = this._font(12 * k, r.bold ? 700 : 400);
        const lw = r.label ? ctx.measureText(r.label).width : 0;
        ctx.font = this._font(12 * k, 700);
        const vw = ctx.measureText(r.value).width;
        rw = Math.max(rw, (r.color ? 16 * k : 0) + lw + 16 * k + vw);
      }
      const lh = 19 * k;
      const head = 28 * k;
      const colGap = 18 * k;
      for (let cols = 1; cols <= Math.max(1, rows.length); cols++) {
        const per = Math.ceil(rows.length / cols);
        const h = head + per * lh;
        const w = Math.max(tw, cols * rw + (cols - 1) * colGap) + 20 * k;
        L = { k, lh, head, cols, per, rw, colGap, w, h };
        if (w > availW) break; // wider won't help
        if (h <= availH) break;
      }
      if (L.h <= availH && L.w <= availW) break;
    }
    const { k, lh, cols, per, rw, colGap } = L;
    const w = Math.min(L.w, availW);
    const h = Math.min(L.h, availH);
    let bx = x + 14;
    if (bx + w > this.w - 4) bx = x - 14 - w;
    bx = clamp(bx, 4, Math.max(4, this.w - w - 4));
    const by = clamp(y - h / 2, 4, Math.max(4, this.h - h - 4));
    ctx.shadowColor = 'rgba(0,0,0,0.25)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = T.tooltipBg;
    roundRect(ctx, bx, by, w, h, 8);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = rgba(T.text, 0.12);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = this._font(11 * k);
    ctx.fillStyle = T.sub;
    ctx.fillText(title, bx + 10 * k, by + 14 * k);
    rows.forEach((r, i) => {
      const col = Math.floor(i / per);
      const cx = bx + 10 * k + col * (rw + colGap);
      const ry = by + 14 * k + lh * ((i % per) + 1);
      let tx = cx;
      if (r.color) {
        ctx.fillStyle = r.color;
        roundRect(ctx, tx, ry - 5 * k, 10 * k, 10 * k, 3 * k);
        ctx.fill();
        tx += 16 * k;
      }
      ctx.font = this._font(12 * k, r.bold ? 700 : 400);
      ctx.fillStyle = T.text;
      if (r.label) ctx.fillText(r.label, tx, ry);
      ctx.font = this._font(12 * k, 700);
      ctx.textAlign = 'right';
      ctx.fillText(r.value, cols === 1 ? bx + w - 10 * k : cx + rw, ry);
      ctx.textAlign = 'left';
    });
    ctx.restore();
  }

  /* ------------------------------- gauge ------------------------------- */

  _drawGauges(ctx, m, prog) {
    const vis = m.series.filter((s) => !s.hidden);
    const n = vis.length;
    if (!n) return;
    const g = m.opt.gauge || {};
    const W = this.w;
    const H = this.h;
    let cols = n;
    while (cols > 1 && W / cols < 120) cols--;
    const rows = Math.ceil(n / cols);
    const cw = W / cols;
    const ch = H / rows;
    const T = m.theme;
    const ths = (m.opt.thresholds || []).filter((t) => isNum(t.value)).sort((a, b) => a.value - b.value);
    const a0 = Math.PI * 0.75;
    const a1 = Math.PI * 2.25;
    this._hit = { kind: 'gauge', hoverSeries: null };

    vis.forEach((s, i) => {
      const cx = (i % cols) * cw + cw / 2;
      const cyCell = Math.floor(i / cols) * ch;
      const R = Math.max(10, Math.min(cw / 2 - 8, (ch - 14) / 1.75));
      const cy = cyCell + 8 + R;
      const th = Math.max(4, R * (g.thickness != null ? g.thickness : 0.16));
      const min = isNum(s.min) ? s.min : isNum(g.min) ? g.min : 0;
      const max = isNum(s.max) ? s.max : isNum(g.max) ? g.max : 100;
      const v = s.value;
      const f = isNum(v) ? clamp((v - min) / (max - min || 1), 0, 1) * prog : 0;
      const ang = a0 + (a1 - a0) * f;

      ctx.lineCap = g.rounded === false ? 'butt' : 'round';
      ctx.lineWidth = th;
      // track
      if (ths.length && g.show_segments !== false) {
        const lo = Math.min(min, max);
        const hi = Math.max(min, max);
        for (const [a, b, thk] of thresholdSpans(ths, lo, hi)) {
          const fa = clamp((a - min) / (max - min || 1), 0, 1);
          const fb = clamp((b - min) / (max - min || 1), 0, 1);
          ctx.strokeStyle = thk ? rgba(thk.color, 0.3) : rgba(T.grid, 1);
          ctx.beginPath();
          ctx.arc(cx, cy, R, a0 + (a1 - a0) * Math.min(fa, fb), a0 + (a1 - a0) * Math.max(fa, fb));
          ctx.stroke();
        }
      } else {
        ctx.strokeStyle = T.grid;
        ctx.beginPath();
        ctx.arc(cx, cy, R, a0, a1);
        ctx.stroke();
      }
      // value arc
      const col = thresholdColor(ths, v, s.color, s.thStrength);
      if (isNum(v) && f > 0) {
        const gr = ctx.createLinearGradient(cx - R, cy, cx + R, cy);
        gr.addColorStop(0, rgba(col, 0.75));
        gr.addColorStop(1, col);
        ctx.strokeStyle = g.gradient === false ? col : gr;
        if (m.opt.show.glow) { ctx.shadowColor = rgba(col, 0.7); ctx.shadowBlur = 12; }
        ctx.beginPath();
        ctx.arc(cx, cy, R, a0, Math.max(a0 + 0.001, ang));
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.shadowColor = 'transparent';
      }
      // needle
      if (g.needle) {
        const nl = R - th * 0.2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ang);
        ctx.fillStyle = T.text;
        ctx.beginPath();
        ctx.moveTo(nl, 0);
        ctx.lineTo(0, -Math.max(2.5, th * 0.25));
        ctx.lineTo(-th * 0.6, 0);
        ctx.lineTo(0, Math.max(2.5, th * 0.25));
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(4, th * 0.4), 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.restore();
      }
      // text
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const vs = clamp(R * 0.38, 12, 44);
      const valueY = g.needle ? cy + R * 0.42 : cy;
      const shown = isNum(v) ? min + (v - min) * prog : v;
      ctx.font = this._font(vs, 600);
      ctx.fillStyle = T.text;
      const txt = isNum(v) ? fmtNum(shown, s.decimals, m.locale) : (s.rawState || '–');
      ctx.fillText(txt, cx, valueY);
      if (s.unit) {
        ctx.font = this._font(Math.max(10, vs * 0.38));
        ctx.fillStyle = T.sub;
        ctx.fillText(s.unit, cx, valueY + vs * 0.7);
      }
      ctx.font = this._font(10);
      ctx.fillStyle = T.sub;
      const ex = R * Math.cos(a0);
      const ey = R * Math.sin(a0) + th + 4;
      if (g.show_min_max !== false) {
        ctx.fillText(fmtNum(min, null, m.locale), cx + ex, cy + ey);
        ctx.fillText(fmtNum(max, null, m.locale), cx - ex, cy + ey);
      }
      if (s.name && g.show_name !== false) {
        ctx.font = this._font(clamp(R * 0.17, 11, 15), 500);
        ctx.fillStyle = T.text;
        ctx.fillText(ellipsis(ctx, s.name, cw - 16), cx, Math.min(cyCell + ch - 9, cy + R * 0.78 + 4));
      }
      if (this.pointer && Math.hypot(this.pointer.x - cx, this.pointer.y - cy) < R + th) this._hit.hoverSeries = s;
    });
  }

  /* -------------------------------- pie -------------------------------- */

  _drawPie(ctx, m, prog) {
    const vis = m.series.filter((s) => !s.hidden && isNum(s.value) && s.value > 0);
    const T = m.theme;
    const W = this.w;
    const H = this.h;
    const total = vis.reduce((a, s) => a + s.value, 0);
    const cx = W / 2;
    const cy = H / 2;
    const R = Math.max(10, Math.min(W, H) / 2 - 10);
    const donut = m.donut;
    const inner = donut ? R * clamp(m.opt.donut_width != null ? 1 - m.opt.donut_width : 0.62, 0, 0.95) : 0;
    this._hit = { kind: 'pie', hoverSeries: null };
    if (!total) {
      ctx.strokeStyle = T.grid;
      ctx.lineWidth = donut ? R - inner : 2;
      ctx.beginPath();
      ctx.arc(cx, cy, donut ? (R + inner) / 2 : R, 0, Math.PI * 2);
      ctx.stroke();
      return;
    }
    let hover = null;
    if (this.pointer) {
      const dx = this.pointer.x - cx;
      const dy = this.pointer.y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist <= R + 6 && dist >= inner) {
        let a = Math.atan2(dy, dx) + Math.PI / 2;
        if (a < 0) a += Math.PI * 2;
        let acc = 0;
        for (const s of vis) {
          const sw = (s.value / total) * Math.PI * 2;
          if (a >= acc && a < acc + sw) { hover = s; break; }
          acc += sw;
        }
      }
    }
    this._hit.hoverSeries = hover;
    let a = -Math.PI / 2;
    const full = Math.PI * 2 * prog;
    const gap = vis.length > 1 ? Math.min(0.03, 1 / R) : 0;
    for (const s of vis) {
      const sw = (s.value / total) * full;
      const mid = a + sw / 2;
      const off = s === hover ? 6 : 0;
      const ox = Math.cos(mid) * off;
      const oy = Math.sin(mid) * off;
      ctx.beginPath();
      const g0 = a + (sw > gap * 2 ? gap : 0);
      const g1 = a + sw - (sw > gap * 2 ? gap : 0);
      ctx.arc(cx + ox, cy + oy, R, g0, g1);
      if (inner > 0) ctx.arc(cx + ox, cy + oy, inner, g1, g0, true);
      else ctx.lineTo(cx + ox, cy + oy);
      ctx.closePath();
      ctx.fillStyle = hover && s !== hover ? rgba(s.color, 0.55) : s.color;
      ctx.fill();
      if (m.opt.show.pie_labels !== false && prog >= 1 && sw > 0.32) {
        const pct = (s.value / total) * 100;
        const rr = inner > 0 ? (R + inner) / 2 : R * 0.62;
        ctx.font = this._font(clamp((R - inner) * 0.22, 10, 14), 700);
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0,0,0,0.45)';
        ctx.shadowBlur = 3;
        ctx.fillText(fmtNum(pct, pct < 10 ? 1 : 0, m.locale) + '%', cx + ox + Math.cos(mid) * rr, cy + oy + Math.sin(mid) * rr);
        ctx.shadowBlur = 0;
        ctx.shadowColor = 'transparent';
      }
      a += sw;
    }
    if (donut && inner > 24) {
      const s = hover;
      const units = new Set(vis.map((x) => x.unit || ''));
      const unit = s ? s.unit : units.size === 1 ? [...units][0] : '';
      const val = s ? s.value : total;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const fs = clamp(inner * 0.36, 12, 34);
      ctx.font = this._font(fs, 600);
      ctx.fillStyle = T.text;
      ctx.fillText(fmtNum(val, s ? s.decimals : vis[0].decimals, m.locale), cx, cy - fs * 0.15);
      ctx.font = this._font(Math.max(10, fs * 0.38));
      ctx.fillStyle = T.sub;
      const sub = s ? s.name : (m.opt.donut_label || 'Total');
      ctx.fillText(ellipsis(ctx, (unit ? unit + ' · ' : '') + sub, inner * 1.7), cx, cy + fs * 0.62);
    } else if (hover && this.pointer) {
      this._tooltip(ctx, this.pointer.x, this.pointer.y, hover.name, [{
        color: hover.color,
        label: fmtNum((hover.value / total) * 100, 1, m.locale) + '%',
        value: fmtNum(hover.value, hover.decimals, m.locale) + (hover.unit ? ' ' + hover.unit : ''),
      }]);
    }
  }

  /* ------------------------------ heatmap ------------------------------ */

  _drawHeatmap(ctx, m, prog) {
    const T = m.theme;
    const hm = m.heatmap;
    const W = this.w;
    const H = this.h;
    this._hit = { kind: 'heatmap', hoverSeries: null };
    if (!hm || !hm.days.length) return;
    const nDays = hm.days.length;
    const rowsN = hm.rows;
    // room for the hour labels ("00", or "12 AM" on a 12-hour clock)
    ctx.font = this._font(10);
    let lw = 0;
    for (let r = 0; r < rowsN; r += 1) lw = Math.max(lw, ctx.measureText(hm.rowLabel(r)).width);
    const left = Math.max(30, Math.ceil(lw) + 10);
    const bottom = 20;
    const top = 4;
    const plot = { l: left, t: top, r: W - 4, b: H - bottom };
    const cw = (plot.r - plot.l) / nDays;
    const rh = (plot.b - plot.t) / rowsN;
    const gap = cw > 6 && rh > 6 ? 1.5 : 0;
    const colors = hm.colors;
    const ths = (m.opt.thresholds || []).filter((t) => isNum(t.value)).sort((a, b) => a.value - b.value);
    const useTh = m.opt.color_by_threshold && ths.length;
    const span = hm.max - hm.min || 1;
    let hover = null;
    if (this.pointer) {
      const ci = Math.floor((this.pointer.x - plot.l) / cw);
      const ri = Math.floor((this.pointer.y - plot.t) / rh);
      if (ci >= 0 && ci < nDays && ri >= 0 && ri < rowsN) hover = [ci, ri];
    }
    for (let d = 0; d < nDays; d++) {
      for (let r = 0; r < rowsN; r++) {
        const v = hm.cells[d][r];
        const x = plot.l + d * cw;
        const y = plot.t + r * rh;
        let col;
        if (v == null) col = rgba(T.grid, 0.5);
        else if (useTh) col = thresholdColor(ths, v, colors[0], hm.thStrength);
        else col = scaleColor(colors, (v - hm.min) / span);
        const a = clamp(prog * 1.6 - (d / nDays) * 0.6, 0, 1);
        ctx.fillStyle = a < 1 ? rgba(col, a) : col;
        const rr = Math.min(3, cw / 4, rh / 4);
        roundRect(ctx, x + gap / 2, y + gap / 2, Math.max(0.5, cw - gap), Math.max(0.5, rh - gap), rr);
        ctx.fill();
        if (hover && hover[0] === d && hover[1] === r) {
          ctx.strokeStyle = T.text;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    }
    // y labels (hours)
    ctx.font = this._font(10);
    ctx.fillStyle = T.sub;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const every = Math.max(1, Math.ceil(14 / rh));
    const nice = [1, 2, 3, 4, 6, 8, 12].find((k) => k >= every) || 12;
    for (let r = 0; r < rowsN; r += nice) {
      ctx.fillText(hm.rowLabel(r), plot.l - 5, plot.t + r * rh + rh / 2);
    }
    // x labels (days)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    let lastR = -Infinity;
    for (let d = 0; d < nDays; d++) {
      const label = hm.colLabel(hm.days[d], cw);
      const w = ctx.measureText(label).width;
      const x = plot.l + d * cw + cw / 2;
      if (x - w / 2 < lastR + 6 || x + w / 2 > W) continue;
      ctx.fillText(label, x, plot.b + 5);
      lastR = x + w / 2;
    }
    if (hover && m.opt.show.tooltip !== false) {
      const [d, r] = hover;
      const v = hm.cells[d][r];
      const title = hm.cellTitle(hm.days[d], r);
      const x = plot.l + d * cw + cw / 2;
      const y = plot.t + r * rh + rh / 2;
      this._tooltip(ctx, x, y, title, [{
        color: v == null ? null : useTh ? thresholdColor(ths, v, colors[0], hm.thStrength) : scaleColor(colors, (v - hm.min) / span),
        label: hm.name,
        value: v == null ? 'no data' : fmtNum(v, hm.decimals, m.locale) + (hm.unit ? ' ' + hm.unit : ''),
      }]);
    }
  }
}

/* ------------------------------ drawing utils ---------------------------- */

function roundRect(ctx, x, y, w, h, r) {
  const rs = Array.isArray(r) ? r : [r, r, r, r];
  const m = Math.min(Math.abs(w), Math.abs(h)) / 2;
  const [tl, tr, br, bl] = rs.map((v) => Math.max(0, Math.min(v || 0, m)));
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
  ctx.lineTo(x + bl, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - bl);
  ctx.lineTo(x, y + tl);
  ctx.quadraticCurveTo(x, y, x + tl, y);
  ctx.closePath();
}

/** Draw a path through pixel points: linear, step (already expanded) or monotone cubic. */
function tracePath(ctx, pts, curve, move) {
  const n = pts.length;
  if (move) ctx.moveTo(pts[0][0], pts[0][1]);
  else ctx.lineTo(pts[0][0], pts[0][1]);
  if (curve !== 'smooth' || n < 3) {
    for (let i = 1; i < n; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    return;
  }
  // Fritsch–Carlson monotone cubic interpolation: smooth without overshoot.
  const dx = new Array(n - 1);
  const ms = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1][0] - pts[i][0];
    ms[i] = dx[i] === 0 ? 0 : (pts[i + 1][1] - pts[i][1]) / dx[i];
  }
  const tg = new Array(n);
  tg[0] = ms[0];
  tg[n - 1] = ms[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (ms[i - 1] * ms[i] <= 0 || dx[i - 1] === 0 || dx[i] === 0) tg[i] = 0;
    else {
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      tg[i] = (w1 + w2) / (w1 / ms[i - 1] + w2 / ms[i]);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    ctx.bezierCurveTo(
      pts[i][0] + h, pts[i][1] + tg[i] * h,
      pts[i + 1][0] - h, pts[i + 1][1] - tg[i + 1] * h,
      pts[i + 1][0], pts[i + 1][1],
    );
  }
}

function lastValue(points) {
  for (let i = points.length - 1; i >= 0; i--) if (points[i][1] != null) return points[i][1];
  return null;
}

function ellipsis(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s + '…';
}

// ---- data.js ----
/* ---------------------------------------------------------------------------
 * data.js — fetching history & long-term statistics from Home Assistant and
 * turning them into numeric series / buckets.
 * ------------------------------------------------------------------------- */

const STAT_TYPES = ['mean', 'min', 'max', 'sum', 'state', 'change'];
const AGGREGATES = ['mean', 'min', 'max', 'sum', 'first', 'last', 'delta', 'count', 'median'];

/** Parse a history entry (compressed or full format) into [t, value]. */
function historyEntry(e, attribute) {
  const t = e.lu != null ? e.lu * 1000
    : e.lc != null ? e.lc * 1000
      : Date.parse(e.last_updated || e.last_changed);
  let raw;
  if (attribute) {
    const attrs = e.a || e.attributes;
    raw = attrs ? getAttr(attrs, attribute) : undefined;
  } else {
    raw = e.s !== undefined ? e.s : e.state;
  }
  return [t, raw];
}

async function fetchHistory(hass, ids, start, end, withAttributes) {
  if (!ids.length) return {};
  return hass.callWS({
    type: 'history/history_during_period',
    start_time: new Date(start).toISOString(),
    end_time: new Date(end).toISOString(),
    entity_ids: ids,
    minimal_response: !withAttributes,
    no_attributes: !withAttributes,
    significant_changes_only: false,
    include_start_time_state: true,
  });
}

async function fetchStatistics(hass, ids, start, end, period, types) {
  if (!ids.length) return {};
  return hass.callWS({
    type: 'recorder/statistics_during_period',
    start_time: new Date(start).toISOString(),
    end_time: new Date(end).toISOString(),
    statistic_ids: ids,
    period,
    types,
  });
}

const _metaCache = new Map();
async function fetchStatisticsMeta(hass, ids) {
  const missing = ids.filter((id) => !_metaCache.has(id));
  if (missing.length) {
    try {
      const res = await hass.callWS({ type: 'recorder/get_statistics_metadata', statistic_ids: missing });
      for (const id of missing) _metaCache.set(id, null);
      for (const m of res || []) _metaCache.set(m.statistic_id, m);
    } catch (e) {
      for (const id of missing) _metaCache.set(id, null);
    }
  }
  const out = {};
  for (const id of ids) out[id] = _metaCache.get(id);
  return out;
}

function statTime(v) {
  return typeof v === 'number' ? (v < 1e11 ? v * 1000 : v) : Date.parse(v);
}

/** Convert statistics rows into [start, value, end] points. */
function statPoints(rows, type) {
  const out = [];
  for (const r of rows || []) {
    let v = r[type];
    if (v === undefined && type === 'change' && r.sum !== undefined) v = null;
    out.push([statTime(r.start), v == null ? null : +v, statTime(r.end)]);
  }
  // derive "change" from sum if the backend doesn't provide it
  if (type === 'change' && rows && rows.length && rows[0].change === undefined && rows[0].sum !== undefined) {
    for (let i = 0; i < out.length; i++) {
      const cur = rows[i].sum;
      const prev = i > 0 ? rows[i - 1].sum : null;
      out[i][1] = cur != null && prev != null ? cur - prev : null;
    }
  }
  return out;
}

/** Calendar buckets [start,end) covering a range. */
function makeBuckets(start, end, unit) {
  const out = [];
  let t = floorUnit(start, unit);
  let guard = 0;
  while (t < end && guard++ < 20000) {
    const n = addUnit(t, unit);
    out.push([t, n]);
    t = n;
  }
  return out;
}

/**
 * Aggregate a step-function series (HA states hold their value until the next change)
 * into buckets. `mean` is time-weighted.
 */
function aggregateBuckets(points, buckets, func, now) {
  const res = [];
  let i = 0;
  const n = points.length;
  for (const [bs, be] of buckets) {
    if (bs > now) { res.push([bs, null, be]); continue; }
    const bEnd = Math.min(be, now);
    // advance to last point <= bs
    while (i + 1 < n && points[i + 1][0] <= bs) i++;
    const startVal = points[i] && points[i][0] <= bs ? points[i][1] : null;
    const inside = [];
    let j = i;
    while (j < n && points[j][0] < bEnd) {
      if (points[j][0] >= bs) inside.push(points[j]);
      j++;
    }
    let v = null;
    if (func === 'mean') {
      let acc = 0;
      let dur = 0;
      let curT = bs;
      let curV = startVal;
      for (const p of inside) {
        if (curV != null && p[0] > curT) { acc += curV * (p[0] - curT); dur += p[0] - curT; }
        curT = Math.max(curT, p[0]);
        curV = p[1];
      }
      if (curV != null && bEnd > curT) { acc += curV * (bEnd - curT); dur += bEnd - curT; }
      v = dur > 0 ? acc / dur : null;
    } else {
      const vals = inside.map((p) => p[1]).filter((x) => x != null);
      const withStart = startVal != null ? [startVal, ...vals] : vals;
      switch (func) {
        case 'min': v = withStart.length ? Math.min(...withStart) : null; break;
        case 'max': v = withStart.length ? Math.max(...withStart) : null; break;
        case 'sum': v = vals.length ? vals.reduce((a, b) => a + b, 0) : null; break;
        case 'count': v = vals.length; break;
        case 'first': v = withStart.length ? withStart[0] : null; break;
        case 'last': v = withStart.length ? withStart[withStart.length - 1] : null; break;
        case 'median': {
          const s = withStart.slice().sort((a, b) => a - b);
          v = s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
          break;
        }
        case 'delta': {
          // increase within bucket, robust to meter resets
          let prev = startVal;
          let d = 0;
          let any = false;
          for (const x of vals) {
            if (prev != null) { d += x >= prev ? x - prev : x; any = true; }
            prev = x;
          }
          v = any ? d : startVal != null ? 0 : null;
          break;
        }
        default: v = null;
      }
    }
    res.push([bs, v, be]);
    i = Math.max(0, j - 1);
  }
  return res;
}

/** Pick a sensible bucket size for a time span. */
function autoPeriod(spanMs, forBars) {
  if (spanMs <= (forBars ? 3 : 8) * HOUR) return '5minute';
  if (spanMs <= 3 * DAY) return 'hour';
  if (spanMs <= 92 * DAY) return 'day';
  if (spanMs <= 370 * DAY) return forBars ? 'month' : 'week';
  return 'month';
}

function statPeriod(unit) {
  // statistics API supports 5minute, hour, day, week, month
  return unit === '15minute' ? '5minute' : unit === 'year' ? 'month' : unit;
}

// ---- card.js ----
/* ---------------------------------------------------------------------------
 * card.js — the <nightgraph-card> Lovelace card.
 * ------------------------------------------------------------------------- */

const CHART_TYPES = ['line', 'area', 'bar', 'sparkline', 'gauge', 'pie', 'donut', 'heatmap'];

const DEFAULTS = {
  chart_type: 'line',
  span: 'rolling',
  hours_to_show: 24,
  source: 'history',
  period: 'auto',
  stat_type: 'auto',
  aggregate: 'auto',
  height: 200,
  refresh_interval: 0,
  stacked: false,
  curve: 'smooth',
  line_width: 2,
  zoom: true,
  zoom_wheel: 'always',
  now_line: true,
  animate: true,
  click_opens_more_info: true,
  color_by_threshold: false,
  threshold_style: 'color',
  thresholds: [],
  show: {
    header: true,
    states: true,
    legend: true,
    legend_position: 'bottom',
    legend_values: false,
    tooltip: true,
    grid: true,
    x_axis: true,
    y_axis: true,
    points: false,
    min_max: false,
    average: false,
    thresholds: true,
    threshold_bands: false,
    glow: false,
    pie_labels: true,
  },
  y_axis: {},
  y_axis_right: {},
  gauge: { min: 0, max: 100, needle: false },
  heatmap: { scheme: 'mono' },
};

const HEATMAP_SCHEMES = {
  thermal: ['#2b83ba', '#abdda4', '#ffffbf', '#fdae61', '#d7191c'],
  viridis: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'],
  night: ['#0b132b', '#3a0ca3', '#7209b7', '#f72585', '#ffd166'],
  ocean: ['#03045e', '#0077b6', '#00b4d8', '#90e0ef', '#caf0f8'],
  fire: ['#200000', '#6a040f', '#d00000', '#f48c06', '#ffba08'],
};

function deepMerge(base, over) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const k of Object.keys(over || {})) {
    const v = over[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], v);
    } else if (v !== undefined && v !== null && v !== '') {
      out[k] = v;
    }
  }
  return out;
}

function normalizeEntities(list) {
  return (list || []).map((e) => (typeof e === 'string' ? { entity: e } : { ...e })).filter((e) => e && e.entity);
}

const CARD_CSS = `
:host { display: block; }
ha-card { height: 100%; display: flex; flex-direction: column; overflow: hidden; box-sizing: border-box; padding: 12px 12px 10px; }
ha-card.transparent { background: none; box-shadow: none; border: none; }
.header { display: flex; align-items: center; gap: 8px; }
.header[hidden], .states[hidden], .legend[hidden] { display: none; }
.title { flex: 1; font-size: var(--ng-fs-title, var(--ha-card-header-font-size, 16px)); font-weight: 500; color: var(--primary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: max(28px, 1.3em); }
.reset { border: none; cursor: pointer; font: inherit; font-size: 12px; padding: 3px 10px; border-radius: 12px; color: var(--primary-text-color); background: var(--secondary-background-color, rgba(127,127,127,.18)); }
.reset[hidden] { display: none; }
.states { display: flex; flex-wrap: wrap; gap: 2px 20px; margin: 0 0 6px; }
.state { cursor: pointer; min-width: 0; }
.state .v { font-size: var(--ng-fs-value, 24px); font-weight: 500; color: var(--primary-text-color); line-height: 1.2; white-space: nowrap; }
.state .u { font-size: var(--ng-fs-unit, 14px); color: var(--secondary-text-color); margin-left: 2px; font-weight: 400; }
.state .n { font-size: var(--ng-fs-name, 12px); color: var(--secondary-text-color); display: flex; align-items: center; gap: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.states .n[data-idx] { cursor: pointer; }
.state.off .n { opacity: .45; text-decoration: line-through; }
.state.off .v { opacity: .45; }
.state.mini { align-self: flex-end; cursor: default; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.chart { position: relative; flex: 1 1 auto; min-height: var(--ng-height, 200px); }
canvas { position: absolute; left: 0; top: 0; display: block; -webkit-tap-highlight-color: transparent; }
.msg { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center; padding: 8px; color: var(--secondary-text-color); font-size: 13px; pointer-events: none; }
.msg[hidden] { display: none; }
.legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 14px; margin-top: 8px; font-size: var(--ng-fs-legend, 12px); color: var(--secondary-text-color); }
.legend.top { margin: 0 0 8px; }
.li { display: flex; align-items: center; gap: 6px; cursor: pointer; user-select: none; padding: 2px 0; }
.li.off { opacity: .4; }
.li.off .ln { text-decoration: line-through; }
.li b { color: var(--primary-text-color); font-weight: 500; }
.sw { width: 14px; height: 4px; border-radius: 2px; flex: none; }
.sw.bar, .sw.box { width: 10px; height: 10px; border-radius: 3px; }
.grad { width: 90px; height: 8px; border-radius: 4px; }
`;

class NightGraphCard extends HTMLElement {
  static getConfigElement() {
    return document.createElement('nightgraph-card-editor');
  }

  static getStubConfig(hass) {
    const ids = Object.keys((hass && hass.states) || {});
    const numeric = ids.filter((id) => {
      const s = hass.states[id];
      return id.startsWith('sensor.') && s.attributes && s.attributes.unit_of_measurement && isFinite(+s.state);
    });
    const first = numeric[0];
    const sameUnit = first
      ? numeric.filter((id) => hass.states[id].attributes.unit_of_measurement === hass.states[first].attributes.unit_of_measurement).slice(0, 2)
      : [];
    return {
      chart_type: 'line',
      hours_to_show: 24,
      entities: sameUnit.map((entity) => ({ entity })),
    };
  }

  constructor() {
    super();
    this._raw = { history: {}, stats: {}, meta: {} };
    this._hiddenRuntime = new Set();
    this._fetchKey = null;
    this._lastFetch = 0;
    this._loading = false;
    this._error = null;
    this._animateNext = true;
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CARD_CSS}</style>
      <ha-card>
        <div class="header"><div class="title"></div><button class="reset" hidden title="Reset zoom">⟲ Reset zoom</button></div>
        <div class="states"></div>
        <div class="legend top" hidden></div>
        <div class="chart"><canvas></canvas><div class="msg" hidden></div></div>
        <div class="legend bottom" hidden></div>
      </ha-card>`;
    this.$ = {
      card: root.querySelector('ha-card'),
      header: root.querySelector('.header'),
      title: root.querySelector('.title'),
      reset: root.querySelector('.reset'),
      states: root.querySelector('.states'),
      legendTop: root.querySelector('.legend.top'),
      legendBottom: root.querySelector('.legend.bottom'),
      chartBox: root.querySelector('.chart'),
      canvas: root.querySelector('canvas'),
      msg: root.querySelector('.msg'),
    };
    this.chart = new NGChart(this.$.canvas);
    this.chart.onZoom = (z) => {
      this.$.reset.hidden = !z;
      this.$.header.hidden = !this._config.show.header || (!this._config.title && !z);
    };
    this.chart.onClickSeries = (s) => { if (s && s.entity && this._config.click_opens_more_info !== false) this._moreInfo(s.entity); };
    this.$.reset.addEventListener('click', () => this.chart.resetZoom());
    const onLegend = (e) => {
      const el = e.target.closest('[data-idx]');
      if (!el) return;
      const key = el.dataset.idx;
      if (this._hiddenRuntime.has(key)) this._hiddenRuntime.delete(key); else this._hiddenRuntime.add(key);
      this._render();
    };
    this.$.states.addEventListener('click', (e) => {
      // legend in the header: the name toggles the series, the value opens the entity
      if (e.target.closest('.n[data-idx]')) { onLegend(e); return; }
      const el = e.target.closest('[data-entity]');
      if (el) this._moreInfo(el.dataset.entity);
    });
    this.$.legendTop.addEventListener('click', onLegend);
    this.$.legendBottom.addEventListener('click', onLegend);
  }

  setConfig(config) {
    if (!config) throw new Error('Invalid configuration');
    if (config.entities && !Array.isArray(config.entities)) throw new Error('"entities" must be a list');
    const type = config.chart_type || 'line';
    if (!CHART_TYPES.includes(type)) throw new Error(`Unknown chart_type "${type}". Use one of: ${CHART_TYPES.join(', ')}`);
    this._rawConfig = config;
    const c = deepMerge(DEFAULTS, config);
    c.entities = normalizeEntities(config.entities || (config.entity ? [config.entity] : []));
    c.thresholds = (config.thresholds || [])
      .filter((t) => t && t.value !== undefined && t.value !== '' && isFinite(+t.value))
      .map((t) => ({
        ...t,
        value: +t.value,
        color: t.color || '#ef476f',
        direction: /^(below|under|down|lt|lte|<=?)$/i.test(String(t.direction || '').trim()) ? 'below' : 'above',
      }));
    // brush (overview chart): off unless enabled with `brush: true` or `brush: { ... }`
    const br = config.brush;
    c.brush = br === true ? { enabled: true } : br && typeof br === 'object' && br.enabled !== false ? { ...br, enabled: true } : { enabled: false };
    if (c.brush.enabled && !['line', 'area', 'bar', undefined].includes(c.chart_type)) c.brush.enabled = false;
    this._brushInit = false;
    this._spanWarned = false;
    this._config = c;
    this._hiddenRuntime.clear();
    this._listOk = new Set();
    this._animateNext = true;
    this.chart.zoom = null;
    this.$.reset.hidden = true;
    this.style.setProperty('--ng-height', `${(+c.height || 200) + this._brushExtra()}px`);
    this.$.card.classList.toggle('transparent', !!c.transparent);
    // optional text sizes: a number is pixels, text is any CSS size ("1.2em")
    const fs = c.font_size && typeof c.font_size === 'object' ? c.font_size : {};
    for (const k of ['title', 'value', 'unit', 'name', 'legend']) {
      const v = cssSize(fs[k]);
      if (v) this.style.setProperty(`--ng-fs-${k}`, v); else this.style.removeProperty(`--ng-fs-${k}`);
    }
    if (this._hass) this._update(true);
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    setLocale(hass);
    if (!this._config) return;
    if (first) { this._update(true); return; }
    // Live updates: append new states to history series; re-render if anything we show changed.
    let changed = false;
    for (const ec of this._config.entities) {
      const st = hass.states[ec.entity];
      const prev = this._lastStates && this._lastStates[ec.entity];
      if (st === prev) continue;
      changed = true;
      const raw = this._raw.history[histKey(ec)];
      if (st && this._attrSeries(ec)) {
        this._raw.history[histKey(ec)] = this._attrSeriesPoints(ec);
      } else if (st && raw && this._usesHistory(ec)) {
        const t = Date.parse(st.last_updated);
        const last = raw[raw.length - 1];
        if (!last || t > last[0]) raw.push([t, this._num(ec, ec.attribute ? getAttr(st.attributes, ec.attribute) : st.state)]);
      }
    }
    this._snapshotStates();
    // theme / dark-mode switches arrive as a new themes object
    const themeKey = hass.themes && (hass.themes.darkMode + '|' + (hass.themes.theme || ''));
    if (themeKey !== this._themeKey) { this._themeKey = themeKey; changed = true; }
    if (changed) this._scheduleRender();
  }

  get hass() { return this._hass; }

  connectedCallback() {
    if (!this._ro) {
      this._ro = new ResizeObserver(() => this._resize());
      this._ro.observe(this.$.chartBox);
    }
    clearInterval(this._timer);
    this._timer = setInterval(() => this._tick(), 30e3);
    if (this._hass && this._config) this._update(false);
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    this._timer = null;
    if (this._ro) { this._ro.disconnect(); this._ro = null; }
  }

  getCardSize() {
    const c = this._config || DEFAULTS;
    return Math.max(2, Math.ceil(((+c.height || 200) + this._brushExtra() + 70) / 50));
  }

  /** Extra canvas height for the brush (0 when it is off). */
  _brushExtra() {
    const b = this._config && this._config.brush;
    return b && b.enabled ? clamp(+b.height || 60, 24, 400) + 10 : 0;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 3, min_rows: 2 };
  }

  /* ----------------------------- internals ----------------------------- */

  _moreInfo(entityId) {
    if (!this._hass || !this._hass.states[entityId]) return;
    this.dispatchEvent(new CustomEvent('hass-more-info', { detail: { entityId }, bubbles: true, composed: true }));
  }

  _snapshotStates() {
    this._lastStates = {};
    for (const ec of this._config.entities) this._lastStates[ec.entity] = this._hass.states[ec.entity];
  }

  _resize() {
    const r = this.$.chartBox.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    this.chart.setSize(r.width, r.height);
  }

  _kind() {
    const t = this._config.chart_type;
    if (t === 'gauge') return 'gauge';
    if (t === 'pie' || t === 'donut') return 'pie';
    if (t === 'heatmap') return 'heatmap';
    if (t === 'sparkline') return 'sparkline';
    return 'time';
  }

  _source(ec) {
    // attributes are only in the history (long-term statistics have no attributes)
    if (ec && (ec.attribute || ec.data_generator)) return 'history';
    return (ec && ec.source) || this._config.source;
  }

  _usesHistory(ec) {
    const k = this._kind();
    if (k === 'gauge') return false;
    if (k === 'pie') return false;
    return this._source(ec) !== 'statistics';
  }

  _usesStats(ec) {
    const k = this._kind();
    if (k === 'gauge') return false;
    return this._source(ec) === 'statistics';
  }

  _range() {
    const c = this._config;
    const now = Date.now();
    const sod = startOfDay(now);
    const own = this._ownSpan(now);
    let r;
    if (own) r = [own.start, own.end];
    else switch (c.span) {
      case 'today': r = [sod, addUnit(sod, 'day')]; break;
      case 'yesterday': r = [addUnit(sod, 'day', -1), sod]; break;
      case 'this_week': { const s = startOfWeek(now); r = [s, addUnit(s, 'week')]; break; }
      case 'last_week': { const s = addUnit(startOfWeek(now), 'week', -1); r = [s, addUnit(s, 'week')]; break; }
      case 'this_month': { const s = startOfMonth(now); r = [s, addUnit(s, 'month')]; break; }
      case 'last_month': { const s = addUnit(startOfMonth(now), 'month', -1); r = [s, addUnit(s, 'month')]; break; }
      case 'this_year': { const s = startOfYear(now); r = [s, addUnit(s, 'year')]; break; }
      default: r = [now - this._backMs(now), now];
    }
    // optional: reach past now to show future values (forecasts, price lists…)
    const ahead = this._futureMs(now);
    if (ahead > 0) r = [r[0], Math.max(r[1], now + ahead)];
    if (this._kind() === 'heatmap') {
      // whole days only
      r = [startOfDay(r[0]), Math.max(addUnit(startOfDay(r[0]), 'day'), c.span === 'rolling' && !own ? addUnit(sod, 'day') : r[1])];
    }
    return r;
  }

  /** The span set with start / end, which goes before span and hours_to_show. Null without one. */
  _ownSpan(now = Date.now()) {
    const c = this._config;
    if (c.start == null || c.start === '') return null;
    const own = customSpan(c.start, c.end, now);
    if (!own && !this._spanWarned) {
      this._spanWarned = true;
      // eslint-disable-next-line no-console
      console.warn(`nightgraph-card: can't use start "${c.start}" with end "${c.end ?? ''}": showing span / hours_to_show instead`);
    }
    return own;
  }

  /** What the comparisons need to know about the span shown: {unit, n, back} for calendar periods, {backMs} for a rolling window. */
  _spanInfo(range, now) {
    const own = this._ownSpan(now);
    const ahead = range[0] >= now - 1000;
    if (own) {
      if (own.unit) return own;
      // by the clock on the wall, so a day stays a day when the clocks change
      return { backMs: ahead && !own.movingEnd ? 0 : Math.round(toWall(own.movingEnd ? own.end : now) - toWall(own.start)) };
    }
    const span = this._config.span;
    if (SPAN_UNIT[span]) return { unit: SPAN_UNIT[span], n: 1, back: /^(yesterday|last_)/.test(span) ? 1 : 0, backMs: 0 };
    return { backMs: ahead ? 0 : this._backMs(now) };
  }

  /** How much later than its end a window that ends in the past will need before the next reload (ms). */
  _endAhead(range, now) {
    const own = this._ownSpan(now);
    return own && own.movingEnd && range[1] < now ? (+this._config.refresh_interval || 3600) * 1000 + 10 * MIN : 0;
  }

  /** How far back a rolling window reaches (ms): hours_to_show as hours or a duration ("90min", "2h", "3d").
   *  0 starts at now, but only when the chart shows future values (else there would be nothing to show). */
  _backMs(now) {
    const v = this._config.hours_to_show;
    if ((v === 0 || String(v).trim() === '0') && this._futureMs(now) > 0) return 0;
    return Math.max(3 * MIN, parseDuration(v) || 24 * HOUR);
  }

  /** Calendar periods (today, this week…) start at a fixed time: nothing before it is drawn. */
  _fixedStart() {
    const own = this._ownSpan();
    if (own) return !own.movingStart;
    return this._config.span !== 'rolling' && !!this._config.span;
  }

  _bucketUnit(range) {
    const c = this._config;
    if (this._kind() === 'heatmap') return 'hour';
    if (c.period && c.period !== 'auto') return c.period;
    const hasBars = c.chart_type === 'bar' || c.entities.some((e) => e.type === 'bar');
    return autoPeriod(range[1] - range[0], hasBars);
  }

  _statType(ec, seriesType) {
    const t = ec.stat_type || this._config.stat_type;
    if (t && t !== 'auto') return t;
    const meta = this._raw.meta[ec.entity];
    if (meta && meta.has_sum) return 'change';
    return 'mean';
  }

  _aggregate(ec) {
    const a = ec.aggregate || this._config.aggregate;
    if (a && a !== 'auto') return a;
    // a list holds one value per interval, not a meter reading, whatever the sensor itself is
    if (this._attrSeries(ec)) return 'mean';
    const st = this._hass && this._hass.states[ec.entity];
    const sc = st && st.attributes.state_class;
    if (sc === 'total_increasing' || sc === 'total') return 'delta';
    return 'mean';
  }

  _tick() {
    if (!this._hass || !this._config) return;
    const c = this._config;
    const anyStats = c.entities.some((e) => this._usesStats(e));
    const interval = (+c.refresh_interval || (anyStats ? 300 : 3600)) * 1000;
    if (Date.now() - this._lastFetch >= interval) this._update(false, true);
    else this._update(false); // refetches when a new day, week… has begun, else only draws
  }

  async _update(configChanged, force) {
    const c = this._config;
    const hass = this._hass;
    if (!c || !hass) return;
    this._snapshotStates();
    this.$.title.textContent = c.title || '';
    const range = this._range();
    const unit = this._bucketUnit(range);
    const own = this._ownSpan();
    const histEcs = c.entities.filter((e) => this._usesHistory(e));
    const statEcs = c.entities.filter((e) => this._usesStats(e));
    const key = JSON.stringify({
      h: histEcs.map(histKey),
      s: statEcs.map((e) => [e.entity, e.stat_type]),
      st: c.stat_type,
      span: c.span,
      hrs: c.hours_to_show,
      unit,
      start: own ? null : c.span === 'rolling' ? null : range[0],
      own: own ? [c.start, c.end, own.movingStart ? null : own.start, own.movingEnd ? null : own.end] : undefined,
      fut: c.show_future,
      cmp: c.entities.map((e) => this._compares(e, range).map((x) => x.key)),
      k: this._kind(),
    });
    if (!force && key === this._fetchKey) { this._scheduleRender(); return; }
    this._fetchKey = key;
    this._lastFetch = Date.now();
    if (!histEcs.length && !statEcs.length) { this._scheduleRender(); return; }

    const seq = (this._seq = (this._seq || 0) + 1);
    this._loading = true;
    if (configChanged) this._scheduleRender();
    try {
      // a little extra history before the window so lines enter from the left edge
      // (not for calendar periods: today must not start with yesterday's values)
      const fetchStart = range[0] - (this._kind() === 'heatmap' || this._fixedStart() ? 0 : Math.min(HOUR, (range[1] - range[0]) * 0.02));
      const until = range[1] + this._endAhead(range, Date.now());
      const fetchEnd = Math.min(Date.now(), until);
      const jobs = [];
      const plain = [...new Set(histEcs.filter((e) => !e.attribute && !e.data_generator).map((e) => e.entity))];
      const withAttr = [...new Set(histEcs.filter((e) => e.attribute && !this._attrSeries(e)).map((e) => e.entity))];
      jobs.push(plain.length && fetchStart < fetchEnd ? fetchHistory(hass, plain, fetchStart, fetchEnd, false) : Promise.resolve({}));
      jobs.push(withAttr.length && fetchStart < fetchEnd ? fetchHistory(hass, withAttr, fetchStart, fetchEnd, true) : Promise.resolve({}));
      const statIds = [...new Set(statEcs.map((e) => e.entity))];
      if (statIds.length) {
        const meta = await fetchStatisticsMeta(hass, statIds);
        Object.assign(this._raw.meta, meta);
      }
      const types = [...new Set(statEcs.map((e) => this._statType(e)))];
      const sp = statPeriod(unit === 'year' ? 'month' : unit);
      jobs.push(statIds.length ? fetchStatistics(hass, statIds, range[0], until, sp, types) : Promise.resolve({}));
      const cmpJob = this._fetchCompare(range, sp);
      const [hPlain, hAttr, stats] = await Promise.all(jobs);
      const compare = await cmpJob;
      if (seq !== this._seq) return;
      const history = {};
      for (const ec of histEcs) {
        if (this._attrSeries(ec)) {
          history[histKey(ec)] = this._attrSeriesPoints(ec);
          continue;
        }
        const src = ec.attribute ? hAttr : hPlain;
        history[histKey(ec)] = this._historyPoints(ec, (src && src[ec.entity]) || []);
      }
      this._raw.history = history;
      this._raw.compare = compare;
      this._raw.stats = stats || {};
      this._raw.statUnit = sp;
      this._error = null;
    } catch (err) {
      if (seq !== this._seq) return;
      this._error = (err && (err.message || err.code)) || String(err);
      // eslint-disable-next-line no-console
      console.warn('nightgraph-card:', err);
    }
    this._loading = false;
    this._scheduleRender();
  }

  /** History rows as [time, value] points. */
  _historyPoints(ec, rows) {
    let lastAttrs = null;
    const plan = ec.attribute ? this._plan(ec) : null;
    return rows.map((e) => {
      // minimal responses only carry attributes on the first row
      if (ec.attribute && (e.a || e.attributes)) lastAttrs = e.a || e.attributes;
      const [t, raw] = historyEntry(e.a || e.attributes || !ec.attribute ? e : { ...e, a: lastAttrs }, ec.attribute);
      return [t, this._num(ec, raw, plan)];
    }).filter((p) => isFinite(p[0])).sort((a, b) => a[0] - b[0]);
  }

  /** The earlier periods this entity is compared with (compare on the card or the entity; false turns it off). */
  _compares(ec, range) {
    const c = this._config;
    const v = ec.compare !== undefined && ec.compare !== '' ? ec.compare : c.compare;
    if (v == null || v === false || v === '' || !['time', 'sparkline'].includes(this._kind())) return [];
    if (ec.hidden || ec.hide_in_graph) return [];
    // a list only holds today's values: compare with what the sensor itself was then, when that is the same thing
    const list = this._attrSeries(ec);
    if (list && !this._listIsState(ec)) return [];
    const now = Date.now();
    return parseCompare(v, this._spanInfo(range, now), range[0], now)
      // averages come from the long-term statistics, which have no attributes
      .filter((cmp) => !cmp.avg || ((list || !ec.attribute) && this._avgPlan(ec, range)));
  }

  /** Is the sensor's own value the list's value right now (a price list on a sensor that shows the current price)?
   *  Then its history holds what the list held earlier. Remembered once seen: the two may change some seconds apart. */
  _listIsState(ec) {
    const key = histKey(ec);
    if (this._listOk.has(key)) return true;
    const st = this._hass && this._hass.states[ec.entity];
    const state = st ? toNumber(st.state) : null;
    if (state == null) return false;
    const pts = this._attrSeriesPoints(ec);
    const now = Date.now();
    const i = binarySearch(pts, now);
    if (i < 0 || pts[i][1] == null) return false;
    const step = i + 1 < pts.length ? pts[i + 1][0] - pts[i][0] : i > 0 ? pts[i][0] - pts[i - 1][0] : HOUR;
    if (now >= pts[i][0] + step) return false; // the list ended before now
    // two zeros say nothing (a solar forecast at night)
    const ok = !(state === 0 && pts[i][1] === 0) && Math.abs(pts[i][1] - state) <= Math.max(0.0101, Math.abs(state) * 0.01);
    if (ok) this._listOk.add(key);
    return ok;
  }

  /** History for a comparison, from the hourly statistics where the history no longer reaches. */
  async _comparePast(ec, rows, start, end) {
    const list = this._attrSeries(ec);
    let pts = this._historyPoints(list ? { entity: ec.entity } : ec, rows);
    if (list) {
      // the sensor changes a moment after the list's time: put its values back on the minute
      const m = new Map();
      for (const p of pts) m.set(Math.floor(p[0] / MIN) * MIN, p[1]);
      pts = [...m];
    }
    const until = pts.length ? pts[0][0] : end;
    if (until - start < 2 * HOUR || (ec.attribute && !list)) return pts;
    const res = await fetchStatistics(this._hass, [ec.entity], start, until, 'hour', ['mean', 'state']);
    const stat = (res && res[ec.entity]) || [];
    const mean = stat.some((r) => r.mean != null);
    const at = list || (ec.curve || this._config.curve) === 'step' ? 0 : mean ? 0.5 : 1;
    return statPoints(stat, mean ? 'mean' : 'state').map((p) => [p[0] + (p[2] - p[0]) * at, p[1]]).filter((p) => p[0] < until).concat(pts);
  }

  /** How an average comparison is made for this entity: the cycle that repeats (the length of the period shown),
   *  the size of each step and which statistic it uses. Null when the statistics have nothing comparable. */
  _avgPlan(ec, range) {
    const span = this._config.span;
    const own = this._ownSpan();
    const len = own ? own.end - own.start - HOUR // the hour when clocks go back
      : range[0] >= Date.now() - 1000 ? range[1] - range[0] : this._backMs(Date.now());
    const cycle = own && own.unit && own.unit !== 'hour' && own.n === 1 ? own.unit
      // up to two weeks by weekday: a week and a day has no better match
      : own && len > DAY && len <= 14 * DAY ? 'week'
        : !own && this._fixedStart() && SPAN_UNIT[span] ? SPAN_UNIT[span] : len <= DAY ? 'day' : len <= 7 * DAY ? 'week' : len <= 31 * DAY ? 'month' : 'year';
    const bar = this._seriesType(ec) === 'bar';
    const stats = this._usesStats(ec);
    const shown = this._bucketUnit(range);
    if (bar && shown === 'year') return null;
    let bucket = bar || stats ? shown : range[1] - range[0] > 35 * DAY ? 'day' : 'hour';
    if (bucket === '5minute' || bucket === '15minute') bucket = 'hour';
    if (bucket === 'year') bucket = 'month';
    let field = 'mean';
    if (stats) field = this._statType(ec);
    else if (bar) {
      const a = this._aggregate(ec);
      if (a === 'sum' || a === 'count') return null;
      field = { delta: 'change', min: 'min', max: 'max' }[a] || 'mean';
    }
    return { cycle, bucket, field, stats, bar, shown };
  }

  /** An entity's average over a longer time, laid out over the period shown. */
  _averagePoints(ec, cmp, range) {
    const plan = this._avgPlan(ec, range);
    const res = (this._raw.compare || {})[cmp.key + '|' + (plan && plan.bucket)];
    const rows = res && res.stats[ec.entity];
    if (!rows || !rows.length) return [];
    // meters have no mean: use their reading
    const field = plan.field === 'mean' && !rows.some((r) => r.mean != null) ? 'state' : plan.field;
    const cache = this._cmpCache || (this._cmpCache = new WeakMap());
    const sig = [cmp.key, plan.cycle, plan.bucket, field, NG_LOC.key].join('|');
    let hit = cache.get(rows);
    if (!hit || hit.sig !== sig) {
      // a week or month may stick out of the time asked for: it counts where most of it lies
      const pts = statPoints(rows, field).filter((p) => { const mid = (p[0] + p[2]) / 2; return mid >= res.from && mid < res.to; });
      hit = { sig, avg: cycleAverages(pts, plan.cycle, plan.bucket) };
      cache.set(rows, hit);
    }
    const at = (t) => {
      const v = hit.avg.get(cyclePhase(t, plan.cycle, plan.bucket));
      return v === undefined ? null : v;
    };
    let pts;
    if (plan.bar) {
      // bars shorter than an hour: their share of the hour for amounts, else the hour's value
      const part = field === 'change' ? Math.min(1, (UNIT_MS[plan.shown] || HOUR) / UNIT_MS[plan.bucket]) : 1;
      const k = ['5minute', '15minute'].includes(plan.shown) ? part : 1;
      pts = makeBuckets(range[0], range[1], plan.shown).map(([bs, be]) => { const v = at(bs); return [bs, v == null ? null : v * k, be]; });
    } else {
      // one step extra on each side, so the line reaches both edges
      const first = addUnit(floorUnit(range[0], plan.bucket), plan.bucket, -1);
      // against history an average sits in the middle of its step (a meter's reading at the end); statistics are drawn at the start
      const f = plan.stats || this._attrSeries(ec) || (ec.curve || this._config.curve) === 'step' ? 0 : field === 'state' ? 1 : 0.5;
      pts = makeBuckets(first, addUnit(range[1], plan.bucket), plan.bucket).map(([bs, be]) => [bs + (be - bs) * f, at(bs)]);
    }
    return pts.some((p) => p[1] != null) ? pts.map((p) => { const q = p.slice(); q[1] = this._transform(ec, p[1]); return q; }) : [];
  }

  /** How an entity is drawn in a time chart. */
  _seriesType(ec) {
    const t = this._config.chart_type;
    if (this._kind() === 'sparkline') return ec.type === 'bar' ? 'bar' : 'area';
    return ec.type || (t === 'bar' ? 'bar' : t === 'area' ? 'area' : 'line');
  }

  /** Fetch the comparison periods: {period key: {history, stats}}, with their original times.
   *  A failure here only leaves out the comparison, never the chart itself. */
  async _fetchCompare(range, sp) {
    const groups = new Map();
    for (const ec of this._config.entities) {
      for (const cmp of this._compares(ec, range)) {
        const bucket = cmp.avg ? this._avgPlan(ec, range).bucket : null;
        const key = bucket ? `${cmp.key}|${bucket}` : cmp.key;
        if (!groups.has(key)) groups.set(key, { cmp, key, bucket, ecs: [] });
        groups.get(key).ecs.push(ec);
      }
    }
    const out = {};
    await Promise.all([...groups.values()].map(async ({ cmp, key, bucket, ecs }) => {
      const now = Date.now();
      if (cmp.avg) {
        const avg = (out[key] = { stats: {}, from: cmp.from, to: cmp.to });
        try {
          avg.stats = (await fetchStatistics(this._hass, [...new Set(ecs.map((e) => e.entity))], cmp.from, cmp.to, bucket, ['mean', 'min', 'max', 'state', 'sum', 'change'])) || {};
        } catch (err) {
          // eslint-disable-next-line no-console
          console.warn('nightgraph-card: compare:', err);
        }
        return;
      }
      const own = this._ownSpan(now);
      const rolling = !this._fixedStart();
      // a rolling window moves on until the next reload: fetch what it will need
      const ahead = rolling || (own && own.movingEnd) ? (+this._config.refresh_interval || 3600) * 1000 + 10 * MIN : 0;
      const start = compareShift(cmp, range[0], -1) - (rolling ? Math.min(HOUR, (range[1] - range[0]) * 0.02) : 0);
      const end = Math.min(now, compareShift(cmp, range[1], -1) + ahead);
      const res = (out[cmp.key] = { history: {}, stats: {}, end });
      if (!(start < end)) return;
      const hist = ecs.filter((e) => this._usesHistory(e));
      const stat = ecs.filter((e) => this._usesStats(e));
      const ids = (l) => [...new Set(l.map((e) => e.entity))];
      const attrOf = (e) => !!e.attribute && !this._attrSeries(e);
      // 5-minute statistics are only kept for about 10 days
      const period = sp === '5minute' && now - start > 9 * DAY ? 'hour' : sp;
      try {
        const [plain, attr, stats] = await Promise.all([
          fetchHistory(this._hass, ids(hist.filter((e) => !attrOf(e))), start, end, false),
          fetchHistory(this._hass, ids(hist.filter(attrOf)), start, end, true),
          stat.length ? fetchStatisticsMeta(this._hass, ids(stat)).then((meta) => {
            Object.assign(this._raw.meta, meta);
            return fetchStatistics(this._hass, ids(stat), start, end, period, [...new Set(stat.map((e) => this._statType(e)))]);
          }) : {},
        ]);
        res.stats = stats || {};
        await Promise.all(hist.map(async (ec) => {
          res.history[histKey(ec)] = await this._comparePast(ec, ((attrOf(ec) ? attr : plain) || {})[ec.entity] || [], start, end);
        }));
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('nightgraph-card: compare:', err);
      }
    }));
    return out;
  }

  /** An entity's points from a comparison period, moved to the period shown. */
  _comparePoints(ec, cmp, type, range, unit, now) {
    const res = (this._raw.compare || {})[cmp.key];
    if (!res) return [];
    const stats = this._usesStats(ec);
    const src = stats ? res.stats[ec.entity] : res.history[histKey(ec)];
    if (!src || !src.length) return [];
    // moving many points takes a moment: keep the result until new data arrives
    const cache = this._cmpCache || (this._cmpCache = new WeakMap());
    const st = this._statType(ec);
    const sig = `${cmp.key}|${stats ? st : ''}|${stats && type === 'bar' ? unit : ''}|${NG_LOC.key}`;
    let hit = cache.get(src);
    if (!hit || hit.sig !== sig) {
      let pts = shiftPoints(stats ? statPoints(src, st) : src, cmp);
      if (stats && type === 'bar' && unit !== 'year') {
        // line the bars up with the bars they are compared with (weeks start on other dates other years)
        const seen = new Set();
        pts = pts.map((p) => {
          const bs = floorUnit(p[0] + (UNIT_MS[unit] || HOUR) / 2, unit);
          return [bs, p[1], addUnit(bs, unit)];
        }).filter((p) => !seen.has(p[0]) && seen.add(p[0]));
      }
      hit = { sig, pts };
      cache.set(src, hit);
    }
    // the last value is held to now, but not past what has been fetched
    const edge = Math.min(compareShift(cmp, Math.min(now, res.end)), range[1]);
    const pts = this._timePoints(ec, type, range, unit, edge, hit.pts);
    return type === 'bar' ? pts.filter((p) => p[0] < range[1]) : pts;
  }

  _scheduleRender() {
    if (this._renderPending) return;
    this._renderPending = true;
    requestAnimationFrame(() => {
      this._renderPending = false;
      this._render();
    });
  }

  _theme() {
    const cs = getComputedStyle(this);
    const v = (name, fb) => cs.getPropertyValue(name).trim() || fb;
    const bg = v('--ha-card-background', v('--card-background-color', '#1c1c1e'));
    return {
      text: v('--primary-text-color', '#e1e1e1'),
      sub: v('--secondary-text-color', '#9b9b9b'),
      grid: v('--ng-grid-color', rgba(v('--secondary-text-color', '#9b9b9b'), 0.18)),
      bg: parseColor(bg)[3] < 0.5 ? v('--primary-background-color', '#111') : bg,
      tooltipBg: v('--ng-tooltip-background', bg && parseColor(bg)[3] > 0.5 ? bg : v('--primary-background-color', '#111')),
      font: cs.fontFamily || 'Roboto, Noto, sans-serif',
    };
  }

  _entityInfo(ec, i) {
    const hass = this._hass;
    const st = hass.states[ec.entity];
    const meta = this._raw.meta[ec.entity];
    const reg = hass.entities && hass.entities[ec.entity];
    const name = ec.name || (st && st.attributes.friendly_name) || (meta && meta.name) || ec.entity;
    const unit = ec.unit !== undefined ? ec.unit
      : ec.attribute ? ''
        : (st && st.attributes.unit_of_measurement) || (meta && (meta.statistics_unit_of_measurement || meta.unit_of_measurement)) || '';
    let decimals = ec.decimals !== undefined && ec.decimals !== '' ? +ec.decimals
      : this._config.decimals !== undefined && this._config.decimals !== '' ? +this._config.decimals : null;
    if (decimals == null && reg && reg.display_precision != null) decimals = reg.display_precision;
    const color = resolveColor(this, ec.color, PALETTE[i % PALETTE.length]);
    let current = null;
    let rawState = null;
    if (st) {
      rawState = ec.attribute ? getAttr(st.attributes, ec.attribute) : st.state;
      if (this._attrSeries(ec)) {
        // a list plotted as a series: the value now (last point at or before now, else the first)
        const pts = this._attrSeriesPoints(ec);
        const i = binarySearch(pts, Date.now());
        const p = pts[i >= 0 ? i : 0];
        current = this._transform(ec, p ? p[1] : null);
      } else {
        current = this._transform(ec, this._num(ec, rawState));
      }
    }
    return { name, unit, decimals, color, current, rawState, st };
  }

  /** Number from a state or attribute value; attributes may be text, lists or objects. */
  _num(ec, raw, plan) {
    if (!ec.attribute) return toNumber(raw);
    const pl = plan || this._plan(ec);
    return attrNumber(raw, pl.mode, pl.valueKey);
  }

  /** How this entity reads its attribute (list path, list handling, row keys), from the attribute's shape now. */
  _plan(ec) {
    const st = this._hass && this._hass.states[ec.entity];
    return attrPlan(st ? st.attributes : null, ec);
  }

  /** Is this entity's attribute a list drawn as its own time series? */
  _attrSeries(ec) {
    if (ec && ec.data_generator) return true;
    if (!(ec && ec.attribute)) return false;
    const mode = this._plan(ec).mode;
    return mode === 'series' || mode === 'custom';
  }

  _attrSeriesPoints(ec) {
    const st = this._hass && this._hass.states[ec.entity];
    if (!st) return [];
    if (ec.data_generator) {
      const r = runGenerator(ec.data_generator, st, this._hass);
      if (r.error && !this._genWarned) { this._genWarned = true; console.warn('nightgraph-card: data_generator:', r.error); }
      return r.points;
    }
    const pl = attrPlan(st.attributes, ec);
    if (pl.mode === 'custom') {
      return attrCustomSeries(getAttr(st.attributes, pl.path), ec.row_time, ec.row_value || (pl.rowPath ? pl.rowPath : ''), this._rowSpacing(ec), ec.row_match, ec.row_match_key);
    }
    return attrSeries(getAttr(st.attributes, pl.path), pl.timeKey, pl.valueKey, this._rowSpacing(ec));
  }

  _rowSpacing(ec) {
    return rowSpacing(ec.attribute_interval);
  }

  /** How far past now the chart reaches (ms): 0 unless show_future is set.
   *  'auto' (or true) reaches the last future value that exists; a duration ("12h", or hours) is a fixed time ahead. */
  _futureMs(now) {
    const c = this._config;
    const f = c.show_future;
    if (f == null || f === false || f === '' || f === 0 || !['time', 'sparkline'].includes(this._kind())) return 0;
    if (f === true || String(f).trim().toLowerCase() === 'auto') {
      let end = 0;
      const defBar = c.chart_type === 'bar';
      for (const ec of c.entities) {
        if (!this._attrSeries(ec)) continue;
        const p = this._attrSeriesPoints(ec);
        if (!p.length) continue;
        let last = p[p.length - 1][0];
        // a bar covers its whole interval, so leave room for the last one
        if ((ec.type === 'bar' || (!ec.type && defBar)) && p.length > 1) last += last - p[p.length - 2][0];
        end = Math.max(end, last);
      }
      return Math.max(0, end - now);
    }
    return parseDuration(f) || 0;
  }

  _transform(ec, v) {
    if (v == null) return null;
    if (ec.multiply !== undefined && ec.multiply !== '') v *= +ec.multiply;
    if (ec.offset !== undefined && ec.offset !== '') v += +ec.offset;
    if (ec.invert) v = -v;
    return v;
  }

  _buildModel() {
    const c = this._config;
    const kind = this._kind();
    const range = this._range();
    const now = Date.now();
    const unit = this._bucketUnit(range);
    const model = {
      kind,
      theme: this._theme(),
      locale: (this._hass.locale && this._hass.locale.language) || this._hass.language || navigator.language,
      opt: c,
      start: range[0],
      end: c.span === 'rolling' && !this._ownSpan(now) ? Math.max(now, range[1]) : range[1],
      series: [],
      donut: c.chart_type === 'donut',
      bucketMs: UNIT_MS[unit] || HOUR,
      bucketUnit: unit === '5minute' || unit === '15minute' || unit === 'hour' ? 'time' : unit === 'week' ? 'day' : unit,
    };
    // a "now" marker, only when the chart shows future values
    if (c.now_line !== false && this._futureMs(now) > 0) model.nowLine = now;

    const infos = c.entities.map((ec, i) => this._entityInfo(ec, i));
    // optional: one Y axis per unit, for entities that don't pick an axis themselves
    const autoAxes = c.axes_by_unit && kind === 'time' ? unitAxisKeys(c.entities.map((ec, i) => (ec.axis || ec.hide_in_graph ? null : infos[i].unit || ''))) : [];
    c.entities.forEach((ec, i) => {
      const info = infos[i];
      const s = {
        id: String(i),
        entity: ec.entity,
        name: info.name,
        unit: info.unit,
        decimals: info.decimals,
        color: info.color,
        current: info.current,
        rawState: info.rawState,
        hidden: !!ec.hidden || !!ec.hide_in_graph || this._hiddenRuntime.has(String(i)),
        // shown in the header only: not drawn, not in the legend
        headerOnly: !!ec.hide_in_graph && !ec.hidden,
        type: this._seriesType(ec),
        axis: ec.axis || autoAxes[i] || 'left',
        curve: ec.curve || c.curve,
        lineWidth: ec.line_width !== undefined ? ec.line_width : c.line_width,
        fillOpacity: ec.fill_opacity !== undefined ? +ec.fill_opacity : c.fill_opacity !== undefined ? +c.fill_opacity : (kind === 'sparkline' ? 0.25 : undefined),
        showPoints: ec.show_points,
        // min / max markers: per entity, else the card's show.min_max
        minMax: minMaxMode(ec.min_max) || minMaxMode(c.show.min_max) || 'none',
        inBrush: !ec.hide_in_brush,
        thStyle: String((ec.threshold_style || c.threshold_style || 'color')).toLowerCase() === 'outline' ? 'outline' : 'color',
        thOutlineWidth: clamp(parseFloat(ec.threshold_outline_width ?? c.threshold_outline_width) || 1.5, 0.5, 10),
        thStrength: thStrength(ec.threshold_strength !== undefined && ec.threshold_strength !== '' ? ec.threshold_strength : c.threshold_strength),
        dash: ec.dash,
        min: ec.min !== undefined ? +ec.min : undefined,
        max: ec.max !== undefined ? +ec.max : undefined,
        points: [],
      };
      if (s.type !== 'area' && s.fillOpacity === undefined) s.fillOpacity = 0;

      if (kind === 'gauge') {
        s.value = info.current;
      } else if (kind === 'pie') {
        if (this._usesStats(ec)) {
          const pts = statPoints(this._raw.stats[ec.entity], this._statType(ec));
          const st = this._statType(ec);
          const vals = pts.map((p) => p[1]).filter((v) => v != null);
          let v = null;
          if (vals.length) {
            if (st === 'change' || st === 'sum') v = st === 'sum' ? vals[vals.length - 1] : vals.reduce((a, b) => a + b, 0);
            else if (st === 'max') v = Math.max(...vals);
            else if (st === 'min') v = Math.min(...vals);
            else if (st === 'state') v = vals[vals.length - 1];
            else v = vals.reduce((a, b) => a + b, 0) / vals.length;
          }
          s.value = this._transform(ec, v);
        } else {
          s.value = info.current;
        }
      } else {
        s.points = this._timePoints(ec, s.type, range, unit, now);
      }
      model.series.push(s);
      // optional: the same entity in earlier periods, paler and dashed
      this._compares(ec, range).forEach((cmp, j) => {
        const bar = s.type === 'bar';
        const type = bar ? 'bar' : 'line';
        const points = cmp.avg ? this._averagePoints(ec, cmp, range) : this._comparePoints(ec, cmp, type, range, unit, now);
        if (!points.length) return;
        const id = `${i}~${cmp.key}`;
        model.series.push({
          ...s,
          id,
          compare: cmp.key,
          name: `${s.name} (${compareLabel(cmp, this._spanInfo(range, now), model.locale)})`,
          color: mixColor(model.theme.bg, s.color, [0.6, 0.45, 0.35][Math.min(j, 2)]),
          current: null,
          rawState: null,
          hidden: this._hiddenRuntime.has(id),
          type,
          lineWidth: Math.max(1.5, +s.lineWidth || 0),
          fillOpacity: 0,
          showPoints: false,
          inBrush: false,
          dash: ['6 4', '2 4', '10 4 2 4'][j % 3],
          points,
        });
      });
    });

    if (kind === 'heatmap') model.heatmap = this._heatmap(model, range);
    return model;
  }

  /** `given`: points of a comparison period, already moved to this one; `now` is then where they end. */
  _timePoints(ec, type, range, unit, now, given) {
    let pts;
    if (this._usesStats(ec)) {
      const st = this._statType(ec);
      pts = given || statPoints(this._raw.stats[ec.entity], st);
      if (unit === 'year') {
        const agg = st === 'change' ? 'sum' : st === 'max' ? 'max' : st === 'min' ? 'min' : st === 'state' || st === 'sum' ? 'last' : 'mean';
        pts = makeBuckets(range[0], range[1], 'year').map(([bs, be]) => {
          const vals = pts.filter((p) => p[0] >= bs && p[0] < be && p[1] != null).map((p) => p[1]);
          let v = null;
          if (vals.length) {
            if (agg === 'sum') v = vals.reduce((a, b) => a + b, 0);
            else if (agg === 'max') v = Math.max(...vals);
            else if (agg === 'min') v = Math.min(...vals);
            else if (agg === 'last') v = vals[vals.length - 1];
            else v = vals.reduce((a, b) => a + b, 0) / vals.length;
          }
          return [bs, v, be];
        });
      }
      if (type !== 'bar') pts = pts.map((p) => [p[0], p[1]]);
    } else {
      const raw = given || this._raw.history[histKey(ec)] || [];
      if (type === 'bar') {
        // a list drawn as a series may hold future values: fill buckets up to its last interval, not just to now
        let cut = now;
        if (raw.length && this._attrSeries(ec)) {
          const lt = raw[raw.length - 1][0];
          cut = Math.max(now, lt + (raw.length > 1 ? lt - raw[raw.length - 2][0] : HOUR));
        }
        pts = aggregateBuckets(raw, makeBuckets(range[0], range[1], unit), this._aggregate(ec), cut);
      } else {
        pts = raw.slice();
        // calendar periods: drop values from before the start (e.g. yesterday's last value on "today").
        // Home Assistant stamps the carried-over value with the start time itself, so that one goes too
        // (lists keep a value at the start: there it is their own). It is kept only when the period
        // has no values of its own yet (the sensor hasn't changed since).
        if (this._fixedStart()) {
          const own = this._attrSeries(ec);
          const inside = pts.filter((p) => p[0] > range[0] || (own && p[0] === range[0]));
          pts = inside.length || !pts.length || (!given && range[0] > now) ? inside : [[range[0], pts[pts.length - 1][1]]];
        } else if (range[0] >= now - 1000 && pts.length && pts[0][0] < range[0]) {
          // hours_to_show 0 (future only): nothing from the past, the chart starts with the value at now
          const i = binarySearch(pts, range[0]);
          pts = [[range[0], pts[i][1]]].concat(pts.slice(i + 1).filter((p) => p[0] > range[0]));
        }
        // own span that ends in the past: nothing after its end, the value then is held to the edge
        if (now > range[1] && this._ownSpan()) {
          pts = pts.filter((p) => p[0] <= range[1]);
          if (pts.length && pts[pts.length - 1][1] != null && pts[pts.length - 1][0] < range[1]) pts.push([range[1], pts[pts.length - 1][1]]);
        }
        // extend the last known value to "now" so lines reach the right edge
        if (pts.length && now <= range[1] + 60e3 && pts[pts.length - 1][1] != null && pts[pts.length - 1][0] < now) {
          pts.push([now, pts[pts.length - 1][1]]);
        }
      }
    }
    if (ec.multiply !== undefined || ec.offset !== undefined || ec.invert) {
      pts = pts.map((p) => {
        const q = p.slice();
        q[1] = this._transform(ec, p[1]);
        return q;
      });
    }
    return pts;
  }

  _heatmap(model, range) {
    const c = this._config;
    const hc = c.heatmap || {};
    const s = model.series.find((x) => !x.hidden) || model.series[0];
    if (!s) return null;
    const ec = c.entities[+s.id];
    const days = [];
    for (let t = range[0]; t < range[1]; t = addUnit(t, 'day')) days.push(t);
    const dayIndex = new Map(days.map((d, i) => [d, i]));
    const cells = days.map(() => new Array(24).fill(null));
    let pts;
    if (this._usesStats(ec)) {
      pts = statPoints(this._raw.stats[ec.entity], this._statType(ec));
    } else {
      pts = aggregateBuckets(this._raw.history[histKey(ec)] || [], makeBuckets(range[0], Math.min(range[1], Date.now() + HOUR), 'hour'), this._aggregate(ec), Date.now());
    }
    let mn = Infinity;
    let mx = -Infinity;
    for (const p of pts) {
      if (p[1] == null) continue;
      const v = this._transform(ec, p[1]);
      const di = dayIndex.get(startOfDay(p[0]));
      if (di === undefined) continue;
      cells[di][wallParts(p[0]).h] = v;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    if (!isFinite(mn)) { mn = 0; mx = 1; }
    if (isNum(+hc.min) && hc.min !== undefined && hc.min !== '') mn = +hc.min;
    if (isNum(+hc.max) && hc.max !== undefined && hc.max !== '') mx = +hc.max;
    let colors;
    if (Array.isArray(hc.colors) && hc.colors.length >= 2) colors = hc.colors.map((x) => resolveColor(this, x, '#888'));
    else if (hc.color_min || hc.color_max) {
      colors = [resolveColor(this, hc.color_min, mixColor(model.theme.bg, s.color, 0.12)), resolveColor(this, hc.color_max, s.color)];
      if (hc.color_mid) colors.splice(1, 0, resolveColor(this, hc.color_mid, s.color));
    } else if (HEATMAP_SCHEMES[hc.scheme]) colors = HEATMAP_SCHEMES[hc.scheme];
    else colors = [mixColor(model.theme.bg, s.color, 0.1), s.color];
    const L = model.locale;
    return {
      days,
      rows: 24,
      cells,
      min: mn,
      max: mx,
      colors,
      unit: s.unit,
      decimals: s.decimals,
      name: s.name,
      thStrength: s.thStrength,
      // 00–23, or "12 AM"… on a 12-hour clock
      rowLabel: (r) => (/h1[12]/.test(dateFormat(L, { hour: 'numeric' }).resolvedOptions().hourCycle || '')
        ? dateFormat(L, { hour: 'numeric' }).format(new Date(wallTime(2000, 0, 1, r)))
        : String(r).padStart(2, '0')),
      colLabel: (d, cw) => (cw > 34
        ? dateFormat(L, { weekday: 'short', day: 'numeric' }).format(new Date(d))
        : dateFormat(L, { day: 'numeric' }).format(new Date(d))),
      cellTitle: (d, r) => {
        const hf = dateFormat(L, { hour: '2-digit', minute: '2-digit' });
        const w = wallParts(d);
        const t0 = wallTime(w.y, w.mo, w.d, r);
        return `${dateFormat(L, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(d))}, ${hf.format(new Date(t0))}–${hf.format(new Date(t0 + HOUR))}`;
      },
    };
  }

  _render() {
    const c = this._config;
    if (!c || !this._hass) return;
    const kind = this._kind();
    const show = c.show;

    // header
    this.$.title.textContent = c.title || '';
    this.$.header.hidden = !show.header || (!c.title && this.$.reset.hidden);

    let model;
    try {
      model = this._buildModel();
    } catch (err) {
      this._showMsg('Error: ' + (err && err.message));
      // eslint-disable-next-line no-console
      console.error(err);
      return;
    }

    // states row (current values)
    const statesOn = show.states && show.header && (kind === 'time');
    // legend_position: header: the current values are the legend (only when they are shown)
    const headerLegend = statesOn && show.legend && show.legend_position === 'header';
    this.$.states.hidden = !statesOn;
    if (statesOn) {
      this.$.states.innerHTML = model.series.filter((s) => {
        const ec = c.entities[parseInt(s.id, 10)];
        if (s.compare) return headerLegend && !ec.hide_in_legend;
        // as the legend: also series switched off here, and the ones without a value shown (name only)
        if (headerLegend) return !ec.hidden && !(ec.hide_state && (ec.hide_in_graph || ec.hide_in_legend));
        return !ec.hide_state && (!s.hidden || s.headerOnly);
      }).map((s) => {
        const ec = c.entities[parseInt(s.id, 10)];
        const toggle = headerLegend && !s.headerOnly && !ec.hide_in_legend;
        const off = toggle && this._hiddenRuntime.has(s.id);
        const name = `<div class="n"${toggle ? ` data-idx="${s.id}" title="Show / hide in the chart"` : ''}><span class="dot" style="background:${esc(s.color)}"></span>${esc(s.name)}</div>`;
        if (s.compare || (headerLegend && ec.hide_state)) return `<div class="state mini${off ? ' off' : ''}">${name}</div>`;
        return `
        <div class="state${off ? ' off' : ''}" data-entity="${esc(s.entity)}" title="${esc(s.entity)}">
          <div class="v">${esc(fmtNum(s.current != null ? s.current : lastValue(s.points), s.decimals, model.locale))}<span class="u">${esc(s.unit || '')}</span></div>
          ${name}
        </div>`;
      }).join('');
    }

    // legend
    // (legend_position: none hides it, like show.legend: false)
    const legendOn = show.legend && show.legend_position !== 'none' && !headerLegend && kind !== 'gauge' && kind !== 'sparkline';
    const top = show.legend_position === 'top';
    const legendEl = top ? this.$.legendTop : this.$.legendBottom;
    (top ? this.$.legendBottom : this.$.legendTop).hidden = true;
    const legendHtml = legendOn ? this._legendHtml(model) : '';
    legendEl.hidden = !legendHtml;
    if (legendHtml) legendEl.innerHTML = legendHtml;

    // messages
    if (!c.entities.length) this._showMsg('Add an entity to get started');
    else if (this._error) this._showMsg('Could not load data: ' + this._error);
    else if (this._loading && this._noData(model)) this._showMsg('Loading…');
    else if (this._noData(model)) this._showMsg('No data in this period');
    else this._showMsg(null);

    this._resize();
    const animate = this._animateNext && !this._loading && !this._noData(model);
    if (animate) this._animateNext = false;
    this.chart.setModel(model, animate);
    // brush: start with the configured window (e.g. the last 6 hours) once data is in
    if (c.brush && c.brush.enabled && !this._brushInit && !this._loading && !this._noData(model)) {
      this._brushInit = true;
      const span = parseDuration(c.brush.selection_span);
      if (span && span < model.end - model.start) {
        const [a] = brushWindow(c.brush.selection_start, span, model.start, model.end, Date.now());
        this.chart._setZoom(a, a + span);
      }
    }
  }

  _noData(model) {
    if (model.kind === 'gauge' || model.kind === 'pie') return !model.series.some((s) => s.value != null);
    if (model.kind === 'heatmap') return !model.heatmap || model.heatmap.cells.every((r) => r.every((v) => v == null));
    return !model.series.some((s) => s.points.some((p) => p[1] != null));
  }

  _showMsg(text) {
    this.$.msg.hidden = !text;
    this.$.msg.textContent = text || '';
  }

  _legendHtml(model) {
    const c = this._config;
    const L = model.locale;
    if (model.kind === 'heatmap') {
      const hm = model.heatmap;
      if (!hm) return '';
      const grad = `linear-gradient(90deg, ${hm.colors.join(', ')})`;
      return `<div class="li"><span>${esc(fmtNum(hm.min, hm.decimals, L))}</span><span class="grad" style="background:${grad}"></span><span>${esc(fmtNum(hm.max, hm.decimals, L))} ${esc(hm.unit || '')}</span></div>`;
    }
    const total = model.kind === 'pie' ? model.series.filter((s) => !s.hidden && s.value > 0).reduce((a, s) => a + s.value, 0) : 0;
    return model.series.filter((s) => !s.headerOnly && !(c.entities[parseInt(s.id, 10)] || {}).hide_in_legend).map((s) => {
      const off = this._hiddenRuntime.has(s.id);
      let extra = '';
      if (model.kind === 'pie') {
        extra = s.value != null ? ` <b>${esc(fmtNum(s.value, s.decimals, L))}${s.unit ? ' ' + esc(s.unit) : ''}</b>${total && !off ? ` · ${esc(fmtNum((s.value / total) * 100, 1, L))}%` : ''}` : '';
      } else if (this._config.show.legend_values) {
        const vals = s.points.filter((p) => p[0] >= model.start && p[0] <= model.end && p[1] != null).map((p) => p[1]);
        if (vals.length) {
          const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
          extra = ` <span>min <b>${esc(fmtNum(Math.min(...vals), s.decimals, L))}</b> · ø <b>${esc(fmtNum(avg, s.decimals, L))}</b> · max <b>${esc(fmtNum(Math.max(...vals), s.decimals, L))}</b></span>`;
        }
      }
      const cls = model.kind === 'pie' ? 'box' : s.type === 'bar' ? 'bar' : '';
      return `<div class="li${off ? ' off' : ''}" data-idx="${s.id}"><span class="sw ${cls}" style="background:${esc(s.color)}"></span><span class="ln">${esc(s.name)}</span>${extra}</div>`;
    }).join('');
  }
}

function histKey(ec) {
  let k = ec.entity + (ec.attribute ? '|' + ec.attribute : '');
  // two entries may read the same attribute in different ways
  if (ec.attribute) {
    const extra = ['attribute_list', 'attribute_value_key', 'attribute_time_key', 'attribute_interval', 'row_time', 'row_value', 'row_match', 'row_match_key']
      .filter((x) => ec[x] != null && ec[x] !== '').map((x) => `${x}=${ec[x]}`);
    if (extra.length) k += '|' + extra.join('|');
  }
  if (ec.data_generator) k += '|js=' + ec.data_generator;
  return k;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

// ---- editor.js ----
/* ---------------------------------------------------------------------------
 * editor.js — <nightgraph-card-editor>, the graphical configuration UI.
 * Plain DOM, no framework. Schema driven.
 * ------------------------------------------------------------------------- */

const ICONS = {
  line: '<path d="M3 17l5-6 4 3 5-7 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  area: '<path d="M3 18l5-6 4 3 5-7 4 4v6z" fill="currentColor" opacity=".35"/><path d="M3 18l5-6 4 3 5-7 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  bar: '<rect x="4" y="11" width="3.5" height="9" rx="1" fill="currentColor"/><rect x="10.2" y="5" width="3.5" height="15" rx="1" fill="currentColor"/><rect x="16.5" y="9" width="3.5" height="11" rx="1" fill="currentColor"/>',
  sparkline: '<text x="3" y="9" font-size="7" font-weight="700" fill="currentColor">21°</text><path d="M3 19l4-3 3 1 4-4 3 2 4-3v8H3z" fill="currentColor" opacity=".35"/><path d="M3 19l4-3 3 1 4-4 3 2 4-3" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  gauge: '<path d="M5 17a7.5 7.5 0 1 1 14 0" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" opacity=".35"/><path d="M5 17a7.5 7.5 0 0 1 9.5-9.3" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><path d="M12 14l3.5-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  pie: '<path d="M12 3a9 9 0 1 0 9 9h-9z" fill="currentColor" opacity=".45"/><path d="M14 1.5a9 9 0 0 1 8.5 8.5H14z" fill="currentColor"/>',
  donut: '<circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="4" opacity=".35"/><path d="M12 4.5a7.5 7.5 0 0 1 7.5 7.5" fill="none" stroke="currentColor" stroke-width="4"/>',
  heatmap: '<g fill="currentColor"><rect x="3" y="3" width="5" height="5" rx="1" opacity=".3"/><rect x="9.5" y="3" width="5" height="5" rx="1" opacity=".7"/><rect x="16" y="3" width="5" height="5" rx="1"/><rect x="3" y="9.5" width="5" height="5" rx="1" opacity=".8"/><rect x="9.5" y="9.5" width="5" height="5" rx="1" opacity=".45"/><rect x="16" y="9.5" width="5" height="5" rx="1" opacity=".2"/><rect x="3" y="16" width="5" height="5" rx="1" opacity=".55"/><rect x="9.5" y="16" width="5" height="5" rx="1"/><rect x="16" y="16" width="5" height="5" rx="1" opacity=".6"/></g>',
};
const TYPE_LABELS = { line: 'Line', area: 'Area', bar: 'Bar', sparkline: 'Sparkline', gauge: 'Gauge', pie: 'Pie', donut: 'Donut', heatmap: 'Heatmap' };

/** Starting point for the JavaScript data field: one point per attribute named like "t13.75" (13:45 today). */
const GEN_TEMPLATE = `// Return a list of [time, value].
// Example: attributes named t13.75 hold the value for 13:45 today.
return Object.entries(attributes)
  .filter(([key]) => /^t[\\d.]+$/.test(key))
  .map(([key, value]) => [today + parseFloat(key.slice(1)) * HOUR, value]);`;

const OPT = {
  span: [['rolling', 'Rolling window (hours)'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['this_week', 'This week'], ['last_week', 'Last week'], ['this_month', 'This month'], ['last_month', 'Last month'], ['this_year', 'This year'], ['__whole', 'Whole periods (e.g. the last 7 days)'], ['__own', 'Custom start and end']],
  whole_unit: [['hour', 'Hours'], ['day', 'Days'], ['week', 'Weeks'], ['month', 'Months'], ['year', 'Years']],
  source: [['history', 'History (recorder states)'], ['statistics', 'Long-term statistics']],
  period: [['auto', 'Auto'], ['5minute', '5 minutes'], ['15minute', '15 minutes'], ['hour', 'Hour'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year']],
  stat_type: [['auto', 'Auto'], ['mean', 'Mean'], ['min', 'Min'], ['max', 'Max'], ['change', 'Change (consumption)'], ['sum', 'Sum (running total)'], ['state', 'State (meter reading)']],
  aggregate: [['auto', 'Auto'], ['mean', 'Mean (time weighted)'], ['min', 'Min'], ['max', 'Max'], ['median', 'Median'], ['first', 'First'], ['last', 'Last'], ['sum', 'Sum of samples'], ['delta', 'Delta (increase, for counters)'], ['count', 'Count of changes']],
  curve: [['smooth', 'Smooth'], ['linear', 'Linear'], ['step', 'Step']],
  legend_position: [['bottom', 'Bottom'], ['top', 'Top'], ['header', 'In the header (the current values)'], ['none', 'None (hidden)']],
  series_type: [['', 'Same as chart'], ['line', 'Line'], ['area', 'Area'], ['bar', 'Bar']],
  axis: [['left', 'Left'], ['right', 'Right']],
  scheme: [['mono', 'Entity color'], ['thermal', 'Thermal'], ['viridis', 'Viridis'], ['night', 'Night'], ['ocean', 'Ocean'], ['fire', 'Fire']],
};

const EDITOR_CSS = `
:host { display: block; --ng-accent: var(--primary-color, #03a9f4); }
* { box-sizing: border-box; }
.tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--divider-color, #444); margin-bottom: 14px; overflow-x: auto; }
.tab { background: none; border: none; color: var(--secondary-text-color); font: inherit; font-size: 14px; font-weight: 500; padding: 10px 12px; cursor: pointer; border-bottom: 2px solid transparent; white-space: nowrap; }
.tab.on { color: var(--ng-accent); border-bottom-color: var(--ng-accent); }
.types { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 16px; }
.tile { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 10px 4px 8px; border-radius: 12px; cursor: pointer; border: 1px solid var(--divider-color, #444); background: none; color: var(--secondary-text-color); font: inherit; font-size: 12px; }
.tile svg { width: 28px; height: 28px; }
.tile.on { border-color: var(--ng-accent); color: var(--ng-accent); background: color-mix(in srgb, var(--ng-accent) 10%, transparent); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px 14px; }
.full { grid-column: 1 / -1; }
.f { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.f > span { font-size: 12px; color: var(--secondary-text-color); }
.f small { font-size: 11px; color: var(--secondary-text-color); opacity: .8; }
input, select { width: 100%; font: inherit; font-size: 14px; color: var(--primary-text-color); background: var(--secondary-background-color, rgba(127,127,127,.12)); border: 1px solid var(--divider-color, #444); border-radius: 8px; padding: 8px 10px; min-height: 38px; }
input:focus, select:focus { outline: none; border-color: var(--ng-accent); }
.sw { display: flex; align-items: center; gap: 10px; cursor: pointer; font-size: 14px; color: var(--primary-text-color); min-height: 38px; }
.sw input { display: none; }
.sw i { width: 34px; height: 20px; border-radius: 10px; background: var(--divider-color, #555); position: relative; flex: none; transition: background .15s; }
.sw i::after { content: ''; position: absolute; left: 3px; top: 3px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: left .15s; }
.sw input:checked + i { background: var(--ng-accent); }
.sw input:checked + i::after { left: 17px; }
.color { display: flex; gap: 6px; align-items: center; }
.color input[type=color] { width: 46px; padding: 2px; flex: none; cursor: pointer; }
.color .auto { font-size: 12px; color: var(--secondary-text-color); flex: 1; }
.btn { font: inherit; font-size: 13px; border-radius: 8px; padding: 7px 12px; cursor: pointer; border: 1px solid var(--divider-color, #444); background: none; color: var(--primary-text-color); }
.btn.primary { background: var(--ng-accent); border-color: var(--ng-accent); color: var(--text-primary-color, #fff); }
.btn.icon { padding: 5px 9px; }
.h { font-size: 13px; font-weight: 600; color: var(--primary-text-color); margin: 18px 0 8px; text-transform: uppercase; letter-spacing: .04em; opacity: .8; }
.h:first-child { margin-top: 0; }
.ent { border: 1px solid var(--divider-color, #444); border-radius: 12px; margin-bottom: 10px; overflow: hidden; }
.ent-h { display: flex; align-items: center; gap: 10px; padding: 8px 10px; cursor: pointer; }
.ent-h .dot { width: 14px; height: 14px; border-radius: 50%; flex: none; }
.ent-h .nm { flex: 1; min-width: 0; }
.ent-h .nm b { display: block; font-weight: 500; font-size: 14px; color: var(--primary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ent-h .nm small { color: var(--secondary-text-color); font-size: 12px; }
.ent-b { padding: 12px 12px 6px; border-top: 1px solid var(--divider-color, #444); }
.ent-b > .grid { margin-bottom: 10px; }
.sec { border-top: 1px solid var(--divider-color, #444); }
.sec-h { display: flex; align-items: baseline; gap: 8px; width: 100%; background: none; border: none; font: inherit; color: var(--primary-text-color); padding: 10px 2px; cursor: pointer; text-align: left; }
.sec-h b { font-size: 13px; font-weight: 500; flex: none; }
.sec-h small { flex: 1; min-width: 0; font-size: 12px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: right; }
.sec-h .arr { display: inline-block; width: 10px; color: var(--secondary-text-color); transition: transform .15s; }
.sec.on .sec-h .arr { transform: rotate(90deg); }
.sec.on .sec-h small { visibility: hidden; }
.sec-b { padding: 2px 2px 14px; }
.add { display: flex; gap: 8px; margin-top: 6px; }
.add input { flex: 1; }
.th { display: grid; grid-template-columns: minmax(118px, auto) 1fr 56px 1.2fr auto; gap: 8px; align-items: center; margin-bottom: 8px; }
@media (max-width: 460px) { .th { grid-template-columns: 1fr 1fr 56px auto; } .th input[type=text] { grid-column: 1 / -2; grid-row: 2; } }
.th input[type=color] { padding: 2px; cursor: pointer; }
.hint.warn { color: var(--warning-color, #f4a261); }
.hint { font-size: 12px; color: var(--secondary-text-color); margin: 6px 0 0; line-height: 1.4; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.chip { font: inherit; font-size: 12px; padding: 3px 10px; border-radius: 12px; border: 1px solid var(--divider-color, #444); background: none; color: var(--secondary-text-color); cursor: pointer; }
.chip.on { border-color: var(--ng-accent); color: var(--ng-accent); }
`;

class NightGraphCardEditor extends HTMLElement {
  constructor() {
    super();
    this._tab = 'chart';
    this._open = new Set([0]);
    this._secs = new Set();
    this.attachShadow({ mode: 'open' });
    this.shadowRoot.addEventListener('change', (e) => this._onInput(e, false));
    this.shadowRoot.addEventListener('input', (e) => this._onInput(e, true));
    this.shadowRoot.addEventListener('click', (e) => this._onClick(e));
  }

  setConfig(config) {
    const incoming = JSON.stringify(config);
    if (incoming === this._lastSent && this._rendered) return;
    this._config = clone(config) || {};
    if (Array.isArray(this._config.entities)) this._config.entities = normalizeEntities(this._config.entities);
    if (this._config.brush === true) this._config.brush = { enabled: true };
    this._render();
  }

  set hass(hass) {
    setLocale(hass);
    const n = hass ? Object.keys(hass.states).length : 0;
    const first = !this._hass;
    this._hass = hass;
    if (first || n !== this._nStates) {
      this._nStates = n;
      if (this._config) this._render();
    }
  }

  /* ------------------------------ helpers ------------------------------ */

  get _c() { return this._config; }
  _type() { return this._c.chart_type || 'line'; }
  _isTime() { return ['line', 'area', 'bar', 'sparkline'].includes(this._type()); }
  _stats() { return (this._c.source || 'history') === 'statistics'; }
  _hasBars() { return this._type() === 'bar' || (this._isTime() && (this._c.entities || []).some((e) => e.type === 'bar')); }
  /** Shape of an entity's attribute value now: is it a list/object, and which keys do its items have? */
  _attrShape(ec) {
    const st = this._hass && ec && ec.entity && this._hass.states[ec.entity];
    const attrs = st ? st.attributes : null;
    const plan = attrPlan(attrs, ec || {});
    const raw = attrs && ec.attribute ? parseJsonish(getAttr(attrs, plan.path)) : undefined;
    const list = raw != null && typeof raw === 'object';
    const items = Array.isArray(raw) ? raw : list ? Object.values(raw) : [];
    const first = items.map(parseJsonish).find((x) => x && typeof x === 'object' && !Array.isArray(x));
    return {
      list,
      isMap: list && !Array.isArray(raw),
      plan,
      first,
      keys: first ? Object.keys(first) : [],
      timeKey: first ? attrTimeKey(first, ec.attribute_time_key) : null,
      valueKey: first ? attrValueKey(first, plan.valueKey) : null,
    };
  }

  /** Preview of a data generator: its first points, or its error. */
  _genPreview(ec) {
    const st = this._hass && this._hass.states[ec.entity];
    if (!st || ec.data_generator == null) return '';
    const r = runGenerator(ec.data_generator, st, this._hass);
    if (r.error) return `<p class="hint" style="color:var(--error-color,#ef476f)">Error: ${esc(r.error)}</p>`;
    return this._pointsHint(r.points);
  }

  _pointsHint(pts) {
    if (!pts.length) return '<p class="hint">Preview: no points.</p>';
    const L = (this._hass.locale && this._hass.locale.language) || undefined;
    const fmt = (t) => dateFormat(L, { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(t));
    const shown = pts.slice(0, 3).map(([t, v]) => `${esc(fmt(t))} → <b>${v == null ? '–' : esc(fmtNum(v, null, L))}</b>`).join(' · ');
    return `<p class="hint">Preview (${pts.length} points): ${shown}${pts.length > 3 ? ' …' : ''}</p>`;
  }

  /** A short preview of the points a list attribute gives: count and the first few. */
  _attrPreview(ec, pl) {
    const st = this._hass && this._hass.states[ec.entity];
    if (!st) return '';
    const raw = getAttr(st.attributes, pl.path);
    const sp = rowSpacing(ec.attribute_interval);
    const pts = pl.mode === 'custom'
      ? attrCustomSeries(raw, ec.row_time, ec.row_value || pl.rowPath || '', sp, ec.row_match, ec.row_match_key)
      : attrSeries(raw, pl.timeKey, pl.valueKey, sp);
    let warn = '';
    const perr = pl.mode === 'custom' ? rowMatchError(ec.row_match) : null;
    if (perr) warn += `<p class="hint warn">⚠ Can't read the pattern: ${esc(perr)}</p>`;
    if (pl.mode === 'custom' && ec.row_match && !perr) {
      const subs = rowSubjects(raw, ec.row_match_key);
      const chk = patternCheck(subs, ec.row_match);
      const sug = suggestPattern(subs);
      const tip = sug && sug !== ec.row_match ? ` Try <b>${esc(sug)}</b>.` : '';
      if (chk.problem) {
        const pr = chk.problem;
        warn += `<p class="hint warn">⚠ ${esc(pr.part)} ${esc(String(pr.value))} in “${esc(pr.text)}” can't be right${pr.part === 'minute' ? ', so these look like decimal hours' : ''}. ${chk.matched - chk.good} of ${chk.matched} rows read wrong.${tip}</p>`;
      }
      const skipped = chk.unmatched.length;
      if (skipped) warn += `<p class="hint">${skipped} of ${chk.total} names don't match and are left out: ${esc(chk.unmatched.slice(0, 4).join(', '))}${skipped > 4 ? ' …' : ''}${!chk.problem && skipped > chk.total / 4 ? '.' + tip : ''}</p>`;
    }
    if (!pts.length) return `${warn}<p class="hint">Preview: no points. ${ec.row_match ? 'Check that the pattern matches, and the time of each row.' : 'Check the time of each row.'}</p>`;
    const L = (this._hass.locale && this._hass.locale.language) || undefined;
    const fmt = (t) => dateFormat(L, { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(t));
    const shown = pts.slice(0, 3).map(([t, v]) => `${esc(fmt(t))} → <b>${v == null ? '–' : esc(fmtNum(v, null, L))}</b>`).join(' · ');
    return `${warn}<p class="hint">Preview (${pts.length} points): ${shown}${pts.length > 3 ? ' …' : ''}</p>`;
  }

  /** Options for a row key select: each key with an example value from the first row. */
  _keyOpts(sh, auto) {
    const ex = (x) => {
      if (x != null && typeof x === 'object') return Array.isArray(x) ? 'list' : 'object';
      const t = String(x);
      return t.length > 22 ? t.slice(0, 21) + '…' : t;
    };
    return [['', auto]].concat(sh.keys.map((k) => [k, `${k} (e.g. ${ex(sh.first[k])})`]));
  }

  /** The unit an entity shows (as the card works it out, without statistics metadata). */
  _unitOf(ec) {
    if (ec.unit !== undefined) return ec.unit;
    if (ec.attribute) return '';
    const st = this._hass && this._hass.states[ec.entity];
    return (st && st.attributes.unit_of_measurement) || '';
  }

  /** The Y axis each entity ends up on: its own pick, else per unit (axes_by_unit), else left. */
  _axisKeys() {
    const ents = this._c.entities || [];
    const auto = this._c.axes_by_unit ? unitAxisKeys(ents.map((e) => (e.axis ? null : this._unitOf(e)))) : [];
    return ents.map((e, i) => (e.axis ? String(e.axis) : auto[i] || 'left'));
  }

  /** Y axis choices for one entity: left, right, the extra axes in use, or a new one. */
  _axisOpts(i) {
    const ec = (this._c.entities || [])[i] || {};
    const auto = this._c.axes_by_unit ? unitAxisKeys((this._c.entities || []).map((e) => (e.axis ? null : this._unitOf(e)))) : [];
    const o = this._c.axes_by_unit ? [['', `Auto by unit (${auto[i] || this._axisKeys()[i]})`]] : [];
    o.push(['left', 'Left'], ['right', 'Right']);
    const extra = new Set(this._axisKeys().filter((k) => k !== 'left' && k !== 'right'));
    Object.keys(this._c.y_axes || {}).forEach((k) => extra.add(k));
    if (ec.axis && ec.axis !== 'left' && ec.axis !== 'right') extra.add(String(ec.axis));
    for (const k of extra) o.push([k, `Extra axis: ${k}`]);
    o.push(['__new', '+ New axis']);
    return o;
  }

  /** A name for a new axis: the entity's unit when free, else "axis 2", "axis 3"… */
  _newAxisName(i) {
    const used = new Set(this._axisKeys().concat(Object.keys(this._c.y_axes || {}), ['left', 'right']));
    const u = this._unitOf(this._c.entities[i] || {});
    if (u && !used.has(u) && !u.includes('.')) return u;
    let n = 2;
    while (used.has(`axis ${n}`)) n++;
    return `axis ${n}`;
  }

  /** Is the brush turned on (brush: true or brush.enabled)? */
  _brushOn() {
    const b = this._c.brush;
    return b === true || !!(b && typeof b === 'object' && b.enabled !== false);
  }

  _val(p) {
    const v = getPath(this._c, p);
    if (v !== undefined) return v;
    return /^entities\./.test(p) ? undefined : getPath(DEFAULTS, p);
  }

  /** Which kind of time range is set: a span name, '__whole' (n whole periods) or '__own' (start / end as text). */
  _spanMode() {
    const { start, end } = this._c;
    if (start == null || start === '') return this._spanOwn ? '__own' : this._val('span');
    return !this._spanOwn && wholeSpan(start, end) ? '__whole' : '__own';
  }

  /** The time range fields that aren't stored as they are shown. */
  _setSpan(p, v) {
    const c = this._c;
    const w = wholeSpan(c.start, c.end) || { unit: 'day', n: 7, current: true };
    if (p === '__span') {
      this._spanOwn = v === '__own';
      if (v === '__whole' || v === '__own') {
        if (v === '__whole' || c.start == null || c.start === '') Object.assign(c, wholeSpanConfig(w.unit, w.n, w.current));
        delete c.span;
      } else {
        delete c.start;
        delete c.end;
        setPath(c, 'span', v === DEFAULTS.span ? undefined : v);
      }
      return;
    }
    if (p === '__whole.unit') w.unit = v;
    if (p === '__whole.n') w.n = v == null ? 7 : clamp(v, 0, 9999);
    if (p === '__whole.current') w.current = !!v;
    Object.assign(c, wholeSpanConfig(w.unit, w.n, w.current));
  }

  /** What start / end give right now, as text. */
  _spanPreview() {
    const { start, end } = this._c;
    if (start == null || start === '') return '<p class="hint">Fill in a start.</p>';
    const now = Date.now();
    const r = customSpan(start, end, now);
    if (!r) {
      const bad = !parseEdge(start, false, now) ? `Can't read the start "${esc(start)}".`
        : end != null && end !== '' && !parseEdge(end, true, now) ? `Can't read the end "${esc(end)}".` : 'The end must be after the start.';
      return `<p class="hint">⚠ ${bad} Until then the chart shows its ordinary time range.</p>`;
    }
    const L = (this._hass && this._hass.locale && this._hass.locale.language) || (this._hass && this._hass.language) || navigator.language;
    const f = dateFormat(L, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    return `<p class="hint">Shows now: ${esc(f.format(r.start))} – ${esc(f.format(r.end))}</p>`;
  }

  /** Bars per day or longer in a rolling window start and end in the middle of a period: the whole periods to offer instead. */
  _wholeTip() {
    if (this._spanMode() !== 'rolling' || !this._isTime() || !this._hasBars()) return null;
    const ms = parseDuration(this._val('hours_to_show'));
    if (!ms) return null;
    const p = this._val('period');
    const unit = p && p !== 'auto' ? p : autoPeriod(ms, true);
    if (!['day', 'week', 'month', 'year'].includes(unit)) return null;
    return { unit, n: Math.max(1, Math.round(ms / UNIT_MS[unit])) };
  }

  _emit() {
    const cfg = this._c;
    if (Array.isArray(cfg.entities)) cfg.entities = cfg.entities.filter(Boolean);
    if (Array.isArray(cfg.thresholds)) {
      cfg.thresholds = cfg.thresholds.filter(Boolean);
      if (!cfg.thresholds.length) delete cfg.thresholds;
    }
    this._lastSent = JSON.stringify(cfg);
    this.dispatchEvent(new CustomEvent('config-changed', { detail: { config: clone(cfg) }, bubbles: true, composed: true }));
  }

  /* ------------------------------ events ------------------------------- */

  _onInput(e, live) {
    const el = e.target;
    const p = el.dataset && el.dataset.p;
    if (!p) return;
    const t = el.dataset.t;
    if (live && !(t === 'color' || t === 'bool' || t === 'boolinv' || t === 'range')) return;
    if (!live && (t === 'color' || t === 'range')) return;
    let v;
    if (t === 'bool') v = el.checked;
    else if (t === 'boolinv') v = el.checked ? undefined : true; // checked = shown, stored as hide_* only when hidden
    else if (t === 'number' || t === 'range') v = el.value === '' ? undefined : +el.value;
    else v = el.value === '' ? undefined : el.value;
    if (t === 'number' && v !== undefined && !isFinite(v)) v = undefined;
    // durations and sizes: a plain number is stored as a number (hours / pixels)
    if (t === 'text' && typeof v === 'string' && /^(hours_to_show|font_size\.)/.test(p) && /^\d+(\.\d+)?$/.test(v.trim())) v = +v.trim();
    // on/off kept as true/false, like before it had more choices
    if (p === 'show.min_max' && (v === 'true' || v === 'false')) v = v === 'true';
    if (v === '__new' && /^entities\.\d+\.axis$/.test(p)) v = this._newAxisName(+p.split('.')[1]);
    if (/^__/.test(p)) this._setSpan(p, v);
    else if (!/^entities\.|^thresholds\./.test(p) && v !== undefined && JSON.stringify(v) === JSON.stringify(getPath(DEFAULTS, p)) && getPath(this._c, p) === undefined) {
      // still default: keep config tidy
    } else {
      setPath(this._c, p, v);
    }
    if (/^entities\.\d+\.attribute$/.test(p) && el.tagName === 'SELECT') {
      // a new attribute picked from the list: start its list settings fresh, and plot timed rows over time
      const ec = this._c.entities[+p.split('.')[1]];
      if (ec.attribute === '__js') {
        delete ec.attribute;
        if (!ec.data_generator) ec.data_generator = GEN_TEMPLATE;
      } else {
        delete ec.data_generator;
      }
      delete ec.attribute_list;
      delete ec.attribute_value_key;
      delete ec.attribute_time_key;
      for (const k of ['row_match', 'row_match_key', 'row_value', 'row_time', 'attribute_interval']) delete ec[k];
      const sh = ec.attribute ? this._attrShape(ec) : null;
      if (ec.attribute === '*') ec.attribute_list = 'custom';
      else if (sh && sh.plan.rowPath == null && sh.first && sh.timeKey && sh.valueKey) ec.attribute_list = 'series';
    }
    if (/^entities\.\d+\.(entity|color|name)$/.test(p)) this._updateEntityHeader(+p.split('.')[1]);
    if (t === 'color') {
      const auto = el.parentElement.querySelector('.auto');
      if (auto) auto.textContent = '';
    }
    this._emit();
    if (el.dataset.rr) this._render();
  }

  _onClick(e) {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    const i = el.dataset.i !== undefined ? +el.dataset.i : null;
    const c = this._c;
    const ents = (c.entities = c.entities || []);
    switch (act) {
      case 'tab': this._tab = el.dataset.v; this._render(); return;
      case 'sec': {
        const k = el.dataset.v;
        if (this._secs.has(k)) this._secs.delete(k);
        else this._secs.add(k);
        this._render();
        return;
      }
      case 'set': {
        e.preventDefault();
        const inp = this.shadowRoot.querySelector(`input[data-p="${el.dataset.p}"]`);
        if (!inp) return;
        inp.value = el.dataset.v;
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
      case 'ins': {
        e.preventDefault();
        const inp = this.shadowRoot.querySelector(`input[data-p="${el.dataset.p}"]`);
        if (!inp) return;
        const cur = inp.value.trim();
        inp.value = cur ? `${cur} ${el.dataset.v}` : el.dataset.v;
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
      case 'type':
        c.chart_type = el.dataset.v;
        this._emit();
        this._render();
        return;
      case 'hours':
        c.span = 'rolling';
        c.hours_to_show = +el.dataset.v;
        this._emit();
        this._render();
        return;
      case 'whole':
        Object.assign(c, wholeSpanConfig(el.dataset.v, +el.dataset.n, true));
        delete c.span;
        this._spanOwn = false;
        this._emit();
        this._render();
        return;
      case 'toggle':
        if (this._open.has(i)) this._open.delete(i); else this._open.add(i);
        this._render();
        return;
      case 'up':
      case 'down': {
        e.stopPropagation();
        const j = act === 'up' ? i - 1 : i + 1;
        if (j < 0 || j >= ents.length) return;
        [ents[i], ents[j]] = [ents[j], ents[i]];
        this._open = new Set([j]);
        this._secs = new Set([...this._secs].map((k) => k.replace(/^\d+/, (n) => (+n === i ? j : +n === j ? i : n))));
        this._emit();
        this._render();
        return;
      }
      case 'del':
        e.stopPropagation();
        ents.splice(i, 1);
        this._open = new Set();
        this._secs = new Set();
        this._emit();
        this._render();
        return;
      case 'add': {
        const inp = this.shadowRoot.querySelector('#add-entity');
        const id = inp && inp.value.trim();
        if (!id) { if (inp) inp.focus(); return; }
        ents.push({ entity: id });
        this._open = new Set([ents.length - 1]);
        this._emit();
        this._render();
        return;
      }
      case 'clear-color':
        setPath(c, el.dataset.p, undefined);
        this._emit();
        this._render();
        return;
      case 'add-th': {
        const th = (c.thresholds = c.thresholds || []);
        const last = th[th.length - 1];
        th.push({ value: last ? +last.value + 10 : 0, color: PALETTE[(th.length + 3) % PALETTE.length] });
        this._emit();
        this._render();
        return;
      }
      case 'del-th':
        c.thresholds.splice(i, 1);
        this._emit();
        this._render();
        return;
      default:
    }
  }

  _updateEntityHeader(i) {
    const row = this.shadowRoot.querySelector(`.ent[data-i="${i}"]`);
    if (!row) return;
    const ec = this._c.entities[i];
    const st = this._hass && this._hass.states[ec.entity];
    row.querySelector('.nm b').textContent = ec.name || (st && st.attributes.friendly_name) || ec.entity || 'New entity';
    row.querySelector('.nm small').textContent = ec.entity || '';
    row.querySelector('.dot').style.background = resolveColor(this, ec.color, PALETTE[i % PALETTE.length]);
  }

  /* ------------------------------ fields ------------------------------- */

  _field(f) {
    const v = 'v' in f ? f.v : this._val(f.p);
    const rr = f.rr ? ' data-rr="1"' : '';
    const cls = f.full ? 'f full' : 'f';
    const help = f.h ? `<small>${esc(f.h)}</small>` : '';
    switch (f.t) {
      case 'html':
        return `<div class="f full">${f.html || ''}</div>`;
      case 'code':
        return `<label class="f full"><span>${esc(f.l)}</span><textarea data-p="${f.p}" data-t="text" data-rr="1" rows="8" spellcheck="false" style="font-family:monospace;font-size:12px;width:100%;box-sizing:border-box;resize:vertical">${v == null ? '' : esc(v)}</textarea>${help}</label>`;
      case 'expr':
        // text field with chips that add a row key (or variable) to it
        return `<label class="f full"><span>${esc(f.l)}</span><input type="text" data-p="${f.p}" data-t="text" data-rr="1" value="${v == null ? '' : esc(v)}" placeholder="${esc(f.ph || '')}" spellcheck="false" style="font-family:monospace">${help}</label>${
          (f.toks || []).length ? `<div class="chips full">${f.toks.map((k) => `<button class="chip" data-act="ins" data-p="${f.p}" data-v="${esc(k)}">${esc(k)}</button>`).join('')}</div>` : ''}`;
      case 'bool':
        return `<label class="sw${f.full ? ' full' : ''}"><input type="checkbox" data-p="${f.p}" data-t="bool"${rr}${v ? ' checked' : ''}><i></i>${esc(f.l)}</label>`;
      case 'select':
        return `<label class="${cls}"><span>${esc(f.l)}</span><select data-p="${f.p}" data-t="select"${rr}>${
          f.o.map(([ov, ol]) => `<option value="${esc(ov)}"${String(v == null ? '' : v) === String(ov) ? ' selected' : ''}>${esc(ol)}</option>`).join('')
        }</select>${help}</label>`;
      case 'number':
        return `<label class="${cls}"><span>${esc(f.l)}</span><input type="number" data-p="${f.p}" data-t="number"${rr} value="${v == null ? '' : esc(v)}" placeholder="${esc(f.ph || 'auto')}"${f.step ? ` step="${f.step}"` : ' step="any"'}${f.min != null ? ` min="${f.min}"` : ''}${f.max != null ? ` max="${f.max}"` : ''}>${help}</label>`;
      case 'color': {
        const auto = v == null || v === '';
        const shown = toHex(resolveColor(this, v, f.def || PALETTE[0]));
        return `<label class="${cls}"><span>${esc(f.l)}</span><div class="color"><input type="color" data-p="${f.p}" data-t="color" value="${shown}"><span class="auto">${auto ? 'auto' : esc(v)}</span>${auto ? '' : `<button class="btn icon" data-act="clear-color" data-p="${f.p}" title="Reset to automatic">✕</button>`}</div>${help}</label>`;
      }
      case 'entity':
        return `<label class="${cls}"><span>${esc(f.l)}</span><input type="text" list="ng-entities" data-p="${f.p}" data-t="text"${rr} value="${esc(v || '')}" placeholder="sensor.living_room_temperature" spellcheck="false" autocomplete="off">${help}</label>`;
      case 'attr': {
        const st = this._hass && f.entity && this._hass.states[f.entity];
        // every attribute except display metadata; numeric ones first
        const skip = ['friendly_name', 'icon', 'entity_picture', 'unit_of_measurement', 'device_class', 'state_class', 'supported_features', 'attribution'];
        const all = st ? Object.keys(st.attributes).filter((k) => !skip.includes(k)) : [];
        const kindOf = (k) => {
          const x = parseJsonish(st.attributes[k]);
          if (Array.isArray(x)) return `list of ${x.length}`;
          if (x && typeof x === 'object') return 'object';
          if (looseNumber(x) != null) return '';
          return x == null ? 'empty now' : 'text, no number now';
        };
        const attrs = all.filter((k) => kindOf(k) === '').concat(all.filter((k) => kindOf(k) !== ''));
        if (v && v !== '*' && !attrs.includes(v)) attrs.unshift(v);
        const label = (a) => {
          if (!st || !(a in st.attributes)) return a === v && v ? `${a} (path)` : a;
          const k = kindOf(a);
          return k ? `${a} (${k})` : a;
        };
        // lists of rows: offer every numeric value in the rows, e.g. "data[*].sun" (that value on each row)
        const rowOpts = [];
        for (const a of all) {
          const x = parseJsonish(st.attributes[a]);
          if (!Array.isArray(x)) continue;
          const first = x.map(parseJsonish).find((r) => r && typeof r === 'object' && !Array.isArray(r));
          if (!first) continue;
          const tk = attrTimeKey(first);
          for (const k of Object.keys(first)) {
            if (k === tk || looseNumber(first[k]) == null) continue;
            rowOpts.push([`${a}[*].${/^[\w-]+$/.test(k) ? k : `['${k}']`}`.replace(/\.\[/, '['), `${a} → ${k} on each row${tk ? ' (over time)' : ' (one per hour from now)'}`]);
          }
        }
        if (v && rowOpts.some((o) => o[0] === v)) attrs.splice(attrs.indexOf(v), 1);
        return `<label class="${cls}"><span>${esc(f.l)}</span><select data-p="${f.p}" data-t="select"${rr}><option value="">State (default)</option><option value="__js"${f.js ? ' selected' : ''}>JavaScript: write your own (advanced)</option>${
          all.length > 1 || v === '*' ? `<option value="*"${v === '*' ? ' selected' : ''}>All attributes (one row per attribute)</option>` : ''}${
          attrs.map((a) => `<option value="${esc(a)}"${a === v ? ' selected' : ''}>${esc(label(a))}</option>`).join('')
        }${rowOpts.length ? `<optgroup label="Values in each row of a list">${rowOpts.map(([ov, ol]) => `<option value="${esc(ov)}"${ov === v ? ' selected' : ''}>${esc(ol)}</option>`).join('')}</optgroup>` : ''}</select>${help}</label>`;
      }
      default:
        return `<label class="${cls}"><span>${esc(f.l)}</span><input type="text" data-p="${f.p}" data-t="text"${rr} value="${v == null ? '' : esc(v)}" placeholder="${esc(f.ph || '')}">${help}</label>`;
    }
  }

  _fields(list) {
    return `<div class="grid">${list.filter((f) => !f.if || f.if()).map((f) => this._field(f)).join('')}</div>`;
  }

  // A section that opens and closes. Closed it shows what is set inside.
  _sec(key, title, summary, list) {
    const vis = list.filter((f) => !f.if || f.if());
    if (!vis.length) return '';
    const open = this._secs.has(key);
    let sum = summary;
    if (sum == null) {
      const set = vis.filter((f) => f.p && f.t !== 'html' && getPath(this._c, f.p) != null && getPath(this._c, f.p) !== '').map((f) => f.l);
      sum = set.length ? set.join(', ') : 'Default';
    }
    return `<div class="sec${open ? ' on' : ''}"><button class="sec-h" data-act="sec" data-v="${esc(key)}"><span class="arr">›</span><b>${esc(title)}</b><small>${esc(sum)}</small></button>${open ? `<div class="sec-b">${this._fields(vis)}</div>` : ''}</div>`;
  }

  /* ------------------------------- tabs -------------------------------- */

  _tabChart() {
    const type = this._type();
    const time = this._isTime();
    const kindTimeish = time || type === 'heatmap';
    const usesRange = type !== 'gauge' && !(['pie', 'donut'].includes(type) && !this._stats());
    const back = parseDuration(this._val('hours_to_show'));
    const hours = back ? back / HOUR : null;
    const span = this._spanMode();
    const whole = span === '__whole' ? wholeSpan(this._c.start, this._c.end) : null;
    const presets = [[1, '1h'], [6, '6h'], [12, '12h'], [24, '24h'], [48, '2d'], [168, '7d'], [720, '30d'], [2160, '90d'], [8760, '1y']];
    let html = `<div class="types">${Object.keys(TYPE_LABELS).map((t) => `
      <button class="tile${t === type ? ' on' : ''}" data-act="type" data-v="${t}"><svg viewBox="0 0 24 24">${ICONS[t]}</svg>${TYPE_LABELS[t]}</button>`).join('')}</div>`;
    html += this._fields([
      { p: 'title', l: 'Title', t: 'text', ph: 'Optional', full: true },
    ]);
    if (usesRange) {
      html += '<div class="h">Time range</div>';
      html += this._fields([
        { p: '__span', v: span, l: 'Period', t: 'select', o: OPT.span, rr: true },
        ...(whole ? [
          { p: '__whole.n', v: whole.n, l: 'Whole periods back', t: 'number', min: whole.current ? 0 : 1, step: 1, rr: true },
          { p: '__whole.unit', v: whole.unit, l: 'Unit', t: 'select', o: OPT.whole_unit, rr: true },
          { p: '__whole.current', v: whole.current, l: `Include the current ${whole.unit}`, t: 'bool', rr: true },
        ] : []),
        { p: 'start', l: 'Start', t: 'text', ph: 'e.g. today - 7d', if: () => span === '__own', rr: true, h: 'today, yesterday, this_week, last_month…, now, or a date like 2026-12-01. Add or take away time: today - 7d, now - 36h. A time of day: today 06:00.' },
        { p: 'end', l: 'End', t: 'text', ph: 'end of today', if: () => span === '__own', rr: true, h: 'Same words. A whole period counts to its end: today is midnight tonight.' },
        { p: 'hours_to_show', l: 'Time to show', t: 'text', ph: 'e.g. 24, 90min, 2h, 3d', if: () => span === 'rolling', rr: true, h: 'Hours, or a duration like 10min, 2h, 3d. 0 shows only future values (needs "Show future values").' },
      ]);
      if (span === 'rolling') {
        html += `<div class="chips">${presets.map(([h, l]) => `<button class="chip${h === hours ? ' on' : ''}" data-act="hours" data-v="${h}">${l}</button>`).join('')}</div>`;
      }
      if (span === '__whole' || span === '__own') html += this._spanPreview();
      const tip = this._wholeTip();
      if (tip) html += `<p class="hint">The first and last bars only cover part of a ${tip.unit} in a rolling window.</p><div class="chips"><button class="chip" data-act="whole" data-v="${tip.unit}" data-n="${tip.n}">Use whole ${tip.unit}s</button></div>`;
      if (time) {
        html += this._fields([{ p: 'compare', l: 'Compare with', t: 'text', full: true, ph: 'e.g. 1d, 7d, 1y, previous, avg last_month', rr: true, h: 'Draws an earlier period on top, paler and dashed. Several: 1d, 7d. avg last_month or avg 8w: the usual value at each time, from the long-term statistics. Lists (like a price list) are compared when the sensor\'s own value is the list\'s value now.' }]);
        const cur = Array.isArray(this._c.compare) ? this._c.compare.join(', ') : String(this._c.compare ?? '');
        html += `<div class="chips">${[['', 'Off'], ['previous', 'Previous period'], ['1d', 'Day before'], ['7d', 'Week before'], ['1y', 'Year before'], ['avg last_month', 'Average last month'], ['avg 8w', 'Average 8 weeks']].map(([v, l]) => `<button class="chip${v === cur ? ' on' : ''}" data-act="set" data-p="compare" data-v="${v}">${l}</button>`).join('')}</div>`;
      }
      html += this._fields([
        ...(() => {
          const fut = this._c.show_future;
          const on = fut != null && fut !== false && fut !== '' && fut !== 0;
          const isAuto = fut === true || String(fut).trim().toLowerCase() === 'auto';
          const o = [['', 'Off'], ['auto', 'Auto: as far as values exist'], ['6h', '6 hours ahead'], ['12h', '12 hours ahead'], ['24h', '24 hours ahead'], ['48h', '2 days ahead'], ['7d', '7 days ahead']];
          if (on && !o.some((x) => x[0] === String(fut))) o.push([String(fut), fut === true ? 'Auto: as far as values exist' : `${fut}${typeof fut === 'number' ? ' h' : ''} ahead`]);
          return [
            { p: 'show_future', l: 'Show future values', t: 'select', o, rr: true, if: () => time, h: 'For lists drawn over time, like forecasts and price lists. Sensors themselves stop at now.' },
            { p: 'show_future', l: 'Time ahead', t: 'text', ph: 'e.g. 36h, 2d', rr: true, if: () => time && on && !isAuto, h: 'Hours, or a duration like 30min, 12h, 2d.' },
            { p: 'now_line', l: 'Show a "now" line', t: 'bool', if: () => time && on },
          ];
        })(),
      ]);
    }
    if (type !== 'gauge') {
      html += '<div class="h">Data</div>';
      html += this._fields([
        { p: 'source', l: 'Data source', t: 'select', o: OPT.source, rr: true, h: this._stats() ? 'Hourly/daily aggregates kept forever — great for long periods and energy.' : (['pie', 'donut'].includes(type) ? 'Pie/donut with history shows the current states.' : 'Every recorded state change (recorder keeps ~10 days by default).') },
        { p: 'period', l: this._stats() ? 'Statistics period' : 'Group bars by', t: 'select', o: OPT.period, if: () => type !== 'heatmap' && (this._stats() || this._hasBars()) },
        { p: 'stat_type', l: 'Statistic', t: 'select', o: OPT.stat_type, if: () => this._stats(), h: 'Auto: "change" for meters (energy, water…), "mean" otherwise.' },
        { p: 'aggregate', l: 'Aggregate function', t: 'select', o: OPT.aggregate, if: () => !this._stats() && (this._hasBars() || type === 'heatmap'), h: 'Auto: delta for counters, time-weighted mean otherwise.' },
        { p: 'stacked', l: 'Stack bars', t: 'bool', if: () => this._hasBars() },
      ]);
    }
    html += '<div class="h">Size</div>';
    html += this._fields([
      { p: 'height', l: 'Chart height (px)', t: 'number', min: 40, step: 10 },
      { p: 'refresh_interval', l: 'Refetch interval (s)', t: 'number', min: 0, ph: 'auto', if: () => type !== 'gauge', h: 'Live states are added instantly; this reloads the full data.' },
    ]);
    if (!kindTimeish && type !== 'gauge' && !['pie', 'donut'].includes(type)) html += '';
    return html;
  }

  _tabEntities() {
    const ents = this._c.entities || [];
    const type = this._type();
    const time = this._isTime();
    let html = '';
    if (!ents.length) html += '<p class="hint">No entities yet. Add one below.</p>';
    ents.forEach((ec, i) => {
      const st = this._hass && this._hass.states[ec.entity];
      const name = ec.name || (st && st.attributes.friendly_name) || ec.entity || 'New entity';
      const color = resolveColor(this, ec.color, PALETTE[i % PALETTE.length]);
      const open = this._open.has(i);
      const P = (k) => `entities.${i}.${k}`;
      const sType = ec.type || (type === 'bar' ? 'bar' : type === 'area' ? 'area' : 'line');
      html += `<div class="ent" data-i="${i}">
        <div class="ent-h" data-act="toggle" data-i="${i}">
          <span class="dot" style="background:${esc(color)}"></span>
          <div class="nm"><b>${esc(name)}</b><small>${esc(ec.entity || '')}${st ? ' · ' + esc(st.state) + ' ' + esc(st.attributes.unit_of_measurement || '') : ec.entity ? ' · not found' : ''}</small></div>
          <button class="btn icon" data-act="up" data-i="${i}" title="Move up"${i === 0 ? ' disabled' : ''}>▲</button>
          <button class="btn icon" data-act="down" data-i="${i}" title="Move down"${i === ents.length - 1 ? ' disabled' : ''}>▼</button>
          <button class="btn icon" data-act="del" data-i="${i}" title="Remove">🗑</button>
        </div>`;
      if (open) {
        html += '<div class="ent-b">';
        html += this._fields([
          { p: P('entity'), l: 'Entity / statistic id', t: 'entity', full: true, rr: true },
          { p: P('name'), l: 'Name', t: 'text', ph: (st && st.attributes.friendly_name) || '' },
          { p: P('color'), l: 'Color', t: 'color', def: PALETTE[i % PALETTE.length] },
          { p: P('type'), l: 'Draw as', t: 'select', o: OPT.series_type, if: () => ['line', 'area', 'bar'].includes(type), rr: true },
          { p: P('axis'), l: 'Y axis', t: 'select', o: this._axisOpts(i), rr: true, if: () => ['line', 'area', 'bar'].includes(type), h: ec.axis && !['left', 'right'].includes(ec.axis) ? 'Set its range and title under "Axes & colors".' : '' },
        ]);
        const srcSum = ec.data_generator != null ? 'JavaScript'
          : ec.attribute === '*' ? `All attributes${ec.row_match ? ' · ' + ec.row_match : ''}`
          : ec.attribute ? `Attribute: ${ec.attribute}${ec.attribute_list ? ' · ' + ec.attribute_list : ''}`
          : 'Entity state';
        html += this._sec(`${i}:data`, 'Data source', srcSum, [
          { p: P('attribute'), l: 'Data from', t: 'attr', entity: ec.entity, js: ec.data_generator != null, rr: true, h: ec.attribute && this._stats() ? 'Attributes use history (statistics have no attributes).' : '' },
          { p: P('attribute'), l: 'Attribute path', t: 'text', ph: 'e.g. forecast[0].temperature', rr: true, if: () => !!ec.attribute, h: 'Dots and [index] reach into lists; [-1] is the last item.' },
          { p: P('data_generator'), l: 'JavaScript', t: 'code', if: () => ec.data_generator != null, h: 'Return [[time, value], …]. Available: entity, attributes, hass, now, today, start, MIN, HOUR, DAY.' },
          { t: 'html', p: '', if: () => ec.data_generator != null, html: this._genPreview(ec) },
          ...(() => {
            if (!ec.attribute) return [];
            const sh = this._attrShape(ec);
            const pl = sh.plan;
            const rows = pl.rowPath != null;
            const auto = rows ? 'Auto: plot each row over time' : 'Average of the values';
            const series = pl.mode === 'series';
            const custom = pl.mode === 'custom';
            const ident = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) && !JS_RESERVED.has(k) ? k : `row['${k.replace(/'/g, "\\'")}']`);
            const keyToks = (sh.isMap && !sh.first ? ['key', 'value'] : sh.keys.map(ident)).concat(custom ? rowMatchNames(ec.row_match) : []);
            const subs = custom && st ? rowSubjects(getAttr(st.attributes, pl.path), ec.row_match_key) : [];
            const sug = custom ? suggestPattern(subs) : null;
            return [
              { p: P('attribute_list'), l: 'List / object handling', t: 'select', o: [['', auto], ['series', 'Plot each row over time (time series)'], ['custom', 'Custom: choose time and value yourself'], ['min', 'Minimum'], ['max', 'Maximum'], ['sum', 'Sum'], ['median', 'Median'], ['first', 'First item'], ['last', 'Last item'], ['count', 'Number of items']].concat(rows ? [['mean', 'Average of the values']] : []), rr: true, if: () => sh.list || !!ec.attribute_list },
              { p: P('attribute_value_key'), l: 'Value in each row', t: 'select', o: this._keyOpts(sh, `Auto (${rows && pl.rowPath ? pl.rowPath : sh.valueKey || 'none found'})`), rr: true, if: () => !custom && (sh.keys.length > 0 || !!ec.attribute_value_key) },
              { p: P('attribute_time_key'), l: 'Time of each row', t: 'select', o: this._keyOpts(sh, `Auto (${sh.timeKey || 'none found'})`), rr: true, if: () => series && !custom, h: series && !sh.timeKey ? 'No time found: rows are laid out from now, one per interval.' : '' },
              { p: P('row_match'), l: 'Pattern (optional)', t: 'text', ph: sug || (sh.isMap && !sh.first ? 'e.g. t{h:int}.{m:2}' : 'e.g. {date}T{h:2}:{m:2}'), rr: true, if: () => custom, h: `Matched against ${sh.isMap && !sh.first ? 'each name' : 'each row'}. Write {part:format}. Parts: h m s, y mo d, date, ampm, unix. Formats: int, dec, 2 (digits). t{h:int}.{m:2}: t13.45 = 13:45. t{h:dec}: t13.75 = 13:45.` },
              { t: 'html', p: '', full: true, if: () => custom && !!sug && sug !== ec.row_match, html: `<div class="chips full"><span class="hint" style="margin:0">Fits your names:</span><button class="chip on" data-act="set" data-p="${P('row_match')}" data-v="${esc(sug)}">${esc(sug)}</button></div>` },
              { p: P('row_match_key'), l: 'Match the pattern against', t: 'select', o: [['', `Auto (${sh.isMap && !sh.first ? 'key' : sh.timeKey || 'key'})`]].concat(sh.keys.map((k) => [k, k])), if: () => custom && !!ec.row_match && sh.keys.length > 0 },
              { p: P('row_value'), l: 'Value of each row', t: 'expr', toks: keyToks, ph: `auto (${pl.rowPath || sh.valueKey || 'value'})`, if: () => custom, h: 'A key, or math: sun / 1000' },
              { p: P('row_time'), l: 'Time of each row', t: 'expr', toks: keyToks.concat(['i', 'today', 'start', 'HOUR', 'DAY']), ph: patternHasTime(ec.row_match) ? 'auto (from the pattern)' : sh.timeKey ? `auto (${sh.timeKey})` : 'auto: one row per interval from now', if: () => custom, h: 'A date key, or e.g. today + hour * HOUR' },
              { p: P('attribute_interval'), l: 'Time between rows', t: 'text', ph: '1h', if: () => (series && !sh.timeKey) || (custom && !sh.timeKey && !ec.row_time && !patternHasTime(ec.row_match)), h: 'Only for rows with no time of their own. E.g. 15min, 1h.' },
              { t: 'html', p: '', if: () => series || custom, html: this._attrPreview(ec, pl) },
            ];
          })(),
        ]);
        html += this._sec(`${i}:values`, 'Values', null, [
          { p: P('stat_type'), l: 'Statistic', t: 'select', o: [['', 'Same as chart']].concat(OPT.stat_type.slice(1)), if: () => this._stats() && type !== 'gauge' && !ec.attribute },
          { p: P('aggregate'), l: 'Aggregate', t: 'select', o: [['', 'Same as chart']].concat(OPT.aggregate.slice(1)), if: () => !this._stats() && (sType === 'bar' || type === 'heatmap') },
          { p: P('unit'), l: 'Unit', t: 'text', ph: (st && st.attributes.unit_of_measurement) || '' },
          { p: P('decimals'), l: 'Decimals', t: 'number', min: 0, max: 6, step: 1 },
          { p: P('multiply'), l: 'Multiply by', t: 'number', ph: '1' },
          { p: P('offset'), l: 'Add offset', t: 'number', ph: '0' },
          { p: P('invert'), l: 'Invert sign', t: 'bool' },
          { p: P('compare'), l: 'Compare with', t: 'text', ph: 'Same as chart', h: 'E.g. 1d, 7d, previous, avg last_month. off: not this entity.', if: () => time },
          { p: P('min'), l: 'Gauge min', t: 'number', if: () => type === 'gauge', ph: String(this._val('gauge.min')) },
          { p: P('max'), l: 'Gauge max', t: 'number', if: () => type === 'gauge', ph: String(this._val('gauge.max')) },
        ]);
        html += this._sec(`${i}:style`, 'Line style', null, [
          { p: P('curve'), l: 'Line curve', t: 'select', o: [['', 'Same as chart']].concat(OPT.curve), if: () => time && sType !== 'bar' },
          { p: P('line_width'), l: 'Line width', t: 'number', min: 0, max: 10, step: 0.5, ph: String(this._val('line_width')), if: () => time && sType !== 'bar' },
          { p: P('fill_opacity'), l: 'Fill opacity (0–1)', t: 'number', min: 0, max: 1, step: 0.05, if: () => time && sType !== 'bar' },
          { p: P('dash'), l: 'Dash pattern', t: 'text', ph: 'e.g. 6 4', if: () => time && sType !== 'bar' },
          { p: P('show_points'), l: 'Show points', t: 'bool', if: () => time && sType !== 'bar' },
          { p: P('min_max'), l: 'Min / max markers', t: 'select', o: [['', 'Same as chart'], ['both', 'Min and max'], ['min', 'Only min'], ['max', 'Only max'], ['none', 'None']], if: () => time && type !== 'sparkline' },
        ]);
        html += this._sec(`${i}:thr`, 'Thresholds', null, [
          { p: P('threshold_style'), l: 'Threshold style', t: 'select', o: [['', 'Same as chart'], ['color', 'Recolor the line'], ['outline', 'Outline around the line']], if: () => (this._c.thresholds || []).length > 0 && this._val('color_by_threshold') && ['line', 'area', 'bar', 'sparkline'].includes(type), rr: true },
          { p: P('threshold_outline_width'), l: 'Outline width (px)', t: 'number', min: 0.5, max: 10, step: 0.5, ph: String(this._val('threshold_outline_width') ?? 1.5), if: () => (this._c.thresholds || []).length > 0 && this._val('color_by_threshold') && (getPath(this._c, P('threshold_style')) || this._val('threshold_style')) === 'outline' },
          { p: P('threshold_strength'), l:'Threshold color strength (%)', t: 'number', min: 0, max: 100, step: 5, ph: String(this._val('threshold_strength') ?? 100), if: () => (this._c.thresholds || []).length > 0 && (type === 'gauge' || this._val('color_by_threshold')) },
        ]);
        html += this._sec(`${i}:vis`, 'Visibility', null, [
          { p: P('hide_in_graph'), l: 'Only in header (hide in graph)', t: 'bool', if: () => ['line', 'area', 'bar'].includes(type) && !ec.hidden },
          { p: P('hide_state'), l: 'Hide in header', t: 'bool', if: () => ['line', 'area', 'bar'].includes(type) && !ec.hide_in_graph },
          { p: P('hide_in_legend'), l: 'Hide in legend', t: 'bool', if: () => !['gauge', 'sparkline'].includes(type) && !ec.hide_in_graph },
          { p: P('hide_in_brush'), l: 'Hide in brush', t: 'bool', if: () => ['line', 'area', 'bar'].includes(type) && this._brushOn() && !ec.hide_in_graph },
          { p: P('hidden'), l: 'Hidden', t: 'bool' },
        ]);
        html += '</div>';
      }
      html += '</div>';
    });
    html += `<div class="add"><input id="add-entity" list="ng-entities" placeholder="Add entity…" spellcheck="false" autocomplete="off"><button class="btn primary" data-act="add">Add</button></div>`;
    if (type === 'heatmap') html += '<p class="hint">The heatmap uses the first visible entity.</p>';
    return html;
  }

  _tabAxes() {
    const type = this._type();
    const time = ['line', 'area', 'bar', 'sparkline'].includes(type);
    const keys = this._axisKeys();
    const hasRight = keys.includes('right');
    const extra = [...new Set(keys.filter((k) => k !== 'left' && k !== 'right'))];
    const several = extra.length > 0;
    const titleHelp = 'Shown above the axis when the chart has more than two axes. Default: the unit.';
    let html = '';
    if (time && type !== 'sparkline') {
      html += '<div class="h">X axis</div>';
      html += this._fields([
        { p: 'x_axis.density', l: 'Time labels', t: 'select', o: [['', 'Normal'], ['fewer', 'Fewer'], ['more', 'More'], ['most', 'Most']], h: 'More labels also allow steps of seconds and 2 minutes on short spans.' },
        { p: 'x_axis.interval', l: 'Time between labels', t: 'text', ph: 'auto', h: 'A fixed step, e.g. 30min, 1h, 1d. Labels that would overlap are skipped.' },
      ]);
    }
    if (time) {
      html += '<div class="h">Y axes</div>';
      html += this._fields([
        { p: 'axes_by_unit', l: 'One Y axis per unit (automatic)', t: 'bool', rr: true, if: () => type !== 'sparkline', h: 'Entities with the same unit share an axis. You can still pick an axis per entity.' },
      ]);
      html += '<div class="h">Left Y axis</div>';
      html += this._fields([
        { p: 'y_axis.min', l: 'Min', t: 'number' },
        { p: 'y_axis.max', l: 'Max', t: 'number' },
        { p: 'y_axis.unit', l: 'Unit on labels', t: 'text', ph: 'none' },
        { p: 'y_axis.decimals', l: 'Decimals', t: 'number', min: 0, max: 6, step: 1 },
        { p: 'y_axis.label', l: 'Title', t: 'text', ph: 'unit', if: () => several, h: titleHelp },
      ]);
      if (hasRight) {
        html += '<div class="h">Right Y axis</div>';
        html += this._fields([
          { p: 'y_axis_right.min', l: 'Min', t: 'number' },
          { p: 'y_axis_right.max', l: 'Max', t: 'number' },
          { p: 'y_axis_right.unit', l: 'Unit on labels', t: 'text', ph: 'none' },
          { p: 'y_axis_right.decimals', l: 'Decimals', t: 'number', min: 0, max: 6, step: 1 },
          { p: 'y_axis_right.label', l: 'Title', t: 'text', ph: 'unit', if: () => several, h: titleHelp },
        ]);
      }
      for (const k of extra) {
        const P = (x) => `y_axes.${k}.${x}`;
        const who = (this._c.entities || []).filter((e, i) => keys[i] === k).map((e) => e.name || e.entity).join(', ');
        html += `<div class="h">Axis: ${esc(k)}</div>`;
        html += this._fields([
          { p: P('side'), l: 'Side', t: 'select', o: [['', 'Auto'], ['left', 'Left'], ['right', 'Right']], h: who ? `Used by ${who}` : '' },
          { p: P('label'), l: 'Title', t: 'text', ph: 'unit' },
          { p: P('min'), l: 'Min', t: 'number' },
          { p: P('max'), l: 'Max', t: 'number' },
          { p: P('unit'), l: 'Unit on labels', t: 'text', ph: 'none' },
          { p: P('decimals'), l: 'Decimals', t: 'number', min: 0, max: 6, step: 1 },
        ]);
      }
      if (!hasRight && !several) {
        html += '<p class="hint">Tip: give an entity its own axis with "Y axis" under Entities, or turn on one axis per unit above.</p>';
      }
    }
    if (type === 'gauge') {
      html += '<div class="h">Gauge</div>';
      html += this._fields([
        { p: 'gauge.min', l: 'Min', t: 'number' },
        { p: 'gauge.max', l: 'Max', t: 'number' },
        { p: 'gauge.thickness', l: 'Thickness (0.05–0.4)', t: 'number', min: 0.05, max: 0.4, step: 0.01, ph: '0.16' },
        { p: 'gauge.needle', l: 'Needle', t: 'bool' },
        { p: 'gauge.show_min_max', l: 'Show min/max labels', t: 'bool' },
        { p: 'gauge.show_name', l: 'Show name', t: 'bool' },
      ]);
    }
    if (type === 'heatmap') {
      html += '<div class="h">Heatmap colors</div>';
      html += this._fields([
        { p: 'heatmap.scheme', l: 'Color scheme', t: 'select', o: OPT.scheme },
        { p: 'heatmap.color_min', l: 'Low color (overrides scheme)', t: 'color', def: '#0b132b' },
        { p: 'heatmap.color_mid', l: 'Mid color (optional)', t: 'color', def: '#7209b7' },
        { p: 'heatmap.color_max', l: 'High color', t: 'color', def: '#f72585' },
        { p: 'heatmap.min', l: 'Scale min', t: 'number' },
        { p: 'heatmap.max', l: 'Scale max', t: 'number' },
      ]);
    }
    if (type === 'donut') {
      html += '<div class="h">Donut</div>';
      html += this._fields([
        { p: 'donut_width', l: 'Ring width (0.1–0.9)', t: 'number', min: 0.1, max: 0.9, step: 0.05, ph: '0.38' },
        { p: 'donut_label', l: 'Center label', t: 'text', ph: 'Total' },
      ]);
    }
    if (type !== 'pie' && type !== 'donut') {
      html += '<div class="h">Thresholds</div>';
      html += '<p class="hint">Choose per threshold whether its color applies to values <b>at or above</b> (▲) or <b>at or below</b> (▼) the value. Used by gauge arcs, heatmaps, and lines/bars when "color by threshold" is on.</p>';
      (this._c.thresholds || []).forEach((th, i) => {
        const below = /^(below|under|down|lt|lte|<=?)$/i.test(String(th.direction || '').trim());
        html += `<div class="th">
          <select data-p="thresholds.${i}.direction" data-t="select" title="Color values above or below this threshold">
            <option value=""${below ? '' : ' selected'}>▲ At or above</option>
            <option value="below"${below ? ' selected' : ''}>▼ At or below</option>
          </select>
          <input type="number" step="any" data-p="thresholds.${i}.value" data-t="number" value="${esc(th.value)}" placeholder="Value">
          <input type="color" data-p="thresholds.${i}.color" data-t="color" value="${toHex(resolveColor(this, th.color, '#ef476f'))}">
          <input type="text" data-p="thresholds.${i}.label" data-t="text" value="${esc(th.label || '')}" placeholder="Label (optional)">
          <button class="btn icon" data-act="del-th" data-i="${i}" title="Remove">✕</button></div>`;
      });
      html += '<button class="btn" data-act="add-th">+ Add threshold</button>';
      html += '<div style="height:10px"></div>';
      html += this._fields([
        { p: 'color_by_threshold', l: 'Color by threshold', t: 'bool', if: () => type !== 'gauge', rr: true },
        { p: 'threshold_style', l: 'Threshold style', t: 'select', o: [['color', 'Recolor the line'], ['outline', 'Outline around the line']], if: () => ['line', 'area', 'bar', 'sparkline'].includes(type) && this._val('color_by_threshold'), rr: true },
        { p: 'threshold_outline_width', l: 'Outline width (px)', t: 'number', min: 0.5, max: 10, step: 0.5, ph: '1.5', if: () => ['line', 'area', 'bar', 'sparkline'].includes(type) && this._val('color_by_threshold') && this._val('threshold_style') === 'outline' },
        { p: 'threshold_strength', l: 'Threshold color strength (%)', t: 'number', min: 0, max: 100, step: 5, ph: '100', if: () => type === 'gauge' || this._val('color_by_threshold') },
        { p: 'show.thresholds', l: 'Show threshold lines', t: 'bool', if: () => time },
        { p: 'show.threshold_bands', l: 'Shade threshold bands', t: 'bool', if: () => time },
        { p: 'fit_thresholds', l: 'Always fit thresholds in view', t: 'bool', if: () => time },
        { p: 'gauge.show_segments', l: 'Show colored segments', t: 'bool', if: () => type === 'gauge' },
      ]);
    }
    return html;
  }

  _tabStyle() {
    const type = this._type();
    const time = ['line', 'area', 'bar', 'sparkline'].includes(type);
    let html = '';
    if (time) {
      html += '<div class="h">Lines & bars</div>';
      html += this._fields([
        { p: 'curve', l: 'Curve', t: 'select', o: OPT.curve },
        { p: 'line_width', l: 'Line width', t: 'number', min: 0, max: 10, step: 0.5 },
        { p: 'fill_opacity', l: 'Fill opacity (0–1)', t: 'number', min: 0, max: 1, step: 0.05, ph: type === 'area' ? '0.3' : '0' },
        { p: 'bar_width', l: 'Bar width (0–1)', t: 'number', min: 0.05, max: 1, step: 0.05, ph: '0.78', if: () => this._hasBars() },
        { p: 'bar_radius', l: 'Bar corner radius', t: 'number', min: 0, max: 20, step: 1, ph: 'auto', if: () => this._hasBars() },
      ]);
    }
    html += '<div class="h">Show</div>';
    html += this._fields([
      { p: 'show.header', l: 'Header', t: 'bool', rr: true },
      { p: 'show.states', l: 'Current values', t: 'bool', if: () => ['line', 'area', 'bar'].includes(type) },
      { p: 'show.legend', l: 'Legend', t: 'bool', if: () => !['gauge', 'sparkline'].includes(type), rr: true },
      { p: 'show.legend_values', l: 'Min / avg / max in legend', t: 'bool', if: () => time && type !== 'sparkline' },
      { p: 'show.tooltip', l: 'Tooltip on hover', t: 'bool', if: () => type !== 'gauge' },
      { p: 'show.grid', l: 'Grid lines', t: 'bool', if: () => time && type !== 'sparkline' },
      { p: 'show.x_axis', l: 'X axis labels', t: 'bool', if: () => time && type !== 'sparkline' },
      { p: 'show.y_axis', l: 'Y axis labels', t: 'bool', if: () => time && type !== 'sparkline' },
      { p: 'show.points', l: 'Data points', t: 'bool', if: () => time },
      { p: 'show.min_max', l: 'Min / max markers', t: 'select', o: [['false', 'None'], ['true', 'Min and max'], ['min', 'Only min'], ['max', 'Only max']], if: () => time && type !== 'sparkline' },
      { p: 'show.average', l: 'Average line', t: 'bool', if: () => time && type !== 'sparkline' },
      { p: 'show.pie_labels', l: 'Percent labels', t: 'bool', if: () => type === 'pie' || type === 'donut' },
      { p: 'show.glow', l: 'Neon glow', t: 'bool', if: () => time || type === 'gauge' },
    ]);
    const sizes = [['title', 'Title', 16], ['value', 'Current values', 24], ['unit', 'Units', 14], ['name', 'Names', 12], ['legend', 'Legend', 12], ['axis', 'Axis labels', 11]];
    html += this._sec('fonts', 'Text sizes', null, sizes.map(([k, l, d]) => ({
      p: `font_size.${k}`, l, t: 'text', ph: `${d} (px, or 1.2em)`,
      if: () => k === 'axis' ? time && type !== 'sparkline' : k === 'legend' ? !['gauge', 'sparkline'].includes(type) : ['value', 'unit', 'name'].includes(k) ? ['line', 'area', 'bar'].includes(type) : true,
    })));
    html += '<div class="h">Behaviour & look</div>';
    html += this._fields([
      { p: 'show.legend_position', l: 'Legend position', t: 'select', o: OPT.legend_position, if: () => this._val('show.legend') && !['gauge', 'sparkline'].includes(type) },
      { p: 'decimals', l: 'Decimals (all values)', t: 'number', min: 0, max: 6, step: 1 },
      { p: 'zoom', l: 'Zoom (drag, scroll wheel or pinch; double-click/double-tap resets)', t: 'bool', if: () => time, rr: true },
      { p: 'tooltip_match', l: 'Tooltip values', t: 'select', o: [['time', 'Only entities with a point at that time'], ['nearest', 'Every entity\'s nearest point']], if: () => time },
      { p: 'zoom_wheel', l: 'Scroll wheel zoom', t: 'select', o: [['always', 'Always'], ['ctrl', 'Only with Ctrl / ⌘'], ['off', 'Off']], if: () => time && this._val('zoom') !== false },
      { p: 'brush.enabled', l: 'Brush: small overview chart below (drag to choose what the main chart shows)', t: 'bool', full: true, if: () => ['line', 'area', 'bar'].includes(type), rr: true },
      { p: 'brush.height', l: 'Brush height (px)', t: 'number', min: 24, max: 400, step: 4, ph: '60', if: () => ['line', 'area', 'bar'].includes(type) && this._brushOn() },
      { p: 'brush.selection_span', l: 'Brush start window', t: 'text', ph: 'e.g. 6h, 2d (empty = all)', if: () => ['line', 'area', 'bar'].includes(type) && this._brushOn() },
      { p: 'brush.selection_start', l: 'Brush window position', t: 'select', o: [['', 'At the end (default)'], ['start', 'At the start'], ['now', 'From now and ahead'], ['until_now', 'Up to now'], ['center', 'Now in the middle']], if: () => ['line', 'area', 'bar'].includes(type) && this._brushOn() && !!this._val('brush.selection_span') },
      { p: 'animate', l: 'Animations', t: 'bool' },
      { p: 'transparent', l: 'Transparent card background', t: 'bool' },
      { p: 'click_opens_more_info', l: 'Click opens entity details', t: 'bool' },
    ]);
    if (['line', 'area', 'bar'].includes(type) && this._brushOn() && (this._c.entities || []).length) {
      html += '<div class="h">Entities in the brush</div><p class="hint">Choose which entities are drawn in the overview below the chart.</p>';
      (this._c.entities || []).forEach((ec, i) => {
        const st = this._hass && this._hass.states[ec.entity];
        const name = ec.name || (st && st.attributes.friendly_name) || ec.entity || `Entity ${i + 1}`;
        html += `<label class="sw full"><input type="checkbox" data-p="entities.${i}.hide_in_brush" data-t="boolinv"${ec.hide_in_brush ? '' : ' checked'}><i></i>${esc(name)}${ec.attribute ? ` <small>(${esc(ec.attribute)})</small>` : ''}</label>`;
      });
    }
    return html;
  }

  _render() {
    if (!this._config) return;
    this._rendered = true;
    const tabs = [['chart', 'Chart'], ['entities', `Entities (${(this._c.entities || []).length})`], ['axes', 'Axes & colors'], ['style', 'Appearance']];
    const body = this._tab === 'entities' ? this._tabEntities()
      : this._tab === 'axes' ? this._tabAxes()
        : this._tab === 'style' ? this._tabStyle() : this._tabChart();
    const states = this._hass ? Object.keys(this._hass.states).sort() : [];
    const scrollY = this.shadowRoot.querySelector('.body') ? window.scrollY : null;
    this.shadowRoot.innerHTML = `<style>${EDITOR_CSS}</style>
      <div class="tabs">${tabs.map(([k, l]) => `<button class="tab${k === this._tab ? ' on' : ''}" data-act="tab" data-v="${k}">${l}</button>`).join('')}</div>
      <div class="body">${body}</div>
      <datalist id="ng-entities">${states.map((id) => `<option value="${esc(id)}">${esc(this._hass.states[id].attributes.friendly_name || '')}</option>`).join('')}</datalist>`;
    if (scrollY != null) window.scrollTo(0, scrollY);
  }
}

// ---- index.js ----
/* ---------------------------------------------------------------------------
 * index.js — registration.
 * ------------------------------------------------------------------------- */

if (!customElements.get('nightgraph-card')) customElements.define('nightgraph-card', NightGraphCard);
if (!customElements.get('nightgraph-card-editor')) customElements.define('nightgraph-card-editor', NightGraphCardEditor);

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === 'nightgraph-card')) {
  window.customCards.push({
    type: 'nightgraph-card',
    name: 'NightGraph',
    description: 'Fast canvas charts: line, area, bar, sparkline, gauge, pie, donut and heatmap — from history or long-term statistics.',
    preview: true,
    documentationURL: 'https://github.com/nattgud/ha-nightgraph',
  });
}

// eslint-disable-next-line no-console
console.info(`%c NIGHTGRAPH %c v${NG_VERSION} `, 'color:#fff;background:#3a0ca3;font-weight:700;border-radius:3px 0 0 3px;padding:2px 4px', 'color:#3a0ca3;background:#4cc9f0;font-weight:700;border-radius:0 3px 3px 0;padding:2px 4px');

})();
