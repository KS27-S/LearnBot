const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");

process.env.AI_PROVIDER = "gemini";
process.env.GEMINI_API_KEY = "cle-de-test";
process.env.RATE_LIMIT_MAX = "1000";

const app = require("../server");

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

test("upload chat: format non autoris? renvoie 415", async function () {
  const form = new FormData();
  form.append("question", "Analyse");
  form.append("file", new Blob([Buffer.from("not a pdf")], { type: "application/octet-stream" }), "note.txt");

  const response = await fetch(baseUrl + "/api/v1/chat", { method: "POST", body: form });
  const donnees = await response.json();

  assert.equal(response.status, 415);
  assert.match(donnees.error, /Format de fichier non accept/);
});

test("upload chat: faux PDF avec signature mais contenu invalide renvoie 422", async function () {
  const form = new FormData();
  form.append("question", "Analyse");
  form.append("file", new Blob([Buffer.from("%PDF-1.4\n%corrompu")], { type: "application/pdf" }), "cours.pdf");

  const response = await fetch(baseUrl + "/api/v1/chat", { method: "POST", body: form });
  const donnees = await response.json();

  assert.equal(response.status, 422);
  assert.match(donnees.error, /PDF/);
  assert.doesNotMatch(JSON.stringify(donnees), /stack|node_modules/i);
});

test("upload chat: fichier trop volumineux renvoie 413", async function () {
  const gros = Buffer.alloc(10 * 1024 * 1024 + 1, 97);
  const form = new FormData();
  form.append("question", "Analyse");
  form.append("file", new Blob([gros], { type: "application/pdf" }), "gros.pdf");

  const response = await fetch(baseUrl + "/api/v1/chat", { method: "POST", body: form });
  const donnees = await response.json();

  assert.equal(response.status, 413);
  assert.match(donnees.error, /10 Mo|trop volumineux|limite/i);
});
