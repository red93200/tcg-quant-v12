// ═══════════════════════════════════════════════════════════════════════════
// TCG QUANT V12.5 — Design System Unifié & Grammaire Mobile Native V4
// Fichier : tcg_design_system.js
// Position : chargé juste après tcg_perf_cache.js, AVANT tous les modules métier
//            (tcg_catalog.js, tcg_scan.js, tcg_grading.js, tcg_seller_card.js,
//             tcg_watch.js, tcg_trade.js).
// Rôle :
//  1) Poser une seule identité visuelle sur les 5 piliers (Classeur, Catalogue,
//     Scanner, Gradation, Surveillance, Bourse d'échange) :
//     - Thème clair lumineux (#F7F9FC / cartes #FFFFFF élévation douce) + mode sombre cohérent
//     - Signature Océan → Cobalt (#034B72 → #1D4ED8) + Éventail Holo + *
//     - Un seul système d'icônes vectorielles SVG trait fin (window.TCGUi.icon)
//     - Composants transverses prêts à l'emploi : renderHero(), renderSegmented(),
//       renderEmptyState(), renderCardRow(), openBottomSheet(), toastUndo(), skeletonHtml(),
//       haptic(), shareOrDownloadPng(), mountMobileBottomNav().
//  2) Harmoniser automatiquement les vues existantes de tcg_ui.html et des modules
//     sans casser aucun ID DOM ni aucun test de régression.
// ═══════════════════════════════════════════════════════════════════════════
(function (root) {
  'use strict';

  if (root.TCGUi && root.TCGUi.version === 'ui-system-4.0') return;

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  // ── 1. Bibliothèque d'icônes vectorielles unifiée (zéro emoji dans l'UI) ────
  const ICONS = {
    collection: '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
    market:     '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17l5-5 4 3 7-8"/><path d="M16 7h4v4"/></svg>',
    scan:       '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/></svg>',
    trade:      '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h12l-3-3M17 17H5l3 3"/></svg>',
    grading:    '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12l3 5-9 11L3 9l3-5z"/><path d="M3 9h18M9 4l3 5 3-5"/></svg>',
    watch:      '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>',
    tools:      '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 4.5-9 4.5-9-4.5L12 3z"/><path d="M3 12l9 4.5 9-4.5M3 16.5L12 21l9-4.5"/></svg>',
    account:    '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>',
    plus:       '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    check:      '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l4.5 4.5L19 7.5"/></svg>',
    close:      '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    more:       '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/></svg>',
    search:     '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
    filter:     '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
    heart:      '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.5-9-9a5.2 5.2 0 0 1 9-3.3A5.2 5.2 0 0 1 21 11c-2 4.5-9 9-9 9z"/></svg>',
    trash:      '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
    copy:       '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    image:      '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-6 6-2.5-2.5L3 19"/></svg>',
    lock:       '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    external:   '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5h5v5M19 5l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>',
    chevron:    '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
    cash:       '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/></svg>',
    scale:      '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M7 20h10M5 8h14"/><path d="M5 8l-2 5h4l-2-5zM19 8l-2 5h4l-2-5z"/></svg>',
    table:      '<svg class="tq-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="6" width="9" height="12" rx="2"/><rect x="11.5" y="6" width="9" height="12" rx="2"/></svg>'
  };

  function icon(name, sizePx) {
    const svg = ICONS[name] || ICONS.sparkle;
    if (!sizePx) return svg;
    return svg.replace('<svg class="tq-ic"', `<svg class="tq-ic" style="width:${Number(sizePx)}px;height:${Number(sizePx)}px"`);
  }

  // Illustration signature TCG Quant (éventail 3 cartes + dégradé holo pastel + étoile *)
  function holoFanSvg(cls) {
    const uid = 'tqFan_' + Math.random().toString(36).slice(2, 7);
    return `
      <svg class="${esc(cls || 'tq-hero-fan')}" viewBox="0 0 132 108" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="${uid}" x1="20%" y1="6%" x2="82%" y2="96%">
            <stop offset="0%" stop-color="#FDE68A"/>
            <stop offset="48%" stop-color="#F9A8D4"/>
            <stop offset="100%" stop-color="#7DD3FC"/>
          </linearGradient>
        </defs>
        <g transform="rotate(-17 44 62)">
          <rect x="18" y="16" width="52" height="72" rx="9" fill="rgba(255,255,255,0.14)" stroke="rgba(255,255,255,0.42)" stroke-width="1.4"/>
        </g>
        <g transform="rotate(-5 62 56)">
          <rect x="38" y="13" width="52" height="72" rx="9" fill="rgba(255,255,255,0.22)" stroke="rgba(255,255,255,0.58)" stroke-width="1.5"/>
        </g>
        <g transform="rotate(10 82 54)">
          <rect x="57" y="14" width="54" height="74" rx="10" fill="url(#${uid})" stroke="rgba(255,255,255,0.92)" stroke-width="2"/>
          <path d="M84 41 L86.5 48.5 L94 51 L86.5 53.5 L84 61 L81.5 53.5 L74 51 L81.5 48.5 Z" fill="#FFFFFF"/>
        </g>
      </svg>`;
  }

  // ── 2. Styles globaux transverses (Tokens + Composants + Harmonisation 5 vues) ─
  function injectUnifiedDesignStyles() {
    if (document.getElementById('tcgUnifiedDesignSystemStyles')) return;
    const st = document.createElement('style');
    st.id = 'tcgUnifiedDesignSystemStyles';
    st.textContent = `
      /* ══ TOKENS DESIGN SYSTEM UNIFIÉS (SIGNATURE OCÉAN · COBALT · HOLO) ══ */
      :root {
        --tq-ocean-900: #033A5A;
        --tq-ocean-700: #034B72;
        --tq-cobalt-600: #1D4ED8;
        --tq-azure-500: #0284C7;
        --tq-azure-400: #1DA1E2;
        --tq-emerald-600: #059669;
        --tq-amber-600: #D97706;
        --tq-crimson-600: #DC2626;

        --tq-grad-hero: radial-gradient(circle at 86% 24%, rgba(125, 211, 252, 0.24) 0%, transparent 52%),
                        linear-gradient(132deg, #034B72 0%, #055F94 50%, #1D4ED8 100%);
        --tq-grad-cta:  linear-gradient(180deg, #1DA1E2 0%, #0284C7 58%, #0369A1 100%);
        --tq-grad-ok:   linear-gradient(180deg, #10B981 0%, #059669 60%, #047857 100%);

        --tq-r-sm: 10px;
        --tq-r-md: 16px;
        --tq-r-lg: 22px;
        --tq-r-sheet: 24px;
        --tq-r-pill: 999px;

        --tq-elev-1: 0 2px 10px rgba(15, 23, 42, 0.05);
        --tq-elev-2: 0 10px 26px rgba(15, 23, 42, 0.12);
        --tq-elev-3: 0 24px 64px rgba(8, 12, 24, 0.44);
        --tq-elev-cta: 0 8px 20px rgba(2, 132, 199, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.34);
        --tq-hairline: color-mix(in srgb, var(--line, #E2E8F0) 85%, transparent);
        --tq-ease: cubic-bezier(0.22, 1, 0.36, 1);
      }

      .tq-ic {
        width: 19px;
        height: 19px;
        fill: none;
        stroke: currentColor;
        stroke-width: 1.9;
        stroke-linecap: round;
        stroke-linejoin: round;
        flex-shrink: 0;
      }

      .mono,
      [data-price],
      .tcg-pokedex-price-tag,
      .watch-price-box strong,
      .slab-big-grade {
        font-variant-numeric: tabular-nums;
      }

      button,
      [role="button"] {
        -webkit-tap-highlight-color: transparent;
        transition: transform 0.12s var(--tq-ease), background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease, opacity 0.15s ease;
      }
      button:active:not(:disabled),
      [role="button"]:active:not([aria-disabled="true"]) {
        transform: scale(0.975);
      }

      /* ══ COMPOSANTS TRANSVERSES : HERO, FEUILLE, SEGMENTÉ, CTA, ÉTAT VIDE ══ */
      .tq-hero {
        position: relative;
        overflow: hidden;
        border-radius: var(--tq-r-lg);
        padding: 16px 16px 28px;
        color: #FFFFFF;
        background: var(--tq-grad-hero);
        box-shadow: 0 12px 28px rgba(3, 75, 114, 0.22);
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .tq-hero-fan {
        position: absolute;
        right: 10px;
        top: 10px;
        width: 108px;
        height: 88px;
        pointer-events: none;
        opacity: 0.94;
        filter: drop-shadow(0 8px 16px rgba(3, 18, 42, 0.32));
      }
      .tq-hero-eyebrow {
        font-size: 10.5px;
        font-weight: 800;
        letter-spacing: 1.15px;
        text-transform: uppercase;
        color: rgba(224, 242, 254, 0.86);
      }
      .tq-hero-title {
        margin: 0;
        font-size: 20px;
        font-weight: 900;
        line-height: 1.18;
        letter-spacing: -0.3px;
        color: #FFFFFF;
        padding-right: 78px;
      }
      .tq-hero-sub {
        margin: 0;
        font-size: 12.5px;
        line-height: 1.35;
        color: rgba(224, 242, 254, 0.88);
        padding-right: 78px;
      }
      .tq-sheet-surface {
        position: relative;
        z-index: 2;
        margin-top: -18px;
        padding: 14px 12px 8px;
        border-radius: var(--tq-r-sheet) var(--tq-r-sheet) 0 0;
        background: var(--bg, var(--panel, #F7F9FC));
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      /* Segmented Control pur (piste grise douce + pilule blanche élevée) */
      .tq-segmented {
        display: grid;
        grid-auto-flow: column;
        grid-auto-columns: 1fr;
        gap: 4px;
        padding: 4px;
        border-radius: 14px;
        background: color-mix(in srgb, var(--panel2, #EEF2F7) 92%, var(--line, #E2E8F0));
      }
      .tq-seg-btn {
        min-height: 44px;
        padding: 6px 10px;
        border-radius: 11px;
        border: 0;
        background: transparent;
        color: var(--muted, #64748B);
        font-size: 13px;
        font-weight: 750;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        cursor: pointer;
      }
      .tq-seg-btn.active {
        background: var(--panel, #FFFFFF);
        color: var(--text, #0F172A);
        font-weight: 850;
        box-shadow: 0 2px 10px rgba(15, 23, 42, 0.08);
      }

      /* CTA Azur Carbon & Boutons secondaires encadrés */
      .tq-cta-primary {
        min-height: 50px;
        padding: 10px 18px;
        border-radius: 14px;
        border: 0;
        background: var(--tq-grad-cta);
        color: #FFFFFF;
        font-size: 15px;
        font-weight: 800;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        box-shadow: var(--tq-elev-cta);
        cursor: pointer;
      }
      .tq-cta-primary.is-success {
        background: var(--tq-grad-ok);
        box-shadow: 0 8px 20px rgba(5, 150, 105, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.32);
      }
      .tq-btn-outlined {
        min-height: 48px;
        padding: 8px 14px;
        border-radius: 14px;
        border: 1px solid color-mix(in srgb, var(--line, #CBD5E1) 95%, #CBD5E1);
        background: var(--panel, #FFFFFF);
        color: var(--text, #0F172A);
        box-shadow: var(--tq-elev-1);
        font-size: 13.5px;
        font-weight: 750;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        cursor: pointer;
      }

      /* État vide illustré unifié */
      .tq-empty-card {
        padding: 28px 20px 24px;
        border-radius: 18px;
        background: var(--panel, #FFFFFF);
        border: 1px solid var(--tq-hairline);
        box-shadow: var(--tq-elev-1);
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        gap: 8px;
      }
      .tq-empty-art {
        width: 112px;
        height: 88px;
        padding: 6px;
        border-radius: 22px;
        background: radial-gradient(circle at 50% 50%, rgba(14, 165, 233, 0.14) 0%, rgba(29, 78, 216, 0.04) 68%, transparent 100%);
        display: grid;
        place-items: center;
      }
      .tq-empty-fan {
        width: 96px;
        height: 78px;
        filter: drop-shadow(0 8px 14px rgba(3, 75, 114, 0.18));
      }

      /* ══ HARMONISATION TRANSVERSE DES 5 VUES (FIN DE L'EFFET 4 APPS COLLÉES) ══ */
      /* 1. Surveillance / Watch : remplace les ombres néo-brutalistes décalées par l'élévation douce */
      .watch-hero {
        background: var(--tq-grad-hero) !important;
        color: #FFFFFF !important;
        border: 0 !important;
        border-radius: var(--tq-r-lg) !important;
        box-shadow: 0 12px 28px rgba(3, 75, 114, 0.22) !important;
      }
      .watch-hero * { color: #FFFFFF; }
      .watch-card,
      .watch-site-card,
      .radar-spotlight,
      .radar-toolbar,
      .radar-urow,
      .radar-tile,
      .radar-month-pill,
      .watch-stock-card,
      .watch-search-target-box {
        border: 1px solid var(--tq-hairline) !important;
        border-radius: var(--tq-r-md) !important;
        box-shadow: var(--tq-elev-1) !important;
      }
      .radar-tile:hover,
      .watch-card:hover {
        transform: translateY(-2px) !important;
        box-shadow: var(--tq-elev-2) !important;
      }

      /* 2. Gradation : surfaces arrondies & élévation unifiée */
      #gradingScienceReport,
      #gradingScienceReport .sub-card,
      #gradingSlabResult {
        border-radius: var(--tq-r-md) !important;
        box-shadow: var(--tq-elev-1) !important;
      }

      /* 3. Fiche Scanner : Bottom Sheet harmonisée */
      .tcg-pokedex-sheet {
        background: var(--panel, #FFFFFF) !important;
        color: var(--text, #0F172A) !important;
        border-top: 1px solid var(--tq-hairline) !important;
        border-radius: 26px 26px 0 0 !important;
        box-shadow: var(--tq-elev-3) !important;
      }
      .tcg-pokedex-sheet::before {
        content: '';
        display: block;
        width: 40px;
        height: 4px;
        border-radius: 999px;
        background: color-mix(in srgb, var(--muted, #64748b) 42%, transparent);
        margin: -4px auto 12px;
      }

      /* 4. Classeur & Vitrine : élévation douce et slots '+' tactiles */
      section[data-view="collection"] .panel,
      section[data-view="overview"] .panel,
      section[data-view="vault"] .panel,
      section[data-view="wishlist"] .panel {
        border-radius: var(--tq-r-md);
        box-shadow: var(--tq-elev-1);
      }

      /* ══ BOTTOM SHEETS UNIVERSELS (MOBILE SLIDE-UP / DESKTOP DIALOG) ══ */
      @keyframes tqSheetSlideUp {
        from { transform: translateY(34px); opacity: 0; }
        to { transform: translateY(0); opacity: 1; }
      }
      @keyframes tqFadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
      }
      .tq-sheet-backdrop {
        position: fixed;
        inset: 0;
        z-index: 10095;
        background: rgba(8, 12, 22, 0.74);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        animation: tqFadeIn 0.18s ease-out;
      }
      .tq-sheet-panel {
        width: min(640px, 100%);
        max-height: 90vh;
        background: var(--panel, #ffffff);
        color: var(--text, #0f172a);
        border: 1px solid var(--tq-hairline);
        border-radius: 24px;
        box-shadow: var(--tq-elev-3);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        animation: tqSheetSlideUp 0.24s var(--tq-ease);
      }
      .tq-sheet-handle {
        display: none;
        width: 40px;
        height: 4px;
        border-radius: 999px;
        background: color-mix(in srgb, var(--muted, #64748b) 44%, transparent);
        margin: 10px auto 2px;
        flex-shrink: 0;
      }
      .tq-sheet-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 10px;
        padding: 14px 18px 12px;
        border-bottom: 1px solid var(--line, rgba(148, 163, 184, 0.22));
      }
      .tq-sheet-body {
        padding: 14px 18px;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .tq-sheet-footer {
        padding: 12px 18px calc(14px + env(safe-area-inset-bottom, 0px));
        border-top: 1px solid var(--line, rgba(148, 163, 184, 0.22));
        background: color-mix(in srgb, var(--panel2, var(--panel)) 85%, transparent);
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        align-items: center;
      }

      /* ══ TOAST UNDO FLOTTANT ══ */
      .tq-undo-toast {
        position: fixed;
        left: 50%;
        bottom: calc(82px + env(safe-area-inset-bottom, 0px));
        transform: translateX(-50%);
        z-index: 10120;
        width: min(440px, calc(100vw - 24px));
        background: #0F172A;
        color: #F8FAFC;
        border: 1px solid rgba(125, 211, 252, 0.35);
        border-radius: 16px;
        padding: 10px 12px 12px;
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.42);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        overflow: hidden;
        animation: tqSheetSlideUp 0.2s var(--tq-ease);
      }
      .tq-undo-toast-btn {
        min-height: 36px;
        padding: 4px 14px;
        border-radius: 10px;
        border: 0;
        background: #0284C7;
        color: #FFFFFF;
        font-weight: 800;
        font-size: 12.5px;
        cursor: pointer;
        flex-shrink: 0;
      }
      .tq-undo-bar {
        position: absolute;
        left: 0;
        bottom: 0;
        height: 3px;
        background: linear-gradient(90deg, #38BDF8, #10B981);
        width: 100%;
        transform-origin: left center;
      }

      /* ══ SKELETON LOADERS ══ */
      @keyframes tqShimmer {
        0% { background-position: -220% 0; }
        100% { background-position: 220% 0; }
      }
      .tq-skel {
        border-radius: 10px;
        background: linear-gradient(90deg,
          var(--panel2, #e2e8f0) 25%,
          color-mix(in srgb, var(--panel, #ffffff) 65%, var(--panel2, #e2e8f0)) 50%,
          var(--panel2, #e2e8f0) 75%);
        background-size: 220% 100%;
        animation: tqShimmer 1.35s ease-in-out infinite;
      }
      .tq-skel-row {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px;
        border-radius: 14px;
        border: 1px solid var(--tq-hairline);
        background: var(--panel, #ffffff);
      }

      /* ══ ADAPTATIONS SMARTPHONE (<= 760px) ══ */
      @media (max-width: 760px) {
        .tq-sheet-backdrop,
        .radar-modal-backdrop {
          align-items: flex-end !important;
          padding: 0 !important;
        }
        .tq-sheet-panel,
        .radar-modal {
          width: 100% !important;
          max-width: 100% !important;
          max-height: 90vh !important;
          border-radius: 26px 26px 0 0 !important;
          border-left: 0 !important;
          border-right: 0 !important;
          border-bottom: 0 !important;
          box-shadow: var(--tq-elev-3) !important;
        }
        .tq-sheet-handle { display: block; }
        .radar-modal::before {
          content: '';
          display: block;
          width: 40px;
          height: 4px;
          border-radius: 999px;
          background: color-mix(in srgb, var(--muted, #64748b) 44%, transparent);
          margin: -6px auto 6px;
        }
        .watch-search-target-box p.small.muted,
        #watchLiveStockSection p.small.muted,
        #watchTargetsSection > .watch-action-bar p.small.muted {
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }
        input[type="text"],
        input[type="search"],
        input[type="number"],
        input[type="url"],
        select {
          font-size: 16px;
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .tq-sheet-backdrop,
        .tq-sheet-panel,
        .tq-undo-toast,
        .tq-skel {
          animation: none !important;
          transition: none !important;
        }
      }
    `;
    document.head.appendChild(st);
  }

  // ── 3. Générateurs de composants transverses (Hero, État vide, Bottom Sheet) ─
  function renderHeroHtml(opts) {
    opts = opts || {};
    return `
      <div class="tq-hero"${opts.id ? ` id="${esc(opts.id)}"` : ''}>
        ${holoFanSvg('tq-hero-fan')}
        ${opts.eyebrow ? `<div class="tq-hero-eyebrow">${esc(opts.eyebrow)}</div>` : ''}
        <h2 class="tq-hero-title">${esc(opts.title || '')}</h2>
        ${opts.subtitle ? `<p class="tq-hero-sub">${esc(opts.subtitle)}</p>` : ''}
        ${opts.extraHtml || ''}
      </div>
    `;
  }

  function renderEmptyStateHtml(opts) {
    opts = opts || {};
    return `
      <div class="tq-empty-card">
        <div class="tq-empty-art">${holoFanSvg('tq-empty-fan')}</div>
        <div style="font-size:16px;font-weight:850;color:var(--text)">${esc(opts.title || 'Aucun élément')}</div>
        ${opts.subtitle ? `<div class="small muted" style="max-width:270px;line-height:1.42">${esc(opts.subtitle)}</div>` : ''}
        ${opts.actionHtml || ''}
      </div>
    `;
  }

  // ── 4. Haptics natif Capacitor + fallback Vibration API ─────────────────────
  function haptic(kind) {
    const mode = String(kind || 'light').toLowerCase();
    try {
      const cap = root.Capacitor;
      const h = cap && cap.Plugins && cap.Plugins.Haptics;
      if (h) {
        if (mode === 'success' && typeof h.notification === 'function') {
          h.notification({ type: 'SUCCESS' }).catch(() => {});
          return true;
        }
        if (mode === 'warning' && typeof h.notification === 'function') {
          h.notification({ type: 'WARNING' }).catch(() => {});
          return true;
        }
        if (mode === 'error' && typeof h.notification === 'function') {
          h.notification({ type: 'ERROR' }).catch(() => {});
          return true;
        }
        if (typeof h.impact === 'function') {
          const styleMap = { light: 'LIGHT', medium: 'MEDIUM', heavy: 'HEAVY' };
          h.impact({ style: styleMap[mode] || 'LIGHT' }).catch(() => {});
          return true;
        }
      }
    } catch (e) {}
    try {
      if (navigator && typeof navigator.vibrate === 'function') {
        const msMap = { light: 10, medium: 18, heavy: 28, success: [14, 30, 18], warning: [24, 30, 24], error: [35, 35, 35] };
        navigator.vibrate(msMap[mode] || 12);
        return true;
      }
    } catch (e) {}
    return false;
  }

  // ── 5. Toast Undo Flottant ──────────────────────────────────────────────────
  let _undoTimer = null;
  function toastUndo(message, onUndo, durationMs) {
    const dur = Math.max(2000, Number(durationMs || 4500));
    const prev = document.getElementById('tcgUndoToast');
    if (prev) prev.remove();
    if (_undoTimer) { clearTimeout(_undoTimer); _undoTimer = null; }

    const bar = document.createElement('div');
    bar.id = 'tcgUndoToast';
    bar.className = 'tq-undo-toast';
    bar.setAttribute('role', 'status');
    bar.innerHTML = `
      <span style="font-size:13px;font-weight:700;line-height:1.3;flex:1;min-width:0">${esc(message)}</span>
      <button type="button" class="tq-undo-toast-btn" id="tcgUndoActionBtn">Annuler</button>
      <div class="tq-undo-bar" id="tcgUndoBarFill"></div>
    `;
    document.body.appendChild(bar);

    const fill = document.getElementById('tcgUndoBarFill');
    if (fill) {
      fill.style.transition = `transform ${dur}ms linear`;
      requestAnimationFrame(() => { fill.style.transform = 'scaleX(0)'; });
    }

    const dismiss = () => {
      if (_undoTimer) { clearTimeout(_undoTimer); _undoTimer = null; }
      if (bar.parentNode) bar.remove();
    };
    const btn = document.getElementById('tcgUndoActionBtn');
    if (btn) {
      btn.onclick = () => {
        dismiss();
        haptic('light');
        if (typeof onUndo === 'function') {
          try { onUndo(); } catch (e) {}
        }
      };
    }
    _undoTimer = setTimeout(dismiss, dur);
    return dismiss;
  }

  // ── 6. Skeleton Loader HTML réutilisable ────────────────────────────────────
  function skeletonHtml(variant, count) {
    const n = Math.max(1, Math.min(8, Number(count || 3)));
    const rows = [];
    for (let i = 0; i < n; i++) {
      if (variant === 'card') {
        rows.push(`
          <div class="tq-skel-row" style="flex-direction:column;align-items:stretch">
            <div class="tq-skel" style="height:110px;width:100%"></div>
            <div class="tq-skel" style="height:14px;width:72%"></div>
            <div class="tq-skel" style="height:11px;width:48%"></div>
          </div>`);
      } else {
        rows.push(`
          <div class="tq-skel-row">
            <div class="tq-skel" style="width:42px;height:58px;flex-shrink:0;border-radius:7px"></div>
            <div style="flex:1;display:flex;flex-direction:column;gap:7px">
              <div class="tq-skel" style="height:14px;width:68%"></div>
              <div class="tq-skel" style="height:11px;width:44%"></div>
            </div>
            <div class="tq-skel" style="width:54px;height:26px;border-radius:8px;flex-shrink:0"></div>
          </div>`);
      }
    }
    return `<div style="display:flex;flex-direction:column;gap:8px" aria-busy="true" aria-label="Chargement en cours">${rows.join('')}</div>`;
  }

  // ── 7. Bottom Sheet universel (mobile slide-up / desktop dialog) ────────────
  function openBottomSheet(opts) {
    opts = opts || {};
    const id = opts.id || ('tqSheet_' + Date.now().toString(36));
    const existing = document.getElementById(id);
    if (existing) existing.remove();

    const backdrop = document.createElement('div');
    backdrop.id = id;
    backdrop.className = 'tq-sheet-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    if (opts.ariaLabel) backdrop.setAttribute('aria-label', opts.ariaLabel);

    const maxW = opts.maxWidth ? `max-width:${opts.maxWidth};` : '';
    backdrop.innerHTML = `
      <div class="tq-sheet-panel" id="${esc(id)}Panel" style="${maxW}">
        <div class="tq-sheet-handle" aria-hidden="true"></div>
        <div class="tq-sheet-header">
          <div style="min-width:0;flex:1">
            ${opts.eyebrow ? `<div class="eyebrow" style="margin-bottom:2px">${esc(opts.eyebrow)}</div>` : ''}
            <h2 style="margin:0;font-size:18px;line-height:1.25">${esc(opts.title || '')}</h2>
          </div>
          <div class="flex" style="gap:6px;flex-shrink:0">
            ${opts.headerRightHtml || ''}
            <button type="button" id="${esc(id)}CloseBtn" class="tq-btn-outlined" style="min-width:42px;min-height:42px;padding:0" aria-label="Fermer">${ICONS.close}</button>
          </div>
        </div>
        <div class="tq-sheet-body" id="${esc(id)}Body">${opts.bodyHtml || ''}</div>
        ${opts.footerHtml ? `<div class="tq-sheet-footer" id="${esc(id)}Footer">${opts.footerHtml}</div>` : ''}
      </div>
    `;
    document.body.appendChild(backdrop);

    const close = () => {
      document.removeEventListener('keydown', onKey);
      if (backdrop.parentNode) backdrop.remove();
      if (typeof opts.onClose === 'function') {
        try { opts.onClose(); } catch (e) {}
      }
    };
    const onKey = ev => { if (ev.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    backdrop.onclick = ev => { if (ev.target === backdrop) close(); };
    const closeBtn = document.getElementById(id + 'CloseBtn');
    if (closeBtn) closeBtn.onclick = close;

    return {
      backdrop,
      panel: document.getElementById(id + 'Panel'),
      body: document.getElementById(id + 'Body'),
      footer: document.getElementById(id + 'Footer'),
      close
    };
  }

  // ── 8. Export / Partage PNG natif Capacitor + Web ───────────────────────────
  async function shareOrDownloadPng(dataUrl, fileName, title, text) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      throw new Error('Image PNG invalide.');
    }
    const safeName = String(fileName || 'TCGQuant_export.png')
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '_')
      .slice(0, 96);
    const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';

    try {
      const cap = root.Capacitor;
      const plugins = cap && cap.Plugins ? cap.Plugins : {};
      const fs = plugins.Filesystem;
      const share = plugins.Share;
      if (fs && typeof fs.writeFile === 'function' && b64) {
        const dir = (plugins.FilesystemDirectory && plugins.FilesystemDirectory.Documents) || 'DOCUMENTS';
        const relPath = 'TCGQuant/exports/' + safeName;
        await fs.writeFile({ path: relPath, data: b64, directory: dir, recursive: true });
        if (share && typeof share.share === 'function' && typeof fs.getUri === 'function') {
          const got = await fs.getUri({ path: relPath, directory: dir });
          if (got && got.uri) {
            await share.share({
              title: title || 'TCG Quant',
              text: text || 'Export généré avec TCG Quant',
              url: got.uri,
              dialogTitle: title || 'Partager l’image'
            });
            haptic('success');
            return { ok: true, method: 'capacitor_share', fileName: safeName };
          }
        }
        haptic('success');
        return { ok: true, method: 'capacitor_saved', fileName: safeName };
      }
    } catch (e) {
      if (/cancel/i.test(String(e && e.message || ''))) {
        return { ok: false, cancelled: true };
      }
    }

    try {
      if (navigator.share && typeof navigator.canShare === 'function') {
        const blob = await (await fetch(dataUrl)).blob();
        const file = new File([blob], safeName, { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ title: title || 'TCG Quant', text: text || '', files: [file] });
          haptic('success');
          return { ok: true, method: 'web_share', fileName: safeName };
        }
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return { ok: false, cancelled: true };
    }

    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = safeName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    haptic('success');
    return { ok: true, method: 'download', fileName: safeName };
  }

  // ── 9. Rétrofit transverse doux sur les vues existantes (Classeur '+' & titres) ─
  function bindGlobalUiEnhancements() {
    // Délégation fiable sur les slots '+' vides des classeurs (si un slot '+' n'a pas de handler)
    document.addEventListener('click', ev => {
      const slot = ev.target && ev.target.closest ? ev.target.closest('.binder-empty-slot, .empty-slot, [data-empty-slot]') : null;
      if (!slot) return;
      if (slot.dataset.tqBoundHandled === '1') return;
      const binderName = slot.dataset.binder || document.querySelector('[data-active-binder]')?.dataset.activeBinder || 'Principal';
      haptic('light');
      openBottomSheet({
        id: 'tcgBinderSlotActionSheet',
        eyebrow: 'CLASSEUR · ' + String(binderName).toUpperCase(),
        title: 'Ajouter une pièce',
        maxWidth: '440px',
        bodyHtml: `
          <div style="display:flex;flex-direction:column;gap:8px">
            <button type="button" class="tq-cta-primary" id="tqSlotScanBtn">${ICONS.scan}<span>Scanner une carte</span></button>
            <button type="button" class="tq-btn-outlined" id="tqSlotCatalogBtn">${ICONS.search}<span>Choisir au catalogue</span></button>
            <button type="button" class="tq-btn-outlined" id="tqSlotManualBtn">${ICONS.plus}<span>Saisie manuelle</span></button>
          </div>
        `
      });
      const bScan = document.getElementById('tqSlotScanBtn');
      const bCat = document.getElementById('tqSlotCatalogBtn');
      const bMan = document.getElementById('tqSlotManualBtn');
      if (bScan) bScan.onclick = () => {
        document.getElementById('tcgBinderSlotActionSheet')?.remove();
        if (root.TCGScan && typeof root.TCGScan.open === 'function') root.TCGScan.open({ scanMode: 'solo' });
      };
      if (bCat) bCat.onclick = () => {
        document.getElementById('tcgBinderSlotActionSheet')?.remove();
        if (typeof root.navigate === 'function') root.navigate('search');
      };
      if (bMan) bMan.onclick = () => {
        document.getElementById('tcgBinderSlotActionSheet')?.remove();
        const addBtn = document.getElementById('openAddCardBtn') || document.querySelector('[data-open-editor]');
        if (addBtn) addBtn.click();
      };
    }, false);
  }

  function init() {
    injectUnifiedDesignStyles();
    bindGlobalUiEnhancements();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }

  root.TCGUi = {
    version: 'ui-system-4.0',
    icons: ICONS,
    icon,
    holoFanSvg,
    renderHeroHtml,
    renderEmptyStateHtml,
    injectStyles: injectUnifiedDesignStyles,
    haptic,
    toastUndo,
    skeletonHtml,
    openBottomSheet,
    shareOrDownloadPng
  };
})(typeof window !== 'undefined' ? window : globalThis);
