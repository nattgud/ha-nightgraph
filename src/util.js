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
