/* tcg_grading_bench.js — Banc d'Expertise : interface instrumentee en 4 phases
 *   Phase 1 : plateau d'acquisition sombre + jauges pre-vol (resolution/reflets/nettete)
 *   Phase 2 : passe optique visualisee (replay anime des mesures reelles)
 *   Phase 3 : table d'inspection a 4 lentilles (pied a coulisse tactile, microscope
 *             coins R/V, filtres optiques Canvas, controle physique guide a 45 degres)
 *   Phase 4 : dossier compact Verdict / Arbitrage / Certificat PDF
 * Le module pilote le moteur existant via window.TCGGrading (apiObj) — aucune
 * duplication de la logique optique : guides, subgrades, EV et rendus proviennent
 * des fonctions exportees de tcg_grading.js.
 */
(function () {
'use strict';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const G = () => (window.TCGGrading && typeof window.TCGGrading === 'object') ? window.TCGGrading : null;
const CARD_W_MM = 63, CARD_H_MM = 88;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmtNum = (v, digits = 1) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n.toFixed(digits).replace('.', ',');
};
const fmtHalf = v => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return (Math.round(n * 2) / 2).toString().replace('.', ',');
};
const fmtMoney = v => (typeof window.fmtMoney === 'function') ? window.fmtMoney(v) : fmtNum(v, 2) + ' €';
const notify = msg => { const fn = window.toast || window.notify; if (typeof fn === 'function') fn(msg); };
const vibrate = ms => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} };
const reducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const trace = m => { st.trace.push(m); if (st.trace.length > 200) st.trace.splice(0, st.trace.length - 200); };
const icon = (name, cls) => (window.TCGUi && window.TCGUi.icon) ? window.TCGUi.icon(name) : '';
const CORNER_LABELS = {TL: 'HG', TR: 'HD', BL: 'BG', BR: 'BD'};

const st = {
  open: false,
  phase: 'acquire',
  acquireSide: 'front',
  preflight: {front: null, back: null},
  previews: {front: null, back: null},
  pfBusy: {front: null, back: null},
  report: null,
  side: 'front',
  lens: 'caliper',
  warpedImg: {front: null, back: null},
  warpedCv: {front: null, back: null},
  warpedPx: {front: null, back: null},
  guides: {front: null, back: null},
  drag: null,
  caliperLastApply: 0,
  caliperLastBucket: null,
  opticsMode: 'natural',
  microFace: 'back',
  microCorner: null,
  checklist: {scratches: null, crease: null, edges: null},
  checklistApplied: {},
  verdictTab: 'verdict',
  passSkip: false,
  cornerZoom: null,
  trace: []
};

