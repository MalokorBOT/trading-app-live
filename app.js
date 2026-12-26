'use strict';
/* Pagina del grafico: disegna soltanto. Candele, livelli, zone e verdetto arrivano già calcolati
   dal motore tramite /api/chart e /api/snapshot: qui non c'è nessun calcolo di analisi. */

const $ = (s) => document.querySelector(s);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const TF_RANK = { '5m': 0, '15m': 1, '30m': 2, '1H': 3, '4H': 4, '1D': 5 };
const LAYERS = [['liquidity', 'Liquidità'], ['fvg', 'FVG'], ['ob', 'Order block'], ['structure', 'Struttura'],
                ['swings', 'Swing'], ['doji', 'Doji'], ['news', 'News'], ['setups', 'Setup']];
const TEXT = {
  NEWS_DATI_ASSENTI: 'Calendario news non disponibile: nessun via libera',
  NEWS_BLOCCATO_NEWS: 'News ad alto impatto nella finestra di blocco',
  CONFERMA_LTF_ASSENTE: 'Manca la conferma sul timeframe basso',
  NESSUN_SETUP: 'Nessun setup attivo',
  DATI_DEGRADATI: 'Dati incompleti nelle ultime 24 ore',
  FEED_FERMO: 'Feed fermo a mercato aperto',
  FONTE_IN_ERRORE: 'Fonte dei dati in errore: analisi ferma all\'ultima candela ricevuta',
  PUBBLICAZIONE_FERMA: 'La pagina non riceve più aggiornamenti dal computer di casa: analisi vecchia',
  KILL_MERCATO_CHIUSO: 'Mercato chiuso o ora di rollover',
  KILL_GAP_APERTURA: 'Gap di apertura troppo ampio',
  KILL_SPREAD: 'Spread oltre il limite',
  RR_INSUFFICIENTE: 'Rapporto rischio/rendimento sotto il minimo',
  STOP_NON_VALIDO: 'Stop non valido',
  STOP_TROPPO_AMPIO: 'Stop troppo ampio',
  FEED_ASSENTE: 'nessun calendario collegato',
  FRESCHEZZA_SCONOSCIUTA: 'età del calendario sconosciuta',
  FEED_SCADUTO: 'calendario scaduto',
  VALUTA_NON_COPERTA: 'valuta non coperta dal calendario',
  FINESTRA_NON_COPERTA: 'finestra temporale non coperta',
  VALUTE_STRUMENTO_NON_CONFIGURATE: 'valute dello strumento non configurate',
  VALIDO: 'VALIDO', IN_ATTESA: 'IN ATTESA', NO_TRADE: 'NO TRADE',
  BULL: 'rialzista', BEAR: 'ribassista', NON_DEFINITO: 'non definito',
  DISCOUNT: 'discount', PREMIUM: 'premium', EQUILIBRIUM: 'equilibrio',
};
const tr = (code) => TEXT[code] || String(code).replace(/_/g, ' ').toLowerCase();

const saved = JSON.parse(localStorage.getItem('smc-view') || '{}');
const S = {
  symbol: saved.symbol || null, tf: saved.tf || '15m',
  layers: Object.assign({ liquidity: true, fvg: true, ob: true, structure: true, swings: false, doji: true, news: true, setups: true },
                        saved.layers || {}),
  status: null, snap: null, data: null, version: -1, times: [], fresh: true, priceLines: [],
  explain: {},          // per strumento: { busy, result } della spiegazione scritta da Claude
};
const save = () => localStorage.setItem('smc-view', JSON.stringify({ symbol: S.symbol, tf: S.tf, layers: S.layers }));

const sec = (isoTime) => Math.floor(Date.parse(isoTime) / 1000);
const fmtTime = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const fmtFull = new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtMonth = new Intl.DateTimeFormat('it-IT', { month: 'short' });
const fmtDayTime = new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const price = (x) => (x == null ? '–' : Number(x).toLocaleString('it-IT', {
  minimumFractionDigits: S.data ? S.data.digits : 2, maximumFractionDigits: S.data ? S.data.digits : 5 }));

