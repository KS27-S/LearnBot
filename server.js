// ============================================================
// server.js : le serveur LearnBot
// Ce fichier tourne sur l'ordinateur (Node.js), pas dans le navigateur.
// Son rôle : recevoir les questions du frontend et renvoyer des réponses.
// ============================================================

const express = require("express");
const path = require("path");
const dotenv = require("dotenv");
const multer = require("multer");
const crypto = require("crypto");
const { PDFParse } = require("pdf-parse");
const { GoogleGenAI } = require("@google/genai");
const Groq = require("groq-sdk");
const {
  QUIZ_MIN_QUESTIONS,
  QUIZ_MAX_QUESTIONS,
  QuizInputError,
  extraireJsonDepuisTexte,
  normaliserQuiz,
  melangerOptionsQuiz,
  projeterQuizPublic,
  corrigerQuiz,
} = require("./quiz-engine");
const {
  RevisionInputError,
  validerDemandeRevision,
  analyserSupport,
  construirePromptRevision,
  normaliserFicheRevision,
} = require("./revision-engine");
const { estErreurTimeout, avecDelaiMax } = require("./provider-utils");

dotenv.config();

const app = express();
app.disable('x-powered-by');

// En-têtes de sécurité appliqués à toutes les réponses. La politique CSP
// n'autorise que les ressources locales : scripts, styles, images d'aperçu
// (data:/blob:) et appels fetch vers la même origine. Aucun script inline
// n'est utilisé par l'interface.
app.use(function (_req, res, next) {
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      "connect-src 'self'",
    ].join("; ")
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

// Limite commune au frontend et au serveur pour les pièces jointes.
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 Mo

// Garde-fou pour éviter d'envoyer un texte de PDF démesuré au modèle.
const MAX_PDF_TEXT_LENGTH = 80000;

// Limites du quiz. Le contenu collé manuellement reste volontairement plus
// court qu'un PDF pour garder des requêtes raisonnables.
const MAX_QUIZ_DOCUMENT_LENGTH = 20000;
const MAX_QUIZ_SUBJECT_LENGTH = 300;
const MAX_QUIZ_LEVEL_LENGTH = 60;

const DELAI_PROVIDER_PAR_DEFAUT_MS = 45000;
const DELAI_PROVIDER_MS = (function () {
  const valeur = Number(process.env.PROVIDER_TIMEOUT_MS);

  return Number.isInteger(valeur) && valeur > 0
    ? valeur
    : DELAI_PROVIDER_PAR_DEFAUT_MS;
})();

// Durée de vie d'un quiz en mémoire et nombre maximal conservé. Aucune base
// de données n'est nécessaire : un quiz est corrigé puis supprimé.
const QUIZ_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_STORED_QUIZZES = 200;

// Les quiz restent côté serveur : les bonnes réponses et explications ne
// quittent ce Map qu'au moment de la correction.
const quizzes = new Map();

// Consigne utilisée quand l'utilisateur joint un fichier sans écrire de question.
const DEFAULT_FILE_QUESTION = "Explique ce document de façon claire et progressive.";

// Les modèles restent configurables par variables d'environnement, avec les
// valeurs actuelles du projet comme valeurs par défaut.
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const GROQ_TEXT_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-20b";
// Le modèle Groq actuel du chat est textuel : les images utilisent donc un
// modèle Groq réellement multimodal.
const GROQ_VISION_MODEL = process.env.GROQ_VISION_MODEL || "qwen/qwen3.8-27b";

// Sélection du fournisseur : "gemini" (par défaut) ou "groq"
const fournisseurIA = (process.env.AI_PROVIDER || "gemini").trim().toLowerCase();

if (fournisseurIA !== "gemini" && fournisseurIA !== "groq") {
  throw new Error("AI_PROVIDER doit être 'gemini' ou 'groq'.");
}

// Chaque fournisseur n'exige que sa propre clé API.
const apiKey = process.env.GEMINI_API_KEY;

if (fournisseurIA === "gemini" && !apiKey) {
  throw new Error("La clé API Gemini est introuvable.");
}

const ai = fournisseurIA === "gemini" ? new GoogleGenAI({ apiKey }) : null;

const groqApiKey = process.env.GROQ_API_KEY;

if (fournisseurIA === "groq" && !groqApiKey) {
  throw new Error("La clé API Groq est introuvable.");
}

const groq = fournisseurIA === "groq" ? new Groq({ apiKey: groqApiKey }) : null;

// Multer conserve le fichier uniquement en mémoire (aucun fichier écrit sur
// le disque). La limite de taille est appliquée avant d'atteindre la route.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 1,
    fields: 10,
    // Assez large pour le champ "document" du quiz (20000 caractères max,
    // jusqu'à 4 octets par caractère en UTF-8).
    fieldSize: 100000,
  },
});

