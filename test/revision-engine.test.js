const test = require("node:test");
const assert = require("node:assert/strict");

const {
  MAX_REVISION_SUBJECT_LENGTH,
  MAX_REVISION_DOCUMENT_LENGTH,
  RevisionInputError,
  RevisionFormatError,
  validerDemandeRevision,
  analyserSupport,
  construirePromptRevision,
  supprimerSectionsVides,
  normaliserFicheRevision,
} = require("../revision-engine");

test("valide une demande complète et nettoie les espaces", function () {
  const demande = validerDemandeRevision({
    subject: "  Les fractions  ",
    level: "débutant",
    document: "  Un cours.  ",
  });

  assert.deepEqual(demande, {
    subject: "Les fractions",
    level: "débutant",
    document: "Un cours.",
  });
});

test("applique un niveau par défaut quand il est absent", function () {
  const demande = validerDemandeRevision({ subject: "Python" });

  assert.equal(demande.level, "intermédiaire");
  assert.equal(demande.document, "");
});

test("accepte un corps absent comme une demande vide", function () {
  assert.deepEqual(validerDemandeRevision(null), {
    subject: "",
    level: "intermédiaire",
    document: "",
  });
});

test("rejette un champ qui n'est pas une chaîne de caractères", function () {
  assert.throws(function () {
    validerDemandeRevision({ subject: 42 });
  }, RevisionInputError);
});

test("rejette un thème trop long", function () {
  assert.throws(function () {
    validerDemandeRevision({
      subject: "a".repeat(MAX_REVISION_SUBJECT_LENGTH + 1),
    });
  }, RevisionInputError);
});

test("rejette un cours trop long", function () {
  assert.throws(function () {
    validerDemandeRevision({
      document: "a".repeat(MAX_REVISION_DOCUMENT_LENGTH + 1),
    });
  }, RevisionInputError);
});

test("construit un prompt avec le thème, le niveau et le cours", function () {
  const prompt = construirePromptRevision({
    subject: "La photosynthèse",
    level: "avancé",
    document: "Le cours complet.",
    aImage: false,
  });

  assert.match(prompt, /La photosynthèse/);
  assert.match(prompt, /avancé/);
  assert.match(prompt, /Le cours complet\./);
  assert.doesNotMatch(prompt, /image de cours est jointe/);
});

test("signale une image jointe dans le prompt", function () {
  const prompt = construirePromptRevision({
    subject: "SVT",
    level: "débutant",
    document: "",
    aImage: true,
  });

  assert.match(prompt, /image de cours est jointe/);
});

test("nettoie une fiche entourée d'un bloc Markdown", function () {
  const fiche = normaliserFicheRevision("```markdown\n# Titre\n\nContenu\n```");

  assert.equal(fiche, "# Titre\n\nContenu");
});

