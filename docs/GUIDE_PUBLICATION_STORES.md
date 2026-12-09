# Guide de Mise en Ligne — Google Play Store (Android) & App Store (iOS)

Ce document fait le bilan exact de ce qui est **désormais livré** dans **TCG Quant V12.4 (« Le Classeur d'Archiviste »)** et des **opérations de compilation/compte Store à exécuter hors dépôt Windows** avant la mise en production sur **Google Play Store** et **Apple App Store**.

---

## 1. Ce qui est prêt et livré dans TCG Quant V12.4

| Domaine | Livrable effectif dans `TCG_Quant_V12` | Impact revue Stores & RGPD |
|---|---|---|
| **Kit Mobile Capacitor 6 (`mobile_store/`)** | Projet prêt dans `mobile_store/` (`capacitor.config.json`, `package.json`) + script `build_mobile_www.py` générant le bundle autonome `mobile_store/www/index.html` avec shim `CapacitorStorage` hors-ligne. | Supprime la dépendance au runtime Python desktop côté mobile iOS / Android. |
| **Mode Catalogue Store-Safe** | `Directory(..., store_safe_mode=True)` (`tcg_directory.py`) + export statique `mobile_store/www/catalog_snapshot_store.json` (19 références embarquées sans appels réseau tiers non sollicités). | Élimine les risques HTTP 429 et les blocages réseau côté client mobile. |
| **Manifestes & Confidentialité Apple / Google** | `mobile_store/ios/App/PrivacyInfo.xcprivacy` (`NSPrivacyTracking = false`, API déclarées `CA92.1` / `C617.1` / `E174.1`), `ios/App/Info.plist.additions.xml`, `android/AndroidManifest.additions.xml` (`AD_ID` supprimé, `allowBackup="false"`, `usesCleartextTraffic="false"`) et `PRIVACY_POLICY_RGPD.html`. | Aligne directement la soumission avec *App Privacy* (Apple) et *Data Safety* / *Families* (Google). |
| **Connexion Google & Directe (RGPD strict)** | `tcg_store.py`, `tcg_bridge.py` & `tcg_ui.html` (`#authRgpdPanel`) : OAuth 2.0 PKCE (`S256`, scope strict `openid email`) + mode Direct (`scrypt`), consentement explicite obligatoire, pseudonymisation irréversible (`HMAC-SHA256` salé `auth_subject_hash` + `auth_hint` masqué), **zéro e-mail en clair ni jeton OAuth conservé en base SQLite**. | Conforme Art. 5.1.c & Art. 6 RGPD. |
| **Droits RGPD & Guideline 5.1.1(v)** | Dissociation en 1 clic (`unlink_profile_account`), export de portabilité JSON (`export_rgpd_data`, Art. 20) et réinitialisation intégrale (`reset_all_local_data('EFFACER')`, Art. 17 & Apple 5.1.1(v)) dans `#settingsProfilesPanel` / `#settingsBackupPanel`. | Répond aux exigences obligatoires de suppression des données. |
| **Mode Enfant & Parental Gate** | Profil Enfant isolé par PIN `scrypt` : blocage serveur (`__error__`) de `start_google_oauth_pkce`, `connect_profile_google`, `connect_profile_direct`, `unlink_profile_account`, `export_rgpd_data`, `reset_all_local_data`, `open_feedback_mailto` et `open_shop`. | Aligne l'architecture sur la **Parental Gate** Apple et *Google Play Families*. |
| **Ergonomie mobile, Feedback & Marques** | CSS `max-width: 760px`, cibles `>= 44 px`, champs `>= 16 px`, formulaire `mailto:` générique (`contact@tcg-quant.app`), zéro mention de sociétés tierces de certification (`0` occurrence). | Conforme Apple HIG, Material Design et règles d'usage des marques. |

---

## 2. Ce qu'il reste à exécuter hors dépôt avant soumission production

### Étape A — Compilation native mobile (macOS / Android Studio)
Le dossier `mobile_store/` fournit la configuration Capacitor 6 et le bundle `www/` prêt à synchroniser, mais les binaires natifs iOS/Android doivent être générés sur vos machines de build :
1. Dans `mobile_store/` : exécuter `npm install`, puis `npx cap add android` / `npx cap add ios` et `npx cap sync`.
2. **Android** : fusionner `mobile_store/android/AndroidManifest.additions.xml` dans `android/app/src/main/AndroidManifest.xml`, vérifier `targetSdkVersion >= 35` et générer le bundle signé `.aab` (`arm64-v8a`) via **Android Studio** + **Play App Signing**.
3. **iOS (macOS + Xcode requis)** : copier `mobile_store/ios/App/PrivacyInfo.xcprivacy` dans la cible Xcode et fusionner `Info.plist.additions.xml` dans `Info.plist`, puis archiver via **Xcode** vers **TestFlight / App Store Connect**.

### Étape B — Paramétrage OAuth Google de production
* Le flux `start_google_oauth_pkce` fonctionne dès maintenant en mode PKCE `S256` dès qu'un `client_id` Google Cloud (Web/iOS/Android) est configuré, et bascule proprement en saisie pseudonymisée locale hors-ligne sinon. Créer les identifiants OAuth iOS/Android/Desktop dans Google Cloud Console avec le schéma `app.tcgquant.classeur:/oauth2callback`.

### Étape C — Comptes Développeurs, Assets PI & Pages légales hébergées
| Prérequis | Détail à finaliser avant soumission Store |
|---|---|
| **Comptes Stores** | Compte **Apple Developer Program** (99 $/an) et compte **Google Play Console** (25 $ unique ; compte Organisation recommandé pour éviter la règle des 20 testeurs). |
| **Test fermé Android** | Pour un nouveau compte Google Play personnel : **20 testeurs inscrits actifs pendant 14 jours consécutifs** en piste *Test fermé* avant l'accès à la production. |
| **Assets visuels conformes PI** | Générer l'icône `1024×1024` et les captures d'écran (6,7" / 6,5" / 5,5") en utilisant **exclusivement les SVG vectoriels originaux de TCG Quant** (zéro logo officiel de licence ou illustration tierce protégée). |
| **Hébergement HTTPS des pages légales** | Publier `mobile_store/PRIVACY_POLICY_RGPD.html` sur une URL publique HTTPS avec CGU et adresse support opérationnelle `contact@tcg-quant.app`. |
| **Monétisation future (si activée)** | Si un abonnement Pro est ajouté ultérieurement : intégrer **StoreKit 2** (iOS) et **Google Play Billing v7+** (Android) avec bouton *Restaurer mes achats*. |

---

## 3. Séquence de lancement recommandée

1. **Jour 1** — Exécuter `npm install && npx cap add ios && npx cap add android && npx cap sync` dans `mobile_store/` puis fusionner les manifestes iOS/Android fournis.
2. **Jour 2–3** — Configurer le `client_id` OAuth Google Cloud (scope `openid email`), héberger `PRIVACY_POLICY_RGPD.html` en HTTPS et produire les captures d'écran vectorielles sans PI tierce.
3. **Semaine 1–2** — Tester sur iPhone réel via **TestFlight** et lancer le **Test fermé Google Play (20 testeurs / 14 jours)** en vérifiant caméra, PDF A4 et réinitialisation locale.
4. **Semaine 3** — Soumettre en **App Store Review** et **Google Play Production**.
