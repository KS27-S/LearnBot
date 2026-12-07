// ============================================================
// script.js : le code du navigateur
// Ce fichier s'exécute dans la page index.html.
// Son rôle : afficher les messages et parler au serveur avec fetch().
// ============================================================
import { marked } from "./vendor/marked.esm.js";

import DOMPurify from "./vendor/purify.es.mjs";

import {
  calculerProgressionQuiz,
  classerCallout,
  creerRequeteAnnulable,
  estAnnulation,
  estReponseAutoEvaluation,
  etatApresEnvoiReussi,
  indexOptionQuizSelonTouche,
  messageErreurAfficheable,
} from "./frontend-utils.mjs";

// On récupère les éléments de la page grâce à leur id
const input = document.getElementById("userInput"); // le champ où on écrit la question
const button = document.getElementById("sendButton"); // le bouton "Envoyer"
const messages = document.getElementById("messages"); // la zone où s'affiche la conversation
const newChatButton = document.getElementById("newChatButton"); // le bouton "Nouvelle conversation"
const welcomeMessage = messages.querySelector(".bot-message"); // le message d'accueil permanent
const defaultPlaceholder = input.placeholder; // placeholder d'origine, restauré après réinitialisation
const appShell = document.querySelector(".app-shell");
const chatInputError = document.getElementById("chatInputError");

// Éléments de la pièce jointe
const attachButton = document.getElementById("attachButton"); // ouvre le sélecteur de fichiers
const fileInput = document.getElementById("fileInput"); // champ fichier masqué
const attachment = document.getElementById("attachment"); // carte du fichier sélectionné
const attachmentPreview = document.getElementById("attachmentPreview"); // vignette ou icône
const attachmentName = document.getElementById("attachmentName"); // nom du fichier
const attachmentMeta = document.getElementById("attachmentMeta"); // taille et type
const removeAttachmentButton = document.getElementById("removeAttachmentButton"); // retrait du fichier
const attachmentError = document.getElementById("attachmentError"); // message de validation

// Validation côté navigateur de la pièce jointe
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 Mo
const ACCEPTED_EXTENSIONS = ["pdf", "jpg", "jpeg", "png", "webp"];
const ACCEPTED_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
];
const DEFAULT_FILE_QUESTION = "Explique ce document de façon claire et progressive.";
const REQUEST_TIMEOUT_MS = 60000;

let activeRequest = null; // requête en cours, pour pouvoir l'annuler lors d'un nouveau départ
let selectedFile = null; // fichier retenu pour une future étape d'envoi
let previewUrl = null; // URL temporaire de l'aperçu image, à libérer
let attachmentSelectionVersion = 0;

// Copie un texte dans le presse-papiers.
// On utilise l'API Clipboard quand elle est disponible (contexte sécurisé),
// sinon on retombe sur l'ancienne méthode avec un champ temporaire.
async function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();

  const copied = document.execCommand("copy");
  document.body.removeChild(textarea);

  if (!copied) {
    throw new Error("La copie a été refusée par le navigateur.");
  }
}

// Ajoute un bouton « Copier » sous une réponse du bot.
// Le contenu de la réponse est isolé pour ne copier que le texte lisible
// (sans le bouton ni les autres éléments d'interface).
function addCopyButton(botMessage) {
  const content = document.createElement("div");
  content.className = "bot-message-content";

  // On déplace le contenu Markdown dans un conteneur dédié.
  while (botMessage.firstChild) {
    content.appendChild(botMessage.firstChild);
  }
  botMessage.appendChild(content);

  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "copy-button";
  copyButton.textContent = "Copier";
  copyButton.setAttribute("aria-label", "Copier la réponse");

  copyButton.addEventListener("click", async function () {
    try {
      await copyToClipboard(content.innerText);
      copyButton.textContent = "Copié !";
      copyButton.classList.add("copy-button--success");
    } catch (error) {
      console.error("Impossible de copier la réponse :", error);
      copyButton.textContent = "Impossible";
    }

    setTimeout(function () {
      copyButton.textContent = "Copier";
      copyButton.classList.remove("copy-button--success");
    }, 2000);
  });

  botMessage.appendChild(copyButton);
}

// Retourne l'extension d'un nom de fichier, en minuscules et sans le point.
function getFileExtension(fileName) {
  const dotIndex = fileName.lastIndexOf(".");
  return dotIndex === -1 ? "" : fileName.slice(dotIndex + 1).toLowerCase();
}

// Vérifie que l'extension ET le type MIME font partie des formats autorisés.
// Un type MIME vide (fréquent selon le navigateur ou l'OS) reste accepté
// si l'extension est valide.
function isAcceptedFile(file) {
  const extensionAccepted = ACCEPTED_EXTENSIONS.includes(getFileExtension(file.name));
  const typeAccepted = file.type === "" || ACCEPTED_MIME_TYPES.includes(file.type);
  return extensionAccepted && typeAccepted;
}

// Transforme une taille en octets en texte lisible (Ko, Mo).
function formatFileSize(bytes) {
  if (bytes < 1024) {
    return bytes + " o";
  }

  const units = ["Ko", "Mo", "Go"];
  let value = bytes;
  let unitIndex = -1;

  do {
    value /= 1024;
    unitIndex += 1;
  } while (value >= 1024 && unitIndex < units.length - 1);

  const rounded = value < 10 ? value.toFixed(1).replace(".", ",") : Math.round(value);
  return rounded + " " + units[unitIndex];
}

// Valide le fichier et renvoie un message d'erreur, ou une chaîne vide si tout va bien.
function validateFile(file) {
  if (!isAcceptedFile(file)) {
    return "Format non accepté. Choisis un fichier PDF, JPG, JPEG, PNG ou WEBP.";
  }

  if (file.size > MAX_FILE_SIZE) {
    return "Le fichier dépasse la limite de 10 Mo. Choisis un fichier plus léger.";
  }

  return "";
}

function showAttachmentError(message) {
  attachmentError.textContent = message;
  attachmentError.hidden = false;
}

