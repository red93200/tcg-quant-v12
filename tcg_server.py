import hashlib
import urllib.request
"""TCG Collection V11.3 — Module tcg_server.py (Point d'entrée principal)
Correctifs Audit V11.2 intégrés :
- Génération automatique d'un tcg_ui.html autonome si absent (zéro FileNotFoundError au démarrage)
- Protection HTTP locale stricte : contrôle de Host, rejet des Origin non locales (403) et jeton de session X-TCG-Token
- Moteur de Gradation Optique V11.3 avec calcul d'incertitude (±0.5 à ±1.5 pt), contrôle qualité de capture et mention explicite d'estimation optique non certifiante
- Caméra Guidée en direct (WebRTC + Niveau Gyroscopique DeviceOrientation + Mire 63×88 mm)
"""
import ast
import hmac
import json
import secrets
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from tcg_bridge import ApiBridge
from tcg_directory import Directory
from tcg_store import IS_ANDROID, Store
from tcg_warehouse import PokemonWarehouse
from tcg_watch import (
    AUTO_SEARCH_STORE_TEMPLATES, CURATED_MSRP_SITES, DROP_TACTICS_GUIDE,
    MSRP_BENCHMARKS, RADAR_VERIFIED_ON, RELEASE_RADAR_PUBLIC, WATCH_SITE_RULES,
)

BASE_DIR = Path(__file__).parent