/* ============================== STYLES ============================== */
function injectStyles() {
  if ($('tcgBenchStyles')) return;
  const s = document.createElement('style');
  s.id = 'tcgBenchStyles';
  s.textContent = `
#tcgBenchModal{position:fixed;inset:0;z-index:9200;background:#0D1017;color:#E6EBF4;display:flex;flex-direction:column;font-family:inherit;--tqb-cyan:#38BDF8;--tqb-gold:#EAB308;--tqb-panel:#151A24;--tqb-line:#232B3A;--tqb-muted:#8B95A8}
#tcgBenchModal [hidden]{display:none!important}
#tcgBenchModal .tqb-top{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:calc(8px + env(safe-area-inset-top,0px)) 12px 8px;border-bottom:1px solid var(--tqb-line);background:#10141C}
#tcgBenchModal .tqb-top-title{font-size:12px;font-weight:800;letter-spacing:1.4px;text-transform:uppercase;color:var(--tqb-cyan);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#tcgBenchModal .tqb-steps{display:flex;gap:4px;margin-left:auto}
#tcgBenchModal .tqb-step-dot{width:22px;height:5px;border-radius:3px;background:#26303F}
#tcgBenchModal .tqb-step-dot.on{background:var(--tqb-cyan)}
#tcgBenchModal .tqb-step-dot.done{background:var(--tqb-gold)}
#tcgBenchModal .tqb-close{min-width:40px;min-height:40px;border-radius:10px;border:1px solid var(--tqb-line);background:#171D29;color:#E6EBF4;font-size:16px}
#tcgBenchModal .tqb-main{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden;position:relative}
#tcgBenchModal .tqb-bottom{flex:0 0 auto;padding:8px 12px calc(10px + env(safe-area-inset-bottom,0px));border-top:1px solid var(--tqb-line);background:#10141C;display:flex;gap:8px;align-items:center}
#tcgBenchModal button{font-family:inherit}
#tcgBenchModal .tqb-btn{min-height:46px;border-radius:12px;border:1px solid var(--tqb-line);background:#1A2230;color:#E6EBF4;font-weight:750;font-size:13.5px;padding:8px 14px;display:inline-flex;align-items:center;justify-content:center;gap:7px}
#tcgBenchModal .tqb-btn.primary{background:var(--tqb-cyan);border-color:var(--tqb-cyan);color:#07131D}
#tcgBenchModal .tqb-btn.gold{background:var(--tqb-gold);border-color:var(--tqb-gold);color:#1A1204}
#tcgBenchModal .tqb-btn.ghost{background:transparent}
#tcgBenchModal .tqb-btn:disabled{opacity:.45}
#tcgBenchModal .tqb-btn .svg-ic{width:17px;height:17px}
#tcgBenchModal .tqb-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
#tcgBenchModal .tqb-muted{color:var(--tqb-muted)}
#tcgBenchModal .tqb-eyebrow{font-size:10px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:var(--tqb-muted)}
#tcgBenchModal .tqb-scroll{flex:1;min-height:0;overflow-y:auto;padding:14px 14px 18px;-webkit-overflow-scrolling:touch}
/* Phase 1 — plateau sombre */
#tcgBenchModal .tqb-plate{position:relative;margin:8px auto 0;width:min(258px,66vw);aspect-ratio:63/88;border-radius:14px;background:#10151F;border:1.5px dashed #2E394E;display:flex;align-items:center;justify-content:center;overflow:hidden}
#tcgBenchModal .tqb-plate.loaded{border-style:solid;border-color:#3B4B66}
#tcgBenchModal .tqb-plate img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:12px}
#tcgBenchModal .tqb-plate .tqb-plate-hint{text-align:center;padding:18px;font-size:12.5px;color:var(--tqb-muted);line-height:1.5}
#tcgBenchModal .tqb-ruler{position:absolute;background:repeating-linear-gradient(90deg,#33405A 0 1px,transparent 1px 10px);pointer-events:none;opacity:.55}
#tcgBenchModal .tqb-ruler-x{top:0;left:0;right:0;height:8px}
#tcgBenchModal .tqb-ruler-xb{top:auto;bottom:0}
#tcgBenchModal .tqb-ruler-y{top:0;bottom:0;left:0;width:8px;background:repeating-linear-gradient(0deg,#33405A 0 1px,transparent 1px 10px)}
#tcgBenchModal .tqb-ruler-yr{left:auto;right:0}
#tcgBenchModal .tqb-side-tabs{display:flex;gap:6px;margin:10px auto 0;width:min(340px,86vw)}
#tcgBenchModal .tqb-side-tab{flex:1;min-height:44px;border-radius:11px;border:1px solid var(--tqb-line);background:#141B27;color:var(--tqb-muted);font-weight:800;font-size:12px;letter-spacing:1px}
#tcgBenchModal .tqb-side-tab.on{border-color:var(--tqb-cyan);color:var(--tqb-cyan);background:rgba(56,189,248,.09)}
#tcgBenchModal .tqb-side-tab.ready{color:#34D399;border-color:#1E4D3B}
#tcgBenchModal .tqb-gauges{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:12px auto 0;width:min(340px,86vw)}
#tcgBenchModal .tqb-gauge{background:#141B27;border:1px solid var(--tqb-line);border-radius:11px;padding:8px 9px;text-align:center}
#tcgBenchModal .tqb-gauge .g-label{font-size:9px;font-weight:800;letter-spacing:.8px;color:var(--tqb-muted);text-transform:uppercase}
#tcgBenchModal .tqb-gauge .g-val{font-size:13px;font-weight:800;margin-top:3px}
#tcgBenchModal .tqb-gauge.ok .g-val{color:#34D399}
#tcgBenchModal .tqb-gauge.warn .g-val{color:#FBBF24}
#tcgBenchModal .tqb-gauge.bad .g-val{color:#F87171}
#tcgBenchModal .tqb-gauge .g-sub{font-size:9.5px;color:var(--tqb-muted);margin-top:2px}
/* Phase 2 — passe optique */
#tcgBenchModal .tqb-pass-stage{position:relative;flex:1;min-height:0;margin:10px 12px;border-radius:16px;background:#0A0E15;border:1px solid var(--tqb-line);overflow:hidden;display:flex;align-items:center;justify-content:center}
#tcgBenchModal .tqb-pass-img{position:absolute;max-width:88%;max-height:92%;border-radius:8px;box-shadow:0 10px 40px rgba(0,0,0,.55)}
#tcgBenchModal .tqb-pass-img.raw{transition:opacity .5s ease}
#tcgBenchModal .tqb-pass-svg{position:absolute;inset:0;pointer-events:none}
#tcgBenchModal .tqb-pass-sweep{position:absolute;left:0;right:0;height:70px;top:-80px;background:linear-gradient(180deg,transparent,rgba(56,189,248,.18),transparent);pointer-events:none}
#tcgBenchModal .tqb-pass-log{padding:10px 16px 4px;display:flex;flex-direction:column;gap:5px;min-height:118px}
#tcgBenchModal .tqb-pass-line{display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--tqb-muted);opacity:.4}
#tcgBenchModal .tqb-pass-line.on{opacity:1;color:#E6EBF4}
#tcgBenchModal .tqb-pass-line.done{opacity:.75}
#tcgBenchModal .tqb-pass-line .dot{width:7px;height:7px;border-radius:50%;background:var(--tqb-cyan);flex-shrink:0}
#tcgBenchModal .tqb-pass-line.done .dot{background:#34D399}
/* Phase 3 — table d'inspection */
#tcgBenchModal .tqb-stage{position:relative;flex:1;min-height:0;margin:8px 12px;border-radius:14px;background:#0A0E15;border:1px solid var(--tqb-line);overflow:hidden}
@keyframes tqbPulse{from{opacity:0;transform:scale(.3)}to{opacity:1;transform:scale(1)}}
#tcgBenchModal #tqbStageCanvas{position:absolute;inset:0;width:100%;height:100%}
#tcgBenchModal .tqb-loupe{position:absolute;width:118px;height:118px;border-radius:50%;border:2px solid var(--tqb-cyan);box-shadow:0 6px 24px rgba(0,0,0,.6),inset 0 0 0 1px rgba(255,255,255,.12);pointer-events:none;overflow:hidden;background:#000;z-index:5}
#tcgBenchModal .tqb-loupe::after{content:"";position:absolute;inset:0;background:linear-gradient(135deg,rgba(255,255,255,.14),transparent 45%)}
#tcgBenchModal .tqb-loupe-cross{position:absolute;left:50%;top:50%;width:14px;height:14px;transform:translate(-50%,-50%)}
#tcgBenchModal .tqb-loupe-cross::before,#tcgBenchModal .tqb-loupe-cross::after{content:"";position:absolute;background:rgba(56,189,248,.85)}
#tcgBenchModal .tqb-loupe-cross::before{left:6.5px;top:0;width:1px;height:14px}
#tcgBenchModal .tqb-loupe-cross::after{top:6.5px;left:0;height:1px;width:14px}
#tcgBenchModal .tqb-hud{margin:0 12px 6px;padding:8px 10px;background:#131926;border:1px solid var(--tqb-line);border-radius:10px;font-size:12px;line-height:1.55;min-height:52px}
#tcgBenchModal .tqb-hud b{color:var(--tqb-cyan)}
#tcgBenchModal .tqb-thr{display:flex;gap:5px;flex-wrap:wrap;margin-top:5px}
#tcgBenchModal .tqb-thr span{font-size:10px;font-weight:700;padding:2px 7px;border-radius:6px;border:1px solid var(--tqb-line);color:var(--tqb-muted)}
#tcgBenchModal .tqb-thr span.hit{border-color:#34D399;color:#34D399}
#tcgBenchModal .tqb-face{display:flex;gap:5px}
#tcgBenchModal .tqb-face button{min-height:34px;padding:4px 12px;border-radius:9px;border:1px solid var(--tqb-line);background:#141B27;color:var(--tqb-muted);font-size:11px;font-weight:800;letter-spacing:.6px}
#tcgBenchModal .tqb-face button.on{border-color:var(--tqb-cyan);color:var(--tqb-cyan);background:rgba(56,189,248,.1)}
#tcgBenchModal .tqb-face button:disabled{opacity:.35}
#tcgBenchModal .tqb-lenses{display:grid;grid-template-columns:repeat(4,1fr);gap:5px;padding:8px 12px 0}
#tcgBenchModal .tqb-lens{min-height:52px;border-radius:11px;border:1px solid var(--tqb-line);background:#141B27;color:var(--tqb-muted);font-size:10.5px;font-weight:800;letter-spacing:.4px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;padding:4px}
#tcgBenchModal .tqb-lens .svg-ic{width:17px;height:17px}
#tcgBenchModal .tqb-lens.on{border-color:var(--tqb-cyan);color:var(--tqb-cyan);background:rgba(56,189,248,.1)}
#tcgBenchModal .tqb-grade-pill{font-size:12px;font-weight:800;padding:5px 10px;border-radius:9px;background:rgba(234,179,8,.12);border:1px solid rgba(234,179,8,.5);color:var(--tqb-gold);white-space:nowrap}
#tcgBenchModal .tqb-micro-grid{position:absolute;inset:0;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:6px;padding:10px}
#tcgBenchModal .tqb-micro-cell{position:relative;border-radius:10px;overflow:hidden;background:#000;border:1px solid var(--tqb-line)}
#tcgBenchModal .tqb-micro-cell canvas{width:100%;height:100%;object-fit:cover;display:block}
#tcgBenchModal .tqb-micro-tag{position:absolute;top:5px;left:5px;font-size:9.5px;font-weight:800;padding:2px 6px;border-radius:6px;background:rgba(10,14,21,.8);color:var(--tqb-cyan)}
#tcgBenchModal .tqb-micro-score{position:absolute;bottom:5px;right:5px;font-size:10px;font-weight:800;padding:2px 6px;border-radius:6px;background:rgba(10,14,21,.8)}
#tcgBenchModal .tqb-findings{display:flex;flex-wrap:wrap;gap:6px;padding:8px 12px 4px}
#tcgBenchModal .tqb-findings button{flex:1 1 42%;min-height:40px;border-radius:10px;border:1px solid var(--tqb-line);background:#141B27;color:#E6EBF4;font-size:11.5px;font-weight:700;padding:6px}
#tcgBenchModal .tqb-findings button.on{border-color:var(--tqb-gold);color:var(--tqb-gold);background:rgba(234,179,8,.1)}
#tcgBenchModal .tqb-zoom{position:absolute;inset:0;z-index:6;background:rgba(6,8,12,.92);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:16px}
#tcgBenchModal .tqb-zoom canvas{max-width:92%;max-height:62%;border-radius:12px;border:1px solid #3B4B66;image-rendering:auto}
#tcgBenchModal .tqb-optics-modes{display:flex;gap:6px;padding:0 12px 8px}
#tcgBenchModal .tqb-optics-modes button{flex:1;min-height:40px;border-radius:10px;border:1px solid var(--tqb-line);background:#141B27;color:var(--tqb-muted);font-size:11.5px;font-weight:800}
#tcgBenchModal .tqb-optics-modes button.on{border-color:var(--tqb-cyan);color:var(--tqb-cyan);background:rgba(56,189,248,.1)}
#tcgBenchModal .tqb-check{padding:12px;display:flex;flex-direction:column;gap:10px;overflow-y:auto}
#tcgBenchModal .tqb-q{background:#131926;border:1px solid var(--tqb-line);border-radius:12px;padding:10px 12px}
#tcgBenchModal .tqb-q .q-title{font-size:12.5px;font-weight:800;margin-bottom:8px}
#tcgBenchModal .tqb-q .q-opts{display:flex;gap:6px}
#tcgBenchModal .tqb-q .q-opts button{flex:1;min-height:42px;border-radius:9px;border:1px solid var(--tqb-line);background:#0F1420;color:var(--tqb-muted);font-size:11.5px;font-weight:700;padding:4px}
#tcgBenchModal .tqb-q .q-opts button.on{border-color:var(--tqb-gold);color:var(--tqb-gold);background:rgba(234,179,8,.1)}
#tcgBenchModal .tqb-q .q-opts button.on.good{border-color:#34D399;color:#34D399;background:rgba(52,211,153,.08)}
/* Phase 4 — verdict */
#tcgBenchModal .tqb-tabs{display:flex;gap:5px;padding:10px 12px 0}
#tcgBenchModal .tqb-tab{flex:1;min-height:42px;border-radius:10px;border:1px solid var(--tqb-line);background:#141B27;color:var(--tqb-muted);font-size:12px;font-weight:800}
#tcgBenchModal .tqb-tab.on{border-color:var(--tqb-gold);color:var(--tqb-gold);background:rgba(234,179,8,.1)}
#tcgBenchModal .tqb-slab-tilt{perspective:900px;margin:6px auto;max-width:280px}
#tcgBenchModal .tqb-slab-tilt .tq-slab-acrylic{transition:transform .12s ease;transform-style:preserve-3d}
#tcgBenchModal .tqb-card{background:#131926;border:1px solid var(--tqb-line);border-radius:13px;padding:12px 14px;margin-bottom:10px}
#tcgBenchModal .tqb-verdict-head{display:flex;align-items:center;gap:12px;margin-bottom:10px}
#tcgBenchModal .tqb-verdict-grade{font-size:26px;font-weight:900;color:var(--tqb-gold)}
#tcgBenchModal input[type=number]{width:100%;min-height:42px;border-radius:9px;border:1px solid var(--tqb-line);background:#0F1420;color:#E6EBF4;padding:6px 10px;font-size:14px}
#tcgBenchModal .tqb-fields{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
#tcgBenchModal .tqb-fields label{font-size:10.5px;font-weight:800;color:var(--tqb-muted);text-transform:uppercase;letter-spacing:.5px}
@media (prefers-reduced-motion: reduce){
  #tcgBenchModal .tqb-pass-img.raw,#tcgBenchModal .tqb-slab-tilt .tq-slab-acrylic{transition:none!important}
}
`;
  document.head.appendChild(s);
}

/* ============================== UTILITAIRES ============================== */
function decodeImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('image illisible'));
    img.src = src;
  });
}

function loadFilePreview(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => res({img, url});
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('photo illisible')); };
    img.src = url;
  });
}

// Meme algorithme que qualityMetrics() de tcg_grading.js, applique a la photo brute
// (approximation honnete : l'echelle est identique mais mesuree hors redressement).
function preflightMetrics(img) {
  const maxDim = 640;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(32, Math.round(img.naturalWidth * scale));
  const h = Math.max(32, Math.round(img.naturalHeight * scale));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', {willReadFrequently: true});
  ctx.drawImage(img, 0, 0, w, h);
  let d;
  try { d = ctx.getImageData(0, 0, w, h).data; } catch (e) { return null; }
  const lum = (x, y) => { const i = (y * w + x) * 4; return 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; };
  const vals = [];
  let lap = 0, lap2 = 0, n = 0, bright = 0, total = 0;
  const step = (w > 480 || h > 640) ? 3 : 2;
  for (let y = Math.round(h * 0.08); y < h * 0.92; y += step) {
    for (let x = Math.round(w * 0.08); x < w * 0.92; x += step) {
      total++;
      const k = (y * w + x) * 4;
      if (d[k] > 248 && d[k + 1] > 248 && d[k + 2] > 248) { bright++; continue; }
      const c = lum(x, y);
      const v = 4 * c - lum(x - 1, y) - lum(x + 1, y) - lum(x, y - 1) - lum(x, y + 1);
      vals.push(Math.abs(v));
      lap += v; lap2 += v * v; n++;
    }
  }
  const variance = n > 20 ? Math.max(0, lap2 / n - (lap / n) ** 2) : 0;
  vals.sort((a, b) => a - b);
  const p88 = vals.length ? vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.88))] : 0;
  return {
    width: img.naturalWidth,
    height: img.naturalHeight,
    sharpness: Math.round(Math.max(variance, p88 * 1.25) * 10) / 10,
    glare_pct: Math.round(1000 * bright / Math.max(1, total)) / 10
  };
}