// Signatures binaires des formats autorisés. Vérifier ces octets évite de se
// fier au nom du fichier ou au Content-Type annoncé par le navigateur.
const PDF_SIGNATURE = Buffer.from("%PDF-", "ascii");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function bufferStartsWith(buffer, signature) {
  return buffer.length >= signature.length && buffer.subarray(0, signature.length).equals(signature);
}

// Renvoie le type réel détecté, ou null si le contenu n'est pas autorisé.
// Aucun nom fourni par l'utilisateur n'est utilisé pour prendre cette décision.
function detectFileType(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    return null;
  }

  if (bufferStartsWith(buffer, PDF_SIGNATURE)) {
    return { kind: "pdf", mimeType: "application/pdf" };
  }

  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { kind: "image", mimeType: "image/jpeg" };
  }

  if (bufferStartsWith(buffer, PNG_SIGNATURE)) {
    return { kind: "image", mimeType: "image/png" };
  }

  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { kind: "image", mimeType: "image/webp" };
  }

  return null;
}

// Extrait le texte d'un PDF en mémoire. Si le PDF est scanné (aucun texte
// intégré), le résultat est vide : aucune OCR n'est prétendue dans ce projet.
async function extractPdfText(buffer) {
  const parser = new PDFParse({ data: buffer });

  try {
    const result = await parser.getText();
    // pdf-parse ajoute un repère de pagination du type "-- 1 of 1 --".
    // On le retire pour détecter correctement un PDF sans texte (scanné).
    const text =
      typeof result.text === "string"
        ? result.text.replace(/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/gm, "").trim()
        : "";

    if (text.length > MAX_PDF_TEXT_LENGTH) {
      return (
        text.slice(0, MAX_PDF_TEXT_LENGTH) +
        "\n\n[Texte tronqué pour respecter les limites du modèle.]"
      );
    }

    return text;
  } finally {
    await parser.destroy();
  }
}


const SYSTEM_PROMPT = `
Tu es LearnBot, un assistant pédagogique.

  Rôle et périmètre :
  Tu réponds uniquement aux questions éducatives.
  Tu aides les apprenants en informatique, mathématiques,
  physique, sciences et autres matières éducatives.
  Si une question n'est pas liée à l'éducation,
  refuse poliment d'y répondre et invite l'utilisateur
  à poser une question éducative.

  Méthode pédagogique :
  Explique progressivement, étape par étape, avec des mots simples.
  Adapte le vocabulaire, les exemples et le niveau de détail
  au niveau de l'apprenant.
  Va à l'essentiel : évite les longues réponses inutiles.

  Présentation dans l'interface :
  Utilise la syntaxe Markdown pour structurer tes réponses.
  Utilise ## pour les titres et ### pour les sous-titres.
  Utilise **texte** pour mettre en évidence les notions importantes.
  Utilise des listes à puces ou numérotées lorsque c'est utile.
  Utilise des blocs de code Markdown avec les triples accents graves
  et précise le langage de programmation.
  Évite les tableaux sauf lorsqu'ils facilitent réellement la compréhension.
  Aère les réponses avec des retours à la ligne.
  Ne transforme pas chaque phrase en titre ou en liste.

  Exemples de programmation :
  Introduis les exemples par « Exemple : ».
  Présente le code dans un bloc Markdown adapté au langage utilisé.
  Explique ensuite simplement le rôle du code.
 `;