async function api(path) {
  const fixed = window.SMC_DEMO || window.SMC_PUBLISHED;         // demo o versione pubblicata: stessi dati, letti da file
  if (fixed) return fixed.api(path, S);
  const r = await fetch(path, { cache: 'no-store' });
  const body = await r.json();
  if (!r.ok) throw new Error(body.error || `errore ${r.status}`);
  return body;
}

/* Unica richiesta che costa (chiamata a Claude): parte solo da un clic, mai da sola. */
async function askExplain(symbol) {
  const prev = S.explain[symbol] || {};
  if (prev.busy) return;
  S.explain[symbol] = { busy: true, result: prev.result };
  drawPanel();
  let result;
  try {
    const r = await fetch(`/api/explain?symbol=${encodeURIComponent(symbol)}`, { method: 'POST', headers: { 'X-SMC': '1' } });
    const body = await r.json();
    result = r.ok ? body : { status: 'ERRORE', error: body.error || `errore ${r.status}` };
  } catch (e) {
    result = { status: 'ERRORE', error: e.message };
  }
  S.explain[symbol] = { busy: false, result };
  drawPanel();
}

/* ------------------------------------------------------------------ overlay: zone e linee */
class OverlayRenderer {
  constructor(d) { this.d = d; }
  draw(target) {
    target.useBitmapCoordinateSpace((scope) => {
      const c = scope.context, hr = scope.horizontalPixelRatio, vr = scope.verticalPixelRatio;
      c.save();
      c.font = `${Math.round(11 * vr)}px system-ui, "Segoe UI", sans-serif`;
      c.textBaseline = 'middle';
      for (const r of this.d.rects) {
        const x = r.x1 * hr, y = Math.min(r.y1, r.y2) * vr, w = (r.x2 - r.x1) * hr, h = Math.abs(r.y2 - r.y1) * vr;
        if (r.fill) { c.fillStyle = r.fill; c.fillRect(x, y, w, Math.max(h, 1)); }
        c.strokeStyle = r.stroke; c.lineWidth = Math.max(1, Math.round(vr)); c.setLineDash((r.dash || []).map((v) => v * hr));
        c.strokeRect(x + 0.5, y + 0.5, w + 2 * hr, Math.max(h, 1));
        if (r.label && h >= 9 * vr) text(c, r.label, x + w - 6 * hr, y + h / 2, r.text || r.stroke, 'right', vr);
      }
      for (const s of this.d.segs) {
        const y = Math.round(s.y * vr) + 0.5;
        c.strokeStyle = s.color; c.lineWidth = Math.max(1, Math.round((s.width || 1) * vr));
        c.setLineDash((s.dash || []).map((v) => v * hr));
        c.beginPath(); c.moveTo(s.x1 * hr, y); c.lineTo(s.x2 * hr, y); c.stroke();
        if (s.label) {
          c.setLineDash([]);
          if (s.labelAt === 'mid') text(c, s.label, ((s.x1 + s.x2) / 2) * hr, y - 8 * vr, s.color, 'center', vr);
          else text(c, s.label, Math.max(s.x1 * hr + 4 * hr, (s.x2 - 120) * hr), y - 8 * vr, s.color, 'left', vr);
        }
      }
      c.restore();
    });
  }
}
/* Testo con alone scuro: resta leggibile sopra candele e zone. */
function text(c, label, x, y, color, align, vr) {
  c.textAlign = align; c.lineJoin = 'round';
  c.strokeStyle = 'rgba(15,18,22,0.9)'; c.lineWidth = 3 * vr; c.strokeText(label, x, y);
  c.fillStyle = color; c.fillText(label, x, y);
}
class OverlayView {
  constructor(src) { this.src = src; this.d = { rects: [], segs: [] }; }
  update() {
    const { chart, series, zones, lines } = this.src;
    const d = { rects: [], segs: [] };
    if (chart && series && S.times.length) {
      const scale = chart.timeScale(), width = scale.width();
      const xOf = (t) => scale.timeToCoordinate(snapTime(t));
      for (const z of zones) {
        const x1 = xOf(z.from), y1 = series.priceToCoordinate(z.top), y2 = series.priceToCoordinate(z.bottom);
        if (x1 == null || y1 == null || y2 == null || x1 >= width) continue;
        d.rects.push({ x1, x2: width, y1, y2, fill: z.fill, stroke: z.stroke, dash: z.dash, label: z.label, text: z.text });
      }
      for (const l of lines) {
        const x1 = xOf(l.from), y = series.priceToCoordinate(l.price);
        const x2 = l.to == null ? width : xOf(l.to);
        if (x1 == null || x2 == null || y == null || x1 >= width) continue;
        d.segs.push({ x1, x2: Math.max(x2, x1 + 2), y, color: l.color, dash: l.dash, width: l.width, label: l.label, labelAt: l.labelAt });
      }
    }
    this.d = d;
  }
  renderer() { return new OverlayRenderer(this.d); }
  zOrder() { return 'bottom'; }
}
class Overlay {
  constructor() { this.zones = []; this.lines = []; this.views = [new OverlayView(this)]; }
  attached(p) { this.chart = p.chart; this.series = p.series; this.requestUpdate = p.requestUpdate; }
  detached() { this.chart = this.series = this.requestUpdate = null; }
  updateAllViews() { this.views.forEach((v) => v.update()); }
  paneViews() { return this.views; }
  set(zones, lines) { this.zones = zones; this.lines = lines; if (this.requestUpdate) this.requestUpdate(); }
}
/* Il grafico accetta solo tempi che esistono tra le candele: aggancio alla candela che contiene l'istante. */
function snapTime(t) {
  const a = S.times;
  if (t <= a[0]) return a[0];
  let lo = 0, hi = a.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m] <= t) lo = m; else hi = m - 1; }
  return a[lo];
}

