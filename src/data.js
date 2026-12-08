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
