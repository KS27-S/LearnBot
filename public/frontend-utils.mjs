// Petites fonctions pures utilisées par script.js.
// Elles sont isolées ici pour pouvoir être testées sans navigateur.

export function doitViderChamp(valeurActuelle, valeurEnvoyee) {
  return valeurActuelle === valeurEnvoyee;
}

export function calculerProgressionQuiz(indexQuestion, total) {
  if (!Number.isInteger(total) || total <= 0) {
    return 0;
  }

  const index = Number.isInteger(indexQuestion) ? indexQuestion : 0;
  const progression = Math.round(((index + 1) / total) * 100);

  return Math.min(100, Math.max(0, progression));
}

export function etatApresEnvoiReussi({
  valeurActuelle,
  valeurEnvoyee,
  placeholderActuel,
  placeholderDefaut,
}) {
  const champInchange = doitViderChamp(valeurActuelle, valeurEnvoyee);

  return {
    viderChamp: champInchange,
    effacerErreurPieceJointe: true,
    restaurerPlaceholder:
      (champInchange || valeurActuelle.trim() === "") &&
      placeholderActuel !== placeholderDefaut,
  };
}

// Crée une requête annulable qui distingue une annulation utilisateur d'un
// dépassement de délai. Le minuteur est supprimé par detruire() dans tous les
// cas, y compris après une réponse rapide.
export function creerRequeteAnnulable(delaiMs) {
  const controleur = new AbortController();
  let raison = null;
  let minuteur = null;

  function arreter(nouvelleRaison) {
    if (raison !== null) {
      return;
    }

    raison = nouvelleRaison;
    controleur.abort();
  }

  if (Number.isFinite(delaiMs) && delaiMs > 0) {
    minuteur = setTimeout(function () {
      arreter("timeout");
    }, delaiMs);

    if (typeof minuteur.unref === "function") {
      minuteur.unref();
    }
  }

  return {
    signal: controleur.signal,
    annuler: function () {
      arreter("utilisateur");
    },
    detruire: function () {
      if (minuteur !== null) {
        clearTimeout(minuteur);
        minuteur = null;
      }
    },
    get raison() {
      return raison;
    },
    aExpire: function () {
      return raison === "timeout";
    },
    aEteAnnulee: function () {
      return raison === "utilisateur";
    },
  };
}

export function estAnnulation(error) {
  return Boolean(
    error &&
      (error.name === "AbortError" ||
        error.name === "APIUserAbortError" ||
        error.name === "CanceledError")
  );
}

// Choisit le message à montrer à l'utilisateur. Seules les erreurs marquées
// explicitement comme sûres (messages venus du serveur) sont affichées :
// une erreur technique imprévue garde toujours le message générique.
export function messageErreurAfficheable(error, messageGenerique) {
  if (
    error &&
    error.displayToUser === true &&
    typeof error.message === "string" &&
    error.message.trim() !== ""
  ) {
    return error.message;
  }

  return messageGenerique;
}

// Reconnaît le type d'un encadré de fiche à partir de son texte d'introduction.
// Les fiches générées utilisent des libellés stables (« Source »,
// « Enrichissement », « Définition », « Exemple », « À retenir ») que l'on
// transforme en classes CSS pour distinguer visuellement leur rôle.
export function classerCallout(texte) {
  const valeur = String(texte || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  if (valeur === "") {
    return null;
  }

  if (
    /^(?:📖\s*)?source\b/.test(valeur) ||
    /^d['’]apr[eè]s le support\b/.test(valeur)
  ) {
    return "revision-callout--source";
  }

  if (
    /^(?:💡\s*)?(?:enrichissement|compl[eé]ment|pour aller plus loin|explication compl[eé]mentaire)\b/.test(
      valeur
    )
  ) {
    return "revision-callout--complement";
  }

  if (
    /^(?:📌\s*)?(?:[aà]\s+retenir|points?\s+cl[eé]s?|important)\b/.test(
      valeur
    )
  ) {
    return "revision-callout--key";
  }

  if (/^(?:📝\s*)?d[eé]finition\b/.test(valeur)) {
    return "revision-callout--definition";
  }

  if (/^(?:🧪\s*)?exemple\b/.test(valeur)) {
    return "revision-callout--example";
  }

  return null;
}

// Reconnaît une correction d'auto-évaluation pour la rendre repliable.
// Les fiches utilisent le libellé stable « Réponse : » (ou « Correction : »),
// placé juste après la question.
export function estReponseAutoEvaluation(texte) {
  const valeur = String(texte || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  return /^(?:✅\s*)?(?:r[eé]ponse|correction)\b/.test(valeur);
}

// Calcule la nouvelle option d'un quiz lors d'une navigation au clavier.
// Renvoie null si la touche n'est pas gérée ou si le total est invalide.
export function indexOptionQuizSelonTouche(indexActuel, touche, total) {
  if (!Number.isInteger(total) || total <= 0) {
    return null;
  }

  const index = Number.isInteger(indexActuel) && indexActuel >= 0
    ? Math.min(indexActuel, total - 1)
    : 0;

  if (touche === "ArrowRight" || touche === "ArrowDown") {
    return (index + 1) % total;
  }

  if (touche === "ArrowLeft" || touche === "ArrowUp") {
    return (index - 1 + total) % total;
  }

  if (touche === "Home") {
    return 0;
  }

  if (touche === "End") {
    return total - 1;
  }

  return null;
}
