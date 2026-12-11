// ═══════════════════════════════════════════════════════════════════════════
// TCG QUANT V12.5 — Design System Unifié & Ergonomie Mobile Native
// Fichier : tcg_design_system.js
// Position de chargement : après tcg_perf_cache.js (avant tcg_scan.js / tcg_grading.js / tcg_watch.js / tcg_trade.js).
// Rôle :
//  1) Unifier l'identité visuelle ("Atelier de Collectionneur Moderne") sur les 5 piliers
//     (Classeur, Scanner, Gradation, Surveillance, Échange) sans casser tcg_ui.html.
//  2) Fournir window.TCGUi : Haptics natif Capacitor, Toast avec Annuler (Undo),
//     Skeleton loaders, Bottom Sheets mobiles natifs, Partage / Export PNG natif.
//  3) Harmoniser la zone du pouce, les feuilles glissantes et la lisibilité terrain 4G/soleil.
// ═══════════════════════════════════════════════════════════════════════════
(function (root) {
  'use strict';

  if (root.TCGUi && root.TCGUi.version === 'ui-system-3.0') return;

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  function injectUnifiedDesignStyles() {
    if (document.getElementById('tcgUnifiedDesignSystemStyles')) return;
    const st = document.createElement('style');
    st.id = 'tcgUnifiedDesignSystemStyles';
    st.textContent = `
      /* ══ 1. TOKENS DESIGN SYSTEM UNIFIÉS (ATELIER DE COLLECTIONNEUR MODERNE) ══ */
      :root {
        --tq-r-sm: 10px;
        --tq-r-md: 14px;
        --tq-r-lg: 20px;
        --tq-r-pill: 999px;
        --tq-elev-1: 0 2px 8px rgba(10, 15, 28, 0.08), 0 1px 2px rgba(10, 15, 28, 0.05);
        --tq-elev-2: 0 10px 28px rgba(10, 15, 28, 0.14), 0 2px 6px rgba(10, 15, 28, 0.06);
        --tq-elev-3: 0 22px 54px rgba(8, 12, 24, 0.36);
        --tq-glass: color-mix(in srgb, var(--panel, #ffffff) 90%, transparent);
        --tq-hairline: color-mix(in srgb, var(--card-border, var(--line, #cbd5e1)) 65%, transparent);
        --tq-ease: cubic-bezier(0.22, 1, 0.36, 1);
      }

      /* Nombres tabulaires partout pour éviter les tremblements de prix/compteurs */
      .mono,
      [data-price],
      .tcg-pokedex-price-tag,
      .watch-price-box strong,
      .slab-big-grade {
        font-variant-numeric: tabular-nums;
      }

      /* Feedback tactile universel (micro-compression native) */
      button,
      [role="button"] {
        -webkit-tap-highlight-color: transparent;
        transition: transform 0.12s var(--tq-ease), background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease, opacity 0.15s ease;
      }
      button:active:not(:disabled),
      [role="button"]:active:not([aria-disabled="true"]) {
        transform: scale(0.972);
      }

      /* ══ 2. HARMONISATION DES 5 PILIERS (FIN DE L'EFFET "4 APPS COLLÉES") ══ */
      /* Adoucit les ombres néo-brutalistes décalées de Surveillance pour s'aligner sur Gradation & Échange */
      .watch-hero,
      .watch-card,
      .watch-site-card,
      .radar-spotlight,
      .radar-toolbar,
      .radar-urow,
      .radar-tile,
      .radar-month-pill,
      .watch-stock-card,
      .watch-search-target-box {
        border-width: 1.5px !important;
        border-radius: var(--tq-r-md) !important;
        box-shadow: var(--tq-elev-1) !important;
      }
      .radar-tile:hover,
      .watch-card:hover {
        transform: translateY(-2px) !important;
        box-shadow: var(--tq-elev-2) !important;
      }
      .radar-spotlight {
        border-radius: var(--tq-r-lg) !important;
      }
      .watch-card.in-stock,
      .radar-tile.is-followed {
        box-shadow: 0 4px 18px color-mix(in srgb, var(--patina, #10b981) 24%, transparent) !important;
      }

      /* Harmonisation Labo Gradation */
      #gradingScienceReport,
      #gradingScienceReport .sub-card {
        border-radius: var(--tq-r-md);
        box-shadow: var(--tq-elev-1);
      }

      /* Harmonisation Fiche Scanner (respecte le thème clair/sombre + Brocante lisible au soleil) */
      .tcg-pokedex-sheet {
        background: var(--panel, #FBF7EE) !important;
        color: var(--text, #1E2238) !important;
        border-top: 2px solid var(--gold, #B9791E) !important;
        border-radius: 24px 24px 0 0 !important;
        box-shadow: var(--tq-elev-3) !important;
      }
      .tcg-pokedex-sheet::before {
        content: '';
        display: block;
        width: 42px;
        height: 4.5px;
        border-radius: 999px;
        background: color-mix(in srgb, var(--muted, #64748b) 45%, transparent);
        margin: -4px auto 12px;
      }
      #tcgScanBrocanteExpressBox {
        background: color-mix(in srgb, var(--patina, #10b981) 9%, var(--panel2, #F3ECDD));
        border-radius: 12px;
        padding: 10px 12px !important;
      }

      /* ══ 3. BOTTOM SHEETS UNIVERSELS & MODALES MOBILES ══ */
      @keyframes tqSheetSlideUp {
        from { transform: translateY(36px); opacity: 0; }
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
        background: rgba(8, 12, 22, 0.72);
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
        border: 1.5px solid var(--tq-hairline);
        border-radius: var(--tq-r-lg);
        box-shadow: var(--tq-elev-3);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        animation: tqSheetSlideUp 0.24s var(--tq-ease);
      }
      .tq-sheet-handle {
        display: none;
        width: 42px;
        height: 4.5px;
        border-radius: 999px;
        background: color-mix(in srgb, var(--muted, #64748b) 48%, transparent);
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
        padding: 12px 18px calc(12px + env(safe-area-inset-bottom, 0px));
        border-top: 1px solid var(--line, rgba(148, 163, 184, 0.22));
        background: color-mix(in srgb, var(--panel2, var(--panel)) 85%, transparent);
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        align-items: center;
      }

      /* ══ 4. TOAST UNDO FLOTTANT (ANNULER UNE SUPPRESSION) ══ */
      .tq-undo-toast {
        position: fixed;
        left: 50%;
        bottom: calc(82px + env(safe-area-inset-bottom, 0px));
        transform: translateX(-50%);
        z-index: 10120;
        width: min(440px, calc(100vw - 24px));
        background: #141926;
        color: #F8FAFC;
        border: 1.5px solid rgba(216, 162, 74, 0.55);
        border-radius: 14px;
        padding: 10px 12px 12px;
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.45);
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
        border-radius: 9px;
        border: 0;
        background: #D8A24A;
        color: #0D1526;
        font-weight: 900;
        font-size: 12.5px;
        cursor: pointer;
        flex-shrink: 0;
      }
      .tq-undo-bar {
        position: absolute;
        left: 0;
        bottom: 0;
        height: 3px;
        background: linear-gradient(90deg, #D8A24A, #34D399);
        width: 100%;
        transform-origin: left center;
      }

      /* ══ 5. SKELETON LOADERS (PERCEPTION DE VITESSE EN 4G) ══ */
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
        border-radius: 12px;
        border: 1px solid var(--line, rgba(148, 163, 184, 0.2));
        background: var(--panel, #ffffff);
      }

      /* ══ 6. ADAPTATIONS SMARTPHONE (≤ 760px · ZONE DU POUCE) ══ */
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
          border-radius: 22px 22px 0 0 !important;
          border-left: 0 !important;
          border-right: 0 !important;
          border-bottom: 0 !important;
          box-shadow: var(--tq-elev-3) !important;
        }
        .tq-sheet-handle {
          display: block;
        }
        .radar-modal::before {
          content: '';
          display: block;
          width: 42px;
          height: 4.5px;
          border-radius: 999px;
          background: color-mix(in srgb, var(--muted, #64748b) 48%, transparent);
          margin: -6px auto 6px;
        }
        /* Réduit la verbosité mobile sans supprimer aucun nœud DOM */
        .watch-search-target-box p.small.muted,
        #watchLiveStockSection p.small.muted,
        #watchTargetsSection > .watch-action-bar p.small.muted {
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }
        /* Confort tactile 44px garanti sur les contrôles clés */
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

  // ── Haptics natif Capacitor + fallback Vibration API ──────────────────────────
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

  // ── Toast Undo Flottant ─────────────────────────────────────────────────────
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

  // ── Skeleton Loader HTML réutilisable ───────────────────────────────────────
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

  // ── Bottom Sheet universel (mobile slide-up / desktop dialog) ───────────────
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
            <button type="button" id="${esc(id)}CloseBtn" class="ghost small" style="min-width:40px;min-height:40px;border-radius:10px" aria-label="Fermer">✕</button>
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

  // ── Export / Partage PNG natif Capacitor (Documents/TCGQuant/exports) + Web ─
  async function shareOrDownloadPng(dataUrl, fileName, title, text) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      throw new Error('Image PNG invalide.');
    }
    const safeName = String(fileName || 'TCGQuant_export.png')
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '_')
      .slice(0, 96);
    const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';

    // 1. Chemin natif Android/iOS (Capacitor Filesystem + Share)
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
      // Si l'utilisateur annule la feuille de partage native, ne pas forcer un téléchargement en double
      if (/cancel/i.test(String(e && e.message || ''))) {
        return { ok: false, cancelled: true };
      }
    }

    // 2. Web Share API avec fichier si supporté (mobile navigateur)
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

    // 3. Téléchargement direct universel
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = safeName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    haptic('success');
    return { ok: true, method: 'download', fileName: safeName };
  }

  // ── Init auto dès que le DOM est prêt ───────────────────────────────────────
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectUnifiedDesignStyles, { once: true });
  } else {
    injectUnifiedDesignStyles();
  }

  root.TCGUi = {
    version: 'ui-system-3.0',
    injectStyles: injectUnifiedDesignStyles,
    haptic,
    toastUndo,
    skeletonHtml,
    openBottomSheet,
    shareOrDownloadPng
  };
})(typeof window !== 'undefined' ? window : globalThis);
