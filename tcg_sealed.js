/*
 TCG Quant V12 — tcg_sealed.js : Résolution et illustrations vectorielles des produits scellés.
 Style « Le Classeur d'Archiviste » : papier crème, encre, filet or/cuivre, formes 3D isométriques par type
 (ETB, Display, Booster, Coffret, Tin/Pokébox, Deck, Autre). Aucun logo ni artwork officiel embarqué.

 API publique : window.TCGSealed
   - TCGSealed.kindOf(cardOrName) -> 'booster'|'etb'|'display'|'box'|'tin'|'deck'|'other'
   - TCGSealed.isSealed(card) -> boolean
   - TCGSealed.svg(card) -> string (data:image/svg+xml;utf8,...)
   - TCGSealed.imageFor(card) -> Promise<{ url: string, kind: string, isFallback: boolean }>
   - TCGSealed.installFallback(root?) -> void (observe les <img> scellés vides ou en erreur)
*/
(function (root) {
  'use strict';

  const VERSION = 'sealed-1.0';
  const imgCache = new Map();

  function norm(v) {
    return String(v ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function escXml(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));
  }

  function trunc(str, maxLen) {
    const s = String(str || '').replace(/\s+/g, ' ').trim();
    if (s.length <= maxLen) return s;
    return s.slice(0, Math.max(1, maxLen - 1)).trimEnd() + '…';
  }

  function splitTwoLines(str, maxPerLine) {
    const clean = String(str || '').replace(/\s+/g, ' ').trim();
    if (!clean) return ['Produit scellé', ''];
    if (clean.length <= maxPerLine) return [clean, ''];
    const slice = clean.slice(0, maxPerLine + 1);
    const sp = slice.lastIndexOf(' ');
    const cut = sp > Math.floor(maxPerLine * 0.45) ? sp : maxPerLine;
    const l1 = clean.slice(0, cut).trim();
    const l2 = trunc(clean.slice(cut).trim(), maxPerLine);
    return [l1, l2];
  }

  function callApi(method, ...args) {
    if (typeof window.api === 'function') return window.api(method, ...args);
    if (window.pywebview && window.pywebview.api && typeof window.pywebview.api[method] === 'function') {
      return window.pywebview.api[method](...args);
    }
    return Promise.reject(new Error('API indisponible'));
  }

  const KIND_LABELS = {
    etb: 'COFFRET ÉLITE (ETB)',
    display: 'DISPLAY BOOSTERS',
    booster: 'BOOSTER / BLISTER',
    tin: 'BOÎTE MÉTAL / TIN',
    deck: 'DECK PRÊT-À-JOUER',
    box: 'COFFRET COLLECTION',
    other: 'ARTICLE SCELLÉ'
  };

  function kindOf(cardOrName) {
    const c = (cardOrName && typeof cardOrName === 'object') ? cardOrName : { full_name: String(cardOrName || '') };
    const isVerifiedSingleCard = Boolean(
      c.product_kind === 'card'
      && c.provider && c.provider !== 'manual'
      && /^\d{1,4}(\s*\/\s*\d{1,4})?$/.test(String(c.card_num || '').trim())
      && !/^(displa|etb|coffret|boite|booster|blister|tripack|duopack|upc|bundle|poke\s*box|mini\s*tin|mega\s*tin|starter|deck)/i.test(norm(c.full_name || ''))
    );
    if (isVerifiedSingleCard) return 'other';
    const txt = norm(`${c.full_name || ''} ${c.name || ''} ${c.card_num || ''} ${c.condition || ''} ${c.rarity || ''}`);
    if (/(?<![a-z0-9])(?:etbs?|elite trainer(?: box(?:es)?)?|coffrets? dresseur|dresseur d[' ]elite)(?![a-z0-9])/.test(txt)) return 'etb';
    if (/(?<![a-z0-9])(?:displa(?:ys?|yu|yi)|demi[\s-]*displa(?:ys?|yu|yi)|half[\s-]*displa(?:ys?|yu|yi)|booster\s*box(?:es)?|collector\s*box(?:es)?|boites? de boosters?|boites? de (?:36|24|18)|(?:36|24|18) boosters?|booster\s*(?:display\s*)?cases?)(?![a-z0-9])/.test(txt)) return 'display';
    if (/(?<![a-z0-9])(?:mini\s*tins?|mega\s*tins?|poke\s*box(?:es)?|boites? metalliques?|boites? metal|valisettes?)(?![a-z0-9])/.test(txt)) return 'tin';
    if (/(?<![a-z0-9])(?:starter\s*decks?|combat deluxe|battle\s*decks?|structure\s*decks?|decks? de demarrage|decks? preconstruits?|preconstruits?)(?![a-z0-9])/.test(txt)) return 'deck';
    if (/(?<![a-z0-9])(?:blisters?|tripacks?|duopacks?|quadpacks?|sleeved\s*boosters?|booster\s*packs?|boosters?\s+scelles?)(?![a-z0-9])/.test(txt)) return 'booster';
    if (/(?<![a-z0-9])(?:coffrets?|upcs?|ultra\s*premium|bundles?|troves?|gift\s*sets?|build\s*(?:&|and)\s*battle)(?![a-z0-9])/.test(txt)) return 'box';
    if (/(?<![a-z0-9])boosters?(?![a-z0-9])/.test(txt)) return 'booster';
    return 'other';
  }

  function isSealed(card) {
    if (!card || typeof card !== 'object') return false;
    if (card.product_kind === 'sealed') return true;
    const cond = norm(card.condition || '');
    const num = norm(card.card_num || '');
    const rar = norm(card.rarity || '');
    if (cond.includes('scelle') || num.startsWith('scelle') || rar.includes('scelle')) return true;
    return kindOf(card) !== 'other';
  }

  function universeTheme(tcgRaw) {
    const t = norm(tcgRaw || '');
    if (t.includes('pokemon')) return { primary: '#21456E', secondary: '#183251', accent: '#C88D2E', paper: '#FBF7EE', tag: 'POKÉMON' };
    if (t.includes('one piece')) return { primary: '#8F2D24', secondary: '#651C16', accent: '#D09438', paper: '#FBF7EE', tag: 'ONE PIECE' };
    if (t.includes('lorcana')) return { primary: '#2D2B63', secondary: '#1D1B46', accent: '#C7963E', paper: '#FBF7EE', tag: 'LORCANA' };
    if (t.includes('magic') || t === 'mtg') return { primary: '#2C313E', secondary: '#1C2029', accent: '#B87234', paper: '#FBF7EE', tag: 'MAGIC' };
    if (t.includes('yu-gi-oh') || t.includes('yugioh')) return { primary: '#44264A', secondary: '#2D1732', accent: '#C48A34', paper: '#FBF7EE', tag: 'YU-GI-OH!' };
    if (t.includes('mlp') || t.includes('pony')) return { primary: '#C0267D', secondary: '#701A5B', accent: '#38BDF8', paper: '#FFF5FB', tag: 'MY LITTLE PONY' };
    if (t.includes('star wars') || t === 'swu') return { primary: '#991B1B', secondary: '#450A0A', accent: '#F59E0B', paper: '#FBF7EE', tag: 'STAR WARS' };
    if (t.includes('altered')) return { primary: '#1E3A5F', secondary: '#0F172A', accent: '#38BDF8', paper: '#F3FAFF', tag: 'ALTERED' };
    if (t.includes('dragon ball') || t.includes('dbs')) return { primary: '#C2410C', secondary: '#7C2D12', accent: '#FACC15', paper: '#FFFBF0', tag: 'DRAGON BALL' };
    if (t.includes('flesh') || t === 'fab') return { primary: '#7F1D1D', secondary: '#450A0A', accent: '#D97706', paper: '#FBF7EE', tag: 'FLESH & BLOOD' };
    if (t.includes('digimon')) return { primary: '#0E7490', secondary: '#164E63', accent: '#FB923C', paper: '#F0FDFF', tag: 'DIGIMON' };
    if (t.includes('riftbound')) return { primary: '#0369A1', secondary: '#1E293B', accent: '#EAB308', paper: '#F0F9FF', tag: 'RIFTBOUND' };
    return { primary: '#2F5C48', secondary: '#1F4031', accent: '#B9791E', paper: '#FBF7EE', tag: 'TCG' };
  }

  function shapeSvg(kind, th) {
    switch (kind) {
      case 'etb':
        return `
          <ellipse cx="120" cy="184" rx="54" ry="10" fill="#1E223822"/>
          <path d="M58 68 L112 46 L176 68 L176 164 L122 186 L58 164 Z" fill="${th.secondary}" stroke="#1E2238" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M58 68 L122 90 L122 186 L58 164 Z" fill="${th.primary}" stroke="#1E2238" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M122 90 L176 68 L176 164 L122 186 Z" fill="${th.secondary}" stroke="#1E2238" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M58 68 L112 46 L176 68 L122 90 Z" fill="${th.paper}" opacity="0.22"/>
          <path d="M54 64 L112 41 L180 64 L180 86 L122 109 L54 86 Z" fill="${th.primary}" stroke="#1E2238" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M54 64 L112 41 L180 64 L122 87 Z" fill="${th.accent}" stroke="#1E2238" stroke-width="2"/>
          <path d="M68 118 L110 133 L110 166 L68 151 Z" fill="none" stroke="${th.accent}" stroke-width="1.8"/>
          <polygon points="89,130 96,141 89,152 82,141" fill="${th.accent}"/>
        `;
      case 'display':
        return `
          <ellipse cx="120" cy="184" rx="64" ry="10" fill="#1E223822"/>
          <path d="M46 96 L112 72 L192 98 L192 162 L126 186 L46 160 Z" fill="${th.secondary}" stroke="#1E2238" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M46 96 L126 122 L126 186 L46 160 Z" fill="${th.primary}" stroke="#1E2238" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M112 72 L152 44 L194 58 L192 98 Z" fill="${th.accent}" stroke="#1E2238" stroke-width="2" stroke-linejoin="round"/>
          <rect x="74" y="80" width="16" height="32" rx="2" transform="skewY(16)" fill="${th.paper}" stroke="#1E2238" stroke-width="1.5"/>
          <rect x="94" y="80" width="16" height="32" rx="2" transform="skewY(16)" fill="${th.paper}" stroke="#1E2238" stroke-width="1.5"/>
          <path d="M58 124 L114 142 L114 166 L58 148 Z" fill="none" stroke="${th.accent}" stroke-width="1.8"/>
          <circle cx="86" cy="145" r="7" fill="${th.accent}"/>
        `;
      case 'booster':
        return `
          <ellipse cx="120" cy="184" rx="40" ry="8" fill="#1E223820"/>
          <path d="M74 44 L166 44 L162 56 L162 164 L166 176 L74 176 L78 164 L78 56 Z" fill="${th.primary}" stroke="#1E2238" stroke-width="2.3" stroke-linejoin="round"/>
          <path d="M74 44 L166 44 L163 54 L77 54 Z" fill="${th.accent}" stroke="#1E2238" stroke-width="1.6"/>
          <path d="M77 166 L163 166 L166 176 L74 176 Z" fill="${th.accent}" stroke="#1E2238" stroke-width="1.6"/>
          <path d="M84 44v10M94 44v10M104 44v10M114 44v10M124 44v10M134 44v10M144 44v10M154 44v10" stroke="#1E2238" stroke-width="1.2"/>
          <rect x="86" y="64" width="68" height="92" rx="6" fill="${th.secondary}" stroke="${th.accent}" stroke-width="1.8"/>
          <polygon points="120,86 140,110 120,134 100,110" fill="${th.accent}" opacity="0.92"/>
          <polygon points="120,95 131,110 120,125 109,110" fill="${th.paper}" opacity="0.88"/>
        `;
      case 'tin':
        return `
          <ellipse cx="120" cy="183" rx="56" ry="10" fill="#1E223822"/>
          <rect x="58" y="62" width="124" height="114" rx="20" fill="${th.primary}" stroke="#1E2238" stroke-width="2.4"/>
          <rect x="54" y="54" width="132" height="26" rx="11" fill="${th.secondary}" stroke="#1E2238" stroke-width="2.2"/>
          <rect x="64" y="62" width="112" height="10" rx="5" fill="${th.accent}"/>
          <rect x="74" y="92" width="92" height="68" rx="12" fill="${th.paper}" fill-opacity="0.14" stroke="${th.accent}" stroke-width="2"/>
          <circle cx="120" cy="126" r="18" fill="${th.accent}" stroke="#1E2238" stroke-width="1.8"/>
          <path d="M104 126h32" stroke="#1E2238" stroke-width="2"/>
          <circle cx="120" cy="126" r="5" fill="${th.paper}" stroke="#1E2238" stroke-width="1.8"/>
        `;
      case 'deck':
        return `
          <ellipse cx="120" cy="184" rx="44" ry="8" fill="#1E223822"/>
          <path d="M72 56 L140 46 L168 62 L168 168 L100 178 L72 162 Z" fill="${th.secondary}" stroke="#1E2238" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M72 56 L140 46 L140 156 L72 166 Z" fill="${th.primary}" stroke="#1E2238" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M96 52 A10 8 0 0 0 116 50" fill="none" stroke="#1E2238" stroke-width="2"/>
          <path d="M84 82 L128 76 L128 134 L84 140 Z" fill="none" stroke="${th.accent}" stroke-width="1.8"/>
          <polygon points="106,92 117,108 106,124 95,108" fill="${th.accent}"/>
        `;
      case 'box':
        return `
          <ellipse cx="120" cy="182" rx="68" ry="10" fill="#1E223822"/>
          <rect x="42" y="66" width="156" height="106" rx="10" fill="${th.primary}" stroke="#1E2238" stroke-width="2.4"/>
          <rect x="42" y="66" width="156" height="18" rx="6" fill="${th.secondary}" stroke="#1E2238" stroke-width="1.8"/>
          <rect x="56" y="94" width="66" height="64" rx="6" fill="${th.paper}" stroke="${th.accent}" stroke-width="2"/>
          <polygon points="89,106 105,126 89,146 73,126" fill="${th.accent}"/>
          <rect x="132" y="98" width="52" height="56" rx="5" fill="${th.secondary}" stroke="${th.accent}" stroke-width="1.6"/>
          <line x1="142" y1="115" x2="174" y2="115" stroke="${th.paper}" stroke-width="2" opacity="0.7"/>
          <line x1="142" y1="127" x2="170" y2="127" stroke="${th.paper}" stroke-width="2" opacity="0.5"/>
          <line x1="142" y1="139" x2="164" y2="139" stroke="${th.accent}" stroke-width="2"/>
        `;
      default:
        return `
          <ellipse cx="120" cy="182" rx="54" ry="9" fill="#1E223820"/>
          <rect x="56" y="62" width="128" height="112" rx="14" fill="${th.primary}" stroke="#1E2238" stroke-width="2.3"/>
          <rect x="66" y="72" width="108" height="92" rx="9" fill="none" stroke="${th.accent}" stroke-opacity="0.72" stroke-width="1.8"/>
          <circle cx="120" cy="118" r="22" fill="${th.accent}" stroke="#1E2238" stroke-width="2"/>
          <polygon points="120,104 131,118 120,132 109,118" fill="${th.paper}"/>
        `;
    }
  }

  function wrapLines(str, maxPerLine, maxLines) {
    const words = String(str || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (!words.length) return ['Edition TCG'];
    const lines = [];
    let cur = '';
    for (const w of words) {
      if (!cur) {
        cur = w.length > maxPerLine ? w.slice(0, maxPerLine - 1) + '…' : w;
      } else if ((cur + ' ' + w).length <= maxPerLine) {
        cur += ' ' + w;
      } else {
        lines.push(cur);
        if (lines.length >= maxLines) break;
        cur = w.length > maxPerLine ? w.slice(0, maxPerLine - 1) + '…' : w;
      }
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    return lines;
  }

  function extractEditionLogoInfo(c, title, th) {
    let ed = String(c.set_name || '').trim();
    if (!ed && title.includes('—')) {
      ed = title.split('—').pop().trim();
    }
    if (!ed) ed = th.tag;
    const mCode = `${ed} ${c.card_num || ''}`.match(/\b((?:SV|SWSH|SM|XY|ME|OP|EB|PRB|ST)\d{0,2}[A-Z]?|RA\d{2}|PAR|TEF|TWM|SFA|SCR|SSP|PRE|JTG|DRI|MEW|OBF|PAL|SVI|PAF|SOR|SHD|TWI|JTL|AZU|FDN)\b/i);
    const code = mCode ? mCode[1].toUpperCase() : (ed.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 5) || th.tag.slice(0, 4));
    const lines = wrapLines(ed, 22, 2);
    return { editionName: ed, code, lines };
  }

  function svg(card) {
    const c = (card && typeof card === 'object') ? card : { full_name: String(card || 'Produit scellé') };
    const kind = kindOf(c);
    const th = universeTheme(c.tcg);
    const title = String(c.full_name || c.name || 'Produit scellé').trim();
    const [line1, line2] = splitTwoLines(title, 26);
    const edInfo = extractEditionLogoInfo(c, title, th);
    const typeLabel = KIND_LABELS[kind] || KIND_LABELS.other;

    const svgMarkup = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 310" width="240" height="310">
        <defs>
          <linearGradient id="bgPaper" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#FBF7EE"/>
            <stop offset="100%" stop-color="#EDE2CB"/>
          </linearGradient>
          <linearGradient id="edCrest" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${th.secondary}"/>
            <stop offset="100%" stop-color="${th.primary}"/>
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="236" height="306" rx="16" fill="url(#bgPaper)" stroke="#D4C5A8" stroke-width="2.5"/>
        <rect x="10" y="10" width="220" height="290" rx="11" fill="none" stroke="${th.accent}" stroke-opacity="0.45" stroke-width="1.2"/>
        <rect x="18" y="18" width="204" height="24" rx="6" fill="${th.primary}"/>
        <text x="26" y="34" font-family="system-ui,-apple-system,sans-serif" font-size="9.5" font-weight="800" letter-spacing="1.0" fill="#FBF7EE">${escXml(typeLabel)}</text>
        <text x="214" y="34" text-anchor="end" font-family="system-ui,-apple-system,sans-serif" font-size="9" font-weight="800" fill="${th.accent}">${escXml(th.tag)}</text>

        <g transform="translate(0, -2)">
          ${shapeSvg(kind, th)}
        </g>

        <!-- Cartouche Logo d'Édition apposé sur le visuel scellé -->
        <rect x="26" y="160" width="188" height="44" rx="9" fill="url(#edCrest)" stroke="${th.accent}" stroke-width="1.8"/>
        <rect x="31" y="165" width="38" height="34" rx="6" fill="${th.accent}"/>
        <text x="50" y="186" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="10.5" font-weight="900" fill="#111827">${escXml(edInfo.code.slice(0, 6))}</text>
        <text x="142" y="${edInfo.lines[1] ? '178' : '186'}" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="10.5" font-weight="800" fill="#FFFFFF">${escXml(edInfo.lines[0])}</text>
        ${edInfo.lines[1] ? `<text x="142" y="193" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="9.5" font-weight="700" fill="#FDE68A">${escXml(edInfo.lines[1])}</text>` : ''}

        <rect x="16" y="212" width="208" height="78" rx="8" fill="#FBF7EE" stroke="#1E2238" stroke-opacity="0.22" stroke-width="1.3"/>
        <path d="M16 220 L24 212 M216 212 L224 220" stroke="${th.accent}" stroke-width="1.5"/>
        <text x="120" y="235" text-anchor="middle" font-family="Georgia,serif" font-size="12" font-weight="700" fill="#1E2238">${escXml(line1)}</text>
        ${line2 ? `<text x="120" y="251" text-anchor="middle" font-family="Georgia,serif" font-size="11.5" font-weight="700" fill="#1E2238">${escXml(line2)}</text>` : ''}
        <line x1="36" y1="261" x2="204" y2="261" stroke="#D9CFBA" stroke-width="1"/>
        <text x="120" y="278" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="9.5" font-weight="700" fill="${th.primary}">ÉDITION : ${escXml(trunc(edInfo.editionName, 24))}</text>
      </svg>
    `.trim();

    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svgMarkup);
  }

  async function imageFor(card) {
    const c = (card && typeof card === 'object') ? card : { full_name: String(card || '') };
    const kind = kindOf(c);
    const cacheKey = `${c.tcg || ''}:${c.remote_id || ''}:${c.full_name || ''}:${c.set_name || ''}`;
    if (imgCache.has(cacheKey)) {
      return imgCache.get(cacheKey);
    }

    const candidates = [];
    const pushUrl = u => {
      if (typeof u === 'string' && u.startsWith('https://') && !candidates.includes(u)) {
        candidates.push(u);
      }
    };
    pushUrl(c.img);
    pushUrl(c.image_url);
    if (Array.isArray(c.image_urls)) c.image_urls.forEach(pushUrl);

    let detectedKind = kind;
    if (!candidates.length) {
      try {
        const res = await callApi('sealed_image', c);
        if (res && res.kind) detectedKind = res.kind;
        if (res && res.url) pushUrl(res.url);
      } catch (e) {}
    }
    if (!candidates.length) {
      try {
        const res2 = await callApi('resolve_images', c);
        if (res2 && Array.isArray(res2.urls)) res2.urls.forEach(pushUrl);
      } catch (e) {}
    }

    const out = candidates.length
      ? { url: candidates[0], kind: detectedKind, isFallback: false }
      : { url: svg(c), kind: detectedKind, isFallback: true };
    imgCache.set(cacheKey, out);
    return out;
  }

  function applyFallbackToImg(imgEl) {
    if (!imgEl || imgEl.tagName !== 'IMG') return;
    if (imgEl.dataset.sealedFallbackApplied === '1') return;
    let cardObj = null;
    if (imgEl.dataset.card) {
      try { cardObj = JSON.parse(imgEl.dataset.card); } catch (e) {}
    }
    if (!cardObj) {
      cardObj = {
        full_name: imgEl.dataset.name || imgEl.alt || 'Produit scellé',
        set_name: imgEl.dataset.set || '',
        tcg: imgEl.dataset.tcg || '',
        product_kind: imgEl.dataset.sealed === '1' ? 'sealed' : ''
      };
    }
    if (!isSealed(cardObj) && imgEl.dataset.sealed !== '1') return;
    imgEl.dataset.sealedFallbackApplied = '1';
    imgEl.src = svg(cardObj);
  }

  let installedRoot = null;
  function installFallback(targetRoot) {
    const r = targetRoot || document;
    if (!r || installedRoot === r) return;
    installedRoot = r;

    r.addEventListener('error', ev => {
      const t = ev.target;
      if (t && t.tagName === 'IMG') applyFallbackToImg(t);
    }, true);

    const scanImgs = node => {
      if (!node || typeof node.querySelectorAll !== 'function') return;
      const imgs = node.tagName === 'IMG' ? [node] : Array.from(node.querySelectorAll('img[data-sealed="1"]'));
      imgs.forEach(img => {
        const curSrc = img.getAttribute('src') || '';
        if (!curSrc || (img.complete && img.naturalWidth === 0)) {
          applyFallbackToImg(img);
        }
      });
    };

    scanImgs(r);
    if (typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(muts => {
        muts.forEach(m => {
          m.addedNodes.forEach(n => {
            if (n.nodeType === 1) scanImgs(n);
          });
        });
      });
      obs.observe(r.body || r.documentElement || r, { childList: true, subtree: true });
    }
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => installFallback(document), { once: true });
    } else {
      installFallback(document);
    }
  }

  root.TCGSealed = {
    version: VERSION,
    kindOf,
    isSealed,
    svg,
    imageFor,
    installFallback,
    clearCache: () => imgCache.clear()
  };
})(typeof window !== 'undefined' ? window : globalThis);
