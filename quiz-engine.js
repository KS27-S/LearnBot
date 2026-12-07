// ============================================================
// quiz-engine.js : logique pure du quiz (sans Express ni IA)
// Ce module isole trois responsabilités testables :
//   - extraire le JSON renvoyé par le provider ;
//   - valider et normaliser la structure des questions ;
//   - corriger côté serveur à partir des bonnes réponses stockées.
// Aucune bonne réponse ni explication n'est destinée au frontend avant
// l'appel de corrigerQuiz().
// ============================================================

const QUIZ_MIN_QUESTIONS = 5;
const QUIZ_MAX_QUESTIONS = 20;
const QUIZ_OPTIONS_COUNT = 4;

// Erreur levée quand la réponse du provider IA est mal formée.
class QuizFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = "QuizFormatError";
  }
}

// Erreur levée quand les données envoyées par le client sont invalides.
class QuizInputError extends Error {
  constructor(message) {
    super(message);
    this.name = "QuizInputError";
  }
}

// Extrait un objet JSON d'un texte qui peut contenir des fences Markdown
// ou un peu de texte autour. Lève QuizFormatError si rien d'exploitable.
function extraireJsonDepuisTexte(texte) {
  if (typeof texte !== "string" || texte.trim() === "") {
    throw new QuizFormatError("La réponse de l'IA est vide.");
  }

  let nettoye = texte.trim();

  // Retire un éventuel bloc ```json ... ``` (ou ``` ... ```).
  const fence = nettoye.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    nettoye = fence[1].trim();
  }

  // Garde le premier objet/tableau JSON complet trouvé.
  const debutObjet = nettoye.indexOf("{");
  const debutTableau = nettoye.indexOf("[");
  let debut = -1;

  if (debutObjet === -1) {
    debut = debutTableau;
  } else if (debutTableau === -1) {
    debut = debutObjet;
  } else {
    debut = Math.min(debutObjet, debutTableau);
  }

  if (debut === -1) {
    throw new QuizFormatError("Aucun JSON n'a été trouvé dans la réponse de l'IA.");
  }

  const dernierObjet = nettoye.lastIndexOf("}");
  const dernierTableau = nettoye.lastIndexOf("]");
  const fin = Math.max(dernierObjet, dernierTableau);

  if (fin <= debut) {
    throw new QuizFormatError("Le JSON de la réponse est incomplet.");
  }

  const candidat = nettoye.slice(debut, fin + 1);

  try {
    return JSON.parse(candidat);
  } catch (_error) {
    throw new QuizFormatError("Le JSON de la réponse est invalide.");
  }
}

function premierChamp(objet, noms) {
  for (const nom of noms) {
    if (objet[nom] !== undefined && objet[nom] !== null) {
      return objet[nom];
    }
  }
  return undefined;
}

function normaliserTexte(valeur) {
  return typeof valeur === "string" ? valeur.trim() : "";
}

function normaliserIndexReponse(valeur) {
  if (typeof valeur === "number" && Number.isInteger(valeur)) {
    return valeur;
  }

  if (typeof valeur === "string" && /^[0-3]$/.test(valeur.trim())) {
    return Number(valeur.trim());
  }

  return null;
}

// Vérifie et normalise le quiz produit par l'IA.
// - tolère les alias de champs fréquents ;
// - exige exactement 4 propositions non vides ;
// - exige un index de bonne réponse entre 0 et 3 ;
// - exige une explication pour chaque question ;
// - tronque proprement si l'IA renvoie plus de questions que demandé.
// Lève QuizFormatError dès qu'une question est inutilisable.
function normaliserQuiz(donnees, nombreAttendu) {
  if (!Number.isInteger(nombreAttendu) ||
      nombreAttendu < QUIZ_MIN_QUESTIONS ||
      nombreAttendu > QUIZ_MAX_QUESTIONS) {
    throw new QuizFormatError("Nombre de questions invalide.");
  }

  if (!donnees || typeof donnees !== "object") {
    throw new QuizFormatError("La réponse de l'IA n'est pas un objet JSON.");
  }

  const liste = Array.isArray(donnees) ? donnees : donnees.questions;

  if (!Array.isArray(liste)) {
    throw new QuizFormatError("Le champ 'questions' est absent ou invalide.");
  }

  if (liste.length < nombreAttendu) {
    throw new QuizFormatError(
      "L'IA a renvoyé moins de questions que demandé (" + liste.length + " sur " + nombreAttendu + ")."
    );
  }

  return liste.slice(0, nombreAttendu).map(function (brut, index) {
    const numero = index + 1;

    if (!brut || typeof brut !== "object") {
      throw new QuizFormatError("La question " + numero + " n'est pas un objet.");
    }

    const texteQuestion = normaliserTexte(
      premierChamp(brut, ["question", "intitule", "text"])
    );

    if (texteQuestion === "") {
      throw new QuizFormatError("La question " + numero + " est vide.");
    }

    const optionsBrutes = premierChamp(brut, ["options", "propositions", "choices"]);

    if (!Array.isArray(optionsBrutes) || optionsBrutes.length !== QUIZ_OPTIONS_COUNT) {
      throw new QuizFormatError(
        "La question " + numero + " doit contenir exactement " + QUIZ_OPTIONS_COUNT + " propositions."
      );
    }

    const options = optionsBrutes.map(normaliserTexte);

    if (options.some(function (option) { return option === ""; })) {
      throw new QuizFormatError("La question " + numero + " contient une proposition vide.");
    }

    const indexBrut = premierChamp(brut, ["answerIndex", "correctIndex", "correct", "answer"]);
    const correctIndex = normaliserIndexReponse(indexBrut);

    if (correctIndex === null || correctIndex < 0 || correctIndex >= QUIZ_OPTIONS_COUNT) {
      throw new QuizFormatError(
        "La question " + numero + " n'a pas d'index de bonne réponse valide."
      );
    }

    const explanation = normaliserTexte(
      premierChamp(brut, ["explanation", "explication"])
    );

    if (explanation === "") {
      throw new QuizFormatError("La question " + numero + " n'a pas d'explication.");
    }

    return {
      id: "q" + numero,
      question: texteQuestion,
      options: options,
      correctIndex: correctIndex,
      explanation: explanation,
    };
  });
}