/* ------------------------------------------------------------------ grafico */
let chart = null, series = null, overlay = null;
function initChart() {
  if (!window.LightweightCharts) {
    showMsg('La libreria del grafico non si è caricata (serve la connessione a internet). I dati a destra restano validi.');
    return;
  }
  const LC = window.LightweightCharts;
  const d = (t) => new Date(t * 1000);
  chart = LC.createChart($('#chart'), {
    autoSize: true,
    layout: { background: { type: 'solid', color: '#0f1216' }, textColor: '#aab2bd', fontSize: 12 },
    grid: { vertLines: { color: '#191e25' }, horzLines: { color: '#191e25' } },
    rightPriceScale: { borderColor: '#262c35' },
    crosshair: { mode: LC.CrosshairMode.Normal },
    localization: { locale: 'it-IT', timeFormatter: (t) => fmtFull.format(d(t)) },
    timeScale: {
      borderColor: '#262c35', timeVisible: true, secondsVisible: false, rightOffset: 10,
      tickMarkFormatter: (t, type) => (type === 0 ? String(d(t).getFullYear()) : type === 1 ? fmtMonth.format(d(t))
        : type === 2 ? fmtDay.format(d(t)) : fmtTime.format(d(t))),
    },
  });
  series = chart.addCandlestickSeries({ upColor: '#26a69a', downColor: '#ef5350', borderVisible: false,
    wickUpColor: '#26a69a', wickDownColor: '#ef5350' });
  overlay = new Overlay();
  series.attachPrimitive(overlay);
  chart.subscribeCrosshairMove((p) => {
    const c = p && p.seriesData ? p.seriesData.get(series) : null;
    legend(c || (S.data && S.data.candles[S.data.candles.length - 1]));
  });
}
function showMsg(text) { const m = $('#chartmsg'); m.textContent = text || ''; m.hidden = !text; }
function legend(c) {
  const box = $('#legend');
  box.replaceChildren();
  if (!S.symbol) return;
  box.append(el('b', null, `${S.symbol} · ${S.tf}`));
  if (c) box.append(document.createTextNode(`A ${price(c.open)}  Max ${price(c.high)}  Min ${price(c.low)}  C ${price(c.close)}`));
}

/* Zona piena se ancora attiva; solo contorno tratteggiato e tenue se già mitigata. */
function zone(o, rgb, mitigated, alpha, label) {
  return { from: sec(o.formed_at), top: o.top, bottom: o.bottom, label,
    fill: mitigated ? null : `rgba(${rgb},${alpha})`, stroke: `rgba(${rgb},${mitigated ? 0.3 : 0.85})`,
    dash: mitigated ? [3, 4] : null, text: `rgba(${rgb},${mitigated ? 0.55 : 1})` };
}
const visibleOn = (objTf) => (TF_RANK[objTf] ?? 9) >= Math.min(TF_RANK[S.tf], TF_RANK['4H']);

