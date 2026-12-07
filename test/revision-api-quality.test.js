const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

let requeteCapturee = null;

const FICHE_RENVOYEE = [
  "# Les bases de données",
  "",
  "## Introduction",
  "Cette fiche présente les notions essentielles pour débuter.",
  "",
  "## Définitions",
  "Aucune définition explicite n'est fournie dans le support.",
  "",
  "## Notions clés",
  "**Définition — table.** Une table organise les données en lignes et colonnes.",
  "",
  "## Exemples",
  "Aucun exemple fourni.",
  "",
  "## À retenir",
  "- Une table contient des lignes et des colonnes.",
  "",
  "## Question d'auto-évaluation",
  "Teste ta compréhension des notions présentées.",
].join("\n");

const chargerModule = Module._load;

Module._load = function (request, parent, isMain) {
  if (request === "@google/genai") {
    return {
      GoogleGenAI: class GoogleGenAIMock {
        constructor() {
          this.models = {
            generateContent: async function (parametres) {
              requeteCapturee = parametres;

              return { text: FICHE_RENVOYEE };
            },
          };
        }
      },
    };
  }

  return chargerModule.call(this, request, parent, isMain);
};

process.env.AI_PROVIDER = "gemini";
process.env.GEMINI_API_KEY = "cle-de-test";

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

test("API révision : nettoie les sections vides et signale un support pauvre", async function () {
  const response = await fetch(baseUrl + "/api/v1/revision/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      subject: "Les bases de données",
      level: "débutant",
      document: [
        "UNIVERSITÉ DE PARIS",
        "Faculté des sciences",
        "Module : Bases de données",
        "Sommaire",
        "1. Introduction ..... 3",
      ].join("\n"),
    }),
  });

  assert.equal(response.status, 200);

  const donnees = await response.json();

  assert.doesNotMatch(donnees.fiche, /## Définitions/);
  assert.doesNotMatch(donnees.fiche, /Aucune définition explicite/i);
  assert.doesNotMatch(donnees.fiche, /## Exemples/);
  assert.doesNotMatch(donnees.fiche, /Aucun exemple fourni/i);
  assert.doesNotMatch(donnees.fiche, /auto-évaluation/i);
  assert.doesNotMatch(donnees.fiche, /Teste ta compréhension/i);
  assert.match(donnees.fiche, /## Notions clés/);
  assert.match(donnees.fiche, /## À retenir/);

  const prompt = requeteCapturee && requeteCapturee.contents;
  const systemPrompt = requeteCapturee && requeteCapturee.config
    ? requeteCapturee.config.systemInstruction
    : "";

  assert.equal(typeof prompt, "string");
  assert.match(prompt, /support fourni est insuffisant/i);
  assert.match(prompt, /enrichissement pédagogique/i);
  assert.match(systemPrompt, /Source/);
  assert.match(systemPrompt, /Enrichissement/);
  assert.match(systemPrompt, /section vide/);
  assert.match(systemPrompt, /## Auto-évaluation/);
  assert.match(systemPrompt, /2 à 3 questions/);
});
