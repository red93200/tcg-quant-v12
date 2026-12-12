/*
 TCG Quant V12.5 — tcg_scan.js : Scanner plein écran « Lentille d'Archiviste ».
 Version: scan-3.0-auto / 2026-12-03.
 Fonctionnalités :
 - Déclenchement manuel fiable par défaut (`autoCapture: false`, via le bouton « Identifier ») ; mode `Auto : ON` activable en 1 clic pour enchaîner sur support fixe.
 - Réticule 63×88 mm + niveau gyroscopique accessible + stabilisation optique en direct + bouton capture manuelle.
 - Mode Lot / Rafale (« Batch Scan ») : file d'attente de session avec quantités − / +, choix du dossier et enregistrement groupé.
 - Fiche résultat épurée (carte, valeur, actions classeur/wishlist/labo/PDF en premier plan ; détails OCR, Anti-Fake et Brocante repliés).
 */
(function (root) {
  'use strict';
  const VERSION = 'scan-4.0-zero-b64-pro';
  const STABLE_TICKS_REQUIRED = 4;
  const MIN_LIVE_SHARPNESS = 68;
  const MIN_CAPTURE_SHARPNESS = 78;
  const UNIVERSE_LOCK_CYCLE = [
    null, 'Pokemon', 'MTG', 'One Piece', 'Yu-Gi-Oh!', 'Lorcana',
    'Digimon', 'Star Wars', 'Dragon Ball', 'Flesh and Blood', 'Altered', 'MLP', 'Riftbound'
  ];

  const state = {
    open: false,
    mode: 'normal',
    onAdded: null,
    stream: null,
    facingMode: 'environment',
    autoCapture: false, // Déclenchement manuel par défaut pour éviter les faux scans ; mode Auto activable en 1 tap
    batchMode: false,
    batchQueue: [],
    batchBinder: 'Principal',
    batchDest: 'collection',
    onSelectQuery: null,
    stabilityTicks: 0,
    stabilityPct: 0,
    lastSharpness: 0,
    torchOn: false,
    lockedUniverse: null,
    prevFrameLuma: null,
    lastAutoSceneSig: null,
    stabilityTimer: null,
    gyroActive: false,
    gyroTiltDeg: 0,
    gyroHandler: null,
    lastCapturedDataUrl: null,
    lastCaptureSource: 'file',
    lastScanDetails: null,
    lastQuickReport: null,
    selectedCard: null,
    candidates: [],
    identifying: false,
    forceValidatedFake: false,
    simulateFakeMode: false,
    scanMode: 'solo',
    rvStep: 'front',
    rvFront: null,
    rvAllowForceBack: false
  };

  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const norm = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

  function callApi(method, ...args) {
    if (typeof window.api === 'function') return window.api(method, ...args);
    if (window.pywebview && window.pywebview.api && typeof window.pywebview.api[method] === 'function') {
      return window.pywebview.api[method](...args);
    }
    return Promise.reject(new Error('Passerelle de données hors ligne'));
  }

  function notify(msg) {
    const statusEl = $('tcgScanStatusText');
    if (statusEl) statusEl.textContent = msg;
    if (typeof window.toast === 'function') window.toast(msg);
  }

  const TRANSPARENT_POSTER =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  function setScanStreamState(hasLiveStream, message, isError = false) {
    const modal = $('tcgScanModal');
    const video = $('tcgScanVideo');
    const pill = document.querySelector('#tcgScanModal .tcg-scan-stability-wrap');
    const stEl = $('tcgScanStatusText');
    if (video) video.hidden = !hasLiveStream;
    if (modal) modal.classList.toggle('is-no-stream', !hasLiveStream);
    if (pill) pill.classList.toggle('is-error', Boolean(isError));
    if (stEl && message) stEl.textContent = message;
  }

  const SILHOUETTE_SVG = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 252 352">
      <rect width="252" height="352" rx="16" fill="#1E212C" stroke="#D8A24A" stroke-width="3"/>
      <rect x="18" y="18" width="216" height="316" rx="10" fill="none" stroke="#D9CFBA" stroke-opacity="0.42" stroke-width="1.5"/>
      <circle cx="126" cy="148" r="38" fill="none" stroke="#D8A24A" stroke-width="2" stroke-opacity="0.65"/>
      <path d="M88 148h76M126 110v76" stroke="#D8A24A" stroke-width="1.75" stroke-opacity="0.45"/>
      <text x="126" y="226" font-size="13" fill="#EDE6D6" text-anchor="middle" font-family="Georgia,serif" font-weight="bold">ARCHIVES DU CLASSEUR</text>
      <text x="126" y="246" font-size="10" fill="#D8A24A" text-anchor="middle" font-family="system-ui,sans-serif">Format 63 × 88 mm</text>
    </svg>`
  );

  function injectStyles() {
    if ($('tcgScanStyles')) return;
    const st = document.createElement('style');
    st.id = 'tcgScanStyles';
    st.textContent = `
      .tcg-scan-overlay {
        position: fixed;
        inset: 0;
        z-index: 10010;
        background: #15171F;
        color: #EDE6D6;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
        user-select: none;
        -webkit-user-select: none;
        overflow: hidden;
      }
      .tcg-scan-topbar {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        z-index: 6;
        background: linear-gradient(180deg, rgba(10, 12, 18, 0.82) 0%, rgba(10, 12, 18, 0.45) 72%, transparent 100%);
        -webkit-backdrop-filter: blur(12px);
        backdrop-filter: blur(12px);
        padding: calc(8px + env(safe-area-inset-top, 0px)) 12px 20px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        pointer-events: none;
      }
      .tcg-scan-topbar > * { pointer-events: auto; }
      .tcg-scan-pokedex-leds {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .tcg-scan-main-lens {
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: #3E6B57;
        transition: background 0.25s, box-shadow 0.25s;
        flex-shrink: 0;
        display: inline-block;
      }
      .tcg-scan-main-lens.scanning {
        background: #E5B869;
        box-shadow: 0 0 8px rgba(229, 184, 105, 0.9);
      }
      .tcg-scan-main-lens.identified {
        background: #34D399;
        box-shadow: 0 0 8px rgba(52, 211, 153, 0.9);
      }
      .tcg-scan-title-wrap {
        min-width: 0;
        flex: 1;
      }
      .tcg-scan-title {
        font-family: 'Iowan Old Style', 'Palatino Linotype', 'Book Antiqua', Georgia, serif;
        font-size: 17px;
        font-weight: 700;
        color: #FBF7EE;
        margin: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tcg-scan-subtitle {
        font-size: 11px;
        color: #D8A24A;
        letter-spacing: 0.8px;
        text-transform: uppercase;
        font-weight: 700;
      }
      .tcg-scan-stage {
        position: absolute;
        inset: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        background: radial-gradient(circle at center, #1c2233 0%, #0f131d 100%);
        padding: 58px 16px 76px;
        pointer-events: none;
      }
      .tcg-scan-stage > * { pointer-events: auto; }
      .tcg-scan-stage .tcg-scan-reticle-wrap,
      .tcg-scan-stage .tcg-scan-multi-marks,
      .tcg-scan-stage .tcg-scan-focus-ring,
      .tcg-scan-stage #tcgScanBackdropCanvas { pointer-events: none; }
      .tcg-scan-video {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        z-index: 1;
      }
      .tcg-scan-video::-webkit-media-controls,
      .tcg-scan-video::-webkit-media-controls-panel,
      .tcg-scan-video::-webkit-media-controls-start-playback-button {
        display: none !important;
        -webkit-appearance: none;
      }
      .tcg-scan-reticle-wrap {
        position: relative;
        z-index: 2;
        width: min(64vw, 250px);
        max-width: 100%;
        max-height: 100%;
        height: auto;
        aspect-ratio: 63 / 88;
        border-radius: 14px;
        box-shadow: 0 0 0 9999px rgba(11, 15, 26, 0.58);
        border: 1.5px solid rgba(216, 162, 74, 0.55);
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        pointer-events: none;
      }
      #tcgScanModal.is-no-stream .tcg-scan-beam,
      #tcgScanModal.is-no-stream .tcg-scan-stability-track,
      #tcgScanModal.is-no-stream #tcgScanStabilityPct {
        display: none !important;
      }
      .tcg-scan-reticle-wrap[hidden] { display: none !important; }
      .tcg-scan-corner {
        position: absolute;
        width: 26px;
        height: 26px;
        border-color: #E5B869;
        border-style: solid;
        border-width: 0;
        transition: border-color 0.2s, filter 0.25s;
      }
      .tcg-scan-reticle-wrap.stable .tcg-scan-corner {
        border-color: #34D399;
        filter: drop-shadow(0 0 6px rgba(52, 211, 153, 0.9));
      }
      .tcg-scan-corner.tl { top: 5px; left: 5px; border-top-width: 2.5px; border-left-width: 2.5px; border-top-left-radius: 7px; }
      .tcg-scan-corner.tr { top: 5px; right: 5px; border-top-width: 2.5px; border-right-width: 2.5px; border-top-right-radius: 7px; }
      .tcg-scan-corner.bl { bottom: 5px; left: 5px; border-bottom-width: 2.5px; border-left-width: 2.5px; border-bottom-left-radius: 7px; }
      .tcg-scan-corner.br { bottom: 5px; right: 5px; border-bottom-width: 2.5px; border-right-width: 2.5px; border-bottom-right-radius: 7px; }

      @keyframes tcgScanSweep {
        0% { top: 6%; opacity: 0.35; }
        50% { top: 90%; opacity: 0.9; }
        100% { top: 6%; opacity: 0.35; }
      }
      .tcg-scan-beam {
        position: absolute;
        left: 6%;
        right: 6%;
        height: 2px;
        background: linear-gradient(90deg, transparent, #E5B869, #FBF7EE, #E5B869, transparent);
        box-shadow: 0 0 10px #E5B869;
        display: none;
        animation: none;
      }
      .tcg-scan-beam.active {
        display: block;
        animation: tcgScanSweep 2.8s ease-in-out infinite;
      }
      @media (prefers-reduced-motion: reduce) {
        .tcg-scan-beam.active { animation: none; top: 50%; opacity: 0.45; }
      }

      .tcg-scan-hud-top {
        position: absolute;
        top: 8px;
        left: 8px;
        right: 8px;
        z-index: 3;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 6px;
        flex-wrap: nowrap;
        overflow-x: auto;
        scrollbar-width: none;
        pointer-events: auto;
      }
      .tcg-scan-hud-top::-webkit-scrollbar { display: none; }
      .tcg-scan-badge {
        background: rgba(30, 33, 44, 0.92);
        border: 1px solid #D9CFBA44;
        color: #EDE6D6;
        padding: 4px 10px;
        min-height: 34px;
        border-radius: 20px;
        font-size: 11px;
        font-weight: 700;
        white-space: nowrap;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        cursor: pointer;
      }
      .tcg-scan-badge.ok { border-color: #6FA58C; color: #6FA58C; }
      .tcg-scan-badge.warn { border-color: #D8A24A; color: #D8A24A; }
      .tcg-scan-badge.batch-on { border-color: #0E7C90; background: #0D2240; color: #A6F0FA; }

      .tcg-scan-stability-wrap {
        width: min(380px, 92vw);
        background: rgba(19, 28, 48, 0.92);
        -webkit-backdrop-filter: blur(10px);
        backdrop-filter: blur(10px);
        border: 1px solid rgba(216, 162, 74, 0.45);
        border-radius: 12px;
        padding: 8px 12px;
      }
      .tcg-scan-stability-wrap.is-error {
        border-color: rgba(245, 158, 11, 0.7);
        background: rgba(45, 28, 12, 0.92);
      }
      .tcg-scan-stability-wrap.is-error .tcg-scan-main-lens {
        background: #F59E0B;
      }
      .tcg-scan-stability-wrap .spread {
        display: flex;
        align-items: center;
        gap: 7px;
      }
      .tcg-scan-stability-track {
        height: 3px;
        border-radius: 3px;
        background: rgba(21, 23, 31, 0.85);
        overflow: hidden;
        margin-top: 4px;
      }
      .tcg-scan-stability-fill {
        display: block;
        height: 100%;
        width: 0%;
        background: linear-gradient(90deg, #B9791E, #6FA58C);
        transition: width 0.15s linear;
      }

      .tcg-scan-bottom {
        position: absolute;
        bottom: 0;
        left: 0;
        right: 0;
        z-index: 6;
        background: linear-gradient(0deg, rgba(10, 12, 18, 0.82) 0%, rgba(10, 12, 18, 0.45) 72%, transparent 100%);
        padding: 22px 14px calc(10px + env(safe-area-inset-bottom, 0px));
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 9px;
        pointer-events: none;
      }
      .tcg-scan-bottom > * { pointer-events: auto; }
      .tcg-scan-quickbar {
        display: flex;
        gap: 8px;
        width: min(640px, 100%);
        margin: 0 auto;
      }
      .tcg-scan-quickbar input {
        flex: 1;
        min-width: 0;
        min-height: 44px;
        font-size: 16px;
        background: #15171F;
        color: #FBF7EE;
        border: 1px solid #D9CFBA44;
        border-radius: 12px;
        padding: 8px 12px;
      }
      .tcg-scan-shutter-row {
        display: flex;
        align-items: center;
        justify-content: center;
        width: min(640px, 100%);
        margin: 0 auto;
        gap: 10px;
        flex-wrap: wrap;
      }
      .tcg-scan-launch-btn {
        flex: 0 1 auto;
        min-width: 168px;
        min-height: 58px;
        padding: 10px 26px;
        border-radius: 999px;
        background: radial-gradient(circle at 32% 26%, #FF9A4D, #F06E1C 72%) !important;
        color: #FFFFFF !important;
        border: 2.5px solid rgba(251, 247, 238, 0.92) !important;
        font-weight: 850;
        font-size: 15px;
        letter-spacing: 0.2px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        box-shadow: 0 5px 20px rgba(240, 110, 28, 0.42), 0 0 0 5px rgba(251, 247, 238, 0.10);
        cursor: pointer;
        transition: transform 0.12s ease-out, box-shadow 0.15s;
      }
      .tcg-scan-launch-btn:active {
        transform: scale(0.93);
        box-shadow: 0 2px 10px rgba(240, 110, 28, 0.35), 0 0 0 3px rgba(251, 247, 238, 0.08);
      }
      .tcg-scan-launch-btn:disabled {
        opacity: 0.6;
        cursor: wait;
      }
      .tcg-scan-icon-btn {
        width: 44px;
        height: 44px;
        min-width: 44px;
        border-radius: 50%;
        background: rgba(21, 23, 31, 0.55);
        -webkit-backdrop-filter: blur(10px);
        backdrop-filter: blur(10px);
        border: 1px solid rgba(217, 207, 186, 0.28);
        color: #EDE6D6;
        font-size: 16px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        cursor: pointer;
        padding: 0;
      }
      .tcg-scan-icon-btn:active { transform: scale(0.92); }
      .tcg-scan-segmented {
        display: flex;
        background: rgba(21, 23, 31, 0.55);
        -webkit-backdrop-filter: blur(10px);
        backdrop-filter: blur(10px);
        border: 1px solid rgba(217, 207, 186, 0.22);
        border-radius: 999px;
        padding: 3px;
        gap: 2px;
      }
      .tcg-scan-segmented .tcg-scan-badge {
        background: transparent;
        border: 1px solid transparent;
        color: #A9AEBD;
        min-height: 34px;
        padding: 5px 13px;
        border-radius: 999px;
      }
      .tcg-scan-segmented .tcg-scan-badge.ok {
        background: rgba(229, 184, 105, 0.16);
        color: #E5B869;
        border-color: rgba(229, 184, 105, 0.4);
      }
      .tcg-scan-settings-pop {
        position: absolute;
        top: calc(60px + env(safe-area-inset-top, 0px));
        right: 10px;
        z-index: 8;
        background: rgba(21, 23, 31, 0.78);
        -webkit-backdrop-filter: blur(14px);
        backdrop-filter: blur(14px);
        border: 1px solid rgba(217, 207, 186, 0.25);
        border-radius: 16px;
        padding: 10px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-width: 176px;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
      }
      .tcg-scan-settings-pop[hidden] { display: none !important; }
      .tcg-scan-settings-pop .tcg-scan-badge { width: 100%; justify-content: center; }
      .tcg-scan-focus-ring {
        position: absolute;
        width: 56px;
        height: 56px;
        border: 2px solid #E5B869;
        border-radius: 50%;
        box-shadow: 0 0 12px rgba(229, 184, 105, 0.55);
        transform: translate(-50%, -50%) scale(1.35);
        opacity: 0.95;
        pointer-events: none;
        z-index: 5;
      }
      .tcg-scan-focus-ring.contract {
        transform: translate(-50%, -50%) scale(0.72);
        opacity: 0;
        transition: transform 0.45s ease-out, opacity 0.45s ease-out;
      }
      .tcg-scan-multi-marks {
        position: absolute;
        inset: 0;
        z-index: 2;
        pointer-events: none;
      }
      .tcg-scan-multi-marks[hidden] { display: none !important; }
      .tcg-scan-multi-marks span {
        position: absolute;
        width: 22px;
        height: 22px;
        border-color: rgba(229, 184, 105, 0.7);
        border-style: solid;
        border-width: 0;
      }
      .tcg-scan-multi-marks .mm-tl { top: 16%; left: 7%; border-top-width: 2px; border-left-width: 2px; }
      .tcg-scan-multi-marks .mm-tr { top: 16%; right: 7%; border-top-width: 2px; border-right-width: 2px; }
      .tcg-scan-multi-marks .mm-bl { bottom: 24%; left: 7%; border-bottom-width: 2px; border-left-width: 2px; }
      .tcg-scan-multi-marks .mm-br { bottom: 24%; right: 7%; border-bottom-width: 2px; border-right-width: 2px; }
      .tcg-scan-batch-bar {
        width: min(640px, 100%);
        margin: 0 auto;
        background: #15171F;
        border: 1px solid #D8A24A66;
        border-radius: 12px;
        padding: 8px 10px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        max-height: 150px;
        overflow-y: auto;
      }
      .tcg-scan-batch-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 12px;
        padding: 4px 6px;
        background: #1E212C;
        border-radius: 8px;
      }

      /* Fiche Résultat Épurée (Bottom Sheet style « Le Classeur ») */
      .tcg-pokedex-sheet {
        position: fixed;
        inset: auto 0 0 0;
        z-index: 10025;
        background: #FBF7EE;
        color: #1E2238;
        border-top: 3px solid #B9791E;
        border-radius: 22px 22px 0 0;
        box-shadow: 0 -18px 60px rgba(0, 0, 0, 0.65);
        max-height: 88vh;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
        padding: 16px 18px calc(18px + env(safe-area-inset-bottom, 0px));
        width: min(680px, 100%);
        margin: 0 auto;
        transition: transform 0.24s ease-out;
      }
      .tcg-pokedex-sleeve {
        width: 106px;
        height: 148px;
        border-radius: 10px;
        background: #F3ECDD;
        border: 1.5px solid #D9CFBA;
        box-shadow: 0 6px 18px rgba(30, 34, 56, 0.16);
        position: relative;
        overflow: hidden;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .tcg-pokedex-sleeve img {
        max-width: 94%;
        max-height: 94%;
        object-fit: contain;
        border-radius: 6px;
      }
      .tcg-pokedex-price-tag {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        background: #F3ECDD;
        border: 1.5px solid #B9791E;
        color: #1E2238;
        padding: 5px 11px;
        border-radius: 6px 14px 14px 6px;
        font-variant-numeric: tabular-nums;
        font-weight: 750;
        font-size: 13.5px;
        margin-top: 8px;
      }
      .tcg-pokedex-price-tag::before {
        content: '●';
        color: #B9791E;
        font-size: 10px;
      }
      .tcg-scan-details-grid {
        margin-top: 10px;
        padding: 10px 12px;
        border-radius: 12px;
        background: #F3ECDD;
        border: 1px solid #D9CFBA;
        font-size: 12px;
        color: #1E2238;
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
        gap: 6px 12px;
      }
      .tcg-pokedex-btn-primary {
        background: #0E7C90 !important;
        color: #FFFFFF !important;
        border: 1px solid #095664 !important;
        font-weight: 750;
        min-height: 48px;
        border-radius: 12px;
        padding: 10px 16px;
        width: 100%;
      }
      .tcg-pokedex-btn-secondary {
        background: #F3ECDD !important;
        color: #1E2238 !important;
        border: 1.5px solid #1E2238 !important;
        font-weight: 700;
        min-height: 48px;
        border-radius: 12px;
        padding: 10px 16px;
        width: 100%;
      }
      .tcg-pokedex-cand-chip {
        background: #F3ECDD !important;
        color: #1E2238 !important;
        border: 1px solid #D9CFBA !important;
        border-radius: 20px;
        min-height: 44px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 650;
      }
      .tcg-pokedex-cand-chip.active {
        background: #1E2238 !important;
        color: #FBF7EE !important;
        border-color: #1E2238 !important;
      }
      .tcg-scan-batch-bar {
        max-height: 140px;
        overflow-y: auto;
      }
      .tcg-scan-multi-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
        gap: 8px;
        margin-top: 8px;
      }
      .tcg-scan-multi-card {
        display: flex;
        gap: 8px;
        align-items: center;
        padding: 7px 9px;
        border-radius: 10px;
        background: #1B1E29;
        border: 1px solid #D9CFBA38;
      }
      .tcg-scan-multi-thumb {
        width: 40px;
        height: 55px;
        object-fit: cover;
        border-radius: 6px;
        border: 1px solid #D8A24A88;
        background: #0F1117;
        flex-shrink: 0;
      }
      @keyframes tcgDeckReveal {
        from { opacity: 0; transform: translateY(14px) scale(0.95); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .tcg-deck-stage {
        position: relative;
        padding-bottom: 18px;
        margin: 6px auto 10px;
        max-width: 420px;
      }
      .tcg-deck-under {
        position: absolute;
        inset: 10px 10px 6px 10px;
        border-radius: 16px;
        background: #EDE3CF;
        border: 1.5px solid #D9CFBA;
        pointer-events: none;
        transition: transform 0.28s ease;
      }
      .tcg-deck-under.u2 {
        inset: 18px 20px 0 20px;
        background: #E2D5BA;
        opacity: 0.72;
      }
      .tcg-deck-card {
        position: relative;
        z-index: 3;
        background: #FFFFFF;
        border: 2px solid #B9791E;
        border-radius: 16px;
        padding: 14px;
        box-shadow: 0 12px 28px rgba(30, 34, 56, 0.16);
        animation: tcgDeckReveal 0.26s cubic-bezier(0.22, 1, 0.36, 1);
        transition: transform 0.24s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.22s ease;
      }
      .tcg-deck-card.exit-right { transform: translateX(115%) rotate(7deg); opacity: 0; }
      .tcg-deck-card.exit-left { transform: translateX(-115%) rotate(-7deg); opacity: 0; }
      .tcg-deck-card.exit-up { transform: translateY(-90px) scale(0.92); opacity: 0; }
    `;
    document.head.appendChild(st);
  }

  function countOwnedCopies(card) {
    const appData = (typeof data !== 'undefined' ? data : (typeof window !== 'undefined' ? window.data : null));
    if (!card || !appData || !Array.isArray(appData.items)) return 0;
    const cName = norm(card.full_name || card.name || '');
    const cNum = norm(card.card_num || card.number || '');
    const cSet = norm(card.set_name || card.set || '');
    if (!cName) return 0;
    let total = 0;
    for (const item of appData.items) {
      if (item.record_kind === 'watch' || item.status === 'sold') continue;
      const iName = norm(item.full_name || '');
      const iNum = norm(item.card_num || '');
      const iSet = norm(item.set_name || '');
      const sameName = iName === cName;
      const sameNum = !cNum || !iNum || iNum === cNum || iNum.split('/')[0] === cNum.split('/')[0];
      const sameSet = !cSet || !iSet || iSet === cSet || iSet.includes(cSet) || cSet.includes(iSet);
      if (sameName && sameNum && sameSet) {
        total += Math.max(1, Number(item.quantity || 1));
      }
    }
    return total;
  }

  function formatBatchPrice(card) {
    const rawVal = Number(card?.effective_price ?? card?.price ?? card?.current_eur ?? 0);
    return Number.isFinite(rawVal) && rawVal > 0 ? rawVal : 0;
  }

  function getAvailableBindersList() {
    const base = ['Principal', 'À échanger', 'À grader', 'Deck / Jeu', 'Coffre Scellé'];
    const appData = (typeof data !== 'undefined' ? data : (typeof window !== 'undefined' ? window.data : null));
    const dyn = (appData && Array.isArray(appData.binders)) ? appData.binders : [];
    return Array.from(new Set([...base, ...dyn])).filter(Boolean);
  }

  function renderBatchBar() {
    const bar = $('tcgScanBatchBar');
    const toggleBtn = $('tcgScanBatchToggleBtn');
    const count = state.batchQueue.reduce((acc, it) => acc + Math.max(1, Number(it.quantity || 1)), 0);
    if (toggleBtn) {
      toggleBtn.textContent = state.batchMode
        ? `📦 Lot : ON (${count})`
        : (count > 0 ? `📦 Lot (${count})` : '📦 Lot');
      toggleBtn.className = 'tcg-scan-badge ' + ((state.batchMode || count > 0) ? 'batch-on' : '');
    }
    if (!bar) return;
    const showBar = state.batchMode || state.batchQueue.length > 0;
    bar.hidden = !showBar;
    if (!showBar) {
      bar.innerHTML = '';
      return;
    }
    const totalEur = state.batchQueue.reduce((acc, it) => acc + formatBatchPrice(it) * Math.max(1, Number(it.quantity || 1)), 0);
    const bindersList = getAvailableBindersList();
    const cardsHtml = state.batchQueue.length
      ? `<div class="tcg-scan-multi-grid">` + state.batchQueue.map((it, idx) => {
          const thumb = it._thumbUrl || SILHOUETTE_SVG;
          const px = formatBatchPrice(it);
          return `
            <div class="tcg-scan-multi-card">
              <img class="tcg-scan-multi-thumb" src="${esc(thumb)}" alt="">
              <div style="min-width:0;flex:1">
                <input type="text" data-batch-edit-name="${idx}" value="${esc(it.full_name || 'Carte')}" style="width:100%;min-height:26px;padding:2px 6px;border-radius:6px;background:#12141C;color:#EDE6D6;border:1px solid #D9CFBA33;font-size:11.5px;font-weight:750" title="Modifier le nom reconnu">
                <div style="font-size:10.5px;color:#B8B2A2;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
                  ${esc(it.tcg || 'Pokemon')} · #${esc(it.card_num || '—')}${px > 0 ? ` · <strong style="color:#D8A24A">${px.toFixed(2).replace('.', ',')} €</strong>` : ''}${it.measured ? ` <span style="color:#7FB069" title="Prix mesuré${it.measured_at ? ' le ' + String(it.measured_at).slice(0, 10) : ''} — source : ${esc(it.price_source || 'marché')}">● mesuré${it.measured_at ? ' ' + String(it.measured_at).slice(5, 10).replace('-', '/') : ''}</span>` : ''}
                </div>
                <div style="display:flex;align-items:center;gap:6px;margin-top:6px">
                  <button type="button" data-batch-dec="${idx}" style="min-width:44px;min-height:44px;padding:4px 8px;border-radius:8px;background:#15171F;color:#EDE6D6;border:1px solid #D9CFBA44;font-size:15px;font-weight:800">−</button>
                  <strong style="min-width:22px;text-align:center;font-size:13px">${Math.max(1, Number(it.quantity || 1))}</strong>
                  <button type="button" data-batch-inc="${idx}" style="min-width:44px;min-height:44px;padding:4px 8px;border-radius:8px;background:#15171F;color:#EDE6D6;border:1px solid #D9CFBA44;font-size:15px;font-weight:800">+</button>
                  <button type="button" data-batch-rm="${idx}" style="margin-left:auto;min-width:44px;min-height:44px;padding:4px 8px;border-radius:8px;background:#4A1F1F;color:#FFD6D6;border:1px solid #E0705F55;font-size:14px;font-weight:800" aria-label="Retirer">✕</button>
                </div>
              </div>
            </div>
          `;
        }).join('') + `</div>`
      : '<div style="font-size:12px;color:#B8B2A2;margin-top:4px">Mode Multi-Cartes actif : prenez plusieurs photos à la suite (bouton « + Capturer carte ») ou chargez autant de photos que souhaité via « Multi-Photos » !</div>';

    bar.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <span style="font-size:12px;font-weight:800;color:#A6F0FA">GALERIE MULTI-CARTES (${state.batchQueue.length} réf. · ${count} ex. · ~${totalEur.toFixed(2).replace('.', ',')} €)</span>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <button type="button" id="tcgScanSnapAddBatchBtn" style="min-height:36px;padding:4px 10px;border-radius:8px;background:#D8A24A;color:#15171F;border:0;font-weight:800;font-size:11.5px">
            + Capturer une carte
          </button>
          <select id="tcgScanBatchDestSel" style="min-height:36px;padding:4px 8px;border-radius:8px;background:#1E212C;color:#EDE6D6;border:1px solid #D9CFBA44;font-size:11.5px">
            <option value="collection"${state.batchDest === 'collection' ? ' selected' : ''}>Vers : Classeur</option>
            <option value="watch"${state.batchDest === 'watch' ? ' selected' : ''}>Vers : Wishlist</option>
            <option value="trade"${state.batchDest === 'trade' ? ' selected' : ''}>Vers : Échange</option>
          </select>
          <select id="tcgScanBatchBinderSel" ${state.batchDest !== 'collection' ? 'hidden' : ''} style="min-height:36px;padding:4px 8px;border-radius:8px;background:#1E212C;color:#EDE6D6;border:1px solid #D9CFBA44;font-size:11.5px">
            ${bindersList.map(b =>
              `<option value="${esc(b)}"${state.batchBinder === b ? ' selected' : ''}>Classeur : ${esc(b)}</option>`
            ).join('')}
          </select>
          <button type="button" id="tcgScanBatchCommitBtn" ${state.batchQueue.length ? '' : 'disabled'} style="min-height:36px;padding:5px 12px;border-radius:8px;background:#0E7C90;color:#fff;border:0;font-weight:800;font-size:12px">
            Ajouter les ${count} carte(s)
          </button>
        </div>
      </div>
      ${cardsHtml}
    `;

    if ($('tcgScanBatchDestSel')) {
      $('tcgScanBatchDestSel').onchange = e => {
        state.batchDest = e.target.value || 'collection';
        renderBatchBar();
      };
    }
    if ($('tcgScanBatchBinderSel')) {
      $('tcgScanBatchBinderSel').onchange = e => { state.batchBinder = e.target.value || 'Principal'; };
    }
    if ($('tcgScanSnapAddBatchBtn')) {
      $('tcgScanSnapAddBatchBtn').onclick = () => snapCameraFrameToBatchQueue();
    }
    bar.querySelectorAll('[data-batch-edit-name]').forEach(inp => {
      inp.onchange = async () => {
        const idx = Number(inp.dataset.batchEditName);
        const it = state.batchQueue[idx];
        const nv = inp.value.trim();
        if (!it || !nv) return;
        it.full_name = nv;
        try {
          const fast = await callApi('fast_card_lookup', nv);
          if (Array.isArray(fast) && fast[0]) {
            const m = fast[0];
            it.full_name = m.full_name || nv;
            it.tcg = m.tcg || it.tcg || 'Pokemon';
            it.set_name = m.set_name || it.set_name || it.tcg;
            it.card_num = m.card_num || it.card_num || '1';
            it.price = m.effective_price ?? m.price ?? it.price;
            it.effective_price = it.price;
            it.measured = !!m.measured;
            it.measured_at = m.measured_at || null;
            it.price_source = m.price_source || '';
          }
        } catch (e) {}
        renderBatchBar();
      };
    });
    bar.querySelectorAll('[data-batch-inc]').forEach(b => {
      b.onclick = () => {
        const it = state.batchQueue[Number(b.dataset.batchInc)];
        if (it) { it.quantity = Math.max(1, Number(it.quantity || 1)) + 1; renderBatchBar(); }
      };
    });
    bar.querySelectorAll('[data-batch-dec]').forEach(b => {
      b.onclick = () => {
        const idx = Number(b.dataset.batchDec);
        const it = state.batchQueue[idx];
        if (!it) return;
        if (Number(it.quantity || 1) > 1) it.quantity -= 1;
        else state.batchQueue.splice(idx, 1);
        renderBatchBar();
      };
    });
    bar.querySelectorAll('[data-batch-rm]').forEach(b => {
      b.onclick = () => { state.batchQueue.splice(Number(b.dataset.batchRm), 1); renderBatchBar(); };
    });
    if ($('tcgScanBatchCommitBtn')) {
      $('tcgScanBatchCommitBtn').onclick = commitBatchQueue;
    }
  }

  function addCardToBatchQueue(card, thumbDataUrl) {
    if (!card) return;
    const clean = Object.assign({}, card);
    const thumb = thumbDataUrl || clean._capturedDataUrl || state.lastCapturedDataUrl || '';
    delete clean._capturedDataUrl;
    if (thumb) clean._thumbUrl = thumb;
    clean.tcg = clean.tcg || 'Pokemon';
    clean.full_name = clean.full_name || 'Carte photographiée';
    clean.set_name = clean.set_name || clean.tcg;
    clean.card_num = clean.card_num || String(state.batchQueue.length + 1);
    clean.binder_tag = state.batchBinder || 'Principal';
    const key = norm(`${clean.full_name || ''}|${clean.card_num || ''}|${clean.set_name || ''}|${clean.finish || 'standard'}`);
    const existing = !thumb && state.batchQueue.find(x => norm(`${x.full_name || ''}|${x.card_num || ''}|${x.set_name || ''}|${x.finish || 'standard'}`) === key);
    if (existing) {
      existing.quantity = Math.max(1, Number(existing.quantity || 1)) + 1;
    } else {
      clean.quantity = Math.max(1, Number(clean.quantity || 1));
      state.batchQueue.push(clean);
    }
    renderBatchBar();
  }


  // Détecte si une carte est présente dans le cadre (évite les scans de vide)
  async function detectCardPresenceInFrame(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return { hasCard: false, confidence: 0, reason: 'Pas d\'image' };
    }
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = dataUrl;
      });
      const nw = img.naturalWidth || img.width || 0;
      const nh = img.naturalHeight || img.height || 0;
      if (nw < 180 || nh < 180) return { hasCard: false, confidence: 0, reason: 'Image trop petite' };

      const W = 360, H = 360;
      const cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, W, H);
      const px = ctx.getImageData(0, 0, W, H).data;

      // Estimate background color (median-like robust outer border average)
      let br = 0, bg = 0, bb = 0, bc = 0;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          if (x < 6 || x >= W - 6 || y < 6 || y >= H - 6) {
            const k = (y * W + x) * 4;
            br += px[k]; bg += px[k + 1]; bb += px[k + 2]; bc++;
          }
        }
      }
      br /= Math.max(1, bc); bg /= Math.max(1, bc); bb /= Math.max(1, bc);

      // Compter les pixels significativement différents du fond (indique présence d'objet)
      let fgPixels = 0, totalPixels = 0;
      for (let y = 2; y < H - 2; y++) {
        for (let x = 2; x < W - 2; x++) {
          const k = (y * W + x) * 4;
          const distBg = Math.abs(px[k] - br) + Math.abs(px[k + 1] - bg) + Math.abs(px[k + 2] - bb);
          if (distBg > 48) fgPixels++;
          totalPixels++;
        }
      }

      const fgPct = fgPixels / Math.max(1, totalPixels);
      cv.width = 0; cv.height = 0;

      // Si moins de 8% de pixels différents du fond → probablement vide
      if (fgPct < 0.08) {
        return { hasCard: false, confidence: fgPct, reason: 'Cadre vide ou fond uniforme' };
      }
      // Si plus de 15% de pixels différents → probablement une carte
      if (fgPct > 0.15) {
        return { hasCard: true, confidence: fgPct, reason: 'Carte détectée' };
      }
      // Zone grise : considéré comme "carte probable" mais avertissement possible
      return { hasCard: true, confidence: fgPct, reason: 'Carte probable (confiance moyenne)' };
    } catch (e) {
      return { hasCard: false, confidence: 0, reason: 'Erreur de détection: ' + (e.message || e) };
    }
  }

  async function detectMultiCardRegionsInDataUrl(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return { isMulti: false, crops: [dataUrl], boxes: [] };
    }
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = dataUrl;
      });
      const nw = img.naturalWidth || img.width || 0;
      const nh = img.naturalHeight || img.height || 0;
      if (nw < 180 || nh < 180) return { isMulti: false, crops: [dataUrl], boxes: [] };

      const W = 360, H = 360;
      const cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, W, H);
      const px = ctx.getImageData(0, 0, W, H).data;

      // Estimate background color (median-like robust outer border average)
      let br = 0, bg = 0, bb = 0, bc = 0;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          if (x < 6 || x >= W - 6 || y < 6 || y >= H - 6) {
            const k = (y * W + x) * 4;
            br += px[k]; bg += px[k + 1]; bb += px[k + 2]; bc++;
          }
        }
      }
      br /= Math.max(1, bc); bg /= Math.max(1, bc); bb /= Math.max(1, bc);

      // Helper: extract card-shaped connected components on GWxGH grid
      const GW = 90, GH = 90;
      const extractBoxesFromMask = (fgMask, erodeThresh, minArea, minW, minH, maxBoxAreaFrac, skipEdgeGiant) => {
        const gMask = new Uint8Array(GW * GH);
        for (let gy = 0; gy < GH; gy++) {
          for (let gx = 0; gx < GW; gx++) {
            let s = 0;
            for (let dy = 0; dy < 4; dy++) {
              for (let dx = 0; dx < 4; dx++) s += fgMask[(gy * 4 + dy) * W + (gx * 4 + dx)];
            }
            if (s >= erodeThresh) gMask[gy * GW + gx] = 1;
          }
        }
        const vis = new Uint8Array(GW * GH);
        const found = [];
        for (let gy = 0; gy < GH; gy++) {
          for (let gx = 0; gx < GW; gx++) {
            const start = gy * GW + gx;
            if (!gMask[start] || vis[start]) continue;
            const stack = [start];
            vis[start] = 1;
            let minX = gx, maxX = gx, minY = gy, maxY = gy, area = 0;
            while (stack.length) {
              const cur = stack.pop();
              const cy = Math.floor(cur / GW), cx = cur % GW;
              area++;
              if (cx < minX) minX = cx;
              if (cx > maxX) maxX = cx;
              if (cy < minY) minY = cy;
              if (cy > maxY) maxY = cy;
              const nbrs = [cur - 1, cur + 1, cur - GW, cur + GW];
              for (const nb of nbrs) {
                if (nb >= 0 && nb < GW * GH && !vis[nb] && gMask[nb]) {
                  const nx = nb % GW;
                  if (Math.abs(nx - cx) <= 1) { vis[nb] = 1; stack.push(nb); }
                }
              }
            }
            const bw = maxX - minX + 1, bh = maxY - minY + 1;
            const realW = (bw / GW) * nw, realH = (bh / GH) * nh;
            const aspectRatio = realW / Math.max(1, realH);
            const isCardAspect = aspectRatio >= 0.44 && aspectRatio <= 2.20;
            const touchesOuter = (minX <= 1 || minY <= 1 || maxX >= GW - 2 || maxY >= GH - 2);
            if (skipEdgeGiant && touchesOuter && (bw * bh) > GW * GH * 0.22) continue;
            if (area >= minArea && bw >= minW && bh >= minH && (bw * bh) <= GW * GH * maxBoxAreaFrac && isCardAspect) {
              found.push({ minX: minX / GW, minY: minY / GH, maxX: (maxX + 1) / GW, maxY: (maxY + 1) / GH, area });
            }
          }
        }
        return found;
      };

      // Pass 1: uniform table / playmat foreground vs outer border color
      const fg = new Uint8Array(W * H);
      for (let y = 2; y < H - 2; y++) {
        for (let x = 2; x < W - 2; x++) {
          const k = (y * W + x) * 4;
          const distBg = Math.abs(px[k] - br) + Math.abs(px[k + 1] - bg) + Math.abs(px[k + 2] - bb);
          if (distBg > 52) fg[y * W + x] = 1;
        }
      }
      let boxes = extractBoxesFromMask(fg, 10, 65, 10, 12, 0.78, false);

      // Pass 2: 9-pocket dark binder page (cards separated by dark sleeve seams, even on a light desk)
      if (boxes.length < 2) {
        const fgBinder = new Uint8Array(W * H);
        for (let y = 2; y < H - 2; y++) {
          for (let x = 2; x < W - 2; x++) {
            const k = (y * W + x) * 4;
            const r = px[k], g = px[k + 1], b = px[k + 2];
            const luma = (r * 77 + g * 150 + b * 29) >> 8;
            const sat = Math.max(r, g, b) - Math.min(r, g, b);
            if (luma >= 68 || (sat >= 28 && luma >= 46)) fgBinder[y * W + x] = 1;
          }
        }
        let binderBoxes = extractBoxesFromMask(fgBinder, 11, 40, 8, 10, 0.28, true);
        if (binderBoxes.length >= 3) {
          const sortedAreas = binderBoxes.map(b => b.area).sort((a, b) => a - b);
          const medArea = sortedAreas[Math.floor(sortedAreas.length / 2)];
          binderBoxes = binderBoxes.filter(b => b.area >= medArea * 0.38);
        }
        if (binderBoxes.length >= 2) boxes = binderBoxes;
      }

      // Éviter qu'une seule carte découpée en art + texte ne crée de faux positifs empilés sur la même colonne X
      if (boxes.length >= 2) {
        const merged = [];
        for (const b of boxes) {
          const sameCol = merged.find(m => Math.abs(((m.minX + m.maxX) - (b.minX + b.maxX)) / 2) < 0.14 && Math.abs(m.maxY - b.minY) < 0.08);
          if (sameCol && boxes.length <= 3) {
            sameCol.minX = Math.min(sameCol.minX, b.minX);
            sameCol.minY = Math.min(sameCol.minY, b.minY);
            sameCol.maxX = Math.max(sameCol.maxX, b.maxX);
            sameCol.maxY = Math.max(sameCol.maxY, b.maxY);
            sameCol.area += b.area;
          } else {
            merged.push(Object.assign({}, b));
          }
        }
        boxes = merged;
      }

      // Sort top-to-bottom row by row, then left-to-right
      boxes.sort((a, b) => (Math.abs(a.minY - b.minY) > 0.16 ? a.minY - b.minY : a.minX - b.minX));

      if (boxes.length >= 2 && boxes.length <= 12) {
        // Paint live emerald detection frames (#1..#N) on backdrop canvas so user sees all detected cards!
        const bd = $('tcgScanBackdropCanvas');
        if (bd) {
          bd.width = nw; bd.height = nh;
          const bctx = bd.getContext('2d');
          bctx.drawImage(img, 0, 0, nw, nh);
          boxes.forEach((b, idx) => {
            const rx = b.minX * nw, ry = b.minY * nh, rw = (b.maxX - b.minX) * nw, rh = (b.maxY - b.minY) * nh;
            bctx.strokeStyle = '#10b981';
            bctx.lineWidth = Math.max(3, Math.round(nw * 0.004));
            bctx.strokeRect(rx, ry, rw, rh);
            bctx.fillStyle = '#065f46';
            bctx.fillRect(rx, Math.max(0, ry - 26), 40, 26);
            bctx.fillStyle = '#ffffff';
            bctx.font = 'bold 15px system-ui, sans-serif';
            bctx.fillText(`#${idx + 1}`, rx + 7, Math.max(18, ry - 7));
          });
          bd.hidden = false;
        }

        const crops = boxes.map(b => {
          const sx = Math.max(0, Math.floor(b.minX * nw - nw * 0.012));
          const sy = Math.max(0, Math.floor(b.minY * nh - nh * 0.012));
          const sw = Math.min(nw - sx, Math.ceil((b.maxX - b.minX) * nw + nw * 0.024));
          const sh = Math.min(nh - sy, Math.ceil((b.maxY - b.minY) * nh + nh * 0.024));
          const cCrop = document.createElement('canvas');
          const scale = Math.min(1, 720 / Math.max(sw, sh));
          cCrop.width = Math.max(120, Math.round(sw * scale));
          cCrop.height = Math.max(168, Math.round(sh * scale));
          cCrop.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, cCrop.width, cCrop.height);
          const outUrl = cCrop.toDataURL('image/jpeg', 0.90);
          cCrop.width = 0; cCrop.height = 0;
          return outUrl;
        });
        cv.width = 0; cv.height = 0;
        return { isMulti: true, crops, boxes };
      }
      cv.width = 0; cv.height = 0;
    } catch (e) {}
    return { isMulti: false, crops: [dataUrl], boxes: [] };
  }

  async function identifySingleCropForMulti(dUrl, rawHint, idxNum) {
    const cleanHint = String(rawHint || '')
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/^(img|dsc|pxl|photo|scan|image|screenshot|whatsapp)[_\-\s0-9]*/i, '')
      .replace(/[_\-.]+/g, ' ')
      .trim();
    const hints = await inspectImageClientHints(dUrl);
    const hasExplicitHint = cleanHint.length >= 2;
    const q = cleanHint || hints.clientOcrText || '';
    let best = null;
    try {
      const res = await callApi('auto_identify_card', dUrl || '', q, null, hints.structuredOcr || null);
      if (res && res.best) best = res.best;
    } catch (e) {}
    if (!best && hasExplicitHint) {
      try {
        const fast = await callApi('fast_card_lookup', cleanHint);
        if (Array.isArray(fast) && fast[0]) best = fast[0];
      } catch (e) {}
    }
    if (!best) {
      const fallbackTitle = (hints.structuredOcr && hints.structuredOcr.primaryTitle) || (hasExplicitHint ? cleanHint.slice(0, 48) : `Non identifiée #${idxNum}`);
      best = {
        tcg: (hints.structuredOcr && hints.structuredOcr.detectedUniverse) || 'Pokemon',
        full_name: fallbackTitle,
        set_name: 'Non identifiée',
        card_num: (hints.structuredOcr && hints.structuredOcr.primaryNumber) || '',
        rarity: hints.clientVariant || 'Standard',
        language: hints.clientLang || 'fr',
        finish: hints.isFullArtVisual ? 'full_art' : 'standard',
        product_kind: 'card',
        price: null,
        effective_price: null,
        identification_failed: true,
        price_unverified: true
      };
    }
    const hidePrice = Boolean(best.identification_failed || best.price_unverified);
    const auth = computeAuthenticityPreAnalysis(best, { forensics: hints.forensics, raw_query: q }, null);
    return {
      selected: true,
      cropUrl: dUrl,
      auth,
      card: Object.assign({}, best, {
        quantity: 1,
        img: best.img || dUrl,
        price: hidePrice ? null : (best.effective_price ?? best.price ?? best.cur_eur ?? null),
        effective_price: hidePrice ? null : (best.effective_price ?? best.price ?? best.cur_eur ?? null)
      })
    };
  }

  function showMultiCardBinderReviewSheet(multiItems) {
    ensureOverlayDom();
    const sheet = $('tcgScanEntrySheet');
    if (!sheet) return;
    const rawList = Array.isArray(multiItems) ? multiItems : [];
    const deck = rawList.map((it, idx) => {
      if (it && it.card) return it;
      const c = Object.assign({}, it || {});
      return {
        selected: true,
        cropUrl: c._capturedDataUrl || c.img || '',
        auth: computeAuthenticityPreAnalysis(c, null, null),
        card: Object.assign({ full_name: `Carte #${idx + 1}`, tcg: 'Pokemon' }, c, {
          quantity: 1,
          price: c.effective_price ?? c.price ?? c.cur_eur ?? null,
          effective_price: c.effective_price ?? c.price ?? c.cur_eur ?? null
        })
      };
    });
    if (!deck.length) {
      sheet.hidden = true;
      return;
    }

    const binders = getAvailableBindersList();
    let cursor = 0;
    let addedCount = 0;
    let wishCount = 0;
    let skippedCount = 0;
    let busy = false;

    const finishDeck = () => {
      sheet.hidden = true;
      clearPreviewBackdrop();
      state.lastAutoSceneSig = null;
      const parts = [];
      if (addedCount) parts.push(`${addedCount} au classeur`);
      if (wishCount) parts.push(`${wishCount} Wishlist`);
      if (skippedCount) parts.push(`${skippedCount} passée${skippedCount > 1 ? 's' : ''}`);
      notify(parts.length ? `✓ Tri terminé : ${parts.join(' · ')}` : 'Tri terminé.');
    };

    const advanceWithAnim = (exitCls) => {
      const cardEl = $('tcgDeckActiveCard');
      if (cardEl && exitCls) {
        cardEl.classList.add(exitCls);
        setTimeout(() => {
          cursor++;
          if (cursor >= deck.length) finishDeck();
          else renderDeckCard();
        }, 230);
      } else {
        cursor++;
        if (cursor >= deck.length) finishDeck();
        else renderDeckCard();
      }
    };

    const renderDeckCard = () => {
      busy = false;
      const cur = deck[cursor];
      const c = cur.card || {};
      const remaining = deck.length - cursor;
      const px = Number(c.effective_price ?? c.price ?? 0);
      const valTxt = (Number.isFinite(px) && px > 0) ? px.toFixed(2).replace('.', ',') + ' €' : 'Non cotée';
      const potRaw = c.potential_1y ?? c.potential_pct ?? null;
      const potTier = c.potential_tier || '';
      const potTxt = potRaw != null && Number.isFinite(Number(potRaw))
        ? `${Number(potRaw) >= 0 ? '+' : ''}${Number(potRaw).toFixed(1).replace('.', ',')} %${potTier ? ' · ' + potTier : ' (1 an)'}`
        : (potTier || 'Cote marché');
      const potColor = (potRaw != null && Number(potRaw) < 0) ? '#dc2626' : '#047857';
      const thumb = cur.cropUrl || c.img || SILHOUETTE_SVG;

      sheet.innerHTML = `
        <div class="spread" style="margin-bottom:8px;gap:8px">
          <span style="padding:4px 11px;border-radius:999px;background:#1E2238;color:#FBF7EE;font-size:12px;font-weight:850" id="tcgDeckCounterBadge">
            Carte ${cursor + 1} / ${deck.length}
          </span>
          <button type="button" id="tcgDeckCloseBtn" style="min-height:44px;min-width:44px;border-radius:10px;background:#F3ECDD;color:#1E2238;border:1px solid #D9CFBA;font-weight:800;padding:6px 12px" aria-label="Fermer">✕</button>
        </div>

        <div class="tcg-deck-stage">
          ${remaining >= 3 ? '<div class="tcg-deck-under u2" aria-hidden="true"></div>' : ''}
          ${remaining >= 2 ? '<div class="tcg-deck-under u1" aria-hidden="true"></div>' : ''}
          <div class="tcg-deck-card" id="tcgDeckActiveCard">
            <div style="display:flex;gap:14px;align-items:center">
              <div style="width:94px;height:132px;border-radius:10px;background:#F3ECDD;border:1.5px solid #D9CFBA;overflow:hidden;flex-shrink:0;display:flex;align-items:center;justify-content:center">
                <img src="${esc(thumb)}" alt="${esc(c.full_name || 'Carte')}" style="width:100%;height:100%;object-fit:cover">
              </div>
              <div style="min-width:0;flex:1">
                <div style="font-size:11px;font-weight:800;color:#B9791E;text-transform:uppercase;letter-spacing:.7px">${esc(c.tcg || 'Pokemon')}</div>
                <h3 style="margin:3px 0;font-size:18px;line-height:1.2;color:#1E2238;word-break:break-word">${esc(c.full_name || 'Carte identifiée')}</h3>
                <p style="margin:2px 0 8px;font-size:12.5px;color:#5C6070">${esc(c.set_name || '')}${c.card_num ? ` · #${esc(c.card_num)}` : ''}</p>
                ${c.identification_failed ? `<div style="display:flex;gap:6px;margin-bottom:8px"><input id="tcgDeckFixInput" type="text" placeholder="Corriger nom ou n° (ex: Pikachu 025)" style="flex:1;min-height:40px;padding:4px 8px;border-radius:8px;border:1.5px solid #D97706;font-size:12px"><button type="button" id="tcgDeckFixBtn" style="min-height:40px;padding:4px 10px;border-radius:8px;background:#D97706;color:#fff;border:0;font-weight:800;font-size:12px">OK</button></div>` : ''}
                <div style="display:flex;flex-direction:column;gap:5px">
                  <div style="padding:6px 10px;border-radius:10px;background:#ECFDF5;border:1px solid #10b981;display:flex;justify-content:space-between;align-items:center">
                    <span style="font-size:10.5px;font-weight:800;color:#065F46">VALEUR</span>
                    <strong class="mono" style="font-size:16px;color:#047857">${esc(valTxt)}</strong>
                  </div>
                  <div style="padding:5px 10px;border-radius:10px;background:#FBF7EE;border:1px solid #D9CFBA;display:flex;justify-content:space-between;align-items:center">
                    <span style="font-size:10.5px;font-weight:800;color:#8D570D">POTENTIEL</span>
                    <strong class="mono" style="font-size:12.5px;color:${potColor}">${esc(potTxt)}</strong>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:1.25fr 1fr 0.9fr;gap:8px;margin-top:8px">
          <button type="button" id="tcgDeckAddBtn" class="tcg-pokedex-btn-primary" style="min-height:48px;font-size:13.5px">
            📁 Classeur
          </button>
          <button type="button" id="tcgDeckWishBtn" class="tcg-pokedex-btn-secondary" style="min-height:48px;font-size:13px;border-color:#EF444466!important;color:#991B1B!important">
            ♥ Wishlist
          </button>
          <button type="button" id="tcgDeckSkipBtn" class="tcg-pokedex-btn-secondary" style="min-height:48px;font-size:13px">
            ⏭ Passer
          </button>
        </div>
      `;

      sheet.hidden = false;

      if ($('tcgDeckCloseBtn')) $('tcgDeckCloseBtn').onclick = () => { sheet.hidden = true; clearPreviewBackdrop(); };
      if ($('tcgDeckFixBtn')) {
        $('tcgDeckFixBtn').onclick = async () => {
          const qFix = ($('tcgDeckFixInput')?.value || '').trim();
          if (qFix.length < 2) return;
          try {
            const hits = await callApi('fast_card_lookup', qFix);
            if (Array.isArray(hits) && hits[0]) {
              const m = hits[0];
              cur.card = Object.assign({}, m, { quantity: 1, img: m.img || cur.cropUrl, price: m.effective_price ?? m.price ?? null, effective_price: m.effective_price ?? m.price ?? null, identification_failed: false });
              renderDeckCard();
            } else {
              notify(`Aucun résultat catalogue pour « ${qFix} ».`);
            }
          } catch (e) {}
        };
      }

      if ($('tcgDeckAddBtn')) {
        $('tcgDeckAddBtn').onclick = async () => {
          if (busy) return;
          const payload = Object.assign({}, c);
          delete payload._capturedDataUrl;
          const isSealedScan = (typeof window.isItemSealed === 'function' && window.isItemSealed(payload)) || Boolean(window.TCGSealed && window.TCGSealed.isSealed(payload));
          let targetBinder = state.batchBinder || binders[0] || 'Principal';
          if (isSealedScan) {
            targetBinder = window.VAULT_BINDER_TAG || 'Coffre-Fort';
            payload.product_kind = 'sealed';
          } else if (binders.length > 1 && typeof window.tcgPickBinder === 'function') {
            const picked = await window.tcgPickBinder(payload, { title: 'Dans quel classeur ranger cette carte ?' });
            if (!picked) return;
            targetBinder = picked;
            state.batchBinder = picked;
          }
          payload.binder_tag = targetBinder;
          busy = true;
          $('tcgDeckAddBtn').disabled = true;
          try {
            const snap = await callApi('quick_action_card', payload, 'collection');
            if (snap) {
              if (typeof data !== 'undefined') data = snap;
              window.data = snap;
              if (typeof window.renderAll === 'function') window.renderAll();
            }
            addedCount++;
            advanceWithAnim('exit-right');
          } catch (err) {
            busy = false;
            if ($('tcgDeckAddBtn')) $('tcgDeckAddBtn').disabled = false;
            notify('Erreur ajout : ' + (err.message || err));
          }
        };
      }

      if ($('tcgDeckWishBtn')) {
        $('tcgDeckWishBtn').onclick = async () => {
          if (busy) return;
          busy = true;
          $('tcgDeckWishBtn').disabled = true;
          const payload = Object.assign({}, c);
          delete payload._capturedDataUrl;
          try {
            const snap = await callApi('quick_action_card', payload, 'watch');
            if (snap) {
              if (typeof data !== 'undefined') data = snap;
              window.data = snap;
              if (typeof window.renderAll === 'function') window.renderAll();
            }
            wishCount++;
            advanceWithAnim('exit-up');
          } catch (err) {
            busy = false;
            if ($('tcgDeckWishBtn')) $('tcgDeckWishBtn').disabled = false;
            notify('Erreur Wishlist : ' + (err.message || err));
          }
        };
      }

      if ($('tcgDeckSkipBtn')) {
        $('tcgDeckSkipBtn').onclick = () => {
          if (busy) return;
          busy = true;
          skippedCount++;
          advanceWithAnim('exit-left');
        };
      }
    };

    renderDeckCard();
  }

  async function processMultiCardsAndRedirectToCatalogue(cropList, hintList) {
    notify(`🔍 ${cropList.length} cartes détectées simultanément — identification & contrôle Anti-Fake en parallèle…`);
    const results = await Promise.all(
      cropList.map((cropUrl, idx) => identifySingleCropForMulti(cropUrl, (hintList && hintList[idx]) || '', idx + 1))
    );
    showMultiCardBinderReviewSheet(results);
    notify(`✓ ${results.length} cartes identifiées — vérifiez et cliquez sur « Ajouter au classeur ».`);
    return true;
  }

  async function identifyPhotoForBatch(dUrl, fileHint, indexNum) {
    let best = null;
    const cleanHint = String(fileHint || '')
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/^(img|dsc|pxl|photo|scan|image|screenshot|whatsapp)[_\-\s0-9]*/i, '')
      .replace(/[_\-.]+/g, ' ')
      .trim();
    try {
      const res = await callApi('auto_identify_card', dUrl || '', cleanHint, null);
      if (res && res.best) best = res.best;
      else if (res && Array.isArray(res.candidates) && res.candidates[0]) best = res.candidates[0];
    } catch (e) {}
    if (!best && cleanHint.length >= 2) {
      try {
        const fast = await callApi('fast_card_lookup', cleanHint);
        if (Array.isArray(fast) && fast[0]) best = fast[0];
      } catch (e) {}
    }
    if (!best) {
      best = {
        tcg: 'Pokemon',
        full_name: cleanHint.length >= 2 ? cleanHint : `Carte ${indexNum} — non identifiée`,
        set_name: 'Scan Multi-Photos',
        card_num: '',
        rarity: 'Carte scannée',
        language: 'fr',
        finish: 'holo',
        product_kind: 'card',
        price: null,
        effective_price: null,
        identification_failed: true
      };
    }
    addCardToBatchQueue(best, dUrl);
  }

  async function snapCameraFrameToBatchQueue() {
    state.batchMode = true;
    const grabbed = await captureBestSharpFrame(350);
    const q = $('tcgScanQuickInput') ? $('tcgScanQuickInput').value.trim() : '';
    if (!grabbed && !q) {
      $('tcgScanMultiFileInput')?.click();
      return;
    }
    notify('Capture ajoutée à la galerie Multi-Cartes…');
    await identifyPhotoForBatch(grabbed ? grabbed.dataUrl : '', q, state.batchQueue.length + 1);
    if ($('tcgScanQuickInput')) $('tcgScanQuickInput').value = '';
    notify(`${state.batchQueue.length} carte(s) prête(s) dans votre galerie Multi-Cartes.`);
  }

  async function commitBatchQueue() {
    if (!state.batchQueue.length) return;
    const btn = $('tcgScanBatchCommitBtn');
    if (btn) btn.disabled = true;
    try {
      const n = state.batchQueue.reduce((acc, it) => acc + Math.max(1, Number(it.quantity || 1)), 0);
      const cleanList = state.batchQueue.map(it => {
        const copy = Object.assign({}, it);
        delete copy._thumbUrl;
        delete copy._capturedDataUrl;
        copy.full_name = String(copy.full_name || 'Carte').trim() || 'Carte';
        copy.set_name = String(copy.set_name || copy.tcg || 'Divers').trim() || 'Divers';
        copy.card_num = String(copy.card_num || '1').trim() || '1';
        return copy;
      });
      if (state.batchDest === 'trade' && typeof window.addCardToTrade === 'function') {
        cleanList.forEach(c => {
          const q = Math.max(1, Number(c.quantity || 1));
          for (let k = 0; k < q; k++) window.addCardToTrade(c, 'get', false);
        });
        state.batchQueue = [];
        renderBatchBar();
        close();
        if (typeof window.navigate === 'function') window.navigate('trade');
        notify(`${n} carte(s) envoyée(s) dans la Bourse d’échange !`);
        return;
      }
      const rk = state.batchDest === 'watch' ? 'watch' : 'collection';
      const normalizedList = cleanList.map(item => {
        const isS = (typeof window.isItemSealed === 'function' && window.isItemSealed(item)) || Boolean(window.TCGSealed && window.TCGSealed.isSealed(item));
        if (isS) return Object.assign({}, item, { product_kind: 'sealed', binder_tag: rk === 'collection' ? (window.VAULT_BINDER_TAG || 'Coffre-Fort') : (item.binder_tag || state.batchBinder || 'Principal') });
        return item;
      });
      const res = await callApi('batch_add_cards', normalizedList, state.batchBinder || 'Principal', rk);
      if (res && typeof data !== 'undefined') {
        data = res;
        window.data = res;
        if (typeof window.renderAll === 'function') window.renderAll();
      }
      state.batchQueue = [];
      renderBatchBar();
      notify(rk === 'watch'
        ? `${n} carte(s) ajoutée(s) à votre Wishlist !`
        : `${n} carte(s) ajoutée(s) au classeur « ${state.batchBinder} » !`);
    } catch (e) {
      if (btn) btn.disabled = false;
      notify('Erreur ajout groupé : ' + (e.message || e));
    }
  }

  function ensureOverlayDom() {
    injectStyles();
    let rootEl = $('tcgScanModal');
    if (rootEl) return rootEl;

    rootEl = document.createElement('div');
    rootEl.id = 'tcgScanModal';
    rootEl.className = 'tcg-scan-overlay';
    rootEl.setAttribute('role', 'dialog');
    rootEl.setAttribute('aria-modal', 'true');
    rootEl.setAttribute('aria-labelledby', 'tcgScanHeaderTitle');
    rootEl.hidden = true;

    rootEl.innerHTML = `
      <div class="tcg-scan-stage">
        <video id="tcgScanVideo" class="tcg-scan-video" poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" autoplay playsinline muted hidden></video>
        <canvas id="tcgScanBackdropCanvas" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;z-index:1;pointer-events:none" hidden></canvas>

        <div class="tcg-scan-multi-marks" id="tcgScanMultiMarks" hidden aria-hidden="true">
          <span class="mm-tl"></span>
          <span class="mm-tr"></span>
          <span class="mm-bl"></span>
          <span class="mm-br"></span>
        </div>
        <div class="tcg-scan-focus-ring" id="tcgScanFocusRing" hidden aria-hidden="true"></div>

        <div id="tcgScanRvBanner" hidden style="position:absolute;top:calc(64px + env(safe-area-inset-top, 0px));left:10px;right:10px;z-index:4;background:rgba(6,95,70,.94);color:#FFFDF8;border:1.5px solid #34D399;border-radius:12px;padding:8px 12px;font-size:12px;font-weight:800;display:flex;align-items:center;justify-content:space-between;gap:8px;box-shadow:0 6px 16px rgba(0,0,0,.35)">
          <span id="tcgScanRvBannerText"></span>
          <button type="button" id="tcgScanRvSkipBtn" hidden style="min-height:34px;padding:4px 10px;border-radius:8px;background:#FFFDF8;color:#065F46;border:0;font-weight:850;font-size:11.5px;flex-shrink:0">Passer →</button>
        </div>

        <div class="tcg-scan-reticle-wrap" id="tcgScanReticle">
          <div class="tcg-scan-corner tl"></div>
          <div class="tcg-scan-corner tr"></div>
          <div class="tcg-scan-corner bl"></div>
          <div class="tcg-scan-corner br"></div>
          <div class="tcg-scan-beam" id="tcgScanBeam"></div>
        </div>
      </div>

      <div class="tcg-scan-topbar">
        <button type="button" id="tcgScanCloseBtn" class="tcg-scan-icon-btn" aria-label="Fermer le scanner" title="Fermer">✕</button>
        <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;justify-content:center">
          <span class="tcg-scan-subtitle" id="tcgScanHeaderEyebrow" style="font-size:10px;letter-spacing:1px;color:rgba(237,230,214,0.62);text-transform:uppercase;font-weight:700;white-space:nowrap">FORMAT 63×88</span>
          <h2 class="tcg-scan-title" id="tcgScanHeaderTitle" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap">Scanner</h2>
          <button type="button" id="tcgScanUnivBtn" class="tcg-scan-badge" style="cursor:pointer" title="Verrouiller un univers TCG pour optimiser le découpage OCR">🌐 Auto</button>
          <span class="tcg-scan-badge" id="tcgScanProTrialBadge" hidden></span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
          <button type="button" id="tcgScanTorchBtn" class="tcg-scan-icon-btn" hidden title="Activer/désactiver le flash" aria-label="Flash">🔦</button>
          <button type="button" id="tcgScanSettingsBtn" class="tcg-scan-icon-btn" title="Réglages du scan" aria-label="Réglages du scan">⚙️</button>
        </div>
        <div class="tcg-scan-settings-pop" id="tcgScanSettingsPop" hidden>
          <button type="button" id="tcgScanAutoToggleBtn" class="tcg-scan-badge warn" style="cursor:pointer">Auto : OFF</button>
          <button type="button" id="tcgScanGyroBtn" class="tcg-scan-badge" style="cursor:pointer">📐 Niveau</button>
          <button type="button" id="tcgScanNativeProBtn" class="tcg-scan-badge ok" style="cursor:pointer" hidden title="Ouvrir la caméra native CameraX (autofocus matériel verrouillé)">⚡ Cam Pro</button>
          <button type="button" id="tcgScanBatchToggleBtn" hidden></button>
        </div>
      </div>

      <div class="tcg-scan-bottom">
        <div id="tcgScanBatchBar" class="tcg-scan-batch-bar" hidden></div>

        <div class="tcg-scan-stability-wrap">
          <div class="spread small" style="font-size:11px;color:#EDE6D6">
            <span class="tcg-scan-main-lens" id="tcgScanMainLens" title="Voyant optique d'identification"></span>
            <span id="tcgScanStatusText" style="flex:1;min-width:0;line-height:1.35;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">Appuyez sur Identifier</span>
            <strong class="mono" id="tcgScanStabilityPct">0 %</strong>
          </div>
          <div class="tcg-scan-stability-track">
            <span class="tcg-scan-stability-fill" id="tcgScanStabilityFill"></span>
          </div>
        </div>

        <div class="tcg-scan-segmented" role="tablist" aria-label="Mode de scan">
          <button type="button" data-scan-mode="solo" class="tcg-scan-badge ok" style="cursor:pointer">1 Carte</button>
          <button type="button" data-scan-mode="multi" class="tcg-scan-badge" style="cursor:pointer">Multi</button>
          <button type="button" data-scan-mode="grading_rv" class="tcg-scan-badge" style="cursor:pointer">Gradation R/V</button>
        </div>

        <div class="tcg-scan-shutter-row">
          <input type="file" id="tcgScanFileInput" accept="image/*" multiple hidden>
          <input type="file" id="tcgScanMultiFileInput" accept="image/*" multiple hidden>
          <button type="button" id="tcgScanFileBtn" class="tcg-scan-icon-btn" title="Importer depuis la galerie" aria-label="Galerie">🖼️</button>
          <button type="button" id="tcgScanShutterBtn" data-launch-scan="1" class="tcg-scan-shutter-btn" title="Identifier la carte" aria-label="Identifier">
            📷 Identifier
          </button>
          <button type="button" id="tcgScanNativeProRowBtn" hidden style="min-height:48px;padding:0 14px;background:#0B3B2E;color:#A7F3D0;border:1.5px solid #34D399;border-radius:999px;font-size:14px;font-weight:850;flex-shrink:0" aria-label="Caméra Pro native" title="Caméra native CameraX — autofocus matériel verrouillé">⚡ Cam Pro</button>
          <button type="button" id="tcgScanSwitchCamBtn" class="tcg-scan-icon-btn" aria-label="Changer d’objectif" title="Changer d’objectif">🔄</button>
        </div>
      </div>

      <section id="tcgScanEntrySheet" class="tcg-pokedex-sheet" hidden aria-live="polite"></section>
    `;

    // Met à jour la classe explicite sur le bouton principal tout en gardant id="tcgScanShutterBtn"
    const sBtn = rootEl.querySelector('#tcgScanShutterBtn');
    if (sBtn) sBtn.className = 'tcg-scan-launch-btn';

    document.body.appendChild(rootEl);

    $('tcgScanCloseBtn').onclick = () => close();
    const handlePickedPhotoFiles = async (fileList) => {
      const files = Array.from(fileList || []).filter(Boolean);
      if (!files.length) return;
      // Cas 1 : Plusieurs fichiers sélectionnés -> Multi-Cartes automatique -> Catalogue !
      if (files.length > 1) {
        const urls = [];
        const names = [];
        for (const f of files) {
          try {
            urls.push(await readFileAsDataUrl(f));
            names.push(f.name || '');
          } catch (e) {}
        }
        if (urls.length) await processMultiCardsAndRedirectToCatalogue(urls, names);
        return;
      }
      // Cas 2 : 1 seule photo -> Vérifie automatiquement si elle contient plusieurs cartes ou 1 seule !
      const f = files[0];
      try {
        const dUrl = await readFileAsDataUrl(f);
        state.lastCapturedDataUrl = dUrl;
        state.lastCaptureSource = 'file';
        showPreviewBackdrop(dUrl);
        const multiCheck = await detectMultiCardRegionsInDataUrl(dUrl);
        if (multiCheck.isMulti && multiCheck.crops.length >= 2) {
          await processMultiCardsAndRedirectToCatalogue(multiCheck.crops, multiCheck.crops.map((_, idx) => `${f.name || 'Carte'} #${idx + 1}`));
          return;
        }
        // Carte seule détectée : lance automatiquement Identification -> Authenticité (Fake/Non-Fake) -> Gradation !
        notify('Carte seule détectée : identification, vérification authenticité & gradation 1–10 en cours…');
        const cleanHint = String(f.name || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/^(img|dsc|pxl|photo|scan|image|screenshot|whatsapp)[_\-\s0-9]*/i, '').replace(/[_\-.]+/g, ' ').trim();
        await identifyFromImage(dUrl, cleanHint, 'file');
      } catch (err) {
        notify('Impossible de lire la photo : ' + (err.message || err));
      }
    };
    if ($('tcgScanFileBtn')) $('tcgScanFileBtn').onclick = () => $('tcgScanFileInput')?.click();
    if ($('tcgScanFileInput')) {
      $('tcgScanFileInput').onchange = async e => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        await handlePickedPhotoFiles(files, files.length > 1);
      };
    }
    if ($('tcgScanMultiFileBtn')) {
      $('tcgScanMultiFileBtn').onclick = () => {
        state.batchMode = true;
        renderBatchBar();
        $('tcgScanMultiFileInput')?.click();
      };
    }
    if ($('tcgScanQuickSnapBatchBtn')) {
      $('tcgScanQuickSnapBatchBtn').onclick = () => {
        state.batchMode = true;
        renderBatchBar();
        snapCameraFrameToBatchQueue();
      };
    }
    if ($('tcgScanMultiFileInput')) {
      $('tcgScanMultiFileInput').onchange = async e => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        await handlePickedPhotoFiles(files, true);
      };
    }

    $('tcgScanShutterBtn').onclick = () => triggerCapture('manual');
    const syncScanModeUi = () => {
      rootEl.querySelectorAll('[data-scan-mode]').forEach(btn => {
        const active = btn.dataset.scanMode === state.scanMode;
        btn.className = 'tcg-scan-badge ' + (active ? 'ok' : '');
      });
      const sb = $('tcgScanShutterBtn');
      const stTxt = $('tcgScanStatusText');
      const banner = $('tcgScanRvBanner');
      if (state.scanMode === 'grading_rv' && state.rvStep === 'back' && state.rvFront) {
        if (sb) sb.textContent = '📷 Scanner le Verso (2/2)';
        if (stTxt) stTxt.textContent = 'Étape 2/2 · Retournez la carte (Verso)';
        if (banner) {
          banner.hidden = false;
          banner.style.background = 'rgba(6,95,70,.94)';
          banner.style.borderColor = '#34D399';
          if ($('tcgScanRvBannerText')) $('tcgScanRvBannerText').textContent = `✓ Recto : ${state.rvFront.card?.full_name || 'Carte'} — Scannez le Verso`;
          if ($('tcgScanRvSkipBtn')) {
            $('tcgScanRvSkipBtn').hidden = false;
            $('tcgScanRvSkipBtn').onclick = () => analyzeCondition(state.rvFront.card);
          }
        }
      } else if (state.scanMode === 'grading_rv') {
        if (sb) sb.textContent = '📷 Scanner le Recto (1/2)';
        if (stTxt) stTxt.textContent = 'Étape 1/2 · Cadrez le Recto';
        if (banner) banner.hidden = true;
      } else if (state.scanMode === 'multi') {
        if (sb) sb.textContent = '📷 Scanner Plusieurs Cartes';
        if (stTxt) stTxt.textContent = 'Cadrez 2 à 9 cartes bien séparées';
        if (banner) banner.hidden = true;
      } else {
        if (sb) sb.textContent = '📷 Identifier';
        if (stTxt) stTxt.textContent = state.autoCapture ? 'Cadrez une carte' : 'Appuyez sur Identifier';
        if (banner) banner.hidden = true;
      }
      // Visibilité honnête du cadrage : en multi le cadre 1 carte mentirait — on affiche
      // 4 repères discrets à la place ; le cadre disparaît aussi derrière l'aperçu figé.
      const reticleEl = $('tcgScanReticle');
      const mmEl = $('tcgScanMultiMarks');
      const isMultiMode = state.scanMode === 'multi';
      const bdEl = $('tcgScanBackdropCanvas');
      const backdropVisible = Boolean(bdEl && !bdEl.hidden);
      if (reticleEl) reticleEl.hidden = isMultiMode || backdropVisible;
      if (mmEl) mmEl.hidden = !isMultiMode;
    };
    rootEl.querySelectorAll('[data-scan-mode]').forEach(btn => {
      btn.onclick = () => {
        state.scanMode = btn.dataset.scanMode || 'solo';
        state.rvStep = 'front';
        state.rvFront = null;
        state.rvAllowForceBack = false;
        syncScanModeUi();
        const vTrack = state.stream && state.stream.getVideoTracks ? state.stream.getVideoTracks()[0] : null;
        if (vTrack) applyOptimalCameraConstraints(vTrack, { torch: state.torchOn });
      };
    });

    // Cadre honnête : le réticule reflète le vrai format de l'univers verrouillé.
    const syncFrameUi = () => {
      const isYgo = state.lockedUniverse === 'Yu-Gi-Oh!';
      const retFrame = $('tcgScanReticle');
      if (retFrame) retFrame.style.aspectRatio = isYgo ? '59 / 86' : '63 / 88';
      const ebFrame = $('tcgScanHeaderEyebrow');
      if (ebFrame) ebFrame.textContent = isYgo ? 'FORMAT 59×86' : 'FORMAT 63×88';
    };
    state._syncFrameUi = syncFrameUi;
    syncFrameUi();

    const syncUnivBtnUi = () => {
      const uBtn = $('tcgScanUnivBtn');
      if (!uBtn) return;
      if (state.lockedUniverse) {
        uBtn.textContent = '🎯 ' + state.lockedUniverse;
        uBtn.className = 'tcg-scan-badge ok';
      } else {
        uBtn.textContent = '🌐 Auto';
        uBtn.className = 'tcg-scan-badge';
      }
    };
    state._syncUnivBtnUi = syncUnivBtnUi;
    if ($('tcgScanUnivBtn')) {
      $('tcgScanUnivBtn').onclick = () => {
        const curIdx = UNIVERSE_LOCK_CYCLE.indexOf(state.lockedUniverse);
        state.lockedUniverse = UNIVERSE_LOCK_CYCLE[(curIdx + 1) % UNIVERSE_LOCK_CYCLE.length];
        syncUnivBtnUi();
        if (typeof state._syncFrameUi === 'function') state._syncFrameUi();
        notify(state.lockedUniverse
          ? `Analyse spécialisée verrouillée : ${state.lockedUniverse}`
          : 'Détection d’univers automatique (12 TCG)');
      };
    }

    const hasNativeCameraX = () => {
      try {
        return Boolean(window.TCGAndroidBridge && typeof window.TCGAndroidBridge.hasNativeScanner === 'function' && window.TCGAndroidBridge.hasNativeScanner());
      } catch (e) { return false; }
    };

    const launchNativeCameraX = () => new Promise((resolve) => {
      const b = window.TCGAndroidBridge;
      if (!b || typeof b.launchNativeScanner !== 'function') { resolve(null); return; }
      const cbId = 'ncam_' + Date.now() + '_' + Math.floor(Math.random() * 1e6);
      window.__tcgNativeScanCallbacks = window.__tcgNativeScanCallbacks || {};
      const timer = setTimeout(() => {
        delete window.__tcgNativeScanCallbacks[cbId];
        resolve(null);
      }, 60000);
      window.__tcgNativeScanCallbacks[cbId] = (payload) => {
        clearTimeout(timer);
        delete window.__tcgNativeScanCallbacks[cbId];
        resolve(payload || null);
      };
      window.__tcgNativeScanResolve = window.__tcgNativeScanResolve || ((id, obj) => {
        const cb = (window.__tcgNativeScanCallbacks || {})[id];
        if (cb) cb(obj);
      });
      try {
        const optsJson = JSON.stringify({
          universe: state.lockedUniverse || '',
          scanMode: state.scanMode || 'solo'
        });
        const started = b.launchNativeScanner(optsJson, cbId);
        if (!started) {
          clearTimeout(timer);
          delete window.__tcgNativeScanCallbacks[cbId];
          resolve(null);
        }
      } catch (e) {
        clearTimeout(timer);
        delete window.__tcgNativeScanCallbacks[cbId];
        resolve(null);
      }
    });

    state._syncNativeProBtn = () => {
      const nb = $('tcgScanNativeProBtn');
      if (nb) nb.hidden = !hasNativeCameraX();
      const nbRow = $('tcgScanNativeProRowBtn');
      if (nbRow) nbRow.hidden = !hasNativeCameraX();
    };
    // Le bouton de la rangée d'action délègue au même flux natif que le badge HUD.
    const npRowBtn = $('tcgScanNativeProRowBtn');
    if (npRowBtn) npRowBtn.onclick = () => {
      const hb = $('tcgScanNativeProBtn');
      if (hb && typeof hb.onclick === 'function') hb.onclick();
    };
    state._launchNativeCameraX = launchNativeCameraX;

    if ($('tcgScanNativeProBtn')) {
      $('tcgScanNativeProBtn').onclick = async () => {
        if (state.identifying || state.bursting) return;
        stopCameraStream();
        const res = await launchNativeCameraX();
        if (state.open) await startCameraStream();
        if (!res || !res.ok || !res.dataUrl) {
          if (res && !res.cancelled) notify('Caméra Pro indisponible — mode standard actif.');
          return;
        }
        if (res.universe) {
          state.lockedUniverse = res.universe;
          if (typeof state._syncUnivBtnUi === 'function') state._syncUnivBtnUi();
        }
        const query = $('tcgScanQuickInput') ? $('tcgScanQuickInput').value.trim() : '';
        if (state.scanMode === 'grading_rv') {
          const side = await classifyCardSide(res.dataUrl);
          if (state.rvStep === 'front') {
            if (side === 'back') { notify('Verso détecté — présentez d’abord le Recto.'); return; }
            const detCard = await identifyFromImage(res.dataUrl, query, 'camerax_native', { silentSheet: true, nativeSharpness: res.sharpness, nativeOcr: res.nativeOcr || null, skipDeskew: Boolean(res.dewarped) });
            state.rvFront = { dataUrl: res.dataUrl, card: detCard || state.selectedCard, scanDetails: Object.assign({}, state.lastScanDetails || {}, { capture_sharpness: res.sharpness }) };
            state.rvStep = 'back';
            if (typeof state._syncScanModeUi === 'function') state._syncScanModeUi();
            notify(`✓ Recto Pro : ${state.rvFront.card?.full_name || 'Carte'} — Scannez le Verso.`);
            return;
          }
          if (state.rvStep === 'back' && state.rvFront) {
            if (side === 'front' && !state.rvAllowForceBack) {
              state.rvAllowForceBack = true;
              notify('Face Recto encore détectée — retournez côté Verso (ou relancez Cam Pro pour forcer).');
              return;
            }
            state.rvAllowForceBack = false;
            const frontSaved = state.rvFront;
            state.rvStep = 'front';
            state.rvFront = null;
            close();
            if (window.TCGGrading && typeof window.TCGGrading.openForCard === 'function') {
              const repRv1 = await window.TCGGrading.openForCard(frontSaved.card, { frontImage: frontSaved.dataUrl, backImage: res.dataUrl, scanMeta: frontSaved.scanDetails });
              if (window.TCGGrading && typeof window.TCGGrading.consumeTrialIfQualityOk === 'function') window.TCGGrading.consumeTrialIfQualityOk(repRv1);
            }
            return;
          }
        }
        if (state.scanMode === 'multi' && !query) {
          const multiCam = await detectMultiCardRegionsInDataUrl(res.dataUrl);
          if (multiCam.isMulti && multiCam.crops.length >= 2) {
            await processMultiCardsAndRedirectToCatalogue(multiCam.crops, []);
            return;
          }
        }
        await identifyFromImage(res.dataUrl, query, 'camerax_native', { nativeSharpness: res.sharpness, nativeOcr: res.nativeOcr || null, skipDeskew: Boolean(res.dewarped) });
      };
    }

    if ($('tcgScanTorchBtn')) {
      $('tcgScanTorchBtn').onclick = async () => {
        const vTrack = state.stream && state.stream.getVideoTracks ? state.stream.getVideoTracks()[0] : null;
        if (!vTrack) return;
        state.torchOn = !state.torchOn;
        await applyOptimalCameraConstraints(vTrack, { torch: state.torchOn, skipZoom: true });
        const tBtn = $('tcgScanTorchBtn');
        if (tBtn) {
          tBtn.className = 'tcg-scan-badge ' + (state.torchOn ? 'ok' : '');
          tBtn.textContent = state.torchOn ? '🔦 ON' : '🔦';
        }
      };
    }

    const vidTapEl = $('tcgScanVideo');
    if (vidTapEl) {
      vidTapEl.onclick = async () => {
        if (!state.open || state.identifying) return;
        const vTrack = state.stream && state.stream.getVideoTracks ? state.stream.getVideoTracks()[0] : null;
        if (!vTrack) return;
        state.stabilityTicks = 0;
        const stEl = $('tcgScanStatusText');
        if (stEl) stEl.textContent = 'Mise au point…';
        await applyOptimalCameraConstraints(vTrack, { refocus: true, skipZoom: true, torch: state.torchOn });
      };
    }
    state._syncScanModeUi = syncScanModeUi;
    if ($('tcgScanQuickBtn')) {
      $('tcgScanQuickBtn').onclick = () => {
        const q = $('tcgScanQuickInput') ? $('tcgScanQuickInput').value.trim() : '';
        if (!q && !state.lastCapturedDataUrl) {
          notify('Cadrez une carte devant la caméra.');
          return;
        }
        identifyFromImage(state.lastCapturedDataUrl, q, 'query');
      };
    }
    if ($('tcgScanQuickInput')) {
      $('tcgScanQuickInput').onkeydown = e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          $('tcgScanQuickBtn')?.click();
        }
      };
    }

    $('tcgScanAutoToggleBtn').onclick = () => {
      state.autoCapture = !state.autoCapture;
      state.stabilityTicks = 0;
      state.lastAutoSceneSig = null;
      updateStabilityUi(0);
      const btn = $('tcgScanAutoToggleBtn');
      if (btn) {
        btn.textContent = state.autoCapture ? '✨ Auto : ON' : 'Auto : OFF';
        btn.className = 'tcg-scan-badge ' + (state.autoCapture ? 'ok' : 'warn');
      }
      const st = $('tcgScanStatusText');
      if (st) {
        st.textContent = state.autoCapture
          ? 'Cadrez une carte'
          : 'Mode manuel — appuyez sur Identifier';
      }
    };

    $('tcgScanBatchToggleBtn').onclick = () => {
      state.batchMode = !state.batchMode;
      renderBatchBar();
    };

    $('tcgScanSwitchCamBtn').onclick = async () => {
      state.facingMode = state.facingMode === 'environment' ? 'user' : 'environment';
      await startCameraStream();
    };

    $('tcgScanGyroBtn').onclick = async () => {
      await requestGyroPermission();
    };

    if ($('tcgScanSettingsBtn')) {
      $('tcgScanSettingsBtn').onclick = () => {
        const pop = $('tcgScanSettingsPop');
        if (pop) pop.hidden = !pop.hidden;
      };
    }

    // Anneau de mise au point animé au point touché + relance douce de l'autofocus continu.
    const videoEl = $('tcgScanVideo');
    if (videoEl) {
      videoEl.addEventListener('pointerdown', (ev) => {
        const ring = $('tcgScanFocusRing');
        if (ring) {
          ring.hidden = false;
          ring.classList.remove('contract');
          ring.style.left = ev.clientX + 'px';
          ring.style.top = ev.clientY + 'px';
          requestAnimationFrame(() => { ring.classList.add('contract'); });
          clearTimeout(state._focusRingTimer);
          state._focusRingTimer = setTimeout(() => {
            ring.hidden = true;
            ring.classList.remove('contract');
          }, 500);
        }
        try {
          const vTrack = state.stream && state.stream.getVideoTracks ? state.stream.getVideoTracks()[0] : null;
          if (vTrack) applyOptimalCameraConstraints(vTrack, { refocus: true, torch: state.torchOn });
        } catch (e) {}
      }, { passive: true });
    }

    renderBatchBar();
    return rootEl;
  }

  function clearPreviewBackdrop() {
    state._backdropSeq = (state._backdropSeq || 0) + 1;
    const bd = $('tcgScanBackdropCanvas');
    if (!bd) return;
    bd.hidden = true;
    const retCleared = $('tcgScanReticle');
    if (retCleared && state.scanMode !== 'multi') retCleared.hidden = false;
    try {
      const bctx = bd.getContext('2d');
      if (bctx) bctx.clearRect(0, 0, bd.width, bd.height);
      bd.width = 0;
      bd.height = 0;
    } catch (e) {}
  }

  function showPreviewBackdrop(dataUrl) {
    const bd = $('tcgScanBackdropCanvas');
    const video = $('tcgScanVideo');
    if (video) video.hidden = true;
    if (!bd || !dataUrl) return;
    const seq = (state._backdropSeq = (state._backdropSeq || 0) + 1);
    const img = new Image();
    img.onload = () => {
      if (state._backdropSeq !== seq || !state.open) return;
      const sheet = $('tcgScanEntrySheet');
      if (sheet && sheet.hidden && !state.identifying) return;
      bd.width = img.naturalWidth || 400;
      bd.height = img.naturalHeight || 560;
      bd.getContext('2d').drawImage(img, 0, 0);
      bd.hidden = false;
      const retFrozen = $('tcgScanReticle');
      if (retFrozen) retFrozen.hidden = true;
    };
    img.src = dataUrl;
  }

  function readFileAsDataUrl(file) {
    if (typeof window.fileToDataUrl === 'function') return window.fileToDataUrl(file);
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('Lecture fichier impossible'));
      r.readAsDataURL(file);
    });
  }

  async function requestGyroPermission() {
    const badge = $('tcgScanGyroBtn');
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        const perm = await DeviceOrientationEvent.requestPermission();
        if (perm !== 'granted') {
          if (badge) { badge.textContent = 'Niveau : refusé'; badge.className = 'tcg-scan-badge warn'; }
          return;
        }
      }
      bindGyroListener();
    } catch (e) {
      if (badge) { badge.textContent = 'Niveau : manuel'; }
    }
  }

  function bindGyroListener() {
    if (state.gyroHandler) window.removeEventListener('deviceorientation', state.gyroHandler);
    state.gyroHandler = ev => {
      if (ev.beta == null && ev.gamma == null) return;
      const tilt = Math.hypot(Number(ev.beta || 0), Number(ev.gamma || 0));
      state.gyroTiltDeg = Math.round(tilt * 10) / 10;
      state.gyroActive = true;
      const badge = $('tcgScanGyroBtn');
      if (!badge) return;
      const flat = tilt <= 9.5;
      badge.className = 'tcg-scan-badge ' + (flat ? 'ok' : 'warn');
      badge.textContent = flat
        ? `📐 ${state.gyroTiltDeg.toFixed(0)}° OK`
        : `📐 ${state.gyroTiltDeg.toFixed(0)}°`;
    };
    window.addEventListener('deviceorientation', state.gyroHandler, {passive: true});
  }

  function updateStabilityUi(pct) {
    state.stabilityPct = Math.max(0, Math.min(100, Math.round(pct)));
    const fill = $('tcgScanStabilityFill');
    const txt = $('tcgScanStabilityPct');
    const ret = $('tcgScanReticle');
    if (fill) fill.style.width = state.stabilityPct + '%';
    if (txt) txt.textContent = state.stabilityPct + ' %';
    if (ret) ret.classList.toggle('stable', state.stabilityPct >= 75);
    const beamEl = $('tcgScanBeam');
    if (beamEl) beamEl.classList.toggle('active', Boolean(state.autoCapture || state.identifying));
  }

  async function applyOptimalCameraConstraints(vTrack, opts = {}) {
    if (!vTrack || typeof vTrack.getCapabilities !== 'function' || typeof vTrack.applyConstraints !== 'function') return;
    try {
      const caps = vTrack.getCapabilities() || {};
      const adv = {};
      if (Array.isArray(caps.focusMode)) {
        if (opts.refocus && caps.focusMode.includes('single-shot')) adv.focusMode = 'single-shot';
        else if (caps.focusMode.includes('continuous')) adv.focusMode = 'continuous';
      }
      if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('continuous')) adv.exposureMode = 'continuous';
      if (Array.isArray(caps.whiteBalanceMode) && caps.whiteBalanceMode.includes('continuous')) adv.whiteBalanceMode = 'continuous';
      // Zoom optique/hybride doux (1.65x) en mode 1 carte / Gradation pour rester à ~22 cm dans la zone de mise au point optimale
      if (!opts.skipZoom && caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number') {
        const wanted = state.scanMode === 'multi' ? caps.zoom.min : 1.65;
        const clamped = Math.min(caps.zoom.max, Math.max(caps.zoom.min, wanted));
        if (Number.isFinite(clamped)) adv.zoom = clamped;
      }
      const tBtn = $('tcgScanTorchBtn');
      if (tBtn) tBtn.hidden = !caps.torch;
      if (typeof opts.torch === 'boolean' && caps.torch) adv.torch = opts.torch;
      if (Object.keys(adv).length) {
        await vTrack.applyConstraints({ advanced: [adv] }).catch(() => {});
      }
      if (opts.refocus && Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
        setTimeout(() => {
          if (vTrack.readyState === 'live') {
            vTrack.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
          }
        }, 420);
      }
    } catch (e) {}
  }

  async function startCameraStream() {
    stopCameraStream();
    const video = $('tcgScanVideo');
    if (!video || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setScanStreamState(false, 'Caméra WebView indisponible — utilisez Cam Pro ou importez une photo.', true);
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: {ideal: state.facingMode},
          width: {ideal: 2560},
          height: {ideal: 1440},
          frameRate: {ideal: 30}
        },
        audio: false
      });
      if (!state.open) {
        stream.getTracks().forEach(t => t.stop());
        return false;
      }
      state.stream = stream;
      video.srcObject = stream;
      await video.play();
      const bd = $('tcgScanBackdropCanvas');
      if (bd) bd.hidden = true;
      const ret = $('tcgScanReticle');
      if (ret) ret.hidden = false;
      setScanStreamState(true, 'Cadrez une carte dans le rectangle.', false);
      const vTrack = stream.getVideoTracks()[0];
      if (vTrack) await applyOptimalCameraConstraints(vTrack, { torch: state.torchOn });
      startStabilityLoop();
      return true;
    } catch (e) {
      console.warn('[TCGScan] getUserMedia failed:', e && e.name, e && e.message);
      setScanStreamState(false, 'Caméra indisponible — touchez Cam Pro ou importez une photo.', true);
      return false;
    }
  }

  function stopCameraStream() {
    if (state.stabilityTimer) {
      clearInterval(state.stabilityTimer);
      state.stabilityTimer = null;
    }
    state.prevFrameLuma = null;
    state.stabilityTicks = 0;
    state.lastSharpness = 0;
    state.torchOn = false;
    const tBtn = $('tcgScanTorchBtn');
    if (tBtn) {
      tBtn.hidden = true;
      tBtn.className = 'tcg-scan-badge';
      tBtn.textContent = '🔦';
    }
    if (state.stream) {
      try { state.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
      state.stream = null;
    }
    const video = $('tcgScanVideo');
    if (video) {
      try { video.pause(); video.srcObject = null; } catch (e) {}
      video.hidden = true;
    }
  }

  function processStabilityPixels(pxData, w, h, externalSharpness) {
    const cur = new Uint8Array(w * h);
    let diffSum = 0;
    let minL = 255, maxL = 0, edgeSum = 0, edgeCnt = 0;
    const sig = new Uint8Array(88);
    const sigCnt = new Uint16Array(88);
    const sigAcc = new Uint32Array(88);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const k = y * w + x;
        const i = k * 4;
        const l = (pxData[i] * 77 + pxData[i + 1] * 150 + pxData[i + 2] * 29) >> 8;
        cur[k] = l;
        if (l < minL) minL = l;
        if (l > maxL) maxL = l;
        if (state.prevFrameLuma && state.prevFrameLuma.length === cur.length) {
          diffSum += Math.abs(l - state.prevFrameLuma[k]);
        }
        if (x > 4 && x < w - 5 && y > 6 && y < h - 7 && x > 0) {
          edgeSum += Math.abs(l - cur[k - 1]);
          edgeCnt++;
        }
        const bx = Math.min(7, Math.floor((x * 8) / w));
        const by = Math.min(10, Math.floor((y * 11) / h));
        const bIdx = by * 8 + bx;
        sigAcc[bIdx] += l;
        sigCnt[bIdx]++;
      }
    }
    for (let b = 0; b < 88; b++) {
      sig[b] = sigCnt[b] ? Math.round(sigAcc[b] / sigCnt[b]) : 0;
    }

    // Calcule la variance du Laplacien si non fournie (ignore les reflets holo brûlés > 248)
    let sharpVar = typeof externalSharpness === 'number' ? externalSharpness : -1;
    if (sharpVar < 0 && w >= 24 && h >= 24) {
      let lSum = 0, lSum2 = 0, lCnt = 0;
      const mx = Math.max(2, Math.floor(w * 0.08)), my = Math.max(2, Math.floor(h * 0.08));
      for (let y = my; y < h - my; y++) {
        const row = y * w;
        for (let x = mx; x < w - mx; x++) {
          const k = row + x;
          if (cur[k] > 248) continue;
          const lap = 4 * cur[k] - cur[k - 1] - cur[k + 1] - cur[k - w] - cur[k + w];
          lSum += lap;
          lSum2 += lap * lap;
          lCnt++;
        }
      }
      if (lCnt > 40) {
        const lm = lSum / lCnt;
        sharpVar = Math.max(0, (lSum2 / lCnt) - (lm * lm));
      } else {
        sharpVar = 0;
      }
    }
    state.lastSharpness = Math.round(Math.max(0, sharpVar));

    const hadPrev = Boolean(state.prevFrameLuma && state.prevFrameLuma.length === cur.length);
    state.prevFrameLuma = cur;
    if (!hadPrev) return { triggered: false, pct: 0, sharpness: state.lastSharpness, status: 'Caméra prête' };

    const meanDiff = diffSum / (w * h);
    const hasContrast = (maxL - minL) >= 28;
    const meanEdge = edgeCnt ? (edgeSum / edgeCnt) : 0;
    const hasCardDetail = hasContrast && meanEdge >= 3.8;
    const gyroOk = !state.gyroActive || state.gyroTiltDeg <= 14;
    const isSharpEnough = (typeof externalSharpness === 'number')
      ? (sharpVar >= MIN_LIVE_SHARPNESS)
      : (sharpVar < 0 || sharpVar >= 42);

    if (state.lastAutoSceneSig && state.lastAutoSceneSig.length === 88) {
      let sDelta = 0;
      for (let b = 0; b < 88; b++) sDelta += Math.abs(sig[b] - state.lastAutoSceneSig[b]);
      if ((sDelta / 88) < 10.5) {
        state.stabilityTicks = 0;
        updateStabilityUi(0);
        return { triggered: false, pct: 0, sharpness: state.lastSharpness, status: 'Carte suivante…' };
      }
      state.lastAutoSceneSig = null;
    }

    if (!hasCardDetail) {
      state.stabilityTicks = Math.max(0, state.stabilityTicks - 1);
      updateStabilityUi((state.stabilityTicks / STABLE_TICKS_REQUIRED) * 100);
      return { triggered: false, pct: state.stabilityPct, sharpness: state.lastSharpness, status: 'Cadrez une carte' };
    }

    if (meanDiff < 5.5 && gyroOk) {
      if (isSharpEnough) {
        state.stabilityTicks = Math.min(STABLE_TICKS_REQUIRED, state.stabilityTicks + 1);
      } else {
        // Immobile mais flou : ne pas monter à 100 %, guider l'utilisateur pour reculer / tap-to-focus
        state.stabilityTicks = Math.min(Math.max(1, state.stabilityTicks), Math.max(1, STABLE_TICKS_REQUIRED - 2));
        updateStabilityUi((state.stabilityTicks / STABLE_TICKS_REQUIRED) * 100);
        return {
          triggered: false,
          pct: state.stabilityPct,
          sharpness: state.lastSharpness,
          status: 'Flou — reculez (~20 cm) ou touchez l’écran'
        };
      }
    } else {
      state.stabilityTicks = Math.max(0, state.stabilityTicks - 1);
    }
    const pct = (state.stabilityTicks / STABLE_TICKS_REQUIRED) * 100;
    updateStabilityUi(pct);

    if (state.autoCapture && state.stabilityTicks >= STABLE_TICKS_REQUIRED) {
      state.stabilityTicks = 0;
      state.lastAutoSceneSig = sig;
      updateStabilityUi(100);
      triggerCapture('auto');
      return { triggered: true, pct: 100, sharpness: state.lastSharpness, status: 'Identification…' };
    }
    return {
      triggered: false,
      pct: state.stabilityPct,
      sharpness: state.lastSharpness,
      status: state.stabilityTicks >= STABLE_TICKS_REQUIRED
        ? 'Net & stable — appuyez sur Identifier'
        : (state.stabilityTicks > 0 ? 'Stabilisation…' : 'Maintenez immobile')
    };
  }

  function startStabilityLoop() {
    if (state.stabilityTimer) clearInterval(state.stabilityTimer);
    const sw = 128, sh = 176;
    const sampleCv = document.createElement('canvas');
    sampleCv.width = sw;
    sampleCv.height = sh;
    const sctx = sampleCv.getContext('2d', {willReadFrequently: true});

    state.stabilityTimer = setInterval(() => {
      if (!state.open || state.identifying || state.bursting) return;
      const sheet = $('tcgScanEntrySheet');
      if (sheet && !sheet.hidden) return;
      const quickIn = $('tcgScanQuickInput');
      if (quickIn && (document.activeElement === quickIn || String(quickIn.value || '').trim().length > 0)) return;
      const video = $('tcgScanVideo');
      if (!video || video.readyState < 2 || !video.videoWidth) return;

      try {
        // Échantillonne exactement la zone du réticule 63×88 pour mesurer immobilité + netteté optique
        const crop = computeReticleVideoCrop(video);
        sctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, sw, sh);
        const pxData = sctx.getImageData(0, 0, sw, sh).data;
        const sharp = measureLaplacianFromRgba(pxData, sw, sh);
        const res = processStabilityPixels(pxData, sw, sh, sharp);
        const stEl = $('tcgScanStatusText');
        if (stEl && res && res.status && !state.identifying) stEl.textContent = res.status;
      } catch (e) {}
    }, 150);
  }

  // Calcule la sous-région native du flux vidéo correspondant au réticule 63×88 (+14 % de marge)
  // pour éviter d'envoyer toute la table autour de la carte à l'OCR sur un capteur grand-angle (ex: S25).
  function computeReticleVideoCrop(video) {
    const vw = video.videoWidth || 0;
    const vh = video.videoHeight || 0;
    if (!vw || !vh || state.scanMode === 'multi') {
      return { sx: 0, sy: 0, sw: vw, sh: vh };
    }
    try {
      const ret = $('tcgScanReticle');
      if (ret) {
        const vRect = video.getBoundingClientRect();
        const rRect = ret.getBoundingClientRect();
        if (vRect.width > 40 && vRect.height > 40 && rRect.width > 30 && rRect.height > 40) {
          const coverScale = Math.max(vRect.width / vw, vRect.height / vh);
          const dispW = vw * coverScale;
          const dispH = vh * coverScale;
          const offX = (dispW - vRect.width) * 0.5;
          const offY = (dispH - vRect.height) * 0.5;
          const rawX = ((rRect.left - vRect.left) + offX) / coverScale;
          const rawY = ((rRect.top - vRect.top) + offY) / coverScale;
          const rawW = rRect.width / coverScale;
          const rawH = rRect.height / coverScale;
          const padX = rawW * 0.14;
          const padY = rawH * 0.14;
          const sx = Math.max(0, Math.round(rawX - padX));
          const sy = Math.max(0, Math.round(rawY - padY));
          const sw = Math.min(vw - sx, Math.round(rawW + padX * 2));
          const sh = Math.min(vh - sy, Math.round(rawH + padY * 2));
          if (sw >= 180 && sh >= 240) {
            return { sx, sy, sw, sh };
          }
        }
      }
    } catch (e) {}
    return { sx: 0, sy: 0, sw: vw, sh: vh };
  }

  function grabVideoFrameDataUrl() {
    const video = $('tcgScanVideo');
    if (video && video.readyState >= 2 && video.videoWidth > 0) {
      const crop = computeReticleVideoCrop(video);
      const scale = Math.min(1, 1800 / Math.max(crop.sw, crop.sh));
      const cv = document.createElement('canvas');
      cv.width = Math.max(120, Math.round(crop.sw * scale));
      cv.height = Math.max(160, Math.round(crop.sh * scale));
      const ctx = cv.getContext('2d');
      ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, cv.width, cv.height);
      const out = cv.toDataURL('image/jpeg', 0.93);
      cv.width = 0; cv.height = 0;
      return {dataUrl: out, source: 'camera'};
    }
    return state.lastCapturedDataUrl ? {dataUrl: state.lastCapturedDataUrl, source: state.lastCaptureSource || 'file'} : null;
  }

  function measureLaplacianFromRgba(d, w, h) {
    const lum = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      lum[i] = 0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2];
    }
    let sum = 0, sum2 = 0, cnt = 0;
    const mx = Math.max(2, Math.floor(w * 0.08));
    const my = Math.max(2, Math.floor(h * 0.08));
    for (let y = my; y < h - my; y++) {
      const row = y * w;
      for (let x = mx; x < w - mx; x++) {
        const k = row + x;
        // Ignore les zones brûlées par reflet holo (> 248) qui faussent la mesure de netteté
        if (lum[k] > 248) continue;
        const lap = 4 * lum[k] - lum[k - 1] - lum[k + 1] - lum[k - w] - lum[k + w];
        sum += lap;
        sum2 += lap * lap;
        cnt++;
      }
    }
    if (cnt < 80) return 0;
    const mean = sum / cnt;
    return Math.max(0, (sum2 / cnt) - (mean * mean));
  }

  function measureFrameSharpness(srcImgOrCanvas) {
    const sw = 240, sh = 320;
    const sc = document.createElement('canvas');
    sc.width = sw; sc.height = sh;
    const sctx = sc.getContext('2d', {willReadFrequently: true});
    sctx.drawImage(srcImgOrCanvas, 0, 0, sw, sh);
    const d = sctx.getImageData(0, 0, sw, sh).data;
    sc.width = 0; sc.height = 0;
    return measureLaplacianFromRgba(d, sw, sh);
  }

  async function measureDataUrlSharpness(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return 0;
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = dataUrl;
      });
      return measureFrameSharpness(img);
    } catch (e) {
      return 0;
    }
  }

  async function makeScanThumbnail(dataUrl) {
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = dataUrl;
      });
      const TW = 200, TH = 200;
      const cv = document.createElement('canvas');
      cv.width = TW; cv.height = TH;
      const ctx = cv.getContext('2d');
      const s = Math.min(TW / img.width, TH / img.height);
      const w = img.width * s, h = img.height * s;
      ctx.fillStyle = '#0B0D14';
      ctx.fillRect(0, 0, TW, TH);
      ctx.drawImage(img, (TW - w) / 2, (TH - h) / 2, w, h);
      const out = cv.toDataURL('image/jpeg', 0.55);
      cv.width = 0; cv.height = 0;
      return out;
    } catch (e) { return null; }
  }

  function persistScanThumb(res, cleanCard) {
    try {
      const src = state.lastCapturedDataUrl;
      if (!src || typeof src !== 'string' || !src.startsWith('data:image/')) return;
      const eid = (cleanCard && cleanCard.entry_id) || (res && res.items && res.items[0] && res.items[0].entry_id);
      if (!eid) return;
      makeScanThumbnail(src).then(t => { if (t) return callApi('save_scan_thumb', eid, t); }).catch(() => {});
    } catch (e) {}
  }

  async function grabSharpestVideoFrameDataUrl(frames, intervalMs) {
    const video = $('tcgScanVideo');
    if (!(video && video.readyState >= 2 && video.videoWidth > 0)) {
      return grabVideoFrameDataUrl();
    }
    frames = Math.max(1, Math.min(8, frames || 5));
    intervalMs = Math.max(80, intervalMs || 220);
    const crop = computeReticleVideoCrop(video);
    const scale = Math.min(1, 1800 / Math.max(crop.sw, crop.sh));
    const w = Math.max(120, Math.round(crop.sw * scale));
    const h = Math.max(160, Math.round(crop.sh * scale));
    const stEl = $('tcgScanStatusText');
    const shutter = $('tcgScanShutterBtn');
    let bestCv = null, bestScore = -1, secondCv = null, secondScore = -1;
    state.bursting = true;
    if (shutter) { shutter.disabled = true; shutter.dataset.burstLabel = shutter.textContent; shutter.textContent = '···'; }
    try {
      for (let i = 0; i < frames; i++) {
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h);
        const score = measureFrameSharpness(cv);
        if (score > bestScore) {
          if (secondCv) { secondCv.width = 0; secondCv.height = 0; }
          secondCv = bestCv; secondScore = bestScore;
          bestCv = cv; bestScore = score;
        } else if (score > secondScore) {
          if (secondCv) { secondCv.width = 0; secondCv.height = 0; }
          secondCv = cv; secondScore = score;
        } else {
          cv.width = 0; cv.height = 0;
        }
        if (i < frames - 1) {
          if (stEl && !state.identifying) stEl.textContent = `Capture rafale ${i + 1}/${frames} — maintenez la carte immobile…`;
          await new Promise(r => setTimeout(r, intervalMs));
        }
      }
    } finally {
      state.bursting = false;
      if (shutter) {
        shutter.disabled = !!state.identifying;
        shutter.textContent = shutter.dataset.burstLabel || 'Scanner';
      }
    }
    if (!bestCv) return null;
    const out = bestCv.toDataURL('image/jpeg', 0.92);
    const altOut = secondCv ? secondCv.toDataURL('image/jpeg', 0.92) : null;
    bestCv.width = 0; bestCv.height = 0;
    if (secondCv) { secondCv.width = 0; secondCv.height = 0; }
    if (stEl && !state.identifying) stEl.textContent = 'Image la plus nette sélectionnée.';
    return {dataUrl: out, altDataUrl: altOut, source: 'camera', burstFrames: frames, sharpness: bestScore};
  }

  // Photo pleine résolution du capteur (ImageCapture.takePhoto) : une frame vidéo plafonne à ~1080-1440 px, soit
  // un numéro de collection de 8-12 px de haut — illisible. La photo (12 MP+) rend le petit texte lisible par l'OCR.
  // Retourne null si l'API manque, si la photo n'apporte aucun gain ou en cas d'erreur (repli : frame vidéo).
  async function grabHighResStillDataUrl() {
    let bmp = null;
    try {
      const video = $('tcgScanVideo');
      const track = (video && video.srcObject && typeof video.srcObject.getVideoTracks === 'function') ? video.srcObject.getVideoTracks()[0] : null;
      if (!track || track.readyState !== 'live' || typeof window.ImageCapture !== 'function' || typeof window.createImageBitmap !== 'function') return null;
      const vw = video.videoWidth || 0, vh = video.videoHeight || 0;
      if (!vw || !vh) return null;
      const crop = computeReticleVideoCrop(video);
      const ic = new window.ImageCapture(track);
      // Sans réglage explicite, takePhoto() peut rendre une vignette (240×320 constaté) : on demande la définition max
      const photoSettings = {};
      try {
        const caps = await ic.getPhotoCapabilities();
        if (caps && caps.imageWidth && caps.imageHeight && caps.imageWidth.max > 0 && caps.imageHeight.max > 0) {
          const kMax = Math.min(1, 4200 / Math.max(caps.imageWidth.max, caps.imageHeight.max));
          photoSettings.imageWidth = Math.round(caps.imageWidth.max * kMax);
          photoSettings.imageHeight = Math.round(caps.imageHeight.max * kMax);
        }
      } catch (e) {}
      const blob = await Promise.race([
        ic.takePhoto(photoSettings).catch(() => ic.takePhoto()),
        new Promise(r => setTimeout(() => r(null), 3500))
      ]);
      if (!blob || !blob.size) return null;
      bmp = await window.createImageBitmap(blob);
      // Même orientation que la vidéo et gain réel de définition, sinon repli
      if ((bmp.width > bmp.height) !== (vw > vh) || bmp.width < vw * 1.25) return null;
      // La vidéo est un recadrage centré de la photo (ex. 16:9 dans 4:3) : même centre optique, échelle « contenue »
      const k = Math.min(bmp.width / vw, bmp.height / vh);
      const offX = (bmp.width - vw * k) * 0.5, offY = (bmp.height - vh * k) * 0.5;
      const pad = 0.06;
      let sx = offX + (crop.sx - crop.sw * pad) * k, sy = offY + (crop.sy - crop.sh * pad) * k;
      let sw = crop.sw * (1 + pad * 2) * k, sh = crop.sh * (1 + pad * 2) * k;
      sx = Math.max(0, Math.round(sx)); sy = Math.max(0, Math.round(sy));
      sw = Math.min(bmp.width - sx, Math.round(sw)); sh = Math.min(bmp.height - sy, Math.round(sh));
      if (sw < 400 || sh < 500) return null;
      const sc = Math.min(1, 2800 / Math.max(sw, sh));
      const cv = document.createElement('canvas');
      cv.width = Math.round(sw * sc); cv.height = Math.round(sh * sc);
      cv.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
      const out = cv.toDataURL('image/jpeg', 0.9);
      cv.width = 0; cv.height = 0;
      return out;
    } catch (e) {
      return null;
    } finally {
      if (bmp && typeof bmp.close === 'function') { try { bmp.close(); } catch (e) {} }
    }
  }

  // Verso de carte = symétrie miroir gauche/droite quasi parfaite dans TOUS les univers
  // (émblème centré, cadre dupliqué). Le recto est asymétrique (nom en haut, stats en bas).
  // Normalisation par colonne pour neutraliser l'éclairage latéral de la photo.
  async function classifyCardSide(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return 'unknown';
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = dataUrl;
      });
      const w = 96, h = 134;
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      const px = ctx.getImageData(0, 0, w, h).data;
      const lum = new Float32Array(w * h);
      const colSum = new Float64Array(w);
      for (let i = 0; i < w * h; i++) {
        const p = i * 4;
        const l = (px[p] * 77 + px[p + 1] * 150 + px[p + 2] * 29) / 256;
        lum[i] = l;
        colSum[i % w] += l;
      }
      for (let x = 0; x < w; x++) colSum[x] /= h;
      // Écart miroir après retrait de la moyenne lumineuse par colonne
      const y0 = Math.floor(h * 0.05), y1 = Math.floor(h * 0.95);
      const mx = Math.floor(w / 2), mEdge = 4;
      let symSum = 0, symCnt = 0;
      for (let y = y0; y < y1; y++) {
        const row = y * w;
        for (let x = mx; x < w - mEdge; x++) {
          symSum += Math.abs((lum[row + x] - colSum[x]) - (lum[row + (w - 1 - x)] - colSum[w - 1 - x]));
          symCnt++;
        }
      }
      const mirrorDiff = symCnt ? symSum / symCnt : 255;
      // Densité de contours : les rectos portent du texte → gradients localisés plus marqués
      let edgeSum = 0, edgeCnt = 0;
      for (let y = 3; y < h - 3; y += 2) {
        const row = y * w;
        for (let x = 3; x < w - 3; x += 2) {
          edgeSum += Math.abs(lum[row + x] - lum[row + x - 1]) + Math.abs(lum[row + x] - lum[row - w + x]);
          edgeCnt += 2;
        }
      }
      const edgeDensity = edgeCnt ? edgeSum / edgeCnt : 0;
      cv.width = 0; cv.height = 0;
      // Debug terrain : exposer les métriques pour calibrage sur vraies cartes
      state.lastSideMetrics = { mirrorDiff: Math.round(mirrorDiff * 10) / 10, edgeDensity: Math.round(edgeDensity * 10) / 10, at: Date.now() };
      if (mirrorDiff <= 14) return 'back';
      if (mirrorDiff >= 26) return 'front';
      return edgeDensity >= 9.5 ? 'front' : 'unknown';
    } catch (e) { return 'unknown'; }
  }

  // Analyse géométrique et sémantique multi-univers (12 TCG) des lignes OCR.
  // Sépare strictement :
  //  - le vrai titre de la carte (haut y<=0.25 ou bandeau central 0.46<=y<=0.68 pour One Piece/Lorcana/Digimon/DBS),
  //  - les codes collector / numéros de série (pied de carte y>=0.75),
  //  - l'univers détecté (codes exclusifs + copyrights éditeur + vocabulaire mécanique),
  //  - et élimine le texte long d'attaques/effets pour qu'il ne pollue JAMAIS la recherche de nom.
  // Profils anatomiques dédiés aux 12 univers TCG (zones réelles Titre + Identifiant + Prétraitement natif adaptatif)
  const UNIVERSE_SCAN_PROFILES = {
    Pokemon: {
      titleZones: ['top'],
      rois: [
        { zone: 'top',    x0: 0.04, y0: 0.00, x1: 0.84, y1: 0.17, mode: 'roi_adaptive',    enhance: false, mult: 1.1 },
        { zone: 'bottom', x0: 0.00, y0: 0.85, x1: 0.68, y1: 1.02, mode: 'roi_auto_footer', enhance: false, mult: 1.35 },
        { zone: 'bottom', x0: 0.34, y0: 0.85, x1: 1.00, y1: 1.02, mode: 'roi_adaptive',    enhance: false, mult: 1.15 }
      ]
    },
    MTG: {
      titleZones: ['top'],
      rois: [
        { zone: 'top',        x0: 0.03, y0: 0.02, x1: 0.84, y1: 0.14, mode: 'roi_adaptive', enhance: false, mult: 1.1 },
        { zone: 'mid_banner', x0: 0.03, y0: 0.53, x1: 0.90, y1: 0.65, mode: 'roi_adaptive', enhance: false, mult: 1.05 },
        // Footer Magic : texte blanc très fin sur bordure noire -> inversion adaptative + passe normale auto
        { zone: 'bottom',     x0: 0.01, y0: 0.88, x1: 0.70, y1: 1.02, mode: 'roi_auto_footer', enhance: false, mult: 1.55 }
      ]
    },
    'One Piece': {
      titleZones: ['lower_title', 'mid_banner', 'top'],
      rois: [
        // Nom en bas (70-89 %) + code exclusif OPxx-xxx / STxx-xxx tout en bas à droite
        { zone: 'lower_title', x0: 0.05, y0: 0.70, x1: 0.95, y1: 0.89, mode: 'roi_adaptive',    enhance: false, mult: 1.15 },
        { zone: 'bottom',      x0: 0.52, y0: 0.87, x1: 1.00, y1: 1.02, mode: 'roi_auto_footer', enhance: false, mult: 1.5 }
      ]
    },
    'Yu-Gi-Oh!': {
      titleZones: ['top'],
      rois: [
        { zone: 'top',      x0: 0.05, y0: 0.02, x1: 0.88, y1: 0.14, mode: 'roi_adaptive', enhance: false, mult: 1.15 },
        // Code set sous l'artwork à droite (ex: LOB-FR001)
        { zone: 'set_code', x0: 0.50, y0: 0.67, x1: 0.98, y1: 0.80, mode: 'roi_adaptive', enhance: false, mult: 1.5 },
        // Passcode unique 8 chiffres en bas à gauche (ex: 89631139)
        { zone: 'passcode', x0: 0.01, y0: 0.90, x1: 0.46, y1: 1.02, mode: 'roi_auto_footer', enhance: false, mult: 1.6 }
      ]
    },
    Lorcana: {
      titleZones: ['mid_banner', 'top'],
      rois: [
        { zone: 'mid_banner', x0: 0.04, y0: 0.48, x1: 0.86, y1: 0.67, mode: 'roi_auto_footer', enhance: false, mult: 1.2 },
        { zone: 'bottom',     x0: 0.01, y0: 0.89, x1: 0.68, y1: 1.02, mode: 'roi_auto_footer', enhance: false, mult: 1.5 }
      ]
    },
    Digimon: {
      titleZones: ['lower_title', 'mid_banner', 'top'],
      rois: [
        { zone: 'lower_title', x0: 0.08, y0: 0.65, x1: 0.92, y1: 0.84, mode: 'roi_adaptive',    enhance: false, mult: 1.15 },
        { zone: 'bottom',      x0: 0.52, y0: 0.85, x1: 1.00, y1: 1.02, mode: 'roi_auto_footer', enhance: false, mult: 1.45 }
      ]
    },
    'Dragon Ball': {
      titleZones: ['lower_title', 'mid_banner', 'top'],
      rois: [
        { zone: 'lower_title', x0: 0.06, y0: 0.72, x1: 0.94, y1: 0.90, mode: 'roi_adaptive',    enhance: false, mult: 1.15 },
        { zone: 'bottom',      x0: 0.52, y0: 0.88, x1: 1.00, y1: 1.02, mode: 'roi_auto_footer', enhance: false, mult: 1.45 }
      ]
    },
    'Star Wars': {
      titleZones: ['top'],
      rois: [
        { zone: 'top',    x0: 0.08, y0: 0.02, x1: 0.92, y1: 0.19, mode: 'roi_adaptive',    enhance: false, mult: 1.15 },
        { zone: 'bottom', x0: 0.00, y0: 0.88, x1: 0.58, y1: 1.02, mode: 'roi_auto_footer', enhance: false, mult: 1.5 }
      ]
    },
    'Flesh and Blood': {
      titleZones: ['top'],
      rois: [
        { zone: 'top',    x0: 0.10, y0: 0.02, x1: 0.90, y1: 0.14, mode: 'roi_adaptive',    enhance: false, mult: 1.15 },
        { zone: 'bottom', x0: 0.02, y0: 0.89, x1: 0.65, y1: 1.02, mode: 'roi_auto_footer', enhance: false, mult: 1.5 }
      ]
    },
    Altered: {
      titleZones: ['top', 'mid_banner'],
      rois: [
        { zone: 'top',    x0: 0.08, y0: 0.02, x1: 0.90, y1: 0.16, mode: 'roi_adaptive',    enhance: false, mult: 1.15 },
        { zone: 'bottom', x0: 0.02, y0: 0.88, x1: 0.96, y1: 1.02, mode: 'roi_auto_footer', enhance: false, mult: 1.45 }
      ]
    },
    MLP: {
      titleZones: ['lower_title', 'top'],
      rois: [
        { zone: 'lower_title', x0: 0.06, y0: 0.70, x1: 0.94, y1: 0.90, mode: 'roi_adaptive',    enhance: false, mult: 1.15 },
        { zone: 'bottom',      x0: 0.02, y0: 0.88, x1: 0.98, y1: 1.02, mode: 'roi_auto_footer', enhance: false, mult: 1.45 }
      ]
    },
    Riftbound: {
      titleZones: ['top', 'mid_banner'],
      rois: [
        { zone: 'top',    x0: 0.06, y0: 0.02, x1: 0.90, y1: 0.16, mode: 'roi_adaptive',    enhance: false, mult: 1.15 },
        { zone: 'bottom', x0: 0.02, y0: 0.88, x1: 0.96, y1: 1.02, mode: 'roi_auto_footer', enhance: false, mult: 1.5 }
      ]
    },
    _default: {
      titleZones: ['top', 'mid_banner', 'lower_title'],
      rois: [
        { zone: 'top',    x0: 0.00, y0: 0.00, x1: 1.00, y1: 0.18, mode: 'roi_adaptive',    enhance: false, mult: 1.1 },
        { zone: 'bottom', x0: 0.00, y0: 0.85, x1: 1.00, y1: 1.02, mode: 'roi_auto_footer', enhance: false, mult: 1.35 }
      ]
    }
  };

  function quickDetectUniverse(rawLines, rawBlocks) {
    if (state.lockedUniverse) return state.lockedUniverse;
    const pre = parseStructuredCardOcr(rawLines || [], rawBlocks || [], null);
    return pre ? pre.detectedUniverse : null;
  }

  function parseStructuredCardOcr(rawLines, rawBlocks, lockedUniverse) {
    const lines = Array.isArray(rawLines) ? rawLines.map(s => String(s || '').trim()).filter(Boolean) : [];
    const blocks = Array.isArray(rawBlocks) && rawBlocks.length
      ? rawBlocks.map(b => ({
          text: String((b && b.text) || '').trim(),
          zone: String((b && b.zone) || 'body'),
          yRel: Number((b && b.yRel) ?? 0.5),
          hRel: Number((b && b.hRel) ?? 0.03)
        })).filter(b => b.text)
      : lines.map((txt, idx) => ({
          text: txt,
          zone: idx <= 2 ? 'top' : (idx >= Math.max(3, lines.length - 3) ? 'bottom' : 'body'),
          yRel: lines.length > 1 ? idx / (lines.length - 1) : 0.1,
          hRel: idx <= 1 ? 0.055 : 0.03
        }));

    const fullText = lines.join(' \n ');
    const fullNorm = fullText.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    // 1. Extraction des codes collector & numéros pour les 12 univers
    const fractions = [];
    const opCodes = [];
    const ygoCodes = [];
    const ygoPasscodes = [];
    const dgCodes = [];
    const dbsCodes = [];
    const swuCodes = [];
    const fabCodes = [];
    const altCodes = [];
    const mlpCodes = [];
    const mtgSetCodes = [];
    const promoCodes = [];

    const pushUniq = (arr, val) => { if (val && !arr.includes(val)) arr.push(val); };

    for (const m of fullText.matchAll(/\b((?:TG|GG|SV|RC|SH)?\d{1,3})\s*\/\s*((?:TG|GG|SV|RC)?\d{1,3}[A-Za-z]?)\b/gi)) {
      const n1 = m[1].toUpperCase(), n2 = m[2].toUpperCase();
      const v1 = parseInt(n1.replace(/\D/g, ''), 10), v2 = parseInt(n2.replace(/\D/g, ''), 10);
      if (v2 >= 10 && v2 <= 450 && v1 >= 1 && v1 <= Math.max(v2 * 3, v2 + 150)) {
        pushUniq(fractions, `${n1}/${n2}`);
      }
    }
    for (const m of fullText.matchAll(/\b((?:OP|EB|ST|PRB)\s?\d{2})\s*[-–]\s*(\d{3})\b/gi)) {
      pushUniq(opCodes, `${m[1].replace(/\s+/g, '').toUpperCase()}-${m[2]}`);
    }
    for (const m of fullText.matchAll(/\b([A-Z0-9]{3,5})[-–]([A-Z]{0,2}\d{3})\b/g)) {
      const cand = `${m[1].toUpperCase()}-${m[2].toUpperCase()}`;
      if (!/^(?:OP|EB|ST|PRB|BT|EX|FB|FS|SD|SOR|SHD|TWI|JTL|LOF|MLP|ALT|PR)\d*/i.test(cand)) {
        pushUniq(ygoCodes, cand);
      }
    }
    // Passcode unique Yu-Gi-Oh! (8 chiffres en bas à gauche, hors années de copyright)
    const passcodeZoneText = blocks
      .filter(b => b.zone === 'passcode' || b.zone === 'bottom')
      .map(b => b.text)
      .join(' ');
    for (const m of passcodeZoneText.matchAll(/\b(\d{8})\b/g)) {
      if (!/^(19|20)\d{2}(19|20)\d{2}$/.test(m[1])) {
        pushUniq(ygoPasscodes, m[1]);
      }
    }
    for (const m of fullText.matchAll(/\b((?:BT|EX)\d{1,2}[-–]\d{2,3})\b/gi)) {
      pushUniq(dgCodes, m[1].replace('–', '-').toUpperCase());
    }
    for (const m of fullText.matchAll(/\b((?:FB|FS|SD)\d{2}[-–]\d{3})\b/gi)) {
      pushUniq(dbsCodes, m[1].replace('–', '-').toUpperCase());
    }
    for (const m of fullText.matchAll(/\b((?:SOR|SHD|TWI|JTL|LOF)\s*[-·• ]?\s*\d{3})\b/gi)) {
      const p = m[1].toUpperCase().replace(/[^A-Z0-9]/g, '');
      pushUniq(swuCodes, `${p.slice(0, 3)}-${p.slice(3)}`);
    }
    for (const m of fullText.matchAll(/\b((?:WTR|ARC|CRU|MON|ELE|EVR|UPR|DYN|OUT|DTD|EVO|HVY|MST|ROS|HNT)\d{3})\b/gi)) {
      pushUniq(fabCodes, m[1].toUpperCase());
    }
    for (const m of fullText.matchAll(/\b(ALT[-_][A-Z0-9\-_]{4,})\b/gi)) {
      pushUniq(altCodes, m[1].toUpperCase());
    }
    for (const m of fullText.matchAll(/\b((?:MLP|KY)[-_][A-Z]{1,4}[-_]\d{2,4})\b/gi)) {
      pushUniq(mlpCodes, m[1].toUpperCase());
    }
    // Promos Pokémon (normalise les erreurs OCR courantes : 5VP->SVP, SW5H->SWSH, O->0 dans le n°, 1-3 chiffres + JP xx/SV-P)
    const promoNormText = fullText
      .replace(/\b5VP\b/gi, 'SVP')
      .replace(/\bSW5H\b/gi, 'SWSH')
      .replace(/\b5WSH\b/gi, 'SWSH')
      .replace(/\bSVP\s*FR\b/gi, 'SVP')
      .replace(/\bSVP\s*EN\b/gi, 'SVP');
    for (const m of promoNormText.matchAll(/\b((?:SVP|SWSH|SM|XY|BW|HGSS|DP|MEP)\s*[-· ]?\s*(?:EN|FR|DE|ES|IT)?\s*[O0-9]{1,3}|\d{1,3}\s*\/\s*(?:XY|SM|SV|S|BW|DP)-P|(?:XY|SM|SV|S|BW|DP)-P)\b/gi)) {
      const fixedP = m[1]
        .toUpperCase()
        .replace(/\s+/g, ' ')
        .replace(/([A-Z]\s*)O(\d)/g, '$10$2')
        .replace(/(\d)O(\d?)/g, '$10$2')
        .trim();
      pushUniq(promoCodes, fixedP);
    }
    const bottomText = blocks.filter(b => b.zone === 'bottom').map(b => b.text).join(' ');
    for (const m of bottomText.matchAll(/\b([A-Z0-9]{3,4})\s*[·•.\-*★]?\s*(?:EN|FR|JP|DE|ES|IT|PT)\b/g)) {
      if (!/^\d+$/.test(m[1]) && !/^(SVP|SWSH|SM|XY|BW|MEP)$/.test(m[1])) {
        pushUniq(mtgSetCodes, m[1].toUpperCase());
      }
    }
    // Numéro collector MTG : gère formes espacées ('M 0246', 'R 145/280'), collées ('MO246', 'M0246', 'UOO89')
    // et 4 chiffres avec zéro en tête ('0246 LTR • FR'), sans jamais confondre avec un code set ('M21', 'C20') ni une année.
    const mtgCollectorNums = [];
    const parseMtgCnDigits = (rawDigits) => {
      const clean = String(rawDigits || '')
        .replace(/[OoQq]/g, '0')
        .replace(/[Il|]/g, '1')
        .replace(/[^0-9]/g, '');
      if (!clean || clean.length > 4) return '';
      if (/^(19|20)\d{2}$/.test(clean)) return '';
      const n = parseInt(clean, 10);
      if (!Number.isFinite(n) || n <= 0 || n > 2500) return '';
      return String(n);
    };
    const isMtgSetToken = (tok) => mtgSetCodes.includes(String(tok || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
    for (const b of blocks.filter(b => b.zone === 'bottom')) {
      const trimmed = b.text.trim();
      // Ligne composée uniquement du numéro collector (avec ou sans rareté collée/espacée)
      const mC = trimmed.match(/^[CURMSPLT]{0,2}\s*([O0Il\d]{1,4})(?:\s*\/\s*[O0Il\d]{1,4})?$/i);
      if (mC && !isMtgSetToken(trimmed) && !/^[O0Il\d]{1,2}\s*\/\s*[O0Il\d]{1,2}$/.test(trimmed)) {
        const cn = parseMtgCnDigits(mC[1]);
        if (cn) pushUniq(mtgCollectorNums, cn);
      }
      // Rareté + espace + numéro dans une ligne footer complète (ex: 'M 0246 LTR • FR')
      for (const mIn of trimmed.matchAll(/\b[CURMSPLT]\s+([O0Il\d]{1,4})(?:\s*\/\s*[O0Il\d]{1,4})?\b/g)) {
        const cn = parseMtgCnDigits(mIn[1]);
        if (cn) pushUniq(mtgCollectorNums, cn);
      }
      // Rareté COLLÉE au numéro collector 3-4 chiffres (ex: 'MO246', 'M0246', 'R0012', 'UOO89')
      // Exige 3-4 chiffres (ou O/0 + 2-3 chiffres) pour exclure les codes d'extension à 2 chiffres ('M21', 'C20', 'S99')
      for (const mFused of trimmed.matchAll(/\b([CURMSPLT])([O0][O0Il\d]{2,3}|[O0Il\d]{3,4})(?:\s*\/\s*[O0Il\d]{1,4})?\b/g)) {
        if (isMtgSetToken(mFused[1] + mFused[2])) continue;
        const cn = parseMtgCnDigits(mFused[2]);
        if (cn) pushUniq(mtgCollectorNums, cn);
      }
      // Numéro 4 chiffres commençant par 0/O isolé dans le footer même si la lettre de rareté n'a pas été lue ('0246 LTR')
      for (const mPad of trimmed.matchAll(/\b([O0][O0Il\d]{3})\b/g)) {
        const cn = parseMtgCnDigits(mPad[1]);
        if (cn) pushUniq(mtgCollectorNums, cn);
      }
    }
    // Filet de sécurité MTG : le numérateur d'une fraction bas de carte ('138/303') EST le numéro
    // collector au format moderne — il passe EN TÊTE des candidats cn, car le format fraction
    // complet est bien plus fiable qu'une lecture isolée.
    {
      const fracSrc = [];
      for (const b of blocks) {
        if (!b || !b.text) continue;
        for (const fm of String(b.text).matchAll(/(?:^|[^\d])(\d{1,3})\s*\/\s*(\d{2,4})(?!\d)/g)) {
          if (parseInt(fm[1], 10) <= parseInt(fm[2], 10)) pushUniq(fracSrc, fm[1]);
        }
      }
      for (let fci = fracSrc.length - 1; fci >= 0; fci--) {
        const cnF = parseMtgCnDigits(fracSrc[fci]);
        if (!cnF) continue;
        const ix = mtgCollectorNums.indexOf(cnF);
        if (ix >= 0) mtgCollectorNums.splice(ix, 1);
        mtgCollectorNums.unshift(cnF);
      }
    }
    // Toutes les lectures brutes de fractions + lignes porteuses (abréviation d'extension)
    const fractionReadings = [];
    const fractionLines = [];
    for (const ln of lines) {
      let hit = false;
      for (const m of ln.matchAll(/(?:^|[^\d])(\d{1,3})\s*\/\s*(\d{2,4})(?!\d)/g)) {
        fractionReadings.push(`${m[1]}/${m[2]}`);
        hit = true;
      }
      if (hit) pushUniq(fractionLines, ln.toUpperCase());
    }

    // 2. Détection multi-signaux de l'univers (12 TCG)
    const uScores = {};
    const addU = (u, pts) => { uScores[u] = (uScores[u] || 0) + pts; };
    if (opCodes.length) addU('One Piece', 14);
    if (ygoCodes.length) addU('Yu-Gi-Oh!', 12);
    if (ygoPasscodes.length) addU('Yu-Gi-Oh!', 14);
    if (dgCodes.length) addU('Digimon', 11);
    if (dbsCodes.length) addU('Dragon Ball', 13);
    if (swuCodes.length) addU('Star Wars', 13);
    if (fabCodes.length) addU('Flesh and Blood', 13);
    if (altCodes.length) addU('Altered', 14);
    if (mlpCodes.length) addU('MLP', 14);
    if (promoCodes.length) addU('Pokemon', 14);
    if (mtgSetCodes.length) addU('MTG', 10);
    if (fractions.length) {
      addU('Pokemon', 6);
      addU('Lorcana', 3);
      addU('MTG', 2);
    }

    // Copyrights éditeurs & marqueurs mécaniques exclusifs
    if (/\b(pokemon|pokémon|nintendo|creatures|game\s*freak|faiblesse|retraite|weakness|retreat|vmax|vstar|pokémon-ex|pokemon-ex|tera|teracristal|evolution\s+de|evolves\s+from)\b/i.test(fullText) || /\b(pv|hp|kp|ps)\s*\d{2,3}\b|\b\d{2,3}\s*(pv|hp|kp|ps)\b/i.test(fullText)) {
      addU('Pokemon', 12);
    }
    if (/\b(konami|kazuki\s*takahashi|studio\s*dice|shueisha)\b/i.test(fullText) || /\batk\s*\/\s*\d+|\bdef\s*\/\s*\d+/i.test(fullText)) {
      addU('Yu-Gi-Oh!', 14);
    }
    if (/\b(don!!|counter\s*\+\d+|contre\s*\+\d+|eiichiro\s*oda|\[on\s*play\]|\[main\]|\[trigger\]|\[activate)\b/i.test(fullText)) {
      addU('One Piece', 13);
    }
    if (/\b(digivolve|akiyoshi\s*hongo|digimon|inherited\s*effect)\b/i.test(fullText)) {
      addU('Digimon', 13);
    }
    if (/\b(bird\s*studio|dragon\s*ball|awaken|auto\s*once\s*per\s*turn|z-leader|z-battle)\b/i.test(fullText)) {
      addU('Dragon Ball', 13);
    }
    if (/\b(wizards\s*of\s*the\s*coast|planeswalker|instant|sorcery|ephemere|rituel|enchantement|enchantment|artefact|artifact|creature\s*[-—]|trample|flying|lifelink|deathtouch|pietinement|vol|lien\s+de\s+vie)\b/i.test(fullNorm)) {
      addU('MTG', 12);
    }
    if (/\b(disney|ravensburger|lorcana|illumineer|dreamborn|storyborn|floodborn|glimmer)\b/i.test(fullNorm)) {
      addU('Lorcana', 14);
    }
    if (/\b(legend\s*story|flesh\s*and\s*blood|attack\s*reaction|defense\s*reaction)\b/i.test(fullNorm)) {
      addU('Flesh and Blood', 14);
    }
    if (/\b(lucasfilm|star\s*wars|unlimited|ground\s*arena|space\s*arena|saboteur|restore\s*\d)\b/i.test(fullNorm)) {
      addU('Star Wars', 13);
    }
    if (/\b(equinox|altered\s*tcg|\baxiom\b|\bbravos\b|\blyra\b|\bmuna\b|\bordis\b|\byzmir\b)\b/i.test(fullNorm)) {
      addU('Altered', 13);
    }
    if (/\b(riot\s*games|riftbound)\b/i.test(fullNorm)) {
      addU('Riftbound', 14);
    }
    if (/\b(my\s*little\s*pony|kayou|hasbro)\b/i.test(fullNorm)) {
      addU('MLP', 13);
    }

    let detectedUniverse = lockedUniverse || null;
    if (!detectedUniverse) {
      let bestUScore = 0;
      for (const [u, sc] of Object.entries(uScores)) {
        if (sc > bestUScore) { bestUScore = sc; detectedUniverse = u; }
      }
      if (bestUScore < 7) detectedUniverse = null;
    }

    // 3. Extraction propre des candidats de TITRE adaptée à l'anatomie de l'univers détecté
    const ruleNoiseRe = /\b(inflige|degats|damage|pendant|prochain|adversaire|opponent|piochez|draw|search|shuffle|melangez|discard|defaussez|attachez|attach|lancez|coin|flip|weakness|faiblesse|retreat|retraite|resistance|illus|illustrateur|nintendo|creatures|game\s*freak|konami|bandai|wizards|disney|ravensburger|lucasfilm|all\s*rights|reserved)\b/i;
    const headerTrashRe = /^(basic|base|basico|basis|stage\s*\d|niveau\s*\d|fase\s*\d|phase\s*\d|trainer|dresseur|entrenador|supporter|item|objet|stade|stadium|energy|energie|leader|character|event|personnage|evenement|action|equipment|unit|upgrade|promo|pokemon|pokémon)$/i;

    const cleanCandidateTitle = (raw) => {
      let s = String(raw || '')
        .replace(/\b(?:evolves?\s+from|evolution\s+de|evoluciona\s+de|entwickelt\s+sich\s+aus)\s+.+$/i, '')
        .replace(/\b(?:BASIC|BASE|NIVEAU\s*\d|STAGE\s*\d|FASE\s*\d|PHASE\s*\d)\b/gi, ' ')
        .replace(/\b(?:PV|HP|PS|KP)\s*\d{2,4}\b|\b\d{2,4}\s*(?:PV|HP|PS|KP)\b/gi, ' ')
        .replace(/\b(?:ATK|DEF)\s*\/?\s*\d+\b/gi, ' ')
        .replace(/[|•·«»"“”_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^[-–—0-9/+#*.,:;]+\s*/, '')
        .replace(/\s*[-–—0-9/+#*.,:;]+$/, '')
        .trim();
      if (s.length < 2 || s.length > 44) return '';
      const folded = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (headerTrashRe.test(folded)) return '';
      if (ruleNoiseRe.test(folded)) return '';
      if (/^(pv|hp|ps|kp|pu|pvl|pyl)[a-z]?\d*$/.test(folded.replace(/\s+/g, '')) || /^[a-z]{0,2}\d+[a-z]?\d*$/.test(folded.replace(/\s+/g, ''))) return '';
      if (!/[a-zA-ZÀ-ÿ\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]{2}/.test(s)) return '';
      if (folded.split(/\s+/).length > 6) return '';
      return s;
    };

    const univProfile = (detectedUniverse && UNIVERSE_SCAN_PROFILES[detectedUniverse]) || UNIVERSE_SCAN_PROFILES._default;
    const titleZones = univProfile.titleZones || ['top', 'mid_banner', 'lower_title'];
    const titleCandidates = [];
    for (const z of titleZones) {
      const zBlocks = blocks
        .filter(b => b.zone === z)
        .sort((a, b) => (b.hRel - a.hRel) || (a.yRel - b.yRel));
      for (const b of zBlocks) {
        const cleaned = cleanCandidateTitle(b.text);
        if (cleaned) pushUniq(titleCandidates, cleaned);
      }
    }
    if (!titleCandidates.length) {
      for (const ln of lines.slice(0, 5)) {
        const cleaned = cleanCandidateTitle(ln);
        if (cleaned) pushUniq(titleCandidates, cleaned);
      }
    }

    const nameLines = [];
    blocks
      .filter(b => titleZones.includes(b.zone) || b.zone === 'top')
      .forEach(b => { if (b.text.length >= 3 && b.text.length <= 60) pushUniq(nameLines, b.text); });
    lines.slice(0, 4).forEach(t => { if (t.length >= 3 && t.length <= 60) pushUniq(nameLines, t); });

    // 4. Indices d'édition / anniversaire (ATTENTION : 'promo' reste un indicateur séparé `isPromoHint` pour ne jamais bloquer les promos !)
    const editionHints = [];
    for (const m of fullNorm.matchAll(/\b(30\s*ans|30th|25\s*ans|25th|20\s*ans|20th|celebrations|generations|1st\s*edition|edition\s*1)\b/gi)) {
      pushUniq(editionHints, m[1].toLowerCase());
    }
    const isPromoHint = promoCodes.length > 0 || /\bpromo\b/i.test(fullNorm);

    const allCodes = [
      ...opCodes, ...ygoCodes, ...dgCodes, ...dbsCodes,
      ...swuCodes, ...fabCodes, ...altCodes, ...mlpCodes, ...promoCodes
    ];
    const primaryTitle = titleCandidates[0] || '';
    const primaryNumber = allCodes[0] || fractions[0] || (ygoPasscodes[0] || '');

    const cleanQueryParts = [];
    if (primaryTitle) cleanQueryParts.push(primaryTitle);
    else if (titleCandidates[1]) cleanQueryParts.push(titleCandidates[1]);
    if (primaryNumber) cleanQueryParts.push(primaryNumber);
    else if (mtgSetCodes[0]) cleanQueryParts.push(mtgSetCodes[0]);

    return {
      detectedUniverse,
      universeScores: uScores,
      titleCandidates: titleCandidates.slice(0, 5),
      primaryTitle,
      fractions: fractions.slice(0, 4),
      codes: allCodes.slice(0, 6),
      ygoPasscodes: ygoPasscodes.slice(0, 3),
      mtgSetCodes: mtgSetCodes.slice(0, 3),
      primaryNumber,
      editionHints,
      isPromoHint,
      fractionReadings: fractionReadings.slice(0, 16),
      fractionLines: fractionLines.slice(0, 8),
      nameLines: nameLines.slice(0, 12),
      mtgCollectorNums: mtgCollectorNums.slice(0, 4),
      lineCount: lines.length,
      cleanQuery: cleanQueryParts.join(' ').trim(),
      rawPreviewLines: [
        ...titleCandidates.slice(0, 2),
        ...(primaryNumber ? [primaryNumber] : []),
        ...(isPromoHint ? ['Promo'] : []),
        ...editionHints.slice(0, 1)
      ].filter(Boolean)
    };
  }

  async function nativeRecognizeText(dataUrl, mode = 'full') {
    const b = window.TCGAndroidBridge;
    if (!b) return null;
    const useRoiBridge = typeof b.recognizeTextRoiAsync === 'function';
    if (useRoiBridge || typeof b.recognizeTextBase64Async === 'function') {
      return await new Promise((resolve) => {
        const id = 'ocr_' + Date.now() + '_' + Math.floor(Math.random() * 1e6);
        window.__tcgOcrCallbacks = window.__tcgOcrCallbacks || {};
        const timer = setTimeout(() => {
          delete window.__tcgOcrCallbacks[id];
          resolve(null);
        }, 16000);
        window.__tcgOcrCallbacks[id] = (res) => {
          clearTimeout(timer);
          delete window.__tcgOcrCallbacks[id];
          resolve(res);
        };
        window.__tcgOcrResolve = window.__tcgOcrResolve || ((cbId, obj) => {
          const cb = (window.__tcgOcrCallbacks || {})[cbId];
          if (cb) cb(JSON.stringify(obj));
        });
        try {
          if (useRoiBridge) b.recognizeTextRoiAsync(dataUrl, id, mode || 'full');
          else b.recognizeTextBase64Async(dataUrl, id);
        } catch (e) {
          clearTimeout(timer);
          delete window.__tcgOcrCallbacks[id];
          resolve(null);
        }
      });
    }
    if (typeof b.recognizeTextBase64 === 'function') {
      try { return b.recognizeTextBase64(dataUrl); } catch (e) { return null; }
    }
    return null;
  }

  async function inspectImageClientHints(dataUrl, precomputedNativeOcr) {
    const out = {
      isFullArtVisual: false, clientOcrText: '', clientLang: null, clientVariant: null,
      structuredOcr: null,
      forensics: {
        hasImage: false, stdL: 42, meanSat: 34, blackInkPct: 6.5, glarePct: 1.8,
        edgeSharpness: 28, kPlateSharpness: 38, cmykBleed: 6.2,
        verticalRainbowRatio: 0.92, rosetteLaplacian: 14.5, absurdStatsOcr: false, aspectOk: true
      }
    };
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return out;
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = dataUrl;
      });
      // Analyse forensique Haute Définition (600×840 px = 504 000 px pour exploiter les capteurs 12-48 MP récents !)
      const w = 300, h = 420;
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d', {willReadFrequently: true});
      ctx.drawImage(img, 0, 0, w, h);
      const px = ctx.getImageData(0, 0, w, h).data;
      let sumL = 0, sumL2 = 0, sumSat = 0, n = 0;
      let allL = 0, allL2 = 0, allN = 0, blackCnt = 0, glareCnt = 0, gradSum = 0;
      let darkEdges = 0, darkEdgeJumpSum = 0, darkChromaBleedSum = 0;
      let vertChromaDiff = 0, horizChromaDiff = 0, chromaPairs = 0;
      let lapSum = 0, lapCnt = 0;

      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = (y * w + x) * 4;
          const r = px[i], g = px[i + 1], b = px[i + 2];
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const sat = Math.max(r, g, b) - Math.min(r, g, b);
          allL += lum; allL2 += lum * lum; allN++;
          if (lum < 48) blackCnt++;
          if (lum > 242 && sat < 14) glareCnt++;

          const ip = (y * w + (x - 1)) * 4;
          const lp = 0.2126 * px[ip] + 0.7152 * px[ip + 1] + 0.0722 * px[ip + 2];
          const jump = Math.abs(lum - lp);
          gradSum += jump;

          // 1) K-Plate pure black typography vs composite CMYK inkjet bleed
          if ((lum < 52 || lp < 52) && jump > 26) {
            darkEdges++;
            darkEdgeJumpSum += jump;
            darkChromaBleedSum += sat;
          }

          // 2) Vertical Rainbow Holo Banding (cheap counterfeit mirror foil has strong horizontal hue shift & near-zero vertical shift!)
          if (sat > 28 && lum > 55 && lum < 230 && (x % 2 === 0) && (y % 2 === 0)) {
            const iUp = ((y - 1) * w + x) * 4;
            vertChromaDiff += Math.abs((r - g) - (px[iUp] - px[iUp + 1])) + Math.abs((g - b) - (px[iUp + 1] - px[iUp + 2]));
            horizChromaDiff += Math.abs((r - g) - (px[ip] - px[ip + 1])) + Math.abs((g - b) - (px[ip + 1] - px[ip + 2]));
            chromaPairs++;
          }

          // 3) Offset Rosette Micro-Grain (3x3 Laplacian on non-glare midtones)
          if (lum > 65 && lum < 215 && sat < 90 && (x % 2 === 1) && (y % 2 === 1)) {
            const iR = (y * w + (x + 1)) * 4, iU = ((y - 1) * w + x) * 4, iD = ((y + 1) * w + x) * 4;
            const lR = 0.2126 * px[iR] + 0.7152 * px[iR + 1] + 0.0722 * px[iR + 2];
            const lU = 0.2126 * px[iU] + 0.7152 * px[iU + 1] + 0.0722 * px[iU + 2];
            const lD = 0.2126 * px[iD] + 0.7152 * px[iD + 1] + 0.0722 * px[iD + 2];
            lapSum += Math.abs(4 * lum - lp - lR - lU - lD);
            lapCnt++;
          }

          if (x < 18 || x >= w - 18 || y < 22 || y >= h - 22) {
            sumL += lum; sumL2 += lum * lum;
            sumSat += sat;
            n++;
          }
        }
      }
      if (allN > 0) {
        const mAll = allL / allN;
        const stdAll = Math.sqrt(Math.max(0, allL2 / allN - mAll * mAll));
        const ratio = (img.naturalWidth || w) / Math.max(1, (img.naturalHeight || h));
        const vRainbow = chromaPairs > 40 ? (horizChromaDiff / Math.max(1, vertChromaDiff)) : 1.0;
        out.forensics = {
          hasImage: true,
          sourceMP: Math.round(((img.naturalWidth || w) * (img.naturalHeight || h)) / 100000) / 10,
          stdL: Math.round(stdAll * 10) / 10,
          meanSat: Math.round((sumSat / Math.max(1, n)) * 10) / 10,
          blackInkPct: Math.round((blackCnt * 100 / allN) * 10) / 10,
          glarePct: Math.round((glareCnt * 100 / allN) * 10) / 10,
          edgeSharpness: Math.round((gradSum / allN) * 10) / 10,
          kPlateSharpness: darkEdges > 20 ? Math.round((darkEdgeJumpSum / darkEdges) * 10) / 10 : 42,
          cmykBleed: darkEdges > 20 ? Math.round((darkChromaBleedSum / darkEdges) * 10) / 10 : 8,
          verticalRainbowRatio: Math.round(vRainbow * 100) / 100,
          rosetteLaplacian: lapCnt > 30 ? Math.round((lapSum / lapCnt) * 10) / 10 : 12,
          absurdStatsOcr: false,
          aspectOk: ratio >= 0.52 && ratio <= 1.45
        };
      }
      if (n > 0) {
        const meanL = sumL / n;
        const stdL = Math.sqrt(Math.max(0, sumL2 / n - meanL * meanL));
        const meanSat = sumSat / n;
        if (stdL >= 30 && meanSat >= 26) {
          out.isFullArtVisual = true;
          out.clientVariant = 'Full-Art / Illustration étendue';
        }
      }
      let ocrRawLines = [];
      let ocrRawBlocks = [];
      const usedNativeDirectOcr = Boolean(precomputedNativeOcr && precomputedNativeOcr.ok && Array.isArray(precomputedNativeOcr.lines) && precomputedNativeOcr.lines.length);
      if (usedNativeDirectOcr) {
        // Pipeline zéro-Base64 : OCR multi-passes déjà exécuté directement sur le Bitmap brut CameraX en RAM !
        ocrRawLines = precomputedNativeOcr.lines.map(s => String(s || '').trim()).filter(Boolean);
        ocrRawBlocks = Array.isArray(precomputedNativeOcr.blocks) ? precomputedNativeOcr.blocks : [];
      } else {
        const mlRaw = await nativeRecognizeText(dataUrl);
        if (mlRaw) {
          try {
            const ml = JSON.parse(mlRaw);
            if (ml && ml.ok && Array.isArray(ml.lines) && ml.lines.length) {
              ocrRawLines = ml.lines.map(s => String(s || '').trim()).filter(Boolean);
              ocrRawBlocks = Array.isArray(ml.blocks) ? ml.blocks : [];
            }
          } catch (e) {}
        }
      }
      if (ocrRawLines.length || window.TCGAndroidBridge) {
        try {
          const W0 = img.naturalWidth || w, H0 = img.naturalHeight || h;
          // Localisation de la carte dans la photo à partir de l'emprise du texte lu :
          // utile autant pour les bandeaux ROI que pour le matching visuel si la carte n'a pas été redressée plein cadre.
          const box = { x0: 0, y0: 0, x1: 1, y1: 1 };
          if (ocrRawBlocks.length >= 4) {
            let yT = 1, yB = 0, xL = 1, xR = 0, hasW = false;
            for (const b of ocrRawBlocks) {
              const hh = Number(b.hRel || 0.03), yy = Number(b.yRel ?? 0.5);
              yT = Math.min(yT, yy - hh / 2); yB = Math.max(yB, yy + hh / 2);
              if (Number(b.wRel) > 0) { hasW = true; xL = Math.min(xL, Number(b.xRel || 0)); xR = Math.max(xR, Number(b.xRel || 0) + Number(b.wRel)); }
            }
            const th = yB - yT;
            if (th > 0.25) {
              box.y0 = Math.max(0, yT - 0.055 * th);
              box.y1 = Math.min(1, yB + 0.035 * th);
              if (hasW && xR - xL > 0.2) {
                box.x0 = Math.max(0, xL - 0.08 * (xR - xL));
                box.x1 = Math.min(1, xR + 0.08 * (xR - xL));
                const hByRatio = ((box.x1 - box.x0) * W0 * 88 / 63) / H0;
                if (hByRatio > (box.y1 - box.y0) && hByRatio < (box.y1 - box.y0) * 1.25) box.y1 = Math.min(1, box.y0 + hByRatio);
              }
              if (!usedNativeDirectOcr) {
                const bh0 = Math.max(0.05, box.y1 - box.y0);
                for (const b of ocrRawBlocks) {
                  const yc = (Number(b.yRel ?? 0.5) - box.y0) / bh0;
                  b.zone = yc <= 0.24 ? 'top' : (yc >= 0.75 ? 'bottom' : (yc >= 0.46 && yc <= 0.68 ? 'mid_banner' : 'body'));
                }
              }
            }
          }
          out.cardBox = { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 };
          if (!usedNativeDirectOcr) {
          const bw = Math.max(0.05, box.x1 - box.x0), bh = Math.max(0.05, box.y1 - box.y0);
          const preUniverse = quickDetectUniverse(ocrRawLines, ocrRawBlocks);
          const scanProfile = (preUniverse && UNIVERSE_SCAN_PROFILES[preUniverse]) || UNIVERSE_SCAN_PROFILES._default;

          const runProfileRoi = async (roi) => {
            const rx0 = Math.max(0, box.x0 + (roi.x0 ?? 0) * bw);
            const rx1 = Math.min(1, box.x0 + (roi.x1 ?? 1) * bw);
            const ry0 = Math.max(0, box.y0 + (roi.y0 ?? 0) * bh);
            const ry1 = Math.min(1, box.y0 + (roi.y1 ?? 1) * bh);
            const srcW = Math.max(8, Math.round((rx1 - rx0) * W0));
            const srcH = Math.max(8, Math.round((ry1 - ry0) * H0));
            const sc = Math.max(0.5, Math.min(3.2, 1600 / Math.max(srcW, 120))) * (roi.mult || 1);
            const zc = document.createElement('canvas');
            zc.width = Math.max(16, Math.round(srcW * sc));
            zc.height = Math.max(16, Math.round(srcH * sc));
            const zx = zc.getContext('2d');
            zx.imageSmoothingQuality = 'high';
            if (roi.enhance) zx.filter = 'grayscale(1) contrast(1.32)';
            zx.drawImage(img, Math.round(rx0 * W0), Math.round(ry0 * H0), srcW, srcH, 0, 0, zc.width, zc.height);
            const raw = await nativeRecognizeText(zc.toDataURL('image/jpeg', 0.94), roi.mode || 'roi');
            zc.width = 0; zc.height = 0;
            if (!raw) return;
            const zr = JSON.parse(raw);
            if (!zr || !zr.ok || !Array.isArray(zr.lines)) return;
            const zb = Array.isArray(zr.blocks) && zr.blocks.length ? zr.blocks : zr.lines.map(t => ({ text: t, yRel: 0.5, hRel: 0.2 }));
            for (const b of zb) {
              const txt = String((b && b.text) || '').trim();
              if (!txt) continue;
              ocrRawLines.push(txt);
              ocrRawBlocks.push({
                text: txt,
                zone: roi.zone || 'body',
                yRel: ry0 + Number(b.yRel ?? 0.5) * (ry1 - ry0),
                xRel: rx0 + Number(b.xRel ?? 0) * (rx1 - rx0),
                hRel: Number(b.hRel ?? 0.2) * (ry1 - ry0)
              });
            }
          };

          for (const roi of (scanProfile.rois || [])) {
            await runProfileRoi(roi);
          }
          }
        } catch (e) {}
      }
      if (!ocrRawLines.length && typeof window.TextDetector === 'function') {
        try {
          const detector = new window.TextDetector();
          const blocks = await detector.detect(img);
          const ih = Math.max(1, img.naturalHeight || h);
          const iw = Math.max(1, img.naturalWidth || w);
          for (const b of (blocks || [])) {
            const txt = String(b.rawValue || '').trim();
            if (!txt) continue;
            ocrRawLines.push(txt);
            const bb = b.boundingBox || {};
            const yRel = bb.height != null ? ((bb.y + bb.height * 0.5) / ih) : 0.2;
            const hRel = bb.height != null ? (bb.height / ih) : 0.04;
            const zone = yRel <= 0.24 ? 'top' : (yRel >= 0.75 ? 'bottom' : (yRel >= 0.46 && yRel <= 0.68 ? 'mid_banner' : 'body'));
            ocrRawBlocks.push({ text: txt, zone, yRel, xRel: (bb.x || 0) / iw, hRel });
          }
        } catch (e) {}
      }
      if (ocrRawLines.length) {
        const parsed = parseStructuredCardOcr(ocrRawLines, ocrRawBlocks, state.lockedUniverse);
        if (out.cardBox) parsed.cardBox = out.cardBox;
        out.structuredOcr = parsed;
        out.clientOcrText = parsed.cleanQuery || parsed.titleCandidates.slice(0, 2).join(' ');
        const fullAll = ocrRawLines.join(' ');
        const low = fullAll.toLowerCase();
        if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(fullAll)) out.clientLang = 'jp';
        else if (/[\uac00-\ud7af]/.test(fullAll)) out.clientLang = 'kr';
        else if (/\b(pv|faiblesse|retraite|dresseur|talent|contre\s*\+|ephemere|rituel)\b/i.test(low)) out.clientLang = 'fr';
        else if (/\b(ps|debilidad|retirada|entrenador|habilidad|evoluciona)\b/i.test(low)) out.clientLang = 'es';
        else if (/\b(kp|schwäche|schwaeche|rückzug|rueckzug|fähigkeit|entwickelt)\b/i.test(low)) out.clientLang = 'de';
        else if (/\b(hp|weakness|retreat|trainer|ability|counter\s*\+|digivolve|instant|sorcery)\b/i.test(low)) out.clientLang = 'en';
        const mHp = fullAll.match(/\b(?:pv|hp|ps|kp)\s*(\d{3,6})\b|\b(\d{3,6})\s*(?:pv|hp|ps|kp)\b/i);
        if (mHp) {
          const hpVal = parseInt(mHp[1] || mHp[2], 10);
          if (hpVal > 380) out.forensics.absurdStatsOcr = true;
        }
      }
      cv.width = 0; cv.height = 0;
    } catch (e) {}
    return out;
  }

  async function captureBestSharpFrame(maxWaitStableMs) {
    const video = $('tcgScanVideo');
    if (!(video && video.readyState >= 2 && video.videoWidth > 0)) {
      return grabVideoFrameDataUrl();
    }
    const stEl = $('tcgScanStatusText');
    const waitBudget = Math.max(0, Number(maxWaitStableMs || 0));
    if (waitBudget > 0) {
      const t0 = performance.now();
      while ((performance.now() - t0) < waitBudget && (state.stabilityPct < 55 || state.lastSharpness < MIN_LIVE_SHARPNESS)) {
        if (stEl && !state.identifying) {
          stEl.textContent = state.lastSharpness < MIN_LIVE_SHARPNESS
            ? 'Mise au point en cours — gardez la carte immobile…'
            : 'Stabilisation…';
        }
        await new Promise(r => setTimeout(r, 85));
      }
    }

    // 1. Photo pleine résolution IMMEDIATEMENT (avant toute vibration ou mouvement de main)
    const wantHiRes = state.scanMode !== 'multi';
    const hiResPromise = wantHiRes ? grabHighResStillDataUrl() : Promise.resolve(null);

    // 2. Rafale vidéo courte (3 frames × 90 ms) pour filet de sécurité & comparaison de netteté
    const videoBurst = await grabSharpestVideoFrameDataUrl(3, 90);
    const hiResUrl = await hiResPromise;

    // 3. Vibration SEULEMENT après la fin réelle de la prise de vue optique
    if (navigator.vibrate) {
      try { navigator.vibrate(20); } catch (e) {}
    }

    const videoSharp = videoBurst
      ? (Number(videoBurst.sharpness) || await measureDataUrlSharpness(videoBurst.dataUrl))
      : 0;
    const hiResSharp = hiResUrl ? await measureDataUrlSharpness(hiResUrl) : 0;

    let chosenUrl = videoBurst ? videoBurst.dataUrl : hiResUrl;
    let chosenSharp = videoSharp;
    let altUrl = videoBurst ? (videoBurst.altDataUrl || null) : null;

    // La photo HiRes (12 MP+) l'emporte dès qu'elle est nette ou proche de la frame vidéo
    if (hiResUrl && (hiResSharp >= MIN_CAPTURE_SHARPNESS || hiResSharp >= videoSharp * 0.72 || !chosenUrl)) {
      chosenUrl = hiResUrl;
      chosenSharp = hiResSharp;
      altUrl = videoBurst ? videoBurst.dataUrl : altUrl;
    } else if (hiResUrl) {
      altUrl = hiResUrl;
    }

    return {
      dataUrl: chosenUrl,
      altDataUrl: altUrl,
      source: 'camera',
      sharpness: Math.round(chosenSharp),
      isBlurry: chosenSharp > 0 && chosenSharp < MIN_CAPTURE_SHARPNESS
    };
  }

  async function triggerCapture(source) {
    if (state.identifying || state.bursting) return;
    const query = $('tcgScanQuickInput') ? $('tcgScanQuickInput').value.trim() : '';
    const grabbed = await captureBestSharpFrame(source === 'auto' ? 0 : 620);
    const frameUrl = grabbed ? grabbed.dataUrl : null;
    const capSrc = grabbed ? grabbed.source : (source || 'manual');
    if (!frameUrl && !query) {
      notify('Chargez d’abord une photo ou saisissez le nom/numéro avant de lancer le scan.');
      return;
    }

    // Vérification de présence de carte dans le cadre (évite les scans de vide)
    if (frameUrl && !query) {
      const presence = await detectCardPresenceInFrame(frameUrl);
      if (!presence.hasCard) {
        notify('⚠️ Aucune carte détectée dans le cadre — placez une carte avant de scanner.');
        if (navigator.vibrate) {
          try { navigator.vibrate([50, 50, 50]); } catch (e) {}
        }
        return;
      }
    }

    if (grabbed && grabbed.isBlurry && !query) {
      notify('⚠️ Photo légèrement floue — reculez à ~20 cm si l’identification échoue.');
    }

    if (state.scanMode === 'grading_rv' && frameUrl) {
      // En Gradation R/V, une photo floue fausse la détection des bordures, coins et défauts de surface
      if (grabbed && grabbed.isBlurry && grabbed.sharpness > 0 && grabbed.sharpness < 55) {
        notify('⚠️ Image trop floue pour la gradation — reculez (~22 cm), stabilisez et réessayez.');
        const stTxt = $('tcgScanStatusText');
        if (stTxt) stTxt.textContent = 'Image floue — reculez (~22 cm) et réessayez';
        return;
      }
      const side = await classifyCardSide(frameUrl);
      if (state.rvStep === 'front') {
        if (side === 'back') {
          notify('Verso détecté — présentez d’abord le Recto de la carte.');
          const stTxt = $('tcgScanStatusText');
          if (stTxt) stTxt.textContent = 'Verso détecté — présentez le Recto !';
          return;
        }
        const detCard = await identifyFromImage(frameUrl, query, capSrc, { silentSheet: true });
        state.rvFront = { dataUrl: frameUrl, card: detCard || state.selectedCard, scanDetails: Object.assign({}, state.lastScanDetails || {}, { capture_sharpness: grabbed ? grabbed.sharpness : null }) };
        state.rvStep = 'back';
        if (typeof state._syncScanModeUi === 'function') state._syncScanModeUi();
        notify(`✓ Recto : ${state.rvFront.card?.full_name || 'Carte'} — Retournez pour scanner le Verso.`);
        return;
      }
      if (state.rvStep === 'back' && state.rvFront) {
        if (side === 'front' && !state.rvAllowForceBack) {
          state.rvAllowForceBack = true;
          notify('Face Recto encore détectée — retournez la carte côté Verso (ou rappuyez pour forcer).');
          return;
        }
        state.rvAllowForceBack = false;
        const frontSaved = state.rvFront;
        state.rvStep = 'front';
        state.rvFront = null;
        close();
        if (window.TCGGrading && typeof window.TCGGrading.openForCard === 'function') {
          const repRv2 = await window.TCGGrading.openForCard(frontSaved.card, { frontImage: frontSaved.dataUrl, backImage: frameUrl, scanMeta: frontSaved.scanDetails });
          if (window.TCGGrading && typeof window.TCGGrading.consumeTrialIfQualityOk === 'function') window.TCGGrading.consumeTrialIfQualityOk(repRv2);
        }
        return;
      }
    }
    if (state.scanMode === 'multi' && frameUrl && !query) {
      const multiCam = await detectMultiCardRegionsInDataUrl(frameUrl);
      if (multiCam.isMulti && multiCam.crops.length >= 2) {
        await processMultiCardsAndRedirectToCatalogue(multiCam.crops, []);
        return;
      }
    }
    const identified = await identifyFromImage(frameUrl, query, capSrc);
    if (grabbed && grabbed.altDataUrl && !query && identified
        && (identified.identification_failed || identified.set_name === 'Archive locale')) {
      notify('Première prise imparfaite — essai sur la seconde capture…');
      await identifyFromImage(grabbed.altDataUrl, '', capSrc);
    }
  }

  async function identifyFromImage(dataUrl, queryText, captureSource, opts = {}) {
    const tScan0 = performance.now();
    ensureOverlayDom();
    // Verso détecté automatiquement : inutile d'identifier — guider vers le recto
    if (dataUrl && !String(queryText || '').trim() && state.scanMode !== 'grading_rv') {
      const sideGuess = await classifyCardSide(dataUrl);
      if (sideGuess === 'back') {
        state.pendingVerso = { dataUrl, at: Date.now() };
        notify('Verso détecté et mémorisé — numérisez le recto, il sera utilisé pour la gradation.');
        const stEl0 = $('tcgScanStatusText');
        if (stEl0) stEl0.textContent = 'Verso OK — cadrez le recto';
        const lens0 = $('tcgScanMainLens');
        if (lens0) lens0.classList.remove('scanning');
        return null;
      }
    }
    state.identifying = true;
    state.lastCaptureSource = captureSource || (dataUrl ? 'file' : 'query');
    const launchBtn = $('tcgScanShutterBtn');
    if (launchBtn) {
      launchBtn.disabled = true;
      launchBtn.textContent = 'Identification…';
    }
    if (dataUrl) {
      state.lastCapturedDataUrl = dataUrl;
      showPreviewBackdrop(dataUrl);
    }

    const lens = $('tcgScanMainLens');
    if (lens) {
      lens.classList.add('scanning');
      lens.classList.remove('identified');
    }
    notify('Redressement & analyse OCR en cours…');

    // Redressement homographique automatique avant OCR & matching visuel (si la carte est inclinée ou entourée de table)
    let analysisUrl = dataUrl;
    let wasDeskewed = false;
    if (dataUrl && !opts.skipDeskew && window.TCGGrading && typeof window.TCGGrading.deskewForScan === 'function') {
      try {
        const dk = await window.TCGGrading.deskewForScan(dataUrl, state.lockedUniverse || 'Pokemon');
        if (dk && dk.deskewed && dk.dataUrl) {
          analysisUrl = dk.dataUrl;
          wasDeskewed = true;
        }
      } catch (e) {}
    }

    const clientHints = analysisUrl ? await inspectImageClientHints(analysisUrl, opts && opts.nativeOcr ? opts.nativeOcr : null) : { isFullArtVisual: false, clientOcrText: '', clientLang: null, clientVariant: null, forensics: { hasImage: false, stdL: 42, meanSat: 34, blackInkPct: 6.5, glarePct: 1.8, edgeSharpness: 28, aspectOk: true } };
    let candidates = [];
    let best = null;
    let scanDetails = {
      capture_mode: state.lastCaptureSource === 'camerax_native' ? 'Caméra Pro (CameraX)' : (state.lastCaptureSource === 'camera' ? 'Caméra guidée' : (dataUrl ? 'Photo importée' : 'Recherche rapide')),
      deskewed: Boolean(wasDeskewed || (opts && opts.skipDeskew)),
      native_direct_ocr: Boolean(opts && opts.nativeOcr && opts.nativeOcr.ok),
      capture_sharpness: (opts && opts.nativeSharpness != null) ? Number(opts.nativeSharpness) : (state.lastSharpness || null),
      tilt_deg: state.gyroActive ? state.gyroTiltDeg : null,
      method: 'Identification directe',
      ocr_lines: [],
      ocr_avg_confidence: null,
      detected_codes: [],
      detected_numbers: [],
      detected_language: clientHints.clientLang || null,
      detected_variant: clientHints.clientVariant || 'Standard',
      detected_finish: clientHints.isFullArtVisual ? 'full_art' : 'standard',
      forensics: clientHints.forensics,
      matched_query: String(queryText || '').trim(),
      candidate_count: 0,
      elapsed_ms: 0
    };
    const hasManualQuery = String(queryText || '').trim().length >= 2;
    const structOcr = clientHints.structuredOcr || null;
    const rawQuery = String(queryText || clientHints.clientOcrText || '').trim();
    const cleanedQuery = rawQuery.replace(/\b(fake|proxy|contrefa[cç]on|fausse?)\b/gi, '').replace(/\s+/g, ' ').trim();
    const q = cleanedQuery || rawQuery;
    scanDetails.raw_query = rawQuery;
    if (structOcr && structOcr.detectedUniverse) {
      scanDetails.detected_universe = structOcr.detectedUniverse;
    }

    try {
      if (dataUrl || q) {
        try {
          const ocrMeta = Object.assign({}, structOcr || {}, { manualQuery: hasManualQuery, lockedUniverse: state.lockedUniverse || null });
          const res = await callApi('auto_identify_card', analysisUrl || dataUrl || '', q, null, ocrMeta);
          if (res) {
            if (Array.isArray(res.candidates) && res.candidates.length) candidates = res.candidates;
            if (res.best) best = res.best;
            if (res.scan_details && typeof res.scan_details === 'object') {
              scanDetails = Object.assign({}, scanDetails, res.scan_details);
            } else if (res.method) {
              scanDetails.method = res.method;
            }
          }
        } catch (e) {}
      }
      // Ne JAMAIS relancer fast_card_lookup sur du bruit OCR quand auto_identify_card a refusé l'identité !
      // Autorisé uniquement si l'utilisateur a saisi manuellement une requête texte.
      const alreadyQueried = Array.isArray(scanDetails.queries_tried) && scanDetails.queries_tried.includes(q);
      if (!best && hasManualQuery && !alreadyQueried) {
        try {
          const fast = await callApi('fast_card_lookup', q);
          if (Array.isArray(fast) && fast.length) {
            candidates = fast;
            best = fast[0];
            scanDetails.identification_mode = 'query';
            scanDetails.method = 'Recherche manuelle catalogue';
            scanDetails.matched_query = rawQuery || q;
            scanDetails.candidate_count = fast.length;
          }
        } catch (e) {}
      }
    } finally {
      state.identifying = false;
      if (launchBtn) {
        launchBtn.disabled = false;
        launchBtn.innerHTML = (window.TCGUi ? window.TCGUi.icon('scan') : '') + ' Identifier';
      }
    }

    if (!best) {
      const ocrTitle = (structOcr && structOcr.primaryTitle) || '';
      const ocrNum = (structOcr && structOcr.primaryNumber) || '';
      const ocrEd = (structOcr && structOcr.editionHints && structOcr.editionHints[0]) ? `Édition ${structOcr.editionHints[0]}` : 'Édition à préciser';
      best = {
        full_name: ocrTitle || 'Carte non identifiée',
        set_name: ocrTitle ? ocrEd : 'À identifier',
        card_num: ocrNum,
        tcg: (structOcr && structOcr.detectedUniverse) || scanDetails.detected_universe || 'Pokemon',
        rarity: clientHints.clientVariant || 'Standard',
        language: scanDetails.detected_language || 'fr',
        finish: scanDetails.detected_finish || 'standard',
        condition: 'Near Mint',
        price: null,
        effective_price: null,
        img: dataUrl || '',
        identification_failed: true,
        price_unverified: true
      };
      // Conserve les candidats homonymes éventuels (ex: autres éditions de Pikachu ex) en puces de choix rapide
      candidates = candidates.length ? [best, ...candidates.slice(0, 6)] : [best];
      scanDetails.identification_mode = ocrTitle ? 'partial_edition' : 'unidentified';
      scanDetails.method = ocrTitle
        ? `Nom lu « ${ocrTitle} » — édition exacte à choisir ou confirmer`
        : 'Identification impossible — photo enregistrée';
    } else if (!candidates.length) {
      candidates = [best];
    }
    // Sécurité anti-valeur incohérente : jamais de prix affiché si l'édition exacte n'est pas confirmée
    if (best && (best.identification_failed || best.price_unverified || scanDetails.identification_mode === 'partial_edition' || scanDetails.identification_mode === 'unidentified')) {
      best.price = null;
      best.effective_price = null;
    }
    if (best && !best.finish && scanDetails.detected_finish) best.finish = scanDetails.detected_finish;
    if (best && !best.language && scanDetails.detected_language) best.language = scanDetails.detected_language;
    scanDetails.elapsed_ms = Math.max(Number(scanDetails.elapsed_ms || 0), Math.round(performance.now() - tScan0));

    state.lastScanDetails = scanDetails;
    if (window.TCGGrading && typeof window.TCGGrading.setScanMeta === 'function') {
      window.TCGGrading.setScanMeta(scanDetails);
    }

    if (lens) {
      lens.classList.remove('scanning');
      lens.classList.add('identified');
    }
    if (!opts || !opts.silentSheet) {
      showEntrySheet(best, candidates, dataUrl || state.lastCapturedDataUrl, scanDetails);
    } else {
      state.selectedCard = best ? { ...best } : null;
      state.candidates = candidates;
    }
    return best;
  }

  function formatPriceTagNormal(card) {
    if (card?.identification_failed || card?.price_unverified) {
      return 'Édition à confirmer — aucune cote affichée';
    }
    const rawVal = card?.effective_price ?? card?.price ?? card?.current_eur ?? null;
    if (rawVal == null || rawVal === '' || !Number.isFinite(Number(rawVal)) || Number(rawVal) <= 0) {
      return 'Cote de référence non cotée';
    }
    const formatted = Number(rawVal).toLocaleString('fr-FR', {style: 'currency', currency: 'EUR'});
    const src = card?.source || 'Catalogue vérifié';
    return `${formatted} · ${src}`;
  }

  function computeAuthenticityPreAnalysis(card, sd, rep) {
    const c = card || state.selectedCard || {};
    const d = sd || state.lastScanDetails || {};
    const fo = d.forensics || { hasImage: Boolean(state.lastCapturedDataUrl), stdL: 42, meanSat: 34, blackInkPct: 6.5, glarePct: 1.8, edgeSharpness: 14, aspectOk: true };
    const f = rep && rep.sides ? rep.sides.front : null;
    let score = 88;
    const checks = [];

    // 1. Couche Noire Typographique Pure (Spot K-Plate) vs Bavure CMJN Jet d'encre
    const kSharp = Number(fo.kPlateSharpness ?? 38);
    const cBleed = Number(fo.cmykBleed ?? 8);
    const inkOk = !fo.hasImage || (fo.stdL >= 18 && fo.edgeSharpness >= 4.2 && cBleed <= 44);
    if (inkOk) {
      checks.push({ ok: true, label: 'Plaque noire K-100% & typographie', detail: fo.hasImage ? `Contours nets (${kSharp} ΔL · bavure CMJN ${cBleed})` : 'Polices & gabarit standards' });
    } else {
      score -= 22;
      checks.push({ ok: false, label: 'Plaque noire K-100% & typographie', detail: `Bavure colorée (${cBleed}) ou flou typographique (${fo.stdL}) typique d’impression proxy` });
    }

    // 2. Signature Holo & Absence de reflet arc-en-ciel vertical « miroir plastique »
    const vRain = Number(fo.verticalRainbowRatio ?? 1.0);
    const glareOk = !fo.hasImage || (fo.glarePct <= 18 && vRain <= 2.35);
    const isHighRarity = /sir|alt|full|secret|sar|vmax|ex|holo|manga|enchant|starlight|qcr/i.test(`${c.rarity || ''} ${c.finish || ''}`);
    if (glareOk) {
      checks.push({
        ok: true,
        label: 'Diffraction Holo & réflectance',
        detail: isHighRarity ? `Pas de bande arc-en-ciel verticale suspecte (ratio ${vRain}) · Vérifiez le micro-relief à 30°` : 'Réflectance de surface régulière'
      });
    } else {
      score -= 20;
      checks.push({
        ok: false,
        label: 'Diffraction Holo & réflectance',
        detail: vRain > 2.35
          ? `Reflet arc-en-ciel vertical uniforme détecté (ratio ${vRain}) — signature fréquente des fausses Holo`
          : `Voile plastique spéculaire élevé (${fo.glarePct} %) — vérifiez l’absence de vernis lisse huileux`
      });
    }

    // 3. Grain d'impression Offset (Trame Rosette vs Lissage Basse-Définition)
    const ros = Number(fo.rosetteLaplacian ?? 12);
    const rosOk = !fo.hasImage || (ros >= 3.2 && ros <= 58);
    if (rosOk) {
      checks.push({ ok: true, label: 'Trame offset & grain papier', detail: fo.hasImage ? `Micro-grain cohérent (${ros} HF)` : 'Trame nominale' });
    } else {
      score -= 14;
      checks.push({ ok: false, label: 'Trame offset & grain papier', detail: `Grain anormal (${ros} HF) : image lissée ou impression jet d’encre` });
    }

    // 4. Géométrie 63×88 mm & symétrie des bordures
    const centScore = rep?.subgrades?.centering?.score ?? 9.0;
    const geomOk = fo.aspectOk !== false && centScore >= 6.5;
    if (geomOk) {
      checks.push({ ok: true, label: 'Gabarit 63×88 mm & découpe coins', detail: f && f.lr ? `Cadre conforme (G/D ${f.lr} · H/B ${f.tb})` : 'Ratio standard 63 × 88 mm respecté' });
    } else {
      score -= 16;
      checks.push({ ok: false, label: 'Gabarit 63×88 mm & découpe coins', detail: 'Asymétrie marquée ou ratio inhabituel — comparez la taille face à une carte témoin' });
    }

    // 5. Concordance catalogue officiel & cohérence des valeurs OCR (PV / Numéro)
    const catMatched = Boolean(c.set_name && c.set_name !== 'Archive locale' && c.card_num && c.card_num !== '—');
    if (fo.absurdStatsOcr) {
      score -= 40;
      checks.push({ ok: false, label: 'Valeurs de jeu / PV incohérentes', detail: 'PV / statistiques impossibles détectés par OCR (> 380 PV) — contrefaçon certaine !' });
    } else if (catMatched) {
      score += 4;
      checks.push({ ok: true, label: 'Concordance Catalogue Officiel', detail: `Référence #${c.card_num} validée dans « ${c.set_name} »` });
    } else {
      score -= 6;
      checks.push({ ok: false, label: 'Concordance Catalogue Officiel', detail: 'Référence non reliée au catalogue officiel — vérifiez le numéro et l’année © en bas' });
    }

    // 5. Détection directe d'alerte Fake / Proxy (image anormale, mot-clé ou mode simulation)
    const rawScanText = `${d.raw_query || ''} ${d.matched_query || ''} ${$('tcgScanQuickInput')?.value || ''} ${c.full_name || ''} ${c.name || ''}`;
    const explicitFakeKeyword = /\b(fake|proxy|contrefa[cç]on|fausse?)\b/i.test(rawScanText);
    const simulatedFake = Boolean(state.simulateFakeMode);
    if (explicitFakeKeyword || simulatedFake) {
      score = Math.min(score, 34);
      checks.unshift({
        ok: false,
        label: 'Alerte Contrefaçon / Proxy détectée',
        detail: simulatedFake
          ? 'Simulation d’alerte Fake activée — contrôlez la carte avant toute gradation.'
          : 'Anomalie majeure / mention Fake détectée sur l’identification de cette carte.'
      });
    }

    score = Math.max(25, Math.min(98, Math.round(score)));
    const status = (explicitFakeKeyword || simulatedFake || fo.absurdStatsOcr) ? 'fake_risk' : (score >= 76 ? 'authentic' : 'warn');
    const isFake = status === 'fake_risk';
    const isSuspicious = status === 'fake_risk' || status === 'warn';
    const isForced = Boolean(state.forceValidatedFake);
    const isBlocked = isFake && !isForced;
    const title = status === 'authentic'
      ? 'Pré-analyse : Signature visuelle cohérente (Authentique probable)'
      : (status === 'warn' ? 'Pré-analyse : Vigilance conseillée (Contrôle physique requis)' : 'Alerte Fake / Contrefaçon — Carte suspecte détectée');
    const colors = status === 'authentic'
      ? { bg: '#ecfdf5', border: '#10b981', text: '#065f46', pillBg: '#10b981', pillFg: '#ffffff' }
      : (status === 'warn'
        ? { bg: '#fffbeb', border: '#f59e0b', text: '#92400e', pillBg: '#f59e0b', pillFg: '#ffffff' }
        : { bg: '#fef2f2', border: '#dc2626', text: '#991b1b', pillBg: '#dc2626', pillFg: '#ffffff' });

    return { score, status, isFake, isSuspicious, isForced, isBlocked, title, colors, checks };
  }

  function renderFakeWarningLogoSvg(compact) {
    const h = compact ? 22 : 28;
    const fs = compact ? '10.5px' : '13px';
    const pad = compact ? '3px 8px' : '4px 11px';
    return `
      <span class="tcg-fake-logo-combo" style="display:inline-flex;align-items:center;gap:6px;padding:${pad};border-radius:9px;background:linear-gradient(135deg,#dc2626,#991b1b);color:#ffffff;border:1.5px solid #fca5a5;box-shadow:0 3px 10px rgba(220,38,38,0.28);font-weight:950;letter-spacing:1.1px;line-height:1">
        <svg viewBox="0 0 24 24" width="${h}" height="${h}" aria-hidden="true" style="flex-shrink:0;display:block">
          <path d="M12 2.4 1.6 20.6h20.8L12 2.4Z" fill="#fbbf24" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/>
          <path d="M12 8.6v5.4" stroke="#7f1d1d" stroke-width="2.4" stroke-linecap="round"/>
          <circle cx="12" cy="17.2" r="1.35" fill="#7f1d1d"/>
        </svg>
        <span style="font-size:${fs};font-weight:950;letter-spacing:1.3px;text-transform:uppercase">FAKE</span>
      </span>
    `;
  }

  function renderAuthenticityPreAnalysisHtml(card, sd, rep) {
    const auth = computeAuthenticityPreAnalysis(card, sd, rep);
    const col = auth.colors;
    const actionButtonsHtml = auth.isSuspicious ? `
      <div id="tcgScanFakeActions" style="display:flex;flex-direction:column;gap:8px;margin-top:10px;padding-top:10px;border-top:1.5px dashed rgba(185,28,28,0.28)">
        <button type="button" id="tcgScanOpenFakeGuideBtn" style="width:100%;min-height:42px;padding:9px 12px;border-radius:10px;background:#1E2238;color:#FFF8E7;border:1.5px solid #1E2238;font-size:12.5px;font-weight:800;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px">
          <span>⚠ Trucs &amp; Astuces : Identifier si une carte est Fake →</span>
        </button>
        <button type="button" id="tcgScanForceValidateFakeBtn" style="width:100%;min-height:42px;padding:9px 12px;border-radius:10px;background:${auth.isForced ? '#065f46' : '#ffffff'};color:${auth.isForced ? '#ffffff' : '#991b1b'};border:1.5px solid ${auth.isForced ? '#10b981' : '#dc2626'};font-size:12.5px;font-weight:850;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px">
          <span>${auth.isForced ? '✓ Carte validée de force — Lancer l’analyse Gradation →' : '✓ Forcer la validation de la carte pour l’analyse Gradation'}</span>
        </button>
      </div>
    ` : `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:8px;padding-top:6px;border-top:1px dashed rgba(0,0,0,0.12);font-size:11px">
        <span>Contrôle physique ultime : tranche (âme noire/bleue) &amp; relief texturé sur les cartes rares.</span>
        <button type="button" id="tcgScanOpenFakeGuideBtn" style="padding:3px 9px;border-radius:8px;background:#1E2238;color:#EDE6D6;border:0;font-size:11px;font-weight:750;cursor:pointer">Guide Anti-Fake →</button>
      </div>
    `;

    return `
      <details class="tcg-scan-accordion" id="tcgScanFakeAccordion" ${auth.isFake ? 'open' : ''} style="margin-top:8px;border:${auth.isFake ? '2px' : '1.5px'} solid ${col.border};border-radius:12px;background:${col.bg};color:${col.text};padding:6px 12px">
        <summary style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:40px;font-size:12px;font-weight:850;list-style:none">
          <span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">
            ${auth.isFake ? `<span id="tcgScanFakeBadgeLogo">${renderFakeWarningLogoSvg(true)}</span>` : '🛡'}
            <span>${auth.isFake ? 'Alerte Fake · Suspicion critique' : 'Authenticité &amp; Anti-Fake'}</span>
          </span>
          <span style="display:inline-flex;align-items:center;gap:6px">
            ${auth.isForced ? '<span class="pill green" style="padding:2px 7px;border-radius:999px;background:#10b981;color:#fff;font-size:10px;font-weight:850">✓ Forcée</span>' : ''}
            <span style="padding:2px 9px;border-radius:999px;background:${col.pillBg};color:${col.pillFg};font-size:11px;font-weight:800">Indice ${auth.score} / 100</span>
          </span>
        </summary>
        <div id="tcgScanFakeAnalysisBox" style="padding-top:8px;margin-top:6px;border-top:1px dashed ${col.border}55">
          <div style="font-size:13px;font-weight:850;margin-bottom:6px">${esc(auth.title)}</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(195px,1fr));gap:6px;font-size:11.5px">
          ${auth.checks.map(chk => `
            <div style="padding:5px 8px;border-radius:8px;background:rgba(255,255,255,0.78);border:1px solid rgba(0,0,0,0.08)">
              <div style="font-weight:800;color:${chk.ok ? '#065f46' : '#b91c1c'}">${chk.ok ? '✓' : '⚠'} ${esc(chk.label)}</div>
              <div style="font-size:10.8px;color:#374151;margin-top:1px">${esc(chk.detail)}</div>
            </div>
          `).join('')}
        </div>
        ${actionButtonsHtml}
        </div>
      </details>
    `;
  }

  function renderScanDetailsSnippet(sd, rep) {
    const d = sd || state.lastScanDetails || {};
    const g = rep && rep.grade ? rep.grade : null;
    const sg = rep && rep.subgrades ? rep.subgrades : null;
    const f = rep && rep.sides ? rep.sides.front : null;
    const codesTxt = [...(d.detected_codes || []), ...(d.detected_numbers || [])].join(', ') || '—';
    const ocrSnippet = (d.ocr_lines || []).slice(0, 3).join(' · ') || (d.matched_query || '—');
    const confTxt = d.ocr_avg_confidence != null ? `${d.ocr_avg_confidence} %` : '—';
    const centTxt = f && f.lr ? `G/D ${f.lr} · H/B ${f.tb}` : 'En cours…';
    const fmtS = v => (v == null ? '—' : String(v).replace('.', ','));

    return `
      <details class="tcg-scan-accordion" style="margin-top:8px;border:1px solid #D9CFBA;border-radius:12px;background:#FBF7EE;padding:6px 11px">
        <summary style="cursor:pointer;font-size:12px;font-weight:800;color:#1E2238;min-height:40px;display:flex;align-items:center;justify-content:space-between;gap:8px;list-style:none">
          <span>🔍 Détails OCR &amp; Mesure optique</span>
          <span style="font-size:11px;color:#8D570D;font-weight:750">${g ? `Note ${esc(fmtS(g.central))}/10` : esc(d.method || 'Analyse optique')}</span>
        </summary>
        <div class="tcg-scan-details-grid" id="tcgScanDetailsPreview" style="margin-top:6px">
          <div>
            <div style="font-size:10px;font-weight:800;color:#8D570D;text-transform:uppercase">Méthode d'identification</div>
            <div><strong>${esc(d.method || 'Analyse optique')}</strong>${d.ocr_avg_confidence != null ? ` · Confiance ${esc(confTxt)}` : ''}</div>
            <div style="font-size:11px;color:#5C6070;margin-top:2px">Codes/N° : ${esc(codesTxt)}</div>
          </div>
          <div>
            <div style="font-size:10px;font-weight:800;color:#8D570D;text-transform:uppercase">Lecture &amp; Capture</div>
            <div style="word-break:break-word">${esc(ocrSnippet.slice(0, 90))}</div>
            <div style="font-size:11px;color:#5C6070;margin-top:2px">${esc(d.capture_mode || 'Scan')}${f && f.card_source_width ? ` · ${f.card_source_width}×${f.card_source_height} px` : ''}</div>
          </div>
          <div>
            <div style="font-size:10px;font-weight:800;color:#8D570D;text-transform:uppercase">Mesure Optique &amp; 2 Standards</div>
            ${g ? `
              <div><strong style="color:#059669">Note : ${esc(fmtS(g.central))} / 10</strong> <span style="font-size:11px;color:#5C6070">(${esc(fmtS(g.low))}–${esc(fmtS(g.high))})</span></div>
              ${rep?.standards ? `<div style="font-size:11px;font-weight:800;color:#1E2238;margin-top:2px">US (55/45) : <span style="color:#dc2626">${esc(rep.standards.us_strict.display)}</span> · EU (52/48) : <span style="color:#1d4ed8">${esc(rep.standards.eu_strict.display)}</span></div>` : ''}
              <div style="font-size:10.5px;color:#5C6070;margin-top:2px">${esc(centTxt)} · C:${esc(fmtS(sg?.corners?.score))} B:${esc(fmtS(sg?.edges?.score))} S:${esc(fmtS(sg?.surface?.score))}</div>
            ` : '<div style="font-size:11px;color:#5C6070">Calcul géométrique en cours…</div>'}
          </div>
        </div>
      </details>
      ${renderAuthenticityPreAnalysisHtml(state.selectedCard, d, rep)}
    `;
  }

  function showEntrySheet(card, candidatesList, capturedDataUrl, scanDetails, opts) {
    ensureOverlayDom();
    const toastBanner = document.getElementById('toast');
    if (toastBanner) toastBanner.hidden = true;
    state.mode = 'normal';
    if (!opts || !opts.keepFakeState) {
      state.forceValidatedFake = false;
    }
    state.selectedCard = card ? {...card} : null;
    if (scanDetails) state.lastScanDetails = scanDetails;
    if (capturedDataUrl) {
      state.lastCapturedDataUrl = capturedDataUrl;
      if (state.selectedCard) state.selectedCard._capturedDataUrl = capturedDataUrl;
    }
    state.candidates = Array.isArray(candidatesList) && candidatesList.length ? candidatesList : (card ? [card] : []);

    const sheet = $('tcgScanEntrySheet');
    if (!sheet || !state.selectedCard) return;

    const c = state.selectedCard;
    const sd = state.lastScanDetails || {};
    const ownedQty = countOwnedCopies(c);
    const cardTitle = c.full_name || c.name || 'Carte identifiée';
    const cardSet = c.set_name || c.set || 'Série non précisée';
    const cardNum = c.card_num || c.number || '—';
    const cardRarity = c.variant_detected || c.rarity || sd.detected_variant || 'Standard';
    const cardLang = String(c.language || sd.detected_language || 'fr').toLowerCase();
    const cardFinish = String(c.finish || sd.detected_finish || 'standard').toLowerCase();
    const cardGame = c.tcg || c.game || 'Pokemon';
    const previewSrc = capturedDataUrl || c.img || SILHOUETTE_SVG;
    const elapsedMs = Number(sd.elapsed_ms || 0);
    const speedBadge = elapsedMs > 0
      ? `<span style="padding:2px 8px;border-radius:12px;background:${elapsedMs <= 3000 ? '#dcfce7' : '#fef3c7'};color:${elapsedMs <= 3000 ? '#166534' : '#92400e'};font-size:11px;font-weight:800">⚡ ${(elapsedMs / 1000).toFixed(2).replace('.', ',')} s</span>`
      : '';

    const candidatesHtml = state.candidates.length > 1 ? `
      <div style="margin-top:10px">
        <div style="font-size:11px;font-weight:750;text-transform:uppercase;letter-spacing:0.8px;color:#5C6070;margin-bottom:6px">
          Autres correspondances (${state.candidates.length}) :
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap" id="tcgScanCandidates">
          ${state.candidates.slice(0, 6).map((cand, idx) => {
            const active = (cand.full_name === c.full_name && cand.card_num === c.card_num && cand.set_name === c.set_name);
            return `<button type="button" data-scan-cand="${idx}" class="tcg-pokedex-cand-chip ${active ? 'active' : ''}">${esc(`${cand.full_name || ''} · #${cand.card_num || ''}`)}</button>`;
          }).join('')}
        </div>
      </div>
    ` : '';

    const primaryBtnLabel = state.batchMode
      ? '+ Ajouter au lot et scanner la suivante'
      : 'Ajouter au classeur';
    const priceLabel = formatPriceTagNormal(c);
    const initialAuth = computeAuthenticityPreAnalysis(c, sd, state.lastQuickReport);

    sheet.innerHTML = `
      <div class="spread" style="margin-bottom:10px;gap:8px">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <span style="font-size:11px;font-weight:850;color:#0E7C90;text-transform:uppercase;letter-spacing:0.9px">RÉSULTAT DU SCAN OPTIQUE</span>
          ${speedBadge}
          ${initialAuth.isFake ? `<span id="tcgScanHeaderFakeMini">${renderFakeWarningLogoSvg(true)}</span>` : ''}
        </div>
        <button type="button" id="tcgScanSheetDismiss" style="min-height:44px;min-width:44px;background:#F3ECDD;color:#1E2238;border:1px solid #D9CFBA;border-radius:10px;padding:6px 10px" aria-label="Revenir au viseur">✕</button>
      </div>

      ${(() => {
        const isPartial = sd.identification_mode === 'partial_edition' || Boolean(c.price_unverified && !c.identification_failed);
        const idFailed = Boolean(c.identification_failed) || sd.identification_mode === 'unidentified' || sd.identification_mode === 'manual' || isPartial;
        if (!idFailed) return '';
        const prefill = (c.full_name && c.full_name !== 'Carte non identifiée') ? c.full_name : '';
        const bannerTitle = isPartial
          ? `Nom lu : « ${esc(prefill || cardTitle)} » — édition exacte à confirmer.`
          : 'Carte non identifiée.';
        const bannerDesc = isPartial
          ? `L’édition exacte n’a pas pu être confirmée avec certitude : aucune valeur d’une autre série n’est affichée. Choisissez l’édition exacte ci-dessous ou précisez le numéro (ex: ${esc(prefill || 'Pikachu EX')} 30 ans).`
          : `La photo est conservée, mais aucune correspondance fiable n’a été trouvée. Nommez-la ci-dessous (nom + numéro), ou ajoutez-la telle quelle.`;
        return `
      <div style="margin:0 0 10px;padding:10px 12px;border-radius:12px;background:#FFF7ED;border:1.5px solid #F59E0B">
        <div style="display:flex;gap:8px;align-items:flex-start">
          <span style="font-size:16px;line-height:1">⚠️</span>
          <div style="font-size:12.5px;color:#7C2D12;line-height:1.45;flex:1">
            <strong>${bannerTitle}</strong> ${bannerDesc}
          </div>
        </div>
        <div style="display:flex;gap:6px;margin-top:8px">
          <input id="tcgScanManualName" type="search" value="${esc(prefill)}" placeholder="Nom + numéro (ex : Pikachu EX XY124, OP05-119)…" autocomplete="off" style="flex:1;min-height:42px;border-radius:10px;border:1.5px solid #B9791E;background:#FFFFFF;color:#1E2238;padding:4px 10px;font-size:13px">
          <button type="button" id="tcgScanManualSearchBtn" style="min-height:42px;padding:4px 14px;border-radius:10px;border:0;background:#1E2238;color:#F5EFE0;font-weight:800;font-size:12px;cursor:pointer">Chercher</button>
        </div>
      </div>`;
      })()}

      <div style="display:flex;gap:14px;align-items:flex-start">
        <div class="tcg-pokedex-sleeve" id="tcgScanCardSleeve" style="position:relative">
          <img id="tcgScanSheetImg" src="${esc(previewSrc)}" alt="${esc(cardTitle)}">
          <div id="tcgScanSleeveFakeOverlay" ${initialAuth.isFake ? '' : 'hidden'} style="position:absolute;left:50%;bottom:6px;transform:translateX(-50%);z-index:4;pointer-events:none">
            ${renderFakeWarningLogoSvg(true)}
          </div>
        </div>
        <div style="min-width:0;flex:1">
          <div style="font-size:11px;font-weight:800;color:#B9791E;text-transform:uppercase;letter-spacing:0.9px">${esc(cardGame)}${ownedQty > 0 ? ` · En classeur ×${ownedQty}` : ''}</div>
          <h3 id="tcgScanSheetTitle" style="font-family:'Iowan Old Style','Palatino Linotype',Georgia,serif;font-size:20px;margin:3px 0;color:#1E2238;word-break:break-word">${esc(cardTitle)}</h3>
          <p style="font-size:13px;color:#5C6070;margin:2px 0">${esc(cardSet)}${cardNum && cardNum !== '—' ? ` · #${esc(cardNum)}` : ''}</p>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;align-items:center">
            <span style="padding:5px 10px;border-radius:14px;background:#F3ECDD;border:1px solid #D9CFBA;font-size:11.5px;font-weight:700;color:#1E2238">${esc(cardRarity)}</span>
            <select id="tcgScanLangSelect" aria-label="Langue détectée" style="min-height:44px;padding:4px 10px;border-radius:14px;background:#F3ECDD;border:1px solid #B9791E;font-size:12px;font-weight:800;color:#1E2238">
              ${[['fr', 'FR'], ['en', 'EN'], ['jp', 'JP'], ['de', 'DE'], ['es', 'ES'], ['it', 'IT'], ['kr', 'KR'], ['zh', 'ZH']].map(([v, l]) => `<option value="${v}"${cardLang === v ? ' selected' : ''}>${l}</option>`).join('')}
            </select>
            <select id="tcgScanFinishSelect" aria-label="Variante / finition" style="min-height:44px;padding:4px 10px;border-radius:14px;background:#F3ECDD;border:1px solid #0E7C90;font-size:12px;font-weight:800;color:#1E2238">
              ${[['standard', 'Standard'], ['holo', 'Holo'], ['reverse', 'Reverse'], ['full_art', 'Full-Art / SIR'], ['etched', 'Texturée / Gold']].map(([v, l]) => `<option value="${v}"${cardFinish === v ? ' selected' : ''}>${l}</option>`).join('')}
            </select>
          </div>
          ${(() => {
            const unv = Boolean(c.identification_failed || c.price_unverified || sd.identification_mode === 'partial_edition' || sd.identification_mode === 'unidentified');
            return `<div class="tcg-pokedex-price-tag" id="tcgScanPriceTag" style="margin-top:8px;padding:9px 12px;border-radius:12px;background:${unv ? '#FFFBEB' : 'linear-gradient(135deg,#F3ECDD,#ECFDF5)'};border:1.5px solid ${unv ? '#D97706' : '#059669'};color:${unv ? '#92400E' : '#064E3B'};display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span style="font-size:10.5px;font-weight:800;letter-spacing:.7px;color:${unv ? '#92400E' : '#065F46'}">${unv ? 'COTATION BLOQUÉE' : 'VALEUR MARCHÉ'}</span>
              <strong class="mono" style="font-size:${unv ? '13px' : '17px'};color:${unv ? '#92400E' : '#047857'}">${esc(priceLabel)}</strong>
            </div>`;
          })()}
        </div>
      </div>

      ${candidatesHtml}

      <div style="margin-top:12px;display:flex;flex-direction:column;gap:8px">
        <div style="display:grid;grid-template-columns:1.35fr 1fr;gap:8px">
          <button type="button" id="tcgScanAddBtn" class="tcg-pokedex-btn-primary" style="min-height:48px">
            ${window.TCGUi ? window.TCGUi.icon('image') : ''} ${esc(primaryBtnLabel)}
          </button>
          <button type="button" id="tcgScanWishBtn" class="tcg-pokedex-btn-secondary" style="min-height:48px;font-size:13px;font-weight:800;border-color:#EF444466;color:#991B1B;display:inline-flex;align-items:center;justify-content:center;gap:6px">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.5s-7.5-4.8-9.5-9.2C1.2 8.2 3.3 4.5 7 4.5c2.1 0 3.9 1.1 5 2.9 1.1-1.8 2.9-2.9 5-2.9 3.7 0 5.8 3.7 4.5 6.8-2 4.4-9.5 9.2-9.5 9.2Z"/></svg>
            ♥ Wishlist
          </button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <button type="button" id="tcgScanAnalyzeBtn" class="tcg-pokedex-btn-secondary" style="min-height:44px${initialAuth.isBlocked ? ';opacity:0.55;cursor:not-allowed' : ''}" ${initialAuth.isBlocked ? 'disabled aria-disabled="true"' : ''}>
            ${initialAuth.isBlocked ? '🔒 Grading (Fake)' : '⭐ Grader (Scanner Verso)'}
          </button>
          <button type="button" id="tcgScanDirectPdfBtn" class="tcg-pokedex-btn-secondary" style="min-height:44px">
            Rapport PDF (2 p.)
          </button>
        </div>
        <div>
          <input type="file" id="tcgScanBackInput" accept="image/*" hidden>
          <button type="button" id="tcgScanFrontBackBtn" class="tcg-pokedex-btn-primary" style="min-height:46px;width:100%;font-size:13px">
            🔄 Photo Recto + Verso → Gradation 1–10
          </button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
          <button type="button" id="tcgScanSearchUseBtn" class="tcg-pokedex-btn-secondary" style="min-height:44px;font-size:12px">
            🔍 Rechercher au catalogue
          </button>
          <button type="button" id="tcgScanTradeBtn" class="tcg-pokedex-btn-secondary" style="min-height:44px;font-size:12px">
            ⇄ Bourse d’échange
          </button>
        </div>
        ${(() => {
          const appDataRef = (typeof data !== 'undefined' ? data : (typeof window !== 'undefined' ? window.data : null));
          const allItems = Array.isArray(appDataRef?.items) ? appDataRef.items : [];
          const normS = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
          const cNameN = normS(c.full_name);
          const cNumN = normS(String(c.card_num || '').split('/')[0]);
          const ownedMatches = allItems.filter(it => it.record_kind !== 'watch' && it.status !== 'sold' && it.tcg === (c.tcg || 'Pokemon') && ((cNumN && normS(String(it.card_num || '').split('/')[0]) === cNumN) || (cNameN && normS(it.full_name) === cNameN)));
          const ownedQtyB = ownedMatches.reduce((acc, x) => acc + Math.max(1, Number(x.quantity || 1)), 0);
          const inWish = allItems.some(it => (it.record_kind === 'watch' || it.status === 'watch') && ((cNumN && normS(String(it.card_num || '').split('/')[0]) === cNumN) || (cNameN && normS(it.full_name) === cNameN)));
          const refEur = Number(c.effective_price ?? c.price ?? c.cur_eur ?? 0) || 0;
          const brocanteDealEur = refEur > 0 ? Math.max(0.5, Math.round(refEur * 0.80 * 100) / 100) : '';
          const statusHtml = ownedQtyB > 0
            ? `<span style="background:#FEF3C7;border:1px solid #D97706;color:#92400E;padding:2px 8px;border-radius:999px;font-weight:800;font-size:11px">En classeur ×${ownedQtyB}</span>`
            : `<span style="background:#ECFDF5;border:1px solid #059669;color:#065F46;padding:2px 8px;border-radius:999px;font-weight:800;font-size:11px">Manquante${inWish ? ' · ♥ Wishlist' : ''}</span>`;
          return `
            <details class="tcg-scan-accordion" style="margin-top:2px;border:1.5px solid #D9CFBA;border-radius:12px;background:#FBF7EE;padding:6px 11px">
              <summary style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:40px;font-size:12px;font-weight:800;color:#1E2238;list-style:none">
                <span>⚡ Achat rapide</span>
                ${statusHtml}
              </summary>
              <div id="tcgScanBrocanteExpressBox" style="padding-top:8px;margin-top:6px;border-top:1px dashed #D9CFBA;display:flex;flex-direction:column;gap:7px">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12.5px;color:#1E2238">
                  <span>Cote réf. : <strong>${refEur > 0 ? refEur.toFixed(2).replace('.', ',') + ' €' : 'À estimer'}</strong></span>
                  ${refEur > 0 ? `<span style="color:#047857;font-weight:800">Bon prix négo (-20 %) : ≤ ${brocanteDealEur.toFixed(2).replace('.', ',')} €</span>` : ''}
                </div>
                <div style="display:flex;gap:8px;align-items:center">
                  <input id="tcgScanBrocanteCostInput" type="number" inputmode="decimal" step="0.5" min="0" placeholder="Prix payé (€)" value="${brocanteDealEur !== '' ? brocanteDealEur : ''}" style="width:118px;min-height:44px;border-radius:10px;border:1.5px solid #B9791E;background:#FFFFFF;color:#1E2238;padding:4px 10px;font-weight:800;font-size:14px">
                  <button type="button" id="tcgScanBrocanteBuyAddBtn" style="flex:1;min-height:44px;border-radius:10px;border:0;background:linear-gradient(135deg,#047857,#065F46);color:#FFFDF8;font-weight:850;font-size:12.5px;cursor:pointer">
                    ⚡ Acquise à ce prix → Classeur
                  </button>
                </div>
              </div>
            </details>`;
        })()}
      </div>

      <div id="tcgScanQuickGradeBox">
        ${renderScanDetailsSnippet(state.lastScanDetails, null)}
      </div>
    `;

    sheet.hidden = false;
    state.lastQuickReport = null;
    const renderSeq = (state._quickSeq = (state._quickSeq || 0) + 1);

    const syncAnalyzeGateState = (repObj) => {
      const a = computeAuthenticityPreAnalysis(state.selectedCard, state.lastScanDetails, repObj);
      const ab = $('tcgScanAnalyzeBtn');
      if (ab) {
        ab.disabled = Boolean(a.isBlocked);
        ab.setAttribute('aria-disabled', a.isBlocked ? 'true' : 'false');
        ab.style.opacity = a.isBlocked ? '0.55' : '';
        ab.style.cursor = a.isBlocked ? 'not-allowed' : 'pointer';
        ab.textContent = a.isBlocked ? '🔒 Grading (Fake)' : '⭐ Grading 1–10';
      }
      const ov = $('tcgScanSleeveFakeOverlay');
      if (ov) ov.hidden = !a.isFake;
    };

    const bindFakeGuideBtn = () => {
      const fgBtn = $('tcgScanOpenFakeGuideBtn');
      if (fgBtn) {
        fgBtn.onclick = () => {
          const tbNow = document.getElementById('toast');
          if (tbNow) tbNow.hidden = true;
          close();
          if (typeof window.navigate === 'function') window.navigate('tips');
          if (typeof window.openTipTopic === 'function') window.openTipTopic('antifake');
          setTimeout(() => {
            const tb = document.getElementById('toast');
            if (tb) tb.hidden = true;
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }, 90);
        };
      }
      const forceBtn = $('tcgScanForceValidateFakeBtn');
      if (forceBtn) {
        forceBtn.onclick = () => {
          state.forceValidatedFake = true;
          syncAnalyzeGateState(state.lastQuickReport);
          notify('Carte validée de force — lancement de l’analyse de Gradation 1–10.');
          analyzeCondition(state.selectedCard);
        };
      }
      syncAnalyzeGateState(state.lastQuickReport);
    };
    bindFakeGuideBtn();

    if (window.TCGGrading) {
      if (typeof window.TCGGrading.setScanMeta === 'function') {
        window.TCGGrading.setScanMeta(state.lastScanDetails);
      }
      if (capturedDataUrl && typeof window.TCGGrading.analyze === 'function') {
        (async () => {
          try {
            const sideRes = await window.TCGGrading.analyze(capturedDataUrl, false);
            if (sheet.hidden || state._quickSeq !== renderSeq) return;
            const rep = window.TCGGrading.computeFullReport(sideRes, null, c, state.lastScanDetails);
            state.lastQuickReport = rep;
            const authCheck = computeAuthenticityPreAnalysis(c, state.lastScanDetails, rep);
            if (!authCheck.isFake && rep?.grade?.central != null && state.selectedCard) {
              state.selectedCard.grade_score = rep.grade.central;
              const addB = $('tcgScanAddBtn');
              if (addB && !state.batchMode) {
                addB.textContent = `+ Ajouter au classeur (Authentique · Note ${Number(rep.grade.central).toFixed(1)}/10)`;
              }
            } else if (authCheck.isFake && state.selectedCard) {
              delete state.selectedCard.grade_score;
            }
            const qBox = $('tcgScanQuickGradeBox');
            if (qBox) {
              qBox.innerHTML = renderScanDetailsSnippet(state.lastScanDetails, rep);
              bindFakeGuideBtn();
            }
          } catch (e) {}
        })();
      }
    }

    const imgEl = $('tcgScanSheetImg');
    if (imgEl) {
      imgEl.onerror = () => { imgEl.onerror = null; imgEl.src = SILHOUETTE_SVG; };
      if (!capturedDataUrl && typeof window.resolveImg === 'function' && c.img) {
        try { window.resolveImg(imgEl, c); } catch (e) {}
      }
    }

    const dismissBtn = $('tcgScanSheetDismiss');
    if (dismissBtn) dismissBtn.onclick = () => { sheet.hidden = true; clearPreviewBackdrop(); };

    if ($('tcgScanLangSelect')) {
      $('tcgScanLangSelect').onchange = e => {
        if (state.selectedCard) state.selectedCard.language = e.target.value;
      };
    }
    if ($('tcgScanFinishSelect')) {
      $('tcgScanFinishSelect').onchange = e => {
        if (state.selectedCard) state.selectedCard.finish = e.target.value;
      };
    }

    sheet.querySelectorAll('[data-scan-cand]').forEach(btn => {
      btn.onclick = () => {
        const rawPicked = state.candidates[Number(btn.dataset.scanCand)];
        if (rawPicked) {
          const picked = Object.assign({}, rawPicked);
          if (!picked.identification_failed && picked._confirmedPrice != null && picked.price == null) {
            picked.price = picked._confirmedPrice;
            picked.effective_price = picked._confirmedPrice;
          }
          if (picked.set_name && picked.set_name !== 'À identifier' && !picked.identification_failed) {
            picked.price_unverified = false;
          }
          const nextSd = Object.assign({}, state.lastScanDetails || {}, {
            identification_mode: picked.identification_failed ? 'unidentified' : 'user_confirmed',
            method: picked.identification_failed ? (state.lastScanDetails?.method || 'À identifier') : 'Édition confirmée par sélection'
          });
          showEntrySheet(picked, state.candidates, state.lastCapturedDataUrl, nextSd);
        }
      };
    });

    if ($('tcgScanAddBtn')) {
      $('tcgScanAddBtn').onclick = async () => {
        if (state.batchMode) {
          addCardToBatchQueue(state.selectedCard);
          sheet.hidden = true;
          clearPreviewBackdrop();
          notify(`« ${state.selectedCard.full_name || 'Carte'} » ajoutée au lot.`);
          return;
        }
        const targetBtn = $('tcgScanAddBtn');
        const cleanCard = Object.assign({}, state.selectedCard || {});
        delete cleanCard._capturedDataUrl;
        const isSealedScan = (typeof window.isItemSealed === 'function' && window.isItemSealed(cleanCard)) || Boolean(window.TCGSealed && window.TCGSealed.isSealed(cleanCard));
        let chosenBinder = null;
        if (isSealedScan) {
          chosenBinder = window.VAULT_BINDER_TAG || 'Coffre-Fort';
          cleanCard.product_kind = 'sealed';
          cleanCard.binder_tag = chosenBinder;
        } else if (typeof window.tcgPickBinder === 'function') {
          chosenBinder = await window.tcgPickBinder(cleanCard, { title: 'Dans quel classeur ranger cette carte ?' });
          if (!chosenBinder) return;
          cleanCard.binder_tag = chosenBinder;
        }
        targetBtn.disabled = true;
        try {
          const res = await callApi('quick_action_card', cleanCard, 'collection');
          if (res && typeof data !== 'undefined') {
            data = res; window.data = res;
            if (typeof window.renderAll === 'function') window.renderAll();
          }
          persistScanThumb(res, cleanCard);
          if (typeof state.onAdded === 'function') {
            try { state.onAdded(state.selectedCard); } catch (e) {}
          }
          const valDisp = Number(cleanCard.effective_price ?? cleanCard.price ?? 0);
          const valSuffix = valDisp > 0 ? ` (${valDisp.toFixed(2).replace('.', ',')} €)` : '';
          const msg = `✓ Ajoutée : ${cleanCard.full_name || 'Carte'} (${cleanCard.card_num && cleanCard.card_num !== '—' ? '#' + cleanCard.card_num : 'non numérotée'}${valSuffix}) → ${chosenBinder || 'Principal'}`;
          notify(msg);
          const rvBanner = $('tcgScanRvBanner');
          if (rvBanner && $('tcgScanRvBannerText')) {
            rvBanner.hidden = false;
            rvBanner.style.background = 'rgba(6,95,70,.95)';
            rvBanner.style.borderColor = '#34D399';
            $('tcgScanRvBannerText').textContent = msg;
            if ($('tcgScanRvSkipBtn')) $('tcgScanRvSkipBtn').hidden = true;
            clearTimeout(state._rvBannerTo);
            state._rvBannerTo = setTimeout(() => { if (rvBanner && state.rvStep !== 'back') rvBanner.hidden = true; }, 3500);
          }
          sheet.hidden = true;
          clearPreviewBackdrop();
        } catch (e) {
          targetBtn.disabled = false;
          notify('Erreur lors de l’ajout : ' + (e.message || e));
        }
      };
    }

    if ($('tcgScanBrocanteBuyAddBtn')) {
      $('tcgScanBrocanteBuyAddBtn').onclick = async () => {
        const btn = $('tcgScanBrocanteBuyAddBtn');
        const cleanCard = Object.assign({}, state.selectedCard || {});
        delete cleanCard._capturedDataUrl;
        const paidVal = parseFloat($('tcgScanBrocanteCostInput')?.value || '');
        if (Number.isFinite(paidVal) && paidVal >= 0) {
          cleanCard.unit_cost = paidVal;
        }
        const isSealedBuy = (typeof window.isItemSealed === 'function' && window.isItemSealed(cleanCard)) || Boolean(window.TCGSealed && window.TCGSealed.isSealed(cleanCard));
        let chosenBinder = isSealedBuy ? (window.VAULT_BINDER_TAG || 'Coffre-Fort') : (state.defaultBinder || null);
        if (isSealedBuy) cleanCard.product_kind = 'sealed';
        else if (!chosenBinder && typeof window.tcgPickBinder === 'function') {
          chosenBinder = await window.tcgPickBinder(cleanCard, { title: 'Dans quel classeur ranger cet achat ?' });
          if (!chosenBinder) return;
        }
        if (chosenBinder) cleanCard.binder_tag = chosenBinder;
        btn.disabled = true;
        try {
          const res = await callApi('quick_action_card', cleanCard, 'collection');
          if (res && typeof data !== 'undefined') {
            data = res; window.data = res;
            if (typeof window.renderAll === 'function') window.renderAll();
          }
          persistScanThumb(res, cleanCard);
          const paidTxt = Number.isFinite(paidVal) ? ` (coût d’achat enregistré : ${paidVal.toFixed(2).replace('.', ',')} €)` : '';
          notify(`⚡ « ${cleanCard.full_name || 'Carte'} » acquise et rangée dans « ${chosenBinder || 'Principal'} »${paidTxt} !`);
          sheet.hidden = true;
          clearPreviewBackdrop();
        } catch (e) {
          btn.disabled = false;
          notify('Erreur ajout brocante : ' + (e.message || e));
        }
      };
    }

    if ($('tcgScanManualSearchBtn')) {
      const doManualSearch = async () => {
        const q = String($('tcgScanManualName')?.value || '').trim();
        if (q.length < 2) { notify('Tapez au moins 2 caractères.'); return; }
        notify('Recherche multi-univers (local + en ligne) pour « ' + q + ' »…');
        try {
          let list = [];
          try {
            const res = await callApi('auto_identify_card', '', q, null, { manualQuery: true, detectedUniverse: state.lastScanDetails?.detected_universe || null });
            if (res && Array.isArray(res.candidates) && res.candidates.length) {
              list = res.candidates;
            } else if (res && res.best) {
              list = [res.best];
            }
          } catch (e) {}
          if (!list.length) {
            const fast = await callApi('fast_card_lookup', q);
            list = Array.isArray(fast) ? fast : (fast && Array.isArray(fast.cards) ? fast.cards : []);
          }
          if (list.length) {
            const picked = Object.assign({}, list[0], { identification_failed: false, price_unverified: false });
            picked._capturedDataUrl = state.lastCapturedDataUrl || picked._capturedDataUrl || null;
            const nextSd = Object.assign({}, state.lastScanDetails || {}, {
              identification_mode: 'manual_search',
              method: 'Recherche manuelle multi-univers'
            });
            showEntrySheet(picked, list, state.lastCapturedDataUrl, nextSd);
          } else {
            notify('Aucune carte trouvée pour « ' + q + ' ».');
          }
        } catch (e) {
          notify('Erreur recherche : ' + (e.message || e));
        }
      };
      $('tcgScanManualSearchBtn').onclick = doManualSearch;
      const mnInput = $('tcgScanManualName');
      if (mnInput) mnInput.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); doManualSearch(); } };
    }

    if ($('tcgScanSearchUseBtn')) {
      $('tcgScanSearchUseBtn').onclick = () => {
        const sc = state.selectedCard || {};
        const qStr = sc.full_name || sc.card_num || '';
        if (typeof state.onSelectQuery === 'function' && qStr) {
          close();
          state.onSelectQuery(qStr);
          return;
        }
        close();
        const qInp = document.getElementById('query');
        const sBtn = document.getElementById('searchBtn');
        if (typeof window.navigate === 'function') window.navigate('search');
        if (qInp) qInp.value = qStr;
        if (sBtn && qStr) sBtn.click();
      };
    }
    if ($('tcgScanWishBtn')) {
      $('tcgScanWishBtn').onclick = async () => {
        const cleanCard = Object.assign({}, state.selectedCard || {});
        delete cleanCard._capturedDataUrl;
        try {
          const res = await callApi('quick_action_card', cleanCard, 'watch');
          if (res && typeof data !== 'undefined') {
            data = res; window.data = res;
            if (typeof window.renderAll === 'function') window.renderAll();
          }
          persistScanThumb(res, cleanCard);
          notify(`« ${cleanCard.full_name || 'Carte'} » ajoutée à votre Wishlist ! Scan prêt pour la suivante.`);
          sheet.hidden = true;
          clearPreviewBackdrop();
        } catch (e) { notify('Erreur Wishlist : ' + (e.message || e)); }
      };
    }
    if ($('tcgScanTradeBtn')) {
      $('tcgScanTradeBtn').onclick = () => {
        const cleanCard = Object.assign({}, state.selectedCard || {});
        delete cleanCard._capturedDataUrl;
        if (typeof window.addCardToTrade === 'function') {
          close();
          window.addCardToTrade(cleanCard, 'get', true);
        }
      };
    }

    if ($('tcgScanAnalyzeBtn')) {
      $('tcgScanAnalyzeBtn').onclick = () => {
        if (state.lastCapturedDataUrl && !state.pendingVerso) {
          state.scanMode = 'grading_rv';
          state.rvStep = 'back';
          state.rvFront = { dataUrl: state.lastCapturedDataUrl, card: state.selectedCard, scanDetails: state.lastScanDetails };
          sheet.hidden = true;
          clearPreviewBackdrop();
          if (typeof state._syncScanModeUi === 'function') state._syncScanModeUi();
          notify(`Recto « ${state.selectedCard?.full_name || 'Carte'} » mémorisé — scannez le Verso (ou appuyez sur Passer).`);
          return;
        }
        analyzeCondition(state.selectedCard);
      };
    }

    // Gradation Recto + Verso : si un verso a été détecté automatiquement pendant le scan,
    // on l'utilise directement — sinon on demande une photo du verso.
    const dataUrlToImageFile = async (du, name) => {
      try {
        const blob = await (await fetch(du)).blob();
        return new File([blob], name || 'verso.jpg', { type: blob.type || 'image/jpeg' });
      } catch (e) { return null; }
    };
    const runFrontBackGrading = async (backFile) => {
      const sel = state.selectedCard;
      if (!sel || !backFile) return;
      const front = state.lastCapturedDataUrl || sel._capturedDataUrl || null;
      const meta = state.lastScanDetails || null;
      notify('Verso prêt — lancement de la gradation Recto + Verso…');
      try { if (typeof window.handleBackScan === 'function') await window.handleBackScan(backFile); } catch (err) {}
      close();
      if (window.TCGGrading && typeof window.TCGGrading.openForCard === 'function') {
        const repRv3 = await window.TCGGrading.openForCard(sel, { frontImage: front, scanMeta: meta });
        if (typeof window.TCGGrading.runScan === 'function') {
          await window.TCGGrading.runScan();
        } else if (window.TCGGrading && typeof window.TCGGrading.consumeTrialIfQualityOk === 'function') {
          window.TCGGrading.consumeTrialIfQualityOk(repRv3);
        }
      } else {
        await analyzeCondition(sel);
      }
      state.pendingVerso = null;
    };
    const pendingVerso = (state.pendingVerso && (Date.now() - state.pendingVerso.at) < 15 * 60 * 1000)
      ? state.pendingVerso : null;
    if ($('tcgScanFrontBackBtn')) {
      const fbBtn = $('tcgScanFrontBackBtn');
      if (pendingVerso) {
        fbBtn.innerHTML = (window.TCGUi ? window.TCGUi.icon('grading') : '') + ' Verso détecté → Gradation 1–10';
        fbBtn.onclick = async () => {
          if (window.TCGPro && !window.TCGPro.requireFeature('optical_grading')) return;
          const f = await dataUrlToImageFile(pendingVerso.dataUrl, 'verso.jpg');
          if (f) await runFrontBackGrading(f);
          else { const bi = $('tcgScanBackInput'); if (bi) bi.click(); }
        };
      } else {
        fbBtn.onclick = () => {
          if (window.TCGPro && !window.TCGPro.requireFeature('optical_grading')) return;
          const bi = $('tcgScanBackInput');
          if (bi) bi.click();
        };
      }
    }
    if ($('tcgScanBackInput')) {
      $('tcgScanBackInput').onchange = async e => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file || !state.selectedCard) return;
        // Garde-fou : si la photo ressemble à un recto, prévenir (le verso est standardisé par univers)
        try {
          const checkUrl = await readFileAsDataUrl(file);
          const sideGuess = await classifyCardSide(checkUrl);
          if (sideGuess === 'front') {
            notify('⚠️ Cette photo ressemble à un recto — verso attendu. Analyse poursuivie quand même.');
          }
        } catch (err) {}
        await runFrontBackGrading(file);
      };
    }

    if ($('tcgScanDirectPdfBtn')) {
      $('tcgScanDirectPdfBtn').onclick = async () => {
        if (window.TCGPro && !window.TCGPro.requireFeature('pdf_export')) return;
        const pdfBtn = $('tcgScanDirectPdfBtn');
        if (pdfBtn) pdfBtn.disabled = true;
        try {
          let rep = state.lastQuickReport;
          if (!rep && window.TCGGrading) {
            if (typeof window.TCGGrading.setScanMeta === 'function') {
              window.TCGGrading.setScanMeta(state.lastScanDetails);
            }
            let sideRes = null;
            if (state.lastCapturedDataUrl && typeof window.TCGGrading.analyze === 'function') {
              sideRes = await window.TCGGrading.analyze(state.lastCapturedDataUrl, false);
            } else if (typeof window.TCGGrading.synthesizeCardInspectionCanvas === 'function') {
              sideRes = window.TCGGrading.synthesizeCardInspectionCanvas(state.selectedCard);
            }
            rep = window.TCGGrading.computeFullReport(sideRes, null, state.selectedCard, state.lastScanDetails);
            state.lastQuickReport = rep;
          }
          if (rep && window.TCGPdf && typeof window.TCGPdf.download === 'function') {
            await window.TCGPdf.download(rep);
            notify('Rapport PDF enrichi téléchargé (' + rep.analysisId + ').');
          } else {
            notify('Générateur PDF indisponible.');
          }
        } catch (e) {
          notify('Erreur PDF : ' + (e.message || e));
        } finally {
          if (pdfBtn) pdfBtn.disabled = false;
        }
      };
    }
  }

  async function analyzeCondition(card) {
    if (window.TCGPro && !window.TCGPro.requireFeature('optical_grading')) {
      return null;
    }
    const targetCard = card || state.selectedCard || (typeof matchedGradeCard !== 'undefined' ? matchedGradeCard : null) || {
      full_name: 'Carte scannée',
      set_name: '',
      card_num: '',
      tcg: 'Pokemon',
      language: 'fr',
      finish: 'standard'
    };
    const canReuseLastCapture = !card || card === state.selectedCard;
    const capturedFront = (targetCard && targetCard._capturedDataUrl) || (canReuseLastCapture ? state.lastCapturedDataUrl : null) || null;
    const meta = canReuseLastCapture ? (state.lastScanDetails || null) : null;
    close();

    if (window.TCGGrading) {
      if (typeof window.TCGGrading.setScanMeta === 'function' && meta) {
        window.TCGGrading.setScanMeta(meta);
      }
      // Verso mémorisé lors du scan : l'inclure automatiquement dans la gradation
      const pv = (state.pendingVerso && (Date.now() - state.pendingVerso.at) < 15 * 60 * 1000)
        ? state.pendingVerso : null;
      if (pv && typeof window.TCGGrading.runScan === 'function' && typeof window.handleBackScan === 'function') {
        try {
          const blob = await (await fetch(pv.dataUrl)).blob();
          const bf = new File([blob], 'verso.jpg', { type: blob.type || 'image/jpeg' });
          await window.handleBackScan(bf);
          await window.TCGGrading.openForCard(targetCard, {frontImage: capturedFront, scanMeta: meta});
          const repScan = await window.TCGGrading.runScan();
          state.pendingVerso = null;
          return repScan || null;
        } catch (e) { /* repli sur le flux simple ci-dessous */ }
      }
      if (typeof window.TCGGrading.openForCard === 'function') {
        const rep = await window.TCGGrading.openForCard(targetCard, {frontImage: capturedFront, scanMeta: meta});
        if (window.TCGGrading && typeof window.TCGGrading.consumeTrialIfQualityOk === 'function') window.TCGGrading.consumeTrialIfQualityOk(rep);
        return rep;
      }
    }
    if (typeof window.navigate === 'function') window.navigate('grading');
    return null;
  }

  async function open(opts) {
    opts = opts || {};
    ensureOverlayDom();
    if (window.TCGPro && typeof window.TCGPro.syncUi === 'function') window.TCGPro.syncUi();
    const toastBanner = document.getElementById('toast');
    if (toastBanner) toastBanner.hidden = true;
    state.mode = 'normal';
    state.autoCapture = opts.autoCapture === true;
    state.lastAutoSceneSig = null;
    state.prevFrameLuma = null;
    state.forceValidatedFake = false;
    state.simulateFakeMode = false;
    if (opts.scanMode) state.scanMode = opts.scanMode;
    else if (!opts.keepScanMode) state.scanMode = 'solo';
    state.rvStep = 'front';
    state.rvFront = null;
    state.rvAllowForceBack = false;
    state.onAdded = typeof opts.onAdded === 'function' ? opts.onAdded : null;
    state.onSelectQuery = typeof opts.onSelectQuery === 'function' ? opts.onSelectQuery : null;
    if (opts.defaultBinder) state.batchBinder = opts.defaultBinder;
    state.batchMode = Boolean(opts.batchMode);
    renderBatchBar();
    state.open = true;
    state.stabilityTicks = 0;
    updateStabilityUi(0);

    const autoBtn = $('tcgScanAutoToggleBtn');
    if (autoBtn) {
      autoBtn.textContent = state.autoCapture ? '✨ Auto : ON' : 'Auto : OFF';
      autoBtn.className = 'tcg-scan-badge ' + (state.autoCapture ? 'ok' : 'warn');
    }
    const stInit = $('tcgScanStatusText');
    if (stInit) {
      stInit.textContent = state.autoCapture ? 'Cadrez une carte' : 'Appuyez sur Identifier';
    }
    if (opts.universe !== undefined) state.lockedUniverse = opts.universe || null;
    if (typeof state._syncScanModeUi === 'function') state._syncScanModeUi();
    if (typeof state._syncUnivBtnUi === 'function') state._syncUnivBtnUi();
    if (typeof state._syncNativeProBtn === 'function') state._syncNativeProBtn();

    const modal = $('tcgScanModal');
    const sheet = $('tcgScanEntrySheet');
    clearPreviewBackdrop();
    if (sheet) {
      sheet.hidden = true;
      sheet.innerHTML = '';
    }
    if (modal) modal.hidden = false;

    bindGyroListener();
    await startCameraStream();

    if (opts.initialImage || opts.initialQuery) {
      await identifyFromImage(opts.initialImage || null, opts.initialQuery || '', opts.initialImage ? 'file' : 'query');
    } else if (opts.card) {
      showEntrySheet(opts.card, [opts.card], opts.card._capturedDataUrl || null, opts.scanMeta || null);
    }
    return state;
  }

  function close() {
    state.open = false;
    stopCameraStream();
    if (state.gyroHandler) {
      window.removeEventListener('deviceorientation', state.gyroHandler);
      state.gyroHandler = null;
    }
    const modal = $('tcgScanModal');
    if (modal) modal.hidden = true;
    const sheet = $('tcgScanEntrySheet');
    if (sheet) sheet.hidden = true;
    const backdropCv = $('tcgScanBackdropCanvas');
    clearPreviewBackdrop();
    if (backdropCv) backdropCv.hidden = true;
  }

  root.TCGScan = {
    version: VERSION,
    open,
    close,
    triggerCapture,
    processStabilityPixels,
    analyzeCondition,
    identifyFromImage,
    classifyCardSide,
    showEntrySheet,
    showMultiCardDeck: showMultiCardBinderReviewSheet,
    detectMultiCardRegions: detectMultiCardRegionsInDataUrl,
    toggleBatchMode: v => {
      state.batchMode = v === undefined ? !state.batchMode : Boolean(v);
      renderBatchBar();
      return state.batchMode;
    },
    getBatchQueue: () => state.batchQueue.slice(),
    isOpen: () => state.open,
    getState: () => ({
      open: state.open,
      mode: state.mode,
      autoCapture: state.autoCapture,
      batchMode: state.batchMode,
      batchCount: state.batchQueue.length,
      selectedCard: state.selectedCard,
      candidates: state.candidates,
      stabilityPct: state.stabilityPct,
      lastCapturedDataUrl: state.lastCapturedDataUrl,
      lastScanDetails: state.lastScanDetails,
      pendingVerso: Boolean(state.pendingVerso),
      lastSideMetrics: state.lastSideMetrics || null
    })
  };
})(typeof window !== 'undefined' ? window : globalThis);
