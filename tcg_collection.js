// ============================================================================
// TCG QUANT V12.5 — Module Classeur (extraction mecanique depuis tcg_ui.html)
// Charge apres tcg_trade.js (meme ordre strict dans tcg_server.py & build_mobile_www.py).
// Dependances partagees (portee globale du script inline) : $, data, esc, fmtMoney,
// normalize, api, toast, navigate, renderCardGrid, setUniverseTheme,
// renderUniversePortals, getEditionsForUniverse, itemPriceEur, itemTrendPct,
// getFallbackSvgForItem, smartMatchScore, renderAll, CURATED_MARKET_FALLBACK_SERIES.
// Fonctions rendues globales par leurs declarations top-level : renderOwned,
// syncBinderSelectors, getFilteredOwnedList, renderClosedBindersShelf,
// renderBinderSetsMode, renderBinderSpreadMode, renderFullSetChecklistMode,
// renderUnifiedThreeCardPreview, openScannerForSearchOrAdd, redirectToFullCatalogue,
// parseFullSetSlotSortKey, compareFullSetSlots, resolveMissingSlotQuote,
// resolveBinderWorldMeta, buildBinderPanoramicBackdropUri, getOwnedViewSig,
// syncOwnedCatalogQuickPanel, ensureFullSetEditionLoaded, collectFullSetCandidates.
// Note : quelques bindings utilitaires historiquement enclaves (autocomplete du
// drawer carte, boutons scan des vues wishlist/trade/catalogue) migrent avec le
// module — deplacement verbatim, comportement strictement identique.
// ============================================================================

// Etat propre a la vue Classeur (extrait du let partage de tcg_ui.html :6416)
let activeChip = 'all', activeColMode = 'binder';

