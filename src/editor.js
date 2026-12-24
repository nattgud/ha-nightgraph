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