function sideRec(side) {
  const g = G();
  return (g && g.getSideRecord) ? g.getSideRecord(side) : null;
}

function reportPill() {
  const rep = st.report || (G() && G().getCurrentReport ? G().getCurrentReport() : null);
  if (!rep || !rep.grade) return '';
  return `<span class="tqb-grade-pill tqb-mono">${esc(fmtHalf(rep.grade.low))}–${esc(fmtHalf(rep.grade.high))} · ${esc(fmtHalf(rep.grade.central))}/10</span>`;
}

function refreshReport() {
  const g = G();
  st.report = (g && g.getCurrentReport) ? g.getCurrentReport() : null;
  const pill = $('tqbGradePill');
  if (pill) pill.innerHTML = reportPill();
}

async function ensureWarpedDecoded(side) {
  if (st.warpedCv[side]) return st.warpedCv[side];
  const rec = sideRec(side);
  if (!rec || !rec.dataUrl) { trace('noRec:' + side); return null; }
  try {
    const img = await decodeImage(rec.dataUrl);
    st.warpedImg[side] = img;
    const cv = document.createElement('canvas');
    cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    const ctx = cv.getContext('2d', {willReadFrequently: true});
    ctx.drawImage(img, 0, 0);
    st.warpedCv[side] = cv;
    try { st.warpedPx[side] = ctx.getImageData(0, 0, cv.width, cv.height); } catch (e) { st.warpedPx[side] = null; }
    trace('decoded:' + side + ':' + cv.width + 'x' + cv.height);
    return cv;
  } catch (e) { st.decodeErr = String(e && e.message || e); trace('err:' + side + ':' + st.decodeErr); return null; }
}

// merge min*0.65 + avg*0.35 comme computeFullReport (sous-notes par pilier)
function autoPillarScore(key) {
  const f = sideRec('front'), b = sideRec('back');
  const fv = f && f.subgrades && f.subgrades[key] ? f.subgrades[key].score : (f ? f[key] : null);
  const bv = b && b.cut_ok && b.subgrades && b.subgrades[key] ? b.subgrades[key].score : (b && b.cut_ok ? b[key] : null);
  if (fv != null && bv != null) return Math.round(2 * (Math.min(fv, bv) * 0.65 + ((fv + bv) / 2) * 0.35)) / 2;
  return fv ?? bv ?? 8.5;
}

/* ============================== MONTAGE ============================== */
function ensureModal() {
  let m = $('tcgBenchModal');
  if (m) return m;
  injectStyles();
  m = document.createElement('div');
  m.id = 'tcgBenchModal';
  m.addEventListener('click', e => {
    if (e.target && e.target.closest && e.target.closest('#tqbCloseBtn')) close();
  });
  document.body.appendChild(m);
  return m;
}

function topbarHtml() {
  const order = ['acquire', 'pass', 'inspect', 'verdict'];
  const idx = order.indexOf(st.phase);
  const dots = order.map((k, i) => `<span class="tqb-step-dot ${i === idx ? 'on' : (i < idx ? 'done' : '')}"></span>`).join('');
  return `
    <div class="tqb-top">
      <span class="tqb-top-title">Banc d'Expertise</span>
      <span id="tqbGradePill" style="margin-left:auto">${reportPill()}</span>
      <div class="tqb-steps">${dots}</div>
      <button type="button" class="tqb-close" id="tqbCloseBtn" aria-label="Fermer">✕</button>
    </div>`;
}

function render() {
  const m = ensureModal();
  if (st.phase === 'acquire') renderAcquire(m);
  else if (st.phase === 'pass') renderPass(m);
  else if (st.phase === 'inspect') renderInspect(m);
  else if (st.phase === 'verdict') renderVerdict(m);
}

/* ============================== PHASE 1 — ACQUISITION ============================== */
function gaugeHtml(label, val, sub, level) {
  return `<div class="tqb-gauge ${level}"><div class="g-label">${esc(label)}</div><div class="g-val tqb-mono">${esc(val)}</div><div class="g-sub">${esc(sub)}</div></div>`;
}

function gaugesFor(side) {
  const pf = st.preflight[side];
  if (!pf) return '';
  const resLvl = pf.width * pf.height >= 480 * 680 ? 'ok' : 'warn';
  const glareLvl = pf.glare_pct <= 1.5 ? 'ok' : (pf.glare_pct <= 3.0 ? 'warn' : 'bad');
  const sharpLvl = pf.sharpness >= 30 ? 'ok' : (pf.sharpness >= 15 ? 'warn' : 'bad');
  return `<div class="tqb-gauges">
    ${gaugeHtml('Résolution', `${pf.width}×${pf.height}`, 'pixels photo', resLvl)}
    ${gaugeHtml('Reflets', fmtNum(pf.glare_pct, 1) + ' %', glareLvl === 'ok' ? 'maîtrisés' : 'lumière diffuse requise', glareLvl)}
    ${gaugeHtml('Netteté', fmtNum(pf.sharpness, 0), sharpLvl === 'ok' ? 'indice Laplacien' : 'stabilisez la mise au point', sharpLvl)}
  </div>`;
}

function renderAcquire(m) {
  const side = st.acquireSide;
  const sideLbl = side === 'front' ? 'RECTO' : 'VERSO';
  const hasFront = Boolean(st.previews.front || (G() && G().getRaw && G().getRaw('front')));
  const hasBack = Boolean(st.previews.back || (G() && G().getRaw && G().getRaw('back')));
  const prev = previewUrlFor(side);
  const warnMsg = st.preflight[side] && (st.preflight[side].sharpness < 15 || st.preflight[side].glare_pct > 3.0)
    ? `<div class="tqb-card" style="border-color:#7C3A1D;background:rgba(248,113,113,.06);margin:12px auto 0;width:min(340px,86vw);padding:9px 12px">
         <span style="font-size:11.5px;color:#FBBF24;font-weight:700">Photo exploitable mais fragile : reprenez-la sans flash direct, carte à plat sur fond mat sombre.</span>
       </div>` : '';
  m.innerHTML = `
    ${topbarHtml()}
    <div class="tqb-scroll">
      <div style="text-align:center;margin-top:4px">
        <div class="tqb-eyebrow">Phase 1 · Acquisition</div>
        <div style="font-size:15px;font-weight:800;margin-top:3px">Déposez la carte sur le plateau</div>
        <div class="tqb-muted" style="font-size:11.5px;margin-top:3px">Photo nette, lumière diffuse, carte à plat — jauges mesurées avant l'analyse.</div>
      </div>
      <div class="tqb-side-tabs">
        <button type="button" class="tqb-side-tab ${side === 'front' ? 'on' : ''} ${hasFront ? 'ready' : ''}" data-tside="front">${hasFront ? '● ' : ''}RECTO</button>
        <button type="button" class="tqb-side-tab ${side === 'back' ? 'on' : ''} ${hasBack ? 'ready' : ''}" data-tside="back">${hasBack ? '● ' : ''}VERSO · OPTIONNEL</button>
      </div>
      <div class="tqb-plate ${prev ? 'loaded' : ''}" id="tqbPlate">
        <span class="tqb-ruler tqb-ruler-x"></span><span class="tqb-ruler tqb-ruler-x tqb-ruler-xb"></span>
        <span class="tqb-ruler tqb-ruler-y"></span><span class="tqb-ruler tqb-ruler-y tqb-ruler-yr"></span>
        ${prev ? `<img src="${prev}" alt="Aperçu ${sideLbl}">` : `<div class="tqb-plate-hint">Cadre ${sideLbl}<br>63 × 88 mm<br><span style="font-size:10.5px">Touchez le plateau ou utilisez les boutons ci-dessous</span></div>`}
      </div>
      ${gaugesFor(side)}
      ${warnMsg}
      <div class="flex" style="gap:8px;margin:14px auto 0;width:min(340px,86vw)">
        <button type="button" class="tqb-btn" id="tqbCamBtn" style="flex:1">${icon('scan')} Photographier</button>
        <button type="button" class="tqb-btn" id="tqbFileBtn" style="flex:1">Importer une image</button>
      </div>
    </div>
    <div class="tqb-bottom">
      <button type="button" class="tqb-btn ghost" id="tqbSwapSide">${side === 'front' ? 'Verso →' : '← Recto'}</button>
      <button type="button" class="tqb-btn primary" id="tqbGoPass" style="flex:1" ${hasFront ? '' : 'disabled'}>
        ${hasFront && hasBack ? 'Lancer la passe optique' : 'Analyser le Recto seul'}
      </button>
    </div>
    <input type="file" id="tqbCamInput" accept="image/*" capture="environment" hidden>
    <input type="file" id="tqbFileInput" accept="image/*" hidden>
  `;
  m.querySelectorAll('[data-tside]').forEach(b => { b.onclick = () => { st.acquireSide = b.dataset.tside; render(); }; });
  $('tqbSwapSide').onclick = () => { st.acquireSide = side === 'front' ? 'back' : 'front'; render(); };
  $('tqbCamBtn').onclick = () => $('tqbCamInput').click();
  $('tqbFileBtn').onclick = () => $('tqbFileInput').click();
  $('tqbPlate').onclick = () => $('tqbFileInput').click();
  const onFile = async e => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    await stagePhoto(st.acquireSide, f);
  };
  $('tqbCamInput').onchange = onFile;
  $('tqbFileInput').onchange = onFile;
  $('tqbGoPass').onclick = () => startPass();
  ensurePreflight(side);
}

function previewUrlFor(side) {
  return st.previews[side] || (G() && G().getRaw ? G().getRaw(side) : null);
}

// Jauges pré-vol calculees a la volee quand la photo vient du flux classique (getRaw)
async function ensurePreflight(side) {
  const url = previewUrlFor(side);
  if (!url || st.preflight[side] || st.pfBusy[side] === url) return;
  st.pfBusy[side] = url;
  try {
    const img = await decodeImage(url);
    if (previewUrlFor(side) !== url || st.preflight[side]) return;
    st.preflight[side] = preflightMetrics(img);
    if (st.phase === 'acquire' && st.acquireSide === side) render();
  } catch (e) {}
}

