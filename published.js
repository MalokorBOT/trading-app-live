'use strict';
/* Versione pubblicata: risponde alle stesse richieste del servizio locale leggendo i file JSON che il
   servizio di casa invia su GitHub a ogni candela. Qui non si calcola nessuna analisi: si leggono dati
   già pronti e si controlla quanto sono vecchi. Se gli invii si fermano (PC spento, rete assente) la
   pagina non mostra mai un via libera: il verdetto diventa NO_TRADE con motivo PUBBLICAZIONE_FERMA. */
(function (root) {
  const BLOCK = 'PUBBLICAZIONE_FERMA';

  /* Età dell'ultimo invio. Un orologio del telefono indietro dà un'età negativa: vale zero. */
  function freshness(publishedAt, staleAfterS, nowMs) {
    const t = Date.parse(publishedAt);
    if (!Number.isFinite(t)) return { age_s: null, stale: true };
    const age = Math.max(0, Math.round((nowMs - t) / 1000));
    return { age_s: age, stale: age > staleAfterS };
  }

  /* Analisi vecchia: resta leggibile ma bloccata, come fa il servizio quando la fonte è in errore. */
  function blocked(snap) {
    return {
      ...snap,
      published_stale: true,
      verdict: { state: 'NO_TRADE', reasons: [BLOCK] },
      setups: (snap.setups || []).map((s) => ({
        ...s, state: s.state === 'IN_ATTESA' ? 'IN_ATTESA' : 'NO_TRADE',
        blocking_reasons: [...(s.blocking_reasons || []), BLOCK],
      })),
    };
  }

  /* Stato per la pagina: con invii fermi nessun simbolo può risultare valido. */
  function decorate(status, fresh, mode) {
    const symbols = {};
    for (const [name, s] of Object.entries(status.symbols)) {
      symbols[name] = { ...s, version: `${s.last_close}|${s.version}`, verdict: fresh.stale ? 'NO_TRADE' : s.verdict };
    }
    return { ...status, symbols, published: { at: status.published_at, ...fresh, mode } };
  }

  /* '/api/chart?symbol=EURUSD&tf=15m' -> 'chart/EURUSD_15m.json' */
  function fileOf(path) {
    const url = new URL(path, 'http://x/'), sym = url.searchParams.get('symbol');
    const safe = (v) => { if (!/^[A-Za-z0-9]+$/.test(v || '')) throw new Error('richiesta non valida'); return v; };
    if (url.pathname.endsWith('/api/status')) return 'status.json';
    if (url.pathname.endsWith('/api/snapshot')) return `snapshot/${safe(sym)}.json`;
    if (url.pathname.endsWith('/api/chart')) return `chart/${safe(sym)}_${safe(url.searchParams.get('tf'))}.json`;
    throw new Error('richiesta non prevista nella versione pubblicata');
  }

  function create(cfg, fetchFn, nowFn) {
    const RAW = `https://raw.githubusercontent.com/${cfg.repo}/`;
    const REF = `https://api.github.com/repos/${cfg.repo}/git/ref/heads/${cfg.branch}`;
    const P = { base: null, mode: null, status: null, checkedAt: -Infinity, files: new Map(), refreshing: null };

    async function json(url, opts) {
      const r = await fetchFn(url, opts);
      if (!r.ok) throw new Error(`risposta ${r.status}`);
      return r.json();
    }

    /* Dove leggere: il commit più recente del ramo dati (file immutabili, nessuna attesa di cache).
       Se GitHub non dà il riferimento (limite di richieste), si legge il ramo, che GitHub tiene in cache
       5 minuti. Misurato il 26/12/2026: un parametro nell'indirizzo non aggira quella cache, quindi non lo si usa. */
    async function locate() {
      try {
        const ref = await json(REF);
        return { base: `${RAW}${ref.object.sha}/`, mode: 'DIRETTA' };
      } catch (e) {
        return { base: `${RAW}${cfg.branch}/`, mode: 'CACHE' };
      }
    }

    async function refresh() {
      const where = await locate();
      const status = await json(`${where.base}status.json`);
      // mai all'indietro: una copia in cache più vecchia di quella già letta si scarta
      if (P.status && Date.parse(status.published_at) < Date.parse(P.status.published_at)) return;
      if (where.base !== P.base || status.published_at !== (P.status && P.status.published_at)) P.files.clear();
      Object.assign(P, { base: where.base, mode: where.mode, status });
    }

    function file(name) {
      if (!P.files.has(name)) {
        const p = json(`${P.base}${name}`);
        P.files.set(name, p);
        p.catch(() => { if (P.files.get(name) === p) P.files.delete(name); });
      }
      return P.files.get(name);
    }

    async function api(path) {
      const name = fileOf(path), now = nowFn();
      if (now - P.checkedAt >= cfg.poll_ms || !P.status) {
        if (!P.refreshing) {
          P.checkedAt = now;
          P.refreshing = refresh().finally(() => { P.refreshing = null; });
        }
        try { await P.refreshing; } catch (e) {
          if (!P.status) throw new Error(`dati pubblicati non raggiungibili (${e.message})`);
        }                                              // senza rete resta l'ultima copia: l'età la farà scadere
      }
      const fresh = freshness(P.status.published_at, P.status.stale_after_s || cfg.stale_after_s, nowFn());
      if (name === 'status.json') return decorate(P.status, fresh, P.mode);
      const body = await file(name);
      return name.startsWith('snapshot/') && fresh.stale ? blocked(body) : body;
    }
    return { api };
  }

  const exported = { freshness, blocked, decorate, fileOf, create };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;     // prove con node
  if (root && root.SMC_PUBLISHED_CFG) {
    root.SMC_PUBLISHED = create(root.SMC_PUBLISHED_CFG, (u, o) => root.fetch(u, o), () => Date.now());
  }
})(typeof window !== 'undefined' ? window : null);