function clearAttachmentError() {
  attachmentError.textContent = "";
  attachmentError.hidden = true;
}

function afficherErreurChat(message) {
  chatInputError.textContent = message;
  chatInputError.hidden = false;
  input.setAttribute("aria-invalid", "true");
}

function masquerErreurChat() {
  chatInputError.textContent = "";
  chatInputError.hidden = true;
  input.removeAttribute("aria-invalid");
}

// Libère l'URL temporaire utilisée par l'aperçu de l'image.
function releasePreviewUrl() {
  if (previewUrl) {
    URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }
}

// Vide complètement la sélection de fichier.
function clearAttachment() {
  releasePreviewUrl();
  selectedFile = null;
  fileInput.value = "";
  attachmentPreview.replaceChildren();
  attachmentName.textContent = "";
  attachmentMeta.textContent = "";
  attachment.hidden = true;
}

// Affiche le fichier retenu avec un aperçu pour les images.
function renderAttachment(file) {
  releasePreviewUrl();
  attachmentPreview.replaceChildren();

  const extension = getFileExtension(file.name);
  const isImage =
    file.type.startsWith("image/") || ["jpg", "jpeg", "png", "webp"].includes(extension);

  if (isImage) {
    previewUrl = URL.createObjectURL(file);

    const image = document.createElement("img");
    image.className = "attachment-thumbnail";
    image.src = previewUrl;
    image.alt = "Aperçu de " + file.name;
    attachmentPreview.appendChild(image);
  } else {
    const icon = document.createElement("span");
    icon.className = "attachment-file-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "📄";
    attachmentPreview.appendChild(icon);
  }

  attachmentName.textContent = file.name;
  attachmentMeta.textContent =
    formatFileSize(file.size) + " • " + (extension === "pdf" ? "PDF" : "Image");
  attachment.hidden = false;
}

function handleFileSelection() {
  const file = fileInput.files && fileInput.files[0];

  attachmentSelectionVersion += 1;
  clearAttachmentError();

  if (!file) {
    return;
  }

  const errorMessage = validateFile(file);

  if (errorMessage) {
    clearAttachment();
    showAttachmentError(errorMessage);
    return;
  }

  selectedFile = file;
  renderAttachment(file);
}

// Réinitialise la conversation sans recharger la page :
// on retire les bulles utilisateur et bot (et donc leurs boutons Copier),
// on conserve le message d'accueil et on remet la zone de saisie à zéro.
function startNewConversation() {
  if (activeRequest) {
    activeRequest.annuler(); // une réponse encore en cours ne doit pas réapparaître
  }

  messages.querySelectorAll(".user-message, .bot-message").forEach(function (message) {
    if (message !== welcomeMessage) {
      message.remove();
    }
  });

  clearAttachment();
  clearAttachmentError();
  masquerErreurChat();
  input.value = "";
  input.placeholder = defaultPlaceholder;
  input.focus();
}

// Garde la conversation lisible : on ne force le défilement que si
// l'utilisateur était déjà en bas, pour ne pas lui voler sa position.
function estProcheDuBas() {
  return messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80;
}

function faireDefilerMessages() {
  messages.scrollTop = messages.scrollHeight;
}

