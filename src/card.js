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
