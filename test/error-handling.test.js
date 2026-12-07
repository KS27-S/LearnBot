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

test("un JSON mal formé renvoie 400 avec un message sûr", async function () {
  const response = await fetch(baseUrl + "/api/v1/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"question":',
  });
  const donnees = await response.json();

  assert.equal(response.status, 400);
  assert.equal(donnees.error, "Le corps de la requête n'est pas un JSON valide.");
});

test("un corps JSON trop volumineux renvoie 413 et non 500", async function () {
  const response = await fetch(baseUrl + "/api/v1/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: "a".repeat(200 * 1024) }),
  });
  const donnees = await response.json();

  assert.equal(response.status, 413);
  assert.match(donnees.error, /trop volumineux|trop grande|limite/i);
});

test("une route inconnue renvoie 404 en JSON", async function () {
  const response = await fetch(baseUrl + "/api/v1/inexistant");
  const donnees = await response.json();

  assert.equal(response.status, 404);
  assert.equal(donnees.error, "Route introuvable.");
});

test("une erreur interne ne divulgue ni stack ni détail technique", async function () {
  const response = await fetch(baseUrl + "/api/v1/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: { toString: true } }),
  });
  const donnees = await response.json();

  assert.equal(response.status, 400);
  assert.equal(typeof donnees.error, "string");
  assert.doesNotMatch(donnees.error, /stack|at\s|node_modules|GEMINI_API_KEY/i);
});

test("le chat refuse un type de champ invalide sans fuite technique", async function () {
  const response = await fetch(baseUrl + "/api/v1/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: 123 }),
  });
  const donnees = await response.json();

  assert.equal(response.status, 400);
  assert.match(donnees.error, /La question doit .*tre une cha.*ne de caract.*res\./);
});

test("le chat refuse une question trop longue", async function () {
  const response = await fetch(baseUrl + "/api/v1/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: "a".repeat(1001) }),
  });
  const donnees = await response.json();

  assert.equal(response.status, 400);
  assert.match(donnees.error, /1000 caract/);
});

test("la g?n?ration de quiz valide le nombre de questions", async function () {
  const response = await fetch(baseUrl + "/api/v1/quiz/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subject: "Maths", count: 3 }),
  });
  const donnees = await response.json();

  assert.equal(response.status, 400);
  assert.match(donnees.error, /entre 5 et 20/);
});

test("la g?n?ration de quiz refuse un body JSON qui n'est pas un objet", async function () {
  const response = await fetch(baseUrl + "/api/v1/quiz/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(["pas", "un", "objet"]),
  });
  const donnees = await response.json();

  assert.equal(response.status, 400);
});

test("la soumission de quiz refuse un body non objet", async function () {
  const response = await fetch(baseUrl + "/api/v1/quiz/faux-id/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(["bad"]),
  });
  const donnees = await response.json();

  assert.equal(response.status, 400);
  assert.equal(donnees.error, "Le corps de la requ?te doit ?tre un objet JSON.");
});

test("la soumission d'un quiz inconnu renvoie 404 JSON", async function () {
  const response = await fetch(baseUrl + "/api/v1/quiz/quiz-inexistant/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answers: [] }),
  });
  const donnees = await response.json();

  assert.equal(response.status, 404);
  assert.match(donnees.error, /introuvable|expir/i);
});

test("la r?vision refuse un body invalide sans stack", async function () {
  const response = await fetch(baseUrl + "/api/v1/revision/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subject: 42 }),
  });
  const donnees = await response.json();

  assert.equal(response.status, 400);
  assert.match(donnees.error, /Le champ subject doit .*tre une cha.*ne de caract.*res\./);
  assert.doesNotMatch(donnees.error, /stack|node_modules/i);
});

test("une route POST inconnue renvoie 404 JSON", async function () {
  const response = await fetch(baseUrl + "/api/v1/nope", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  const donnees = await response.json();

  assert.equal(response.status, 404);
  assert.equal(donnees.error, "Route introuvable.");
});