// Cette fonction est appelée quand on clique sur "Envoyer" ou qu'on appuie sur Entrée
async function sendMessage() {
  // Si le bouton est déjà désactivé, une requête est en cours :
  // on évite d'envoyer une deuxième question en même temps.
  if (button.disabled) {
    return;
  }

  // On mémorise le fichier choisi au moment de l'envoi.
  const fileToSend = selectedFile;
  const valeurEnvoyee = input.value;
  const pieceJointeVersion = attachmentSelectionVersion;
  const suivreConversation = estProcheDuBas();

  // Sans texte mais avec un fichier, on applique la consigne par défaut.
  const question =
    valeurEnvoyee.trim() || (fileToSend ? DEFAULT_FILE_QUESTION : "");

  // Si le champ et la pièce jointe sont vides, on signale l'erreur.
  if (question === "") {
    input.placeholder = "Écris une question !";
    afficherErreurChat("Écris une question ou joins un document avant d'envoyer.");
    input.focus();
    return;
  }

  masquerErreurChat();


  // Afficher le message de l'utilisateur
  // createElement("p") crée un nouveau paragraphe <p>
  const userMessage = document.createElement("p");
  userMessage.classList.add("user-message"); // classe CSS : bulle à droite
  userMessage.textContent = question; // textContent affiche du texte simple (sans HTML)
  messages.appendChild(userMessage); // on ajoute la bulle dans la conversation
  if (suivreConversation) {
    faireDefilerMessages();
  }

  // Créer et afficher immédiatement la bulle du bot avec l'indicateur de chargement
  const botMessage = document.createElement("p");
  botMessage.classList.add("bot-message"); // classe CSS : bulle à gauche
  botMessage.textContent = "LearnBot réfléchit…";
  messages.appendChild(botMessage);
  if (suivreConversation) {
    faireDefilerMessages();
  }

  // On désactive le bouton pendant l'envoi pour éviter les doubles clics
  const libelleBouton = button.innerHTML;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.textContent = "Envoi?";

  // Rend cette requête annulable si l'utilisateur démarre une nouvelle conversation
  const requete = creerRequeteAnnulable(REQUEST_TIMEOUT_MS);
  activeRequest = requete;

  try {
    const options = {
      method: "POST",
      signal: requete.signal,
    };

    if (fileToSend) {
      // FormData : ne jamais définir manuellement le Content-Type, car le
      // navigateur doit ajouter lui-même la frontière multipart.
      const formData = new FormData();
      formData.append("question", question);
      formData.append("file", fileToSend, fileToSend.name);
      options.body = formData;
    } else {
      options.headers = {
        "Content-Type": "application/json",
      };
      options.body = JSON.stringify({
        question: question,
      });
    }

    const response = await fetch("/api/v1/chat", options);

    // response.ok vaut true si le serveur répond avec un code 200 à 299
    // Sinon (400, 500...), on récupère le message d'erreur renvoyé en JSON.
    if (!response.ok) {
      let message = "Le serveur a renvoyé une erreur.";

      try {
        const errorData = await response.json();
        if (errorData && typeof errorData.error === "string" && errorData.error.trim() !== "") {
          message = errorData.error;
        }
      } catch (parseError) {
        // La réponse d'erreur n'est pas du JSON : on garde le message générique.
      }

      const serverError = creerErreurAfficheable(message);
      throw serverError;
    }

    // Récupérer la réponse du serveur
    const data = await response.json();
    botMessage.innerHTML = DOMPurify.sanitize(marked.parse(data.answer)); // on met la réponse dans la bulle
    addCopyButton(botMessage); // bouton « Copier » sous la réponse
    if (suivreConversation) {
      faireDefilerMessages();
    }

    const etatChamp = etatApresEnvoiReussi({
      valeurActuelle: input.value,
      valeurEnvoyee: valeurEnvoyee,
      placeholderActuel: input.placeholder,
      placeholderDefaut: defaultPlaceholder,
    });

    if (etatChamp.viderChamp) {
      input.value = "";
    }

    if (etatChamp.restaurerPlaceholder) {
      input.placeholder = defaultPlaceholder;
    }

    // Après un envoi réussi, retirer la pièce jointe et son aperçu.
    if (fileToSend && selectedFile === fileToSend && pieceJointeVersion === attachmentSelectionVersion) {
      clearAttachment();
      clearAttachmentError();
    } else if (pieceJointeVersion === attachmentSelectionVersion) {
      clearAttachmentError();
    }
  } catch (error) {
    // Requête annulée par « Nouvelle conversation » : rien à afficher
    if (requete.aEteAnnulee() || (estAnnulation(error) && !requete.aExpire())) {
      return;
    }

    if (requete.aExpire()) {
      botMessage.textContent = "LearnBot a mis trop de temps à répondre. Réessaie.";
      if (suivreConversation) {
        faireDefilerMessages();
      }
      return;
    }

    // Les messages d'erreur du serveur sont sûrs à afficher. Les erreurs
    // réseau ou techniques restent génériques.
    botMessage.textContent = estErreurReseau(error)
      ? "Impossible de contacter LearnBot. V?rifie ta connexion internet, puis r?essaie."
      : messageErreurAfficheable(
          error,
          "D?sol?, LearnBot n'a pas pu r?pondre. R?essaie dans quelques instants."
        );
    if (suivreConversation) {
      faireDefilerMessages();
    }
  } finally {
    // Le bloc finally s'exécute toujours, avec ou sans erreur
    if (activeRequest === requete) {
      activeRequest = null;
    }

    requete.detruire();
    button.disabled = false; // on réactive le bouton
    button.removeAttribute("aria-busy");
    if (typeof libelleBouton === "string") {
      button.innerHTML = libelleBouton;
    }
  }

}

// Envoyer avec le bouton
button.addEventListener("click", sendMessage);

// Repartir sur une conversation vierge
newChatButton.addEventListener("click", startNewConversation);

// Ouvrir le sélecteur de fichiers depuis le bouton d'attachement
attachButton.addEventListener("click", function () {
  clearAttachmentError();
  fileInput.click();
});

// Valider le fichier dès qu'il est choisi
fileInput.addEventListener("change", handleFileSelection);

// Retirer le fichier avant l'envoi
removeAttachmentButton.addEventListener("click", function () {
  attachmentSelectionVersion += 1;
  clearAttachment();
  clearAttachmentError();
  attachButton.focus();
});

input.addEventListener("input", function () {
  masquerErreurChat();
  if (input.value.trim() !== "" && input.placeholder !== defaultPlaceholder) {
    input.placeholder = defaultPlaceholder;
  }
});

// Envoyer avec la touche Entrée
input.addEventListener("keypress", function (event) {
  if (event.key === "Enter") {
    sendMessage();
  }
});

// ============================================================
// QUIZ : génération, lecture question par question et résultat.
// Le navigateur ne reçoit jamais la bonne réponse avant d'avoir
// envoyé toutes ses réponses au serveur pour correction.
// ============================================================

const quizButton = document.getElementById("quizButton");
const quizOverlay = document.getElementById("quizOverlay");
const quizCloseButton = document.getElementById("quizCloseButton");
const quizSetup = document.getElementById("quizSetup");
const quizPlayer = document.getElementById("quizPlayer");
const quizResults = document.getElementById("quizResults");
const quizSubject = document.getElementById("quizSubject");
const quizLevel = document.getElementById("quizLevel");
const quizCount = document.getElementById("quizCount");
const quizDocument = document.getElementById("quizDocument");
const quizAttachButton = document.getElementById("quizAttachButton");
const quizFileInput = document.getElementById("quizFileInput");
const quizAttachmentName = document.getElementById("quizAttachmentName");
const quizRemoveFileButton = document.getElementById("quizRemoveFileButton");
const quizError = document.getElementById("quizError");
const quizStartButton = document.getElementById("quizStartButton");
const quizProgressText = document.getElementById("quizProgressText");
const quizProgressTrack = document.getElementById("quizProgressTrack");
const quizProgressBar = document.getElementById("quizProgressBar");
const quizQuestion = document.getElementById("quizQuestion");
const quizOptions = document.getElementById("quizOptions");
const quizHint = document.getElementById("quizHint");
const quizPlayerError = document.getElementById("quizPlayerError");
const quizNextButton = document.getElementById("quizNextButton");
const quizScore = document.getElementById("quizScore");
const quizScoreMessage = document.getElementById("quizScoreMessage");
const quizReview = document.getElementById("quizReview");
const quizRestartButton = document.getElementById("quizRestartButton");
const quizStatus = document.getElementById("quizStatus");

const QUIZ_MIN = 5;
const QUIZ_MAX = 20;

// État local : les réponses choisies restent ici jusqu'à l'envoi final.
// La correction et les bonnes réponses ne viennent que du serveur.
let quizState = null;
let quizSelectedFile = null;
let quizGenerationRequest = null;
let quizSubmissionRequest = null;

