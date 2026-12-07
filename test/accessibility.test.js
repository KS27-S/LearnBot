const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const racine = path.join(__dirname, "..");

function lire(chemin) {
  return fs.readFileSync(path.join(racine, chemin), "utf8");
}

const html = lire("public/index.html");
const css = lire("public/style.css");
const script = lire("public/script.js");

test("la page déclare la langue française et un repère principal", function () {
  assert.match(html, /<html lang="fr">/);
  assert.match(html, /<main[\s>]/);
});

test("le champ de chat est associé à son aide et à son erreur", function () {
  assert.match(html, /aria-describedby="[^"]*composerHint[^"]*chatInputError[^"]*"/);
  assert.match(html, /id="composerHint"/);
  assert.match(html, /id="chatInputError"[^>]*role="alert"/);
});

test("le statut du quiz est annoncé sans voler le focus", function () {
  assert.match(html, /id="quizStatus"[^>]*role="status"/);
  assert.match(html, /id="quizStatus"[^>]*aria-live="polite"/);
  assert.match(html, /id="quizQuestion"[^>]*tabindex="-1"/);
});

test("les options du quiz forment un groupe radio étiqueté", function () {
  assert.match(html, /id="quizOptions"[^>]*role="radiogroup"/);
  assert.match(html, /aria-labelledby="quizQuestion"/);
  assert.match(html, /aria-describedby="quizHint"/);
});

test("la barre de progression expose ses valeurs aux lecteurs d'écran", function () {
  assert.match(html, /id="quizProgressTrack"[\s\S]*?role="progressbar"/);
  assert.match(html, /aria-valuemin="0"/);
  assert.match(html, /aria-valuemax="100"/);
  assert.match(script, /setAttribute\("aria-valuenow"/);
  assert.match(script, /setAttribute\("aria-valuetext"/);
});

test("les titres de résultats et la fiche reçoivent le focus par programme", function () {
  assert.match(html, /id="quizResultsTitle"[^>]*tabindex="-1"/);
  assert.match(html, /id="revisionContent"[^>]*tabindex="-1"/);
  assert.match(script, /titre\.focus\(\)/);
  assert.match(script, /revisionContent\.focus\(\)/);
});

test("l'arrière-plan est neutralisé quand une modale est ouverte", function () {
  assert.match(script, /appShell\.setAttribute\("aria-hidden", "true"\)/);
  assert.match(script, /appShell\.setAttribute\("inert", ""\)/);
  assert.match(script, /appShell\.removeAttribute\("inert"\)/);
});

test("le piège de focus couvre aussi les summary et le contenu éditable", function () {
  assert.match(script, /summary/);
  assert.match(script, /contenteditable="true"/);
  assert.match(script, /audio\[controls\]/);
  assert.match(script, /video\[controls\]/);
});

test("les styles d'accessibilité essentiels sont présents", function () {
  assert.match(css, /\.sr-only\s*\{/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /--secondaire:\s*#7c3aed/i);
  assert.match(css, /color:\s*#64748b/i);
});

test("les boutons de l'interface conservent un focus visible", function () {
  assert.match(css, /\.composer-field \.send-button:focus-visible/);
  assert.match(css, /\.quiz-remove-file:focus-visible/);
  assert.match(css, /\.quiz-secondary-button:focus-visible/);
});


test("la conversation a un libell? accessible et les alertes sont assertives", function () {
  assert.match(html, /id="messages"[^>]*aria-label="Conversation avec LearnBot"/);
  assert.match(html, /id="quizError"[^>]*aria-live="assertive"/);
  assert.match(html, /id="revisionError"[^>]*aria-live="assertive"/);
  assert.match(html, /id="quizPlayerError"[^>]*aria-live="assertive"/);
});

test("le champ de chat limite la saisie c?t? interface comme c?t? serveur", function () {
  assert.match(html, /id="userInput"[^>]*maxlength="1000"/);
});