function drawChart() {
  if (!chart || !S.data) return;
  const data = S.data, snap = S.snap, L = S.layers;
  const before = S.times.length, range = chart.timeScale().getVisibleLogicalRange();
  S.times = data.candles.map((c) => c.time);
  const n = S.times.length;
  series.applyOptions({ priceFormat: { type: 'price', precision: data.digits, minMove: data.point || Math.pow(10, -data.digits) } });
  series.setData(data.candles.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })));
  if (S.fresh && n) {
    chart.timeScale().setVisibleLogicalRange({ from: n - 170, to: n + 10 });
    S.fresh = false;
  } else if (range && n !== before && range.to >= before - 1) {    // si guardava l'ultima candela: resto agganciato
    chart.timeScale().setVisibleLogicalRange({ from: range.from + n - before, to: range.to + n - before });
  }
  legend(data.candles[data.candles.length - 1]);

  const zones = [], lines = [], markers = [];
  const levels = snap ? snap.levels : { liquidity: [], fvg: [], order_blocks: [] };
  if (L.fvg) for (const f of levels.fvg) {
    if (!visibleOn(f.tf)) continue;
    zones.push(zone(f, f.direction === 'BULL' ? '38,166,154' : '239,83,80', f.status === 'MITIGATO', 0.12,
      `FVG ${f.tf}${f.status === 'APERTO' ? '' : ' · ' + f.status.toLowerCase()}`));
  }
  if (L.ob) for (const o of levels.order_blocks) {
    if (!visibleOn(o.tf)) continue;
    zones.push(zone(o, o.direction === 'BULL' ? '90,169,230' : '208,129,196', o.status === 'MITIGATO', 0.2,
      `OB ${o.tf}${o.confluence_ob_fvg ? ' + FVG' : ''}${o.status === 'FRESCO' ? '' : ' · ' + o.status.toLowerCase()}`));
  }
  if (L.liquidity) for (const lv of levels.liquidity) {
    const swept = lv.status !== 'INTATTA';
    const name = lv.type.replace(/_H$/, ' max').replace(/_L$/, ' min').replace('NEW_YORK', 'NY')
      + (lv.tf === 'SESSION' || lv.tf === '1D' ? '' : ' ' + lv.tf);
    lines.push({ from: sec(lv.formed_at), to: null, price: lv.price, dash: [5, 4], width: 1,
      color: swept ? 'rgba(138,147,160,0.75)' : '#d8a657', label: name + (swept ? ' · presa' : '') });
  }
  if (L.structure) for (const e of data.events) {
    const strong = e.type !== 'BOS';
    lines.push({ from: e.from_time, to: e.time, price: e.price, width: strong ? 2 : 1, labelAt: 'mid',
      color: e.direction === 'BULL' ? '#26a69a' : '#ef5350', label: e.type });
  }
  if (L.swings) for (const s of data.swings) {
    markers.push({ time: snapTime(s.time), position: s.kind === 'H' ? 'aboveBar' : 'belowBar', shape: 'circle', color: '#6b7480', size: 0.6 });
  }
  if (L.doji) for (const x of data.dojis) {
    if (!x.cluster) markers.push({ time: snapTime(x.time), position: 'aboveBar', shape: 'circle', color: '#c792ea', size: 0.4 });
  }
  if (L.news) for (const x of data.news || []) {                    // news ad alto impatto già uscite
    markers.push({ time: snapTime(x.time), position: 'belowBar', shape: 'arrowUp', color: '#e0a43a', size: 0.8, text: x.currency });
  }
  markers.sort((a, b) => a.time - b.time);
  series.setMarkers(markers);
  overlay.set(zones, lines);

  S.priceLines.forEach((p) => series.removePriceLine(p));
  S.priceLines = [];
  if (L.setups && snap) for (const s of snap.setups) {
    if (s.entry == null) continue;
    for (const [k, color, name] of [['entry', '#d7dce3', 'entrata'], ['stop', '#ef5350', 'stop'], ['target', '#26a69a', 'target']]) {
      if (s[k] != null) S.priceLines.push(series.createPriceLine({ price: s[k], color, lineWidth: 1, lineStyle: 0,
        axisLabelVisible: true, title: `${s.strategy} ${name}` }));
    }
  }
}