function afficherVueQuiz(vue) {
  quizSetup.hidden = vue !== "setup";
  quizPlayer.hidden = vue !== "player";
  quizResults.hidden = vue !== "results";
}

function mettreAJourVerrouillageDefilement() {
  const modalOuverte = !quizOverlay.hidden || !revisionOverlay.hidden;
  document.body.style.overflow = modalOuverte ? "hidden" : "";
  if (appShell) {
    if (modalOuverte) {
      appShell.setAttribute("aria-hidden", "true");
      appShell.setAttribute("inert", "");
    } else {
      appShell.removeAttribute("aria-hidden");
      appShell.removeAttribute("inert");
    }
  }
}

function overlayActif() {
  if (!revisionOverlay.hidden) {
    return revisionOverlay;
  }

  if (!quizOverlay.hidden) {
    return quizOverlay;
  }

  return null;
}

function appliquerPiegeFocus(event) {
  if (event.key !== "Tab") {
    return;
  }

  const overlay = overlayActif();

  if (!overlay) {
    return;
  }

  const focusables = Array.from(
    overlay.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, details > summary, audio[controls], video[controls], [contenteditable="true"], [tabindex]:not([tabindex="-1"])'
    )
  ).filter(function (element) {
    return element.offsetParent !== null && !element.closest("[hidden]");
  });

  if (focusables.length === 0) {
    event.preventDefault();
    return;
  }

  const premier = focusables[0];
  const dernier = focusables[focusables.length - 1];
  const focusDansOverlay = overlay.contains(document.activeElement);

  if (event.shiftKey && (!focusDansOverlay || document.activeElement === premier)) {
    event.preventDefault();
    dernier.focus();
    return;
  }

  if (!event.shiftKey && (!focusDansOverlay || document.activeElement === dernier)) {
    event.preventDefault();
    premier.focus();
  }
}

function afficherErreurQuiz(element, message) {
  element.textContent = message;
  element.hidden = false;
}

function masquerErreurQuiz(element) {
  element.textContent = "";
  element.hidden = true;
}

function ouvrirQuiz() {
  quizOverlay.hidden = false;
  mettreAJourVerrouillageDefilement();

  if (!quizSetup.hidden) {
    quizSubject.focus();
  }
}

function annulerRequetesQuiz() {
  if (quizGenerationRequest) {
    const requete = quizGenerationRequest;
    quizGenerationRequest = null;
    requete.annuler();
    requete.detruire();
    quizStartButton.disabled = false;
    quizStartButton.textContent = "Générer le quiz";
    quizStartButton.removeAttribute("aria-busy");
    if (quizStatus) quizStatus.textContent = "";
  }

  if (quizSubmissionRequest) {
    const requete = quizSubmissionRequest;
    quizSubmissionRequest = null;
    requete.annuler();
    requete.detruire();

    if (quizState) {
      quizState.submitting = false;
      afficherQuestionQuiz();
    }
  }
}

function fermerQuiz() {
  annulerRequetesQuiz();
  quizOverlay.hidden = true;
  mettreAJourVerrouillageDefilement();
  quizButton.focus();
}

// Lit le message d'erreur JSON du serveur, avec un repli générique.
async function lireMessageErreur(response) {
  try {
    const donnees = await response.json();

    if (donnees && typeof donnees.error === "string" && donnees.error.trim() !== "") {
      return donnees.error;
    }
  } catch (_error) {
    // Réponse non JSON : on garde le message générique.
  }

  return "Le serveur a renvoyé une erreur.";
}

// Marque un message venu du serveur comme sûr à afficher. Les erreurs
// techniques (JSON invalide, TypeError…) ne portent pas cette marque.
function creerErreurAfficheable(message) {
  const erreur = new Error(message);
  erreur.displayToUser = true;
  return erreur;
}

function reinitialiserFichierQuiz() {
  quizSelectedFile = null;
  quizFileInput.value = "";
  quizAttachmentName.textContent = "";
  quizRemoveFileButton.hidden = true;
}

function selectionnerFichierQuiz() {
  const fichier = quizFileInput.files && quizFileInput.files[0];

  masquerErreurQuiz(quizError);

  if (!fichier) {
    return;
  }

  const messageErreur = validateFile(fichier);

  if (messageErreur) {
    reinitialiserFichierQuiz();
    afficherErreurQuiz(quizError, messageErreur);
    return;
  }

  quizSelectedFile = fichier;
  quizAttachmentName.textContent = fichier.name;
  quizRemoveFileButton.hidden = false;
}

