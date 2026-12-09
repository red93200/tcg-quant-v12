/*
 TCG Quant V12 — tcg_pdf.js : mini-écrivain PDF 1.4 100 % client, sans aucune librairie externe.
 Version : pdf-1.0

 Capacités : objets/xref/flux avec offsets exacts, polices standard Helvetica / Helvetica-Bold /
 Helvetica-Oblique en WinAnsiEncoding (texte UTF-8 → WinAnsi, caractères hors table remplacés par un
 équivalent sûr), images JPEG embarquées (DCTDecode, largeur/hauteur lues dans les marqueurs SOF),
 rectangles / lignes / barres (jauges), pagination A4 automatique.
 Aucun nom de société de gradation dans le document. Aucune image officielle embarquée.

 API publique (window.TCGPdf) :
   TCGPdf.buildAnalysisPdf(report) -> Blob            (synchrone ; images non-JPEG remplacées par un cadre vide)
   TCGPdf.buildAnalysisPdfBytes(report) -> Uint8Array (mêmes octets que le Blob, utile aux tests)
   TCGPdf.download(report, filename?) -> Promise<Blob> (normalise les images en JPEG puis déclenche le téléchargement)
   TCGPdf.normalizeReport(report) -> Promise<report>   (convertit toute image dataURL/URL en JPEG via canvas)
   TCGPdf.makeAnalysisId(date?, seed?) -> 'TQ-AAAAMMJJ-HHMM-XXXX'
   TCGPdf.toWinAnsi(str) -> number[]  ·  TCGPdf.textWidth(str, font, size)  ·  TCGPdf.parseJpeg(bytes)
   TCGPdf.Doc (classe bas niveau : newPage(), addImage(), output())

 Structure de `report` (tous les champs sont optionnels sauf mention ; textes en UTF-8 libre) :
 {
   analysisId : 'TQ-20261111-1030-AB12',      // sinon généré (makeAnalysisId)
   date       : '2026-11-11T10:30:00Z' | Date, // défaut : maintenant
   card : { name, set, number, language, finish, rarity, game },
   sides : {                                   // 'front' et/ou 'back'
     front : {
       image  : 'data:image/jpeg;base64,…',    // carte redressée, ratio ≈ 63:88 (canvas.toDataURL('image/jpeg', .85))
       lr     : 52,                            // % de bordure à GAUCHE (le reste = droite) ; null si non mesuré
       tb     : 49,                            // % de bordure en HAUT (le reste = bas)    ; null si non mesuré
       guides : { left, right, top, bottom },  // fractions (0..0.5) mesurées du cadre imprimé par rapport au bord
                                               //   de la carte (largeur pour left/right, hauteur pour top/bottom) ;
                                               //   sinon dérivées de lr/tb pour tracer les repères
       corners: { TL, TR, BL, BR },            // vignettes JPEG dataURL des 4 coins (optionnel)
       notes  : ['texte', …]                   // remarques de prise de vue (optionnel)
     },
     back : { … même forme … }
   },
   subgrades : {                               // notes 1–10 par 0,5 (null = non évalué)
     centering : { score, note },
     corners   : { score, note },
     edges     : { score, note },
     surface   : { score, note }
   },
   grade : {
     low: 8, high: 9, central: 8.5,            // fourchette (largeur ≥ 1 pt) + valeur centrale
     cap_reason : 'Plafonnée par le centrage…' | null,
     quality : { level: 'bonne'|'moyenne'|'insuffisante', score: 0..1, issues: ['…'] },
     advice  : 'Refaites la photo sous lumière diffuse…' | ''
   },
   market : { price_eur: 12.5, date: '2026-11-10', source: 'Cardmarket', note: '' } | null,
   limits : ['limite supplémentaire', …]
 }
*/
(function initTCGPdfModule(root) {
  'use strict';
  const VERSION = 'pdf-1.0';
  const A4_W = 595.28, A4_H = 841.89;

  // ───────────────────────── Encodage WinAnsi ─────────────────────────
  const WIN_SPECIAL = {
    0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
    0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E,
    0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
    0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F
  };
  // Équivalents sûrs pour les caractères hors table.
  const SAFE_FALLBACK = {
    0x202F: ' ', 0x2009: ' ', 0x200A: ' ', 0x2002: ' ', 0x2003: ' ', 0x200B: '', 0x200C: '', 0x200D: '', 0xFEFF: '',
    0x2212: '-', 0x2010: '-', 0x2011: '-', 0x2012: '-', 0x2015: '-', 0x2248: '~', 0x2264: '<=', 0x2265: '>=',
    0x2192: '->', 0x2190: '<-', 0x2191: '^', 0x2193: 'v', 0x2713: 'v', 0x2714: 'v', 0x2715: 'x', 0x2716: 'x',
    0x2605: '*', 0x2606: '*', 0x25CF: '•', 0x25CB: 'o', 0x2219: '·', 0x22C5: '·', 0x2032: "'", 0x2033: '"',
    0x00AD: '-', 0x0027: "'", 0x2217: '*', 0x2260: '!=', 0x00D7: '×', 0x2236: ':'
  };

  function cpToWin(cp) {
    if (cp === 9 || cp === 10 || cp === 13) return 32;
    if (cp >= 32 && cp <= 126) return cp;
    if (cp >= 160 && cp <= 255) return cp;
    if (WIN_SPECIAL[cp] !== undefined) return WIN_SPECIAL[cp];
    return -1;
  }

  function isCjkCodePoint(cp) {
    return (cp >= 0x3000 && cp <= 0x9FFF) ||
      (cp >= 0xAC00 && cp <= 0xD7AF) ||
      (cp >= 0xF900 && cp <= 0xFAFF) ||
      (cp >= 0xFF00 && cp <= 0xFFEF);
  }

  /** UTF-8/UTF-16 JS string → tableau d'octets WinAnsi (hors table : équivalent sûr, sinon « ? »). */
  function toWinAnsi(str) {
    const out = [];
    const s = String(str == null ? '' : str);
    let sawCjk = false;
    for (const ch of s) {
      const cp = ch.codePointAt(0);
      let b = cpToWin(cp);
      if (b >= 0) { out.push(b); continue; }
      if (SAFE_FALLBACK[cp] !== undefined) {
        for (const c2 of SAFE_FALLBACK[cp]) { const b2 = cpToWin(c2.codePointAt(0)); if (b2 >= 0) out.push(b2); }
        continue;
      }
      // décomposition (lettres accentuées hors Latin-1 : ā → a, ł → l via NFD quand possible)
      let base = '';
      try { base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { base = ''; }
      let done = false;
      if (base && base !== ch) {
        const tmp = [];
        let ok = true;
        for (const c2 of base) { const b2 = cpToWin(c2.codePointAt(0)); if (b2 >= 0) tmp.push(b2); else { ok = false; break; } }
        if (ok && tmp.length) { out.push.apply(out, tmp); done = true; }
      }
      if (done) continue;
      if (cp >= 0x1F000 || (cp >= 0x2600 && cp <= 0x27BF) || (cp >= 0xFE00 && cp <= 0xFE0F)) continue; // emojis / pictos : ignorés
      if (isCjkCodePoint(cp)) { sawCjk = true; continue; } // caractères JP/KR/ZH : évite « ???? »
      out.push(63); // '?'
    }
    if (sawCjk) {
      const trimmed = String.fromCharCode.apply(null, out).trim();
      const tag = trimmed ? (trimmed + ' [Asie]') : '[Carte JP/Asie]';
      return toWinAnsi(tag);
    }
    return out;
  }

  // ───────────────────────── Métriques Helvetica (AFM) ─────────────────────────
  // Largeurs pour les codes 32..126 (en 1/1000 em).
  const HELV_W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
    667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
    278, 278, 278, 469, 556, 333,
    556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
    334, 260, 334, 584];
  const BOLD_W = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975,
    722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
    333, 278, 333, 584, 556, 333,
    556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500,
    389, 280, 389, 584];
  const SPECIAL_REG = {0x80: 556, 0x82: 222, 0x83: 556, 0x84: 333, 0x85: 1000, 0x86: 556, 0x87: 556, 0x88: 333, 0x89: 1000, 0x8A: 667, 0x8B: 333, 0x8C: 1000,
    0x8E: 611, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x96: 556, 0x97: 1000, 0x98: 333, 0x99: 1000, 0x9A: 500, 0x9B: 333, 0x9C: 944, 0x9E: 500, 0x9F: 667,
    160: 278, 161: 333, 162: 556, 163: 556, 164: 556, 165: 556, 166: 260, 167: 556, 168: 333, 169: 737, 170: 370, 171: 556, 172: 584, 173: 333, 174: 737, 175: 333,
    176: 400, 177: 584, 178: 333, 179: 333, 180: 333, 181: 556, 182: 537, 183: 278, 184: 333, 185: 333, 186: 365, 187: 556, 188: 834, 189: 834, 190: 834, 191: 611,
    198: 1000, 208: 722, 215: 584, 216: 778, 222: 667, 223: 611, 230: 889, 240: 556, 247: 584, 248: 611, 254: 556};
  const SPECIAL_BOLD = {0x82: 278, 0x91: 278, 0x92: 278, 0x93: 500, 0x94: 500, 0x84: 500, 0x85: 1000, 0x9C: 944, 0x9A: 556, 0x9E: 500, 0x86: 556, 0x87: 556,
    0x8A: 667, 0x8E: 611, 0x9F: 667, 161: 333, 191: 611, 240: 611, 254: 611, 223: 611, 183: 278, 172: 584, 166: 280, 170: 370, 186: 365, 178: 333, 179: 333, 185: 333};
  const BASE_192 = 'AAAAAAÆCEEEEIIIIÐNOOOOO×ØUUUUYÞß';
  const BASE_224 = 'aaaaaaæceeeeiiiiðnooooo÷øuuuuyþy';

  function byteWidth(b, bold) {
    const tab = bold ? BOLD_W : HELV_W;
    if (b >= 32 && b <= 126) return tab[b - 32];
    const spec = bold ? Object.assign({}, SPECIAL_REG, SPECIAL_BOLD) : SPECIAL_REG;
    if (b >= 192 && b <= 223) {
      const base = BASE_192[b - 192], bc = base.charCodeAt(0);
      if (bc < 127) return tab[bc - 32];
      return spec[bc & 0xFF] != null ? spec[bc & 0xFF] : 600;
    }
    if (b >= 224 && b <= 255) {
      const base = BASE_224[b - 224], bc = base.charCodeAt(0);
      if (bc < 127) return tab[bc - 32];
      return spec[bc & 0xFF] != null ? spec[bc & 0xFF] : 556;
    }
    return spec[b] != null ? spec[b] : 556;
  }

  const FONTS = {
    F1: {base: 'Helvetica', bold: false},
    F2: {base: 'Helvetica-Bold', bold: true},
    F3: {base: 'Helvetica-Oblique', bold: false}
  };
  const FONT_ALIAS = {regular: 'F1', bold: 'F2', italic: 'F3', F1: 'F1', F2: 'F2', F3: 'F3'};

  function textWidth(str, font, size) {
    const f = FONTS[FONT_ALIAS[font || 'regular']] || FONTS.F1;
    const bytes = toWinAnsi(str);
    let w = 0;
    for (let i = 0; i < bytes.length; i++) w += byteWidth(bytes[i], f.bold);
    return w * (size || 10) / 1000;
  }

  function wrapText(str, font, size, maxW) {
    const out = [];
    String(str == null ? '' : str).split(/\r?\n/).forEach(par => {
      const words = par.split(/\s+/).filter(Boolean);
      if (!words.length) { out.push(''); return; }
      let line = '';
      words.forEach(w => {
        // mot plus long que la ligne : découpage dur
        while (textWidth(w, font, size) > maxW && w.length > 1) {
          let k = w.length - 1;
          while (k > 1 && textWidth(w.slice(0, k), font, size) > maxW) k--;
          if (line) { out.push(line); line = ''; }
          out.push(w.slice(0, k));
          w = w.slice(k);
        }
        const test = line ? line + ' ' + w : w;
        if (line && textWidth(test, font, size) > maxW) { out.push(line); line = w; } else line = test;
      });
      if (line) out.push(line);
    });
    return out;
  }

  // ───────────────────────── Primitives PDF ─────────────────────────
  const num = v => {
    const r = Math.round(v * 100) / 100;
    return (Object.is(r, -0) ? 0 : r).toString();
  };
  const hexToRgb = hex => {
    const h = String(hex || '#000000').replace('#', '');
    const f = h.length === 3 ? h.split('').map(c => c + c).join('') : h.padEnd(6, '0');
    return [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16) / 255);
  };
  const rgbOps = (hex, stroke) => hexToRgb(hex).map(v => num(Math.round(v * 1000) / 1000)).join(' ') + (stroke ? ' RG' : ' rg');

  function pdfLiteral(bytes) {
    let s = '(';
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b === 40 || b === 41 || b === 92) s += '\\' + String.fromCharCode(b);
      else if (b >= 32 && b <= 126) s += String.fromCharCode(b);
      else s += '\\' + ('00' + b.toString(8)).slice(-3);
    }
    return s + ')';
  }
  const pdfText = str => pdfLiteral(toWinAnsi(str));

  function b64ToBytes(b64) {
    const bin = (typeof atob === 'function') ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function dataUrlToBytes(url) {
    const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(url || ''));
    if (!m) return null;
    return {mime: (m[1] || '').toLowerCase(), bytes: m[2] ? b64ToBytes(m[3]) : new TextEncoder().encode(decodeURIComponent(m[3]))};
  }

  /** Analyse d'un JPEG : dimensions via marqueurs SOF. Lève une Error si le flux n'est pas un JPEG exploitable. */
  function parseJpeg(bytes) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) throw new Error('JPEG invalide (SOI absent)');
    let i = 2;
    let adobe = false;
    while (i + 3 < bytes.length) {
      if (bytes[i] !== 0xFF) { i++; continue; }
      let marker = bytes[i + 1];
      while (marker === 0xFF && i + 2 < bytes.length) { i++; marker = bytes[i + 1]; }
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD8)) { i += 2; continue; }
      if (marker === 0xD9) break;
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      if (marker === 0xEE && len >= 12 && bytes[i + 4] === 0x41 && bytes[i + 5] === 0x64) adobe = true;
      const isSof = marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC;
      if (isSof) {
        const bits = bytes[i + 4];
        const height = (bytes[i + 5] << 8) | bytes[i + 6];
        const width = (bytes[i + 7] << 8) | bytes[i + 8];
        const comps = bytes[i + 9];
        if (!width || !height) throw new Error('JPEG invalide (dimensions nulles)');
        return {width, height, components: comps, bits, adobe, progressive: marker === 0xC2};
      }
      i += 2 + len;
    }
    throw new Error('JPEG invalide (marqueur SOF introuvable)');
  }

  // ───────────────────────── Document / pages ─────────────────────────
  class Page {
    constructor(doc) { this.doc = doc; this.ops = []; this.w = A4_W; this.h = A4_H; this.images = []; }
    // Coordonnées « haut-gauche » : y descend depuis le haut de la page.
    rect(x, y, w, h, o) {
      o = o || {};
      const Y = this.h - y - h;
      const parts = ['q'];
      if (o.fill) parts.push(rgbOps(o.fill, false));
      if (o.stroke) { parts.push(rgbOps(o.stroke, true)); parts.push(num(o.lw == null ? 0.8 : o.lw) + ' w'); }
      if (o.dash) parts.push('[' + o.dash.map(num).join(' ') + '] 0 d');
      parts.push(`${num(x)} ${num(Y)} ${num(w)} ${num(h)} re`);
      parts.push(o.fill && o.stroke ? 'B' : (o.fill ? 'f' : 'S'));
      parts.push('Q');
      this.ops.push(parts.join('\n'));
    }
    line(x1, y1, x2, y2, o) {
      o = o || {};
      const parts = ['q', rgbOps(o.color || '#000000', true), num(o.lw == null ? 0.8 : o.lw) + ' w'];
      if (o.dash) parts.push('[' + o.dash.map(num).join(' ') + '] 0 d');
      parts.push(`${num(x1)} ${num(this.h - y1)} m ${num(x2)} ${num(this.h - y2)} l S`, 'Q');
      this.ops.push(parts.join('\n'));
    }
    polygon(points, o) {
      o = o || {};
      if (!points.length) return;
      const parts = ['q'];
      if (o.fill) parts.push(rgbOps(o.fill, false));
      if (o.stroke) { parts.push(rgbOps(o.stroke, true)); parts.push(num(o.lw == null ? 0.8 : o.lw) + ' w'); }
      parts.push(points.map((p, i) => `${num(p[0])} ${num(this.h - p[1])} ${i ? 'l' : 'm'}`).join(' ') + ' h');
      parts.push(o.fill && o.stroke ? 'B' : (o.fill ? 'f' : 'S'), 'Q');
      this.ops.push(parts.join('\n'));
    }
    circle(cx, cy, r, o) {
      const pts = [];
      const steps = 32;
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
      this.polygon(pts, o);
    }
    radarChart(cx, cy, radius, axes) {
      const ptsAt = (vals) => axes.map((a, i) => {
        const v = Math.max(0, Math.min(10, Number(vals[i] == null ? 0 : vals[i])));
        const r = (v / 10) * radius;
        return [cx + Math.cos(a.angle) * r, cy + Math.sin(a.angle) * r];
      });
      [2, 4, 6, 8, 10].forEach(lvl => {
        const ring = ptsAt(axes.map(() => lvl));
        this.polygon(ring, {
          fill: lvl === 10 ? '#FBF7EE' : null,
          stroke: lvl === 10 ? '#B8AE98' : '#E2DAC8',
          lw: lvl === 10 ? 0.9 : 0.5
        });
      });
      axes.forEach(a => {
        this.line(cx, cy, cx + Math.cos(a.angle) * radius, cy + Math.sin(a.angle) * radius, {color: '#D5CBB7', lw: 0.6});
      });
      const dataPts = ptsAt(axes.map(a => a.score == null ? 0 : a.score));
      this.polygon(dataPts, {fill: '#D8E6FB', stroke: '#2563EB', lw: 1.5});
      dataPts.forEach(pt => {
        this.circle(pt[0], pt[1], 2.8, {fill: '#2563EB', stroke: '#FFFFFF', lw: 0.9});
      });
      axes.forEach(a => {
        const lx = cx + Math.cos(a.angle) * (radius + 8);
        const ly = cy + Math.sin(a.angle) * (radius + 8);
        const align = Math.abs(Math.cos(a.angle)) < 0.25 ? 'center' : (Math.cos(a.angle) > 0 ? 'left' : 'right');
        const yOff = Math.sin(a.angle) < -0.5 ? -4 : (Math.sin(a.angle) > 0.5 ? 5 : 0);
        this.text(a.label, lx, ly + yOff, {font: 'bold', size: 7.2, color: '#1E2238', align});
        this.text(a.score != null ? (String(a.score).replace('.', ',') + '/10') : '--', lx, ly + yOff + 8, {font: 'bold', size: 7.2, color: '#2563EB', align});
      });
    }
    anatomyDiagram(x, y, w, h, frontSide, backSide, subgrades) {
      const pick = (a, b, fb) => {
        if (a != null && b != null) return Math.round((Math.min(a, b) * 0.6 + ((a + b) / 2) * 0.4) * 2) / 2;
        return a != null ? a : (b != null ? b : (fb != null ? fb : 8.5));
      };
      const fc = (frontSide && frontSide.corners_map) || {};
      const bc = (backSide && backSide.corners_map) || {};
      const fe = (frontSide && frontSide.edges_map) || {};
      const be = (backSide && backSide.edges_map) || {};
      const cFb = subgrades && subgrades.corners ? subgrades.corners.score : 8.5;
      const eFb = subgrades && subgrades.edges ? subgrades.edges.score : 8.5;
      const centVal = subgrades && subgrades.centering ? subgrades.centering.score : 8.5;
      const col = v => v >= 8.5 ? '#2E7D5B' : (v >= 7.0 ? '#2563EB' : (v >= 5.5 ? '#B9791E' : '#B23A2B'));
      const cw = Math.min(92, w * 0.48), ch = Math.min(128, cw * 88 / 63);
      const cx0 = x + (w - cw) / 2, cy0 = y + (h - ch) / 2;
      this.rect(cx0, cy0, cw, ch, {fill: '#FBF7EE', stroke: '#B8AE98', lw: 1.2});
      this.rect(cx0 + 10, cy0 + 11, cw - 20, ch - 22, {stroke: '#8D93A5', lw: 0.7, dash: [3, 2]});
      this.text('CENTRAGE', cx0 + cw / 2, cy0 + ch / 2 - 4, {font: 'bold', size: 7.5, color: '#5C6070', align: 'center'});
      this.text(fmtGrade(centVal) + ' / 10', cx0 + cw / 2, cy0 + ch / 2 + 8, {font: 'bold', size: 10, color: '#1E2238', align: 'center'});
      const edges = [
        {lbl: 'H', x: cx0 + 22, y: cy0 - 2.5, w: cw - 44, h: 5, tx: cx0 + cw / 2, ty: cy0 - 8, align: 'center', val: pick(fe.T, be.T, eFb)},
        {lbl: 'B', x: cx0 + 22, y: cy0 + ch - 2.5, w: cw - 44, h: 5, tx: cx0 + cw / 2, ty: cy0 + ch + 13, align: 'center', val: pick(fe.B, be.B, eFb)},
        {lbl: 'G', x: cx0 - 2.5, y: cy0 + 32, w: 5, h: ch - 64, tx: cx0 - 9, ty: cy0 + ch / 2 + 2, align: 'right', val: pick(fe.L, be.L, eFb)},
        {lbl: 'D', x: cx0 + cw - 2.5, y: cy0 + 32, w: 5, h: ch - 64, tx: cx0 + cw + 9, ty: cy0 + ch / 2 + 2, align: 'left', val: pick(fe.R, be.R, eFb)}
      ];
      edges.forEach(e => {
        this.rect(e.x, e.y, e.w, e.h, {fill: col(e.val)});
        this.text(e.lbl + ' ' + fmtGrade(e.val), e.tx, e.ty, {font: 'bold', size: 7.5, color: col(e.val), align: e.align});
      });
      const corners = [
        {lbl: 'HG', px: cx0, py: cy0, tx: cx0 - 11, ty: cy0 + 3, align: 'right', val: pick(fc.TL, bc.TL, cFb)},
        {lbl: 'HD', px: cx0 + cw, py: cy0, tx: cx0 + cw + 11, ty: cy0 + 3, align: 'left', val: pick(fc.TR, bc.TR, cFb)},
        {lbl: 'BG', px: cx0, py: cy0 + ch, tx: cx0 - 11, ty: cy0 + ch + 3, align: 'right', val: pick(fc.BL, bc.BL, cFb)},
        {lbl: 'BD', px: cx0 + cw, py: cy0 + ch, tx: cx0 + cw + 11, ty: cy0 + ch + 3, align: 'left', val: pick(fc.BR, bc.BR, cFb)}
      ];
      corners.forEach(c => {
        this.circle(c.px, c.py, 7.2, {fill: col(c.val), stroke: '#FFFFFF', lw: 1});
        this.text(c.lbl, c.px, c.py + 2.4, {font: 'bold', size: 6.2, color: '#FFFFFF', align: 'center'});
        this.text(fmtGrade(c.val), c.tx, c.ty, {font: 'bold', size: 8, color: col(c.val), align: c.align});
      });
    }
    /** Texte sur une ligne, y = ligne de base. align: left|center|right. */
    text(str, x, y, o) {
      o = o || {};
      const font = FONT_ALIAS[o.font || 'regular'] || 'F1', size = o.size || 10;
      let X = x;
      const w = textWidth(str, font, size);
      if (o.align === 'center') X = x - w / 2; else if (o.align === 'right') X = x - w;
      this.ops.push(`BT\n/${font} ${num(size)} Tf\n${rgbOps(o.color || '#1E2238', false)}\n${num(X)} ${num(this.h - y)} Td\n${pdfText(str)} Tj\nET`);
      return w;
    }
    /** Paragraphe avec retour à la ligne ; renvoie la hauteur utilisée. */
    paragraph(str, x, y, maxW, o) {
      o = o || {};
      const size = o.size || 10, lead = o.leading || size * 1.35;
      const lines = wrapText(str, o.font || 'regular', size, maxW);
      lines.forEach((ln, i) => { if (ln) this.text(ln, x, y + size + i * lead - size * 0.15, o); });
      return lines.length * lead;
    }
    image(img, x, y, w, h) {
      if (this.images.indexOf(img) < 0) this.images.push(img);
      this.ops.push(`q\n${num(w)} 0 0 ${num(h)} ${num(x)} ${num(this.h - y - h)} cm\n/${img.name} Do\nQ`);
    }
    content() { return this.ops.join('\n'); }
  }

  const enc = new TextEncoder();
  class Doc {
    constructor(meta) {
      this.pages = []; this.imgs = []; this.meta = meta || {};
    }
    newPage() { const p = new Page(this); this.pages.push(p); return p; }
    addImage(dataUrlOrBytes) {
      let bytes = dataUrlOrBytes;
      if (typeof dataUrlOrBytes === 'string') {
        const d = dataUrlToBytes(dataUrlOrBytes);
        if (!d || !/jpe?g/.test(d.mime)) throw new Error('Image non JPEG (utilisez normalizeReport)');
        bytes = d.bytes;
      }
      const info = parseJpeg(bytes);
      const img = {name: 'Im' + (this.imgs.length + 1), bytes, width: info.width, height: info.height, components: info.components, adobe: info.adobe};
      this.imgs.push(img);
      return img;
    }
    /** Sérialise le document (PDF 1.4) → Uint8Array. Offsets xref exacts. */
    output() {
      const chunks = [];
      let offset = 0;
      const push = data => {
        const u8 = typeof data === 'string' ? latin1(data) : data;
        chunks.push(u8); offset += u8.length;
      };
      const offsets = [];
      const imgCount = this.imgs.length, pageCount = this.pages.length;
      // Numérotation : 1 catalogue, 2 pages, 3 info, 4-6 polices, 7 ressources, images, puis (page, contenu) par page.
      const firstImg = 8, firstPage = firstImg + imgCount;
      const pageId = i => firstPage + i * 2, contentId = i => firstPage + i * 2 + 1;
      const total = firstPage + pageCount * 2;
      const beginObj = id => { offsets[id] = offset; push(`${id} 0 obj\n`); };
      const endObj = () => push('\nendobj\n');

      push('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');
      beginObj(1); push(`<< /Type /Catalog /Pages 2 0 R >>`); endObj();
      beginObj(2);
      push(`<< /Type /Pages /Count ${pageCount} /Kids [${this.pages.map((_, i) => pageId(i) + ' 0 R').join(' ')}] >>`); endObj();
      const m = this.meta;
      const d = m.date instanceof Date ? m.date : new Date();
      const p2 = n => ('0' + n).slice(-2);
      const pdfDate = `D:${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}Z`;
      beginObj(3);
      push(`<< /Title ${pdfText(m.title || 'Rapport d\'analyse')} /Author ${pdfText(m.author || 'TCG Quant')} /Subject ${pdfText(m.subject || '')} /Producer ${pdfText('TCG Quant tcg_pdf.js ' + VERSION)} /Creator ${pdfText('TCG Quant')} /CreationDate (${pdfDate}) >>`);
      endObj();
      ['F1', 'F2', 'F3'].forEach((k, i) => {
        beginObj(4 + i);
        push(`<< /Type /Font /Subtype /Type1 /BaseFont /${FONTS[k].base} /Encoding /WinAnsiEncoding >>`);
        endObj();
      });
      beginObj(7);
      push(`<< /ProcSet [/PDF /Text /ImageB /ImageC] /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >>` +
        (imgCount ? ` /XObject << ${this.imgs.map((im, i) => `/${im.name} ${firstImg + i} 0 R`).join(' ')} >>` : '') + ' >>');
      endObj();
      this.imgs.forEach((im, i) => {
        beginObj(firstImg + i);
        const cs = im.components === 1 ? '/DeviceGray' : (im.components === 4 ? '/DeviceCMYK' : '/DeviceRGB');
        const decode = (im.components === 4 && im.adobe) ? ' /Decode [1 0 1 0 1 0 1 0]' : '';
        push(`<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode${decode} /Length ${im.bytes.length} >>\nstream\n`);
        push(im.bytes);
        push('\nendstream');
        endObj();
      });
      this.pages.forEach((pg, i) => {
        beginObj(pageId(i));
        push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(pg.w)} ${num(pg.h)}] /Resources 7 0 R /Contents ${contentId(i)} 0 R >>`);
        endObj();
        const body = latin1(pg.content());
        beginObj(contentId(i));
        push(`<< /Length ${body.length} >>\nstream\n`);
        push(body);
        push('\nendstream');
        endObj();
      });
      const xrefPos = offset;
      push(`xref\n0 ${total}\n`);
      push('0000000000 65535 f \n');
      for (let id = 1; id < total; id++) push(('0000000000' + offsets[id]).slice(-10) + ' 00000 n \n');
      const idHex = hexId(this.meta.id || String(total) + String(xrefPos));
      push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R /ID [<${idHex}> <${idHex}>] >>\nstartxref\n${xrefPos}\n%%EOF\n`);
      const out = new Uint8Array(offset);
      let pos = 0;
      chunks.forEach(c => { out.set(c, pos); pos += c.length; });
      return out;
    }
  }
  function latin1(s) {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xFF;
    return out;
  }
  function fnv(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  }
  function hexId(seed) {
    let s = '';
    for (let i = 0; i < 4; i++) s += ('00000000' + fnv(seed + ':' + i).toString(16)).slice(-8);
    return s;
  }

  // ───────────────────────── Rapport d'analyse ─────────────────────────
  const C = {ink: '#1E2238', gold: '#B9791E', seal: '#B23A2B', green: '#3E6B57', line: '#D9CFBA', paper: '#FBF7EE', muted: '#5C6070', white: '#FFFFFF', bg: '#F3ECDD'};
  const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const fmtNum = (v, d) => (v == null || isNaN(v)) ? '—' : Number(v).toFixed(d == null ? 1 : d).replace('.', ',').replace(/,0$/, d === 0 ? '' : ',0');
  const fmtGrade = v => (v == null || isNaN(v)) ? '—' : (Math.round(v * 2) / 2).toString().replace('.', ',');
  const fmtEur = v => (v == null || isNaN(v)) ? '—' : Number(v).toFixed(2).replace('.', ',') + ' EUR';
  function fmtDate(d) { return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; }
  function fmtDateTime(d) { return fmtDate(d) + ' à ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }

  function makeAnalysisId(date, seed) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    const p2 = n => ('0' + n).slice(-2);
    const h = fnv(String(seed || '') + d.toISOString()).toString(16).toUpperCase().slice(-4).padStart(4, '0');
    return `TQ-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}-${h}`;
  }

  const LABEL = 'Note théorique indicative (1–10) — aide à la décision non certifiante';
  const SUBLABEL = 'sans garantie de valeur ni d’expertise physique';
  const METHOD = [
    'Les photos sont redressées par perspective à partir des 4 coins de la carte, puis normalisées au format 63 × 88 mm.',
    'Centrage : positions du cadre imprimé mesurées sur chaque côté (gauche/droite et haut/bas), exprimées en pourcentage de la bordure totale.',
    'Coins : blancheur et usure observées sur les 4 sommets. Bords : liseré observé le long des 4 côtés. Surface : variance haute fréquence hors zone d\'illustration (rayures, taches).',
    'Les reflets saturés ne baissent jamais la note : ils élargissent la fourchette (confiance réduite). La note centrale est plafonnée par le pire sous-score ; la fourchette dépend de la netteté, des reflets, de la résolution et du cadrage.',
    'Échelle générique de 1 à 10 par pas de 0,5.'
  ];
  const LIMITS = [
    'Estimation optique réalisée à partir de photographies : elle ne détecte pas les plis légers, les empreintes, les défauts de relief ni les retouches.',
    'Un éclairage, un fond ou un angle différents peuvent faire varier le résultat ; la fourchette traduit cette incertitude.',
    'Aucune valeur de revente n\'est garantie et cette note ne préjuge d\'aucun résultat d\'expertise.'
  ];
  const DISCLAIMER = 'Outil théorique d\'aide à la décision — pas un conseil en investissement. ' + LABEL + ', ' + SUBLABEL + '. Sans garantie.';

  function scoreColor(v) { return v == null ? C.line : (v >= 8 ? C.green : (v >= 6 ? C.gold : C.seal)); }

  function derivedGuides(side) {
    if (side && side.guides && ['left', 'right', 'top', 'bottom'].every(k => typeof side.guides[k] === 'number')) return side.guides;
    if (!side || side.lr == null || side.tb == null) return null;
    const bx = 0.10, by = 0.075; // bordure totale nominale (fractions) pour tracer le repère si non mesurée
    return {left: bx * side.lr / 100, right: bx * (100 - side.lr) / 100, top: by * side.tb / 100, bottom: by * (100 - side.tb) / 100};
  }

  class Layout {
    constructor(doc, ctx) {
      this.doc = doc; this.ctx = ctx; this.M = 42; this.W = A4_W - 84; this.top = 56; this.bottom = A4_H - 52;
      this.page = null; this.y = 0; this.newPage(true);
    }
    newPage(first) {
      this.page = this.doc.newPage();
      const p = this.page;
      if (first) {
        p.rect(0, 0, A4_W, 74, {fill: C.ink});
        p.rect(0, 74, A4_W, 3, {fill: C.gold});
        p.text('Rapport d\'analyse d\'état', this.M, 36, {font: 'bold', size: 21, color: C.white});
        p.text(LABEL, this.M, 56, {size: 11, color: '#E9D9B0'});
        p.text('Analyse n° ' + this.ctx.id, A4_W - this.M, 36, {font: 'bold', size: 10, color: C.white, align: 'right'});
        p.text(fmtDate(this.ctx.date), A4_W - this.M, 52, {size: 10, color: '#E9D9B0', align: 'right'});
        this.y = 96;
      } else {
        p.rect(0, 0, A4_W, 26, {fill: C.ink});
        p.text('Rapport d\'analyse d\'état — ' + (this.ctx.cardName || ''), this.M, 17, {size: 9, color: C.white});
        p.text('n° ' + this.ctx.id, A4_W - this.M, 17, {size: 9, color: '#E9D9B0', align: 'right'});
        this.y = 48;
      }
    }
    ensure(h) { if (this.y + h > this.bottom) this.newPage(false); }
    heading(str) {
      this.ensure(34);
      this.page.text(str.toUpperCase(), this.M, this.y + 10, {font: 'bold', size: 9.5, color: C.gold});
      this.page.line(this.M, this.y + 16, this.M + this.W, this.y + 16, {color: C.line, lw: 0.8});
      this.y += 26;
    }
    para(str, o) {
      o = Object.assign({size: 9.5, leading: 13, color: C.ink}, o || {});
      const x = (o.x == null ? this.M : o.x), maxW = o.maxW || (this.M + this.W - x);
      const lines = wrapText(str, o.font || 'regular', o.size, maxW);
      lines.forEach(ln => {
        this.ensure(o.leading);
        if (ln) this.page.text(ln, x, this.y + o.size, Object.assign({}, o, {align: 'left'}));
        this.y += o.leading;
      });
      this.y += (o.after == null ? 3 : o.after);
    }
    bullets(items, o) {
      o = Object.assign({size: 9.5, leading: 13}, o || {});
      items.forEach(t => {
        const lines = wrapText(t, 'regular', o.size, this.W - 14);
        lines.forEach((ln, i) => {
          this.ensure(o.leading);
          if (i === 0) this.page.text('•', this.M + 2, this.y + o.size, {size: o.size, color: C.gold, font: 'bold'});
          this.page.text(ln, this.M + 14, this.y + o.size, {size: o.size, color: C.ink});
          this.y += o.leading;
        });
        this.y += 2;
      });
      this.y += 2;
    }
  }

  function drawGauge(p, x, y, w, h, value, label, note) {
    const ink = C.ink;
    p.text(label, x, y + 9, {font: 'bold', size: 10, color: ink});
    p.text(value == null ? 'non évalué' : fmtGrade(value) + ' / 10', x + w, y + 9, {font: 'bold', size: 10, color: value == null ? C.muted : scoreColor(value), align: 'right'});
    const by = y + 15;
    p.rect(x, by, w, h, {fill: C.paper, stroke: C.line, lw: 0.7});
    if (value != null) p.rect(x, by, Math.max(1, w * Math.min(10, Math.max(0, value)) / 10), h, {fill: scoreColor(value)});
    for (let i = 1; i < 10; i++) p.line(x + w * i / 10, by, x + w * i / 10, by + h * (i % 5 === 0 ? 0.7 : 0.4), {color: C.white, lw: 0.6});
    p.rect(x, by, w, h, {stroke: C.line, lw: 0.7});
    if (note) p.text(note, x, by + h + 10, {size: 8, color: C.muted, font: 'italic'});
  }

  function drawRangeScale(p, x, y, w, low, high, central) {
    const h = 14, X = v => x + (Math.min(10, Math.max(1, v)) - 1) / 9 * w;
    p.rect(x, y, w, h, {fill: C.paper, stroke: C.line, lw: 0.8});
    p.rect(X(low), y, Math.max(2, X(high) - X(low)), h, {fill: '#E9C98A', stroke: C.gold, lw: 0.8});
    for (let v = 1; v <= 10; v++) {
      p.line(X(v), y + h, X(v), y + h + 4, {color: C.muted, lw: 0.6});
      p.text(String(v), X(v), y + h + 13, {size: 7.5, color: C.muted, align: 'center'});
    }
    const cx = X(central);
    p.polygon([[cx, y - 1], [cx - 5, y - 8], [cx + 5, y - 8]], {fill: C.ink});
    p.line(cx, y - 1, cx, y + h, {color: C.ink, lw: 1.6});
  }

  function drawPhoto(L, side, label, img, x, y, w, h) {
    const p = L.page;
    p.text(label, x, y - 5, {font: 'bold', size: 9.5, color: C.ink});
    if (img) {
      p.rect(x - 2, y - 2, w + 4, h + 4, {fill: C.white, stroke: C.line, lw: 0.8});
      p.image(img, x, y, w, h);
      const g = derivedGuides(side);
      if (g) {
        // cadre mesuré (tirets) + axes de symétrie
        const ix = x + g.left * w, iy = y + g.top * h, iw = w * (1 - g.left - g.right), ih = h * (1 - g.top - g.bottom);
        p.rect(ix, iy, iw, ih, {stroke: '#E0705F', lw: 0.9, dash: [3, 2]});
        p.line(x + w / 2, y, x + w / 2, y + h, {color: '#3E9AD6', lw: 0.5, dash: [2, 3]});
        p.line(x, y + h / 2, x + w, y + h / 2, {color: '#3E9AD6', lw: 0.5, dash: [2, 3]});
        [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]].forEach(([cx, cy, dx, dy]) => {
          p.line(cx, cy, cx + dx * 9, cy, {color: '#E0705F', lw: 1.2});
          p.line(cx, cy, cx, cy + dy * 9, {color: '#E0705F', lw: 1.2});
        });
      }
    } else {
      p.rect(x, y, w, h, {fill: C.paper, stroke: C.line, lw: 0.8, dash: [4, 3]});
      p.text('Photo non fournie', x + w / 2, y + h / 2, {size: 9, color: C.muted, align: 'center', font: 'italic'});
    }
  }

  function centeringRow(L, name, side, y) {
    const p = L.page, M = L.M;
    const rowH = 54;
    p.text(name, M, y + 9, {font: 'bold', size: 10, color: C.ink});
    const bar = (lab1, lab2, pct, by) => {
      const w = 230, x = M + 120;
      p.text(lab1 + (pct == null ? '' : ' ' + pct + ' %'), x, by + 8, {size: 8.5, color: C.ink});
      p.text((pct == null ? '' : (100 - pct) + ' % ') + lab2, x + w, by + 8, {size: 8.5, color: C.ink, align: 'right'});
      p.rect(x, by + 12, w, 8, {fill: C.paper, stroke: C.line, lw: 0.6});
      if (pct != null) {
        const worst = Math.max(pct, 100 - pct);
        p.rect(x, by + 12, w * pct / 100, 8, {fill: worst <= 55 ? C.green : (worst <= 60 ? C.gold : C.seal)});
      }
      p.line(x + w / 2, by + 9, x + w / 2, by + 23, {color: C.ink, lw: 1});
    };
    if (!side || (side.lr == null && side.tb == null)) {
      p.text('Centrage non mesuré (4 coins à calibrer)', M + 120, y + 14, {size: 9, color: C.muted, font: 'italic'});
    } else {
      bar('Gauche', 'Droite', side.lr, y);
      bar('Haut', 'Bas', side.tb, y + 24);
      const worst = Math.max(side.lr == null ? 50 : Math.max(side.lr, 100 - side.lr), side.tb == null ? 50 : Math.max(side.tb, 100 - side.tb));
      const txt = worst <= 55 ? 'Symétrie excellente (≤ 55/45)' : (worst <= 60 ? 'Symétrie standard (≤ 60/40)' : 'Décentrage marqué (> 60/40)');
      p.text(txt, A4_W - M, y + 20, {size: 8.5, font: 'bold', align: 'right', color: worst <= 55 ? C.green : (worst <= 60 ? C.gold : C.seal)});
    }
    return rowH;
  }

  function tierForScore1To10(v) {
    if (v == null || isNaN(v)) return 'Non évalué';
    const n = Math.round(v * 2) / 2;
    if (n >= 9.5) return 'État Musée';
    if (n >= 8.5) return 'Quasi-Parfait';
    if (n >= 7.5) return 'Très Bel État';
    if (n >= 6.0) return 'État Correct';
    if (n >= 4.0) return 'État Marqué';
    return 'État Archivé';
  }

  function drawSegmentedScale10(p, x, y, w, low, high, central) {
    const gap = 2.5;
    const sw = (w - gap * 9) / 10;
    const bh = 22;
    const cStep = central != null ? Math.round(central) : -1;
    const stepColors = ['#B23A2B', '#C2412D', '#D95B26', '#D97706', '#CA8A04', '#65A30D', '#16A34A', '#0D9488', '#2563EB', '#059669'];
    for (let n = 1; n <= 10; n++) {
      const bx = x + (n - 1) * (sw + gap);
      const inRange = (low != null && high != null) && n >= Math.floor(low) && n <= Math.ceil(high);
      const isCentral = n === cStep;
      const col = stepColors[n - 1];
      p.rect(bx, y, sw, bh, {
        fill: isCentral ? col : (inRange ? '#F4E5C2' : C.paper),
        stroke: isCentral ? C.ink : (inRange ? C.gold : C.line),
        lw: isCentral ? 1.2 : 0.6
      });
      p.rect(bx, y + bh - 4, sw, 4, {fill: col});
      p.text(String(n), bx + sw / 2, y + 13, {
        font: 'bold',
        size: isCentral ? 9 : 8,
        color: isCentral ? C.white : (inRange ? C.ink : C.muted),
        align: 'center'
      });
    }
  }

  function buildDoc(report, imageSafe) {
    report = report || {};
    const date = report.date ? new Date(report.date) : new Date();
    const card = report.card || {};
    const grade = report.grade || {};
    const sg = report.subgrades || {};
    const sides = report.sides || {};
    const scan = report.scan || {};
    const id = report.analysisId || makeAnalysisId(date, [card.name, card.number, card.set].join('|'));
    const doc = new Doc({title: 'Fiche d\'inspection optique — ' + (card.name || 'carte'), subject: LABEL, date, id});
    const ctx = {id, date, cardName: card.name || ''};
    const L = new Layout(doc, ctx);
    const M = L.M, W = L.W;

    const loadImg = src => {
      if (!src) return null;
      try { return doc.addImage(src); } catch (e) { return null; }
    };
    const frontImg = loadImg(sides.front && sides.front.image);
    const backImg = loadImg(sides.back && sides.back.image);

    // ══════════ PAGE 1 : CERTIFICAT, ÉCHELLE 1–10, RADAR, PHOTOS, SOUS-NOTES & DÉTAILS SCAN ══════════
    let p = L.page;
    // — Identité de la carte + Méthode d'identification du scan
    p.rect(M, 82, W, 44, {fill: C.paper, stroke: C.line, lw: 0.8});
    p.text((card.name || 'Carte non identifiée').slice(0, 40), M + 12, 100, {font: 'bold', size: 13.5, color: C.ink});
    const meta1 = [card.set, card.number ? 'n° ' + card.number : '', card.game].filter(Boolean).join(' · ');
    const meta2 = [card.rarity, card.language ? String(card.language).toUpperCase() : '', card.finish || ''].filter(Boolean).join(' · ');
    p.text((meta1 + (meta2 ? '  |  ' + meta2 : '')).slice(0, 74) || '—', M + 12, 116, {size: 8.2, color: C.muted});
    const idMethodShort = String(scan.identification_method || (sides.front && sides.front.detected_by) || 'Optique').slice(0, 26);
    const confBadge = scan.ocr_confidence_pct != null ? ('OCR ' + scan.ocr_confidence_pct + '%') : (scan.capture_mode || 'Scan');
    p.rect(M + W - 144, 88, 134, 32, {fill: C.white, stroke: C.gold, lw: 0.7});
    p.text(idMethodShort, M + W - 77, 101, {font: 'bold', size: 7.4, color: C.ink, align: 'center'});
    p.text(String(confBadge).slice(0, 26), M + W - 77, 113, {font: 'bold', size: 7.2, color: C.gold, align: 'center'});

    // — Hero 3 colonnes : Sceau Note /10 + Echelle 1–10 + Radar 4 piliers
    const hy = 132, hh = 144;
    const hasGrade = grade.low != null && grade.high != null;
    const low = hasGrade ? grade.low : null, high = hasGrade ? grade.high : null;
    const central = grade.central != null ? grade.central : (hasGrade ? (low + high) / 2 : null);
    const tierTxt = grade.short_tier || tierForScore1To10(central);
    const sealColor = central >= 8.5 ? C.green : (central >= 6.5 ? C.gold : C.seal);
    const q = grade.quality || {};
    const qText = q.level ? ('Capture : ' + q.level + (q.score != null ? ' (' + Math.round(q.score * 100) + '%)' : '')) : 'Mesure indicative';

    // Colonne 1 : Sceau Note 1–10
    const c1W = 132;
    p.rect(M, hy, c1W, hh, {fill: C.white, stroke: C.gold, lw: 1.2});
    p.text('NOTE THÉORIQUE', M + c1W / 2, hy + 14, {font: 'bold', size: 7.5, color: C.gold, align: 'center'});
    p.circle(M + c1W / 2, hy + 56, 33, {fill: C.paper, stroke: sealColor, lw: 2.2});
    p.circle(M + c1W / 2, hy + 56, 28, {stroke: C.gold, lw: 0.7});
    p.text(central != null ? fmtGrade(central) : '--', M + c1W / 2, hy + 58, {font: 'bold', size: 22, color: C.ink, align: 'center'});
    p.text('/ 10', M + c1W / 2, hy + 72, {font: 'bold', size: 8.5, color: sealColor, align: 'center'});
    p.text(tierTxt, M + c1W / 2, hy + 106, {font: 'bold', size: 8.8, color: C.ink, align: 'center'});
    p.text(hasGrade ? ('Fourchette : ' + fmtGrade(low) + ' - ' + fmtGrade(high)) : 'Non calculée', M + c1W / 2, hy + 120, {size: 7.8, color: C.muted, align: 'center'});
    p.text(qText, M + c1W / 2, hy + 133, {font: 'bold', size: 7.4, color: q.level === 'insuffisante' ? C.seal : sealColor, align: 'center'});

    // Colonne 2 : Echelle graduée 1 à 10 & synthèse pondération
    const c2X = M + c1W + 8, c2W = 186;
    p.rect(c2X, hy, c2W, hh, {fill: C.white, stroke: C.line, lw: 0.9});
    p.text('ÉCHELLE UNIFIÉE (1 À 10)', c2X + 10, hy + 14, {font: 'bold', size: 8, color: C.gold});
    drawSegmentedScale10(p, c2X + 10, hy + 23, c2W - 20, low, high, central);
    if (hasGrade) drawRangeScale(p, c2X + 12, hy + 60, c2W - 24, low, high, central);
    p.text('Pondération : Centrage 30% · Coins 25%', c2X + 10, hy + 97, {size: 7.4, color: C.muted});
    p.text('Bords 25% · Surface 20% (pas de 0,5)', c2X + 10, hy + 107, {size: 7.4, color: C.muted});
    if (grade.cap_reason) {
      p.rect(c2X + 8, hy + 116, c2W - 16, 20, {fill: '#FCEAE8', stroke: C.seal, lw: 0.6});
      p.text(wrapText(grade.cap_reason, 'bold', 7.0, c2W - 24)[0] || '', c2X + 12, hy + 129, {font: 'bold', size: 7.0, color: C.seal});
    } else {
      p.rect(c2X + 8, hy + 116, c2W - 16, 20, {fill: '#EDF5F0', stroke: C.green, lw: 0.6});
      p.text('Aucun plafonnement sévère appliqué', c2X + 14, hy + 129, {font: 'bold', size: 7.4, color: C.green});
    }

    // Colonne 3 : Radar vectoriel 4 piliers
    const c3X = c2X + c2W + 8, c3W = M + W - c3X;
    p.rect(c3X, hy, c3W, hh, {fill: C.paper, stroke: C.line, lw: 0.9});
    p.text('PROFIL 4 PILIERS', c3X + c3W / 2, hy + 14, {font: 'bold', size: 8, color: C.gold, align: 'center'});
    p.radarChart(c3X + c3W / 2, hy + 78, 32, [
      {label: 'Centrage', score: sg.centering ? sg.centering.score : null, angle: -Math.PI / 2},
      {label: 'Coins', score: sg.corners ? sg.corners.score : null, angle: 0},
      {label: 'Bords', score: sg.edges ? sg.edges.score : null, angle: Math.PI / 2},
      {label: 'Surface', score: sg.surface ? sg.surface.score : null, angle: Math.PI}
    ]);

    // — Bandeau légal obligatoire en pleine largeur
    p.rect(M, 282, W, 15, {fill: C.ink});
    p.text(LABEL + ' — ' + SUBLABEL, M + W / 2, 292.5, {font: 'bold', size: 7.8, color: C.white, align: 'center'});

    // — Photos Recto / Verso + Télémétrie optique du scan
    const secPhotoY = 306;
    p.text('INSPECTION RECTO / VERSO & TÉLÉMÉTRIE DU SCAN', M, secPhotoY, {font: 'bold', size: 8.5, color: C.gold});
    p.line(M, secPhotoY + 4, M + W, secPhotoY + 4, {color: C.line, lw: 0.8});
    const pw = 122, ph = Math.round(pw * 88 / 63); // 122 x 170
    const py = secPhotoY + 18; // 324..494
    drawPhoto(L, sides.front, 'Recto (Face avant)', frontImg, M + 2, py, pw, ph);
    drawPhoto(L, sides.back, 'Verso (Dos)', backImg, M + pw + 18, py, pw, ph);

    const tx = M + 2 * pw + 34, tw = M + W - tx;
    p.rect(tx, py, tw, ph, {fill: C.paper, stroke: C.line, lw: 0.8});
    p.text('MESURES DE SYMÉTRIE', tx + 10, py + 13, {font: 'bold', size: 7.8, color: C.gold});
    const fSym = sides.front && sides.front.lr != null ? (`G/D ${sides.front.lr}/${100 - sides.front.lr} · H/B ${sides.front.tb}/${100 - sides.front.tb}`) : 'Non calibré (ou sans photo)';
    const bSym = sides.back && sides.back.lr != null ? (`G/D ${sides.back.lr}/${100 - sides.back.lr} · H/B ${sides.back.tb}/${100 - sides.back.tb}`) : 'Verso non mesuré';
    p.text('Recto : ' + fSym, tx + 10, py + 27, {size: 7.8, color: C.ink});
    p.text('Verso : ' + bSym, tx + 10, py + 39, {size: 7.8, color: C.muted});
    p.line(tx + 10, py + 48, tx + tw - 10, py + 48, {color: C.line, lw: 0.6});
    p.text('CAPTEUR, GÉOMÉTRIE & LUMIÈRE', tx + 10, py + 61, {font: 'bold', size: 7.8, color: C.gold});
    const sf = sides.front || {};
    const sb = sides.back || {};
    const fResTxt = scan.front_resolution || (sf.card_source_width ? `${sf.card_source_width}x${sf.card_source_height} px` : '—');
    const bResTxt = scan.back_resolution && scan.back_resolution !== '—' ? (' · V: ' + scan.back_resolution) : '';
    const geomTxt = (scan.front_geometry || sf.detected_by || 'Standard').slice(0, 26) + (scan.front_geom_confidence != null ? ` (${scan.front_geom_confidence}%)` : '');
    const sharpTxt = sf.sharpness != null ? (Math.round(sf.sharpness) + (sb.sharpness != null ? ' / ' + Math.round(sb.sharpness) : '')) : 'Mode fiche';
    const glareTxt = sf.glare_pct != null ? (Number(sf.glare_pct).toFixed(1).replace('.', ',') + ' %') : '0,0 %';
    p.text('Résolution : R ' + fResTxt + bResTxt, tx + 10, py + 75, {size: 7.6, color: C.ink});
    p.text('Cadrage : ' + geomTxt, tx + 10, py + 87, {size: 7.6, color: C.ink});
    p.text('Netteté (R/V) : ' + sharpTxt + ' · Reflets : ' + glareTxt, tx + 10, py + 99, {size: 7.6, color: C.ink});
    p.text('Anomalies surface : ' + (sf.surface_anomaly_pct != null ? String(sf.surface_anomaly_pct).replace('.', ',') + ' %' : '—'), tx + 10, py + 111, {size: 7.6, color: C.ink});
    p.text('Éclairage : ' + String(scan.lighting_verdict || 'Nominal').slice(0, 34), tx + 10, py + 123, {size: 7.6, color: C.gold, font: 'bold'});
    p.paragraph('Cadre tirets rouges = motif imprimé. Axes bleus = symétrie 50/50.', tx + 10, py + 140, tw - 20, {size: 7.2, color: C.muted, leading: 9.5});

    // — Grille 2x2 Sous-notes détaillées (Centrage, Coins, Bords, Surface)
    const sgY = py + ph + 10; // 504
    p.text('SOUS-NOTES DÉTAILLÉES (SUR 10)', M, sgY, {font: 'bold', size: 8.5, color: C.gold});
    p.line(M, sgY + 4, M + W, sgY + 4, {color: C.line, lw: 0.8});
    const boxW = (W - 14) / 2, boxH = 48;
    const pillars = [
      ['Centrage (30%)', sg.centering],
      ['Coins (25%)', sg.corners],
      ['Bords (25%)', sg.edges],
      ['Surface (20%)', sg.surface]
    ];
    pillars.forEach(([title, obj], idx) => {
      const col = idx % 2, row = Math.floor(idx / 2);
      const bx = M + col * (boxW + 14);
      const by = sgY + 10 + row * (boxH + 6); // row0: 514..562, row1: 568..616
      p.rect(bx, by, boxW, boxH, {fill: C.white, stroke: C.line, lw: 0.8});
      const o = obj || {};
      drawGauge(p, bx + 10, by + 5, boxW - 20, 8, o.score, title, '');
      const noteLine = wrapText(o.note || 'Mesure nominale.', 'regular', 7.2, boxW - 20).slice(0, 2);
      noteLine.forEach((ln, li) => p.text(ln, bx + 10, by + 35 + li * 8.5, {size: 7.2, color: C.muted}));
    });

    // — NOUVEL ENCART PAGE 1 : DÉTAILS IDENTIFIÉS LORS DU SCAN (624..790)
    const scanY = 624, scanH = 166;
    p.rect(M, scanY, W, scanH, {fill: C.white, stroke: C.gold, lw: 1.0});
    p.rect(M, scanY, W, 20, {fill: C.paper, stroke: C.line, lw: 0.6});
    p.text('DÉTAILS IDENTIFIÉS LORS DU SCAN', M + 10, scanY + 13, {font: 'bold', size: 8.5, color: C.ink});
    const scanRightHdr = (scan.capture_mode || 'Analyse optique') + (scan.tilt_deg != null ? ` · Inclinaison ${scan.tilt_deg}°` : '');
    p.text(scanRightHdr, M + W - 10, scanY + 13, {font: 'bold', size: 7.6, color: C.gold, align: 'right'});

    const colMid = M + W / 2;
    p.line(colMid, scanY + 22, colMid, scanY + scanH - 6, {color: C.line, lw: 0.7});
    const cLeftW = (W / 2) - 18;
    const lx = M + 10, rx = colMid + 10;

    // Colonne gauche : OCR, Codes, Pire coin & Pire bord
    let ly = scanY + 34;
    p.text('IDENTIFICATION OCR & ZONES CRITIQUES', lx, ly, {font: 'bold', size: 7.4, color: C.gold});
    ly += 12;
    const codesTxt = [...(scan.detected_codes || []), ...(scan.detected_numbers || [])].join(', ') || 'Aucun code isolé';
    const ocrTxt = (scan.ocr_lines || []).slice(0, 4).join(' · ') || (scan.matched_query || 'Texte OCR non capturé');
    const wcTxt = scan.worst_corner
      ? `${scan.worst_corner.label} : ${fmtGrade(scan.worst_corner.score)}/10` + (scan.worst_corner.whitening_pct != null ? ` (${scan.worst_corner.whitening_pct}% px clairs)` : '')
      : 'Coins uniformes (mesure nominale)';
    const weTxt = scan.worst_edge
      ? `${scan.worst_edge.label} : ${fmtGrade(scan.worst_edge.score)}/10` + (scan.worst_edge.wear_pct != null ? ` (${scan.worst_edge.wear_pct}% irrég.)` : '')
      : 'Bords réguliers';

    const leftLines = [
      'Méthode : ' + idMethodShort + (scan.ocr_confidence_pct != null ? ` (OCR ${scan.ocr_confidence_pct}%)` : ''),
      'Codes / N° : ' + codesTxt,
      'Texte lu : ' + ocrTxt,
      'Pire coin : ' + wcTxt,
      'Pire bord : ' + weTxt
    ];
    leftLines.forEach(item => {
      const wrapped = wrapText(item, 'regular', 7.5, cLeftW).slice(0, 2);
      wrapped.forEach(ln => {
        if (ly < scanY + scanH - 8) {
          p.text(ln, lx, ly, {size: 7.5, color: C.ink});
          ly += 10.5;
        }
      });
      ly += 1.5;
    });

    // Colonne droite : Constats clés, Contexte marché pluriannuel & Conseil
    let ry = scanY + 34;
    p.text('CONSTATS CLÉS DU SCAN & CONTEXTE', rx, ry, {font: 'bold', size: 7.4, color: C.gold});
    ry += 12;
    const findings = Array.isArray(scan.key_findings) && scan.key_findings.length
      ? scan.key_findings.slice(0, 4)
      : [
        'Mesure géométrique des bordures et des 4 sommets effectuée localement.',
        'Consultez les loupes x4 et l\'anatomie des 8 zones en page 2.'
      ];
    findings.forEach(fTxt => {
      const wLines = wrapText('• ' + fTxt, 'regular', 7.4, cLeftW).slice(0, 2);
      wLines.forEach(ln => {
        if (ry < scanY + scanH - 28) {
          p.text(ln, rx, ry, {size: 7.4, color: C.ink});
          ry += 10;
        }
      });
    });
    const mkSum = scan.market_summary || {};
    if (mkSum.raw_eur != null || mkSum.trend_1y_pct != null) {
      const mLine = [
        mkSum.raw_eur != null ? ('Cote Raw : ' + fmtEur(mkSum.raw_eur)) : '',
        mkSum.trend_1y_pct != null ? (`Tendance +1a : ${mkSum.trend_1y_pct >= 0 ? '+' : ''}${Number(mkSum.trend_1y_pct).toFixed(1)}% (${mkSum.potential_tier || 'Indicatif'})`) : ''
      ].filter(Boolean).join(' · ');
      if (mLine && ry < scanY + scanH - 16) {
        p.text(wrapText(mLine, 'bold', 7.3, cLeftW)[0] || '', rx, ry + 2, {font: 'bold', size: 7.3, color: C.green});
        ry += 12;
      }
    }
    if (grade.advice) {
      const advLine = wrapText('Conseil : ' + grade.advice, 'bold', 7.2, cLeftW)[0] || '';
      p.text(advLine, rx, Math.min(scanY + scanH - 8, ry + 4), {font: 'bold', size: 7.2, color: C.gold});
    }

    // ══════════ PAGE 2 : ANATOMIE 8 ZONES, LOUPES, VALO, SYNTHÈSE SCAN & MÉTHODOLOGIE ══════════
    L.newPage(false);
    p = L.page;

    // — Haut de Page 2 : Diagramme Anatomie 8 zones + Loupes 4 coins Recto/Verso
    const p2TopY = 36, p2TopH = 188;
    const anatW = 214;
    p.rect(M, p2TopY, anatW, p2TopH, {fill: C.white, stroke: C.line, lw: 0.9});
    p.text('ANATOMIE DES 8 ZONES', M + anatW / 2, p2TopY + 14, {font: 'bold', size: 8.5, color: C.gold, align: 'center'});
    p.anatomyDiagram(M + 6, p2TopY + 20, anatW - 12, p2TopH - 34, sides.front, sides.back, sg);
    p.text('Vert >= 8,5 · Bleu >= 7,0 · Or >= 5,5 · Rouge < 5,5', M + anatW / 2, p2TopY + p2TopH - 7, {size: 6.8, color: C.muted, align: 'center'});

    const cropX = M + anatW + 10, cropW = W - anatW - 10;
    p.rect(cropX, p2TopY, cropW, p2TopH, {fill: C.paper, stroke: C.line, lw: 0.9});
    p.text('INSPECTION MACRO DES 4 COINS (RECTO / VERSO)', cropX + 10, p2TopY + 14, {font: 'bold', size: 8.2, color: C.gold});
    const cs = 50, cg = (cropW - 20 - 4 * cs) / 3;
    const cornerLabels = [['TL', 'HG'], ['TR', 'HD'], ['BL', 'BG'], ['BR', 'BD']];
    const drawCornerRow = (sideObj, labelPrefix, rowY) => {
      p.text(labelPrefix, cropX + 10, rowY + 8, {font: 'bold', size: 7.3, color: C.ink});
      const cr = sideObj && sideObj.corners ? sideObj.corners : {};
      const cmap = sideObj && sideObj.corners_map ? sideObj.corners_map : {};
      const wmap = sideObj && sideObj.whitening ? sideObj.whitening : {};
      cornerLabels.forEach(([k, lbl], i) => {
        const cx = cropX + 10 + i * (cs + cg);
        const iy = rowY + 11;
        const im = loadImg(cr[k]);
        if (im) {
          p.rect(cx - 1, iy - 1, cs + 2, cs + 2, {fill: C.white, stroke: C.line, lw: 0.6});
          p.image(im, cx, iy, cs, cs);
        } else {
          p.rect(cx, iy, cs, cs, {fill: C.white, stroke: C.line, lw: 0.6, dash: [3, 2]});
          p.text(lbl, cx + cs / 2, iy + cs / 2 - 2, {size: 7.2, color: C.muted, align: 'center'});
          p.text(cmap[k] != null ? (fmtGrade(cmap[k]) + '/10') : '--', cx + cs / 2, iy + cs / 2 + 9, {font: 'bold', size: 7.6, color: C.ink, align: 'center'});
        }
        const subLbl = lbl + ' ' + (cmap[k] != null ? fmtGrade(cmap[k]) : '--') + (wmap[k] != null ? ` (${wmap[k]}%)` : '');
        p.text(subLbl, cx + cs / 2, iy + cs + 9, {font: 'bold', size: 6.7, color: C.ink, align: 'center'});
      });
    };
    drawCornerRow(sides.front, 'Recto (HG, HD, BG, BD)', p2TopY + 21);
    drawCornerRow(sides.back, 'Verso (HG, HD, BG, BD)', p2TopY + 103);

    // — Milieu de Page 2 : Matrice Valorisation & Seuil de Rentabilité OU Centrage détaillé
    const valY = p2TopY + p2TopH + 8, valH = 146; // 232..378
    const val = report.valuation;
    const mk = report.market;
    if (val && Array.isArray(val.scenarios) && val.scenarios.length) {
      p.rect(M, valY, W, valH, {fill: C.white, stroke: C.gold, lw: 0.9});
      p.text('PROJECTION DE VALEUR 6/10 À 10/10 & SIMULATION DE COÛT DE REVIENT (INDICATIF)', M + 12, valY + 14, {font: 'bold', size: 8.2, color: C.gold});
      p.text('Cote Raw : ' + fmtEur(val.raw_eur) + ' · Seuil net (coût ' + val.default_fee_eur + ' EUR + ' + val.sale_fee_pct + '% frais) : ' + fmtEur(val.break_even_eur), M + 12, valY + 27, {size: 8.2, color: C.ink});
      p.text(val.verdict_label || '', M + W - 12, valY + 14, {font: 'bold', size: 7.6, color: val.worth_grading ? C.green : C.gold, align: 'right'});

      const maxEst = Math.max(val.break_even_eur || 1, ...val.scenarios.map(s => s.est_eur || 0), 10);
      const bx0 = M + 74, bw = W - 210;
      const beX = bx0 + Math.min(bw, (val.break_even_eur / maxEst) * bw);
      val.scenarios.forEach((sc, idx) => {
        const ry = valY + 38 + idx * 17.5;
        const barW = Math.max(4, (sc.est_eur / maxEst) * bw);
        p.text('Note ' + sc.label, M + 12, ry + 9, {font: sc.is_target ? 'bold' : 'regular', size: 8.2, color: sc.is_target ? '#2563EB' : C.ink});
        p.rect(bx0, ry + 2, bw, 10, {fill: C.paper, stroke: C.line, lw: 0.5});
        p.rect(bx0, ry + 2, barW, 10, {fill: sc.is_target ? '#2563EB' : (sc.net_delta_eur > 0 ? C.green : C.gold)});
        const sign = sc.net_delta_eur >= 0 ? '+' : '';
        p.text(fmtEur(sc.est_eur) + ' (' + sign + Math.round(sc.net_delta_eur) + ' EUR net)', bx0 + bw + 8, ry + 9, {font: 'bold', size: 7.8, color: sc.net_delta_eur > 0 ? C.green : C.muted});
      });
      p.line(beX, valY + 36, beX, valY + 127, {color: C.seal, lw: 1.2, dash: [3, 2]});
      p.text('Seuil ' + Math.round(val.break_even_eur) + ' EUR', beX, valY + 139, {font: 'bold', size: 7.0, color: C.seal, align: 'center'});
      p.text((mk && mk.source ? 'Source : ' + mk.source : 'Source locale') + ' · Hors garantie de revente.', M + 12, valY + 139, {size: 7.0, color: C.muted});
    } else {
      p.rect(M, valY, W, valH, {fill: C.white, stroke: C.line, lw: 0.9});
      p.text('CENTRAGE MESURÉ & QUALITÉ DE PRISE DE VUE', M + 12, valY + 15, {font: 'bold', size: 8.5, color: C.gold});
      const r1 = centeringRow(L, 'Recto', sides.front, valY + 24);
      centeringRow(L, 'Verso', sides.back, valY + 24 + r1);
      p.text('Cote non renseignée — aucune projection monétaire affichée.', M + 12, valY + valH - 10, {size: 7.8, color: C.muted});
    }

    // — NOUVEAU TABLEAU PAGE 2 : SYNTHÈSE MESURÉE DU SCAN (RECTO / VERSO) (386..508)
    const tabY = valY + valH + 8, tabH = 122; // 386..508
    p.rect(M, tabY, W, tabH, {fill: C.white, stroke: C.line, lw: 0.9});
    p.rect(M, tabY, W, 18, {fill: C.ink});
    const colXs = [M + 8, M + 118, M + 266, M + 404];
    p.text('SYNTHÈSE MESURÉE DU SCAN', colXs[0], tabY + 12, {font: 'bold', size: 7.6, color: '#E9D9B0'});
    p.text('RECTO', colXs[1], tabY + 12, {font: 'bold', size: 7.6, color: C.white});
    p.text('VERSO', colXs[2], tabY + 12, {font: 'bold', size: 7.6, color: C.white});
    p.text('CONSTAT', colXs[3], tabY + 12, {font: 'bold', size: 7.6, color: C.white});

    const fmtMap4 = (mp, keys) => mp
      ? keys.map(k => mp[k] != null ? fmtGrade(mp[k]) : '—').join(' / ')
      : 'Non mesuré';
    const fC = sf.corners_map, bC = sb.corners_map;
    const fE = sf.edges_map, bE = sb.edges_map;
    const tableRows = [
      [
        'Centrage G/D · H/B',
        sf.lr != null ? `G/D ${sf.lr}/${100 - sf.lr} · H/B ${sf.tb}/${100 - sf.tb}` : 'Non calibré',
        sb.lr != null ? `G/D ${sb.lr}/${100 - sb.lr} · H/B ${sb.tb}/${100 - sb.tb}` : 'Non fourni',
        fmtGrade(sg.centering?.score) + '/10'
      ],
      [
        'Coins (HG/HD/BG/BD)',
        fmtMap4(fC, ['TL', 'TR', 'BL', 'BR']),
        bC ? fmtMap4(bC, ['TL', 'TR', 'BL', 'BR']) : 'Verso absent',
        fmtGrade(sg.corners?.score) + '/10'
      ],
      [
        'Bords (H/B/G/D)',
        fmtMap4(fE, ['T', 'B', 'L', 'R']),
        bE ? fmtMap4(bE, ['T', 'B', 'L', 'R']) : 'Verso absent',
        fmtGrade(sg.edges?.score) + '/10'
      ],
      [
        'Optique & Surface',
        `Net ${sf.sharpness ?? '—'} · Refl ${sf.glare_pct != null ? sf.glare_pct + '%' : '—'}`,
        sb.image ? `Net ${sb.sharpness ?? '—'} · Refl ${sb.glare_pct != null ? sb.glare_pct + '%' : '—'}` : 'Verso absent',
        fmtGrade(sg.surface?.score) + '/10'
      ],
      [
        'Identification & Capture',
        idMethodShort,
        (scan.detected_codes || []).concat(scan.detected_numbers || []).slice(0, 2).join(', ') || '—',
        scan.front_resolution || 'Standard'
      ]
    ];
    tableRows.forEach((row, idx) => {
      const ry = tabY + 18 + idx * 20;
      if (idx % 2 === 1) p.rect(M + 1, ry, W - 2, 20, {fill: C.paper});
      p.line(M, ry + 20, M + W, ry + 20, {color: C.line, lw: 0.4});
      p.text(row[0], colXs[0], ry + 13, {font: 'bold', size: 7.4, color: C.ink});
      p.text(String(row[1]).slice(0, 28), colXs[1], ry + 13, {size: 7.4, color: C.ink});
      p.text(String(row[2]).slice(0, 26), colXs[2], ry + 13, {size: 7.4, color: C.muted});
      p.text(String(row[3]).slice(0, 18), colXs[3], ry + 13, {font: 'bold', size: 7.4, color: C.gold});
    });

    // — Bas de Page 2 : Méthodologie compacte & Mention légale obligatoire (strictement 2 pages A4)
    let my = tabY + tabH + 10; // 518
    p.text('MÉTHODOLOGIE & LIMITES D\'ANALYSE OPTIQUE', M, my + 8, {font: 'bold', size: 8.5, color: C.gold});
    p.line(M, my + 12, M + W, my + 12, {color: C.line, lw: 0.8});
    my += 22;
    const methBullets = METHOD.slice(0, 3).concat(LIMITS.slice(0, 2));
    methBullets.forEach(t => {
      const lines = wrapText(t, 'regular', 7.8, W - 14);
      lines.forEach((ln, li) => {
        if (my < 692) {
          if (li === 0) p.text('•', M + 2, my + 7.8, {size: 7.8, color: C.gold, font: 'bold'});
          p.text(ln, M + 12, my + 7.8, {size: 7.8, color: C.ink});
          my += 10.2;
        }
      });
    });
    const issues = (q.issues || []).slice(0, 2);
    if (issues.length && my < 698) {
      const issLine = wrapText('Points d\'attention capture : ' + issues.join(' · '), 'italic', 7.5, W);
      issLine.slice(0, 2).forEach(ln => {
        if (my < 704) {
          p.text(ln, M, my + 7.5, {font: 'italic', size: 7.5, color: C.muted});
          my += 10;
        }
      });
    }

    const dl = wrapText(DISCLAIMER, 'bold', 8.2, W - 20);
    const dh = dl.length * 11 + 10;
    const boxY = Math.min(Math.max(my + 6, 718), A4_H - 52 - dh);
    p.rect(M, boxY, W, dh, {fill: C.paper, stroke: C.ink, lw: 1});
    dl.forEach((ln, i) => p.text(ln, M + 10, boxY + 13 + i * 11, {font: 'bold', size: 8.2, color: C.ink}));
    p.text('Rapport n° ' + id + ' · généré localement le ' + fmtDateTime(date) + ' (aucune donnée envoyée).', M, boxY + dh + 11, {size: 7.4, color: C.muted});

    // — Pieds de page
    const n = doc.pages.length;
    doc.pages.forEach((pg, i) => {
      pg.line(M, A4_H - 40, A4_W - M, A4_H - 40, {color: C.line, lw: 0.8});
      pg.text('Analyse n° ' + id + ' · page ' + (i + 1) + '/' + n, M, A4_H - 27, {size: 8, color: C.muted});
      pg.text(LABEL, A4_W - M, A4_H - 27, {size: 8, color: C.muted, align: 'right'});
    });
    return doc;
  }

  function buildAnalysisPdfBytes(report) { return buildDoc(report).output(); }
  function buildAnalysisPdf(report) { return new Blob([buildAnalysisPdfBytes(report)], {type: 'application/pdf'}); }

  // Convertit toute image (dataURL non JPEG, blob:, http) en JPEG dataURL via canvas.
  function toJpegDataUrl(src, maxSide) {
    return new Promise(resolve => {
      if (!src) { resolve(null); return; }
      const d = typeof src === 'string' ? dataUrlToBytes(src) : null;
      if (d && /jpe?g/.test(d.mime)) { try { parseJpeg(d.bytes); resolve(src); return; } catch (e) { /* retombe sur canvas */ } }
      const img = new Image();
      img.onload = () => {
        try {
          const s = Math.min(1, (maxSide || 1400) / Math.max(img.naturalWidth, img.naturalHeight));
          const cv = document.createElement('canvas');
          cv.width = Math.max(1, Math.round(img.naturalWidth * s)); cv.height = Math.max(1, Math.round(img.naturalHeight * s));
          const cx = cv.getContext('2d');
          cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
          cx.drawImage(img, 0, 0, cv.width, cv.height);
          const out = cv.toDataURL('image/jpeg', 0.85);
          cv.width = 0; cv.height = 0;
          resolve(out);
        } catch (e) { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  async function normalizeReport(report) {
    const src = report || {};
    const r = Object.assign({}, src, {
      card: src.card ? Object.assign({}, src.card) : {},
      grade: src.grade ? Object.assign({}, src.grade) : {},
      subgrades: src.subgrades ? Object.assign({}, src.subgrades) : {},
      scan: src.scan ? Object.assign({}, src.scan) : null,
      sides: {}
    });
    const srcSides = src.sides || {};
    for (const sk of ['front', 'back']) {
      if (!srcSides[sk]) continue;
      const s = Object.assign({}, srcSides[sk]);
      if (srcSides[sk].corners) s.corners = Object.assign({}, srcSides[sk].corners);
      r.sides[sk] = s;
      s.image = await toJpegDataUrl(s.image, 1400);
      if (s.corners) for (const k of Object.keys(s.corners)) s.corners[k] = await toJpegDataUrl(s.corners[k], 400);
    }
    return r;
  }

  function safeFilename(name) {
    return String(name || 'analyse').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'analyse';
  }

  function buildAnalysisPdfBytesAsync(report) {
    return new Promise((resolve, reject) => {
      const runFallback = () => {
        setTimeout(() => {
          try { resolve(buildAnalysisPdfBytes(report)); } catch (err) { reject(err); }
        }, 0);
      };
      if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof initTCGPdfModule !== 'function') {
        return runFallback();
      }
      try {
        const src = '(' + initTCGPdfModule.toString() + ')(self); self.onmessage = function(e){ try { const b = self.TCGPdf.buildAnalysisPdfBytes(e.data); self.postMessage({ok:true, buf:b.buffer}, [b.buffer]); } catch(err){ self.postMessage({ok:false}); } };';
        const blob = new Blob([src], { type: 'application/javascript' });
        const u = URL.createObjectURL(blob);
        const wk = new Worker(u);
        const clean = () => { try { wk.terminate(); URL.revokeObjectURL(u); } catch (e) {} };
        wk.onmessage = ev => {
          clean();
          if (ev.data && ev.data.ok && ev.data.buf) resolve(new Uint8Array(ev.data.buf));
          else runFallback();
        };
        wk.onerror = () => { clean(); runFallback(); };
        wk.postMessage(report);
      } catch (e) {
        runFallback();
      }
    });
  }

  async function download(report, filename) {
    const r = await normalizeReport(report);
    const pdfBytes = await buildAnalysisPdfBytesAsync(r);
    const blob = new Blob([pdfBytes], { type: 'application/pdf' });
    const name = (filename || ('analyse_' + safeFilename(((r.card || {}).name || 'carte') + '_' + (r.analysisId || '')))).replace(/(\.pdf)?$/i, '.pdf');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener'; a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) {} }, 4000);
    return blob;
  }

  root.TCGPdf = {
    version: VERSION, LABEL, buildAnalysisPdf, buildAnalysisPdfBytes, buildAnalysisPdfBytesAsync, download, normalizeReport, makeAnalysisId,
    toWinAnsi, textWidth, wrapText, parseJpeg, Doc, safeFilename
  };
})(typeof window !== 'undefined' ? window : globalThis);