/* ------------------------------------------------------------------ pannello */
function card(title) { const c = el('div', 'card'); c.append(el('h2', null, title)); return c; }
function kv(rows) {
  const dl = el('dl', 'kv');
  for (const [k, v, cls] of rows) { dl.append(el('dt', null, k), el('dd', cls || null, v)); }
  return dl;
}
function ago(s) { return s < 90 ? `${s} s fa` : s < 5400 ? `${Math.round(s / 60)} min fa` : `${Math.round(s / 3600)} h fa`; }

function drawPanel() {
  const panel = $('#panel');
  const st = S.status && S.status.symbols[S.symbol];
  panel.replaceChildren();
  if (st && st.error) {
    const c = card('Errore della fonte'); c.append(el('p', 'error', st.error)); panel.append(c);
  }
  const snap = S.snap;
  if (!snap) { panel.append(el('p', 'note', 'Analisi in preparazione…')); return; }
  const pub = S.status && S.status.published;      // solo nella versione pubblicata su GitHub
  if (pub && pub.stale) {
    const c = card('Pubblicazione ferma');
    c.append(el('p', 'error', `Ultimo invio dal computer di casa: ${pub.age_s == null ? 'sconosciuto' : ago(pub.age_s)}. `
      + 'Il computer è spento, MetaTrader o il servizio sono chiusi, oppure manca la rete. Quello che segue è vecchio e non va usato.'));
    panel.append(c);
  }

  let c = card('Verdetto');
  c.append(el('div', `verdict ${snap.verdict.state}`, tr(snap.verdict.state)));
  if (snap.verdict.reasons.length) {
    const ul = el('ul', 'reasons'); snap.verdict.reasons.forEach((r) => ul.append(el('li', null, tr(r)))); c.append(ul);
  }
  c.append(el('p', 'note', `Ultima candela chiusa: ${fmtFull.format(new Date(snap.as_of.close_time))} · prezzo ${price(snap.as_of.price)}`));
  panel.append(c);

  if (snap.briefing && !snap.published_stale) {   // sintesi a frasi fisse scritta dal motore, più il commento facoltativo di Claude
    c = card('Sintesi');
    for (const b of snap.briefing) {
      if (b.key === 'verdetto') continue;
      c.append(el('h3', null, b.title), el('p', 'brief', b.text));
    }
    explainBox(c, snap);
    panel.append(c);
  }

  c = card('Setup');
  if (!snap.setups.length) c.append(el('p', 'note', 'Nessun setup innescato in questo momento.'));
  const stats = (S.status && S.status.strategy_stats) || {};
  for (const s of snap.setups) {
    const box = el('div', 'setup'), head = el('header');
    head.append(el('span', 'name', `Strategia ${s.strategy}`), el('span', s.direction === 'LONG' ? 'BULL' : 'BEAR', s.direction));
    if (stats[s.strategy]) head.append(el('span', 'tag', stats[s.strategy].label));
    head.append(el('span', `state verdict ${s.state}`, tr(s.state)));
    box.append(head);
    const ul = el('ul');
    for (const item of s.checklist) {
      const li = el('li'); li.append(el('span', item.ok ? 'ok' : 'ko', item.ok ? '✓' : '✗'), el('span', null, tr(item.rule))); ul.append(li);
    }
    box.append(ul);
    if (s.entry != null) box.append(kv([['Entrata', price(s.entry)], ['Stop', price(s.stop)], ['Target', price(s.target)],
      ['Rischio/rendimento', s.rr == null ? '–' : `1 : ${Number(s.rr).toLocaleString('it-IT', { maximumFractionDigits: 2 })}`]]));
    const h = stats[s.strategy];
    if (h) box.append(el('p', 'note', `Storico ${h.period}: ${h.trades} trade, ${h.win_pct.toLocaleString('it-IT')}% vinti, `
      + `${h.expectancy_r.toLocaleString('it-IT', { signDisplay: 'always', maximumFractionDigits: 2 })} R per trade (senza filtro news).`));
    c.append(box);
  }
  panel.append(c);

  c = card('Contesto');
  const rows = [];
  for (const tf of ['1D', '4H', '1H']) { const h = snap.htf[tf]; if (h) rows.push([`Trend ${tf}`, tr(h.trend), h.trend]); }
  const hd = snap.htf['1D'] && snap.htf['1D'].history_days;      // con poca storia il trend 1D dipende da dove parte la serie
  if (hd != null) rows.splice(1, 0, ['Storia del trend 1D', `${hd.toLocaleString('it-IT')} giorni${hd < 400 ? ' · poca: trend 1D poco affidabile' : ''}`, hd < 400 ? 'warn' : null]);
  const dr = snap.htf['4H'] && snap.htf['4H'].dealing_range;
  if (dr) rows.push(['Dealing range 4H', `${price(dr.low)} – ${price(dr.high)}`],
                    ['Posizione nel range', `${dr.position_pct.toLocaleString('it-IT')}% · ${tr(dr.zone)}${dr.valid ? '' : ' (range stretto)'}`]);
  else rows.push(['Dealing range 4H', 'non definito', 'muted']);
  c.append(kv(rows)); panel.append(c);

  c = card('Mercato e news');
  const m = snap.market_state, n = snap.news;
  c.append(kv([
    ['Sessione', tr(m.session) + (m.overlap ? ' · overlap' : '')],
    ['Mercato', m.market_open ? 'aperto' : 'chiuso', m.market_open ? 'ok' : 'warn'],
    ['Spread', m.spread_check === 'OK' ? `${price(m.spread)} · ok` : tr(m.spread_check), m.spread_check === 'BLOCCO' ? 'ko' : null],
    ['Gap di apertura', m.gap_check === 'OK' ? 'ok' : 'blocco', m.gap_check === 'OK' ? null : 'ko'],
    ['News', snap.news_status === 'VERIFICATO_OK' ? 'verificato, nessun blocco' : tr(snap.news_status) + (n.reason ? ` · ${tr(n.reason)}` : ''),
      snap.news_status === 'VERIFICATO_OK' ? 'ok' : 'warn'],
  ]));
  if (snap.news_status === 'DATI_ASSENTI') c.append(el('p', 'note', 'Senza calendario verificato il verdetto non può mai essere VALIDO.'));
  if (n.blocking_event) c.append(el('p', 'note ko', `Blocco: ${n.blocking_event.currency} · ${n.blocking_event.title} · `
    + `${fmtFull.format(new Date(n.blocking_event.time))} (finestra ${n.block_window_min[0]}/+${n.block_window_min[1]} min)`));
  if (n.upcoming && n.upcoming.length) {
    const ul = el('ul', 'news');
    for (const e of n.upcoming) {
      const li = el('li');
      li.append(el('span', 'when', fmtDayTime.format(new Date(e.time))), el('span', 'cur', e.currency), el('span', null, e.title));
      ul.append(li);
    }
    c.append(el('h3', null, 'Prossime news ad alto impatto'), ul);
  } else if (snap.news_status !== 'DATI_ASSENTI') {
    c.append(el('p', 'note', 'Nessuna news ad alto impatto in arrivo nel periodo coperto dal calendario.'));
  }
  if (n.source) c.append(el('p', 'note', `Calendario: ${n.source}` + (n.fetched_at ? ` · scaricato ${fmtFull.format(new Date(n.fetched_at))}` : ' · storico')));
  panel.append(c);

  c = card('Dati');
  const src = snap.data_source, q = snap.data_quality, lv = snap.live;
  const drows = [['Fonte', src.mode === 'REPLAY' ? `replay storico ×${src.replay_speed}`
      : src.mode === 'DEMO' ? `demo storica · ${src.provider}` : src.connector],
    ['Prezzi', `${src.price_type} · ${src.instrument_type}`],
    ['Qualità', q.status === 'OK' ? 'ok' : 'degradata', q.status === 'OK' ? 'ok' : 'ko'],
    ['Candele mancanti (24 h)', String(q.missing_bars_last_day)]];
  const candleAge = pub ? Math.max(0, Math.round((Date.now() - Date.parse(snap.as_of.close_time)) / 1000)) : lv && lv.last_close_age_s;
  if (lv) drows.push([pub ? 'Ultima candela' : 'Ultimo aggiornamento', ago(candleAge), lv.feed_stale ? 'ko' : null]);
  if (src.tz_check) drows.push(['Controllo fuso orario', tr(src.tz_check), src.tz_check === 'OK' ? 'ok' : 'warn']);
  if (src.terminal_connected != null) drows.push(['Terminale MT5', src.terminal_connected ? 'collegato al server' : 'non collegato al server', src.terminal_connected ? 'ok' : 'ko']);
  if (lv && lv.source_error) drows.push(['Errore della fonte', lv.source_error, 'ko']);
  if (pub) drows.push(['Invio dal computer di casa', pub.age_s == null ? 'sconosciuto' : ago(pub.age_s), pub.stale ? 'ko' : 'ok'],
    ['Lettura da GitHub', pub.mode === 'DIRETTA' ? 'diretta' : 'con cache (fino a 5 min in più)', pub.mode === 'DIRETTA' ? null : 'warn']);
  const out = S.status && S.status.publish;       // solo nel servizio locale, quando pubblica su GitHub
  if (out) drows.push(['Pagina pubblica', out.error ? 'invio fallito, si riprova' : out.last_ok ? `inviata alle ${fmtTime.format(new Date(out.last_ok))}` : 'primo invio in corso',
    out.error ? 'ko' : out.last_ok ? 'ok' : null]);
  c.append(kv(drows)); panel.append(c);
}

