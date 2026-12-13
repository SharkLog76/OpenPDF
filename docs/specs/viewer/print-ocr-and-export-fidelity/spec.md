# Spécification — Impression fidèle, Édition PDF sans perte de mise en forme, OCR local et Export sans doublon (`REQ-20261213-01`)

## 1. Impression PDF (`Ctrl+P` / Menu Fichier → Imprimer…)
- **Problème** : `window.print()` imprimait l'interface complète d'OpenPDF (menus, ruban, panneaux latéraux, ascenseurs) sur une seule feuille.
- **Exigence** :
  - Intercepter `Ctrl+P` / `Cmd+P` et fournir une action « Imprimer… » dans `AcrobatMenuBar` et le ruban.
  - Compiler les modifications en attente (ou réutiliser les octets originaux si intact) et rastériser toutes les pages du document en haute résolution (200 DPI) avec leur orientation et dimensions exactes.
  - Injecter uniquement ces pages dans une couche dédiée `.openpdf-print-layer` cachée à l'écran (`display: none`), et masquer toute l'interface `.app-shell` sous `@media print` (`@page { margin: 0; size: auto; }`).
  - Libérer les URLs Blob dès l'événement `afterprint`.

## 2. Préservation des polices & mise en forme à l'édition + OCR local
- **Problème** :
  1. `extractRawPageTextRuns` ne lisait pas `page.commonObjs` avec `fontExtraProperties: true`, perdant le nom réel de la police, `bold`, `italic`, l'alignement et l'interligne d'origine.
  2. Cliquer sur un bloc texte remplaçait immédiatement le rendu vectoriel natif par un `textarea` avec `padding`/`minHeight`/`Helvetica`/`lineHeight: 1.2`, cassant la mise en forme même sans modification.
  3. Les documents scannés (ex. factures numérisées) ne disposaient d'aucun moteur OCR local.
- **Exigence** :
  - Activer `fontExtraProperties: true` dans `PdfJsDocumentHandle.open()`, extraire `originalFontName`, `loadedFontFaceName` (`@font-face` PDF.js), `bold`, `italic`, `lineHeightRatio` et `align` depuis les vraies lignes PDF.
  - Afficher et éditer les blocs avec la pile CSS `"<loadedFontFaceName>", "<originalFontName>", <fallback>` sans décalage de padding ni altération des blocs non modifiés (`pdfLibMutator` n'écrase pas un bloc inchangé).
  - Intégrer un moteur **OCR 100 % local et hors-ligne** (`tesseract.js`, langues `fra` + `eng`, actifs servis localement sous `/ocr/` conformes à la CSP `'self'`) utilisable dans le mode « Modifier texte PDF » et à l'export sur les pages numérisées sans flux texte.

## 3. Export Word / PowerPoint / HTML sans duplication
- **Problème** : L'export `exact-layout` / `exact-slides` / HTML plaçait une capture d'écran PNG complète (contenant déjà tout le texte) derrière les zones de texte éditables, affichant tout le contenu en doublon.
- **Exigence** :
  - Ne jamais inclure de texte dans une image d'arrière-plan lorsque des zones de texte éditables sont générées : extraire un calque `graphicsOnlyPngBytes` rendu avec `fillText`/`strokeText` désactivés uniquement si la page contient des images ou tracés graphiques non textuels.
  - En Word (`.docx`), générer par défaut des paragraphes structurés, titres, vrais tableaux Word (`<w:tbl>`) et styles natifs (police, taille, couleur, gras, italique, alignement), sans aucune image en doublon ; en mode positionné (`exact-layout`) et PowerPoint (`exact-slides`) et HTML, n'utiliser que le calque graphique sans texte (`graphicsOnlyPngBytes`) ou l'image scannée uniquement s'il n'y a pas de texte éditable.
