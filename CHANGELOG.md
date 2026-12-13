# Journal des Modifications (Changelog)

Toutes les modifications notables apportées au projet **OpenPDF** sont documentées dans ce fichier.
Le format est basé sur [Keep a Changelog](https://keepachangelog.com/fr/1.0.0/) et ce projet adhère à la spécification [Semantic Versioning](https://semver.org/lang/fr/).

---

## [0.2.1] - 2026-12-13

### 🔒 Sécurité & Dépendances (Dependabot)
- Mise à niveau de `node-forge` (`1.4.4`), `docx` (`9.16.2`), `fflate` (`0.8.4`), `lucide-react` (`1.91.0`), `vitest` (`5.1.2`), `vite` (`8.3.8`), `@vitejs/plugin-react` (`6.3.1`), `typescript` (`7.0.2`), `@tauri-apps/cli` (`2.13.1`) et `@types/react` (`19.3.3`), résolvant l'ensemble des vulnérabilités NPM signalées (`0 vulnerabilities`).
- Ajout de `@pdf-lib/fontkit` (`1.1.1`) pour l'embarquement de polices TrueType Unicode à l'enregistrement des PDF modifiés.

### ✨ Qualité Typographique & Exports Bureautiques
- **Fidélité des Polices & Mise en Forme à l'Édition PDF** :
  - Normalisation canonique des noms de polices PDF (`normalizePdfFontName`, ex. `ABCDEE+TimesNewRomanPS-BoldMT` → `Times New Roman`, `SegoeUI-Semibold` → `Segoe UI`) partagée entre éditeur, exports Word/PowerPoint/HTML et mutateur PDF.
  - Priorité donnée à la police système complète dans la zone de saisie (`buildCssFontStack`) et élargissement horizontal anti-retour à la ligne dans `<textarea>` pour éviter tout saut de mise en forme lors de l'entrée en édition.
  - Échantillonnage de la couleur d'encre à 144 DPI par histogramme pondéré (`sampleBoxColors`) au lieu d'un pixel isolé.
  - Lecture sécurisée par liste blanche des fichiers `.ttf` sous `%SystemRoot%\Fonts\` (`read_windows_font_bytes` en Rust) et embarquement `@pdf-lib/fontkit` + protection contre les glyphes non WinAnsi (`\u202F`, ligatures, symboles) lors de la compilation PDF.
- **Exports Word (`.docx`), PowerPoint (`.pptx`) & HTML** :
  - Segmentation mixte par région (`segmentPageIntoFlowBlocks`) dans l'export Word `flowing-text` : les titres, paragraphes, couleurs, tailles et polices sont conservés aux côtés de vrais tableaux à colonnes proportionnelles sans transformer toute la page en un tableau géant.
  - Tolérance de largeur sur les blocs positionnés Word (`w:framePr`), PowerPoint et HTML pour éviter le rognage et les retours à la ligne intempestifs.

---

## [0.2.0] - 2026-12-13

### ✨ Nouveautés & Améliorations Majeures
- **Impression PDF Fidèle (`Ctrl+P` / Menu Fichier → Imprimer…)** :
  - Ajout d'un pipeline d'impression dédié rendant uniquement les pages PDF (incluant éditions, rotations, signatures et annotations) dans une couche `@media print` isolée, sans aucune barre d'outils ni panneau de l'interface OpenPDF.
- **OCR Local Hors-Ligne (`tesseract.js`, Français & Anglais)** :
  - Intégration d'un moteur OCR 100 % local sous `/ocr/` (compatible CSP `'self'`, sans appel réseau externe) actif automatiquement sur les pages numérisées sans texte en mode **Modifier texte PDF** et lors des exports bureautiques/web.
- **Édition PDF sans Perte de Police ni de Mise en Forme** :
  - Activation de `fontExtraProperties` et lecture de `page.commonObjs` dans `PdfJsDocumentHandle` pour préserver le nom réel de la police d'origine, la pile CSS `@font-face` native du PDF, la graisse, l'italique, l'alignement (`left`/`center`/`right`) et l'interligne réel lors de l'entrée en zone de texte et lors de l'enregistrement.
  - Préservation intégrale du rendu vectoriel d'origine lorsqu'un bloc texte est simplement inspecté sans modification.

### 🐛 Correctifs (Bug Fixes)
- **Exports Word, PowerPoint et HTML sans Duplication** :
  - Suppression des captures d'écran contenant déjà le texte placées derrière les zones de texte éditables.
  - Mode Word par défaut basculé sur le document structuré natif (paragraphes, titres, tableaux bordés `<w:tbl>`, polices d'origine) et ajout d'un rendu graphique sans texte (`renderPageGraphicsWithoutText`) pour les modes positionnés (`exact-layout`, `exact-slides`, HTML).

---

## [0.1.6] - 2026-12-07

### 🐛 Correctifs (Bug Fixes)
- **Alignement des paquets NPM Tauri sur Tauri `2.13.0` (`@tauri-apps/api`, `@tauri-apps/cli`, `@tauri-apps/plugin-dialog`)** :
  - Mise à jour de `@tauri-apps/api` (`2.13.0`), `@tauri-apps/cli` (`2.13.0`) et `@tauri-apps/plugin-dialog` (`2.9.0`) pour correspondre exactement aux crates Rust `tauri 2.13.0` et `tauri-plugin-dialog 2.9.0` et corriger l'échec du build CI Windows (`tauri build`).

---

## [0.1.5] - 2026-12-07

### 🔒 Sécurité & Dépendances
- **Mise à niveau de Tauri v2 (`2.13.0`) & résolution de l'alerte `glib`** :
  - Mise à jour des dépendances Rust (`tauri 2.13.0`, `tao 0.38.0`, `wry 0.58.2`, `gtk 0.19.0`, `webkit2gtk 3.1.0`) faisant passer `glib` de `0.18.5` à **`0.22.11`**, corrigeant l'avis de sécurité `glib::VariantStrIter` (`>= 0.15.0, < 0.20.0`).
  - Suppression de la règle d'exclusion devenue obsolète dans `.github/dependabot.yml`.

---

## [0.1.4] - 2026-12-07

### 🐛 Correctifs (Bug Fixes)
- **Synchronisation automatique de version du module de mise à jour** :
  - Injection dynamique de la version applicative (`__OPENPDF_APP_VERSION__` issue de `package.json`) dans `UpdateCheckService` (`vite.config.ts`, `UpdateCheckService.ts`), supprimant l'ancienne constante figée `0.1.2` qui aurait provoqué des notifications de mise à jour en boucle après installation d'une nouvelle version.

---

## [0.1.3] - 2026-12-07

### 🐛 Correctifs (Bug Fixes)
- **Rendu des PDF scannés et compressés (CCITTFax / JBIG2 / JPEG2000 / ICC / CMaps)** :
  - Correction d'un défaut critique provoquant l'affichage de pages blanches après la page de garde sur les documents PDF utilisant des flux d'images `/CCITTFaxDecode`, `/JBIG2Decode` ou `/JPXDecode`.
  - Exposition et intégration des décodeurs WebAssembly (`jbig2.wasm`, `openjpeg.wasm`, `qcms_bg.wasm` et fallbacks JS), des tables CMap, des polices standards et des profils ICC de `pdfjs-dist` sous `/pdfjs/` en développement et en build de production (`vite.config.ts`).
  - Configuration dynamique de `wasmUrl`, `cMapUrl`, `standardFontDataUrl` et `iccUrl` dans `PdfJsDocumentHandle.open()` (`pdfJsRenderer.ts`) avec activation du fetch worker sur `'self'`.
- **Fluidité et virtualisation des documents volumineux (200+ pages)** :
  - Virtualisation initiale du montage dans `PdfPageCanvas` et ajout d'un `IntersectionObserver` sur les vignettes de `LeftSidebar` pour éviter de saturer le worker et d'évincer le cache LRU à l'ouverture.
  - Affichage explicite d'une alerte visuelle sur la page en cas d'erreur de rendu non annulée.

---

## [0.1.2] - 2026-11-14

### ✨ Nouveautés & Évolutions Majeures
- **Détection Automatique des Mises à Jour (Auto-Update)** :
  - Détection automatique au démarrage de nouvelles versions publiées sur GitHub Releases (`SharkLog76/OpenPDF`).
  - Notification et modale interactive intégrée permettant de consulter les notes de version et de télécharger/installer la mise à jour en un clic.
  - Option manuelle « Vérifier les mises à jour… » dans le menu Aide d'AcrobatMenuBar avec badge dynamique lors de la disponibilité d'une nouvelle version.
- **Refonte Haute Fidélité des Exports Multi-Formats** :
  - **Word (.docx)** : Mode par défaut `exact-layout` garantissant une conformité absolue au PDF (sections aux dimensions exactes en twips, marges nulles, arrière-plan graphique HD plein format et boîtes de texte flottantes `w:framePr` positionnées à leurs coordonnées d'origine avec typographie et couleurs préservées). Mode alternatif `flowing-text` conservé.
  - **PowerPoint (.pptx)** : Mode par défaut `exact-slides` avec diapositive hybride associant le visuel plein format HD (`<p:pic>`) et les boîtes de texte vectorielles éditables (`<p:sp>`) superposées avec typographie préservée et transcription en notes de présentation.
  - **HTML (.html)** : Planches PDF haute fidélité (`.pdf-sheet`) avec dimensions réelles en points, arrière-plan graphique HD, couche de texte en positionnement absolu et feuille de style d'impression `@media print`.
- **Règle Permanente de Gouvernance** :
  - Enregistrement dans les règles projet de l'obligation de publication automatique d'une release GitHub (SemVer, tag, compilation CI/CD) dès que des modifications substantielles sont validées.

### 🔒 Sécurité & Robustesse
- **Caviardage & Biffure Destructifs** : Élimination physique définitive des sous-couches textuelles et rastérisation destructive des pages modifiées pour garantir la confidentialité totale.
- **Protection contre les Injections CSV** : Neutralisation systématique des préfixes de formules (`=`, `@`, `+`, `-`) lors des exports tabulaires tout en préservant les nombres négatifs.
- **Protection Mémoire & Clés Privées** : Remise à zéro explicite (`.fill(0)`) des tampons mémoire de certificats PKCS#12, révocation des Blob URLs et suppression des fuites de mots de passe.
- **CI/CD & Actions GitHub** : Suppression des variables obsolètes de transition Node 20 pour une exécution propre et suppression des avertissements d'annotation sur les releases.

---

## [0.1.1] - 2026-11-14

### ✨ Ajouts (Features)
- **Visualisation & Rendu Local** :
  - Moteur de rendu vectoriel et matriciel haute performance basé sur `pdfjs-dist` avec worker dédié.
  - Mise en cache intelligente LRU (jusqu'à 12 pages) pour un défilement ultra-fluide et instantané.
  - Couche de sélection textuelle native (`text layer`) pour la sélection au curseur et la recherche in-document.
  - Navigation par vignettes latérales, sommaire hiérarchique (*outlines*) et contrôles de zoom (ajuster à la page, taille réelle, zoom libre).
- **Édition Structurelle & Vectorielle** :
  - Ajout de blocs de texte personnalisés (choix de police, taille en points, couleur hexadécimale, alignement, gras, italique).
  - Outil de caviardage / biffure opaque (*whiteout*) avec suppression physique irréversible du contenu masqué dans le binaire PDF final.
  - Annotations graphiques complètes : surlignage translucide, soulignement, barré, formes géométriques (rectangles, ellipses), tracé à main levée et notes.
  - Remplissage et édition des formulaires interactifs standard (`AcroForm`).
  - Ajout de filigranes et d'en-têtes / pieds de page paramétrables.
- **Réorganisation des Pages** :
  - Grille d'organisation visuelle plein écran avec réorganisation des pages par glisser-déposer (*Drag & Drop*).
  - Rotation horaire et anti-horaire page par page ou globale.
  - Extraction de plages de pages vers un nouveau document autonome.
  - Suppression de pages avec sécurité intégrée interdisant la suppression de l'unique page restante.
  - Fusion de plusieurs documents PDF avec contrôle strict du budget d'admission mémoire (512 Mo).
- **Signature Électronique & Cryptographique** :
  - **Signatures visuelles** : Griffe manuscrite sur pavé tactile/souris, import d'image/tampon (PNG, JPEG, WebP, SVG) ou génération calligraphique.
  - **Coffre-fort local persistant (`SignatureVault`)** : Stockage sécurisé et chiffré des signatures réutilisables dans IndexedDB (`openpdf_vault_v1`).
  - **Signature numérique PKCS#7 conforme Adobe Acrobat** : Déverrouillage des conteneurs PKCS#12 (`.pfx` / `.p12`), extraction des certificats X.509, calcul de la table `/ByteRange` et scellement cryptographique SHA-256 / RSA (`adbe.pkcs7.detached`).
  - Panneau d'audit et de vérification d'intégrité des signatures existantes du document.
- **Convertisseur & Export Multi-Formats** :
  - Export Microsoft Word (`.docx`) structuré avec préservation des titres et paragraphes.
  - Export Microsoft PowerPoint (`.pptx`) avec diapositives générées par page.
  - Export Microsoft Excel (`.xlsx`) avec détection des grilles tabulaires.
  - Export Web autonome (`.html`) avec feuille de style CSS.
  - Export en archive haute résolution (`.zip`) contenant l'ensemble des pages en PNG ou JPEG.
- **Espace de Travail Multi-Onglets & Sauvegarde Sécurisée** :
  - Gestion fluide de multiples documents ouverts simultanément dans des onglets indépendants.
  - Détection automatique des modifications non enregistrées (*dirty tracking*) avec invite de sauvegarde anti-perte de données.
  - Historique déterministe d'annulation/rétablissement (*Undo/Redo*) via `CommandLedger` (jusqu'à 200 opérations).
  - Écriture atomique avec fichier de staging temporaire anti-corruption (`<cible>.staging.<pid>.tmp`) et remplacement atomique.
- **Encapsulation Desktop Native (Tauri v2)** :
  - Application native Windows ultra-légère basée sur WebView2 et backend Rust performant.
  - Routage d'instance unique (*single-instance*) avec focus automatique et gestion des arguments de lancement en ligne de commande.
  - Installeur NSIS moderne exécutable par l'utilisateur courant sans nécessiter de privilèges administrateur.
  - Association de fichiers `.pdf` sous Windows.

### 🔒 Sécurité & Souveraineté
- **100 % Local-First** : Aucun appel réseau, aucune télémétrie, aucune dépendance cloud. Vos documents et certificats restent strictement sur votre machine.
- **Budgets d'admission défensifs** : Rejet automatique des fichiers corrompus ou dépassant les limites autorisées (256 Mo pour un PDF, 5 Mo pour une signature, 1 Mo pour un certificat).
- **Protection des secrets** : Les mots de passe et clés privées ne sont jamais persistés ni journalisés.

### ⚖️ Licence
- Publication sous licence libre et open source **GNU General Public License v3.0 (GPL-3.0)**.