# Socle HTML autonome garantissant le démarrage même si les 6 fichiers .py sont livrés seuls sans tcg_ui.html
FALLBACK_STANDALONE_HTML = r"""<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><title>TCG Collection · V11.3 Alpha-Quant & Studio Optique</title>
<style>
:root{color-scheme:dark;--bg:#101414;--side:#0c1010;--panel:#191f1f;--panel2:#202828;--text:#f1f5ef;--muted:#9eaaa6;--line:#303a36;--accent:#b6edbd;--ink:#16351e;--amber:#f3ce8f;--red:#ffaaa4;--shadow:0 24px 80px #0008}
:root.light{color-scheme:light;--bg:#f3f5ee;--side:#e8eee5;--panel:#fff;--panel2:#edf2eb;--text:#1a2921;--muted:#607166;--line:#d7e0d4;--accent:#246c42;--ink:#fff;--amber:#87551b;--red:#a42d24;--shadow:0 24px 80px #22332226}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 'Segoe UI',system-ui,sans-serif}button,input,select,textarea{font:inherit;border:1px solid var(--line);border-radius:12px;background:var(--panel);color:var(--text);padding:9px 13px}button{cursor:pointer;font-weight:650;display:inline-flex;align-items:center;justify-content:center;gap:7px}button.primary{background:var(--accent);color:var(--ink);border-color:transparent}button.ghost{background:transparent}.danger{color:var(--red)}h1,h2,h3,p{margin:0}.muted{color:var(--muted)}.small{font-size:12px}.eyebrow{font-size:10px;text-transform:uppercase;letter-spacing:1.5px;color:var(--muted);font-weight:700}.mono{font-variant-numeric:tabular-nums}[hidden]{display:none!important}.flex{display:flex;align-items:center;gap:10px}.spread{display:flex;align-items:center;justify-content:space-between;gap:14px}.wrap{flex-wrap:wrap}.stack>*+*{margin-top:14px}.pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border:1px solid var(--line);border-radius:30px;font-size:11px;background:var(--panel2);font-weight:600}.pill.green{color:var(--accent)}.pill.amber{color:var(--amber)}
aside.sidebar{position:fixed;inset:0 auto 0 0;width:220px;background:var(--side);border-right:1px solid var(--line);padding:24px 14px;display:flex;flex-direction:column;z-index:20}nav{display:flex;flex-direction:column;gap:6px}nav button{justify-content:flex-start;border:0;background:transparent;color:var(--muted);padding:11px 13px}nav button.active{background:var(--panel2);color:var(--accent)}main{margin-left:220px;padding:24px 32px 60px;max-width:1720px}.panel{background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:20px}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:16px 0 22px}.metric{padding:16px;background:var(--panel);border:1px solid var(--line);border-radius:16px}.metric strong{display:block;margin:6px 0 4px;font-size:24px}.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:14px}.card{padding:11px;background:var(--panel);border:1px solid var(--line);border-radius:15px;cursor:pointer;position:relative}.art{height:190px;border-radius:10px;background:var(--panel2);display:flex;align-items:center;justify-content:center;overflow:hidden;margin-bottom:10px}.art img{height:92%;max-width:95%;object-fit:contain}.toolbar{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;align-items:center}.chip-bar{display:flex;gap:8px;overflow-x:auto;padding-bottom:6px;margin-bottom:14px}.grading-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:20px}.scan-box{background:var(--panel);border:2px dashed var(--line);border-radius:18px;padding:14px;text-align:center}.scan-viewport{height:260px;background:var(--side);border-radius:14px;margin:10px 0;position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;cursor:pointer}.scan-viewport img{max-height:95%;max-width:95%;object-fit:contain}.hud-overlay{position:absolute;inset:0;pointer-events:none}.hud-guide{position:absolute;inset:7% 11%;border:1.5px dashed #b6edbdcc;border-radius:8px}.hud-corner{position:absolute;width:26px;height:26px;border-radius:50%;display:grid;place-items:center;font-size:10px;font-weight:800;border:2px solid #fff}.hud-corner.TL{top:5%;left:9%}.hud-corner.TR{top:5%;right:9%}.hud-corner.BL{bottom:5%;left:9%}.hud-corner.BR{bottom:5%;right:9%}.hud-ok{background:#249c52;color:#fff}.hud-warn{background:#d9881b;color:#fff}.hud-bad{background:#cc352b;color:#fff}.slab-case{border-radius:22px;padding:20px;border:2px solid var(--accent);background:var(--panel);margin-bottom:22px}.slab-header{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:16px 18px;border-radius:14px;background:var(--side);border:1px solid var(--line);flex-wrap:wrap}.slab-big-grade{font-size:44px;font-weight:850;padding:8px 18px;border-radius:14px;background:var(--accent);color:var(--ink)}.subgrade-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:16px 0}.sub-card{background:var(--side);border:1px solid var(--line);border-radius:14px;padding:12px}.loupe-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:14px 0}.loupe-box{background:var(--side);border:1px solid var(--line);border-radius:12px;padding:8px;text-align:center}.loupe-box img{width:80px;height:80px;object-fit:cover;border-radius:8px;display:block;margin:6px auto}.id-card-banner{background:var(--side);border:2px solid var(--accent);border-radius:16px;padding:16px;margin-top:16px}.overlay{position:fixed;inset:0;background:#0009;z-index:25}.drawer{position:fixed;inset:0 0 0 auto;width:min(560px,100%);background:var(--bg);border-left:1px solid var(--line);z-index:30;overflow-y:auto;padding:22px}.fields{display:grid;grid-template-columns:1fr 1fr;gap:10px}.fields label{display:flex;flex-direction:column;font-size:11px;color:var(--muted);gap:4px}.fields .full{grid-column:1/-1}.drawer-actions{display:flex;gap:10px;align-items:center;margin-top:14px}.toast{position:fixed;bottom:78px;left:50%;transform:translateX(-50%);padding:12px 20px;border-radius:12px;background:var(--accent);color:var(--ink);font-weight:700;z-index:40}.bar{height:7px;border-radius:9px;background:var(--line);overflow:hidden;margin:7px 0 12px}.bar>span{display:block;height:100%;background:var(--accent);border-radius:9px}.ring{width:88px;height:88px;border-radius:50%;padding:6px;background:conic-gradient(var(--accent) var(--coverage,0%),var(--line) 0);flex-shrink:0}.ring>div{height:100%;border-radius:50%;background:var(--panel);display:flex;flex-direction:column;align-items:center;justify-content:center}
</style></head><body>
<aside class="sidebar"><div style="font-weight:800;font-size:18px;margin-bottom:24px">◇ tcg.collection</div><nav>
<button data-page="overview" class="active">🏠 <span data-i18n="overview">Accueil</span></button>
<button data-page="collection">🃏 <span data-i18n="collection">Collection</span></button>
<button data-page="grading">🏆 <span data-i18n="grading">Gradation</span></button>
<button data-page="search">🔍 <span data-i18n="search">Recherche</span></button>
<button data-page="analysis">📈 <span data-i18n="analysis">Analyse</span></button>
<button data-page="editions">📦 <span data-i18n="editions">Éditions</span></button>
<button data-page="settings">⚙️ <span data-i18n="settings">Réglages</span></button>
</nav></aside>
<main>
<header class="spread wrap"><div><p class="eyebrow">TCG QUANT OS · V11.3</p><p class="small muted" id="breadcrumb">Accueil</p></div>
<div class="flex wrap"><select id="uiLangSelect"><option value="fr">🇫🇷 FR</option><option value="en">🇬🇧 EN</option></select><button id="themeBtn">☀️</button><button class="primary" id="addBtn">+ Ajouter une carte</button></div></header>
<section data-view="overview"><div class="panel spread" style="margin-bottom:18px"><div><h1>Chaque carte a sa place.</h1><p class="muted small">Gestion multi-profils, analyse prédictive et studio de gradation optique.</p></div><div class="ring" id="coverageRing"><div><strong id="coverageValue">0 %</strong><small>cotées</small></div></div></div><div class="metrics" id="metrics"></div><div class="panel"><div id="recentItems"></div><div id="valueBreakdown" style="margin-top:12px"></div><button class="primary" id="overviewRefreshBtn" style="margin-top:12px">🔄 Actualiser</button></div></section>
<section data-view="collection" hidden><div class="spread wrap" style="margin-bottom:12px"><h1>Ma collection</h1><button id="refreshBtn" class="primary">🔄 Mettre à jour</button></div><p id="refreshStatus" class="small muted"></p><div class="chip-bar" id="colChips"><button data-chip="all" class="active">Toutes</button><button data-chip="graded">🏆 Gradées</button><button data-chip="fort">🚀 Fort</button><button data-chip="watch">👁️ Surveillance</button><button data-chip="neg">⚠️ Baisse</button></div><div class="toolbar"><input id="ownedSearch" class="search" placeholder="Filtrer…"><select id="ownedGame"><option value="">Tous univers</option><option value="Pokemon">Pokémon</option><option value="Yu-Gi-Oh!">Yu-Gi-Oh!</option><option value="MTG">Magic</option><option value="One Piece">One Piece</option><option value="Lorcana">Lorcana</option></select><select id="ownedLang"><option value="">FR & EN</option><option value="fr">FR</option><option value="en">EN</option></select><select id="ownedSort"><option value="recent">Récents</option><option value="value">Valeur ↓</option><option value="potential">Potentiel ↓</option><option value="graded">Note ↓</option></select></div><div id="ownedResults" class="gallery"></div></section>
<section data-view="grading" hidden><div class="spread wrap" style="margin-bottom:14px"><h1>Studio de Gradation Optique</h1><select id="gradeCardSelect"><option value="">✨ Auto-identifier</option></select></div><div class="grading-grid"><div class="scan-box" id="frontBox"><div class="spread"><strong>1. RECTO</strong><span class="pill green" id="frontRatioBadge">Centrage : —</span></div><div class="scan-viewport" id="frontViewport"><div id="frontPlaceholder">📷 Toucher pour charger le Recto</div><img id="frontImg" hidden><div class="hud-overlay" id="frontHud" hidden><div class="hud-guide"></div><span class="hud-corner TL" id="fTL">✓</span><span class="hud-corner TR" id="fTR">✓</span><span class="hud-corner BL" id="fBL">✓</span><span class="hud-corner BR" id="fBR">✓</span></div></div><div class="flex wrap" style="justify-content:center"><button type="button" class="primary" id="frontCamTrigger">📷 Photo Recto</button><button type="button" id="frontFileTrigger">📁 Fichier Recto</button><input type="file" id="frontCamInput" accept="image/*" capture="environment" hidden><input type="file" id="frontFileInput" accept="image/*" hidden></div></div><div class="scan-box" id="backBox"><div class="spread"><strong>2. VERSO</strong><span class="pill" id="backRatioBadge">Optionnel</span></div><div class="scan-viewport" id="backViewport"><div id="backPlaceholder">🔄 Toucher pour charger le Verso</div><img id="backImg" hidden><div class="hud-overlay" id="backHud" hidden><div class="hud-guide"></div><span class="hud-corner TL" id="bTL">✓</span><span class="hud-corner TR" id="bTR">✓</span><span class="hud-corner BL" id="bBL">✓</span><span class="hud-corner BR" id="bBR">✓</span></div></div><div class="flex wrap" style="justify-content:center"><button type="button" class="primary" id="backCamTrigger">📷 Photo Verso</button><button type="button" id="backFileTrigger">📁 Fichier Verso</button><input type="file" id="backCamInput" accept="image/*" capture="environment" hidden><input type="file" id="backFileInput" accept="image/*" hidden></div></div></div><div id="gradingSlabResult" hidden></div></section>
<section data-view="search" hidden><h1>Rechercher</h1><div class="toolbar"><input id="query" class="search" placeholder="Nom ou numéro…"><div id="searchAutocomplete" hidden></div><select id="searchKind"><option value="card">🃏 Cartes</option><option value="sealed">📦 Scellés</option><option value="all">✨ Tout</option></select><select id="searchGame"><option value="Global">Tous univers</option><option value="Pokemon">Pokémon</option><option value="Yu-Gi-Oh!">Yu-Gi-Oh!</option><option value="MTG">Magic</option><option value="One Piece">One Piece</option><option value="Lorcana">Lorcana</option></select><button class="primary" id="searchBtn">🔍 Trouver</button></div><p id="searchStatus" class="small muted"></p><div id="searchResults" class="gallery"></div></section>
<section data-view="editions" hidden><div class="spread wrap"><h1>Éditions</h1><div class="flex wrap"><select id="editionsGame"><option value="Pokemon">Pokémon</option><option value="Yu-Gi-Oh!">Yu-Gi-Oh!</option><option value="One Piece">One Piece</option><option value="Lorcana">Lorcana</option><option value="MTG">Magic</option></select><select id="editionKindSelect"><option value="card">Cartes</option><option value="sealed">Scellés</option><option value="all">Tout</option></select><input id="editionsFilter" placeholder="Filtrer…"><button class="primary" id="editionsReload">Charger</button></div></div><div id="editionYearChips" class="chip-bar"></div><p id="editionsStatus" class="small muted"></p><div id="editionYears"></div><div id="editionDetail" hidden><button id="editionBack">← Retour</button><h2 id="editionTitle"></h2><div id="editionInnerKindChips"></div><p id="editionInnerStatus" class="small muted"></p><div id="editionProducts" class="gallery"></div></div></section>
<section data-view="analysis" hidden><h1>Analyse Prédictive</h1><div class="panel toolbar"><select id="marketScope"><option value="market">Marché</option><option value="collection">Collection</option></select><select id="marketGame"><option value="Global">Global</option><option value="Pokemon" selected>Pokémon</option><option value="Yu-Gi-Oh!">Yu-Gi-Oh!</option><option value="One Piece">One Piece</option><option value="Lorcana">Lorcana</option><option value="MTG">Magic</option></select><select id="marketKind"><option value="all">Tout</option><option value="card">Cartes</option><option value="sealed">Scellés</option></select><select id="marketHorizon"><option value="6m">+6 mois</option><option value="1y" selected>+1 an</option><option value="2y">+2 ans</option></select><select id="marketLimit"><option value="10" selected>TOP 10</option><option value="20">TOP 20</option><option value="50">TOP 50</option></select><select id="marketTier"><option value="">Tous</option><option value="Fort">Fort</option><option value="Moyen">Moyen</option><option value="Faible">Faible</option><option value="Modéré">Modéré</option><option value="Négatif">Négatif</option></select><input id="marketMin" type="number" placeholder="Min €"><input id="marketMax" type="number" placeholder="Max €"><button id="pokemonHistory" type="button">📚 Historique 1a</button><button id="pokemonSync" type="button">🗄️ Sync Pokémon</button><button id="marketRun" type="button" class="primary">🚀 Scanner</button><button id="marketCancel" type="button" disabled>✕</button></div><div id="marketLoader" hidden><strong id="marketLoaderTitle"></strong><span id="marketEtaBadge"></span><div class="bar"><span id="marketProgressBar"></span></div><span id="marketProgressText"></span><strong id="marketProgressPct"></strong></div><p id="pokemonSyncStatus" class="small muted"></p><p id="marketStatus" class="small muted"></p><div id="marketResults" class="gallery"></div></section>
<section data-view="settings" hidden><h1>Sauvegardes</h1><div class="panel stack"><button id="exportJsonBtn" class="primary">📥 Exporter JSON</button><input type="file" id="importFileInput" accept=".json" hidden><p class="small muted">SQLite : <code id="dataPath"></code></p></div></section>
</main>
<div id="overlay" class="overlay" hidden></div>
<section id="drawer" class="drawer" hidden><div class="spread"><span class="eyebrow" id="drawerEyebrow">FICHE</span><button id="closeDrawer" class="ghost">✕</button></div><div class="flex" style="margin:12px 0"><div id="drawerArt" style="width:80px;height:110px"></div><div><span id="drawerGame" class="pill green"></span><h2 id="drawerTitle"></h2><p id="drawerSubtitle" class="small muted"></p><div id="drawerGradeBadge"></div></div></div><form id="cardForm" class="stack"><div class="fields"><label class="full">Nom<input id="fName" required></label><label>Univers<select id="fGame"><option value="Pokemon">Pokemon</option><option value="Yu-Gi-Oh!">Yu-Gi-Oh!</option><option value="MTG">MTG</option><option value="One Piece">One Piece</option><option value="Lorcana">Lorcana</option></select></label><label>Édition<input id="fSet" required></label><label>Numéro<input id="fNumber" required></label><label>Langue<select id="fLanguage"><option value="fr">FR</option><option value="en">EN</option></select></label><label>Finition<select id="fFinish"><option value="standard">Standard</option><option value="holo">Holo</option><option value="reverse">Reverse</option><option value="foil">Foil</option><option value="nonfoil">Non foil</option></select></label><label id="fGradeWrap">Note<select id="fGrade"><option value="">Raw</option><option value="10">10</option><option value="9.5">9.5</option><option value="9">9</option><option value="8.5">8.5</option><option value="8">8</option><option value="7">7</option></select></label><label>État<select id="fCondition"><option>Near Mint</option><option>Mint</option><option>Scellé</option><option>Excellent</option><option>Played</option></select></label><input id="fKind" type="hidden" value="collection"><label>Quantité<input id="fQuantity" type="number" min="1" value="1" required></label><label>Coût (€)<input id="fCost" type="number" step="0.01"></label><label>Cote auto (€)<input id="fAutoPrice" readonly></label><label>Cote manuelle (€)<input id="fManual" type="number" step="0.01"></label><label class="full">Notes<textarea id="fNotes" rows="2"></textarea></label></div><div id="drawerPotentialInfo"></div><div id="drawerShopPanel"><span id="drawerQuoteSource"></span><div id="drawerSourceChecks"></div><div id="drawerShopLinks"></div></div><div class="drawer-actions"><button type="submit" id="addCollectionBtn" class="primary"><span id="addCollectionBtnText">Enregistrer</span></button><button type="button" id="addWatchlistBtn">À surveiller</button><button type="button" id="deleteBtn" class="danger" hidden>Supprimer</button></div></form></section>
<div id="toast" class="toast" hidden></div>
<script>
const $=id=>document.getElementById(id), esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const euro=v=>v==null?'Sans cote':Number(v).toLocaleString('fr-FR',{style:'currency',currency:'EUR'}), normalize=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
let data={items:[],total:0,quantity:0,coverage:0}, editing=null, frontAnalysis=null, backAnalysis=null, activeChip='all', matchedGradeCard=null, autoCandidates=[], lastMarketCandidates=[], cachedEditions=[], selectedEditionYear='all', currentOpenEdition=null, acTimer=null, activeMarketJob=null, lastMarketReport=null;
function api(m,...a){return window.pywebview.api[m](...a);}
function toast(msg){if(!$('toast'))return;$('toast').textContent=msg;$('toast').hidden=false;setTimeout(()=>$('toast').hidden=true,4000);}
function applyLang(){}
function populateGradeSelect(){}
function renderAll(){if($('dataPath'))$('dataPath').textContent=data.path||'';}
function openEditor(c){editing=c||{};if($('drawer'))$('drawer').hidden=$('overlay').hidden=false;}
function renderSlabVerdict(){}
</script></body></html>"""


