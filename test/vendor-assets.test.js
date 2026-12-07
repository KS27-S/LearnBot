const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");

process.env.AI_PROVIDER = "gemini";
process.env.GEMINI_API_KEY = "cle-de-test";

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

test("le serveur expose marked depuis node_modules", async function () {
  const response = await fetch(baseUrl + "/vendor/marked.esm.js");
  const contenu = await response.text();

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /javascript/i);
  assert.ok(contenu.length > 1000);
  assert.match(contenu, /marked/i);
});

test("le serveur expose DOMPurify depuis node_modules", async function () {
  const response = await fetch(baseUrl + "/vendor/purify.es.mjs");
  const contenu = await response.text();

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /javascript/i);
  assert.ok(contenu.length > 1000);
  assert.match(contenu, /DOMPurify/);
});

test("une autre route vendor reste introuvable", async function () {
  const response = await fetch(baseUrl + "/vendor/inconnu.js");

  assert.equal(response.status, 404);
});