async function stagePhoto(side, file) {
  try {
    const {img, url} = await loadFilePreview(file);
    st.preflight[side] = preflightMetrics(img);
    st.previews[side] = url;
    const handler = side === 'front' ? window.handleFrontScan : window.handleBackScan;
    if (typeof handler === 'function') await handler(file);
    else notify('Moteur de gradation indisponible — rechargez l’onglet Gradation.');
    vibrate(12);
    render();
  } catch (e) {
    notify('Photo illisible : ' + (e.message || e));
  }
}

/* ============================== PHASE 2 — PASSE OPTIQUE ============================== */
function passLine(i, text) {
  return `<div class="tqb-pass-line" id="tqbPassLine${i}"><span class="dot"></span><span>${text}</span></div>`;
}

function renderPass(m) {
  const raw = G() && G().getRaw ? (G().getRaw('front') || '') : '';
  m.innerHTML = `
    ${topbarHtml()}
    <div class="tqb-main">
      <div class="tqb-pass-stage" id="tqbPassStage">
        ${raw ? `<img class="tqb-pass-img raw" id="tqbPassRaw" src="${raw}" alt="">` : ''}
        <svg class="tqb-pass-svg" id="tqbPassSvg"></svg>
        <div class="tqb-pass-sweep" id="tqbPassSweep" hidden></div>
      </div>
      <div class="tqb-pass-log" id="tqbPassLog">
        ${passLine(0, 'Analyse optique en cours…')}
        ${passLine(1, 'Verrouillage des 4 sommets · redressement 63 × 88 mm')}
        ${passLine(2, 'Profils de bordures · ratios de centrage')}
        ${passLine(3, 'Inspection des 4 coins + liserés périphériques')}
        ${passLine(4, 'Synthèse du verdict')}
      </div>
      <div class="tqb-bottom">
        <button type="button" class="tqb-btn ghost" id="tqbPassSkip" style="flex:1">Passer l'animation</button>
      </div>
    </div>`;
  $('tqbPassSkip').onclick = () => { st.passSkip = true; };
  runPassSequence();
}

function passSetLine(i, cls) {
  const el = $('tqbPassLine' + i);
  if (el) el.className = 'tqb-pass-line ' + cls;
}

function passSvgBounds() {
  const stage = $('tqbPassStage');
  const img = $('tqbPassRaw') || $('tqbPassWarped');
  if (!stage || !img) return null;
  const sr = stage.getBoundingClientRect();
  const ir = img.getBoundingClientRect();
  return {x: ir.left - sr.left, y: ir.top - sr.top, w: ir.width, h: ir.height};
}

async function runPassSequence() {
  st.passSkip = false;
  let rep = null;
  try {
    rep = await G().runScan();
  } catch (e) { rep = null; }
  st.report = rep || (G().getCurrentReport ? G().getCurrentReport() : null);
  const f = sideRec('front');
  passSetLine(0, 'done');
  // Nouvelle analyse terminee : les records sont remplaces et le moteur a remis
  // les sous-notes manuelles a zero -> invalider caches, guides, constats, onglet.
  if (rep) {
    st.warpedCv = {front: null, back: null};
    st.warpedImg = {front: null, back: null};
    st.warpedPx = {front: null, back: null};
    st.guides = {front: null, back: null};
    st.checklist = {scratches: null, crease: null, edges: null};
    st.checklistApplied = {};
    st.verdictTab = 'verdict';
  }
  // Analyse impossible (aucun record produit) : retour a l'acquisition au lieu
  // d'une table d'inspection vide.
  if (!f || !f.dataUrl) {
    st.phase = 'acquire';
    render();
    notify("Analyse optique impossible — reprenez la photo Recto puis relancez la passe.");
    return;
  }
  if (!st.report || st.passSkip || reducedMotion()) {
    enterInspect();
    return;
  }
  await ensureWarpedDecoded('front');
  await ensureWarpedDecoded('back');

  // Etape 1 : sommets sur la photo brute
  const quad = f.quad;
  const b1 = passSvgBounds();
  if (quad && quad.length === 4 && b1) {
    const svg = $('tqbPassSvg');
    if (svg) {
      svg.setAttribute('viewBox', `0 0 ${$('tqbPassStage').clientWidth} ${$('tqbPassStage').clientHeight}`);
      const pts = quad.map(([qx, qy]) => `${b1.x + qx * b1.w},${b1.y + qy * b1.h}`).join(' ');
      svg.innerHTML =
        `<polygon points="${pts}" fill="none" stroke="#38BDF8" stroke-width="1.6" stroke-dasharray="5 4" opacity="0.9"/>` +
        quad.map(([qx, qy], i) => `<circle cx="${b1.x + qx * b1.w}" cy="${b1.y + qy * b1.h}" r="7" fill="rgba(56,189,248,.22)" stroke="#38BDF8" stroke-width="1.6" style="animation:tqbPulse .6s ease ${i * 0.12}s both"/>`).join('');
    }
  }
  passSetLine(1, 'on');
  await sleep(650);
  if (st.passSkip) { enterInspect(); return; }

  // Etape 2 : fondu vers la carte redressee
  const stage = $('tqbPassStage');
  const fCv = st.warpedCv.front;
  if (stage && st.warpedImg.front) {
    const wImg = document.createElement('img');
    wImg.className = 'tqb-pass-img';
    wImg.id = 'tqbPassWarped';
    wImg.src = f.dataUrl;
    stage.appendChild(wImg);
    const rawEl = $('tqbPassRaw');
    if (rawEl) rawEl.style.opacity = '0';
  }
  passSetLine(1, 'done');
  passSetLine(2, 'on');
  await sleep(560);
  if (st.passSkip) { enterInspect(); return; }

  // Etape 3 : axes de bordure + ratios mesures
  const svg = $('tqbPassSvg');
  const b2 = passSvgBounds();
  if (svg && b2 && f.guides) {
    const gd = f.guides;
    const lx = b2.x + gd.left * b2.w, rx = b2.x + b2.w - gd.right * b2.w;
    const ty = b2.y + gd.top * b2.h, by = b2.y + b2.h - gd.bottom * b2.h;
    svg.innerHTML = `
      <line x1="${lx}" y1="${b2.y}" x2="${lx}" y2="${b2.y + b2.h}" stroke="#38BDF8" stroke-width="1.5" opacity="0.95"/>
      <line x1="${rx}" y1="${b2.y}" x2="${rx}" y2="${b2.y + b2.h}" stroke="#38BDF8" stroke-width="1.5" opacity="0.95"/>
      <line x1="${b2.x}" y1="${ty}" x2="${b2.x + b2.w}" y2="${ty}" stroke="#38BDF8" stroke-width="1.5" opacity="0.95"/>
      <line x1="${b2.x}" y1="${by}" x2="${b2.x + b2.w}" y2="${by}" stroke="#38BDF8" stroke-width="1.5" opacity="0.95"/>
      <text x="${lx + 5}" y="${b2.y + 16}" fill="#EAB308" font-size="11" font-weight="800" font-family="monospace">G/D ${esc(f.lr_short || '')}</text>
      <text x="${b2.x + 6}" y="${ty - 6}" fill="#EAB308" font-size="11" font-weight="800" font-family="monospace">H/B ${esc(f.tb_short || '')}</text>`;
  }
  await sleep(640);
  if (st.passSkip) { enterInspect(); return; }

  // Etape 4 : ciblage des 4 sommets + pastilles score
  passSetLine(2, 'done');
  passSetLine(3, 'on');
  if (svg && b2 && f.corners_map) {
    const pos = {TL: [b2.x + 14, b2.y + 14], TR: [b2.x + b2.w - 14, b2.y + 14], BL: [b2.x + 14, b2.y + b2.h - 14], BR: [b2.x + b2.w - 14, b2.y + b2.h - 14]};
    svg.innerHTML += Object.entries(pos).map(([k, [px, py]], i) => {
      const sc = f.corners_map[k];
      const col = sc >= 9 ? '#34D399' : (sc >= 7.5 ? '#FBBF24' : '#F87171');
      return `<circle cx="${px}" cy="${py}" r="11" fill="rgba(10,14,21,.72)" stroke="${col}" stroke-width="1.8"/>
              <text x="${px}" y="${py + 3.5}" text-anchor="middle" fill="${col}" font-size="9" font-weight="800" font-family="monospace">${esc(fmtHalf(sc ?? 0))}</text>`;
    }).join('');
  }
  await sleep(620);
  if (st.passSkip) { enterInspect(); return; }

  // Etape 5 : balayage + synthese
  passSetLine(3, 'done');
  passSetLine(4, 'on');
  const sweep = $('tqbPassSweep');
  if (sweep && stage) {
    sweep.hidden = false;
    sweep.animate([{transform: 'translateY(0)'}, {transform: `translateY(${stage.clientHeight + 160}px)`}], {duration: 620, easing: 'ease-in-out'});
  }
  await sleep(680);
  passSetLine(4, 'done');
  await sleep(320);
  enterInspect();
}

/* ============================== PHASE 3 — INSPECTION ============================== */
const LENSES = [
  ['caliper', 'Centrage', 'Pied à coulisse'],
  ['microscope', 'Coins', 'Microscope ×4'],
  ['optics', 'Optique', 'Filtres'],
  ['physical', 'Physique', 'Contrôle 45°']
];

function lensIcon(k) {
  return {caliper: icon('scale'), microscope: icon('search'), optics: icon('scan'), physical: icon('check')}[k] || '';
}