function syncBinderSelectors() {
  const presets = ['Principal', 'À échanger', 'À grader', 'Deck / Jeu'];
  const getBinderConfigsMap = () => {
    try {
      const pid = data?.active_profile_id || 'default';
      return JSON.parse(localStorage.getItem('tcg_binder_configs_' + pid) || '{}') || {};
    } catch (e) { return {}; }
  };
  const saveBinderConfigsMap = (mp) => {
    try {
      const pid = data?.active_profile_id || 'default';
      localStorage.setItem('tcg_binder_configs_' + pid, JSON.stringify(mp || {}));
    } catch (e) {}
  };
  window.getBinderConfigsMap = getBinderConfigsMap;
  window.saveBinderConfigsMap = saveBinderConfigsMap;

  const isSealedItem = c => typeof window.isItemSealed === 'function' && window.isItemSealed(c);
  const isVaultTag = b => typeof window.isVaultBinderTag === 'function' && window.isVaultBinderTag(b);
  const ownedItems = (data?.items || []).filter(c => c.record_kind !== 'watch' && c.status !== 'sold' && !isSealedItem(c));
  const getAllAvailableBinders = () => {
    const used = Array.isArray(data?.binders) ? data.binders : [];
    const curOwned = (data?.items || []).filter(c => c.record_kind !== 'watch' && c.status !== 'sold' && !isSealedItem(c));
    const fromItems = curOwned.map(c => String(c.binder_tag || 'Principal').trim() || 'Principal');
    const fromConfigs = Object.keys(getBinderConfigsMap() || {});
    return Array.from(new Set(['Principal', ...used, ...fromItems, ...fromConfigs]))
      .filter(b => Boolean(b) && !isVaultTag(b))
      .sort((a, b) => {
        if (a === 'Principal') return -1;
        if (b === 'Principal') return 1;
        return a.localeCompare(b, 'fr');
      });
  };
  window.getAllAvailableBinders = getAllAvailableBinders;

  const allTags = getAllAvailableBinders();
  const sel = $('ownedBinder');
  const activeBinder = sel ? sel.value : '';
  if (sel) {
    sel.innerHTML = '<option value="">Tous mes classeurs</option>' +
      allTags.map(b => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
    if (activeBinder && allTags.includes(activeBinder)) sel.value = activeBinder;
  }
  const dl = $('binderTagSuggestions');
  if (dl) {
    const sug = Array.from(new Set([...presets, ...allTags]));
    dl.innerHTML = sug.map(b => `<option value="${esc(b)}"></option>`).join('');
  }

  // === V12.8 SEARCHABLE DROPDOWN + 2-CHARACTER AUTOCOMPLETE COMBOBOX FOR ALL 12 UNIVERSES ===
  const EDITION_AUTOCOMPLETE_MIN_CHARS = 2;

  function _foldEdText(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }
  function _compactEdToken(str) {
    return _foldEdText(str).replace(/[^a-z0-9]+/g, '');
  }
  function _highlightEdMatch(label, rawQuery) {
    const cleanQ = String(rawQuery || '').trim();
    if (cleanQ.length < EDITION_AUTOCOMPLETE_MIN_CHARS) return esc(label);
    const foldedLabel = _foldEdText(label);
    const foldedQ = _foldEdText(cleanQ);
    if (!foldedQ) return esc(label);
    // Map folded indices back to original string characters
    const origIdxMap = [];
    for (let i = 0; i < label.length; i++) {
      const chFold = label[i].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      for (let k = 0; k < chFold.length; k++) origIdxMap.push(i);
    }
    const pos = foldedLabel.indexOf(foldedQ);
    if (pos < 0) return esc(label);
    const startOrig = origIdxMap[pos] ?? 0;
    const endOrig = (origIdxMap[pos + foldedQ.length - 1] ?? (label.length - 1)) + 1;
    return esc(label.slice(0, startOrig)) + '<mark>' + esc(label.slice(startOrig, endOrig)) + '</mark>' + esc(label.slice(endOrig));
  }

  function rankAndFilterEditions(items, query) {
    const qRaw = String(query || '').trim();
    if (qRaw.length < EDITION_AUTOCOMPLETE_MIN_CHARS) {
      return { filtered: items, isAutocompleting: false };
    }
    const qFold = _foldEdText(qRaw);
    const qCompact = _compactEdToken(qRaw);
    const terms = qFold.split(/\s+/).filter(Boolean);
    const scored = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const nameFold = it._nameFold || (it._nameFold = _foldEdText(it.name));
      const codeFold = it._codeFold || (it._codeFold = _foldEdText(it.code || ''));
      const gameFold = it._gameFold || (it._gameFold = _foldEdText(it.game || ''));
      const fullCompact = it._compact || (it._compact = _compactEdToken((it.code || '') + ' ' + it.name + ' ' + (it.year || '')));
      let score = 0;
      if (qCompact && codeFold.replace(/[^a-z0-9]/g, '') === qCompact) {
        score = 1000;
      } else if (codeFold && codeFold.startsWith(qFold)) {
        score = 860;
      } else if (nameFold.startsWith(qFold)) {
        score = 780;
      } else if (nameFold.split(/[^a-z0-9]+/).some(w => w.startsWith(qFold))) {
        score = 680;
      } else if (terms.length > 1 && terms.every(t => nameFold.includes(t) || codeFold.includes(t) || gameFold.includes(t))) {
        score = 600;
      } else if (nameFold.includes(qFold) || codeFold.includes(qFold)) {
        score = 520;
      } else if (qCompact.length >= 2 && fullCompact.includes(qCompact)) {
        score = 440;
      }
      if (score > 0) scored.push({ it, score, idx: i });
    }
    scored.sort((a, b) => (b.score - a.score) || (a.idx - b.idx));
    return { filtered: scored.map(s => s.it), isAutocompleting: true };
  }

  function mountEditionAutocompleteCombobox(hostEl, opts = {}) {
    if (!hostEl) return null;
    let items = Array.isArray(opts.items) ? opts.items : [];
    let selectedVal = opts.value || '';
    let activeIdx = -1;
    let showAllUnfiltered = false;
    const showUniverseTag = Boolean(opts.showUniverseTag);

    hostEl.innerHTML = `
      <div class="tcg-ed-combo">
        <div class="tcg-ed-combo-input-wrap">
          <input type="text" class="tcg-ed-combo-input" autocomplete="off" spellcheck="false"
            placeholder="${esc(opts.placeholder || 'Choisir dans la liste ou taper dès 2 lettres…')}"
            aria-expanded="false" role="combobox">
          <button type="button" class="tcg-ed-combo-btn" data-ed-clear title="Effacer la saisie pour voir toute la liste" hidden>✕</button>
          <button type="button" class="tcg-ed-combo-btn" data-ed-toggle title="Ouvrir / fermer la liste déroulante des éditions" aria-label="Liste déroulante">▾</button>
        </div>
        <div class="tcg-ed-combo-panel" hidden role="listbox">
          <div class="tcg-ed-combo-meta"></div>
          <div class="tcg-ed-combo-list"></div>
        </div>
      </div>
    `;

    const wrap = hostEl.querySelector('.tcg-ed-combo');
    const input = hostEl.querySelector('.tcg-ed-combo-input');
    const clearBtn = hostEl.querySelector('[data-ed-clear]');
    const toggleBtn = hostEl.querySelector('[data-ed-toggle]');
    const panel = hostEl.querySelector('.tcg-ed-combo-panel');
    const metaBox = hostEl.querySelector('.tcg-ed-combo-meta');
    const listBox = hostEl.querySelector('.tcg-ed-combo-list');

    const getSelectedItem = () => items.find(x => x.value === selectedVal) || null;

    const syncInputToSelected = () => {
      const sel = getSelectedItem();
      if (sel) {
        input.value = showUniverseTag ? `${sel.game} — ${sel.name}` : sel.name;
      } else if (!selectedVal) {
        input.value = '';
      }
      clearBtn.hidden = !input.value;
    };

    const closePanel = (restoreLabel = true) => {
      panel.hidden = true;
      wrap.classList.remove('open');
      input.setAttribute('aria-expanded', 'false');
      activeIdx = -1;
      showAllUnfiltered = false;
      if (restoreLabel) syncInputToSelected();
    };

    const chooseItem = (item) => {
      if (!item) return;
      selectedVal = item.value;
      syncInputToSelected();
      closePanel(false);
      if (typeof opts.onSelect === 'function') opts.onSelect(item);
    };

    const renderList = (queryText) => {
      const q = String(queryText ?? '');
      clearBtn.hidden = !q;
      const { filtered, isAutocompleting } = rankAndFilterEditions(items, q);
      const cap = showAllUnfiltered ? filtered.length : (isAutocompleting ? 120 : 140);
      const visible = filtered.slice(0, cap);

      if (isAutocompleting) {
        metaBox.innerHTML = `<span>🔍 Auto-complétion : <strong>${filtered.length}</strong> sur ${items.length} édition(s)</span><span class="mono">↑↓ Entrée</span>`;
      } else if (q.trim().length === 1) {
        metaBox.innerHTML = `<span>Tapez <strong>1 lettre de plus</strong> pour l’auto-complétion (${items.length} éditions)</span>`;
      } else {
        metaBox.innerHTML = `<span>📚 Liste complète : <strong>${items.length}</strong> édition(s) · Saisie auto dès 2 lettres</span>`;
      }

      let html = visible.map((it, idx) => {
        const isSel = it.value === selectedVal;
        const labelStr = showUniverseTag ? `${it.game} — ${it.name}` : it.name;
        return `
          <button type="button" class="tcg-ed-combo-opt${isSel ? ' selected' : ''}${idx === activeIdx ? ' active' : ''}" data-ed-idx="${idx}">
            <span class="tcg-ed-combo-title">${_highlightEdMatch(labelStr, isAutocompleting ? q : '')}</span>
            <span class="tcg-ed-combo-badges">
              ${it.code ? `<span class="tcg-ed-combo-code">${esc(it.code)}</span>` : ''}
              ${it.year ? `<span class="muted">${esc(it.year)}</span>` : ''}
              ${it.card_total ? `<span class="muted">· ${it.card_total} c.</span>` : ''}
            </span>
          </button>`;
      }).join('');

      if (filtered.length > cap) {
        html += `<button type="button" class="tcg-ed-combo-opt" data-ed-more="1" style="justify-content:center;color:var(--accent);font-weight:800">Afficher les ${filtered.length - cap} autres éditions (${filtered.length} au total) ▾</button>`;
      }

      const trimmed = q.trim();
      if (trimmed.length >= EDITION_AUTOCOMPLETE_MIN_CHARS && opts.allowCustom !== false && !filtered.some(x => _foldEdText(x.name) === _foldEdText(trimmed))) {
        html += `
          <button type="button" class="tcg-ed-combo-opt" data-ed-custom="${esc(trimmed)}" style="border-top:1px dashed var(--line);margin-top:2px;color:var(--patina)">
            <span class="tcg-ed-combo-title">+ Utiliser « <strong>${esc(trimmed)}</strong> » comme édition personnalisée</span>
            <span class="tcg-ed-combo-badges"><span class="tcg-ed-combo-code">PERSO</span></span>
          </button>`;
      }

      if (!html) {
        html = `<div class="small muted" style="padding:12px;text-align:center">Aucune édition trouvée pour « ${esc(trimmed)} ».</div>`;
      }

      listBox.innerHTML = html;

      listBox.querySelectorAll('[data-ed-idx]').forEach(btn => {
        btn.onmousedown = ev => {
          ev.preventDefault();
          chooseItem(visible[Number(btn.dataset.edIdx)]);
        };
      });
      const moreBtn = listBox.querySelector('[data-ed-more]');
      if (moreBtn) {
        moreBtn.onmousedown = ev => {
          ev.preventDefault();
          showAllUnfiltered = true;
          renderList(q);
        };
      }
      const custBtn = listBox.querySelector('[data-ed-custom]');
      if (custBtn) {
        custBtn.onmousedown = ev => {
          ev.preventDefault();
          const cName = custBtn.dataset.edCustom;
          const g = opts.getDefaultGame ? opts.getDefaultGame() : 'Pokemon';
          const customItem = {
            value: `${g}::${cName}`,
            game: g,
            name: cName,
            code: 'PERSO',
            year: String(new Date().getFullYear()),
            card_total: 120,
            group_id: `CUSTOM-${cName}`,
            tcgdex_path: ''
          };
          items = [customItem, ...items];
          chooseItem(customItem);
        };
      }
      return visible;
    };

    let currentVisible = [];
    const openPanel = (filterQuery = '') => {
      panel.hidden = false;
      wrap.classList.add('open');
      input.setAttribute('aria-expanded', 'true');
      currentVisible = renderList(filterQuery);
    };

    input.addEventListener('focus', () => {
      // On focus, select text so typing 2+ letters immediately triggers autocomplete while showing the full dropdown!
      openPanel('');
      setTimeout(() => { try { input.select(); } catch (e) {} }, 10);
    });

    input.addEventListener('input', () => {
      activeIdx = 0;
      showAllUnfiltered = false;
      currentVisible = renderList(input.value);
      if (panel.hidden) {
        panel.hidden = false;
        wrap.classList.add('open');
      }
    });

    input.addEventListener('keydown', ev => {
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        if (panel.hidden) openPanel('');
        if (currentVisible.length) {
          activeIdx = (activeIdx + 1) % currentVisible.length;
          currentVisible = renderList(input.value.length >= EDITION_AUTOCOMPLETE_MIN_CHARS && getSelectedItem()?.name !== input.value ? input.value : '');
          listBox.querySelector(`[data-ed-idx="${activeIdx}"]`)?.scrollIntoView({ block: 'nearest' });
        }
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (currentVisible.length) {
          activeIdx = (activeIdx - 1 + currentVisible.length) % currentVisible.length;
          currentVisible = renderList(input.value.length >= EDITION_AUTOCOMPLETE_MIN_CHARS && getSelectedItem()?.name !== input.value ? input.value : '');
          listBox.querySelector(`[data-ed-idx="${activeIdx}"]`)?.scrollIntoView({ block: 'nearest' });
        }
      } else if (ev.key === 'Enter') {
        if (!panel.hidden) {
          ev.preventDefault();
          if (activeIdx >= 0 && currentVisible[activeIdx]) {
            chooseItem(currentVisible[activeIdx]);
          } else if (currentVisible.length === 1) {
            chooseItem(currentVisible[0]);
          } else if (currentVisible.length > 0 && input.value.trim().length >= EDITION_AUTOCOMPLETE_MIN_CHARS) {
            chooseItem(currentVisible[0]);
          }
        }
      } else if (ev.key === 'Escape') {
        if (!panel.hidden) {
          ev.preventDefault();
          ev.stopPropagation();
          closePanel(true);
        }
      }
    });

    clearBtn.onclick = ev => {
      ev.preventDefault();
      ev.stopPropagation();
      input.value = '';
      clearBtn.hidden = true;
      activeIdx = -1;
      openPanel('');
      input.focus();
    };

    toggleBtn.onclick = ev => {
      ev.preventDefault();
      ev.stopPropagation();
      if (panel.hidden) {
        openPanel('');
        input.focus();
      } else {
        closePanel(true);
      }
    };

    const onDocDown = ev => {
      if (!hostEl.isConnected) {
        document.removeEventListener('mousedown', onDocDown);
        return;
      }
      if (!wrap.contains(ev.target)) {
        closePanel(true);
      }
    };
    document.addEventListener('mousedown', onDocDown);

    syncInputToSelected();

    return {
      setItems(newItems, newValue) {
        items = Array.isArray(newItems) ? newItems : [];
        if (newValue !== undefined) selectedVal = newValue;
        if (!items.some(x => x.value === selectedVal) && items[0]) {
          selectedVal = items[0].value;
        }
        syncInputToSelected();
        if (!panel.hidden) currentVisible = renderList('');
      },
      getValue() { return selectedVal; },
      getSelectedItem,
      open: () => openPanel(''),
      close: () => closePanel(true)
    };
  }
  window.mountEditionAutocompleteCombobox = mountEditionAutocompleteCombobox;

  function getEditionsForUniverse(game) {
    const map = new Map();
    const pushEd = e => {
      if (!e || !e.name) return;
      if (game && e.game !== game) return;
      const k = `${e.game}::${e.name}`;
      if (!map.has(k)) {
        const inferredPath = (typeof inferTcgdexPathForEdition === 'function')
          ? inferTcgdexPathForEdition(e.game, e.name, e.code, e.tcgdex_path)
          : (e.tcgdex_path || '');
        map.set(k, {
          value: k,
          game: e.game,
          name: e.name,
          code: e.code || '',
          year: e.year || (e.date ? String(e.date).slice(0, 4) : ''),
          card_total: Number(e.card_total || 0),
          group_id: e.group_id || '',
          tcgdex_path: inferredPath || ''
        });
      }
    };
    if (typeof CURATED_EDITIONS_FALLBACK !== 'undefined') CURATED_EDITIONS_FALLBACK.forEach(pushEd);
    if (typeof cachedEditions !== 'undefined' && Array.isArray(cachedEditions)) cachedEditions.forEach(pushEd);
    const out = Array.from(map.values());
    const isPromoLike = nm => /\b(30th|30e\s+anniversaire|first\s+partner|blister|burger\s+king|mcdonald|trick\s+or\s+trade|countdown|calendar|jumbo|oversize|code\s+card|miscellaneous|promo|pop\s+series|trainer\s+kit|starter\s+deck|pre-release|release\s+event|demo|box\s+topper|world\s+collection)\b/i.test(nm || '');
    out.sort((a, b) => {
      const pa = isPromoLike(a.name) ? 1 : 0;
      const pb = isPromoLike(b.name) ? 1 : 0;
      if (pa !== pb) return pa - pb;
      const ha = a.tcgdex_path ? 0 : 1;
      const hb = b.tcgdex_path ? 0 : 1;
      if (ha !== hb) return ha - hb;
      const ya = Number(a.year || 0), yb = Number(b.year || 0);
      if (yb !== ya) return yb - ya;
      return 0;
    });
    return out;
  }
  window.getEditionsForUniverse = getEditionsForUniverse;

  // Sync inline Full Set combobox inside Mon Classeur (#fullSetInlineComboHost)
  let _inlineFsCombo = null;
  window.syncFullSetInlineCombobox = function syncFullSetInlineCombobox(setOptions, activeSet) {
    const host = $('fullSetInlineComboHost');
    if (!host) return;
    const mapped = (setOptions || []).map(s => ({
      value: s.key,
      game: s.tcg,
      name: s.set_name,
      code: s.code || '',
      year: s.year || '',
      card_total: s.total || 0,
      group_id: s.group_id || '',
      tcgdex_path: s.tcgdex_path || ''
    }));
    if (!_inlineFsCombo || !host.querySelector('.tcg-ed-combo')) {
      _inlineFsCombo = mountEditionAutocompleteCombobox(host, {
        items: mapped,
        value: activeSet ? activeSet.key : (mapped[0]?.value || ''),
        showUniverseTag: true,
        placeholder: 'Rechercher une édition tous univers (dès 2 lettres)…',
        getDefaultGame: () => activeSet?.tcg || $('ownedGame')?.value || 'Pokemon',
        onSelect: (chosen) => {
          fullSetSelectedKey = chosen.value;
          if ($('fullSetEditionSelect')) $('fullSetEditionSelect').value = chosen.value;
          const activeB = $('ownedBinder')?.value || '';
          if (activeB && activeB !== 'Principal') {
            const cfgMap = getBinderConfigsMap();
            if (cfgMap[activeB]?.is_full_set) {
              cfgMap[activeB] = {
                ...cfgMap[activeB],
                tcg: chosen.game,
                edition_key: chosen.value,
                edition_name: chosen.name,
                group_id: chosen.group_id || '',
                code: chosen.code || '',
                card_total: chosen.card_total || 0,
                tcgdex_path: chosen.tcgdex_path || ''
              };
              saveBinderConfigsMap(cfgMap);
            }
          }
          renderOwned();
        }
      });
    } else {
      _inlineFsCombo.setItems(mapped, activeSet ? activeSet.key : undefined);
    }
  };

  // Also attach a clean <datalist> autocomplete on #fSet in the Manual Card Drawer for all 12 universes!
  (function bindDrawerSetAutocomplete() {
    const fSetInp = $('fSet');
    const fGameSel = $('fGame');
    if (!fSetInp || !fGameSel) return;
    let dl = document.getElementById('fSetEditionDatalist');
    if (!dl) {
      dl = document.createElement('datalist');
      dl.id = 'fSetEditionDatalist';
      document.body.appendChild(dl);
      fSetInp.setAttribute('list', 'fSetEditionDatalist');
    }
    const refreshDrawerDatalist = () => {
      const eds = getEditionsForUniverse(fGameSel.value || 'Pokemon');
      dl.innerHTML = eds.slice(0, 250).map(e => `<option value="${esc(e.name)}">${esc(e.code ? `${e.code} · ${e.year}` : e.year)}</option>`).join('');
    };
    fGameSel.addEventListener('change', refreshDrawerDatalist);
    fSetInp.addEventListener('focus', refreshDrawerDatalist);
  })();

  let _modalFsCombo = null;
  const openCreateBinderModal = () => {
    const m = $('tcgCreateBinderModal');
    if (!m) return;
    m.hidden = false;
    let chosenType = 'free';
    const syncTypeUi = () => {
      document.querySelectorAll('#tcgCreateBinderModal [data-btype]').forEach(el => {
        el.classList.toggle('active', el.dataset.btype === chosenType);
      });
      if ($('newBinderFullSetConfigBox')) $('newBinderFullSetConfigBox').hidden = (chosenType !== 'fullset');
    };

    const applyEditionToHiddenAndName = (edItem) => {
      if (!edItem) return;
      const edSel = $('newBinderFsEdition');
      if (edSel) {
        edSel.innerHTML = `<option value="${esc(edItem.value)}" data-edname="${esc(edItem.name)}" selected>${esc(edItem.name)}</option>`;
        edSel.value = edItem.value;
      }
      const nameInp = $('newBinderNameInput');
      if (chosenType === 'fullset' && nameInp && (!nameInp.value.trim() || nameInp.dataset.autoFilled === '1')) {
        nameInp.value = edItem.name.slice(0, 72);
        nameInp.dataset.autoFilled = '1';
      }
    };

    const populateFsEditions = async () => {
      const g = $('newBinderFsGame')?.value || 'Pokemon';
      const eds = getEditionsForUniverse(g);
      if ($('newBinderFsEditionCountBadge')) {
        $('newBinderFsEditionCountBadge').textContent = `${eds.length} éditions disponibles`;
      }
      const host = $('newBinderFsEditionComboHost');
      if (host) {
        if (!_modalFsCombo || !host.querySelector('.tcg-ed-combo')) {
          _modalFsCombo = mountEditionAutocompleteCombobox(host, {
            items: eds,
            value: eds[0]?.value || '',
            placeholder: `Choisir ou taper dès 2 lettres (${eds.length} éditions ${g})…`,
            getDefaultGame: () => $('newBinderFsGame')?.value || 'Pokemon',
            onSelect: (chosen) => applyEditionToHiddenAndName(chosen)
          });
        } else {
          _modalFsCombo.setItems(eds, eds[0]?.value || '');
          const inp = host.querySelector('.tcg-ed-combo-input');
          if (inp) inp.placeholder = `Choisir ou taper dès 2 lettres (${eds.length} éditions ${g})…`;
        }
      }
      if (eds[0]) applyEditionToHiddenAndName(eds[0]);

      // Also merge any brand-new live backend editions silently if online
      if (!window.__TCG_STORE_ZERO_HOTLINK__) {
        try {
          const job = await api('start_editions', g);
          for (let i = 0; i < 12; i++) {
            const r = await api('poll_job', job);
            if (r && (r.done || r.status === 'done')) {
              const liveEds = r.result?.editions || [];
              if (liveEds.length && ($('newBinderFsGame')?.value || 'Pokemon') === g) {
                liveEds.forEach(le => {
                  if (!CURATED_EDITIONS_FALLBACK.some(ce => ce.game === g && _foldEdText(ce.name) === _foldEdText(le.name))) {
                    CURATED_EDITIONS_FALLBACK.push({
                      game: g,
                      group_id: String(le.group_id || ''),
                      name: le.name,
                      code: le.code || '',
                      date: le.date || '2024-01-01',
                      year: le.year || '2024',
                      card_total: Number(le.card_total || 0),
                      tcgdex_path: '',
                      cover_img: ''
                    });
                  }
                });
                const merged = getEditionsForUniverse(g);
                if ($('newBinderFsEditionCountBadge')) {
                  $('newBinderFsEditionCountBadge').textContent = `${merged.length} éditions disponibles`;
                }
                if (_modalFsCombo) _modalFsCombo.setItems(merged, _modalFsCombo.getValue());
              }
              break;
            }
            await new Promise(res => setTimeout(res, 220));
          }
        } catch (e) {}
      }
    };

    document.querySelectorAll('#tcgCreateBinderModal [data-btype]').forEach(btn => {
      btn.onclick = () => {
        chosenType = btn.dataset.btype || 'free';
        syncTypeUi();
        if (chosenType === 'fullset') populateFsEditions();
      };
    });
    if ($('newBinderFsGame')) $('newBinderFsGame').onchange = () => { populateFsEditions(); };
    if ($('newBinderNameInput')) {
      $('newBinderNameInput').value = '';
      $('newBinderNameInput').dataset.autoFilled = '';
      $('newBinderNameInput').oninput = () => { $('newBinderNameInput').dataset.autoFilled = ''; };
    }
    syncTypeUi();
    populateFsEditions();
    setTimeout(() => $('newBinderNameInput')?.focus(), 60);

    const closeMod = () => { m.hidden = true; };
    if ($('tcgCreateBinderCloseBtn')) $('tcgCreateBinderCloseBtn').onclick = closeMod;
    if ($('tcgCreateBinderCancelBtn')) $('tcgCreateBinderCancelBtn').onclick = closeMod;
    m.onclick = ev => { if (ev.target === m) closeMod(); };

    if ($('tcgCreateBinderConfirmBtn')) {
      $('tcgCreateBinderConfirmBtn').onclick = async () => {
        const clean = String($('newBinderNameInput')?.value || '').trim().slice(0, 72);
        if (!clean) { toast('Donnez un nom à votre classeur.'); $('newBinderNameInput')?.focus(); return; }
        try {
          const snap = await api('create_binder', clean);
          if (snap && snap.items) { data = snap; window.data = data; }
          const cfgMap = getBinderConfigsMap();
          if (chosenType === 'fullset') {
            const g = $('newBinderFsGame')?.value || 'Pokemon';
            const selEd = _modalFsCombo ? _modalFsCombo.getSelectedItem() : null;
            const edKey = selEd ? selEd.value : ($('newBinderFsEdition')?.value || `${g}::${clean}`);
            const edName = selEd ? selEd.name : (edKey.split('::')[1] || clean);
            cfgMap[clean] = {
              is_full_set: true,
              tcg: g,
              edition_key: edKey,
              edition_name: edName,
              group_id: selEd?.group_id || '',
              code: selEd?.code || '',
              card_total: selEd?.card_total || 0,
              tcgdex_path: selEd?.tcgdex_path || ''
            };
            fullSetEnabled = true;
            fullSetSelectedKey = edKey;
            if ($('fullSetToggleCheck')) $('fullSetToggleCheck').checked = true;
            if ($('fullSetOptionsWrap')) $('fullSetOptionsWrap').hidden = false;
          } else {
            cfgMap[clean] = { is_full_set: false };
            fullSetEnabled = false;
            if ($('fullSetToggleCheck')) $('fullSetToggleCheck').checked = false;
            if ($('fullSetOptionsWrap')) $('fullSetOptionsWrap').hidden = true;
          }
          saveBinderConfigsMap(cfgMap);
          window.__binderShelfMode = false;
          binderSpreadPage = 1;
          closeMod();
          renderAll();
          if ($('ownedBinder')) $('ownedBinder').value = clean;
          syncBinderSelectors();
          renderOwned();
          toast(chosenType === 'fullset' ? `🎯 Classeur Full Set « ${clean} » créé et ouvert !` : `📚 Classeur « ${clean} » créé et ouvert !`);
        } catch (err) { toast('Erreur création classeur : ' + (err.message || err)); }
      };
    }
  };
  window.openCreateBinderModal = openCreateBinderModal;

  const openRenameBinderModal = async (targetName) => {
    const curName = String(targetName || $('ownedBinder')?.value || '').trim();
    if (!curName || curName === 'Principal') return;
    const ask = window.tcgAskText
      ? await window.tcgAskText(`Nouveau nom pour le classeur « ${curName} » :`, curName, { title: 'Renommer le classeur', confirmLabel: 'Enregistrer' })
      : window.prompt('Nouveau nom du classeur :', curName);
    if (ask === null) return;
    const clean = String(ask || '').trim().slice(0, 72);
    if (!clean || clean === curName) return;
    try {
      const snap = await api('rename_binder', curName, clean);
      if (snap && snap.items) { data = snap; window.data = data; }
      const mp = getBinderConfigsMap();
      if (mp[curName]) { mp[clean] = mp[curName]; delete mp[curName]; saveBinderConfigsMap(mp); }
      const wasActive = ($('ownedBinder')?.value === curName);
      renderAll();
      if (wasActive && $('ownedBinder')) $('ownedBinder').value = clean;
      syncBinderSelectors();
      renderOwned();
      toast(`✎ Classeur renommé en « ${clean} ».`);
    } catch (err) { toast('Erreur renommage : ' + (err.message || err)); }
  };
  window.openRenameBinderModal = openRenameBinderModal;

  const openDeleteBinderModal = (targetName) => {
    const bName = String(targetName || $('ownedBinder')?.value || '').trim();
    if (!bName || bName === 'Principal') {
      toast('Le classeur « Principal » est votre archive de base et ne peut pas être supprimé.');
      return;
    }
    const m = $('tcgDeleteBinderModal');
    if (!m) return;
    const allOwned = (data?.items || []).filter(c => c.record_kind !== 'watch' && c.status !== 'sold');
    const inBinder = allOwned.filter(c => (String(c.binder_tag || 'Principal').trim() || 'Principal') === bName);
    const qtyTot = inBinder.reduce((s, c) => s + Math.max(1, Number(c.quantity || 1)), 0);

    if ($('tcgDeleteBinderTitle')) $('tcgDeleteBinderTitle').textContent = `Supprimer « ${bName} » ?`;
    if ($('tcgDeleteBinderSubtitle')) {
      $('tcgDeleteBinderSubtitle').textContent = qtyTot > 0
        ? `Ce classeur contient actuellement ${qtyTot} carte${qtyTot > 1 ? 's' : ''}. Choisissez ce que vous souhaitez faire :`
        : `Ce classeur est vide (0 carte). Voulez-vous le retirer de vos classeurs ?`;
    }
    if ($('tcgDeleteBinderCardsChoiceBox')) $('tcgDeleteBinderCardsChoiceBox').hidden = (qtyTot === 0);
    if ($('tcgDelBinderKeepRadio')) $('tcgDelBinderKeepRadio').checked = true;
    if ($('tcgDelBinderPurgeHint')) {
      $('tcgDelBinderPurgeHint').textContent = `Supprime définitivement les ${qtyTot} carte${qtyTot > 1 ? 's' : ''} rangée${qtyTot > 1 ? 's' : ''} dans « ${bName} ».`;
    }
    m.hidden = false;

    const closeDel = () => { m.hidden = true; };
    if ($('tcgDeleteBinderCloseBtn')) $('tcgDeleteBinderCloseBtn').onclick = closeDel;
    if ($('tcgDeleteBinderCancelBtn')) $('tcgDeleteBinderCancelBtn').onclick = closeDel;
    m.onclick = ev => { if (ev.target === m) closeDel(); };

    if ($('tcgDeleteBinderConfirmBtn')) {
      $('tcgDeleteBinderConfirmBtn').onclick = async () => {
        const purge = qtyTot > 0 && Boolean($('tcgDelBinderPurgeRadio')?.checked);
        const btn = $('tcgDeleteBinderConfirmBtn');
        if (btn) btn.disabled = true;
        try {
          const snap = await api('delete_binder', bName, purge ? '__DELETE_CARDS__' : 'Principal');
          if (snap && snap.items) { data = snap; window.data = data; }
          const mp = getBinderConfigsMap();
          delete mp[bName];
          saveBinderConfigsMap(mp);
          if ($('ownedBinder')?.value === bName) {
            $('ownedBinder').value = '';
            fullSetEnabled = false;
            if ($('fullSetToggleCheck')) $('fullSetToggleCheck').checked = false;
          }
          const remBinders = Array.isArray(data?.binders) ? data.binders : ['Principal'];
          window.__binderShelfMode = true;
          binderSpreadPage = 1;
          closeDel();
          renderAll();
          syncBinderSelectors();
          renderOwned();
          toast(purge
            ? `🗑 Classeur « ${bName} » et ses ${qtyTot} carte${qtyTot > 1 ? 's' : ''} supprimés.`
            : (qtyTot > 0
              ? `🗑 Classeur « ${bName} » supprimé (${qtyTot} carte${qtyTot > 1 ? 's' : ''} déplacée${qtyTot > 1 ? 's' : ''} dans Principal).`
              : `🗑 Classeur « ${bName} » supprimé.`));
        } catch (err) {
          toast('Erreur suppression classeur : ' + (err.message || err));
        } finally {
          if (btn) btn.disabled = false;
        }
      };
    }
  };
  window.openDeleteBinderModal = openDeleteBinderModal;

  const cfgMap = getBinderConfigsMap();
  const curSelectedBinder = $('ownedBinder')?.value || '';
  if ($('openBinderTitleLabel')) {
    $('openBinderTitleLabel').textContent = curSelectedBinder || 'Toutes mes cartes';
  }
  if ($('openBinderBackShelfBtn')) {
    $('openBinderBackShelfBtn').onclick = () => {
      window.__binderShelfMode = true;
      renderOwned();
    };
  }
  if ($('openBinderQuickAddBtn') && typeof window.openCreateBinderModal === 'function') {
    $('openBinderQuickAddBtn').onclick = window.openCreateBinderModal;
  }
  if ($('openBinderSearchToggleBtn')) {
    $('openBinderSearchToggleBtn').onclick = () => {
      const ws = $('openBinderWorkspace');
      if (!ws) return;
      const open = ws.classList.toggle('search-open');
      if (open) setTimeout(() => $('ownedSearch')?.focus(), 40);
    };
  }
  if ($('openBinderHeadFiltersBtn')) {
    $('openBinderHeadFiltersBtn').onclick = () => $('ownedFiltersToggleBtn')?.click();
  }
  const shelf = $('binderTabsShelf');
  if (shelf) {
    const curSel = curSelectedBinder;
    const countFor = bName => ownedItems
      .filter(c => !bName || (String(c.binder_tag || 'Principal').trim() || 'Principal') === bName)
      .reduce((s, c) => s + Math.max(1, Number(c.quantity || 1)), 0);

    const backShelfBtn = `<button type="button" class="ghost small" id="backToClosedShelfBtn" style="min-height:40px;font-weight:800;border-color:var(--accent);color:var(--accent)">← Mes Classeurs (${allTags.length})</button>`;

    const tabsHtml = allTags.map(b => {
      const isFs = Boolean(cfgMap[b]?.is_full_set);
      const delInline = b !== 'Principal'
        ? `<span data-del-binder-tab="${esc(b)}" role="button" tabindex="0" title="Supprimer le classeur « ${esc(b)} »" style="display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;margin-left:2px;font-size:11px;opacity:.75;color:var(--red);background:color-mix(in srgb,var(--red) 14%,transparent)">✕</span>`
        : '';
      return `<button type="button" class="binder-tab-btn${curSel === b ? ' active' : ''}" data-binder-tab="${esc(b)}"><span>${isFs ? '🎯' : '📚'} ${esc(b)}</span><span class="binder-tab-count mono">${countFor(b)}</span>${delInline}</button>`;
    }).join('');

    const manageBtns = (curSel && curSel !== 'Principal')
      ? `<button type="button" class="ghost small" id="renameActiveBinderBtn" style="min-height:40px;white-space:nowrap" title="Renommer « ${esc(curSel)} »">✎ Renommer</button>
         <button type="button" class="ghost danger small" id="deleteActiveBinderBtn" style="min-height:40px;white-space:nowrap;border-color:color-mix(in srgb,var(--red) 45%,var(--line));font-weight:800" title="Supprimer « ${esc(curSel)} »">🗑 Supprimer</button>`
      : '';

    shelf.innerHTML = `
      ${backShelfBtn}
      <button type="button" class="binder-tab-btn${!curSel ? ' active' : ''}" data-binder-tab=""><span>Toutes mes cartes</span><span class="binder-tab-count mono">${countFor('')}</span></button>
      ${tabsHtml}
      <button type="button" class="primary small" id="createNewBinderBtn" style="min-height:40px;white-space:nowrap;margin-left:auto;font-weight:800">+ Nouveau classeur</button>
      ${manageBtns}
    `;

    if ($('backToClosedShelfBtn')) {
      $('backToClosedShelfBtn').onclick = () => {
        window.__binderShelfMode = true;
        renderOwned();
      };
    }
    shelf.querySelectorAll('[data-del-binder-tab]').forEach(delEl => {
      delEl.onclick = ev => {
        ev.preventDefault();
        ev.stopPropagation();
        openDeleteBinderModal(delEl.dataset.delBinderTab);
      };
    });
    shelf.querySelectorAll('[data-binder-tab]').forEach(btn => {
      btn.onclick = () => {
        const picked = btn.dataset.binderTab || '';
        window.__binderShelfMode = false;
        if ($('ownedBinder')) $('ownedBinder').value = picked;
        const bCfg = picked ? cfgMap[picked] : null;
        if (bCfg && bCfg.is_full_set) {
          fullSetEnabled = true;
          if (bCfg.edition_key) fullSetSelectedKey = bCfg.edition_key;
          if ($('fullSetToggleCheck')) $('fullSetToggleCheck').checked = true;
        } else if (picked && bCfg && bCfg.is_full_set === false) {
          fullSetEnabled = false;
          if ($('fullSetToggleCheck')) $('fullSetToggleCheck').checked = false;
        }
        syncBinderSelectors();
        renderOwned();
      };
    });
    if ($('createNewBinderBtn')) $('createNewBinderBtn').onclick = openCreateBinderModal;
    if ($('shelfCreateBinderBtn')) $('shelfCreateBinderBtn').onclick = openCreateBinderModal;
    if ($('openAllBindersFlatBtn')) {
      $('openAllBindersFlatBtn').onclick = () => {
        window.__binderShelfMode = false;
        if ($('ownedBinder')) $('ownedBinder').value = '';
        fullSetEnabled = false;
        if ($('fullSetToggleCheck')) $('fullSetToggleCheck').checked = false;
        syncBinderSelectors();
        renderOwned();
      };
    }
    if ($('renameActiveBinderBtn')) {
      $('renameActiveBinderBtn').onclick = () => openRenameBinderModal($('ownedBinder')?.value || '');
    }
    if ($('deleteActiveBinderBtn')) {
      $('deleteActiveBinderBtn').onclick = () => openDeleteBinderModal($('ownedBinder')?.value || '');
    }
  }
}