function explainBox(c, snap) {
  const llm = S.status && S.status.llm;
  if (window.SMC_DEMO || window.SMC_PUBLISHED || !llm) return;
  const box = el('div', 'explain');
  c.append(box);
  if (!llm.enabled) {
    box.append(el('p', 'note', llm.installed ? 'Spiegazione di Claude disattivata nella configurazione.'
      : 'Spiegazione di Claude non attiva: manca il pacchetto anthropic.'));
    return;
  }
  const ex = S.explain[snap.symbol] || {};
  const b = el('button', 'action', ex.busy ? 'Claude sta scrivendo…' : 'Spiegazione di Claude');
  b.type = 'button'; b.disabled = !!ex.busy;
  b.addEventListener('click', () => askExplain(snap.symbol));
  box.append(b, el('span', 'note inline', 'Richiesta a pagamento, solo su clic.'));
  const r = ex.result;
  if (!r) return;
  if (r.status === 'OK') {
    box.append(el('p', 'llm', r.text));
    const u = r.usage || {};
    box.append(el('p', 'note', `Scritto da ${r.model} sui dati della candela ${fmtFull.format(new Date(r.as_of))}. `
      + 'Controllato dal codice: nessun numero estraneo ai dati. Il verdetto resta quello del motore.'
      + (u.output_tokens != null ? ` Token: ${u.input_tokens} in ingresso, ${u.output_tokens} in uscita${r.cached ? ' (risposta già pagata)' : ''}.` : '')));
    if (r.as_of !== snap.as_of.close_time) box.append(el('p', 'note warn', 'Da allora è arrivata una candela nuova: il testo può non essere più attuale.'));
  } else if (r.status === 'SCARTATA') {
    box.append(el('p', 'note ko', `Spiegazione scartata dal controllo automatico: ${r.problems.join('; ')}. Vale la sintesi qui sopra.`));
  } else {
    box.append(el('p', 'note ko', `Spiegazione non disponibile: ${r.error}.`));
  }
}

