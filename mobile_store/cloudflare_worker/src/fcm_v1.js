/**
 * TCG Quant — Push FCM HTTP v1 sans dépendance (Worker / Node-testable)
 *
 * Signe un JWT OAuth2 RS256 via crypto.subtle natif (zéro npm), échange contre
 * un access token Google (cache ~50 min en RAM d'isolat), puis envoie UNE requête
 * par drop sur le topic FCM du produit (`/topics/drop_<key>`).
 *
 * Mode dry-run automatique et propre si les secrets FCM_PROJECT_ID /
 * FCM_CLIENT_EMAIL / FCM_PRIVATE_KEY ne sont pas configurés — aucune exception,
 * simple trace dans le résultat pour /watch/status.
 *
 * Zéro PII : aucun token utilisateur n'est stocké — les appareils s'abonnent
 * eux-mêmes aux topics publics `drop_<key>` côté Android.
 */

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const TOKEN_CACHE_MS = 50 * 60 * 1000; // 50 min (les tokens Google vivent 1 h)

function b64url(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlEncode(obj) {
  return b64url(new TextEncoder().encode(JSON.stringify(obj)));
}

function pemToDer(pem) {
  const clean = String(pem || '')
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** JWT RS256 signé — exporté pour les tests round-trip. */
export async function signServiceAccountJwt({ clientEmail, privateKeyPem, scope = FCM_SCOPE, audience = OAUTH_TOKEN_URL, nowSec = null }) {
  const now = nowSec != null ? nowSec : Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: clientEmail,
    scope,
    aud: audience,
    iat: now,
    exp: now + 3600
  };
  const unsigned = b64urlEncode(header) + '.' + b64urlEncode(payload);
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(unsigned)
  );
  return unsigned + '.' + b64url(sig);
}

// Cache access token par isolat — la clé inclut l'email pour ne pas mélanger
// les comptes si le secret change.
const tokenCache = new Map();

async function getAccessToken(env) {
  const email = String(env.FCM_CLIENT_EMAIL || '');
  const cacheKey = email;
  const hit = tokenCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit.token;

  const jwt = await signServiceAccountJwt({
    clientEmail: email,
    privateKeyPem: env.FCM_PRIVATE_KEY
  });
  const resp = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + encodeURIComponent(jwt)
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error('oauth_token_http_' + resp.status + ' ' + txt.slice(0, 120));
  }
  const data = await resp.json();
  if (!data || !data.access_token) throw new Error('oauth_token_empty');
  tokenCache.set(cacheKey, { token: data.access_token, expiresAt: Date.now() + TOKEN_CACHE_MS });
  if (tokenCache.size > 8) tokenCache.clear();
  return data.access_token;
}

export function fcmConfigured(env) {
  return Boolean(env && env.FCM_PROJECT_ID && env.FCM_CLIENT_EMAIL && env.FCM_PRIVATE_KEY);
}

function sanitizeTopic(key) {
  const t = String(key || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 60);
  return t ? 'drop_' + t : '';
}

/**
 * Envoie l'alerte restock sur le topic du produit.
 * @returns {Promise<{ok:boolean, dry_run?:boolean, detail:string}>}
 */
export async function sendFcmTopicAlert(env, { key, title, body, url, priceEur, msrpEur, shop }) {
  const topic = sanitizeTopic(key);
  if (!topic) return { ok: false, detail: 'topic_invalide' };
  if (!fcmConfigured(env)) {
    return { ok: true, dry_run: true, detail: 'dry-run : secrets FCM absents — alerte loguée, rien envoyé (' + topic + ')' };
  }
  try {
    const token = await getAccessToken(env);
    const project = String(env.FCM_PROJECT_ID);
    const msg = {
      message: {
        topic,
        notification: {
          title: String(title || 'Restock TCG').slice(0, 120),
          body: String(body || '').slice(0, 300)
        },
        data: {
          url: String(url || ''),
          key: String(key || ''),
          price_eur: priceEur != null ? String(priceEur) : '',
          msrp_eur: msrpEur != null ? String(msrpEur) : '',
          shop: String(shop || '')
        },
        android: {
          priority: 'high',
          ttl: 3600 * 1000,
          notification: {
            channel_id: 'tcg_drops_high',
            sound: 'default',
            tag: topic,
            click_action: 'android.intent.action.VIEW'
          }
        }
      }
    };
    const resp = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'authorization': 'Bearer ' + token
      },
      body: JSON.stringify(msg)
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      return { ok: false, detail: 'fcm_http_' + resp.status + ' ' + txt.slice(0, 140) };
    }
    return { ok: true, detail: 'envoyé sur ' + topic };
  } catch (e) {
    return { ok: false, detail: 'fcm_exception ' + String((e && e.message) || e).slice(0, 140) };
  }
}

/** Réinitialise le cache token — uniquement pour les tests. */
export function _resetTokenCache() {
  tokenCache.clear();
}
