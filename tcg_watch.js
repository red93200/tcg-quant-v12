/* TCG Quant V12 — Module tcg_watch.js
 * Rubrique « Surveillance » :
 * - Radar visuel des prochaines sorties par univers TCG & rappels en 1 clic
 * - Pages produits & billetteries surveillées à rythme raisonnable (>= 120 s)
 * - Règle stricte <= +20 % du Prix Public Conseillé (PPC) + annuaire de 24 sites vérifiés
 * - Suivi des dates (sorties, préventes, tirages au sort, files d'attente) & Export Calendrier .ics
 * - Alertes push immédiates sur téléphone (ntfy.sh, Discord, Pushover, Webhook) avec lien direct pour payer soi-même
 * - Guide & checklist interactive de bonnes pratiques légitimes (zéro bot / zéro contournement anti-bot)
 */
(function () {
  'use strict';

  const CHECKLIST_STORAGE_PREFIX = 'tcgWatchChecklist_v1_';
  const FALLBACK_UNIVERSES = [
    { key: 'Pokemon',         slug: 'pokemon',   label: 'Pokémon',              short: 'Pokémon',       sub: 'Kanto & Paldea',      emblem: 'u-pokemon' },
    { key: 'MLP',             slug: 'mlp',       label: 'My Little Pony',       short: 'MLP',           sub: 'Prisme & Harmonie',   emblem: 'u-mlp' },
    { key: 'Yu-Gi-Oh!',       slug: 'ygo',       label: 'Yu-Gi-Oh!',            short: 'Yu-Gi-Oh!',     sub: 'Duel Millénaire',     emblem: 'u-ygo' },
    { key: 'MTG',             slug: 'mtg',       label: 'Magic: The Gathering', short: 'Magic',         sub: 'Plans & Mana',        emblem: 'u-mtg' },
    { key: 'One Piece',       slug: 'op',        label: 'One Piece',            short: 'One Piece',     sub: 'Grand Line',          emblem: 'u-op' },
    { key: 'Lorcana',         slug: 'lorcana',   label: 'Disney Lorcana',       short: 'Lorcana',       sub: 'Encre & Contes',      emblem: 'u-lorcana' },
    { key: 'Star Wars',       slug: 'swu',       label: 'Star Wars: Unlimited', short: 'Star Wars',     sub: 'Galaxie Unlimited',   emblem: 'u-swu' },
    { key: 'Altered',         slug: 'altered',   label: 'Altered',              short: 'Altered',       sub: 'Astrolabe & Tumulte', emblem: 'u-altered' },
    { key: 'Dragon Ball',     slug: 'dbs',       label: 'Dragon Ball',          short: 'Dragon Ball',   sub: 'Fusion World',        emblem: 'u-dbs' },
    { key: 'Flesh and Blood', slug: 'fab',       label: 'Flesh & Blood',        short: 'Flesh & Blood', sub: 'Rathe & Forge',       emblem: 'u-fab' },
    { key: 'Digimon',         slug: 'digimon',   label: 'Digimon',              short: 'Digimon',       sub: 'Monde Digital',       emblem: 'u-digimon' },
    { key: 'Riftbound',       slug: 'riftbound', label: 'Riftbound',            short: 'Riftbound',     sub: 'Runeterra Arcane',    emblem: 'u-riftbound' },
  ];
  const FALLBACK_U_BY_KEY = Object.fromEntries(FALLBACK_UNIVERSES.map(u => [u.key, u]));

  let state = {
    overview: null,
    subTab: 'radar',
    radarUniverse: 'all',
    radarView: 'universe',
    radarTimeframe: 'upcoming',
    quickTargetQuery: '',
    liveStockFilterU: 'all',
    radarTimer: null,
    siteFilter: 'all',
    siteQuery: '',
    loading: false,
    lastKnownAlertId: null,
    initializedAlerts: false,
    sessionNewAlertIds: new Set(),
    countdownTimer: null,
    pendingPreset: null,
    preorderModal: null,
    preorderExpandedShops: false,
    showTargetForm: false,
    showEventForm: false,
    formTcg: 'Pokemon',
    formSites: null,
    priceTargets: null,
    notifPermission: null,
  };

  function el(id) {
    return document.getElementById(id);
  }

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  const WATCH_CACHE_KEY = 'tcg_watch_cached_overview_v12';

  function loadLocalWatchOverview() {
    const meta = window.__WATCH_STATIC_META__ || {};
    let cached = null;
    try {
      cached = JSON.parse(localStorage.getItem(WATCH_CACHE_KEY) || 'null');
    } catch (e) {
      cached = null;
    }
    const base = (cached && typeof cached === 'object') ? cached : {};
    const targets = Array.isArray(base.targets) ? base.targets : [];
    const events = Array.isArray(base.events) ? base.events : [];
    const alerts = Array.isArray(base.alerts) ? base.alerts : [];
    const followedKeys = new Set();
    targets.forEach(t => { if (t && t.release_key) followedKeys.add(t.release_key); });
    events.forEach(ev => { if (ev && ev.release_key) followedKeys.add(ev.release_key); });
    const radarRaw = Array.isArray(meta.release_radar) && meta.release_radar.length
      ? meta.release_radar
      : (Array.isArray(base.release_radar) ? base.release_radar : []);
    const radar = radarRaw.map(r => Object.assign({}, r, {
      followed: Boolean(r.followed || (r.key && followedKeys.has(r.key)))
    }));
    return {
      targets,
      events,
      alerts,
      unread_count: alerts.filter(a => a && !a.read).length,
      config: base.config || { enabled: false, provider: 'ntfy', topic: '', webhook_url: '', pushover_user: '', pushover_token: '', notify_events: true, min_interval_sec: 180 },
      max_markup_pct: 20.0,
      curated_sites: (Array.isArray(meta.curated_sites) && meta.curated_sites.length) ? meta.curated_sites : (base.curated_sites || []),
      auto_search_templates: (Array.isArray(meta.auto_search_templates) && meta.auto_search_templates.length) ? meta.auto_search_templates : (base.auto_search_templates || []),
      msrp_benchmarks: (Array.isArray(meta.msrp_benchmarks) && meta.msrp_benchmarks.length) ? meta.msrp_benchmarks : (base.msrp_benchmarks || []),
      tactics_guide: (Array.isArray(meta.tactics_guide) && meta.tactics_guide.length) ? meta.tactics_guide : (base.tactics_guide || []),
      release_radar: radar,
      release_radar_verified_on: meta.release_radar_verified_on || base.release_radar_verified_on || '2026-11-01',
    };
  }

  function saveLocalWatchOverview(ov) {
    if (!ov || typeof ov !== 'object') return;
    try {
      localStorage.setItem(WATCH_CACHE_KEY, JSON.stringify(ov));
    } catch (e) {}
  }

  function handleLocalWatchFallback(method, args) {
    const ov = loadLocalWatchOverview();
    if (method === 'get_watch_overview') {
      return ov;
    }
    if (method === 'watch_release_bundle') {
      const p = args[0] || {};
      const rKey = String(p.release_key || '').trim();
      const name = String(p.name || 'Article').trim();
      const tcg = p.tcg || 'Pokemon';
      const msrp = Number(p.msrp_eur || 54.99);
      const maxP = Math.min(Number(p.max_price_eur || msrp * 1.2), Math.round(msrp * 1.2 * 100) / 100);
      const sites = (ov.curated_sites || []).slice(0, 6);
      const shopList = sites.length ? sites : [
        { id: 'fnac', name: 'Fnac', url: 'https://www.fnac.com/' },
        { id: 'cultura', name: 'Cultura', url: 'https://www.cultura.com/' },
        { id: 'philibert', name: 'Philibert', url: 'https://www.philibertnet.com/' },
        { id: 'ultrajeux', name: 'UltraJeux', url: 'https://www.ultrajeux.com/' },
        { id: 'parkage', name: 'Parkage', url: 'https://www.parkage.com/' },
        { id: 'micromania', name: 'Micromania', url: 'https://www.micromania.fr/' }
      ];
      let nextId = ov.targets.reduce((m, t) => Math.max(m, Number(t.id || 0)), 0) + 1;
      shopList.forEach(s => {
        const existing = ov.targets.find(t => t.release_key === rKey && t.site_id === s.id);
        if (existing) {
          existing.max_price_eur = maxP;
          existing.active = true;
        } else {
          ov.targets.unshift({
            id: nextId++,
            name: `${name} · ${s.name}`,
            tcg,
            kind: p.kind || 'preorder',
            site_id: s.id,
            site_name: s.name,
            url: s.url || 'https://www.fnac.com/',
            msrp_eur: msrp,
            max_price_eur: maxP,
            ceil_20_eur: Math.round(msrp * 1.2 * 100) / 100,
            interval_sec: 180,
            active: true,
            release_key: rKey,
            last_status: 'en_attente',
          });
        }
      });
      saveLocalWatchOverview(ov);
      return loadLocalWatchOverview();
    }
    if (method === 'follow_release_item') {
      const rKey = String(args[0] || '').trim();
      const rel = (ov.release_radar || []).find(r => r.key === rKey);
      if (rel && !ov.events.some(e => e.release_key === rKey)) {
        const nextEvId = ov.events.reduce((m, e) => Math.max(m, Number(e.id || 0)), 0) + 1;
        ov.events.push({
          id: nextEvId,
          title: `${rel.name} (${rel.code || rel.tcg})`,
          tcg: rel.tcg || 'Pokemon',
          event_type: 'release',
          event_date: rel.release_date || '2026-12-01',
          site_name: rel.source_label || 'Calendrier officiel',
          url: rel.source_url || '',
          msrp_eur: rel.benchmark_msrp_eur || null,
          release_key: rKey,
        });
      }
      saveLocalWatchOverview(ov);
      return loadLocalWatchOverview();
    }
    if (method === 'toggle_watch_target') {
      const tid = Number(args[0]);
      const act = Boolean(args[1]);
      ov.targets.forEach(t => { if (Number(t.id) === tid) t.active = act; });
      saveLocalWatchOverview(ov);
      return loadLocalWatchOverview();
    }
    if (method === 'delete_watch_target') {
      const tid = Number(args[0]);
      ov.targets = ov.targets.filter(t => Number(t.id) !== tid);
      saveLocalWatchOverview(ov);
      return loadLocalWatchOverview();
    }
    if (method === 'delete_watch_event') {
      const eid = Number(args[0]);
      ov.events = ov.events.filter(e => Number(e.id) !== eid);
      saveLocalWatchOverview(ov);
      return loadLocalWatchOverview();
    }
    if (method === 'add_watch_event') {
      const p = args[0] || {};
      const nextEvId = ov.events.reduce((m, e) => Math.max(m, Number(e.id || 0)), 0) + 1;
      ov.events.push(Object.assign({ id: nextEvId }, p));
      saveLocalWatchOverview(ov);
      return loadLocalWatchOverview();
    }
    if (method === 'mark_watch_alert_read') {
      const aid = Number(args[0]);
      ov.alerts.forEach(a => { if (Number(a.id) === aid) a.read = true; });
      saveLocalWatchOverview(ov);
      return loadLocalWatchOverview();
    }
    if (method === 'mark_watch_alerts_read' || method === 'mark_all_watch_alerts_read') {
      ov.alerts.forEach(a => { a.read = true; });
      saveLocalWatchOverview(ov);
      return loadLocalWatchOverview();
    }
    if (method === 'save_watch_config') {
      ov.config = Object.assign({}, ov.config, args[0] || {});
      saveLocalWatchOverview(ov);
      return loadLocalWatchOverview();
    }
    if (method === 'check_all_watch_targets_now' || method === 'check_watch_target_now') {
      return { overview: ov, results: [] };
    }
    return ov;
  }

  async function callApi(method, ...args) {
    if (window.pywebview && window.pywebview.api && typeof window.pywebview.api[method] === 'function') {
      try {
        const res = await window.pywebview.api[method](...args);
        if (res && typeof res === 'object') {
          if (Array.isArray(res.release_radar) || Array.isArray(res.curated_sites)) {
            saveLocalWatchOverview(res);
          } else if (res.overview && Array.isArray(res.overview.release_radar)) {
            saveLocalWatchOverview(res.overview);
          }
        }
        return res;
      } catch (err) {
        const msg = String((err && err.message) || err || '');
        if (/failed to fetch|networkerror|load failed|bridge|fetch/i.test(msg)) {
          return handleLocalWatchFallback(method, args);
        }
        throw err;
      }
    }
    return handleLocalWatchFallback(method, args);
  }

  function showToast(msg) {
    if (typeof window.toast === 'function') window.toast(msg);
  }

  function injectStyles() {
    if (document.getElementById('tcgWatchStyles')) return;
    const st = document.createElement('style');
    st.id = 'tcgWatchStyles';
    st.textContent = `
      .watch-shell{display:flex;flex-direction:column;gap:14px}
      .watch-hero{
        background:linear-gradient(135deg,color-mix(in srgb,var(--gold) 10%,var(--panel)) 0%,var(--panel) 72%);
        border:2px solid var(--card-border);border-left:7px solid var(--gold);
        border-radius:16px;padding:16px 20px;box-shadow:var(--pop-shadow);gap:12px;
      }
      .watch-action-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
      .watch-form-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px}
      .watch-form-grid label,.watch-field{display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:750;color:var(--muted)}
      .watch-form-grid .full{grid-column:1/-1}
      .watch-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:14px}
      .watch-card{
        background:var(--panel);border:2px solid var(--card-border);border-radius:14px;padding:15px;
        box-shadow:var(--pop-shadow-sm);display:flex;flex-direction:column;gap:9px;min-width:0;
      }
      .watch-card.in-stock{border-color:var(--patina);box-shadow:4px 4px 0 var(--patina);background:color-mix(in srgb,var(--patina) 7%,var(--panel))}
      .watch-card.over-cap{border-color:var(--amber)}
      .watch-card-title{font-family:var(--serif);font-size:15.5px;font-weight:800;line-height:1.25;color:var(--text)}
      .watch-price-box{
        display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;
        padding:8px 10px;border-radius:10px;background:var(--panel2);border:1.5px solid var(--card-border);
      }
      .watch-status-pill{
        display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:20px;
        font-size:11px;font-weight:850;border:1.5px solid var(--card-border);white-space:nowrap;
      }
      .watch-status-pill.ok{background:var(--patina);color:var(--ink)}
      .watch-status-pill.warn{background:#F7B924;color:#0D2240}
      .watch-status-pill.bad{background:var(--panel2);color:var(--red);border-color:var(--red)}
      .watch-status-pill.idle{background:var(--panel2);color:var(--muted)}
      .watch-site-card{
        background:var(--panel);border:2px solid var(--card-border);border-radius:13px;padding:13px;
        box-shadow:var(--pop-shadow-sm);display:flex;flex-direction:column;justify-content:space-between;gap:8px;
      }
      .watch-warn-strip{
        font-size:11px;font-weight:750;padding:5px 8px;border-radius:8px;
        background:color-mix(in srgb,#F7B924 22%,var(--panel2));color:var(--text);
        border:1.5px solid #F06E1C;
      }
      .watch-countdown{
        font-family:var(--sans);font-size:13px;font-weight:900;padding:4px 10px;border-radius:8px;
        background:var(--cream-card);color:#0D2240;border:1.5px solid var(--card-border);
      }
      .watch-check-item{
        display:flex;align-items:flex-start;gap:10px;padding:9px 11px;border-radius:10px;
        background:var(--panel2);border:1.5px solid var(--card-border);cursor:pointer;min-height:44px;
      }
      .watch-check-item input{width:20px;height:20px;min-height:20px;margin:2px 0 0;flex-shrink:0;accent-color:var(--patina)}
      .watch-check-item.done{opacity:.78;border-color:var(--patina)}
      .watch-ntfy-box{
        background:var(--cream-card);color:#0D2240;border:2px solid var(--card-border);
        border-radius:12px;padding:12px 14px;box-shadow:var(--pop-shadow-sm);font-size:12.5px;
      }
      .watch-ntfy-box code{background:#0D2240;color:#FFF8E7;padding:2px 6px;border-radius:6px;font-weight:800}
      .watch-tips-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(265px,1fr));gap:12px}
      .watch-tip-card{background:var(--panel2);border:2px solid var(--card-border);border-radius:12px;padding:13px;display:flex;flex-direction:column;gap:6px}
      .watch-switch-row{display:flex;align-items:center;gap:10px;min-height:44px;cursor:pointer;font-size:13px;font-weight:750}
      .watch-switch-row input{width:22px;height:22px;min-height:22px;margin:0;flex-shrink:0;accent-color:var(--accent)}
      .watch-reminder-chips{display:flex;flex-wrap:wrap;gap:8px}
      .watch-reminder-chips label{
        display:inline-flex;flex-direction:row;align-items:center;gap:6px;padding:6px 10px;min-height:44px;
        border-radius:10px;border:1.5px solid var(--card-border);background:var(--panel2);color:var(--text);cursor:pointer;font-size:12px;
      }
      .watch-reminder-chips input{width:18px;height:18px;min-height:18px;margin:0}
      @keyframes radarFloat{
        0%,100%{transform:rotate(var(--r,0deg)) translateY(0px)}
        50%{transform:rotate(var(--r,0deg)) translateY(-6px)}
      }
      @keyframes radarPulse{
        0%,100%{box-shadow:0 0 0 0 color-mix(in srgb,var(--rad-u,var(--gold)) 55%,transparent)}
        50%{box-shadow:0 0 0 8px transparent}
      }
      .radar-shell{display:flex;flex-direction:column;gap:16px}
      .radar-spotlight{
        position:relative;overflow:hidden;
        display:grid;grid-template-columns:minmax(0,1.32fr) minmax(240px,.92fr);gap:20px;align-items:center;
        padding:24px;border-radius:18px;border:2px solid var(--card-border);
        border-left:8px solid var(--rad-u,var(--gold));box-shadow:var(--pop-shadow);
        background:
          radial-gradient(circle at 1px 1px,color-mix(in srgb,var(--rad-u,var(--gold)) 35%,transparent) 1.2px,transparent 1.6px) 0 0/14px 14px,
          linear-gradient(135deg,color-mix(in srgb,var(--rad-u,var(--gold)) 26%,var(--panel)) 0%,var(--panel) 65%);
      }
      .radar-spotlight-wm{
        position:absolute;right:12px;bottom:-24px;width:230px;height:230px;
        color:var(--rad-u,var(--gold));opacity:.14;pointer-events:none;transform:rotate(-12deg);z-index:0;
        fill:none;stroke:currentColor;stroke-width:1.35;stroke-linecap:round;stroke-linejoin:round;
      }
      .radar-spotlight-body{position:relative;z-index:2;display:flex;flex-direction:column;gap:12px;min-width:0}
      .radar-spotlight-title{font-family:var(--serif);font-size:28px;font-weight:800;line-height:1.12;color:var(--text);letter-spacing:-.4px}
      .radar-spotlight-art{position:relative;z-index:2;display:flex;align-items:center;justify-content:center;min-height:224px;padding:10px 4px}
      .radar-fan{display:flex;align-items:center;justify-content:center;width:100%}
      .radar-fan-card{
        width:124px;height:160px;object-fit:contain;border-radius:10px;
        margin:0 -18px;flex-shrink:0;
        filter:drop-shadow(4px 6px 0 rgba(13,34,64,.26));
        transform:rotate(var(--r,0deg));
        animation:radarFloat 4.4s ease-in-out infinite;
        animation-delay:var(--d,0s);
      }
      .radar-fan.is-single .radar-fan-card{width:154px;height:198px;margin:0}
      .radar-fan.is-double .radar-fan-card{width:136px;height:176px;margin:0 -12px}
      .radar-fan-card.is-official{
        background:#FFFDF8;border:2px solid var(--card-border);padding:5px;
        filter:none;box-shadow:4px 5px 0 rgba(13,34,64,.24);
        width:130px;height:158px;margin:0 -14px;
      }
      .radar-fan.is-single .radar-fan-card.is-official{width:196px;height:208px;margin:0}
      .radar-fan.is-double .radar-fan-card.is-official{width:152px;height:180px;margin:0 -10px}
      .radar-hero-poster{
        width:100%;max-width:390px;aspect-ratio:16/9;border-radius:14px;overflow:hidden;
        border:2.5px solid var(--card-border);background:#0D2240;
        box-shadow:5px 5px 0 color-mix(in srgb,var(--rad-u,var(--gold)) 82%,var(--card-border));
      }
      .radar-hero-poster img{width:100%;height:100%;object-fit:cover;object-position:center 28%;display:block}
      .radar-flip{display:flex;flex-wrap:wrap;gap:10px;margin:4px 0}
      .radar-flip-cell{display:flex;flex-direction:column;align-items:center;gap:5px}
      .radar-flip-box{
        position:relative;width:64px;height:72px;border-radius:12px;
        background:#0D2240;color:#FFF8E7;
        border:2px solid var(--card-border);
        box-shadow:3px 3px 0 color-mix(in srgb,var(--rad-u,var(--gold)) 85%,#0D2240);
        display:grid;place-items:center;overflow:hidden;
        font-family:var(--sans);font-size:30px;font-weight:900;font-variant-numeric:tabular-nums;line-height:1;
      }
      .radar-flip-box::after{
        content:'';position:absolute;left:0;right:0;top:50%;height:2px;
        background:rgba(255,248,231,.18);box-shadow:0 1px 0 rgba(0,0,0,.35);pointer-events:none;
      }
      .radar-flip-lbl{font-size:10px;font-weight:850;letter-spacing:.9px;text-transform:uppercase;color:var(--muted)}
      .radar-stamp{
        display:inline-flex;align-items:center;padding:3px 8px;border-radius:6px;
        font-size:10.5px;font-weight:900;letter-spacing:.08em;text-transform:uppercase;
        border:2px solid currentColor;outline:1px solid currentColor;outline-offset:2px;
        transform:rotate(-4deg);white-space:nowrap;line-height:1.1;background:var(--panel);flex-shrink:0;
      }
      .radar-stamp.confirmed{color:var(--patina)}
      .radar-stamp.announced{color:var(--gold)}
      .radar-stamp.estimated{color:var(--muted)}
      .radar-stamp.released{color:var(--accent)}
      .radar-stamp.perso{color:var(--blue-info)}
      .radar-toolbar{
        display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;
        padding:10px 14px;background:var(--panel);border:2px solid var(--card-border);
        border-radius:14px;box-shadow:var(--pop-shadow-sm);
      }
      .radar-ribbon{display:flex;gap:10px;overflow-x:auto;padding:4px 2px 8px;scrollbar-width:thin;-webkit-overflow-scrolling:touch}
      .radar-month-pill{
        flex:0 0 auto;min-width:130px;min-height:66px;padding:9px 12px;border-radius:13px;
        border:2px solid var(--card-border);background:var(--panel);color:var(--text);
        box-shadow:var(--pop-shadow-sm);display:flex;flex-direction:column;
        align-items:flex-start;justify-content:space-between;gap:6px;text-align:left;
      }
      .radar-month-pill:hover{border-color:var(--accent);box-shadow:var(--pop-shadow)}
      .radar-month-pill strong{font-family:var(--serif);font-size:13.5px;font-weight:800;line-height:1.15}
      .radar-dots{display:flex;flex-wrap:wrap;gap:4px;align-items:center}
      .radar-dot{width:9px;height:9px;border-radius:50%;border:1.5px solid var(--card-border);display:inline-block}
      .radar-urow{
        background:var(--panel);border:2px solid var(--card-border);border-radius:16px;
        padding:15px 16px;box-shadow:var(--pop-shadow);display:flex;flex-direction:column;gap:12px;min-width:0;
      }
      .radar-urow-crest{
        width:34px;height:34px;border-radius:50%;display:grid;place-items:center;flex-shrink:0;
        background:var(--u-bg,var(--panel2));color:var(--u-fg,var(--accent));border:0;pointer-events:none;
      }
      .radar-urow-crest svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}
      details.radar-urow>summary{list-style:none;cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent}
      details.radar-urow>summary::-webkit-details-marker{display:none}
      details.radar-urow>summary .radar-urow-caret{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:8px;color:var(--muted);font-size:13px;transition:transform .18s ease,background .18s ease}
      details.radar-urow>summary:hover .radar-urow-caret,details.radar-urow>summary:focus-visible .radar-urow-caret{background:var(--panel2);color:var(--text)}
      details.radar-urow[open]>summary .radar-urow-caret{transform:rotate(180deg)}
      details.radar-urow>summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:10px}
      .radar-strip{
        display:grid;grid-auto-flow:column;grid-auto-columns:minmax(268px,296px);
        overflow-x:auto;scroll-snap-type:x mandatory;gap:12px;padding:4px 4px 10px;
        scrollbar-width:thin;-webkit-overflow-scrolling:touch;
      }
      .radar-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(276px,1fr));gap:14px}
      .radar-tile{
        scroll-snap-align:start;background:var(--panel);border:2px solid var(--card-border);
        border-radius:16px;box-shadow:var(--pop-shadow-sm);overflow:hidden;
        display:flex;flex-direction:column;min-width:0;
        transition:transform .14s ease,box-shadow .14s ease,border-color .14s ease;
      }
      .radar-tile:hover{transform:translate(-2px,-2px);box-shadow:5px 5px 0 var(--rad-u,var(--card-border));border-color:var(--rad-u,var(--card-border))}
      .radar-tile.is-followed{border-color:var(--patina);box-shadow:4px 4px 0 var(--patina)}
      .radar-tile-band{
        display:flex;align-items:center;justify-content:space-between;gap:6px;
        padding:10px 12px;border-bottom:1.5px solid var(--card-border);
        background:color-mix(in srgb,var(--rad-u,var(--gold)) 16%,var(--panel));
        border-left:6px solid var(--rad-u,var(--gold));
      }
      .radar-tile-u{display:inline-flex;align-items:center;gap:7px;font-size:12px;font-weight:850;color:var(--text);min-width:0}
      .radar-tile-u svg{width:17px;height:17px;color:var(--rad-u,var(--accent));flex-shrink:0;fill:none;stroke:currentColor;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}
      .radar-dleft-pill{
        display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;
        font-size:11px;font-weight:900;font-variant-numeric:tabular-nums;
        background:var(--panel);color:var(--text);border:1.5px solid var(--card-border);white-space:nowrap;
      }
      .radar-dleft-pill.hot{background:var(--gold);color:#0D2240;border-color:#0D2240}
      .radar-dleft-pill.past{background:var(--panel2);color:var(--muted)}
      .radar-art{
        position:relative;height:158px;display:flex;align-items:center;justify-content:center;
        padding:10px 14px;overflow:hidden;border-bottom:1.5px solid var(--card-border);
        background:
          radial-gradient(circle at 1px 1px,color-mix(in srgb,var(--rad-u,var(--gold)) 26%,transparent) 1.1px,transparent 1.5px) 0 0/12px 12px,
          linear-gradient(145deg,color-mix(in srgb,var(--rad-u,var(--gold)) 14%,var(--panel2)) 0%,var(--panel) 100%);
      }
      .radar-art.has-banner{padding:0;background:#0D2240}
      .radar-art.has-banner::after{
        content:"";position:absolute;inset:0;pointer-events:none;
        background:linear-gradient(180deg,transparent 56%,rgba(13,34,64,.36) 100%);
      }
      .radar-art-fan{display:flex;align-items:center;justify-content:center;width:100%;height:100%}
      .radar-art-fan img{
        width:92px;height:118px;object-fit:contain;border-radius:8px;margin:0 -16px;flex-shrink:0;
        filter:drop-shadow(3px 4px 0 rgba(13,34,64,.24));transform:rotate(var(--r,0deg));
      }
      .radar-art-fan.is-single img{width:100px;height:128px;margin:0}
      .radar-art-fan img.is-official{
        background:#FFFDF8;border:2px solid var(--card-border);padding:4px;
        filter:none;box-shadow:3px 4px 0 rgba(13,34,64,.24);
        width:90px;height:112px;margin:0 -12px;
      }
      .radar-art-fan.is-double img.is-official{width:104px;height:122px;margin:0 -10px}
      .radar-art-fan.is-single img.is-official{width:132px;height:136px;margin:0}
      .radar-art.has-banner img.radar-banner-img{
        position:absolute;inset:0;width:100%;height:100%;margin:0;border-radius:0;border:0;padding:0;
        object-fit:cover;object-position:center 40%;filter:none;box-shadow:none;transform:none;
        transition:transform .28s ease;
      }
      .radar-tile:hover .radar-art.has-banner img.radar-banner-img{transform:scale(1.03)}
      .radar-art .radar-ring{z-index:2}
      .radar-ring{
        position:absolute;right:10px;bottom:10px;width:56px;height:56px;border-radius:50%;
        background:var(--panel);border:1.5px solid var(--card-border);box-shadow:2px 2px 0 var(--card-border);
        display:grid;place-items:center;
      }
      .radar-ring.hot{animation:radarPulse 1.8s ease-out infinite}
      .radar-ring svg{width:56px;height:56px;transform:rotate(-90deg)}
      .radar-ring-txt{
        position:absolute;inset:0;display:grid;place-items:center;padding:4px;text-align:center;
        font-size:10px;font-weight:900;color:var(--text);font-variant-numeric:tabular-nums;line-height:1.05;
      }
      .radar-tile-body{padding:13px;display:flex;flex-direction:column;gap:8px;flex:1;min-width:0}
      .radar-tile-title{font-family:var(--serif);font-size:15.5px;font-weight:800;line-height:1.22;color:var(--text)}
      .radar-date-line{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:750;color:var(--text)}
      .radar-date-line svg{width:14px;height:14px;color:var(--rad-u,var(--accent));flex-shrink:0;fill:none;stroke:currentColor;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}
      #watchRoot button.patina-btn,#watchRoot button.patina-btn:hover{background:var(--patina);color:var(--ink);border-color:var(--card-border)}
      #watchRoot button.primary:hover{background:var(--accent);color:var(--ink);filter:brightness(1.06)}
      .radar-prods{display:flex;flex-wrap:wrap;gap:5px}
      .radar-prod-btn{
        min-height:32px;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:750;
        background:var(--panel2);color:var(--text);border:1px solid var(--card-border);
        text-align:left;line-height:1.2;transition:border-color .14s ease,background .14s ease;
      }
      .radar-prod-btn:hover{border-color:var(--rad-u,var(--accent));background:color-mix(in srgb,var(--rad-u,var(--accent)) 14%,var(--panel2))}
      .radar-prod-chip{
        display:inline-flex;align-items:center;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:700;
        background:var(--panel2);color:var(--muted);border:1px solid var(--line);
      }
      .radar-actions{display:flex;align-items:center;gap:6px;flex-wrap:nowrap;margin-top:auto;padding-top:6px}
      .radar-actions .radar-bell-btn{padding:0 11px;min-height:40px;white-space:nowrap;border-radius:10px}
      .radar-step-box{padding:12px 14px;border-radius:12px;background:var(--panel2);border:1.5px solid var(--line);display:flex;flex-direction:column;gap:8px}
      .radar-step-title{font-size:12.5px;font-weight:850;color:var(--text);display:flex;align-items:center;justify-content:space-between;gap:8px}
      .radar-empty-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
      .radar-empty-card{
        background:var(--panel2);border:1.5px dashed var(--card-border);border-radius:12px;
        padding:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;
      }
      .radar-portal-empty{opacity:.68}
      @media (prefers-reduced-motion:reduce){
        [class*="radar-"]{animation:none !important;transition:none !important}
      }
      .radar-modal-backdrop{
        position:fixed;inset:0;z-index:1200;background:rgba(13,34,64,.62);
        display:flex;align-items:center;justify-content:center;padding:16px;
        backdrop-filter:blur(3px);
      }
      .radar-modal{
        width:min(680px,100%);max-height:90vh;overflow:auto;padding:20px 22px;border-radius:16px;
        background:var(--panel);color:var(--text);border:2.5px solid var(--card-border);
        box-shadow:8px 8px 0 var(--card-border);display:flex;flex-direction:column;gap:14px;
      }
      .radar-shop-chips,.radar-cap-pills,.radar-prod-picks,.watch-store-chips{display:flex;flex-wrap:wrap;gap:6px}
      .radar-cap-pills button.active,.radar-prod-picks button.active{
        background:var(--accent);color:var(--ink);border-color:var(--card-border);font-weight:800;
      }
      .radar-store-toggle{
        min-height:36px;padding:5px 11px;border-radius:999px;font-size:12px;font-weight:750;
        background:var(--panel);color:var(--muted);border:1.5px solid var(--card-border);
      }
      .radar-store-toggle.active{
        background:color-mix(in srgb,var(--patina) 18%,var(--panel));color:var(--text);
        border-color:var(--patina);font-weight:800;
      }
      .radar-opt-url{border:1px dashed var(--line);border-radius:10px;padding:8px 11px;background:var(--panel)}
      .radar-opt-url>summary{cursor:pointer;font-size:12px;font-weight:750;color:var(--muted)}
      .watch-store-chip{
        display:inline-flex;align-items:center;gap:5px;min-height:34px;padding:4px 10px;border-radius:999px;
        font-size:11.5px;font-weight:750;background:var(--panel2);color:var(--text);border:1px solid var(--card-border);
      }
      .watch-store-chip:hover{border-color:var(--accent)}
      .watch-store-dot{width:8px;height:8px;border-radius:50%;flex-shrink:0;background:var(--muted)}
      .watch-store-dot.ok{background:var(--patina)}
      .watch-store-dot.warn{background:#F06E1C}
      .watch-store-dot.bad{background:var(--red)}
      .radar-watched-chip{
        display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;
        font-size:11px;font-weight:800;background:var(--green-soft);color:var(--green);
        border:1.5px solid var(--green);
      }
      .watch-restock-summary{
        display:none;cursor:pointer;list-style:none;
        padding:7px 11px;border-radius:11px;border:1.5px solid var(--card-border);
        background:var(--panel);color:var(--text);font-size:12px;font-weight:800;
      }
      @media(max-width:760px){
        .watch-shell{gap:6px}
        .watch-list,.watch-tips-grid,.radar-grid{grid-template-columns:1fr}
        .watch-hero{padding:0!important;margin:0 0 2px!important;background:transparent!important;border:0!important;box-shadow:none!important}
        .watch-hero>div:first-child{display:none!important}
        #watchSubTabs{width:100%;display:flex;flex-wrap:nowrap!important;overflow-x:auto!important;gap:4px;scrollbar-width:none}
        #watchSubTabs button{flex-shrink:0;white-space:nowrap;min-height:34px!important;padding:4px 10px!important;font-size:11.5px!important}
        .radar-shell{gap:6px}
        .radar-shell .universe-portal-rail{padding:2px 0!important;gap:6px!important}
        .radar-shell .universe-portal-card{min-width:auto!important;padding:4px 9px!important;min-height:34px!important}
        .radar-toolbar{padding:4px 6px!important;gap:6px!important;flex-wrap:nowrap!important;overflow-x:auto!important;scrollbar-width:none}
        .radar-toolbar>div{flex-wrap:nowrap!important}
        .radar-toolbar .segmented button{min-height:32px!important;padding:3px 8px!important;font-size:11px!important;white-space:nowrap}
        #radarViewSeg,#wRadarOpenAddEventBtn,#wRadarExportIcsBtn,.radar-ribbon{display:none!important}
        .watch-restock-summary{display:flex!important;align-items:center;justify-content:space-between}
        .radar-spotlight{grid-template-columns:1fr;padding:11px}
        .radar-spotlight-art{order:-1;min-height:132px}
        .radar-spotlight-title{font-size:19px}
        .radar-fan-card{width:96px;height:124px;margin:0 -14px}
        .radar-fan.is-single .radar-fan-card{width:118px;height:152px}
        .radar-fan-card.is-official{width:96px;height:120px;margin:0 -10px}
        .radar-fan.is-double .radar-fan-card.is-official{width:112px;height:136px;margin:0 -8px}
        .radar-fan.is-single .radar-fan-card.is-official{width:142px;height:152px}
        .radar-flip-box{width:52px;height:60px;font-size:22px}
        .radar-strip{grid-auto-columns:78vw}
      }
      .watch-live-notif-banner {
        position: fixed;
        top: max(14px, env(safe-area-inset-top));
        right: 16px;
        left: auto;
        width: min(430px, calc(100vw - 32px));
        z-index: 10090;
        background: var(--panel);
        color: var(--text);
        border: 2px solid var(--patina);
        border-radius: 16px;
        padding: 13px 15px;
        box-shadow: 0 18px 44px rgba(0,0,0,.38);
        display: flex;
        flex-direction: column;
        gap: 9px;
      }
      .watch-stock-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(265px, 1fr));
        gap: 12px;
      }
      .watch-stock-card {
        border: 1.5px solid var(--card-border);
        border-radius: 14px;
        padding: 13px 14px;
        background: var(--panel);
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .watch-stock-card.is-adhered {
        border-color: var(--patina);
        background: color-mix(in srgb, var(--patina) 8%, var(--panel));
      }
      .watch-search-target-box {
        border: 1.5px solid color-mix(in srgb, var(--accent) 55%, var(--card-border));
        border-radius: 14px;
        padding: 14px 16px;
        background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 8%, var(--panel)) 0%, var(--panel) 100%);
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .watch-subnav-row {
        display: flex;
        align-items: center;
        gap: 6px;
        width: 100%;
      }
      .watch-subnav-row #watchSubTabs {
        flex: 1;
        min-width: 0;
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 3px;
        overflow: visible !important;
      }
      .watch-subnav-row #watchSubTabs button {
        min-height: 40px !important;
        padding: 6px 4px !important;
        font-size: 12px !important;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .watch-notif-gear-btn {
        min-width: 44px;
        min-height: 44px;
        padding: 0 10px;
        border-radius: 11px;
        border: 1.5px solid var(--card-border);
        background: var(--panel);
        color: var(--text);
        flex-shrink: 0;
      }
      .watch-notif-gear-btn.active {
        background: var(--accent);
        color: #fff;
        border-color: var(--accent);
      }
      .watch-btn-outline {
        min-height: 44px;
        padding: 8px 16px;
        border-radius: 12px;
        border: 1.5px solid var(--card-border) !important;
        background: var(--panel2) !important;
        color: var(--text) !important;
        font-weight: 750;
      }
      .watch-adv-push {
        border: 1px solid var(--line);
        border-radius: 12px;
        padding: 10px 12px;
        background: var(--panel2);
      }
      .watch-adv-push > summary {
        cursor: pointer;
        font-size: 13px;
        font-weight: 750;
        color: var(--text);
        min-height: 36px;
        display: flex;
        align-items: center;
      }
      #wSiteCatChips {
        -webkit-mask-image: linear-gradient(90deg, #000 0%, #000 88%, transparent 100%);
        mask-image: linear-gradient(90deg, #000 0%, #000 88%, transparent 100%);
        padding-right: 28px;
      }
    `;
    document.head.appendChild(st);
  }

  function playAlertTone() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const nowT = ctx.currentTime;
      [660, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, nowT + i * 0.14);
        gain.gain.setValueAtTime(0.08, nowT + i * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.001, nowT + i * 0.14 + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(nowT + i * 0.14);
        osc.stop(nowT + i * 0.14 + 0.19);
      });
    } catch (e) {}
  }

  let __capNotifBound = false;
  function ensureCapacitorNotificationClickBound() {
    if (__capNotifBound) return;
    try {
      const ln = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
      if (ln && typeof ln.addListener === 'function') {
        __capNotifBound = true;
        ln.addListener('localNotificationActionPerformed', ev => {
          const saleUrl = ev?.notification?.extra?.url || '';
          if (saleUrl && String(saleUrl).startsWith('https://')) {
            openWatchLink(saleUrl);
          } else if (typeof window.navigate === 'function') {
            window.navigate('watch');
          }
        });
      }
    } catch (e) {}
  }

  function showClickableSaleBanner(alertObj) {
    if (!alertObj) return;
    let banner = document.getElementById('tcgLiveSaleNotifBanner');
    if (banner) banner.remove();
    banner = document.createElement('div');
    banner.id = 'tcgLiveSaleNotifBanner';
    banner.className = 'watch-live-notif-banner';
    banner.setAttribute('role', 'alert');
    const saleUrl = String(alertObj.url || '').startsWith('https://') ? String(alertObj.url) : '';
    banner.innerHTML = `
      <div class="spread" style="gap:8px;align-items:flex-start">
        <div style="min-width:0;flex:1">
          <span class="pill green" style="font-size:10px;margin-bottom:4px">ALERTE VENTE / RESTOCK EN DIRECT</span>
          <div style="font-weight:850;font-size:13.5px;color:var(--text)">${esc(alertObj.title || 'Alerte disponibilité')}</div>
          <div class="small muted" style="margin-top:2px">${esc(alertObj.message || '')}</div>
        </div>
        <button type="button" id="tcgSaleNotifCloseBtn" class="ghost small" style="min-height:32px;min-width:32px;padding:2px 6px">✕</button>
      </div>
      <div class="flex wrap" style="gap:8px">
        ${saleUrl
          ? `<button type="button" id="tcgSaleNotifOpenBtn" class="patina-btn small" style="flex:1;min-height:40px;font-weight:850">Accéder directement à la vente ↗</button>`
          : `<button type="button" id="tcgSaleNotifViewBtn" class="primary small" style="flex:1;min-height:40px">Voir mes alertes →</button>`}
      </div>
    `;
    document.body.appendChild(banner);
    const closeB = document.getElementById('tcgSaleNotifCloseBtn');
    if (closeB) closeB.onclick = () => banner.remove();
    const openB = document.getElementById('tcgSaleNotifOpenBtn');
    if (openB && saleUrl) {
      openB.onclick = () => {
        banner.remove();
        openWatchLink(saleUrl);
      };
    }
    const viewB = document.getElementById('tcgSaleNotifViewBtn');
    if (viewB) {
      viewB.onclick = () => {
        banner.remove();
        if (typeof window.navigate === 'function') window.navigate('watch');
        state.subTab = 'targets';
        render();
      };
    }
    setTimeout(() => { if (banner && banner.parentNode) banner.remove(); }, 12000);
  }

  let _silentPollTimer = null;
  let _silentPollSec = 0;
  let _silentPollBusy = false;
  function ensureSilentAvailabilityPoll(intervalSec, enabled) {
    const cleanSec = Math.max(120, Number(intervalSec || 300));
    if (!enabled) {
      if (_silentPollTimer) { clearInterval(_silentPollTimer); _silentPollTimer = null; _silentPollSec = 0; }
      return;
    }
    if (_silentPollTimer && _silentPollSec === cleanSec) return;
    if (_silentPollTimer) clearInterval(_silentPollTimer);
    _silentPollSec = cleanSec;
    _silentPollTimer = setInterval(async () => {
      if (_silentPollBusy) return;
      _silentPollBusy = true;
      try {
        const ov = state.overview || await callApi('get_watch_overview');
        const activeTargets = (ov?.targets || []).filter(t => t.active);
        if (!activeTargets.length) return;
        for (const t of activeTargets) {
          const res = await callApi('check_watch_target_now', t.id);
          if (res && res.overview) state.overview = res.overview;
          // Déclenche une notification UNIQUEMENT si la vérification vient de détecter une vraie ouverture de dispo !
          if (res && res.alerted) {
            const latestAlert = (res.overview?.alerts || [])[0] || {
              title: `Disponible : ${t.name}`,
              message: res.parsed?.message || 'Produit disponible sous votre plafond.',
              url: t.url || ''
            };
            fireLocalDeviceNotification(latestAlert, res.overview?.config || ov?.config || {});
          }
        }
      } catch (e) {} finally { _silentPollBusy = false; }
    }, cleanSec * 1000);
  }

  function localNotifPlugin() {
    return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
  }

  function isAndroidNativeApp() {
    return Boolean(
      (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ||
      window.TCGAndroidBridge ||
      window.__TCG_MOBILE_SHIM__
    );
  }

  async function ensureLocalNotifPermission() {
    const ln = localNotifPlugin();
    if (!ln || typeof ln.checkPermissions !== 'function') return 'unavailable';
    try {
      let perm = await ln.checkPermissions();
      let status = perm && (perm.display || perm.receive);
      if (status !== 'granted' && typeof ln.requestPermissions === 'function') {
        perm = await ln.requestPermissions();
        status = perm && (perm.display || perm.receive);
      }
      state.notifPermission = status === 'granted' ? 'granted' : (status || 'prompt');
      updateNotifPermUi();
      return state.notifPermission;
    } catch (e) {
      state.notifPermission = 'error';
      return 'error';
    }
  }

  async function refreshNotifPermState() {
    const ln = localNotifPlugin();
    if (!ln || typeof ln.checkPermissions !== 'function') {
      state.notifPermission = 'unavailable';
      updateNotifPermUi();
      return;
    }
    try {
      const perm = await ln.checkPermissions();
      const status = perm && (perm.display || perm.receive);
      state.notifPermission = status === 'granted' ? 'granted' : (status === 'denied' ? 'denied' : 'prompt');
      updateNotifPermUi();
    } catch (e) {}
  }

  function updateNotifPermUi() {
    const pill = el('wNotifPermPill');
    const hint = el('wNotifPermHint');
    if (!pill && !hint) return;
    const st = state.notifPermission;
    if (pill) {
      pill.textContent = st === 'granted' ? 'Activées' : (st === 'denied' ? 'Refusées' : (st === 'unavailable' ? 'Navigateur' : 'À activer'));
      pill.className = 'pill ' + (st === 'granted' ? 'green' : (st === 'denied' ? 'red' : (st === 'unavailable' ? '' : 'amber')));
    }
    if (hint) {
      hint.textContent = st === 'granted'
        ? 'Notifications autorisées — rappels de sorties programmés même écran éteint ; veilles restock actives pendant que l’app est ouverte.'
        : (st === 'denied'
          ? 'Permission refusée : autorisez les notifications dans les réglages Android de l’app.'
          : (st === 'unavailable'
            ? 'Sur ordinateur, les notifications du navigateur (case « Notifications locales » ci-dessous) suffisent.'
            : 'Appuyez sur « Activer » pour recevoir les alertes prix et restock sur ce téléphone.'));
    }
  }

  function fireLocalDeviceNotification(alertObj, cfg) {
    if (!alertObj) return;
    ensureCapacitorNotificationClickBound();
    if (cfg && cfg.sound_alert) playAlertTone();
    showClickableSaleBanner(alertObj);
    try {
      const ln = localNotifPlugin();
      if (ln && typeof ln.schedule === 'function') {
        ensureLocalNotifPermission().then(st => {
          if (st !== 'granted') return;
          ln.schedule({
            notifications: [{
              id: Math.floor(Date.now() % 1000000),
              title: alertObj.title,
              body: (alertObj.message || '') + (alertObj.url ? ' (Toucher pour accéder à la vente)' : ''),
              extra: { url: alertObj.url || '' }
            }]
          }).catch(() => {});
        });
        return;
      }
    } catch (e) {}
    try {
      if (cfg && cfg.browser_notify && 'Notification' in window && Notification.permission === 'granted') {
        const n = new Notification(alertObj.title, {
          body: (alertObj.message || '') + (alertObj.url ? '\nCliquez pour accéder à la vente →' : '')
        });
        if (alertObj.url) {
          n.onclick = () => {
            try { window.focus(); } catch (e) {}
            openWatchLink(alertObj.url);
          };
        }
      }
    } catch (e) {}
  }

  // ═══ Rappels de sorties réellement programmés (LocalNotifications.schedule) ═══
  // IDs déterministes dérivés de l'événement — annulation fiable sans état persistant.
  function watchEventNotifIds(ev) {
    const base = 70000000 + (Number(ev.id) % 100000) * 10;
    const offsets = String(ev.remind_offsets || '1440,60,15').split(',')
      .map(s => parseInt(s, 10)).filter(n => Number.isFinite(n) && n > 0);
    return offsets.slice(0, 8).map((off, i) => ({ id: base + i, offsetMin: off }));
  }

  async function scheduleWatchEventReminders(ev) {
    const ln = localNotifPlugin();
    if (!ln || typeof ln.schedule !== 'function' || !ev || !ev.event_at) return false;
    try {
      const perm = await ensureLocalNotifPermission();
      if (perm !== 'granted') return false;
      const evMs = new Date(ev.event_at).getTime();
      if (!Number.isFinite(evMs) || evMs <= Date.now()) return false;
      const nowMs = Date.now();
      const typeLbl = { release: 'Sortie', presale: 'Prévente', raffle: 'Tirage au sort', queue: 'File virtuelle' }[ev.event_type] || 'Événement';
      const notifs = [];
      watchEventNotifIds(ev).forEach(({ id, offsetMin }) => {
        const atMs = evMs - offsetMin * 60000;
        if (atMs <= nowMs + 15000) return; // trop tard pour celui-ci — ignoré honnêtement
        const whenLbl = offsetMin >= 1440
          ? 'J-' + Math.round(offsetMin / 1440)
          : (offsetMin >= 60 ? 'H-' + Math.round(offsetMin / 60) : 'T-' + offsetMin + ' min');
        notifs.push({
          id,
          title: `${typeLbl} ${whenLbl} : ${String(ev.title || '').slice(0, 90)}`,
          body: (ev.site_name ? ev.site_name + ' — ' : '') + 'Ouverture ' + whenLbl + ' : préparez la file / le panier.' + (ev.url ? ' Touchez pour ouvrir la page.' : ''),
          schedule: { at: new Date(atMs), allowWhileIdle: true },
          extra: { url: ev.url || '' }
        });
      });
      if (!notifs.length) return false;
      await ln.cancel({ notifications: watchEventNotifIds(ev).map(x => ({ id: x.id })) }).catch(() => {});
      await ln.schedule({ notifications: notifs });
      return true;
    } catch (e) { return false; }
  }

  async function cancelWatchEventReminders(ev) {
    const ln = localNotifPlugin();
    if (!ln || typeof ln.cancel !== 'function' || !ev) return;
    try {
      const items = watchEventNotifIds(ev).map(x => ({ id: x.id }));
      if (items.length) await ln.cancel({ notifications: items });
    } catch (e) {}
  }

  function findWatchEventInOverview(ovNew, criteria) {
    const evs = (ovNew && ovNew.events) || [];
    if (criteria.release_key) {
      const hits = evs.filter(x => x.release_key === criteria.release_key);
      if (hits.length) return hits[hits.length - 1];
    }
    return evs.find(x => x.title === criteria.title && x.event_at === criteria.event_at) || null;
  }

  async function openWatchLink(url) {
    if (!url || !String(url).startsWith('https://')) {
      showToast('Lien HTTPS invalide.');
      return;
    }
    if (window.__USE_HTTP_BRIDGE__ || !window.pywebview || !window.pywebview.api) {
      window.open(String(url), '_blank', 'noopener,noreferrer');
      return;
    }
    try {
      const res = await callApi('open_watch_url', url);
      if (res && res.__error__) { showToast(res.__error__); return; }
      if (res && res.open_in_browser && typeof res.url === 'string') {
        window.open(res.url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      window.open(String(url), '_blank', 'noopener,noreferrer');
    }
  }

  function formatCountdown(isoStr) {
    if (!isoStr) return 'Date non définie';
    const dt = new Date(isoStr);
    if (isNaN(dt.getTime())) return String(isoStr);
    const diffMs = dt.getTime() - Date.now();
    if (diffMs <= -300000) return 'Passé';
    if (diffMs <= 60000) return 'OUVERTURE IMMINENTE !';
    const mins = Math.floor(diffMs / 60000);
    const d = Math.floor(mins / 1440);
    const h = Math.floor((mins % 1440) / 60);
    const m = mins % 60;
    if (d > 0) return `Dans ${d}j ${h}h`;
    if (h > 0) return `Dans ${h}h ${m}min`;
    return `Dans ${m} min — Connectez-vous !`;
  }

  function checklistKey() {
    const pid = (window.data && window.data.active_profile_id) || 'default';
    return CHECKLIST_STORAGE_PREFIX + pid;
  }

  function loadChecklist() {
    try {
      const raw = localStorage.getItem(checklistKey());
      return raw ? JSON.parse(raw) : {};
    } catch (e) { return {}; }
  }

  function saveChecklist(map) {
    try { localStorage.setItem(checklistKey(), JSON.stringify(map)); } catch (e) {}
  }

  function statusBadgeHtml(t) {
    const map = {
      precommande_ok_prix_valide: ['ok', 'Précommande ouverte · prix juste'],
      stock_ok_prix_valide: ['ok', 'En stock · prix juste'],
      precommande_hors_plafond: ['warn', 'Préco au-dessus du budget'],
      hors_plafond_20pct: ['warn', 'Tarif au-dessus du budget'],
      bientot_disponible: ['idle', 'À paraître · en veille'],
      protection_detectee: ['warn', 'Pause · file ou anti-bot'],
      rupture: ['idle', 'Épuisé pour l’instant'],
      erreur_reseau: ['bad', 'Site injoignable'],
      en_attente: ['idle', 'Prêt · 1er contrôle à venir'],
      indetermine: ['idle', 'À vérifier'],
    };
    const [cls, label] = map[t.status] || ['idle', t.status || 'Prêt'];
    return `<span class="watch-status-pill ${cls}">${esc(label)}</span>`;
  }

  function fmtEur(v) {
    if (v == null || v === '') return '—';
    return Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  }

  function updateDomCountdowns() {
    document.querySelectorAll('[data-watch-countdown]').forEach(node => {
      node.textContent = formatCountdown(node.dataset.watchCountdown);
    });
  }

  function matchSiteLocal(url) {
    const sites = (state.overview && state.overview.curated_sites) || [];
    try {
      const u = new URL(String(url || '').trim());
      if (u.protocol !== 'https:') return { error: 'Utilisez une adresse commençant par https://' };
      const host = u.hostname.toLowerCase();
      const clean = host.startsWith('www.') ? host.slice(4) : host;
      const found = sites.find(s => {
        const list = [s.domain].concat(s.extra_domains || []);
        return list.some(d => {
          const dc = String(d).toLowerCase().replace(/^www\./, '');
          return clean === dc || clean.endsWith('.' + dc);
        });
      });
      return { site: found || null, host };
    } catch (e) {
      return { error: 'URL invalide (ex : https://www.fnac.com/...)' };
    }
  }

  function getUniverseCatalog() {
    return (typeof TCG_UNIVERSE_CATALOG !== 'undefined' && Array.isArray(TCG_UNIVERSE_CATALOG) && TCG_UNIVERSE_CATALOG.length)
      ? TCG_UNIVERSE_CATALOG
      : FALLBACK_UNIVERSES;
  }

  function getUniverseMeta(tcg) {
    if (typeof universeMetaFor === 'function') return universeMetaFor(tcg);
    const raw = String(tcg || 'TCG').trim();
    if (FALLBACK_U_BY_KEY[raw]) return FALLBACK_U_BY_KEY[raw];
    const n = raw.toLowerCase();
    if (n.includes('pok')) return FALLBACK_U_BY_KEY.Pokemon;
    if (n.includes('mlp') || n.includes('pony')) return FALLBACK_U_BY_KEY.MLP;
    if (n.includes('yu-gi') || n.includes('ygo')) return FALLBACK_U_BY_KEY['Yu-Gi-Oh!'];
    if (n === 'mtg' || n.includes('magic')) return FALLBACK_U_BY_KEY.MTG;
    if (n.includes('one piece')) return FALLBACK_U_BY_KEY['One Piece'];
    if (n.includes('lorcana')) return FALLBACK_U_BY_KEY.Lorcana;
    if (n.includes('star wars') || n === 'swu') return FALLBACK_U_BY_KEY['Star Wars'];
    if (n.includes('altered')) return FALLBACK_U_BY_KEY.Altered;
    if (n.includes('dragon ball') || n.includes('dbs')) return FALLBACK_U_BY_KEY['Dragon Ball'];
    if (n.includes('flesh') || n === 'fab') return FALLBACK_U_BY_KEY['Flesh and Blood'];
    if (n.includes('digimon')) return FALLBACK_U_BY_KEY.Digimon;
    if (n.includes('riftbound') || n.includes('league')) return FALLBACK_U_BY_KEY.Riftbound;
    return { key: raw, slug: 'pokemon', label: raw, short: raw, sub: 'Archive TCG', emblem: 'i-layers' };
  }

  function parseLocalYmdAt(dateStr, hour, min) {
    const s = String(dateStr || '').trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hour || 0, min || 0, 0, 0);
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }

  function radarTargetDate(entry) {
    const d = parseLocalYmdAt(entry?.release_date, 9, 0);
    return d || new Date();
  }

  function radarYearMonth(entry) {
    const d = radarTargetDate(entry);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  function daysLeft(entry) {
    const d = parseLocalYmdAt(entry?.release_date, 0, 0);
    if (!d) return 0;
    const targetMid = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
    const now = new Date();
    const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    return Math.round((targetMid.getTime() - todayMid.getTime()) / 86400000);
  }

  function fmtRadarDate(entry) {
    const d = radarTargetDate(entry);
    if (entry?.date_precision === 'month') {
      const txt = d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
      return txt.charAt(0).toUpperCase() + txt.slice(1);
    }
    return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function fmtMonthHeading(ym) {
    const [y, m] = String(ym || '').split('-').map(Number);
    if (!y || !m) return ym;
    const d = new Date(y, m - 1, 1);
    const txt = d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    return txt.charAt(0).toUpperCase() + txt.slice(1);
  }

  function fmtMonthShort(ym) {
    const [y, m] = String(ym || '').split('-').map(Number);
    if (!y || !m) return ym;
    const d = new Date(y, m - 1, 1);
    const txt = d.toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' });
    return txt.charAt(0).toUpperCase() + txt.slice(1);
  }

  function curatedRadarEntries(ov) {
    const now = new Date();
    const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 21, 0, 0, 0, 0);
    return (ov?.release_radar || []).filter(e => {
      const d = parseLocalYmdAt(e.release_date, 0, 0);
      return d && d.getTime() >= cutoff.getTime();
    });
  }

  function radarEntries(ov) {
    const curated = curatedRadarEntries(ov).slice();
    const nowMs = Date.now();
    const custom = (ov?.events || [])
      .filter(ev => (ev.event_type === 'release' || ev.event_type === 'presale') && !ev.release_key && ev.event_at)
      .filter(ev => {
        const dt = new Date(ev.event_at);
        return !isNaN(dt.getTime()) && dt.getTime() > nowMs;
      })
      .map(ev => ({
        key: 'ev-' + ev.id,
        tcg: ev.tcg || 'Pokemon',
        title: ev.title,
        subtitle: ev.notes || (ev.event_type === 'presale' ? 'Prévente enregistrée' : 'Date ajoutée à votre agenda'),
        release_date: ev.event_at,
        date_precision: 'day',
        presale_date: '',
        date_status: 'perso',
        kind: ev.event_type === 'presale' ? 'coffret' : 'extension',
        products: [],
        source_url: ev.url || '',
        source_name: ev.site_name || '',
        _eventId: ev.id,
      }));
    return curated.concat(custom).sort((a, b) => radarTargetDate(a).getTime() - radarTargetDate(b).getTime());
  }

  function followedMap(ov) {
    const map = {};
    (ov?.events || []).forEach(ev => {
      if (ev.release_key) map[ev.release_key] = ev;
    });
    return map;
  }

  function radarSealedPlaceholderUrl(label, u) {
    const svgStr = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 230"><rect x="4" y="4" width="172" height="222" rx="14" fill="#FFF6D8" stroke="#0D2240" stroke-width="3"/><rect x="16" y="16" width="148" height="24" rx="6" fill="#0D2240"/><text x="90" y="32" text-anchor="middle" font-family="system-ui,sans-serif" font-size="10" font-weight="800" fill="#FFF8E7">${esc(u.short || u.label || 'TCG')}</text><text x="90" y="130" text-anchor="middle" font-family="Georgia,serif" font-size="13" font-weight="700" fill="#0D2240">${esc(String(label || '').slice(0, 22))}</text></svg>`;
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svgStr);
  }

  function radarIsHttpsUrl(url) {
    return /^https:\/\//i.test(String(url || '').trim());
  }

  function radarFallbackSvgUrl(labelTxt, entry, kindHint, u) {
    const sealedApi = (window.TCGSealed && typeof window.TCGSealed.svg === 'function') ? window.TCGSealed : null;
    return sealedApi
      ? sealedApi.svg({ full_name: labelTxt, tcg: entry.tcg, set_name: entry.title, card_num: kindHint })
      : radarSealedPlaceholderUrl(labelTxt, u);
  }

  function radarIsBanner(entry) {
    if (!entry) return false;
    const prodImgs = (entry.products || []).filter(p => p && radarIsHttpsUrl(p.image_url));
    return !prodImgs.length && entry.image_fit === 'banner' && radarIsHttpsUrl(entry.image_url);
  }

  function radarArtItems(entry) {
    const u = getUniverseMeta(entry.tcg);
    const kindHint = entry.kind === 'deck' ? 'deck' : (entry.kind === 'coffret' ? 'coffret' : (entry.kind === 'special' ? 'booster' : 'display'));
    const prods = Array.isArray(entry.products) ? entry.products : [];

    if (!window.__TCG_STORE_ZERO_HOTLINK__) {
      // 1. Official per-product packshots (deduplicated, up to 3).
      const officialProds = [];
      const seenUrls = new Set();
      prods.forEach(p => {
        if (!p || !radarIsHttpsUrl(p.image_url)) return;
        const cleanUrl = String(p.image_url).trim();
        if (seenUrls.has(cleanUrl)) return;
        seenUrls.add(cleanUrl);
        const labelTxt = String(p.label || entry.title || '').trim();
        officialProds.push({
          src: cleanUrl,
          fallback: radarFallbackSvgUrl(labelTxt, entry, kindHint, u),
          label: labelTxt,
          isOfficial: true,
          isBanner: false,
        });
      });
      if (officialProds.length) return officialProds.slice(0, 3);

      // 2. Single official banner or packshot at release level.
      if (radarIsHttpsUrl(entry.image_url)) {
        const labelTxt = String(entry.title || '').trim();
        const firstProdLabel = prods.length && prods[0] && prods[0].label ? String(prods[0].label).trim() : labelTxt;
        return [{
          src: String(entry.image_url).trim(),
          fallback: radarFallbackSvgUrl(firstProdLabel, entry, kindHint, u),
          label: labelTxt,
          isOfficial: true,
          isBanner: entry.image_fit === 'banner',
        }];
      }
    }

    // 2b. Visual fallback from official universe/set flagship art when online so Radar tiles always have visuals!
    if (!window.__TCG_STORE_ZERO_HOTLINK__ && typeof resolveWatchVisualUrl === 'function') {
      const autoVis = resolveWatchVisualUrl(entry.tcg, entry.title, '');
      if (autoVis && !autoVis.startsWith('data:image/svg+xml')) {
        return [{
          src: autoVis,
          fallback: radarFallbackSvgUrl(entry.title || 'Sortie', entry, kindHint, u),
          label: String(entry.title || ''),
          isOfficial: true,
          isBanner: false,
        }];
      }
    }

    // 3. Fallback schematic TCGSealed vectors for unrevealed announcements or custom events.
    const fbProds = prods.length
      ? prods.slice(0, 3)
      : [{
        label: entry.kind === 'deck'
          ? 'Deck ' + entry.title
          : (entry.kind === 'coffret' ? 'Coffret ' + entry.title : (entry.kind === 'special' ? 'Booster ' + entry.title : 'Display ' + entry.title)),
        bench: '',
      }];
    return fbProds.map(p => {
      const labelTxt = String(p.label || entry.title || '').trim();
      return {
        src: radarFallbackSvgUrl(labelTxt, entry, kindHint, u),
        fallback: '',
        label: labelTxt,
        isOfficial: false,
        isBanner: false,
      };
    });
  }

  function radarFanHtml(entry, clsName) {
    const imgs = radarArtItems(entry);
    const isHero = clsName === 'radar-fan';
    const isBanner = imgs.length === 1 && imgs[0].isBanner;
    const baseImgCls = isHero ? 'radar-fan-card' : '';

    if (isBanner) {
      const item = imgs[0];
      const imgCls = isHero ? 'radar-banner-img' : 'radar-banner-img';
      const svgCls = isHero ? 'radar-fan-card' : '';
      const imgTag = `<img class="${imgCls}" src="${esc(item.src)}" alt="${esc(item.label)}" referrerpolicy="no-referrer" decoding="async" data-radar-img="1" data-fallback-src="${esc(item.fallback)}" data-svg-cls="${esc(svgCls)}">`;
      if (isHero) {
        return `<div class="${clsName} is-single"><div class="radar-hero-poster">${imgTag}</div></div>`;
      }
      return imgTag;
    }

    const rots = imgs.length >= 3 ? [-9, 0, 9] : (imgs.length === 2 ? [-6, 6] : [0]);
    const countCls = imgs.length === 1 ? ' is-single' : (imgs.length === 2 ? ' is-double' : '');
    const inner = imgs.map((item, idx) => {
      const delay = (idx * 0.45).toFixed(2);
      const clsList = [baseImgCls, item.isOfficial ? 'is-official' : 'is-svg'].filter(Boolean).join(' ');
      const remoteAttrs = item.isOfficial
        ? ` referrerpolicy="no-referrer" decoding="async" data-radar-img="1" data-fallback-src="${esc(item.fallback)}" data-svg-cls="${esc(baseImgCls)}"`
        : '';
      return `<img class="${clsList}" src="${esc(item.src)}" alt="${esc(item.label)}" style="--r:${rots[idx]}deg;--d:${delay}s"${remoteAttrs}>`;
    }).join('');
    return `<div class="${clsName}${countCls}">${inner}</div>`;
  }

  function radarStampMeta(entry, dLeft) {
    if (entry.date_status === 'perso') return { cls: 'perso', label: 'Perso' };
    if (dLeft < 0) return { cls: 'released', label: 'Sorti' };
    if (entry.date_status === 'confirmée') return { cls: 'confirmed', label: 'Confirmée' };
    if (entry.date_status === 'estimée') return { cls: 'estimated', label: 'Estimée' };
    return { cls: 'announced', label: 'Annoncée' };
  }

  function radarDaysBadgeHtml(dLeft) {
    if (dLeft < 0) return `<span class="radar-dleft-pill past">Sorti</span>`;
    if (dLeft === 0) return `<span class="radar-dleft-pill hot">Aujourd’hui</span>`;
    return `<span class="radar-dleft-pill${dLeft <= 14 ? ' hot' : ''}">J-${dLeft}</span>`;
  }

  function radarTileHtml(entry, ov, fMap, benchById) {
    const u = getUniverseMeta(entry.tcg);
    const dLeft = daysLeft(entry);
    const isPast = dLeft < 0;
    const isPerso = entry.date_status === 'perso';
    const followedEv = fMap[entry.key] || null;
    const watchedCnt = (ov.targets || []).filter(t => t.release_key === entry.key && t.active).length;
    const stamp = radarStampMeta(entry, dLeft);
    const dateStr = fmtRadarDate(entry);

    const prodsHtml = (entry.products || []).map(p => {
      const bObj = p.bench ? benchById[p.bench] : null;
      if (bObj) {
        return `<button type="button" class="radar-prod-btn" data-radar-stock="${esc(entry.key)}" data-bench="${esc(bObj.id)}" data-prod-label="${esc(p.label)}" title="Surveiller ce format (conseillé ${esc(fmtEur(bObj.msrp_eur))})">${esc(p.label)} · ${esc(fmtEur(bObj.msrp_eur))}</button>`;
      }
      return `<span class="radar-prod-chip">${esc(p.label)}</span>`;
    }).join('');

    let actionsHtml = '';
    if (isPerso) {
      actionsHtml = `
        <span class="patina-btn small" style="display:inline-flex;align-items:center;gap:5px;padding:6px 12px;border-radius:10px;min-height:40px;font-weight:800;font-size:12px">Rappel actif ✓</span>
        ${entry.source_url ? `<button type="button" class="small" data-open-url="${esc(entry.source_url)}" style="min-height:40px;min-width:40px" aria-label="Ouvrir la source"><svg class="svg-ic"><use href="#i-ext"/></svg></button>` : ''}
        <button type="button" class="ghost danger small" data-radar-del-ev="${entry._eventId}" style="min-height:40px;min-width:40px;margin-left:auto" aria-label="Supprimer cette date">✕</button>
      `;
    } else if (isPast) {
      actionsHtml = `
        <button type="button" class="${watchedCnt ? 'patina-btn' : 'primary'} small" data-radar-stock="${esc(entry.key)}" style="flex:1;min-height:40px">${watchedCnt ? `Adhéré (${watchedCnt}) ✓` : 'Adhérer réassort'}</button>
        ${watchedCnt ? `<button type="button" class="ghost danger small" data-radar-cancel-key="${esc(entry.key)}" style="min-height:40px" title="Annuler le suivi de ce produit">Annuler</button>` : ''}
        ${entry.source_url ? `<button type="button" class="small" data-open-url="${esc(entry.source_url)}" style="min-height:40px;min-width:40px" aria-label="Source officielle (${esc(entry.source_name || '')})"><svg class="svg-ic"><use href="#i-ext"/></svg></button>` : ''}
      `;
    } else {
      actionsHtml = `
        <button type="button" class="${watchedCnt ? 'patina-btn' : 'primary'} small" data-radar-stock="${esc(entry.key)}" style="flex:1;min-height:40px">${watchedCnt ? `Préco suivie (${watchedCnt}) ✓` : 'Adhérer préco'}</button>
        ${watchedCnt ? `<button type="button" class="ghost danger small" data-radar-cancel-key="${esc(entry.key)}" style="min-height:40px" title="Annuler le suivi de cette précommande">Annuler</button>` : ''}
        <button type="button" class="${followedEv ? 'patina-btn' : 'ghost'} small radar-bell-btn" data-radar-follow="${esc(entry.key)}" aria-pressed="${followedEv ? 'true' : 'false'}" style="border:1.5px solid var(--card-border)" title="${followedEv ? 'Rappel J-7 / J-1 / H-1 actif' : 'Activer un rappel avant la sortie'}">
          ${followedEv ? 'Rappel ✓' : '<svg class="svg-ic sm"><use href="#i-bell"/></svg> Rappel'}
        </button>
        ${entry.source_url ? `<button type="button" class="small" data-open-url="${esc(entry.source_url)}" style="min-height:40px;min-width:40px" aria-label="Source officielle (${esc(entry.source_name || '')})"><svg class="svg-ic"><use href="#i-ext"/></svg></button>` : ''}
      `;
    }

    return `
      <article class="radar-tile${(followedEv || isPerso || watchedCnt) ? ' is-followed' : ''}" style="--rad-u:var(--u-${esc(u.slug)})">
        <div class="radar-tile-band">
          <span class="radar-tile-u">
            <svg aria-hidden="true"><use href="#${esc(u.emblem)}"/></svg>
            <span>${esc(u.short || u.label)}</span>
          </span>
          <div class="flex" style="gap:5px;align-items:center">
            ${radarDaysBadgeHtml(dLeft)}
            <span class="radar-stamp ${stamp.cls}">${esc(stamp.label)}</span>
          </div>
        </div>
        <div class="radar-art${radarIsBanner(entry) ? ' has-banner' : ''}">
          ${radarFanHtml(entry, 'radar-art-fan')}
        </div>
        <div class="radar-tile-body">
          <div class="radar-tile-title">${esc(entry.title)}</div>
          ${entry.subtitle ? `<p class="small muted">${esc(entry.subtitle)}</p>` : ''}
          ${watchedCnt ? `<div><span class="radar-watched-chip">${watchedCnt} boutique${watchedCnt > 1 ? 's' : ''} surveillée${watchedCnt > 1 ? 's' : ''}</span></div>` : ''}
          <div class="radar-date-line">
            <svg aria-hidden="true"><use href="#i-calendar"/></svg>
            <span>${esc(dateStr)}${entry.presale_date ? ` · Préventes dès le ${esc(fmtRadarDate({ release_date: entry.presale_date, date_precision: 'day' }))}` : ''}</span>
          </div>
          ${prodsHtml ? `<div class="radar-prods">${prodsHtml}</div>` : ''}
          <div class="radar-actions">${actionsHtml}</div>
        </div>
      </article>`;
  }

  function updateRadarFlipCountdowns() {
    const nodes = document.querySelectorAll('[data-radar-cd]');
    if (!nodes.length) return;
    const nowMs = Date.now();
    nodes.forEach(node => {
      const targetMs = new Date(node.dataset.radarCd).getTime();
      const diffMs = isNaN(targetMs) ? 0 : Math.max(0, targetMs - nowMs);
      const part = node.dataset.radarPart;
      let val = 0;
      if (part === 'days') val = Math.floor(diffMs / 86400000);
      else if (part === 'hours') val = Math.floor((diffMs % 86400000) / 3600000);
      else if (part === 'mins') val = Math.floor((diffMs % 3600000) / 60000);
      else if (part === 'secs') val = Math.floor((diffMs % 60000) / 1000);
      node.textContent = String(val).padStart(2, '0');
    });
  }

  const RADAR_SHOP_SEARCH_SPECS = [
    { id: 'philibert', tcgs: ['all'], url: q => `https://www.philibertnet.com/fr/recherche?controller=search&s=${encodeURIComponent(q)}` },
    { id: 'playin', tcgs: ['Pokemon', 'MTG', 'Yu-Gi-Oh!', 'One Piece', 'Lorcana', 'Flesh and Blood', 'Altered', 'Star Wars', 'Dragon Ball', 'Digimon', 'Riftbound'], url: q => `https://www.play-in.com/fr/recherche?s=${encodeURIComponent(q)}` },
    { id: 'parkage', tcgs: ['Pokemon', 'MTG', 'Yu-Gi-Oh!', 'One Piece', 'Lorcana', 'Flesh and Blood', 'Dragon Ball', 'Digimon'], url: q => `https://www.parkage.com/fr/recherche?q=${encodeURIComponent(q)}` },
    { id: 'espritjeu', tcgs: ['Pokemon', 'Lorcana', 'Altered', 'MTG', 'One Piece'], url: q => `https://www.espritjeu.com/dhtml/resultat_recherche.php?keywords=${encodeURIComponent(q)}` },
    { id: 'fnac', tcgs: ['all'], url: q => `https://www.fnac.com/SearchResult/ResultList.aspx?Search=${encodeURIComponent(q)}` },
    { id: 'cultura', tcgs: ['Pokemon', 'Lorcana', 'Yu-Gi-Oh!', 'One Piece', 'MTG'], url: q => `https://www.cultura.com/catalogsearch/result/?q=${encodeURIComponent(q)}` },
    { id: 'smyths_fr', tcgs: ['Pokemon', 'Lorcana', 'Yu-Gi-Oh!', 'One Piece'], url: q => `https://www.smythstoys.com/fr/fr-fr/search/?text=${encodeURIComponent(q)}` },
    { id: 'micromania', tcgs: ['Pokemon', 'Lorcana', 'One Piece', 'Yu-Gi-Oh!'], url: q => `https://www.micromania.fr/on/demandware.store/Sites-Micromania-Site/default/Search-Show?q=${encodeURIComponent(q)}` },
    { id: 'king_jouet', tcgs: ['Pokemon', 'Lorcana'], url: q => `https://www.king-jouet.com/jeux-jouets/recherche.htm?text=${encodeURIComponent(q)}` },
    { id: 'asmodee_store', tcgs: ['Star Wars', 'Altered'], url: q => `https://store.asmodee.com/search?q=${encodeURIComponent(q)}` },
    { id: 'amazon_fr', tcgs: ['all'], url: q => `https://www.amazon.fr/s?k=${encodeURIComponent(q)}` },
  ];

  function curatedSearchShopsForEntry(ov, entry, queryStr) {
    const sites = ov.curated_sites || [];
    const byId = Object.fromEntries(sites.map(s => [s.id, s]));
    const tcgKey = entry?.tcg || 'Pokemon';
    const cleanQ = String(queryStr || entry?.title || '').replace(/\([^)]*\)/g, ' ').split('—')[0].replace(/[–—|:]/g, ' ').replace(/\s+/g, ' ').trim();
    return RADAR_SHOP_SEARCH_SPECS
      .filter(sp => byId[sp.id] && (sp.tcgs.includes('all') || sp.tcgs.includes(tcgKey)))
      .map(sp => ({
        id: sp.id,
        name: byId[sp.id].name.split('(')[0].trim(),
        markup: byId[sp.id].typical_markup,
        autoCapable: sp.id !== 'ultrajeux',
        searchUrl: sp.url(cleanQ),
      }));
  }

  function renderPreorderModal(ov) {
    const modal = state.preorderModal;
    if (!modal || !modal.key) return '';
    const entry = radarEntries(ov).find(e => e.key === modal.key);
    if (!entry) return '';

    const benches = ov.msrp_benchmarks || [];
    const benchById = Object.fromEntries(benches.map(b => [b.id, b]));
    const prods = Array.isArray(entry.products) && entry.products.length ? entry.products : [{ label: entry.title, bench: '' }];
    const activeProd = prods.find(p => p.label === modal.prodLabel) || prods[0];
    const bObj = benchById[modal.benchId || activeProd?.bench || ''] || null;
    const defaultMsrp = modal.msrpEur || (bObj ? bObj.msrp_eur : 49.99);
    const defaultCap = Math.round(defaultMsrp * 120) / 100;
    const defaultMax = modal.maxPriceEur || defaultCap;
    const targetName = activeProd && activeProd.label && activeProd.label !== entry.title
      ? `${entry.title} — ${activeProd.label}`
      : entry.title;
    const activePct = modal.pct != null ? Number(modal.pct) : 20;

    const u = getUniverseMeta(entry.tcg);
    const dLeft = daysLeft(entry);
    const isPast = dLeft < 0;
    const autoShops = curatedSearchShopsForEntry(ov, entry, entry.title).filter(s => s.autoCapable);
    const defaultSel = autoShops.slice(0, 6).map(s => s.id);
    const selSet = new Set(Array.isArray(modal.selectedSites) && modal.selectedSites.length ? modal.selectedSites : defaultSel);
    const visibleShops = state.preorderExpandedShops ? autoShops : autoShops.slice(0, 6);
    const extraShopCount = Math.max(0, autoShops.length - visibleShops.length);
    const linkedTargets = (ov.targets || []).filter(t => t.release_key === entry.key);

    const linkedHtml = linkedTargets.length ? `
      <div class="stack" style="gap:8px;padding-top:10px;border-top:1.5px solid var(--card-border)">
        <div class="spread"><strong>3. Boutiques déjà surveillées (${linkedTargets.length})</strong><span class="small muted">Alerte si tarif ≤ budget</span></div>
        ${linkedTargets.map(t => `
          <div class="list-row" style="gap:8px;align-items:center">
            <div class="info">
              <div class="flex wrap" style="gap:6px;align-items:center">
                <strong>${esc(t.site_name || t.url)}</strong>
                ${statusBadgeHtml(t)}
              </div>
              <div class="small muted">Budget max : ${fmtEur(Math.min(t.cap_20_eur || t.max_price_eur, t.max_price_eur))} · ${esc(t.last_message || 'Prêt à vérifier')}</div>
            </div>
            <button type="button" class="small" data-pre-check="${t.id}" style="min-height:40px">Vérifier</button>
            <button type="button" class="ghost small" data-open-url="${esc(t.url)}" style="min-height:40px">Voir</button>
            <button type="button" class="ghost danger small" data-del-target="${t.id}" style="min-height:40px" aria-label="Supprimer">✕</button>
          </div>`).join('')}
      </div>` : '';

    return `
      <div class="radar-modal-backdrop" id="wPreorderBackdrop" role="dialog" aria-modal="true" aria-labelledby="wPreModalTitle">
        <div class="radar-modal">
          <div class="spread" style="align-items:flex-start;gap:10px">
            <div>
              <div class="eyebrow">${isPast ? 'SURVEILLANCE RÉASSORT' : 'ALERTE PRÉCOMMANDE'} · ${esc(u.label.toUpperCase())}</div>
              <h2 id="wPreModalTitle" style="margin:2px 0">${esc(entry.title)}</h2>
              <div class="small muted">Sortie : ${esc(fmtRadarDate(entry))}${entry.presale_date ? ` · Préventes dès le ${esc(fmtRadarDate({ release_date: entry.presale_date, date_precision: 'day' }))}` : ''}</div>
            </div>
            <button type="button" class="ghost small" id="wPreorderCloseBtn" style="min-height:40px;min-width:40px" aria-label="Fermer">✕</button>
          </div>

          <input type="hidden" id="wPreName" value="${esc(targetName)}">

          <div class="radar-step-box">
            <div class="radar-step-title">
              <span>1. Format &amp; budget max</span>
              <span class="small muted">Plafond juste prix : +20 % max</span>
            </div>
            ${prods.length > 1 ? `
              <div class="radar-prod-picks">
                ${prods.map(p => {
                  const pb = p.bench && benchById[p.bench] ? benchById[p.bench] : null;
                  const active = activeProd && activeProd.label === p.label;
                  return `<button type="button" class="small${active ? ' active' : ''}" data-pre-prod="${esc(p.label)}" data-pre-bench="${esc(p.bench || '')}" data-pre-msrp="${pb ? pb.msrp_eur : ''}" style="min-height:36px">${esc(p.label)}${pb ? ` (${fmtEur(pb.msrp_eur)})` : ''}</button>`;
                }).join('')}
              </div>`
              : `<div class="small muted">Format sélectionné : <strong>${esc(activeProd?.label || entry.title)}</strong></div>`}
            <div class="watch-form-grid">
              <label><span>Prix public conseillé (€)</span>
                <input id="wPreMsrp" type="number" step="0.01" min="1" required value="${Number(defaultMsrp).toFixed(2)}">
              </label>
              <label><span>Votre budget max (<span id="wPreCapTxt">max ${fmtEur(defaultCap)}</span>)</span>
                <input id="wPreMax" type="number" step="0.01" min="1" required value="${Number(defaultMax).toFixed(2)}">
              </label>
            </div>
            <div class="radar-cap-pills">
              <button type="button" class="small${activePct === 0 ? ' active' : ''}" data-pre-pct="0">Prix conseillé (0 %)</button>
              <button type="button" class="small${activePct === 10 ? ' active' : ''}" data-pre-pct="10">+10 % max</button>
              <button type="button" class="small${activePct === 20 ? ' active' : ''}" data-pre-pct="20">+20 % max</button>
            </div>
          </div>

          <div class="radar-step-box">
            <div class="radar-step-title">
              <span>2. Boutiques surveillées automatiquement</span>
              <span class="small muted">Aucune URL à chercher</span>
            </div>
            <p class="small muted">L’application contrôle régulièrement ces boutiques fiables et vous alerte dès qu’une offre passe sous votre budget max :</p>
            <div class="radar-shop-chips">
              ${visibleShops.map(s => {
                const on = selSet.has(s.id);
                return `<button type="button" class="radar-store-toggle${on ? ' active' : ''}" data-pre-site="${esc(s.id)}" aria-pressed="${on ? 'true' : 'false'}" title="${esc(s.markup)}">${on ? '✓ ' : '+ '}${esc(s.name)}</button>`;
              }).join('')}
              ${extraShopCount > 0 ? `<button type="button" class="ghost small" id="wPreMoreShopsBtn" style="min-height:36px;border:1px dashed var(--card-border)">+ ${extraShopCount} autres</button>` : ''}
            </div>
            <input type="hidden" id="wPreInterval" value="300">
            <div class="small muted" style="padding:8px 10px;border-radius:8px;background:var(--panel);border:1px solid var(--line)">
              <strong>Détection à l’ouverture :</strong> l’application surveille ces boutiques en arrière-plan sans notifications répétitives. Dès qu’une précommande est disponible sous votre tarif max, vous accédez directement au lien (ou choisissez votre site si plusieurs boutiques l’ont ouvert).
            </div>
            <button type="button" id="wPreAutoWatchBtn" class="primary" style="min-height:46px">+ Activer l’alerte sur ${selSet.size} boutique${selSet.size > 1 ? 's' : ''}</button>
          </div>

          <details class="radar-opt-url">
            <summary>Ajouter une URL boutique précise manuellement (facultatif)</summary>
            <form id="wPreorderForm" class="stack" style="gap:8px;margin-top:8px" onsubmit="return false;">
              <label class="watch-field">Lien HTTPS d’une fiche produit précise
                <input id="wPreUrl" type="url" placeholder="https://www.philibertnet.com/..." value="${esc(modal.url || '')}">
                <span id="wPreUrlHint" class="small muted">Optionnel : si vous avez déjà repéré la page exacte sur un site.</span>
              </label>
              <button type="submit" class="small" style="min-height:40px">+ Ajouter aussi ce lien précis</button>
            </form>
          </details>

          ${linkedHtml}
        </div>
      </div>`;
  }

  function renderSubRadar(ov) {
    const catalog = getUniverseCatalog();
    const allEntries = radarEntries(ov);
    const fMap = followedMap(ov);
    const benchById = Object.fromEntries((ov.msrp_benchmarks || []).map(b => [b.id, b]));
    const nowMs = Date.now();

    const byUniverse = state.radarUniverse === 'all'
      ? allEntries
      : allEntries.filter(e => getUniverseMeta(e.tcg).key === state.radarUniverse);

    const upcomingEntries = byUniverse
      .filter(e => daysLeft(e) >= 0)
      .sort((a, b) => radarTargetDate(a).getTime() - radarTargetDate(b).getTime());
    const pastEntries = byUniverse
      .filter(e => daysLeft(e) < 0)
      .sort((a, b) => radarTargetDate(b).getTime() - radarTargetDate(a).getTime());

    let filtered = upcomingEntries;
    if (state.radarTimeframe === 'past') filtered = pastEntries;
    else if (state.radarTimeframe === 'all') filtered = upcomingEntries.concat(pastEntries);

    // Rail des 12 univers (compteur dynamique selon le filtre temporel)
    const countUniverseBase = state.radarTimeframe === 'past'
      ? allEntries.filter(e => daysLeft(e) < 0)
      : (state.radarTimeframe === 'all' ? allEntries : allEntries.filter(e => daysLeft(e) >= 0));
    const countByU = {};
    countUniverseBase.forEach(e => {
      const k = getUniverseMeta(e.tcg).key;
      countByU[k] = (countByU[k] || 0) + 1;
    });

    const railAllCard = `
      <button type="button" class="universe-portal-card${state.radarUniverse === 'all' ? ' active' : ''}" data-radar-u="all" aria-pressed="${state.radarUniverse === 'all' ? 'true' : 'false'}" style="--u-fg:var(--accent);--u-bg:var(--cyan-soft)">
        <span class="universe-portal-crest"><svg class="svg-ic"><use href="#i-layers"/></svg></span>
        <span class="universe-portal-name">Tous</span>
        <span class="universe-portal-count">${countUniverseBase.length}</span>
      </button>`;

    const railCards = catalog.map(u => {
      const cnt = countByU[u.key] || 0;
      const active = state.radarUniverse === u.key;
      return `
        <button type="button" class="universe-portal-card${active ? ' active' : ''}${cnt === 0 ? ' radar-portal-empty' : ''}" data-u="${esc(u.slug)}" data-radar-u="${esc(u.key)}" aria-pressed="${active ? 'true' : 'false'}" style="--u-fg:var(--u-${esc(u.slug)});--u-bg:var(--u-${esc(u.slug)}-bg)">
          <span class="universe-portal-crest"><svg class="svg-ic"><use href="#${esc(u.emblem)}"/></svg></span>
          <span class="universe-portal-name">${esc(u.short || u.label)}</span>
          <span class="universe-portal-count">${cnt}</span>
        </button>`;
    }).join('');

    // Spotlight contextuel (suit toujours l'univers actif)
    const heroEntry = (state.radarTimeframe === 'past' ? (pastEntries[0] || upcomingEntries[0]) : (upcomingEntries[0] || pastEntries[0])) || null;
    let heroHtml = '';
    if (heroEntry) {
      const hu = getUniverseMeta(heroEntry.tcg);
      const hLeft = daysLeft(heroEntry);
      const hIsPast = hLeft < 0;
      const hStamp = radarStampMeta(heroEntry, hLeft);
      const hFollow = fMap[heroEntry.key] || null;
      const hWatched = (ov.targets || []).filter(t => t.release_key === heroEntry.key && t.active).length;
      const hPerso = heroEntry.date_status === 'perso';
      const targetIso = radarTargetDate(heroEntry).toISOString();
      const diff0 = Math.max(0, new Date(targetIso).getTime() - nowMs);
      const d0 = String(Math.floor(diff0 / 86400000)).padStart(2, '0');
      const hr0 = String(Math.floor((diff0 % 86400000) / 3600000)).padStart(2, '0');
      const m0 = String(Math.floor((diff0 % 3600000) / 60000)).padStart(2, '0');
      const s0 = String(Math.floor((diff0 % 60000) / 1000)).padStart(2, '0');

      heroHtml = `
        <section class="radar-spotlight" style="--rad-u:var(--u-${esc(hu.slug)})">
          <svg class="radar-spotlight-wm" aria-hidden="true"><use href="#${esc(hu.emblem)}"/></svg>
          <div class="radar-spotlight-body">
            <div class="flex wrap" style="gap:10px;align-items:center">
              <span class="eyebrow" style="color:var(--text)">${hIsPast ? 'DERNIÈRE SORTIE' : 'PROCHAINE SORTIE'} · ${esc(hu.label.toUpperCase())}</span>
              <span class="radar-stamp ${hStamp.cls}">${esc(hStamp.label)}</span>
            </div>
            <h2 class="radar-spotlight-title">${esc(heroEntry.title)}</h2>
            ${heroEntry.subtitle ? `<p class="small muted">${esc(heroEntry.subtitle)}</p>` : ''}
            <div class="radar-date-line">
              <svg aria-hidden="true"><use href="#i-calendar"/></svg>
              <span>${esc(fmtRadarDate(heroEntry))}${heroEntry.presale_date ? ` · Préventes dès le ${esc(fmtRadarDate({ release_date: heroEntry.presale_date, date_precision: 'day' }))}` : ''}${heroEntry.source_name ? ' · ' + esc(heroEntry.source_name) : ''}</span>
            </div>
            ${!hIsPast ? `
              <div class="radar-flip" aria-label="Compte à rebours avant la sortie">
                <div class="radar-flip-cell"><div class="radar-flip-box" data-radar-cd="${esc(targetIso)}" data-radar-part="days">${d0}</div><span class="radar-flip-lbl">Jours</span></div>
                <div class="radar-flip-cell"><div class="radar-flip-box" data-radar-cd="${esc(targetIso)}" data-radar-part="hours">${hr0}</div><span class="radar-flip-lbl">H</span></div>
                <div class="radar-flip-cell"><div class="radar-flip-box" data-radar-cd="${esc(targetIso)}" data-radar-part="mins">${m0}</div><span class="radar-flip-lbl">Min</span></div>
                <div class="radar-flip-cell"><div class="radar-flip-box" data-radar-cd="${esc(targetIso)}" data-radar-part="secs">${s0}</div><span class="radar-flip-lbl">S</span></div>
              </div>` : ''}
            <div class="flex wrap" style="gap:8px;margin-top:4px">
              <button type="button" class="${hWatched ? 'patina-btn' : 'primary'}" data-radar-stock="${esc(heroEntry.key)}" style="min-height:44px">${hWatched ? `Surveillé (${hWatched}) ✓` : (hIsPast ? 'Surveiller le réassort' : 'Surveiller préco / prix')}</button>
              ${!hPerso && hLeft >= 0 ? `
                <button type="button" class="${hFollow ? 'patina-btn' : 'ledger-link-btn'}" data-radar-follow="${esc(heroEntry.key)}" aria-pressed="${hFollow ? 'true' : 'false'}" style="min-height:44px">
                  ${hFollow ? 'Rappel actif ✓' : '<svg class="svg-ic"><use href="#i-bell"/></svg> Rappel de sortie'}
                </button>` : ''}
              ${heroEntry.source_url ? `<button type="button" class="ghost small" data-open-url="${esc(heroEntry.source_url)}" style="min-height:44px;border:1.5px solid var(--card-border)">Annonce ↗</button>` : ''}
            </div>
          </div>
          <div class="radar-spotlight-art${radarIsBanner(heroEntry) ? ' has-banner' : ''}">
            ${radarFanHtml(heroEntry, 'radar-fan')}
          </div>
        </section>`;
    }

    const followedCount = Object.keys(fMap).length + allEntries.filter(e => e.date_status === 'perso').length;

    // Ruban mensuel (affiché uniquement en mode Calendrier)
    const now = new Date();
    const ribbonMonths = [];
    for (let i = 0; i < 7; i++) {
      const md = new Date(now.getFullYear(), now.getMonth() + i, 1);
      ribbonMonths.push(`${md.getFullYear()}-${String(md.getMonth() + 1).padStart(2, '0')}`);
    }
    const ribbonHtml = state.radarView === 'timeline' ? `
      <div class="radar-ribbon" aria-label="Aller à un mois">
        ${ribbonMonths.map(ym => {
          const items = filtered.filter(e => radarYearMonth(e) === ym);
          const dots = items.map(e => {
            const mu = getUniverseMeta(e.tcg);
            return `<span class="radar-dot" title="${esc(e.title)}" style="background:var(--u-${esc(mu.slug)})"></span>`;
          }).join('');
          return `
            <button type="button" class="radar-month-pill" data-radar-month="${ym}">
              <div class="spread" style="width:100%;gap:8px">
                <strong>${esc(fmtMonthShort(ym))}</strong>
                <span class="pill">${items.length}</span>
              </div>
              <div class="radar-dots">${dots || '<span class="small muted">—</span>'}</div>
            </button>`;
        }).join('')}
      </div>` : '';

    let bodySectionHtml = '';
    if (!filtered.length) {
      const selMeta = state.radarUniverse !== 'all' ? getUniverseMeta(state.radarUniverse) : null;
      if (state.radarTimeframe === 'upcoming' && pastEntries.length > 0) {
        bodySectionHtml = `
          <div class="panel stack" style="align-items:flex-start">
            <h2>Aucune nouvelle sortie à venir${selMeta ? ' pour ' + esc(selMeta.label) : ''}</h2>
            <p class="small muted">Cet univers compte toutefois ${pastEntries.length} coffret${pastEntries.length > 1 ? 's' : ''} récemment sorti${pastEntries.length > 1 ? 's' : ''} éligible${pastEntries.length > 1 ? 's' : ''} à la veille réassort.</p>
            <div class="flex wrap" style="gap:8px">
              <button type="button" class="primary" data-radar-timeframe="past" style="min-height:44px">Voir les ${pastEntries.length} récemment sortis</button>
              <button type="button" class="ledger-link-btn" data-radar-add-u="${esc(selMeta ? selMeta.key : 'Pokemon')}" style="min-height:44px">+ Rappel perso</button>
            </div>
          </div>`;
      } else {
        bodySectionHtml = `
          <div class="panel stack" style="align-items:flex-start">
            <h2>Aucune sortie affichée${selMeta ? ' pour ' + esc(selMeta.label) : ''}</h2>
            <p class="small muted">Ajoutez une date personnalisée pour activer vos rappels push avant l’ouverture des ventes.</p>
            <button type="button" class="primary" data-radar-add-u="${esc(selMeta ? selMeta.key : 'Pokemon')}" style="min-height:44px">+ Rappel perso</button>
          </div>`;
      }
    } else if (state.radarView === 'timeline') {
      const monthMap = {};
      filtered.forEach(e => {
        const ym = radarYearMonth(e);
        if (!monthMap[ym]) monthMap[ym] = [];
        monthMap[ym].push(e);
      });
      const ymKeys = Object.keys(monthMap).sort();
      bodySectionHtml = ymKeys.map(ym => `
        <section class="panel stack" id="radar-m-${ym}">
          <div class="spread wrap">
            <h2>${esc(fmtMonthHeading(ym))}</h2>
            <span class="pill gold">${monthMap[ym].length} sortie${monthMap[ym].length > 1 ? 's' : ''}</span>
          </div>
          <div class="radar-grid">${monthMap[ym].map(e => radarTileHtml(e, ov, fMap, benchById)).join('')}</div>
        </section>`).join('');
    } else {
      const rowsByU = {};
      filtered.forEach(e => {
        const uk = getUniverseMeta(e.tcg).key;
        if (!rowsByU[uk]) rowsByU[uk] = [];
        rowsByU[uk].push(e);
      });
      const activeUniverses = state.radarUniverse === 'all'
        ? catalog
        : catalog.filter(u => u.key === state.radarUniverse);

      const openURowKey = heroEntry ? getUniverseMeta(heroEntry.tcg).key : null;
      const nonEmptyRows = activeUniverses.filter(u => (rowsByU[u.key] || []).length > 0).map(u => {
        const uItems = rowsByU[u.key];
        const isOpen = state.radarUniverse !== 'all' || u.key === openURowKey;
        return `
          <details class="radar-urow" ${isOpen ? 'open' : ''} style="--u-fg:var(--u-${esc(u.slug)});--u-bg:var(--u-${esc(u.slug)}-bg)">
            <summary class="radar-urow-summary spread wrap">
              <div class="flex" style="gap:10px">
                <span class="radar-urow-crest"><svg aria-hidden="true"><use href="#${esc(u.emblem)}"/></svg></span>
                <div class="flex wrap" style="gap:8px;align-items:center">
                  <h2 style="font-size:17px">${esc(u.label)}</h2>
                  <span class="pill">${uItems.length} sortie${uItems.length > 1 ? 's' : ''}</span>
                </div>
              </div>
              <span class="flex" style="gap:8px;align-items:center;flex-shrink:0">
                <button type="button" class="ghost small" data-radar-add-u="${esc(u.key)}" style="min-height:38px;border:1.5px solid var(--card-border)">+ Rappel</button>
                <span class="radar-urow-caret" aria-hidden="true">▾</span>
              </span>
            </summary>
            <div class="radar-strip">${uItems.map(e => radarTileHtml(e, ov, fMap, benchById)).join('')}</div>
          </details>`;
      }).join('');

      bodySectionHtml = nonEmptyRows;
    }

    const verIso = ov.release_radar_verified_on || '2026-11-21';
    const verDate = parseLocalYmdAt(verIso, 12, 0);
    const verifiedTxt = verDate ? verDate.toLocaleDateString('fr-FR') : verIso;

    const isDesktopW = typeof window === 'undefined' || window.innerWidth > 760;
    const openRestockAttr = (isDesktopW || Boolean(state.quickTargetQuery)) ? 'open' : '';

    return `
      <div class="radar-shell">
        <div class="universe-portal-rail" aria-label="Filtrer par univers TCG">${railAllCard}${railCards}</div>
        <div class="radar-toolbar">
          <div class="flex wrap" style="gap:8px;align-items:center">
            <div class="segmented" aria-label="Période">
              <button type="button" data-radar-timeframe="upcoming" class="${state.radarTimeframe === 'upcoming' ? 'active' : ''}">À venir (${upcomingEntries.length})</button>
              <button type="button" data-radar-timeframe="past" class="${state.radarTimeframe === 'past' ? 'active' : ''}">Déjà sortis (${pastEntries.length})</button>
              <button type="button" data-radar-timeframe="all" class="${state.radarTimeframe === 'all' ? 'active' : ''}">Tout (${byUniverse.length})</button>
            </div>
            <div class="segmented" id="radarViewSeg" aria-label="Affichage">
              <button type="button" data-radar-view="universe" class="${state.radarView === 'universe' ? 'active' : ''}">Par univers</button>
              <button type="button" data-radar-view="timeline" class="${state.radarView === 'timeline' ? 'active' : ''}">Calendrier</button>
            </div>
          </div>
          <div class="flex wrap" style="gap:8px;align-items:center">
            ${followedCount > 0 ? `<span class="pill green">${followedCount} suivie${followedCount > 1 ? 's' : ''}</span>` : ''}
            <button type="button" id="wRadarOpenAddEventBtn" class="small" style="min-height:40px">+ Rappel perso</button>
            <button type="button" id="wRadarExportIcsBtn" class="ledger-link-btn small" style="min-height:40px">Exporter (.ics)</button>
          </div>
        </div>
        <details class="watch-mobile-restock-fold" ${openRestockAttr} style="margin:0">
          <summary class="watch-restock-summary"><span>🔍 Rechercher un réassort / Stocks en direct</span><span class="small muted">▾</span></summary>
          ${renderUnplannedRestockSearchAndLiveStockHtml(ov)}
        </details>
        ${ribbonHtml}
        ${heroHtml}
        ${bodySectionHtml}
        <p class="small muted" style="font-style:italic">
          Calendrier éditeurs vérifié le ${esc(verifiedTxt)} · Dates susceptibles d’évoluer selon les régions. Application indépendante.
        </p>
      </div>
    `;
  }

  async function downloadIcs(eventId = null) {
    try {
      const icsText = await callApi('export_watch_ics', eventId);
      if (icsText && icsText.__error__) { showToast(icsText.__error__); return; }
      const blob = new Blob([String(icsText || '')], { type: 'text/calendar;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = eventId ? `drop_tcg_${eventId}.ics` : 'surveillance_drops_tcg_quant.ics';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      showToast('Fichier Calendrier .ics exporté (avec alarmes).');
    } catch (err) { showToast('Erreur export .ics : ' + (err.message || err)); }
  }

  const LIVE_STOCK_AND_RESTOCK_ITEMS = [
    { key: 'live-poke-151-bdl', tcg: 'Pokemon', title: 'Bundle 6 Boosters Pokémon 151 (SV3.5)', badge: 'Veille réassort · À vérifier', statusCls: 'warn', msrp_eur: 35.99, shop_name: 'Smyths Toys FR / Fnac', sale_url: 'https://www.smythstoys.com/fr/fr-fr/search/?text=Pokemon+151', img: 'https://assets.tcgdex.net/fr/sv/sv03.5/199/high.webp' },
    { key: 'live-poke-pre-etb', tcg: 'Pokemon', title: 'ETB Écarlate et Violet — Évolutions Prismatiques', badge: 'Vagues réassort · À vérifier', statusCls: 'warn', msrp_eur: 59.99, shop_name: 'Cultura / Philibert', sale_url: 'https://www.cultura.com/catalogsearch/result/?q=Pokemon+Evolutions+Prismatiques', img: 'https://assets.tcgdex.net/fr/sv/sv08.5/161/high.webp' },
    { key: 'live-poke-ssp-etb', tcg: 'Pokemon', title: 'ETB Étincelles Déferlantes (Pikachu ex)', badge: 'Sortie récente · À vérifier', statusCls: 'warn', msrp_eur: 54.99, shop_name: 'Philibert / Play-In', sale_url: 'https://www.philibertnet.com/fr/recherche?controller=search&s=Pokemon+Etincelles+Deferlantes', img: 'https://assets.tcgdex.net/fr/sv/sv08/238/high.webp' },
    { key: 'live-op-09-box', tcg: 'One Piece', title: 'Display 24 Boosters OP-09 Emperors in the New World (FR)', badge: 'Veille réassort · À vérifier', statusCls: 'warn', msrp_eur: 119.99, shop_name: 'Play-In / Parkage', sale_url: 'https://www.play-in.com/fr/recherche?s=One+Piece+OP09', img: 'https://en.onepiece-cardgame.com/images/cardlist/card/OP09-119_p1.png' },
    { key: 'live-op-prb01-box', tcg: 'One Piece', title: 'Display 10 Boosters PRB-01 One Piece The Best (FR)', badge: 'Réassort limité · À vérifier', statusCls: 'warn', msrp_eur: 59.99, shop_name: 'Philibert / Parkage', sale_url: 'https://www.philibertnet.com/fr/recherche?controller=search&s=One+Piece+The+Best', img: 'https://en.onepiece-cardgame.com/images/cardlist/card/OP05-119_p1.png' },
    { key: 'live-op-05-box', tcg: 'One Piece', title: 'Display 24 Boosters OP-05 Awakening of the New Era', badge: 'Veille restock · À vérifier', statusCls: 'warn', msrp_eur: 119.99, shop_name: 'Play-In / Parkage', sale_url: 'https://www.parkage.com/fr/recherche?q=One+Piece+OP05', img: 'https://en.onepiece-cardgame.com/images/cardlist/card/OP05-069_p1.png' },
    { key: 'live-lor-ch6-trv', tcg: 'Lorcana', title: 'Trésor des Illumineurs (Trove) La Mer Azurite Ch.6', badge: 'Suivi PPC · À vérifier', statusCls: 'warn', msrp_eur: 59.99, shop_name: 'Cultura / Philibert', sale_url: 'https://www.philibertnet.com/fr/recherche?controller=search&s=Lorcana+Mer+Azurite', img: 'https://cards.lorcast.io/card/digital/normal/crd_fdaea5bd7f31497a8284771dd57894cf.avif' },
    { key: 'live-ygo-ra03-box', tcg: 'Yu-Gi-Oh!', title: 'Display 24 Boosters Quarter Century Bonanza (RA03)', badge: 'Suivi PPC · À vérifier', statusCls: 'warn', msrp_eur: 109.99, shop_name: 'Parkage / Play-In', sale_url: 'https://www.parkage.com/fr/recherche?q=Quarter+Century+Bonanza', img: 'https://images.ygoprodeck.com/images/cards/46986414.jpg' },
    { key: 'live-mtg-fdn-bnd', tcg: 'MTG', title: 'Bundle Magic: The Gathering Foundations (FR)', badge: 'Suivi PPC · À vérifier', statusCls: 'warn', msrp_eur: 54.99, shop_name: 'Philibert / Play-In', sale_url: 'https://www.philibertnet.com/fr/recherche?controller=search&s=Magic+Foundations+Bundle', img: 'https://api.scryfall.com/cards/named?fuzzy=Doubling+Season&format=image&version=normal' },
    { key: 'live-alt-tbf-box', tcg: 'Altered', title: 'Display 36 Boosters Altered — Épreuve du Froid (FR)', badge: 'Suivi PPC · À vérifier', statusCls: 'warn', msrp_eur: 139.99, shop_name: 'Philibert / Play-In', sale_url: 'https://www.philibertnet.com/fr/recherche?controller=search&s=Altered+Epreuve+du+Froid', img: '' }
  ];

  function resolveWatchVisualUrl(tcg, title, explicitImg) {
    if (window.__TCG_STORE_ZERO_HOTLINK__) {
      if (window.TCGSealed && typeof window.TCGSealed.getSealedSvgDataUri === 'function') {
        return window.TCGSealed.getSealedSvgDataUri({ tcg: tcg || 'Pokemon', full_name: title || 'Coffret', product_kind: 'sealed' });
      }
      return '';
    }
    const wrap = typeof window.wrapImgUrl === 'function' ? window.wrapImgUrl : (u => u);
    if (explicitImg && String(explicitImg).startsWith('https://')) return wrap(explicitImg);
    const tLow = String(title || '').toLowerCase();
    if (tcg === 'Pokemon') {
      if (tLow.includes('151')) return 'https://assets.tcgdex.net/fr/sv/sv03.5/199/high.webp';
      if (tLow.includes('prismat')) return 'https://assets.tcgdex.net/fr/sv/sv08.5/161/high.webp';
      if (tLow.includes('étincelles') || tLow.includes('etincelles') || tLow.includes('surging')) return 'https://assets.tcgdex.net/fr/sv/sv08/238/high.webp';
      if (tLow.includes('mascarade')) return 'https://assets.tcgdex.net/fr/sv/sv06/214/high.webp';
      if (tLow.includes('destin')) return 'https://assets.tcgdex.net/fr/sv/sv04.5/234/high.webp';
      if (tLow.includes('céleste') || tLow.includes('celeste')) return 'https://assets.tcgdex.net/fr/swsh/swsh7/215/high.webp';
      return 'https://assets.tcgdex.net/fr/sv/sv08/238/high.webp';
    }
    if (tcg === 'One Piece') {
      if (tLow.includes('op-09') || tLow.includes('op09')) return wrap('https://en.onepiece-cardgame.com/images/cardlist/card/OP09-119_p1.png');
      if (tLow.includes('op-10') || tLow.includes('op10')) return wrap('https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/one-piece/OP10/OP10-119_EN.webp');
      if (tLow.includes('op-05') || tLow.includes('op05')) return wrap('https://en.onepiece-cardgame.com/images/cardlist/card/OP05-119_p1.png');
      if (tLow.includes('op-01') || tLow.includes('op01')) return wrap('https://en.onepiece-cardgame.com/images/cardlist/card/OP01-120_p1.png');
      return wrap('https://en.onepiece-cardgame.com/images/cardlist/card/OP09-118_p1.png');
    }
    if (tcg === 'Yu-Gi-Oh!') return 'https://images.ygoprodeck.com/images/cards/46986414.jpg';
    if (tcg === 'Lorcana') return 'https://cards.lorcast.io/card/digital/normal/crd_fdaea5bd7f31497a8284771dd57894cf.avif';
    if (tcg === 'MTG') return wrap('https://api.scryfall.com/cards/named?fuzzy=The+One+Ring&format=image&version=normal');
    if (tcg === 'Star Wars') return wrap('https://api.swu-db.com/cards/sor/268?format=image');
    if (tcg === 'Digimon') return wrap('https://world.digimoncard.com/images/cardlist/card/BT13-112.png');
    if (window.TCGSealed && typeof window.TCGSealed.getSealedSvgDataUri === 'function') {
      return window.TCGSealed.getSealedSvgDataUri({ tcg: tcg || 'Pokemon', full_name: title || 'Coffret', product_kind: 'sealed' });
    }
    return '';
  }

  function buildSearchTargetCatalogSuggestions(queryStr) {
    const q = String(queryStr || '').trim();
    if (q.length < 2) return [];
    const scoreFn = typeof window.smartMatchScore === 'function'
      ? window.smartMatchScore
      : ((h, s) => String(h || '').toLowerCase().includes(String(s || '').toLowerCase()) ? 50 : 0);
    const pool = (typeof CURATED_MARKET_FALLBACK_SERIES !== 'undefined' && Array.isArray(CURATED_MARKET_FALLBACK_SERIES))
      ? CURATED_MARKET_FALLBACK_SERIES
      : [];
    const seen = new Set();
    const out = [];
    // Prioritize sealed products first, then high-demand singles/items
    pool.forEach(item => {
      const hay = `${item.tcg || ''} ${item.full_name || ''} ${item.set_name || ''} ${item.card_num || ''}`;
      const sc = scoreFn(hay, q);
      if (sc <= 0) return;
      const k = `${item.tcg}|${item.full_name}`;
      if (seen.has(k)) return;
      seen.add(k);
      const bonus = item.product_kind === 'sealed' ? 25 : 0;
      const msrpGuess = item.product_kind === 'sealed'
        ? (/etb|elite|trove/i.test(item.full_name) ? 54.99 : (/bundle/i.test(item.full_name) ? 35.99 : (/deck/i.test(item.full_name) ? 17.99 : (/booster/i.test(item.full_name) && item.cur_eur < 25 ? 5.99 : 119.99))))
        : Math.max(5, Math.round(Number(item.cur_eur || 29.99) * 100) / 100);
      out.push({
        score: sc + bonus,
        tcg: item.tcg || 'Pokemon',
        title: item.full_name,
        set_name: item.set_name || '',
        product_kind: item.product_kind || 'sealed',
        msrp_eur: msrpGuess
      });
    });
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, 5);
  }

  // Bloc résultats de la recherche restock — réutilisé par le rendu complet ET par
  // la mise à jour chirurgicale de l'input (sinon le clavier Android saute à chaque frappe).
  function renderQuickRestockSugHtml(ov, qValIn) {
    const targets = (ov && ov.targets) || [];
    const qVal = String(qValIn || '');
    const suggestions = buildSearchTargetSuggestionsSafe(qVal);
    return qVal.trim().length >= 2 ? `
      <div class="stack" style="gap:6px;margin-top:4px">
        ${suggestions.map((s, idx) => {
          const rKey = 'custom-restock-' + s.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48);
          const matching = targets.filter(t => t.release_key === rKey || String(t.name || '').toLowerCase() === s.title.toLowerCase());
          const adhered = matching.length > 0;
          const ids = matching.map(x => x.id).join(',');
          return `
            <div class="list-row" style="padding:8px 10px;border-radius:10px;background:var(--panel2);border:1px solid var(--line);gap:8px;align-items:center;flex-wrap:wrap">
              <div style="min-width:0;flex:1">
                <strong style="font-size:13px;color:var(--text)">${esc(s.title)}</strong>
                <div class="small muted">${esc(s.tcg)} · ${esc(s.set_name)} · Réf. ~${fmtEur(s.msrp_eur)}</div>
              </div>
              ${adhered
                ? `<button type="button" class="ghost danger small" data-cancel-live-stock="${esc(ids)}" style="min-height:36px">Annuler le suivi ✕</button>`
                : `<button type="button" class="primary small" data-adhere-search-idx="${idx}" style="min-height:36px">+ Suivre restock</button>`}
            </div>`;
        }).join('')}
        <div class="flex wrap" style="gap:8px;align-items:center;padding-top:4px">
          <button type="button" id="wTargetFreeRestockBtn" class="patina-btn small" style="min-height:38px;font-weight:800">
            + Suivre un restock non prévu pour « ${esc(qVal.trim())} » (Multi-boutiques)
          </button>
        </div>
      </div>` : '';
  }

  function renderUnplannedRestockSearchAndLiveStockHtml(ov) {
    const targets = ov.targets || [];
    const qVal = state.quickTargetQuery || '';
    const suggestions = buildSearchTargetSuggestionsSafe(qVal);
    const stockItems = state.liveStockFilterU === 'all'
      ? LIVE_STOCK_AND_RESTOCK_ITEMS
      : LIVE_STOCK_AND_RESTOCK_ITEMS.filter(x => x.tcg === state.liveStockFilterU);

    const stockCardsHtml = stockItems.map(item => {
      const matchedTargets = targets.filter(t => t.release_key === item.key);
      const isAdhered = matchedTargets.length > 0;
      const confirmedStock = matchedTargets.find(t => t.status === 'stock_ok_prix_valide' || t.status === 'precommande_ok_prix_valide');
      const anyRupture = !confirmedStock && matchedTargets.some(t => t.status === 'rupture' || t.status === 'epuise');
      const liveBadge = confirmedStock ? 'En stock vérifié ≤ +20 %' : (anyRupture ? 'Rupture détectée' : item.badge);
      const liveCls = confirmedStock ? 'ok' : (anyRupture ? 'danger' : 'warn');
      const actionUrl = (confirmedStock && confirmedStock.url) || item.sale_url;
      const openBtnLabel = confirmedStock ? 'Voir l’offre ↗' : 'Vérifier boutique ↗';
      const idsCsv = matchedTargets.map(t => t.id).join(',');
      const fbSvg = (window.TCGSealed && typeof window.TCGSealed.getSealedSvgDataUri === 'function')
        ? window.TCGSealed.getSealedSvgDataUri({ tcg: item.tcg, full_name: item.title, product_kind: 'sealed' })
        : '';
      const vUrl = resolveWatchVisualUrl(item.tcg, item.title, item.img) || fbSvg;
      return `
        <article class="watch-stock-card${isAdhered ? ' is-adhered' : ''}">
          <div class="spread wrap" style="gap:6px">
            <span class="pill">${esc(item.tcg)}</span>
            <span class="watch-status-pill ${liveCls}">${esc(liveBadge)}</span>
          </div>
          <div style="display:flex;gap:11px;align-items:center">
            <img src="${esc(vUrl)}" data-watch-fb="${esc(fbSvg)}" data-watch-tcg="${esc(item.tcg)}" data-watch-title="${esc(item.title)}" alt="${esc(item.title)}" style="width:62px;height:84px;object-fit:contain;border-radius:8px;background:var(--panel2);border:1px solid var(--line);flex-shrink:0;padding:2px">
            <div style="min-width:0;flex:1">
              <strong style="font-size:13.5px;color:var(--text);line-height:1.35;display:block">${esc(item.title)}</strong>
              <div class="small muted" style="margin-top:4px">${esc(item.shop_name)} · PPC <strong>${fmtEur(item.msrp_eur)}</strong></div>
            </div>
          </div>
          <div class="flex wrap" style="gap:6px;margin-top:auto;padding-top:4px">
            ${isAdhered
              ? `<button type="button" class="ghost danger small" data-cancel-live-stock="${esc(idsCsv)}" style="flex:1;min-height:38px;font-weight:800">✓ Adhéré · Annuler</button>`
              : `<button type="button" class="primary small" data-adhere-live-stock="${esc(item.key)}" style="flex:1;min-height:38px;font-weight:800">${window.TCGUi ? window.TCGUi.icon('watch') : ''} Adhérer au suivi</button>`}
            <button type="button" class="${confirmedStock ? 'patina-btn' : 'ghost'} small" data-open-url="${esc(actionUrl)}" style="min-height:38px;border:1px solid var(--line)" title="Rechercher ce produit sur la boutique">${openBtnLabel}</button>
          </div>
        </article>`;
    }).join('');

    const sugHtml = renderQuickRestockSugHtml(ov, qVal);

    return `
      <div class="watch-search-target-box">
        <div class="spread wrap" style="gap:8px">
          <div>
            <span class="eyebrow" style="color:var(--accent)">CIBLAGE RESTOCK NON PRÉVU · RECHERCHE DIRECTE</span>
            <h2 style="font-size:16.5px;margin-top:2px">Cibler un produit précis pour suivre un réassort surprise</h2>
            <p class="small muted">Cherchez n’importe quel coffret, display, ETB ou produit : adhérez en 1 clic à l’alerte de restock multi-boutiques et annulez quand vous voulez.</p>
          </div>
        </div>
        <div class="flex wrap" style="gap:8px">
          <input id="wQuickRestockSearchInput" type="search" enterkeyhint="search" value="${esc(qVal)}" placeholder="Rechercher un produit précis (ex : ETB 151, Display OP-05, Lorcana Premier Chapitre, Prismatic)…" style="flex:1;min-width:220px;min-height:44px">
          <button type="button" id="wQuickRestockClearBtn" class="ghost small" style="min-height:44px"${qVal ? '' : ' hidden'}>Effacer</button>
        </div>
        <div id="wQuickRestockSugContainer">${sugHtml}</div>
      </div>

      <div class="panel stack" id="watchLiveStockSection">
        <div class="spread wrap" style="gap:8px">
          <div>
            <span class="eyebrow" style="color:var(--patina)">CATALOGUE DE VEILLE · SORTIES RÉCENTES &amp; RÉASSORTS</span>
            <h2 style="margin-top:2px">Références phares à surveiller au Prix Conseillé</h2>
            <p class="small muted">La disponibilité réelle s’affiche en vert uniquement après vérification directe sur la fiche boutique. Adhérez en 1 clic pour lancer la veille.</p>
          </div>
          <select id="wLiveStockUniverseSel" style="min-height:40px;font-weight:750">
            <option value="all"${state.liveStockFilterU === 'all' ? ' selected' : ''}>Tous univers</option>
            <option value="Pokemon"${state.liveStockFilterU === 'Pokemon' ? ' selected' : ''}>Pokémon</option>
            <option value="One Piece"${state.liveStockFilterU === 'One Piece' ? ' selected' : ''}>One Piece</option>
            <option value="Lorcana"${state.liveStockFilterU === 'Lorcana' ? ' selected' : ''}>Disney Lorcana</option>
            <option value="Yu-Gi-Oh!"${state.liveStockFilterU === 'Yu-Gi-Oh!' ? ' selected' : ''}>Yu-Gi-Oh!</option>
            <option value="MTG"${state.liveStockFilterU === 'MTG' ? ' selected' : ''}>Magic (MTG)</option>
            <option value="Altered"${state.liveStockFilterU === 'Altered' ? ' selected' : ''}>Altered</option>
          </select>
        </div>
        <div class="watch-stock-grid">${stockCardsHtml}</div>
      </div>
    `;
  }

  function buildSearchTargetSuggestionsSafe(q) {
    try { return buildSearchTargetCatalogSuggestions(q); } catch (e) { return []; }
  }

  function groupWatchTargets(targets) {
    const groups = [];
    const idxByKey = {};
    (targets || []).forEach(t => {
      const k = t.release_key
        ? `rel:${t.release_key}|${String(t.name || '').trim().toLowerCase()}`
        : `free:${t.tcg}|${String(t.name || '').trim().toLowerCase()}`;
      if (idxByKey[k] == null) {
        idxByKey[k] = groups.length;
        groups.push({ key: k, lead: t, items: [] });
      }
      groups[idxByKey[k]].items.push(t);
    });
    return groups;
  }

  function storeChipMeta(t) {
    const raw = String(t.site_name || t.url || 'Boutique').split('(')[0].trim();
    const s = t.status || 'en_attente';
    if (s === 'precommande_ok_prix_valide' || s === 'stock_ok_prix_valide') {
      const pTxt = t.last_price_eur != null ? fmtEur(t.last_price_eur) : 'Dispo';
      return { dot: 'ok', text: `${raw} · ${pTxt}` };
    }
    if (s === 'precommande_hors_plafond' || s === 'hors_plafond_20pct') {
      const pTxt = t.last_price_eur != null ? fmtEur(t.last_price_eur) : '> budget';
      return { dot: 'warn', text: `${raw} · ${pTxt}` };
    }
    if (s === 'protection_detectee') return { dot: 'warn', text: `${raw} · Pause` };
    if (s === 'erreur_reseau') return { dot: 'bad', text: `${raw} · Injoignable` };
    if (s === 'rupture') return { dot: 'idle', text: `${raw} · Épuisé` };
    if (s === 'bientot_disponible') return { dot: 'idle', text: `${raw} · En veille` };
    return { dot: 'idle', text: `${raw} · Prêt` };
  }

  function renderSubTargets(ov) {
    const benchmarks = ov.msrp_benchmarks || [];
    const targets = ov.targets || [];
    const groups = groupWatchTargets(targets);
    const alerts = ov.alerts || [];
    const events = ov.events || [];
    const preset = state.pendingPreset;
    const prefillName = preset && preset.name ? preset.name : '';
    const showTForm = Boolean(state.showTargetForm || state.pendingPreset);
    const showEForm = Boolean(state.showEventForm);

    const activeFormTcg = preset?.tcg || state.formTcg || 'Pokemon';
    const formShops = curatedSearchShopsForEntry(ov, { tcg: activeFormTcg, title: '' }, '').filter(s => s.autoCapable);
    const defaultFormSel = formShops.slice(0, 6).map(s => s.id);
    const activeFormSiteSet = new Set(Array.isArray(state.formSites) && state.formSites.length ? state.formSites : defaultFormSel);

    const benchOpts = benchmarks.map(b =>
      `<option value="${esc(b.id)}" data-msrp="${b.msrp_eur}" data-tcg="${esc(b.tcg)}">${esc(b.label)} — ${fmtEur(b.msrp_eur)} (max ${fmtEur(Math.round(b.msrp_eur * 120) / 100)})</option>`
    ).join('');

    const nowMs = Date.now();
    const days14Ms = 14 * 86400 * 1000;
    const recentAlerts = [];
    const archivedAlerts = [];
    alerts.forEach(a => {
      const ts = a && a.created_at ? Date.parse(a.created_at) : NaN;
      if (Number.isFinite(ts) && (nowMs - ts) > days14Ms) archivedAlerts.push(a);
      else recentAlerts.push(a);
    });
    const renderAlertRow = a => {
      const isNew = !a.read || (state.sessionNewAlertIds && state.sessionNewAlertIds.has(a.id));
      return `
      <div class="list-row" style="gap:10px;align-items:center">
        <div class="info">
          <div class="flex wrap" style="gap:6px">
            ${isNew ? '<span class="pill gold">NOUVEAU</span>' : ''}
            <strong>${esc(a.title)}</strong>
          </div>
          <div class="small muted">${esc(a.message)}</div>
          <div class="small muted">${a.created_at ? new Date(a.created_at).toLocaleString('fr-FR') : ''}</div>
        </div>
        ${a.url ? `<button type="button" class="patina-btn small" data-open-url="${esc(a.url)}" style="min-height:40px;flex-shrink:0;font-weight:850">Accéder à la vente ↗</button>` : ''}
      </div>`;
    };
    const alertsHtml = recentAlerts.slice(0, 15).map(renderAlertRow).join('');
    const archivedAlertsHtml = archivedAlerts.length ? `
      <details id="watchAlertsArchiveDetails" style="margin-top:8px;border:1px solid var(--line);border-radius:10px;padding:8px 12px;background:var(--panel2)">
        <summary class="small" style="cursor:pointer;font-weight:750;color:var(--muted)">
          📦 Archives (&gt; 14 jours · ${archivedAlerts.length} alerte${archivedAlerts.length > 1 ? 's' : ''})
        </summary>
        <div style="margin-top:8px">${archivedAlerts.slice(0, 20).map(renderAlertRow).join('')}</div>
      </details>` : '';

    const alertsBlock = `
      <div class="panel stack" id="wAlertEventsSection">
        <div class="spread wrap">
          <h2>Alertes récentes (${recentAlerts.length}${archivedAlerts.length ? ` · +${archivedAlerts.length} archivée${archivedAlerts.length > 1 ? 's' : ''}` : ''})</h2>
          ${alerts.length ? `<button type="button" id="wMarkReadBtn" class="small" style="min-height:40px">Tout marquer comme lu</button>` : ''}
        </div>
        ${recentAlerts.length
          ? `<div id="watchAlertsList">${alertsHtml}</div>`
          : '<p class="small muted">Aucune nouvelle alerte sur les 14 derniers jours. Les alertes lues de plus de 30 jours sont automatiquement purgées.</p>'}
        ${archivedAlertsHtml}
      </div>`;

    const ptItems = (state.priceTargets || [])
      .map(c => {
        const tp = Number(c.target_price || 0);
        const cur = Number(c.effective_price ?? c.price ?? 0) || 0;
        const reached = cur > 0 && cur <= tp;
        const gapPct = cur > 0 && tp > 0 ? Math.round(((cur - tp) / tp) * 100) : null;
        return { c, tp, cur, reached, gapPct };
      })
      .sort((a, b) => (b.reached - a.reached) || ((a.gapPct ?? 9999) - (b.gapPct ?? 9999)));
    const priceTargetsBlock = `
      <div class="panel stack" id="wPriceTargetsSection">
        <div>
          <h2>🎯 Mes prix cibles (${ptItems.length})</h2>
          <p class="small muted">Cartes de votre wishlist : une notification part dès que la cote atteint votre cible. Réglez la cible depuis la fiche de la carte.</p>
        </div>
        ${ptItems.length ? `<div class="watch-list">${ptItems.map((it) => {
          const { c, tp, cur, reached, gapPct } = it;
          const pillCls = !cur ? '' : (reached ? 'green' : (gapPct <= 15 ? 'gold' : ''));
          const pillTxt = !cur ? 'Pas de cote' : (reached ? 'Objectif atteint' : `Écart +${gapPct} %`);
          return `
          <div class="list-row" style="gap:10px;align-items:center">
            <div class="info" style="min-width:0">
              <strong style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.full_name || 'Carte')}</strong>
              <div class="small muted">${esc(c.tcg || '')} · ${esc(c.set_name || '')} ${esc(c.card_num || '')}</div>
              <div class="small">Cote : <strong>${cur ? fmtEur(cur) : '—'}</strong> · Cible : <strong>${fmtEur(tp)}</strong></div>
            </div>
            <span class="pill ${pillCls}" style="flex-shrink:0">${pillTxt}</span>
            <button type="button" class="ghost small" data-pt-edit="${esc(c.entry_id)}" style="min-height:40px;flex-shrink:0">Modifier</button>
          </div>`;
        }).join('')}</div>`
        : '<p class="small muted">Aucune cible définie. Ouvrez une carte de votre wishlist et renseignez « Prix cible d’achat » pour être alerté dès que la cote descend.</p>'}
      </div>`;

    const targetsHtml = groups.map(grp => {
      const items = grp.items;
      const lead = grp.lead;
      const availStores = items.filter(t => t.status === 'stock_ok_prix_valide' || t.status === 'precommande_ok_prix_valide');
      const bestOk = availStores[0] || null;
      const anyOver = items.find(t => t.status === 'hors_plafond_20pct' || t.status === 'precommande_hors_plafond');
      const activeCount = items.filter(t => t.active).length;
      const primaryItem = bestOk || lead;
      const cardCls = bestOk ? ' in-stock' : (anyOver ? ' over-cap' : '');
      const cap = lead.cap_20_eur || (Math.round(Number(lead.msrp_eur || 0) * 120) / 100);
      const effMax = Math.min(cap, Number(lead.max_price_eur || cap));
      const kindLbl = lead.kind === 'ticket' ? 'Billetterie' : (lead.kind === 'preorder' ? 'Précommande' : 'Produit');
      const idsAttr = items.map(x => x.id).join(',');
      const lastChecked = items.map(x => x.last_checked_at).filter(Boolean).sort().pop() || '';
      const validPrices = (availStores.length ? availStores : items).map(x => x.last_price_eur).filter(v => v != null && Number(v) > 0);
      const bestPrice = validPrices.length ? Math.min(...validPrices) : null;

      let directAccessHtml = '';
      if (availStores.length === 1) {
        const st0 = availStores[0];
        const sName = String(st0.site_name || st0.url || 'Boutique').split('(')[0].trim();
        const pLbl = st0.last_price_eur != null ? ` (${fmtEur(st0.last_price_eur)})` : '';
        directAccessHtml = `
          <div style="padding:10px 12px;border-radius:10px;background:color-mix(in srgb,var(--patina) 14%,var(--panel));border:1.5px solid var(--patina)">
            <div class="small" style="font-weight:800;color:var(--patina);margin-bottom:6px">✓ Précommande disponible au tarif acceptable :</div>
            <button type="button" class="patina-btn small" data-open-url="${esc(st0.url)}" style="width:100%;min-height:42px;font-weight:800">
              Accéder directement à la précommande → ${esc(sName)}${esc(pLbl)} ↗
            </button>
          </div>`;
      } else if (availStores.length > 1) {
        directAccessHtml = `
          <div style="padding:10px 12px;border-radius:10px;background:color-mix(in srgb,var(--patina) 14%,var(--panel));border:1.5px solid var(--patina)">
            <div class="small" style="font-weight:800;color:var(--patina);margin-bottom:6px">✓ Disponible sur ${availStores.length} sites — Choisissez votre boutique :</div>
            <div class="watch-store-chips" aria-label="Boutiques disponibles">
              ${availStores.map(t => {
                const sName = String(t.site_name || t.url || 'Boutique').split('(')[0].trim();
                const pLbl = t.last_price_eur != null ? ` · ${fmtEur(t.last_price_eur)}` : '';
                return `<button type="button" class="patina-btn small" data-open-url="${esc(t.url)}" style="min-height:38px;font-weight:800">${esc(sName)}${esc(pLbl)} →</button>`;
              }).join('')}
            </div>
          </div>`;
      } else {
        const fallbackSaleUrl = lead.url || '';
        directAccessHtml = `
          <div class="spread wrap" style="gap:8px;padding:8px 10px;border-radius:8px;background:var(--panel2);border:1px dashed var(--line)">
            <span class="small muted" style="flex:1;min-width:160px">En veille sur <strong>${items.length} boutique${items.length > 1 ? 's' : ''}</strong> (plafond <strong>${fmtEur(effMax)}</strong>)</span>
            ${fallbackSaleUrl ? `<button type="button" class="ghost small" data-open-url="${esc(fallbackSaleUrl)}" style="min-height:34px;font-weight:800">Accéder à la vente ↗</button>` : ''}
          </div>`;
      }

      return `
        <article class="watch-card${cardCls}">
          <div class="stack" style="gap:4px">
            <div class="spread wrap" style="gap:6px;align-items:center">
              <div class="eyebrow">${esc(kindLbl)} · ${esc(lead.tcg)} · ${items.length} boutique${items.length > 1 ? 's' : ''} suivie${items.length > 1 ? 's' : ''}</div>
              ${statusBadgeHtml(primaryItem)}
            </div>
            <div class="watch-card-title">${esc(lead.name)}</div>
          </div>
          <div class="watch-price-box">
            <div><span class="small muted">${bestPrice != null ? 'Meilleur tarif détecté :' : 'Statut tarifaire :'}</span> <strong class="mono">${bestPrice != null ? fmtEur(bestPrice) : 'En attente d’ouverture'}</strong></div>
            <div class="small">Conseillé <strong>${fmtEur(lead.msrp_eur)}</strong> · Votre plafond <strong>${fmtEur(effMax)}</strong></div>
          </div>
          ${directAccessHtml}
          ${items.some(t => t.site_limited) ? `<div class="small" style="color:var(--amber,#d9a13b)">⚠️ ${items.filter(t => t.site_limited).length} boutique(s) à protection forte — alertes automatiques incertaines, vérification manuelle conseillée.</div>` : ''}
          ${lastChecked ? `<div class="small muted">Dernier contrôle : ${new Date(lastChecked).toLocaleString('fr-FR')}</div>` : ''}
          <div class="flex wrap" style="gap:6px;margin-top:auto">
            <button type="button" class="small" data-check-group="${esc(idsAttr)}" style="flex:1;min-height:40px">Vérifier la disponibilité</button>
            <button type="button" class="ghost small" data-toggle-group="${esc(idsAttr)}" data-next-active="${activeCount > 0 ? '0' : '1'}" style="min-height:40px">${activeCount > 0 ? 'Pause' : 'Reprendre'}</button>
            <button type="button" class="ghost danger small" data-del-group="${esc(idsAttr)}" style="min-height:40px" aria-label="Annuler cette surveillance">Annuler ✕</button>
          </div>
        </article>`;
    }).join('');

    const eventsHtml = events.map(ev => {
      const typeLabel = { release: 'Sortie officielle', presale: 'Prévente', raffle: 'Tirage au sort', queue: 'File d’attente' }[ev.event_type] || 'Date clé';
      const dtTxt = ev.event_at ? new Date(ev.event_at).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '';
      return `
        <article class="watch-card">
          <div class="spread wrap" style="gap:8px">
            <span class="pill gold">${esc(typeLabel)}</span>
            <span class="watch-countdown" data-watch-countdown="${esc(ev.event_at)}">${esc(formatCountdown(ev.event_at))}</span>
          </div>
          <div class="watch-card-title">${esc(ev.title)}</div>
          <div class="small muted">${esc(dtTxt)}${ev.site_name ? ' · ' + esc(ev.site_name) : ''} · ${esc(ev.tcg)}</div>
          ${ev.notes ? `<p class="small muted">${esc(ev.notes)}</p>` : ''}
          <div class="flex wrap" style="gap:6px;margin-top:auto">
            ${ev.url ? `<button type="button" class="primary small" data-open-url="${esc(ev.url)}" style="flex:1;min-height:42px">Ouvrir la page →</button>` : ''}
            <button type="button" class="small" data-ics-event="${ev.id}" style="min-height:42px">Agenda .ics</button>
            <button type="button" class="ghost danger small" data-del-event="${ev.id}" style="min-height:42px" aria-label="Supprimer">✕</button>
          </div>
        </article>`;
    }).join('');

    return `
      ${alertsBlock}
      ${priceTargetsBlock}

      <div class="panel stack" id="watchTargetsSection">
        <div class="watch-action-bar">
          <div>
            <h2>Produits &amp; précommandes surveillés (${groups.length})</h2>
            <p class="small muted">Vérification silencieuse toutes les <strong>${Math.max(2, Math.round(Number(ov?.config?.default_interval_sec || 300) / 60))} min</strong> · Notification envoyée <strong>uniquement si disponible</strong> (zéro spam).</p>
          </div>
          <div class="flex wrap" style="gap:8px;align-items:center">
            <select id="wQuickPollMinutesSelect" style="min-height:40px;font-weight:750;font-size:12.5px" title="Fréquence de vérification silencieuse de disponibilité">
              ${[[120,'Vérif. auto : 2 min'],[300,'Vérif. auto : 5 min'],[600,'Vérif. auto : 10 min'],[900,'Vérif. auto : 15 min'],[1800,'Vérif. auto : 30 min'],[3600,'Vérif. auto : 60 min']].map(([sec, lbl]) => `<option value="${sec}"${Number(ov?.config?.default_interval_sec || 300) === sec ? ' selected' : ''}>⏱ ${lbl}</option>`).join('')}
            </select>
            ${targets.length ? `<button type="button" id="wCheckAllTargetsBtn" class="small" style="min-height:40px">Tout vérifier</button>` : ''}
            <button type="button" id="wToggleTargetFormBtn" class="primary small" style="min-height:40px">${showTForm ? 'Fermer' : '+ Surveiller un produit'}</button>
          </div>
        </div>

        <form id="watchAddTargetForm" class="radar-step-box" ${showTForm ? '' : 'hidden'} onsubmit="return false;">
          <div class="spread wrap">
            <strong>Surveiller un produit sur plusieurs boutiques</strong>
            <button type="button" class="ghost small" id="wBrowseSitesJumpBtn" style="min-height:36px">Voir les 24 boutiques fiables →</button>
          </div>
          <div class="watch-form-grid">
            <label class="full">Nom du coffret ou du produit recherché
              <input id="wTargetName" required maxlength="120" placeholder="Ex : ETB Pokémon Écarlate et Violet ou Coffret Lorcana" value="${esc(prefillName)}">
            </label>
            <label>Type de suivi
              <select id="wTargetKind">
                <option value="preorder"${preset && preset.kind === 'preorder' ? ' selected' : ''}>Précommande (pas encore sorti)</option>
                <option value="product"${!preset || (preset.category !== 'billetterie' && preset.kind !== 'preorder') ? ' selected' : ''}>Réassort / Produit en stock</option>
                <option value="ticket"${preset && preset.category === 'billetterie' ? ' selected' : ''}>Billetterie / Événement</option>
              </select>
            </label>
            <label>Univers
              <select id="wTargetTcg">
                <option value="Pokemon"${activeFormTcg === 'Pokemon' ? ' selected' : ''}>Pokémon</option>
                <option value="MLP"${activeFormTcg === 'MLP' ? ' selected' : ''}>My Little Pony (Kayou)</option>
                <option value="One Piece"${activeFormTcg === 'One Piece' ? ' selected' : ''}>One Piece</option>
                <option value="Lorcana"${activeFormTcg === 'Lorcana' ? ' selected' : ''}>Disney Lorcana</option>
                <option value="MTG"${activeFormTcg === 'MTG' ? ' selected' : ''}>Magic: The Gathering</option>
                <option value="Yu-Gi-Oh!"${activeFormTcg === 'Yu-Gi-Oh!' ? ' selected' : ''}>Yu-Gi-Oh!</option>
                <option value="Altered"${activeFormTcg === 'Altered' ? ' selected' : ''}>Altered</option>
                <option value="Star Wars"${activeFormTcg === 'Star Wars' ? ' selected' : ''}>Star Wars: Unlimited</option>
                <option value="Dragon Ball"${activeFormTcg === 'Dragon Ball' ? ' selected' : ''}>Dragon Ball</option>
                <option value="Flesh and Blood"${activeFormTcg === 'Flesh and Blood' ? ' selected' : ''}>Flesh &amp; Blood</option>
                <option value="Digimon"${activeFormTcg === 'Digimon' ? ' selected' : ''}>Digimon</option>
                <option value="Riftbound"${activeFormTcg === 'Riftbound' ? ' selected' : ''}>Riftbound</option>
                <option value="Billetterie"${activeFormTcg === 'Billetterie' ? ' selected' : ''}>Billetterie / Événement</option>
                <option value="Global"${activeFormTcg === 'Global' ? ' selected' : ''}>Autre TCG</option>
              </select>
            </label>
            <label>Format conseillé (facultatif)
              <select id="wTargetBench"><option value="">-- Libre --</option>${benchOpts}</select>
            </label>
            <input type="hidden" id="wTargetInterval" value="300">
            <label><span>Prix public conseillé (€)</span>
              <input id="wTargetMsrp" type="number" step="0.01" min="1" required value="54.99">
            </label>
            <label><span>Budget max (<span id="wCapPreview">max 65,99 €</span>)</span>
              <input id="wTargetMax" type="number" step="0.01" min="1" value="65.99">
            </label>
          </div>
          <div class="stack" style="gap:6px">
            <span class="small muted">Boutiques à surveiller automatiquement :</span>
            <div class="radar-shop-chips">
              ${formShops.map(s => {
                const on = activeFormSiteSet.has(s.id);
                return `<button type="button" class="radar-store-toggle${on ? ' active' : ''}" data-form-site="${esc(s.id)}" aria-pressed="${on ? 'true' : 'false'}">${on ? '✓ ' : '+ '}${esc(s.name)}</button>`;
              }).join('')}
            </div>
          </div>
          <details class="radar-opt-url"${preset && preset.url && !preset.auto ? ' open' : ''}>
            <summary>Ou saisir une URL précise manuellement (facultatif)</summary>
            <div style="margin-top:8px">
              <label class="watch-field">Lien HTTPS d’une page boutique précise
                <input id="wTargetUrl" type="url" placeholder="https://www.fnac.com/..." value="${esc(preset && !preset.auto ? preset.url : '')}">
                <span id="wUrlDomainHint" class="small muted"></span>
              </label>
            </div>
          </details>
          <div class="flex wrap" style="gap:8px">
            <button type="submit" id="wAddTargetBtn" class="primary" style="min-height:42px">+ Lancer la surveillance</button>
            <button type="button" id="wCancelTargetFormBtn" class="ghost small" style="min-height:42px">Annuler</button>
          </div>
        </form>

        ${groups.length
          ? `<div class="watch-list">${targetsHtml}</div>`
          : `<p class="small muted">Aucune surveillance active. Cliquez sur « + Surveiller un produit » ou sur « Surveiller préco » depuis « Sorties à venir ».</p>`}
      </div>

      <div class="panel stack" id="watchEventsSection">
        <div class="watch-action-bar">
          <div>
            <h2>Rappels de sorties &amp; files d’attente (${events.length})</h2>
            <p class="small muted">Rappels automatiques J-7, J-1 et T-15 min sur téléphone ou via votre calendrier.</p>
          </div>
          <div class="flex wrap" style="gap:8px">
            <button type="button" id="wExportAllIcsBtn" class="ledger-link-btn small" style="min-height:40px">Exporter (.ics)</button>
            <button type="button" id="wToggleEventFormBtn" class="small" style="min-height:40px">${showEForm ? 'Fermer' : '+ Planifier une date'}</button>
          </div>
        </div>

        <form id="watchAddEventForm" class="radar-step-box" ${showEForm ? '' : 'hidden'} onsubmit="return false;">
          <div class="flex wrap" style="gap:6px">
            <span class="small muted">Modèles rapides :</span>
            <button type="button" class="small" data-ev-preset="queue" style="min-height:36px">+ File d’attente (30 min)</button>
            <button type="button" class="small" data-ev-preset="presale" style="min-height:36px">+ Prévente (demain 9h)</button>
            <button type="button" class="small" data-ev-preset="raffle" style="min-height:36px">+ Tirage / Invitation</button>
          </div>
          <div class="watch-form-grid">
            <label class="full">Titre du rappel ou de la sortie
              <input id="wEvTitle" required maxlength="140" placeholder="Ex : Ouverture Billetterie Régional / Précommande Pokémon Center">
            </label>
            <label>Type
              <select id="wEvType">
                <option value="queue">File d’attente annoncée</option>
                <option value="presale">Prévente / Réassort programmé</option>
                <option value="release">Sortie officielle en boutique</option>
                <option value="raffle">Tirage au sort / Invitation</option>
              </select>
            </label>
            <label>Date et heure locales
              <input id="wEvAt" type="datetime-local" required>
            </label>
            <label>Univers
              <input id="wEvTcg" value="Pokemon" maxlength="40">
            </label>
            <label>Boutique / Plateforme
              <input id="wEvSite" placeholder="Ex : Pokémon Center, RK9, Fnac" maxlength="100">
            </label>
            <label class="full">Lien direct (HTTPS, optionnel)
              <input id="wEvUrl" type="url" placeholder="https://...">
            </label>
            <label class="full">Mémo (optionnel)
              <input id="wEvNotes" maxlength="300" placeholder="Ex : Se connecter 15 min avant">
            </label>
          </div>
          <div class="watch-reminder-chips">
            <label><input type="checkbox" class="wEvOff" value="1440" checked> J-1</label>
            <label><input type="checkbox" class="wEvOff" value="60" checked> H-1</label>
            <label><input type="checkbox" class="wEvOff" value="15" checked> T-15 min</label>
            <label><input type="checkbox" class="wEvOff" value="5" checked> T-5 min</label>
          </div>
          <div>
            <button type="submit" id="wAddEventBtn" class="primary" style="min-height:42px">+ Enregistrer ce rappel</button>
          </div>
        </form>

        ${events.length ? `<div class="watch-list">${eventsHtml}</div>` : '<p class="small muted">Aucune date planifiée. Cliquez sur « Rappel » depuis une sortie pour l’ajouter automatiquement.</p>'}
      </div>
    `;
  }

  // Liste des cartes boutiques — réutilisée par le rendu complet ET par la mise à
  // jour chirurgicale du filtre (sinon le clavier Android saute à chaque frappe).
  function renderSiteCardsListHtml(ov) {
    const sites = (ov && ov.curated_sites) || [];
    const q = String(state.siteQuery || '').trim().toLowerCase();
    const filtered = sites.filter(s => {
      if (state.siteFilter !== 'all' && s.category !== state.siteFilter) return false;
      if (q && !`${s.name} ${s.domain} ${s.note}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return filtered.map(s => `
      <article class="watch-site-card">
        <div class="stack" style="gap:6px">
          <div class="spread" style="gap:8px;align-items:flex-start">
            <div>
              <strong>${esc(s.name)}</strong>
              <div class="small muted">${esc(s.domain)}</div>
            </div>
            <span class="pill green">${esc(s.typical_markup)}</span>
          </div>
          <p class="small muted">${esc(s.note)}</p>
          ${s.marketplace_warning ? '<div class="watch-warn-strip">Pensez à filtrer « Vendu et expédié par l’enseigne ».</div>' : ''}
        </div>
        <div class="flex wrap" style="gap:6px;margin-top:4px">
          <button type="button" class="small" data-open-url="${esc(s.url)}" style="min-height:42px">Visiter</button>
          <button type="button" class="primary small" data-preset-site="${esc(s.id)}" style="flex:1;min-height:42px">+ Surveiller cette boutique</button>
        </div>
      </article>`).join('');
  }

  function renderSubSites(ov) {
    const sites = ov.curated_sites || [];
    const q = state.siteQuery.trim().toLowerCase();
    const catLabels = {
      all: `Toutes (${sites.length})`,
      officiel: 'Éditeurs officiels (0 %)',
      retail_fr: 'Grandes enseignes FR',
      specialiste_tcg: 'Spécialistes TCG FR',
      billetterie: 'Billetteries',
    };
    const cardsHtml = renderSiteCardsListHtml(ov);

    return `
      <div class="panel stack">
        <div class="spread wrap">
          <div>
            <h2>24 boutiques fiables (proches du prix conseillé)</h2>
            <p class="small muted">Boutiques vérifiées pratiquant le prix conseillé ou un écart modéré (+20 % max).</p>
          </div>
        </div>
        <div class="toolbar">
          <input id="wSiteSearch" class="search" placeholder="Filtrer une enseigne (Fnac, Philibert, RK9)…" style="min-height:44px" value="${esc(state.siteQuery)}">
        </div>
        <div class="chip-bar" id="wSiteCatChips">
          ${Object.entries(catLabels).map(([k, lbl]) => `<button type="button" data-site-cat="${k}" class="${state.siteFilter === k ? 'active' : ''}">${esc(lbl)}</button>`).join('')}
        </div>
        <div class="watch-list" id="wSiteListContainer">${cardsHtml || '<p class="small muted">Aucune boutique ne correspond à ce filtre.</p>'}</div>
      </div>
    `;
  }

  function renderSubPushTips(ov) {
    const cfg = ov.config || {};
    const guide = ov.tactics_guide || { checklist: [], tips: [] };
    const chk = loadChecklist();
    const doneCnt = (guide.checklist || []).filter(item => chk[item.id]).length;
    const totalCnt = (guide.checklist || []).length || 1;
    const pct = Math.round((100 * doneCnt) / totalCnt);
    const isAndroid = isAndroidNativeApp();
    const prov = cfg.push_provider || 'local';

    return `
      <div class="panel stack" id="wNativeNotifCard" style="border:1.5px solid var(--patina)">
        <div class="spread wrap">
          <div style="min-width:0;flex:1">
            <h2 style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">Notifications sur ce téléphone <span class="pill ${state.notifPermission === 'granted' ? 'green' : 'amber'}" id="wNotifPermPill" style="font-size:10px">${state.notifPermission === 'granted' ? 'Activées' : 'À activer'}</span></h2>
            <p class="small muted"><strong>Rappels de sorties :</strong> programmés nativement sur votre téléphone (actifs même écran éteint, application fermée).<br><strong>Suivi prix &amp; réassorts :</strong> contrôle automatique à l'ouverture de l'application, sans notification inutile.</p>
          </div>
        </div>
        <div class="flex wrap" style="gap:8px">
          <button type="button" id="wEnableNativeNotifBtn" class="primary" style="min-height:44px;flex:1;min-width:160px">${window.TCGUi ? window.TCGUi.icon(state.notifPermission === 'granted' ? 'check' : 'watch') : ''} ${state.notifPermission === 'granted' ? 'Notifications activées' : 'Activer les notifications'}</button>
          <button type="button" id="wTestNativeNotifBtn" class="watch-btn-outline" style="min-height:44px">Test</button>
        </div>
        <p class="small muted" id="wNotifPermHint">Appuyez sur « Activer » pour recevoir les alertes prix et restock sur ce téléphone.</p>
      </div>

      <form id="watchConfigForm" class="panel stack" onsubmit="return false;">
        <div class="spread wrap">
          <div>
            <h2>1. Alertes instantanées sur téléphone</h2>
            <p class="small muted">Recevez une notification cliquable dès qu’une précommande ou un réassort ouvre sous votre budget max.</p>
          </div>
          <span class="pill green">${prov === 'local' ? (isAndroid ? 'Natives Android' : 'Navigateur uniquement') : 'Actif : ' + esc(prov.toUpperCase())}</span>
        </div>

        ${isAndroid ? `<details class="watch-adv-push"><summary>Canaux avancés (ntfy, Discord, Webhook) &amp; cadence</summary>` : ''}
        <div class="watch-form-grid">
          <label>Service de notification
            <select id="wPushProvider">
              <option value="ntfy"${prov === 'ntfy' ? ' selected' : ''}>ntfy.sh (Gratuit Android/iOS — Recommandé)</option>
              <option value="discord"${prov === 'discord' ? ' selected' : ''}>Discord Webhook</option>
              <option value="pushover"${prov === 'pushover' ? ' selected' : ''}>Pushover (Android/iOS)</option>
              <option value="webhook"${prov === 'webhook' ? ' selected' : ''}>Webhook HTTPS personnalisé</option>
              <option value="local"${prov === 'local' ? ' selected' : ''}>${isAndroid ? 'Notifications natives du téléphone' : 'Navigateur uniquement'}</option>
            </select>
          </label>
          <label>Vérification auto de disponibilité (silencieuse)
            <select id="wDefInterval">
              ${[[120,'Toutes les 2 minutes (sortie imminente)'],[300,'Toutes les 5 minutes (recommandé)'],[600,'Toutes les 10 minutes'],[900,'Toutes les 15 minutes'],[1800,'Toutes les 30 minutes'],[3600,'Toutes les 60 minutes']].map(([sec, lbl]) => `<option value="${sec}"${Number(cfg.default_interval_sec || 300) === sec ? ' selected' : ''}>${lbl}</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="small muted" style="padding:8px 10px;border-radius:8px;background:var(--panel2);border-left:3px solid var(--patina)">
          ✓ <strong>Zéro notification inutile :</strong> l’application contrôle la disponibilité en silence toutes les X minutes et n’envoie <strong>une notification qu’au moment précis où le produit passe en stock ou en précommande</strong> (avec lien direct d’accès à la vente).
        </div>

        <div id="wNtfyGroup" class="stack" ${prov === 'ntfy' ? '' : 'hidden'}>
          <div class="watch-ntfy-box">
            <strong>En 30 secondes (gratuit) :</strong>
            1. Installez l’app <strong>ntfy</strong> (Google Play / App Store).
            2. Créez un identifiant privé ci-dessous (ex : <code>tcgquant-monnom-74</code>) et abonnez-vous dans l’app.
            3. Cliquez sur <strong>Tester sur mon téléphone</strong>.
          </div>
          <div class="watch-form-grid">
            <label>Identifiant privé (topic ntfy)
              <div class="flex" style="gap:6px">
                <input id="wNtfyTopic" value="${esc(cfg.ntfy_topic || '')}" placeholder="ex : tcgquant-alex-8421" style="flex:1">
                <button type="button" id="wGenTopicBtn" class="small" style="min-height:44px">Générer</button>
              </div>
            </label>
            <label>Serveur ntfy
              <input id="wNtfyServer" type="url" value="${esc(cfg.ntfy_server || 'https://ntfy.sh')}">
            </label>
          </div>
        </div>

        <div id="wWebhookGroup" ${prov === 'discord' || prov === 'webhook' ? '' : 'hidden'}>
          <label class="watch-field">URL HTTPS Webhook (${prov === 'discord' ? 'Discord' : 'Générique'})
            <input id="wWebhookUrl" type="url" value="${esc(cfg.webhook_url || '')}" placeholder="https://discord.com/api/webhooks/...">
          </label>
        </div>

        <div id="wPushoverGroup" class="watch-form-grid" ${prov === 'pushover' ? '' : 'hidden'}>
          <label>Clé utilisateur Pushover
            <input id="wPushoverUser" value="${esc(cfg.pushover_user || '')}" placeholder="Clé utilisateur">
          </label>
          <label>Jeton API Pushover ${cfg.has_pushover_token ? '(enregistré — laisser vide pour conserver)' : ''}
            <input id="wPushoverToken" type="password" placeholder="Jeton d’application">
          </label>
        </div>

        ${isAndroid ? '</details>' : ''}
        <div class="stack" style="gap:4px;padding-top:8px;border-top:1px dashed var(--line)">
          <strong class="small muted">2. Règles de vigilance</strong>
          <label class="watch-switch-row"><input type="checkbox" id="wEnabledCheck"${cfg.enabled !== false ? ' checked' : ''}> Activer la veille automatique en arrière-plan</label>
          <label class="watch-switch-row"><input type="checkbox" id="wStrict20Check"${cfg.strict_20pct_only !== false ? ' checked' : ''}> Limiter les alertes au tarif conseillé +20 % max</label>
          <label class="watch-switch-row"><input type="checkbox" id="wStrictSitesCheck"${cfg.strict_curated_sites ? ' checked' : ''}> Accepter uniquement les 24 boutiques fiables</label>
          ${!isAndroid ? `<label class="watch-switch-row"><input type="checkbox" id="wBrowserNotifyCheck"${cfg.browser_notify !== false ? ' checked' : ''}> Notifications locales du navigateur</label>` : ''}
          <label class="watch-switch-row"><input type="checkbox" id="wSoundCheck"${cfg.sound_alert !== false ? ' checked' : ''}> Signal sonore discret à la réception</label>
        </div>

        <div class="flex wrap">
          <button type="submit" id="wSaveConfigBtn" class="primary" style="min-height:44px">Enregistrer</button>
          <button type="button" id="wTestPushBtn" class="patina-btn" style="min-height:44px">Tester sur mon téléphone</button>
        </div>
      </form>

      <div class="panel stack">
        <div class="spread wrap">
          <div>
            <h2>3. Checklist avant une sortie (${doneCnt}/${totalCnt})</h2>
            <p class="small muted">Les étapes clés à préparer avant l’ouverture des ventes.</p>
          </div>
          <button type="button" id="wResetChecklistBtn" class="ghost small" style="min-height:40px">Réinitialiser</button>
        </div>
        <div class="bar"><span style="width:${pct}%"></span></div>
        <div class="stack" style="gap:8px">
          ${(guide.checklist || []).map(item => `
            <label class="watch-check-item${chk[item.id] ? ' done' : ''}">
              <input type="checkbox" data-watch-chk="${esc(item.id)}"${chk[item.id] ? ' checked' : ''}>
              <span>${esc(item.label)}</span>
            </label>`).join('')}
        </div>
      </div>

      <div class="panel stack">
        <h2>6 réflexes pour réussir vos achats</h2>
        <div class="watch-tips-grid">
          ${(guide.tips || []).map(tip => `
            <article class="watch-tip-card">
              <span class="pill gold" style="align-self:flex-start">${esc(tip.tag)}</span>
              <strong>${esc(tip.title)}</strong>
              <p class="small muted">${esc(tip.detail)}</p>
            </article>`).join('')}
        </div>
      </div>
    `;
  }

  function render() {
    if (state.radarTimer) { clearInterval(state.radarTimer); state.radarTimer = null; }
    if (state.countdownTimer) { clearInterval(state.countdownTimer); state.countdownTimer = null; }
    injectStyles();
    const root = el('watchRoot');
    if (!root) return;
    const ov = state.overview;
    if (!ov) {
      root.innerHTML = '<div class="panel"><span class="small muted">Chargement des sorties et alertes…</span></div>';
      return;
    }
    if (state.subTab === 'events') state.subTab = 'targets';
    const cfg = ov.config || {};
    const radarCount = curatedRadarEntries(ov).filter(e => daysLeft(e) >= 0).length;
    const alertsAndWatchCount = groupWatchTargets(ov.targets || []).length + (ov.events || []).length + Number(ov.unread_count || 0);
    const subBtns = [
      ['radar', `Sorties (${radarCount})`],
      ['targets', `Alertes (${alertsAndWatchCount})`],
      ['sites', `Boutiques (${(ov.curated_sites || []).length})`],
    ];

    let bodyHtml = '';
    if (state.subTab === 'radar') bodyHtml = renderSubRadar(ov);
    else if (state.subTab === 'targets') bodyHtml = renderSubTargets(ov);
    else if (state.subTab === 'sites') bodyHtml = renderSubSites(ov);
    else bodyHtml = renderSubPushTips(ov);

    root.innerHTML = `
      <div class="watch-shell">
        <div class="watch-hero spread wrap">
          <div style="flex:1;min-width:260px">
            <div class="flex wrap" style="gap:8px;margin-bottom:4px">
              <span class="eyebrow">SORTIES, PRÉCOMMANDES &amp; RÉASSORTS</span>
              <span class="pill ${cfg.enabled !== false ? 'green' : 'amber'}">${cfg.enabled !== false ? 'Veille active' : 'En pause'}</span>
              ${ov.unread_count ? `<span class="pill red">${ov.unread_count} alerte(s)</span>` : ''}
            </div>
            <h1>Sorties &amp; alertes juste prix</h1>
            <p class="small muted">Repérez les prochaines sorties et soyez alerté dès qu’une boutique ouvre une précommande ou un réassort sous votre budget max (+20 % du prix conseillé max).</p>
          </div>
          <div class="watch-subnav-row">
            <div class="segmented" id="watchSubTabs">
              ${subBtns.map(([k, lbl]) => `<button type="button" data-wtab="${k}" class="${state.subTab === k ? 'active' : ''}">${esc(lbl)}</button>`).join('')}
            </div>
            <button type="button" data-wtab="push_tips" class="watch-notif-gear-btn${state.subTab === 'push_tips' ? ' active' : ''}" aria-label="Réglages des notifications" title="Notifications">
              ${window.TCGUi ? window.TCGUi.icon('watch') : ''}
            </button>
          </div>
        </div>
        ${bodyHtml}
      </div>
      ${state.subTab === 'radar' ? renderPreorderModal(ov) : ''}
    `;

    bindEvents();
  }

  function bindEvents() {
    const root = el('watchRoot');
    if (!root) return;
    const ov = state.overview || {};

    root.querySelectorAll('[data-wtab]').forEach(btn => {
      btn.onclick = () => {
        state.subTab = btn.dataset.wtab;
        render();
      };
    });

    root.querySelectorAll('[data-pt-edit]').forEach(btn => {
      btn.onclick = () => {
        const eid = String(btn.dataset.ptEdit);
        const card = (state.priceTargets || []).find(c => String(c.entry_id) === eid);
        if (card && typeof window.openEditor === 'function') {
          window.openEditor(card).catch(() => {});
        } else {
          showToast('Ouvrez la carte depuis votre wishlist pour modifier sa cible.');
        }
      };
    });

    // Helpers de re-binding après mise à jour chirurgicale d'un conteneur (sans render complet).
    const bindOpenUrlButtons = (scope) => {
      (scope || root).querySelectorAll('[data-open-url]').forEach(btn => {
        btn.onclick = () => openWatchLink(btn.dataset.openUrl);
      });
    };
    const bindSiteCardActions = (scope) => {
      const sc = scope || root;
      sc.querySelectorAll('[data-preset-site]').forEach(b => {
        b.onclick = () => {
          const s = (state.overview?.curated_sites || []).find(x => x.id === b.dataset.presetSite);
          if (s) openSitePreset(s);
        };
      });
      bindOpenUrlButtons(sc);
    };
    bindOpenUrlButtons(root);

    if (el('wLiveStockUniverseSel')) {
      el('wLiveStockUniverseSel').onchange = e => {
        state.liveStockFilterU = e.target.value || 'all';
        render();
      };
    }

    if (el('wQuickRestockSearchInput')) {
      el('wQuickRestockSearchInput').oninput = e => {
        state.quickTargetQuery = e.target.value;
        // Mise à jour chirurgicale des résultats uniquement — reconstruire tout #watchRoot
        // ici détruisait l'input focus et faisait sauter le clavier Android à chaque frappe.
        const sugBox = el('wQuickRestockSugContainer');
        if (sugBox) {
          sugBox.innerHTML = renderQuickRestockSugHtml(state.overview || ov, state.quickTargetQuery);
          bindRestockSugActions(sugBox);
        }
        const clearBtn = el('wQuickRestockClearBtn');
        if (clearBtn) clearBtn.hidden = !state.quickTargetQuery;
      };
    }
    if (el('wQuickRestockClearBtn')) {
      el('wQuickRestockClearBtn').onclick = () => {
        state.quickTargetQuery = '';
        render();
      };
    }

    const adhereProductBundle = async (prodObj) => {
      const curCount = groupWatchTargets(ov?.targets || []).length + ((ov?.events || []).length);
      const maxFreeAlerts = window.TCGPro?.FREE_ALERT_LIMIT || 2;
      if (curCount >= maxFreeAlerts && window.TCGPro && !window.TCGPro.requireFeature('unlimited_alerts')) return;
      try {
        const shops = curatedSearchShopsForEntry(ov, { tcg: prodObj.tcg, title: prodObj.title }, prodObj.title).filter(s => s.autoCapable);
        const selIds = shops.slice(0, 5).map(s => s.id);
        const msrp = Number(prodObj.msrp_eur || 49.99);
        state.overview = await callApi('watch_release_bundle', {
          name: prodObj.title,
          search_query: prodObj.title,
          kind: 'product',
          tcg: prodObj.tcg || 'Pokemon',
          msrp_eur: msrp,
          max_price_eur: Math.round(msrp * 120) / 100,
          interval_sec: 300,
          release_key: prodObj.key,
          site_ids: selIds
        });
        render();
        syncBadge(false);
        showToast(`Suivi activé pour « ${prodObj.title} » !`);
      } catch (err) {
        showToast('Erreur activation suivi : ' + (err.message || err));
      }
    };

    // Binding groupé des actions restock — réutilisé après chaque mise à jour
    // chirurgicale de #wQuickRestockSugContainer (frappe clavier).
    const bindRestockSugActions = (scope) => {
      const sc = scope || root;
      sc.querySelectorAll('[data-adhere-live-stock]').forEach(btn => {
        btn.onclick = async () => {
          const item = LIVE_STOCK_AND_RESTOCK_ITEMS.find(x => x.key === btn.dataset.adhereLiveStock);
          if (item) await adhereProductBundle(item);
        };
      });
      sc.querySelectorAll('[data-adhere-search-idx]').forEach(btn => {
        btn.onclick = async () => {
          const sugs = buildSearchTargetSuggestionsSafe(state.quickTargetQuery);
          const picked = sugs[Number(btn.dataset.adhereSearchIdx)];
          if (!picked) return;
          const rKey = 'custom-restock-' + picked.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48);
          await adhereProductBundle({ key: rKey, tcg: picked.tcg, title: picked.title, msrp_eur: picked.msrp_eur });
        };
      });
      const freeBtn = (sc instanceof Element && sc.id === 'wTargetFreeRestockBtn')
        ? sc
        : (sc.querySelector('#wTargetFreeRestockBtn') || (!scope ? el('wTargetFreeRestockBtn') : null));
      if (freeBtn) {
        freeBtn.onclick = async () => {
          const qClean = String(state.quickTargetQuery || '').trim();
          if (qClean.length < 2) return;
          const rKey = 'custom-restock-' + qClean.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48);
          const guessTcg = /op-?\d|luffy|one piece|prb/i.test(qClean) ? 'One Piece' : (/lorcana|elsa|illumin/i.test(qClean) ? 'Lorcana' : (/magic|mtg|horizons/i.test(qClean) ? 'MTG' : 'Pokemon'));
          const guessMsrp = /display|booster box/i.test(qClean) ? 139.99 : (/upc|ultra/i.test(qClean) ? 139.99 : (/bundle/i.test(qClean) ? 35.99 : 54.99));
          await adhereProductBundle({ key: rKey, tcg: guessTcg, title: qClean, msrp_eur: guessMsrp });
          state.quickTargetQuery = '';
          render();
        };
      }
      sc.querySelectorAll('[data-cancel-live-stock]').forEach(btn => {
        btn.onclick = async () => {
          const ids = String(btn.dataset.cancelLiveStock || '').split(',').map(Number).filter(Boolean);
          let lastOv = state.overview;
          for (const id of ids) {
            try { lastOv = await callApi('delete_watch_target', id); } catch (e) {}
          }
          state.overview = lastOv;
          render();
          syncBadge(false);
          showToast('Suivi annulé.');
        };
      });
    };
    bindRestockSugActions(root);

    root.querySelectorAll('[data-radar-cancel-key]').forEach(btn => {
      btn.onclick = async () => {
        const rk = btn.dataset.radarCancelKey;
        const matching = (state.overview?.targets || []).filter(t => t.release_key === rk);
        let lastOv = state.overview;
        for (const t of matching) {
          try { lastOv = await callApi('delete_watch_target', t.id); } catch (e) {}
        }
        state.overview = lastOv;
        render();
        syncBadge(false);
        showToast('Suivi annulé.');
      };
    });

    root.querySelectorAll('img[data-radar-img]').forEach(img => {
      const swapFallback = () => {
        const fb = img.dataset.fallbackSrc;
        if (!fb || img.dataset.fbApplied === '1') return;
        img.dataset.fbApplied = '1';
        img.removeAttribute('referrerpolicy');
        img.className = img.dataset.svgCls || '';
        const box = img.closest('.radar-art, .radar-spotlight-art');
        if (box) box.classList.remove('has-banner');
        const poster = img.closest('.radar-hero-poster');
        if (poster) poster.replaceWith(img);
        const parent = img.parentElement;
        if (parent && parent.classList.contains('radar-art') && !parent.querySelector('.radar-art-fan')) {
          const wrap = document.createElement('div');
          wrap.className = 'radar-art-fan is-single';
          img.parentNode.insertBefore(wrap, img);
          wrap.appendChild(img);
        }
        img.src = fb;
      };
      img.addEventListener('error', swapFallback, { once: true });
      if (img.complete && img.naturalWidth === 0) swapFallback();
    });

    // --- Tab 0: Radar des sorties ---
    root.querySelectorAll('[data-radar-u]').forEach(btn => {
      btn.onclick = () => {
        state.radarUniverse = btn.dataset.radarU || 'all';
        render();
      };
    });
    root.querySelectorAll('[data-radar-view]').forEach(btn => {
      btn.onclick = () => {
        state.radarView = btn.dataset.radarView === 'timeline' ? 'timeline' : 'universe';
        render();
      };
    });
    root.querySelectorAll('[data-radar-timeframe]').forEach(btn => {
      btn.onclick = () => {
        const tf = btn.dataset.radarTimeframe;
        state.radarTimeframe = (tf === 'past' || tf === 'all') ? tf : 'upcoming';
        render();
      };
    });
    if (el('wRadarOpenAddEventBtn')) {
      el('wRadarOpenAddEventBtn').onclick = () => {
        state.subTab = 'targets';
        state.showEventForm = true;
        render();
        requestAnimationFrame(() => {
          el('watchEventsSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          el('wEvTitle')?.focus();
        });
      };
    }
    if (el('wRadarExportIcsBtn')) {
      el('wRadarExportIcsBtn').onclick = () => downloadIcs(null);
    }
    root.querySelectorAll('[data-radar-month]').forEach(btn => {
      btn.onclick = () => {
        const ym = btn.dataset.radarMonth;
        state.radarView = 'timeline';
        render();
        requestAnimationFrame(() => {
          const targetEl = document.getElementById('radar-m-' + ym);
          if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          else showToast('Aucune sortie ce mois-ci avec ce filtre univers.');
        });
      };
    });
    root.querySelectorAll('[data-radar-add-u]').forEach(btn => {
      btn.onclick = (ev) => {
        if (ev) { ev.preventDefault(); ev.stopPropagation(); }
        const uKey = btn.dataset.radarAddU || 'Pokemon';
        state.subTab = 'targets';
        state.showEventForm = true;
        render();
        requestAnimationFrame(() => {
          el('watchEventsSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          if (el('wEvTcg')) el('wEvTcg').value = uKey;
          if (el('wEvType')) el('wEvType').value = 'release';
          if (el('wEvTitle')) el('wEvTitle').focus();
        });
      };
    });
    root.querySelectorAll('[data-radar-del-ev]').forEach(btn => {
      btn.onclick = async () => {
        try {
          const evToCancel = (state.overview?.events || []).find(x => Number(x.id) === Number(btn.dataset.radarDelEv));
          await cancelWatchEventReminders(evToCancel);
          state.overview = await callApi('delete_watch_event', Number(btn.dataset.radarDelEv));
          render();
          syncBadge(false);
          showToast('Date supprimée.');
        } catch (err) { showToast(err.message || err); }
      };
    });
    root.querySelectorAll('[data-radar-follow]').forEach(btn => {
      btn.onclick = async () => {
        const key = btn.dataset.radarFollow;
        const entry = radarEntries(ov).find(x => x.key === key);
        if (!entry) return;
        const existingEv = followedMap(ov)[key];
        try {
          if (existingEv) {
            await cancelWatchEventReminders(existingEv);
            state.overview = await callApi('delete_watch_event', existingEv.id);
            render();
            syncBadge(false);
            showToast('Rappel de sortie désactivé — notifications programmées annulées.');
          } else {
            const curCount = groupWatchTargets(ov?.targets || []).length + ((ov?.events || []).length);
            const maxFreeAlerts = window.TCGPro?.FREE_ALERT_LIMIT || 2;
            if (curCount >= maxFreeAlerts && window.TCGPro && !window.TCGPro.requireFeature('unlimited_alerts')) return;
            const presaleDt = entry.presale_date ? parseLocalYmdAt(entry.presale_date, 9, 0) : null;
            const usePresale = presaleDt && presaleDt.getTime() > Date.now();
            const targetDt = usePresale ? presaleDt : parseLocalYmdAt(entry.release_date, 9, 0);
            const minsLeft = (targetDt.getTime() - Date.now()) / 60000;
            let offsets = [10080, 1440, 60, 15].filter(o => minsLeft > o);
            if (!offsets.length) offsets = [15];
            const evType = usePresale ? 'presale' : 'release';
            state.overview = await callApi('save_watch_event', {
              title: entry.title,
              event_type: evType,
              tcg: entry.tcg,
              site_name: entry.source_name || '',
              url: entry.source_url || '',
              event_at: targetDt.toISOString(),
              remind_offsets: offsets.join(','),
              notes: ((entry.subtitle ? entry.subtitle + ' · ' : '') + 'Heure indicative 9h').slice(0, 300),
              release_key: entry.key,
            });
            const savedEv = findWatchEventInOverview(state.overview, { release_key: entry.key, title: entry.title, event_at: targetDt.toISOString() });
            const schedOk = savedEv ? await scheduleWatchEventReminders(savedEv) : false;
            render();
            syncBadge(false);
            showToast(schedOk
              ? 'Rappel programmé sur le téléphone — il sonnera même écran éteint.'
              : 'Rappel enregistré — activez les notifications pour le recevoir écran éteint.');
          }
        } catch (err) { showToast('Erreur rappel : ' + (err.message || err)); }
      };
    });
    root.querySelectorAll('[data-radar-stock]').forEach(btn => {
      btn.onclick = () => {
        const key = btn.dataset.radarStock;
        const entry = radarEntries(ov).find(x => x.key === key);
        if (!entry) return;
        let benchId = btn.dataset.bench || '';
        let prodLabel = btn.dataset.prodLabel || '';
        if (!benchId && Array.isArray(entry.products)) {
          const withBench = entry.products.find(p => p && p.bench);
          if (withBench) {
            benchId = withBench.bench;
            if (!prodLabel) prodLabel = withBench.label || '';
          }
        }
        const defShops = curatedSearchShopsForEntry(ov, entry, entry.title).filter(s => s.autoCapable).slice(0, 6).map(s => s.id);
        state.preorderModal = { key: entry.key, benchId, prodLabel, url: '', selectedSites: defShops };
        state.preorderExpandedShops = false;
        render();
      };
    });

    if (state.preorderModal && el('wPreorderBackdrop')) {
      const closePreModal = () => { state.preorderModal = null; state.preorderExpandedShops = false; render(); };
      if (el('wPreorderCloseBtn')) el('wPreorderCloseBtn').onclick = closePreModal;
      if (el('wPreMoreShopsBtn')) {
        el('wPreMoreShopsBtn').onclick = () => { state.preorderExpandedShops = true; render(); };
      }
      root.querySelectorAll('[data-pre-site]').forEach(btn => {
        btn.onclick = () => {
          const sid = btn.dataset.preSite;
          const mEntry = radarEntries(ov).find(x => x.key === state.preorderModal.key);
          const allIds = mEntry
            ? curatedSearchShopsForEntry(ov, mEntry, mEntry.title).filter(s => s.autoCapable).map(s => s.id)
            : [];
          const cur = Array.isArray(state.preorderModal.selectedSites) && state.preorderModal.selectedSites.length
            ? state.preorderModal.selectedSites.slice()
            : allIds.slice(0, 6);
          const idx = cur.indexOf(sid);
          if (idx >= 0) {
            if (cur.length <= 1) { showToast('Gardez au moins une boutique sélectionnée.'); return; }
            cur.splice(idx, 1);
          } else {
            cur.push(sid);
          }
          state.preorderModal.selectedSites = cur;
          render();
        };
      });
      el('wPreorderBackdrop').onclick = ev => { if (ev.target === el('wPreorderBackdrop')) closePreModal(); };

      const pMsrp = el('wPreMsrp');
      const pMax = el('wPreMax');
      const pCapTxt = el('wPreCapTxt');
      const pUrl = el('wPreUrl');
      const pHint = el('wPreUrlHint');
      const pNameInp = el('wPreName');

      const refreshPreCap = () => {
        const m = parseFloat(pMsrp?.value || '0') || 0;
        const c = Math.round(m * 120) / 100;
        if (pCapTxt) pCapTxt.textContent = m > 0 ? `max +20 % : ${fmtEur(c)}` : 'max +20 %';
        if (state.preorderModal) state.preorderModal.msrpEur = m;
      };
      if (pMsrp) {
        pMsrp.oninput = () => {
          const m = parseFloat(pMsrp.value || '0') || 0;
          if (pMax && m > 0) pMax.value = (Math.round(m * 120) / 100).toFixed(2);
          refreshPreCap();
        };
      }
      if (pMax) {
        pMax.oninput = () => {
          if (state.preorderModal) state.preorderModal.maxPriceEur = parseFloat(pMax.value || '0') || 0;
        };
      }
      if (pUrl && pHint) {
        pUrl.oninput = () => {
          if (state.preorderModal) state.preorderModal.url = pUrl.value;
          if (!pUrl.value.trim()) {
            pHint.textContent = 'Dès qu’une précommande ou mise en ligne ouvre sous votre tarif acceptable, une alerte push part immédiatement.';
            return;
          }
          const r = matchSiteLocal(pUrl.value);
          if (r.error) pHint.textContent = r.error;
          else if (r.site) pHint.textContent = `Site vérifié ≤ +20 % PPC : ${r.site.name} (${r.site.typical_markup})`;
          else pHint.textContent = `Domaine personnalisé (${r.host}) — alerte filtrée sous votre plafond.`;
        };
      }

      root.querySelectorAll('[data-pre-prod]').forEach(btn => {
        btn.onclick = () => {
          const mEntry = radarEntries(ov).find(x => x.key === state.preorderModal.key);
          state.preorderModal.prodLabel = btn.dataset.preProd || '';
          state.preorderModal.benchId = btn.dataset.preBench || '';
          const nm = parseFloat(btn.dataset.preMsrp || '0');
          if (nm > 0) {
            state.preorderModal.msrpEur = nm;
            state.preorderModal.maxPriceEur = Math.round(nm * 120) / 100;
          }
          if (pNameInp && mEntry) pNameInp.value = `${mEntry.title} — ${state.preorderModal.prodLabel}`;
          render();
        };
      });

      root.querySelectorAll('[data-pre-pct]').forEach(btn => {
        btn.onclick = () => {
          const pct = parseFloat(btn.dataset.prePct || '20');
          const m = parseFloat(pMsrp?.value || '0') || 0;
          if (state.preorderModal) state.preorderModal.pct = pct;
          if (m > 0 && pMax) {
            const v = (Math.round(m * (100 + pct)) / 100);
            pMax.value = v.toFixed(2);
            if (state.preorderModal) state.preorderModal.maxPriceEur = v;
          }
          root.querySelectorAll('[data-pre-pct]').forEach(x => x.classList.remove('active'));
          btn.classList.add('active');
        };
      });

      if (el('wPreAutoWatchBtn')) {
        el('wPreAutoWatchBtn').onclick = async () => {
          const mEntry = radarEntries(ov).find(x => x.key === state.preorderModal.key);
          if (!mEntry) return;
          const curCount = ((ov?.targets || []).length) + ((ov?.events || []).length);
          const maxFreeAlerts = window.TCGPro?.FREE_ALERT_LIMIT || 2;
          if (curCount >= maxFreeAlerts && window.TCGPro && !window.TCGPro.requireFeature('unlimited_alerts')) return;
          const btn = el('wPreAutoWatchBtn');
          btn.disabled = true;
          try {
            const selIds = state.preorderModal.selectedSites || [];
            state.overview = await callApi('watch_release_bundle', {
              name: pNameInp?.value || mEntry.title,
              search_query: mEntry.title,
              kind: daysLeft(mEntry) >= 0 ? 'preorder' : (mEntry.kind === 'evenement' ? 'ticket' : 'product'),
              tcg: mEntry.tcg,
              msrp_eur: parseFloat(pMsrp?.value || '0'),
              max_price_eur: parseFloat(pMax?.value || '0'),
              interval_sec: parseInt(el('wPreInterval')?.value || '300', 10),
              release_key: mEntry.key,
              site_ids: selIds,
            });
            state.preorderModal = null;
            state.preorderExpandedShops = false;
            render();
            syncBadge(false);
            showToast(`Surveillance activée sur ${selIds.length || 6} boutiques !`);
          } catch (err) {
            btn.disabled = false;
            showToast('Erreur : ' + (err.message || err));
          }
        };
      }

      if (el('wPreorderForm')) {
        el('wPreorderForm').onsubmit = async ev => {
          ev.preventDefault();
          const mEntry = radarEntries(ov).find(x => x.key === state.preorderModal.key);
          if (!mEntry) return;
          const u = (pUrl?.value || '').trim();
          if (!u) {
            if (el('wPreAutoWatchBtn')) el('wPreAutoWatchBtn').click();
            return;
          }
          const curCount = ((ov?.targets || []).length) + ((ov?.events || []).length);
          const maxFreeAlerts = window.TCGPro?.FREE_ALERT_LIMIT || 2;
          if (curCount >= maxFreeAlerts && window.TCGPro && !window.TCGPro.requireFeature('unlimited_alerts')) return;
          try {
            state.overview = await callApi('save_watch_target', {
              name: pNameInp?.value || mEntry.title,
              kind: daysLeft(mEntry) >= 0 ? 'preorder' : (mEntry.kind === 'evenement' ? 'ticket' : 'product'),
              tcg: mEntry.tcg,
              msrp_eur: parseFloat(pMsrp?.value || '0'),
              max_price_eur: parseFloat(pMax?.value || '0'),
              interval_sec: parseInt(el('wPreInterval')?.value || '300', 10),
              url: u,
              release_key: mEntry.key,
            });
            if (state.preorderModal) state.preorderModal.url = '';
            render();
            syncBadge(false);
            showToast('Lien boutique ajouté à votre surveillance !');
          } catch (err) {
            showToast('Erreur : ' + (err.message || err));
          }
        };
      }

      root.querySelectorAll('[data-pre-check]').forEach(btn => {
        btn.onclick = async () => {
          btn.disabled = true;
          btn.textContent = '…';
          try {
            const res = await callApi('check_watch_target_now', Number(btn.dataset.preCheck));
            if (res && res.__error__) { showToast(res.__error__); return; }
            if (res && res.overview) state.overview = res.overview;
            render();
            syncBadge(true);
            showToast(res?.parsed?.message || 'Vérification terminée.');
          } catch (err) {
            showToast('Erreur : ' + (err.message || err));
          }
        };
      });
    }

    if (state.subTab === 'radar') {
      updateRadarFlipCountdowns();
      if (document.querySelector('[data-radar-cd]')) {
        state.radarTimer = setInterval(updateRadarFlipCountdowns, 1000);
      }
    }

    // --- Tab 1: Targets ---
    const benchSel = el('wTargetBench');
    const msrpInp = el('wTargetMsrp');
    const maxInp = el('wTargetMax');
    const capPrev = el('wCapPreview');
    const urlInp = el('wTargetUrl');
    const hintEl = el('wUrlDomainHint');

    const updateMsrpPreview = () => {
      const m = parseFloat(msrpInp?.value || '0') || 0;
      const cap = Math.round(m * 120) / 100;
      if (capPrev) capPrev.textContent = m > 0 ? `max +20% : ${fmtEur(cap)}` : 'max +20%';
    };
    if (benchSel) {
      benchSel.onchange = () => {
        const opt = benchSel.selectedOptions[0];
        if (!opt || !opt.dataset.msrp) return;
        const m = parseFloat(opt.dataset.msrp);
        if (msrpInp) msrpInp.value = m.toFixed(2);
        if (maxInp) maxInp.value = (Math.round(m * 120) / 100).toFixed(2);
        if (opt.dataset.tcg && el('wTargetTcg')) el('wTargetTcg').value = opt.dataset.tcg;
        if (opt.dataset.tcg === 'Billetterie' && el('wTargetKind')) el('wTargetKind').value = 'ticket';
        updateMsrpPreview();
      };
    }
    if (msrpInp) {
      msrpInp.oninput = () => {
        const m = parseFloat(msrpInp.value || '0') || 0;
        if (maxInp && m > 0) maxInp.value = (Math.round(m * 120) / 100).toFixed(2);
        updateMsrpPreview();
      };
    }
    if (urlInp && hintEl) {
      const checkUrlHint = () => {
        if (!urlInp.value.trim()) { hintEl.textContent = ''; return; }
        const r = matchSiteLocal(urlInp.value);
        if (r.error) hintEl.textContent = r.error;
        else if (r.site) hintEl.textContent = `Site vérifié ≤ +20 % PPC : ${r.site.name} (${r.site.typical_markup})`;
        else hintEl.textContent = `Domaine personnalisé (${r.host}) — vérifiez la fiabilité du vendeur.`;
      };
      urlInp.oninput = checkUrlHint;
      checkUrlHint();
    }

    if (state.subTab === 'targets' && state.pendingPreset) {
      const pre = state.pendingPreset;
      const tcgSel = el('wTargetTcg');
      if (pre.bench && benchSel && Array.from(benchSel.options).some(o => o.value === pre.bench)) {
        benchSel.value = pre.bench;
        benchSel.dispatchEvent(new Event('change'));
      }
      if (pre.tcg && tcgSel && Array.from(tcgSel.options).some(o => o.value === pre.tcg)) {
        tcgSel.value = pre.tcg;
      }
      if (pre._fromRadar) {
        pre._fromRadar = false;
        if (urlInp) urlInp.focus();
        showToast('Collez le lien produit d’un site vérifié (≤ +20 % PPC)');
      }
    }

    if (el('wToggleTargetFormBtn')) {
      el('wToggleTargetFormBtn').onclick = () => {
        state.showTargetForm = !state.showTargetForm;
        if (!state.showTargetForm) state.pendingPreset = null;
        render();
      };
    }
    if (el('wCancelTargetFormBtn')) {
      el('wCancelTargetFormBtn').onclick = () => {
        state.showTargetForm = false;
        state.pendingPreset = null;
        render();
      };
    }
    if (el('wToggleEventFormBtn')) {
      el('wToggleEventFormBtn').onclick = () => {
        state.showEventForm = !state.showEventForm;
        render();
      };
    }
    if (el('wQuickPollMinutesSelect')) {
      el('wQuickPollMinutesSelect').onchange = async e => {
        const newSec = parseInt(e.target.value || '300', 10);
        const curCfg = state.overview?.config || {};
        try {
          const saved = await callApi('save_watch_config', { ...curCfg, default_interval_sec: newSec });
          if (state.overview) state.overview.config = saved || { ...curCfg, default_interval_sec: newSec };
          ensureSilentAvailabilityPoll(newSec, curCfg.enabled !== false);
          render();
          showToast(`Vérification silencieuse réglée sur toutes les ${Math.round(newSec / 60)} min (notification uniquement si disponible).`);
        } catch (err) {
          showToast('Cadence mise à jour localement.');
        }
      };
    }
    ensureSilentAvailabilityPoll(Number(state.overview?.config?.default_interval_sec || 300), state.overview?.config?.enabled !== false);

    if (el('wCheckAllTargetsBtn')) {
      el('wCheckAllTargetsBtn').onclick = async () => {
        const list = (state.overview?.targets || []).filter(t => t.active);
        if (!list.length) { showToast('Aucune boutique active à vérifier.'); return; }
        const btn = el('wCheckAllTargetsBtn');
        if (btn) { btn.disabled = true; btn.textContent = `Vérification (0/${list.length})…`; }
        let okCount = 0;
        let lastOv = state.overview;
        for (let i = 0; i < list.length; i++) {
          if (btn) btn.textContent = `Vérification (${i + 1}/${list.length})…`;
          try {
            const res = await callApi('check_watch_target_now', list[i].id);
            if (res && res.overview) lastOv = res.overview;
            if (res && res.alerted) okCount++;
          } catch (e) {}
        }
        state.overview = lastOv;
        render();
        syncBadge(okCount > 0);
        showToast(okCount ? `${okCount} alerte(s) prix juste trouvée(s) !` : `${list.length} boutique(s) vérifiée(s).`);
      };
    }

    const browseBtn = el('wBrowseSitesJumpBtn');
    if (browseBtn) browseBtn.onclick = () => { state.subTab = 'sites'; render(); };

    if (el('wTargetTcg')) {
      el('wTargetTcg').onchange = () => {
        state.formTcg = el('wTargetTcg').value || 'Pokemon';
        const shops = curatedSearchShopsForEntry(ov, { tcg: state.formTcg, title: '' }, '').filter(s => s.autoCapable);
        state.formSites = shops.slice(0, 6).map(s => s.id);
        render();
      };
    }

    root.querySelectorAll('[data-form-site]').forEach(btn => {
      btn.onclick = () => {
        const sid = btn.dataset.formSite;
        const shops = curatedSearchShopsForEntry(ov, { tcg: state.formTcg || 'Pokemon', title: '' }, '').filter(s => s.autoCapable);
        const cur = Array.isArray(state.formSites) && state.formSites.length ? state.formSites.slice() : shops.slice(0, 6).map(s => s.id);
        const idx = cur.indexOf(sid);
        if (idx >= 0) {
          if (cur.length <= 1) { showToast('Gardez au moins une boutique.'); return; }
          cur.splice(idx, 1);
        } else {
          cur.push(sid);
        }
        state.formSites = cur;
        render();
      };
    });

    const targetForm = el('watchAddTargetForm');
    if (targetForm) {
      targetForm.onsubmit = async ev => {
        ev.preventDefault();
        const manualUrl = (el('wTargetUrl')?.value || '').trim();
        const prodName = el('wTargetName')?.value || '';
        const prodTcg = el('wTargetTcg')?.value || 'Pokemon';
        const prodKind = el('wTargetKind')?.value || 'product';
        const msrpVal = parseFloat(el('wTargetMsrp')?.value || '0');
        const maxVal = parseFloat(el('wTargetMax')?.value || '0');
        const intVal = parseInt(el('wTargetInterval')?.value || '300', 10);
        const curCount = ((ov?.targets || []).length) + ((ov?.events || []).length);
        const maxFreeAlerts = window.TCGPro?.FREE_ALERT_LIMIT || 2;
        if (curCount >= maxFreeAlerts && window.TCGPro && !window.TCGPro.requireFeature('unlimited_alerts')) return;
        try {
          if (manualUrl) {
            state.overview = await callApi('save_watch_target', {
              name: prodName,
              kind: prodKind,
              tcg: prodTcg,
              msrp_eur: msrpVal,
              max_price_eur: maxVal,
              interval_sec: intVal,
              url: manualUrl,
              release_key: state.pendingPreset?.release_key || '',
            });
            showToast('Surveillance activée sur ce lien !');
          } else {
            const shops = curatedSearchShopsForEntry(ov, { tcg: prodTcg, title: prodName }, prodName).filter(s => s.autoCapable);
            const selIds = Array.isArray(state.formSites) && state.formSites.length
              ? state.formSites.filter(id => shops.some(s => s.id === id))
              : shops.slice(0, 6).map(s => s.id);
            state.overview = await callApi('watch_release_bundle', {
              name: prodName,
              search_query: prodName,
              kind: prodKind,
              tcg: prodTcg,
              msrp_eur: msrpVal,
              max_price_eur: maxVal,
              interval_sec: intVal,
              release_key: state.pendingPreset?.release_key || '',
              site_ids: selIds,
            });
            showToast(`Surveillance multi-boutiques activée (${selIds.length || 6} sites) !`);
          }
          state.pendingPreset = null;
          state.formSites = null;
          state.showTargetForm = false;
          render();
          syncBadge(false);
        } catch (err) {
          showToast('Erreur : ' + (err.message || err));
        }
      };
    }

    root.querySelectorAll('[data-check-group]').forEach(btn => {
      btn.onclick = async () => {
        const ids = String(btn.dataset.checkGroup || '').split(',').map(Number).filter(Boolean);
        if (!ids.length) return;
        btn.disabled = true;
        btn.textContent = 'Vérification…';
        let okCount = 0;
        let lastOv = state.overview;
        for (let i = 0; i < ids.length; i++) {
          if (ids.length > 1) btn.textContent = `${i + 1}/${ids.length}…`;
          try {
            const res = await callApi('check_watch_target_now', ids[i]);
            if (res && res.overview) lastOv = res.overview;
            if (res && res.alerted) okCount++;
          } catch (e) {}
        }
        state.overview = lastOv;
        render();
        syncBadge(okCount > 0);
        showToast(okCount ? `${okCount} offre(s) à prix juste trouvée(s) !` : `${ids.length} boutique(s) vérifiée(s).`);
      };
    });

    root.querySelectorAll('[data-toggle-group]').forEach(btn => {
      btn.onclick = async () => {
        const ids = String(btn.dataset.toggleGroup || '').split(',').map(Number).filter(Boolean);
        const nextAct = btn.dataset.nextActive === '1';
        let lastOv = state.overview;
        for (const id of ids) {
          try { lastOv = await callApi('toggle_watch_target', id, nextAct); } catch (e) {}
        }
        state.overview = lastOv;
        render();
      };
    });

    root.querySelectorAll('[data-del-group]').forEach(btn => {
      btn.onclick = async () => {
        const ids = String(btn.dataset.delGroup || '').split(',').map(Number).filter(Boolean);
        let lastOv = state.overview;
        for (const id of ids) {
          try { lastOv = await callApi('delete_watch_target', id); } catch (e) {}
        }
        state.overview = lastOv;
        render();
        syncBadge(false);
        showToast('Surveillance supprimée.');
      };
    });

    root.querySelectorAll('[data-check-target]').forEach(btn => {
      btn.onclick = async () => {
        btn.disabled = true;
        const oldTxt = btn.textContent;
        btn.textContent = 'Vérification…';
        try {
          const res = await callApi('check_watch_target_now', Number(btn.dataset.checkTarget));
          if (res && res.__error__) { showToast(res.__error__); return; }
          if (res && res.overview) state.overview = res.overview;
          render();
          syncBadge(false);
          if (res?.alerted) showToast('Article en stock dans le plafond +20 % — lien prêt !');
          else showToast(res?.parsed?.message || 'Contrôle effectué.');
        } catch (err) {
          showToast('Contrôle impossible : ' + (err.message || err));
        } finally {
          btn.disabled = false;
          btn.textContent = oldTxt;
        }
      };
    });

    root.querySelectorAll('[data-toggle-target]').forEach(btn => {
      btn.onclick = async () => {
        try {
          state.overview = await callApi('toggle_watch_target', Number(btn.dataset.toggleTarget), btn.dataset.nextActive === '1');
          render();
        } catch (err) { showToast(err.message || err); }
      };
    });

    root.querySelectorAll('[data-del-target]').forEach(btn => {
      btn.onclick = async () => {
        try {
          state.overview = await callApi('delete_watch_target', Number(btn.dataset.delTarget));
          render();
          showToast('Surveillance supprimée.');
        } catch (err) { showToast(err.message || err); }
      };
    });

    if (el('wMarkReadBtn')) {
      el('wMarkReadBtn').onclick = async () => {
        try {
          if (state.sessionNewAlertIds) state.sessionNewAlertIds.clear();
          state.overview = await callApi('mark_watch_alerts_read');
          updateBadgesDom(0);
          render();
          showToast('Toutes les alertes ont été marquées comme lues.');
        } catch (err) { showToast(err.message || err); }
      };
    }

    // --- Tab 2: Events & ICS ---
    root.querySelectorAll('[data-ev-preset]').forEach(btn => {
      btn.onclick = () => {
        const k = btn.dataset.evPreset;
        const d = new Date();
        if (k === 'queue') {
          d.setMinutes(d.getMinutes() + 30);
          if (el('wEvType')) el('wEvType').value = 'queue';
          if (el('wEvTitle')) el('wEvTitle').value = 'Ouverture File Virtuelle — Billetterie / Drop';
          if (el('wEvNotes')) el('wEvNotes').value = '1 seul onglet, session déjà connectée à T-15 min.';
        } else if (k === 'presale') {
          d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0);
          if (el('wEvType')) el('wEvType').value = 'presale';
          if (el('wEvTitle')) el('wEvTitle').value = 'Prévente Coffret Pokémon (PPC officiel)';
          if (el('wEvNotes')) el('wEvNotes').value = 'Vérifier « Vendu par l’enseigne » avant paiement.';
        } else {
          d.setDate(d.getDate() + 2); d.setHours(10, 0, 0, 0);
          if (el('wEvType')) el('wEvType').value = 'raffle';
          if (el('wEvTitle')) el('wEvTitle').value = 'Inscription Tirage au Sort / Invitation';
          if (el('wEvNotes')) el('wEvNotes').value = 'Surveiller la boîte mail après clôture du tirage.';
        }
        const pad = n => String(n).padStart(2, '0');
        if (el('wEvAt')) {
          el('wEvAt').value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
        }
      };
    });

    const evForm = el('watchAddEventForm');
    if (evForm) {
      evForm.onsubmit = async ev => {
        ev.preventDefault();
        const curCount = groupWatchTargets(state.overview?.targets || []).length + ((state.overview?.events || []).length);
        const maxFreeAlerts = window.TCGPro?.FREE_ALERT_LIMIT || 2;
        if (curCount >= maxFreeAlerts && window.TCGPro && !window.TCGPro.requireFeature('unlimited_alerts')) return;
        try {
          const dtVal = el('wEvAt')?.value;
          const iso = dtVal ? new Date(dtVal).toISOString() : '';
          const offsets = Array.from(root.querySelectorAll('.wEvOff:checked')).map(c => c.value).join(',') || '15';
          const evTitle = el('wEvTitle')?.value || '';
          state.overview = await callApi('save_watch_event', {
            title: evTitle,
            event_type: el('wEvType')?.value || 'release',
            tcg: el('wEvTcg')?.value || 'Pokemon',
            site_name: el('wEvSite')?.value || '',
            url: el('wEvUrl')?.value || '',
            event_at: iso,
            remind_offsets: offsets,
            notes: el('wEvNotes')?.value || '',
          });
          const savedEv2 = findWatchEventInOverview(state.overview, { title: evTitle, event_at: iso });
          const schedOk2 = savedEv2 ? await scheduleWatchEventReminders(savedEv2) : false;
          state.showEventForm = false;
          render();
          showToast(schedOk2
            ? 'Rappel programmé (J-1 / H-1 / T-15 min) — il sonnera même écran éteint.'
            : 'Rappel enregistré — activez les notifications pour le recevoir écran éteint.');
        } catch (err) { showToast('Erreur date : ' + (err.message || err)); }
      };
    }

    if (el('wExportAllIcsBtn')) el('wExportAllIcsBtn').onclick = () => downloadIcs(null);
    root.querySelectorAll('[data-ics-event]').forEach(b => { b.onclick = () => downloadIcs(Number(b.dataset.icsEvent)); });
    root.querySelectorAll('[data-del-event]').forEach(b => {
      b.onclick = async () => {
        try {
          const evToCancel2 = (state.overview?.events || []).find(x => Number(x.id) === Number(b.dataset.delEvent));
          await cancelWatchEventReminders(evToCancel2);
          state.overview = await callApi('delete_watch_event', Number(b.dataset.delEvent));
          render();
        } catch (err) { showToast(err.message || err); }
      };
    });

    if (state.countdownTimer) clearInterval(state.countdownTimer);
    if (document.querySelector('[data-watch-countdown]')) {
      state.countdownTimer = setInterval(updateDomCountdowns, 30000);
    }

    // --- Tab 3: Sites ---
    if (el('wSiteSearch')) {
      el('wSiteSearch').oninput = e => {
        state.siteQuery = e.target.value;
        // Mise à jour chirurgicale de la liste uniquement — même raison que le restock :
        // le render complet faisait sauter le clavier Android à chaque frappe.
        const listBox = el('wSiteListContainer');
        if (listBox) {
          listBox.innerHTML = renderSiteCardsListHtml(state.overview || ov) || '<p class="small muted">Aucune boutique ne correspond à ce filtre.</p>';
          bindSiteCardActions(listBox);
        }
      };
    }
    root.querySelectorAll('[data-site-cat]').forEach(b => {
      b.onclick = () => { state.siteFilter = b.dataset.siteCat; render(); };
    });
    bindSiteCardActions(root);

    // --- Tab 4: Push & Conseils ---
    const enNotifBtn = el('wEnableNativeNotifBtn');
    if (enNotifBtn) {
      enNotifBtn.onclick = async () => {
        const st = await ensureLocalNotifPermission();
        if (st === 'granted') {
          showToast('Notifications activées — vous serez prévenu de chaque alerte.');
          fireLocalDeviceNotification({ title: 'TCG Quant — notifications activées', message: 'Vous recevrez les alertes prix, restocks et sorties ici.', url: '' }, state.overview?.config || {});
          render();
        } else if (st === 'denied') {
          showToast('Permission refusée : autorisez les notifications dans les réglages Android.');
        }
      };
    }
    const testNotifBtn = el('wTestNativeNotifBtn');
    if (testNotifBtn) {
      testNotifBtn.onclick = () => {
        fireLocalDeviceNotification({ title: 'Test TCG Quant', message: 'Si vous voyez cette notification, tout est opérationnel.', url: '' }, state.overview?.config || {});
      };
    }
    refreshNotifPermState();

    const provSel = el('wPushProvider');
    if (provSel) {
      provSel.onchange = () => {
        const p = provSel.value;
        if (el('wNtfyGroup')) el('wNtfyGroup').hidden = p !== 'ntfy';
        if (el('wWebhookGroup')) el('wWebhookGroup').hidden = !(p === 'discord' || p === 'webhook');
        if (el('wPushoverGroup')) el('wPushoverGroup').hidden = p !== 'pushover';
      };
    }
    if (el('wGenTopicBtn')) {
      el('wGenTopicBtn').onclick = () => {
        const rand = Math.random().toString(36).slice(2, 10);
        if (el('wNtfyTopic')) el('wNtfyTopic').value = `tcgquant-${rand}`;
      };
    }

    const collectConfigPayload = () => ({
      push_provider: el('wPushProvider')?.value || 'local',
      default_interval_sec: parseInt(el('wDefInterval')?.value || '300', 10),
      ntfy_topic: el('wNtfyTopic')?.value || '',
      ntfy_server: el('wNtfyServer')?.value || 'https://ntfy.sh',
      webhook_url: el('wWebhookUrl')?.value || '',
      pushover_user: el('wPushoverUser')?.value || '',
      pushover_token: el('wPushoverToken')?.value || '',
      enabled: Boolean(el('wEnabledCheck')?.checked),
      strict_20pct_only: Boolean(el('wStrict20Check')?.checked),
      strict_curated_sites: Boolean(el('wStrictSitesCheck')?.checked),
      browser_notify: Boolean(el('wBrowserNotifyCheck')?.checked),
      sound_alert: Boolean(el('wSoundCheck')?.checked),
    });

    if (el('watchConfigForm')) {
      el('watchConfigForm').onsubmit = async ev => {
        ev.preventDefault();
        try {
          if (el('wBrowserNotifyCheck')?.checked && 'Notification' in window && Notification.permission === 'default') {
            try { await Notification.requestPermission(); } catch (e) {}
          }
          const cfgSaved = await callApi('save_watch_config', collectConfigPayload());
          if (state.overview) state.overview.config = cfgSaved;
          render();
          showToast('Configuration de surveillance et push enregistrée.');
        } catch (err) { showToast('Erreur config : ' + (err.message || err)); }
      };
    }
    if (el('wTestPushBtn')) {
      el('wTestPushBtn').onclick = async () => {
        try {
          if (el('wBrowserNotifyCheck')?.checked && 'Notification' in window && Notification.permission === 'default') {
            try { await Notification.requestPermission(); } catch (e) {}
          }
          const cfgSaved = await callApi('save_watch_config', collectConfigPayload());
          if (state.overview) state.overview.config = cfgSaved;
          const res = await callApi('test_watch_push');
          if (res && res.__error__) { showToast(res.__error__); return; }
          if (res && res.overview) state.overview = res.overview;
          render();
          syncBadge(false);
          const topA = (state.overview?.alerts || [])[0];
          if (topA) fireLocalDeviceNotification(topA, state.overview?.config || {});
          else showToast(res?.detail || 'Push de test envoyé.');
        } catch (err) { showToast('Échec test push : ' + (err.message || err)); }
      };
    }

    root.querySelectorAll('[data-watch-chk]').forEach(cb => {
      cb.onchange = () => {
        const chk = loadChecklist();
        chk[cb.dataset.watchChk] = Boolean(cb.checked);
        saveChecklist(chk);
        render();
      };
    });
    if (el('wResetChecklistBtn')) {
      el('wResetChecklistBtn').onclick = () => { saveChecklist({}); render(); };
    }
  }

  function openSitePreset(site) {
    const isAuto = site && RADAR_SHOP_SEARCH_SPECS.some(sp => sp.id === site.id && sp.id !== 'ultrajeux');
    state.pendingPreset = site ? Object.assign({}, site, { auto: isAuto }) : null;
    if (isAuto) state.formSites = [site.id];
    state.showTargetForm = true;
    state.subTab = 'targets';
    render();
  }

  function updateBadgesDom(unreadCount) {
    const n = Math.max(0, Number(unreadCount || 0));
    [el('navWatchBadge'), el('headerWatchBadge')].forEach(b => {
      if (!b) return;
      b.textContent = n > 0 ? String(n) : '';
      b.hidden = n <= 0;
    });
  }

  async function refresh(opts = {}) {
    state.loading = true;
    try {
      const watchView = document.querySelector('section[data-view="watch"]');
      const shouldMarkSeen = Boolean(opts.markSeen || (watchView && !watchView.hidden));
      let ov = await callApi('get_watch_overview');
      if (ov && !ov.__error__) {
        const unreadNow = Number(ov.unread_count || 0);
        if (shouldMarkSeen && unreadNow > 0) {
          const freshIds = (ov.alerts || []).filter(a => a && !a.read).map(a => a.id);
          freshIds.forEach(id => state.sessionNewAlertIds.add(id));
          try {
            const cleared = await callApi('mark_watch_alerts_read');
            if (cleared && !cleared.__error__) ov = cleared;
            else ov.unread_count = 0;
          } catch (e) {
            ov.unread_count = 0;
          }
        }
        state.overview = ov;
        const topAlert = (ov.alerts || [])[0];
        if (topAlert) state.lastKnownAlertId = Math.max(state.lastKnownAlertId || 0, topAlert.id);
        state.initializedAlerts = true;
        try {
          const snap = await callApi('get_collection');
          const items = (snap && snap.items) || [];
          state.priceTargets = items.filter(c => c && (c.record_kind === 'watch' || c.status === 'watch') && Number(c.target_price || 0) > 0);
        } catch (e) {
          state.priceTargets = state.priceTargets || [];
        }
        render();
        updateBadgesDom(Number(ov.unread_count || 0));
        refreshNotifPermState();
      } else {
        state.overview = state.overview || loadLocalWatchOverview();
        render();
        updateBadgesDom(Number(state.overview?.unread_count || 0));
      }
    } catch (err) {
      state.overview = state.overview || loadLocalWatchOverview();
      render();
    } finally {
      state.loading = false;
    }
  }

  async function syncBadge(notifyOnNew = true) {
    try {
      const ov = await callApi('get_watch_overview');
      if (!ov || ov.__error__) return;
      state.overview = ov;
      const unread = Number(ov.unread_count || 0);
      updateBadgesDom(unread);
      const newest = (ov.alerts || [])[0];
      if (newest) {
        if (state.initializedAlerts && notifyOnNew && newest.id > (state.lastKnownAlertId || 0) && !newest.read) {
          try { window.TCGPro?.funnel?.('watch_alert_fired', { kind: String(newest.kind || newest.type || '') }); } catch (e) {}
          fireLocalDeviceNotification(newest, ov.config);
        }
        state.lastKnownAlertId = Math.max(state.lastKnownAlertId || 0, newest.id);
      }
      state.initializedAlerts = true;
      // La veille tourne dès que l'app est ouverte (pas seulement sur la page Surveillance)
      ensureSilentAvailabilityPoll(Number(ov.config?.default_interval_sec || 300), ov.config?.enabled !== false);
    } catch (e) {}
  }

  window.TCGWatch = {
    refresh,
    syncBadge,
    openSitePreset,
    notify: (alertObj) => {
      fireLocalDeviceNotification(alertObj, state.overview?.config || {});
      const aid = Number(alertObj && alertObj.id);
      if (Number.isFinite(aid) && aid > 0) state.lastKnownAlertId = Math.max(state.lastKnownAlertId || 0, aid);
    },
    requestNativeNotifications: ensureLocalNotifPermission,
  };
})();