function renderInspect(m) {
  const f = sideRec('front'), b = sideRec('back');
  if (!st.report && G() && G().getCurrentReport) st.report = G().getCurrentReport();
  const hasBack = Boolean(b && b.cut_ok);
  if (st.side === 'back' && !hasBack) st.side = 'front';
  if (st.microFace === 'back' && !hasBack) st.microFace = 'front';
  const faceSel = st.lens === 'microscope' ? st.microFace : st.side;
  m.innerHTML = `
    ${topbarHtml()}
    <div class="tqb-main">
      <div class="spread" style="padding:8px 14px 0;align-items:center">
        <span class="tqb-eyebrow">Phase 3 · Table d'Inspection</span>
        <div class="tqb-face">
          <button type="button" data-face="front" class="${faceSel === 'front' ? 'on' : ''}">RECTO</button>
          <button type="button" data-face="back" class="${faceSel === 'back' ? 'on' : ''}" ${hasBack ? '' : 'disabled'}>VERSO</button>
        </div>
      </div>
      <div class="tqb-stage" id="tqbStage">
        <canvas id="tqbStageCanvas"></canvas>
        <div class="tqb-loupe" id="tqbLoupe" hidden><canvas id="tqbLoupeCanvas" width="118" height="118" style="width:118px;height:118px"></canvas><span class="tqb-loupe-cross"></span></div>
        <div class="tqb-micro-grid" id="tqbMicroGrid" hidden></div>
        <div class="tqb-zoom" id="tqbZoom" hidden></div>
        <div class="tqb-check" id="tqbChecklist" hidden style="position:absolute;inset:0;z-index:4;background:#0D1017"></div>
      </div>
      <div class="tqb-optics-modes" id="tqbOpticsModes" hidden>
        <button type="button" data-omode="natural">Naturel</button>
        <button type="button" data-omode="whitening">Blanchiment</button>
        <button type="button" data-omode="contours">Contours</button>
      </div>
      <div class="tqb-hud tqb-mono" id="tqbHud"></div>
      <div class="tqb-findings" id="tqbFindings" hidden></div>
      <div class="tqb-lenses">
        ${LENSES.map(([k, lbl]) => `<button type="button" class="tqb-lens ${st.lens === k ? 'on' : ''}" data-lens="${k}">${lensIcon(k)}${lbl}</button>`).join('')}
      </div>
      <div class="tqb-bottom">
        <button type="button" class="tqb-btn ghost" id="tqbBackAcquire">Photos</button>
        <button type="button" class="tqb-btn gold" id="tqbGoVerdict" style="flex:1">${icon('grading')} Voir le verdict</button>
      </div>
    </div>`;
  m.querySelectorAll('[data-face]').forEach(btn => {
    btn.onclick = () => {
      if (st.lens === 'microscope') st.microFace = btn.dataset.face;
      else st.side = btn.dataset.face;
      renderInspect(m);
    };
  });
  m.querySelectorAll('[data-lens]').forEach(btn => {
    btn.onclick = () => { st.lens = btn.dataset.lens; renderInspect(m); };
  });
  $('tqbBackAcquire').onclick = () => { st.phase = 'acquire'; render(); };
  $('tqbGoVerdict').onclick = () => enterVerdict();

  // decode l'image warped de la face concernee puis active la lentille.
  // Microscope/physique n'ont pas besoin des pixels pour leurs cellules/textes :
  // on les monte tout de suite, puis on re-remplit une fois le decode termine.
  const wanted = st.lens === 'microscope' ? st.microFace : st.side;
  const enter = () => {
    if (!st.open) return;
    if (st.lens === 'caliper') enterCaliper();
    else if (st.lens === 'microscope') enterMicroscope();
    else if (st.lens === 'optics') enterOptics();
    else if (st.lens === 'physical') enterPhysical();
  };
  if (st.lens === 'microscope' || st.lens === 'physical') enter();
  ensureWarpedDecoded(wanted).then(enter);
}

function clearStageCanvas() {
  const cv = $('tqbStageCanvas');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#0A0E15';
  ctx.fillRect(0, 0, cv.width || 1, cv.height || 1);
}

// Retire les gestes du pied a coulisse quand on bascule sur une autre lentille
function clearStageInteractions() {
  const cv = $('tqbStageCanvas');
  if (cv) {
    cv.onpointerdown = cv.onpointermove = cv.onpointerup = cv.onpointercancel = null;
    cv.style.touchAction = '';
  }
  const loupe = $('tqbLoupe');
  if (loupe) loupe.hidden = true;
  st.drag = null;
}

function stageDims() {
  const cv = $('tqbStageCanvas');
  const imgCv = st.warpedCv[st.side];
  if (!cv || !imgCv) return null;
  const stage = $('tqbStage');
  const W = stage.clientWidth, H = stage.clientHeight;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const s = Math.min(W / imgCv.width, H / imgCv.height);
  const dw = imgCv.width * s, dh = imgCv.height * s;
  return {x: (W - dw) / 2, y: (H - dh) / 2, w: dw, h: dh, cv, imgCv};
}

function drawWarpedBase(ctx, r) {
  ctx.fillStyle = '#0A0E15';
  ctx.fillRect(0, 0, r.cv.width, r.cv.height);
  ctx.drawImage(r.imgCv, r.x, r.y, r.w, r.h);
}

/* ---------- Lentille 1 : pied a coulisse tactile ---------- */
function enterCaliper() {
  const rec = sideRec(st.side);
  if (!rec) { $('tqbHud').textContent = 'Analysez d\'abord cette face.'; return; }
  const src = rec.guides || rec.default_guides || {left: 0.055, right: 0.055, top: 0.052, bottom: 0.052};
  st.guides[st.side] = {...src};
  st.caliperLastBucket = null;
  drawCaliper();
  requestAnimationFrame(() => { if (st.lens === 'caliper' && !st.drag) drawCaliper(); });
  updateCaliperHud();
  const cv = $('tqbStageCanvas');
  cv.style.touchAction = 'none';
  cv.onpointerdown = caliperDown;
  cv.onpointermove = caliperMove;
  cv.onpointerup = cv.onpointercancel = caliperUp;
}

function guideLines(r, g) {
  return {
    left:   {x: r.x + g.left * r.w, y1: r.y, y2: r.y + r.h, vertical: true},
    right:  {x: r.x + r.w - g.right * r.w, y1: r.y, y2: r.y + r.h, vertical: true},
    top:    {y: r.y + g.top * r.h, x1: r.x, x2: r.x + r.w, vertical: false},
    bottom: {y: r.y + r.h - g.bottom * r.h, x1: r.x, x2: r.x + r.w, vertical: false}
  };
}