async function demarrerQuiz() {
  masquerErreurQuiz(quizError);

  const subject = quizSubject.value.trim();
  const document = quizDocument.value.trim();
  const level = quizLevel.value;
  const count = Number(quizCount.value);

  if (!Number.isInteger(count) || count < QUIZ_MIN || count > QUIZ_MAX) {
    afficherErreurQuiz(
      quizError,
      "Choisis un nombre entier de questions entre " + QUIZ_MIN + " et " + QUIZ_MAX + "."
    );
    quizCount.focus();
    return;
  }

  if (!subject && !document && !quizSelectedFile) {
    afficherErreurQuiz(
      quizError,
      "Indique une matière, colle un cours ou joins un document pour générer le quiz."
    );
    quizSubject.focus();
    return;
  }

  const libelleInitial = quizStartButton.textContent;
  const requete = creerRequeteAnnulable(REQUEST_TIMEOUT_MS);
  quizGenerationRequest = requete;
  quizStartButton.disabled = true;
  quizStartButton.textContent = "Génération du quiz…";
  quizStartButton.setAttribute("aria-busy", "true");
  if (quizStatus) quizStatus.textContent = "Génération du quiz en cours.";

  try {
    const formData = new FormData();
    formData.append("subject", subject);
    formData.append("document", document);
    formData.append("level", level);
    formData.append("count", String(count));

    if (quizSelectedFile) {
      formData.append("file", quizSelectedFile, quizSelectedFile.name);
    }

    const response = await fetch("/api/v1/quiz/generate", {
      method: "POST",
      signal: requete.signal,
      body: formData,
    });

    if (!response.ok) {
      throw creerErreurAfficheable(await lireMessageErreur(response));
    }

    const donnees = await response.json();

    if (quizGenerationRequest !== requete || requete.aEteAnnulee()) {
      return;
    }

    if (!donnees ||
        typeof donnees.quizId !== "string" ||
        !Array.isArray(donnees.questions) ||
        donnees.questions.length === 0) {
      throw new Error("La réponse du serveur est invalide.");
    }

    quizState = {
      id: donnees.quizId,
      questions: donnees.questions,
      answers: donnees.questions.map(function () { return null; }),
      current: 0,
      submitting: false,
    };

    afficherVueQuiz("player");
    afficherQuestionQuiz();
  } catch (error) {
    if (quizGenerationRequest !== requete || requete.aEteAnnulee()) {
      return;
    }

    afficherErreurQuiz(
      quizError,
      requete.aExpire()
        ? "Le quiz a mis trop de temps ? ?tre g?n?r?. R?essaie."
        : estErreurReseau(error)
          ? "Impossible de contacter le serveur. V?rifie ta connexion internet, puis r?essaie."
          : messageErreurAfficheable(
              error,
              "Le quiz n'a pas pu ?tre g?n?r?. R?essaie."
            )
    );
  } finally {
    requete.detruire();

    if (quizGenerationRequest === requete) {
      quizGenerationRequest = null;
      quizStartButton.disabled = false;
      quizStartButton.textContent = libelleInitial;
      quizStartButton.removeAttribute("aria-busy");
      if (quizStatus) quizStatus.textContent = "";
    }
  }
}

function mettreAJourBoutonQuiz() {
  if (!quizState) {
    quizNextButton.disabled = true;
    return;
  }

  const dejaRepondu = quizState.answers[quizState.current] !== null;
  quizNextButton.disabled = quizState.submitting || !dejaRepondu;
}

function afficherQuestionQuiz() {
  const question = quizState.questions[quizState.current];
  const total = quizState.questions.length;

  quizProgressText.textContent = "Question " + (quizState.current + 1) + " / " + total;
  const progression = calculerProgressionQuiz(quizState.current, total);
  quizProgressBar.style.width = progression + "%";
  quizProgressTrack.setAttribute("aria-valuenow", String(progression));
  quizProgressTrack.setAttribute("aria-valuetext", "Question " + (quizState.current + 1) + " sur " + total);
  quizQuestion.textContent = question.question;
  quizOptions.replaceChildren();
  masquerErreurQuiz(quizPlayerError);

  question.options.forEach(function (option, index) {
    const bouton = document.createElement("button");
    bouton.type = "button";
    bouton.className = "quiz-option";
    bouton.setAttribute("role", "radio");

    const selectionne = quizState.answers[quizState.current] === index;
    bouton.setAttribute("aria-checked", String(selectionne));
    bouton.tabIndex = selectionne || (quizState.answers[quizState.current] === null && index === 0) ? 0 : -1;

    if (selectionne) {
      bouton.classList.add("quiz-option--selected");
    }

    const lettre = document.createElement("span");
    lettre.className = "quiz-option-letter";
    lettre.setAttribute("aria-hidden", "true");
    lettre.textContent = String.fromCharCode(65 + index);

    const texte = document.createElement("span");
    texte.className = "quiz-option-text";
    texte.textContent = option;

    bouton.append(lettre, texte);
    bouton.addEventListener("click", function () {
      selectionnerReponseQuiz(index);
    });
    bouton.addEventListener("keydown", function (event) {
      gererClavierOptionsQuiz(event, index);
    });

    quizOptions.appendChild(bouton);
  });

  const derniereQuestion = quizState.current === total - 1;
  quizNextButton.textContent = derniereQuestion ? "Voir mon résultat" : "Question suivante";
  quizHint.textContent = "Sélectionne une réponse pour continuer.";
  mettreAJourBoutonQuiz();
  requestAnimationFrame(function () {
    quizQuestion.focus();
  });
}

function mettreAJourEtatOptionsQuiz(indexActif, optionsFocalisables) {
  optionsFocalisables.forEach(function (bouton, position) {
    const actif = position === indexActif;
    bouton.classList.toggle("quiz-option--selected", actif);
    bouton.setAttribute("aria-checked", String(actif));
    bouton.tabIndex = actif ? 0 : -1;
  });
}

function gererClavierOptionsQuiz(event, index) {
  if (!quizState || quizState.submitting) {
    return;
  }

  const boutons = Array.from(quizOptions.querySelectorAll(".quiz-option"));
  const nouvelIndex = indexOptionQuizSelonTouche(index, event.key, boutons.length);

  if (nouvelIndex === null) {
    return;
  }

  event.preventDefault();
  quizState.answers[quizState.current] = nouvelIndex;
  mettreAJourEtatOptionsQuiz(nouvelIndex, boutons);
  masquerErreurQuiz(quizPlayerError);
  mettreAJourBoutonQuiz();
  boutons[nouvelIndex].focus();
}

function selectionnerReponseQuiz(index) {
  if (!quizState || quizState.submitting) {
    return;
  }

  quizState.answers[quizState.current] = index;
  mettreAJourEtatOptionsQuiz(index, Array.from(quizOptions.querySelectorAll(".quiz-option")));

  masquerErreurQuiz(quizPlayerError);
  mettreAJourBoutonQuiz();
}

async function questionSuivanteQuiz() {
  if (!quizState || quizState.submitting) {
    return;
  }

  if (quizState.answers[quizState.current] === null) {
    afficherErreurQuiz(quizPlayerError, "Sélectionne une réponse avant de continuer.");
    return;
  }

  if (quizState.current < quizState.questions.length - 1) {
    quizState.current += 1;
    afficherQuestionQuiz();
    return;
  }

  await soumettreQuiz();
}

