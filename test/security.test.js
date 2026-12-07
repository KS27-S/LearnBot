const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

process.env.AI_PROVIDER = "gemini";
process.env.GEMINI_API_KEY = "cle-de-test";

const app = require("../server");

const racine = path.join(__dirname, "..");
const script = fs.readFileSync(path.join(racine, "public", "script.js"), "utf8");

let serveur;
let baseUrl;

before(async function () {
  await new Promise(function (resolve) {
    serveur = app.listen(0, "127.0.0.1", resolve);
  });

  baseUrl = "http://127.0.0.1:" + serveur.address().port;
});

after(async function () {
  await new Promise(function (resolve) {
    serveur.close(resolve);
  });
});

test("les en-têtes de sécurité sont présents sur la page", async function () {
  const response = await fetch(baseUrl + "/");
  const csp = response.headers.get("content-security-policy") || "";

  assert.equal(response.status, 200);
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /img-src 'self' data: blob:/);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
});

test("le fichier .env n'est jamais servi", async function () {
  const response = await fetch(baseUrl + "/.env");

  assert.equal(response.status, 404);
  assert.doesNotMatch(await response.text(), /GEMINI_API_KEY|GROQ_API_KEY/);
});

test("les fichiers sensibles du projet ne sont pas exposés", async function () {
  for (const chemin of ["/server.js", "/package.json", "/package-lock.json"]) {
    const response = await fetch(baseUrl + chemin);
    assert.equal(response.status, 404, chemin);
  }
});

test("le frontend assainit le Markdown avant toute injection HTML", function () {
  assert.match(script, /DOMPurify\.sanitize\(marked\.parse\(/);
  assert.match(script, /modele\.innerHTML = html/);
  assert.doesNotMatch(script, /innerHTML\s*=\s*marked\.parse/);
  assert.doesNotMatch(script, /\beval\s*\(/);
  assert.doesNotMatch(script, /new Function\s*\(/);
});

test("les liens générés empêchent l'accès à window.opener", function () {
  assert.match(script, /setAttribute\("rel", "noopener noreferrer"\)/);
});


test("le serveur limite la taille du JSON entrant", function () {
  const serveur = fs.readFileSync(path.join(racine, "server.js"), "utf8");
  assert.ok(serveur.includes('express.json({ limit: "100kb" })'));
});

test("le serveur applique un rate limit sur les routes API", function () {
  const serveur = fs.readFileSync(path.join(racine, "server.js"), "utf8");
  assert.match(serveur, /limiterRequetesApi/);
  assert.match(serveur, /status\(429\)/);
});