document.querySelectorAll('#colChips button').forEach(b => b.onclick = () => {
  activeChip = b.dataset.chip;
  document.querySelectorAll('#colChips button').forEach(x => x.classList.toggle('active', x === b));
  renderOwned();
});
document.querySelectorAll('#colViewModes button').forEach(b => b.onclick = () => {
  activeColMode = b.dataset.colmode || 'binder';
  window.__binderShelfMode = false;
  binderSpreadPage = 1;
  document.querySelectorAll('#colViewModes button').forEach(x => x.classList.toggle('active', x === b));
  renderOwned();
});



function renderBinderSetsMode(root, list) {
  const groups = new Map();
  list.forEach(c => {
    const k = `${c.tcg || 'Pokemon'}::${c.set_name || 'Divers'}`;
    if (!groups.has(k)) groups.set(k, { tcg: c.tcg || 'Pokemon', set_name: c.set_name || 'Divers', cards: [], maxNum: 0 });
    const g = groups.get(k);
    g.cards.push(c);
    const m = String(c.card_num || '').match(/^(\d+)\s*\/\s*(\d+)/);
    if (m) g.maxNum = Math.max(g.maxNum, parseInt(m[2], 10));
    else {
      const m1 = String(c.card_num || '').match(/^(\d+)/);
      if (m1) g.maxNum = Math.max(g.maxNum, Math.min(250, parseInt(m1[1], 10)));
    }
  });
  root.classList.remove('gallery');
  if (!groups.size) {
    root.innerHTML = `<div class="panel" style="text-align:center;padding:28px"><h3>Aucune extension dans ce filtre.</h3></div>`;
    return;
  }
  root.innerHTML = Array.from(groups.values()).map(g => {
    const byNum = new Map();
    g.cards.forEach(c => {
      const m = String(c.card_num || '').match(/^0*(\d+)/);
      if (m) byNum.set(parseInt(m[1], 10), c);
    });
    const uniqueOwnedCnt = byNum.size || g.cards.length;
    const totalTarget = Math.max(g.maxNum || 0, uniqueOwnedCnt);
    const slotsToShow = Math.min(Math.max(totalTarget, 12), 36);
    const missing = Math.max(0, totalTarget - uniqueOwnedCnt);
    const pct = Math.min(100, Math.round(100 * uniqueOwnedCnt / Math.max(1, totalTarget)));
    const slots = [];
    for (let n = 1; n <= slotsToShow; n++) {
      const card = byNum.get(n);
      if (card) {
        slots.push(`<div class="sil-slot owned" data-open-eid="${card.entry_id}" title="${esc(card.full_name)}"><img src="${esc(getFallbackSvgForItem(card))}" data-setimg="${card.entry_id}" alt="${esc(card.full_name)}"></div>`);
      } else {
        const missQ = resolveMissingSlotQuote({ slotLabel: `#${n}`, numRaw: String(n) }, { tcg: g.tcg, set_name: g.set_name, year: '2024' }, []);
        slots.push(`<div class="sil-slot" role="button" tabindex="0" data-missing-game="${esc(g.tcg)}" data-missing-set="${esc(g.set_name)}" data-missing-num="${n}" data-missing-price="${missQ.price}" title="Ajouter la carte #${n} (${esc(g.set_name)}) · ~${fmtMoney(missQ.price)}" style="cursor:pointer"><strong>#${n}</strong><span class="mono" style="font-size:10px;color:var(--accent);font-weight:800">${missQ.isEstimate ? '~' : ''}${fmtMoney(missQ.price)}</span><span>+ Ajouter</span></div>`);
      }
    }
    const hasStd = g.cards.some(c => !c.finish || c.finish === 'standard' || c.finish === 'nonfoil');
    const hasHolo = g.cards.some(c => ['holo', 'foil', 'full_art', 'etched'].includes(c.finish));
    const hasRev = g.cards.some(c => c.finish === 'reverse');
    const hasGraded = g.cards.some(c => Boolean(c.grade_score));
    return `
      <div class="binder-set-card">
        <div class="spread wrap">
          <div>
            <span class="eyebrow">${esc(g.tcg)}</span>
            <h3>${esc(g.set_name)}</h3>
            <p class="small muted"><strong class="mono">${uniqueOwnedCnt} / ${totalTarget} cartes</strong> · ${missing > 0 ? `encore ${missing} carte(s) pour compléter l’édition` : 'Complétion atteinte !'}</p>
            <div class="master-pips" aria-label="Variantes Master Set">
              <span class="master-pip ${hasStd ? 'ok' : ''}">Std</span>
              <span class="master-pip ${hasHolo ? 'ok' : ''}">Holo / Alt</span>
              <span class="master-pip ${hasRev ? 'ok' : ''}">Reverse</span>
              <span class="master-pip ${hasGraded ? 'ok' : ''}">Notée 1–10</span>
            </div>
          </div>
          <span class="pill green mono">${pct} %</span>
        </div>
        <div class="bar"><span style="width:${pct}%"></span></div>
        <div class="sil-grid">${slots.join('')}</div>
      </div>`;
  }).join('');
  root.querySelectorAll('[data-open-eid]').forEach(el => el.onclick = () => openEditor((data.items || []).find(x => x.entry_id === Number(el.dataset.openEid))));
  root.querySelectorAll('[data-missing-num]').forEach(el => {
    const openPrefilled = () => openEditor({
      full_name: '',
      tcg: el.dataset.missingGame || 'Pokemon',
      set_name: el.dataset.missingSet || '',
      card_num: String(el.dataset.missingNum || ''),
      language: 'fr',
      finish: 'standard',
      quantity: 1,
      record_kind: 'collection'
    });
    el.onclick = openPrefilled;
    el.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openPrefilled(); } };
  });
  root.querySelectorAll('[data-setimg]').forEach(img => resolveImg(img, (data.items || []).find(x => x.entry_id === Number(img.dataset.setimg))));
}

