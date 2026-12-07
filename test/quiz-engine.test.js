const test = require("node:test");
const assert = require("node:assert/strict");

const {
  QUIZ_MIN_QUESTIONS,
  QuizFormatError,
  QuizInputError,
  extraireJsonDepuisTexte,
  normaliserQuiz,
  melangerOptionsQuiz,
  projeterQuizPublic,
  corrigerQuiz,
} = require("../quiz-engine");

function questionValide(index) {
  return {
    question: "Question " + (index + 1) + " ?",
    options: ["Bonne", "Fausse A", "Fausse B", "Fausse C"],
    answerIndex: 0,
    explanation: "Explication de la question " + (index + 1) + ".",
  };
}

function quizBrut(nombre) {
  return {
    questions: Array.from({ length: nombre }, function (_valeur, index) {
      return questionValide(index);
    }),
  };
}

test("extrait un JSON pur", function () {
  const donnees = extraireJsonDepuisTexte('{"questions":[]}');
  assert.deepEqual(donnees, { questions: [] });
});

test("extrait un JSON entouré de fences Markdown", function () {
  const texte = "Voici le quiz :\n```json\n{\"questions\":[]}\n```\nMerci.";
  assert.deepEqual(extraireJsonDepuisTexte(texte), { questions: [] });
});

test("extrait un JSON entouré de texte libre", function () {
  const texte = "Voici ma réponse : {\"ok\":true} fin.";
  assert.deepEqual(extraireJsonDepuisTexte(texte), { ok: true });
});

test("rejette un texte sans JSON", function () {
  assert.throws(function () {
    extraireJsonDepuisTexte("Aucun JSON ici.");
  }, QuizFormatError);
});

test("rejette un JSON invalide", function () {
  assert.throws(function () {
    extraireJsonDepuisTexte('{"questions": [}');
  }, QuizFormatError);
});

test("normalise un quiz valide et masque correctIndex côté structure", function () {
  const questions = normaliserQuiz(quizBrut(5), 5);

  assert.equal(questions.length, 5);
  assert.deepEqual(questions[0].options, ["Bonne", "Fausse A", "Fausse B", "Fausse C"]);
  assert.equal(questions[0].correctIndex, 0);
  assert.equal(questions[0].id, "q1");
  assert.equal(questions[4].id, "q5");
});

test("accepte les alias de champs fréquents", function () {
  const donnees = quizBrut(5);
  donnees.questions[0] = {
    intitule: "Question alias",
    propositions: ["A", "B", "C", "D"],
    correctIndex: "2",
    explication: "Explication alias.",
  };

  const questions = normaliserQuiz(donnees, 5);
  assert.equal(questions[0].question, "Question alias");
  assert.equal(questions[0].correctIndex, 2);
});

test("tronque quand l'IA renvoie plus de questions que demandé", function () {
  const questions = normaliserQuiz(quizBrut(8), 5);
  assert.equal(questions.length, 5);
});

test("rejette un quiz avec trop peu de questions", function () {
  assert.throws(function () {
    normaliserQuiz(quizBrut(3), 5);
  }, QuizFormatError);
});

test("rejette une question sans exactement 4 propositions", function () {
  const donnees = quizBrut(5);
  donnees.questions[1].options = ["A", "B", "C"];

  assert.throws(function () {
    normaliserQuiz(donnees, 5);
  }, QuizFormatError);
});

test("rejette un index de bonne réponse hors bornes", function () {
  const donnees = quizBrut(5);
  donnees.questions[2].answerIndex = 4;

  assert.throws(function () {
    normaliserQuiz(donnees, 5);
  }, QuizFormatError);
});

test("rejette une explication manquante", function () {
  const donnees = quizBrut(5);
  delete donnees.questions[0].explanation;

  assert.throws(function () {
    normaliserQuiz(donnees, 5);
  }, QuizFormatError);
});

test("rejette une proposition vide", function () {
  const donnees = quizBrut(5);
  donnees.questions[0].options[1] = "   ";

  assert.throws(function () {
    normaliserQuiz(donnees, 5);
  }, QuizFormatError);
});

test("mélange les options sans perdre la bonne réponse", function () {
  const questions = normaliserQuiz(quizBrut(5), 5);
  const melangees = melangerOptionsQuiz(questions, function () { return 0; });

  melangees.forEach(function (question, index) {
    assert.equal(question.options.length, 4);
    assert.deepEqual(
      question.options.slice().sort(),
      questions[index].options.slice().sort()
    );
    assert.equal(
      question.options[question.correctIndex],
      questions[index].options[questions[index].correctIndex]
    );
    assert.equal(question.explanation, questions[index].explanation);
  });

  // Avec un tirage constant à 0, la bonne réponse initiale (index 0) passe
  // à l'index 3 : le mélange change bien la position.
  assert.equal(melangees[0].correctIndex, 3);
});

