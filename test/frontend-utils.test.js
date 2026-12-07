const fs = require("node:fs");
const path = require("node:path");
const { test, before } = require("node:test");
const assert = require("node:assert/strict");

let utils;

before(async function () {
  utils = await import("../public/frontend-utils.mjs");
});

test("doitViderChamp ne vide que le texte réellement envoyé", function () {
  assert.equal(utils.doitViderChamp("Question", "Question"), true);
  assert.equal(utils.doitViderChamp("Question modifiée", "Question"), false);
  assert.equal(utils.doitViderChamp("", "Question"), false);
});

test("calculerProgressionQuiz avance jusqu'à 100 pour la dernière question", function () {
  assert.equal(utils.calculerProgressionQuiz(0, 10), 10);
  assert.equal(utils.calculerProgressionQuiz(4, 10), 50);
  assert.equal(utils.calculerProgressionQuiz(9, 10), 100);
  assert.equal(utils.calculerProgressionQuiz(0, 0), 0);
  assert.equal(utils.calculerProgressionQuiz(-1, 10), 0);
});

test("etatApresEnvoiReussi vide le champ inchangé et restaure le placeholder", function () {
  const etat = utils.etatApresEnvoiReussi({
    valeurActuelle: "Question",
    valeurEnvoyee: "Question",
    placeholderActuel: "Ecris une question !",
    placeholderDefaut: "Pose ta question",
  });

  assert.deepEqual(etat, {
    viderChamp: true,
    effacerErreurPieceJointe: true,
    restaurerPlaceholder: true,
  });
});

test("etatApresEnvoiReussi préserve un nouveau texte saisi pendant l'attente", function () {
  const etat = utils.etatApresEnvoiReussi({
    valeurActuelle: "Nouvelle question",
    valeurEnvoyee: "Ancienne question",
    placeholderActuel: "Pose ta question",
    placeholderDefaut: "Pose ta question",
  });

  assert.equal(etat.viderChamp, false);
  assert.equal(etat.restaurerPlaceholder, false);
});

test("une requête annulable distingue une annulation utilisateur", function () {
  const requete = utils.creerRequeteAnnulable(1000);

  requete.annuler();

  assert.equal(requete.signal.aborted, true);
  assert.equal(requete.aEteAnnulee(), true);
  assert.equal(requete.aExpire(), false);
  requete.detruire();
});

test("une requête annulable signale un dépassement de délai", async function () {
  const requete = utils.creerRequeteAnnulable(10);

  await new Promise(function (resolve) {
    requete.signal.addEventListener("abort", resolve, { once: true });
  });

  assert.equal(requete.signal.aborted, true);
  assert.equal(requete.aExpire(), true);
  assert.equal(requete.aEteAnnulee(), false);
  requete.detruire();
});

test("estAnnulation reconnaît les erreurs d'annulation connues", function () {
  assert.equal(utils.estAnnulation({ name: "AbortError" }), true);
  assert.equal(utils.estAnnulation({ name: "APIUserAbortError" }), true);
  assert.equal(utils.estAnnulation({ name: "CanceledError" }), true);
  assert.equal(utils.estAnnulation({ name: "TypeError" }), false);
  assert.equal(utils.estAnnulation(null), false);
});

test("messageErreurAfficheable ne montre que les messages sûrs", function () {
  const sure = new Error("Le service d'IA a mis trop de temps.");
  sure.displayToUser = true;

  assert.equal(
    utils.messageErreurAfficheable(sure, "Erreur générique."),
    "Le service d'IA a mis trop de temps."
  );
  assert.equal(
    utils.messageErreurAfficheable(new Error("Unexpected token <"), "Erreur générique."),
    "Erreur générique."
  );
  assert.equal(utils.messageErreurAfficheable(null, "Erreur générique."), "Erreur générique.");
});

test("classerCallout distingue source, enrichissement et exemples", function () {
  assert.equal(
    utils.classerCallout("Source : le document définit la photosynthèse."),
    "revision-callout--source"
  );
  assert.equal(
    utils.classerCallout("Enrichissement : on peut relier cela au cycle du carbone."),
    "revision-callout--complement"
  );
  assert.equal(
    utils.classerCallout("Définition — variable. Une variable stocke une valeur."),
    "revision-callout--definition"
  );
  assert.equal(
    utils.classerCallout("Exemple : 3 + 4 = 7."),
    "revision-callout--example"
  );
  assert.equal(
    utils.classerCallout("À retenir : toute boucle doit avoir une condition d'arrêt."),
    "revision-callout--key"
  );
  assert.equal(utils.classerCallout("Une phrase pédagogique ordinaire."), null);
  assert.equal(utils.classerCallout(""), null);
});

test("estReponseAutoEvaluation reconnaît les corrections à masquer", function () {
  assert.equal(utils.estReponseAutoEvaluation("Réponse : elle stocke une valeur."), true);
  assert.equal(utils.estReponseAutoEvaluation("Correction : la boucle s'arrête."), true);
  assert.equal(utils.estReponseAutoEvaluation("✅ Réponse : oui."), true);
  assert.equal(utils.estReponseAutoEvaluation("1. Pourquoi ce choix ?"), false);
  assert.equal(utils.estReponseAutoEvaluation("Une réponse générale."), false);
  assert.equal(utils.estReponseAutoEvaluation(""), false);
});

test("indexOptionQuizSelonTouche gère les flèches, Home et End", function () {
  assert.equal(utils.indexOptionQuizSelonTouche(1, "ArrowRight", 4), 2);
  assert.equal(utils.indexOptionQuizSelonTouche(3, "ArrowDown", 4), 0);
  assert.equal(utils.indexOptionQuizSelonTouche(0, "ArrowLeft", 4), 3);
  assert.equal(utils.indexOptionQuizSelonTouche(2, "ArrowUp", 4), 1);
  assert.equal(utils.indexOptionQuizSelonTouche(2, "Home", 4), 0);
  assert.equal(utils.indexOptionQuizSelonTouche(0, "End", 4), 3);
  assert.equal(utils.indexOptionQuizSelonTouche(0, "Enter", 4), null);
  assert.equal(utils.indexOptionQuizSelonTouche(0, "ArrowRight", 0), null);
});


test("les messages d'erreur reseau sont distincts du generique", function () {
  const script = fs.readFileSync(path.join(__dirname, "..", "public", "script.js"), "utf8");
  assert.ok(script.includes("estErreurReseau"));
  assert.ok(script.includes("Impossible de contacter LearnBot"));
  assert.ok(script.includes("Impossible de contacter le serveur"));
});


test("le bouton d'envoi expose un etat occup? pendant la requete", function () {
  const script = fs.readFileSync(path.join(__dirname, "..", "public", "script.js"), "utf8");
  assert.ok(script.includes('setAttribute("aria-busy", "true")'));
  assert.ok(script.includes('removeAttribute("aria-busy")'));
  assert.ok(script.includes("Envoi"));
});