function parseFullSetSlotSortKey(rawInput) {
  const raw = String(
    (rawInput && typeof rawInput === 'object')
      ? (rawInput.numRaw || rawInput.refCard?.card_num || rawInput.ownedCard?.card_num || rawInput.card_num || rawInput.slotLabel || '')
      : (rawInput || '')
  ).trim();
  const shortPart = raw.split('/')[0].replace(/^#/, '').trim();
  // 1. Numéro pur (ex: "1", "001", "12a", "199/165") -> tri strict 1, 2, 3...
  const mPure = shortPart.match(/^0*(\d{1,4})([A-Za-z]?)$/);
  if (mPure) {
    return { group: 0, prefix: '', num: parseInt(mPure[1], 10), suffix: mPure[2].toUpperCase(), raw };
  }
  // 2. Sous-séries numérotées (ex: TG01, GG12, SV001, RC10, H12, SH5)
  const mSub = shortPart.match(/^(TG|GG|SV|SH|RC)\s*-?\s*0*(\d{1,4})([A-Za-z]*)$/i);
  if (mSub) {
    return { group: 2, prefix: mSub[1].toUpperCase(), num: parseInt(mSub[2], 10), suffix: mSub[3].toUpperCase(), raw };
  }
  // 3. Code d'extension avec préfixe + numéro (ex: OP09-001, BT13-004, LOB-001, SOR-015, MEP-001)
  const mCode = shortPart.match(/^([A-Za-z]{1,6}\d{0,3})[\s\-_]*0*(\d{1,4})([A-Za-z0-9\-]*)$/);
  if (mCode) {
    return { group: 1, prefix: mCode[1].toUpperCase(), num: parseInt(mCode[2], 10), suffix: mCode[3].toUpperCase(), raw };
  }
  // 4. Autres / promos sans numéro principal exploitable
  const mAny = shortPart.match(/0*(\d{1,4})/);
  return { group: 3, prefix: shortPart.toUpperCase(), num: mAny ? parseInt(mAny[1], 10) : 999999, suffix: '', raw };
}

function compareFullSetSlots(a, b, primaryPrefix = '') {
  const ka = parseFullSetSlotSortKey(a);
  const kb = parseFullSetSlotSortKey(b);
  const effPref = String(primaryPrefix || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const tierOf = k => {
    if (k.group === 0) return 0; // Numéros principaux purs (#1, #2, #3...)
    if (k.group === 1 && (!effPref || k.prefix === effPref)) return 0; // Cartes principales de l'édition active (ex: OP09-001)
    if (k.group === 1) return 1; // Rééditions / SP issues d'un autre bloc (ex: OP04-119 dans OP09)
    return k.group;
  };
  const ta = tierOf(ka), tb = tierOf(kb);
  if (ta !== tb) return ta - tb;
  if (ka.prefix !== kb.prefix) {
    const pCmp = ka.prefix.localeCompare(kb.prefix);
    if (pCmp !== 0) return pCmp;
  }
  if (ka.num !== kb.num) return ka.num - kb.num;
  if (ka.suffix !== kb.suffix) return ka.suffix.localeCompare(kb.suffix);
  return ka.raw.localeCompare(kb.raw);
}

function resolveMissingSlotQuote(slot, activeSet, curatedPool) {
  const rc = slot?.refCard || null;
  const sc = slot?.synthArtCard || null;
  const explicitRaw = rc?.cur_eur ?? rc?.effective_price ?? rc?.price ?? rc?.display_eur ?? null;
  const explicitNum = explicitRaw != null ? Number(explicitRaw) : NaN;
  if (Number.isFinite(explicitNum) && explicitNum > 0) {
    return { price: Math.round(explicitNum * 100) / 100, isEstimate: false };
  }
  // Correspondance dans le référentiel curé (CURATED_MARKET_FALLBACK_SERIES)
  const pool = (Array.isArray(curatedPool) && curatedPool.length)
    ? curatedPool
    : (typeof CURATED_MARKET_FALLBACK_SERIES !== 'undefined' ? CURATED_MARKET_FALLBACK_SERIES : []).filter(x =>
        (x.product_kind || 'card') === 'card' && (!activeSet?.tcg || x.tcg === activeSet.tcg)
      );
  const slotNumNorm = _stripZeroCodeJs(slot?.numRaw || slot?.slotLabel || rc?.card_num || '');
  const slotNameNorm = normalize(rc?.full_name || '');
  const hit = pool.find(item => {
    const sNorm = normalize(item.set_name || '');
    const edNorm = normalize(activeSet?.set_name || '');
    const sameSet = !edNorm || !sNorm || sNorm.includes(edNorm) || edNorm.includes(sNorm);
    if (!sameSet) return false;
    if (slotNumNorm && _stripZeroCodeJs(item.card_num) === slotNumNorm) return true;
    if (slotNameNorm && normalize(item.full_name) === slotNameNorm) return true;
    return false;
  });
  if (hit && Number(hit.cur_eur) > 0) {
    return { price: Math.round(Number(hit.cur_eur) * 100) / 100, isEstimate: false };
  }
  if (sc && Number(sc.cur_eur) > 0 && Number(sc.cur_eur) !== 0.9 && Number(sc.cur_eur) !== 1.5) {
    return { price: Math.round(Number(sc.cur_eur) * 100) / 100, isEstimate: true };
  }
  // Estimation réaliste différenciée par rareté officielle, position dans le set & époque
  const rar = normalize(rc?.rarity || sc?.rarity || '');
  const yr = parseInt(activeSet?.year || '2024', 10) || 2024;
  const eraMult = yr <= 2003 ? 4.2 : (yr <= 2010 ? 2.1 : (yr <= 2016 ? 1.45 : 1.0));
  const seedStr = `${activeSet?.tcg || ''}|${activeSet?.set_name || ''}|${slot?.slotLabel || ''}|${rc?.full_name || ''}`;
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const jitter = ((h >>> 0) % 100) / 100; // [0, 0.99]
  let base = 0.85;
  if (/(manga|gold|hyper|special illustration|alternative|alt art|\bsir\b|\bsar\b|\bchr\b|\bcsr\b|\bsec\b|secret)/.test(rar)) {
    base = 24.0 + jitter * 28.0;
  } else if (/(illustration|full art|ultra|\bur\b|\bsr\b|\bir\b|\bar\b|galarian|trainer gallery|\bvmax\b|\bvstar\b|radiant|leader alt)/.test(rar)) {
    base = 5.5 + jitter * 9.5;
  } else if (/(double rare|\bex\b|\bgx\b|\bv\b|holo|promo|foil)/.test(rar)) {
    base = 1.65 + jitter * 2.85;
  } else if (/(rare|\br\b)/.test(rar)) {
    base = 0.75 + jitter * 1.15;
  } else if (/(peu commune|uncommon|\buc\b)/.test(rar)) {
    base = 0.35 + jitter * 0.45;
  } else if (/(commune|common|\bc\b)/.test(rar)) {
    base = 0.20 + jitter * 0.25;
  } else {
    const sk = parseFullSetSlotSortKey(slot);
    const total = Number(activeSet?.total || 0);
    if (total > 0 && sk.num > total) {
      base = 6.5 + jitter * 14.0;
    } else {
      base = 0.45 + jitter * 0.95;
    }
  }
  return { price: Math.max(0.20, Math.round(base * eraMult * 100) / 100), isEstimate: true };
}

function getFilteredOwnedList() {
  const q = normalize($('ownedSearch')?.value), g = $('ownedGame')?.value || '', l = $('ownedLang')?.value || '', b = $('ownedBinder')?.value || '', s = $('ownedSort')?.value || 'recent';
  let list = (data.items || []).filter(c => {
    const isSold = c.status === 'sold' || c.record_kind === 'sold';
    const isWatch = c.record_kind === 'watch' || c.status === 'watch';
    if (activeChip === 'sold') return isSold;
    if (isSold) return false;
    if (activeChip === 'watch') return isWatch;
    if (isWatch) return false;
    if (typeof window.isItemSealed === 'function' && window.isItemSealed(c)) return false;
    if (activeChip === 'graded' && !c.grade_score) return false;
    if (activeChip === 'duplicates' && Number(c.quantity || 1) <= 1) return false;
    if (activeChip === 'exceptionnel' && c.potential_index?.tier !== 'Exceptionnel') return false;
    if (activeChip === 'fort' && c.potential_index?.tier !== 'Fort') return false;
    if (activeChip === 'neg' && !(c.potential_index?.potential < 0 || c.potential_index?.tier === 'Baisse')) return false;
    const cBinder = String(c.binder_tag || 'Principal').trim() || 'Principal';
    return (!g || c.tcg === g) && (!l || c.language === l) && (!b || cBinder === b) &&
      (!q || smartMatchScore(`${c.tcg || ''} ${c.full_name || ''} ${c.set_name || ''} ${c.card_num || ''} ${c.rarity || ''} ${cBinder}`, q) > 0);
  });

  if (activeColMode === 'showcase' && activeChip !== 'sold') {
    list = list.filter(c => c.grade_score || (c.effective_price ?? 0) >= 20 || c.potential_index?.tier === 'Exceptionnel' || c.potential_index?.tier === 'Fort');
  }
  const cfgMap = typeof window.getBinderConfigsMap === 'function' ? window.getBinderConfigsMap() : {};
  const isFullSetBinderActive = Boolean(b && cfgMap[b]?.is_full_set);
  if (s === 'num' || (s === 'recent' && isFullSetBinderActive)) {
    list.sort((a, b2) => compareFullSetSlots(a, b2));
  }
  if (s === 'value') list.sort((a, b2) => (b2.line_total || 0) - (a.line_total || 0));
  if (s === 'pnl') list.sort((a, b2) => (cardPnlInfo(b2)?.diff ?? -999999) - (cardPnlInfo(a)?.diff ?? -999999));
  if (s === 'potential') list.sort((a, b2) => (b2.potential_index?.potential ?? -999) - (a.potential_index?.potential ?? -999));
  if (s === 'graded') list.sort((a, b2) => (b2.grade_score || 0) - (a.grade_score || 0));
  return list;
}

function resolveBinderWorldMeta(list) {
  const explicitGame = $('ownedGame')?.value || activeWorldKey || '';
  if (explicitGame) return universeMetaFor(explicitGame);
  const games = Array.from(new Set((list || []).map(c => c.tcg).filter(Boolean)));
  if (games.length === 1) return universeMetaFor(games[0]);
  return { key: '', slug: 'all', label: 'Multi-Univers (12)', sub: 'Album Collector Unifié', emblem: 'i-grid' };
}

let binderSpreadPage = 1;
let binderLastFilterSig = '';
const _binderBackdropCache = {};

function buildBinderPanoramicBackdropUri(worldSlug, pageSide) {
  const key = `${worldSlug || 'all'}:${pageSide || 'left'}`;
  if (_binderBackdropCache[key]) return _binderBackdropCache[key];
  const themes = {
    pokemon: {
      left: { bg1: '#0b4f7c', bg2: '#072442', accent: '#38bdf8', glow: '#bae6fd', bot: '#041426', kind: 'ocean' },
      right: { bg1: '#23492b', bg2: '#13261a', accent: '#6ee7b7', glow: '#f59e0b', bot: '#4a2511', kind: 'forest' }
    },
    op: {
      left: { bg1: '#0e5a8a', bg2: '#082c4e', accent: '#38bdf8', glow: '#fde68a', bot: '#041a33', kind: 'ocean' },
      right: { bg1: '#7c3f18', bg2: '#2d160b', accent: '#fbbf24', glow: '#38bdf8', bot: '#180c07', kind: 'cosmic' }
    },
    ygo: {
      left: { bg1: '#3b1c6e', bg2: '#180c34', accent: '#c084fc', glow: '#f59e0b', bot: '#0c061d', kind: 'cosmic' },
      right: { bg1: '#684514', bg2: '#271708', accent: '#fbbf24', glow: '#fde68a', bot: '#150c05', kind: 'cosmic' }
    },
    lorcana: {
      left: { bg1: '#1d2b64', bg2: '#0f163b', accent: '#818cf8', glow: '#fde68a', bot: '#080c24', kind: 'cosmic' },
      right: { bg1: '#31235c', bg2: '#140e2d', accent: '#a78bfa', glow: '#38bdf8', bot: '#0b081b', kind: 'forest' }
    },
    mtg: {
      left: { bg1: '#691b18', bg2: '#240b0c', accent: '#fb7185', glow: '#f59e0b', bot: '#130507', kind: 'cosmic' },
      right: { bg1: '#1d4d32', bg2: '#0c2317', accent: '#4ade80', glow: '#fde68a', bot: '#06150d', kind: 'forest' }
    },
    mlp: {
      left: { bg1: '#6b275b', bg2: '#29102d', accent: '#f472b6', glow: '#a78bfa', bot: '#16081c', kind: 'ocean' },
      right: { bg1: '#2e3875', bg2: '#171738', accent: '#c084fc', glow: '#f472b6', bot: '#0c0c24', kind: 'forest' }
    },
    swu: {
      left: { bg1: '#59161b', bg2: '#190b12', accent: '#f87171', glow: '#60a5fa', bot: '#0a070c', kind: 'cosmic' },
      right: { bg1: '#142c54', bg2: '#091429', accent: '#60a5fa', glow: '#f87171', bot: '#050914', kind: 'cosmic' }
    },
    altered: {
      left: { bg1: '#0f4c45', bg2: '#072426', accent: '#5eead4', glow: '#38bdf8', bot: '#041418', kind: 'ocean' },
      right: { bg1: '#1a4a2f', bg2: '#0b2217', accent: '#56d388', glow: '#a7f3d0', bot: '#05140d', kind: 'forest' }
    },
    dbs: {
      left: { bg1: '#7c2d12', bg2: '#2e1008', accent: '#fb923c', glow: '#fef08a', bot: '#1a0804', kind: 'cosmic' },
      right: { bg1: '#1e3a8a', bg2: '#0b1840', accent: '#60a5fa', glow: '#fb923c', bot: '#060d24', kind: 'cosmic' }
    },
    fab: {
      left: { bg1: '#6b1328', bg2: '#240711', accent: '#fb7185', glow: '#fbbf24', bot: '#130409', kind: 'cosmic' },
      right: { bg1: '#4d2b16', bg2: '#1c1009', accent: '#f59e0b', glow: '#fb7185', bot: '#0f0906', kind: 'forest' }
    },
    digimon: {
      left: { bg1: '#0c4a6e', bg2: '#071f36', accent: '#38bdf8', glow: '#a5f3fc', bot: '#04101f', kind: 'cosmic' },
      right: { bg1: '#164e63', bg2: '#08202c', accent: '#22d3ee', glow: '#fde047', bot: '#041219', kind: 'ocean' }
    },
    riftbound: {
      left: { bg1: '#1e3a8a', bg2: '#0b173d', accent: '#60a5fa', glow: '#fbbf24', bot: '#060d24', kind: 'cosmic' },
      right: { bg1: '#233b5c', bg2: '#0d192c', accent: '#38bdf8', glow: '#fcd34d', bot: '#070e1a', kind: 'forest' }
    },
    all: {
      left: { bg1: '#1b3d5c', bg2: '#0b192b', accent: '#60a5fa', glow: '#fbbf24', bot: '#060e18', kind: 'ocean' },
      right: { bg1: '#23422b', bg2: '#0f1c16', accent: '#DFA950', glow: '#6ee7b7', bot: '#18110c', kind: 'forest' }
    }
  };
  const pal = (themes[worldSlug] || themes.all)[pageSide === 'right' ? 'right' : 'left'];
  const motif = pal.kind === 'ocean'
    ? `<polygon points="120,0 260,0 380,840 20,840" fill="${pal.glow}" fill-opacity="0.14"/>
       <polygon points="340,0 470,0 590,840 280,840" fill="${pal.accent}" fill-opacity="0.10"/>
       <path d="M0,470 Q150,410 300,455 T600,430 L600,840 L0,840 Z" fill="${pal.accent}" fill-opacity="0.18"/>
       <path d="M0,590 Q180,520 340,585 T600,560 L600,840 L0,840 Z" fill="${pal.bot}" fill-opacity="0.68"/>
       <ellipse cx="300" cy="480" rx="165" ry="72" fill="${pal.glow}" fill-opacity="0.16"/>
       <circle cx="130" cy="240" r="14" fill="${pal.glow}" fill-opacity="0.24"/>
       <circle cx="445" cy="195" r="22" fill="${pal.glow}" fill-opacity="0.18"/>
       <circle cx="290" cy="310" r="9" fill="#ffffff" fill-opacity="0.28"/>`
    : (pal.kind === 'forest'
      ? `<polygon points="210,0 390,0 520,840 90,840" fill="${pal.glow}" fill-opacity="0.11"/>
         <path d="M0,0 L125,0 C110,280 95,520 155,840 L0,840 Z" fill="#07120c" fill-opacity="0.62"/>
         <path d="M475,0 L600,0 L600,840 L435,840 C495,510 500,260 475,0 Z" fill="#07120c" fill-opacity="0.62"/>
         <path d="M110,640 Q290,545 480,635 L600,680 L600,840 L0,840 Z" fill="${pal.bot}" fill-opacity="0.72"/>
         <ellipse cx="300" cy="295" rx="150" ry="150" fill="none" stroke="${pal.accent}" stroke-opacity="0.24" stroke-width="6"/>
         <circle cx="300" cy="295" r="9" fill="${pal.glow}" fill-opacity="0.75"/>
         <circle cx="220" cy="220" r="6" fill="${pal.accent}" fill-opacity="0.65"/>
         <circle cx="385" cy="340" r="7" fill="${pal.glow}" fill-opacity="0.62"/>`
      : `<circle cx="300" cy="380" r="215" fill="none" stroke="${pal.accent}" stroke-opacity="0.22" stroke-width="4" stroke-dasharray="14 8"/>
         <circle cx="300" cy="380" r="145" fill="${pal.glow}" fill-opacity="0.12" stroke="${pal.glow}" stroke-opacity="0.28" stroke-width="2"/>
         <polygon points="300,130 510,590 90,590" fill="none" stroke="${pal.accent}" stroke-opacity="0.22" stroke-width="3"/>
         <path d="M0,620 Q300,520 600,620 L600,840 L0,840 Z" fill="${pal.bot}" fill-opacity="0.78"/>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 840"><defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${pal.bg1}"/><stop offset="56%" stop-color="${pal.bg2}"/><stop offset="100%" stop-color="${pal.bot}"/></linearGradient></defs><rect width="600" height="840" fill="url(#bg)"/>${motif}</svg>`;
  const uri = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
  _binderBackdropCache[key] = uri;
  return uri;
}

function renderBinderSpreadMode(root, list, wMeta) {
  const slotsPerPage = 9;
  const slotsPerSpread = 18;
  const totalSpreads = Math.max(2, Math.ceil(Math.max(list.length, 1) / slotsPerSpread));
  binderSpreadPage = Math.max(1, Math.min(binderSpreadPage, totalSpreads));
  const offset = (binderSpreadPage - 1) * slotsPerSpread;
  const spreadCards = list.slice(offset, offset + slotsPerSpread);
  const totalCopies = list.reduce((s, c) => s + Math.max(1, Number(c.quantity || 1)), 0);

  const binderHeader = $('binderPhysicalHeader');
  if (binderHeader) {
    binderHeader.dataset.binderWorld = wMeta.slug || 'all';
    binderHeader.hidden = false;
    binderHeader.innerHTML = `
      <div class="flex" style="gap:8px;min-width:0;flex:1 1 180px">
        <span class="binder-spine-crest"><svg class="svg-ic"><use href="#${esc(wMeta.emblem || 'i-grid')}"/></svg></span>
        <div style="min-width:0">
          <strong style="display:block;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(wMeta.label)}</strong>
          <span class="small muted">${list.length} réf. · ${totalCopies} ex.</span>
        </div>
      </div>
      <div class="binder-pager-bar" aria-label="Navigation des pages du classeur">
        <button type="button" id="binderPagePrev" class="binder-pager-btn" title="Double-page précédente" ${binderSpreadPage <= 1 ? 'disabled' : ''}>‹</button>
        <span id="binderPageLabel" class="binder-pager-label mono">${binderSpreadPage} / ${totalSpreads}</span>
        <button type="button" id="binderPageNext" class="binder-pager-btn" title="Double-page suivante" ${binderSpreadPage >= totalSpreads ? 'disabled' : ''}>›</button>
      </div>
      <div class="flex" style="gap:6px;align-items:center">
        <span class="pill" style="font-size:11px;padding:2px 8px;border-color:var(--binder-accent,var(--accent));color:var(--binder-accent,var(--accent));font-weight:750">${list.length} réf.</span>
        ${($('ownedBinder')?.value && $('ownedBinder').value !== 'Principal')
          ? `<button type="button" class="ghost danger small" id="headerDeleteBinderBtn" style="min-height:28px;padding:2px 8px;font-size:11px;font-weight:750" title="Supprimer ce classeur">🗑</button>`
          : ''}
      </div>
    `;
    const goPage = p => { binderSpreadPage = p; renderOwned(); };
    if ($('binderPageFirst')) $('binderPageFirst').onclick = () => goPage(1);
    if ($('binderPagePrev')) $('binderPagePrev').onclick = () => goPage(Math.max(1, binderSpreadPage - 1));
    if ($('binderPageNext')) $('binderPageNext').onclick = () => goPage(Math.min(totalSpreads, binderSpreadPage + 1));
    if ($('binderPageLast')) $('binderPageLast').onclick = () => goPage(totalSpreads);
    if ($('headerDeleteBinderBtn')) $('headerDeleteBinderBtn').onclick = () => window.openDeleteBinderModal && window.openDeleteBinderModal($('ownedBinder')?.value);
  }

  const buildPageHtml = (pageSide, startIdx) => {
    const backdropUri = buildBinderPanoramicBackdropUri(wMeta.slug || 'all', pageSide);
    const pockets = [];
    for (let slot = 0; slot < slotsPerPage; slot++) {
      const row = Math.floor(slot / 3);
      const col = slot % 3;
      const spreadIdx = startIdx + slot;
      const c = spreadCards[spreadIdx];
      const bgStyle = `background-image:url('${backdropUri}');background-size:300% 300%;background-position:${col * 50}% ${row * 50}%`;
      if (c) {
        const val = c.effective_price ?? c.price;
        const fallbackSvg = getFallbackSvgForItem(c);
        const candHttps = !window.__TCG_STORE_ZERO_HOTLINK__ && [c.img, c.image_url, ...(c.image_urls || [])].find(u => typeof u === 'string' && u.startsWith('https://') && !u.endsWith('/logo.png'));
        const initialSrc = candHttps || fallbackSvg;
        const qty = Number(c.quantity || 1);
        const badges = [];
        if (qty > 1) badges.push(`<span class="tcg-binder-pocket-pill mono">×${qty}</span>`);
        if (c.grade_score) {
          badges.push(`<span class="tcg-binder-pocket-pill mono" style="border-color:#DFA950;color:#FDE68A">★ ${Number(c.grade_score).toFixed(1)}</span>`);
          const gv = c.grade_details && c.grade_details.valuation;
          const proj = gv && gv.projected_central_eur != null ? Number(gv.projected_central_eur) : null;
          const rawP = val != null ? Number(val) : null;
          if (proj != null && Number.isFinite(proj) && (rawP == null || proj > rawP * 1.10)) {
            badges.push(`<span class="tcg-binder-pocket-pill mono" style="border-color:#34D399;color:#A7F3D0">≈${fmtMoney(proj)} gradé</span>`);
          }
        }
        pockets.push(`
          <div class="tcg-binder-pocket filled" role="button" tabindex="0" data-binder-idx="${spreadIdx}" style="${bgStyle}" title="${esc(c.full_name)} · #${esc(c.card_num || '—')}">
            <img src="${esc(initialSrc)}" referrerpolicy="no-referrer" data-fallback="${esc(fallbackSvg)}" data-binder-lazy="${spreadIdx}" loading="lazy" decoding="async" alt="${esc(c.full_name)}">
            ${badges.length ? `<div class="tcg-binder-pocket-badges">${badges.join('')}</div>` : ''}
            <div class="tcg-binder-pocket-caption">
              <strong style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.full_name)}</strong>
              <span class="mono" style="color:#FDE68A">${val != null ? fmtMoney(val) : 'Archive'}</span> · <span>#${esc(c.card_num || '—')}</span>
            </div>
          </div>
        `);
      } else {
        pockets.push(`
          <div class="tcg-binder-pocket empty" role="button" tabindex="0" data-binder-empty="1" style="${bgStyle}" title="Emplacement libre — cliquer pour ajouter une carte">
            <div class="tcg-binder-empty-hint">+ Ajouter</div>
          </div>
        `);
      }
    }
    return `<div class="tcg-binder-page ${pageSide}-page">${pockets.join('')}</div>`;
  };

  root.innerHTML = `
    ${buildPageHtml('left', 0)}
    <div class="tcg-binder-center-spine" aria-hidden="true">
      <span class="tcg-binder-spine-ring"></span>
      <span class="tcg-binder-spine-ring"></span>
      <span class="tcg-binder-spine-ring"></span>
    </div>
    ${buildPageHtml('right', slotsPerPage)}
  `;

  root.querySelectorAll('[data-binder-lazy]').forEach(img => {
    const c = spreadCards[Number(img.dataset.binderLazy)];
    if (c) resolveImg(img, c);
  });
  root.querySelectorAll('[data-binder-idx]').forEach(el => {
    const c = spreadCards[Number(el.dataset.binderIdx)];
    if (!c) return;
    const open = () => openEditor(c);
    el.onclick = open;
    el.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } };
  });
  // Délégation stable sur root : les « + » des emplacements vides restent cliquables
  // après chaque re-rendu (innerHTML), changement de classeur ou renderAll().
  if (!root.__emptyAddDelegated) {
    root.__emptyAddDelegated = true;
    const emptySlotOf = ev => {
      const t = ev.target;
      const slot = t && t.closest ? t.closest('[data-binder-empty]') : null;
      return slot && root.contains(slot) ? slot : null;
    };
    root.addEventListener('click', ev => {
      if (!emptySlotOf(ev)) return;
      ev.preventDefault();
      openAddToBinderFlow();
    });
    root.addEventListener('keydown', ev => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      if (!emptySlotOf(ev)) return;
      ev.preventDefault();
      openAddToBinderFlow();
    });
  }
}

let ownedCatalogPinnedOpen = false;
let ownedCatalogDismissedSig = '';
let wishCatalogDismissedSig = '';
const quickPreviewRemoteCache = {};
const quickPreviewTimers = {};

let fullSetEnabled = false;
let fullSetFilterMode = 'all';
let fullSetSelectedKey = '';

function openScannerForSearchOrAdd(inputEl, afterQueryCallback) {
  if (window.TCGScan && typeof window.TCGScan.open === 'function') {
    window.TCGScan.open({
      defaultBinder: $('ownedBinder')?.value || 'Principal',
      onSelectQuery: qStr => {
        if (inputEl && qStr) {
          inputEl.value = qStr;
          if (typeof afterQueryCallback === 'function') afterQueryCallback(qStr);
        }
      }
    });
  } else {
    toast('Module Scanner en cours de chargement…');
  }
}

function redirectToFullCatalogue(qRaw, gameFilter, contextLabel, tradeSide) {
  window.__catalogTradeReturnSide = tradeSide || 'get';
  if ($('searchGame')) $('searchGame').value = gameFilter || 'Global';
  if ($('searchKind')) $('searchKind').value = 'all';
  if ($('query')) $('query').value = qRaw || '';
  navigate('search');
  if (qRaw && $('searchBtn')) {
    $('searchBtn').click();
    toast(`Catalogue complet ouvert pour « ${qRaw} » — ajoutez en 1 clic au Classeur, Wishlist ou Échange.`);
  } else if ($('query')) {
    $('query').focus();
  }
}