async function soumettreQuiz() {
  if (!quizState) {
    return;
  }

  if (quizState.answers.some(function (reponse) { return reponse === null; })) {
    afficherErreurQuiz(quizPlayerError, "Réponds à toutes les questions avant la correction.");
    return;
  }

  quizState.submitting = true;
  mettreAJourBoutonQuiz();
  const libelleInitial = quizNextButton.textContent;
  const requete = creerRequeteAnnulable(REQUEST_TIMEOUT_MS);
  quizSubmissionRequest = requete;
  quizNextButton.textContent = "Correction…";
  quizNextButton.setAttribute("aria-busy", "true");
  masquerErreurQuiz(quizPlayerError);

  try {
    const reponses = quizState.questions.map(function (question, index) {
      return {
        questionId: question.id,
        selectedIndex: quizState.answers[index],
      };
    });

    const response = await fetch(
      "/api/v1/quiz/" + encodeURIComponent(quizState.id) + "/submit",
      {
        method: "POST",
        signal: requete.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: reponses }),
      }
    );

    if (!response.ok) {
      throw creerErreurAfficheable(await lireMessageErreur(response));
    }

    const resultat = await response.json();

    if (quizSubmissionRequest !== requete || requete.aEteAnnulee()) {
      return;
    }

    afficherResultatsQuiz(resultat);
  } catch (error) {
    if (quizSubmissionRequest !== requete || requete.aEteAnnulee()) {
      return;
    }

    quizState.submitting = false;
    quizNextButton.textContent = libelleInitial;
    mettreAJourBoutonQuiz();
    afficherErreurQuiz(
      quizPlayerError,
      requete.aExpire()
        ? "La correction du quiz a mis trop de temps. R?essaie."
        : estErreurReseau(error)
          ? "Impossible de contacter le serveur. V?rifie ta connexion, puis r?essaie."
          : messageErreurAfficheable(
              error,
              "La correction du quiz a ?chou?. R?essaie."
            )
    );
  } finally {
    requete.detruire();
    quizNextButton.removeAttribute("aria-busy");

    if (quizSubmissionRequest === requete) {
      quizSubmissionRequest = null;
    }
  }
}

function texteOptionQuiz(resultat, index) {
  if (Array.isArray(resultat.options) &&
      Number.isInteger(index) &&
      typeof resultat.options[index] === "string") {
    return resultat.options[index];
  }

  return "—";
}

function afficherResultatsQuiz(donnees) {
  const resultats = Array.isArray(donnees.results) ? donnees.results : [];
  const total = Number.isFinite(donnees.total) ? donnees.total : resultats.length;
  const score = Number.isFinite(donnees.score) ? donnees.score : 0;
  const pourcentage = total > 0 ? Math.round((score / total) * 100) : 0;

  quizScore.textContent = score + " / " + total;

  if (pourcentage === 100) {
    quizScoreMessage.textContent = "Parfait ! Toutes les réponses sont justes. 🎉";
  } else if (pourcentage >= 80) {
    quizScoreMessage.textContent = "Très bien ! Tu maîtrises presque tout.";
  } else if (pourcentage >= 50) {
    quizScoreMessage.textContent = "Pas mal ! Relis les explications des erreurs pour progresser.";
  } else {
    quizScoreMessage.textContent = "Continue à t'entraîner : les explications t'aident à comprendre.";
  }

  quizReview.replaceChildren();

  resultats.forEach(function (resultat, index) {
    const carte = document.createElement("article");
    carte.className = "quiz-review-item " +
      (resultat.correct ? "quiz-review-item--correct" : "quiz-review-item--wrong");

    const entete = document.createElement("div");
    entete.className = "quiz-review-header";

    const numero = document.createElement("span");
    numero.className = "quiz-review-number";
    numero.textContent = "Question " + (index + 1);

    const badge = document.createElement("span");
    badge.className = "quiz-review-badge";
    badge.textContent = resultat.correct ? "Bonne réponse" : "Erreur";

    entete.append(numero, badge);

    const enonce = document.createElement("p");
    enonce.className = "quiz-review-question";
    enonce.textContent = resultat.question;

    const maReponse = document.createElement("p");
    maReponse.className = "quiz-review-line";
    const maReponseLabel = document.createElement("strong");
    maReponseLabel.textContent = "Ta réponse : ";
    maReponse.append(maReponseLabel);
    maReponse.append(document.createTextNode(texteOptionQuiz(resultat, resultat.selectedIndex)));

    carte.append(entete, enonce, maReponse);

    if (!resultat.correct) {
      const bonneReponse = document.createElement("p");
      bonneReponse.className = "quiz-review-line quiz-review-correct";
      const bonneReponseLabel = document.createElement("strong");
      bonneReponseLabel.textContent = "Bonne réponse : ";
      bonneReponse.append(bonneReponseLabel);
      bonneReponse.append(
        document.createTextNode(texteOptionQuiz(resultat, resultat.correctIndex))
      );
      carte.append(bonneReponse);
    }

    const explication = document.createElement("p");
    explication.className = "quiz-review-explanation";
    const explicationLabel = document.createElement("strong");
    explicationLabel.textContent = "Explication : ";
    explication.append(explicationLabel);
    explication.append(
      document.createTextNode(
        typeof resultat.explanation === "string" ? resultat.explanation : ""
      )
    );

    carte.append(explication);
    quizReview.appendChild(carte);
  });

  afficherVueQuiz("results");
  requestAnimationFrame(function () {
    const titre = document.getElementById("quizResultsTitle");
    if (titre) {
      titre.focus();
    }
  });
}

