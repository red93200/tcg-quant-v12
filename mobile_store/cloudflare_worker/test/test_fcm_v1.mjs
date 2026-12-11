/**
 * Tests unitaires src/fcm_v1.js — Lot W2a
 *   node test/test_fcm_v1.mjs
 */
import { signServiceAccountJwt, sendFcmTopicAlert, fcmConfigured, _resetTokenCache } from '../src/fcm_v1.js';

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
}

// ─── 1. Round-trip JWT RS256 : generation de cle, signature, verification ───
{
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  // PEM-ification : base64 + en-têtes (avec \n littéraux échappés comme dans les secrets Cloudflare)
  let b64 = '';
  const bytes = new Uint8Array(pkcs8);
  for (let i = 0; i < bytes.length; i++) b64 += String.fromCharCode(bytes[i]);
  const pem = '-----BEGIN PRIVATE KEY-----\n' + btoa(b64) + '\n-----END PRIVATE KEY-----';

  const jwt = await signServiceAccountJwt({ clientEmail: 'test@tcg-quant-b2036.iam.gserviceaccount.com', privateKeyPem: pem, nowSec: 1700000000 });
  const parts = jwt.split('.');
  check('jwt 3 segments', parts.length === 3, String(parts.length));

  const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
  check('jwt iss correct', payload.iss === 'test@tcg-quant-b2036.iam.gserviceaccount.com');
  check('jwt scope fcm', payload.scope === 'https://www.googleapis.com/auth/firebase.messaging');
  check('jwt exp 1h', payload.exp - payload.iat === 3600);

  // verification de la signature avec la cle publique
  const unsigned = parts[0] + '.' + parts[1];
  const sigB64 = parts[2].replace(/-/g, '+').replace(/_/g, '/');
  const sigBytes = Uint8Array.from(Buffer.from(sigB64, 'base64'));
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    pair.publicKey,
    sigBytes,
    new TextEncoder().encode(unsigned)
  );
  check('jwt signature valide round-trip', valid === true);
}

// ─── 2. PEM avec \n littéraux echappes (format secret Cloudflare) ───
{
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  let b64 = '';
  new Uint8Array(pkcs8).forEach(b => { b64 += String.fromCharCode(b); });
  const pemEscaped = '-----BEGIN PRIVATE KEY-----\\n' + btoa(b64) + '\\n-----END PRIVATE KEY-----\\n';
  const jwt = await signServiceAccountJwt({ clientEmail: 'x@y.iam.gserviceaccount.com', privateKeyPem: pemEscaped });
  check('pem echappe accepte', jwt.split('.').length === 3);
}

// ─── 3. Dry-run propre sans secrets ───
{
  _resetTokenCache();
  const r = await sendFcmTopicAlert({}, { key: 'pk_151_bdl', title: 'Test', body: 'msg', url: 'https://www.philibertnet.com/p1', priceEur: 35.99, msrpEur: 35.99, shop: 'Philibert' });
  check('dry-run sans exception', r.ok === true && r.dry_run === true, JSON.stringify(r));
  check('dry-run detail mentionne topic', /drop_pk_151_bdl/.test(r.detail), r.detail);
}

// ─── 4. fcmConfigured ───
{
  check('fcmConfigured false sans secrets', fcmConfigured({}) === false);
  check('fcmConfigured true complet', fcmConfigured({ FCM_PROJECT_ID: 'p', FCM_CLIENT_EMAIL: 'e', FCM_PRIVATE_KEY: 'k' }) === true);
}

// ─── 5. Topic sanitize ───
{
  const r = await sendFcmTopicAlert({}, { key: 'PK 151-BDL!!', title: 't', body: 'b' });
  check('topic sanitize', /drop_pk151-bdl/.test(r.detail), r.detail);
  const r2 = await sendFcmTopicAlert({}, { key: '', title: 't', body: 'b' });
  check('key vide rejetee', r2.ok === false && r2.detail === 'topic_invalide');
}

console.log(`\n${passed} réussis, ${failed} échoués`);
process.exit(failed ? 1 : 0);