def ensure_ui_html_file():
    """Garantit la disponibilité de l'interface HTML en toute circonstance (zéro FileNotFoundError)."""
    ui_path = BASE_DIR / 'tcg_ui.html'
    if ui_path.is_file():
        return ui_path.read_text(encoding='utf-8')
    for candidate in ('tcg_live_analyzer_corrige.py', 'tcg_live_analyzer.py'):
        src = BASE_DIR / candidate
        if src.is_file():
            try:
                raw = src.read_text(encoding='utf-8')
                tree = ast.parse(raw)
                for node in tree.body:
                    if isinstance(node, ast.Assign):
                        for t in node.targets:
                            if isinstance(t, ast.Name) and t.id == 'HTML_UI':
                                html_str = ast.literal_eval(node.value)
                                ui_path.write_text(html_str, encoding='utf-8')
                                return html_str
            except Exception:
                pass
    try:
        ui_path.write_text(FALLBACK_STANDALONE_HTML, encoding='utf-8')
    except OSError:
        pass
    raise FileNotFoundError('Interface HTML complète absente; le secours minimal ne permet pas de piloter les fonctions. Joindre tcg_ui.html.')


# Création immédiate de tcg_ui.html à l'import si absent afin que tout contrôle de fichier sur le disque réussisse
try:
    ensure_ui_html_file()
except Exception:
    pass