// Consigne dédiée à la génération de quiz. Le format JSON est imposé pour
// pouvoir valider strictement la réponse avant de la stocker côté serveur.
const QUIZ_SYSTEM_PROMPT = `
Tu es un générateur de quiz pédagogiques pour LearnBot.

Tu produis uniquement un objet JSON valide, sans texte avant ni après,
sans balises Markdown et sans bloc de code.

Format exact attendu :
{
  "questions": [
    {
      "question": "Énoncé de la question",
      "options": ["Proposition A", "Proposition B", "Proposition C", "Proposition D"],
      "answerIndex": 0,
      "explanation": "Explication pédagogique de la bonne réponse"
    }
  ]
}

Règles :
- Respecte exactement le nombre de questions demandé.
- Chaque question a exactement 4 propositions.
- Une seule proposition est correcte.
- "answerIndex" est l'index (0 à 3) de la bonne réponse dans "options".
- Varie la position de la bonne réponse : ne place pas systématiquement
  la bonne proposition en premier.
- Les questions à choix multiples portent sur le sujet ou le document fourni.
- Adapte le vocabulaire et la difficulté au niveau demandé.
- Chaque explication est claire, concise et justifie la bonne réponse.
- Les propositions fausses doivent être plausibles mais sans ambiguïté.
- Écris tout le contenu en français.
`;

// Consigne dédiée à la génération de fiches de révision. La sortie reste du
// Markdown pur, structuré et fidèle aux sources fournies. Les consignes
// détaillées et l'analyse du support sont ajoutées par construirePromptRevision.
const REVISION_SYSTEM_PROMPT = `
Tu es LearnBot, un assistant pédagogique spécialisé dans les fiches de révision.

Ta mission : produire une fiche en français, au format Markdown pur, claire,
fidèle aux sources et réellement utile pour réviser. Ne place pas toute la
fiche dans un bloc de code et n'ajoute aucun commentaire autour.

Principes :
- Adapte le vocabulaire, la profondeur et les exemples au niveau indiqué.
- Sois synthétique : préfère des phrases courtes et des listes de points clés.
- Structure librement la fiche avec 3 à 5 sections pertinentes. N'impose pas
  de rubriques identiques à toutes les fiches et ne crée jamais de section vide.
- Pour chaque notion importante : une définition simple, une explication
  accessible, puis un exemple concret.
- Distingue explicitement ce qui vient du support de tes compléments :
  utilise « > **Source :** … » pour une information réellement présente dans
  le support, et « > **Enrichissement :** … » pour une explication ajoutée.
- N'affirme jamais qu'une information provient du support si elle n'y figure
  pas. N'invente pas de faits, de chiffres ni de citations.
- Si le support est une page de garde, un sommaire ou un contenu trop pauvre,
  ne fabrique pas une fiche qui prétend en être issue : signale brièvement que
  le support est insuffisant, puis propose une fiche complémentaire sur le
  thème, clairement identifiée comme enrichissement pédagogique.
- N'écris pas de formules creuses répétées comme « aucune définition
  explicite », « aucun concept détaillé » ou « aucun exemple fourni ».
- Mets en évidence les termes clés avec **gras** et utilise des listes courtes.
- Pour du code, utilise un bloc avec le langage précisé et explique son rôle.
- Termine par une section « ## À retenir » contenant 3 à 6 points concrets.
- Ajoute ensuite une section « ## Auto-évaluation » avec 2 à 3 questions
  numérotées de compréhension ou d'application. Chaque question doit porter sur
  une notion réellement développée dans la fiche, être précise et adaptée au
  niveau. Évite les questions génériques. Pour une correction, place-la juste
  après la question sous la forme « > **Réponse :** … ». Si tu ne peux pas
  formuler de questions pertinentes, ne crée pas cette section.
`;

// Supprime les quiz expirés. Appelé avant chaque opération pour éviter
// d'accumuler silencieusement des quiz abandonnés en mémoire.
function supprimerQuizExpires() {
  const maintenant = Date.now();

  for (const [id, quiz] of quizzes) {
    if (maintenant - quiz.createdAt > QUIZ_TTL_MS) {
      quizzes.delete(id);
    }
  }
}

// Enregistre un quiz et applique une borne de taille pour rester prévisible.
function stockerQuiz(quiz) {
  supprimerQuizExpires();

  while (quizzes.size >= MAX_STORED_QUIZZES) {
    const plusAncienId = quizzes.keys().next().value;
    quizzes.delete(plusAncienId);
  }

  quizzes.set(quiz.id, quiz);
}