function renderUnifiedThreeCardPreview(opts) {
  const {
    box, qRaw, gameFilter, contextMode, pinnedOpen, dismissedSig, onDismiss, tradeSide
  } = opts;
  if (!box) return;
  const sig = `${contextMode}|${gameFilter || ''}|${normalize(qRaw || '')}`;
  const shouldShow = Boolean(pinnedOpen || (qRaw.length >= 2 && dismissedSig !== sig));
  if (!shouldShow) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }

  const ownedActive = (data?.items || []).filter(c => c.record_kind !== 'watch' && c.status !== 'sold');
  const countOwnedCopies = c => ownedActive
    .filter(o => o.tcg === c.tcg && normalize(o.full_name) === normalize(c.full_name) && (!c.card_num || !o.card_num || _stripZeroCodeJs(o.card_num) === _stripZeroCodeJs(c.card_num)))
    .reduce((s, o) => s + Math.max(1, Number(o.quantity || 1)), 0);

  const scored = [];
  const seen = new Set();
  const pushCand = (rawC, baseBonus = 0) => {
    const tcg = rawC.tcg || 'Pokemon';
    if (gameFilter && tcg !== gameFilter) return;
    if (contextMode === 'collection' && typeof window.isItemSealed === 'function' && window.isItemSealed(rawC)) return;
    const pk = rawC.product_kind || 'card';
    const key = `${tcg}|${normalize(rawC.full_name || '')}|${_stripZeroCodeJs(rawC.card_num || '')}|${pk}`;
    if (seen.has(key)) return;
    const hay = `${tcg} ${rawC.full_name || ''} ${rawC.set_name || ''} ${rawC.card_num || ''} ${rawC.rarity || ''}`;
    const sc = qRaw.length >= 2 ? smartMatchScore(hay, qRaw) : 50;
    if (sc <= 0) return;
    seen.add(key);
    const px = rawC.effective_price ?? rawC.cur_eur ?? rawC.price ?? null;
    scored.push({
      score: sc + baseBonus,
      card: {
        id: rawC.id || `quick:${tcg}:${rawC.card_num || scored.length}`,
        provider: rawC.provider || (tcg === 'Pokemon' ? 'tcgdex' : 'curated'),
        tcg,
        full_name: rawC.full_name || 'Carte',
        set_name: rawC.set_name || tcg,
        card_num: rawC.card_num || '—',
        rarity: rawC.rarity || '',
        language: rawC.language || ($('ownedLang')?.value || 'fr'),
        finish: rawC.finish || 'holo',
        product_kind: pk,
        img: window.__TCG_STORE_ZERO_HOTLINK__ ? '' : (rawC.img || rawC.image_url || ''),
        price: px,
        effective_price: px,
        binder_tag: $('ownedBinder')?.value || 'Principal'
      }
    });
  };

  if (typeof CURATED_MARKET_FALLBACK_SERIES !== 'undefined') {
    CURATED_MARKET_FALLBACK_SERIES.forEach(it => pushCand(it, 5));
  }
  const remCached = quickPreviewRemoteCache[sig];
  if (qRaw.length >= 2 && Array.isArray(remCached)) {
    remCached.forEach(rc => pushCand(rc, 2));
  }

  scored.sort((a, b) => b.score - a.score);
  const totalMatches = scored.length;
  // STRICT CAP AT 3 PREVIEW CARDS AS REQUESTED
  const previewCards = scored.slice(0, 3).map(x => x.card);
  const hasMoreThanThree = totalMatches > 3;

  if (qRaw.length >= 2 && !quickPreviewRemoteCache[sig]) {
    clearTimeout(quickPreviewTimers[contextMode]);
    quickPreviewTimers[contextMode] = setTimeout(async () => {
      try {
        const rem = await api('fast_card_lookup', qRaw);
        quickPreviewRemoteCache[sig] = Array.isArray(rem) ? rem : [];
        if (contextMode === 'collection') syncOwnedCatalogQuickPanel();
        else if (contextMode === 'wishlist') syncWishlistCatalogQuickPanel();
        else if (contextMode === 'trade') syncTradeCatalogQuickPanel();
      } catch (e) {
        quickPreviewRemoteCache[sig] = [];
      }
    }, 210);
  }

  box.hidden = false;
  const ctxTitle = contextMode === 'wishlist'
    ? 'Pré-résultat Catalogue (3 max) · Ajouter à ma Wishlist'
    : (contextMode === 'trade'
      ? `Pré-résultat Catalogue (3 max) · Ajouter à l’échange (${tradeSide === 'give' ? 'Lot cédé' : 'Lot reçu'})`
      : `Pré-résultat Catalogue (3 max) · Ajouter au classeur « ${esc($('ownedBinder')?.value || 'Principal')} »`);

  const subtitle = qRaw.length >= 2
    ? `${totalMatches} résultat(s) trouvé(s) pour « ${esc(qRaw)} » · Aperçu limité aux 3 meilleures correspondances`
    : 'Tapez un nom, un code (ex: luffy, op05-119, dracaufeu, elsa) ou scannez une carte :';

  const sealedQueryInBinder = Boolean(contextMode === 'collection' && !previewCards.length && qRaw.length >= 2 && typeof window.isItemSealed === 'function' && window.isItemSealed({ full_name: qRaw }));
  const emptyMsgHtml = sealedQueryInBinder
    ? `<div class="spread wrap" style="gap:8px;margin-top:8px;padding:10px 12px;border-radius:10px;border:1px solid var(--gold);background:color-mix(in srgb,var(--gold) 10%,var(--panel))"><span class="small">🔐 Les Displays et produits scellés sont gérés exclusivement dans votre <strong>Coffre-Fort Scellé</strong>.</span><button type="button" class="primary small" data-qp-vault="1" style="min-height:34px">Ouvrir le Coffre →</button></div>`
    : `<p class="small muted" style="margin-top:8px">Aucune correspondance immédiate pour « ${esc(qRaw)} ». Ouvrez le <strong>Catalogue complet →</strong> pour interroger toutes les éditions.</p>`;
  const cardsBlock = previewCards.length ? `<div class="classeur-cat-grid">
      ${previewCards.map((c, i) => {
        const fallbackSvg = getFallbackSvgForItem(c);
        const srcImg = (!window.__TCG_STORE_ZERO_HOTLINK__ && c.img && String(c.img).startsWith('https://')) ? wrapImgUrl(c.img) : fallbackSvg;
        const ownedQty = countOwnedCopies(c);
        const primaryAction = contextMode === 'wishlist'
          ? `<button type="button" class="primary small" data-qp-wish="${i}" style="padding:4px 8px;min-height:32px;font-size:11px">+ Wishlist</button>
             <button type="button" class="ghost small" data-qp-col="${i}" style="padding:4px 8px;min-height:32px;font-size:11px">+ Classeur</button>
             <button type="button" class="ghost small" data-qp-trade="${i}" style="padding:4px 8px;min-height:32px;font-size:11px">⇄ Échange</button>`
          : (contextMode === 'trade'
            ? `<button type="button" class="primary small" data-qp-trade="${i}" style="padding:4px 8px;min-height:32px;font-size:11px">⇄ ${tradeSide === 'give' ? '+ Je cède' : '+ Je reçois'}</button>
               <button type="button" class="ghost small" data-qp-col="${i}" style="padding:4px 8px;min-height:32px;font-size:11px">+ Classeur</button>
               <button type="button" class="ghost small" data-qp-wish="${i}" style="padding:4px 8px;min-height:32px;font-size:11px">+ Wishlist</button>`
            : `<button type="button" class="primary small" data-qp-col="${i}" style="padding:4px 8px;min-height:32px;font-size:11px">+ Classeur</button>
               <button type="button" class="ghost small" data-qp-wish="${i}" style="padding:4px 8px;min-height:32px;font-size:11px">+ Wishlist</button>
               <button type="button" class="ghost small" data-qp-trade="${i}" style="padding:4px 8px;min-height:32px;font-size:11px">⇄ Échange</button>`);
        return `<div class="classeur-cat-item">
          <img src="${esc(srcImg)}" data-cat-fb="${esc(fallbackSvg)}" alt="${esc(c.full_name)}">
          <div style="min-width:0;flex:1">
            <div style="font-weight:800;font-size:12.5px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(c.full_name)}">${esc(c.full_name)}</div>
            <div class="small muted" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.tcg)} · ${esc(c.set_name)} · #${esc(c.card_num || '—')}</div>
            <div class="flex wrap" style="gap:5px;margin-top:5px;align-items:center">
              <span class="mono small" style="font-weight:800;color:var(--accent)">${c.effective_price != null ? fmtMoney(c.effective_price) : 'Archive'}</span>
              ${ownedQty > 0 ? `<span class="pill gold" style="font-size:10px;padding:1px 6px">Déjà ×${ownedQty}</span>` : ''}
            </div>
            <div class="flex wrap" style="gap:5px;margin-top:6px">${primaryAction}</div>
          </div>
        </div>`;
      }).join('')}
    </div>` : emptyMsgHtml;
  box.innerHTML = `
    <div class="spread wrap" style="gap:8px">
      <div>
        <div class="flex wrap" style="gap:6px;align-items:center">
          <span class="pill green">PRÉ-RÉSULTAT · MAX 3 CARTES</span>
          <strong style="font-size:13.5px;color:var(--text)">${ctxTitle}</strong>
        </div>
        <div class="small muted" style="margin-top:2px">${subtitle}</div>
      </div>
      <div class="flex wrap" style="gap:6px">
        <button type="button" class="ghost small" data-qp-full="1" style="min-height:36px">Catalogue complet →</button>
        <button type="button" class="ghost small" data-qp-close="1" style="min-height:36px">Masquer ✕</button>
      </div>
    </div>
    ${cardsBlock}
    ${hasMoreThanThree ? `
      <div class="cat-more-redirect-bar">
        <div>
          <strong style="font-size:13px;color:var(--text)">${qRaw.length >= 2 ? `Plus de 3 cartes correspondent (${totalMatches} résultats trouvés)` : `Catalogue complet disponible (${totalMatches} références indexées)`}</strong>
          <div class="small muted">${qRaw.length >= 2 ? `Basculez vers le Catalogue complet pour voir les ${totalMatches} cartes et les ajouter à votre Classeur, Wishlist ou Échange.` : `Tapez un nom ci-dessus ou ouvrez le Catalogue complet pour parcourir toutes les cartes.`}</div>
        </div>
        <button type="button" class="primary small" data-qp-full="1" style="min-height:40px;font-weight:800">
          ${qRaw.length >= 2 ? `Voir les ${totalMatches} cartes au Catalogue complet →` : `Ouvrir le Catalogue complet →`}
        </button>
      </div>` : ''}
  `;
  box.querySelectorAll('[data-qp-vault]').forEach(btn => { btn.onclick = () => navigate('vault'); });

  box.querySelectorAll('img[data-cat-fb]').forEach(img => {
    img.onerror = () => { img.onerror = null; img.src = img.dataset.catFb; };
  });
  box.querySelectorAll('[data-qp-close]').forEach(btn => {
    btn.onclick = () => {
      if (typeof onDismiss === 'function') onDismiss(sig);
      box.hidden = true;
    };
  });
  box.querySelectorAll('[data-qp-full]').forEach(btn => {
    btn.onclick = () => redirectToFullCatalogue(qRaw, gameFilter, contextMode, tradeSide);
  });
  box.querySelectorAll('[data-qp-col]').forEach(btn => {
    btn.onclick = async () => {
      const c = previewCards[Number(btn.dataset.qpCol)];
      if (!c) return;
      btn.disabled = true;
      try {
        const isSealed = typeof window.isItemSealed === 'function' && window.isItemSealed(c);
        if (isSealed) {
          const vaultTag = window.VAULT_BINDER_TAG || 'Coffre-Fort';
          const snap = await api('quick_action_card', { ...c, product_kind: 'sealed', binder_tag: vaultTag, quantity: 1 }, 'collection');
          if (snap && snap.items) { data = snap; window.data = data; renderAll(); }
          toast(`🔐 « ${c.full_name} » sécurisé dans votre Coffre-Fort Scellé !`);
          return;
        }
        let targetBinder = $('ownedBinder')?.value || 'Principal';
        if (typeof window.tcgPickBinder === 'function') {
          const chosen = await window.tcgPickBinder(c, { title: 'Dans quel classeur ranger cette carte ?' });
          if (!chosen) return;
          targetBinder = chosen;
        }
        const snap = await api('quick_action_card', { ...c, binder_tag: targetBinder, quantity: 1 }, 'collection');
        if (snap && snap.items) { data = snap; window.data = data; renderAll(); }
        toast(`« ${c.full_name} » ajoutée au classeur « ${targetBinder} » !`);
      } catch (err) {
        toast('Erreur ajout : ' + (err.message || err));
      } finally {
        btn.disabled = false;
      }
    };
  });
  box.querySelectorAll('[data-qp-wish]').forEach(btn => {
    btn.onclick = async () => {
      const c = previewCards[Number(btn.dataset.qpWish)];
      if (!c) return;
      btn.disabled = true;
      try {
        const snap = await api('quick_action_card', { ...c, quantity: 1 }, 'watch');
        if (snap && snap.items) { data = snap; window.data = data; renderAll(); }
        toast(`« ${c.full_name} » ajoutée à votre Wishlist !`);
      } catch (err) {
        toast('Erreur ajout Wishlist : ' + (err.message || err));
      } finally {
        btn.disabled = false;
      }
    };
  });
  box.querySelectorAll('[data-qp-trade]').forEach(btn => {
    btn.onclick = () => {
      const c = previewCards[Number(btn.dataset.qpTrade)];
      if (!c || typeof window.addCardToTrade !== 'function') return;
      window.addCardToTrade(c, tradeSide || 'get', contextMode !== 'trade');
    };
  });
}

function syncOwnedCatalogQuickPanel() {
  renderUnifiedThreeCardPreview({
    box: $('ownedCatalogQuickPanel'),
    qRaw: String($('ownedSearch')?.value || '').trim(),
    gameFilter: $('ownedGame')?.value || '',
    contextMode: 'collection',
    pinnedOpen: ownedCatalogPinnedOpen,
    dismissedSig: ownedCatalogDismissedSig,
    onDismiss: sig => { ownedCatalogPinnedOpen = false; ownedCatalogDismissedSig = sig; },
    tradeSide: 'give'
  });
}

// Flux « Ajouter une carte » depuis un emplacement vide du classeur courant.
// Mobile : Bottom Sheet TCGUi à 3 choix (scanner / catalogue / manuel).
// Repli : le panneau catalogue rapide historique, avec la barre de recherche
// réellement visible (classe .search-open requise <= 760px).
function openAddToBinderFlow() {
  const binder = String($('ownedBinder')?.value || '').trim() || 'Principal';
  if (window.TCGUi && typeof window.TCGUi.openBottomSheet === 'function') {
    const tqIcon = n => (window.TCGUi ? window.TCGUi.icon(n) : '');
    const sheet = window.TCGUi.openBottomSheet({
      id: 'tcgBinderSlotActionSheet',
      eyebrow: 'CLASSEUR · ' + binder.toUpperCase(),
      title: 'Ajouter une pièce',
      maxWidth: '440px',
      bodyHtml: `
        <div style="display:flex;flex-direction:column;gap:8px">
          <button type="button" id="tqSlotScanBtn" class="tq-cta-primary">${tqIcon('scan')}<span>Scanner une carte</span><span class="small" style="display:block;font-weight:600;color:#CFE8F7">Photo → ajout direct dans « ${esc(binder)} »</span></button>
          <button type="button" id="tqSlotCatalogBtn" class="tq-btn-outlined">${tqIcon('search')}<span>Choisir au catalogue</span><span class="small muted" style="display:block;font-weight:600">Rechercher la carte exacte puis l'ajouter</span></button>
          <button type="button" id="tqSlotManualBtn" class="tq-btn-outlined">${tqIcon('plus')}<span>Saisie manuelle</span><span class="small muted" style="display:block;font-weight:600">Nom, édition et numéro à la main</span></button>
        </div>`
    });
    if (sheet && sheet.body) {
      const pick = id => sheet.body.querySelector('#' + id);
      if (pick('tqSlotScanBtn')) pick('tqSlotScanBtn').onclick = () => {
        sheet.close();
        if (window.TCGScan && typeof window.TCGScan.open === 'function') {
          window.TCGScan.open({ scanMode: 'solo', defaultBinder: binder });
        }
      };
      if (pick('tqSlotCatalogBtn')) pick('tqSlotCatalogBtn').onclick = () => {
        sheet.close();
        redirectToFullCatalogue('', $('ownedGame')?.value || 'Global', '', 'give');
      };
      if (pick('tqSlotManualBtn')) pick('tqSlotManualBtn').onclick = () => {
        sheet.close();
        openEditor({ provider: 'manual', tcg: 'Pokemon', language: 'fr', finish: 'standard', condition: 'Near Mint', quantity: 1, binder_tag: binder });
      };
    }
    return;
  }
  ownedCatalogPinnedOpen = true;
  ownedCatalogDismissedSig = '';
  syncOwnedCatalogQuickPanel();
  const ws = $('openBinderWorkspace');
  if (ws) ws.classList.add('search-open');
  const panel = $('ownedCatalogQuickPanel');
  if (panel && !panel.hidden) panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const inp = $('ownedSearch');
  if (inp && inp.offsetHeight > 0) setTimeout(() => inp.focus(), 60);
}


window.__fullSetLiveCardsCache = window.__fullSetLiveCardsCache || new Map();
window.__fullSetLoadingKeys = window.__fullSetLoadingKeys || new Set();

async function ensureFullSetEditionLoaded(activeSet) {
  if (!activeSet || !activeSet.key) return;
  if (!activeSet.tcgdex_path && (activeSet.tcg || 'Pokemon') === 'Pokemon' && typeof inferTcgdexPathForEdition === 'function') {
    activeSet.tcgdex_path = inferTcgdexPathForEdition(activeSet.tcg, activeSet.set_name, activeSet.code, '');
  }
  let gid = String(activeSet.group_id || '').trim();
  if (!gid && activeSet.tcgdex_path) {
    gid = 'TCGDEX-' + String(activeSet.tcgdex_path).split('/').pop();
    activeSet.group_id = gid;
  }
  if (!gid && !activeSet.set_name) return;
  if (window.__fullSetLiveCardsCache.has(activeSet.key) || window.__fullSetLoadingKeys.has(activeSet.key)) return;
  if (window.__TCG_STORE_ZERO_HOTLINK__ && gid.startsWith('TCGDEX-')) return;
  window.__fullSetLoadingKeys.add(activeSet.key);
  try {
    const job = await api('start_edition', activeSet.tcg || 'Pokemon', gid || activeSet.set_name, 'card', activeSet.set_name || '', activeSet.code || '');
    if (job) {
      for (let step = 0; step < 40; step++) {
        const r = await api('poll_job', job);
        const partialCards = (r && r.result && Array.isArray(r.result.cards)) ? r.result.cards : [];
        if (partialCards.length > 0 || (r && (r.done || r.status === 'done'))) {
          window.__fullSetLiveCardsCache.set(activeSet.key, partialCards);
          if (partialCards.length && !(r && r.done)) {
            api('cancel_job', job).catch(() => {});
          }
          const colSec = document.querySelector('[data-view="collection"]');
          if (partialCards.length && fullSetEnabled && (!colSec || !colSec.hidden)) {
            renderOwned();
          }
          break;
        }
        await new Promise(res => setTimeout(res, 220));
      }
    }
  } catch (e) {
    window.__fullSetLiveCardsCache.set(activeSet.key, []);
  } finally {
    window.__fullSetLoadingKeys.delete(activeSet.key);
  }
}