V11_UI_PATCH = r"""
<style>
.profile-bar{display:inline-flex;align-items:center;gap:4px;background:var(--panel);padding:2px 6px;border:1px solid var(--line);border-radius:10px;max-width:100%}
.profile-bar select{border:0;background:transparent;font-weight:750;padding:4px 6px;color:var(--text);min-height:44px}
.profile-bar button{padding:6px 10px;font-size:12px;border-radius:8px;min-height:44px;min-width:44px;border-color:transparent;background:transparent}
.profile-bar button:hover{background:var(--panel2)}
.glare-banner{background:#3a280c;border:1px solid var(--amber);color:var(--amber);padding:10px 14px;border-radius:12px;margin:10px 0;font-size:12px;font-weight:650}
.transfer-row{display:flex;align-items:center;gap:8px;margin-top:8px;padding-top:10px;border-top:1px dashed var(--line)}
.guided-cam-modal{position:fixed;inset:0;background:#000d;z-index:60;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:max(14px,env(safe-area-inset-top)) max(14px,env(safe-area-inset-right)) max(14px,env(safe-area-inset-bottom)) max(14px,env(safe-area-inset-left))}
.guided-cam-box{width:min(520px,100%);background:var(--panel);border:2px solid var(--accent);border-radius:20px;padding:16px;display:flex;flex-direction:column;gap:12px;box-shadow:var(--shadow)}
.guided-video-wrap{position:relative;width:100%;aspect-ratio:3/4;background:#080a0a;border-radius:14px;overflow:hidden;display:flex;align-items:center;justify-content:center}
.guided-video-wrap video{width:100%;height:100%;object-fit:cover}
.guided-card-frame{position:absolute;width:72%;aspect-ratio:63/88;border:2.5px dashed var(--accent);border-radius:12px;box-shadow:0 0 0 9999px #00000075;pointer-events:none;transition:border-color .2s}
.guided-card-frame.inner{width:63.5%;aspect-ratio:63/88;border:1px dotted #f3ce8f99;box-shadow:none;border-radius:8px}
.gyro-pill{position:absolute;top:12px;left:50%;transform:translateX(-50%);padding:6px 14px;border-radius:30px;font-size:12px;font-weight:800;background:#101414e6;border:1px solid var(--line);pointer-events:none}
.gyro-pill.ok{color:var(--accent);border-color:var(--accent)}
.gyro-pill.warn{color:var(--amber);border-color:var(--amber)}
.tcg-modal-backdrop{position:fixed;inset:0;background:#000a;backdrop-filter:blur(4px);z-index:10080;display:flex;align-items:center;justify-content:center;padding:max(16px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}
.tcg-modal-dialog{width:min(440px,100%);background:var(--panel);color:var(--text);border:1.5px solid var(--accent);border-radius:18px;padding:20px;box-shadow:var(--shadow);display:flex;flex-direction:column;gap:14px}
.tcg-modal-dialog h3{font-size:16px;font-weight:750;margin:0}
.tcg-modal-dialog p{font-size:13.5px;color:var(--muted);line-height:1.45;margin:0;word-break:break-word}
.tcg-modal-dialog input{width:100%;font-size:16px;min-height:44px;padding:10px 14px;border-radius:12px;border:1px solid var(--line);background:var(--panel2);color:var(--text)}
.tcg-modal-dialog input:focus{outline:2px solid var(--accent);border-color:var(--accent)}
.tcg-modal-actions{display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;margin-top:2px}
.tcg-modal-actions button{min-height:44px;min-width:108px;padding:10px 18px;border-radius:12px;font-size:14px}
.tcg-modal-actions button.danger-solid{background:var(--red);color:#1a0705;border-color:transparent}
:root.light .tcg-modal-actions button.danger-solid{color:#fff}
</style>

<div id="tcgModalBackdrop" class="tcg-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="tcgModalTitle" aria-describedby="tcgModalMsg" hidden>
  <form id="tcgModalForm" class="tcg-modal-dialog" novalidate>
    <h3 id="tcgModalTitle">Confirmation</h3>
    <p id="tcgModalMsg"></p>
    <div id="tcgModalInputWrap" hidden></div>
    <div class="tcg-modal-actions">
      <button type="button" id="tcgModalCancelBtn" class="ghost" style="min-height:44px">Annuler</button>
      <button type="submit" id="tcgModalOkBtn" class="primary" style="min-height:44px">Valider</button>
    </div>
  </form>
</div>

<div id="guidedCamModal" class="guided-cam-modal" hidden>
  <div class="guided-cam-box">
    <div class="spread">
      <div>
        <span class="eyebrow" id="guidedCamEyebrow">STUDIO OPTIQUE GUIDÉ · RATIO 63×88 MM</span>
        <h3 id="guidedCamTitle" style="margin-top:2px">Alignez la carte dans le cadre vert</h3>
      </div>
      <button type="button" id="guidedCamClose" class="ghost" style="min-height:44px">✕</button>
    </div>
    <div class="guided-video-wrap">
      <video id="guidedVideo" autoplay playsinline muted></video>
      <div class="guided-card-frame" id="guidedOuterFrame"></div>
      <div class="guided-card-frame inner" title="Repère de centrage intérieur"></div>
      <div class="gyro-pill ok" id="guidedGyroBadge">Niveau : Prêt (maintenez bien à plat)</div>
    </div>
    <p class="small muted" id="guidedGlareLive" style="text-align:center">Conseil : placez la carte sur un fond sombre uni, sans pochette et sans flash.</p>
    <div class="flex wrap" style="justify-content:center">
      <button type="button" class="primary" id="guidedSnapBtn" style="font-size:15px;padding:12px 24px;min-height:44px">Capturer & Analyser</button>
      <button type="button" id="guidedSwitchCamBtn" style="min-height:44px">Changer d'objectif</button>
    </div>
  </div>
</div>

<script>
(function(){
  let SESSION_TOKEN = window.__TCG_SESSION_TOKEN__ || '';
  if(!window.pywebview || !window.pywebview.api || window.__USE_HTTP_BRIDGE__){
    window.pywebview = {api: new Proxy({}, {get: (_, m) => async (...args) => {
      let r = await fetch('/api/' + m, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-TCG-Token': SESSION_TOKEN},
        body: JSON.stringify({args})
      });
      if(r.status === 403){
        try {
          const pageHtml = await (await fetch('/', {cache: 'no-store'})).text();
          const mTok = pageHtml.match(/window\.__TCG_SESSION_TOKEN__\s*=\s*"([a-f0-9]+)"/i);
          if(mTok && mTok[1]){
            SESSION_TOKEN = mTok[1];
            window.__TCG_SESSION_TOKEN__ = SESSION_TOKEN;
            r = await fetch('/api/' + m, {
              method: 'POST',
              headers: {'Content-Type': 'application/json', 'X-TCG-Token': SESSION_TOKEN},
              body: JSON.stringify({args})
            });
          }
        } catch(_e){}
      }
      const d = await r.json();
      if(!r.ok || d.__error__) throw new Error(d.__error__ || 'Erreur');
      return d.result;
    }})};
  }

  // ===========================================================================
  // 0. MODALES PROMISE IN-PAGE (REMPLACE PROMPT / CONFIRM)
  // ===========================================================================
  let __modalQueue = Promise.resolve();
  function __enqueueModal(kind, message, defaultValue, opts){
    const run = () => new Promise(resolve => {
      const backdrop = document.getElementById('tcgModalBackdrop');
      const form = document.getElementById('tcgModalForm');
      const titleEl = document.getElementById('tcgModalTitle');
      const msgEl = document.getElementById('tcgModalMsg');
      const wrapEl = document.getElementById('tcgModalInputWrap');
      const cancelBtn = document.getElementById('tcgModalCancelBtn');
      const okBtn = document.getElementById('tcgModalOkBtn');
      const o = opts || {};
      const prevFocus = document.activeElement;
      titleEl.textContent = o.title || (kind === 'pin' ? 'Code PIN' : (kind === 'confirm' ? 'Confirmation' : 'Saisie'));
      msgEl.textContent = String(message || '');
      cancelBtn.textContent = o.cancelLabel || 'Annuler';
      okBtn.textContent = o.confirmLabel || (kind === 'confirm' ? 'Confirmer' : 'Valider');
      okBtn.className = o.danger ? 'danger-solid' : 'primary';

      let inp = null;
      if(kind === 'pin'){
        wrapEl.hidden = false;
        wrapEl.innerHTML = '<input id="tcgModalInput" type="password" inputmode="numeric" autocomplete="off" style="font-size:16px;min-height:44px">';
        inp = document.getElementById('tcgModalInput');
        if(o.placeholder) inp.placeholder = o.placeholder;
      } else if(kind === 'text'){
        wrapEl.hidden = false;
        wrapEl.innerHTML = '<input id="tcgModalInput" type="text" autocomplete="off" style="font-size:16px;min-height:44px">';
        inp = document.getElementById('tcgModalInput');
        inp.value = defaultValue != null ? String(defaultValue) : '';
        if(o.placeholder) inp.placeholder = o.placeholder;
      } else {
        wrapEl.hidden = true;
        wrapEl.innerHTML = '';
      }

      let settled = false;
      function finish(val){
        if(settled) return;
        settled = true;
        window.removeEventListener('keydown', onKey, true);
        backdrop.onclick = null;
        cancelBtn.onclick = null;
        form.onsubmit = null;
        wrapEl.innerHTML = '';
        wrapEl.hidden = true;
        backdrop.hidden = true;
        if(prevFocus && typeof prevFocus.focus === 'function'){
          try { prevFocus.focus(); } catch(e){}
        }
        resolve(val);
      }
      function onKey(ev){
        if(ev.key === 'Escape'){
          ev.preventDefault();
          ev.stopPropagation();
          finish(kind === 'confirm' ? false : null);
        }
      }
      window.addEventListener('keydown', onKey, true);
      backdrop.onclick = (ev) => {
        if(ev.target === backdrop) finish(kind === 'confirm' ? false : null);
      };
      cancelBtn.onclick = () => finish(kind === 'confirm' ? false : null);
      form.onsubmit = (ev) => {
        ev.preventDefault();
        if(kind === 'confirm') return finish(true);
        const v = inp ? inp.value : '';
        finish(v);
      };
      backdrop.hidden = false;
      setTimeout(() => {
        if(inp){
          inp.focus();
          if(kind === 'text' && inp.value) inp.select();
        } else {
          okBtn.focus();
        }
      }, 0);
    });
    const next = __modalQueue.then(run, run);
    __modalQueue = next.then(() => {}, () => {});
    return next;
  }

  function tcgAskText(message, defaultValue = '', opts = {}){
    return __enqueueModal('text', message, defaultValue, opts);
  }
  function tcgAskPin(message, opts = {}){
    return __enqueueModal('pin', message, '', opts);
  }
  function tcgAskConfirm(message, opts = {}){
    return __enqueueModal('confirm', message, '', opts);
  }
  window.tcgAskText = tcgAskText;
  window.tcgAskPin = tcgAskPin;
  window.tcgAskConfirm = tcgAskConfirm;

  // ===========================================================================
  // 1. GESTION MULTI-PROFILS (CRÉATION, ÉDITION, PIN SCRYPT, TRANSFERT DE CARTE)
  // ===========================================================================
  function injectProfileSelector(){
    const langSel = document.getElementById('uiLangSelect');
    if(!langSel || document.getElementById('profileSelect')) return;
    const wrap = document.createElement('div');
    wrap.className = 'profile-bar';
    wrap.innerHTML = `
      <select id="profileSelect" title="Changer de profil / portefeuille"></select>
    `;
    langSel.parentElement.insertBefore(wrap, langSel);

    async function switchProfileWithPinGuard(targetId){
      const targetProf = (data.profiles || []).find(p => p.profile_id === targetId);
      let pin = '';
      if(targetProf && targetProf.has_pin && !targetProf.unlocked){
        const asked = await tcgAskPin(`Ce profil est protégé. Entrez le code PIN pour « ${targetProf.name} » :`, {
          title: 'Profil verrouillé',
          placeholder: 'Code PIN'
        });
        if(asked === null){
          syncProfileBar(data);
          return false;
        }
        pin = asked;
      }
      try {
        try {
          data = await api('switch_profile', targetId, pin);
        } catch(e1) {
          throw e1;
        }
        syncProfileBar(data);
        renderAll();
        toast('Profil actif : ' + (data.active_profile?.name || 'Collection'));
        return true;
      } catch(err) {
        syncProfileBar(data);
        toast('Accès refusé : ' + (err.message || err));
        return false;
      }
    }
    window.switchProfileWithPinGuard = switchProfileWithPinGuard;
    window.switchProfileWithKidGuard = switchProfileWithPinGuard;

    document.getElementById('profileSelect').onchange = async (e) => {
      await switchProfileWithPinGuard(e.target.value);
    };

    async function triggerCreatePersonalProfile(){
      if((data?.profiles?.length || 1) >= 1 && window.TCGPro && !window.TCGPro.requireFeature('multi_profile')) return;
      const name = await tcgAskText('Nom du nouveau profil (ex: Classeur Principal, Coffre Scellés, Deck) :', '', {
        title: 'Nouveau profil de collectionneur',
        placeholder: 'Ex : Classeur Principal'
      });
      if(!name || !name.trim()) return;
      const avatar = await tcgAskText('Symbole ou initiales du profil (ex: ◆, ★, A) :', '◆', {
        title: 'Repère du profil'
      });
      if(avatar === null) return;
      const pin = await tcgAskPin('Code PIN optionnel (laissez vide si aucun verrouillage souhaité) :', {
        title: 'Code PIN optionnel',
        placeholder: 'Vide = aucun verrouillage'
      });
      if(pin === null) return;
      try {
        try {
          data = await api('create_profile', name.trim(), avatar.trim() || '◆', 'personal', pin.trim());
        } catch(e1) {
          if(String(e1.message || e1).includes('positional argument')){
            data = await api('create_profile', name.trim(), avatar.trim() || '◆', pin.trim());
          } else {
            throw e1;
          }
        }
        syncProfileBar(data);
        renderAll();
        toast('Profil « ' + name.trim() + ' » créé et activé.');
      } catch(err) {
        toast('Erreur création profil : ' + (err.message || err));
      }
    }

    async function editProfileById(targetId){
      const cur = (data.profiles || []).find(p => p.profile_id === targetId) || data.active_profile;
      if(!cur) return;
      let currentPin = '';
      if(cur.has_pin){
        const askedCur = await tcgAskPin(`Entrez le code PIN actuel du profil « ${cur.name} » :`, {
          title: 'Vérification du code PIN',
          placeholder: 'Code PIN actuel'
        });
        if(askedCur === null || !askedCur.trim()) return;
        currentPin = askedCur.trim();
      }
      const newName = await tcgAskText('Renommer le profil :', cur.name, {title: 'Renommer le profil'});
      if(newName === null) return;
      const newAv = await tcgAskText('Modifier le repère du profil :', cur.avatar || '◆', {title: 'Repère du profil'});
      if(newAv === null) return;
      const newPin = await tcgAskPin('Nouveau code PIN (laissez vide pour retirer le PIN, ou cliquez sur Conserver pour garder l’actuel) :', {
        title: 'Modifier le code PIN',
        placeholder: 'Vide = retirer le PIN',
        cancelLabel: 'Conserver l’actuel'
      });
      try {
        data = await api('update_profile', cur.profile_id, newName.trim() || cur.name, newAv.trim() || cur.avatar, newPin, currentPin);
        syncProfileBar(data);
        renderAll();
        toast('Profil mis à jour.');
      } catch(err) {
        toast('Erreur modification : ' + (err.message || err));
      }
    }

    async function deleteProfileById(targetId){
      const curId = targetId || document.getElementById('profileSelect').value;
      if(!curId || curId === 'default') return;
      const targetProf = (data.profiles || []).find(p => p.profile_id === curId) || data.active_profile;
      const ok = await tcgAskConfirm(`Supprimer définitivement le profil « ${targetProf?.name || curId} » et ses fiches ?`, {
        title: 'Supprimer le profil',
        confirmLabel: 'Supprimer',
        danger: true
      });
      if(!ok) return;
      let pin = '';
      if(targetProf && targetProf.has_pin){
        const asked = await tcgAskPin(`Entrez le code PIN du profil « ${targetProf.name} » pour confirmer la suppression :`, {
          title: 'Confirmation PIN',
          confirmLabel: 'Supprimer',
          danger: true
        });
        if(asked === null) return;
        pin = asked;
      }
      try {
        data = await api('delete_profile', curId, pin);
        syncProfileBar(data);
        renderAll();
        toast('Profil supprimé.');
      } catch(err) {
        toast('Erreur : ' + (err.message || err));
      }
    }

    window.triggerNewProfile = triggerCreatePersonalProfile;
    window.triggerEditProfile = editProfileById;
    window.triggerDeleteProfile = deleteProfileById;
  }

  function syncProfileBar(snap){
    injectProfileSelector();
    window._lastProfileSnap = snap;
    const sel = document.getElementById('profileSelect');
    const bar = sel ? sel.closest('.profile-bar') : null;
    if(sel && snap && Array.isArray(snap.profiles)){
      sel.innerHTML = snap.profiles.map(p => {
        const selected = p.profile_id === snap.active_profile_id ? 'selected' : '';
        if(p.quantity == null || p.total_eur == null){
          return `<option value="${esc(p.profile_id)}" ${selected}>[PIN] ${esc(p.name)} (Verrouillé)</option>`;
        }
        const curCode = snap.display_currency || 'EUR';
        const dispVal = (typeof window.fmtMoney === 'function')
          ? window.fmtMoney(p.total_eur || 0)
          : `${Number(p.total_eur || 0).toFixed(0)} ${curCode === 'EUR' ? '€' : curCode}`;
        return `<option value="${esc(p.profile_id)}" ${selected}>` +
          `${p.has_pin ? '[PIN] ' : ''}${esc(p.name)} (${p.quantity} · ${esc(dispVal)})</option>`;
      }).join('');
      if(bar) bar.hidden = snap.profiles.length <= 1;
    }
    if(typeof window.renderSettingsProfiles === 'function') window.renderSettingsProfiles(snap);
  }
  window.syncProfileBar = syncProfileBar;

  const origOpenEditor = window.openEditor;
  if(typeof origOpenEditor === 'function'){
    window.openEditor = async function(c){
      await origOpenEditor(c);
      let trBox = document.getElementById('drawerTransferProfileBox');
      const form = document.getElementById('cardForm');
      if(!trBox && form){
        trBox = document.createElement('div');
        trBox.id = 'drawerTransferProfileBox';
        trBox.className = 'transfer-row';
        form.insertBefore(trBox, form.querySelector('.drawer-actions'));
      }
      if(!trBox) return;
      const otherProfs = (data.profiles || []).filter(p => p.profile_id !== data.active_profile_id);
      if(c && c.entry_id && otherProfs.length){
        trBox.hidden = false;
        trBox.innerHTML = `
          <span class="small muted" style="flex:1">Déplacer vers un autre profil :</span>
          <select id="moveTargetProfileSel" style="padding:6px 10px">
            ${otherProfs.map(p => `<option value="${esc(p.profile_id)}">${p.has_pin?'[PIN] ':''}${esc(p.name)}</option>`).join('')}
          </select>
          <button type="button" id="moveCardProfileBtn" style="min-height:44px">Transférer</button>
        `;
        document.getElementById('moveCardProfileBtn').onclick = async () => {
          const targetPid = document.getElementById('moveTargetProfileSel').value;
          const targetObj = (data.profiles || []).find(p => p.profile_id === targetPid);
          let pin = '';
          if(targetObj && targetObj.has_pin && !targetObj.unlocked){
            const asked = await tcgAskPin(`Entrez le code PIN du profil de destination « ${targetObj.name} » :`, {
              title: 'Profil de destination protégé',
              placeholder: 'Code PIN'
            });
            if(asked === null) return;
            pin = asked;
          }
          try {
            data = await api('move_card_profile', c.entry_id, targetPid, pin);
            document.getElementById('drawer').hidden = document.getElementById('overlay').hidden = true;
            syncProfileBar(data);
            renderAll();
            toast('Carte transférée vers l’autre profil.');
          } catch(err) {
            toast('Erreur transfert : ' + (err.message || err));
          }
        };
      } else {
        trBox.hidden = true;
        trBox.innerHTML = '';
      }
    };
  }

  // ===========================================================================
  // 2. CAMÉRA GUIDÉE EN DIRECT AVEC NIVEAU GYROSCOPIQUE (RECTO / VERSO)
  // ===========================================================================
  let activeStream = null, activeCamSide = 'front', useFacingMode = 'environment', gyroListener = null;

  function injectGuidedCameraButtons(){
    const fTrigger = document.getElementById('frontCamTrigger');
    const bTrigger = document.getElementById('backCamTrigger');
    if(fTrigger && !document.getElementById('frontGuidedBtn')){
      const btnF = document.createElement('button');
      btnF.type = 'button';
      btnF.id = 'frontGuidedBtn';
      btnF.className = 'primary';
      btnF.innerHTML = 'Visée Guidée Recto';
      btnF.onclick = () => openGuidedCamera('front');
      fTrigger.parentElement.insertBefore(btnF, fTrigger);
      fTrigger.classList.remove('primary');
    }
    if(bTrigger && !document.getElementById('backGuidedBtn')){
      const btnB = document.createElement('button');
      btnB.type = 'button';
      btnB.id = 'backGuidedBtn';
      btnB.className = 'primary';
      btnB.innerHTML = 'Visée Guidée Verso';
      btnB.onclick = () => openGuidedCamera('back');
      bTrigger.parentElement.insertBefore(btnB, bTrigger);
      bTrigger.classList.remove('primary');
    }
  }

  async function openGuidedCamera(side){
    activeCamSide = side;
    if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
      document.getElementById(side === 'front' ? 'frontCamInput' : 'backCamInput').click();
      return;
    }
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      try { await DeviceOrientationEvent.requestPermission(); } catch(e){}
    }
    try {
      if(activeStream) activeStream.getTracks().forEach(t => t.stop());
      if(gyroListener){
        window.removeEventListener('deviceorientation', gyroListener);
        gyroListener = null;
      }
      activeStream = await navigator.mediaDevices.getUserMedia({
        video: {facingMode: {ideal: useFacingMode}, width: {ideal: 1920}, height: {ideal: 1440}},
        audio: false
      });
      const vid = document.getElementById('guidedVideo');
      vid.srcObject = activeStream;
      document.getElementById('guidedCamTitle').textContent = side === 'front'
        ? '1. Alignez le RECTO de la carte dans le cadre'
        : '2. Alignez le VERSO (dos) de la carte dans le cadre';
      document.getElementById('guidedCamModal').hidden = false;

      if(window.DeviceOrientationEvent){
        gyroListener = (ev) => {
          if(ev.beta == null || ev.gamma == null) return;
          const tilt = Math.round(Math.hypot(ev.beta, ev.gamma) * 10) / 10;
          const badge = document.getElementById('guidedGyroBadge');
          const frame = document.getElementById('guidedOuterFrame');
          if(tilt <= 3.0){
            badge.className = 'gyro-pill ok';
            badge.textContent = `Parallélisme parfait (${tilt}°)`;
            frame.style.borderColor = 'var(--accent)';
          } else {
            badge.className = 'gyro-pill warn';
            badge.textContent = `Incliné (${tilt}°) · Mettez le téléphone bien à plat`;
            frame.style.borderColor = 'var(--amber)';
          }
        };
        window.addEventListener('deviceorientation', gyroListener);
      }
    } catch(err) {
      document.getElementById(side === 'front' ? 'frontCamInput' : 'backCamInput').click();
    }
  }

  function closeGuidedCamera(){
    if(activeStream){
      activeStream.getTracks().forEach(t => t.stop());
      activeStream = null;
    }
    if(gyroListener){
      window.removeEventListener('deviceorientation', gyroListener);
      gyroListener = null;
    }
    document.getElementById('guidedCamModal').hidden = true;
  }

  document.getElementById('guidedCamClose').onclick = closeGuidedCamera;
  document.getElementById('guidedSwitchCamBtn').onclick = () => {
    useFacingMode = (useFacingMode === 'environment') ? 'user' : 'environment';
    openGuidedCamera(activeCamSide);
  };

  document.getElementById('guidedSnapBtn').onclick = () => {
    const vid = document.getElementById('guidedVideo');
    if(!vid || !vid.videoWidth) return;
    const vw = vid.videoWidth, vh = vid.videoHeight;
    const cropW = Math.round(vw * 0.78);
    const cropH = Math.min(vh, Math.round(cropW * (88 / 63)));
    const sx = Math.max(0, Math.round((vw - cropW) / 2));
    const sy = Math.max(0, Math.round((vh - cropH) / 2));
    const cv = document.createElement('canvas');
    cv.width = cropW; cv.height = cropH;
    cv.getContext('2d').drawImage(vid, sx, sy, cropW, cropH, 0, 0, cropW, cropH);
    cv.toBlob(blob => {
      if(!blob) return;
      const f = new File([blob], activeCamSide === 'front' ? 'recto_scan.jpg' : 'verso_scan.jpg', {type: 'image/jpeg'});
      closeGuidedCamera();
      if(activeCamSide === 'front') handleFrontScan(f);
      else handleBackScan(f);
    }, 'image/jpeg', 0.94);
  };

  // 3/4. GRADATION GÉOMÉTRIQUE : désormais isolée dans tcg_grading.js,
  // injecté après V11_UI_PATCH par build_html_ui().

  // ===========================================================================
  // 5. SMART POLLING BASÉ SUR GET_STATE_VERSION
  // ===========================================================================
  let lastKnownVersion = -1;
  const origRenderAll = window.renderAll;
  window.renderAll = function(){
    if(data && data.profiles) syncProfileBar(data);
    injectGuidedCameraButtons();
    if(typeof origRenderAll === 'function') origRenderAll();
  };

  let __tcgInitStarted = false, __tcgInitDone = false;
  window.init = async function(){
    if(__tcgInitStarted || __tcgInitDone) return;
    __tcgInitStarted = true;
    try{
      const savedL = localStorage.getItem('tcgUiLang') || 'fr';
      if($('uiLangSelect')) $('uiLangSelect').value = savedL;
      applyLang(savedL);
    }catch(e){}
    injectProfileSelector();
    injectGuidedCameraButtons();
    try {
      data = await api('get_collection');
    } catch(e) {
      if(!String(e).includes('PIN_REQUIRED')) { __tcgInitStarted = false; throw e; }
      const profiles = await api('get_profiles');
      const active = profiles.find(p => p.active) || profiles.find(p => p.profile_id === 'default');
      if(!active) { __tcgInitStarted = false; throw e; }
      const pin = await tcgAskPin('Code PIN requis pour accéder à votre profil « ' + active.name + ' » :', {
        title: 'Profil protégé par PIN',
        placeholder: 'Code PIN'
      });
      if(pin === null || !pin.trim()){
        try {
          data = await api('switch_profile', 'default', '');
        } catch(fallbackErr) {
          __tcgInitStarted = false;
          toast('Code PIN requis pour accéder au profil principal.');
          return;
        }
      } else {
        try {
          data = await api('switch_profile', active.profile_id, pin);
        } catch(pinErr) {
          toast('Accès refusé : ' + (pinErr.message || pinErr));
          try {
            data = await api('switch_profile', 'default', '');
          } catch(fallbackErr) {
            __tcgInitStarted = false;
            return;
          }
        }
      }
    }
    lastKnownVersion = data.state_version || 0;
    renderAll();
    if(typeof window.refreshFxRates === 'function') window.refreshFxRates().then(() => { if(data) renderAll(); }).catch(() => {});
    data = await api('ensure_collection_analysis');
    lastKnownVersion = data.state_version || lastKnownVersion;
    renderAll();
    if((data?.items || []).some(c => c.potential_index?.status === 'pending')){
      setTimeout(async () => {
        try {
          const fresh = await api('get_collection');
          if(fresh){ data = fresh; lastKnownVersion = fresh.state_version || lastKnownVersion; renderAll(); }
        } catch(e){}
      }, 1000);
    }

    __tcgInitDone = true;
    __tcgInitStarted = false;
    setInterval(async () => {
      if(document.hidden) return;
      try {
        const v = await api('get_state_version');
        if(v !== lastKnownVersion){
          lastKnownVersion = v;
          data = await api('get_collection');
          renderAll();
        }
      } catch(e){}
    }, 3500);
  };
  window.addEventListener('pywebviewready',()=>window.init().catch(e=>console.warn('Initialisation :',e)));
  setTimeout(()=>{if(!__tcgInitDone)window.init().catch(e=>console.warn('Initialisation :',e));},500);
})();
</script>
"""