function drawCaliper() {
  const r = stageDims();
  if (!r) return;
  const ctx = r.cv.getContext('2d');
  drawWarpedBase(ctx, r);
  const g = st.guides[st.side];
  if (!g) return;
  const L = guideLines(r, g);
  ctx.save();
  ctx.strokeStyle = 'rgba(56,189,248,.95)';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(L.left.x, L.left.y1); ctx.lineTo(L.left.x, L.left.y2);
  ctx.moveTo(L.right.x, L.right.y1); ctx.lineTo(L.right.x, L.right.y2);
  ctx.moveTo(L.top.x1, L.top.y); ctx.lineTo(L.top.x2, L.top.y);
  ctx.moveTo(L.bottom.x1, L.bottom.y); ctx.lineTo(L.bottom.x2, L.bottom.y);
  ctx.stroke();
  ctx.setLineDash([]);
  // poignees tactiles
  ctx.fillStyle = 'rgba(56,189,248,.9)';
  const handles = [
    [L.left.x, r.y + r.h / 2], [L.right.x, r.y + r.h / 2],
    [r.x + r.w / 2, L.top.y], [r.x + r.w / 2, L.bottom.y]
  ];
  handles.forEach(([hx, hy]) => {
    ctx.beginPath(); ctx.arc(hx, hy, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#07131D';
    ctx.beginPath(); ctx.arc(hx, hy, 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(56,189,248,.9)';
  });
  ctx.restore();
}

function caliperPos(e) {
  const cv = $('tqbStageCanvas');
  const rect = cv.getBoundingClientRect();
  return {x: e.clientX - rect.left, y: e.clientY - rect.top};
}

function caliperDown(e) {
  const r = stageDims();
  const g = st.guides[st.side];
  if (!r || !g) return;
  const p = caliperPos(e);
  const L = guideLines(r, g);
  let best = null, bestD = 30;
  Object.entries(L).forEach(([k, ln]) => {
    const d = ln.vertical ? Math.abs(p.x - ln.x) : Math.abs(p.y - ln.y);
    const inRange = ln.vertical ? (p.y >= ln.y1 - 20 && p.y <= ln.y2 + 20) : (p.x >= ln.x1 - 20 && p.x <= ln.x2 + 20);
    if (inRange && d < bestD) { best = k; bestD = d; }
  });
  if (!best) return;
  st.drag = {line: best};
  e.target.setPointerCapture && e.target.setPointerCapture(e.pointerId);
  vibrate(8);
  e.preventDefault();
}

function caliperMove(e) {
  if (!st.drag) return;
  const r = stageDims();
  const g = st.guides[st.side];
  if (!r || !g) return;
  const p = caliperPos(e);
  const k = st.drag.line;
  if (k === 'left') g.left = clamp((p.x - r.x) / r.w, 0.012, 0.25);
  else if (k === 'right') g.right = clamp((r.x + r.w - p.x) / r.w, 0.012, 0.25);
  else if (k === 'top') g.top = clamp((p.y - r.y) / r.h, 0.012, 0.25);
  else if (k === 'bottom') g.bottom = clamp((r.y + r.h - p.y) / r.h, 0.012, 0.25);
  drawCaliper();
  updateCaliperHud();
  drawLoupe(p.x, p.y);
  // retour haptique au franchissement 50/50, 52/48, 55/45, 60/40
  const pct = Math.round(100 * g.left / Math.max(0.005, g.left + g.right));
  const bucket = Math.abs(pct - 50) <= 1 ? '50' : (Math.abs(pct - 53) <= 1 ? '52' : (Math.abs(pct - 55) <= 1 ? '55' : (Math.abs(pct - 60) <= 1 ? '60' : null)));
  if (bucket && bucket !== st.caliperLastBucket) { vibrate(8); st.caliperLastBucket = bucket; }
  // application live (throttle ~90ms) -> note recalculee en direct
  const now = performance.now();
  if (now - st.caliperLastApply > 90) {
    st.caliperLastApply = now;
    applyCaliperNow();
  }
  e.preventDefault();
}

function caliperUp() {
  if (!st.drag) return;
  st.drag = null;
  const loupe = $('tqbLoupe');
  if (loupe) loupe.hidden = true;
  applyCaliperNow();
  vibrate(14);
}

function applyCaliperNow() {
  const g = G();
  if (!g || !g.applyCaliper || !st.guides[st.side]) return;
  const rep = g.applyCaliper(st.side, st.guides[st.side]);
  if (rep) {
    st.report = rep;
    refreshReport();
  }
}

function drawLoupe(px, py) {
  const r = stageDims();
  const loupe = $('tqbLoupe'), lc = $('tqbLoupeCanvas');
  if (!r || !loupe || !lc) return;
  const imgCv = st.warpedCv[st.side];
  const Z = 3, R = 59;
  // position source sur l'image warped
  const sx = (px - r.x) / r.w * imgCv.width;
  const sy = (py - r.y) / r.h * imgCv.height;
  if (sx < 0 || sy < 0 || sx > imgCv.width || sy > imgCv.height) { loupe.hidden = true; return; }
  loupe.hidden = false;
  const stage = $('tqbStage');
  const lx = clamp(px - R, 0, stage.clientWidth - 2 * R);
  const ly = clamp(py - 2 * R - 34, 0, stage.clientHeight - 2 * R);
  loupe.style.left = lx + 'px';
  loupe.style.top = ly + 'px';
  const ctx = lc.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 118, 118);
  const srcR = R / Z;
  ctx.save();
  ctx.beginPath(); ctx.arc(R, R, R - 1, 0, Math.PI * 2); ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(imgCv, sx - srcR, sy - srcR, srcR * 2, srcR * 2, 0, 0, 118, 118);
  ctx.restore();
}

function updateCaliperHud() {
  const hud = $('tqbHud');
  const g = st.guides[st.side];
  if (!hud || !g) return;
  const lrPct = Math.round(100 * g.left / Math.max(0.005, g.left + g.right));
  const tbPct = Math.round(100 * g.top / Math.max(0.005, g.top + g.bottom));
  const gMm = g.left * CARD_W_MM, dMm = g.right * CARD_W_MM;
  const hMm = g.top * CARD_H_MM, bMm = g.bottom * CARD_H_MM;
  const worst = Math.max(Math.abs(lrPct - 50), Math.abs(tbPct - 50));
  const hit = th => worst <= (th - 50) + 0.5;
  hud.innerHTML = `
    <div><b>G</b> ${fmtNum(gMm)} mm · <b>D</b> ${fmtNum(dMm)} mm → <b>${lrPct}/${100 - lrPct}</b> &nbsp;|&nbsp; <b>H</b> ${fmtNum(hMm)} mm · <b>B</b> ${fmtNum(bMm)} mm → <b>${tbPct}/${100 - tbPct}</b></div>
    <div class="tqb-thr">
      <span class="${hit(52) ? 'hit' : ''}">≤ 52/48</span>
      <span class="${hit(55) ? 'hit' : ''}">≤ 55/45</span>
      <span class="${hit(60) ? 'hit' : ''}">≤ 60/40</span>
      <span class="${worst > 10 ? 'hit' : ''}" style="border-color:#F87171;color:#F87171">> 60/40</span>
    </div>`;
}

/* ---------- Lentille 2 : microscope coins ---------- */
function enterMicroscope() {
  clearStageCanvas();
  clearStageInteractions();
  const grid = $('tqbMicroGrid');
  if (grid) grid.hidden = false;
  renderMicroGrid();
  const face = st.microFace;
  const hasBack = Boolean(sideRec('back') && sideRec('back').cut_ok);
  const findings = $('tqbFindings');
  findings.hidden = false;
  findings.innerHTML = `
    <div style="width:100%;font-size:11px;color:var(--tqb-muted);margin-bottom:2px">Constat rapide — applique à la sous-note <b style="color:#E6EBF4">Coins</b> :</div>
    ${[['auto', 'Mesure optique (auto)'], [9.0, 'Micro-point blanc · ~9/10'], [7.5, 'Blanchiment léger · ~7,5/10'], [6.0, 'Coin émoussé · ~6/10']].map(([v, lbl]) => {
      const cur = G() && G().getManualSubgrades ? G().getManualSubgrades() : null;
      const on = (v === 'auto' && !(cur && cur.corners != null)) || (v !== 'auto' && cur && cur.corners === v);
      return `<button type="button" data-finding="${v}" class="${on ? 'on' : ''}">${lbl}</button>`;
    }).join('')}`;
  findings.querySelectorAll('[data-finding]').forEach(btn => {
    btn.onclick = () => {
      const v = btn.dataset.finding;
      const rep = G().setManualSubgrade('corners', v === 'auto' ? null : Number(v));
      if (rep) { st.report = rep; refreshReport(); }
      vibrate(10);
      renderInspect($('tcgBenchModal'));
    };
  });
  const hud = $('tqbHud');
  const rec = sideRec(face);
  if (hud && rec) {
    const map = rec.corners_map || {};
    const wh = rec.whitening_indicators || {};
    hud.innerHTML = `Coins ${face === 'front' ? 'Recto' : 'Verso'} — ` +
      Object.keys(CORNER_LABELS).map(k => `<b>${CORNER_LABELS[k]}</b> ${fmtHalf(map[k] ?? '—')}${wh[k] != null ? ` <span class="tqb-muted">(${fmtNum(wh[k], 1)}% px clairs)</span>` : ''}`).join(' · ');
  }
}

function renderMicroGrid() {
  const grid = $('tqbMicroGrid');
  const face = st.microFace;
  const rec = sideRec(face);
  if (!grid || !rec) return;
  const imgCv = st.warpedCv[face];
  const cfg = G() && G().getUniverseConfig ? G().getUniverseConfig(rec.game || 'Pokemon') : null;
  const pwPct = cfg ? cfg.cornerWidthPct : 0.16;
  const phPct = cfg ? cfg.cornerHeightPct : 0.13;
  grid.innerHTML = '';
  const pos = {TL: [0, 0], TR: [1, 0], BL: [0, 1], BR: [1, 1]};
  Object.entries(pos).forEach(([key, [rx, ry]]) => {
    const cell = document.createElement('div');
    cell.className = 'tqb-micro-cell';
    const cv = document.createElement('canvas');
    cv.width = 320; cv.height = 320;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 320, 320);
    if (imgCv) {
      const pw = Math.max(36, Math.round(imgCv.width * pwPct));
      const ph = Math.max(36, Math.round(imgCv.height * phPct));
      const sx = rx ? imgCv.width - pw : 0, sy = ry ? imgCv.height - ph : 0;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(imgCv, sx, sy, pw, ph, 0, 0, 320, 320);
    }
    const sc = rec.corners_map ? rec.corners_map[key] : null;
    const col = sc >= 9 ? '#34D399' : (sc >= 7.5 ? '#FBBF24' : '#F87171');
    cell.appendChild(cv);
    cell.insertAdjacentHTML('beforeend',
      `<span class="tqb-micro-tag">${CORNER_LABELS[key]}</span>` +
      (sc != null ? `<span class="tqb-micro-score" style="color:${col}">${esc(fmtHalf(sc))}/10</span>` : ''));
    cell.onclick = () => openCornerZoom(face, key);
    grid.appendChild(cell);
  });
}

function openCornerZoom(face, key) {
  const zoom = $('tqbZoom');
  const rec = sideRec(face);
  const imgCv = st.warpedCv[face];
  if (!zoom || !rec || !imgCv) return;
  const cfg = G() && G().getUniverseConfig ? G().getUniverseConfig(rec.game || 'Pokemon') : null;
  const pw = Math.max(36, Math.round(imgCv.width * (cfg ? cfg.cornerWidthPct : 0.16)));
  const ph = Math.max(36, Math.round(imgCv.height * (cfg ? cfg.cornerHeightPct : 0.13)));
  const rx = (key === 'TR' || key === 'BR') ? 1 : 0, ry = (key === 'BL' || key === 'BR') ? 1 : 0;
  const sx = rx ? imgCv.width - pw : 0, sy = ry ? imgCv.height - ph : 0;
  zoom.hidden = false;
  const sc = rec.corners_map ? rec.corners_map[key] : null;
  const wh = rec.whitening_indicators ? rec.whitening_indicators[key] : null;
  zoom.innerHTML = `
    <canvas id="tqbZoomCanvas" width="480" height="480"></canvas>
    <div class="tqb-mono" style="font-size:13px">Coin <b style="color:var(--tqb-cyan)">${CORNER_LABELS[key]}</b> · ${face === 'front' ? 'Recto' : 'Verso'}${sc != null ? ` · Note <b>${esc(fmtHalf(sc))}/10</b>` : ''}${wh != null ? ` · ${esc(fmtNum(wh, 1))} % pixels clairs` : ''}</div>
    <button type="button" class="tqb-btn" id="tqbZoomClose">Fermer la loupe</button>`;
  const zc = $('tqbZoomCanvas');
  const zctx = zc.getContext('2d');
  zctx.fillStyle = '#000'; zctx.fillRect(0, 0, 480, 480);
  zctx.drawImage(imgCv, sx, sy, pw, ph, 0, 0, 480, 480);
  $('tqbZoomClose').onclick = () => { zoom.hidden = true; };
  zoom.onclick = e => { if (e.target === zoom) zoom.hidden = true; };
}

/* ---------- Lentille 3 : filtres optiques ---------- */
function enterOptics() {
  clearStageInteractions();
  const modes = $('tqbOpticsModes');
  modes.hidden = false;
  modes.querySelectorAll('[data-omode]').forEach(btn => {
    btn.classList.toggle('on', btn.dataset.omode === st.opticsMode);
    btn.onclick = () => { st.opticsMode = btn.dataset.omode; enterOptics(); };
  });
  renderOpticsCanvas();
  requestAnimationFrame(() => { if (st.lens === 'optics') renderOpticsCanvas(); });
  const hud = $('tqbHud');
  const rec = sideRec(st.side);
  if (hud && rec) {
    const ew = rec.edge_wear || {};
    hud.innerHTML = `Usure liserés ${st.side === 'front' ? 'Recto' : 'Verso'} — ` +
      `<b>Haut</b> ${fmtNum(ew.T ?? 0)}% · <b>Bas</b> ${fmtNum(ew.B ?? 0)}% · <b>Gauche</b> ${fmtNum(ew.L ?? 0)}% · <b>Droite</b> ${fmtNum(ew.R ?? 0)}%` +
      `<div class="tqb-muted" style="margin-top:3px;font-size:10.5px">Mode ${st.opticsMode === 'natural' ? 'Naturel' : st.opticsMode === 'whitening' ? 'Contraste blanchiment (points clairs exaltés)' : 'Détection de contours (Sobel)'} · anomalie surface : ${fmtNum(rec.surface_anomaly_pct ?? 0)} %</div>`;
  }
}