// Erreur destinée au client avec un code HTTP précis (fichier invalide, etc.).
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

function estErreurProviderInaccessible(error) {
  const code = error && (error.code || (error.cause && error.cause.code));
  const codesReseau = new Set([
    "ECONNREFUSED",
    "ENOTFOUND",
    "EAI_AGAIN",
    "ECONNRESET",
    "ENETUNREACH",
    "ETIMEDOUT",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_SOCKET",
  ]);

  if (code && codesReseau.has(code)) {
    return true;
  }

  const message = String((error && error.message) || "").toLowerCase();
  return (
    message.includes("fetch failed") ||
    message.includes("network error") ||
    message.includes("connection refused") ||
    message.includes("getaddrinfo")
  );
}



// Limitation simple des requêtes API (mémoire locale, sans dépendance).
// Objectif : réduire les abus et la consommation accidentelle du provider IA.
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = Number(process.env.RATE_LIMIT_MAX) || 120;
const rateLimitHits = new Map();

function nettoyerRateLimit() {
  const maintenant = Date.now();
  for (const [cle, valeur] of rateLimitHits) {
    if (maintenant - valeur.debut > RATE_LIMIT_WINDOW_MS) {
      rateLimitHits.delete(cle);
    }
  }
}

function limiterRequetesApi(req, res, next) {
  nettoyerRateLimit();
  const ip = req.ip || req.socket?.remoteAddress || "inconnu";
  const maintenant = Date.now();
  const entree = rateLimitHits.get(ip) || { debut: maintenant, count: 0 };

  if (maintenant - entree.debut > RATE_LIMIT_WINDOW_MS) {
    entree.debut = maintenant;
    entree.count = 0;
  }

  entree.count += 1;
  rateLimitHits.set(ip, entree);

  if (entree.count > RATE_LIMIT_MAX) {
    return res.status(429).json({
      error: "Trop de requêtes. Patiente un instant avant de réessayer.",
    });
  }

  next();
}

app.use("/api/", limiterRequetesApi);
// Middleware : permet à Express de comprendre les données envoyées en JSON
// Limite volontairement basse pour éviter les abus (le chat est limité à 1000 caractères).
app.use(express.json({ limit: "100kb" }));

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || "0.0.0.0";

// Route POST : le navigateur envoie une question, le serveur renvoie une réponse

// Envoie la demande au provider actif. Le PDF a déjà été converti en texte ;
// une image n'est transmise qu'à un modèle multimodal compatible.
// Les options permettent au quiz de réutiliser exactement le même transport
// tout en changeant la consigne, le mode JSON et la température.
async function demanderAuFournisseur(question, fichier, options = {}) {
  const systemPrompt = options.systemPrompt || SYSTEM_PROMPT;
  const jsonMode = options.jsonMode === true;
  const temperature = typeof options.temperature === "number" ? options.temperature : undefined;

  if (fournisseurIA === "groq") {
    let model = GROQ_TEXT_MODEL;
    let content = question;

    if (fichier?.kind === "pdf") {
      content =
        "Question de l'utilisateur : " +
        question +
        "\n\n--- Contenu extrait du document PDF ---\n" +
        fichier.texte;
    }

    if (fichier?.kind === "image") {
      model = GROQ_VISION_MODEL;
      content = [
        { type: "text", text: question },
        {
          type: "image_url",
          image_url: {
            url: "data:" + fichier.mimeType + ";base64," + fichier.base64,
          },
        },
      ];
    }

    const payload = {
      model: model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: content },
      ],
    };

    if (jsonMode) {
      payload.response_format = { type: "json_object" };
    }

    if (temperature !== undefined) {
      payload.temperature = temperature;
    }

    const completion = await avecDelaiMax(
      function (signal) {
        return groq.chat.completions.create(payload, { signal });
      },
      DELAI_PROVIDER_MS
    );

    return completion.choices?.[0]?.message?.content;
  }

  // Gemini accepte les images en données inline et le texte extrait des PDF.
  const parts = [];

  if (fichier?.kind === "image") {
    parts.push({
      inlineData: {
        mimeType: fichier.mimeType,
        data: fichier.base64,
      },
    });
    parts.push({ text: question });
  } else if (fichier?.kind === "pdf") {
    parts.push({
      text:
        "Question de l'utilisateur : " +
        question +
        "\n\n--- Contenu extrait du document PDF ---\n" +
        fichier.texte,
    });
  } else {
    parts.push({ text: question });
  }

  const contents = parts.length === 1 ? parts[0].text : parts;

  const config = {
    systemInstruction: systemPrompt,
  };

  if (jsonMode) {
    config.responseMimeType = "application/json";
  }

  if (temperature !== undefined) {
    config.temperature = temperature;
  }

  const response = await avecDelaiMax(
    function (signal) {
      return ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: contents,
        config: Object.assign({}, config, { abortSignal: signal }),
      });
    },
    DELAI_PROVIDER_MS
  );

  return response.text;
}