function collectFullSetCandidates(ownedList) {
  const map = new Map();
  const curatedEds = typeof CURATED_EDITIONS_FALLBACK !== 'undefined' ? CURATED_EDITIONS_FALLBACK : [];
  const enrichFromCurated = (g, setName, curObj) => {
    if (curObj.group_id && (curObj.tcgdex_path || g !== 'Pokemon')) return;
    const sn = normalize(setName);
    if (!sn) return;
    const match = curatedEds.find(ed => {
      if (ed.game !== g) return false;
      const en = normalize(ed.name);
      const tail = normalize(ed.name.split('-').pop() || '').trim();
      return en === sn || (sn.length >= 4 && (en.endsWith(sn) || en.includes(sn))) || (tail.length >= 4 && tail === sn);
    });
    if (match) {
      if (!curObj.group_id && match.group_id) curObj.group_id = match.group_id;
      if (!curObj.tcgdex_path && match.tcgdex_path) curObj.tcgdex_path = match.tcgdex_path;
      if (!curObj.code && match.code) curObj.code = match.code;
      if (match.card_total && Number(match.card_total) > curObj.total) curObj.total = Number(match.card_total);
    }
  };
  const addSet = (tcg, setName, totalHint, meta = {}) => {
    if (!setName || setName === 'Divers') return;
    const g = tcg || 'Pokemon';
    const key = `${g}::${setName}`;
    if (!map.has(key)) {
      const obj = {
        key,
        tcg: g,
        set_name: setName,
        total: Number(totalHint || 0),
        group_id: meta.group_id || '',
        code: meta.code || '',
        year: meta.year || '',
        date: meta.date || '',
        tcgdex_path: meta.tcgdex_path || ''
      };
      enrichFromCurated(g, setName, obj);
      map.set(key, obj);
    } else {
      const cur = map.get(key);
      if (totalHint && Number(totalHint) > cur.total) cur.total = Number(totalHint);
      if (meta.group_id && !cur.group_id) cur.group_id = meta.group_id;
      if (meta.code && !cur.code) cur.code = meta.code;
      if (meta.year && !cur.year) cur.year = meta.year;
      if (meta.tcgdex_path && !cur.tcgdex_path) cur.tcgdex_path = meta.tcgdex_path;
      enrichFromCurated(g, setName, cur);
    }
  };
  curatedEds.forEach(ed => addSet(ed.game, ed.name, ed.card_total || 0, ed));
  if (typeof cachedEditions !== 'undefined' && Array.isArray(cachedEditions)) {
    cachedEditions.forEach(ed => addSet(ed.game, ed.name, ed.card_total || 0, ed));
  }
  const cfgMap = typeof window.getBinderConfigsMap === 'function' ? window.getBinderConfigsMap() : {};
  Object.values(cfgMap || {}).forEach(cfg => {
    if (cfg && cfg.is_full_set && cfg.edition_name) {
      addSet(cfg.tcg || 'Pokemon', cfg.edition_name, cfg.card_total || 120, cfg);
    }
  });
  (ownedList || []).forEach(c => {
    const m = String(c.card_num || '').match(/\/\s*0*(\d{1,3})/);
    addSet(c.tcg || 'Pokemon', c.set_name || '', m ? parseInt(m[1], 10) : 0);
  });
  return Array.from(map.values());
}

