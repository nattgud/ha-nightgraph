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