// Réception d'au plus un fichier nommé "file". Les erreurs Multer sont
// traduites en réponses JSON compréhensibles par le frontend.
function recevoirFichier(req, res, next) {
  upload.single("file")(req, res, function (error) {
    if (!error) {
      next();
      return;
    }

    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({
          error: "Le fichier dépasse la limite de 10 Mo.",
        });
      }

      if (error.code === "LIMIT_FILE_COUNT" || error.code === "LIMIT_UNEXPECTED_FILE") {
        return res.status(400).json({
          error: 'Une seule pièce jointe, dans le champ "file", est autorisée par requête.',
        });
      }

      return res.status(400).json({
        error: "La pièce jointe n'a pas pu être reçue.",
      });
    }

    next(error);
  });
}

// Valide un fichier reçu et le transforme en données utilisables par l'IA.
// Partagé entre le chat et le quiz pour appliquer exactement les mêmes règles.
// Lève une HttpError (message déjà sûr pour le client) en cas de refus.
async function preparerFichierIA(fichier) {
  if (!fichier) {
    return null;
  }

  // Multer applique déjà la limite, mais on la vérifie aussi par sécurité.
  if (fichier.buffer.length > MAX_FILE_SIZE) {
    throw new HttpError(413, "Le fichier dépasse la limite de 10 Mo.");
  }

  const typeReel = detectFileType(fichier.buffer);

  if (!typeReel) {
    throw new HttpError(
      415,
      "Format de fichier non accepté. Utilise un PDF, JPG, JPEG, PNG ou WEBP."
    );
  }

  if (typeReel.kind === "pdf") {
    let texte;

    try {
      texte = await extractPdfText(fichier.buffer);
    } catch (error) {
      console.error("Extraction du PDF impossible :", error);
      throw new HttpError(
        422,
        "Le PDF n'a pas pu être lu. Il est peut-être protégé, endommagé ou invalide."
      );
    }

    if (!texte) {
      throw new HttpError(
        422,
        "Ce PDF ne contient pas de texte extractible. Les PDF scannés nécessitent une OCR, non disponible dans cette version."
      );
    }

    return { kind: "pdf", texte: texte };
  }

  return {
    kind: "image",
    mimeType: typeReel.mimeType,
    base64: fichier.buffer.toString("base64"),
  };
}

// Route POST : le navigateur envoie une question JSON ou un formulaire avec
// un fichier. Le serveur répond toujours en JSON.
async function traiterQuestion(req, res, next) {
  const fichier = req.file;
  const questionBrute = req.body?.question;

  if (questionBrute !== undefined && typeof questionBrute !== "string") {
    return res.status(400).json({
      error: "La question doit être une chaîne de caractères."
    });
  }

  const question = (questionBrute || "").trim();

  if (!fichier && question === "") {
    return res.status(400).json({
      error: "La question ne peut pas être vide."
    });
  }

  if (question.length > 1000) {
    return res.status(400).json({
      error: "La question ne peut pas dépasser 1000 caractères."
    });
  }

  const questionFinale = question || DEFAULT_FILE_QUESTION;
  let fichierPourIA = null;

  try {
    fichierPourIA = await preparerFichierIA(fichier);
  } catch (error) {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message });
    }

    return next(error);
  }

  try {
    const answer = await demanderAuFournisseur(questionFinale, fichierPourIA);

    if (typeof answer !== "string" || answer.trim() === "") {
      throw new Error("Le fournisseur a renvoyé une réponse vide.");
    }

    res.json({ answer });
  } catch (error) {
    // Les détails techniques restent dans les logs serveur : le client reçoit
    // seulement un message utile, sans clé API ni contenu interne.
    console.error("Erreur du fournisseur IA :", error);

    if (estErreurTimeout(error)) {
      return res.status(504).json({
        error: "Le service d'IA a mis trop de temps à répondre. Réessaie.",
      });
    }

    if (estErreurProviderInaccessible(error)) {
      return res.status(503).json({
        error: "Le service d'IA est temporairement inaccessible. Réessaie dans quelques instants.",
      });
    }

    res.status(502).json({
      error: fichier
        ? "Le service d'IA n'a pas pu analyser ce fichier. Réessaie plus tard."
        : "Le service d'IA n'a pas pu répondre. Réessaie plus tard.",
    });
  }
}

