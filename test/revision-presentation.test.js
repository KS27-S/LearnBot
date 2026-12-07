const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const dossierPublic = path.join(__dirname, "..", "public");
const css = fs.readFileSync(path.join(dossierPublic, "style.css"), "utf8");
const script = fs.readFileSync(path.join(dossierPublic, "script.js"), "utf8");

function blocCss(selecteur) {
  const index = css.indexOf(selecteur);

  if (index === -1) {
    return "";
  }

  const ouverture = css.indexOf("{", index);
  const fermeture = css.indexOf("}", ouverture);

  return ouverture === -1 || fermeture === -1
    ? ""
    : css.slice(ouverture + 1, fermeture);
}

test("la fiche conserve une largeur de lecture et casse les longs mots", function () {
  const bloc = blocCss(".revision-content {");

  assert.match(bloc, /max-width:\s*68ch/);
  assert.match(bloc, /overflow-wrap:\s*anywhere/);
  assert.match(bloc, /min-width:\s*0/);
});

test("les titres de fiche restent sobres et hiérarchisés", function () {
  assert.match(blocCss(".revision-content h1 {"), /font-size:\s*1\.4rem/);
  assert.match(blocCss(".revision-content h2 {"), /font-size:\s*1\.12rem/);
  assert.match(blocCss(".revision-content h3 {"), /font-size:\s*0\.98rem/);
});

test("les blocs de code défilent à l'intérieur de la fiche", function () {
  const bloc = blocCss(".revision-content pre {");

  assert.match(bloc, /max-width:\s*100%/);
  assert.match(bloc, /overflow-x:\s*auto/);
  assert.match(blocCss(".revision-content pre code {"), /white-space:\s*pre/);
});

test("les tableaux utilisent un conteneur de défilement horizontal", function () {
  const bloc = blocCss(".revision-table-scroll {");

  assert.match(bloc, /max-width:\s*100%/);
  assert.match(bloc, /overflow-x:\s*auto/);
});

test("les encadrés pédagogiques ont des styles distincts", function () {
  assert.match(css, /\.revision-callout--source\s*\{/);
  assert.match(css, /\.revision-callout--complement\s*\{/);
  assert.match(css, /\.revision-callout--definition\s*\{/);
  assert.match(css, /\.revision-callout--example\s*\{/);
  assert.match(css, /\.revision-callout--key\s*\{/);
});

test("la fiche reste lisible sur mobile", function () {
  const index = css.indexOf("@media (max-width: 640px)");

  assert.notEqual(index, -1);
  assert.match(css.slice(index), /\.revision-content\s*\{[\s\S]*?font-size:\s*0\.96rem/);
  assert.match(css.slice(index), /\.revision-content h1\s*\{[\s\S]*?font-size:\s*1\.24rem/);
});

test("le rendu de la fiche garde marked et DOMPurify", function () {
  assert.match(script, /import \{ marked \} from "\.\/vendor\/marked\.esm\.js"/);
  assert.match(script, /import DOMPurify from "\.\/vendor\/purify\.es\.mjs"/);
  assert.match(script, /DOMPurify\.sanitize\(marked\.parse\(markdown\)\)/);
});

test("le rendu de la fiche ajoute les classes et le défilement des tableaux", function () {
  assert.match(script, /function rendreFicheRevision/);
  assert.match(script, /revision-table-scroll/);
  assert.match(script, /classerCallout/);
  assert.match(script, /revisionContent\.replaceChildren\(rendreFicheRevision/);
});

test("les corrections d'auto-évaluation sont repliées par défaut", function () {
  assert.match(script, /estReponseAutoEvaluation/);
  assert.match(script, /document\.createElement\("details"\)/);
  assert.match(script, /resume\.textContent = "Voir la correction"/);
  assert.match(css, /\.revision-answer\s*\{/);
  assert.match(css, /\.revision-answer summary\s*\{/);
  assert.match(css, /\.revision-answer\[open\] summary::before/);
  assert.match(css, /\.revision-answer-content\s*\{/);
});

test("le chat et le quiz gardent leur propre rendu", function () {
  assert.match(script, /botMessage\.innerHTML = DOMPurify\.sanitize\(marked\.parse\(data\.answer\)\)/);
  assert.doesNotMatch(script, /quiz.*innerHTML\s*=\s*DOMPurify/);
});