function renderFullSetChecklistMode(root, allOwnedActive) {
  const sel = $('fullSetEditionSelect');
  const summaryBox = $('fullSetSummaryBanner');
  const binderVal = $('ownedBinder')?.value || '';
  const scopedOwned = binderVal
    ? allOwnedActive.filter(c => (String(c.binder_tag || 'Principal').trim() || 'Principal') === binderVal)
    : allOwnedActive;

  const setOptions = collectFullSetCandidates(scopedOwned.length ? scopedOwned : allOwnedActive);
  if (!setOptions.length) {
    if (summaryBox) summaryBox.hidden = true;
    root.innerHTML = `<div class="panel" style="padding:24px;text-align:center"><h3>Aucune édition disponible pour le Full Set.</h3></div>`;
    return;
  }
  if (sel) {
    const curVal = fullSetSelectedKey || sel.value;
    sel.innerHTML = setOptions.map(s => `<option value="${esc(s.key)}">${esc(s.tcg)} — ${esc(s.set_name)}${s.total ? ` (${s.total} cartes)` : ''}</option>`).join('');
    if (curVal && setOptions.some(s => s.key === curVal)) sel.value = curVal;
    fullSetSelectedKey = sel.value;
  }
  const activeSet = setOptions.find(s => s.key === fullSetSelectedKey) || setOptions[0];
  const setNorm = normalize(activeSet.set_name);
  const setTail = normalize(activeSet.set_name.split('-').pop() || '').trim();

  const matchesSet = (c) => {
    if ((c.tcg || 'Pokemon') !== activeSet.tcg) return false;
    const cs = normalize(c.set_name || '');
    return cs === setNorm || (setNorm.length >= 4 && (cs.includes(setNorm) || setNorm.includes(cs))) || (setTail.length >= 3 && cs.includes(setTail));
  };

  ensureFullSetEditionLoaded(activeSet);
  const liveLoadedCards = window.__fullSetLiveCardsCache?.get(activeSet.key) || [];
  const curatedMatched = (typeof CURATED_MARKET_FALLBACK_SERIES !== 'undefined' ? CURATED_MARKET_FALLBACK_SERIES : [])
    .filter(c => (c.product_kind || 'card') === 'card' && matchesSet(c));
  const catalogSetCards = liveLoadedCards.length ? liveLoadedCards : curatedMatched;
  if (typeof window.syncFullSetInlineCombobox === 'function') {
    window.syncFullSetInlineCombobox(setOptions, activeSet);
  }
  const ownedInSet = scopedOwned.filter(c => !(typeof window.isItemSealed === 'function' && window.isItemSealed(c)) && matchesSet(c));

  // Build checklist slots:
  // 1) If live edition cards are loaded from TCGdex / TCGCSV (`liveLoadedCards.length > 0`), render the EXACT full official set list (all 295 cards, GG/TG, promos, exact names & art)!
  // 2) Otherwise (while loading or offline), build deterministic slots with exact 3-digit padded / unpadded URLs.
  const slots = [];
  const usedOwnedIds = new Set();
  const isCodeBased = catalogSetCards.some(c => /^[A-Za-z]{2,4}\d{0,2}-/.test(String(c.card_num || ''))) && !ownedInSet.some(c => /^\d+\s*\//.test(String(c.card_num || '')));

  if (liveLoadedCards.length > 0) {
    const sortedLive = [...liveLoadedCards].sort((a, b) => compareFullSetSlots(a, b));
    sortedLive.forEach((catC, idxC) => {
      const rawNum = String(catC.card_num || (idxC + 1));
      const shortNum = rawNum.split('/')[0].trim();
      const numInt = /^\d+$/.test(shortNum) ? parseInt(shortNum, 10) : null;
      const ownMatch = ownedInSet.find(o => {
        if (usedOwnedIds.has(o.entry_id)) return false;
        const oShort = String(o.card_num || '').split('/')[0].trim();
        if (numInt !== null && /^\d+$/.test(oShort) && parseInt(oShort, 10) === numInt) return true;
        if (_stripZeroCodeJs(o.card_num) && _stripZeroCodeJs(o.card_num) === _stripZeroCodeJs(rawNum)) return true;
        return normalize(o.full_name) === normalize(catC.full_name);
      });
      if (ownMatch) usedOwnedIds.add(ownMatch.entry_id);
      const dispLabel = /^\d+$/.test(shortNum) ? `#${shortNum.padStart(3, '0')}` : shortNum;
      slots.push({
        slotLabel: dispLabel,
        numRaw: rawNum,
        ownedCard: ownMatch || null,
        refCard: catC
      });
    });
  } else if (isCodeBased && catalogSetCards.length >= 4) {
    // Code-based TCG set (One Piece, Yu-Gi-Oh!, MTG, SWU, etc.) + numbered filler up to set total
    const mOpSet = activeSet.set_name.match(/(OP|EB|PRB|ST)-?(\d{2})/i);
    let setPrefix = mOpSet ? `${mOpSet[1].toUpperCase()}${mOpSet[2]}` : '';
    if (!setPrefix) {
      const firstPref = catalogSetCards.map(c => String(c.card_num || '').match(/^([A-Za-z]{2,5}\d{0,2})-0*\d+/)).find(Boolean);
      if (firstPref) setPrefix = firstPref[1].toUpperCase();
    }
    const usedNumbers = new Set();
    catalogSetCards.forEach(catC => {
      const ownMatch = ownedInSet.find(o => !usedOwnedIds.has(o.entry_id) && (_stripZeroCodeJs(o.card_num) === _stripZeroCodeJs(catC.card_num) || normalize(o.full_name) === normalize(catC.full_name)));
      if (ownMatch) usedOwnedIds.add(ownMatch.entry_id);
      const sk = parseFullSetSlotSortKey(catC);
      if (Number.isFinite(sk.num) && sk.num < 999999) usedNumbers.add(`${sk.prefix}:${sk.num}`);
      slots.push({
        slotLabel: catC.card_num,
        numRaw: catC.card_num,
        ownedCard: ownMatch || null,
        refCard: catC
      });
    });
    const targetTot = Math.min(activeSet.total || 60, Math.max(catalogSetCards.length + 12, 36));
    for (let n = 1; slots.length < targetTot && n <= 400; n++) {
      const codeNum = String(n).padStart(3, '0');
      const keyCheck = `${setPrefix}:${n}`;
      if (usedNumbers.has(keyCheck) || slots.some(s => parseFullSetSlotSortKey(s).num === n)) continue;
      usedNumbers.add(keyCheck);
      const ownMatch = ownedInSet.find(o => !usedOwnedIds.has(o.entry_id) && parseFullSetSlotSortKey(o).num === n);
      if (ownMatch) usedOwnedIds.add(ownMatch.entry_id);
      const fullOpCode = setPrefix ? `${setPrefix}-${codeNum}` : `#${codeNum}`;
      const opSynthImg = mOpSet ? `https://en.onepiece-cardgame.com/images/cardlist/card/${fullOpCode}.png` : '';
      slots.push({
        slotLabel: fullOpCode,
        numRaw: fullOpCode,
        ownedCard: ownMatch || null,
        refCard: null,
        synthArtCard: { tcg: activeSet.tcg, full_name: `${activeSet.set_name} ${fullOpCode}`, set_name: activeSet.set_name, card_num: fullOpCode, img: opSynthImg }
      });
    }
  } else {
    const maxTotal = Math.min(400, Math.max(activeSet.total || 0, 24, ...ownedInSet.map(o => {
      const m = String(o.card_num || '').match(/^0*(\d+)/);
      return m ? parseInt(m[1], 10) : 0;
    })));
    const catByNum = new Map();
    const extraCatCards = [];
    catalogSetCards.forEach(cc => {
      const m = String(cc.card_num || '').match(/^0*(\d+)/);
      if (m) {
        const idxN = parseInt(m[1], 10);
        if (idxN >= 1 && idxN <= maxTotal && !catByNum.has(idxN)) catByNum.set(idxN, cc);
        else extraCatCards.push(cc);
      } else {
        extraCatCards.push(cc);
      }
    });
    const ownByNum = new Map();
    ownedInSet.forEach(oc => {
      const m = String(oc.card_num || '').match(/^0*(\d+)/);
      if (m) {
        const idxN = parseInt(m[1], 10);
        if (idxN >= 1 && idxN <= maxTotal && !ownByNum.has(idxN)) ownByNum.set(idxN, oc);
      }
    });
    for (let n = 1; n <= maxTotal; n++) {
      const numStr = `${String(n).padStart(3, '0')}/${maxTotal}`;
      let synthPokeImg = '';
      if (activeSet.tcg === 'Pokemon') {
        let tPath = activeSet.tcgdex_path || '';
        if (!tPath) {
          const snLow = activeSet.set_name.toLowerCase();
          const pkMap = [
            ['transcendants', 'me/me02.5'], ['flammes fantasmagoriques', 'me/me02'], ['méga-évolution', 'me/me01'],
            ['prismat', 'sv/sv08.5'], ['étincelles', 'sv/sv08'], ['fable', 'sv/sv06.5'],
            ['mascarade', 'sv/sv06'], ['forces temporelles', 'sv/sv05'], ['destinées de paldea', 'sv/sv04.5'],
            ['faille paradoxe', 'sv/sv04'], ['151', 'sv/sv03.5'], ['flammes obsidiennes', 'sv/sv03'],
            ['évolutions à paldea', 'sv/sv02'], ['zénith', 'swsh/swsh12.5'], ['tempête argentée', 'swsh/swsh12'],
            ['origine perdue', 'swsh/swsh11'], ['poing de fusion', 'swsh/swsh8'], ['évolution céleste', 'swsh/swsh7']
          ];
          const hit = pkMap.find(([kw]) => snLow.includes(kw));
          if (hit) tPath = hit[1];
        }
        if (tPath) {
          const usePad3 = /^(sv|me)\//.test(tPath);
          const idSeg = usePad3 ? String(n).padStart(3, '0') : String(n);
          synthPokeImg = `https://assets.tcgdex.net/fr/${tPath}/${idSeg}/high.webp`;
        }
      }
      const ownCard = ownByNum.get(n) || null;
      if (ownCard) usedOwnedIds.add(ownCard.entry_id);
      slots.push({
        slotLabel: `#${String(n).padStart(3, '0')}`,
        numRaw: numStr,
        ownedCard: ownCard,
        refCard: catByNum.get(n) || null,
        synthArtCard: { tcg: activeSet.tcg, full_name: `${activeSet.set_name} #${String(n).padStart(3, '0')}`, set_name: activeSet.set_name, card_num: numStr, img: synthPokeImg }
      });
    }
    extraCatCards.forEach(cc => {
      const ownMatch = ownedInSet.find(o => !usedOwnedIds.has(o.entry_id) && (_stripZeroCodeJs(o.card_num) === _stripZeroCodeJs(cc.card_num) || normalize(o.full_name) === normalize(cc.full_name)));
      if (ownMatch) usedOwnedIds.add(ownMatch.entry_id);
      slots.push({
        slotLabel: cc.card_num || 'Promo',
        numRaw: cc.card_num || '',
        ownedCard: ownMatch || null,
        refCard: cc
      });
    });
  }

  // Tri canonique strict du numéro 1 au dernier dans tous les cas
  const activeCodePref = (() => {
    const mOp = String(activeSet.set_name || '').match(/(OP|EB|PRB|ST)-?(\d{2})/i);
    if (mOp) return `${mOp[1].toUpperCase()}${mOp[2]}`;
    return String(activeSet.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  })();
  slots.sort((a, b) => compareFullSetSlots(a, b, activeCodePref));
  // Pré-calcul du tarif exact ou estimé pour chaque emplacement
  slots.forEach(s => {
    s._quote = resolveMissingSlotQuote(s, activeSet, curatedMatched);
  });

  const ownedSlotsCount = slots.filter(s => Boolean(s.ownedCard)).length;
  const missingSlotsCount = slots.length - ownedSlotsCount;
  const pct = Math.min(100, Math.round((100 * ownedSlotsCount) / Math.max(1, slots.length)));

  if (summaryBox) {
    summaryBox.hidden = false;
    summaryBox.innerHTML = `
      <div class="spread wrap" style="gap:10px">
        <div>
          <span class="eyebrow" style="color:var(--patina)">PROGRESSION FULL SET · ${esc(activeSet.tcg.toUpperCase())}</span>
          <h3 style="margin:2px 0;color:var(--text)">${esc(activeSet.set_name)}${binderVal ? ` · Classeur « ${esc(binderVal)} »` : ''}</h3>
        </div>
        <div class="flex wrap" style="gap:6px">
          <span class="pill green mono">✓ Possédées : ${ownedSlotsCount}</span>
          <span class="pill amber mono">Manquantes : ${missingSlotsCount}</span>
          <span class="pill mono">${pct} % complété</span>
        </div>
      </div>
      <div class="bar" style="margin:8px 0 0;height:9px"><span style="width:${pct}%;background:linear-gradient(90deg,var(--patina),var(--accent))"></span></div>
      ${(() => {
        const missingOnly = slots.filter(s => !s.ownedCard);
        if (!missingOnly.length) return `<div class="pill green" style="margin-top:8px">🏆 Félicitations : votre Full Set est 100 % complet !</div>`;
        const slotEur = s => Number(s.refCard?.cur_eur ?? s.refCard?.effective_price ?? s.refCard?.price ?? s.synthArtCard?.cur_eur ?? 1.20) || 1.20;
        const quickSlots = missingOnly.filter(s => slotEur(s) <= 3.0);
        const midSlots = missingOnly.filter(s => slotEur(s) > 3.0 && slotEur(s) <= 25.0);
        const grailSlots = missingOnly.filter(s => slotEur(s) > 25.0);
        const quickSum = quickSlots.reduce((acc, s) => acc + slotEur(s), 0);
        const curPlan = window.__fsSmartBucket || 'all';
        return `
          <div class="fs-smart-plan-bar" role="group" aria-label="Plan de complétion malin">
            <span class="small muted" style="align-self:center;font-weight:750;margin-right:2px">🎯 Plan malin :</span>
            <button type="button" class="fs-plan-chip${curPlan === 'all' ? ' active' : ''}" data-fs-plan="all">Tout afficher (${slots.length})</button>
            <button type="button" class="fs-plan-chip${curPlan === 'quick' ? ' active' : ''}" data-fs-plan="quick">💚 Finir vite ≤ 3 € (${quickSlots.length} c. · ~${fmtMoney(quickSum)})</button>
            ${midSlots.length ? `<button type="button" class="fs-plan-chip${curPlan === 'mid' ? ' active' : ''}" data-fs-plan="mid">⚡ Milieu 3–25 € (${midSlots.length})</button>` : ''}
            ${grailSlots.length ? `<button type="button" class="fs-plan-chip${curPlan === 'grail' ? ' active' : ''}" data-fs-plan="grail">👑 Graals &gt; 25 € (${grailSlots.length})</button>` : ''}
          </div>`;
      })()}
    `;
    summaryBox.querySelectorAll('[data-fs-plan]').forEach(btn => {
      btn.onclick = () => {
        window.__fsSmartBucket = btn.dataset.fsPlan || 'all';
        renderOwned();
      };
    });
  }

  const _slotPrice = s => Number(s._quote?.price ?? s.refCard?.cur_eur ?? s.refCard?.effective_price ?? s.refCard?.price ?? s.synthArtCard?.cur_eur ?? 1.20) || 1.20;
  let visibleSlots = slots;
  if (fullSetFilterMode === 'owned') visibleSlots = slots.filter(s => Boolean(s.ownedCard));
  else if (fullSetFilterMode === 'missing') visibleSlots = slots.filter(s => !s.ownedCard);
  if (window.__fsSmartBucket === 'quick') visibleSlots = visibleSlots.filter(s => !s.ownedCard && _slotPrice(s) <= 3.0);
  else if (window.__fsSmartBucket === 'mid') visibleSlots = visibleSlots.filter(s => !s.ownedCard && _slotPrice(s) > 3.0 && _slotPrice(s) <= 25.0);
  else if (window.__fsSmartBucket === 'grail') visibleSlots = visibleSlots.filter(s => !s.ownedCard && _slotPrice(s) > 25.0);

  const qSearch = String($('ownedSearch')?.value || '').trim();
  if (qSearch) {
    visibleSlots = visibleSlots.filter(s => {
      const nm = s.ownedCard?.full_name || s.refCard?.full_name || `Carte ${s.slotLabel}`;
      return smartMatchScore(`${nm} ${s.slotLabel} ${activeSet.set_name}`, qSearch) > 0;
    });
  }

  if (!visibleSlots.length) {
    root.className = 'fullset-grid';
    if ($('binderPhysicalHeader')) $('binderPhysicalHeader').hidden = true;
    root.innerHTML = `<div class="panel" style="grid-column:1/-1;text-align:center;padding:24px"><h3 style="color:var(--text)">Aucune carte dans ce filtre Full Set.</h3></div>`;
    return;
  }

  const buildMissingPayload = (s) => {
    const rc = s.refCard;
    const sc = s.synthArtCard;
    const cleanNum = rc?.card_num || s.numRaw || String(s.slotLabel || '').replace(/^#/, '');
    const bestName = rc?.full_name || sc?.full_name || `${activeSet.set_name} — Carte ${s.slotLabel}`;
    const bestPrice = _slotPrice(s);
    const bestImg = rc?.img || rc?.image_url || sc?.img || '';
    return {
      tcg: activeSet.tcg || 'Pokemon',
      full_name: bestName,
      set_name: activeSet.set_name,
      card_num: cleanNum,
      rarity: rc?.rarity || 'Full Set',
      language: rc?.language || 'fr',
      finish: rc?.finish || 'normal',
      product_kind: 'card',
      price: bestPrice,
      effective_price: bestPrice,
      img: bestImg,
      image_url: bestImg,
      binder_tag: binderVal || 'Principal',
      quantity: 1
    };
  };

  const wMeta = universeMetaFor(activeSet.tcg || 'Pokemon');
  const binderHeader = $('binderPhysicalHeader');
  const wsEl = $('openBinderWorkspace');
  if (wsEl) wsEl.dataset.fullsetOn = '1';

  // === MODE 1 (DÉFAUT) : POCHETTES PHYSIQUES (1 page 3x3 sur mobile, double-page sur desktop) ===
  if (activeColMode !== 'showcase') {
    const isMobFs = window.matchMedia && window.matchMedia('(max-width:760px)').matches;
    const slotsPerPage = 9;
    const slotsPerSpread = isMobFs ? 9 : 18;
    const totalSpreads = Math.max(1, Math.ceil(visibleSlots.length / slotsPerSpread));
    binderSpreadPage = Math.max(1, Math.min(binderSpreadPage, totalSpreads));
    const offset = (binderSpreadPage - 1) * slotsPerSpread;
    const spreadSlots = visibleSlots.slice(offset, offset + slotsPerSpread);

    root.className = 'gallery binder-sheet';
    root.dataset.binderWorld = wMeta.slug || 'all';

    if (binderHeader) {
      binderHeader.dataset.binderWorld = wMeta.slug || 'all';
      binderHeader.hidden = false;
      binderHeader.innerHTML = `
        <div class="flex" style="gap:8px;min-width:0;flex:1 1 200px">
          <span class="binder-spine-crest"><svg class="svg-ic"><use href="#${esc(wMeta.emblem || 'i-grid')}"/></svg></span>
          <div style="min-width:0">
            <strong style="display:block;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(activeSet.set_name)}</strong>
            <span class="small muted">${ownedSlotsCount}/${slots.length} · ${pct} %</span>
          </div>
        </div>
        <div class="binder-pager-bar" aria-label="Navigation des pages du classeur Full Set">
          <button type="button" id="binderPagePrev" class="binder-pager-btn" title="Double-page précédente" ${binderSpreadPage <= 1 ? 'disabled' : ''}>‹</button>
          <span id="binderPageLabel" class="binder-pager-label mono">${binderSpreadPage} / ${totalSpreads}</span>
          <button type="button" id="binderPageNext" class="binder-pager-btn" title="Double-page suivante" ${binderSpreadPage >= totalSpreads ? 'disabled' : ''}>›</button>
        </div>
        <div class="flex" style="gap:6px;align-items:center">
          <span class="pill green mono" style="font-size:11px;padding:2px 7px">✓ ${ownedSlotsCount}</span>
          <span class="pill amber mono" style="font-size:11px;padding:2px 7px">${missingSlotsCount} manq.</span>
          ${(binderVal && binderVal !== 'Principal')
            ? `<button type="button" class="ghost danger small" id="fsHeaderDeleteBinderBtn" style="min-height:28px;padding:2px 8px;font-size:11px;font-weight:750" title="Supprimer ce classeur">🗑</button>`
            : ''}
        </div>
      `;
      const goFsPage = p => { binderSpreadPage = p; renderOwned(); };
      if ($('binderPageFirst')) $('binderPageFirst').onclick = () => goFsPage(1);
      if ($('binderPagePrev')) $('binderPagePrev').onclick = () => goFsPage(Math.max(1, binderSpreadPage - 1));
      if ($('binderPageNext')) $('binderPageNext').onclick = () => goFsPage(Math.min(totalSpreads, binderSpreadPage + 1));
      if ($('binderPageLast')) $('binderPageLast').onclick = () => goFsPage(totalSpreads);
      if ($('fsHeaderDeleteBinderBtn')) $('fsHeaderDeleteBinderBtn').onclick = () => window.openDeleteBinderModal && window.openDeleteBinderModal(binderVal);
    }

    const buildFsPageHtml = (pageSide, startInSpread) => {
      const backdropUri = buildBinderPanoramicBackdropUri(wMeta.slug || 'all', pageSide);
      const pockets = [];
      for (let slotIdx = 0; slotIdx < slotsPerPage; slotIdx++) {
        const row = Math.floor(slotIdx / 3);
        const col = slotIdx % 3;
        const localIdx = startInSpread + slotIdx;
        const globalVisIdx = offset + localIdx;
        const s = spreadSlots[localIdx];
        const bgStyle = `background-image:url('${backdropUri}');background-size:300% 300%;background-position:${col * 50}% ${row * 50}%`;
        if (!s) {
          pockets.push(`
            <div class="tcg-binder-pocket empty" style="${bgStyle};opacity:.45">
              <div class="tcg-binder-empty-hint">—</div>
            </div>`);
          continue;
        }
        const oc = s.ownedCard;
        const rc = s.refCard;
        const qInfo = s._quote || { price: 1.20, isEstimate: true };
        const title = oc?.full_name || rc?.full_name || s.synthArtCard?.full_name || `${activeSet.set_name} ${s.slotLabel}`;
        const px = oc ? (oc.effective_price ?? oc.price) : qInfo.price;
        const itemForArt = oc || rc || s.synthArtCard || { tcg: activeSet.tcg, full_name: title, set_name: activeSet.set_name, card_num: s.slotLabel };
        const fbSvg = getFallbackSvgForItem(itemForArt);
        const rawArtImg = (oc && (oc.img || oc.image_url)) || (rc && (rc.img || rc.image_url)) || (s.synthArtCard && (s.synthArtCard.img || s.synthArtCard.image_url)) || itemForArt.img || itemForArt.image_url || '';
        const imgSrc = (!window.__TCG_STORE_ZERO_HOTLINK__ && rawArtImg && (String(rawArtImg).startsWith('https://') || String(rawArtImg).startsWith('data:image/') || String(rawArtImg).startsWith('blob:')))
          ? (String(rawArtImg).startsWith('https://') ? wrapImgUrl(rawArtImg) : rawArtImg)
          : fbSvg;

        if (oc) {
          const qty = Math.max(1, Number(oc.quantity || 1));
          const badges = [`<span class="tcg-binder-pocket-pill mono" style="color:#A7F3D0">✓ ${esc(s.slotLabel)}${qty > 1 ? ' ×' + qty : ''}</span>`];
          pockets.push(`
            <div class="tcg-binder-pocket filled" role="button" tabindex="0" data-fs-open="${oc.entry_id}" style="${bgStyle}" title="${esc(title)} (Possédée — toucher pour ouvrir la fiche)">
              <img src="${esc(imgSrc)}" referrerpolicy="no-referrer" data-fs-fb="${esc(fbSvg)}" data-fs-lazy="${globalVisIdx}" decoding="async" alt="">
              <div class="tcg-binder-pocket-badges">${badges.join('')}</div>
              <div class="tcg-binder-pocket-caption">
                <strong style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(title)}</strong>
                <span class="mono" style="color:#A7F3D0">${px != null ? fmtMoney(px) : 'Possédée'}</span>
              </div>
            </div>`);
        } else {
          const pxTxt = `${qInfo.isEstimate ? '~' : ''}${fmtMoney(px)}`;
          pockets.push(`
            <div class="tcg-binder-pocket filled fs-missing-pocket" data-fs-inspect="${globalVisIdx}" style="${bgStyle}" title="${esc(title)} · Tarif estimé ${pxTxt}">
              <img src="${esc(imgSrc)}" referrerpolicy="no-referrer" data-fs-fb="${esc(fbSvg)}" data-fs-lazy="${globalVisIdx}" decoding="async" alt="">
              <div class="tcg-binder-pocket-badges">
                <span class="tcg-binder-pocket-pill mono" style="color:#FDE68A">${esc(s.slotLabel)}</span>
              </div>
              <button type="button" class="fs-pocket-fab" data-fs-add="${globalVisIdx}" data-fs-stop="1" aria-label="Marquer ${esc(s.slotLabel)} possédée" title="Ajouter au classeur en 1 clic">+</button>
            </div>`);
        }
      }
      return `<div class="tcg-binder-page ${pageSide}-page">${pockets.join('')}</div>`;
    };

    root.innerHTML = isMobFs
      ? buildFsPageHtml('left', 0)
      : `
      ${buildFsPageHtml('left', 0)}
      <div class="tcg-binder-center-spine" aria-hidden="true">
        <span class="tcg-binder-spine-ring"></span>
        <span class="tcg-binder-spine-ring"></span>
        <span class="tcg-binder-spine-ring"></span>
      </div>
      ${buildFsPageHtml('right', slotsPerPage)}
    `;

    // Support tactile swipe gauche/droite pour tourner les doubles-pages du Full Set !
    let fsTouchX = null, fsTouchY = null;
    root.ontouchstart = ev => {
      if (ev.touches && ev.touches.length === 1) {
        fsTouchX = ev.touches[0].clientX;
        fsTouchY = ev.touches[0].clientY;
      }
    };
    root.ontouchend = ev => {
      if (fsTouchX == null || !ev.changedTouches || !ev.changedTouches.length) return;
      const dx = ev.changedTouches[0].clientX - fsTouchX;
      const dy = ev.changedTouches[0].clientY - fsTouchY;
      fsTouchX = null; fsTouchY = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0 && binderSpreadPage < totalSpreads) { binderSpreadPage++; renderOwned(); }
        else if (dx > 0 && binderSpreadPage > 1) { binderSpreadPage--; renderOwned(); }
      }
    };
  } else {
    // === MODE 2 : VITRINE GALERIE ÉLARGIE ===
    if (binderHeader) binderHeader.hidden = true;
    delete root.dataset.binderWorld;
    root.className = 'fullset-grid';
    root.innerHTML = visibleSlots.map((s, idx) => {
      const oc = s.ownedCard;
      const rc = s.refCard;
      const qInfo = s._quote || { price: 1.20, isEstimate: true };
      const title = oc?.full_name || rc?.full_name || s.synthArtCard?.full_name || `${activeSet.set_name} ${s.slotLabel}`;
      const px = oc ? (oc.effective_price ?? oc.price) : qInfo.price;
      const itemForArt = oc || rc || s.synthArtCard || { tcg: activeSet.tcg, full_name: title, set_name: activeSet.set_name, card_num: s.slotLabel };
      const fbSvg = getFallbackSvgForItem(itemForArt);
      const rawArtImg = (oc && (oc.img || oc.image_url)) || (rc && (rc.img || rc.image_url)) || (s.synthArtCard && (s.synthArtCard.img || s.synthArtCard.image_url)) || itemForArt.img || itemForArt.image_url || '';
      const imgSrc = (!window.__TCG_STORE_ZERO_HOTLINK__ && rawArtImg && (String(rawArtImg).startsWith('https://') || String(rawArtImg).startsWith('data:image/') || String(rawArtImg).startsWith('blob:')))
        ? (String(rawArtImg).startsWith('https://') ? wrapImgUrl(rawArtImg) : rawArtImg)
        : fbSvg;
      if (oc) {
        const qty = Math.max(1, Number(oc.quantity || 1));
        return `
          <article class="fullset-slot is-owned" data-fs-open="${oc.entry_id}" style="cursor:pointer">
            <div class="spread small">
              <span class="mono" style="font-weight:800;color:var(--muted)">${esc(s.slotLabel)}</span>
              <span class="pill green" style="font-size:10.5px;padding:2px 7px">✓ Possédée${qty > 1 ? ` ×${qty}` : ''}</span>
            </div>
            <div class="fullset-slot-art"><img src="${esc(imgSrc)}" data-fs-lazy="${idx}" data-fs-fb="${esc(fbSvg)}" alt=""></div>
            <div style="font-weight:750;font-size:12.5px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(title)}</div>
            <div class="spread small" style="margin-top:auto">
              <strong class="mono" style="color:var(--patina)">${px != null ? fmtMoney(px) : 'En classeur'}</strong>
              <span class="muted">Ouvrir →</span>
            </div>
          </article>`;
      }
      const buyItem = buildMissingPayload(s);
      const buyLinks = buildVerifiedShopLinks(buyItem);
      const primaryBuyUrl = (buyLinks && buyLinks[0]?.url) || 'https://www.cardmarket.com/fr';
      const pxTxt = `${qInfo.isEstimate ? '~' : ''}${fmtMoney(px)}`;
      return `
        <article class="fullset-slot is-missing" data-fs-inspect="${idx}" style="cursor:pointer">
          <div class="spread small">
            <span class="mono" style="font-weight:800;color:var(--muted)">${esc(s.slotLabel)}</span>
            <span class="pill amber" style="font-size:10px;padding:2px 6px">Manquante</span>
          </div>
          <div class="fullset-slot-art" style="opacity:.82"><img src="${esc(imgSrc)}" data-fs-lazy="${idx}" data-fs-fb="${esc(fbSvg)}" alt=""></div>
          <div style="font-weight:700;font-size:12px;line-height:1.25;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(title)}</div>
          <div class="spread small" style="gap:4px;align-items:center">
            <strong class="mono" style="color:var(--gold);font-size:12.5px" title="${qInfo.isEstimate ? 'Estimation selon rareté et époque' : 'Cote catalogue'}">${esc(pxTxt)}${qInfo.isEstimate ? ' <span class="muted" style="font-size:10px;font-weight:600">est.</span>' : ''}</strong>
            <a href="${esc(primaryBuyUrl)}" target="_blank" rel="noopener noreferrer" data-shoplink="${esc(primaryBuyUrl)}" data-fs-stop="1" class="pill small" style="text-decoration:none;border-color:var(--accent);color:var(--accent);font-weight:800;padding:2px 7px;font-size:10.5px">Acheter ↗</a>
          </div>
          <div class="flex wrap" style="gap:4px;margin-top:auto">
            <button type="button" class="primary small" data-fs-add="${idx}" data-fs-stop="1" style="flex:1;min-height:34px;padding:4px 6px;font-size:11px">+ J’ai</button>
            <button type="button" class="ghost small" data-fs-wish="${idx}" data-fs-stop="1" style="min-height:34px;padding:4px 8px;font-size:11px;display:inline-flex;align-items:center;gap:4px" title="Ajouter à la Wishlist"><svg class="svg-ic sm" aria-hidden="true"><use href="#i-watch"/></svg> Wish</button>
          </div>
        </article>`;
    }).join('');
  }

  root.querySelectorAll('[data-fs-stop]').forEach(el => el.addEventListener('click', ev => ev.stopPropagation()));
  root.querySelectorAll('img[data-fs-fb]').forEach(img => {
    img.onerror = () => { img.onerror = null; img.src = img.dataset.fsFb; };
  });
  root.querySelectorAll('img[data-fs-lazy]').forEach(img => {
    const s = visibleSlots[Number(img.dataset.fsLazy)];
    if (!s) return;
    const itemArt = s.ownedCard || s.refCard || s.synthArtCard;
    if (itemArt) {
      const bestImg = (s.ownedCard && (s.ownedCard.img || s.ownedCard.image_url))
        || (s.refCard && (s.refCard.img || s.refCard.image_url))
        || (s.synthArtCard && (s.synthArtCard.img || s.synthArtCard.image_url)) || '';
      resolveImg(img, Object.assign({}, itemArt, bestImg ? { img: bestImg, image_url: bestImg } : {}));
    }
  });
  root.querySelectorAll('[data-fs-inspect]').forEach(el => {
    el.onclick = ev => {
      if (ev.target && ev.target.closest('[data-fs-stop],button,a')) return;
      const s = visibleSlots[Number(el.dataset.fsInspect)];
      if (!s) return;
      openEditor(buildMissingPayload(s));
    };
  });
  root.querySelectorAll('[data-fs-open]').forEach(el => {
    el.onclick = () => {
      const card = (data?.items || []).find(x => x.entry_id === Number(el.dataset.fsOpen));
      if (card) openEditor(card);
    };
  });
  // + J'ai : ajout IMMÉDIAT en 1 clic dans le classeur actif (0 ouverture de formulaire vide !)
  root.querySelectorAll('[data-fs-add]').forEach(btn => {
    btn.onclick = async ev => {
      ev.preventDefault();
      ev.stopPropagation();
      const slot = visibleSlots[Number(btn.dataset.fsAdd)];
      if (!slot) return;
      const savedPage = binderSpreadPage;
      btn.disabled = true;
      btn.textContent = '✓…';
      try {
        const payload = buildMissingPayload(slot);
        const snap = await api('quick_action_card', payload, 'collection');
        if (snap && snap.items) {
          data = snap;
          window.data = data;
          binderSpreadPage = savedPage;
          renderAll();
          binderSpreadPage = savedPage;
          renderOwned();
        }
        toast(`✓ « ${payload.full_name} » rangée dans votre classeur !`);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = '+ J’ai';
        toast('Erreur : ' + (err.message || err));
      }
    };
  });
  root.querySelectorAll('[data-fs-wish]').forEach(btn => {
    btn.onclick = async ev => {
      ev.preventDefault();
      ev.stopPropagation();
      const slot = visibleSlots[Number(btn.dataset.fsWish)];
      if (!slot) return;
      btn.disabled = true;
      try {
        const payload = buildMissingPayload(slot);
        const snap = await api('quick_action_card', payload, 'watch');
        if (snap && snap.items) { data = snap; window.data = data; renderAll(); }
        toast(`♥ « ${payload.full_name} » ajoutée à votre Wishlist !`);
      } catch (err) {
        toast('Erreur : ' + (err.message || err));
      } finally {
        btn.disabled = false;
      }
    };
  });
}

function renderClosedBindersShelf() {
  const grid = $('closedBindersGrid');
  if (!grid) return;
  const isSealedItem = c => typeof window.isItemSealed === 'function' && window.isItemSealed(c);
  const isVaultTag = b => typeof window.isVaultBinderTag === 'function' && window.isVaultBinderTag(b);
  const allOwned = (data?.items || []).filter(c => c.record_kind !== 'watch' && c.status !== 'sold' && !isSealedItem(c));
  const serverBinders = Array.isArray(data?.binders) ? data.binders : ['Principal'];
  const usedTags = allOwned.map(c => String(c.binder_tag || 'Principal').trim() || 'Principal');
  const allBinders = Array.from(new Set(['Principal', ...serverBinders, ...usedTags])).filter(b => Boolean(b) && !isVaultTag(b));
  const cfgMap = typeof window.getBinderConfigsMap === 'function' ? window.getBinderConfigsMap() : {};
  if ($('closedBindersCountPill')) {
    $('closedBindersCountPill').textContent = `${allBinders.length} classeur${allBinders.length > 1 ? 's' : ''}`;
  }

  if ($('shelfCreateBinderBtn') && typeof window.openCreateBinderModal === 'function') {
    $('shelfCreateBinderBtn').onclick = window.openCreateBinderModal;
  }
  if ($('openAllBindersFlatBtn')) {
    $('openAllBindersFlatBtn').onclick = () => {
      window.__binderShelfMode = false;
      binderSpreadPage = 1;
      if ($('ownedBinder')) $('ownedBinder').value = '';
      fullSetEnabled = false;
      if ($('fullSetToggleCheck')) $('fullSetToggleCheck').checked = false;
      syncBinderSelectors();
      renderOwned();
    };
  }

  const cardsHtml = allBinders.map((bName, bIdx) => {
    const inBinder = allOwned.filter(c => (String(c.binder_tag || 'Principal').trim() || 'Principal') === bName);
    const qtyTot = inBinder.reduce((s, c) => s + Math.max(1, Number(c.quantity || 1)), 0);
    const valTot = inBinder.reduce((s, c) => s + Number(c.effective_price ?? c.price ?? 0) * Math.max(1, Number(c.quantity || 1)), 0);
    const cfg = cfgMap[bName] || {};
    const isFs = Boolean(cfg.is_full_set);

    let featured = inBinder.slice().sort((a, b2) => Number(b2.effective_price ?? b2.price ?? 0) - Number(a.effective_price ?? a.price ?? 0))[0] || null;
    if (!featured && isFs && typeof CURATED_MARKET_FALLBACK_SERIES !== 'undefined') {
      const edLow = normalize(cfg.edition_name || '');
      featured = CURATED_MARKET_FALLBACK_SERIES.find(x => x.tcg === cfg.tcg && x.product_kind === 'card' && edLow && normalize(x.set_name).includes(edLow)) || null;
    }
    const fsLogoUrl = (!featured && isFs && cfg.tcgdex_path) ? `https://assets.tcgdex.net/fr/${cfg.tcgdex_path}/logo.webp` : '';
    const artObj = featured || { tcg: cfg.tcg || 'Pokemon', full_name: bName, set_name: cfg.edition_name || 'Classeur', img: fsLogoUrl };
    const fbSvg = getFallbackSvgForItem(artObj);
    const initImg = (!window.__TCG_STORE_ZERO_HOTLINK__ && artObj.img && String(artObj.img).startsWith('https://')) ? wrapImgUrl(artObj.img) : fbSvg;
    const isSetLogo = Boolean(fsLogoUrl && !featured);

    const shelfManageActions = bName !== 'Principal'
      ? `<div class="flex" style="gap:6px;margin-top:6px;padding-top:6px;border-top:1px dashed var(--line)" data-cb-actions="1">
           <button type="button" class="ghost small" data-cb-rename="${esc(bName)}" style="flex:1;min-height:34px;padding:4px 8px;font-size:11.5px">✎ Renommer</button>
           <button type="button" class="ghost danger small" data-cb-delete="${esc(bName)}" style="flex:1;min-height:34px;padding:4px 8px;font-size:11.5px;font-weight:800;border-color:color-mix(in srgb,var(--red) 40%,var(--line))">🗑 Supprimer</button>
         </div>`
      : '';

    return `
      <article class="closed-binder-card${isFs ? ' is-fullset' : ''}" data-open-closed-binder="${esc(bName)}" tabindex="0" role="button">
        <span class="closed-binder-strap" aria-hidden="true"></span>
        <div class="spread small" style="gap:4px">
          <span class="pill ${isFs ? 'green' : 'gold'}" style="font-size:10px;padding:2px 7px">${isFs ? '🎯 FULL SET' : '📚 CLASSEUR'}</span>
          <span class="mono small muted">${qtyTot} carte${qtyTot > 1 ? 's' : ''}</span>
        </div>
        <div class="closed-binder-window">
          <img src="${esc(initImg)}" ${isSetLogo ? 'style="object-fit:contain;padding:10px"' : ''} data-cb-lazy="${bIdx}" data-cb-fb="${esc(fbSvg)}" alt="${esc(bName)}">
        </div>
        <div>
          <strong style="display:block;font-size:14.5px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(bName)}</strong>
          <div class="small muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px">
            ${isFs ? esc(cfg.edition_name || cfg.tcg || 'Édition Full Set') : (valTot > 0 ? fmtMoney(valTot) : 'Toucher pour ouvrir →')}
          </div>
          ${shelfManageActions}
        </div>
      </article>
    `;
  }).join('');

  grid.innerHTML = cardsHtml + `
    <article class="closed-binder-card closed-binder-new" id="closedGridNewBinderCard" tabindex="0" role="button">
      <div style="width:56px;height:56px;border-radius:50%;background:color-mix(in srgb,var(--accent) 16%,var(--panel2));display:grid;place-items:center;font-size:28px;font-weight:800;color:var(--accent)">+</div>
      <strong style="font-size:15px;color:var(--text)">Ajouter un classeur</strong>
    </article>
  `;

  grid.querySelectorAll('img[data-cb-fb]').forEach(img => {
    img.onerror = () => { img.onerror = null; img.src = img.dataset.cbFb; };
  });
  grid.querySelectorAll('img[data-cb-lazy]').forEach(img => {
    const bName = allBinders[Number(img.dataset.cbLazy)];
    const inB = allOwned.filter(c => (String(c.binder_tag || 'Principal').trim() || 'Principal') === bName);
    const feat = inB.slice().sort((a, b2) => Number(b2.effective_price ?? b2.price ?? 0) - Number(a.effective_price ?? a.price ?? 0))[0];
    if (feat) resolveImg(img, feat);
  });
  grid.querySelectorAll('[data-cb-actions]').forEach(el => {
    el.addEventListener('click', ev => ev.stopPropagation());
    el.addEventListener('keydown', ev => ev.stopPropagation());
  });
  grid.querySelectorAll('[data-cb-rename]').forEach(btn => {
    btn.onclick = ev => {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof window.openRenameBinderModal === 'function') window.openRenameBinderModal(btn.dataset.cbRename);
    };
  });
  grid.querySelectorAll('[data-cb-delete]').forEach(btn => {
    btn.onclick = ev => {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof window.openDeleteBinderModal === 'function') window.openDeleteBinderModal(btn.dataset.cbDelete);
    };
  });
  grid.querySelectorAll('[data-open-closed-binder]').forEach(cardEl => {
    const openB = () => {
      const bn = cardEl.dataset.openClosedBinder || 'Principal';
      window.__binderShelfMode = false;
      binderSpreadPage = 1;
      if ($('ownedBinder')) $('ownedBinder').value = bn;
      const cfg = cfgMap[bn];
      if (cfg && cfg.is_full_set) {
        fullSetEnabled = true;
        if (cfg.edition_key) fullSetSelectedKey = cfg.edition_key;
        if ($('fullSetToggleCheck')) $('fullSetToggleCheck').checked = true;
      } else {
        fullSetEnabled = false;
        if ($('fullSetToggleCheck')) $('fullSetToggleCheck').checked = false;
      }
      syncBinderSelectors();
      renderOwned();
    };
    cardEl.onclick = openB;
    cardEl.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openB(); } };
  });
  const addCard = $('closedGridNewBinderCard');
  if (addCard) {
    addCard.onclick = () => { if (typeof window.openCreateBinderModal === 'function') window.openCreateBinderModal(); };
  }
}
window.renderClosedBindersShelf = renderClosedBindersShelf;

