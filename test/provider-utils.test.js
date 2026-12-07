const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  ProviderTimeoutError,
  estErreurTimeout,
  avecDelaiMax,
} = require("../provider-utils");

test("avecDelaiMax renvoie le résultat rapide et transmet un signal", async function () {
  let signalRecu = null;

  const resultat = await avecDelaiMax(function (signal) {
    signalRecu = signal;
    return Promise.resolve("ok");
  }, 1000);

  assert.equal(resultat, "ok");
  assert.ok(signalRecu instanceof AbortSignal);
  assert.equal(signalRecu.aborted, false);
});

test("avecDelaiMax rejette une requête trop lente et annule son signal", async function () {
  let signalRecu = null;

  await assert.rejects(
    avecDelaiMax(function (signal) {
      signalRecu = signal;
      return new Promise(function () {});
    }, 10),
    ProviderTimeoutError
  );

  assert.equal(signalRecu.aborted, true);
});

test("avecDelaiMax propage une erreur du fournisseur", async function () {
  const erreur = new Error("panne du fournisseur");

  await assert.rejects(
    avecDelaiMax(function () {
      return Promise.reject(erreur);
    }, 1000),
    erreur
  );
});

test("estErreurTimeout reconnaît uniquement les erreurs de délai", function () {
  assert.equal(estErreurTimeout(new ProviderTimeoutError()), true);
  assert.equal(estErreurTimeout({ name: "ProviderTimeoutError" }), true);
  assert.equal(estErreurTimeout({ code: "PROVIDER_TIMEOUT" }), true);
  assert.equal(estErreurTimeout(new Error("autre erreur")), false);
  assert.equal(estErreurTimeout(null), false);
});