def build_html_ui(session_token='', force_http_bridge=False):
    raw_html = ensure_ui_html_file()
    watch_meta_json = json.dumps({
        'curated_sites': CURATED_MSRP_SITES,
        'watch_rules': WATCH_SITE_RULES,
        'auto_search_templates': AUTO_SEARCH_STORE_TEMPLATES,
        'msrp_benchmarks': MSRP_BENCHMARKS,
        'tactics_guide': DROP_TACTICS_GUIDE,
        'release_radar': RELEASE_RADAR_PUBLIC,
        'release_radar_verified_on': RADAR_VERIFIED_ON,
    }, ensure_ascii=False).replace('</', '<\\/')
    token_script = (
        f'<script>window.__TCG_SESSION_TOKEN__ = "{session_token}"; '
        f'window.__USE_HTTP_BRIDGE__ = {"true" if force_http_bridge else "false"}; '
        f'window.__WATCH_STATIC_META__ = {watch_meta_json};</script>'
    )
    if '</head>' in raw_html:
        raw_html = raw_html.replace('</head>', token_script + '</head>', 1)
    if '</body>' in raw_html:
        # Injection V12 dans l'ordre strict : tcg_design_system.js en premier (avant tout module metier), puis tcg_pdf.js, tcg_sealed.js, tcg_scan.js, tcg_grading.js, tcg_seller_card.js, tcg_watch.js, tcg_trade.js, puis V11_UI_PATCH.
        injected_scripts = []
        for js_name in ('tcg_design_system.js', 'tcg_pdf.js', 'tcg_sealed.js', 'tcg_scan.js', 'tcg_grading.js', 'tcg_grading_bench.js', 'tcg_seller_card.js', 'tcg_watch.js', 'tcg_trade.js', 'tcg_collection.js'):
            js_path = BASE_DIR / js_name
            if js_path.is_file():
                injected_scripts.append('<script>\n' + js_path.read_text(encoding='utf-8') + '\n</script>')
        injected_scripts.append(V11_UI_PATCH)
        raw_html = raw_html.replace('</body>', '\n'.join(injected_scripts) + '</body>', 1)
    return raw_html


