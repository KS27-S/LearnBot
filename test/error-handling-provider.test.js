const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");

function chargerServeurGeminiMock(mockGenerateContent) {
  const serverPath = require.resolve("../server");
  const genaiPath = require.resolve("@google/genai");
  delete require.cache[serverPath];
  delete require.cache[genaiPath];

  process.env.AI_PROVIDER = "gemini";
  process.env.GEMINI_API_KEY = "cle-de-test";

  require.cache[genaiPath] = {
    id: genaiPath,
    filename: genaiPath,
    loaded: true,
    exports: {
      GoogleGenAI: class {
        constructor() {
          this.models = { generateContent: mockGenerateContent };
        }
      },
    },
  };

  return require("../server");
}

async function avecServeur(app, fn) {
  const serveur = await new Promise(function (resolve) {
    const s = app.listen(0, "127.0.0.1", function () { resolve(s); });
  });
  const baseUrl = "http://127.0.0.1:" + serveur.address().port;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise(function (resolve) { serveur.close(resolve); });
    const serverPath = require.resolve("../server");
    const genaiPath = require.resolve("@google/genai");
    delete require.cache[serverPath];
    delete require.cache[genaiPath];
  }
}

test("chat: provider inaccessible renvoie 503 sans d?tail interne", async function () {
  const app = chargerServeurGeminiMock(async function () {
    const err = new Error("fetch failed");
    err.code = "ECONNREFUSED";
    throw err;
  });

  await avecServeur(app, async function (baseUrl) {
    const response = await fetch(baseUrl + "/api/v1/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "Bonjour" }),
    });
    const donnees = await response.json();

    assert.equal(response.status, 503);
    assert.match(donnees.error, /temporairement inaccessible/i);
    assert.doesNotMatch(donnees.error, /ECONNREFUSED|fetch failed|stack/i);
  });
});

test("chat: r?ponse provider vide renvoie 502 s?r", async function () {
  const app = chargerServeurGeminiMock(async function () {
    return { text: "   " };
  });

  await avecServeur(app, async function (baseUrl) {
    const response = await fetch(baseUrl + "/api/v1/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "Bonjour" }),
    });
    const donnees = await response.json();

    assert.equal(response.status, 502);
    assert.match(donnees.error, /Le service d'IA n'a pas pu r.*pondre\. R.*essaie plus tard\./);
  });
});

test("r?vision: provider inaccessible renvoie 503", async function () {
  const app = chargerServeurGeminiMock(async function () {
    const err = new Error("getaddrinfo ENOTFOUND api.example.com");
    err.code = "ENOTFOUND";
    throw err;
  });

  await avecServeur(app, async function (baseUrl) {
    const response = await fetch(baseUrl + "/api/v1/revision/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subject: "Les fractions" }),
    });
    const donnees = await response.json();

    assert.equal(response.status, 503);
    assert.match(donnees.error, /temporairement inaccessible/i);
  });
});

test("quiz: provider inaccessible renvoie 503", async function () {
  const app = chargerServeurGeminiMock(async function () {
    const err = new Error("network error");
    err.code = "ECONNRESET";
    throw err;
  });

  await avecServeur(app, async function (baseUrl) {
    const response = await fetch(baseUrl + "/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subject: "Maths", count: 5 }),
    });
    const donnees = await response.json();

    assert.equal(response.status, 503);
    assert.match(donnees.error, /temporairement inaccessible/i);
  });
});

test("quiz: r?ponse provider invalide renvoie 502 sans fuite", async function () {
  const app = chargerServeurGeminiMock(async function () {
    return { text: "pas du json" };
  });

  await avecServeur(app, async function (baseUrl) {
    const response = await fetch(baseUrl + "/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subject: "Maths", count: 5 }),
    });
    const donnees = await response.json();

    assert.equal(response.status, 502);
    assert.match(donnees.error, /quiz valide/i);
    assert.doesNotMatch(donnees.error, /stack|node_modules|api.example/i);
  });
});