// Mélange les propositions de chaque question (Fisher-Yates) et recalcule
// l'index de la bonne réponse. Évite qu'une IA place toujours la bonne
// réponse au même endroit. Le paramètre "aleatoire" facilite les tests.
function melangerOptionsQuiz(questions, aleatoire) {
  const tirer = typeof aleatoire === "function" ? aleatoire : Math.random;

  return questions.map(function (question) {
    const indices = question.options.map(function (_option, index) {
      return index;
    });

    for (let i = indices.length - 1; i > 0; i -= 1) {
      const j = Math.floor(tirer() * (i + 1));
      const temporaire = indices[i];
      indices[i] = indices[j];
      indices[j] = temporaire;
    }

    return {
      id: question.id,
      question: question.question,
      options: indices.map(function (index) {
        return question.options[index];
      }),
      correctIndex: indices.indexOf(question.correctIndex),
      explanation: question.explanation,
    };
  });
}

// Construit la vue publique d'un quiz : uniquement l'énoncé et les
// propositions. Les bonnes réponses et explications restent côté serveur.
function projeterQuizPublic(questions) {
  if (!Array.isArray(questions)) {
    throw new QuizFormatError("La liste des questions est invalide.");
  }

  return questions.map(function (question) {
    return {
      id: question.id,
      question: question.question,
      options: question.options.slice(),
    };
  });
}

// Corrige les réponses d'un client à partir du quiz stocké côté serveur.
// Le client ne fournit que { questionId, selectedIndex } : toute la logique
// de correction et les données sensibles restent donc sur le serveur.
// Lève QuizInputError si une réponse est manquante, dupliquée ou hors bornes.
function corrigerQuiz(quiz, reponses) {
  if (!quiz || !Array.isArray(quiz.questions)) {
    throw new QuizInputError("Le quiz est introuvable.");
  }

  if (!Array.isArray(reponses)) {
    throw new QuizInputError("Les réponses doivent être envoyées sous forme de liste.");
  }

  if (reponses.length !== quiz.questions.length) {
    throw new QuizInputError(
      "Toutes les questions doivent être répondues (" +
      reponses.length + " sur " + quiz.questions.length + ")."
    );
  }

  const indexParQuestion = new Map();

  for (const reponse of reponses) {
    if (!reponse || typeof reponse !== "object") {
      throw new QuizInputError("Une réponse est mal formée.");
    }

    const questionId = reponse.questionId;
    const selectedIndex = reponse.selectedIndex;

    if (typeof questionId !== "string" || questionId.trim() === "") {
      throw new QuizInputError("Une réponse n'a pas d'identifiant de question.");
    }

    if (!Number.isInteger(selectedIndex) ||
        selectedIndex < 0 ||
        selectedIndex >= QUIZ_OPTIONS_COUNT) {
      throw new QuizInputError("Un choix de réponse est invalide.");
    }

    if (indexParQuestion.has(questionId)) {
      throw new QuizInputError("Une question a reçu plusieurs réponses.");
    }

    indexParQuestion.set(questionId, selectedIndex);
  }

  const resultats = quiz.questions.map(function (question) {
    if (!indexParQuestion.has(question.id)) {
      throw new QuizInputError("Une question n'a pas reçu de réponse.");
    }

    const selectedIndex = indexParQuestion.get(question.id);

    return {
      questionId: question.id,
      question: question.question,
      options: question.options,
      selectedIndex: selectedIndex,
      correctIndex: question.correctIndex,
      correct: selectedIndex === question.correctIndex,
      explanation: question.explanation,
    };
  });

  const score = resultats.filter(function (resultat) {
    return resultat.correct;
  }).length;

  return {
    score: score,
    total: resultats.length,
    percentage: Math.round((score / resultats.length) * 100),
    results: resultats,
  };
}

module.exports = {
  QUIZ_MIN_QUESTIONS,
  QUIZ_MAX_QUESTIONS,
  QUIZ_OPTIONS_COUNT,
  QuizFormatError,
  QuizInputError,
  extraireJsonDepuisTexte,
  normaliserQuiz,
  melangerOptionsQuiz,
  projeterQuizPublic,
  corrigerQuiz,
};
