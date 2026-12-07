const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

let signalRecu = null;
const chargerModule = Module._load;

Module._load = function (request, parent, isMain) {
  if (request === "groq-sdk") {
    return class GroqMock {
      constructor() {
        this.chat = {
          completions: {
            create: function (_payload, options) {
              signalRecu = options && options.signal;

              return new Promise(function (_resolve, reject) {
                if (!signalRecu) {
                  return;
                }

                signalRecu.addEventListener("abort", function () {
                  const erreur = new Error("annulé");
                  erreur.name = "AbortError";
                  reject(erreur);
                }, { once: true });
              });
            },
          },
        };
      }
    };
  }

  return chargerModule.call(this, request, parent, isMain);
};

process.env.AI_PROVIDER = "groq";
process.env.GROQ_API_KEY = "cle-de-test";
process.env.PROVIDER_TIMEOUT_MS = "40";

const app = require("../server");

Module._load = chargerModule;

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

test("Groq : le chat renvoie 504 quand le fournisseur dépasse le délai", async function () {
  const response = await fetch(baseUrl + "/api/v1/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: "Explique les fractions." }),
  });

  const donnees = await response.json();

  assert.equal(response.status, 504);
  assert.match(donnees.error, /trop de temps/i);
  assert.ok(signalRecu);
  assert.equal(signalRecu.aborted, true);
});