/* Pallino sul pulsante di ogni strumento: il verdetto del motore, senza cambiare strumento. */
function markSymbols() {
  for (const b of $('#symbols').children) {
    const st = S.status.symbols[b.dataset.key];
    const v = (st && st.verdict) || '';
    b.dataset.verdict = v;
    b.title = v ? `${b.dataset.key}: ${tr(v)}${st.news_status === 'BLOCCATO_NEWS' ? ' · blocco news' : ''}` : b.dataset.key;
  }
}

function drawFeed() {
  const pill = $('#feed'), st = S.status && S.status.symbols[S.symbol];
  pill.className = 'pill';
  if (!st) { pill.textContent = 'Connessione…'; return; }
  const pub = S.status.published;
  if (pub && pub.stale) { pill.classList.add('bad'); pill.textContent = `PUBBLICAZIONE FERMA · ultimo invio ${pub.age_s == null ? 'sconosciuto' : ago(pub.age_s)}`; return; }
  if (st.error && !st.ready) { pill.classList.add('bad'); pill.textContent = 'Fonte non disponibile'; return; }
  if (!st.ready) { pill.textContent = 'Analisi in preparazione…'; return; }
  // lo snapshot del simbolo scelto, quando c'è, è più aggiornato dello stato generale
  const snap = S.snap && S.snap.symbol === S.symbol ? S.snap : null;
  const lv = (snap ? snap.live : st.live) || {};
  const mode = snap ? snap.data_source.mode : st.mode;
  const lastClose = snap ? snap.as_of.close_time : st.last_close;
  if (st.error || lv.source_error) { pill.classList.add('bad'); pill.textContent = `FONTE IN ERRORE · ultima candela ${ago(lv.last_close_age_s)}`; return; }
  if (lv.feed_stale) { pill.classList.add('bad'); pill.textContent = `FEED FERMO · ultima candela ${ago(lv.last_close_age_s)}`; return; }
  const historic = mode === 'REPLAY' || mode === 'DEMO';
  pill.classList.add(historic ? 'replay' : 'live');
  const when = lastClose ? (historic ? fmtFull : fmtTime).format(new Date(lastClose)) : '–';
  pill.textContent = `${mode === 'DEMO' ? 'DEMO storica' : mode === 'REPLAY' ? 'REPLAY storico' : pub ? 'ONLINE' : 'LIVE'} · candela ${when}`
    + (lv.market_open_now === false ? ' · mercato chiuso' : '') + (pub ? ` · inviata ${ago(pub.age_s)}` : '');
}