test("la vue publique ne contient ni bonne réponse ni explication", function () {
  const questions = normaliserQuiz(quizBrut(5), 5);
  const publiques = projeterQuizPublic(questions);

  assert.equal(publiques.length, 5);
  assert.deepEqual(Object.keys(publiques[0]).sort(), ["id", "options", "question"]);
  assert.equal(publiques[0].correctIndex, undefined);
  assert.equal(publiques[0].explanation, undefined);
});

test("corrige toutes les réponses justes", function () {
  const quiz = { questions: normaliserQuiz(quizBrut(5), 5) };
  const reponses = quiz.questions.map(function (question) {
    return { questionId: question.id, selectedIndex: question.correctIndex };
  });

  const resultat = corrigerQuiz(quiz, reponses);

  assert.equal(resultat.score, 5);
  assert.equal(resultat.total, 5);
  assert.equal(resultat.percentage, 100);
  assert.ok(resultat.results.every(function (r) { return r.correct; }));
});

test("corrige un score partiel et renvoie les explications", function () {
  const quiz = { questions: normaliserQuiz(quizBrut(5), 5) };
  const reponses = quiz.questions.map(function (question, index) {
    return {
      questionId: question.id,
      selectedIndex: index < 3 ? question.correctIndex : 1,
    };
  });

  const resultat = corrigerQuiz(quiz, reponses);

  assert.equal(resultat.score, 3);
  assert.equal(resultat.percentage, 60);
  assert.equal(resultat.results[3].correct, false);
  assert.equal(resultat.results[0].explanation, "Explication de la question 1.");
  assert.equal(resultat.results[0].correctIndex, 0);
  assert.equal(typeof resultat.results[0].options[0], "string");
});

test("corrige un score nul", function () {
  const quiz = { questions: normaliserQuiz(quizBrut(5), 5) };
  const reponses = quiz.questions.map(function (question) {
    return { questionId: question.id, selectedIndex: 3 };
  });

  const resultat = corrigerQuiz(quiz, reponses);
  assert.equal(resultat.score, 0);
  assert.equal(resultat.percentage, 0);
});

test("rejette une liste de réponses incomplète", function () {
  const quiz = { questions: normaliserQuiz(quizBrut(5), 5) };

  assert.throws(function () {
    corrigerQuiz(quiz, []);
  }, QuizInputError);
});

test("rejette une question sans réponse", function () {
  const quiz = { questions: normaliserQuiz(quizBrut(5), 5) };
  const reponses = quiz.questions.slice(0, 4).map(function (question) {
    return { questionId: question.id, selectedIndex: 0 };
  });
  reponses.push({ questionId: "inconnue", selectedIndex: 0 });

  assert.throws(function () {
    corrigerQuiz(quiz, reponses);
  }, QuizInputError);
});

test("rejette un choix de réponse hors bornes", function () {
  const quiz = { questions: normaliserQuiz(quizBrut(5), 5) };
  const reponses = quiz.questions.map(function (question, index) {
    return {
      questionId: question.id,
      selectedIndex: index === 0 ? 4 : 0,
    };
  });

  assert.throws(function () {
    corrigerQuiz(quiz, reponses);
  }, QuizInputError);
});

test("rejette un choix non entier ou texte", function () {
  const quiz = { questions: normaliserQuiz(quizBrut(5), 5) };
  const reponses = quiz.questions.map(function (question, index) {
    return {
      questionId: question.id,
      selectedIndex: index === 0 ? "0" : 0,
    };
  });

  assert.throws(function () {
    corrigerQuiz(quiz, reponses);
  }, QuizInputError);
});

test("rejette des réponses dupliquées", function () {
  const quiz = { questions: normaliserQuiz(quizBrut(5), 5) };
  const reponses = quiz.questions.map(function (question, index) {
    return {
      questionId: index === 1 ? quiz.questions[0].id : question.id,
      selectedIndex: 0,
    };
  });

  assert.throws(function () {
    corrigerQuiz(quiz, reponses);
  }, QuizInputError);
});

test("rejette des réponses qui ne sont pas une liste", function () {
  const quiz = { questions: normaliserQuiz(quizBrut(5), 5) };

  assert.throws(function () {
    corrigerQuiz(quiz, { reponses: [] });
  }, QuizInputError);
});

test("la constante minimale reste cohérente", function () {
  assert.equal(QUIZ_MIN_QUESTIONS, 5);
});