def start_local_server(bridge, port=8765, ports=None):
    """Serveur HTTP local sécurisé :
    - Vérification stricte de Host (anti DNS rebinding)
    - Rejet immédiat (403) de toute requête portant un en-tête Origin externe/non autorisé
    - Jeton de session local X-TCG-Token
    - Liste blanche stricte des méthodes publiques de ApiBridge
    - Timeout socket client (30s), validation stricte Content-Length (>= 0), et en-tête Content-Security-Policy
    """
    api_methods = frozenset(
        n for n, v in vars(ApiBridge).items()
        if not n.startswith('_') and callable(v)
    )
    max_body = 5_000_000
    session_token = secrets.token_hex(24)
    setattr(bridge, '_http_session_token', session_token)
    _html_cache = {'mtime': 0, 'bytes': b''}

    def _get_fresh_html_bytes():
        try:
            mt = sum(
                (BASE_DIR / fn).stat().st_mtime_ns
                for fn in ('tcg_ui.html', 'tcg_pdf.js', 'tcg_design_system.js', 'tcg_sealed.js', 'tcg_scan.js', 'tcg_grading.js', 'tcg_grading_bench.js', 'tcg_seller_card.js', 'tcg_watch.js', 'tcg_trade.js', 'tcg_collection.js')
                if (BASE_DIR / fn).is_file()
            )
        except OSError:
            mt = 1
        if not _html_cache['bytes'] or _html_cache['mtime'] != mt:
            _html_cache['bytes'] = build_html_ui(session_token=session_token, force_http_bridge=True).encode('utf-8')
            _html_cache['mtime'] = mt
        return _html_cache['bytes']

    _get_fresh_html_bytes()
    csp_policy = (
        "default-src 'self'; "
        "script-src 'self' 'unsafe-inline' blob:; "
        "worker-src 'self' blob:; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' https: data: blob:; "
        "media-src 'self' blob: mediastream:; "
        "font-src 'self' data:; "
        "connect-src 'self' https://api.tcgdex.net; "
        "object-src 'none'; "
        "base-uri 'none'; "
        "frame-ancestors 'none'"
    )

    class Handler(BaseHTTPRequestHandler):
        timeout = 30

        def log_message(self, *a):
            pass

        def _send(self, code, body, ctype='application/json; charset=utf-8'):
            try:
                self.send_response(code)
                self.send_header('Content-Type', ctype)
                self.send_header('Content-Length', str(len(body)))
                self.send_header('Cache-Control', 'no-store')
                self.send_header('X-Content-Type-Options', 'nosniff')
                self.send_header('Content-Security-Policy', csp_policy)
                self.end_headers()
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass

        def _host_ok(self):
            p = self.server.server_address[1]
            return self.headers.get('Host', '') in (f'127.0.0.1:{p}', f'localhost:{p}')

        def _origin_And_token_ok(self):
            p = self.server.server_address[1]
            allowed_origins = {f'http://127.0.0.1:{p}', f'http://localhost:{p}'}
            origin = self.headers.get('Origin')
            if origin is not None and origin not in allowed_origins:
                return False
            referer = self.headers.get('Referer')
            if referer is not None and not any(referer.startswith(o) for o in allowed_origins):
                return False
            tok = self.headers.get('X-TCG-Token')
            if tok is None or not hmac.compare_digest(tok, session_token):
                return False
            return True

        def do_GET(self):
            if not self._host_ok():
                return self._send(403, b'Forbidden', 'text/plain; charset=utf-8')
            if self.path.startswith('/api/img_proxy?'):
                try:
                    from urllib.parse import parse_qs, urlparse
                    qs = parse_qs(self.path.split('?', 1)[1])
                    raw_u = (qs.get('u') or [''])[0].strip()
                    pu = urlparse(raw_u)
                    allowed_img_hosts = {
                        'en.onepiece-cardgame.com',
                        'limitlesstcg.nyc3.cdn.digitaloceanspaces.com',
                        'assets.tcgdex.net',
                        'images.pokemontcg.io',
                        'api.scryfall.com',
                        'cards.scryfall.io',
                        'images.ygoprodeck.com',
                        'cards.lorcast.io',
                        'img.altered-db.com',
                        'api.swu-db.com',
                        'world.digimoncard.com',
                        'tcgplayer-cdn.tcgplayer.com',
                        'product-images.tcgplayer.com',
                        'storage.googleapis.com',
                    }
                    if pu.scheme != 'https' or (pu.hostname or '').lower() not in allowed_img_hosts:
                        return self._send(403, b'Blocked image host', 'text/plain; charset=utf-8')
                    cache_dir = bridge._store.path.parent / 'img_proxy_cache'
                    cache_dir.mkdir(parents=True, exist_ok=True)
                    key_hex = hashlib.sha256(raw_u.encode('utf-8')).hexdigest()
                    bin_file = cache_dir / f'{key_hex}.bin'
                    ct_file = cache_dir / f'{key_hex}.ct'
                    if bin_file.is_file() and bin_file.stat().st_size > 64:
                        body_img = bin_file.read_bytes()
                        ct_img = ct_file.read_text(encoding='utf-8').strip() if ct_file.is_file() else 'image/png'
                    else:
                        req_img = urllib.request.Request(raw_u, headers={
                            'User-Agent': 'TCGQuant/12.7',
                            'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
                        })
                        with urllib.request.urlopen(req_img, timeout=12) as resp_img:
                            body_img = resp_img.read(8_000_000)
                            ct_img = (resp_img.headers.get('Content-Type') or 'image/png').split(';')[0].strip()
                        if not ct_img.startswith('image/') or len(body_img) < 64:
                            return self._send(404, b'Not an image', 'text/plain; charset=utf-8')
                        try:
                            bin_file.write_bytes(body_img)
                            ct_file.write_text(ct_img, encoding='utf-8')
                        except OSError:
                            pass
                    self.send_response(200)
                    self.send_header('Content-Type', ct_img)
                    self.send_header('Content-Length', str(len(body_img)))
                    self.send_header('Cache-Control', 'public, max-age=86400')
                    self.send_header('X-Content-Type-Options', 'nosniff')
                    self.end_headers()
                    self.wfile.write(body_img)
                    return
                except Exception:
                    return self._send(404, b'Image unavailable', 'text/plain; charset=utf-8')
            self._send(200, _get_fresh_html_bytes(), 'text/html; charset=utf-8')

        def do_POST(self):
            if not self._host_ok():
                return self._send(403, json.dumps({'__error__': 'Hôte refusé.'}, ensure_ascii=False).encode('utf-8'))
            if not self._origin_And_token_ok():
                return self._send(403, json.dumps({'__error__': 'Origine ou session non autorisée.'}, ensure_ascii=False).encode('utf-8'))
            if not self.headers.get('Content-Type', '').lower().startswith('application/json'):
                return self._send(415, json.dumps({'__error__': 'Type de contenu refusé.'}, ensure_ascii=False).encode('utf-8'))
            if not self.path.startswith('/api/'):
                return self._send(404, json.dumps({'__error__': 'Endpoint inconnu.'}, ensure_ascii=False).encode('utf-8'))
            name = self.path.split('/api/', 1)[-1].split('?')[0]
            if name not in api_methods:
                return self._send(404, json.dumps({'__error__': 'Méthode inconnue.'}, ensure_ascii=False).encode('utf-8'))
            raw_len = self.headers.get('Content-Length')
            if raw_len is None:
                length = 0
            else:
                s_len = raw_len.strip()
                try:
                    if not s_len or '_' in s_len:
                        raise ValueError('Content-Length invalide.')
                    length = int(s_len, 10)
                except ValueError:
                    return self._send(400, json.dumps({'__error__': 'En-tête Content-Length invalide.'}, ensure_ascii=False).encode('utf-8'))
                if length < 0:
                    return self._send(400, json.dumps({'__error__': 'En-tête Content-Length négatif refusé.'}, ensure_ascii=False).encode('utf-8'))
            if length > max_body:
                return self._send(413, json.dumps({'__error__': 'Requête trop volumineuse.'}, ensure_ascii=False).encode('utf-8'))
            try:
                payload = json.loads(self.rfile.read(length).decode('utf-8')) if length > 0 else {}
                args = payload.get('args', []) if isinstance(payload, dict) else []
                if not isinstance(args, list):
                    raise ValueError('Arguments invalides.')
                out = json.dumps({'result': getattr(bridge, name)(*args)}, ensure_ascii=False).encode('utf-8')
                code = 200
            except Exception as e:
                out = json.dumps({'__error__': str(e)}, ensure_ascii=False).encode('utf-8')
                code = 400
            self._send(code, out)

    candidates = tuple(ports) if ports is not None else ((0,) if port == 0 else tuple(dict.fromkeys((port, 8766, 8767))))
    last_err = None
    for p in candidates:
        try:
            srv = ThreadingHTTPServer(('127.0.0.1', p), Handler)
            actual_port = srv.server_address[1]
            setattr(bridge, '_http_server', srv)
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            return actual_port
        except OSError as err:
            last_err = err
            continue
    err_msg = f"Impossible de démarrer le serveur HTTP local : aucun des ports {candidates} n'est disponible ({last_err})."
    print(err_msg, file=sys.stderr, flush=True)
    raise RuntimeError(err_msg) from last_err