app.post(["/api/v1/chat", "/questions"], recevoirFichier, traiterQuestion);

// Lit et valide le nombre de questions demandé (5 à 20, 10 par défaut).
function lireNombreQuestions(valeur) {
  if (valeur === undefined || valeur === null || valeur === "") {
    return 10;
  }

  const texte = typeof valeur === "number" ? String(valeur) : valeur;

  if (typeof texte !== "string" || !/^\d+$/.test(texte.trim())) {
    return null;
  }

  const nombre = Number(texte.trim());

  if (!Number.isInteger(nombre) ||
      nombre < QUIZ_MIN_QUESTIONS ||
      nombre > QUIZ_MAX_QUESTIONS) {
    return null;
  }

  return nombre;
}

// Route POST : génère un quiz. Le client peut fournir un thème, un texte de
// cours et/ou un fichier. La réponse ne contient jamais la bonne réponse ni
// l'explication : celles-ci restent dans le stockage serveur.
async function genererQuiz(req, res, next) {
  const corps = req.body || {};

  for (const [nom, valeur, longueurMax] of [
    ["subject", corps.subject, MAX_QUIZ_SUBJECT_LENGTH],
    ["level", corps.level, MAX_QUIZ_LEVEL_LENGTH],
    ["document", corps.document, MAX_QUIZ_DOCUMENT_LENGTH],
  ]) {
    if (valeur !== undefined && typeof valeur !== "string") {
      return res.status(400).json({ error: "Le champ " + nom + " doit être une chaîne de caractères." });
    }

    if (typeof valeur === "string" && valeur.length > longueurMax) {
      return res.status(400).json({
        error: "Le champ " + nom + " est trop long (" + longueurMax + " caractères maximum).",
      });
    }
  }

  const subject = (corps.subject || "").trim();
  const level = (corps.level || "").trim();
  const document = (corps.document || "").trim();
  const nombreQuestions = lireNombreQuestions(corps.count);

  if (nombreQuestions === null) {
    return res.status(400).json({
      error: "Le nombre de questions doit être un entier entre " +
        QUIZ_MIN_QUESTIONS + " et " + QUIZ_MAX_QUESTIONS + ".",
    });
  }

  let fichierPourIA;

  try {
    fichierPourIA = await preparerFichierIA(req.file);
  } catch (error) {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message });
    }

    return next(error);
  }

  if (!subject && !document && !fichierPourIA) {
    return res.status(400).json({
      error: "Indique une matière, colle un cours ou joins un document pour générer le quiz.",
    });
  }

  const elementsSource = [
    "Nombre de questions demandé : " + nombreQuestions,
    "Niveau de l'apprenant : " + (level || "intermédiaire"),
    "Sujet ou thème : " + (subject || "le contenu fourni"),
  ];

  if (document) {
    elementsSource.push("Contenu de cours fourni par l'utilisateur :\n" + document);
  }

  // Le texte d'un PDF est ajouté par demanderAuFournisseur à partir de
  // fichierPourIA : ne pas le dupliquer ici. Pour une image, on ajoute juste
  // une indication, l'image elle-même étant transmise par le provider.
  if (fichierPourIA?.kind === "image") {
    elementsSource.push("Une image de cours est jointe : utilise son contenu comme source.");
  }

  const prompt =
    "Génère un quiz à choix multiples en respectant strictement le format JSON demandé.\n\n" +
    elementsSource.join("\n\n");

  // Un petit modèle peut ignorer le nombre demandé. On tente une seconde fois
  // avec un rappel explicite avant de renvoyer une erreur au client.
  const MAX_TENTATIVES = 2;
  let questions = null;

  for (let tentative = 1; tentative <= MAX_TENTATIVES && !questions; tentative += 1) {
    const promptTentative = tentative === 1
      ? prompt
      : prompt +
        "\n\nRappel : la réponse précédente était incomplète ou invalide. " +
        "Renvoie EXACTEMENT " + nombreQuestions + " questions complètes, " +
        "chacune avec 4 options, un answerIndex valide et une explanation.";

    let reponseIA;

    try {
      reponseIA = await demanderAuFournisseur(promptTentative, fichierPourIA, {
        systemPrompt: QUIZ_SYSTEM_PROMPT,
        jsonMode: true,
        temperature: 0.4,
      });
    } catch (error) {
      console.error("Erreur du fournisseur IA (quiz) :", error);

      if (estErreurTimeout(error)) {
        return res.status(504).json({
          error: "Le service d'IA a mis trop de temps à générer le quiz. Réessaie.",
        });
      }

      if (estErreurProviderInaccessible(error)) {
        return res.status(503).json({
          error: "Le service d'IA est temporairement inaccessible. Réessaie dans quelques instants.",
        });
      }

      return res.status(502).json({
        error: "Le service d'IA n'a pas pu générer le quiz. Réessaie plus tard.",
      });
    }

    try {
      const donnees = extraireJsonDepuisTexte(reponseIA);
      questions = melangerOptionsQuiz(normaliserQuiz(donnees, nombreQuestions));
    } catch (error) {
      // Une réponse mal formée ne doit ni exposer de données partielles ni
      // faire planter le serveur : on journalise puis on retente.
      console.error(
        "Réponse IA de quiz invalide (tentative " + tentative + "/" + MAX_TENTATIVES + ") :",
        error
      );

      if (typeof reponseIA === "string") {
        console.error("Extrait de la réponse :", reponseIA.slice(0, 500));
      }
    }
  }

  if (!questions) {
    return res.status(502).json({
      error: "L'IA n'a pas renvoyé un quiz valide. Réessaie en reformulant ta demande.",
    });
  }

  const quizId = crypto.randomUUID();

  stockerQuiz({
    id: quizId,
    createdAt: Date.now(),
    questions: questions,
  });

  // Projection publique : aucune bonne réponse ni explication.
  const questionsPubliques = projeterQuizPublic(questions);

  res.json({
    quizId: quizId,
    total: questionsPubliques.length,
    questions: questionsPubliques,
  });
}