function renderOpticsCanvas() {
  const r = stageDims();
  const px = st.warpedPx[st.side];
  if (!r) return;
  const ctx = r.cv.getContext('2d');
  drawWarpedBase(ctx, r);
  if (st.opticsMode === 'natural' || !px) return;
  const out = document.createElement('canvas');
  out.width = px.width; out.height = px.height;
  const octx = out.getContext('2d');
  const src = px.data;
  const dst = octx.createImageData(px.width, px.height);
  const dd = dst.data;
  const w = px.width, h = px.height;
  if (st.opticsMode === 'whitening') {
    for (let i = 0; i < src.length; i += 4) {
      const lum = 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2];
      const v = clamp((lum - 74) * 2.05, 0, 255);
      dd[i] = v * 0.72; dd[i + 1] = v * 0.86; dd[i + 2] = v; dd[i + 3] = 255;
    }
  } else { // contours — Sobel luma
    const lumAt = (x, y) => {
      x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
      const i = (y * w + x) * 4;
      return 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2];
    };
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const gx = -lumAt(x - 1, y - 1) - 2 * lumAt(x - 1, y) - lumAt(x - 1, y + 1) + lumAt(x + 1, y - 1) + 2 * lumAt(x + 1, y) + lumAt(x + 1, y + 1);
        const gy = -lumAt(x - 1, y - 1) - 2 * lumAt(x, y - 1) - lumAt(x + 1, y - 1) + lumAt(x - 1, y + 1) + 2 * lumAt(x, y + 1) + lumAt(x + 1, y + 1);
        const m = clamp(Math.sqrt(gx * gx + gy * gy) * 0.9, 0, 255);
        const i = (y * w + x) * 4;
        dd[i] = m * 0.24; dd[i + 1] = m * 0.75; dd[i + 2] = m; dd[i + 3] = 255;
      }
    }
  }
  octx.putImageData(dst, 0, 0);
  ctx.drawImage(out, r.x, r.y, r.w, r.h);
}

/* ---------- Lentille 4 : controle physique guide ---------- */
const CHECKLIST = [
  {key: 'scratches', title: 'Rayures / print lines visibles sur l\'holo ?', opts: [['none', 'Aucune'], ['light', '1–2 légères'], ['marked', 'Marquées']], pillar: 'surface', caps: {light: 8.5, marked: 6.5}},
  {key: 'crease', title: 'Enfoncement, pli léger ou micro-bosse ?', opts: [['none', 'Aucun'], ['light', 'Léger'], ['marked', 'Visible']], pillar: 'surface', caps: {light: 6.0, marked: 4.5}},
  {key: 'edges', title: 'Écaillage ou séparation de couche sur les tranches ?', opts: [['none', 'Aucun'], ['light', 'Léger'], ['marked', 'Marqué']], pillar: 'edges', caps: {light: 7.5, marked: 5.5}}
];

function enterPhysical() {
  clearStageCanvas();
  clearStageInteractions();
  const hud = $('tqbHud');
  if (hud) hud.innerHTML = '<span class="tqb-muted">Inspection visuelle manuelle — les constats ci-dessus plafonnent la note en temps reel.</span>';
  const box = $('tqbChecklist');
  box.hidden = false;
  box.innerHTML = `
    <div class="tqb-card" style="border-color:rgba(56,189,248,.35);background:rgba(56,189,248,.05)">
      <div class="tqb-eyebrow" style="color:var(--tqb-cyan)">Contrôle physique — ce que l'optique ne voit pas</div>
      <div style="font-size:12.5px;margin-top:5px;line-height:1.5">Inclinez la carte à <b>45°</b> sous une lampe (ou la torche du téléphone) et répondez honnêtement : le moteur plafonne la note en conséquence, avec la raison affichée.</div>
    </div>
    ${CHECKLIST.map(q => `
      <div class="tqb-q">
        <div class="q-title">${q.title}</div>
        <div class="q-opts">${q.opts.map(([v, lbl]) => `<button type="button" data-q="${q.key}" data-v="${v}" class="${st.checklist[q.key] === v ? 'on' : ''} ${v === 'none' ? 'good' : ''}">${lbl}</button>`).join('')}</div>
      </div>`).join('')}
    <div id="tqbPhysEffect" class="tqb-card" style="margin-bottom:0"></div>
    <div class="flex" style="gap:8px">
      <button type="button" class="tqb-btn ghost" id="tqbPhysReset" style="flex:1">Effacer mes constats</button>
    </div>`;
  box.querySelectorAll('[data-q]').forEach(btn => {
    btn.onclick = () => {
      st.checklist[btn.dataset.q] = btn.dataset.v;
      applyChecklist();
      enterPhysical();
    };
  });
  $('tqbPhysReset').onclick = () => {
    st.checklist = {scratches: null, crease: null, edges: null};
    const rep = G().clearManualSubgrades();
    if (rep) { st.report = rep; refreshReport(); }
    enterPhysical();
  };
  updatePhysEffect();
}

function applyChecklist() {
  const g = G();
  if (!g || !g.setManualSubgrade) return;
  const caps = {};
  CHECKLIST.forEach(q => {
    const v = st.checklist[q.key];
    if (v && v !== 'none') {
      const cap = q.caps[v];
      caps[q.pillar] = caps[q.pillar] != null ? Math.min(caps[q.pillar], cap) : cap;
    }
  });
  ['surface', 'edges'].forEach(pillar => {
    if (caps[pillar] != null) {
      g.setManualSubgrade(pillar, Math.min(autoPillarScore(pillar), caps[pillar]));
      st.checklistApplied[pillar] = true;
    } else if (st.checklistApplied[pillar]) {
      g.setManualSubgrade(pillar, null);
      st.checklistApplied[pillar] = false;
    }
  });
  const rep = g.recomputeReport();
  if (rep) { st.report = rep; refreshReport(); }
  vibrate(10);
}

function updatePhysEffect() {
  const el = $('tqbPhysEffect');
  if (!el) return;
  const rep = st.report || (G() && G().getCurrentReport ? G().getCurrentReport() : null);
  const manual = G() && G().getManualSubgrades ? G().getManualSubgrades() : null;
  if (!rep) { el.innerHTML = '<span class="tqb-muted" style="font-size:12px">Lancez d\'abord la passe optique.</span>'; return; }
  const touched = st.checklist.scratches || st.checklist.crease || st.checklist.edges;
  if (!touched) {
    el.innerHTML = '<span class="tqb-muted" style="font-size:12px">Aucun constat saisi — la note reste celle mesurée optiquement.</span>';
    return;
  }
  const parts = [];
  if (manual) Object.entries(manual).forEach(([k, v]) => parts.push(`${{centering: 'Centrage', corners: 'Coins', edges: 'Bords', surface: 'Surface'}[k] || k} ${fmtHalf(v)}/10`));
  el.innerHTML = `
    <div style="font-size:12.5px"><b style="color:var(--tqb-gold)">Effet immédiat :</b> note ${esc(fmtHalf(rep.grade.low))}–${esc(fmtHalf(rep.grade.high))} · centrale <b>${esc(fmtHalf(rep.grade.central))}/10</b></div>
    ${manual ? `<div class="tqb-muted" style="font-size:11px;margin-top:4px">Ajustements manuels actifs : ${parts.join(' · ')}</div>` : ''}
    ${rep.grade.cap_reason ? `<div style="font-size:11.5px;color:#FBBF24;margin-top:4px">${esc(rep.grade.cap_reason)}</div>` : ''}`;
}

/* ============================== PHASE 4 — VERDICT ============================== */
function enterVerdict() {
  st.phase = 'verdict';
  render();
}

function renderVerdict(m) {
  const g = G();
  const rep = st.report || (g && g.getCurrentReport ? g.getCurrentReport() : null);
  const tabs = [['verdict', 'Verdict'], ['arbitrage', 'Arbitrage'], ['certif', 'Certificat']];
  m.innerHTML = `
    ${topbarHtml()}
    <div class="tqb-tabs">
      ${tabs.map(([k, lbl]) => `<button type="button" class="tqb-tab ${st.verdictTab === k ? 'on' : ''}" data-vtab="${k}">${lbl}</button>`).join('')}
    </div>
    <div class="tqb-scroll" id="tqbVerdictBody"></div>
    <div class="tqb-bottom">
      <button type="button" class="tqb-btn ghost" id="tqbBackInspect">← Inspection</button>
      <button type="button" class="tqb-btn" id="tqbFullReport" style="flex:1">Dossier complet</button>
    </div>`;
  m.querySelectorAll('[data-vtab]').forEach(b => { b.onclick = () => { st.verdictTab = b.dataset.vtab; renderVerdict(m); }; });
  $('tqbBackInspect').onclick = () => { st.phase = 'inspect'; render(); };
  $('tqbFullReport').onclick = () => {
    if (g && g.refreshClassicReport) g.refreshClassicReport();
    close();
    const res = $('gradingSlabResult');
    if (res) res.scrollIntoView({behavior: 'smooth', block: 'start'});
  };
  const body = $('tqbVerdictBody');
  if (!rep) {
    body.innerHTML = `<div class="tqb-card"><span class="tqb-muted" style="font-size:12.5px">Aucune analyse disponible — repassez par l'acquisition.</span></div>`;
    return;
  }
  if (st.verdictTab === 'verdict') renderTabVerdict(body, rep);
  else if (st.verdictTab === 'arbitrage') renderTabArbitrage(body, rep);
  else renderTabCertif(body, rep);
}