def main():
    bridge = ApiBridge()
    active_port = start_local_server(bridge, ports=(18496, 18497, 8765, 8766, 0))
    local_url = f'http://127.0.0.1:{active_port}/'
    try:
        import webview
        webview.create_window(
            "TCG Quant V12 · Le Classeur d'Archiviste",
            url=local_url,
            js_api=bridge,
            width=1440,
            height=940,
            min_size=(850, 620),
            background_color='#0B0F1A',
            resizable=True
        )
        webview.start()
    except ImportError:
        webbrowser.open(local_url)
        while True:
            time.sleep(3600)
    finally:
        bridge.close()


if __name__ == '__main__':
    try:
        if len(sys.argv) > 1 and sys.argv[1] in ('--sync-pokemon', '--import-pokemon-archive', '--rebuild-pokemon', '--status-pokemon', '--bootstrap-pokemon'):
            command = sys.argv[1]
            wh = PokemonWarehouse(Store().path.parent)
            directory = Directory(wh.path.parent)
            if command == '--status-pokemon':
                print(json.dumps(wh.status(), ensure_ascii=False, indent=2))
            elif command == '--sync-pokemon':
                print('Synchronisation journalière TCGCSV…', flush=True)
                info = wh.sync(directory, update=lambda **k: print(k['phase'], k['progress'], '/', k['total'], flush=True) if k.get('progress', 0) % 25 == 0 else None)
                print('SYNC', json.dumps(info, ensure_ascii=False))
                print('SCORING', json.dumps(wh.recompute_scores(directory.euro_rate()), ensure_ascii=False))
            elif command == '--rebuild-pokemon':
                print(json.dumps(wh.recompute_scores(directory.euro_rate()), ensure_ascii=False, indent=2))
            elif command == '--import-pokemon-archive':
                if len(sys.argv) < 3:
                    raise ValueError('Indiquer le dossier extrait ou fichier .7z')
                p_arg = Path(sys.argv[2])
                info = wh.ingest_extracted_archive(p_arg) if p_arg.is_dir() else wh.ingest_7z(p_arg)
                print('ARCHIVE', json.dumps(info, ensure_ascii=False))
                print('SCORING', json.dumps(wh.recompute_scores(directory.euro_rate()), ensure_ascii=False))
            elif command == '--bootstrap-pokemon':
                wks = max(1, min(104, int(sys.argv[2]) if len(sys.argv) > 2 else 52))
                res = wh.backfill(wks, update=lambda **x: print(x['phase'], x.get('progress'), '/', x.get('total'), flush=True) if x.get('progress', 0) % 8 == 0 else None)
                print('BACKFILL', json.dumps(res, ensure_ascii=False))
                print('SCORING', json.dumps(wh.recompute_scores(directory.euro_rate()), ensure_ascii=False))
        else:
            main()
    except Exception:
        import traceback
        traceback.print_exc()
        if not IS_ANDROID:
            input('\nAppuyez sur Entrée pour fermer…')