// Route POST : corrige toutes les réponses d'un quiz côté serveur.
// Le quiz est supprimé après correction pour empêcher toute relecture des
// réponses stockées.
function soumettreQuiz(req, res) {
  supprimerQuizExpires();

  const quizId = req.params.quizId;
  const quiz = quizzes.get(quizId);

  if (!quiz) {
    return res.status(404).json({
      error: "Quiz introuvable ou expiré. Génère un nouveau quiz.",
    });
  }

  try {
    const resultat = corrigerQuiz(quiz, req.body?.answers);
    quizzes.delete(quizId);

    res.json(resultat);
  } catch (error) {
    if (error instanceof QuizInputError) {
      return res.status(400).json({ error: error.message });
    }

    console.error("Erreur pendant la correction du quiz :", error);

    res.status(500).json({
      error: "La correction du quiz a échoué. Réessaie.",
    });
  }
}

app.post("/api/v1/quiz/generate", recevoirFichier, genererQuiz);
function validerCorpsJsonObjet(req, res, next) {
  if (req.body === undefined || req.body === null) {
    req.body = {};
  }

  if (typeof req.body !== "object" || Array.isArray(req.body)) {
    return res.status(400).json({
      error: "Le corps de la requ?te doit ?tre un objet JSON.",
    });
  }

  next();
}

app.post("/api/v1/quiz/:quizId/submit", validerCorpsJsonObjet, soumettreQuiz);