/* ------------------------------------------------------------------ comandi e ciclo */
function buttons(box, items, isOn, onClick) {
  box.replaceChildren();
  for (const [key, label] of items) {
    const b = el('button', null, label);
    b.type = 'button'; b.dataset.key = key; b.setAttribute('aria-pressed', String(isOn(key)));
    b.addEventListener('click', () => onClick(key));
    box.append(b);
  }
}
function drawControls() {
  if (!S.status) return;
  buttons($('#symbols'), Object.keys(S.status.symbols).map((s) => [s, s]), (k) => k === S.symbol,
    (k) => { S.symbol = k; S.version = -1; S.fresh = true; S.snap = S.data = null; save(); drawControls(); markSymbols(); drawPanel(); tick(); });
  buttons($('#tfs'), S.status.timeframes.map((t) => [t, t]), (k) => k === S.tf,
    (k) => { S.tf = k; S.version = -1; S.fresh = true; save(); drawControls(); tick(); });
  buttons($('#layers'), LAYERS, (k) => S.layers[k], (k) => { S.layers[k] = !S.layers[k]; save(); drawControls(); drawChart(); });
}

let busy = false, again = false;
async function tick() {
  if (busy) { again = true; return; }                // richiesta arrivata durante un aggiornamento: si rifà subito dopo
  busy = true;
  try {
    S.status = await api('/api/status');
    const names = Object.keys(S.status.symbols);
    if (!names.includes(S.symbol)) { S.symbol = names[0]; drawControls(); }
    if (!$('#symbols').children.length) drawControls();
    markSymbols();
    const st = S.status.symbols[S.symbol];
    if (st.ready) {
      const q = `symbol=${encodeURIComponent(S.symbol)}`;
      S.snap = await api(`/api/snapshot?${q}`);
      if (st.version !== S.version) {
        S.data = await api(`/api/chart?${q}&tf=${encodeURIComponent(S.tf)}&limit=1500`);
        S.version = st.version;
        drawChart();
      }
    }
    drawFeed(); drawPanel();
  } catch (e) {
    const pill = $('#feed'); pill.className = 'pill bad'; pill.textContent = `Servizio non raggiungibile: ${e.message}`;
  } finally {
    busy = false;
    if (again) { again = false; tick(); }
  }
}

initChart();
tick();
setInterval(tick, 3000);
