/*
 TCG Quant V12 — tcg_grading.js : Inspection géométrique, centrage optique, 4 sous-notes & Note Théorique en fourchette.
 Version: geometry-2.0 / 2026-11-11.
 Objectif:
 - Découpe perspective reproductible (auto + calibration tactile 4 coins avec Loupe ×3 et bouton Annuler).
 - Redimensionnement mémoire automatique <= 1600×2200 px (protection RAM 48 MP).
 - Mesure géométrique des ratios Gauche/Droite et Haut/Bas sur le Recto ET le Verso + 4 vignettes zoomées des coins.
 - Calcul objectif des 4 sous-notes sur 10 par pas de 0,5 (Centrage, Coins, Bords, Surface) et de la Note Théorique
   en fourchette [low, high] + valeur centrale plafonnée par (min_subgrade + 1.0).
 - Les reflets saturés (glare) n'inventent jamais de fausse pénalité de surface : ils élargissent la fourchette d'incertitude
   et affichent un conseil explicite de reprise sous lumière diffuse.
 - Génération et téléchargement du rapport PDF complet via window.TCGPdf.
 - Aucune dépendance externe, zéro boîte de dialogue bloquante native, aucun nom d'organisme de certification tiers.
 */
(function () {
  'use strict';
  const VERSION = 'geometry-5.0-cielab-ev-pro';
  const RATIO = 63 / 88;
  const MAX_IMG_W = 1600;
  const MAX_IMG_H = 2200;
  const MANDATORY_BANNER = 'Aide à la décision optique (1–10) — repère non certifiant pour préparer vos envois, échanges et achats.';

  // ═══════════════════════════════════════════════════════════════════════════════
  // CONFIGURATION DE GRADATION SPÉCIFIQUE PAR UNIVERS (12 TCG)
  // Chaque jeu possède son ratio physique, son type de bordure (claire/noire/fine),
  // sa fenêtre de détection de cadre et ses tolérances de centrage.
  // ═══════════════════════════════════════════════════════════════════════════════
  const UNIVERSE_GRADING_CONFIG = {
    'Pokemon': {
      name: 'Pokémon',
      description: 'Format 63×88 mm · bordure grise/jaune au recto, dos bleu sombre',
      cardRatio: 63 / 88,
      borderStyle: 'light_or_yellow',
      darkBackBorder: true,
      borderSearchMinPct: 0.015,
      borderSearchMaxPct: 0.195,
      cornerWidthPct: 0.16,
      cornerHeightPct: 0.13,
      centering: { perfect: 52, excellent: 55, good: 58, standard: 60 },
      edgeSampleInset: 0.08,
      surfaceBandStart: 0.032,
      surfaceBandEnd: 0.064,
      whiteningRefInset: 0.26,
      whiteningSampleInset: 0.52,
      subgradeWeights: { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 }
    },
    'Magic: The Gathering': {
      name: 'Magic: The Gathering',
      description: 'Format 63×88 mm · bordure noire/blanche, cadre bas spécifique, dos marron sombre',
      cardRatio: 63 / 88,
      borderStyle: 'dark_black',
      darkBackBorder: true,
      borderSearchMinPct: 0.014,
      borderSearchMaxPct: 0.155,
      cornerWidthPct: 0.16,
      cornerHeightPct: 0.13,
      centering: { perfect: 52, excellent: 55, good: 58, standard: 60 },
      edgeSampleInset: 0.08,
      surfaceBandStart: 0.026,
      surfaceBandEnd: 0.056,
      whiteningRefInset: 0.26,
      whiteningSampleInset: 0.52,
      subgradeWeights: { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 }
    },
    'Yu-Gi-Oh!': {
      name: 'Yu-Gi-Oh!',
      description: 'Format 59×86 mm (Japanese Small) · bordure fine grise, dos marron sombre',
      cardRatio: 59 / 86,
      borderStyle: 'thin_frame',
      darkBackBorder: true,
      borderSearchMinPct: 0.012,
      borderSearchMaxPct: 0.145,
      cornerWidthPct: 0.14,
      cornerHeightPct: 0.12,
      centering: { perfect: 54, excellent: 57, good: 60, standard: 62 },
      edgeSampleInset: 0.07,
      surfaceBandStart: 0.022,
      surfaceBandEnd: 0.048,
      whiteningRefInset: 0.28,
      whiteningSampleInset: 0.54,
      subgradeWeights: { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 }
    },
    'One Piece': {
      name: 'One Piece',
      description: 'Format 63×88 mm · art dominant & bordure fine, dos bleu/rouge sombre',
      cardRatio: 63 / 88,
      borderStyle: 'art_dominant',
      darkBackBorder: true,
      borderSearchMinPct: 0.014,
      borderSearchMaxPct: 0.160,
      cornerWidthPct: 0.15,
      cornerHeightPct: 0.14,
      centering: { perfect: 53, excellent: 56, good: 59, standard: 61 },
      edgeSampleInset: 0.09,
      surfaceBandStart: 0.026,
      surfaceBandEnd: 0.055,
      whiteningRefInset: 0.25,
      whiteningSampleInset: 0.50,
      subgradeWeights: { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 }
    },
    'Lorcana': {
      name: 'Disney Lorcana',
      description: 'Format 63×88 mm · bordure noire/encre, dos violet sombre',
      cardRatio: 63 / 88,
      borderStyle: 'dark_black',
      darkBackBorder: true,
      borderSearchMinPct: 0.014,
      borderSearchMaxPct: 0.160,
      cornerWidthPct: 0.15,
      cornerHeightPct: 0.14,
      centering: { perfect: 53, excellent: 56, good: 59, standard: 61 },
      edgeSampleInset: 0.08,
      surfaceBandStart: 0.026,
      surfaceBandEnd: 0.056,
      whiteningRefInset: 0.25,
      whiteningSampleInset: 0.50,
      subgradeWeights: { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 }
    },
    'Flesh and Blood': {
      name: 'Flesh and Blood',
      description: 'Format 63×88 mm · bordure noire classique, dos sombre',
      cardRatio: 63 / 88,
      borderStyle: 'dark_black',
      darkBackBorder: true,
      borderSearchMinPct: 0.014,
      borderSearchMaxPct: 0.155,
      cornerWidthPct: 0.14,
      cornerHeightPct: 0.12,
      centering: { perfect: 54, excellent: 57, good: 60, standard: 62 },
      edgeSampleInset: 0.07,
      surfaceBandStart: 0.026,
      surfaceBandEnd: 0.055,
      whiteningRefInset: 0.28,
      whiteningSampleInset: 0.54,
      subgradeWeights: { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 }
    },
    'Digimon': {
      name: 'Digimon Card Game',
      description: 'Format 63×88 mm · art large, bordure fine blanche/noire',
      cardRatio: 63 / 88,
      borderStyle: 'art_dominant',
      darkBackBorder: true,
      borderSearchMinPct: 0.014,
      borderSearchMaxPct: 0.160,
      cornerWidthPct: 0.15,
      cornerHeightPct: 0.13,
      centering: { perfect: 53, excellent: 56, good: 59, standard: 61 },
      edgeSampleInset: 0.08,
      surfaceBandStart: 0.026,
      surfaceBandEnd: 0.055,
      whiteningRefInset: 0.26,
      whiteningSampleInset: 0.52,
      subgradeWeights: { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 }
    },
    'Star Wars': {
      name: 'Star Wars: Unlimited',
      description: 'Format 63×88 mm · bordure noire/sombre',
      cardRatio: 63 / 88,
      borderStyle: 'dark_black',
      darkBackBorder: true,
      borderSearchMinPct: 0.014,
      borderSearchMaxPct: 0.160,
      cornerWidthPct: 0.15,
      cornerHeightPct: 0.13,
      centering: { perfect: 53, excellent: 56, good: 59, standard: 61 },
      edgeSampleInset: 0.08,
      surfaceBandStart: 0.026,
      surfaceBandEnd: 0.056,
      whiteningRefInset: 0.26,
      whiteningSampleInset: 0.52,
      subgradeWeights: { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 }
    },
    'Dragon Ball': {
      name: 'Dragon Ball Fusion World',
      description: 'Format 63×88 mm · art dominant & foil',
      cardRatio: 63 / 88,
      borderStyle: 'art_dominant',
      darkBackBorder: true,
      borderSearchMinPct: 0.014,
      borderSearchMaxPct: 0.165,
      cornerWidthPct: 0.15,
      cornerHeightPct: 0.13,
      centering: { perfect: 53, excellent: 56, good: 59, standard: 61 },
      edgeSampleInset: 0.08,
      surfaceBandStart: 0.026,
      surfaceBandEnd: 0.055,
      whiteningRefInset: 0.26,
      whiteningSampleInset: 0.52,
      subgradeWeights: { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 }
    },
    'Altered': {
      name: 'Altered',
      description: 'Format 63×88 mm · art dominant avec bande faction',
      cardRatio: 63 / 88,
      borderStyle: 'art_dominant',
      darkBackBorder: true,
      borderSearchMinPct: 0.014,
      borderSearchMaxPct: 0.165,
      cornerWidthPct: 0.15,
      cornerHeightPct: 0.13,
      centering: { perfect: 53, excellent: 56, good: 59, standard: 61 },
      edgeSampleInset: 0.08,
      surfaceBandStart: 0.026,
      surfaceBandEnd: 0.056,
      whiteningRefInset: 0.26,
      whiteningSampleInset: 0.52,
      subgradeWeights: { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 }
    },
    'MLP': {
      name: 'My Little Pony (Kayou)',
      description: 'Format 63×88 mm · art étendu & foil',
      cardRatio: 63 / 88,
      borderStyle: 'art_dominant',
      darkBackBorder: false,
      borderSearchMinPct: 0.014,
      borderSearchMaxPct: 0.170,
      cornerWidthPct: 0.15,
      cornerHeightPct: 0.13,
      centering: { perfect: 54, excellent: 57, good: 60, standard: 62 },
      edgeSampleInset: 0.08,
      surfaceBandStart: 0.026,
      surfaceBandEnd: 0.056,
      whiteningRefInset: 0.26,
      whiteningSampleInset: 0.52,
      subgradeWeights: { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 }
    },
    'Riftbound': {
      name: 'Riftbound',
      description: 'Format 63×88 mm · art dominant & cadre sombre',
      cardRatio: 63 / 88,
      borderStyle: 'dark_black',
      darkBackBorder: true,
      borderSearchMinPct: 0.014,
      borderSearchMaxPct: 0.165,
      cornerWidthPct: 0.15,
      cornerHeightPct: 0.13,
      centering: { perfect: 53, excellent: 56, good: 59, standard: 61 },
      edgeSampleInset: 0.08,
      surfaceBandStart: 0.026,
      surfaceBandEnd: 0.056,
      whiteningRefInset: 0.26,
      whiteningSampleInset: 0.52,
      subgradeWeights: { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 }
    },
    'default': {
      name: 'Standard (63×88 mm)',
      description: 'Paramètres standards pour cartes 63×88 mm',
      cardRatio: 63 / 88,
      borderStyle: 'light_or_yellow',
      darkBackBorder: true,
      borderSearchMinPct: 0.015,
      borderSearchMaxPct: 0.185,
      cornerWidthPct: 0.16,
      cornerHeightPct: 0.13,
      centering: { perfect: 52, excellent: 55, good: 58, standard: 60 },
      edgeSampleInset: 0.08,
      surfaceBandStart: 0.030,
      surfaceBandEnd: 0.062,
      whiteningRefInset: 0.26,
      whiteningSampleInset: 0.52,
      subgradeWeights: { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 }
    }
  };

  function getUniverseConfig(game) {
    const normalizedGame = String(game || 'Pokemon').trim();
    const keyMap = {
      'pokemon': 'Pokemon',
      'pokémon': 'Pokemon',
      'yugioh': 'Yu-Gi-Oh!',
      'yu-gi-oh': 'Yu-Gi-Oh!',
      'yu-gi-oh!': 'Yu-Gi-Oh!',
      'one piece': 'One Piece',
      'onepiece': 'One Piece',
      'op': 'One Piece',
      'magic: the gathering': 'Magic: The Gathering',
      'magic': 'Magic: The Gathering',
      'mtg': 'Magic: The Gathering',
      'lorcana': 'Lorcana',
      'disney lorcana': 'Lorcana',
      'flesh and blood': 'Flesh and Blood',
      'flesh & blood': 'Flesh and Blood',
      'fab': 'Flesh and Blood',
      'digimon': 'Digimon',
      'digimon card game': 'Digimon',
      'star wars': 'Star Wars',
      'star wars: unlimited': 'Star Wars',
      'swu': 'Star Wars',
      'dragon ball': 'Dragon Ball',
      'dragon ball fusion world': 'Dragon Ball',
      'dbs': 'Dragon Ball',
      'altered': 'Altered',
      'mlp': 'MLP',
      'my little pony': 'MLP',
      'my little pony (kayou)': 'MLP',
      'riftbound': 'Riftbound'
    };
    const key = keyMap[normalizedGame.toLowerCase()] || normalizedGame;
    return UNIVERSE_GRADING_CONFIG[key] || UNIVERSE_GRADING_CONFIG['default'];
  }

  const raw = {front: null, back: null};
  const custom = {front: null, back: null};
  const staged = {front: null, back: null};
  let activeLoupeSide = 'front';
  let activeReportTab = 'summary';
  let lastComputedReport = null;
  let lastScanMeta = null;
  let manualSubgrades = null;
  let expectedBinderCard = null;
  let cardMismatchState = null;
  let cornerMacros = {};

  // Accesseurs sûrs en mode strict (compatibles avec les variables lexicales de tcg_ui.html et l'exécution isolée)
  const getFrontRec = () => (typeof frontAnalysis !== 'undefined' ? frontAnalysis : window.frontAnalysis) || null;
  const setFrontRec = v => { if (typeof frontAnalysis !== 'undefined') frontAnalysis = v; window.frontAnalysis = v; return v; };
  const getBackRec = () => (typeof backAnalysis !== 'undefined' ? backAnalysis : window.backAnalysis) || null;
  const setBackRec = v => { if (typeof backAnalysis !== 'undefined') backAnalysis = v; window.backAnalysis = v; return v; };
  const getMatchedCard = () => (typeof matchedGradeCard !== 'undefined' ? matchedGradeCard : window.matchedGradeCard) || null;
  const setMatchedCard = v => { if (typeof matchedGradeCard !== 'undefined') matchedGradeCard = v; window.matchedGradeCard = v; return v; };
  const getAutoCands = () => (typeof autoCandidates !== 'undefined' ? autoCandidates : window.autoCandidates) || [];
  const setAutoCands = v => { if (typeof autoCandidates !== 'undefined') autoCandidates = v; window.autoCandidates = v; return v; };
  const setAppData = v => { if (typeof data !== 'undefined') data = v; window.data = v; return v; };

  function areCardsSameIdentity(a, b) {
    if (!a || !b) return false;
    const stripAcc = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const nA = stripAcc(a.full_name || a.name).replace(/[^a-z0-9]+/g, '');
    const nB = stripAcc(b.full_name || b.name).replace(/[^a-z0-9]+/g, '');
    const numA = String(a.card_num || '').split('/')[0].replace(/^0+/, '').toLowerCase();
    const numB = String(b.card_num || '').split('/')[0].replace(/^0+/, '').toLowerCase();
    if (numA && numB && numA !== numB && nA !== nB) return false;
    if (nA && nB && nA === nB) return true;
    const stop = new Set(['the', 'and', 'les', 'des', 'par', 'pour', 'avec', 'vmax', 'vstar', 'full', 'art', 'alt', 'promo', 'holo', 'reverse']);
    const words = s => new Set((stripAcc(s).match(/[a-z0-9]{4,}/g) || []).filter(w => !stop.has(w)));
    const wA = words(a.full_name || a.name);
    const wB = words(b.full_name || b.name);
    for (const w of wA) {
      if (wB.has(w)) return true;
    }
    return Boolean(numA && numB && numA === numB && nA && nB && (nA.includes(nB.slice(0, 4)) || nB.includes(nA.slice(0, 4))));
  }

  const $ = id => document.getElementById(id);
  const escapeText = value => String(value ?? '').replace(/[&<>"']/g, s => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const roundHalf = v => clamp(Math.round(Number(v || 1) * 2) / 2, 1.0, 10.0);
  const fmtHalf = v => (v == null || Number.isNaN(Number(v))) ? '—' : roundHalf(v).toFixed(1).replace(/\.0$/, '.0');
  const fmtHalfFr = v => (v == null || Number.isNaN(Number(v))) ? '—' : roundHalf(v).toString().replace('.', ',');

  function describeGrade1To10(score) {
    const s = roundHalf(score == null ? 8.0 : score);
    if (s >= 9.5) return {score10: s, tier: 'Chef-d’œuvre · État Musée', shortTier: 'État Musée', color: '#059669', pill: 'green'};
    if (s >= 8.5) return {score10: s, tier: 'État Quasi-Parfait (Near Mint+)', shortTier: 'Quasi-Parfait', color: '#10b981', pill: 'green'};
    if (s >= 7.5) return {score10: s, tier: 'Très Bel État (Collection)', shortTier: 'Très Bel État', color: '#2563eb', pill: 'green'};
    if (s >= 6.0) return {score10: s, tier: 'État Correct · Usure légère', shortTier: 'État Correct', color: '#d97706', pill: 'amber'};
    if (s >= 4.0) return {score10: s, tier: 'État Joué / Marqué', shortTier: 'État Marqué', color: '#ea580c', pill: 'amber'};
    return {score10: s, tier: 'État Archivé · Usure sévère', shortTier: 'État Archivé', color: '#dc2626', pill: 'red'};
  }

  // Calibration sur les 2 grands standards mondiaux de notation (sans usage de marques déposées tierces) :
  // 1) Barème US Strict (Échelle entière 1–10 · Tolérance Recto <= 55/45, Verso <= 75/25 pour le 10)
  // 2) Barème Européen Strict (Demi-points & 10+ Collector · Tolérance Recto <= 52/48, plafond min_sub + 0,5)
  function computeDualReferenceStandards(subgrades, f, b, central, qLevel) {
    const cSc = Number(subgrades?.centering?.score ?? 8.5);
    const kSc = Number(subgrades?.corners?.score ?? 8.5);
    const eSc = Number(subgrades?.edges?.score ?? 8.5);
    const sSc = Number(subgrades?.surface?.score ?? 8.5);
    const minSub = Math.min(cSc, kSc, eSc, sSc);
    const avgSub = 0.30 * cSc + 0.25 * kSc + 0.25 * eSc + 0.20 * sSc;
    const fWorst = (f && f.symmetry && f.symmetry.worst != null) ? Number(f.symmetry.worst) : (cSc >= 9.5 ? 53.5 : (cSc >= 9.0 ? 57.0 : (cSc >= 8.0 ? 63.0 : 69.0)));
    const bWorst = (b && b.cut_ok && b.symmetry && b.symmetry.worst != null) ? Number(b.symmetry.worst) : 55.0;
    const hasBothSides = Boolean(f && !f.is_synthetic && b && b.cut_ok);
    const fRatioTxt = f && f.lr_short ? `${f.lr_short} / ${f.tb_short || ''}`.replace(/\s*\/\s*$/, '') : `${Math.round(fWorst)}/${100 - Math.round(fWorst)}`;

    // --- A. BARÈME US STRICT (ÉCHELLE ENTIÈRE 1–10 · TOLÉRANCE 55/45) ---
    let usScore = Math.max(1, Math.min(10, Math.round(central)));
    let usLabel = 'Near Mint';
    let usReason = '';
    if (fWorst <= 55.5 && bWorst <= 75.0 && kSc >= 9.5 && eSc >= 9.5 && sSc >= 9.5 && avgSub >= 9.6) {
      usScore = 10;
      usLabel = '10 · Gem Mint';
      usReason = `Centrage ≤ 55/45 (${fRatioTxt}) et 4 critères ≥ 9,5/10`;
    } else if (fWorst <= 60.5 && bWorst <= 90.0 && minSub >= 8.5 && avgSub >= 8.75) {
      usScore = 9;
      usLabel = '9 · Mint';
      usReason = fWorst > 55.5
        ? `Plafonné à 9 : centrage Recto (${fRatioTxt}) au-delà du seuil 55/45`
        : `Plafonné à 9 : micro-défaut coin/bord/surface (min ${fmtHalfFr(minSub)}/10)`;
    } else if (fWorst <= 65.5 && minSub >= 7.5 && avgSub >= 7.8) {
      usScore = (minSub >= 8.0 && avgSub >= 8.4 && fWorst <= 62.0) ? 8.5 : 8;
      usLabel = `${String(usScore).replace('.', ',')} · NM-Mint`;
      usReason = fWorst > 60.5 ? `Centrage (${fRatioTxt}) dans la fenêtre 65/35` : `Critère limitant à ${fmtHalfFr(minSub)}/10`;
    } else if (fWorst <= 70.5 && minSub >= 6.5 && avgSub >= 6.8) {
      usScore = 7;
      usLabel = '7 · Near Mint';
      usReason = `Usure légère visible ou centrage ≤ 70/30`;
    } else {
      usScore = Math.max(1, Math.min(6, Math.floor(avgSub)));
      usLabel = `${usScore} · Excellent / Joué`;
      usReason = `Défaut marqué détecté (min ${fmtHalfFr(minSub)}/10)`;
    }

    // --- B. BARÈME EUROPÉEN STRICT (DEMI-POINTS & 10+ · TOLÉRANCE 50/50–52/48 · MIN + 0,5) ---
    let euScore = roundHalf(Math.min(avgSub, minSub + 0.5));
    let euDisplay = fmtHalfFr(euScore);
    let euLabel = 'Near Mint';
    let euReason = '';
    if (hasBothSides && qLevel === 'bonne' && fWorst <= 52.0 && bWorst <= 55.0 && minSub >= 10.0) {
      euScore = 10.0;
      euDisplay = '10+';
      euLabel = '10+ · Collector Pur';
      euReason = `Centrage quasi-parfait ≤ 52/48 (${fRatioTxt}) & 0 défaut Recto/Verso`;
    } else if (fWorst <= 55.0 && bWorst <= 60.0 && minSub >= 9.5 && avgSub >= 9.75) {
      euScore = 10.0;
      euDisplay = '10';
      euLabel = '10 · Mint+';
      euReason = !hasBothSides
        ? 'Éligible 10 (ajoutez le Verso net pour viser l’échelon 10+)'
        : `Centrage ≤ 55/45 (${fRatioTxt}) & sous-notes ≥ 9,5`;
    } else if (fWorst <= 57.5 && minSub >= 9.0 && avgSub >= 9.25) {
      euScore = 9.5;
      euDisplay = '9,5';
      euLabel = '9,5 · Mint';
      euReason = fWorst > 55.0
        ? `Centrage (${fRatioTxt}) entre 55/45 et 57/43 → échelon 9,5`
        : `Règle stricte européenne (min ${fmtHalfFr(minSub)} + 0,5 pt max)`;
    } else {
      euScore = clamp(roundHalf(Math.min(avgSub, minSub + 0.5)), 1.0, 9.0);
      euDisplay = fmtHalfFr(euScore);
      euLabel = euScore >= 9.0 ? '9 · Near Mint+' : (euScore >= 8.0 ? `${euDisplay} · Near Mint` : `${euDisplay} · État Collection`);
      euReason = `Plafonné par le critère le plus bas (${fmtHalfFr(minSub)}/10 + 0,5 pt max)`;
    }

    const optTolerance = hasBothSides && qLevel === 'bonne' ? '±0,5 pt' : '±1,0 pt';
    return {
      optical_tolerance: optTolerance,
      us_strict: {
        score: usScore,
        display: String(usScore).replace('.', ','),
        label: usLabel,
        rule: 'Échelle entière · Seuil 10 à 55/45',
        reason: usReason
      },
      eu_strict: {
        score: euScore,
        display: euDisplay,
        label: euLabel,
        rule: 'Demi-points & 10+ · Seuil 52/48 (min+0,5)',
        reason: euReason
      }
    };
  }

  function renderDualStandardsComparisonHtml(standards) {
    if (!standards || !standards.us_strict || !standards.eu_strict) return '';
    const us = standards.us_strict;
    const eu = standards.eu_strict;
    return `
      <div class="sub-card" style="margin-top:10px;padding:12px 14px;border:1.5px solid color-mix(in srgb,var(--accent) 40%,var(--line))">
        <div class="spread wrap" style="gap:6px;margin-bottom:8px">
          <span class="eyebrow" style="color:var(--accent)">ÉQUIVALENCES INDICATIVES SUR LES 2 STANDARDS MONDIAUX (OPTIQUE SMARTPHONE ${escapeText(standards.optical_tolerance)})</span>
          <span class="small muted">Estimation géométrique non affiliée · Hors micro-relief sous éclairage rasant</span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px">
          <div style="padding:10px 12px;border-radius:11px;background:var(--side);border:1px solid var(--line);display:flex;align-items:center;gap:12px">
            <div class="mono" style="min-width:54px;height:54px;border-radius:12px;background:linear-gradient(135deg,#dc2626,#991b1b);color:#fff;display:grid;place-items:center;font-size:22px;font-weight:900;flex-shrink:0">${escapeText(us.display)}</div>
            <div style="min-width:0">
              <div style="font-size:11px;font-weight:850;text-transform:uppercase;letter-spacing:.6px;color:var(--muted)">Standard US Strict (55/45)</div>
              <strong style="font-size:14px;display:block">${escapeText(us.label)}</strong>
              <div class="small muted" style="font-size:11.5px;margin-top:2px">${escapeText(us.reason)}</div>
            </div>
          </div>
          <div style="padding:10px 12px;border-radius:11px;background:var(--side);border:1px solid var(--line);display:flex;align-items:center;gap:12px">
            <div class="mono" style="min-width:54px;height:54px;border-radius:12px;background:linear-gradient(135deg,#1d4ed8,#1e3a8a);color:#fff;display:grid;place-items:center;font-size:21px;font-weight:900;flex-shrink:0">${escapeText(eu.display)}</div>
            <div style="min-width:0">
              <div style="font-size:11px;font-weight:850;text-transform:uppercase;letter-spacing:.6px;color:var(--muted)">Standard Européen Strict (52/48)</div>
              <strong style="font-size:14px;display:block">${escapeText(eu.label)}</strong>
              <div class="small muted" style="font-size:11.5px;margin-top:2px">${escapeText(eu.reason)}</div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  const median = arr => {
    if (!arr.length) return 0;
    const v = [...arr].sort((a, b) => a - b);
    return v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  };

  function setScanMeta(meta) {
    lastScanMeta = meta ? Object.assign({}, meta) : null;
    return lastScanMeta;
  }

  function buildScanSummary(f, b, c, subgrades, grade, meta, priceEur) {
    const m = meta || lastScanMeta || {};
    const cornerNames = {TL: 'Haut gauche', TR: 'Haut droit', BL: 'Bas gauche', BR: 'Bas droit'};
    const edgeNames = {T: 'Haut', B: 'Bas', L: 'Gauche', R: 'Droite'};

    const collectSideCorners = (sideObj, sideLbl) => {
      if (!sideObj || !sideObj.corners_map) return [];
      const wMap = sideObj.whitening_indicators || {};
      return Object.entries(sideObj.corners_map)
        .filter(([, v]) => v != null)
        .map(([k, v]) => ({
          side: sideLbl,
          corner: k,
          label: `${cornerNames[k] || k} (${sideLbl})`,
          score: roundHalf(v),
          whitening_pct: wMap[k] != null ? Number(wMap[k]) : null
        }));
    };
    const collectSideEdges = (sideObj, sideLbl) => {
      if (!sideObj || !sideObj.edges_map) return [];
      const eMap = sideObj.edge_wear || {};
      return Object.entries(sideObj.edges_map)
        .filter(([, v]) => v != null)
        .map(([k, v]) => ({
          side: sideLbl,
          edge: k,
          label: `${edgeNames[k] || k} (${sideLbl})`,
          score: roundHalf(v),
          wear_pct: eMap[k] != null ? Number(eMap[k]) : null
        }));
    };

    const allCorners = [...collectSideCorners(f, 'Recto'), ...collectSideCorners(b, 'Verso')];
    const allEdges = [...collectSideEdges(f, 'Recto'), ...collectSideEdges(b, 'Verso')];
    const worstCorner = allCorners.length
      ? allCorners.slice().sort((a, b2) => a.score - b2.score || (b2.whitening_pct || 0) - (a.whitening_pct || 0))[0]
      : null;
    const worstEdge = allEdges.length
      ? allEdges.slice().sort((a, b2) => a.score - b2.score || (b2.wear_pct || 0) - (a.wear_pct || 0))[0]
      : null;

    const sfGlare = f && f.glare_pct != null ? Number(f.glare_pct) : null;
    const sbGlare = b && b.glare_pct != null ? Number(b.glare_pct) : null;
    let lightingVerdict = 'Éclairage équilibré · Reflets maîtrisés';
    if (f?.is_synthetic) lightingVerdict = 'Pré-analyse classeur (sans photo)';
    else if ((sfGlare || 0) > 2.8 || (sbGlare || 0) > 2.8) lightingVerdict = 'Reflets détectés — lumière diffuse conseillée';
    else if ((f?.sharpness != null && f.sharpness < 28) || (b?.sharpness != null && b.sharpness < 28)) {
      lightingVerdict = 'Mise au point légèrement douce';
    }

    const pIdx = (c && c.potential_index && typeof c.potential_index === 'object') ? c.potential_index : {};
    const myRule = pIdx.multi_year_rule || {};
    const marketSummary = {
      raw_eur: priceEur,
      source: c.source || (priceEur != null ? 'Catalogue vérifié' : null),
      trend_1y_pct: pIdx.potential != null ? Number(pIdx.potential) : null,
      potential_tier: pIdx.tier || null,
      multi_year_regime: myRule.regime_label || null
    };

    const keyFindings = [];
    if (m.method) {
      const conf = m.ocr_avg_confidence != null ? ` (confiance OCR ${m.ocr_avg_confidence} %)` : '';
      keyFindings.push(`Identification : ${m.method}${conf}.`);
    }
    if (f && f.cut_ok && f.lr_short) {
      keyFindings.push(`Centrage Recto mesuré à G/D ${f.lr_short} et H/B ${f.tb_short}${b && b.cut_ok && b.lr_short ? ` ; Verso à G/D ${b.lr_short} · H/B ${b.tb_short}` : ''}.`);
    } else if (f?.is_synthetic) {
      keyFindings.push('Évaluation réalisée depuis la fiche enregistrée (ajoutez des photos Recto/Verso pour la géométrie au pixel près).');
    }
    if (worstCorner) {
      const wp = worstCorner.whitening_pct != null ? `, ${worstCorner.whitening_pct} % pixels clairs` : '';
      keyFindings.push(`Coin le plus sollicité : ${worstCorner.label} (${fmtHalfFr(worstCorner.score)}/10${wp}).`);
    }
    if (worstEdge) {
      const ep = worstEdge.wear_pct != null ? `, ${worstEdge.wear_pct} % irrégularités` : '';
      keyFindings.push(`Bord le plus exposé : ${worstEdge.label} (${fmtHalfFr(worstEdge.score)}/10${ep}).`);
    }
    if (f && f.surface_anomaly_pct != null) {
      keyFindings.push(`Surface Recto : ${String(f.surface_anomaly_pct).replace('.', ',')} % d'anomalies HF · Reflets ${sfGlare != null ? sfGlare.toFixed(1).replace('.', ',') + ' %' : '0,0 %'}.`);
    }
    if (grade?.advice) {
      keyFindings.push(grade.advice);
    }

    const fRes = (f && f.card_source_width && f.card_source_height)
      ? `${f.card_source_width}×${f.card_source_height} px`
      : (m.image_width && m.image_height ? `${m.image_width}×${m.image_height} px` : '—');
    const bRes = (b && b.card_source_width && b.card_source_height)
      ? `${b.card_source_width}×${b.card_source_height} px`
      : '—';

    return {
      scanned_at: new Date().toISOString(),
      capture_mode: m.capture_mode || (f?.is_synthetic ? 'Fiche classeur' : 'Import photo'),
      identification_method: m.method || (f?.is_synthetic ? 'Fiche classeur' : 'Analyse optique'),
      ocr_confidence_pct: m.ocr_avg_confidence ?? null,
      ocr_lines: Array.isArray(m.ocr_lines) ? m.ocr_lines.slice(0, 6) : [],
      detected_codes: Array.isArray(m.detected_codes) ? m.detected_codes.slice(0, 6) : [],
      detected_numbers: Array.isArray(m.detected_numbers) ? m.detected_numbers.slice(0, 4) : [],
      matched_query: m.matched_query || '',
      candidate_count: Number(m.candidate_count || (c.full_name ? 1 : 0)),
      tilt_deg: m.tilt_deg ?? null,
      front_resolution: fRes,
      back_resolution: bRes,
      front_geometry: f?.detected_by || 'Standard',
      front_geom_confidence: f?.geom_confidence != null ? Math.round(Number(f.geom_confidence) * 100) : null,
      back_geometry: b?.detected_by || null,
      back_geom_confidence: b?.geom_confidence != null ? Math.round(Number(b.geom_confidence) * 100) : null,
      sharpness_front: f?.sharpness ?? null,
      sharpness_back: b?.sharpness ?? null,
      glare_pct_front: sfGlare,
      glare_pct_back: sbGlare,
      surface_anomaly_pct: f?.surface_anomaly_pct ?? null,
      lighting_verdict: lightingVerdict,
      worst_corner: worstCorner,
      worst_edge: worstEdge,
      corners_summary: allCorners,
      edges_summary: allEdges,
      market_summary: marketSummary,
      key_findings: keyFindings.slice(0, 5)
    };
  }

  function notify(msg, bannerEl) {
    if (bannerEl) {
      bannerEl.textContent = msg;
      bannerEl.hidden = false;
    }
    if (typeof window.toast === 'function') {
      window.toast(msg);
    }
  }

  function releaseCanvas(cv) {
    if (cv) {
      cv.width = 0;
      cv.height = 0;
    }
  }

  // Décodage et plafonnement mémoire à max 1600 × 2200 px avant tout getImageData() / warp()
  function loadBoundedSource(input) {
    return new Promise((resolve, reject) => {
      let objUrl = null;
      const cleanup = () => {
        if (objUrl) {
          try { URL.revokeObjectURL(objUrl); } catch (e) {}
          objUrl = null;
        }
      };
      const img = new Image();
      img.onload = () => {
        try {
          const nw = img.naturalWidth || img.width || 1;
          const nh = img.naturalHeight || img.height || 1;
          const scale = Math.min(1, MAX_IMG_W / nw, MAX_IMG_H / nh);
          const w = Math.max(80, Math.round(nw * scale));
          const h = Math.max(110, Math.round(nh * scale));
          const cv = document.createElement('canvas');
          cv.width = w;
          cv.height = h;
          const ctx = cv.getContext('2d', {willReadFrequently: true});
          ctx.drawImage(img, 0, 0, w, h);
          const boundedUrl = (scale < 0.999 || typeof input !== 'string' || !input.startsWith('data:image/jpeg'))
            ? cv.toDataURL('image/jpeg', 0.92)
            : input;
          cleanup();
          resolve({canvas: cv, width: w, height: h, dataUrl: boundedUrl, originalWidth: nw, originalHeight: nh});
        } catch (err) {
          cleanup();
          reject(new Error('Impossible de préparer la photo en mémoire.'));
        }
      };
      img.onerror = () => {
        cleanup();
        reject(new Error('Impossible de décoder la photographie.'));
      };
      if (typeof input === 'string') {
        img.src = input;
      } else if (input instanceof Blob) {
        objUrl = URL.createObjectURL(input);
        img.src = objUrl;
      } else {
        reject(new Error('Source image non valide.'));
      }
    });
  }

  // Ajustement des 4 droites de bordure par moindres carrés tronqués (exclut coins arrondis 14% & doigts)
  // puis intersection des 4 côtés pour récupérer le vrai quadrilatère (rotation + perspective trapézoïdale).
  function fitTrueQuadFromComponent(compIds, compId, w, h, minx, miny, maxx, maxy, cardRatio) {
    const borderPts = [];
    let tl = [minx, miny], tr = [maxx, miny], br = [maxx, maxy], bl = [minx, maxy];
    let minSum = Infinity, maxSum = -Infinity, maxDiff = -Infinity, minDiff = Infinity;
    for (let y = miny; y <= maxy; y++) {
      const row = y * w;
      for (let x = minx; x <= maxx; x++) {
        const pos = row + x;
        if (compIds[pos] !== compId) continue;
        const isEdge = (x === 0 || y === 0 || x === w - 1 || y === h - 1 ||
          compIds[pos - 1] !== compId || compIds[pos + 1] !== compId ||
          compIds[pos - w] !== compId || compIds[pos + w] !== compId);
        if (!isEdge) continue;
        borderPts.push([x, y]);
        const s = x + y, d = x - y;
        if (s < minSum) { minSum = s; tl = [x, y]; }
        if (s > maxSum) { maxSum = s; br = [x, y]; }
        if (d > maxDiff) { maxDiff = d; tr = [x, y]; }
        if (d < minDiff) { minDiff = d; bl = [x, y]; }
      }
    }
    if (borderPts.length < 32) return null;
    const bw = maxx - minx + 1, bh = maxy - miny + 1;
    const fitEdge = (p1, p2, maxDist) => {
      const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
      const len = Math.hypot(dx, dy);
      if (len < 16) return null;
      const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
      const inliers = [];
      for (let i = 0; i < borderPts.length; i++) {
        const bp = borderPts[i];
        const rx = bp[0] - p1[0], ry = bp[1] - p1[1];
        const t = (rx * ux + ry * uy) / len;
        if (t < 0.14 || t > 0.86) continue;
        const perp = Math.abs(rx * nx + ry * ny);
        if (perp <= maxDist) inliers.push([bp[0], bp[1], perp]);
      }
      if (inliers.length < 8) return null;
      inliers.sort((a, b) => a[2] - b[2]);
      const keep = Math.max(6, Math.floor(inliers.length * 0.75));
      let mx = 0, my = 0;
      for (let i = 0; i < keep; i++) { mx += inliers[i][0]; my += inliers[i][1]; }
      mx /= keep; my /= keep;
      let sxx = 0, syy = 0, sxy = 0;
      for (let i = 0; i < keep; i++) {
        const vx = inliers[i][0] - mx, vy = inliers[i][1] - my;
        sxx += vx * vx; syy += vy * vy; sxy += vx * vy;
      }
      const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      const a = -Math.sin(theta), b = Math.cos(theta);
      return [a, b, -(a * mx + b * my)];
    };
    const intersect = (l1, l2) => {
      if (!l1 || !l2) return null;
      const det = l1[0] * l2[1] - l2[0] * l1[1];
      if (Math.abs(det) < 1e-6) return null;
      return [(l1[1] * l2[2] - l2[1] * l1[2]) / det, (l2[0] * l1[2] - l1[0] * l2[2]) / det];
    };
    const lTop = fitEdge(tl, tr, Math.max(4, bh * 0.06));
    const lRight = fitEdge(tr, br, Math.max(4, bw * 0.06));
    const lBot = fitEdge(br, bl, Math.max(4, bh * 0.06));
    const lLeft = fitEdge(bl, tl, Math.max(4, bw * 0.06));
    const q = [intersect(lTop, lLeft), intersect(lTop, lRight), intersect(lBot, lRight), intersect(lBot, lLeft)];
    if (q.some(p => !p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return null;
    // Validation convexité + bornes + proportions réalistes
    const mX = w * 0.12, mY = h * 0.12;
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      if (q[i][0] < -mX || q[i][0] > w + mX || q[i][1] < -mY || q[i][1] > h + mY) return null;
      const p0 = q[i], p1 = q[(i + 1) % 4], p2 = q[(i + 2) % 4];
      const cross = (p1[0] - p0[0]) * (p2[1] - p1[1]) - (p1[1] - p0[1]) * (p2[0] - p1[0]);
      if (Math.abs(cross) < 0.01) return null;
      if (!sign) sign = cross;
      else if (sign * cross < 0) return null;
    }
    const topL = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]);
    const botL = Math.hypot(q[2][0] - q[3][0], q[2][1] - q[3][1]);
    const leftL = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]);
    const rightL = Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1]);
    if (Math.max(topL, botL) / Math.max(1, Math.min(topL, botL)) > 1.38) return null;
    if (Math.max(leftL, rightL) / Math.max(1, Math.min(leftL, rightL)) > 1.38) return null;
    const ar = ((topL + botL) * 0.5) / Math.max(1, (leftL + rightL) * 0.5);
    if (ar < cardRatio * 0.68 || ar > cardRatio * 1.35) return null;
    return { quadSmall: q, ar };
  }

  function connectedMask(imageData, mode, bg, cardRatio) {
    const {width: w, height: h, data: d} = imageData;
    const mask = new Uint8Array(w * h);
    for (let i = 0, k = 0; i < d.length; i += 4, k++) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      if (mode === 'blue') mask[k] = (b > r + 23 && b > g + 9 && b > 80) ? 1 : 0;
      else if (mode === 'yellow') mask[k] = (r > b + 45 && g > b + 30 && r > 125) ? 1 : 0;
      else {
        const delta = Math.max(Math.abs(r - bg[0]), Math.abs(g - bg[1]), Math.abs(b - bg[2]));
        mask[k] = delta > 44 ? 1 : 0;
      }
    }
    const seen = new Uint8Array(w * h), queue = new Int32Array(w * h);
    const compIds = new Int32Array(w * h);
    let compId = 0;
    let best = null;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || seen[i]) continue;
      compId++;
      let head = 0, tail = 1, minx = w, maxx = 0, miny = h, maxy = 0;
      queue[0] = i; seen[i] = 1; compIds[i] = compId;
      while (head < tail) {
        const pos = queue[head++], x = pos % w, y = (pos / w) | 0;
        if (x < minx) minx = x; if (x > maxx) maxx = x;
        if (y < miny) miny = y; if (y > maxy) maxy = y;
        const adjacent = [pos - w, pos + w, x > 0 ? pos - 1 : -1, x < w - 1 ? pos + 1 : -1];
        for (let j = 0; j < 4; j++) {
          const q = adjacent[j];
          if (q >= 0 && q < mask.length && mask[q] && !seen[q]) {
            seen[q] = 1;
            compIds[q] = compId;
            queue[tail++] = q;
          }
        }
      }
      const bw = maxx - minx + 1, bh = maxy - miny + 1, ar = bw / bh;
      const centered = (minx < w * 0.5 && maxx > w * 0.5 && miny < h * 0.5 && maxy > h * 0.5);
      const plausible = centered && bw > w * 0.34 && bh > h * 0.35 && ar > 0.48 && ar < 0.96;
      const score = tail + (plausible ? w * h * 0.14 : 0);
      if (plausible && (!best || score > best.score)) best = {minx, miny, maxx, maxy, area: tail, score, ar, compId};
    }
    if (best) {
      const fitted = fitTrueQuadFromComponent(compIds, best.compId, w, h, best.minx, best.miny, best.maxx, best.maxy, cardRatio || RATIO);
      if (fitted) {
        best.trueQuadSmall = fitted.quadSmall;
        best.ar = fitted.ar;
      }
    }
    return best;
  }

  function inferQuad(srcCanvas, targetRatio) {
    const cardRatio = targetRatio || RATIO;
    const sw = srcCanvas.width, sh = srcCanvas.height;
    const sf = Math.min(1, 430 / sw, 600 / sh);
    const w = Math.max(80, Math.round(sw * sf)), h = Math.max(112, Math.round(sh * sf));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', {willReadFrequently: true});
    ctx.drawImage(srcCanvas, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h), d = pixels.data;
    releaseCanvas(cv);

    const bgSamples = [];
    for (const [x, y] of [[2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3]]) {
      const i = (y * w + x) * 4;
      bgSamples.push([d[i], d[i + 1], d[i + 2]]);
    }
    const bg = [0, 1, 2].map(k => median(bgSamples.map(a => a[k])));
    const rawCands = ['generic', 'blue', 'yellow'].map(mode => {
      const c = connectedMask(pixels, mode, bg, cardRatio);
      if (!c) return null;
      const bw = c.maxx - c.minx + 1, bh = c.maxy - c.miny + 1;
      const xr = bw / w, yr = bh / h;
      const relativeArea = c.area / (w * h);
      const aspectDifference = Math.abs(c.ar - cardRatio);
      // Le masque générique (fond vs carte entière) est privilégié pour ne pas rogner une illustration bleue/jaune interne
      const confidence = clamp(0.78 - (aspectDifference * 0.85) + (relativeArea * 0.24) - (mode === 'generic' ? 0 : 0.06), 0, 0.96);
      return {...c, bw, bh, bboxArea: bw * bh, mode, confidence, relativeArea, coverage: xr * yr};
    }).filter(Boolean);

    const genCand = rawCands.find(c => c.mode === 'generic' && Math.abs(c.ar - cardRatio) < 0.14);
    const candidates = rawCands.filter(c => {
      if (genCand && c.mode !== 'generic') {
        const insideGeneric = c.minx >= genCand.minx + 2 && c.maxx <= genCand.maxx - 2 && c.miny >= genCand.miny + 2 && c.maxy <= genCand.maxy - 2;
        if (insideGeneric && genCand.bboxArea > c.bboxArea * 1.06) return false;
      }
      return true;
    }).sort((a, b) => b.confidence - a.confidence);

    if (candidates.length) {
      const best = candidates[0];
      if (Array.isArray(best.trueQuadSmall) && best.trueQuadSmall.length === 4) {
        const qFull = best.trueQuadSmall.map(([px, py]) => [clamp((px + 0.5) / sf, 0, sw), clamp((py + 0.5) / sf, 0, sh)]);
        return {
          quad: qFull,
          confidence: clamp(best.confidence + 0.05, 0, 0.98),
          reason: 'Quadrilatère 4 coins (' + best.mode + ')',
          method: 'true_quad',
          isTrueQuad: true
        };
      }
      const x0 = clamp((best.minx + 0.5) / sf, 0, sw);
      const y0 = clamp((best.miny + 0.5) / sf, 0, sh);
      const x1 = clamp((best.maxx + 0.5) / sf, 0, sw);
      const y1 = clamp((best.maxy + 0.5) / sf, 0, sh);
      return {quad: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], confidence: best.confidence, reason: 'Contour ' + best.mode, method: 'automatique', isTrueQuad: false};
    }

    const gradQuad = detectGradientQuad(srcCanvas, cardRatio);
    if (gradQuad) {
      return {
        quad: gradQuad.quad,
        confidence: gradQuad.confidence,
        reason: 'Contour par gradient optique (fond texturé)',
        method: gradQuad.method
      };
    }

    const fullQuad = fullFrameFallbackQuad(srcCanvas, cardRatio);
    return {
      quad: fullQuad.quad,
      confidence: fullQuad.confidence,
      reason: 'Cadre plein format calibré (ajustable aux 4 coins)',
      method: fullQuad.method
    };
  }

  function homography(quad) {
    const uv = [[0, 0], [1, 0], [1, 1], [0, 1]], a = [];
    uv.forEach(([u, v], i) => {
      const [x, y] = quad[i];
      a.push([u, v, 1, 0, 0, 0, -x * u, -x * v, x]);
      a.push([0, 0, 0, u, v, 1, -y * u, -y * v, y]);
    });
    for (let col = 0; col < 8; col++) {
      let p = col;
      for (let row = col + 1; row < 8; row++) {
        if (Math.abs(a[row][col]) > Math.abs(a[p][col])) p = row;
      }
      if (Math.abs(a[p][col]) < 1e-10) throw new Error('Les 4 coins choisis sont alignés ou croisés.');
      [a[col], a[p]] = [a[p], a[col]];
      const z = a[col][col];
      for (let k = col; k <= 8; k++) a[col][k] /= z;
      for (let row = 0; row < 8; row++) {
        if (row !== col) {
          const m = a[row][col];
          for (let k = col; k <= 8; k++) a[row][k] -= m * a[col][k];
        }
      }
    }
    return a.map(v => v[8]);
  }

  function warp(srcCanvas, quad, targetRatio, maxWidth) {
    const cardRatio = targetRatio || RATIO;
    const top = Math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1]);
    const bot = Math.hypot(quad[2][0] - quad[3][0], quad[2][1] - quad[3][1]);
    const sideL = Math.hypot(quad[3][0] - quad[0][0], quad[3][1] - quad[0][1]);
    const sideR = Math.hypot(quad[2][0] - quad[1][0], quad[2][1] - quad[1][1]);
    const side = (sideL + sideR) / 2;
    if (top < 40 || bot < 40 || side < 55) {
      throw new Error('Zone sélectionnée trop petite pour extraire la carte.');
    }
    const width = clamp(Math.round(Math.min((top + bot) / 2, side * cardRatio)), 180, maxWidth || 680);
    const height = Math.round(width / cardRatio);
    const sctx = srcCanvas.getContext('2d', {willReadFrequently: true});
    const src = sctx.getImageData(0, 0, srcCanvas.width, srcCanvas.height), sd = src.data;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    const out = ctx.createImageData(width, height), d = out.data;
    const H = homography(quad), sw = srcCanvas.width, sh = srcCanvas.height;

    for (let y = 0; y < height; y++) {
      const v = y / Math.max(1, height - 1);
      for (let x = 0; x < width; x++) {
        const u = x / Math.max(1, width - 1), den = H[6] * u + H[7] * v + 1;
        let xx = (H[0] * u + H[1] * v + H[2]) / den, yy = (H[3] * u + H[4] * v + H[5]) / den;
        xx = clamp(xx, 0, sw - 1.001); yy = clamp(yy, 0, sh - 1.001);
        const x0 = xx | 0, y0 = yy | 0, dx = xx - x0, dy = yy - y0;
        const idx = (y * width + x) * 4, i00 = (y0 * sw + x0) * 4, i01 = i00 + 4, i10 = i00 + sw * 4, i11 = i10 + 4;
        for (let c = 0; c < 3; c++) {
          d[idx + c] = sd[i00 + c] * (1 - dx) * (1 - dy) + sd[i01 + c] * dx * (1 - dy) + sd[i10 + c] * (1 - dx) * dy + sd[i11 + c] * dx * dy;
        }
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
    return {canvas, ctx, pixels: d, width, height, source_width: Math.min(top, bot), source_height: Math.min(sideL, sideR)};
  }

  function detectGradientQuad(srcCanvas, targetRatio) {
    const cardRatio = targetRatio || RATIO;
    const sw = srcCanvas.width, sh = srcCanvas.height;
    const scale = Math.min(1, 220 / Math.max(sw, sh));
    const dw = Math.max(48, Math.round(sw * scale)), dh = Math.max(64, Math.round(sh * scale));
    const dv = document.createElement('canvas');
    dv.width = dw; dv.height = dh;
    const dctx = dv.getContext('2d', {willReadFrequently: true});
    dctx.drawImage(srcCanvas, 0, 0, dw, dh);
    const px = dctx.getImageData(0, 0, dw, dh).data;
    dv.width = 0; dv.height = 0;

    const lum = (x, y) => {
      const i = (y * dw + x) * 4;
      return 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    };
    const colEnergy = new Float32Array(dw);
    const rowEnergy = new Float32Array(dh);
    for (let y = Math.round(dh * 0.12); y < Math.round(dh * 0.88); y++) {
      for (let x = 2; x < dw - 2; x++) {
        colEnergy[x] += Math.abs(lum(x + 1, y) - lum(x - 1, y));
      }
    }
    for (let x = Math.round(dw * 0.12); x < Math.round(dw * 0.88); x++) {
      for (let y = 2; y < dh - 2; y++) {
        rowEnergy[y] += Math.abs(lum(x, y + 1) - lum(x, y - 1));
      }
    }

    const pickOuterPeak = (arr, start, end, fromRight) => {
      let maxV = 0;
      for (let i = start; i <= end; i++) if (arr[i] > maxV) maxV = arr[i];
      if (maxV <= 0) return null;
      const thr = maxV * 0.42;
      if (!fromRight) {
        let best = start, bestVal = -1;
        for (let i = start; i <= end; i++) {
          if (arr[i] >= thr) {
            best = i;
            break;
          }
          if (arr[i] > bestVal) { bestVal = arr[i]; best = i; }
        }
        return best;
      }
      let best = end, bestVal = -1;
      for (let i = end; i >= start; i--) {
        if (arr[i] >= thr) {
          best = i;
          break;
        }
        if (arr[i] > bestVal) { bestVal = arr[i]; best = i; }
      }
      return best;
    };

    const lx = pickOuterPeak(colEnergy, 1, Math.round(dw * 0.40), false);
    const rx = pickOuterPeak(colEnergy, Math.round(dw * 0.60), dw - 2, true);
    const ty = pickOuterPeak(rowEnergy, 1, Math.round(dh * 0.36), false);
    const by = pickOuterPeak(rowEnergy, Math.round(dh * 0.64), dh - 2, true);
    if (lx == null || rx == null || ty == null || by == null) return null;

    let minX = lx / scale, maxX = rx / scale, minY = ty / scale, maxY = by / scale;
    let cw = maxX - minX, ch = maxY - minY;
    const ar = cw / Math.max(1, ch);
    if (cw < sw * 0.36 || ch < sh * 0.40 || ar < 0.50 || ar > 0.92) return null;
    if (ar > 0.80) {
      const targetW = ch * cardRatio;
      const diff = (cw - targetW) / 2;
      minX += diff * 0.5;
      maxX -= diff * 0.5;
    }
    return {
      quad: [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]],
      method: 'gradient_contour',
      confidence: 0.84
    };
  }

  function fullFrameFallbackQuad(srcCanvas, targetRatio) {
    const cardRatio = targetRatio || RATIO;
    const sw = srcCanvas.width, sh = srcCanvas.height;
    const frameAr = sw / Math.max(1, sh);
    let insetX = Math.round(sw * 0.018);
    let insetY = Math.round(sh * 0.018);
    if (frameAr > 0.82) {
      const targetW = sh * 0.94 * cardRatio;
      insetX = Math.max(insetX, Math.round((sw - targetW) / 2));
    } else if (frameAr < 0.58) {
      const targetH = (sw * 0.94) / cardRatio;
      insetY = Math.max(insetY, Math.round((sh - targetH) / 2));
    }
    return {
      quad: [[insetX, insetY], [sw - insetX, insetY], [sw - insetX, sh - insetY], [insetX, sh - insetY]],
      method: 'full_frame_crop',
      confidence: 0.72
    };
  }

  function computeFullArtSymmetry(warped) {
    const {pixels: d, width: w, height: h} = warped;
    const stripL = Math.max(6, Math.round(w * 0.14));
    const stripT = Math.max(6, Math.round(h * 0.12));
    const colDiff = x => {
      let edgeSum = 0, cnt = 0;
      for (let y = Math.round(h * 0.16); y < Math.round(h * 0.84); y += 2) {
        const i = (y * w + x) * 4;
        const j = (y * w + Math.min(w - 1, x + 2)) * 4;
        edgeSum += Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]);
        cnt++;
      }
      return edgeSum / Math.max(1, cnt * 3);
    };
    const rowDiff = y => {
      let edgeSum = 0, cnt = 0;
      for (let x = Math.round(w * 0.16); x < Math.round(w * 0.84); x += 2) {
        const i = (y * w + x) * 4;
        const j = (Math.min(h - 1, y + 2) * w + x) * 4;
        edgeSum += Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]);
        cnt++;
      }
      return edgeSum / Math.max(1, cnt * 3);
    };
    const findSideTransition = (limit, fn, reverse, total) => {
      let bestPos = Math.round(total * 0.045), bestVal = -1;
      for (let k = Math.max(3, Math.round(total * 0.025)); k <= limit; k++) {
        const pos = reverse ? (total - 1 - k) : k;
        const v = fn(pos);
        if (v > bestVal) { bestVal = v; bestPos = k; }
      }
      return clamp(bestPos, Math.round(total * 0.028), Math.round(total * 0.11));
    };
    const dl = findSideTransition(stripL, colDiff, false, w);
    const dr = findSideTransition(stripL, colDiff, true, w);
    const dt = findSideTransition(stripT, rowDiff, false, h);
    const db = findSideTransition(stripT, rowDiff, true, h);
    return {
      L: dl, R: dr, T: dt, B: db,
      horizontal: clamp(Math.round(100 * dl / Math.max(1, dl + dr)), 30, 70),
      vertical: clamp(Math.round(100 * dt / Math.max(1, dt + db)), 30, 70),
      guides: {
        left: Math.round(1000 * dl / w) / 1000,
        right: Math.round(1000 * dr / w) / 1000,
        top: Math.round(1000 * dt / h) / 1000,
        bottom: Math.round(1000 * db / h) / 1000
      },
      mode: 'full_art_symmetry'
    };
  }

  function computePrintCoherence(warped, centering, qm, targetRatio) {
    const cardRatio = targetRatio || RATIO;
    const {width: w, height: h, source_width: sw, source_height: sh} = warped;
    const measuredAr = sw && sh ? (sw / Math.max(1, sh)) : (w / Math.max(1, h));
    const arDev = Math.abs(measuredAr - cardRatio) / cardRatio;
    const arPct = Math.round(clamp(100 - arDev * 160, 70, 100));
    const centBal = centering && centering.horizontal != null && centering.vertical != null
      ? Math.max(Math.abs(centering.horizontal - 50), Math.abs(centering.vertical - 50))
      : 4;
    const frameCoh = Math.round(clamp(100 - centBal * 2.2, 65, 100));
    const sharpScore = qm ? clamp((qm.sharpness || 40) * 1.4, 55, 100) : 85;
    const coherencePct = Math.round(arPct * 0.40 + frameCoh * 0.35 + sharpScore * 0.25);
    return {
      coherence_pct: clamp(coherencePct, 65, 100),
      aspect_fidelity_pct: arPct,
      ratio_label: arPct >= 90 ? (cardRatio < 0.70 ? '59×86 mm conforme' : '63×88 mm conforme') : 'Léger angle perspective',
      status: coherencePct >= 86 ? 'Impression cohérente' : 'Tolérance modérée'
    };
  }

  function qualityMetrics(warped) {
    const {pixels: d, width: w, height: h} = warped;
    const vals = [];
    let lap = 0, lap2 = 0, n = 0, bright = 0, total = 0;
    const lum = (x, y) => { const i = (y * w + x) * 4; return 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; };
    const step = (w > 480 || h > 640) ? 3 : 2;
    for (let y = Math.round(h * 0.08); y < h * 0.92; y += step) {
      for (let x = Math.round(w * 0.08); x < w * 0.92; x += step) {
        total++;
        const k = (y * w + x) * 4;
        const isGlare = d[k] > 248 && d[k + 1] > 248 && d[k + 2] > 248;
        if (isGlare) {
          bright++;
          continue; // Ne pas laisser les reflets holo brûlés gonfler artificiellement le score de netteté
        }
        const c = lum(x, y);
        const v = 4 * c - lum(x - 1, y) - lum(x + 1, y) - lum(x, y - 1) - lum(x, y + 1);
        const av = Math.abs(v);
        vals.push(av);
        lap += v; lap2 += v * v; n++;
      }
    }
    const variance = n > 20 ? Math.max(0, lap2 / n - (lap / n) ** 2) : 0;
    vals.sort((a, b) => a - b);
    const p88 = vals.length ? vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.88))] : 0;
    const sharp = Math.max(variance, p88 * 1.25);
    return {
      sharpness: Math.round(sharp * 10) / 10,
      glare_pct: Math.round(1000 * bright / Math.max(1, total)) / 10
    };
  }

  // Mesure géométrique des bordures imprimées sur le Recto ET le Verso, calibrée par univers TCG
  function centeringFromPrintedFrame(warped, isBack, game) {
    const {pixels: d, width: w, height: h} = warped;
    const cfg = getUniverseConfig(game);
    const isDarkFrame = !isBack && cfg.borderStyle === 'dark_black';
    const isThinFrame = !isBack && cfg.borderStyle === 'thin_frame';
    const pxAt = (x, y) => {
      const cx = clamp(x | 0, 0, w - 1), cy = clamp(y | 0, 0, h - 1);
      const i = (cy * w + cx) * 4;
      return [d[i], d[i + 1], d[i + 2], 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]];
    };

    function detectBorderSide(side) {
      const horizontal = (side === 'L' || side === 'R');
      const N = horizontal ? w : h;
      // Sur MTG/Lorcana côté bas (footer noir avec texte blanc centré), échantillonner les zones propres autour du texte
      const samples = horizontal
        ? [0.18, 0.25, 0.33, 0.42, 0.58, 0.67, 0.75, 0.82]
        : (isDarkFrame && side === 'B'
            ? [0.16, 0.22, 0.28, 0.34, 0.66, 0.72, 0.78, 0.84]
            : [0.20, 0.28, 0.36, 0.45, 0.55, 0.64, 0.72, 0.80]);

      const coord = (v, s) => {
        if (horizontal) return [side === 'L' ? v : w - 1 - v, Math.round(h * s)];
        return [Math.round(w * s), side === 'T' ? v : h - 1 - v];
      };

      const refStart = Math.max(2, Math.round(N * (isThinFrame ? 0.008 : 0.010)));
      const refEnd = Math.max(refStart + 2, Math.round(N * (isThinFrame ? 0.016 : 0.020)));
      const sliceBorders = samples.map(s => {
        const rs = [], gs = [], bs = [];
        for (let v = refStart; v <= refEnd; v++) {
          const [x, y] = coord(v, s);
          const [r, g, b] = pxAt(x, y);
          rs.push(r); gs.push(g); bs.push(b);
        }
        return [median(rs), median(gs), median(bs)];
      });

      const minPct = isBack ? 0.015 : (cfg.borderSearchMinPct || 0.015);
      const maxPct = isBack ? 0.185 : (cfg.borderSearchMaxPct || 0.185);
      const st = Math.max(2, Math.floor(N * minPct));
      const en = Math.max(st + 6, Math.floor(N * maxPct));
      const stepG = isThinFrame ? 1 : 2;
      const profile = [];

      for (let v = st; v < en; v++) {
        const vals = [];
        for (let si = 0; si < samples.length; si++) {
          const s = samples[si];
          const [br, bg, bb] = sliceBorders[si];
          const [x1, y1] = coord(v - stepG, s);
          const [x2, y2] = coord(v + stepG, s);
          const p1 = pxAt(x1, y1), p2 = pxAt(x2, y2);
          const gradRgb = Math.abs(p2[0] - p1[0]) + Math.abs(p2[1] - p1[1]) + Math.abs(p2[2] - p1[2]);
          const gradLum = Math.abs(p2[3] - p1[3]);
          const distBefore = Math.hypot(p1[0] - br, p1[1] - bg, p1[2] - bb);
          const distAfter = Math.hypot(p2[0] - br, p2[1] - bg, p2[2] - bb);
          const borderJump = Math.max(0, distAfter - distBefore * 0.55);
          // Sur cadre noir (MTG / Lorcana / FAB), favoriser la sortie franche d'une bordure sombre vers l'intérieur coloré/clair
          const darkBonus = (isDarkFrame && p1[3] < 62 && p2[3] > p1[3] + 18) ? 14 : 0;
          vals.push(gradRgb * 0.42 + gradLum * 0.75 + borderJump * 0.58 + darkBonus);
        }
        vals.sort((a, b) => a - b);
        const trimmed = vals.length >= 6 ? vals.slice(1, -1) : vals;
        const avg = trimmed.reduce((acc, val) => acc + val, 0) / Math.max(1, trimmed.length);
        profile.push([v, avg]);
      }

      const sorted = [...profile].sort((a, b) => b[1] - a[1]);
      const bgEnergy = median(profile.map(p => p[1]));
      const [bestDist, bestStrength] = sorted[0] || [null, 0];
      if (bestDist === null || bestStrength < 2.2) return null;

      // Contrôle de cohérence inter-coupes (pair vs impair)
      const subPeaks = [0, 1].map(parity => {
        let pk = [bestDist, -1];
        for (let v = st; v < en; v++) {
          let tot = 0, cnt = 0;
          for (let si = parity; si < samples.length; si += 2) {
            const s = samples[si];
            const [x1, y1] = coord(v - 2, s), [x2, y2] = coord(v + 2, s);
            const p1 = pxAt(x1, y1), p2 = pxAt(x2, y2);
            tot += Math.abs(p2[0] - p1[0]) + Math.abs(p2[1] - p1[1]) + Math.abs(p2[2] - p1[2]) + Math.abs(p2[3] - p1[3]);
            cnt++;
          }
          const score = tot / Math.max(1, cnt);
          if (score > pk[1]) pk = [v, score];
        }
        return pk[0];
      });
      const variation = Math.max(Math.abs(subPeaks[0] - bestDist), Math.abs(subPeaks[1] - bestDist));
      const strong = bestStrength >= 10 && bestStrength >= bgEnergy * 1.18 && variation <= N * 0.030;
      return {
        distance: bestDist,
        strength: Math.round(bestStrength * 10) / 10,
        high_confidence: strong,
        jackknife_variation_px: variation
      };
    }

    const Lraw = detectBorderSide('L'), Rraw = detectBorderSide('R'), Traw = detectBorderSide('T'), Braw = detectBorderSide('B');
    const missingAny = !Lraw || !Rraw || !Traw || !Braw;
    const missingAll = !Lraw && !Rraw && !Traw && !Braw;
    const symFb = missingAny ? computeFullArtSymmetry(warped) : null;

    const L = Lraw || {distance: symFb.L, strength: 3.0, high_confidence: false, jackknife_variation_px: 2};
    const R = Rraw || {distance: symFb.R, strength: 3.0, high_confidence: false, jackknife_variation_px: 2};
    const T = Traw || {distance: symFb.T, strength: 3.0, high_confidence: false, jackknife_variation_px: 2};
    const B = Braw || {distance: symFb.B, strength: 3.0, high_confidence: false, jackknife_variation_px: 2};

    const horizontal = clamp(Math.round(100 * L.distance / Math.max(1, L.distance + R.distance)), 22, 78);
    const vertical = clamp(Math.round(100 * T.distance / Math.max(1, T.distance + B.distance)), 22, 78);
    const highConf = Boolean(!missingAny && Lraw.high_confidence && Rraw.high_confidence && Traw.high_confidence && Braw.high_confidence);
    const guides = {
      left: clamp(L.distance / Math.max(1, w), 0.015, 0.35),
      right: clamp(R.distance / Math.max(1, w), 0.015, 0.35),
      top: clamp(T.distance / Math.max(1, h), 0.015, 0.35),
      bottom: clamp(B.distance / Math.max(1, h), 0.015, 0.35)
    };
    const mode = missingAll ? 'full_art_symmetry' : (missingAny ? 'hybrid' : 'printed_frame');
    let reason = 'Transitions de bordure imprimée détectées';
    if (mode === 'full_art_symmetry') {
      reason = 'Symétrie Full-Art / SIR mesurée sur bordures visuelles';
    } else if (mode === 'hybrid') {
      reason = 'Centrage hybride (bordure imprimée + symétrie Full-Art)';
    } else if (!highConf) {
      reason = 'Mesure géométrique indicative (contraste de bordure modéré ou foil)';
    }
    return {horizontal, vertical, high_confidence: highConf, mode, reason, edges: {L, R, T, B}, guides};
  }

  function classifySymmetry(hPct, vPct) {
    if (hPct == null || vPct == null) {
      return {label: 'Symétrie à confirmer (ajustez les 4 coins)', pill: 'amber', color: 'var(--amber)', worst: null};
    }
    const worst = Math.max(hPct, 100 - hPct, vPct, 100 - vPct);
    if (worst <= 55) {
      return {label: 'Symétrie excellente ≤ 55/45', pill: 'green', color: 'var(--accent)', worst};
    }
    if (worst <= 60) {
      return {label: 'Symétrie standard ≤ 60/40', pill: 'amber', color: 'var(--amber)', worst};
    }
    return {label: 'Décentrage marqué > 60/40', pill: 'red', color: 'var(--red)', worst};
  }

  // ───────────────────────── Calcul objectif des 4 sous-notes (1.0–10.0 par 0.5) ─────────────────────────

  function scoreCenteringFromWorst(worstPct, lrShort, tbShort, game) {
    if (worstPct == null || !Number.isFinite(worstPct)) {
      return {
        score: 7.5,
        note: 'Centrage non mesuré automatiquement (calibrez les 4 coins pour affiner)'
      };
    }
    const config = getUniverseConfig(game);
    const centering = config.centering;
    const ratioTxt = `pire ratio ${Math.round(worstPct)}/${100 - Math.round(worstPct)}` + (lrShort && tbShort ? ` (G/D ${lrShort} · H/B ${tbShort})` : '');
    if (worstPct <= centering.perfect) return {score: 10.0, note: `Symétrie quasi parfaite ≤ ${centering.perfect}/${100 - centering.perfect} — ${ratioTxt}`};
    if (worstPct <= centering.excellent) return {score: 9.5, note: `Symétrie excellente ≤ ${centering.excellent}/${100 - centering.excellent} — ${ratioTxt}`};
    if (worstPct <= centering.good) return {score: 9.0, note: `Symétrie très propre ≤ ${centering.good}/${100 - centering.good} — ${ratioTxt}`};
    if (worstPct <= centering.standard) return {score: 8.5, note: `Symétrie standard ≤ ${centering.standard}/${100 - centering.standard} — ${ratioTxt}`};
    if (worstPct <= 63) return {score: 7.5, note: `Décentrage léger ≤ 63/37 — ${ratioTxt}`};
    if (worstPct <= 65) return {score: 7.0, note: `Décentrage modéré ≤ 65/35 — ${ratioTxt}`};
    if (worstPct <= 68) return {score: 6.0, note: `Décentrage marqué ≤ 68/32 — ${ratioTxt}`};
    if (worstPct <= 70) return {score: 5.5, note: `Décentrage prononcé ≤ 70/30 — ${ratioTxt}`};
    if (worstPct <= 75) return {score: 4.5, note: `Décentrage fort > 70/30 — ${ratioTxt}`};
    return {score: 3.5, note: `Décentrage très important — ${ratioTxt}`};
  }

  // Extraction des 4 coins zoomés + détection de blanchiment/usure sur les sommets et netteté des pointes
  function inspectCorners(warped, isBack, game) {
    const {pixels: d, width: w, height: h, canvas} = warped;
    const keys = {TL: [0, 0], TR: [1, 0], BL: [0, 1], BR: [1, 1]};
    const crops = {}, whitening = {}, cornerScores = {};
    const config = getUniverseConfig(game);
    const pw = Math.max(36, Math.round(w * config.cornerWidthPct)), ph = Math.max(36, Math.round(h * config.cornerHeightPct));

    const pxLumSat = (x, y) => {
      const cx = clamp(x | 0, 0, w - 1), cy = clamp(y | 0, 0, h - 1);
      const i = (cy * w + cx) * 4;
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      return [r, g, b, lum, sat];
    };

    Object.entries(keys).forEach(([key, [rx, ry]]) => {
      const x = rx ? w - pw : 0, y = ry ? h - ph : 0;
      const sub = document.createElement('canvas');
      sub.width = 160; sub.height = 160;
      sub.getContext('2d').drawImage(canvas, x, y, pw, ph, 0, 0, 160, 160);
      crops[key] = sub.toDataURL('image/jpeg', 0.88);
      releaseCanvas(sub);

      // Couleur de référence dans la bordure saine (à l'intérieur du coin, hors pointe extrême)
      // Les positions dépendent de l'univers (config.whiteningRefInset et whiteningSampleInset)
      const refLums = [], refSats = [], refRs = [], refGs = [], refBs = [];
      const refInset = config.whiteningRefInset;
      const sampleInset = config.whiteningSampleInset;
      for (let yi = Math.round(ph * refInset); yi <= Math.round(ph * sampleInset); yi += 2) {
        for (let xi = Math.round(pw * refInset); xi <= Math.round(pw * sampleInset); xi += 2) {
          const xx = rx ? w - 1 - xi : xi, yy = ry ? h - 1 - yi : yi;
          const [r, g, b, lum, sat] = pxLumSat(xx, yy);
          refRs.push(r); refGs.push(g); refBs.push(b); refLums.push(lum); refSats.push(sat);
        }
      }
      const refLum = median(refLums);
      const refSat = median(refSats);
      const refR = median(refRs), refG = median(refGs), refB = median(refBs);

      // Analyse du coin physique (inset >= 9% du patch pour éviter le rayon arrondi externe 63x88 & l'ombre de table)
      let wearCount = 0, tipTotal = 0;
      const yStart = Math.max(4, Math.round(ph * 0.09)), yEnd = Math.round(ph * 0.40);
      const xStart = Math.max(4, Math.round(pw * 0.09)), xEnd = Math.round(pw * 0.40);
      for (let yi = yStart; yi < yEnd; yi += 2) {
        for (let xi = xStart; xi < xEnd; xi += 2) {
          if (xi > pw * 0.25 && yi > ph * 0.25) continue;
          const xx = rx ? w - 1 - xi : xi, yy = ry ? h - 1 - yi : yi;
          const [r, g, b, lum, sat] = pxLumSat(xx, yy);
          if (r > 250 && g > 250 && b > 250) continue;
          tipTotal++;
          const colorDist = Math.hypot(r - refR, g - refG, b - refB);
          const brightWear = (refLum < 175)
            ? (lum > refLum + 34 && lum > 168 && sat < Math.max(42, refSat * 0.75))
            : (lum > 236 && sat < 24 && lum > refLum + 16);
          const darkFray = colorDist > 74 && Math.abs(lum - refLum) > 45;
          if (brightWear || darkFray) wearCount++;
        }
      }
      const wearPct = Math.round(1000 * wearCount / Math.max(1, tipTotal)) / 10;

      // Indice liseré Verso pour TOUTES les bordures sombres (dos bleu Pokémon, noir/marron MTG, marron Yu-Gi-Oh!, noir Lorcana/OP)
      const isDarkBack = isBack && (config.darkBackBorder !== false) && refLum < 142;
      if (!isDarkBack) {
        whitening[key] = wearPct;
      } else {
        let num = 0, total = 0;
        const whiteLumMin = refLum < 70 ? 132 : 168;
        for (let yi = Math.round(ph * 0.14); yi < Math.round(ph * 0.66); yi += 2) {
          for (let xi = Math.round(pw * 0.10); xi < Math.round(pw * 0.26); xi += 2) {
            const xx = rx ? w - 1 - xi : xi, yy = ry ? h - 1 - yi : yi, idx = (yy * w + xx) * 4;
            const r = d[idx], g = d[idx + 1], b = d[idx + 2];
            const lumE = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            const satE = Math.max(r, g, b) - Math.min(r, g, b);
            if (lumE > whiteLumMin && lumE > refLum + 48 && satE < 46 && lumE < 248) num++;
            total++;
          }
        }
        whitening[key] = Math.round(1000 * num / Math.max(1, total)) / 10;
      }

      const effectiveWear = isDarkBack ? Math.max(wearPct, (whitening[key] || 0) * 0.82) : wearPct;
      let sc = 10.0;
      if (effectiveWear <= 1.8) sc = 10.0;
      else if (effectiveWear <= 3.2) sc = 9.5;
      else if (effectiveWear <= 5.2) sc = 9.0;
      else if (effectiveWear <= 8.0) sc = 8.5;
      else if (effectiveWear <= 12.0) sc = 7.5;
      else if (effectiveWear <= 17.0) sc = 6.5;
      else sc = 5.0;
      cornerScores[key] = sc;
    });

    const vals = Object.values(cornerScores);
    const minC = Math.min(...vals);
    const avgC = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
    const score = roundHalf(minC * 0.65 + avgC * 0.35);
    const note = score >= 9.5
      ? 'Pointes franches et acérées, zéro blanchiment décelé aux 4 sommets'
      : (score >= 9.0
        ? 'Pointes nettes, absence de blanchiment marqué aux 4 sommets'
        : (score >= 7.5
          ? 'Légère usure ou micro-blanchiment ponctuel sur 1 à 2 coins'
          : 'Blanchiment ou émoussement visible sur les sommets'));

    return {crops, whitening, cornerScores, score, note};
  }

  // ===== Macros dédiés des 4 coins (affinage optionnel de la sous-note Coins) =====
  // dx/dy = direction dans laquelle s'étend la carte depuis la pointe (coords image : y vers le bas)
  const CORNER_MACRO_DIRS = {
    TL: {dx: 1, dy: 1, label: 'Haut gauche'},
    TR: {dx: -1, dy: 1, label: 'Haut droit'},
    BL: {dx: 1, dy: -1, label: 'Bas gauche'},
    BR: {dx: -1, dy: -1, label: 'Bas droit'}
  };

  // Analyse d'une macro coin : même métrique qu'inspectCorners (usure + liseré clair) sur patch haute résolution
  async function analyzeCornerMacro(dataUrl, cornerKey) {
    const dir = CORNER_MACRO_DIRS[cornerKey] || CORNER_MACRO_DIRS.TL;
    const bounded = await loadBoundedSource(dataUrl);
    const src = bounded.canvas;
    const maxDim = 900;
    const sc = Math.min(1, maxDim / Math.max(src.width, src.height));
    const w = Math.max(240, Math.round(src.width * sc));
    const h = Math.max(240, Math.round(src.height * sc));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', {willReadFrequently: true});
    ctx.drawImage(src, 0, 0, w, h);
    const id = ctx.getImageData(0, 0, w, h);
    const d = id.data;
    releaseCanvas(bounded.canvas);

    // La pointe est supposée au centre du repère (guidage caméra)
    const tipX = w * 0.5, tipY = h * 0.5;
    const ps = Math.max(120, Math.round(Math.min(w, h) * 0.46));
    const inBounds = (x, y) => x >= 0 && y >= 0 && x < w && y < h;
    let oob = 0, tot = 0;
    const sampleP = (u, v) => {
      const sx = Math.round(tipX + dir.dx * u), sy = Math.round(tipY + dir.dy * v);
      tot++;
      if (!inBounds(sx, sy)) { oob++; return [0, 0, 0, 0, 0]; }
      const i = (sy * w + sx) * 4;
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      return [r, g, b, lum, sat];
    };
    const isWhite = (r, g, b) => r > 225 && g > 225 && b > 225;

    // Couleur de référence = intérieur sain de la carte (anneau 26–52 % du patch, comme inspectCorners)
    const refLums = [], refSats = [], refRs = [], refGs = [], refBs = [];
    for (let yi = Math.round(ps * 0.26); yi <= Math.round(ps * 0.52); yi += 2) {
      for (let xi = Math.round(ps * 0.26); xi <= Math.round(ps * 0.52); xi += 2) {
        const [r, g, b, lum, sat] = sampleP(xi, yi);
        refRs.push(r); refGs.push(g); refBs.push(b); refLums.push(lum); refSats.push(sat);
      }
    }
    const refLum = median(refLums);
    const refSat = median(refSats);
    const refR = median(refRs), refG = median(refGs), refB = median(refBs);

    // Usure / effilochure près de la pointe (inset 9 %, hors carré interne 25 %)
    let wearCount = 0, tipTotal = 0;
    const yStart = Math.max(4, Math.round(ps * 0.09)), yEnd = Math.round(ps * 0.40);
    const xStart = Math.max(4, Math.round(ps * 0.09)), xEnd = Math.round(ps * 0.40);
    for (let yi = yStart; yi < yEnd; yi += 2) {
      for (let xi = xStart; xi < xEnd; xi += 2) {
        if (xi > ps * 0.25 && yi > ps * 0.25) continue;
        const [r, g, b, lum, sat] = sampleP(xi, yi);
        if (isWhite(r, g, b)) continue;
        tipTotal++;
        const colorDist = Math.hypot(r - refR, g - refG, b - refB);
        const brightWear = (refLum < 175)
          ? (lum > refLum + 34 && lum > 168 && sat < Math.max(42, refSat * 0.75))
          : (lum > 236 && sat < 24 && lum > refLum + 16);
        const darkFray = colorDist > 74 && Math.abs(lum - refLum) > 45;
        if (brightWear || darkFray) wearCount++;
      }
    }
    const wearPct = Math.round(1000 * wearCount / Math.max(1, tipTotal)) / 10;

    // Liseré clair suspect : bande blanche qui mord sur la zone colorée près de la pointe
    let whiteCount = 0, edgeTotal = 0;
    const bands = [[0.08, 0.60, 0.10, 0.26], [0.10, 0.26, 0.08, 0.60]];
    for (const [u0, u1, v0, v1] of bands) {
      for (let yi = Math.round(v0 * ps); yi < Math.round(v1 * ps); yi += 2) {
        for (let xi = Math.round(u0 * ps); xi < Math.round(u1 * ps); xi += 2) {
          const [r, g, b] = sampleP(xi, yi);
          edgeTotal++;
          if (isWhite(r, g, b)) whiteCount++;
        }
      }
    }
    const whiteningPct = Math.round(1000 * whiteCount / Math.max(1, edgeTotal)) / 10;

    let cornerScore = 10.0;
    if (wearPct <= 1.8) cornerScore = 10.0;
    else if (wearPct <= 3.2) cornerScore = 9.5;
    else if (wearPct <= 5.2) cornerScore = 9.0;
    else if (wearPct <= 8.0) cornerScore = 8.5;
    else if (wearPct <= 12.0) cornerScore = 7.5;
    else if (wearPct <= 17.0) cornerScore = 6.5;
    else cornerScore = 5.0;
    if (whiteningPct > 72) cornerScore = Math.max(1, cornerScore - 1.0);
    else if (whiteningPct > 55) cornerScore = Math.max(1, cornerScore - 0.5);
    cornerScore = roundHalf(cornerScore);

    const confidence = (tot > 0 && oob / tot > 0.12) || tipTotal < 30 || refLum > 232 ? 'low' : 'ok';

    // Vignette du patch analysé (orientation réelle conservée)
    const px0 = clamp(Math.round(tipX + (dir.dx > 0 ? 0 : -ps)), 0, Math.max(0, w - ps));
    const py0 = clamp(Math.round(tipY + (dir.dy > 0 ? 0 : -ps)), 0, Math.max(0, h - ps));
    const th = document.createElement('canvas');
    th.width = 160; th.height = 160;
    th.getContext('2d').drawImage(cv, px0, py0, ps, ps, 0, 0, 160, 160);
    const thumb = th.toDataURL('image/jpeg', 0.85);
    releaseCanvas(th);
    releaseCanvas(cv);

    return {score: cornerScore, wearPct, whiteningPct, thumb, confidence, oobPct: Math.round(100 * oob / Math.max(1, tot))};
  }

  async function analyzeAndStoreCornerMacro(key, dataUrl) {
    cornerMacros[key] = {status: 'analyzing', dataUrl, thumb: ''};
    if (getFrontRec()) displayReport();
    try {
      const res = await analyzeCornerMacro(dataUrl, key);
      cornerMacros[key] = Object.assign({status: 'done', dataUrl}, res);
    } catch (e) {
      cornerMacros[key] = {status: 'error', dataUrl, error: String((e && e.message) || e)};
    }
    if (getFrontRec()) displayReport();
  }

  // ===== Caméra macro guidée (réticule orienté par coin) =====
  let cornerCamStream = null;
  let cornerCamKey = null;

  function cornerGuideSvg(key) {
    const d = CORNER_MACRO_DIRS[key] || CORNER_MACRO_DIRS.TL;
    const ex = 50 + d.dx * 36, ey = 50 + d.dy * 36;
    const zx = Math.min(50, ex), zy = Math.min(50, ey);
    const zw = Math.abs(ex - 50), zh = Math.abs(ey - 50);
    return `<svg viewBox="0 0 100 100" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%">
      <rect x="${zx}" y="${zy}" width="${zw}" height="${zh}" fill="rgba(14,124,144,0.07)" stroke="rgba(255,255,255,0.30)" stroke-width="0.5" stroke-dasharray="2 2" vector-effect="non-scaling-stroke"/>
      <path d="M50 50 L${ex} 50 M50 50 L50 ${ey}" stroke="#FFD166" stroke-width="0.9" fill="none" vector-effect="non-scaling-stroke" stroke-linecap="round"/>
      <circle cx="50" cy="50" r="3.4" fill="none" stroke="#FFD166" stroke-width="0.5" opacity="0.55" vector-effect="non-scaling-stroke"/>
      <circle cx="50" cy="50" r="1.6" fill="#FFD166"/>
    </svg>`;
  }

  let cornerCamTorchOn = false;

  async function applyMacroCamConstraints(vTrack, opts = {}) {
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
      // Zoom 2x en macro pour rester à ~18-20 cm du coin (dans la plage de mise au point nette du capteur principal)
      if (!opts.skipZoom && caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number') {
        const z = Math.min(caps.zoom.max, Math.max(caps.zoom.min, 2.0));
        if (Number.isFinite(z)) adv.zoom = z;
      }
      const tBtn = $('gradingCornerCamTorchBtn');
      if (tBtn) tBtn.hidden = !caps.torch;
      if (typeof opts.torch === 'boolean' && caps.torch) adv.torch = opts.torch;
      if (Object.keys(adv).length) await vTrack.applyConstraints({advanced: [adv]}).catch(() => {});
      if (opts.refocus && Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
        setTimeout(() => {
          if (vTrack.readyState === 'live') {
            vTrack.applyConstraints({advanced: [{focusMode: 'continuous'}]}).catch(() => {});
          }
        }, 400);
      }
    } catch (e) {}
  }

  function closeCornerCamModal() {
    cornerCamTorchOn = false;
    if (cornerCamStream) {
      try { cornerCamStream.getTracks().forEach(t => t.stop()); } catch (e) {}
      cornerCamStream = null;
    }
    const modal = $('gradingCornerCamModal');
    const video = $('gradingCornerCamVideo');
    if (video) { try { video.pause(); video.srcObject = null; } catch (e) {} }
    if (modal) modal.style.display = 'none';
  }

  // Capture macro nette : photo haute résolution (ImageCapture) + rafale ×4 rapide, arbitrage par Laplacien + garde-fou flou
  async function captureCornerMacroBurst() {
    const video = $('gradingCornerCamVideo');
    if (!video || !cornerCamStream || !video.videoWidth) return;
    const key = cornerCamKey;
    const status = $('gradingCornerCamStatus');
    const btn = $('gradingCornerCamCapture');
    if (btn) btn.disabled = true;
    if (status) status.textContent = 'Capture macro haute netteté — restez immobile…';

    const track = cornerCamStream.getVideoTracks ? cornerCamStream.getVideoTracks()[0] : null;
    const stillPromise = (async () => {
      try {
        if (!track || track.readyState !== 'live' || typeof window.ImageCapture !== 'function' || typeof window.createImageBitmap !== 'function') return null;
        const ic = new window.ImageCapture(track);
        const blob = await Promise.race([ic.takePhoto().catch(() => null), new Promise(r => setTimeout(() => r(null), 2500))]);
        if (!blob || !blob.size) return null;
        const bmp = await window.createImageBitmap(blob);
        const sc = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
        const scv = document.createElement('canvas');
        scv.width = Math.max(240, Math.round(bmp.width * sc));
        scv.height = Math.max(240, Math.round(bmp.height * sc));
        const sctx = scv.getContext('2d', {willReadFrequently: true});
        sctx.drawImage(bmp, 0, 0, scv.width, scv.height);
        try { bmp.close(); } catch (e) {}
        const id = sctx.getImageData(0, 0, scv.width, scv.height);
        const qm = qualityMetrics({pixels: id.data, width: scv.width, height: scv.height});
        const dUrl = scv.toDataURL('image/jpeg', 0.93);
        releaseCanvas(scv);
        return {sharp: qm.sharpness, glare: qm.glare_pct, dataUrl: dUrl, hiRes: true};
      } catch (e) { return null; }
    })();

    const vw = video.videoWidth, vh = video.videoHeight;
    const BURST = 4, INTERVAL = 95;
    const capW = Math.min(vw, 1280);
    const capH = Math.max(1, Math.round(vh * capW / vw));
    const cv = document.createElement('canvas');
    cv.width = capW; cv.height = capH;
    const ctx = cv.getContext('2d', {willReadFrequently: true});
    const frames = [];
    for (let i = 0; i < BURST; i++) {
      ctx.drawImage(video, 0, 0, capW, capH);
      const id = ctx.getImageData(0, 0, capW, capH);
      const qm = qualityMetrics({pixels: id.data, width: capW, height: capH});
      frames.push({sharp: qm.sharpness, glare: qm.glare_pct, dataUrl: cv.toDataURL('image/jpeg', 0.92), hiRes: false});
      if (i < BURST - 1) await new Promise(r => setTimeout(r, INTERVAL));
      if (!cornerCamStream || cornerCamKey !== key) break;
    }
    releaseCanvas(cv);
    const stillFrame = await stillPromise;
    if (stillFrame) frames.push(stillFrame);

    if (navigator.vibrate) { try { navigator.vibrate(18); } catch (e) {} }
    if (btn) btn.disabled = false;
    if (!frames.length) { if (status) status.textContent = 'Capture impossible — réessayez.'; return; }

    frames.sort((a, b) => (b.sharp - a.sharp) || (a.glare - b.glare));
    const best = frames[0];
    if (best.sharp < 20) {
      if (status) status.textContent = '⚠️ Image trop floue — reculez légèrement (~20 cm) et touchez l’écran pour faire le point.';
      notify('Macro trop floue — reculez à ~20 cm et touchez l’écran pour refaire le point.');
      return;
    }
    closeCornerCamModal();
    void analyzeAndStoreCornerMacro(key, best.dataUrl);
  }

  async function openCornerMacroCam(key) {
    cornerCamKey = key;
    const dir = CORNER_MACRO_DIRS[key] || CORNER_MACRO_DIRS.TL;
    let modal = $('gradingCornerCamModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'gradingCornerCamModal';
      modal.style.cssText = 'position:fixed;inset:0;z-index:10000;background:#0B0D14;display:none;flex-direction:column;color:#FFFDF8';
      modal.innerHTML = `
        <div class="spread" style="padding:calc(10px + env(safe-area-inset-top)) 14px 10px;align-items:flex-start;gap:8px">
          <div style="min-width:0">
            <strong id="gradingCornerCamTitle" style="font-size:15px"></strong>
            <div class="small" style="opacity:.72;margin-top:2px">Tenez à ~18–20 cm (zoom ×2 auto) · touchez la vidéo pour faire le point</div>
          </div>
          <div class="flex" style="gap:6px;flex-shrink:0">
            <button type="button" id="gradingCornerCamTorchBtn" hidden aria-label="Torche" style="min-width:44px;min-height:44px;border-radius:10px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.12);color:#fff;font-size:15px">🔦</button>
            <button type="button" id="gradingCornerCamClose" aria-label="Fermer" style="min-width:44px;min-height:44px;border-radius:10px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.12);color:#fff;font-size:16px">✕</button>
          </div>
        </div>
        <div style="position:relative;flex:1;overflow:hidden;background:#000">
          <video id="gradingCornerCamVideo" autoplay playsinline muted style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover"></video>
          <div id="gradingCornerCamGuide" style="position:absolute;inset:0;pointer-events:none"></div>
          <div id="gradingCornerCamStatus" class="small" style="position:absolute;left:12px;right:12px;bottom:10px;text-align:center;color:#fff;background:rgba(0,0,0,.55);border-radius:8px;padding:6px 8px"></div>
        </div>
        <div style="padding:12px calc(16px + env(safe-area-inset-right)) calc(14px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left));display:flex;align-items:center;justify-content:space-between;gap:10px">
          <button type="button" id="gradingCornerCamFileBtn" style="min-height:48px;padding:8px 14px;border-radius:12px;border:1px solid rgba(255,255,255,.3);background:rgba(255,255,255,.12);color:#fff;font-weight:700;font-size:12.5px">${window.TCGUi ? window.TCGUi.icon('image') : ''} Photo plein cadre</button>
          <button type="button" id="gradingCornerCamCapture" aria-label="Capturer la macro" style="width:74px;height:74px;border-radius:50%;border:4px solid #fff;background:linear-gradient(135deg,#0E7C90,#065F46);box-shadow:0 4px 14px rgba(0,0,0,.5);flex-shrink:0"></button>
          <span style="width:96px"></span>
        </div>
        <input type="file" id="gradingCornerMacroFileInput" accept="image/*" capture="environment" hidden>
      `;
      document.body.appendChild(modal);
      $('gradingCornerCamClose').onclick = closeCornerCamModal;
      $('gradingCornerCamCapture').onclick = captureCornerMacroBurst;
      $('gradingCornerCamTorchBtn').onclick = async () => {
        const vt = cornerCamStream && cornerCamStream.getVideoTracks ? cornerCamStream.getVideoTracks()[0] : null;
        if (!vt) return;
        cornerCamTorchOn = !cornerCamTorchOn;
        await applyMacroCamConstraints(vt, {torch: cornerCamTorchOn, skipZoom: true});
        const tb = $('gradingCornerCamTorchBtn');
        if (tb) tb.textContent = cornerCamTorchOn ? '🔦 ON' : '🔦';
      };
      $('gradingCornerCamVideo').onclick = async () => {
        const vt = cornerCamStream && cornerCamStream.getVideoTracks ? cornerCamStream.getVideoTracks()[0] : null;
        if (!vt) return;
        const st = $('gradingCornerCamStatus');
        if (st) st.textContent = 'Mise au point…';
        await applyMacroCamConstraints(vt, {refocus: true, skipZoom: true, torch: cornerCamTorchOn});
      };
      $('gradingCornerCamFileBtn').onclick = () => {
        const inp = $('gradingCornerMacroFileInput');
        if (inp) inp.click();
      };
      $('gradingCornerMacroFileInput').onchange = async () => {
        const inp = $('gradingCornerMacroFileInput');
        const file = inp && inp.files && inp.files[0];
        if (inp) inp.value = '';
        if (!file || !cornerCamKey) return;
        const key = cornerCamKey;
        try {
          const bounded = await loadBoundedSource(file);
          closeCornerCamModal();
          void analyzeAndStoreCornerMacro(key, bounded.dataUrl);
        } catch (e) {
          notify('Photo illisible — réessayez.');
        }
      };
      modal.addEventListener('click', ev => { if (ev.target === modal) closeCornerCamModal(); });
    }
    const title = $('gradingCornerCamTitle');
    if (title) title.textContent = `Macro coin ${dir.label.toUpperCase()} — ${key}`;
    const guide = $('gradingCornerCamGuide');
    if (guide) guide.innerHTML = cornerGuideSvg(key);
    const status = $('gradingCornerCamStatus');
    if (status) status.textContent = 'Caméra en cours de démarrage…';
    modal.style.display = 'flex';
    const video = $('gradingCornerCamVideo');
    try {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') throw new Error('no-gum');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {facingMode: {ideal: 'environment'}, width: {ideal: 2560}, height: {ideal: 1440}, frameRate: {ideal: 30}},
        audio: false
      });
      if (cornerCamKey !== key) { stream.getTracks().forEach(t => t.stop()); return; }
      cornerCamStream = stream;
      video.srcObject = stream;
      await video.play().catch(() => {});
      const vt = stream.getVideoTracks ? stream.getVideoTracks()[0] : null;
      if (vt) await applyMacroCamConstraints(vt, {torch: cornerCamTorchOn});
      if (status) status.textContent = 'Pointe sur le repère doré · touchez l’écran si besoin de netteté';
    } catch (e) {
      if (status) status.textContent = 'Caméra indisponible — utilisez « Photo plein cadre » (appareil photo natif, meilleure résolution).';
      notify('Caméra indisponible — photo depuis l’appareil photo conseillée.');
    }
  }

  function renderCornerMacroCardHtml() {
    const order = ['TL', 'TR', 'BL', 'BR'];
    const doneCount = order.filter(k => cornerMacros[k] && cornerMacros[k].status === 'done').length;
    const slots = order.map(key => {
      const dir = CORNER_MACRO_DIRS[key];
      const m = cornerMacros[key];
      const done = m && m.status === 'done';
      const busy = m && m.status === 'analyzing';
      const err = m && m.status === 'error';
      const border = done ? '#059669' : (err ? '#DC2626' : 'var(--line)');
      const pill = done
        ? `<span class="pill green mono" style="font-size:10.5px">Coin ${fmtHalfFr(m.score)}/10</span>`
        : busy ? `<span class="pill amber" style="font-size:10.5px">Analyse…</span>`
        : err ? `<span class="pill red" style="font-size:10.5px">Échec</span>`
        : `<span class="pill" style="font-size:10.5px">À prendre</span>`;
      const detail = done
        ? `<div class="small muted" style="width:100%;text-align:center">Usure ${m.wearPct} % · liseré ${m.whiteningPct} %${m.confidence === 'low' ? ' · ⚠️ confiance réduite' : ''}</div>`
        : err ? `<div class="small muted" style="width:100%;text-align:center">${escapeText(m.error || 'Erreur')}</div>` : '';
      return `
        <div style="border:1.5px solid ${border};border-radius:12px;background:var(--side);padding:8px;display:flex;flex-direction:column;gap:6px;align-items:center">
          <div style="width:100%;aspect-ratio:1;border-radius:8px;overflow:hidden;background:#111827;display:flex;align-items:center;justify-content:center">
            ${done && m.thumb ? `<img src="${m.thumb}" alt="Macro ${dir.label}" style="width:100%;height:100%;object-fit:cover">` : `<span style="font-size:22px;opacity:.35">◈</span>`}
          </div>
          <div class="spread" style="width:100%;gap:6px"><strong class="small">${dir.label}</strong>${pill}</div>
          ${detail}
          <button type="button" data-corner-macro="${key}" ${busy ? 'disabled' : ''} style="width:100%;min-height:44px;border-radius:10px;border:1px solid var(--accent);background:${done ? 'var(--side)' : 'var(--accent)'};color:${done ? 'var(--accent)' : '#fff'};font-weight:800;font-size:12.5px;cursor:pointer">
            ${done ? '↺ Reprendre' : '📷 Macro'}
          </button>
        </div>`;
    }).join('');
    return `
      <div class="sub-card" style="margin-top:12px" id="gradingCornerMacroCard">
        <div class="spread wrap" style="gap:8px;margin-bottom:8px">
          <div style="min-width:200px;flex:1">
            <span class="eyebrow">MACROS DÉDIÉES DES COINS — AFFINAGE OPTIONNEL (${doneCount}/4)</span>
            <p class="small muted" style="margin-top:2px">4 photos rapprochées des pointes du <strong>Recto</strong> : grossissement ×4–×6 sur la zone qui décide des notes 9,5+. La sous-note Coins est alors affinée à 60 % macros / 40 % plein cadre.</p>
          </div>
          ${doneCount >= 3 ? `<button type="button" id="gradingCornerMacroResetBtn" class="small" style="min-height:44px;padding:6px 12px">Réinitialiser</button>` : ''}
        </div>
        <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px">${slots}</div>
        <p class="small muted" style="margin-top:8px">Conseils : carte à plat sur fond uni, lumière diffuse (pas de flash frontal), pointez la <strong>pointe</strong> sur le repère doré. Chaque capture prend <strong>6 images en rafale invisible</strong> et retient automatiquement la plus nette — un léger tremblement ne pénalise plus la note.</p>
      </div>`;
  }

  // Analyse des bandes périphériques des 4 bords, adaptée au type de bordure de chaque univers
  function inspectEdges(warped, isBack, game) {
    const {pixels: d, width: w, height: h} = warped;
    const cfg = getUniverseConfig(game);
    const inset = clamp(Number(cfg.edgeSampleInset || 0.08), 0.06, 0.14);
    const px = (x, y) => {
      const cx = clamp(x | 0, 0, w - 1), cy = clamp(y | 0, 0, h - 1);
      const i = (cy * w + cx) * 4;
      const r = d[i], g = d[i + 1], b = d[i + 2];
      return [r, g, b, 0.2126 * r + 0.7152 * g + 0.0722 * b, Math.max(r, g, b) - Math.min(r, g, b)];
    };

    const edgeScores = {};
    const edgeWear = {};
    const isThin = !isBack && cfg.borderStyle === 'thin_frame';

    ['T', 'B', 'L', 'R'].forEach(side => {
      const horiz = (side === 'T' || side === 'B');
      const len = horiz ? w : h;
      const depthN = horiz ? h : w;
      const startPos = Math.round(len * (0.10 + inset)), endPos = Math.round(len * (0.90 - inset));
      const refD1 = Math.max(3, Math.round(depthN * (isThin ? 0.026 : 0.036)));
      const refD2 = Math.max(refD1 + 2, Math.round(depthN * (isThin ? 0.048 : 0.062)));
      const edgeD1 = Math.max(2, Math.round(depthN * 0.010));
      const edgeD2 = Math.max(edgeD1 + 2, Math.round(depthN * (isThin ? 0.022 : 0.028)));

      const coord = (pos, dep) => {
        if (side === 'T') return [pos, dep];
        if (side === 'B') return [pos, h - 1 - dep];
        if (side === 'L') return [dep, pos];
        return [w - 1 - dep, pos];
      };

      const refLums = [], refRs = [], refGs = [], refBs = [];
      for (let p = startPos; p < endPos; p += 4) {
        const [x, y] = coord(p, Math.round((refD1 + refD2) / 2));
        const [r, g, b, lum] = px(x, y);
        refRs.push(r); refGs.push(g); refBs.push(b); refLums.push(lum);
      }
      const refLum = median(refLums), refR = median(refRs), refG = median(refGs), refB = median(refBs);

      let anomalies = 0, total = 0;
      for (let p = startPos; p < endPos; p += 3) {
        for (let dep = edgeD1; dep <= edgeD2; dep += 2) {
          const [x, y] = coord(p, dep);
          const [r, g, b, lum, sat] = px(x, y);
          if (r > 250 && g > 250 && b > 250) continue; // exclure reflet saturé
          total++;
          const dist = Math.hypot(r - refR, g - refG, b - refB);
          // Sensibilité renforcée sur bordures très sombres (MTG noir, Lorcana, dos sombres) où un accroc blanc apparaît dès lum > 115
          const whiteNick = (refLum < 85 && lum > refLum + 42 && lum > 115 && sat < 46)
            || (refLum >= 85 && refLum < 175 && lum > refLum + 34 && lum > 170 && sat < 44)
            || (refLum >= 175 && lum > 238 && sat < 22 && lum > refLum + 15);
          const darkNick = dist > 72 && Math.abs(lum - refLum) > 45;
          if (whiteNick || darkNick) anomalies++;
        }
      }

      const pct = Math.round(1000 * anomalies / Math.max(1, total)) / 10;
      edgeWear[side] = pct;
      let sc = 10.0;
      if (pct <= 0.55) sc = 10.0;
      else if (pct <= 1.4) sc = 9.5;
      else if (pct <= 2.4) sc = 9.0;
      else if (pct <= 4.2) sc = 8.5;
      else if (pct <= 7.0) sc = 7.5;
      else if (pct <= 12.0) sc = 6.5;
      else if (pct <= 18.0) sc = 5.5;
      else sc = 4.0;
      edgeScores[side] = sc;
    });

    const vals = Object.values(edgeScores);
    const minE = Math.min(...vals);
    const avgE = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
    const score = roundHalf(minE * 0.65 + avgE * 0.35);
    const note = score >= 9.5
      ? 'Liserés périphériques impeccables, coupe franche sans aucun blanchiment'
      : (score >= 9.0
        ? 'Liserés périphériques réguliers, sans accroc ni blanchiment notable'
        : (score >= 7.5
          ? 'Micro-marques ou léger blanchiment ponctuel le long des bords'
          : 'Usure périphérique visible sur un ou plusieurs bords'));

    return {edgeScores, edgeWear, score, note};
  }

  // Analyse de la surface (anomalies haute fréquence hors illustration ; les reflets saturés n'abaissent jamais la note)
  function inspectSurface(warped, qm, game) {
    const {pixels: d, width: w, height: h} = warped;
    const cfg = getUniverseConfig(game);
    const b0 = Number(cfg.surfaceBandStart || 0.030);
    const b1 = Number(cfg.surfaceBandEnd || 0.062);
    const lumAt = (x, y) => {
      const cx = clamp(x | 0, 0, w - 1), cy = clamp(y | 0, 0, h - 1);
      const i = (cy * w + cx) * 4;
      return [d[i], d[i + 1], d[i + 2], 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]];
    };

    // Échantillonnage dans les bandes de bordure intérieure calibrées par univers, hors illustration centrale
    let hfAnomalies = 0, validSamples = 0;
    const step = 3;
    const bands = [
      {x0: Math.round(w * 0.16), x1: Math.round(w * 0.84), y0: Math.round(h * b0), y1: Math.round(h * b1), dx: 3, dy: 0},
      {x0: Math.round(w * 0.16), x1: Math.round(w * 0.84), y0: Math.round(h * (1 - b1)), y1: Math.round(h * (1 - b0)), dx: 3, dy: 0},
      {x0: Math.round(w * b0), x1: Math.round(w * b1), y0: Math.round(h * 0.16), y1: Math.round(h * 0.84), dx: 0, dy: 3},
      {x0: Math.round(w * (1 - b1)), x1: Math.round(w * (1 - b0)), y0: Math.round(h * 0.16), y1: Math.round(h * 0.84), dx: 0, dy: 3}
    ];

    bands.forEach(b => {
      for (let y = b.y0; y <= b.y1; y += step) {
        for (let x = b.x0; x <= b.x1; x += step) {
          const [r, g, bl, lum] = lumAt(x, y);
          // Règle d'or : les reflets saturés (glare) n'inventent jamais une fausse pénalité de surface
          if (r > 245 && g > 245 && bl > 245) continue;
          const [r1, g1, b1, lum1] = lumAt(x - b.dx, y - b.dy);
          const [r2, g2, b2, lum2] = lumAt(x + b.dx, y + b.dy);
          if ((r1 > 245 && g1 > 245 && b1 > 245) || (r2 > 245 && g2 > 245 && b2 > 245)) continue;
          validSamples++;
          const localSpike = Math.abs(lum - 0.5 * (lum1 + lum2));
          if (localSpike > 34) hfAnomalies++;
        }
      }
    });

    const anomalyPct = Math.round(1000 * hfAnomalies / Math.max(1, validSamples)) / 10;
    let score = 10.0;
    if (anomalyPct <= 0.55) score = 10.0;
    else if (anomalyPct <= 1.3) score = 9.5;
    else if (anomalyPct <= 2.4) score = 9.0;
    else if (anomalyPct <= 4.2) score = 8.5;
    else if (anomalyPct <= 7.0) score = 7.5;
    else if (anomalyPct <= 11.0) score = 6.5;
    else score = 5.5;

    let note = score >= 9.5
      ? 'Surface miroir homogène hors illustration, zéro micro-rayure détectée'
      : (score >= 9.0
        ? 'Surface homogène hors illustration, aucune rayure ou tache franche détectée'
        : (score >= 7.5
          ? 'Légères irrégularités locales de surface détectées'
          : 'Anomalies de surface marquées (rayures ou taches locales)'));
    if (qm && qm.glare_pct > 2.8) {
      note += ' · Zones de reflet exclues de la pénalité (fourchette élargie)';
    }
    return {score: roundHalf(score), anomalyPct, note};
  }

  function syncSideFromGuides(s) {
    if (!s || !s.guides) return;
    const g = s.guides;
    const h = clamp(Math.round(100 * g.left / Math.max(0.005, g.left + g.right)), 22, 78);
    const v = clamp(Math.round(100 * g.top / Math.max(0.005, g.top + g.bottom)), 22, 78);
    s.lr_pct = h;
    s.tb_pct = v;
    s.lr = `${h}% / ${100 - h}%`;
    s.tb = `${v}% / ${100 - v}%`;
    s.lr_short = `${h}/${100 - h}`;
    s.tb_short = `${v}/${100 - v}`;
    s.symmetry = classifySymmetry(h, v);
    const game = s.game || 'Pokemon';
    const cent = scoreCenteringFromWorst(s.symmetry.worst, s.lr_short, s.tb_short, game);
    s.centering = cent.score;
    if (s.subgrades) s.subgrades.centering = cent;
    s.status = s.symmetry.label;
    s.centering_mode = s._guidesModified ? 'adjusted_caliper' : (s.centering_mode || 'printed_frame');
  }

  // Synthèse globale Recto + Verso -> Note Théorique en fourchette [low, high] + valeur centrale + rapport PDF
  // ═══════════════════════════════════════════════════════════════════════════════
  // V5 PARTIE 2 : COLORIMÉTRIE CIELAB DU VERSO (ANTI-FAKE PHYSIQUE)
  // & ARBITRAGE DE GRADATION PAR ESPÉRANCE MATHÉMATIQUE PROBABILISTE (EV)
  // ═══════════════════════════════════════════════════════════════════════════════
  const BACK_LAB_PROFILES = {
    'Pokemon': {
      label: 'Dos Pokémon (bleu profond + centre clair)',
      borderRef: { L: 27, a: 7, b: -41 },
      fieldRef:  { L: 46, a: 1, b: -24 },
      maxBorderDeltaE: 26,
      maxHueShiftDeg: 32,
      minBorderBlueB: -16,
      maxBorderLightL: 52,
      maxBorderVioletA: 28
    },
    'MTG': {
      label: 'Dos Magic (bordure noire + champ brun/ocre)',
      borderRef: { L: 14, a: 1, b: 1 },
      fieldRef:  { L: 39, a: 12, b: 20 },
      maxBorderDeltaE: 26,
      maxFieldDeltaE: 28
    },
    'Yu-Gi-Oh!': {
      label: 'Dos Yu-Gi-Oh! (tourbillon brun chaud)',
      borderRef: { L: 34, a: 13, b: 21 },
      fieldRef:  { L: 32, a: 12, b: 19 },
      maxBorderDeltaE: 28,
      maxFieldDeltaE: 28
    },
    'One Piece': {
      label: 'Dos One Piece (bleu marine / boussole)',
      borderRef: { L: 26, a: 3, b: -24 },
      fieldRef:  { L: 42, a: 6, b: -12 },
      maxBorderDeltaE: 30,
      maxFieldDeltaE: 32
    },
    'Lorcana': {
      label: 'Dos Lorcana (bleu nuit & encre dorée)',
      borderRef: { L: 22, a: 4, b: -18 },
      fieldRef:  { L: 34, a: 6, b: -8 },
      maxBorderDeltaE: 30,
      maxFieldDeltaE: 32
    }
  };

  function rgbToLabD65(r8, g8, b8) {
    let r = r8 / 255, g = g8 / 255, b = b8 / 255;
    r = r > 0.04045 ? Math.pow((r + 0.055) / 1.055, 2.4) : (r / 12.92);
    g = g > 0.04045 ? Math.pow((g + 0.055) / 1.055, 2.4) : (g / 12.92);
    b = b > 0.04045 ? Math.pow((b + 0.055) / 1.055, 2.4) : (b / 12.92);
    const X = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
    const Y = (r * 0.2126729 + g * 0.7151522 + b * 0.0721750) / 1.00000;
    const Z = (r * 0.0193339 + g * 0.1191920 + b * 0.9503041) / 1.08883;
    const f = t => (t > 0.008856 ? Math.cbrt(t) : (7.787 * t + 16 / 116));
    const fx = f(X), fy = f(Y), fz = f(Z);
    return {
      L: 116 * fy - 16,
      a: 500 * (fx - fy),
      b: 200 * (fy - fz)
    };
  }

  function deltaE76(p, q) {
    return Math.hypot(p.L - q.L, p.a - q.a, p.b - q.b);
  }

  /**
   * Analyse colorimétrique CIELAB calibrée du verso redressé.
   * Neutralise partiellement la température d'éclairage (balance des blancs douce sur zones neutres),
   * exclut les reflets spéculaires (L* > 94) et compare le dos au profil canonique de l'univers.
   */
  function analyzeBackColorimetryLab(warpedObj, game) {
    if (!warpedObj || !warpedObj.canvas) return null;
    try {
      const src = warpedObj.canvas;
      const w = 160, h = 224;
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(src, 0, 0, w, h);
      const px = ctx.getImageData(0, 0, w, h).data;
      releaseCanvas(cv);

      // 1) Estimation douce de la dérive d'éclairage sur les pixels quasi-achromatiques (sans brûler les couleurs)
      let wbR = 0, wbG = 0, wbB = 0, wbN = 0;
      for (let i = 0; i < px.length; i += 16) {
        const r = px[i], g = px[i + 1], b = px[i + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        if (mx > 130 && mx < 240 && (mx - mn) < 26) {
          wbR += r; wbG += g; wbB += b; wbN++;
        }
      }
      let gainR = 1, gainG = 1, gainB = 1;
      if (wbN >= 18) {
        const mR = wbR / wbN, mG = wbG / wbN, mB = wbB / wbN;
        const mAvg = (mR + mG + mB) / 3;
        // Correction bornée [0.85, 1.18] pour compenser une ampoule chaude/froide sans masquer une fausse teinte
        gainR = clamp(mAvg / Math.max(1, mR), 0.85, 1.18);
        gainG = clamp(mAvg / Math.max(1, mG), 0.85, 1.18);
        gainB = clamp(mAvg / Math.max(1, mB), 0.85, 1.18);
      }

      const accBorder = { L: 0, a: 0, b: 0, n: 0, L2: 0 };
      const accField = { L: 0, a: 0, b: 0, n: 0, L2: 0 };
      for (let y = 4; y < h - 4; y += 2) {
        const yn = y / h;
        for (let x = 4; x < w - 4; x += 2) {
          const xn = x / w;
          const k = (y * w + x) * 4;
          const r = clamp(px[k] * gainR, 0, 255);
          const g = clamp(px[k + 1] * gainG, 0, 255);
          const b = clamp(px[k + 2] * gainB, 0, 255);
          const lab = rgbToLabD65(r, g, b);
          if (lab.L > 94) continue; // exclut reflets spéculaires saturés

          const inBorderRing = (xn >= 0.03 && xn <= 0.09) || (xn >= 0.91 && xn <= 0.97)
            || (yn >= 0.03 && yn <= 0.085) || (yn >= 0.915 && yn <= 0.97);
          const inField = xn >= 0.18 && xn <= 0.82 && yn >= 0.18 && yn <= 0.82;

          if (inBorderRing) {
            accBorder.L += lab.L; accBorder.a += lab.a; accBorder.b += lab.b;
            accBorder.L2 += lab.L * lab.L; accBorder.n++;
          } else if (inField) {
            accField.L += lab.L; accField.a += lab.a; accField.b += lab.b;
            accField.L2 += lab.L * lab.L; accField.n++;
          }
        }
      }
      if (accBorder.n < 30 || accField.n < 40) return null;

      const bLab = {
        L: Math.round((accBorder.L / accBorder.n) * 10) / 10,
        a: Math.round((accBorder.a / accBorder.n) * 10) / 10,
        b: Math.round((accBorder.b / accBorder.n) * 10) / 10
      };
      const fLab = {
        L: Math.round((accField.L / accField.n) * 10) / 10,
        a: Math.round((accField.a / accField.n) * 10) / 10,
        b: Math.round((accField.b / accField.n) * 10) / 10
      };
      const bChroma = Math.round(Math.hypot(bLab.a, bLab.b) * 10) / 10;
      const bHue = Math.round(((Math.atan2(bLab.b, bLab.a) * 180 / Math.PI) + 360) % 360);

      const uKey = String(game || 'Pokemon');
      const prof = BACK_LAB_PROFILES[uKey] || null;
      let score = 92;
      let status = 'coherent';
      let deltaEBorder = null;
      let deltaEField = null;
      const flags = [];

      if (prof) {
        deltaEBorder = Math.round(deltaE76(bLab, prof.borderRef) * 10) / 10;
        deltaEField = Math.round(deltaE76(fLab, prof.fieldRef) * 10) / 10;
        if (deltaEBorder > prof.maxBorderDeltaE) {
          score -= Math.min(38, Math.round((deltaEBorder - prof.maxBorderDeltaE) * 1.4));
          flags.push(`Écart colorimétrique bordure élevé (ΔE ${deltaEBorder})`);
        }
        if (prof.maxFieldDeltaE && deltaEField > prof.maxFieldDeltaE) {
          score -= Math.min(24, Math.round((deltaEField - prof.maxFieldDeltaE) * 1.1));
          flags.push(`Teinte du champ central décalée (ΔE ${deltaEField})`);
        }
        if (uKey === 'Pokemon') {
          if (bLab.L > prof.maxBorderLightL) {
            score -= 22;
            flags.push(`Dos anormalement pâle/délavé (L* ${bLab.L})`);
          }
          if (bLab.b > prof.minBorderBlueB) {
            score -= 26;
            flags.push(`Déficit de bleu profond en bordure (b* ${bLab.b})`);
          }
          if (bLab.a > prof.maxBorderVioletA) {
            score -= 18;
            flags.push(`Dérive magenta/violette marquée (a* +${bLab.a})`);
          }
        }
      } else {
        // Univers sans gabarit CIELAB dédié : contrôle de contraste minimal (détecte les copies délavées)
        if (bLab.L > 72 && fLab.L > 72) {
          score -= 18;
          flags.push('Dos très pâle / faible densité d’encre');
        }
      }

      score = clamp(Math.round(score), 20, 99);
      if (score < 58) status = 'suspect';
      else if (score < 78) status = 'vigilance';
      else status = 'coherent';

      const summary = status === 'coherent'
        ? `Colorimétrie CIELAB cohérente${prof ? ' (' + prof.label + ')' : ''}${deltaEBorder != null ? ' · ΔE bordure ' + deltaEBorder : ''}`
        : (flags.length ? flags.join(' · ') : 'Dérive colorimétrique observée : contrôlez sous lumière du jour.');

      return {
        game: uKey,
        status,
        score_100: score,
        border_lab: bLab,
        field_lab: fLab,
        border_chroma: bChroma,
        border_hue_deg: bHue,
        delta_e_border: deltaEBorder,
        delta_e_field: deltaEField,
        wb_calibrated: wbN >= 18,
        flags,
        summary
      };
    } catch (e) {
      return null;
    }
  }

  /**
   * Modèle probabiliste d'Espérance Mathématique de Gradation (EV).
   * Calcule la distribution P(G = g | mesures optiques) sur {6, 7, 8, 8.5, 9, 9.5, 10},
   * puis EV_nette = sum_g P(g) * (Prix(g) * (1 - commission) - frais - raw).
   * Indicatif uniquement : dépend des hypothèses de frais et de primes marché par palier.
   */
  function computeProbabilisticGradingEV(gradeObj, subgradesObj, rawEur, feeEur, saleFeePct, game) {
    const raw = Number(rawEur || 0);
    if (!(raw > 0) || !gradeObj) return null;
    const fee = Math.max(0, Number(feeEur ?? 25));
    const commPct = clamp(Number(saleFeePct ?? 12), 0, 45);
    const netFactor = Math.max(0.5, 1 - commPct / 100);
    const central = clamp(Number(gradeObj.central || 8.5), 1, 10);
    const low = clamp(Number(gradeObj.low ?? (central - 0.5)), 1, 10);
    const high = clamp(Number(gradeObj.high ?? (central + 0.5)), 1, 10);
    const minSub = subgradesObj
      ? Math.min(
          Number(subgradesObj.centering?.score ?? central),
          Number(subgradesObj.corners?.score ?? central),
          Number(subgradesObj.edges?.score ?? central),
          Number(subgradesObj.surface?.score ?? central)
        )
      : central;
    const hasCap = Boolean(gradeObj.cap_reason);

    // Multiplicateurs marché indicatifs par univers (MTG a une prime 10/10 plus modérée que Pokémon/One Piece/Lorcana)
    const uKey = String(game || 'Pokemon');
    const multTable = uKey === 'MTG'
      ? { 6.0: 0.70, 7.0: 0.88, 8.0: 1.08, 8.5: 1.22, 9.0: 1.42, 9.5: 1.80, 10.0: 2.35 }
      : (uKey === 'Yu-Gi-Oh!'
        ? { 6.0: 0.65, 7.0: 0.84, 8.0: 1.12, 8.5: 1.32, 9.0: 1.60, 9.5: 2.15, 10.0: 2.90 }
        : { 6.0: 0.65, 7.0: 0.85, 8.0: 1.12, 8.5: 1.35, 9.0: 1.65, 9.5: 2.25, 10.0: 3.10 });

    const bins = [6.0, 7.0, 8.0, 8.5, 9.0, 9.5, 10.0];
    const sigma = Math.max(0.45, (high - low) / 2.5);
    const rawWeights = bins.map(gVal => {
      if (gVal > high + 0.51) return 0;
      if (gVal < low - 1.01 && gVal > 6.0) return 0;
      const z = (gVal - central) / sigma;
      let w = Math.exp(-0.5 * z * z);
      // Rigueur empirique du palier 10/10 : si une sous-note < 9,0 ou plafonnement actif, probabilité de 10 fortement réduite
      if (gVal >= 10.0) {
        if (hasCap || minSub < 9.0) w *= 0.08;
        else if (minSub < 9.5) w *= 0.42;
      } else if (gVal >= 9.5 && (hasCap || minSub < 8.5)) {
        w *= 0.25;
      }
      return w;
    });

    const wSum = rawWeights.reduce((a, b) => a + b, 0) || 1;
    let evGrossEur = 0;
    let evNetEur = 0;
    let probProfit = 0;
    let prob95Plus = 0;
    let prob10 = 0;

    const distribution = bins.map((gVal, i) => {
      const prob = rawWeights[i] / wSum;
      const estEur = Math.round(raw * (multTable[gVal] || 1.0) * 100) / 100;
      const netDelta = Math.round((estEur * netFactor - raw - fee) * 100) / 100;
      evGrossEur += prob * estEur;
      evNetEur += prob * netDelta;
      if (netDelta > 0) probProfit += prob;
      if (gVal >= 9.5) prob95Plus += prob;
      if (gVal >= 10.0) prob10 += prob;
      return {
        grade: gVal,
        label: (Number.isInteger(gVal) ? String(gVal) : String(gVal).replace('.', ',')) + '/10',
        prob_pct: Math.round(prob * 1000) / 10,
        est_eur: estEur,
        net_delta_eur: netDelta
      };
    });

    evGrossEur = Math.round(evGrossEur * 100) / 100;
    evNetEur = Math.round(evNetEur * 100) / 100;
    const probProfitPct = Math.round(probProfit * 1000) / 10;
    const prob95PlusPct = Math.round(prob95Plus * 1000) / 10;
    const prob10Pct = Math.round(prob10 * 1000) / 10;

    let decision = 'keep_raw';
    let verdictLabel = 'Conserver Raw (EV nette négative)';
    let color = '#dc2626';
    if (evNetEur >= Math.max(8, fee * 0.30) && probProfitPct >= 55) {
      decision = 'grade_favorable';
      verdictLabel = 'EV positive — envoi en gradation envisageable';
      color = '#059669';
    } else if (evNetEur >= -5 && probProfitPct >= 35) {
      decision = 'borderline';
      verdictLabel = 'Zone neutre — rentable surtout si la carte décroche 9,5–10/10';
      color = '#d97706';
    }

    return {
      raw_eur: raw,
      fee_eur: fee,
      sale_fee_pct: commPct,
      ev_gross_eur: evGrossEur,
      ev_net_eur: evNetEur,
      prob_profit_pct: probProfitPct,
      prob_95_plus_pct: prob95PlusPct,
      prob_10_pct: prob10Pct,
      decision,
      verdict_label: verdictLabel,
      color,
      distribution,
      note: 'Espérance mathématique indicative pondérée sur la fourchette optique mesurée (multiplicateurs marché standards, hors rareté extrême de population).'
    };
  }

  function renderPhysicalAndLabCardHtml(report) {
    if (!report) return '';
    const lab = report.sides && report.sides.back ? report.sides.back.back_colorimetry : null;
    const phys = report.authenticity_physical || null;
    const spec = phys && phys.specular_metrics ? phys.specular_metrics : null;
    if (!lab && !spec) return '';

    const labBadgeColor = !lab ? '#64748b' : (lab.status === 'coherent' ? '#059669' : (lab.status === 'vigilance' ? '#d97706' : '#dc2626'));
    const finishNames = { standard: 'Standard (mate)', holo: 'Holo (cadre brillant)', reverse: 'Reverse (corps brillant)', full_art: 'Texturée / Full-Art' };

    return `
      <div class="sub-card" id="gradingPhysicalLabCard" style="margin-top:12px;border:1.5px solid ${lab ? labBadgeColor + '55' : 'var(--line)'}">
        <div class="spread wrap" style="gap:8px;margin-bottom:6px">
          <span class="eyebrow">🔬 CONTRÔLE PHYSIQUE — CIELAB VERSO &amp; RELIEF SPÉCULAIRE</span>
          ${lab ? `<span class="mono" style="padding:2px 9px;border-radius:999px;background:${labBadgeColor};color:#fff;font-size:11px;font-weight:800">Verso CIELAB ${lab.score_100}/100</span>` : ''}
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px;font-size:12px">
          ${lab ? `
            <div style="padding:8px 10px;border-radius:10px;background:var(--side);border:1px solid var(--line)">
              <div style="font-weight:800;color:${labBadgeColor}">${lab.status === 'coherent' ? '✓' : '⚠'} Colorimétrie Verso (${escapeText(lab.game)})</div>
              <div class="small" style="margin-top:3px">${escapeText(lab.summary)}</div>
              <div class="small muted mono" style="margin-top:4px">Bordure L*=${lab.border_lab.L} a*=${lab.border_lab.a} b*=${lab.border_lab.b} · Chroma ${lab.border_chroma}${lab.wb_calibrated ? ' · WB auto' : ''}</div>
            </div>
          ` : ''}
          ${spec ? `
            <div style="padding:8px 10px;border-radius:10px;background:var(--side);border:1px solid var(--line)">
              <div style="font-weight:800;color:#0E7C90">✨ Paire Flash / Sans-Flash</div>
              <div class="small" style="margin-top:3px">Finition mesurée : <strong>${escapeText(finishNames[spec.detectedFinish] || spec.detectedFinish || 'Standard')}</strong></div>
              <div class="small muted mono" style="margin-top:4px">Artwork Δ=${spec.artworkSpecular} · Corps Δ=${spec.bodySpecular} · Anisotropie ${spec.textureAnisotropy} · Plis/rayures ${spec.creaseAnomalyPct}%</div>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  function renderProbabilisticEvHtml(evObj) {
    if (!evObj) return '';
    const moneyFmt = v => (typeof window.fmtMoney === 'function' ? window.fmtMoney(v) : (v.toFixed(2).replace('.', ',') + ' €'));
    const signNet = evObj.ev_net_eur >= 0 ? '+' : '';
    const activeBins = evObj.distribution.filter(d => d.prob_pct >= 1.0);
    return `
      <div style="width:100%;margin-top:10px;padding:10px 12px;border-radius:12px;background:var(--side);border:1.5px solid ${evObj.color}66">
        <div class="spread wrap" style="gap:8px;margin-bottom:6px">
          <div>
            <span class="eyebrow">ARBITRAGE PAR ESPÉRANCE MATHÉMATIQUE (EV PROBABILISTE)</span>
            <div style="font-weight:850;font-size:13.5px;color:${evObj.color};margin-top:2px">${escapeText(evObj.verdict_label)}</div>
          </div>
          <div class="mono" style="text-align:right">
            <div style="font-size:18px;font-weight:900;color:${evObj.color}">${signNet}${escapeText(moneyFmt(evObj.ev_net_eur))} <span class="small muted" style="font-weight:600">EV nette</span></div>
            <div class="small muted">P(rentable) : <strong>${evObj.prob_profit_pct.toFixed(0)} %</strong> · P(≥9,5) : <strong>${evObj.prob_95_plus_pct.toFixed(0)} %</strong></div>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:6px;margin-top:8px">
          ${activeBins.map(b => `
            <div style="padding:6px 7px;border-radius:8px;border:1px solid var(--line);background:var(--card);text-align:center">
              <div class="mono" style="font-weight:800;font-size:12px">${escapeText(b.label)}</div>
              <div class="mono" style="font-size:12.5px;color:#0E7C90;font-weight:800">${b.prob_pct.toFixed(0)} %</div>
              <div class="small muted mono" style="font-size:10.5px">${b.net_delta_eur >= 0 ? '+' : ''}${b.net_delta_eur.toFixed(0)} €</div>
            </div>
          `).join('')}
        </div>
        <div class="small muted" style="margin-top:6px;font-size:11px">${escapeText(evObj.note)}</div>
      </div>
    `;
  }

  function computeFullReport(front, back, card, scanMeta) {
    const f = front || null;
    const b = back || null;
    if (f && f._guidesModified) syncSideFromGuides(f);
    if (b && b._guidesModified) syncSideFromGuides(b);
    const c = card || (typeof matchedGradeCard !== 'undefined' ? matchedGradeCard : null) || {};
    if (scanMeta) lastScanMeta = Object.assign({}, scanMeta);

    // Récupérer l'univers depuis la carte (avec fallback Pokemon)
    const game = c.tcg || c.game || 'Pokemon';

    // 1. Centrage : pire ratio G/D ou H/B mesuré
    const fWorst = f && f.symmetry && f.symmetry.worst != null ? f.symmetry.worst : null;
    const bWorst = b && b.cut_ok && b.symmetry && b.symmetry.worst != null ? b.symmetry.worst : null;
    const overallWorst = (fWorst != null && bWorst != null)
      ? Math.max(fWorst, bWorst)
      : (fWorst != null ? fWorst : bWorst);
    const centSub = scoreCenteringFromWorst(overallWorst, f?.lr_short, f?.tb_short, game);

    // 2. Coins
    const fCorners = f && f.corners != null ? f.corners : null;
    const bCorners = b && b.cut_ok && b.corners != null ? b.corners : null;
    let cornersScore = (fCorners != null && bCorners != null)
      ? roundHalf(Math.min(fCorners, bCorners) * 0.65 + ((fCorners + bCorners) / 2) * 0.35)
      : roundHalf(fCorners ?? bCorners ?? 8.5);
    const cornersNote = (f && b && b.cut_ok)
      ? (cornersScore >= 9.0 ? 'Pointes Recto/Verso nettes, sans blanchiment marqué aux 4 sommets' : 'Usure ou blanchiment ponctuel observé sur les sommets')
      : (f?.subgrades?.corners?.note || 'Évalué sur le Recto (ajoutez le Verso pour contrôler le liseré arrière)');

    // Affinage optionnel : macros dédiés des coins (recto, haute résolution) — 60 % macros / 40 % plein cadre
    let cornersMacroNote = '';
    const macroScores = ['TL', 'TR', 'BL', 'BR']
      .map(k => (cornerMacros[k] && cornerMacros[k].status === 'done' && cornerMacros[k].score != null) ? cornerMacros[k].score : null)
      .filter(v => v != null);
    if (!manualSubgrades?.corners && macroScores.length >= 3) {
      const mMin = Math.min(...macroScores);
      const mAvg = macroScores.reduce((a, b) => a + b, 0) / macroScores.length;
      const macroScore = roundHalf(mMin * 0.65 + mAvg * 0.35);
      cornersScore = roundHalf(cornersScore * 0.40 + macroScore * 0.60);
      cornersMacroNote = ` · affiné par ${macroScores.length}/4 macros coins`;
    }

    // 3. Bords
    const fEdges = f && f.edges != null ? f.edges : null;
    const bEdges = b && b.cut_ok && b.edges != null ? b.edges : null;
    const edgesScore = (fEdges != null && bEdges != null)
      ? roundHalf(Math.min(fEdges, bEdges) * 0.65 + ((fEdges + bEdges) / 2) * 0.35)
      : roundHalf(fEdges ?? bEdges ?? 8.5);
    const edgesNote = (f && b && b.cut_ok)
      ? (edgesScore >= 9.0 ? 'Bords Recto/Verso nets et continus' : 'Légères micro-marques périphériques détectées')
      : (f?.subgrades?.edges?.note || 'Évalué sur les 4 bords du Recto');

    // 4. Surface
    const fSurf = f && f.surface != null ? f.surface : null;
    const bSurf = b && b.cut_ok && b.surface != null ? b.surface : null;
    let surfaceScore = (fSurf != null && bSurf != null)
      ? roundHalf(Math.min(fSurf, bSurf) * 0.65 + ((fSurf + bSurf) / 2) * 0.35)
      : roundHalf(fSurf ?? bSurf ?? 8.5);
    const activeMeta = scanMeta || lastScanMeta || {};
    const specMeta = (activeMeta && activeMeta.specular_metrics && typeof activeMeta.specular_metrics === 'object') ? activeMeta.specular_metrics : null;
    const glareFreeCapture = Boolean(activeMeta && activeMeta.glare_free_capture);
    const creasePct = specMeta ? Number(specMeta.creaseAnomalyPct || 0) : 0;
    if (!manualSubgrades?.surface && specMeta && creasePct >= 5.0) {
      surfaceScore = Math.min(surfaceScore, 8.0);
    } else if (!manualSubgrades?.surface && specMeta && creasePct >= 2.8) {
      surfaceScore = Math.min(surfaceScore, 8.5);
    }
    const hasGlare = Boolean((f?.glare_warning && !glareFreeCapture) || b?.glare_warning);
    let surfaceNote = surfaceScore >= 9.0
      ? 'Aucune anomalie haute fréquence détectée hors illustration'
      : 'Irrégularités locales de surface détectées hors illustration';
    if (specMeta && creasePct >= 2.8) {
      surfaceNote += ` · Discontinuités spéculaires Flash/Sans-Flash (${creasePct.toFixed(1)} %)`;
    } else if (glareFreeCapture) {
      surfaceNote += ' · Surface mesurée sur albédo sans reflets';
    }
    if (hasGlare) {
      surfaceNote += ' (reflets saturés exclus de la pénalité : incertitude élargie)';
    }

    const subgrades = {
      centering: {score: roundHalf(manualSubgrades?.centering ?? centSub.score), note: centSub.note + (manualSubgrades ? ' (ajusté manuellement)' : '')},
      corners: {score: roundHalf(manualSubgrades?.corners ?? cornersScore), note: cornersNote + cornersMacroNote + (manualSubgrades ? ' (ajusté manuellement)' : '')},
      edges: {score: roundHalf(manualSubgrades?.edges ?? edgesScore), note: edgesNote + (manualSubgrades ? ' (ajusté manuellement)' : '')},
      surface: {score: roundHalf(manualSubgrades?.surface ?? surfaceScore), note: surfaceNote + (manualSubgrades ? ' (ajusté manuellement)' : '')}
    };

    // 5. Note Théorique centrale (échelle unifiée 1 à 10) : moyenne pondérée par univers, plafonnée par (min_subgrade + 1.0)
    const univCfg = getUniverseConfig(game);
    const wts = univCfg.subgradeWeights || { centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20 };
    const weighted = (
      wts.centering * subgrades.centering.score +
      wts.corners * subgrades.corners.score +
      wts.edges * subgrades.edges.score +
      wts.surface * subgrades.surface.score
    );
    const entries = [
      ['le centrage', subgrades.centering.score],
      ['les coins', subgrades.corners.score],
      ['les bords', subgrades.edges.score],
      ['la surface', subgrades.surface.score]
    ];
    entries.sort((a, b) => a[1] - b[1]);
    const [weakName, minSub] = entries[0];
    const maxAllowed = minSub + 1.0;

    let central = roundHalf(weighted);
    let capReason = null;
    if (weighted > maxAllowed + 0.01 || central > maxAllowed) {
      central = roundHalf(maxAllowed);
      capReason = `Plafonnée par ${weakName} (${fmtHalfFr(minSub)} / 10 → maximum +1,0 pt)`;
    }

    // 6. Qualité de prise de vue & largeur de fourchette obligatoire [low, high]
    const isSynthetic = Boolean(f?.is_synthetic);
    const scanSharp = (scanMeta && scanMeta.capture_sharpness != null) ? Number(scanMeta.capture_sharpness) : (lastScanMeta && lastScanMeta.capture_sharpness != null ? Number(lastScanMeta.capture_sharpness) : null);
    const hasBlur = Boolean((f && f.sharpness != null && f.sharpness < 26) || (b && b.sharpness != null && b.sharpness < 26) || (scanSharp != null && scanSharp > 0 && scanSharp < 65));
    const hasLowRes = Boolean(f?.low_res_warning || b?.low_res_warning);
    const missingBack = !b || !b.cut_ok;
    const uncalibrated = !f || !f.cut_ok || f.lr_pct == null || f.tb_pct == null;

    const issues = [];
    if (isSynthetic) issues.push('Mode pré-évaluation depuis la fiche du classeur (sans photo) : ajustez les 4 curseurs 1–10 ou ajoutez des photos Recto/Verso.');
    if (hasGlare) issues.push('Reflets lumineux saturés détectés : la note de surface n’est pas pénalisée artificiellement, mais la fourchette d’incertitude est élargie.');
    if (hasBlur) issues.push('Netteté perfectible : micro-rayures difficiles à distinguer du flou de mise au point.');
    if (hasLowRes) issues.push('Résolution modérée de la carte dans le cadre.');
    if (missingBack) issues.push('Photo du Verso non fournie : usure du liseré arrière non vérifiée.');
    if (uncalibrated && !isSynthetic) issues.push('Calibration manuelle des 4 coins recommandée pour confirmer le centrage.');
    const backLab = (b && b.back_colorimetry) ? b.back_colorimetry : null;
    if (backLab && backLab.status === 'suspect') {
      issues.push('Colorimétrie CIELAB du verso inhabituelle (' + backLab.summary + ') : vérifiez l’authenticité avant envoi.');
    }
    if (specMeta && creasePct >= 2.8) {
      issues.push('Anomalies spéculaires détectées en mode Relief Flash/Sans-Flash (' + creasePct.toFixed(1) + ' %) : inspectez la surface à 30° pour micro-rayures ou plis.');
    }

    let rangeWidth = 1.0;
    let qLevel = 'bonne';
    let qScore = 0.92;
    let advice = '';

    if (isSynthetic) {
      rangeWidth = manualSubgrades ? 1.5 : 2.0;
      qLevel = 'moyenne';
      qScore = 0.65;
      advice = 'Ajoutez une photo Recto et Verso nette sans flash pour passer à la mesure optique au pixel près.';
    } else if (hasGlare || hasBlur || uncalibrated) {
      rangeWidth = 2.5;
      qLevel = (hasGlare && hasBlur) || uncalibrated ? 'insuffisante' : 'moyenne';
      qScore = qLevel === 'insuffisante' ? 0.45 : 0.62;
      advice = 'Refaites la photo sous lumière diffuse, sans flash ni pochette, en maintenant l’appareil bien parallèle à la carte.';
    } else if (missingBack || hasLowRes) {
      rangeWidth = (missingBack && hasLowRes) ? 2.0 : 1.5;
      qLevel = 'moyenne';
      qScore = missingBack && hasLowRes ? 0.68 : 0.78;
      advice = missingBack
        ? 'Ajoutez une photo du Verso sous lumière diffuse pour resserrer la fourchette à ±0,5 pt.'
        : 'Rapprochez l’objectif sous lumière diffuse pour affiner la lecture des bordures.';
    }

    // Garantir 1.0 <= low <= central <= high <= 10.0 avec largeur >= 1.0 pt
    central = clamp(central, 1.0, 10.0);
    if (!capReason && subgrades.centering.score >= 9.5 && subgrades.corners.score >= 9.5 && subgrades.edges.score >= 9.5 && subgrades.surface.score >= 9.5 && weighted >= 9.7) {
      central = 10.0;
    }
    let low = roundHalf(central - Math.ceil(rangeWidth) / 2);
    let high = roundHalf(low + rangeWidth);
    if (high > 10.0) {
      high = 10.0;
      low = roundHalf(Math.max(1.0, high - rangeWidth));
    }
    if (low < 1.0) {
      low = 1.0;
      high = roundHalf(Math.min(10.0, low + rangeWidth));
    }
    if (central < low) central = low;
    if (central > high) central = high;

    const tierInfo = describeGrade1To10(central);

    const rawPrice = c.effective_price ?? c.price ?? c.current_eur ?? null;
    const priceEur = (rawPrice != null && rawPrice !== '' && Number.isFinite(Number(rawPrice)) && Number(rawPrice) > 0)
      ? Number(rawPrice)
      : null;

    let valuation = null;
    if (priceEur != null) {
      const feeEur = 25;
      const saleFeePct = 12;
      const netFactor = 1 - saleFeePct / 100;
      const breakEvenEur = Math.round(((priceEur + feeEur) / netFactor) * 100) / 100;
      const gradeCurve = [
        {grade: 6.0, label: '6/10', mult: 0.65},
        {grade: 7.0, label: '7/10', mult: 0.85},
        {grade: 8.0, label: '8/10', mult: 1.15},
        {grade: 9.0, label: '9/10', mult: 1.65},
        {grade: 10.0, label: '10/10', mult: 3.10}
      ];
      const interpMult = gVal => {
        if (gVal <= 6.0) return 0.65;
        if (gVal >= 10.0) return 3.10;
        for (let idx = 0; idx < gradeCurve.length - 1; idx++) {
          const a = gradeCurve[idx], bPt = gradeCurve[idx + 1];
          if (gVal >= a.grade && gVal <= bPt.grade) {
            const t = (gVal - a.grade) / (bPt.grade - a.grade);
            return a.mult + t * (bPt.mult - a.mult);
          }
        }
        return 1.0;
      };
      const projectedCentralEur = Math.round(priceEur * interpMult(central) * 100) / 100;
      const netGainAtCentral = Math.round((projectedCentralEur * netFactor - priceEur - feeEur) * 100) / 100;
      const scenarios = gradeCurve.map(pt => {
        const estEur = Math.round(priceEur * pt.mult * 100) / 100;
        const netAfter = Math.round((estEur * netFactor - priceEur - feeEur) * 100) / 100;
        return {
          grade: pt.grade,
          label: pt.label,
          est_eur: estEur,
          net_delta_eur: netAfter,
          is_target: Math.abs(pt.grade - central) <= 0.6
        };
      });
      const probEv = computeProbabilisticGradingEV(
        { low, central, high, cap_reason: capReason },
        subgrades,
        priceEur,
        feeEur,
        saleFeePct,
        game
      );
      valuation = {
        raw_eur: priceEur,
        default_fee_eur: feeEur,
        sale_fee_pct: saleFeePct,
        break_even_eur: breakEvenEur,
        projected_central_eur: projectedCentralEur,
        net_gain_at_central: netGainAtCentral,
        probabilistic_ev: probEv,
        ev_net_eur: probEv ? probEv.ev_net_eur : netGainAtCentral,
        prob_profit_pct: probEv ? probEv.prob_profit_pct : null,
        worth_grading: probEv ? (probEv.decision === 'grade_favorable') : (central >= 8.5 && netGainAtCentral > 0),
        verdict_label: probEv ? probEv.verdict_label : ((central >= 8.5 && netGainAtCentral > 0)
          ? 'Potentiel favorable (marge positive estimée)'
          : 'À conserver Raw en pochette (marge insuffisante)'),
        scenarios
      };
    }

    const nowDate = new Date();
    const analysisId = (window.TCGPdf && typeof window.TCGPdf.makeAnalysisId === 'function')
      ? window.TCGPdf.makeAnalysisId(nowDate, [c.full_name || c.name || 'carte', c.card_num || c.number || '', central].join('|'))
      : 'TQ-' + nowDate.toISOString().slice(0, 10).replace(/-/g, '') + '-0001';

    const report = {
      analysisId,
      date: nowDate.toISOString(),
      card: {
        name: c.full_name || c.name || 'Carte analysée',
        set: c.set_name || c.set || '',
        number: c.card_num || c.number || '',
        language: c.language || 'fr',
        finish: (activeMeta && activeMeta.physical_finish) || c.finish || 'standard',
        rarity: c.rarity || '',
        game: c.tcg || c.game || 'Pokemon'
      },
      sides: {
        front: f ? {
          image: f.dataUrl || null,
          lr: f.lr_pct,
          tb: f.tb_pct,
          lr_short: f.lr_short || null,
          tb_short: f.tb_short || null,
          sharpness: f.sharpness ?? null,
          glare_pct: f.glare_pct ?? null,
          corners_map: f.corners_map || null,
          edges_map: f.edges_map || null,
          whitening: f.whitening_indicators || null,
          edge_wear: f.edge_wear ?? null,
          surface_anomaly_pct: f.surface_anomaly_pct ?? null,
          card_source_width: f.card_source_width ?? null,
          card_source_height: f.card_source_height ?? null,
          geom_confidence: f.geom_confidence ?? null,
          cut_ok: Boolean(f.cut_ok),
          detected_by: f.detected_by || null,
          is_synthetic: Boolean(f.is_synthetic),
          guides: f.guides || null,
          corners: f.corner_crops || {},
          notes: f.reasons || []
        } : null,
        back: (b && b.dataUrl) ? {
          image: b.dataUrl,
          lr: b.lr_pct,
          tb: b.tb_pct,
          lr_short: b.lr_short || null,
          tb_short: b.tb_short || null,
          sharpness: b.sharpness ?? null,
          glare_pct: b.glare_pct ?? null,
          corners_map: b.corners_map || null,
          edges_map: b.edges_map || null,
          whitening: b.whitening_indicators || null,
          edge_wear: b.edge_wear ?? null,
          surface_anomaly_pct: b.surface_anomaly_pct ?? null,
          card_source_width: b.card_source_width ?? null,
          card_source_height: b.card_source_height ?? null,
          geom_confidence: b.geom_confidence ?? null,
          cut_ok: Boolean(b.cut_ok),
          detected_by: b.detected_by || null,
          is_synthetic: Boolean(b.is_synthetic),
          guides: b.guides || null,
          corners: b.corner_crops || {},
          back_colorimetry: b.back_colorimetry || null,
          notes: b.reasons || []
        } : null
      },
      subgrades,
      grade: {
        low,
        high,
        central,
        score_10: central,
        tier: tierInfo.tier,
        short_tier: tierInfo.shortTier,
        color: tierInfo.color,
        manual: Boolean(manualSubgrades),
        weights: {centering: 0.30, corners: 0.25, edges: 0.25, surface: 0.20},
        cap_reason: capReason,
        quality: {level: qLevel, score: qScore, issues},
        advice
      },
      standards: computeDualReferenceStandards(subgrades, f, b, central, qLevel),
      coherence: {
        pct: f?.coherence?.coherence_pct ?? (f?.is_synthetic ? 95 : 88),
        ratio_label: f?.coherence?.ratio_label || '63×88 mm',
        status: f?.coherence?.status || 'Cohérence nominale',
        mode: f?.centering_mode || (f?.is_synthetic ? 'reference_classeur' : 'printed_frame'),
        analysis_ms: (f?.analysis_ms || 0) + (b?.analysis_ms || 0)
      },
      scan: null,
      market: priceEur != null ? {
        price_eur: priceEur,
        date: c.checked_at ? String(c.checked_at).slice(0, 10) : nowDate.toISOString().slice(0, 10),
        source: c.source || 'Cardmarket / TCG Quant',
        note: 'Cote de référence observée hors frais.'
      } : null,
      valuation,
      authenticity_physical: {
        back_colorimetry: backLab || null,
        physical_finish: (activeMeta && activeMeta.physical_finish) || null,
        specular_metrics: specMeta || null,
        glare_free_capture: glareFreeCapture
      },
      limits: []
    };
    report.scan = buildScanSummary(f, b, c, subgrades, report.grade, scanMeta || lastScanMeta, priceEur);

    lastComputedReport = report;
    return report;
  }

  async function analyze(sourceInput, isBack = false, game = null) {
    const t0 = performance.now();
    const side = isBack ? 'back' : 'front';
    const bounded = await loadBoundedSource(sourceInput);
    raw[side] = bounded.dataUrl;
    const sw = bounded.width, sh = bounded.height;

    const resolvedGame = game || (getMatchedCard() && (getMatchedCard().tcg || getMatchedCard().game)) || (lastScanMeta && lastScanMeta.detected_universe) || 'Pokemon';
    const univCfg = getUniverseConfig(resolvedGame);
    const cardRatio = univCfg.cardRatio || RATIO;

    try {
      const auto = inferQuad(bounded.canvas, cardRatio);
      const quad = custom[side]
        ? custom[side].map(([x, y]) => [x * sw, y * sh])
        : (auto.quad || fullFrameFallbackQuad(bounded.canvas, cardRatio).quad);

      let warped;
      try {
        warped = warp(bounded.canvas, quad, cardRatio);
      } catch (wErr) {
        warped = warp(bounded.canvas, fullFrameFallbackQuad(bounded.canvas, cardRatio).quad, cardRatio);
      }
      const qm = qualityMetrics(warped);
      const cm = centeringFromPrintedFrame(warped, isBack, resolvedGame);
      const coh = computePrintCoherence(warped, cm, qm, cardRatio);
      const wi = inspectCorners(warped, isBack, resolvedGame);
      const ei = inspectEdges(warped, isBack, resolvedGame);
      const si = inspectSurface(warped, qm, resolvedGame);
      const backColorimetry = isBack ? analyzeBackColorimetryLab(warped, resolvedGame) : null;
      const warpedUrl = warped.canvas.toDataURL('image/jpeg', 0.91);
      releaseCanvas(warped.canvas);

      const chosenManual = !!custom[side];
      const reasons = [];
      const enoughPixels = warped.source_width >= 420 && warped.source_height >= 580;
      if (!enoughPixels) reasons.push('Résolution modérée : rapprochez l’objectif pour affiner la lecture des bordures.');
      if (qm.glare_pct > 2.8) reasons.push('Reflets lumineux détectés : privilégiez une lumière diffuse sans flash.');
      if (qm.sharpness < 30) reasons.push('Netteté perfectible : stabilisez la mise au point.');
      if (!chosenManual && auto.confidence < 0.72) reasons.push('Vous pouvez peaufiner les repères avec les boutons de centrage ou « Ajuster les 4 coins ».');
      reasons.push(cm.reason + '.');

      const lr = `${cm.horizontal}% / ${100 - cm.horizontal}%`;
      const tb = `${cm.vertical}% / ${100 - cm.vertical}%`;
      const lrShort = `${cm.horizontal}/${100 - cm.horizontal}`;
      const tbShort = `${cm.vertical}/${100 - cm.vertical}`;
      const sym = classifySymmetry(cm.horizontal, cm.vertical);
      const centSub = scoreCenteringFromWorst(sym.worst, lrShort, tbShort, resolvedGame);

      const sideResult = {
        grading_engine: VERSION,
        cut_ok: true,
        usable_for_grade: true,
        status: sym.label,
        dataUrl: warpedUrl,
        detected_by: chosenManual ? '4 coins ajustés manuellement' : auto.reason,
        centering_mode: cm.mode || 'printed_frame',
        coherence: coh,
        analysis_ms: Math.max(8, Math.round(performance.now() - t0)),
        geom_confidence: chosenManual ? 1 : auto.confidence,
        quad: quad.map(([x, y]) => [x / sw, y / sh]),
        source_width: sw,
        source_height: sh,
        original_width: bounded.originalWidth,
        original_height: bounded.originalHeight,
        card_source_width: Math.round(warped.source_width),
        card_source_height: Math.round(warped.source_height),
        game: resolvedGame,  // Univers utilisé pour le profil de gradation
        normalized_width: warped.width,
        normalized_height: warped.height,
        sharpness: qm.sharpness,
        glare_ratio: qm.glare_pct / 100,
        glare_pct: qm.glare_pct,
        glare_warning: qm.glare_pct > 2.8,
        low_res_warning: !enoughPixels,
        centering: centSub.score,
        corners: wi.score,
        edges: ei.score,
        surface: si.score,
        subgrades: {
          centering: centSub,
          corners: {score: wi.score, note: wi.note},
          edges: {score: ei.score, note: ei.note},
          surface: {score: si.score, note: si.note}
        },
        lr, tb,
        lr_short: lrShort,
        tb_short: tbShort,
        lr_pct: cm.horizontal,
        tb_pct: cm.vertical,
        symmetry: sym,
        centering_ratios: cm,
        default_guides: cm.guides ? {...cm.guides} : {left: 0.055, right: 0.055, top: 0.052, bottom: 0.052},
        guides: cm.guides ? {...cm.guides} : {left: 0.055, right: 0.055, top: 0.052, bottom: 0.052},
        corner_crops: wi.crops,
        corners_map: wi.cornerScores,
        edges_map: ei.edgeScores,
        whitening_indicators: wi.whitening,
        edge_wear: ei.edgeWear,
        surface_anomaly_pct: si.anomalyPct,
        back_colorimetry: backColorimetry,
        reasons
      };
      sideResult.grade = computeFullReport(isBack ? null : sideResult, isBack ? sideResult : null, { tcg: resolvedGame }).grade;
      return sideResult;
    } finally {
      releaseCanvas(bounded.canvas);
    }
  }

  function syncLaunchBarUi() {
    const launchBtn = $('gradingLaunchScanBtn');
    const resetBtn = $('gradingResetPhotosBtn');
    const readyEl = $('gradingReadyStatus');
    const hasFront = Boolean(staged.front || (typeof frontAnalysis !== 'undefined' && frontAnalysis));
    const hasBack = Boolean(staged.back || (typeof backAnalysis !== 'undefined' && backAnalysis));
    if (launchBtn) {
      launchBtn.disabled = !hasFront;
      launchBtn.textContent = (typeof frontAnalysis !== 'undefined' && frontAnalysis)
        ? 'Relancer le scan optique (Note 1–10)'
        : 'Lancer le scan optique (Note 1–10)';
    }
    if (resetBtn) {
      resetBtn.hidden = !hasFront && !hasBack;
    }
    if (readyEl) {
      if (hasFront && hasBack) {
        readyEl.textContent = 'Recto et Verso chargés : cliquez sur « Lancer le scan optique » pour calculer la note 1–10 et les mesures.';
      } else if (hasFront) {
        readyEl.textContent = 'Photo Recto prête (Verso optionnel) : cliquez sur « Lancer le scan optique » pour démarrer.';
      } else {
        readyEl.textContent = 'Chargez au moins la photo Recto, puis cliquez sur « Lancer le scan optique ».';
      }
    }
  }

  function installControls() {
    ['front', 'back'].forEach(side => {
      const anchor = $(side + 'FileTrigger');
      if (!anchor || $(side + 'CalibrateBtn')) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = side + 'CalibrateBtn';
      btn.textContent = 'Ajuster les 4 coins';
      btn.onclick = () => calibrate(side);
      anchor.parentElement.appendChild(btn);
    });
    const launchBtn = $('gradingLaunchScanBtn');
    if (launchBtn) {
      launchBtn.onclick = () => runStagedScan();
    }
    const resetBtn = $('gradingResetPhotosBtn');
    if (resetBtn) {
      resetBtn.onclick = () => resetGradingWorkspace();
    }
    syncLaunchBarUi();
  }

  function resetGradingWorkspace() {
    staged.front = null;
    staged.back = null;
    raw.front = null;
    raw.back = null;
    custom.front = null;
    custom.back = null;
    manualSubgrades = null;
    lastScanMeta = null;
    lastComputedReport = null;
    cardMismatchState = null;
    cornerMacros = {};
    if (typeof frontAnalysis !== 'undefined') frontAnalysis = null;
    if (typeof backAnalysis !== 'undefined') backAnalysis = null;
    if ($('frontImg')) { $('frontImg').src = ''; $('frontImg').hidden = true; }
    if ($('backImg')) { $('backImg').src = ''; $('backImg').hidden = true; }
    if ($('frontPlaceholder')) $('frontPlaceholder').hidden = false;
    if ($('backPlaceholder')) $('backPlaceholder').hidden = false;
    if ($('frontBox')) $('frontBox').classList.remove('loaded');
    if ($('backBox')) $('backBox').classList.remove('loaded');
    if ($('frontRatioBadge')) $('frontRatioBadge').textContent = 'Centrage : —';
    if ($('backRatioBadge')) $('backRatioBadge').textContent = 'Optionnel · Recommandé';
    if ($('gradingSlabResult')) { $('gradingSlabResult').hidden = true; $('gradingSlabResult').innerHTML = ''; }
    syncLaunchBarUi();
  }

  function refreshWorthyRadar() {
    return null;
  }

  // Modale de calibration tactile avec poignées glisser-déposer (rayon >= 28px), Annuler dernier point et Loupe ×3
  async function calibrate(side) {
    const src = raw[side];
    if (!src) {
      notify('Chargez ou prenez d’abord une photo ' + (side === 'front' ? 'Recto' : 'Verso') + ' avant de calibrer les coins.');
      return;
    }
    const existingModal = $('tcgCalibrateModal');
    if (existingModal) existingModal.remove();

    let bounded;
    try {
      bounded = await loadBoundedSource(src);
    } catch (e) {
      notify(e.message || 'Impossible d’ouvrir la photo.');
      return;
    }

    const imgCv = bounded.canvas;
    const modal = document.createElement('div');
    modal.id = 'tcgCalibrateModal';
    modal.style.cssText = 'position:fixed;inset:0;background:#15171ff2;z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:calc(10px + env(safe-area-inset-top,0px)) 12px calc(12px + env(safe-area-inset-bottom,0px));gap:8px;overflow-y:auto;user-select:none;-webkit-user-select:none;';

    const headerBox = document.createElement('div');
    headerBox.style.cssText = 'background:#1E212C;color:#EDE6D6;border:1px solid #D8A24A;padding:10px 14px;border-radius:14px;width:min(720px,100%);font-size:13px;';
    headerBox.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <b>Calibration géométrique (${side === 'front' ? 'Recto' : 'Verso'})</b>
        <span style="font-size:11px;color:#D8A24A">Glissez les poignées avec la Loupe ×3</span>
      </div>
      <p id="tcgCalibrateHint" style="margin:4px 0 0;font-size:12px;color:#b8b2a6">Ordre des coins : 1. Haut-Gauche · 2. Haut-Droit · 3. Bas-Droit · 4. Bas-Gauche. Déplacez librement chaque coin au doigt ou à la souris.</p>
      <p id="tcgCalibrateError" hidden style="margin:6px 0 0;padding:6px 10px;border-radius:8px;background:#3b1816;color:#E0705F;font-size:12px;font-weight:600"></p>
    `;
    modal.appendChild(headerBox);

    const availH = Math.max(240, window.innerHeight - 230);
    const availW = Math.min(700, window.innerWidth - 28);
    const scale = Math.min(1, availW / imgCv.width, availH / imgCv.height);
    const c = document.createElement('canvas');
    c.width = Math.max(180, Math.round(imgCv.width * scale));
    c.height = Math.max(220, Math.round(imgCv.height * scale));
    c.style.cssText = 'max-width:100%;max-height:62vh;border:2px solid #D8A24A;border-radius:10px;cursor:grab;touch-action:none;display:block;';
    const ctx = c.getContext('2d');

    const cornerNames = ['1·HG', '2·HD', '3·BD', '4·BG'];
    const priorRec = side === 'front' ? (typeof frontAnalysis !== 'undefined' ? frontAnalysis : null) : (typeof backAnalysis !== 'undefined' ? backAnalysis : null);
    const seedQuad = custom[side] || (priorRec && Array.isArray(priorRec.quad) && priorRec.quad.length === 4 ? priorRec.quad : null);
    const points = seedQuad ? seedQuad.map(([nx, ny]) => [clamp(nx * c.width, 0, c.width), clamp(ny * c.height, 0, c.height)]) : [];

    // Mini-canvas Loupe ×3 décalé au-dessus du doigt
    const loupe = document.createElement('canvas');
    loupe.id = 'tcgCalibrateLoupe';
    loupe.width = 126;
    loupe.height = 126;
    loupe.hidden = true;
    loupe.style.cssText = 'position:fixed;left:0;top:0;width:126px;height:126px;border-radius:50%;border:3px solid #D8A24A;box-shadow:0 12px 32px #000d;pointer-events:none;z-index:10020;background:#15171F;';
    const lctx = loupe.getContext('2d');
    modal.appendChild(loupe);

    let activeIdx = -1;
    let applyBtn = null, undoBtn = null;

    const syncButtons = () => {
      if (applyBtn) applyBtn.disabled = points.length !== 4;
      if (undoBtn) undoBtn.disabled = points.length === 0;
      const hint = headerBox.querySelector('#tcgCalibrateHint');
      if (hint) {
        hint.textContent = points.length < 4
          ? `Touchez ou glissez pour placer le coin ${cornerNames[points.length]} (${points.length}/4 placés).`
          : '4 coins positionnés : glissez n’importe quelle poignée pour ajuster au pixel près, puis validez.';
      }
    };

    const paint = () => {
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(imgCv, 0, 0, c.width, c.height);
      if (points.length >= 2) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(points[0][0], points[0][1]);
        points.slice(1).forEach(p => ctx.lineTo(p[0], p[1]));
        if (points.length === 4) {
          ctx.closePath();
          ctx.fillStyle = 'rgba(216, 162, 74, 0.14)';
          ctx.fill();
        }
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#D8A24A';
        ctx.stroke();
        ctx.restore();
      }
      points.forEach(([x, y], i) => {
        const isAct = i === activeIdx;
        ctx.beginPath();
        ctx.arc(x, y, isAct ? 22 : 17, 0, Math.PI * 2);
        ctx.fillStyle = isAct ? 'rgba(216, 162, 74, 0.34)' : 'rgba(21, 23, 31, 0.65)';
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#D8A24A';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();

        const label = cornerNames[i] || String(i + 1);
        ctx.font = 'bold 12px system-ui, sans-serif';
        const tw = ctx.measureText(label).width + 10;
        const lx = clamp(x - tw / 2, 2, c.width - tw - 2);
        const ly = y > 34 ? y - 32 : y + 20;
        ctx.fillStyle = '#15171Feb';
        ctx.fillRect(lx, ly, tw, 18);
        ctx.fillStyle = '#D8A24A';
        ctx.fillText(label, lx + 5, ly + 13);
      });
      syncButtons();
    };

    const showLoupe = (clientX, clientY, cx, cy, idx) => {
      const zoom = 3;
      const srcX = (cx / c.width) * imgCv.width;
      const srcY = (cy / c.height) * imgCv.height;
      const halfW = (loupe.width / 2) / (zoom * scale);
      const halfH = (loupe.height / 2) / (zoom * scale);

      lctx.fillStyle = '#15171F';
      lctx.fillRect(0, 0, loupe.width, loupe.height);
      lctx.drawImage(
        imgCv,
        srcX - halfW, srcY - halfH, halfW * 2, halfH * 2,
        0, 0, loupe.width, loupe.height
      );
      const mid = loupe.width / 2;
      lctx.strokeStyle = '#D8A24A';
      lctx.lineWidth = 1.6;
      lctx.beginPath();
      lctx.moveTo(mid - 16, mid); lctx.lineTo(mid + 16, mid);
      lctx.moveTo(mid, mid - 16); lctx.lineTo(mid, mid + 16);
      lctx.stroke();

      lctx.fillStyle = '#15171Fdd';
      lctx.fillRect(0, loupe.height - 24, loupe.width, 24);
      lctx.fillStyle = '#EDE6D6';
      lctx.font = 'bold 11px system-ui, sans-serif';
      lctx.textAlign = 'center';
      lctx.fillText(`×3 · ${cornerNames[idx] || ''}`, mid, loupe.height - 8);

      const left = clamp(clientX - loupe.width / 2, 8, window.innerWidth - loupe.width - 8);
      const top = clientY > 175 ? (clientY - loupe.height - 34) : (clientY + 34);
      loupe.style.left = left + 'px';
      loupe.style.top = clamp(top, 8, window.innerHeight - loupe.height - 8) + 'px';
      loupe.hidden = false;
    };

    const eventToCanvas = ev => {
      const r = c.getBoundingClientRect();
      return {
        cx: clamp((ev.clientX - r.left) * (c.width / Math.max(1, r.width)), 0, c.width),
        cy: clamp((ev.clientY - r.top) * (c.height / Math.max(1, r.height)), 0, c.height),
        pxScale: c.width / Math.max(1, r.width)
      };
    };

    c.addEventListener('pointerdown', ev => {
      ev.preventDefault();
      const errEl = headerBox.querySelector('#tcgCalibrateError');
      if (errEl) errEl.hidden = true;
      try { c.setPointerCapture(ev.pointerId); } catch (e) {}
      const {cx, cy, pxScale} = eventToCanvas(ev);
      const hitRadiusCanvas = 34 * pxScale;
      let bestI = -1, bestDist = Infinity;
      points.forEach(([px, py], i) => {
        const dist = Math.hypot(px - cx, py - cy);
        if (dist <= hitRadiusCanvas && dist < bestDist) {
          bestDist = dist;
          bestI = i;
        }
      });
      if (bestI !== -1) {
        activeIdx = bestI;
        points[activeIdx] = [cx, cy];
      } else if (points.length < 4) {
        points.push([cx, cy]);
        activeIdx = points.length - 1;
      } else {
        points.forEach(([px, py], i) => {
          const dist = Math.hypot(px - cx, py - cy);
          if (dist <= 56 * pxScale && dist < bestDist) {
            bestDist = dist;
            bestI = i;
          }
        });
        if (bestI !== -1) {
          activeIdx = bestI;
          points[activeIdx] = [cx, cy];
        }
      }
      if (activeIdx !== -1) {
        paint();
        showLoupe(ev.clientX, ev.clientY, points[activeIdx][0], points[activeIdx][1], activeIdx);
      }
    });

    c.addEventListener('pointermove', ev => {
      if (activeIdx === -1) return;
      ev.preventDefault();
      const {cx, cy} = eventToCanvas(ev);
      points[activeIdx] = [cx, cy];
      paint();
      showLoupe(ev.clientX, ev.clientY, cx, cy, activeIdx);
    });

    const endDrag = ev => {
      if (activeIdx === -1) return;
      try { c.releasePointerCapture(ev.pointerId); } catch (e) {}
      activeIdx = -1;
      loupe.hidden = true;
      paint();
    };
    c.addEventListener('pointerup', endDrag);
    c.addEventListener('pointercancel', endDrag);

    const closeModalClean = () => {
      releaseCanvas(imgCv);
      releaseCanvas(c);
      releaseCanvas(loupe);
      modal.remove();
    };

    const applyCalibration = async () => {
      if (points.length !== 4) return;
      const errEl = headerBox.querySelector('#tcgCalibrateError');
      try {
        const q = points.map(([x, y]) => [x / c.width, y / c.height]);
        homography(q);
        custom[side] = q;
        closeModalClean();
        const activeGame = (getMatchedCard() && (getMatchedCard().tcg || getMatchedCard().game)) || (getFrontRec() && getFrontRec().game) || 'Pokemon';
        const res = await analyze(src, side === 'back', activeGame);
        if (side === 'front') {
          setFrontRec(res);
          if ($('frontImg')) $('frontImg').src = res.dataUrl;
        } else {
          setBackRec(res);
          if ($('backImg')) $('backImg').src = res.dataUrl;
        }
        if (typeof window.renderSlabVerdict === 'function' && getFrontRec()) {
          window.renderSlabVerdict('Calibration 4 coins appliquée');
        }
        notify('Découpe géométrique mise à jour.');
      } catch (e) {
        notify('Calibration invalide : ' + (e.message || e), errEl);
      }
    };

    modal.appendChild(c);

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;justify-content:center;width:min(720px,100%)';

    undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.id = 'tcgCalibrateUndoBtn';
    undoBtn.textContent = '↶ Annuler dernier point';
    undoBtn.onclick = () => {
      if (points.length) points.pop();
      paint();
    };

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.textContent = '⟲ Recommencer';
    clearBtn.onclick = () => {
      points.length = 0;
      paint();
    };

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.textContent = '↩ Détection auto';
    autoBtn.onclick = async () => {
      custom[side] = null;
      closeModalClean();
      const activeGame = (getMatchedCard() && (getMatchedCard().tcg || getMatchedCard().game)) || (getFrontRec() && getFrontRec().game) || 'Pokemon';
      const res = await analyze(src, side === 'back', activeGame);
      if (side === 'front') {
        setFrontRec(res);
        if ($('frontImg')) $('frontImg').src = res.dataUrl;
      } else {
        setBackRec(res);
        if ($('backImg')) $('backImg').src = res.dataUrl;
      }
      if (typeof window.renderSlabVerdict === 'function' && getFrontRec()) {
        window.renderSlabVerdict('Détection automatique');
      }
    };

    applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.id = 'tcgCalibrateApplyBtn';
    applyBtn.className = 'primary';
    applyBtn.innerHTML = (window.TCGUi ? window.TCGUi.icon('check') : '') + ' Valider les 4 coins';
    applyBtn.onclick = applyCalibration;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '✕ Fermer';
    closeBtn.onclick = closeModalClean;

    [applyBtn, undoBtn, clearBtn, autoBtn, closeBtn].forEach(b => {
      b.style.minHeight = '44px';
      actions.appendChild(b);
    });
    modal.appendChild(actions);
    document.body.appendChild(modal);
    paint();
  }

  function renderSymmetryBar(labelLeft, labelRight, pctFirst, color) {
    if (pctFirst == null) {
      return `<div style="margin:8px 0"><div class="spread small muted"><span>${escapeText(labelLeft)} / ${escapeText(labelRight)}</span><strong>À calibrer</strong></div><div class="bar"><span style="width:0%"></span></div></div>`;
    }
    const second = 100 - pctFirst;
    return `
      <div style="margin:8px 0">
        <div class="spread small">
          <span>${escapeText(labelLeft)} <strong class="mono">${pctFirst}%</strong></span>
          <span class="muted" style="font-size:10px">Repère 50/50</span>
          <span><strong class="mono">${second}%</strong> ${escapeText(labelRight)}</span>
        </div>
        <div style="position:relative;height:9px;border-radius:9px;background:var(--line);overflow:hidden;margin-top:4px">
          <span style="display:block;height:100%;width:${pctFirst}%;background:${color};border-radius:9px 0 0 9px"></span>
          <span style="position:absolute;top:0;bottom:0;left:50%;width:2px;background:var(--text);opacity:0.65;transform:translateX(-1px)"></span>
        </div>
      </div>
    `;
  }

  function renderSubgradeGauge(title, sub) {
    const score = sub && sub.score != null ? roundHalf(sub.score) : null;
    const pct = score != null ? Math.round((score / 10) * 100) : 0;
    const col = score == null ? 'var(--muted)' : (score >= 8.5 ? 'var(--accent)' : (score >= 6.5 ? 'var(--amber)' : 'var(--red)'));
    return `
      <div class="sub-card" style="display:flex;flex-direction:column;justify-content:space-between;gap:6px">
        <div class="spread">
          <span class="small" style="font-weight:750">${escapeText(title)}</span>
          <strong class="mono" style="font-size:18px;margin:0;color:${col}">${score != null ? fmtHalf(score) + ' / 10' : '—'}</strong>
        </div>
        <div style="height:8px;border-radius:8px;background:var(--line);overflow:hidden">
          <span style="display:block;height:100%;width:${pct}%;background:${col};border-radius:8px"></span>
        </div>
        <span class="small muted" style="font-size:11px;line-height:1.35">${escapeText(sub?.note || '')}</span>
      </div>
    `;
  }

  function renderGradeScale1To10Html(low, central, high) {
    const info = describeGrade1To10(central);
    const steps = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const stepColors = {
      1: '#b91c1c', 2: '#dc2626', 3: '#ea580c', 4: '#d97706', 5: '#ca8a04',
      6: '#65a30d', 7: '#16a34a', 8: '#0d9488', 9: '#2563eb', 10: '#059669'
    };
    const centralStep = Math.round(central);
    return `
      <div style="display:flex;flex-direction:column;gap:8px">
        <div class="spread wrap" style="gap:8px">
          <span class="eyebrow">ÉCHELLE DE NOTATION UNIFIÉE (1 À 10)</span>
          <span id="gradingTierBadge" class="pill ${info.pill} mono" style="font-weight:800">${escapeText(fmtHalfFr(central))} / 10 · ${escapeText(info.tier)}</span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:4px">
          ${steps.map(n => {
            const inRange = n >= Math.floor(low) && n <= Math.ceil(high);
            const isCentral = n === centralStep;
            const cHex = stepColors[n];
            return `
              <div style="display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 2px;border-radius:8px;border:${isCentral ? '2px solid ' + cHex : '1px solid var(--line)'};background:${isCentral ? cHex : (inRange ? 'var(--side)' : 'transparent')};color:${isCentral ? '#ffffff' : 'var(--text)'};opacity:${inRange || isCentral ? '1' : '0.52'}">
                <strong class="mono" style="font-size:13px">${n}</strong>
                <span style="width:100%;height:3px;border-radius:3px;background:${isCentral ? '#ffffff' : cHex};opacity:${inRange ? '0.95' : '0.4'}"></span>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  function renderRadarSvg(subgrades) {
    const c = clamp(Number(subgrades?.centering?.score || 8), 1, 10);
    const k = clamp(Number(subgrades?.corners?.score || 8), 1, 10);
    const e = clamp(Number(subgrades?.edges?.score || 8), 1, 10);
    const s = clamp(Number(subgrades?.surface?.score || 8), 1, 10);
    const cx = 130, cy = 112, R = 68;
    const axes = [
      {label: 'Centrage', pct: '30%', score: c, ang: -Math.PI / 2, tx: 130, ty: 18, anchor: 'middle'},
      {label: 'Coins', pct: '25%', score: k, ang: 0, tx: 212, ty: 112, anchor: 'start'},
      {label: 'Bords', pct: '25%', score: e, ang: Math.PI / 2, tx: 130, ty: 208, anchor: 'middle'},
      {label: 'Surface', pct: '20%', score: s, ang: Math.PI, tx: 48, ty: 112, anchor: 'end'}
    ];
    const pt = (val, ang) => {
      const r = (val / 10) * R;
      return [cx + Math.cos(ang) * r, cy + Math.sin(ang) * r];
    };
    const rings = [2, 4, 6, 8, 10].map(lvl => {
      const pts = axes.map(a => pt(lvl, a.ang).map(n => n.toFixed(1)).join(',')).join(' ');
      return `<polygon points="${pts}" fill="none" stroke="var(--line)" stroke-width="${lvl === 10 ? 1.4 : 0.9}" stroke-dasharray="${lvl === 10 ? '' : '3,3'}"/>`;
    }).join('');
    const polyPts = axes.map(a => pt(a.score, a.ang).map(n => n.toFixed(1)).join(',')).join(' ');
    const dots = axes.map(a => {
      const [px, py] = pt(a.score, a.ang);
      return `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4.5" fill="#2563eb" stroke="#ffffff" stroke-width="1.5"/>`;
    }).join('');
    const labels = axes.map(a => `
      <text x="${a.tx}" y="${a.ty}" text-anchor="${a.anchor}" fill="var(--text)" font-size="11" font-weight="700">${a.label} (${a.pct})</text>
      <text x="${a.tx}" y="${a.ty + 13}" text-anchor="${a.anchor}" fill="#2563eb" font-size="11" font-weight="800" class="mono">${fmtHalf(a.score)}/10</text>
    `).join('');
    return `
      <svg viewBox="0 0 260 228" width="100%" style="max-width:270px;display:block;margin:0 auto" role="img" aria-label="Radar des 4 sous-notes sur 10">
        ${rings}
        <line x1="${cx - R}" y1="${cy}" x2="${cx + R}" y2="${cy}" stroke="var(--line)" stroke-width="1"/>
        <line x1="${cx}" y1="${cy - R}" x2="${cx}" y2="${cy + R}" stroke="var(--line)" stroke-width="1"/>
        <polygon points="${polyPts}" fill="rgba(37,99,235,0.22)" stroke="#2563eb" stroke-width="2.2"/>
        ${dots}
        ${labels}
      </svg>
    `;
  }

  function renderAnatomySvg(f, b, subgrades) {
    const scoreOf = (sideA, sideB, fallback) => {
      if (sideA != null && sideB != null) return roundHalf(Math.min(sideA, sideB) * 0.6 + ((sideA + sideB) / 2) * 0.4);
      return roundHalf(sideA ?? sideB ?? fallback ?? 8.5);
    };
    const cmap = (k) => scoreOf(f?.corners_map?.[k], b?.corners_map?.[k], subgrades?.corners?.score);
    const emap = (k) => scoreOf(f?.edges_map?.[k], b?.edges_map?.[k], subgrades?.edges?.score);
    const colFor = v => v >= 9.0 ? '#059669' : (v >= 7.5 ? '#2563eb' : (v >= 6.0 ? '#d97706' : '#dc2626'));
    const corners = [
      {k: 'TL', lbl: 'HG', x: 68, y: 28, lx: 34, ly: 32, val: cmap('TL')},
      {k: 'TR', lbl: 'HD', x: 192, y: 28, lx: 226, ly: 32, val: cmap('TR')},
      {k: 'BL', lbl: 'BG', x: 68, y: 202, lx: 34, ly: 204, val: cmap('BL')},
      {k: 'BR', lbl: 'BD', x: 192, y: 202, lx: 226, ly: 204, val: cmap('BR')}
    ];
    const edges = [
      {lbl: 'H', x: 102, y: 24, w: 56, h: 7, tx: 130, ty: 16, val: emap('T')},
      {lbl: 'B', x: 102, y: 199, w: 56, h: 7, tx: 130, ty: 220, val: emap('B')},
      {lbl: 'G', x: 64, y: 80, w: 7, h: 70, tx: 34, ty: 118, val: emap('L')},
      {lbl: 'D', x: 189, y: 80, w: 7, h: 70, tx: 226, ty: 118, val: emap('R')}
    ];
    return `
      <svg viewBox="0 0 260 228" width="100%" style="max-width:270px;display:block;margin:0 auto" role="img" aria-label="Anatomie des 4 coins et 4 bords">
        <rect x="68" y="28" width="124" height="174" rx="8" fill="var(--side)" stroke="var(--line)" stroke-width="2"/>
        <rect x="81" y="42" width="98" height="146" rx="4" fill="none" stroke="var(--muted)" stroke-width="1" stroke-dasharray="4,3"/>
        <text x="130" y="110" text-anchor="middle" fill="var(--muted)" font-size="10" font-weight="700">CENTRAGE</text>
        <text x="130" y="126" text-anchor="middle" fill="var(--text)" font-size="13" font-weight="800" class="mono">${fmtHalf(subgrades?.centering?.score || 8)} / 10</text>
        ${edges.map(e => `
          <rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" rx="3" fill="${colFor(e.val)}"/>
          <text x="${e.tx}" y="${e.ty}" text-anchor="middle" fill="${colFor(e.val)}" font-size="10" font-weight="800" class="mono">${e.lbl} ${fmtHalf(e.val)}</text>
        `).join('')}
        ${corners.map(c => `
          <circle cx="${c.x}" cy="${c.y}" r="9" fill="${colFor(c.val)}" stroke="#ffffff" stroke-width="1.5"/>
          <text x="${c.x}" y="${c.y + 3}" text-anchor="middle" fill="#ffffff" font-size="8" font-weight="800">${c.lbl}</text>
          <text x="${c.lx}" y="${c.ly}" text-anchor="middle" fill="${colFor(c.val)}" font-size="10" font-weight="800" class="mono">${fmtHalf(c.val)}</text>
        `).join('')}
      </svg>
    `;
  }

  function slabMetalTier(score10) {
    const s = roundHalf(score10 == null ? 8.0 : score10);
    if (s >= 10.0) {
      return {
        tier: 'gold',
        medal: 'OR · 10/10',
        label: 'OR · ÉTAT MUSÉE ABSOLU',
        star: '★'
      };
    }
    if (s >= 9.5) {
      return {
        tier: 'silver',
        medal: 'ARGENT · 9,5',
        label: 'ARGENT · NEUF SUPÉRIEUR',
        star: '◆'
      };
    }
    if (s >= 9.0) {
      return {
        tier: 'bronze',
        medal: 'BRONZE · 9',
        label: 'BRONZE · QUASI-PARFAIT',
        star: '●'
      };
    }
    return {
      tier: 'archival',
      medal: 'ARCHIVE',
      label: describeGrade1To10(s).shortTier.toUpperCase(),
      star: '▪'
    };
  }

  function renderEncapsulatedSlabHtml(rep, opts) {
    opts = opts || {};
    const idPrefix = opts.idPrefix || 'gradingVisualSlab';
    const g = rep?.grade || {};
    const sg = rep?.subgrades || {};
    const card = rep?.card || {};
    const fSide = rep?.sides?.front || null;
    const bSide = rep?.sides?.back || null;
    const face = (opts.face === 'back' && bSide?.image) ? 'back' : 'front';
    const shownImg = face === 'back'
      ? bSide?.image
      : (fSide?.image || (typeof matchedGradeCard !== 'undefined' && matchedGradeCard?.img) || '');
    const central = roundHalf(g.central ?? 8.5);
    const meta = slabMetalTier(central);
    const scoreStr = Number.isInteger(central) ? String(central) : fmtHalfFr(central);
    const cardTitle = card.name || 'Carte analysée';
    const setMeta = [card.set, card.number ? '#' + card.number : ''].filter(Boolean).join(' · ') || (card.game || 'TCG Archive');
    const langFin = `${String(card.language || 'fr').toUpperCase()} · ${card.finish || 'standard'}`;
    const subStrip = `C ${fmtHalfFr(sg.centering?.score)} · CO ${fmtHalfFr(sg.corners?.score)} · B ${fmtHalfFr(sg.edges?.score)} · S ${fmtHalfFr(sg.surface?.score)}`;

    return `
      <div class="tq-slab-col">
        <div id="${escapeText(idPrefix)}" class="tq-slab-acrylic" data-slab-tier="${escapeText(meta.tier)}">
          <div class="tq-slab-label">
            <div class="tq-slab-label-top">
              <span>TCG QUANT · LABO OPTIQUE</span>
              <span class="mono">${escapeText(rep?.analysisId || 'ARCHIVE')}</span>
            </div>
            <div class="tq-slab-label-mid">
              <div style="min-width:0;flex:1">
                <div style="font-family:var(--serif);font-weight:900;font-size:13px;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeText(cardTitle)}</div>
                <div style="font-size:10px;font-weight:700;opacity:.88;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px">${escapeText(setMeta)}</div>
                <div style="font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.4px;opacity:.82;margin-top:2px">${escapeText(langFin)}</div>
              </div>
              <div class="tq-slab-score-box">
                <div id="${escapeText(idPrefix)}Score" class="tq-slab-score-num mono">${escapeText(scoreStr)}</div>
                <div class="tq-slab-score-sub mono">/ 10 · ${escapeText(fmtHalfFr(g.low))}–${escapeText(fmtHalfFr(g.high))}</div>
              </div>
            </div>
            <div class="tq-slab-label-foot">
              <span id="${escapeText(idPrefix)}Tier">${escapeText(meta.star + ' ' + meta.label)}</span>
              <span id="${escapeText(idPrefix)}Subs" class="mono">${escapeText(subStrip)}</span>
            </div>
          </div>
          <div class="tq-slab-well">
            ${shownImg
              ? `<img id="${escapeText(idPrefix)}Img" src="${escapeText(shownImg)}" alt="Carte encapsulée ${escapeText(cardTitle)}">`
              : `<div style="aspect-ratio:63/88;display:grid;place-items:center;border-radius:7px;background:rgba(15,23,42,.35);color:#e2e8f0;font-size:12px;font-weight:700">Aperçu carte</div>`}
          </div>
        </div>
        ${(fSide?.image && bSide?.image && opts.allowFlip !== false) ? `
          <div class="flex" style="gap:6px">
            <button type="button" data-slab-face="front" class="small ${face === 'front' ? 'primary' : ''}" style="min-height:44px;padding:6px 12px;font-size:12px">Recto encapsulé</button>
            <button type="button" data-slab-face="back" class="small ${face === 'back' ? 'primary' : ''}" style="min-height:44px;padding:6px 12px;font-size:12px">Verso encapsulé</button>
          </div>
        ` : ''}
      </div>
    `;
  }

  function openCertificatePreview(report) {
    const rep = report || lastComputedReport;
    if (!rep) {
      notify('Analysez ou ouvrez d’abord une carte avant d’afficher la fiche d’inspection.');
      return;
    }
    const old = $('tcgCertPreviewModal');
    if (old) old.remove();
    const g = rep.grade || {};
    const sg = rep.subgrades || {};
    const tierInfo = describeGrade1To10(g.central);
    const modal = document.createElement('div');
    modal.id = 'tcgCertPreviewModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.82);display:flex;align-items:center;justify-content:center;padding:14px;overflow-y:auto';
    modal.innerHTML = `
      <div style="background:var(--card,#ffffff);color:var(--text,#0f172a);border:1px solid var(--line,#cbd5e1);border-radius:16px;max-width:780px;width:100%;max-height:92vh;overflow-y:auto;padding:18px;box-shadow:0 24px 60px rgba(0,0,0,0.45)">
        <div class="spread wrap" style="gap:10px;border-bottom:1px solid var(--line);padding-bottom:12px">
          <div>
            <span class="eyebrow">APERÇU VISUEL DU RAPPORT PDF (2 PAGES A4)</span>
            <h3 style="margin:2px 0;font-size:18px">${escapeText(rep.card?.name || 'Carte')} · ${escapeText(rep.analysisId)}</h3>
          </div>
          <div class="flex wrap" style="gap:8px">
            <button type="button" id="certModalPdfBtn" class="primary" style="min-height:44px;padding:8px 14px">Télécharger le PDF détaillé</button>
            <button type="button" id="certModalCloseBtn" style="min-height:44px;padding:8px 14px">✕ Fermer</button>
          </div>
        </div>
        <div style="margin-top:14px;display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;align-items:start">
          ${renderEncapsulatedSlabHtml(rep, {idPrefix: 'certVisualSlab', allowFlip: false})}
          <div class="sub-card">${renderRadarSvg(sg)}</div>
          <div class="sub-card">${renderAnatomySvg(rep.sides?.front, rep.sides?.back, sg)}</div>
        </div>
        <div style="margin-top:12px">${renderGradeScale1To10Html(g.low, g.central, g.high)}</div>
        ${rep.valuation ? `
          <div class="sub-card" style="margin-top:12px">
            <span class="eyebrow">PROJECTION MARCHÉ 6/10 À 10/10 (INDICATIF)</span>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;margin-top:8px">
              ${rep.valuation.scenarios.map(sc => `
                <div style="padding:8px;border-radius:8px;border:1px solid ${sc.is_target ? '#2563eb' : 'var(--line)'};background:${sc.is_target ? 'var(--side)' : 'transparent'}">
                  <div class="mono" style="font-weight:800">${escapeText(sc.label)}</div>
                  <div class="mono" style="font-size:14px">${escapeText(sc.est_eur.toFixed(0))} €</div>
                  <div class="small muted mono">${sc.net_delta_eur >= 0 ? '+' : ''}${escapeText(sc.net_delta_eur.toFixed(0))} € net</div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
        <p class="small muted" style="margin-top:12px;text-align:center">${escapeText(MANDATORY_BANNER)}</p>
      </div>
    `;
    document.body.appendChild(modal);
    $('certModalCloseBtn').onclick = () => modal.remove();
    $('certModalPdfBtn').onclick = () => downloadCurrentPdf(rep);
    modal.addEventListener('click', ev => { if (ev.target === modal) modal.remove(); });
  }

  async function downloadCurrentPdf(customReport) {
    if (window.TCGPro && !window.TCGPro.requireFeature('pdf_export')) {
      return null;
    }
    const fCur = getFrontRec();
    const rep = customReport || lastComputedReport || (fCur
      ? computeFullReport(fCur, getBackRec(), getMatchedCard())
      : null);
    if (!rep) {
      notify('Chargez d’abord une photo Recto avant de générer le rapport PDF.');
      return null;
    }
    if (!window.TCGPdf || typeof window.TCGPdf.download !== 'function') {
      notify('Module PDF (tcg_pdf.js) non chargé.');
      return null;
    }
    try {
      notify('Génération du rapport d’analyse PDF…');
      const blob = await window.TCGPdf.download(rep);
      const pdfFile = await persistReportPdf(blob, rep);
      notify(pdfFile
        ? 'Rapport PDF téléchargé et archivé (' + rep.analysisId + ') : ' + pdfFile
        : 'Rapport PDF téléchargé (' + rep.analysisId + ').');
      return blob;
    } catch (e) {
      notify('Erreur génération PDF : ' + (e.message || e));
      return null;
    }
  }

  // ===== Archivage du rapport PDF + fiche d'analyse persistée sur la carte =====
  function gradingPdfFileName(rep) {
    const id = (rep && rep.analysisId) || 'TQ-rapport';
    const base = (((rep && rep.card && (rep.card.name || rep.card.full_name)) || 'carte') + '_' + id)
      .replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '_').slice(0, 80);
    return 'TCGQuant_' + base + '.pdf';
  }

  async function renderReportPdfBlob(rep) {
    if (!window.TCGPdf || typeof window.TCGPdf.buildAnalysisPdfBytesAsync !== 'function') return null;
    const r = await window.TCGPdf.normalizeReport(rep);
    const bytes = await window.TCGPdf.buildAnalysisPdfBytesAsync(r);
    return new Blob([bytes], {type: 'application/pdf'});
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || '').split(',')[1] || '');
      fr.onerror = () => reject(new Error('Lecture du PDF impossible.'));
      fr.readAsDataURL(blob);
    });
  }

  function mobileFsDir() {
    const cap = window.Capacitor;
    const plugins = cap && cap.Plugins ? cap.Plugins : {};
    return (plugins.FilesystemDirectory && plugins.FilesystemDirectory.Documents) || 'DOCUMENTS';
  }

  async function persistReportPdf(blob, rep) {
    try {
      const cap = window.Capacitor;
      const fs = cap && cap.Plugins && cap.Plugins.Filesystem;
      if (!fs || typeof fs.writeFile !== 'function' || !blob) return null;
      const b64 = await blobToBase64(blob);
      if (!b64) return null;
      const fname = gradingPdfFileName(rep);
      await fs.writeFile({
        path: 'TCGQuant/rapports/' + fname,
        data: b64,
        directory: mobileFsDir(),
        recursive: true
      });
      return fname;
    } catch (e) {
      return null;
    }
  }

  async function sharePersistedPdf(fileName) {
    const cap = window.Capacitor;
    const plugins = cap && cap.Plugins ? cap.Plugins : {};
    const fs = plugins.Filesystem, share = plugins.Share;
    if (!fs || !share || typeof fs.getUri !== 'function' || typeof share.share !== 'function') {
      return {ok: false, reason: 'unavailable'};
    }
    try {
      const rel = 'TCGQuant/rapports/' + String(fileName || '');
      const got = await fs.getUri({path: rel, directory: mobileFsDir()});
      const uri = got && got.uri;
      if (!uri) return {ok: false, reason: 'no-uri'};
      await share.share({
        title: 'Rapport d\'analyse TCG Quant',
        text: 'Rapport d\'analyse optique TCG Quant (aide théorique non certifiante).',
        url: uri,
        dialogTitle: 'Exporter le rapport PDF'
      });
      return {ok: true};
    } catch (e) {
      return {ok: false, reason: String((e && e.message) || e)};
    }
  }

  // ===== Archivage local des photos de gradation =====
  // Chaque visuel analysé (carte normalisée 63×88, JPEG dataUrl) est écrit dans
  // Documents/TCGQuant/gradations/ via Capacitor Filesystem : stockage DEVICE,
  // zéro quota WebView/localStorage, photos conservées sur l'appareil.
  // Retourne {front: nom_fichier|null, back: nom_fichier|null} — null sur desktop
  // ou si le stockage est indisponible (la gradation reste fonctionnelle).
  function dataUrlToB64(dataUrl) {
    const s = String(dataUrl || '');
    const i = s.indexOf(',');
    return i >= 0 ? s.slice(i + 1) : '';
  }

  function gradingPhotoFileName(rep, sideLabel) {
    const id = (rep && rep.analysisId) || 'TQ-photos';
    const base = (((rep && rep.card && (rep.card.name || rep.card.full_name)) || 'carte') + '_' + id + '_' + sideLabel)
      .replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '_').slice(0, 90);
    return 'TCGQuant_' + base + '.jpg';
  }

  async function persistGradingPhotos(rep) {
    const out = {front: null, back: null};
    try {
      const cap = window.Capacitor;
      const fs = cap && cap.Plugins && cap.Plugins.Filesystem;
      if (!fs || typeof fs.writeFile !== 'function' || !rep) return out;
      const sides = rep.sides || {};
      for (const side of ['front', 'back']) {
        const url = sides[side] && sides[side].image;
        if (!url || typeof url !== 'string' || !url.startsWith('data:image')) continue;
        const b64 = dataUrlToB64(url);
        if (!b64) continue;
        const fname = gradingPhotoFileName(rep, side === 'front' ? 'recto' : 'verso');
        await fs.writeFile({
          path: 'TCGQuant/gradations/' + fname,
          data: b64,
          directory: mobileFsDir(),
          recursive: true
        });
        out[side] = fname;
      }
    } catch (e) { /* archive best-effort : jamais bloquant pour la gradation */ }
    return out;
  }

  function buildGradeDetails(report, pdfFile, photos) {
    const rep = report || {};
    const g = rep.grade || {};
    const sg = rep.subgrades || {};
    const pick = o => (o && typeof o === 'object') ? {score: o.score ?? null, note: String(o.note || '').slice(0, 220)} : null;
    const sideSum = s => (s && typeof s === 'object') ? {
      lr: s.lr ?? null, tb: s.tb ?? null,
      lr_short: s.lr_short || null, tb_short: s.tb_short || null
    } : null;
    const sides = rep.sides || {};
    const q = g.quality || {};
    const macroSnap = {};
    ['TL', 'TR', 'BL', 'BR'].forEach(k => {
      const m = cornerMacros[k];
      if (m && m.status === 'done') {
        macroSnap[k] = {
          score: m.score ?? null,
          wearPct: m.wearPct ?? null,
          whiteningPct: m.whiteningPct ?? null,
          confidence: m.confidence || 'ok'
        };
      }
    });
    const val = rep.valuation || null;
    let scanLite = null;
    try {
      if (rep.scan && typeof rep.scan === 'object') {
        scanLite = JSON.parse(JSON.stringify(rep.scan));
      }
    } catch (e) { scanLite = null; }
    return {
      v: 1,
      analysis_id: rep.analysisId || null,
      analyzed_at: rep.date || new Date().toISOString(),
      grade: {
        low: g.low ?? null, high: g.high ?? null, central: g.central ?? null,
        tier: g.tier || '', short_tier: g.short_tier || '', cap_reason: g.cap_reason || null
      },
      subgrades: {
        centering: pick(sg.centering),
        corners: pick(sg.corners),
        edges: pick(sg.edges),
        surface: pick(sg.surface)
      },
      centering: {front: sideSum(sides.front), back: sideSum(sides.back)},
      quality: {
        level: q.level || '', score: q.score ?? null,
        issues: Array.isArray(q.issues) ? q.issues.slice(0, 6) : []
      },
      macros: macroSnap,
      valuation: val ? {
        raw_eur: val.raw_eur ?? null,
        projected_central_eur: val.projected_central_eur ?? null,
        net_gain_at_central: val.net_gain_at_central ?? null,
        worth_grading: Boolean(val.worth_grading),
        verdict_label: val.verdict_label || ''
      } : null,
      scan: scanLite,
      pdf_file: pdfFile || null,
      // Photos Recto/Verso archivées dans Documents/TCGQuant/gradations/ (noms de
      // fichiers locaux) — null si stockage indisponible ou mode desktop.
      photos: (photos && (photos.front || photos.back)) ? photos : null
    };
  }

  function displayReport() {
    const f = getFrontRec();
    if (!f) return;
    const b = getBackRec();
    const p = $('gradingSlabResult');
    if (!p) return;
    p.hidden = false;

    for (const [side, record] of [['front', f], ['back', b]]) {
      const hud = $(side + 'Hud');
      if (hud) hud.hidden = true;
      const badge = $(side + 'RatioBadge');
      if (badge) {
        badge.textContent = record
          ? (record.cut_ok ? `G/D ${record.lr} · H/B ${record.tb}` : 'Coins à calibrer')
          : 'Optionnel · Recommandé';
      }
    }

    const eid = $('gradeCardSelect')?.value ? Number($('gradeCardSelect').value) : null;
    const appDataRef = (typeof data !== 'undefined' ? data : window.data);
    if (eid && !getMatchedCard()) {
      setMatchedCard((appDataRef && appDataRef.items ? appDataRef.items : []).find(x => x.entry_id === eid) || null);
    }

    const curMatched = getMatchedCard();
    const report = computeFullReport(f, b, curMatched);
    const g = report.grade;
    const sg = report.subgrades;

    const hasBackCrops = Boolean(b && b.corner_crops && Object.keys(b.corner_crops).length);
    const hasFrontCrops = Boolean(f && f.corner_crops && Object.keys(f.corner_crops).length);
    if (activeLoupeSide === 'back' && !hasBackCrops) activeLoupeSide = 'front';
    if (activeLoupeSide === 'front' && !hasFrontCrops && hasBackCrops) activeLoupeSide = 'back';
    const shownRecord = activeLoupeSide === 'back' && hasBackCrops ? b : f;
    const shownCrops = (shownRecord && shownRecord.corner_crops) || {};

    const rangeHeadline = `${fmtHalf(g.low)} – ${fmtHalf(g.high)} / 10`;
    const centralLabel = `Valeur centrale ${fmtHalf(g.central)} / 10`;
    const rawMeasureSummary = `Raw (Centrage mesuré G/D ${f.lr_short || 'À mesurer'} · H/B ${f.tb_short || 'À mesurer'}${b && b.lr_short && b.lr_short !== 'ND' ? ' | Verso G/D ' + b.lr_short + ' · H/B ' + b.tb_short : ''} · Note théorique ${fmtHalf(g.low)}-${fmtHalf(g.high)}/10)`;

    const faces = [['Recto (Face avant)', f, 'front'], ['Verso (Dos de la carte)', b, 'back']];
    const whiten = b && b.whitening_indicators
      ? Object.entries(b.whitening_indicators).map(([k, val]) => `<span class="pill" style="margin-right:6px">${k} : ${val === null ? '—' : val + ' % px clairs'}</span>`).join('')
      : '<span class="small muted">Photographiez le Verso pour extraire l’indice indicatif des pixels clairs sur le liseré arrière et resserrer la fourchette.</span>';

    const rawBasePrice = Number((curMatched ? (curMatched.effective_price ?? curMatched.price) : 0) || 0);
    const sc = report.scan || {};
    const mk = sc.market_summary || {};
    const mktMoney = v => (v != null && Number.isFinite(Number(v))) ? (typeof window.fmtMoney === 'function' ? window.fmtMoney(Number(v)) : Number(v).toFixed(2) + ' €') : 'Non cotée';
    const codesList = [...(sc.detected_codes || []), ...(sc.detected_numbers || [])].join(', ') || 'Aucun code isolé';
    const ocrPreview = (sc.ocr_lines || []).slice(0, 4).join(' · ') || (sc.matched_query || 'Texte OCR non détecté');
    const worstCornerTxt = sc.worst_corner
      ? `${sc.worst_corner.label} (${fmtHalfFr(sc.worst_corner.score)}/10${sc.worst_corner.whitening_pct != null ? ', ' + sc.worst_corner.whitening_pct + '% px' : ''})`
      : '—';
    const worstEdgeTxt = sc.worst_edge
      ? `${sc.worst_edge.label} (${fmtHalfFr(sc.worst_edge.score)}/10${sc.worst_edge.wear_pct != null ? ', ' + sc.worst_edge.wear_pct + '% usure' : ''})`
      : '—';
    const cardHead = curMatched
      ? `${curMatched.full_name || 'Carte'}${curMatched.set_name ? ' · ' + curMatched.set_name : ''}${curMatched.card_num ? ' #' + curMatched.card_num : ''}`
      : 'Carte analysée';

    const slabMetal = slabMetalTier(g.central);
    const isActiveMismatch = Boolean(cardMismatchState && !cardMismatchState.acknowledgedSame && cardMismatchState.expected && cardMismatchState.detected);
    const mismatchBannerHtml = isActiveMismatch ? (() => {
      const expC = cardMismatchState.expected;
      const detC = cardMismatchState.detected;
      const exMatch = cardMismatchState.existingTarget;
      const expLbl = `${expC.full_name || 'Carte'}${expC.set_name ? ' · ' + expC.set_name : ''}${expC.card_num ? ' #' + expC.card_num : ''}`;
      const detLbl = `${detC.full_name || 'Carte'}${detC.set_name ? ' · ' + detC.set_name : ''}${detC.card_num ? ' #' + detC.card_num : ''}`;
      return `
        <div id="gradingMismatchAlert" role="alert" style="margin-bottom:14px;padding:12px 14px;border-radius:12px;border:2px solid #D97706;background:rgba(245,158,11,0.12);display:flex;flex-direction:column;gap:8px">
          <div class="spread wrap" style="gap:8px">
            <strong style="color:#B45309;font-size:14px">⚠️ Carte photographiée différente de la carte attendue</strong>
            <span class="pill amber" style="font-size:11px">Protection d’identité active</span>
          </div>
          <div class="small" style="line-height:1.45">
            <div><strong>Attendue (classeur) :</strong> ${escapeText(expLbl)} <em>(ne sera pas modifiée)</em></div>
            <div><strong>Identifiée sur la photo :</strong> ${escapeText(detLbl)} — l’analyse 1–10 porte bien sur cette carte scannée.</div>
          </div>
          <div class="flex wrap" style="gap:8px;margin-top:2px">
            <button type="button" id="gradingAddScannedCardBtn" class="primary" style="min-height:44px;font-weight:800">
              ➕ Ajouter « ${escapeText(detC.full_name || 'Carte scannée')} » au classeur (Note ${escapeText(fmtHalf(g.central))}/10)
            </button>
            ${exMatch ? `
              <button type="button" id="gradingApplyToExistingMatchBtn" style="min-height:44px">
                Mettre à jour « ${escapeText(exMatch.full_name || 'Carte')} » déjà en classeur
              </button>` : ''}
            <button type="button" id="gradingConfirmSameCardBtn" class="ghost small" style="min-height:44px">
              Faux positif OCR ? C’est bien « ${escapeText(expC.full_name || 'la carte attendue')} »
            </button>
          </div>
        </div>
      `;
    })() : '';

    p.innerHTML = `
      <div class="slab-case ${g.central >= 9.0 ? 'gold' : ''}" id="gradingScienceReport">
        ${mismatchBannerHtml}
        <div class="tq-slab-stage">
          ${renderEncapsulatedSlabHtml(report, {idPrefix: 'gradingVisualSlab', allowFlip: true})}
          <div class="tq-slab-info-col">
            <div class="slab-header">
              <div style="min-width:0;flex:1">
                <div class="flex wrap" style="gap:6px;align-items:center">
                  <span class="eyebrow">BOÎTIER DE GRADATION OPTIQUE (ÉCHELLE 1–10)</span>
                  <span id="gradingMetalPill" class="pill ${slabMetal.tier === 'gold' ? 'amber' : (slabMetal.tier === 'bronze' ? 'amber' : 'green')}">${escapeText(slabMetal.star + ' ' + slabMetal.medal)}</span>
                  <span class="small muted mono">N° ${escapeText(report.analysisId)}</span>
                </div>
                <h2 id="gradingRangeDisplay" class="mono" style="font-size:26px;margin:6px 0 4px;font-family:'Iowan Old Style','Palatino Linotype',Georgia,serif">
                  ${escapeText(rangeHeadline)} <span style="font-size:15px;font-weight:650;color:var(--muted)">· ${escapeText(centralLabel)}</span>
                </h2>
                <p style="font-weight:750;margin:2px 0;color:var(--text)">${escapeText(cardHead)}</p>
                <div id="gradingCapReasonSlot">${g.cap_reason ? `<p class="small" style="color:var(--red);font-weight:700;margin-top:4px">${escapeText(g.cap_reason)}</p>` : ''}</div>
                ${g.advice ? `<div class="glare-banner" id="gradingPhotoAdvice" style="margin-top:8px">Conseil prise de vue : ${escapeText(g.advice)}</div>` : ''}
              </div>
              <div style="text-align:center;display:flex;flex-direction:column;align-items:center;gap:6px">
                <div class="slab-big-grade mono" id="gradingBigGradeBox" style="font-size:24px">${escapeText(fmtHalf(g.low))}–${escapeText(fmtHalf(g.high))}</div>
                <span id="gradingCentralPill" class="pill ${g.quality.level === 'bonne' ? 'green' : (g.quality.level === 'moyenne' ? 'amber' : 'red')} mono">
                  Note ${escapeText(fmtHalf(g.central))} / 10
                </span>
                <div class="flex wrap" style="gap:6px;justify-content:center">
                  <button type="button" id="gradingPreviewCertBtn" style="min-height:44px;padding:8px 12px;font-size:12px">
                    Aperçu Fiche d’inspection
                  </button>
                  <button type="button" id="gradingDownloadPdfBtn" class="primary" style="min-height:44px;padding:8px 14px;font-size:13px">
                    Télécharger PDF (2 p.)
                  </button>
                </div>
              </div>
            </div>

            <div class="flex wrap" style="gap:6px;align-items:center;font-size:11px;padding:7px 10px;border-radius:10px;background:var(--side);border:1px solid var(--line)">
              <span class="muted">Codes étiquette boîtier :</span>
              <span style="padding:2px 8px;border-radius:12px;background:linear-gradient(135deg,#FEF08A,#EAB308);color:#1F1300;font-weight:800">★ 10 Or</span>
              <span style="padding:2px 8px;border-radius:12px;background:linear-gradient(135deg,#FFFFFF,#CBD5E1);color:#0F172A;border:1px solid #94A3B8;font-weight:800">◆ 9,5 Argent</span>
              <span style="padding:2px 8px;border-radius:12px;background:linear-gradient(135deg,#FED7AA,#C26B27);color:#1E0B02;font-weight:800">● 9 Bronze</span>
            </div>

            <div id="gradingCoherenceBar" class="flex wrap" style="gap:8px;padding:9px 12px;border-radius:10px;background:var(--side);border:1px solid var(--line);align-items:center">
              <span class="pill ${f.is_synthetic ? 'amber' : 'green'}">${escapeText(report.coherence?.mode === 'full_art_symmetry' ? 'Mode : Symétrie Full-Art / SIR' : (report.coherence?.mode === 'hybrid' ? 'Mode : Hybride bord + art' : (report.coherence?.mode === 'adjusted_caliper' ? 'Mode : Repères ajustés' : 'Mode : Cadre imprimé')))}</span>
              <span class="pill green mono">Cohérence 63×88 : ${escapeText(String(report.coherence?.pct || 92))}% (${escapeText(report.coherence?.ratio_label || 'Conforme')})</span>
              <span class="pill mono">Netteté ${escapeText(String(Math.round(f.sharpness || 50)))} · Reflets ${escapeText(Number(f.glare_pct || 0).toFixed(1).replace('.', ','))}%</span>
              ${report.coherence?.analysis_ms ? `<span class="pill amber mono">⚡ Mesure optique ${report.coherence.analysis_ms} ms</span>` : ''}
            </div>
          </div>
        </div>

        ${!b ? `
          <div id="gradingMultiPhotoGuide" style="margin-top:12px;padding:11px 14px;border-radius:12px;background:rgba(217,119,6,0.10);border:1.5px solid #D97706;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <div style="min-width:200px;flex:1">
              <strong style="font-size:13px;color:var(--text)">📸 Fiabilité Grading : 1/2 photo (Recto seul)</strong>
              <p class="small muted" style="margin-top:2px">Ajoutez le Verso pour évaluer le blanchiment des bords et affiner la note (Holo/Full-Art : contrôlez la surface à 30° sous lumière douce).</p>
            </div>
            <button type="button" id="gradingAddBackNowBtn" class="primary" style="min-height:44px;font-size:13px;font-weight:800">
              📷 Ajouter la photo Verso
            </button>
          </div>
        ` : ''}

        <div id="gradingReportTabs" role="tablist" aria-label="Sections du rapport de gradation" style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:14px;padding:5px;border-radius:14px;background:var(--side);border:1px solid var(--line)">
          <button type="button" role="tab" aria-selected="${activeReportTab === 'summary' ? 'true' : 'false'}" data-grading-tab="summary" class="${activeReportTab === 'summary' ? 'primary' : ''}" style="min-height:44px;border-radius:10px;font-size:12px;font-weight:800">📊 Synthèse &amp; Note</button>
          <button type="button" role="tab" aria-selected="${activeReportTab === 'optics' ? 'true' : 'false'}" data-grading-tab="optics" class="${activeReportTab === 'optics' ? 'primary' : ''}" style="min-height:44px;border-radius:10px;font-size:12px;font-weight:800">🔬 Optique &amp; Calibreur</button>
          <button type="button" role="tab" aria-selected="${activeReportTab === 'export' ? 'true' : 'false'}" data-grading-tab="export" class="${activeReportTab === 'export' ? 'primary' : ''}" style="min-height:44px;border-radius:10px;font-size:12px;font-weight:800">💶 Rentabilité &amp; Export</button>
        </div>

        <div data-grading-panel="summary" ${activeReportTab === 'summary' ? '' : 'hidden'}>
          <div id="gradingDualStandardsHost" style="margin-top:12px">${renderDualStandardsComparisonHtml(report.standards)}</div>

          <div id="gradingScale1To10" class="sub-card" style="margin-top:12px">
            ${renderGradeScale1To10Html(g.low, g.central, g.high)}
          </div>

          <div id="gradingVisualDiagrams" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px;margin-top:12px">
            <div class="sub-card">
              <span class="eyebrow">RADAR 4 PILIERS (1–10)</span>
              <div id="gradingRadarHost" style="margin-top:6px">${renderRadarSvg(sg)}</div>
            </div>
            <div class="sub-card">
              <span class="eyebrow">ANATOMIE COINS &amp; BORDS</span>
              <div id="gradingAnatomyHost" style="margin-top:6px">${renderAnatomySvg(f, b, sg)}</div>
            </div>
          </div>

          <div style="margin-top:16px">
            <span class="eyebrow">SOUS-NOTES DÉTAILLÉES (SUR 10 · PAS DE 0,5)</span>
            <div class="subgrade-grid" id="gradingSubgradesGrid" style="margin-top:8px">
              ${renderSubgradeGauge('Centrage', sg.centering)}
              ${renderSubgradeGauge('Coins', sg.corners)}
              ${renderSubgradeGauge('Bords', sg.edges)}
              ${renderSubgradeGauge('Surface', sg.surface)}
            </div>
          </div>
          <div id="gradingPhysicalLabHost">${renderPhysicalAndLabCardHtml(report)}</div>
        </div>

        <div data-grading-panel="optics" ${activeReportTab === 'optics' ? '' : 'hidden'}>
          <div id="gradingCaliperStage" class="sub-card" style="margin-top:12px">
            <div class="spread wrap" style="gap:8px;margin-bottom:8px">
              <div>
                <span class="eyebrow">CALIBREUR OPTIQUE EN DIRECT (LIGNES DE CENTRAGE &amp; POINTS COINS)</span>
                <p class="small muted" style="margin-top:2px">Visualisez les bordures mesurées directement sur la carte et ajustez les repères par pas de 0,5 % si le relief ou le reflet dévie.</p>
              </div>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px">
              ${renderCaliperCardHtml('front', 'Recto · Mesure & Points chauds', f)}
              ${b && b.dataUrl ? renderCaliperCardHtml('back', 'Verso · Centrage & Liseré', b) : ''}
            </div>
          </div>

          <div id="gradingManualSliders" class="sub-card" style="margin-top:12px">
            <div class="spread wrap" style="gap:8px;margin-bottom:8px">
              <div>
                <span class="eyebrow">AFFINAGE INTERACTIF DES 4 CRITÈRES (1 À 10 PAR 0,5)</span>
                <p class="small muted" style="margin-top:2px">Ajustez visuellement vos observations à la loupe : la note /10, les diagrammes et le PDF se recalculent en direct.</p>
              </div>
              <button type="button" id="gradingResetSlidersBtn" class="small" style="min-height:44px;padding:6px 12px">Réinitialiser optique</button>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px">
              ${[
                ['centering', 'Centrage (30%)', sg.centering.score],
                ['corners', 'Coins (25%)', sg.corners.score],
                ['edges', 'Bords (25%)', sg.edges.score],
                ['surface', 'Surface (20%)', sg.surface.score]
              ].map(([key, label, val]) => `
                <label style="display:flex;flex-direction:column;gap:4px;padding:8px 10px;border-radius:10px;border:1px solid var(--line);background:var(--side)">
                  <span class="spread small"><strong>${label}</strong><strong id="sliderVal_${key}" class="mono" style="color:var(--accent)">${fmtHalf(val)} / 10</strong></span>
                  <input id="slider_${key}" data-subgrade-slider="${key}" type="range" min="1" max="10" step="0.5" value="${val}" style="width:100%;min-height:44px;font-size:16px">
                </label>
              `).join('')}
            </div>
          </div>

          <div class="subgrade-grid" style="margin-top:12px">
            ${faces.map(([name, r, sideKey]) => {
              if (!r) {
                return `
                  <div class="sub-card" style="grid-column:span 2">
                    <div class="spread"><b>${name}</b><span class="pill">En attente de photo</span></div>
                    <p class="small muted" style="margin-top:8px">Ajoutez une photo du ${sideKey === 'back' ? 'Verso' : 'Recto'} pour mesurer ses ratios Gauche/Droite et Haut/Bas et inspecter ses 4 coins.</p>
                  </div>
                `;
              }
              const sym = r.symmetry || classifySymmetry(r.lr_pct, r.tb_pct);
              return `
                <div class="sub-card" style="grid-column:span 2">
                  <div class="spread wrap">
                    <b>${name}</b>
                    <span class="pill ${sym.pill}">${escapeText(sym.label)}</span>
                  </div>
                  <p class="small muted" style="margin:6px 0">${r.cut_ok ? `${escapeText(r.detected_by)} · ${r.card_source_width}×${r.card_source_height} px utiles` : 'Contour non isolé automatiquement'}</p>
                  ${renderSymmetryBar('Gauche', 'Droite', r.lr_pct, sym.color)}
                  ${renderSymmetryBar('Haut', 'Bas', r.tb_pct, sym.color)}
                  <div class="spread wrap" style="margin-top:8px">
                    <span class="small muted">${(r.reasons || []).map(x => escapeText(x)).join(' · ')}</span>
                    <button type="button" data-recal="${sideKey}" class="small" style="padding:6px 10px;min-height:44px">Ajuster les 4 coins</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>

          <div style="margin-top:12px">
            <div class="spread wrap" style="margin-bottom:8px">
              <span class="eyebrow">INSPECTION VISUELLE DES 4 COINS (ZOOM ×4 — ${activeLoupeSide === 'back' ? 'VERSO' : 'RECTO'})</span>
              ${(hasFrontCrops && hasBackCrops) ? `
                <div class="flex" style="gap:6px">
                  <button type="button" data-loupe-side="front" class="${activeLoupeSide === 'front' ? 'primary' : ''}" style="padding:5px 12px;min-height:44px;font-size:12px">Coins Recto</button>
                  <button type="button" data-loupe-side="back" class="${activeLoupeSide === 'back' ? 'primary' : ''}" style="padding:5px 12px;min-height:44px;font-size:12px">Coins Verso</button>
                </div>
              ` : ''}
            </div>
            ${(hasFrontCrops || hasBackCrops) ? `
              <div class="loupe-grid">
                ${[['TL', 'Haut gauche'], ['TR', 'Haut droit'], ['BL', 'Bas gauche'], ['BR', 'Bas droit']].map(([k, t]) => `
                  <div class="loupe-box">
                    <span class="small muted">${t}</span>
                    <img alt="Coin ${k}" src="${shownCrops[k] || ''}">
                    <span class="small muted mono">${shownRecord?.corners_map?.[k] != null ? 'Coin : ' + fmtHalf(shownRecord.corners_map[k]) + '/10' : 'Contrôle visuel libre'}</span>
                  </div>
                `).join('')}
              </div>
            ` : `<p class="small muted">Ajustez les 4 coins pour extraire les vignettes agrandies.</p>`}
            <div style="margin-top:6px"><span class="small muted"><b>Repère liseré Verso :</b> </span>${whiten}</div>
          </div>

          ${renderCornerMacroCardHtml()}

          <div id="gradingScanDetailsCard" class="sub-card" style="margin-top:12px">
            <div class="spread wrap" style="gap:8px;margin-bottom:8px">
              <span class="eyebrow">DÉTAILS IDENTIFIÉS LORS DU SCAN</span>
              <span class="small muted">${escapeText(sc.capture_mode || 'Scan')}${sc.ocr_confidence_pct != null ? ` · Confiance OCR ${sc.ocr_confidence_pct}%` : ''}</span>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px">
              <div style="padding:8px 10px;border-radius:10px;background:var(--side);border:1px solid var(--line)">
                <div class="small muted" style="font-weight:750;margin-bottom:4px">1. Identification &amp; OCR</div>
                <div class="small"><strong>Méthode :</strong> ${escapeText(sc.identification_method || 'Analyse optique')}</div>
                <div class="small"><strong>Codes / N° :</strong> ${escapeText(codesList)}</div>
                <div class="small muted" style="margin-top:2px;word-break:break-word"><strong>Texte lu :</strong> ${escapeText(ocrPreview.slice(0, 110))}</div>
              </div>
              <div style="padding:8px 10px;border-radius:10px;background:var(--side);border:1px solid var(--line)">
                <div class="small muted" style="font-weight:750;margin-bottom:4px">2. Capture &amp; Géométrie</div>
                <div class="small"><strong>Résolution utile :</strong> ${escapeText(sc.front_resolution || '—')}${sc.back_resolution && sc.back_resolution !== '—' ? ' / Verso ' + escapeText(sc.back_resolution) : ''}</div>
                <div class="small"><strong>Cadrage :</strong> ${escapeText(sc.front_geometry || 'Standard')}${sc.front_geom_confidence != null ? ` (${sc.front_geom_confidence}%)` : ''}</div>
                <div class="small"><strong>Optique :</strong> ${escapeText(sc.lighting_verdict || '—')} · Reflets ${sc.glare_pct_front != null ? Number(sc.glare_pct_front).toFixed(1).replace('.', ',') + '%' : '0%'}</div>
              </div>
              <div style="padding:8px 10px;border-radius:10px;background:var(--side);border:1px solid var(--line)">
                <div class="small muted" style="font-weight:750;margin-bottom:4px">3. Constats Zones &amp; Marché</div>
                <div class="small"><strong>Pire coin :</strong> ${escapeText(worstCornerTxt)}</div>
                <div class="small"><strong>Pire bord :</strong> ${escapeText(worstEdgeTxt)}</div>
                <div class="small"><strong>Cote / Tendance :</strong> ${escapeText(mktMoney(mk.raw_eur))}${mk.trend_1y_pct != null ? ` (${mk.trend_1y_pct >= 0 ? '+' : ''}${mk.trend_1y_pct.toFixed(1)}% · ${escapeText(mk.potential_tier || '')})` : ''}</div>
              </div>
            </div>
            ${Array.isArray(sc.key_findings) && sc.key_findings.length ? `
              <ul class="small muted" style="margin:8px 0 0 18px;padding:0;line-height:1.45">
                ${sc.key_findings.map(item => `<li>${escapeText(item)}</li>`).join('')}
              </ul>
            ` : ''}
          </div>
        </div>

        <div data-grading-panel="export" ${activeReportTab === 'export' ? '' : 'hidden'}>
          <div id="gradingBreakevenPanel" class="sub-card" style="margin-top:12px">
            <div class="spread wrap" style="margin-bottom:8px">
              <span class="eyebrow">SIMULATEUR DE SEUIL DE RENTABILITÉ (FAUT-IL GRADER ?)</span>
              <span class="small muted" id="beHintBadge">Calcul arithmétique indicatif</span>
            </div>
            <div class="fields" style="grid-template-columns:repeat(auto-fit,minmax(145px,1fr))">
              <label>Cote brute Raw (€)<input id="beRawInput" type="number" inputmode="decimal" step="0.5" min="0" value="${rawBasePrice > 0 ? rawBasePrice.toFixed(2) : ''}"></label>
              <label>Simulation de frais annexes (€)<input id="beFeeInput" type="number" inputmode="decimal" step="1" min="0" value="25"></label>
              <label>Frais de revente estimés (%)<input id="beSaleFeeInput" type="number" inputmode="decimal" step="1" min="0" max="40" value="12"></label>
            </div>
            <div id="beResultRow" class="spread wrap" style="margin-top:10px;padding-top:8px;border-top:1px dashed var(--line)"></div>
          </div>

          <div class="id-card-banner stack" style="margin-top:14px">
            <div class="spread wrap" style="gap:8px">
              <div>
                <span class="eyebrow">${isActiveMismatch ? 'AJOUTER LA CARTE SCANNÉE AU CLASSEUR' : 'ENREGISTRER DANS VOTRE CLASSEUR'}</span>
                <p id="scientificSelectedCard" style="font-weight:700;margin-top:4px">${isActiveMismatch ? `➕ Nouvelle fiche qui sera ajoutée : ${escapeText(curMatched?.full_name || '')} · ${escapeText(curMatched?.set_name || '')} (#${escapeText(curMatched?.card_num || '')}) — la fiche « ${escapeText(cardMismatchState.expected?.full_name || '')} » reste intacte.` : (curMatched ? `✓ ${escapeText(curMatched.full_name)} · ${escapeText(curMatched.set_name || '')} (#${escapeText(curMatched.card_num || '')})` : 'Aucune fiche associée automatiquement — sélectionnez ci-dessous si besoin.')}</p>
              </div>
              <button type="button" id="gradingDownloadPdfBtnBottom" style="min-height:44px">Télécharger PDF (2 p.)</button>
            </div>
            <div class="toolbar" style="margin:0">
              <button type="button" id="scientificAddGradedBtn" class="primary" ${curMatched ? '' : 'disabled'} style="min-height:44px">
                ${isActiveMismatch ? `Ajouter « ${escapeText(curMatched?.full_name || 'Carte scannée')} » · Note ${escapeText(fmtHalf(g.central))}/10` : `Enregistrer Note théorique ${escapeText(fmtHalf(g.central))}/10 (${escapeText(fmtHalf(g.low))}–${escapeText(fmtHalf(g.high))})`}
              </button>
              <button type="button" id="scientificAddRawBtn" ${curMatched ? '' : 'disabled'} style="min-height:44px">
                ${escapeText(rawMeasureSummary)}
              </button>
            </div>
            <details id="gradingReassignDetails" ${curMatched ? '' : 'open'}>
              <summary class="small" style="cursor:pointer;font-weight:700;color:var(--accent)">Rechercher ou corriger l'identification de la carte</summary>
              <div style="margin-top:8px;display:flex;flex-direction:column;gap:8px">
                <div id="scientificMatches" class="flex wrap"></div>
                <div class="toolbar" style="margin:0">
                  <input id="scientificCardSearch" class="search" enterkeyhint="search" placeholder="Nom ou numéro exact (ex: Mew, Pikachu 173, Luffy)…">
                  <button type="button" id="scientificSearchBtn" style="min-height:44px">Rechercher</button>
                </div>
              </div>
            </details>
          </div>

          <div id="gradingDisclaimerBanner" class="small muted" style="padding:8px 12px;border-radius:10px;background:var(--side);border:1px solid var(--line);margin-top:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <span>${escapeText(MANDATORY_BANNER)}</span>
            <span class="mono">N° ${escapeText(report.analysisId)}</span>
          </div>
        </div>
      </div>
    `;

    p.querySelectorAll('[data-grading-tab]').forEach(tabBtn => {
      tabBtn.onclick = () => {
        activeReportTab = tabBtn.dataset.gradingTab || 'summary';
        p.querySelectorAll('[data-grading-tab]').forEach(bEl => {
          const isAct = (bEl.dataset.gradingTab === activeReportTab);
          bEl.classList.toggle('primary', isAct);
          bEl.setAttribute('aria-selected', isAct ? 'true' : 'false');
        });
        p.querySelectorAll('[data-grading-panel]').forEach(pan => {
          pan.hidden = (pan.dataset.gradingPanel !== activeReportTab);
        });
        if (activeReportTab === 'optics') {
          paintCaliperOverlay('caliperCanvas_front', f);
          if (b && b.dataUrl) paintCaliperOverlay('caliperCanvas_back', b);
        }
      };
    });

    const previewBtn = $('gradingPreviewCertBtn');
    if (previewBtn) previewBtn.onclick = () => openCertificatePreview(lastComputedReport || report);
    const addBackNowBtn = $('gradingAddBackNowBtn');
    if (addBackNowBtn) {
      addBackNowBtn.onclick = () => {
        const inp = $('backCamInput') || $('backFileInput');
        if (inp) inp.click();
        else if ($('backBox')) $('backBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
      };
    }
    const pdfBtnTop = $('gradingDownloadPdfBtn');
    if (pdfBtnTop) pdfBtnTop.onclick = () => downloadCurrentPdf(lastComputedReport || report);
    const pdfBtnBot = $('gradingDownloadPdfBtnBottom');
    if (pdfBtnBot) pdfBtnBot.onclick = () => downloadCurrentPdf(lastComputedReport || report);

    const updateBreakEven = () => {
      const out = $('beResultRow');
      if (!out) return;
      const curG = (lastComputedReport && lastComputedReport.grade) ? lastComputedReport.grade : g;
      const rawV = Number(String($('beRawInput')?.value || '0').replace(',', '.')) || 0;
      const feeV = Math.max(0, Number(String($('beFeeInput')?.value || '0').replace(',', '.')) || 0);
      const salePct = Math.min(45, Math.max(0, Number(String($('beSaleFeeInput')?.value || '0').replace(',', '.')) || 0));
      const factor = Math.max(0.5, 1 - salePct / 100);
      const breakEven = (rawV + feeV) / factor;
      const delta = breakEven - rawV;
      const mult = rawV > 0 ? breakEven / rawV : null;
      const moneyFmt = v => (typeof window.fmtMoney === 'function' ? window.fmtMoney(v) : v.toFixed(2) + ' €');
      let note = 'Seuil indicatif calculé hors aléas d’expertise et frais de port retour.';
      if (curG.high < 8.5) {
        note = 'Fourchette haute < 8,5/10 : privilégiez la conservation en pochette sauf pièce rare ancienne.';
      } else if (rawV > 0 && feeV > rawV) {
        note = 'Coût d’envoi supérieur à la cote Raw : vérifiez que la demande en note haute couvre au moins ce seuil.';
      }
      const curRep = lastComputedReport || report;
      const liveEv = rawV > 0
        ? computeProbabilisticGradingEV(curG, curRep ? curRep.subgrades : sg, rawV, feeV, salePct, curRep?.card?.game || 'Pokemon')
        : null;
      out.innerHTML = `
        <div>
          <span class="small muted">Prix minimum gradué pour couvrir Raw + coût + frais :</span>
          <strong class="mono" style="margin-left:6px;font-size:16px;color:var(--accent)">${escapeText(moneyFmt(breakEven))}</strong>
          <span class="small muted mono" style="margin-left:6px">(+${escapeText(moneyFmt(delta))}${mult ? ' · ×' + mult.toFixed(2) : ''})</span>
        </div>
        <span class="small muted">${escapeText(note)}</span>
        ${liveEv ? renderProbabilisticEvHtml(liveEv) : ''}
      `;
    };
    ['beRawInput', 'beFeeInput', 'beSaleFeeInput'].forEach(id => {
      const inp = $(id);
      if (inp) inp.oninput = updateBreakEven;
    });
    updateBreakEven();

    // Macros dédiés des coins
    p.querySelectorAll('[data-corner-macro]').forEach(btn => {
      btn.onclick = () => {
        const k = btn.dataset.cornerMacro;
        if (k && typeof openCornerMacroCam === 'function') openCornerMacroCam(k);
      };
    });
    const macroResetBtn = $('gradingCornerMacroResetBtn');
    if (macroResetBtn) {
      macroResetBtn.onclick = () => {
        cornerMacros = {};
        displayReport();
      };
    }

    const applySliderLive = () => {
      const nextRep = computeFullReport(f, b, getMatchedCard());
      const ng = nextRep.grade;
      const nsg = nextRep.subgrades;
      const box = $('gradingScienceReport');
      if (box) box.classList.toggle('gold', ng.central >= 9.0);
      const rDisp = $('gradingRangeDisplay');
      if (rDisp) {
        rDisp.innerHTML = `${escapeText(fmtHalf(ng.low) + ' – ' + fmtHalf(ng.high) + ' / 10')} <span style="font-size:16px;font-weight:650;color:var(--muted)">· ${escapeText('Valeur centrale ' + fmtHalf(ng.central) + ' / 10')}</span>`;
      }
      if ($('gradingBigGradeBox')) $('gradingBigGradeBox').textContent = `${fmtHalf(ng.low)}–${fmtHalf(ng.high)}`;
      if ($('gradingCentralPill')) $('gradingCentralPill').textContent = `Note ${fmtHalf(ng.central)} / 10`;
      if ($('gradingDualStandardsHost')) $('gradingDualStandardsHost').innerHTML = renderDualStandardsComparisonHtml(nextRep.standards);
      const slabEl = $('gradingVisualSlab');
      const nxtMetal = slabMetalTier(ng.central);
      if (slabEl) {
        slabEl.setAttribute('data-slab-tier', nxtMetal.tier);
        const sScore = Number.isInteger(ng.central) ? String(ng.central) : fmtHalfFr(ng.central);
        if ($('gradingVisualSlabScore')) $('gradingVisualSlabScore').textContent = sScore;
        const scSub = slabEl.querySelector('.tq-slab-score-sub');
        if (scSub) scSub.textContent = `/ 10 · ${fmtHalfFr(ng.low)}–${fmtHalfFr(ng.high)}`;
        if ($('gradingVisualSlabTier')) $('gradingVisualSlabTier').textContent = `${nxtMetal.star} ${nxtMetal.label}`;
        if ($('gradingVisualSlabSubs')) $('gradingVisualSlabSubs').textContent = `C ${fmtHalfFr(nsg.centering.score)} · CO ${fmtHalfFr(nsg.corners.score)} · B ${fmtHalfFr(nsg.edges.score)} · S ${fmtHalfFr(nsg.surface.score)}`;
      }
      if ($('gradingMetalPill')) $('gradingMetalPill').textContent = `${nxtMetal.star} ${nxtMetal.medal}`;
      if ($('gradingCapReasonSlot')) {
        $('gradingCapReasonSlot').innerHTML = ng.cap_reason
          ? `<p class="small" style="color:var(--red);font-weight:700;margin-top:4px">${escapeText(ng.cap_reason)}</p>`
          : '';
      }
      if ($('gradingScale1To10')) $('gradingScale1To10').innerHTML = renderGradeScale1To10Html(ng.low, ng.central, ng.high);
      if ($('gradingRadarHost')) $('gradingRadarHost').innerHTML = renderRadarSvg(nsg);
      if ($('gradingAnatomyHost')) $('gradingAnatomyHost').innerHTML = renderAnatomySvg(f, b, nsg);
      if ($('gradingSubgradesGrid')) {
        $('gradingSubgradesGrid').innerHTML =
          renderSubgradeGauge('Centrage', nsg.centering) +
          renderSubgradeGauge('Coins', nsg.corners) +
          renderSubgradeGauge('Bords', nsg.edges) +
          renderSubgradeGauge('Surface', nsg.surface);
      }
      if ($('scientificAddGradedBtn')) {
        const isMis = Boolean(cardMismatchState && !cardMismatchState.acknowledgedSame && cardMismatchState.detected);
        $('scientificAddGradedBtn').textContent = isMis
          ? `Ajouter « ${cardMismatchState.detected?.full_name || 'Carte scannée'} » · Note ${fmtHalf(ng.central)}/10`
          : `Enregistrer Note théorique ${fmtHalf(ng.central)}/10 (${fmtHalf(ng.low)}–${fmtHalf(ng.high)})`;
      }
      if ($('gradingAddScannedCardBtn') && cardMismatchState?.detected) {
        $('gradingAddScannedCardBtn').innerHTML = `${window.TCGUi ? window.TCGUi.icon('plus') : ''} Ajouter « ${escapeText(cardMismatchState.detected.full_name || 'Carte scannée')} » au classeur (Note ${fmtHalf(ng.central)}/10)`;
      }
      if (!manualSubgrades) {
        const scSlider = $('slider_centering');
        if (scSlider) scSlider.value = nsg.centering.score;
        if ($('sliderVal_centering')) $('sliderVal_centering').textContent = `${fmtHalf(nsg.centering.score)} / 10`;
      }
      if (f && $('caliperRatioPill_front')) {
        $('caliperRatioPill_front').textContent = `G/D ${f.lr_short || '50/50'} · H/B ${f.tb_short || '50/50'}`;
        paintCaliperOverlay('caliperCanvas_front', f);
      }
      if (b && $('caliperRatioPill_back')) {
        $('caliperRatioPill_back').textContent = `G/D ${b.lr_short || '50/50'} · H/B ${b.tb_short || '50/50'}`;
        paintCaliperOverlay('caliperCanvas_back', b);
      }
      updateBreakEven();
    };

    paintCaliperOverlay('caliperCanvas_front', f);
    if (b && b.dataUrl) paintCaliperOverlay('caliperCanvas_back', b);

    p.querySelectorAll('[data-slab-face]').forEach(btn => {
      btn.onclick = () => {
        const wantBack = btn.dataset.slabFace === 'back';
        const imgEl = $('gradingVisualSlabImg');
        if (imgEl && (wantBack ? b?.dataUrl : f?.dataUrl)) {
          imgEl.src = wantBack ? b.dataUrl : f.dataUrl;
        }
        p.querySelectorAll('[data-slab-face]').forEach(x => x.classList.toggle('primary', x === btn));
      };
    });

    p.querySelectorAll('[data-nudge]').forEach(btn => {
      btn.onclick = () => {
        const [sideKey, dir, deltaStr] = btn.dataset.nudge.split(':');
        const targetSide = sideKey === 'back' ? b : f;
        if (!targetSide) return;
        if (dir === 'reset') {
          if (targetSide.default_guides) {
            targetSide.guides = {...targetSide.default_guides};
            targetSide._guidesModified = true;
            syncSideFromGuides(targetSide);
            targetSide._guidesModified = false;
            targetSide.centering_mode = 'printed_frame';
          }
        } else {
          if (!targetSide.guides) targetSide.guides = {left: 0.055, right: 0.055, top: 0.052, bottom: 0.052};
          targetSide.guides[dir] = clamp((targetSide.guides[dir] || 0.055) + Number(deltaStr), 0.012, 0.25);
          targetSide._guidesModified = true;
          syncSideFromGuides(targetSide);
        }
        manualSubgrades = null;
        applySliderLive();
      };
    });

    p.querySelectorAll('[data-subgrade-slider]').forEach(inp => {
      inp.oninput = () => {
        if (!manualSubgrades) {
          manualSubgrades = {
            centering: sg.centering.score,
            corners: sg.corners.score,
            edges: sg.edges.score,
            surface: sg.surface.score
          };
        }
        const key = inp.dataset.subgradeSlider;
        const val = roundHalf(Number(inp.value));
        manualSubgrades[key] = val;
        if ($('sliderVal_' + key)) $('sliderVal_' + key).textContent = `${fmtHalf(val)} / 10`;
        applySliderLive();
      };
    });

    const resetSlidersBtn = $('gradingResetSlidersBtn');
    if (resetSlidersBtn) {
      resetSlidersBtn.onclick = () => {
        manualSubgrades = null;
        displayReport();
      };
    }

    p.querySelectorAll('[data-recal]').forEach(btn => {
      btn.onclick = () => calibrate(btn.dataset.recal);
    });
    p.querySelectorAll('[data-loupe-side]').forEach(btn => {
      btn.onclick = () => {
        activeLoupeSide = btn.dataset.loupeSide;
        displayReport();
      };
    });

    const matches = $('scientificMatches');
    function showCandidates(items) {
      if (!matches) return;
      const curM = getMatchedCard();
      matches.innerHTML = items.map((c, i) => {
        const sel = curM && curM.full_name === c.full_name && curM.card_num === c.card_num;
        return `<button data-gpick="${i}" type="button" class="${sel ? 'primary' : ''}" style="min-height:44px">${sel ? '✓ ' : ''}${escapeText(c.full_name)} — ${escapeText(c.set_name || '')} (#${escapeText(c.card_num)})</button>`;
      }).join('');
      matches.querySelectorAll('button').forEach(btn => {
        btn.onclick = () => {
          setMatchedCard(items[Number(btn.dataset.gpick)]);
          setScanMeta(Object.assign({}, lastScanMeta || {}, {method: 'Sélection manuelle catalogue'}));
          displayReport();
        };
      });
    }
    const initCands = getAutoCands();
    if (initCands.length) {
      showCandidates(initCands.slice(0, 8));
    }

    $('scientificSearchBtn').onclick = async () => {
      const q = $('scientificCardSearch').value.trim();
      if (q.length < 2) {
        notify('Saisissez au moins 2 caractères pour rechercher la carte.');
        return;
      }
      $('scientificSearchBtn').disabled = true;
      try {
        const items = await window.pywebview.api.fast_card_lookup(q);
        const list = setAutoCands(items || []);
        if (list.length) {
          setMatchedCard(list[0]);
          setScanMeta(Object.assign({}, lastScanMeta || {}, {method: 'Recherche catalogue', matched_query: q, candidate_count: list.length}));
          displayReport();
          const det = $('gradingReassignDetails');
          if (det) det.open = true;
        } else {
          showCandidates([]);
          throw new Error('Aucune carte trouvée pour cette requête.');
        }
      } catch (e) {
        notify('Recherche : ' + (e.message || e));
      } finally {
        if ($('scientificSearchBtn')) $('scientificSearchBtn').disabled = false;
      }
    };
    $('scientificCardSearch').onkeydown = e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('scientificSearchBtn').click();
      }
    };

    const saveCardWithGrade = async (useCentralGrade, targetCardOverride) => {
      const targetCard = targetCardOverride || getMatchedCard();
      if (!targetCard) return;
      $('scientificAddRawBtn').disabled = true;
      if ($('scientificAddGradedBtn')) $('scientificAddGradedBtn').disabled = true;
      if ($('gradingAddScannedCardBtn')) $('gradingAddScannedCardBtn').disabled = true;
      if ($('gradingApplyToExistingMatchBtn')) $('gradingApplyToExistingMatchBtn').disabled = true;
      try {
        const latestRep = lastComputedReport || report;
        const latestG = latestRep.grade || g;
        const latestSummary = `Raw (Centrage ${f.lr_short || 'ND'} · H/B ${f.tb_short || 'ND'} · Note théorique ${fmtHalf(latestG.low)}-${fmtHalf(latestG.high)}/10)`;
        const prevNotes = targetCard.notes ? (targetCard.notes + ' · ') : '';
        let pdfFile = null;
        if (window.TCGPdf && typeof window.TCGPdf.buildAnalysisPdfBytesAsync === 'function') {
          try {
            const pdfBlob = await renderReportPdfBlob(latestRep);
            if (pdfBlob) pdfFile = await persistReportPdf(pdfBlob, latestRep);
          } catch (ePdf) { pdfFile = null; }
        }
        // Archivage local : PDF du rapport + photos Recto/Verso sur l'appareil
        const photos = await persistGradingPhotos(latestRep);
        const gradeDetails = buildGradeDetails(latestRep, pdfFile, photos);
        const prevReports = Array.isArray(targetCard.grade_reports)
          ? targetCard.grade_reports.filter(r => r && r.analysis_id !== gradeDetails.analysis_id)
          : [];
        const payload = {
          ...targetCard,
          grade_score: useCentralGrade ? latestG.central : null,
          grade_details: gradeDetails,
          grade_reports: [...prevReports, gradeDetails].slice(-10),
          grade_analyzed_at: (latestRep.date || new Date().toISOString()),
          notes: prevNotes + latestSummary
        };
        if (cardMismatchState && !cardMismatchState.acknowledgedSame && !targetCardOverride) {
          if (payload.entry_id && cardMismatchState.expected && Number(payload.entry_id) === Number(cardMismatchState.expected.entry_id)) {
            delete payload.entry_id;
          }
          if (!payload.binder_tag && cardMismatchState.expected?.binder_tag) {
            payload.binder_tag = cardMismatchState.expected.binder_tag;
          }
        }
        setAppData(await window.pywebview.api.quick_action_card(payload, 'collection'));
        if (typeof window.renderAll === 'function') window.renderAll();
        const photoNote = (photos.front || photos.back) ? ' · photos locales' : '';
        notify(`« ${targetCard.full_name} » enregistrée (${useCentralGrade ? 'Note théorique ' + fmtHalf(latestG.central) + '/10' : 'Raw'})${pdfFile ? ' · PDF archivé' : ''}${photoNote}.`);
        if (typeof window.navigate === 'function') window.navigate('collection');
      } catch (e) {
        $('scientificAddRawBtn').disabled = false;
        if ($('scientificAddGradedBtn')) $('scientificAddGradedBtn').disabled = false;
        if ($('gradingAddScannedCardBtn')) $('gradingAddScannedCardBtn').disabled = false;
        if ($('gradingApplyToExistingMatchBtn')) $('gradingApplyToExistingMatchBtn').disabled = false;
        notify('Erreur enregistrement : ' + (e.message || e));
      }
    };

    $('scientificAddRawBtn').onclick = () => saveCardWithGrade(false);
    if ($('scientificAddGradedBtn')) {
      $('scientificAddGradedBtn').onclick = () => saveCardWithGrade(true);
    }
    if ($('gradingAddScannedCardBtn') && cardMismatchState?.detected) {
      $('gradingAddScannedCardBtn').onclick = () => {
        const cleanNew = Object.assign({}, cardMismatchState.detected);
        delete cleanNew.entry_id;
        if (!cleanNew.binder_tag && cardMismatchState.expected?.binder_tag) {
          cleanNew.binder_tag = cardMismatchState.expected.binder_tag;
        }
        saveCardWithGrade(true, cleanNew);
      };
    }
    if ($('gradingApplyToExistingMatchBtn') && cardMismatchState?.existingTarget) {
      $('gradingApplyToExistingMatchBtn').onclick = () => saveCardWithGrade(true, cardMismatchState.existingTarget);
    }
    if ($('gradingConfirmSameCardBtn') && cardMismatchState?.expected) {
      $('gradingConfirmSameCardBtn').onclick = () => {
        cardMismatchState.acknowledgedSame = true;
        setMatchedCard(cardMismatchState.expected);
        setScanMeta(Object.assign({}, lastScanMeta || {}, {card_mismatch: false, method: 'Confirmée manuellement (classeur)'}));
        displayReport();
        notify(`Carte confirmée comme « ${cardMismatchState.expected.full_name || 'fiche du classeur'} ».`);
      };
    }
    installMultiAngleFusionCard(p);
    refreshWorthyRadar();
  }

  function renderCaliperCardHtml(sideKey, title, sideObj) {
    if (!sideObj || !sideObj.dataUrl) return '';
    const g = sideObj.guides || {left: 0.055, right: 0.055, top: 0.052, bottom: 0.052};
    const ratioTxt = sideObj.lr_short && sideObj.tb_short
      ? `G/D ${sideObj.lr_short} · H/B ${sideObj.tb_short}`
      : 'Calibrage repères';
    return `
      <div style="padding:10px;border-radius:12px;background:var(--side);border:1px solid var(--line);display:flex;flex-direction:column;gap:8px;align-items:center">
        <div class="spread wrap" style="width:100%;gap:6px">
          <strong class="small">${escapeText(title)}</strong>
          <span id="caliperRatioPill_${sideKey}" class="pill ${sideObj.symmetry?.pill || 'green'} mono">${escapeText(ratioTxt)}</span>
        </div>
        <canvas id="caliperCanvas_${sideKey}" width="252" height="352" style="width:100%;max-width:252px;aspect-ratio:63/88;border-radius:10px;border:1.5px solid var(--card-border);background:#0f172a"></canvas>
        <div class="flex wrap" style="gap:6px;justify-content:center" aria-label="Ajustement repères ${sideKey}">
          <span class="small muted" style="align-self:center">G:</span>
          <button type="button" class="small" style="min-height:44px;min-width:44px;padding:4px 10px" data-nudge="${sideKey}:left:-0.005">◄</button>
          <button type="button" class="small" style="min-height:44px;min-width:44px;padding:4px 10px" data-nudge="${sideKey}:left:0.005">►</button>
          <span class="small muted" style="align-self:center;margin-left:4px">D:</span>
          <button type="button" class="small" style="min-height:44px;min-width:44px;padding:4px 10px" data-nudge="${sideKey}:right:0.005">◄</button>
          <button type="button" class="small" style="min-height:44px;min-width:44px;padding:4px 10px" data-nudge="${sideKey}:right:-0.005">►</button>
          <span class="small muted" style="align-self:center;margin-left:4px">H:</span>
          <button type="button" class="small" style="min-height:44px;min-width:44px;padding:4px 10px" data-nudge="${sideKey}:top:-0.005">▲</button>
          <button type="button" class="small" style="min-height:44px;min-width:44px;padding:4px 10px" data-nudge="${sideKey}:top:0.005">▼</button>
          <span class="small muted" style="align-self:center;margin-left:4px">B:</span>
          <button type="button" class="small" style="min-height:44px;min-width:44px;padding:4px 10px" data-nudge="${sideKey}:bottom:0.005">▲</button>
          <button type="button" class="small" style="min-height:44px;min-width:44px;padding:4px 10px" data-nudge="${sideKey}:bottom:-0.005">▼</button>
          ${sideObj.default_guides ? `<button type="button" class="small ghost" style="min-height:44px;min-width:44px;padding:4px 10px" data-nudge="${sideKey}:reset:0">Auto</button>` : ''}
        </div>
        <div class="small muted mono">Marges : G ${(g.left * 100).toFixed(1)}% · D ${(g.right * 100).toFixed(1)}% · H ${(g.top * 100).toFixed(1)}% · B ${(g.bottom * 100).toFixed(1)}%</div>
      </div>
    `;
  }

  function paintCaliperOverlay(canvasId, sideObj) {
    const cv = $(canvasId);
    if (!cv || !sideObj || !sideObj.dataUrl) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const drawOverlay = (imgEl) => {
      const W = cv.width, H = cv.height;
      ctx.clearRect(0, 0, W, H);
      if (imgEl) ctx.drawImage(imgEl, 0, 0, W, H);
      const g = sideObj.guides || {left: 0.055, right: 0.055, top: 0.052, bottom: 0.052};
      const lx = g.left * W, rx = (1 - g.right) * W, ty = g.top * H, by = (1 - g.bottom) * H;
      ctx.save();
      ctx.fillStyle = 'rgba(14, 165, 233, 0.14)';
      ctx.fillRect(0, 0, lx, H);
      ctx.fillRect(rx, 0, W - rx, H);
      ctx.fillRect(lx, 0, rx - lx, ty);
      ctx.fillRect(lx, by, rx - lx, H - by);

      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(lx, 0); ctx.lineTo(lx, H);
      ctx.moveTo(rx, 0); ctx.lineTo(rx, H);
      ctx.moveTo(0, ty); ctx.lineTo(W, ty);
      ctx.moveTo(0, by); ctx.lineTo(W, by);
      ctx.stroke();

      ctx.setLineDash([]);
      const drawTag = (txt, x, y) => {
        ctx.font = 'bold 10px monospace';
        const tw = ctx.measureText(txt).width + 10;
        const px = clamp(x - tw / 2, 4, W - tw - 4);
        const py = clamp(y - 9, 4, H - 22);
        ctx.fillStyle = 'rgba(13, 34, 64, 0.88)';
        ctx.fillRect(px, py, tw, 17);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1;
        ctx.strokeRect(px, py, tw, 17);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(txt, px + 5, py + 12);
      };
      const lrP = sideObj.lr_pct != null ? sideObj.lr_pct : 50;
      const tbP = sideObj.tb_pct != null ? sideObj.tb_pct : 50;
      drawTag(`G ${lrP}%`, lx + 18, H * 0.50);
      drawTag(`D ${100 - lrP}%`, rx - 18, H * 0.50);
      drawTag(`H ${tbP}%`, W * 0.50, ty + 14);
      drawTag(`B ${100 - tbP}%`, W * 0.50, by - 14);

      const cm = sideObj.corners_map || {};
      const pts = {TL: [16, 16], TR: [W - 16, 16], BL: [16, H - 16], BR: [W - 16, H - 16]};
      Object.entries(pts).forEach(([k, [cx, cy]]) => {
        const sc = cm[k];
        if (sc == null) return;
        const col = sc >= 9.0 ? '#10b981' : (sc >= 7.5 ? '#f59e0b' : '#ef4444');
        ctx.beginPath();
        ctx.arc(cx, cy, 9, 0, Math.PI * 2);
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.4;
        ctx.stroke();
      });
      ctx.restore();
    };
    const img = new Image();
    img.onload = () => drawOverlay(img);
    img.src = sideObj.dataUrl;
  }

  function synthesizeCardInspectionCanvas(card) {
    const c = card || {};
    const baseline = (c.grade_score != null && Number.isFinite(Number(c.grade_score)) && Number(c.grade_score) >= 1)
      ? roundHalf(Number(c.grade_score))
      : 8.5;
    const w = 420, h = 586;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#f8f5ee';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#b45309';
      ctx.lineWidth = 6;
      ctx.strokeRect(14, 14, w - 28, h - 28);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.strokeRect(28, 28, w - 56, h - 56);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(28, 28, w - 56, 54);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(String(c.tcg || c.game || 'TCG ARCHIVE').toUpperCase().slice(0, 26), 44, 60);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 24px Georgia, serif';
      ctx.fillText(String(c.full_name || c.name || 'Carte Archive').slice(0, 26), 44, 142);
      ctx.fillStyle = '#475569';
      ctx.font = '15px sans-serif';
      ctx.fillText((String(c.set_name || c.set || 'Edition') + (c.card_num ? '  #' + c.card_num : '')).slice(0, 40), 44, 172);
      ctx.strokeStyle = '#94a3b8';
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(48, 210, w - 96, 220);
      ctx.setLineDash([]);
      ctx.fillStyle = '#64748b';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText('FICHE PRÉ-ANALYSE CLASSEUR (SANS PHOTO)', 54, 304);
      ctx.font = '13px sans-serif';
      ctx.fillText('Ajoutez vos photos Recto/Verso pour mesure', 64, 332);
      ctx.fillText('optique du centrage et des 4 coins.', 86, 352);
      ctx.fillStyle = '#1d4ed8';
      ctx.font = 'bold 28px monospace';
      ctx.fillText(fmtHalf(baseline) + ' / 10', 142, 492);
    }
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    releaseCanvas(canvas);
    return {
      grading_engine: VERSION,
      is_synthetic: true,
      cut_ok: false,
      usable_for_grade: true,
      status: 'Pré-évaluation classeur',
      dataUrl,
      detected_by: 'Fiche classeur (sans photo)',
      geom_confidence: 0,
      source_width: w,
      source_height: h,
      card_source_width: w,
      card_source_height: h,
      sharpness: 60,
      glare_pct: 0,
      glare_warning: false,
      low_res_warning: false,
      centering: baseline,
      corners: baseline,
      edges: baseline,
      surface: baseline,
      subgrades: {
        centering: {score: baseline, note: 'Référence classeur (chargez une photo pour mesurer G/D et H/B)'},
        corners: {score: baseline, note: 'Référence classeur (ajustez via le curseur 1–10)'},
        edges: {score: baseline, note: 'Référence classeur (ajustez via le curseur 1–10)'},
        surface: {score: baseline, note: 'Référence classeur (ajustez via le curseur 1–10)'}
      },
      lr: '50% / 50% (Fiche)',
      tb: '50% / 50% (Fiche)',
      lr_short: 'À mesurer',
      tb_short: 'À mesurer',
      lr_pct: 50,
      tb_pct: 50,
      symmetry: classifySymmetry(50, 50),
      default_guides: {left: 0.06, right: 0.06, top: 0.05, bottom: 0.05},
      guides: {left: 0.06, right: 0.06, top: 0.05, bottom: 0.05},
      corner_crops: {},
      corners_map: {TL: baseline, TR: baseline, BL: baseline, BR: baseline},
      edges_map: {T: baseline, B: baseline, L: baseline, R: baseline},
      whitening_indicators: null,
      reasons: ['Pré-évaluation générée depuis le classeur : utilisez les curseurs 1–10 ou importez une photo Recto/Verso.']
    };
  }

  // Ouvre le labo d'analyse d'état pré-rempli pour une carte (depuis tcg_scan.js ou une fiche)
  async function openForCard(card, opts) {
    opts = opts || {};
    manualSubgrades = null;
    cardMismatchState = null;
    cornerMacros = {};
    activeReportTab = 'summary';
    expectedBinderCard = opts.expectedBinderCard || (card && card.entry_id ? card : null);
    if (opts.backImage) {
      try {
        custom.back = null;
        staged.back = null;
        raw.back = opts.backImage;
        const game = card?.tcg || card?.game || 'Pokemon';
        const bRes = setBackRec(await analyze(opts.backImage, true, game));
        const bEl = $('backImg');
        if (bEl) { bEl.src = bRes.dataUrl; bEl.hidden = false; }
        if ($('backPlaceholder')) $('backPlaceholder').hidden = true;
        if ($('backBox')) $('backBox').classList.add('loaded');
      } catch (e) {}
    } else if (!opts.keepBack) {
      setBackRec(null);
      custom.back = null;
      if ($('backImg')) $('backImg').hidden = true;
      if ($('backPlaceholder')) $('backPlaceholder').hidden = false;
      if ($('backBox')) $('backBox').classList.remove('loaded');
    }
    if (opts.fromBinder && !opts.frontImage) {
      raw.front = null;
      staged.front = null;
    }
    if (card) {
      setMatchedCard(card);
      setAutoCands([card]);
    }
    if (typeof window.navigate === 'function') {
      window.navigate('grading');
    }
    if (card && card.entry_id && $('gradeCardSelect')) {
      try { $('gradeCardSelect').value = String(card.entry_id); } catch (e) {}
    } else if (!card && $('gradeCardSelect')) {
      try { $('gradeCardSelect').value = ''; } catch (e) {}
    }
    if (opts.scanMeta) setScanMeta(opts.scanMeta);
    const frontSrc = opts.frontImage || (card && (card._capturedDataUrl || card.capturedFrontDataUrl)) || null;
    if (frontSrc) {
      try {
        custom.front = null;
        staged.front = null;
        raw.front = frontSrc;
        activeLoupeSide = 'front';
        const game = card?.tcg || card?.game || 'Pokemon';
        const fRes = setFrontRec(await analyze(frontSrc, false, game));
        const el = $('frontImg');
        if (el) { el.src = fRes.dataUrl; el.hidden = false; }
        if ($('frontPlaceholder')) $('frontPlaceholder').hidden = true;
        if ($('frontBox')) $('frontBox').classList.add('loaded');
      } catch (e) {}
    } else if (!frontSrc && (opts.forceSynthesize || !getFrontRec() || !getFrontRec().cut_ok || card)) {
      custom.front = null;
      staged.front = null;
      activeLoupeSide = 'front';
      const fSynth = setFrontRec(synthesizeCardInspectionCanvas(card));
      const el = $('frontImg');
      if (el && fSynth.dataUrl) { el.src = fSynth.dataUrl; el.hidden = false; }
      if ($('frontPlaceholder')) $('frontPlaceholder').hidden = true;
      if ($('frontBox')) $('frontBox').classList.add('loaded');
    }
    if (getFrontRec()) {
      displayReport();
    }
    syncLaunchBarUi();
    if (window.TCGPro && typeof window.TCGPro.syncUi === 'function') window.TCGPro.syncUi();
    return lastComputedReport;
  }

  // Garde-fou essais gratuits : une analyse optique de qualité insuffisante (flou/reflets
  // cumulés, non calibrée) ou une fiche synthétique sans photo ne doit JAMAIS consommer
  // un essai gratuit — l'utilisateur ne paie que pour une mesure réellement exploitable.
  function consumeTrialIfQualityOk(report) {
    const qualityOk = Boolean(
      report
      && !(report.sides && report.sides.front && report.sides.front.is_synthetic)
      && !(report.grade && report.grade.quality && report.grade.quality.level === 'insuffisante')
    );
    if (qualityOk) {
      if (window.TCGPro) window.TCGPro.consumeScanTrial('optical_grading');
      return true;
    }
    notify('Qualité optique insuffisante — essai gratuit non décompté.');
    return false;
  }

  async function runStagedScan() {
    const frontInput = staged.front || raw.front;
    if (!frontInput && !getFrontRec()) {
      notify('Chargez d’abord une photo Recto avant de lancer le scan optique.');
      return null;
    }
    if (window.TCGPro && !window.TCGPro.requireFeature('optical_grading')) {
      return null;
    }
    const launchBtn = $('gradingLaunchScanBtn');
    if (launchBtn) {
      launchBtn.disabled = true;
      launchBtn.textContent = 'Analyse optique en cours…';
    }
    try {
      manualSubgrades = null;
      cardMismatchState = null;
      cornerMacros = {};
      activeReportTab = 'summary';
      const preSelId = $('gradeCardSelect')?.value ? Number($('gradeCardSelect').value) : null;
      const preExpected = (preSelId && typeof window.data !== 'undefined' && Array.isArray(window.data?.items))
        ? (window.data.items.find(x => Number(x.entry_id) === Number(preSelId)) || expectedBinderCard)
        : expectedBinderCard;
      const initialGame = (preExpected && (preExpected.tcg || preExpected.game))
        || (getMatchedCard() && (getMatchedCard().tcg || getMatchedCard().game))
        || (lastScanMeta && lastScanMeta.detected_universe)
        || 'Pokemon';

      if (frontInput) {
        activeLoupeSide = 'front';
        const fRes = setFrontRec(await analyze(frontInput, false, initialGame));
        const fEl = $('frontImg');
        if (fEl) { fEl.src = fRes.dataUrl; fEl.hidden = false; }
        if ($('frontPlaceholder')) $('frontPlaceholder').hidden = true;
        if ($('frontBox')) $('frontBox').classList.add('loaded');
      }
      const backInput = staged.back || raw.back;
      if (backInput && (staged.back || !getBackRec())) {
        const bRes = setBackRec(await analyze(backInput, true, initialGame));
        const bEl = $('backImg');
        if (bEl) { bEl.src = bRes.dataUrl; bEl.hidden = false; }
        if ($('backPlaceholder')) $('backPlaceholder').hidden = true;
        if ($('backBox')) $('backBox').classList.add('loaded');
      }
      try {
        const selected = $('gradeCardSelect')?.value ? Number($('gradeCardSelect').value) : null;
        const expectedRef = (selected && typeof window.data !== 'undefined' && Array.isArray(window.data?.items))
          ? (window.data.items.find(x => Number(x.entry_id) === Number(selected)) || expectedBinderCard)
          : expectedBinderCard;
        const targetEid = expectedRef ? expectedRef.entry_id : selected;
        const fname = (staged.front && staged.front.name) ? staged.front.name : '';
        const fCur = getFrontRec();
        const res = fCur ? await window.pywebview.api.auto_identify_card(fCur.dataUrl, fname, targetEid) : null;
        if (res) {
          if (Array.isArray(res.candidates)) setAutoCands(res.candidates);
          if (res.scan_details) setScanMeta(res.scan_details);
          const detRaw = res.detected_card || res.best;
          const isMis = Boolean(res.card_mismatch || (expectedRef && detRaw && !areCardsSameIdentity(expectedRef, detRaw)));
          if (isMis && expectedRef && detRaw) {
            const detClean = Object.assign({}, detRaw);
            delete detClean.entry_id;
            const colItems = (typeof window.data !== 'undefined' && Array.isArray(window.data?.items)) ? window.data.items : [];
            const existingTarget = colItems.find(x => x.record_kind !== 'watch' && Number(x.entry_id) !== Number(expectedRef.entry_id) && areCardsSameIdentity(x, detClean)) || null;
            setMatchedCard(detClean);
            cardMismatchState = {
              expected: expectedRef,
              detected: detClean,
              existingTarget,
              reason: res.mismatch_reason || `La photo montre « ${detClean.full_name || '?'} » et non « ${expectedRef.full_name || '?'} ».`,
              acknowledgedSame: false
            };
          } else {
            cardMismatchState = null;
            if (res.best) setMatchedCard(res.best);
          }
        }
      } catch (e) {}

      // Si l'identification révèle un autre univers (ex: Magic, Yu-Gi-Oh! 59x86, One Piece), recalibrer la géométrie sur son profil
      const detectedGame = (getMatchedCard() && (getMatchedCard().tcg || getMatchedCard().game))
        || (lastScanMeta && lastScanMeta.detected_universe)
        || null;
      if (detectedGame && getUniverseConfig(detectedGame).name !== getUniverseConfig(initialGame).name) {
        if (frontInput) {
          const fRe = setFrontRec(await analyze(frontInput, false, detectedGame));
          if ($('frontImg') && fRe) $('frontImg').src = fRe.dataUrl;
        }
        if (backInput && getBackRec()) {
          const bRe = setBackRec(await analyze(backInput, true, detectedGame));
          if ($('backImg') && bRe) $('backImg').src = bRe.dataUrl;
        }
      }

      displayReport();
      consumeTrialIfQualityOk(lastComputedReport);
      if (cardMismatchState && !cardMismatchState.acknowledgedSame) {
        notify(`⚠️ Carte différente détectée (${cardMismatchState.detected?.full_name || 'scannée'}) — analyse effectuée sur la photo, fiche attendue intacte.`);
      }
      const resBox = $('gradingSlabResult');
      if (resBox && typeof resBox.scrollIntoView === 'function') {
        resBox.scrollIntoView({behavior: 'smooth', block: 'start'});
      }
      return lastComputedReport;
    } catch (e) {
      notify('Erreur lors du scan optique : ' + (e.message || e));
      return null;
    } finally {
      staged.front = null;
      staged.back = null;
      syncLaunchBarUi();
    }
  }

  const previousRender = window.renderSlabVerdict;
  window.renderSlabVerdict = function (...args) {
    const fCur = getFrontRec();
    if (fCur?.grading_engine === VERSION) return displayReport(...args);
    if (typeof previousRender === 'function') return previousRender(...args);
  };
  window.analyzeDataUrlCanvas = analyze;

  // Prépare le Recto sans lancer le calcul avant le clic sur « Lancer le scan optique »
  window.handleFrontScan = async function (file) {
    if (!file) return;
    try {
      custom.front = null;
      manualSubgrades = null;
      cornerMacros = {};
      staged.front = file;
      const bounded = await loadBoundedSource(file);
      raw.front = bounded.dataUrl;
      releaseCanvas(bounded.canvas);
      const el = $('frontImg');
      if (el) { el.src = raw.front; el.hidden = false; }
      if ($('frontPlaceholder')) $('frontPlaceholder').hidden = true;
      if ($('frontBox')) $('frontBox').classList.add('loaded');
      if ($('frontRatioBadge')) $('frontRatioBadge').textContent = 'Prêt · À scanner';
      syncLaunchBarUi();
      notify('Photo Recto prête. Ajoutez le Verso (optionnel) puis cliquez sur « Lancer le scan optique ».');
    } catch (e) {
      notify('Erreur photo Recto : ' + (e.message || e));
    }
  };

  window.handleBackScan = async function (file) {
    if (!file) return;
    try {
      custom.back = null;
      manualSubgrades = null;
      staged.back = file;
      const bounded = await loadBoundedSource(file);
      raw.back = bounded.dataUrl;
      releaseCanvas(bounded.canvas);
      const el = $('backImg');
      if (el) { el.src = raw.back; el.hidden = false; }
      if ($('backPlaceholder')) $('backPlaceholder').hidden = true;
      if ($('backBox')) $('backBox').classList.add('loaded');
      if ($('backRatioBadge')) $('backRatioBadge').textContent = 'Verso prêt';
      syncLaunchBarUi();
      notify('Photo Verso chargée. Cliquez sur « Lancer le scan optique » pour analyser Recto + Verso.');
    } catch (e) {
      notify('Erreur photo Verso : ' + (e.message || e));
    }
  };

  // Redressement homographique léger pour le scanner (avant OCR & matching visuel).
  // N'applique le warp QUE si un contour de carte fiable (>= 0.76) est détecté avec marge de table autour,
  // afin de ne jamais rogner une carte déjà plein cadre.
  async function deskewForScan(dataUrl, game) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return { deskewed: false, dataUrl, confidence: 0 };
    }
    let bounded = null;
    try {
      const cfg = getUniverseConfig(game || 'Pokemon');
      const cardRatio = cfg.cardRatio || RATIO;
      bounded = await loadBoundedSource(dataUrl);
      const sw = bounded.width, sh = bounded.height;
      if (sw < 260 || sh < 340) return { deskewed: false, dataUrl, confidence: 0 };
      const imgRatio = sw / Math.max(1, sh);
      if (Math.abs(imgRatio - cardRatio) / cardRatio < 0.045) {
        // L'image EST deja la carte cadree (scan, export, visuel de reference) : aucun redressement
        // ne peut l'ameliorer, et la moindre erreur de quad rogne le pied de carte (footer collector).
        return { deskewed: false, dataUrl, confidence: 0 };
      }
      const auto = inferQuad(bounded.canvas, cardRatio);
      if (!auto || !Array.isArray(auto.quad) || auto.quad.length !== 4) {
        return { deskewed: false, dataUrl, confidence: 0 };
      }
      // Rejette si méthode fallback plein cadre ou confiance insuffisante
      if (auto.method === 'full_frame_crop' || Number(auto.confidence || 0) < 0.76) {
        return { deskewed: false, dataUrl, confidence: Number(auto.confidence || 0) };
      }
      const xs = auto.quad.map(p => p[0]);
      const ys = auto.quad.map(p => p[1]);
      const qw = Math.max(...xs) - Math.min(...xs);
      const qh = Math.max(...ys) - Math.min(...ys);
      const areaFrac = (qw * qh) / Math.max(1, sw * sh);
      // Si la carte remplit déjà >= 88 % du cadre, ne pas re-compresser/rogner inutilement
      if (areaFrac >= 0.88 || areaFrac < 0.24) {
        return { deskewed: false, dataUrl, confidence: Number(auto.confidence || 0) };
      }
      // Ajoute 2.5 % de marge de sécurité autour du quad détecté pour ne jamais couper le pied de carte OCR
      const cx = (Math.min(...xs) + Math.max(...xs)) * 0.5;
      const cy = (Math.min(...ys) + Math.max(...ys)) * 0.5;
      const paddedQuad = auto.quad.map(([x, y]) => [
        clamp(cx + (x - cx) * 1.065, 0, sw - 1),
        clamp(cy + (y - cy) * 1.065, 0, sh - 1)
      ]);
      const warped = warp(bounded.canvas, paddedQuad, cardRatio, 1280);
      const outUrl = warped.canvas.toDataURL('image/jpeg', 0.93);
      const outW = warped.width, outH = warped.height;
      releaseCanvas(warped.canvas);
      return {
        deskewed: true,
        dataUrl: outUrl,
        width: outW,
        height: outH,
        confidence: Math.round(Number(auto.confidence || 0) * 100) / 100,
        method: auto.method || 'homography'
      };
    } catch (e) {
      return { deskewed: false, dataUrl, confidence: 0 };
    } finally {
      if (bounded && bounded.canvas) releaseCanvas(bounded.canvas);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════════
  // FUSION MULTI-ANGLES ANTI-REFLET (PALIER 5)
  // Prend 2 à 4 clichés de la même face sous de légers angles (~5-10°), redresse
  // chacun par homographie 4 coins dans le même repère canonique, puis supprime les
  // reflets spéculaires holo en sélectionnant les pixels non-saturés / médians.
  // ═══════════════════════════════════════════════════════════════════════════════
  async function fuseMultiAngleFrames(inputs, game) {
    const list = Array.isArray(inputs) ? inputs.filter(Boolean).slice(0, 4) : [];
    if (list.length < 2) {
      throw new Error('Fournissez au moins 2 photos sous de légers angles différents pour la fusion anti-reflet.');
    }
    const cfg = getUniverseConfig(game || 'Pokemon');
    const cardRatio = cfg.cardRatio || RATIO;
    const targetW = 630;
    const targetH = Math.round(targetW / cardRatio);

    const alignedPixels = [];
    const perFrameGlare = [];
    for (const srcItem of list) {
      const bounded = await loadBoundedSource(srcItem);
      try {
        const auto = inferQuad(bounded.canvas, cardRatio);
        const quad = (auto && auto.quad) ? auto.quad : fullFrameFallbackQuad(bounded.canvas, cardRatio).quad;
        let warped;
        try { warped = warp(bounded.canvas, quad, cardRatio); }
        catch (e) { warped = warp(bounded.canvas, fullFrameFallbackQuad(bounded.canvas, cardRatio).quad, cardRatio); }
        const qm = qualityMetrics(warped);
        perFrameGlare.push(qm.glare_pct);
        const normCv = document.createElement('canvas');
        normCv.width = targetW; normCv.height = targetH;
        const nctx = normCv.getContext('2d', {willReadFrequently: true});
        nctx.drawImage(warped.canvas, 0, 0, targetW, targetH);
        alignedPixels.push(nctx.getImageData(0, 0, targetW, targetH).data);
        releaseCanvas(warped.canvas);
        releaseCanvas(normCv);
      } finally {
        releaseCanvas(bounded.canvas);
      }
    }

    const outCv = document.createElement('canvas');
    outCv.width = targetW; outCv.height = targetH;
    const octx = outCv.getContext('2d');
    const outImg = octx.createImageData(targetW, targetH);
    const outD = outImg.data;
    const F = alignedPixels.length;
    let glarePixelsFixed = 0;
    const totalPx = targetW * targetH;

    for (let i = 0; i < totalPx; i++) {
      const k = i * 4;
      let hasGlareAny = false;
      const nonGlareIdx = [];
      let minLumIdx = 0, minLum = 999;

      for (let f = 0; f < F; f++) {
        const d = alignedPixels[f];
        const r = d[k], g = d[k + 1], b = d[k + 2];
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        if (lum < minLum) { minLum = lum; minLumIdx = f; }
        const isGlare = (lum > 236 && sat < 36) || (r > 246 && g > 246 && b > 246);
        if (isGlare) hasGlareAny = true;
        else nonGlareIdx.push({ f, lum });
      }

      if (hasGlareAny && nonGlareIdx.length > 0) {
        // Un reflet spéculaire était présent sur au moins 1 angle -> prendre le médian parmi les angles SANS reflet
        glarePixelsFixed++;
        nonGlareIdx.sort((a, b) => a.lum - b.lum);
        const pick = alignedPixels[nonGlareIdx[nonGlareIdx.length >> 1].f];
        outD[k] = pick[k]; outD[k + 1] = pick[k + 1]; outD[k + 2] = pick[k + 2]; outD[k + 3] = 255;
      } else if (hasGlareAny) {
        // Tous les angles ont un fort éclat -> prendre le moins brûlé
        const pick = alignedPixels[minLumIdx];
        outD[k] = pick[k]; outD[k + 1] = pick[k + 1]; outD[k + 2] = pick[k + 2]; outD[k + 3] = 255;
      } else if (F === 2) {
        const d0 = alignedPixels[0], d1 = alignedPixels[1];
        outD[k] = (d0[k] + d1[k]) >> 1;
        outD[k + 1] = (d0[k + 1] + d1[k + 1]) >> 1;
        outD[k + 2] = (d0[k + 2] + d1[k + 2]) >> 1;
        outD[k + 3] = 255;
      } else {
        // Médian pixel par pixel sur 3-4 angles (réduit aussi le bruit capteur)
        nonGlareIdx.sort((a, b) => a.lum - b.lum);
        const pick = alignedPixels[nonGlareIdx[nonGlareIdx.length >> 1].f];
        outD[k] = pick[k]; outD[k + 1] = pick[k + 1]; outD[k + 2] = pick[k + 2]; outD[k + 3] = 255;
      }
    }

    octx.putImageData(outImg, 0, 0);
    const fusedQm = qualityMetrics({ pixels: outD, width: targetW, height: targetH });
    const fusedDataUrl = outCv.toDataURL('image/jpeg', 0.94);
    releaseCanvas(outCv);

    const avgRawGlare = perFrameGlare.reduce((a, b) => a + b, 0) / Math.max(1, perFrameGlare.length);
    return {
      fusedDataUrl,
      width: targetW,
      height: targetH,
      framesUsed: F,
      perFrameGlare,
      avgInputGlarePct: Math.round(avgRawGlare * 10) / 10,
      fusedGlarePct: fusedQm.glare_pct,
      glareReducedPct: Math.max(0, Math.round((avgRawGlare - fusedQm.glare_pct) * 10) / 10),
      glarePixelsSuppressedPct: Math.round((glarePixelsFixed * 1000) / Math.max(1, totalPx)) / 10
    };
  }

  // Exporte les métriques brutes mesurées (pour étalonnage sur un banc de vérité terrain)
  function exportCalibrationMetrics() {
    const f = getFrontRec(), b = getBackRec(), rep = lastComputedReport;
    if (!f || !rep) return null;
    return {
      engine: VERSION,
      analysis_id: rep.analysisId,
      game: rep.card?.game || f.game || 'Pokemon',
      card_name: rep.card?.name || '',
      front: {
        lr_pct: f.lr_pct, tb_pct: f.tb_pct, worst_centering: f.symmetry?.worst ?? null,
        sharpness: f.sharpness, glare_pct: f.glare_pct,
        corner_scores: f.corners_map, whitening_pct: f.whitening_indicators,
        edge_scores: f.edges_map, edge_wear_pct: f.edge_wear,
        surface_anomaly_pct: f.surface_anomaly_pct,
        detected_by: f.detected_by
      },
      back: b ? {
        lr_pct: b.lr_pct, tb_pct: b.tb_pct, worst_centering: b.symmetry?.worst ?? null,
        sharpness: b.sharpness, glare_pct: b.glare_pct,
        corner_scores: b.corners_map, whitening_pct: b.whitening_indicators,
        edge_scores: b.edges_map, edge_wear_pct: b.edge_wear,
        surface_anomaly_pct: b.surface_anomaly_pct
      } : null,
      subgrades: {
        centering: rep.subgrades?.centering?.score ?? null,
        corners: rep.subgrades?.corners?.score ?? null,
        edges: rep.subgrades?.edges?.score ?? null,
        surface: rep.subgrades?.surface?.score ?? null
      },
      central_grade: rep.grade?.central ?? null,
      range: [rep.grade?.low ?? null, rep.grade?.high ?? null]
    };
  }

  // UI bouton « Fusion 3 angles anti-reflet » dans le panneau Optique de gradation
  function installMultiAngleFusionCard(containerEl) {
    if (!containerEl || containerEl.querySelector('#gradingMultiAngleFusionCard')) return;
    const host = containerEl.querySelector('[data-grading-panel="optics"]');
    if (!host) return;
    const card = document.createElement('div');
    card.id = 'gradingMultiAngleFusionCard';
    card.className = 'sub-card';
    card.style.marginTop = '12px';
    card.innerHTML = `
      <div class="spread wrap" style="gap:8px;align-items:center">
        <div style="min-width:200px;flex:1">
          <span class="eyebrow">✨ FUSION MULTI-ANGLES ANTI-REFLET (HOLO / FULL-ART)</span>
          <p class="small muted" style="margin-top:2px">Sélectionnez 2 à 4 photos du <strong>Recto</strong> prises sous un léger angle (5–10°) : les reflets spéculaires qui bougent sont effacés, tandis que les vraies rayures restent visibles.</p>
        </div>
        <input type="file" id="gradingFusionInput" accept="image/*" multiple hidden>
        <button type="button" id="gradingFusionBtn" class="primary" style="min-height:44px;padding:8px 14px;font-size:12.5px;font-weight:800">
          ✨ Fusionner 2–4 photos Recto
        </button>
      </div>
      <div id="gradingFusionStatus" class="small muted" style="margin-top:6px" hidden></div>
    `;
    host.insertBefore(card, host.firstChild);
    const btn = card.querySelector('#gradingFusionBtn');
    const inp = card.querySelector('#gradingFusionInput');
    const st = card.querySelector('#gradingFusionStatus');
    if (btn && inp) {
      btn.onclick = () => inp.click();
      inp.onchange = async () => {
        const files = Array.from(inp.files || []);
        inp.value = '';
        if (files.length < 2) {
          notify('Sélectionnez au moins 2 photos du Recto sous des angles légèrement différents.');
          return;
        }
        btn.disabled = true;
        if (st) { st.hidden = false; st.textContent = `Alignement homographique & suppression des reflets sur ${files.length} clichés…`; }
        try {
          const activeGame = (getMatchedCard() && (getMatchedCard().tcg || getMatchedCard().game)) || (getFrontRec() && getFrontRec().game) || 'Pokemon';
          const fused = await fuseMultiAngleFrames(files, activeGame);
          custom.front = null;
          raw.front = fused.fusedDataUrl;
          const res = await analyze(fused.fusedDataUrl, false, activeGame);
          res.detected_by = `Fusion anti-reflet (${fused.framesUsed} angles · -${fused.glareReducedPct} % reflets)`;
          setFrontRec(res);
          if ($('frontImg')) { $('frontImg').src = res.dataUrl; $('frontImg').hidden = false; }
          displayReport();
          notify(`✨ Fusion ${fused.framesUsed} angles réussie : reflets ${fused.avgInputGlarePct} % → ${fused.fusedGlarePct} % !`);
        } catch (err) {
          if (st) { st.hidden = false; st.textContent = 'Erreur fusion : ' + (err.message || err); }
          notify('Erreur fusion multi-angles : ' + (err.message || err));
        } finally {
          btn.disabled = false;
        }
      };
    }
  }

  const apiObj = {
    version: VERSION,
    MANDATORY_BANNER,
    describeGrade1To10,
    synthesizeCardInspectionCanvas,
    openCertificatePreview,
    refreshWorthyRadar,
    setScanMeta,
    setExpectedCard: c => { expectedBinderCard = c || null; cardMismatchState = null; },
    runScan: runStagedScan,
    consumeTrialIfQualityOk,
    resetWorkspace: resetGradingWorkspace,
    analyze,
    analyzeSide: analyze,
    calibrate,
    computeFullReport,
    downloadCurrentPdf,
    persistReportPdf,
    sharePersistedPdf,
    persistGradingPhotos,
    // Résout un nom de fichier local (Documents/TCGQuant/gradations/) en URL
    // affichable dans <img> — via Capacitor.convertFileSrc quand dispo.
    resolvePhotoSrc: async fileName => {
      try {
        const cap = window.Capacitor;
        const fs = cap && cap.Plugins && cap.Plugins.Filesystem;
        if (!fs || typeof fs.getUri !== 'function' || !fileName) return null;
        const got = await fs.getUri({path: 'TCGQuant/gradations/' + String(fileName), directory: mobileFsDir()});
        const uri = got && got.uri;
        if (!uri) return null;
        return (cap.convertFileSrc ? cap.convertFileSrc(uri) : uri);
      } catch (e) { return null; }
    },
    buildGradeDetails,
    openForCard,
    analyzeCornerMacro,
    analyzeAndStoreCornerMacro,
    getCornerMacros: () => cornerMacros,
    getUniverseConfig,
    deskewForScan,
    fuseMultiAngleFrames,
    analyzeBackColorimetryLab,
    computeProbabilisticGradingEV,
    exportCalibrationMetrics,
    getCurrentReport: () => lastComputedReport,
    reset: side => { custom.front = side === 'back' ? custom.front : null; custom.back = side === 'front' ? custom.back : null; manualSubgrades = null; },
    getRaw: side => raw[side],
    // === BANC D'EXPERTISE (tcg_grading_bench.js) : contrôle externe du moteur ===
    getSideRecord: side => (side === 'back' ? getBackRec() : getFrontRec()),
    getMatchedCard: () => getMatchedCard(),
    setMatchedCard: c => { setMatchedCard(c); },
    applyCaliper: (side, guides) => {
      const rec = side === 'back' ? getBackRec() : getFrontRec();
      if (!rec || !guides) return null;
      const src = rec.guides || rec.default_guides || {left: 0.055, right: 0.055, top: 0.052, bottom: 0.052};
      rec.guides = {
        left: clamp(Number(guides.left ?? src.left), 0.012, 0.25),
        right: clamp(Number(guides.right ?? src.right), 0.012, 0.25),
        top: clamp(Number(guides.top ?? src.top), 0.012, 0.25),
        bottom: clamp(Number(guides.bottom ?? src.bottom), 0.012, 0.25)
      };
      rec._guidesModified = true;
      rec.centering_mode = 'adjusted_caliper';
      syncSideFromGuides(rec);
      return computeFullReport(getFrontRec(), getBackRec(), getMatchedCard());
    },
    resetCaliper: side => {
      const rec = side === 'back' ? getBackRec() : getFrontRec();
      if (!rec || !rec.default_guides) return null;
      rec.guides = {...rec.default_guides};
      rec._guidesModified = false;
      rec.centering_mode = 'printed_frame';
      syncSideFromGuides(rec);
      return computeFullReport(getFrontRec(), getBackRec(), getMatchedCard());
    },
    setManualSubgrade: (key, val) => {
      const cur = getFrontRec();
      const base = cur && cur.subgrades ? cur.subgrades : null;
      if (!manualSubgrades) {
        const rep = lastComputedReport;
        const sg = rep && rep.subgrades;
        manualSubgrades = {
          centering: sg?.centering?.score ?? base?.subgrades?.centering?.score ?? 8,
          corners: sg?.corners?.score ?? base?.subgrades?.corners?.score ?? 8,
          edges: sg?.edges?.score ?? base?.subgrades?.edges?.score ?? 8,
          surface: sg?.surface?.score ?? base?.subgrades?.surface?.score ?? 8
        };
      }
      if (val == null) delete manualSubgrades[key];
      else manualSubgrades[key] = roundHalf(clamp(Number(val), 1, 10));
      if (!Object.keys(manualSubgrades).length) manualSubgrades = null;
      return getFrontRec() ? computeFullReport(getFrontRec(), getBackRec(), getMatchedCard()) : null;
    },
    getManualSubgrades: () => (manualSubgrades ? {...manualSubgrades} : null),
    clearManualSubgrades: () => {
      manualSubgrades = null;
      return getFrontRec() ? computeFullReport(getFrontRec(), getBackRec(), getMatchedCard()) : null;
    },
    recomputeReport: () => (getFrontRec() ? computeFullReport(getFrontRec(), getBackRec(), getMatchedCard()) : null),
    refreshClassicReport: () => { if (getFrontRec()) displayReport(); },
    renderEncapsulatedSlabHtml,
    renderRadarSvg,
    renderGradeScale1To10Html,
    renderDualStandardsComparisonHtml,
    renderProbabilisticEvHtml,
    slabMetalTier
  };
  window.tcgGrading = apiObj;
  window.TCGGrading = apiObj;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installControls, {once: true});
  else installControls();
})();