function renderTabVerdict(body, rep) {
  const g = G();
  const gg = rep.grade || {};
  const slabHtml = (g && g.renderEncapsulatedSlabHtml) ? g.renderEncapsulatedSlabHtml(rep, {idPrefix: 'tqbSlab', allowFlip: true}) : '';
  const radar = (g && g.renderRadarSvg) ? g.renderRadarSvg(rep.subgrades) : '';
  const standards = (g && g.renderDualStandardsComparisonHtml && rep.standards) ? g.renderDualStandardsComparisonHtml(rep.standards) : '';
  const scale = (g && g.renderGradeScale1To10Html) ? g.renderGradeScale1To10Html(gg.low, gg.central, gg.high) : '';
  const notes = (rep.sides && rep.sides.front && rep.sides.front.notes || []).slice(0, 4);
  body.innerHTML = `
    <div class="tqb-verdict-head">
      <div style="flex:1;min-width:0">
        <div class="tqb-eyebrow">Verdict optique</div>
        <div class="tqb-verdict-grade tqb-mono">${esc(fmtHalf(gg.low))}–${esc(fmtHalf(gg.high))} <span style="font-size:15px;font-weight:700;color:var(--tqb-muted)">· ${esc(fmtHalf(gg.central))}/10</span></div>
        ${gg.cap_reason ? `<div style="font-size:11.5px;color:#FBBF24;margin-top:3px">${esc(gg.cap_reason)}</div>` : ''}
      </div>
      <span class="pill mono" style="background:rgba(234,179,8,.12);border:1px solid rgba(234,179,8,.4);color:var(--tqb-gold);font-size:10px">N° ${esc(rep.analysisId || '')}</span>
    </div>
    <div class="tqb-slab-tilt" id="tqbSlabTilt">${slabHtml}</div>
    <div class="tqb-card">${radar}</div>
    ${scale ? `<div class="tqb-card">${scale}</div>` : ''}
    ${standards ? `<div class="tqb-card">${standards}</div>` : ''}
    ${notes.length ? `<div class="tqb-card"><div class="tqb-eyebrow">Constats moteur</div><ul style="margin:7px 0 0;padding-left:16px;font-size:12px;line-height:1.6;color:#C7D0DE">${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></div>` : ''}`;
  // inclinaison du boitier au glissement du doigt
  const tilt = $('tqbSlabTilt');
  const slab = tilt && tilt.querySelector('.tq-slab-acrylic');
  if (tilt && slab && !reducedMotion()) {
    let tOn = false;
    tilt.style.touchAction = 'pan-y';
    tilt.addEventListener('pointerdown', e => { tOn = true; tilt.setPointerCapture && tilt.setPointerCapture(e.pointerId); });
    tilt.addEventListener('pointermove', e => {
      if (!tOn) return;
      const r = tilt.getBoundingClientRect();
      const dx = (e.clientX - r.left) / r.width - 0.5;
      const dy = (e.clientY - r.top) / r.height - 0.5;
      slab.style.transform = `rotateY(${dx * 14}deg) rotateX(${-dy * 10}deg)`;
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => tilt.addEventListener(ev, () => { tOn = false; slab.style.transform = ''; }));
  }
  // flip recto/verso du boitier
  body.querySelectorAll('[data-slab-face]').forEach(btn => {
    btn.onclick = () => {
      const wantBack = btn.dataset.slabFace === 'back';
      const img = $('tqbSlabImg');
      const src = wantBack ? rep.sides?.back?.image : rep.sides?.front?.image;
      if (img && src) img.src = src;
      body.querySelectorAll('[data-slab-face]').forEach(x => x.classList.toggle('primary', x === btn));
    };
  });
}

function renderTabArbitrage(body, rep) {
  const g = G();
  const rawBasePrice = Number((rep.card && (rep.card.price_eur ?? rep.card.price)) || (rep.market && rep.market.price_eur) || 0);
  body.innerHTML = `
    <div class="tqb-card">
      <div class="tqb-eyebrow">Arbitrage · faut-il faire grader ?</div>
      <div class="tqb-muted" style="font-size:11.5px;margin-top:4px;line-height:1.5">Seuil de rentabilité + espérance mathématique d'une gradation professionnelle.</div>
      <div class="tqb-fields" style="margin-top:10px">
        <label>Cote Raw (€)<input id="tqbBeRaw" type="number" inputmode="decimal" step="0.5" min="0" value="${rawBasePrice > 0 ? rawBasePrice.toFixed(2) : ''}"></label>
        <label>Frais annexes (€)<input id="tqbBeFee" type="number" inputmode="decimal" step="1" min="0" value="25"></label>
        <label>Frais revente (%)<input id="tqbBeSale" type="number" inputmode="decimal" step="1" min="0" max="40" value="12"></label>
      </div>
      <div id="tqbBeOut" style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--tqb-line)"></div>
    </div>`;
  const update = () => {
    const out = $('tqbBeOut');
    if (!out) return;
    const curG = rep.grade || {};
    const rawV = Number(String($('tqbBeRaw')?.value || '0').replace(',', '.')) || 0;
    const feeV = Math.max(0, Number(String($('tqbBeFee')?.value || '0').replace(',', '.')) || 0);
    const salePct = Math.min(45, Math.max(0, Number(String($('tqbBeSale')?.value || '0').replace(',', '.')) || 0));
    const factor = Math.max(0.5, 1 - salePct / 100);
    const breakEven = (rawV + feeV) / factor;
    const delta = breakEven - rawV;
    const mult = rawV > 0 ? breakEven / rawV : null;
    let note = 'Seuil indicatif hors frais de port retour.';
    if (curG.high < 8.5) note = 'Fourchette haute < 8,5/10 : privilégiez la conservation en pochette sauf pièce rare.';
    else if (rawV > 0 && feeV > rawV) note = 'Coût d\'envoi supérieur à la cote Raw : la demande en note haute doit couvrir ce seuil.';
    const liveEv = (g && g.computeProbabilisticGradingEV && rawV > 0)
      ? g.computeProbabilisticGradingEV(curG, rep.subgrades, rawV, feeV, salePct, rep.card?.game || 'Pokemon')
      : null;
    out.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:5px">
        <div><span class="tqb-muted" style="font-size:11.5px">Prix minimum gradué pour couvrir Raw + frais :</span><br>
        <b class="tqb-mono" style="font-size:17px;color:var(--tqb-gold)">${esc(fmtMoney(breakEven))}</b>
        <span class="tqb-muted tqb-mono" style="font-size:12px"> (+${esc(fmtMoney(delta))}${mult ? ' · ×' + mult.toFixed(2) : ''})</span></div>
        <span class="tqb-muted" style="font-size:11px">${esc(note)}</span>
        ${liveEv && g.renderProbabilisticEvHtml ? g.renderProbabilisticEvHtml(liveEv) : ''}
      </div>`;
  };
  ['tqbBeRaw', 'tqbBeFee', 'tqbBeSale'].forEach(id => { const i = $(id); if (i) i.oninput = update; });
  update();
}

function renderTabCertif(body, rep) {
  const g = G();
  body.innerHTML = `
    <div class="tqb-card">
      <div class="tqb-eyebrow">Certificat & archivage</div>
      <div style="font-size:12.5px;margin-top:6px;line-height:1.55">Rapport 2 pages A4 : mesures, coins, standards US/EU et photographies jointes.</div>
      <div class="flex" style="flex-direction:column;gap:8px;margin-top:12px">
        <button type="button" class="tqb-btn" id="tqbCertPreview">Aperçu du certificat</button>
        <button type="button" class="tqb-btn primary" id="tqbCertPdf">${icon('check')} Télécharger le PDF</button>
        <button type="button" class="tqb-btn ghost" id="tqbCertDossier">Ouvrir le dossier complet (sauvegarde classeur)</button>
      </div>
    </div>`;
  $('tqbCertPreview').onclick = () => g && g.openCertificatePreview && g.openCertificatePreview(rep);
  $('tqbCertPdf').onclick = () => g && g.downloadCurrentPdf && g.downloadCurrentPdf(rep);
  $('tqbCertDossier').onclick = () => {
    if (g && g.refreshClassicReport) g.refreshClassicReport();
    close();
    const res = $('gradingSlabResult');
    if (res) res.scrollIntoView({behavior: 'smooth', block: 'start'});
  };
}

/* ============================== OUVERTURE / FERMETURE ============================== */
function open() {
  injectStyles();
  st.open = true;
  st.passSkip = false;
  // Prefill : si le moteur a deja un rapport, on saute direct a l'inspection
  const g = G();
  const existing = g && g.getCurrentReport ? g.getCurrentReport() : null;
  const fRec = g && g.getSideRecord ? g.getSideRecord('front') : null;
  if (existing && fRec && fRec.dataUrl) {
    st.report = existing;
    st.phase = 'inspect';
    st.previews.front = null;
    st.previews.back = null;
    st.warpedCv = {front: null, back: null};
    st.warpedImg = {front: null, back: null};
    st.warpedPx = {front: null, back: null};
    st.guides = {front: null, back: null};
  } else {
    st.phase = 'acquire';
    // Reprendre des photos deja chargees cote classique
    const rawF = g && g.getRaw ? g.getRaw('front') : null;
    const rawB = g && g.getRaw ? g.getRaw('back') : null;
    if (rawF && !st.previews.front) st.previews.front = rawF;
    if (rawB && !st.previews.back) st.previews.back = rawB;
  }
  render();
  document.body.style.overflow = 'hidden';
}

function close() {
  st.open = false;
  st.passSkip = true;
  const m = $('tcgBenchModal');
  if (m) m.remove();
  document.body.style.overflow = '';
  Object.values(st.previews).forEach(u => { try { if (u && u.startsWith('blob:')) URL.revokeObjectURL(u); } catch (e) {} });
  st.previews = {front: null, back: null};
  st.preflight = {front: null, back: null};
  st.pfBusy = {front: null, back: null};
}

async function startPass() {
  st.phase = 'pass';
  render();
}

function enterInspect() {
  st.phase = 'inspect';
  st.lens = 'caliper';
  render();
}

function installLauncher() {
  const sec = document.querySelector('section[data-view="grading"]');
  if (!sec || $('tcgBenchOpenBtn')) return;
  const grid = sec.querySelector('.grading-grid');
  const host = document.createElement('div');
  host.id = 'tcgBenchOpenWrap';
  host.style.cssText = 'margin:2px 0 10px';
  host.innerHTML = `<button type="button" id="tcgBenchOpenBtn" class="primary" style="width:100%;min-height:52px;border-radius:13px;font-weight:850;font-size:14px;background:linear-gradient(135deg,#0E7490,#0369A1);border:1px solid #38BDF8;display:flex;align-items:center;justify-content:center;gap:8px">${icon('grading')} Ouvrir le Banc d'Expertise</button>`;
  if (grid) grid.parentElement.insertBefore(host, grid);
  else sec.insertBefore(host, sec.firstChild);
  host.querySelector('button').onclick = () => open();
}

window.TCGGradingBench = {open, close, version: 'bench-1.0', _debug: () => st};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installLauncher, {once: true});
else installLauncher();
// la vue gradation est re-rendue par le moteur (rapport, reset…) : reposer le launcher
const launcherWatch = new MutationObserver(() => {
  const sec = document.querySelector('section[data-view="grading"]');
  if (!sec) return;
  launcherWatch.disconnect();
  if (!sec.querySelector('#tcgBenchOpenBtn')) installLauncher();
  new MutationObserver(() => installLauncher()).observe(sec, {childList: true, subtree: true});
});
launcherWatch.observe(document.body, {childList: true, subtree: true});
setTimeout(() => launcherWatch.disconnect(), 60000);
})();
