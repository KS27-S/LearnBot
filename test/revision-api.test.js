const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");

// Configuration minimale : le serveur exige une clé au chargement, mais aucun
// appel réseau n'est effectué par les requêtes de validation ci-dessous.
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

function posterRevision(corps) {
  return fetch(baseUrl + "/api/v1/revision/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corps),
  });
}

test("API révision : refuse une demande sans thème, cours ni fichier", async function () {
  const response = await posterRevision({ level: "débutant" });

  assert.equal(response.status, 400);

  const donnees = await response.json();
  assert.match(donnees.error, /thème|cours|document/i);
});

test("API révision : refuse un champ trop long", async function () {
  const response = await posterRevision({ subject: "a".repeat(301) });

  assert.equal(response.status, 400);

  const donnees = await response.json();
  assert.match(donnees.error, /trop long/i);
});

test("API révision : refuse un champ de type invalide", async function () {
  const response = await posterRevision({ subject: 123 });

  assert.equal(response.status, 400);

  const donnees = await response.json();
  assert.match(donnees.error, /chaîne de caractères/i);
});
