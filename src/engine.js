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