test("conserve une fiche Markdown normale", function () {
  const fiche = normaliserFicheRevision("# Titre\n\n## Section\n\n- point");

  assert.match(fiche, /^# Titre/);
});

test("rejette une fiche vide ou non textuelle", function () {
  assert.throws(function () {
    normaliserFicheRevision("   ");
  }, RevisionFormatError);

  assert.throws(function () {
    normaliserFicheRevision(null);
  }, RevisionFormatError);

  assert.throws(function () {
    normaliserFicheRevision("```markdown\n\n```");
  }, RevisionFormatError);
});

// ------------------------------------------------------------
// Analyse du support et qualité pédagogique du prompt
// ------------------------------------------------------------

const COURS_RICHE = [
  "La photosynthèse est le processus par lequel les végétaux chlorophylliens",
  "transforment l'énergie lumineuse en énergie chimique. Elle se déroule dans",
  "les chloroplastes et nécessite de l'eau, du dioxyde de carbone et de la",
  "lumière. La phase claire produit de l'ATP et du NADPH. Le cycle de Calvin",
  "utilise ensuite ces molécules pour fabriquer du glucose à partir du CO2.",
  "Les pigments chlorophylliens absorbent surtout la lumière rouge et bleue.",
].join("\n");

test("reconnaît un cours structuré comme support suffisant", function () {
  const analyse = analyserSupport(COURS_RICHE);

  assert.equal(analyse.suffisant, true);
  assert.equal(analyse.type, "riche");
});

test("détecte une page de garde ou un sommaire comme support insuffisant", function () {
  const analyse = analyserSupport(
    [
      "UNIVERSITÉ DE PARIS",
      "Faculté des sciences",
      "Master 1 Informatique",
      "Module : Bases de données",
      "Année universitaire 2025-2026",
      "Sommaire",
      "1. Introduction ..... 3",
      "2. Modèle relationnel ..... 5",
    ].join("\n")
  );

  assert.equal(analyse.suffisant, false);
  assert.match(analyse.type, /pauvre|page-de-garde|sommaire/);
});

test("demande une fiche d'enrichissement quand aucun support n'est fourni", function () {
  const prompt = construirePromptRevision({
    subject: "Les fractions",
    level: "débutant",
  });

  assert.match(prompt, /Aucun support n'est fourni/);
  assert.match(prompt, /enrichissement pédagogique/);
  assert.match(prompt, /N'affirme jamais que le support indique/);
});

test("signale un support pauvre sans fabriquer une fausse fiche", function () {
  const prompt = construirePromptRevision({
    subject: "Les bases de données",
    level: "intermédiaire",
    document: "UNIVERSITÉ\nFaculté des sciences\nSommaire\n1. Introduction .... 3",
  });

  assert.match(prompt, /support fourni est insuffisant/i);
  assert.match(prompt, /enrichissement pédagogique/i);
  assert.match(prompt, /Ne fabrique pas une fiche complète/);
  assert.match(prompt, /aucune définition explicite/i);
});

test("demande de distinguer les informations du support et les compléments", function () {
  const prompt = construirePromptRevision({
    subject: "La photosynthèse",
    level: "avancé",
    document: COURS_RICHE,
  });

  assert.match(prompt, /bloc « > \*\*Source :\*\*/);
  assert.match(prompt, /bloc « > \*\*Enrichissement :\*\*/);
  assert.match(prompt, /N'attribue jamais au support/);
});

test("le prompt impose une structure adaptée et synthétique", function () {
  const prompt = construirePromptRevision({
    subject: "Les boucles",
    level: "débutant",
    document: COURS_RICHE,
  });

  assert.match(prompt, /3 à 5 sections/);
  assert.match(prompt, /adapte-les/);
  assert.match(prompt, /définition simple/);
  assert.match(prompt, /exemple concret/);
  assert.match(prompt, /## À retenir/);
  assert.match(prompt, /pas de formules creuses/);
  assert.match(prompt, /## Auto-évaluation/);
  assert.match(prompt, /2 à 3 questions/);
  assert.match(prompt, /réellement développée/);
  assert.match(prompt, /n'ajoute pas la section/);
});

// ------------------------------------------------------------
// Nettoyage des sections vides et des formules répétitives
// ------------------------------------------------------------

test("supprime les sections vides et les formules creuses", function () {
  const fiche = [
    "# Fiche de révision",
    "",
    "## Définitions",
    "Aucune définition explicite n'est fournie dans le support.",
    "",
    "## Notion essentielle",
    "**Définition — variable.** Une variable stocke une valeur.",
    "",
    "## Exemples",
    "Aucun exemple fourni.",
    "",
    "## À retenir",
    "- Une variable a un nom et une valeur.",
  ].join("\n");

  const nettoyee = supprimerSectionsVides(fiche);

  assert.doesNotMatch(nettoyee, /## Définitions/);
  assert.doesNotMatch(nettoyee, /aucune définition explicite/i);
  assert.doesNotMatch(nettoyee, /## Exemples/);
  assert.doesNotMatch(nettoyee, /aucun exemple fourni/i);
  assert.match(nettoyee, /## Notion essentielle/);
  assert.match(nettoyee, /Une variable stocke une valeur/);
  assert.match(nettoyee, /## À retenir/);
});

test("conserve un titre parent qui contient des sous-sections", function () {
  const fiche = [
    "# Fiche",
    "",
    "## Partie principale",
    "",
    "### Première notion",
    "Texte utile sur la notion.",
  ].join("\n");

  const nettoyee = supprimerSectionsVides(fiche);

  assert.match(nettoyee, /## Partie principale/);
  assert.match(nettoyee, /### Première notion/);
  assert.match(nettoyee, /Texte utile sur la notion/);
});

test("ne confond pas une ligne de code avec un titre ou un placeholder", function () {
  const fiche = [
    "# Fiche",
    "",
    "## Exemple de code",
    "```python",
    "# ceci est un commentaire",
    "aucun exemple fourni",
    "```",
  ].join("\n");

  const nettoyee = supprimerSectionsVides(fiche);

  assert.match(nettoyee, /# ceci est un commentaire/);
  assert.match(nettoyee, /aucun exemple fourni/);
  assert.match(nettoyee, /## Exemple de code/);
});

test("normaliserFicheRevision retire les sections vides de la réponse IA", function () {
  const fiche = normaliserFicheRevision(
    [
      "# Fiche",
      "",
      "## Définitions",
      "Aucune définition explicite n'est fournie.",
      "",
      "## Points clés",
      "- Le point clé réel.",
    ].join("\n")
  );

  assert.doesNotMatch(fiche, /## Définitions/);
  assert.match(fiche, /## Points clés/);
  assert.match(fiche, /Le point clé réel/);
});

test("conserve une section d'auto-évaluation contenant de vraies questions", function () {
  const fiche = [
    "# Les variables",
    "",
    "## Notion clé",
    "Une variable stocke une valeur.",
    "",
    "## Auto-évaluation",
    "1. Pourquoi une variable doit-elle avoir un nom explicite ?",
    "> **Réponse :** Pour rendre le code lisible.",
    "2. Comment déclarer une variable en Python ?",
  ].join("\n");

  const nettoyee = supprimerSectionsVides(fiche);

  assert.match(nettoyee, /## Auto-évaluation/);
  assert.match(nettoyee, /1\. Pourquoi une variable/);
  assert.match(nettoyee, /2\. Comment déclarer une variable/);
  assert.match(nettoyee, /> \*\*Réponse :\*\*/);
});

test("supprime une section d'auto-évaluation sans véritable question", function () {
  const fiche = [
    "# Les variables",
    "",
    "## Auto-évaluation",
    "Teste ta compréhension des notions présentées dans cette fiche.",
    "",
    "## À retenir",
    "- Une variable stocke une valeur.",
  ].join("\n");

  const nettoyee = supprimerSectionsVides(fiche);

  assert.doesNotMatch(nettoyee, /## Auto-évaluation/);
  assert.doesNotMatch(nettoyee, /Teste ta compréhension/);
  assert.match(nettoyee, /## À retenir/);
});

test("supprime une auto-évaluation qui ne contient que des formules creuses", function () {
  const fiche = [
    "# Les variables",
    "",
    "## Question d'auto-évaluation",
    "Aucune question fournie.",
  ].join("\n");

  const nettoyee = supprimerSectionsVides(fiche);

  assert.doesNotMatch(nettoyee, /auto-évaluation/i);
  assert.doesNotMatch(nettoyee, /Aucune question fournie/i);
});

test("conserve une auto-évaluation dont les questions sont dans une sous-section", function () {
  const fiche = [
    "# Les variables",
    "",
    "## Auto-évaluation",
    "### Questions",
    "1. Quel est le rôle d'une variable ?",
    "2. Comment nommer une variable lisiblement ?",
  ].join("\n");

  const nettoyee = supprimerSectionsVides(fiche);

  assert.match(nettoyee, /## Auto-évaluation/);
  assert.match(nettoyee, /### Questions/);
  assert.match(nettoyee, /Quel est le rôle d'une variable/);
});

test("supprime une auto-évaluation vide même avec une sous-section", function () {
  const fiche = [
    "# Les variables",
    "",
    "## Auto-évaluation",
    "### Questions",
    "Teste tes connaissances.",
  ].join("\n");

  const nettoyee = supprimerSectionsVides(fiche);

  assert.doesNotMatch(nettoyee, /auto-évaluation/i);
  assert.doesNotMatch(nettoyee, /### Questions/);
  assert.doesNotMatch(nettoyee, /Teste tes connaissances/i);
});
