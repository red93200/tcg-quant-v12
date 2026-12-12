// ═══════════════════════════════════════════════════════════════════════════
// TCG QUANT V12.5 — Export "Fiche d'État Vendeur" PNG (Vinted / Cardmarket / Leboncoin)
// Fichier : tcg_seller_card.js
// Position de chargement : après tcg_grading.js (zéro modification requise dans tcg_grading.js ou tcg_ui.html).
// Génère une image haute définition 1080×1350 (ratio 4:5) prête à poster en photo n°2
// d'une annonce de vente : visuel carte + 4 coins agrandis + centrage G/D & H/B +
// 4 sous-notes + fourchette théorique honnête non certifiante.
// ═══════════════════════════════════════════════════════════════════════════
(function (root) {
  'use strict';

  if (root.TCGSellerCard && root.TCGSellerCard.version === 'seller-card-1.0') return;

  const MANDATORY_FOOTER = 'Aide optique indicative non certifiante · Mesure géométrique réalisée avec TCG Quant';

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const fmtHalfFr = v => {
    if (v == null || Number.isNaN(Number(v))) return '—';
    const r = Math.round(Number(v) * 2) / 2;
    return Number.isInteger(r) ? String(r) : r.toFixed(1).replace('.', ',');
  };

  function loadImgSafe(src) {
    return new Promise(resolve => {
      if (!src || typeof src !== 'string') { resolve(null); return; }
      const im = new Image();
      if (/^https?:/i.test(src)) im.crossOrigin = 'anonymous';
      const to = setTimeout(() => resolve(null), 2800);
      im.onload = () => { clearTimeout(to); resolve(im); };
      im.onerror = () => { clearTimeout(to); resolve(null); };
      im.src = src;
    });
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function scoreColorHex(score) {
    const s = Number(score || 0);
    if (s >= 9.0) return '#10B981';
    if (s >= 7.5) return '#38BDF8';
    if (s >= 6.0) return '#F59E0B';
    return '#EF4444';
  }

  function drawCover(ctx, img, x, y, w, h, radius) {
    ctx.save();
    roundRect(ctx, x, y, w, h, radius);
    ctx.clip();
    const ir = img.width / Math.max(1, img.height);
    const br = w / Math.max(1, h);
    let dw = w, dh = h, dx = x, dy = y;
    if (ir > br) {
      dh = h;
      dw = h * ir;
      dx = x - (dw - w) / 2;
    } else {
      dw = w;
      dh = w / ir;
      dy = y - (dh - h) / 2;
    }
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }

  function drawContain(ctx, img, x, y, w, h, radius) {
    ctx.save();
    roundRect(ctx, x, y, w, h, radius);
    ctx.clip();
    const sc = Math.min(w / Math.max(1, img.width), h / Math.max(1, img.height));
    const dw = img.width * sc;
    const dh = img.height * sc;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    ctx.restore();
  }

  async function buildDataUrl(customReport, opts) {
    opts = opts || {};
    const rep = customReport || (root.TCGGrading && typeof root.TCGGrading.getCurrentReport === 'function' ? root.TCGGrading.getCurrentReport() : null);
    if (!rep) throw new Error('Aucun rapport de gradation disponible.');

    const W = 1080, H = 1350;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');

    const card = rep.card || {};
    const grade = rep.grade || {};
    const sg = rep.subgrades || {};
    const fSide = (rep.sides && rep.sides.front) || {};
    const bSide = (rep.sides && rep.sides.back) || null;
    const preferBackCorners = Boolean(opts.cornerSide === 'back' && bSide && bSide.corners && Object.keys(bSide.corners).length);
    const cornerSrcSide = preferBackCorners ? bSide : fSide;
    const cornerCrops = (cornerSrcSide && cornerSrcSide.corners) || {};
    const cornerScores = (cornerSrcSide && cornerSrcSide.corners_map) || {};

    // 1. Fond Atelier sombre haute lisibilité (optimisé compression Vinted / Leboncoin)
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, '#0D1320');
    bgGrad.addColorStop(0.55, '#131C2E');
    bgGrad.addColorStop(1, '#0B101B');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Cadre champagne fin
    ctx.strokeStyle = 'rgba(216, 162, 74, 0.48)';
    ctx.lineWidth = 3;
    roundRect(ctx, 26, 26, W - 52, H - 52, 28);
    ctx.stroke();

    // 2. En-tête : Identité de la carte + Badge Note Théorique
    ctx.fillStyle = '#D8A24A';
    ctx.font = '800 20px system-ui, sans-serif';
    ctx.fillText('FICHE D’ÉTAT OPTIQUE · ANNONCE VENDEUR', 62, 84);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 42px Georgia, serif';
    const rawName = String(card.name || 'Carte analysée');
    ctx.fillText(rawName.length > 28 ? rawName.slice(0, 27) + '…' : rawName, 62, 136);

    const metaBits = [
      card.game || 'TCG',
      card.set || '',
      card.number ? '#' + card.number : '',
      String(card.language || 'fr').toUpperCase(),
      card.finish && card.finish !== 'standard' ? card.finish : ''
    ].filter(Boolean).join(' · ');
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 21px system-ui, sans-serif';
    ctx.fillText(metaBits.slice(0, 56), 62, 172);

    // Pastille Note Théorique en haut à droite
    const central = Number(grade.central ?? 8.5);
    const low = Number(grade.low ?? Math.max(1, central - 0.5));
    const high = Number(grade.high ?? Math.min(10, central + 0.5));
    const accentCol = scoreColorHex(central);

    ctx.fillStyle = '#1A2438';
    roundRect(ctx, W - 294, 54, 232, 132, 20);
    ctx.fill();
    ctx.strokeStyle = accentCol;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#94A3B8';
    ctx.font = '800 16px system-ui, sans-serif';
    ctx.fillText('FOURCHETTE OPTIQUE', W - 178, 86);
    ctx.fillStyle = accentCol;
    ctx.font = '900 42px system-ui, sans-serif';
    ctx.fillText(`${fmtHalfFr(low)}–${fmtHalfFr(high)}`, W - 178, 136);
    ctx.fillStyle = '#E2E8F0';
    ctx.font = '700 18px system-ui, sans-serif';
    ctx.fillText(`Centrale ${fmtHalfFr(central)} / 10`, W - 178, 168);
    ctx.textAlign = 'left';

    // 3. Bloc central : Carte Recto à gauche + Grille 4 Coins Zoomés à droite
    const leftX = 62, leftY = 212, leftW = 426, leftH = 650;
    ctx.fillStyle = '#151E31';
    roundRect(ctx, leftX, leftY, leftW, leftH, 22);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 2;
    ctx.stroke();

    const frontImg = await loadImgSafe(fSide.image);
    if (frontImg) {
      drawContain(ctx, frontImg, leftX + 20, leftY + 20, leftW - 40, leftH - 110, 14);
    } else {
      ctx.fillStyle = '#1E293B';
      roundRect(ctx, leftX + 24, leftY + 24, leftW - 48, leftH - 118, 14);
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#64748B';
      ctx.font = '700 22px system-ui, sans-serif';
      ctx.fillText('Aperçu Recto', leftX + leftW / 2, leftY + 270);
      ctx.textAlign = 'left';
    }

    // Bandeau Centrage sous la photo Recto
    const lrShort = fSide.lr_short || (fSide.lr != null ? `${fSide.lr}/${100 - fSide.lr}` : '—');
    const tbShort = fSide.tb_short || (fSide.tb != null ? `${fSide.tb}/${100 - fSide.tb}` : '—');
    ctx.fillStyle = '#0F172A';
    roundRect(ctx, leftX + 20, leftY + leftH - 76, leftW - 40, 56, 12);
    ctx.fill();
    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 17px system-ui, sans-serif';
    ctx.fillText('CENTRAGE RECTO', leftX + 36, leftY + leftH - 42);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '900 20px system-ui, sans-serif';
    ctx.fillText(`G/D ${lrShort} · H/B ${tbShort}`, leftX + leftW - 36, leftY + leftH - 41);
    ctx.textAlign = 'left';

    // Colonne Droite : 4 Coins Zoomés (2×2)
    const rightX = 516, rightY = 212, rightW = W - rightX - 62, rightH = 650;
    ctx.fillStyle = '#151E31';
    roundRect(ctx, rightX, rightY, rightW, rightH, 22);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#D8A24A';
    ctx.font = '800 19px system-ui, sans-serif';
    ctx.fillText(`ZOOM ×4 DES 4 COINS (${preferBackCorners ? 'VERSO' : 'RECTO'})`, rightX + 24, rightY + 42);

    const cornersSpec = [
      { k: 'TL', lbl: 'Haut Gauche', col: 0, row: 0 },
      { k: 'TR', lbl: 'Haut Droit',  col: 1, row: 0 },
      { k: 'BL', lbl: 'Bas Gauche',  col: 0, row: 1 },
      { k: 'BR', lbl: 'Bas Droit',   col: 1, row: 1 }
    ];
    const cellW = 218, cellH = 266, gapX = 18, gapY = 18;
    const gridStartX = rightX + 24, gridStartY = rightY + 64;

    for (const cSpec of cornersSpec) {
      const cx = gridStartX + cSpec.col * (cellW + gapX);
      const cy = gridStartY + cSpec.row * (cellH + gapY);
      ctx.fillStyle = '#0F172A';
      roundRect(ctx, cx, cy, cellW, cellH, 16);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const cImg = await loadImgSafe(cornerCrops[cSpec.k]);
      if (cImg) {
        drawCover(ctx, cImg, cx + 10, cy + 10, cellW - 20, cellW - 20, 11);
      } else {
        ctx.fillStyle = '#1E293B';
        roundRect(ctx, cx + 10, cy + 10, cellW - 20, cellW - 20, 11);
        ctx.fill();
        ctx.textAlign = 'center';
        ctx.fillStyle = '#64748B';
        ctx.font = '700 18px system-ui, sans-serif';
        ctx.fillText('Coin ' + cSpec.k, cx + cellW / 2, cy + 112);
        ctx.textAlign = 'left';
      }

      const cSc = cornerScores[cSpec.k];
      ctx.fillStyle = '#CBD5E1';
      ctx.font = '700 17px system-ui, sans-serif';
      ctx.fillText(cSpec.lbl, cx + 14, cy + cellH - 18);
      if (cSc != null) {
        ctx.textAlign = 'right';
        ctx.fillStyle = scoreColorHex(cSc);
        ctx.font = '900 19px system-ui, sans-serif';
        ctx.fillText(`${fmtHalfFr(cSc)}/10`, cx + cellW - 14, cy + cellH - 17);
        ctx.textAlign = 'left';
      }
    }

    // 4. Bandeau Bas : 4 Sous-Notes Optiques
    const botY = 890;
    ctx.fillStyle = '#151E31';
    roundRect(ctx, 62, botY, W - 124, 240, 22);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#D8A24A';
    ctx.font = '800 19px system-ui, sans-serif';
    ctx.fillText('4 SOUS-NOTES OPTIQUES (ÉCHELLE 1 À 10)', 88, botY + 42);

    const subList = [
      { label: 'Centrage', score: sg.centering?.score ?? central },
      { label: 'Coins',    score: sg.corners?.score ?? central },
      { label: 'Bords',    score: sg.edges?.score ?? central },
      { label: 'Surface',  score: sg.surface?.score ?? central }
    ];
    const barW = 214, barGap = 18, barStartX = 88, barY = botY + 68;
    subList.forEach((item, idx) => {
      const bx = barStartX + idx * (barW + barGap);
      const col = scoreColorHex(item.score);
      ctx.fillStyle = '#0F172A';
      roundRect(ctx, bx, barY, barW, 138, 16);
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#94A3B8';
      ctx.font = '700 18px system-ui, sans-serif';
      ctx.fillText(item.label, bx + 18, barY + 38);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '900 34px system-ui, sans-serif';
      ctx.fillText(`${fmtHalfFr(item.score)}`, bx + 18, barY + 88);
      ctx.fillStyle = '#64748B';
      ctx.font = '700 19px system-ui, sans-serif';
      ctx.fillText('/ 10', bx + 92, barY + 86);

      ctx.fillStyle = '#1E293B';
      roundRect(ctx, bx + 18, barY + 106, barW - 36, 12, 6);
      ctx.fill();
      ctx.fillStyle = col;
      const fillW = Math.max(12, Math.round(((Math.max(1, Math.min(10, Number(item.score || 1))) / 10)) * (barW - 36)));
      roundRect(ctx, bx + 18, barY + 106, fillW, 12, 6);
      ctx.fill();
    });

    // 5. Ligne de synthèse qualité + Verso + Date / ID
    const infoY = 1158;
    ctx.fillStyle = '#151E31';
    roundRect(ctx, 62, infoY, W - 124, 86, 18);
    ctx.fill();

    const qLevel = (grade.quality && grade.quality.level) ? grade.quality.level : 'standard';
    const hasBack = Boolean(bSide && bSide.image);
    const backLab = bSide && bSide.back_colorimetry ? bSide.back_colorimetry : null;
    const summaryLine = [
      hasBack ? `Recto + Verso analysés${bSide.lr_short ? ' (Verso ' + bSide.lr_short + ')' : ''}` : 'Recto analysé',
      `Qualité prise de vue : ${qLevel}`,
      backLab ? `Verso CIELAB ${backLab.score_100}/100` : ''
    ].filter(Boolean).join('  ·  ');

    ctx.fillStyle = '#E2E8F0';
    ctx.font = '700 20px system-ui, sans-serif';
    ctx.fillText(summaryLine.slice(0, 76), 88, infoY + 38);

    const dateFr = rep.date ? new Date(rep.date).toLocaleDateString('fr-FR') : new Date().toLocaleDateString('fr-FR');
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 18px system-ui, sans-serif';
    ctx.fillText(`Réf. ${rep.analysisId || 'TQ-ARCHIVE'} · Généré le ${dateFr}`, 88, infoY + 68);

    // 6. Mention honnête obligatoire en pied de page
    ctx.textAlign = 'center';
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 19px system-ui, sans-serif';
    ctx.fillText(MANDATORY_FOOTER, W / 2, H - 56);

    const out = cv.toDataURL('image/png');
    cv.width = 0; cv.height = 0;
    return out;
  }

  async function openPreviewSheet(customReport) {
    const rep = customReport || (root.TCGGrading && typeof root.TCGGrading.getCurrentReport === 'function' ? root.TCGGrading.getCurrentReport() : null);
    if (!rep) {
      if (typeof root.toast === 'function') root.toast('Analysez d’abord une carte avant de générer la Fiche Vendeur.');
      return null;
    }

    let cornerSide = 'front';
    const hasBackCorners = Boolean(rep.sides && rep.sides.back && rep.sides.back.corners && Object.keys(rep.sides.back.corners).length);
    const safeCardSlug = String(rep.card?.name || 'carte').replace(/[^a-z0-9]+/gi, '_').slice(0, 36);
    const fileName = `TCGQuant_FicheVendeur_${safeCardSlug}_${rep.analysisId || 'export'}.png`;

    let currentDataUrl = await buildDataUrl(rep, { cornerSide });

    const bodyHtml = `
      <div style="display:flex;flex-direction:column;align-items:center;gap:10px">
        ${hasBackCorners ? `
          <div class="flex" style="gap:6px;width:100%;justify-content:center">
            <button type="button" id="tqSellerSideFront" class="primary small" style="min-height:38px;flex:1">Coins Recto</button>
            <button type="button" id="tqSellerSideBack" class="small" style="min-height:38px;flex:1">Coins Verso</button>
          </div>` : ''}
        <img id="tqSellerPreviewImg" src="${esc(currentDataUrl)}" alt="Aperçu Fiche État Vendeur" style="width:100%;max-width:390px;aspect-ratio:4/5;object-fit:contain;border-radius:14px;border:1.5px solid var(--card-border,var(--line));background:#0D1320">
        <p class="small muted" style="text-align:center;margin:0">Format 4:5 (1080×1350 px) optimisé comme photo n°2 pour Vinted, Cardmarket ou Leboncoin.</p>
      </div>
    `;
    const footerHtml = `
      <button type="button" id="tqSellerShareBtn" class="primary" style="flex:1;min-height:46px;font-weight:850">${root.TCGUi ? root.TCGUi.icon('external') : ''} Partager / Enregistrer PNG</button>
    `;

    const sheet = (root.TCGUi && typeof root.TCGUi.openBottomSheet === 'function')
      ? root.TCGUi.openBottomSheet({
          id: 'tcgSellerCardSheet',
          eyebrow: 'EXPORT ANNONCE · 1 CLIC',
          title: 'Fiche d’État Vendeur (PNG)',
          bodyHtml,
          footerHtml,
          maxWidth: '520px'
        })
      : null;

    if (!sheet) {
      await exportPng(rep, { cornerSide });
      return currentDataUrl;
    }

    const rebuild = async (side) => {
      cornerSide = side;
      currentDataUrl = await buildDataUrl(rep, { cornerSide });
      const im = document.getElementById('tqSellerPreviewImg');
      if (im) im.src = currentDataUrl;
      const bF = document.getElementById('tqSellerSideFront');
      const bB = document.getElementById('tqSellerSideBack');
      if (bF) bF.classList.toggle('primary', side === 'front');
      if (bB) bB.classList.toggle('primary', side === 'back');
    };

    const bF = document.getElementById('tqSellerSideFront');
    const bB = document.getElementById('tqSellerSideBack');
    if (bF) bF.onclick = () => rebuild('front');
    if (bB) bB.onclick = () => rebuild('back');

    const shareBtn = document.getElementById('tqSellerShareBtn');
    if (shareBtn) {
      shareBtn.onclick = async () => {
        shareBtn.disabled = true;
        shareBtn.textContent = 'Export en cours…';
        try {
          if (root.TCGUi && typeof root.TCGUi.shareOrDownloadPng === 'function') {
            await root.TCGUi.shareOrDownloadPng(currentDataUrl, fileName, 'Fiche d’État TCG Quant', 'Fiche d’état optique indicative générée par TCG Quant');
          } else {
            const a = document.createElement('a');
            a.href = currentDataUrl;
            a.download = fileName;
            a.click();
          }
          if (typeof root.toast === 'function') root.toast('Fiche d’État Vendeur PNG prête !');
          sheet.close();
        } catch (e) {
          shareBtn.disabled = false;
          shareBtn.innerHTML = (root.TCGUi ? root.TCGUi.icon('external') : '') + ' Partager / Enregistrer PNG';
          if (typeof root.toast === 'function') root.toast('Erreur export PNG : ' + ((e && e.message) || e));
        }
      };
    }
    return currentDataUrl;
  }

  async function exportPng(customReport, opts) {
    const rep = customReport || (root.TCGGrading && typeof root.TCGGrading.getCurrentReport === 'function' ? root.TCGGrading.getCurrentReport() : null);
    if (!rep) return null;
    const url = await buildDataUrl(rep, opts);
    const safeSlug = String(rep.card?.name || 'carte').replace(/[^a-z0-9]+/gi, '_').slice(0, 36);
    const fname = `TCGQuant_FicheVendeur_${safeSlug}_${rep.analysisId || 'export'}.png`;
    if (root.TCGUi && typeof root.TCGUi.shareOrDownloadPng === 'function') {
      await root.TCGUi.shareOrDownloadPng(url, fname, 'Fiche d’État TCG Quant', 'Fiche d’état optique indicative');
    } else {
      const a = document.createElement('a');
      a.href = url; a.download = fname; a.click();
    }
    return url;
  }

  function injectSellerCardButton() {
    const slab = document.getElementById('gradingSlabResult');
    if (!slab || slab.hidden) return;
    const pdfTop = document.getElementById('gradingDownloadPdfBtn');
    if (pdfTop && pdfTop.parentElement && !document.getElementById('gradingSellerPngBtn')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'gradingSellerPngBtn';
      btn.style.cssText = 'min-height:44px;padding:8px 12px;font-size:12.5px;font-weight:800;border:1.5px solid var(--gold,#D8A24A)';
      btn.innerHTML = (root.TCGUi ? root.TCGUi.icon('image') : '') + ' Fiche Vendeur PNG';
      btn.onclick = () => openPreviewSheet();
      pdfTop.parentElement.appendChild(btn);
    }
    const pdfBot = document.getElementById('gradingDownloadPdfBtnBottom');
    if (pdfBot && pdfBot.parentElement && !document.getElementById('gradingSellerPngBtnBottom')) {
      const btn2 = document.createElement('button');
      btn2.type = 'button';
      btn2.id = 'gradingSellerPngBtnBottom';
      btn2.style.cssText = 'min-height:44px;font-weight:800;border:1.5px solid var(--gold,#D8A24A)';
      btn2.innerHTML = (root.TCGUi ? root.TCGUi.icon('image') : '') + ' Fiche Vendeur PNG';
      btn2.onclick = () => openPreviewSheet();
      pdfBot.parentElement.appendChild(btn2);
    }
  }

  function installObserver() {
    injectSellerCardButton();
    const slab = document.getElementById('gradingSlabResult');
    if (slab && typeof MutationObserver === 'function') {
      const obs = new MutationObserver(() => injectSellerCardButton());
      obs.observe(slab, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', installObserver, { once: true });
  } else {
    installObserver();
  }

  root.TCGSellerCard = {
    version: 'seller-card-1.0',
    buildDataUrl,
    preview: openPreviewSheet,
    exportPng,
    injectButton: injectSellerCardButton
  };
})(typeof window !== 'undefined' ? window : globalThis);