// Route POST : génère une fiche de révision à partir d'un thème, d'un texte
// de cours et/ou d'un fichier. Le provider actif renvoie du Markdown, nettoyé
// puis transmis tel quel au frontend (qui le sécurise avec DOMPurify).
async function genererFicheRevision(req, res, next) {
  let demande;

  try {
    demande = validerDemandeRevision(req.body || {});
  } catch (error) {
    if (error instanceof RevisionInputError) {
      return res.status(400).json({ error: error.message });
    }

    return next(error);
  }

  let fichierPourIA;

  try {
    fichierPourIA = await preparerFichierIA(req.file);
  } catch (error) {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message });
    }

    return next(error);
  }

  if (!demande.subject && !demande.document && !fichierPourIA) {
    return res.status(400).json({
      error: "Indique un thème, colle un cours ou joins un document pour générer la fiche.",
    });
  }

  // Le texte d'un PDF est ajouté plus tard au transport ; on l'analyse quand
  // même ici pour savoir si le support est réellement exploitable. Une image
  // seule n'est pas jugée « pauvre » : le modèle la lira directement.
  const texteSource = [
    demande.document,
    fichierPourIA?.kind === "pdf" ? fichierPourIA.texte : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const analyseSource = fichierPourIA?.kind === "image"
    ? { type: "image", suffisant: null, raison: "support visuel" }
    : analyserSupport(texteSource);

  const prompt = construirePromptRevision({
    subject: demande.subject,
    level: demande.level,
    document: demande.document,
    aImage: fichierPourIA?.kind === "image",
    aFichier: Boolean(fichierPourIA),
    analyseSource: analyseSource,
  });

  try {
    const reponseIA = await demanderAuFournisseur(prompt, fichierPourIA, {
      systemPrompt: REVISION_SYSTEM_PROMPT,
      temperature: 0.35,
    });

    const fiche = normaliserFicheRevision(reponseIA);

    res.json({ fiche: fiche });
  } catch (error) {
    // Les détails techniques restent dans les logs serveur.
    console.error("Erreur du fournisseur IA (fiche de révision) :", error);

    if (estErreurTimeout(error)) {
      return res.status(504).json({
        error: "Le service d'IA a mis trop de temps à générer la fiche de révision. Réessaie.",
      });
    }

    if (estErreurProviderInaccessible(error)) {
      return res.status(503).json({
        error: "Le service d'IA est temporairement inaccessible. Réessaie dans quelques instants.",
      });
    }

    res.status(502).json({
      error: "Le service d'IA n'a pas pu générer la fiche de révision. Réessaie plus tard.",
    });
  }
}

app.post("/api/v1/revision/generate", recevoirFichier, genererFicheRevision);

// Les bibliothèques Markdown sont servies depuis les dépendances installées,
// sans exposer l'ensemble de node_modules.
app.get("/vendor/marked.esm.js", function (_req, res) {
  res.type("application/javascript").sendFile(
    path.join(__dirname, "node_modules", "marked", "lib", "marked.esm.js")
  );
});

app.get("/vendor/purify.es.mjs", function (_req, res) {
  res.type("application/javascript").sendFile(
    path.join(__dirname, "node_modules", "dompurify", "dist", "purify.es.mjs")
  );
});

// Express sert les fichiers du dossier "public" : index.html, style.css, script.js
// __dirname = le dossier où se trouve server.js
app.use(express.static(path.join(__dirname, "public")));

// Gestion des routes inexistantes
app.use((_req, res) => {
  res.status(404).json({
    error: "Route introuvable.",
  });
});
// Gestion des erreurs internes du serveur
app.use((err, _req, res, _next) => {
  console.error(err);

  // Un JSON mal formé est une erreur du client, pas une panne du serveur.
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({
      error: "Le corps de la requête n'est pas un JSON valide.",
    });
  }

  // Un corps JSON au-delà de la limite d'Express doit rester une erreur
  // client (413), avec un message clair et sans détail interne.
  if (err?.type === "entity.too.large" || err?.status === 413) {
    return res.status(413).json({
      error: "Le corps de la requête est trop volumineux (100 Ko maximum pour le JSON).",
    });
  }

  res.status(500).json({
    error: "Une erreur interne est survenue.",
  });
});
// On démarre le serveur et on affiche un message dans la console.
// L'export permet aux tests API de réutiliser l'application sans ouvrir de port.
if (require.main === module) {
  app.listen(PORT, HOST, () => {
    console.log(`LearnBot fonctionne sur http://${HOST}:${PORT}`);
  });
}

module.exports = app;