function reinitialiserQuiz() {
  quizState = null;
  quizSubject.value = "";
  quizDocument.value = "";
  quizLevel.value = "intermédiaire";
  quizCount.value = "10";
  reinitialiserFichierQuiz();
  masquerErreurQuiz(quizError);
  masquerErreurQuiz(quizPlayerError);
  quizOptions.replaceChildren();
  quizReview.replaceChildren();
  quizScore.textContent = "0 / 0";
  quizScoreMessage.textContent = "";
  quizProgressText.textContent = "Question 1 / 10";
  quizProgressBar.style.width = "0%";
  if (quizProgressTrack) {
    quizProgressTrack.setAttribute("aria-valuenow", "0");
    quizProgressTrack.setAttribute("aria-valuetext", "Question 1 sur 10");
  }
  afficherVueQuiz("setup");
  quizSubject.focus();
}

quizButton.addEventListener("click", ouvrirQuiz);
quizCloseButton.addEventListener("click", fermerQuiz);
quizStartButton.addEventListener("click", demarrerQuiz);
quizAttachButton.addEventListener("click", function () {
  masquerErreurQuiz(quizError);
  quizFileInput.click();
});
quizFileInput.addEventListener("change", selectionnerFichierQuiz);
quizRemoveFileButton.addEventListener("click", function () {
  reinitialiserFichierQuiz();
  quizAttachButton.focus();
});
quizNextButton.addEventListener("click", questionSuivanteQuiz);
quizRestartButton.addEventListener("click", reinitialiserQuiz);

// Fermer en cliquant sur le fond sombre, sans fermer en cliquant dans le panneau.
quizOverlay.addEventListener("click", function (event) {
  if (event.target === quizOverlay) {
    fermerQuiz();
  }
});

document.addEventListener("keydown", function (event) {
  if (event.key === "Escape" && !quizOverlay.hidden) {
    fermerQuiz();
  }
});

// ============================================================
// FICHES DE RÉVISION : configuration et affichage du Markdown.
// La fiche est rendue avec marked puis assainie par DOMPurify,
// comme les réponses du chat.
// ============================================================

const revisionButton = document.getElementById("revisionButton");
const revisionOverlay = document.getElementById("revisionOverlay");
const revisionCloseButton = document.getElementById("revisionCloseButton");
const revisionSetup = document.getElementById("revisionSetup");
const revisionResult = document.getElementById("revisionResult");
const revisionSubject = document.getElementById("revisionSubject");
const revisionLevel = document.getElementById("revisionLevel");
const revisionDocument = document.getElementById("revisionDocument");
const revisionAttachButton = document.getElementById("revisionAttachButton");
const revisionFileInput = document.getElementById("revisionFileInput");
const revisionAttachmentName = document.getElementById("revisionAttachmentName");
const revisionRemoveFileButton = document.getElementById("revisionRemoveFileButton");
const revisionError = document.getElementById("revisionError");
const revisionLoading = document.getElementById("revisionLoading");
const revisionGenerateButton = document.getElementById("revisionGenerateButton");
const revisionCopyButton = document.getElementById("revisionCopyButton");
const revisionNewButton = document.getElementById("revisionNewButton");
const revisionContent = document.getElementById("revisionContent");

// Fichier retenu pour la prochaine génération de fiche.
let revisionSelectedFile = null;
let revisionRequest = null;

// Affiche soit la configuration, soit la fiche générée.
function afficherVueRevision(vue) {
  revisionSetup.hidden = vue !== "setup";
  revisionResult.hidden = vue !== "result";
}

function ouvrirRevision() {
  revisionOverlay.hidden = false;
  mettreAJourVerrouillageDefilement();

  if (!revisionSetup.hidden) {
    revisionSubject.focus();
  }
}

function annulerRequeteRevision() {
  if (!revisionRequest) {
    return;
  }

  const requete = revisionRequest;
  revisionRequest = null;
  requete.annuler();
  requete.detruire();
  revisionGenerateButton.disabled = false;
  revisionGenerateButton.textContent = "Générer la fiche";
  revisionGenerateButton.removeAttribute("aria-busy");
  revisionLoading.hidden = true;
}

function fermerRevision() {
  annulerRequeteRevision();
  revisionOverlay.hidden = true;
  mettreAJourVerrouillageDefilement();
  revisionButton.focus();
}

function reinitialiserFichierRevision() {
  revisionSelectedFile = null;
  revisionFileInput.value = "";
  revisionAttachmentName.textContent = "";
  revisionRemoveFileButton.hidden = true;
}

function selectionnerFichierRevision() {
  const fichier = revisionFileInput.files && revisionFileInput.files[0];

  masquerErreurQuiz(revisionError);

  if (!fichier) {
    return;
  }

  const messageErreur = validateFile(fichier);

  if (messageErreur) {
    reinitialiserFichierRevision();
    afficherErreurQuiz(revisionError, messageErreur);
    return;
  }

  revisionSelectedFile = fichier;
  revisionAttachmentName.textContent = fichier.name;
  revisionRemoveFileButton.hidden = false;
}

// Prépare le HTML de la fiche : Markdown -> assainissement DOMPurify, puis
// petites améliorations de présentation propres aux fiches. Le chat continue
// d'utiliser son propre rendu et n'est pas modifié.
function rendreFicheRevision(markdown) {
  const html = DOMPurify.sanitize(marked.parse(markdown));
  const modele = document.createElement("template");
  modele.innerHTML = html;

  // Les tableaux larges défilent dans leur propre conteneur au lieu de faire
  // déborder le panneau, surtout sur mobile.
  modele.content.querySelectorAll("table").forEach(function (table) {
    const conteneur = document.createElement("div");
    conteneur.className = "revision-table-scroll";
    table.parentNode.replaceChild(conteneur, table);
    conteneur.appendChild(table);
  });

  // Les encadrés sont classés selon leur intention pédagogique.
  modele.content.querySelectorAll("blockquote").forEach(function (bloc) {
    const classe = classerCallout(bloc.textContent);
    bloc.classList.add("revision-callout");

    if (classe) {
      bloc.classList.add(classe);
    }
  });

  modele.content.querySelectorAll("p").forEach(function (paragraphe) {
    if (paragraphe.closest("blockquote")) {
      return;
    }

    const classe = classerCallout(paragraphe.textContent);

    if (classe) {
      paragraphe.classList.add("revision-callout", classe);
    }
  });

  // Les corrections d'auto-évaluation restent masquées jusqu'au clic, pour
  // laisser l'apprenant chercher avant de vérifier sa réponse.
  modele.content.querySelectorAll("blockquote, p").forEach(function (element) {
    if (
      (element.tagName === "P" && element.closest("blockquote")) ||
      element.closest("details") ||
      !estReponseAutoEvaluation(element.textContent)
    ) {
      return;
    }

    const details = document.createElement("details");
    details.className = "revision-answer";

    const resume = document.createElement("summary");
    resume.textContent = "Voir la correction";

    const contenu = document.createElement("div");
    contenu.className = "revision-answer-content";

    element.parentNode.replaceChild(details, element);
    contenu.appendChild(element);
    details.append(resume, contenu);
  });

  // Un lien ouvert depuis la fiche ne doit pas accéder à window.opener.
  modele.content.querySelectorAll("a").forEach(function (lien) {
    lien.setAttribute("rel", "noopener noreferrer");
  });

  return modele.content;
}

