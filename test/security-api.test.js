const { test } = require("node:test");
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

test("quiz generate ne divulgue jamais correctIndex ni explication", async function () {
  const quizJson = {
    questions: Array.from({ length: 5 }, function (_, i) {
      return {
        question: "Q" + (i + 1),
        options: ["A", "B", "C", "D"],
        answerIndex: 1,
        explanation: "Explication secr?te " + (i + 1),
      };
    }),
  };

  const app = chargerServeurGeminiMock(async function () {
    return { text: JSON.stringify(quizJson) };
  });

  await avecServeur(app, async function (baseUrl) {
    const response = await fetch(baseUrl + "/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subject: "Maths", count: 5 }),
    });
    const donnees = await response.json();

    assert.equal(response.status, 200);
    assert.equal(typeof donnees.quizId, "string");
    assert.equal(Array.isArray(donnees.questions), true);
    assert.equal(donnees.questions.length, 5);

    for (const q of donnees.questions) {
      assert.equal(Object.prototype.hasOwnProperty.call(q, "correctIndex"), false);
      assert.equal(Object.prototype.hasOwnProperty.call(q, "explanation"), false);
      assert.deepEqual(Object.keys(q).sort(), ["id", "options", "question"]);
    }

    const texte = JSON.stringify(donnees);
    assert.doesNotMatch(texte, /correctIndex|Explication secr/);
  });
});

test("quiz submit refuse une r?ponse hors bornes", async function () {
  const quizJson = {
    questions: Array.from({ length: 5 }, function (_, i) {
      return {
        question: "Q" + (i + 1),
        options: ["A", "B", "C", "D"],
        answerIndex: 0,
        explanation: "E" + (i + 1),
      };
    }),
  };

  const app = chargerServeurGeminiMock(async function () {
    return { text: JSON.stringify(quizJson) };
  });

  await avecServeur(app, async function (baseUrl) {
    const gen = await fetch(baseUrl + "/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subject: "Maths", count: 5 }),
    });
    const quiz = await gen.json();

    const response = await fetch(baseUrl + "/api/v1/quiz/" + encodeURIComponent(quiz.quizId) + "/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        answers: quiz.questions.map(function (q) {
          return { questionId: q.id, selectedIndex: 99 };
        }),
      }),
    });
    const donnees = await response.json();

    assert.equal(response.status, 400);
    assert.match(donnees.error, /choix de r.*ponse est invalide/i);
  });
});