// Signature complète de la vue Classeur (recherche + filtres + mode + Full Set).
// Sert de clé à la mémoire du scroll : deux rendus avec la même signature = même vue.
function getOwnedViewSig() {
  return [
    $('ownedSearch')?.value || '',
    $('ownedGame')?.value || '',
    $('ownedLang')?.value || '',
    $('ownedBinder')?.value || '',
    $('ownedSort')?.value || '',
    typeof activeChip !== 'undefined' ? activeChip : '',
    typeof activeWorldKey !== 'undefined' ? activeWorldKey : '',
    typeof activeColMode !== 'undefined' ? activeColMode : '',
    fullSetEnabled ? '1' : '0'
  ].join('|');
}
function renderOwned() {
  const isSealedItem = c => typeof window.isItemSealed === 'function' && window.isItemSealed(c);
  const isVaultTag = b => typeof window.isVaultBinderTag === 'function' && window.isVaultBinderTag(b);
  const allOwnedItems = (data?.items || []).filter(c => c.record_kind !== 'watch' && c.status !== 'sold' && !isSealedItem(c));
  const serverBinders = Array.isArray(data?.binders) ? data.binders : ['Principal'];
  const allBinderNames = Array.from(new Set(['Principal', ...serverBinders, ...allOwnedItems.map(c => String(c.binder_tag || 'Principal').trim() || 'Principal')])).filter(b => Boolean(b) && !isVaultTag(b));

  // Par défaut à l'ouverture de Classeur, afficher d'abord l'étagère de classeurs fermés (même avec 1 seul classeur) !
  if (window.__binderShelfMode === undefined) {
    window.__binderShelfMode = true;
  }
  const hasActiveSearch = Boolean(String($('ownedSearch')?.value || '').trim());
  const shelfView = $('closedBindersShelfView');
  const openWs = $('openBinderWorkspace');
  const colSec = document.querySelector('section[data-view="collection"]');
  if (shelfView && openWs) {
    const showClosedShelf = Boolean(window.__binderShelfMode && !hasActiveSearch);
    shelfView.hidden = !showClosedShelf;
    openWs.hidden = showClosedShelf;
    if (colSec) colSec.classList.toggle('is-shelf-mode', showClosedShelf);
    if (showClosedShelf) {
      renderClosedBindersShelf();
      return;
    }
  }
  if ($('openBinderTitleLabel')) {
    const curB = $('ownedBinder')?.value || '';
    // Compteur du classeur courant dans le titre (« Principal · 128 ») — repère d'identité
    // immédiat dans la barre plein écran ; masqué si le classeur est vide.
    const binderCount = allOwnedItems
      .filter(c => !curB || (String(c.binder_tag || 'Principal').trim() || 'Principal') === curB)
      .reduce((s, c) => s + Math.max(1, Number(c.quantity || 1)), 0);
    $('openBinderTitleLabel').textContent = (curB || 'Toutes mes cartes') + (binderCount ? ' · ' + binderCount : '');
  }
  if ($('openBinderBackShelfBtn')) {
    $('openBinderBackShelfBtn').onclick = () => {
      window.__binderShelfMode = true;
      renderOwned();
    };
  }
  if ($('openBinderQuickAddBtn') && typeof window.openCreateBinderModal === 'function') {
    $('openBinderQuickAddBtn').onclick = window.openCreateBinderModal;
  }
  if ($('openBinderSearchToggleBtn')) {
    $('openBinderSearchToggleBtn').onclick = () => {
      const ws = $('openBinderWorkspace');
      if (!ws) return;
      const open = ws.classList.toggle('search-open');
      if (open) setTimeout(() => $('ownedSearch')?.focus(), 40);
    };
  }
  if ($('openBinderHeadFiltersBtn')) {
    $('openBinderHeadFiltersBtn').onclick = () => $('ownedFiltersToggleBtn')?.click();
  }

  const root = $('ownedResults');
  const list = getFilteredOwnedList();
  // Mémoire du scroll interne du classeur plein écran, indexée par signature de filtres :
  // revenir sur la même vue (même classeur + mêmes filtres) restaure la position exacte.
  const _ownedSig = getOwnedViewSig();
  if (root && !root.__ownedScrollBound) {
    root.__ownedScrollBound = true;
    // Throttle rAF : getOwnedViewSig() fait 8 requêtes DOM, inutile à chaque tick de scroll (~60/s)
    root.addEventListener('scroll', () => {
      if (root.__ownedScrollTick) return;
      root.__ownedScrollTick = requestAnimationFrame(() => {
        root.__ownedScrollTick = 0;
        (window.__ownedScrollMem = window.__ownedScrollMem || {})[getOwnedViewSig()] = root.scrollTop;
      });
    }, { passive: true });
  }
  // Double restauration : rAF pour la frame courante, +320 ms pour absorber la hauteur
  // réelle une fois les images/contenus tardifs rendus (sinon scrollTop se fait clamper).
  const _memPos = (window.__ownedScrollMem || {})[_ownedSig] || 0;
  requestAnimationFrame(() => { const r = $('ownedResults'); if (r) r.scrollTop = _memPos; });
  setTimeout(() => { const r = $('ownedResults'); if (r) r.scrollTop = _memPos; }, 320);
  syncOwnedCatalogQuickPanel();
  const binderHeader = $('binderPhysicalHeader');
  const fsSummary = $('fullSetSummaryBanner');
  const fsOpts = $('fullSetOptionsWrap');
  const fsQuickSeg = $('fullSetQuickSegWrap');
  if (fsOpts) fsOpts.hidden = !fullSetEnabled;
  if (fsQuickSeg) fsQuickSeg.hidden = !fullSetEnabled;
  const colSecFs = document.querySelector('section[data-view="collection"]');
  if (colSecFs) colSecFs.dataset.fullsetOn = fullSetEnabled ? '1' : '0';
  if ($('openBinderWorkspace')) $('openBinderWorkspace').dataset.fullsetOn = fullSetEnabled ? '1' : '0';

  if (fullSetEnabled && activeChip !== 'sold') {
    if (activeColMode === 'sets') {
      root.className = '';
      delete root.dataset.binderWorld;
      if (binderHeader) binderHeader.hidden = true;
      if (fsSummary) fsSummary.hidden = true;
      renderBinderSetsMode(root, list);
      return;
    }
    const allOwnedActive = (data?.items || []).filter(c => c.record_kind !== 'watch' && c.status !== 'sold' && !(typeof window.isItemSealed === 'function' && window.isItemSealed(c)));
    renderFullSetChecklistMode(root, allOwnedActive);
    return;
  }
  if (fsSummary) fsSummary.hidden = true;

  const filterSig = [
    $('ownedSearch')?.value || '',
    $('ownedGame')?.value || '',
    $('ownedLang')?.value || '',
    $('ownedBinder')?.value || '',
    $('ownedSort')?.value || '',
    activeChip,
    activeWorldKey
  ].join('|');
  if (filterSig !== binderLastFilterSig) {
    binderLastFilterSig = filterSig;
    binderSpreadPage = 1;
  }

  if (activeColMode === 'sets' && activeChip !== 'sold') {
    root.className = '';
    delete root.dataset.binderWorld;
    if (binderHeader) binderHeader.hidden = true;
    renderBinderSetsMode(root, list);
    return;
  }
  root.className = 'gallery';
  const isBinder = activeColMode === 'binder';
  root.classList.toggle('binder-sheet', isBinder);
  root.classList.toggle('showcase-sheet', activeColMode === 'showcase');
  if (isBinder) {
    const wMeta = resolveBinderWorldMeta(list);
    root.dataset.binderWorld = wMeta.slug || 'all';
    renderBinderSpreadMode(root, list, wMeta);
    return;
  }
  delete root.dataset.binderWorld;
  if (binderHeader) binderHeader.hidden = true;
  renderCardGrid(root, list, false, false);
}

if ($('fullSetToggleCheck')) {
  $('fullSetToggleCheck').onchange = () => {
    fullSetEnabled = Boolean($('fullSetToggleCheck').checked);
    renderOwned();
  };
}
if ($('fullSetEditionSelect')) {
  $('fullSetEditionSelect').onchange = () => {
    fullSetSelectedKey = $('fullSetEditionSelect').value;
    renderOwned();
  };
}
document.querySelectorAll('#fullSetFilterSeg [data-fsfilter]').forEach(btn => {
  btn.onclick = () => {
    fullSetFilterMode = btn.dataset.fsfilter || 'all';
    document.querySelectorAll('#fullSetFilterSeg [data-fsfilter]').forEach(b => b.classList.toggle('active', b === btn));
    renderOwned();
  };
});

if ($('ownedFiltersToggleBtn')) {
  $('ownedFiltersToggleBtn').onclick = () => {
    const dr = $('ownedMobileFiltersDrawer');
    if (dr) dr.hidden = !dr.hidden;
  };
}
if ($('ownedCatalogToggleBtn')) {
  $('ownedCatalogToggleBtn').onclick = () => {
    ownedCatalogPinnedOpen = !ownedCatalogPinnedOpen;
    ownedCatalogDismissedSig = '';
    syncOwnedCatalogQuickPanel();
    if (ownedCatalogPinnedOpen && $('ownedSearch')) $('ownedSearch').focus();
  };
}
if ($('ownedScanSearchBtn')) {
  $('ownedScanSearchBtn').onclick = () => openScannerForSearchOrAdd($('ownedSearch'), () => renderOwned());
}
if ($('wishlistScanSearchBtn')) {
  $('wishlistScanSearchBtn').onclick = () => openScannerForSearchOrAdd($('wishlistSearch'), () => renderWishlistSection());
}
if ($('tradeScanSearchBtn')) {
  $('tradeScanSearchBtn').onclick = () => openScannerForSearchOrAdd($('tradeQuickSearch'), () => syncTradeCatalogQuickPanel());
}
if ($('catalogScanSearchBtn')) {
  $('catalogScanSearchBtn').onclick = () => openScannerForSearchOrAdd($('query'), () => { if ($('searchBtn')) $('searchBtn').click(); });
}

let ownedSearchTimer = null;
if ($('ownedSearch')) {
  $('ownedSearch').oninput = () => {
    ownedCatalogDismissedSig = '';
    clearTimeout(ownedSearchTimer);
    ownedSearchTimer = setTimeout(renderOwned, 140);
  };
}
['ownedGame', 'ownedLang', 'ownedBinder', 'ownedSort'].forEach(id => {
  if (!$(id)) return;
  $(id).oninput = $(id).onchange = () => {
    if (id === 'ownedGame') {
      setUniverseTheme($('ownedGame').value);
      renderUniversePortals((data.items || []).filter(c => c.record_kind !== 'watch' && c.status !== 'sold'));
    }
    if (id === 'ownedBinder') syncBinderSelectors();
    renderOwned();
  };
});