async function genererFicheRevision() {
  masquerErreurQuiz(revisionError);

  const subject = revisionSubject.value.trim();
  const document = revisionDocument.value.trim();
  const level = revisionLevel.value;

  if (!subject && !document && !revisionSelectedFile) {
    afficherErreurQuiz(
      revisionError,
      "Indique un thème, colle un cours ou joins un document pour générer la fiche."
    );
    revisionSubject.focus();
    return;
  }

  const libelleInitial = revisionGenerateButton.textContent;
  const requete = creerRequeteAnnulable(REQUEST_TIMEOUT_MS);
  revisionRequest = requete;
  revisionGenerateButton.disabled = true;
  revisionGenerateButton.textContent = "Génération de la fiche…";
  revisionGenerateButton.setAttribute("aria-busy", "true");
  revisionLoading.hidden = false;

  try {
    // FormData gère à la fois les champs texte et le fichier éventuel.
    // Ne jamais définir manuellement le Content-Type multipart.
    const formData = new FormData();
    formData.append("subject", subject);
    formData.append("document", document);
    formData.append("level", level);

    if (revisionSelectedFile) {
      formData.append("file", revisionSelectedFile, revisionSelectedFile.name);
    }

    const response = await fetch("/api/v1/revision/generate", {
      method: "POST",
      signal: requete.signal,
      body: formData,
    });

    if (!response.ok) {
      throw creerErreurAfficheable(await lireMessageErreur(response));
    }

    const donnees = await response.json();

    if (revisionRequest !== requete || requete.aEteAnnulee()) {
      return;
    }

    if (!donnees || typeof donnees.fiche !== "string" || donnees.fiche.trim() === "") {
      throw new Error("La fiche renvoyée par le serveur est invalide.");
    }

    // Même chaîne de rendu sécurisé que le chat : Markdown puis DOMPurify.
    revisionContent.replaceChildren(rendreFicheRevision(donnees.fiche));
    afficherVueRevision("result");
    requestAnimationFrame(function () {
      revisionContent.focus();
    });
  } catch (error) {
    if (revisionRequest !== requete || requete.aEteAnnulee()) {
      return;
    }

    afficherErreurQuiz(
      revisionError,
      requete.aExpire()
        ? "La fiche a mis trop de temps ? ?tre g?n?r?e. R?essaie."
        : estErreurReseau(error)
          ? "Impossible de contacter le serveur. V?rifie ta connexion internet, puis r?essaie."
          : messageErreurAfficheable(
              error,
              "La fiche n'a pas pu ?tre g?n?r?e. R?essaie."
            )
    );
  } finally {
    requete.detruire();

    if (revisionRequest === requete) {
      revisionRequest = null;
      revisionGenerateButton.disabled = false;
      revisionGenerateButton.textContent = libelleInitial;
      revisionGenerateButton.removeAttribute("aria-busy");
      revisionLoading.hidden = true;
    }
  }
}

async function copierFicheRevision() {
  const texte = revisionContent.innerText.trim();

  if (!texte) {
    return;
  }

  const libelleInitial = revisionCopyButton.textContent;

  try {
    await copyToClipboard(texte);
    revisionCopyButton.textContent = "Copié !";
    revisionCopyButton.classList.add("copy-button--success");
  } catch (error) {
    console.error("Impossible de copier la fiche :", error);
    revisionCopyButton.textContent = "Impossible";
  }

  setTimeout(function () {
    revisionCopyButton.textContent = libelleInitial;
    revisionCopyButton.classList.remove("copy-button--success");
  }, 2000);
}

function reinitialiserRevision() {
  revisionSubject.value = "";
  revisionDocument.value = "";
  revisionLevel.value = "intermédiaire";
  reinitialiserFichierRevision();
  masquerErreurQuiz(revisionError);
  revisionContent.replaceChildren();
  revisionLoading.hidden = true;
  afficherVueRevision("setup");
  revisionSubject.focus();
}

revisionButton.addEventListener("click", ouvrirRevision);
revisionCloseButton.addEventListener("click", fermerRevision);
revisionGenerateButton.addEventListener("click", genererFicheRevision);
revisionAttachButton.addEventListener("click", function () {
  masquerErreurQuiz(revisionError);
  revisionFileInput.click();
});
revisionFileInput.addEventListener("change", selectionnerFichierRevision);
revisionRemoveFileButton.addEventListener("click", function () {
  reinitialiserFichierRevision();
  revisionAttachButton.focus();
});
revisionCopyButton.addEventListener("click", copierFicheRevision);
revisionNewButton.addEventListener("click", reinitialiserRevision);

// Fermer en cliquant sur le fond sombre, sans fermer dans le panneau.
revisionOverlay.addEventListener("click", function (event) {
  if (event.target === revisionOverlay) {
    fermerRevision();
  }
});

document.addEventListener("keydown", function (event) {
  if (event.key === "Escape" && !revisionOverlay.hidden) {
    fermerRevision();
  }
});

document.addEventListener("keydown", appliquerPiegeFocus);


