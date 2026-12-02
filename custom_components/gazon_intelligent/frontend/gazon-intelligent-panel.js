/**
 * Gazon Intelligent — la page « Gazon » : une base de contrôle et des réglages.
 *
 * Panneau Home Assistant écrit sans dépendance (web component + shadow DOM), en deux vues :
 *   · Accueil : tout ce que montre la carte Lovelace (état du moment, bulletin, arrosage, tonte,
 *     gazon, produits) et les actions (arroser, arrêter, déclarer, changer de mode…) ;
 *   · Réglages (chemin « /reglages ») : le registre `reglages.py`, servi par la commande WebSocket
 *     `gazon_intelligent/reglages/get` avec la liste des entités de l'instance (`entites`, `zones`,
 *     `pompe`, `meteo`). Ce fichier ne décide que de la MISE EN PAGE et ne contient aucune valeur
 *     du moteur. Côté serveur : `panneau.py` (commande et enregistrement du panneau, 0.92.0).
 *
 * ⚠️ Les dessins rejouent des règles du moteur ; toute évolution de ces règles doit s'y reporter :
 *   · frise de tonte      → decision_mowing._resolve_mowing_window (nuit jugée sur le soleil) ;
 *   · feux vent/chaleur   → mêmes comparaisons (« à éviter » ≥, « interdit » >, gel < 8 °C) ;
 *   · frise du matin      → guidance._morning_window_bounds + fin 15 min avant le lever (0.90.0) ;
 *   · frise des graines   → guidance._semis_window_bounds (plafond 16 h certains jours) ;
 *   · étapes des graines  → phases.compute_subphase (bornes INCLUSES : J0-10, J11-24…) ;
 *   · première coupe      → phases.jours_avant_premiere_coupe.
 *
 * Aperçu local : dev/panel/index.html (maison simulée, rien n'est envoyé à Home Assistant).
 */

const WS_LIRE = "gazon_intelligent/reglages/get";
const WS_ECRIRE = "gazon_intelligent/reglages/set";
const WS_COMMANDE_TONDEUSE = "gazon_intelligent/tondeuse/commande";

const MOIS_LONGS = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
];
const INITIALES_MOIS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];

// Les tableaux « un chiffre par mois » : ce que disent leurs boutons et leur note.
const TABLES_MOIS = {
  tonte_hauteur_par_mois: {
    groupe: "Hauteur par mois", moins: "Plus court", plus: "Plus haut",
    note: "Le point vert montre le mois en cours ; un trait pointillé, la hauteur personnalisée d'un mois. Ce n'est qu'un point de départ : la chaleur, un semis ou la règle du tiers peuvent faire monter la hauteur conseillée.",
  },
  tonte_frequence_par_mois: {
    groupe: "Tontes par semaine, mois par mois", moins: "Moins souvent", plus: "Plus souvent",
    note: "Le point vert montre le mois en cours ; un trait pointillé, le rythme personnalisé d'un mois. C'est un rythme visé, pas un ordre : la tondeuse ne sort que si le gazon et la météo le permettent.",
  },
};

// ─── La mosaïque ─────────────────────────────────────────────────────────────────────────
// Des couloirs sur 12 colonnes, écrits « début / largeur ». Une case en a deux : le premier vaut
// pour une grande page (1 280 px et plus), le second pour une page moyenne (901 à 1 279 px). Un
// téléphone empile tout, dans l'ordre du code.

// Questions proposées dans la fenêtre « Demander conseil à l'IA ».
const QUESTIONS_IA = [
  "Les graines ont-elles eu assez d'eau aujourd'hui ?",
  "Quels points surveiller cette semaine ?",
  "Quelle est la prochaine période favorable à la tonte ?",
];

const COULOIRS = {
  tout: "1 / -1",
  // Deux couloirs : large à gauche, étroit à droite… ou l'inverse.
  large: "1 / span 7", etroit: "8 / span 5",
  etroitG: "1 / span 5", largeD: "6 / span 7",
  // Trois couloirs de largeurs différentes.
  gauche: "1 / span 5", milieu: "6 / span 4", droite: "10 / span 3",
};

const RANGEE_MOSAIQUE_PX = 4;
// Échelle d'ensemble du panneau : toutes les tailles (textes, cartes, espaces) à 90 %. Un seul réglage,
// appliqué en CSS (`zoom`) ; le navigateur rapporte alors les mesures à l'écran, d'où la division
// dans `_caserMosaique`, dont les rangées de 4 px sont, elles, dans l'espace de mise en page.
const ECHELLE_PANNEAU = 0.9;
// Sur téléphone (`narrow`), c'est l'inverse : le texte courant y tombait à 10-12 px une fois réduit, et seuls les
// gros titres restaient grands. On le grossit d'un dixième et on plafonne les titres (bloc « Téléphone » du CSS).
const ECHELLE_TELEPHONE = 1.1;

// ─── Mise en page des onglets du registre ────────────────────────────────────────────────
// Un réglage du registre absent d'ici n'est pas perdu : il tombe dans « Autres réglages ».
// `place` : [couloir sur grande page, couloir sur page moyenne]. Une frise prend un couloir large,
// un feu tricolore tient dans un couloir étroit.

const DISPOSITION = {
  tonte: [
    {
      titre: "Quand la tondeuse peut-elle travailler ?",
      phrase: "Le dessin montre la journée en cours, avec le lever et le coucher du soleil réels.",
      dessin: "journee_tonte",
      cles: ["tonte_fenetre_ideale_debut", "tonte_fenetre_ideale_fin", "tonte_soir_ideal_debut_avant_coucher", "tonte_soir_ideal_fin_avant_coucher"],
      place: ["gauche", "large"],
    },
    {
      titre: "Le soir",
      phrase: "Quand le soleil baisse, la tondeuse peut ressortir. Ces heures suivent le coucher du soleil.",
      dessin: "soir_tonte",
      cles: ["tonte_soir_avant_coucher", "tonte_soir_apres_coucher"],
      place: ["gauche", "large"],
    },
    {
      titre: "Le vent",
      phrase: "Vert, on tond. Orange, mieux vaut attendre. Rouge, on ne tond pas.",
      dessin: "feu_vent",
      cles: ["tonte_vent_a_eviter", "tonte_vent_bloque"],
      place: ["droite", "etroit"],
    },
    {
      titre: "La chaleur",
      phrase: "Le gazon n'aime pas être coupé quand il a trop chaud… ni quand il gèle.",
      dessin: "feu_chaleur",
      cles: ["tonte_temperature_a_eviter", "tonte_temperature_bloquee"],
      place: ["droite", "large"],
    },
    {
      titre: "L'air humide",
      phrase: "Quand l'air est très humide, l'herbe reste mouillée.",
      dessin: "feu_humidite",
      cles: ["tonte_humidite_bloquee"],
      place: ["gauche", "etroit"],
    },
    {
      titre: "Le rythme",
      phrase: "Au plus souvent, voilà comment la tondeuse peut sortir sur deux semaines.",
      dessin: "rythme_tonte",
      cles: ["tonte_ecart_min_jours", "tonte_max_par_jour"],
      place: ["milieu", "etroit"],
    },
    {
      titre: "Le rythme de la saison",
      phrase: "Nombre de tontes visé chaque semaine, mois par mois. Sélectionner un mois pour le modifier.",
      cles: ["tonte_frequence_par_mois"],
      place: ["milieu", "etroit"],
    },
    {
      titre: "La hauteur de l'herbe",
      phrase: "Sélectionner un mois pour modifier sa hauteur.",
      cles: ["tonte_hauteur_par_mois"],
      place: ["milieu", "large"],
    },
  ],
  arrosage: [
    {
      titre: "L'arrosage du matin",
      phrase: "L'arrosage se termine juste avant le lever du soleil : l'herbe sèche vite, les maladies n'ont pas le temps de s'installer.",
      dessin: "matin_arrosage",
      cles: ["arrosage_ouverture", "arrosage_marge_avant_lever"],
      place: ["gauche", "large"],
    },
    {
      titre: "Jusqu'à quand arroser le matin ?",
      phrase: "Après le meilleur moment, l'arrosage reste possible jusqu'à l'heure limite. Ensuite, il attend le lendemain.",
      cles: ["arrosage_fin_optimale", "arrosage_fin_acceptable"],
      place: ["milieu", "etroit"],
    },
    {
      titre: "Les gros arrosages",
      phrase: "Une grosse dose se donne en deux fois, avec une pause pour que l'eau rentre dans la terre. En mode Normal.",
      dessin: "decoupage",
      cles: ["arrosage_decoupage_seuil", "arrosage_pause_dose_min", "arrosage_pause_duree"],
      place: ["droite", "large"],
    },
    {
      titre: "La sécurité",
      phrase: "Pour ne jamais arroser deux fois par erreur.",
      cles: ["arrosage_delai_relance"],
      place: ["gauche", "etroit"],
    },
    {
      titre: "La pluie annoncée",
      phrase: "Définit combien les prévisions peuvent faire reporter un arrosage. La pluie réellement mesurée garde toujours la priorité.",
      cles: ["arrosage_sensibilite_pluie"],
      place: ["gauche", "etroit"],
    },
    {
      titre: "Les zones ombragées",
      phrase: "Chaque zone peut recevoir moins d'eau que la dose générale. Une zone à 0 % garde la durée normale.",
      cles: [1, 2, 3, 4, 5].map((numero) => `arrosage_reduction_ombre_zone_${numero}`),
      place: ["milieu", "large"],
    },
    {
      titre: "Les soirs de forte chaleur",
      phrase: "Un petit coup de frais le soir, seulement quand il fait vraiment chaud.",
      dessin: "rafraichissement",
      cles: ["rafraichissement_temperature", "rafraichissement_dose"],
      place: ["milieu", "etroit"],
    },
  ],
  graines: [
    {
      titre: "Le voyage de la graine",
      phrase: "De la graine au vrai gazon, en quatre étapes. Chaque étape a son arrosage.",
      dessin: "voyage_graine",
      cles: ["graines_duree"],
      place: ["gauche", "large"],
    },
    {
      titre: "Les étapes",
      phrase: "Chaque étape dure jusqu'au jour sélectionné, ce jour compris.",
      cles: ["graines_fin_germination", "graines_fin_enracinement", "graines_fin_reprise"],
      place: ["droite", "etroit"],
    },
    {
      titre: "L'eau pendant la germination",
      phrase: "Au début, un peu d'eau, souvent : la surface ne doit jamais sécher.",
      dessin: "eau_germination",
      cles: ["graines_germination_dose", "graines_germination_cycles"],
      place: ["milieu", "large"],
    },
    {
      titre: "L'eau pendant l'enracinement",
      phrase: "Plus d'eau d'un coup, moins souvent : les racines descendent la chercher.",
      dessin: "eau_enracinement",
      cles: ["graines_enracinement_dose", "graines_enracinement_cycles"],
      place: ["milieu", "large"],
    },
    {
      titre: "L'eau pour la reprise et la stabilisation",
      phrase: "Jusqu'à la fin du suivi, le jeune gazon tient de mieux en mieux sans eau.",
      dessin: "eau_reprise",
      cles: ["graines_reprise_dose", "graines_reprise_cycles"],
      place: ["milieu", "large"],
    },
    {
      titre: "L'heure des graines",
      phrase: "Les graines s'arrosent en journée, jamais la nuit.",
      dessin: "journee_graines",
      cles: ["graines_fenetre_debut", "graines_fenetre_fin"],
      place: ["gauche", "etroit"],
    },
    {
      titre: "La météo",
      phrase: "Quand il fait trop froid ou trop venteux, on attend.",
      dessin: "feux_graines",
      cles: ["graines_vent_max", "graines_temperature_min"],
      place: ["droite", "etroit"],
    },
    {
      titre: "Le sol déjà plein",
      phrase: "Après la germination, on n'arrose pas un sol déjà plein : l'eau ne ferait que le noyer.",
      cles: ["graines_sol_sature"],
      place: ["milieu", "etroit"],
    },
    {
      titre: "L'alerte",
      phrase: "Une notification est envoyée lorsqu'un arrosage des graines ne part pas. Les appareils destinataires se configurent dans Entités.",
      cles: ["graines_alerte_retard"],
      place: ["gauche", "etroit"],
    },
  ],
  sursemis: [
    {
      titre: "La tondeuse et les jeunes pousses",
      phrase: "Le sursemis concerne un gazon déjà en pousse : la tondeuse continue avec des précautions adaptées.",
      dessin: "voyage_sursemis",
      cles: ["sursemis_levee", "sursemis_ecart_tontes"],
      place: ["gauche", "large"],
    },
    {
      titre: "La première coupe des pousses",
      phrase: "Elle arrive quand les jeunes pousses sont assez hautes. C'est une estimation.",
      cles: ["sursemis_pousse_plantules", "sursemis_premiere_coupe"],
      place: ["droite", "etroit"],
    },
    {
      titre: "La hauteur de la lame",
      phrase: "Courte au début pour laisser passer la lumière, puis un peu plus haute.",
      dessin: "lame_sursemis",
      cles: ["sursemis_lame", "sursemis_lame_finale"],
      place: ["milieu", "etroit"],
    },
    {
      titre: "Quand remonter la lame ?",
      phrase: "Après quelques coupes des jeunes pousses, la lame remonte.",
      cles: ["sursemis_coupes_avant_remontee"],
      place: ["milieu", "large"],
    },
  ],
  semis: [
    {
      titre: "Quand la tondeuse peut-elle reprendre ?",
      phrase: "Ce délai protège le jeune gazon sans changer son programme d'arrosage.",
      cles: ["semis_reprise_tonte_jours"],
      place: ["gauche", "etroit"],
    },
    {
      titre: "La hauteur conseillée à chaque étape",
      phrase: "Sur un terrain nu, on ne tond pas tout de suite. Puis on descend doucement.",
      dessin: "escalier_semis",
      cles: ["semis_hauteur_germination", "semis_hauteur_enracinement"],
      place: ["large", "large"],
    },
    {
      titre: "Les premières coupes",
      phrase: "Quand le jeune gazon peut être coupé, la hauteur conseillée descend doucement.",
      cles: ["semis_hauteur_reprise", "semis_hauteur_stabilisation"],
      place: ["etroit", "etroit"],
    },
  ],
  modes: [
    {
      mode: "Traitement",
      titre: "Après un traitement",
      phrase: "La dose, le délai et les autres consignes viennent de la fiche du produit.",
      dessin: "jours:mode_traitement_duree",
      cles: ["mode_traitement_duree"],
      place: ["gauche", "large"],
    },
    {
      mode: "Fertilisation",
      titre: "Après un engrais",
      phrase: "La dose d'incorporation vient de la fiche de chaque engrais.",
      dessin: "jours:mode_fertilisation_duree",
      cles: ["mode_fertilisation_duree"],
      place: ["gauche", "large"],
    },
    {
      mode: "Biostimulant",
      titre: "Après un biostimulant",
      phrase: "La dose vient de la fiche du produit.",
      dessin: "jours:mode_biostimulant_duree",
      cles: ["mode_biostimulant_duree"],
      place: ["gauche", "large"],
    },
    {
      mode: "Agent Mouillant",
      titre: "Après un agent mouillant",
      phrase: "L'eau aide le produit à descendre dans le sol. Sa fiche précise la dose et le délai à respecter.",
      dessin: "jours:mode_agent_mouillant_duree",
      cles: ["mode_agent_mouillant_duree"],
      place: ["gauche", "large"],
    },
    {
      mode: "Scarification",
      titre: "Après une scarification",
      phrase: "Les consignes particulières restent dans la fiche du produit utilisé.",
      dessin: "jours:mode_scarification_duree",
      cles: ["mode_scarification_duree", "mode_scarification_temperature_min"],
      place: ["gauche", "large"],
    },
    {
      mode: "Hivernage",
      titre: "Pendant l'hivernage",
      phrase: "Ces protections ne sont pas réglables.",
      statique: true,
      cles: [],
      place: ["gauche", "large"],
    },
  ],
};

// ─── Les fiches produit ──────────────────────────────────────────────────────────────────
// ⚠️ `register_product` REMPLACE la fiche entière : un champ non renvoyé est perdu. La page
// renvoie donc TOUS ces champs, repris de la fiche complète. `tests/test_panneau_produits.py`
// vérifie que la liste couvre chaque champ du service et chaque champ que le moteur garde.
const CHAMPS_PRODUIT = [
  "nom", "type", "dose_conseillee", "usage_mode", "max_applications_per_year", "reapplication_after_days",
  "delai_avant_tonte_jours", "phase_compatible", "application_months", "application_type",
  "application_requires_watering_after", "application_post_watering_mm", "application_irrigation_block_hours",
  "application_irrigation_delay_minutes", "application_irrigation_mode", "application_label_notes", "note",
  "temperature_min", "temperature_max",
];
// Les listes proposées par le service (services.yaml).
const TYPES_PRODUIT = ["Fertilisation", "Biostimulant", "Agent Mouillant", "Traitement", "Scarification", "Hivernage"];
const USAGES_PRODUIT = { preventif: "Pour prévenir", curatif: "Pour soigner", entretien: "Pour entretenir", rattrapage: "Pour rattraper" };
const PHASES_PRODUIT = { Semis: "Semis", Sursemis: "Sursemis", Croissance: "Croissance", Entretien: "Entretien" };
const MODES_ARROSAGE_PRODUIT = { auto: "Automatique", manuel: "Manuel", suggestion: "Proposé seulement" };

// `memory.normalize_product_id`, sans les accents : un identifiant lisible et stable.
function idProduit(nom) {
  return String(nom ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase()
    .replace(/ /g, "_").replace(/[^a-z0-9_-]/g, "").replace(/^[_-]+|[_-]+$/g, "");
}

// Les modes à durée réglable, et ce qu'ils changent (relu dans le moteur le 16/09/2026).
const MODES_DUREES = [
  { cle: "mode_traitement_duree", nom: "Traitement", effet: "tondeuse à l'arrêt" },
  { cle: "mode_fertilisation_duree", nom: "Fertilisation" },
  { cle: "mode_biostimulant_duree", nom: "Biostimulant" },
  { cle: "mode_agent_mouillant_duree", nom: "Agent mouillant" },
  { cle: "mode_scarification_duree", nom: "Scarification", effet: "une tonte par jour au plus" },
];

// Ce que chaque mode change, relu dans le moteur (`watering_policy.py`, `decision_mowing.py`) et
// dans le README pour les valeurs par défaut des graines.
const REGLES_MODES = {
  Normal: [
    "Un arrosage profond, à l'aube, quand la réserve du sol passe sous son seuil.",
    "Il se termine 15 minutes avant le lever du soleil.",
    "La tonte suit ses fenêtres et ses limites de vent et de chaleur.",
  ],
  Semis: [
    "Le chantier comprend un travail complet du sol avant la mise en place des graines.",
    "Les graines sont arrosées par petits cycles, ajustés à la météo.",
    "Par défaut, la tonte est interdite 25 jours.",
    "Puis la hauteur de coupe descend par étapes, de 7,5 à 5 cm.",
  ],
  Sursemis: [
    "Le chantier comprend la scarification du gazon existant avant l'épandage des graines.",
    "Les graines sont arrosées par petits cycles, ajustés à la météo.",
    "Par défaut, la tonte est suspendue pendant la levée (7 jours), puis reprend.",
    "Coupe à 4 cm, puis 4,5 cm après deux coupes des jeunes pousses.",
  ],
  Traitement: [
    "Un traitement foliaire reste au sec.",
    "Sans dose précise dans la fiche, un traitement racinaire vise 3 à 6 mm.",
    "La tondeuse reste à sa base pendant le traitement.",
  ],
  Fertilisation: [
    "La pluie prévue peut remplacer l'arrosage d'incorporation.",
    "Sans dose précise dans la fiche, le moteur vise 5 à 8 mm en un passage.",
  ],
  Biostimulant: [
    "La pluie prévue peut incorporer le produit à la place de l'arrosage.",
    "Sans dose précise dans la fiche, le soutien reste léger : 3 à 7 mm.",
  ],
  "Agent Mouillant": [
    "Sans dose précise dans la fiche, le moteur vise 5 à 12 mm.",
    "La quantité s'adapte à l'état hydrique du sol.",
  ],
  Scarification: [
    "Ce mode correspond à une scarification seule, sans semis ni sursemis.",
    "Sans dose précise dans la fiche, l'accompagnement vise 5 à 10 mm.",
    "Le sol doit être légèrement humide et sans forte pluie annoncée.",
    "La tonte est limitée à une session par jour pendant la récupération.",
  ],
  Hivernage: [
    "La tonte reste bloquée.",
    "L'arrosage automatique aussi, sauf en cas de sécheresse prolongée.",
    "Le mode reste actif jusqu'à un changement manuel.",
    "Un sursemis déclaré reste prioritaire sur le repos hivernal.",
  ],
};

// Les modes dont les réglages vivent dans d'autres onglets.
const LIENS_MODES = {
  Normal: [["tonte", "Tonte"], ["arrosage", "Arrosage"]],
  Semis: [["semis", "Semis"]],
  Sursemis: [["sursemis", "Sursemis"]],
};

// Un produit se déclare plutôt qu'un mode : il est noté, et sa fiche fixe la dose.
const MODES_PRODUIT = ["Traitement", "Fertilisation", "Biostimulant", "Agent Mouillant", "Scarification"];

// Phases où `guidance.py` ne cappe jamais la dose sur le plafond hebdomadaire du profil Normal
// (`_profile_for_sursemis`, `_profile_for_traitement`, `_profile_for_agro_phases`,
// `_profile_for_blocked` pour l'Hivernage) — seul `_profile_for_normal` l'applique réellement.
// Liste blanche explicite, pas un `!== "Normal"` : voir `_budgetEstInformatifSeul`.
const _PHASES_SANS_PLAFOND_HEBDO = new Set(["Semis", "Sursemis", "Hivernage", ...MODES_PRODUIT]);

// Le besoin propre à chaque mode produit et à l'hivernage, en une phrase courte pour une puce
// (0.96.2) — repris de `REGLES_MODES`, jamais réinventé. Sans dose précise dans une fiche, le
// moteur applique la sienne (cf. `REGLES_MODES`) ; la puce le dit en bref, la phrase complète
// reste dans l'onglet Modes.
const BESOIN_MODES = {
  Traitement: "Le foliaire reste au sec",
  Fertilisation: "La pluie prévue peut incorporer",
  Biostimulant: "La pluie prévue peut incorporer",
  "Agent Mouillant": "Vise 5 à 12 mm, selon le sol",
  Scarification: "Sol légèrement humide requis",
  Hivernage: "Arrosage bloqué sauf sécheresse prolongée",
};

// ─── Onglet « Installation » : des entités existantes, pas le registre ─────────────────
// Les identifiants d'entité arrivent du serveur (`entites`), jamais écrits en dur ici.

const INSTALLATION = [
  {
    groupe: "arrosage",
    titre: "Arroseurs",
    phrase: "Combien d'eau chaque zone reçoit en une heure. C'est ce qui donne la durée d'arrosage.",
    place: ["gauche", "large"],
    lignes: [
      {
        cle: "debit_zone_1", icone: "mdi:numeric-1-circle-outline",
        titre: "Zone 1 : combien de millimètres d'eau en une heure ?",
        aide: "Placer un verre à fond plat dans la zone, arroser une heure et mesurer la hauteur d'eau. 0 = zone non utilisée.",
      },
      { cle: "debit_zone_2", icone: "mdi:numeric-2-circle-outline", titre: "Zone 2 : combien en une heure ?", aide: "Même mesure, dans la zone 2." },
      { cle: "debit_zone_3", icone: "mdi:numeric-3-circle-outline", titre: "Zone 3 : combien en une heure ?", aide: "Même mesure, dans la zone 3." },
    ],
  },
  {
    groupe: "arrosage",
    titre: "Les zones en plus",
    phrase: "Laisser 0 lorsque les zones 4 ou 5 ne sont pas utilisées.",
    place: ["droite", "etroit"],
    lignes: [
      { cle: "debit_zone_4", icone: "mdi:numeric-4-circle-outline", titre: "Zone 4 : combien en une heure ?", aide: "0 = zone pas utilisée." },
      { cle: "debit_zone_5", icone: "mdi:numeric-5-circle-outline", titre: "Zone 5 : combien en une heure ?", aide: "0 = zone pas utilisée." },
    ],
  },
  {
    groupe: "arrosage",
    titre: "Les interrupteurs de l'arrosage",
    phrase: "Activation ou désactivation selon le fonctionnement souhaité.",
    place: ["gauche", "etroit"],
    lignes: [
      {
        cle: "arrosage_automatique", icone: "mdi:sprinkler", genre: "interrupteur",
        titre: "Arroser tout seul ?",
        aide: "Éteint : Gazon Intelligent indique quand arroser, mais n'ouvre jamais les vannes lui-même.",
      },
      {
        cle: "rafraichissement_soir", icone: "mdi:weather-sunset-down", genre: "interrupteur",
        titre: "Rafraîchir le gazon les soirs de forte chaleur ?",
        aide: "La chaleur de départ et la quantité d'eau se règlent dans l'onglet Arrosage.",
      },
    ],
  },
  {
    groupe: "tondeuse",
    titre: "Tondeuse",
    phrase: "Les capacités de la tondeuse et ses réglages actuels.",
    place: ["milieu", "large"],
    lignes: [
      {
        cle: "hauteur_coupe_tondeuse", icone: "mdi:content-cut",
        titre: "À quelle hauteur la lame est-elle réglée en ce moment ?",
        aide: "Régler d'abord la molette de la tondeuse, puis reporter la même valeur ici : Home Assistant ne peut pas lire la molette.",
      },
    ],
  },
  {
    groupe: "tondeuse",
    titre: "Les limites de la tondeuse",
    phrase: "Le plus petit et le plus grand cran de la molette.",
    place: ["milieu", "large"],
    lignes: [
      {
        cle: "hauteur_min_tondeuse_cm", icone: "mdi:arrow-collapse-down",
        titre: "Quelle est la hauteur la plus basse de la tondeuse ?",
        aide: "Le plus petit cran de la molette.",
      },
      {
        cle: "hauteur_max_tondeuse_cm", icone: "mdi:arrow-collapse-up",
        titre: "Et la plus haute ?",
        aide: "Le plus grand cran. C'est une limite de la machine, pas la hauteur souhaitée.",
      },
    ],
  },
  {
    groupe: "tondeuse",
    titre: "Les temps d'attente",
    phrase: "Pour que la tondeuse et l'arrosage ne se marchent pas dessus.",
    place: ["milieu", "large"],
    lignes: [
      {
        cle: "delai_reprise_tonte_apres_arrosage", icone: "mdi:timer-sand", genre: "duree",
        titre: "Après un arrosage, combien de temps la tondeuse attend-elle ?",
        aide: "Le temps que l'herbe sèche : une herbe mouillée se coupe mal.",
      },
      {
        cle: "seuil_declaration_tonte", icone: "mdi:timer-check-outline", genre: "duree",
        titre: "Combien de minutes de travail pour qu'une journée compte comme tondue ?",
        aide: "En dessous, la tondeuse est seulement sortie faire un tour : ce n'est pas une vraie tonte.",
      },
    ],
  },
  {
    groupe: "tondeuse",
    titre: "Les interrupteurs de la tondeuse",
    phrase: "Activation ou désactivation selon le fonctionnement souhaité.",
    place: ["gauche", "etroit"],
    lignes: [
      {
        cle: "coordination_tondeuse", icone: "mdi:robot-mower", genre: "interrupteur",
        titre: "Attendre la tondeuse avant d'arroser ?",
        aide: "Allumé : les vannes restent fermées tant que la tondeuse travaille ou rentre à sa base.",
      },
      {
        cle: "declaration_tonte_auto", icone: "mdi:clipboard-check-outline", genre: "interrupteur",
        titre: "Noter les tontes tout seul ?",
        aide: "Allumé : une journée où la tondeuse a assez travaillé est inscrite comme tondue.",
      },
    ],
  },
];

// Ordre d'affichage des groupes de l'onglet « Installation » : un titre visible avant
// chaque paquet de cartes, pour qu'on les reconnaisse d'un coup d'œil au lieu d'une suite de
// cartes individuelles sans repère commun.
const GROUPES_INSTALLATION = [
  { cle: "arrosage", titre: "Arrosage", icone: "mdi:sprinkler-variant" },
  { cle: "tondeuse", titre: "Tondeuse", icone: "mdi:robot-mower" },
  { cle: "notifications", titre: "Alertes et notifications", icone: "mdi:bell-outline" },
];

// Les bornes de la lame dépendent des hauteurs min et max : on les écrit d'abord.
const ORDRE_ECRITURE = ["hauteur_min_tondeuse_cm", "hauteur_max_tondeuse_cm"];

const ONGLET_INSTALLATION = {
  cle: "installation",
  titre: "Installation",
  phrase: "Les arroseurs, la tondeuse, les automatismes et les alertes.",
  icone: "mdi:tune-variant",
};

const ONGLET_ENTITES = {
  cle: "entites",
  titre: "Entités",
  phrase: "Tous les appareils et capteurs lus par l'intégration, réunis au même endroit.",
  icone: "mdi:connection",
};

// Valeurs communes aux trois profils : des repères de confort/sécurité de la tonte (vent,
// chaleur, humidité, fenêtre horaire) et de fractionnement de l'arrosage. Ce sont des limites
// physiques ou liées au sol (réglage « type de terre »), pas un style d'entretien — aucune
// source n'indique qu'elles devraient varier selon le type de gazon voulu.
const PROFIL_GAZON_COMMUN = {
  tonte_fenetre_ideale_debut: 600, tonte_fenetre_ideale_fin: 840,
  tonte_soir_avant_coucher: 300, tonte_soir_apres_coucher: 30,
  tonte_soir_ideal_debut_avant_coucher: 120, tonte_soir_ideal_fin_avant_coucher: 30,
  tonte_vent_a_eviter: 20, tonte_vent_bloque: 40,
  tonte_temperature_a_eviter: 25, tonte_temperature_bloquee: 30,
  tonte_humidite_bloquee: 90, tonte_max_par_jour: 2,
  arrosage_decoupage_seuil: 10.0, arrosage_pause_dose_min: 10.0, arrosage_pause_duree: 25,
};

// Trois profils, un seul levier agronomique à chaque fois : la hauteur et la fréquence de
// tonte, et la confiance dans la pluie annoncée (arrosage_sensibilite_pluie, déjà réglable
// séparément : Économe ×0,75 / Équilibrée ×1,0 / Prudente ×1,25). Sources : une coupe plus haute
// favorise des racines profondes, donc moins d'arrosage et plus de résistance à la sécheresse
// (gazon rustique) ; un gazon de jeu vise une pelouse dense toute l'année pour encaisser le
// piétinement, avec un arrosage qui ne se fie pas trop vite à une pluie annoncée qui n'arrive
// pas. Chaque valeur est dans les bornes du réglage correspondant (reglages.py).
const PROFILS_GAZON = [
  {
    cle: "ornement", titre: "Gazon d'ornement", titreCourt: "Ornement", resume: "Dense et régulier", icone: "mdi:grass",
    phrase: "Dense, court et régulier : tonte fréquente, arrosage suivi. Le profil déjà conseillé par défaut.",
    choix: { tondeuse_creneaux_depart: "ideal_seulement" },
    valeurs: {
      ...PROFIL_GAZON_COMMUN,
      tonte_ecart_min_jours: 2,
      tonte_frequence_par_mois: [0.0, 0.0, 2.5, 2.5, 5.0, 5.0, 3.0, 3.0, 5.0, 5.0, 1.5, 0.0],
      tonte_hauteur_par_mois: [4.0, 4.0, 4.5, 4.0, 4.0, 4.5, 5.0, 5.0, 4.0, 4.0, 4.0, 4.0],
      arrosage_sensibilite_pluie: 1.0,
      rafraichissement_temperature: 32, rafraichissement_dose: 3.0,
    },
  },
  {
    cle: "jeu", titre: "Gazon de jeu", titreCourt: "Jeu", resume: "Résiste au passage", icone: "mdi:soccer",
    phrase: "Un peu plus haut pour encaisser le piétinement, arrosage plus prudent pour rester dense et résistant.",
    choix: { tondeuse_creneaux_depart: "ideal_acceptable" },
    valeurs: {
      ...PROFIL_GAZON_COMMUN,
      tonte_ecart_min_jours: 2,
      tonte_frequence_par_mois: [0.0, 0.0, 2.5, 2.5, 5.0, 5.0, 3.0, 3.0, 5.0, 5.0, 1.5, 0.0],
      tonte_hauteur_par_mois: [4.5, 4.5, 5.0, 4.5, 4.5, 5.0, 5.5, 5.5, 4.5, 4.5, 4.5, 4.5],
      arrosage_sensibilite_pluie: 1.25,
      rafraichissement_temperature: 32, rafraichissement_dose: 3.0,
    },
  },
  {
    cle: "rustique", titre: "Gazon rustique, économe en eau", titreCourt: "Rustique", resume: "Économe en eau", icone: "mdi:cactus",
    phrase: "Tonte plus haute et plus espacée, arrosage réduit : un gazon robuste qui se contente de peu.",
    choix: { tondeuse_creneaux_depart: "ideal_acceptable" },
    valeurs: {
      ...PROFIL_GAZON_COMMUN,
      tonte_ecart_min_jours: 4,
      tonte_frequence_par_mois: [0.0, 0.0, 1.5, 1.5, 3.0, 3.0, 2.0, 2.0, 3.0, 3.0, 1.0, 0.0],
      tonte_hauteur_par_mois: [5.5, 5.5, 6.0, 6.0, 6.5, 6.5, 7.0, 7.0, 6.0, 6.0, 5.5, 5.5],
      arrosage_sensibilite_pluie: 0.75,
      rafraichissement_temperature: 35, rafraichissement_dose: 2.0,
    },
  },
];

const ICONES_UNITE = {
  "km/h": "mdi:weather-windy",
  "°C": "mdi:thermometer",
  "%": "mdi:water-percent",
  jours: "mdi:calendar-range",
  tontes: "mdi:robot-mower-outline",
  coupes: "mdi:content-cut",
  cm: "mdi:ruler",
  mm: "mdi:water",
  "par jour": "mdi:repeat",
  "par semaine": "mdi:calendar-sync",
  h: "mdi:timer-sand",
  "cm/jour": "mdi:sprout",
  "×": "mdi:arrow-expand-vertical",
};

function iconeDe(r) {
  if (r.genre === "heure") return "mdi:clock-outline";
  if (r.genre === "duree") return "mdi:timer-sand";
  if (r.genre === "jour") return "mdi:calendar-arrow-right";
  if (r.genre === "table_mois") return "mdi:calendar-month-outline";
  return ICONES_UNITE[r.unite] || "mdi:tune-variant";
}

// ─── Accueil : la base de contrôle ───────────────────────────────────────────────────────
// Reprend TOUT ce que montre la carte Lovelace (dépôt lovelace-gazon-intelligent-card,
// src/gazon-intelligent-card.js), dans le style de cette page. Ses règles d'affichage sont
// reprises avec leurs raisons : l'orange est une ALERTE rare, un arrosage bloqué se lit sur l'ÉTAT
// « Bloqué »/« Retenu » (le motif peut traîner), et la tonte a DEUX axes, gazon et machine, jamais
// fusionnés. Les identifiants d'entité arrivent du serveur (`entites`, `zones`, `pompe`, `meteo`).

const ONGLETS_ACCUEIL = [
  { cle: "apercu", titre: "Aperçu", icone: "mdi:view-dashboard-outline" },
  { cle: "arrosage", titre: "Arrosage", icone: "mdi:sprinkler-variant" },
  { cle: "tonte", titre: "Tonte", icone: "mdi:robot-mower" },
  { cle: "gazon", titre: "Gazon", icone: "mdi:grass" },
  { cle: "meteo", titre: "Météo", icone: "mdi:weather-partly-cloudy" },
  { cle: "produits", titre: "Produits", icone: "mdi:flask-outline" },
];

// ─── Onglet Météo (0.94.0) ──────────────────────────────────────────────────────────────
// Les entrées viennent du serveur (`sources`, `appareils`) : rôle, entité branchée, appareil.

const GROUPES_METEO = { meteo: "Prévisions", air: "L'air du jardin", pluie: "La pluie", sol: "Le sol et l'arrosage" };

const SOURCES_ET0 = {
  capteur: "lue sur le capteur d'évaporation",
  fallback_pm_location: "calculée par l'intégration (Penman-Monteith, position de la maison)",
  fallback_pm: "calculée par l'intégration (Penman-Monteith)",
};

const DIRECTIONS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
const directionFr = (deg) => {
  const n = nombreOuNul(deg);
  return n === null ? null : DIRECTIONS[Math.round((((n % 360) + 360) % 360) / 22.5) % 16];
};

const NIVEAUX_RISQUE = { low: "faible", faible: "faible", moderate: "modéré", medium: "modéré", modere: "modéré", high: "élevé", eleve: "élevé", critical: "critique", critique: "critique", severe: "sévère", vigilance: "vigilance", normal: "normal", aucun: "aucun", none: "aucun" };

// « 7 j 15 h », « 3 h », « 25 min » : le temps écoulé depuis un évènement.
function ageFr(minutes) {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m}\u00a0min`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}\u00a0h`;
  const j = Math.floor(h / 24);
  return h % 24 ? `${j}\u00a0j ${h % 24}\u00a0h` : `${j}\u00a0j`;
}

// « Aujourd'hui », « Demain », puis « Vendredi 20 » : court, pour une liste de jours.
function jourCourt(brut, aujourdHui, fuseau) {
  const j = jourDe(brut, fuseau);
  if (!j) return "—";
  const n = ecartJours(aujourdHui, j);
  if (n >= -1 && n <= 1) return majuscule(dateHumaine(brut, aujourdHui, fuseau));
  return majuscule(jourPlus(j, 0, { weekday: "long", day: "numeric" }));
}

// « il y a 3 min », « il y a 2 h », « il y a 4 j » : l'âge d'une mesure, lisible d'un coup d'œil.
function ilYA(brut, maintenant = Date.now()) {
  const t = brut instanceof Date ? brut.getTime() : Date.parse(brut);
  if (!Number.isFinite(t)) return "";
  const minutes = Math.max(0, Math.round((maintenant - t) / 60000));
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes}\u00a0min`;
  const heures = Math.round(minutes / 60);
  if (heures < 48) return `il y a ${heures}\u00a0h`;
  return `il y a ${Math.round(heures / 24)}\u00a0j`;
}

const ETATS_SANS_VALEUR = new Set(["", "unavailable", "unknown", "none"]);

// La condition d'une entité météo : son état connu, sinon « Météo en attente » quand elle ne répond
// pas (jamais « Unavailable » en toutes lettres), sinon l'état lui-même lisible.
function conditionActuelle(etat) {
  const brut = String(etat ?? "");
  if (METEOS[brut]) return METEOS[brut];
  if (ETATS_SANS_VALEUR.has(brut.toLowerCase())) return ["mdi:weather-cloudy-clock", "Météo en attente"];
  return ["mdi:weather-cloudy-alert", majuscule(brut.replace(/[-_]/g, " "))];
}

// La valeur d'une entité, avec son unité, telle qu'on la lirait sur l'appareil.
function valeurEtat(etat) {
  if (!etat) return "—";
  const brut = String(etat.state ?? "");
  if (ETATS_SANS_VALEUR.has(brut.toLowerCase())) return brut.toLowerCase() === "unavailable" ? "indisponible" : "inconnue";
  const a = etat.attributes || {};
  const domaine = String(etat.entity_id || "").split(".")[0];
  if (domaine === "binary_sensor") return brut === "on" ? "oui" : brut === "off" ? "non" : brut;
  // Un état météo (« sunny »), celui de l'entité météo comme celui d'un capteur de station.
  if (METEOS[brut]) return METEOS[brut][1];
  if (domaine === "weather") return majuscule(brut.replace(/[-_]/g, " "));
  if (a.device_class === "timestamp") return ilYA(brut) || brut;
  const n = nombreOuNul(brut);
  if (n !== null && /^-?\d+([.,]\d+)?$/.test(brut.trim())) {
    const decimales = Math.abs(n) >= 10 ? 1 : 2;
    const unite = a.unit_of_measurement ? `\u00a0${a.unit_of_measurement}` : "";
    return `${nombreFr(n, decimales)}${unite}`;
  }
  return majuscule(brut.replace(/_/g, " "));
}

// « Station Météo - Jardin Température » → « Température » : le nom sans celui de l'appareil.
function nomCourt(nom, appareil) {
  const n = String(nom || "");
  const a = String(appareil || "");
  if (a && n.toLowerCase().startsWith(a.toLowerCase())) {
    const reste = n.slice(a.length).replace(/^[\s\-–:·]+/, "");
    if (reste) return majuscule(reste);
  }
  return n;
}

const COULEURS_ZONES = ["#10b981", "#3b82f6", "#8b5cf6", "#f59e0b", "#ec4899"];

// Une ouverture de vanne plus longue ne décrit pas un arrosage mais un trou dans l'historique
// (le plan borne chaque zone à 180 min) : la carte a dessiné une barre de 144 h le 29/07/2026.
const SESSION_PLAUSIBLE_MAX_MS = 6 * 3600 * 1000;

// Alignée sur `water._TECHNICAL_WATERING_CAUSES` : hors du budget de la semaine.
const CAUSES_TECHNIQUES = ["rafraichissement_soir", "post_application"];

// Le vocabulaire RÉEL de l'assistant (assistant.py, relu le 16/09/2026) : une action
// (arrosage, traitement, tonte), ou « aucune_action » / « attente_conditions », qui se lit AVEC
// son statut (« blocked » = elle attend). La carte attendait « arroser… », jamais publié.
const ACTIONS = {
  aucune_action: { titre: "Rien à faire pour l'instant", icone: "mdi:check-circle-outline" },
  attente_conditions: { titre: "On attend de meilleures conditions", icone: "mdi:timer-sand" },
  arrosage: { titre: "Il faut arroser", attente: "L'arrosage attend", icone: "mdi:water" },
  traitement: { titre: "Un traitement demande une attention", attente: "Le traitement attend", icone: "mdi:flask-outline" },
  tonte: { titre: "La tonte est possible", attente: "La tonte attend", icone: "mdi:robot-mower" },
};

// `ASSISTANT_MOMENT_VALUES` (assistant.py) ; « none » et « attendre » ne s'affichent pas.
const MOMENTS = {
  maintenant: "maintenant", ce_matin: "ce matin", demain_matin: "demain matin",
  apres_pluie: "après la pluie", soir: "ce soir",
};

// ⚠️ Les quatre états que l'intégration émet vraiment (sensor.py), pas un vocabulaire supposé.
const ETATS_HYDRIQUES = {
  plein: "Réserve pleine", confort: "Confortable", depletion: "Réserve entamée", critique: "Critique",
};

const RISQUES = { faible: "Faible", modere: "Modéré", eleve: "Élevé", critique: "Critique" };

// `POSSIBLE_TONTE_STATUT_VALUES` (decision_models.py) : cinq valeurs.
const STATUTS_TONTE = {
  autorisee: "Autorisée", autorisee_avec_precaution: "Autorisée avec précaution",
  a_surveiller: "À surveiller", deconseillee: "Déconseillée", interdite: "Interdite",
};
// Autorisée avec précaution EST une tonte autorisée : même couleur, sinon le point clignote.
const TONS_TONTE = {
  autorisee: "ok", autorisee_avec_precaution: "ok", a_surveiller: "attention", deconseillee: "attention", interdite: "arret",
};

// Le moteur ajuste déjà le nombre de cycles de graines visé selon la météo du jour
// (guidance._ajustement_meteo_graines) sans jamais le dire ailleurs que dans l'avertissement du
// réglage : « 3 sur 4 » sans explication ressemblait à un bug (signalé le 25/09/2026).
const AJUSTEMENT_METEO_GRAINES = {
  chaud_sec: "objectif adapté à une météo chaude ou desséchante",
  humide_frais: "objectif adapté à une météo humide ou fraîche",
};

const DECLARATIONS = {
  declaree: "Tonte inscrite", deja_declaree: "Déjà inscrite aujourd'hui",
  travail_en_cours: "Pas encore : travail pas fini", travail_au_repos: "Pas de travail à inscrire",
  travail_en_pause: "Travail en pause à la base",
  travail_trop_court: "Trop court pour compter", sans_mesure: "Pas de mesure",
  desactivee: "Inscription automatique coupée", erreur: "Erreur d'inscription",
};

const FINS_DE_PASSE = {
  batterie_vide: "batterie vide", rappelee: "rappelée", retour_autonome: "rentrée toute seule",
  terminee: "travail fini", hors_coordination: "hors coordination",
};

const ETATS_INTERVENTION = {
  recommande: "Conseillé", recommended: "Conseillé", preparation: "À préparer", possible: "À préparer",
  blocked: "Bloqué", bloque: "Bloqué", unavailable: "Indisponible",
};

// États où l'intervention (le produit conseillé) n'a rien à dire : ni bandeau dans Produits, ni échéance.
const ETATS_INTERVENTION_INACTIFS = ["", "unavailable", "unknown", "non_requis", "not_required", "none"];

const SOURCES_ARROSAGE = {
  auto_irrigation: "Automatique", manual_irrigation: "Lancé à la main", zone_session: "Vanne ouverte à la main",
  rafraichissement_soir: "Rafraîchissement du soir", application_technique_auto: "Après un produit",
  manual_force: "Forcé à la main", service: "Déclaré",
};

// Le journal : la pastille dit la catégorie en un mot (et sa teinte), le titre garde le libellé complet de la source.
const PASTILLES_SOURCE = {
  auto_irrigation: ["Automatique", ""], rafraichissement_soir: ["Soir", "sol"], application_technique_auto: ["Produit", "prod"],
  manual_irrigation: ["Manuel", "eau"], zone_session: ["Manuel", "eau"], manual_force: ["Manuel", "eau"], service: ["Déclaré", "eau"],
};
const TITRES_SOURCE = { auto_irrigation: "Arrosage automatique" };

const CAUSES_ARROSAGE = {
  hydrique: "soif du sol", rafraichissement_soir: "fraîcheur du soir",
  post_application: "incorporation du produit", arret_manuel: "arrêté à la main",
};

// Conditions de `weather.*` (Home Assistant), avec un mot simple pour chacune.
const METEOS = {
  sunny: ["mdi:weather-sunny", "Ensoleillé"],
  "clear-night": ["mdi:weather-night", "Nuit claire"],
  partlycloudy: ["mdi:weather-partly-cloudy", "Éclaircies"],
  cloudy: ["mdi:weather-cloudy", "Nuageux"],
  fog: ["mdi:weather-fog", "Brouillard"],
  rainy: ["mdi:weather-rainy", "Pluie"],
  pouring: ["mdi:weather-pouring", "Averses"],
  "snowy-rainy": ["mdi:weather-snowy-rainy", "Pluie et neige"],
  snowy: ["mdi:weather-snowy", "Neige"],
  hail: ["mdi:weather-hail", "Grêle"],
  lightning: ["mdi:weather-lightning", "Orage"],
  "lightning-rainy": ["mdi:weather-lightning-rainy", "Orage et pluie"],
  windy: ["mdi:weather-windy", "Venteux"],
  "windy-variant": ["mdi:weather-windy-variant", "Venteux"],
  exceptional: ["mdi:alert-circle-outline", "Exceptionnel"],
};

// Les modes du sélecteur « Mode du gazon », expliqués simplement.
// Volontairement sobres : le détail de chaque mode vit dans le moteur, pas ici.
const MODES = {
  Normal: "L'entretien de tous les jours.",
  Semis: "Semis sur terrain nu après un travail complet du sol : les graines sont arrosées plusieurs fois par jour et la tondeuse attend.",
  Sursemis: "Sursemis dans un gazon en place, scarification incluse : les graines sont arrosées souvent, puis la tonte reprend progressivement après la levée.",
  Traitement: "Un traitement vient d'être appliqué au gazon.",
  Fertilisation: "Un engrais vient d'être appliqué.",
  Biostimulant: "Un biostimulant vient d'être appliqué.",
  "Agent Mouillant": "Un agent mouillant vient d'être appliqué.",
  Scarification: "Le gazon vient d'être scarifié sans semis ni sursemis.",
  Hivernage: "Le gazon se repose pour l'hiver.",
};

const ICONES_MODES = {
  Normal: "mdi:grass",
  Semis: "mdi:seed-outline",
  Sursemis: "mdi:sprout-outline",
  Traitement: "mdi:shield-outline",
  Fertilisation: "mdi:flask-outline",
  Biostimulant: "mdi:leaf-circle-outline",
  "Agent Mouillant": "mdi:water-plus-outline",
  Scarification: "mdi:rake",
  Hivernage: "mdi:snowflake",
};

// ─── Petits outils ───────────────────────────────────────────────────────────────────────

function esc(texte) {
  return String(texte ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function decimalesDe(x) {
  const s = String(x);
  const i = s.indexOf(".");
  return i < 0 ? 0 : s.length - i - 1;
}

function nombreFr(x, decimales = 2) {
  return Number(x).toLocaleString("fr-FR", { maximumFractionDigits: decimales });
}

const deuxChiffres = (n) => String(n).padStart(2, "0");

function heureFr(minutes) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${Math.floor(m / 60)}\u00a0h\u00a0${deuxChiffres(m % 60)}`;
}

function heurePourChamp(minutes) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function minuteDepuisChamp(texte) {
  const morceaux = String(texte || "").match(/^(\d{2}):(\d{2})$/);
  if (!morceaux) return null;
  const heure = Number(morceaux[1]);
  const minute = Number(morceaux[2]);
  return heure < 24 && minute < 60 ? heure * 60 + minute : null;
}

function dureeFr(minutes) {
  // Certains d\u00e9lais (garage de la tondeuse) se r\u00e8glent au quart de minute : arrondir \u00e0 la
  // minute effacerait ces secondes plut\u00f4t que de les afficher.
  const secondesTotales = Math.round(minutes * 60);
  const m = Math.floor(secondesTotales / 60);
  const s = secondesTotales % 60;
  if (m < 60) {
    if (!s) return `${m}\u00a0min`;
    return m ? `${m}\u00a0min\u00a0${s}\u00a0s` : `${s}\u00a0s`;
  }
  const h = Math.floor(m / 60);
  const reste = m % 60;
  return reste ? `${h}\u00a0h\u00a0${deuxChiffres(reste)}` : `${h}\u00a0h`;
}

// Une durée réglée en SECONDES : « 0 s », « 45 s », puis « 1 min », « 2 min », « 1 min 30 s ».
function secondesFr(secondes) {
  if (secondes === undefined || secondes === null || Number.isNaN(secondes)) return "—";
  return secondes < 60 ? `${Math.round(secondes)}\u00a0s` : dureeFr(secondes / 60);
}

const UNITES_AU_PLURIEL = new Set(["jours", "tontes", "coupes"]);

function uniteAccordee(unite, valeur) {
  return UNITES_AU_PLURIEL.has(unite) && Math.abs(valeur) < 2 ? unite.slice(0, -1) : unite;
}

// Une durée comptée à partir du coucher du soleil : positive = avant, négative = après.
const REGLAGES_RELATIFS_AU_COUCHER = new Set(["tonte_soir_ideal_fin_avant_coucher"]);

function relatifAuCoucherFr(v) {
  if (v > 0) return `${dureeFr(v)} avant le coucher`;
  if (v < 0) return `${dureeFr(-v)} après le coucher`;
  return "au coucher";
}

// Minutes après le coucher où finit le soir (et où commence la nuit) : MÊME règle que le moteur
// (`decision_mowing._fin_du_soir_apres_coucher`) — le réglage « après le coucher », sauf si la
// fin de l'idéal du soir tombe plus tard.
function finDuSoirApresCoucher(v) {
  return Math.max(v.tonte_soir_apres_coucher, -v.tonte_soir_ideal_fin_avant_coucher);
}

function valeurFr(r, v) {
  if (v === undefined || v === null || Number.isNaN(v)) return "—";
  if (r.genre === "heure") return heureFr(v);
  if (r.genre === "duree" && REGLAGES_RELATIFS_AU_COUCHER.has(r.cle)) return relatifAuCoucherFr(v);
  if (r.genre === "duree") return dureeFr(v);
  if (r.genre === "jour") return `jour ${Math.round(v)}`;
  if (r.unite === "s") return secondesFr(v);
  const n = nombreFr(v, Math.max(decimalesDe(r.pas), 0));
  if (r.unite === "×") return `${n}\u00a0×`;
  return r.unite ? `${n}\u00a0${uniteAccordee(r.unite, v)}` : n;
}

// Espace INSÉCABLE avant l'unité : « 10 h 00 » ou « 5,3 mm » ne se coupent pas en fin de ligne.
const cmFr = (x) => `${nombreFr(x, 1)}\u00a0cm`;
const mmFr = (x) => `${nombreFr(x, 1)}\u00a0mm`;
const ordinal = (n) => (n === 1 ? "1ʳᵉ" : `${n}ᵉ`);
const ordinalM = (n) => (n === 1 ? "1ᵉʳ" : `${n}ᵉ`);

// Échelle à DEUX pas (délais du volet : 1, 2, 3… secondes, puis 1 min, 2 min…) : de `minimum` à `seuil` la valeur
// avance de `pas`, au-delà de `pas_haut`. Le curseur travaille alors en POSITIONS (0 … total), pas en valeurs.
function echelleDe(r) {
  if (!r || !(r.pas_haut > 0)) return null;
  const bas = Math.round((r.seuil - r.minimum) / r.pas);
  return { bas, total: bas + Math.round((r.maximum - r.seuil) / r.pas_haut) };
}

function valeurDePosition(r, p) {
  const e = echelleDe(r);
  const q = Math.min(e.total, Math.max(0, Math.round(p)));
  return q <= e.bas ? r.minimum + q * r.pas : r.seuil + (q - e.bas) * r.pas_haut;
}

function positionDeValeur(r, v) {
  const e = echelleDe(r);
  const p = v <= r.seuil ? Math.floor((v - r.minimum) / r.pas + 0.5) : e.bas + Math.floor((v - r.seuil) / r.pas_haut + 0.5);
  return Math.min(e.total, Math.max(0, p));
}

function caler(r, v) {
  if (echelleDe(r)) return valeurDePosition(r, positionDeValeur(r, Math.min(r.maximum, Math.max(r.minimum, v))));
  const d = Math.max(decimalesDe(r.pas), decimalesDe(r.minimum));
  const crans = Math.round((v - r.minimum) / r.pas);
  const x = Number((r.minimum + crans * r.pas).toFixed(d));
  return Math.min(r.maximum, Math.max(r.minimum, x));
}

// Le cran voisin (+1 / −1) : un seul pas du curseur, quelle que soit l'échelle.
function voisine(r, v, sens) {
  if (echelleDe(r)) return valeurDePosition(r, positionDeValeur(r, v) + sens);
  return caler(r, v + sens * r.pas);
}

// Les attributs d'un curseur : en positions pour une échelle à deux pas, en valeurs sinon.
function attributsCurseur(r, v) {
  const e = echelleDe(r);
  if (!e) return { min: r.minimum, max: r.maximum, step: r.pas, valeur: v, rempli: pourcent(v, r.minimum, r.maximum) };
  const p = positionDeValeur(r, v);
  return { min: 0, max: e.total, step: 1, valeur: p, rempli: pourcent(p, 0, e.total) };
}

function positionConseil(r, d) {
  const e = echelleDe(r);
  return e ? pourcent(positionDeValeur(r, d), 0, e.total) : pourcent(d, r.minimum, r.maximum);
}

function egal(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => egal(x, b[i]));
  }
  return typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 : a === b;
}

const copie = (v) => (Array.isArray(v) ? [...v] : v);
const pourcent = (x, min, max) => Math.min(100, Math.max(0, ((x - min) / (max - min)) * 100));

function partiesLocales(date, fuseau) {
  const format = new Intl.DateTimeFormat("fr-FR", {
    timeZone: fuseau || undefined,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const p = {};
  for (const part of format.formatToParts(date)) p[part.type] = part.value;
  return {
    annee: Number(p.year), mois: Number(p.month), jour: Number(p.day),
    minute: (Number(p.hour) % 24) * 60 + Number(p.minute),
  };
}

// Un instant ISO publié par l'intégration, en français et dans le fuseau de Home Assistant :
// « aujourd'hui à 20 h 02 » ou « le 02/10 à 16 h 08 ». Chaîne vide si l'instant est illisible.
function instantFr(iso, fuseau, maintenant = new Date()) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return "";
  const p = partiesLocales(d, fuseau);
  const n = partiesLocales(maintenant, fuseau);
  const memeJour = p.annee === n.annee && p.mois === n.mois && p.jour === n.jour;
  const jour = memeJour ? "aujourd'hui" : `le ${String(p.jour).padStart(2, "0")}/${String(p.mois).padStart(2, "0")}`;
  return `${jour} à ${heureFr(p.minute)}`;
}

function jourPlus(base, jours, options = { weekday: "short", day: "numeric", month: "short" }) {
  const d = new Date(Date.UTC(base.annee, base.mois - 1, base.jour + jours));
  return d.toLocaleDateString("fr-FR", { timeZone: "UTC", ...options });
}

// Jour calendaire d'une valeur de l'intégration : « 2026-09-18 », « 18/09/2026 » ou un instant ISO
// (lu dans le fuseau de Home Assistant). Rend {annee, mois, jour} ou null.
function jourDe(brut, fuseau) {
  if (brut === undefined || brut === null || brut === "") return null;
  const s = String(brut).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return { annee: Number(m[1]), mois: Number(m[2]), jour: Number(m[3]) };
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return { annee: Number(m[3]), mois: Number(m[2]), jour: Number(m[1]) };
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const p = partiesLocales(d, fuseau);
  return { annee: p.annee, mois: p.mois, jour: p.jour };
}

// En JOURS CALENDAIRES : un jour de changement d'heure dure 23 ou 25 h (piège vu sur la carte).
function ecartJours(de, a) {
  return Math.round((Date.UTC(a.annee, a.mois - 1, a.jour) - Date.UTC(de.annee, de.mois - 1, de.jour)) / 86400000);
}

function dateHumaine(brut, aujourdHui, fuseau) {
  const j = jourDe(brut, fuseau);
  if (!j) return "—";
  const n = ecartJours(aujourdHui, j);
  if (n === 0) return "aujourd'hui";
  if (n === 1) return "demain";
  if (n === -1) return "hier";
  if (n === 2) return "après-demain";
  return jourPlus(j, 0, { weekday: "long", day: "numeric", month: "long" });
}

function isoDuJour(j) {
  return `${j.annee}-${deuxChiffres(j.mois)}-${deuxChiffres(j.jour)}`;
}

const majuscule = (t) => {
  const s = String(t ?? "").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
};
const minuscule = (t) => {
  const s = String(t ?? "").trim();
  return s ? s.charAt(0).toLowerCase() + s.slice(1) : "";
};
// Première phrase d'un motif. Coupe sur un point SUIVI D'UNE ESPACE : « 32.0 °C » reste entier.
const premierePhrase = (t) => String(t ?? "").split(/\.\s/)[0].replace(/\.$/, "").trim();
const nombreOuNul = (v) => {
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : null;
};
const libelleDe = (table, cle) => table[cle] || majuscule(String(cle ?? "").replace(/_/g, " ")) || "—";

// Chronomètre « 12:05 » (minutes:secondes), ou « 1 h 12 » au-delà d'une heure.
function chronoFr(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}\u00a0h\u00a0${deuxChiffres(m)}` : `${deuxChiffres(m)}:${deuxChiffres(s)}`;
}

// « 22 min 30 » : une durée d'arrosage à la seconde près, comme le moteur l'écrit.
function dureeSecondesFr(secondes) {
  const s = Math.max(0, Math.round(secondes));
  const reste = s % 60;
  if (!reste || s >= 3600) return dureeFr(s / 60);
  const m = Math.floor(s / 60);
  return m ? `${m} min ${deuxChiffres(reste)}` : `${reste} s`;
}

// Formes d'erreur de Home Assistant : refus `{ code, message }`, connexion perdue
// `{ error: { code, message } }`.
function erreurLisible(e) {
  if (!e) return "erreur inconnue";
  // Une connexion déjà fermée au moment du clic rejette avec le nombre 3, tout seul.
  if (e === 3) return "la connexion avec Home Assistant est perdue";
  return e.message || e.error?.message || e.code || String(e);
}

// ─── Le plan d'arrosage, construit comme le moteur ───────────────────────────────────────
// Copie de `build_watering_plan` et de `WateringPlan.zone_for_passage` (watering_plan.py) :
// chaque zone reçoit la dose entière, sa durée est arrondie à la demi-minute (entre 30 s et
// 3 h), puis partagée entre les passages. `tests/test_panneau_plan.py` la compare au moteur.

const DUREE_ZONE_MIN_MIN = 0.5;
const DUREE_ZONE_MAX_MIN = 180;
const PAS_DUREE_ZONE_MIN = 0.5;

// Le `round()` de Python : une moitié exacte va vers le nombre pair.
function arrondiPython(x) {
  const bas = Math.floor(x);
  const reste = x - bas;
  if (reste !== 0.5) return reste > 0.5 ? bas + 1 : bas;
  return bas % 2 === 0 ? bas : bas + 1;
}

// `zones` : [{ …, debit }] dans l'ordre du moteur. `null` sans dose ou sans zone utilisable.
function planArrosage(mm, zones, passages = 1, pauseS = 0) {
  if (!(mm > 0)) return null;
  const retenues = [];
  for (const z of zones) {
    if (!(z.debit > 0)) continue;
    const brute = (mm / z.debit) * 60.0;
    if (!(brute > 0)) continue;
    const arrondie = Math.min(DUREE_ZONE_MAX_MIN, Math.max(DUREE_ZONE_MIN_MIN, arrondiPython(brute / PAS_DUREE_ZONE_MIN) * PAS_DUREE_ZONE_MIN));
    const secondes = arrondiPython(arrondie * 60.0);
    if (secondes > 0) retenues.push({ ...z, secondes });
  }
  return retenues.length ? planDepuisZones(retenues, passages, pauseS) : null;
}

// Les étapes dans l'ordre : chaque passage fait toutes les zones, une pause sépare deux passages.
function planDepuisZones(zones, passages, pauseS) {
  const n = Math.max(1, Math.floor(Number(passages)) || 1);
  const pause = n > 1 ? Math.max(0, Math.floor(Number(pauseS)) || 0) : 0;
  const etapes = [];
  for (let p = 1; p <= n; p++) {
    for (const z of zones) {
      const secondes = Math.floor(z.secondes / n) + (p <= z.secondes % n ? 1 : 0);
      if (secondes > 0) etapes.push({ genre: "zone", passage: p, zone: z, secondes });
    }
    if (p < n && pause > 0) etapes.push({ genre: "pause", passage: p, secondes: pause });
  }
  const eauS = zones.reduce((s, z) => s + z.secondes, 0);
  return { zones, passages: n, pauseS: pause, etapes, eauS, totalS: eauS + pause * (n - 1) };
}

// ─── Le moteur en miniature (pour les dessins) ───────────────────────────────────────────

function classeTonte(min, v, soleil) {
  const nuit = soleil
    ? min < soleil.lever || min >= soleil.coucher + finDuSoirApresCoucher(v)
    : min < 7 * 60 || min >= 22 * 60;
  if (nuit) return "nuit";
  if (min < v.tonte_fenetre_ideale_debut) return "tot";
  if (min < v.tonte_fenetre_ideale_fin) return "ideal";
  const soirDebut = soleil ? soleil.coucher - v.tonte_soir_avant_coucher : 17 * 60;
  const soirFin = soleil ? soleil.coucher + finDuSoirApresCoucher(v) : 19 * 60;
  if (min >= soirDebut && min < soirFin) {
    // Comme le moteur : le créneau idéal du soir vit DANS la fenêtre acceptable, jamais au-delà.
    if (soleil
      && min >= soleil.coucher - v.tonte_soir_ideal_debut_avant_coucher
      && min < soleil.coucher - v.tonte_soir_ideal_fin_avant_coucher) return "ideal";
    return "possible";
  }
  if (min < 22 * 60) return "eviter";
  return "nuit";
}

function classeMatin(min, v) {
  if (min < v.arrosage_ouverture) return "tot";
  if (min < v.arrosage_fin_optimale) return "ideal";
  if (min < v.arrosage_fin_acceptable) return "possible";
  return "tard";
}

const PLAFOND_GRAINES_CERTAINS_JOURS = 16 * 60;

function classeGraines(min, v) {
  if (min < v.graines_fenetre_debut) return "tot";
  if (min >= v.graines_fenetre_fin) return "soir";
  if (min >= PLAFOND_GRAINES_CERTAINS_JOURS) return "parfois";
  return "ouvert";
}

function repartirCreneauxGraines(v, cycles, minimum = 120) {
  const nombre = Math.max(1, Math.floor(Number(cycles)) || 1);
  const debut = Math.floor(Number(v.graines_fenetre_debut));
  const fin = Math.floor(Number(v.graines_fenetre_fin));
  if (!Number.isFinite(debut) || !Number.isFinite(fin) || nombre === 1) return [debut];
  const dernier = Math.max(fin - 60, debut + Math.max(1, minimum) * (nombre - 1));
  if (dernier >= fin) {
    return Array.from({ length: nombre }, (_, i) => debut + i * Math.max(1, minimum))
      .filter((minute) => minute < fin);
  }
  return Array.from(
    { length: nombre },
    (_, i) => debut + Math.round(i * (dernier - debut) / (nombre - 1)),
  );
}

// Range les étiquettes d'une frise : une étiquette près d'un bord s'aligne sur son repère au lieu
// de déborder, et deux étiquettes qui se toucheraient passent sur deux rangées. La largeur d'une
// étiquette est ESTIMÉE (12 px, demi-gras ≈ 6,8 px par caractère) : sans mesure, rien ne bouge
// après l'affichage.
function rangerEtiquettes(items, largeurPx) {
  const finsDeRangee = [];
  for (const it of [...items].sort((a, b) => a.p - b.p)) {
    const largeur = 16 + (it.icone ? 19 : 0) + String(it.texte).length * 6.8;
    const x = (it.p / 100) * largeurPx;
    let gauche = x - largeur / 2;
    it.cote = "";
    if (gauche < 0) {
      it.cote = "gauche";
      gauche = x;
    } else if (x + largeur / 2 > largeurPx) {
      it.cote = "droite";
      gauche = x - largeur;
    }
    let rang = finsDeRangee.findIndex((fin) => gauche >= fin + 6);
    if (rang < 0) {
      rang = finsDeRangee.length;
      finsDeRangee.push(0);
    }
    finsDeRangee[rang] = gauche + largeur;
    it.rang = rang;
  }
  return finsDeRangee.length;
}

function segmenter(classer, debut, fin) {
  const segments = [];
  for (let m = debut; m < fin; m += 1) {
    const c = classer(m);
    const dernier = segments[segments.length - 1];
    if (dernier && dernier.classe === c) dernier.fin = m + 1;
    else segments.push({ classe: c, debut: m, fin: m + 1 });
  }
  return segments;
}

function joursAvantPremiereCoupe(v) {
  const hauteur = v.sursemis_premiere_coupe * v.sursemis_lame;
  return v.sursemis_levee + Math.ceil(Number((hauteur / v.sursemis_pousse_plantules).toFixed(6)));
}

function etapesGraines(v) {
  return [
    { nom: "Germination", de: 0, a: v.graines_fin_germination, teinte: "germe", icone: "mdi:seed-outline", phrase: "la graine se réveille" },
    { nom: "Enracinement", de: v.graines_fin_germination + 1, a: v.graines_fin_enracinement, teinte: "racine", icone: "mdi:sprout-outline", phrase: "les racines descendent" },
    { nom: "Reprise", de: v.graines_fin_enracinement + 1, a: v.graines_fin_reprise, teinte: "pousse", icone: "mdi:sprout", phrase: "le jeune gazon se renforce" },
    { nom: "Stabilisation", de: v.graines_fin_reprise + 1, a: v.graines_duree - 1, teinte: "gazon", icone: "mdi:grass", phrase: "il devient un vrai gazon" },
  ];
}

// ─── Changer une entrée (0.95.0) ─────────────────────────────────────────────────────────
// Les mêmes règles que `sources.refus` (un test les compare), sur la ligne `sources` du serveur :
// le domaine, une unité que le moteur lit ou convertit, jamais une température pour la rosée.
// Le serveur revérifie tout, et refuse en plus ce qui vient de Gazon Intelligent.

function entreeAcceptee(source, entityId, attributs = {}, etat = undefined) {
  if (String(entityId).split(".")[0] !== source.domaine) return false;
  const bas = (v) => String(v ?? "").trim().toLowerCase();
  const unite = bas(attributs.unit_of_measurement);
  const genre = bas(attributs.device_class);
  const unites = (source.unites || []).map(bas);
  if ((source.unites_refusees || []).map(bas).includes(unite)) return false;
  if ((source.classes_refusees || []).includes(genre)) return false;
  if (genre && (source.classes || []).length && !source.classes.includes(genre)) return false;
  if ((source.classes_etat_refusees || []).includes(bas(attributs.state_class))) return false;
  if (!unite ? !(source.sans_unite || !unites.length) : unites.length && !unites.includes(unite)) return false;
  // Conversion stricte, comme `float()` : « 3 mm » ou « Pas de pluie » ne sont pas des nombres.
  const valeur = String(etat ?? "").trim();
  if (source.numerique && !ETATS_SANS_VALEUR.has(valeur.toLowerCase()) && Number.isNaN(Number(valeur))) return false;
  const nom = (t) => sansAccents(t).replace(/-/g, " ").trim().split(/\s+/).join("_");
  const [nomEntite, nomAffiche] = [nom(entityId), nom(attributs.friendly_name)];
  const annonce = (source.indices || []).some((i) => nomEntite.includes(i) || nomAffiche.includes(i));
  if (source.exige_indice && !annonce) return false;
  if (source.indice_sans_classe && !genre && !annonce) return false;
  const mots = new Set([...nomEntite.split(/[._]/), ...nomAffiche.split("_")]);
  return !(source.noms_refuses || []).some((m) => mots.has(m));
}

// Ce que le moteur ignore quoi qu'il arrive (`sources.interdit`) : un point de rosée pour la rosée.
function lectureInterdite(source, attributs = {}) {
  const bas = (v) => String(v ?? "").trim().toLowerCase();
  return (source?.unites_refusees || []).map(bas).includes(bas(attributs.unit_of_measurement))
    || (source?.classes_refusees || []).includes(bas(attributs.device_class));
}

// Les entités qui peuvent tenir le rôle : celles des appareils déjà branchés d'abord, celles dont
// le nom annonce le rôle ensuite, puis les autres, par nom.
function candidatsEntree(source, etats, { propres = new Set(), appareils = new Map() } = {}) {
  const liste = [];
  for (const [id, etat] of Object.entries(etats || {})) {
    if (propres.has(id) || id.split(".")[1]?.startsWith("gazon_intelligent_")) continue;
    if (!entreeAcceptee(source, id, etat?.attributes || {}, etat?.state)) continue;
    const appareilBrut = appareils.get(id);
    const appareil = typeof appareilBrut === "string" ? appareilBrut : appareilBrut?.nom || null;
    liste.push({
      id,
      nom: String(etat?.attributes?.friendly_name || id),
      appareil,
      stationPersonnelle: Boolean(appareilBrut && typeof appareilBrut === "object" && appareilBrut.stationPersonnelle),
      indice: (source.indices || []).some((i) => `${id} ${etat?.attributes?.friendly_name || ""}`.toLowerCase().includes(i)),
    });
  }
  const rang = (c) => (c.stationPersonnelle ? 0 : c.appareil ? 2 : 4) + (c.indice ? 0 : 1);
  return liste.sort((a, b) => rang(a) - rang(b) || a.nom.localeCompare(b.nom, "fr"));
}

const sansAccents = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Au-delà, la liste se parcourt mal : la recherche prend le relais.
const CANDIDATS_MONTRES = 60;

// ─── Validation (même règles que `reglages.valider`, le serveur revérifie) ─────────────

function surLePas(r, x) {
  if (echelleDe(r)) return Math.abs(valeurDePosition(r, positionDeValeur(r, x)) - x) < 1e-6;
  const crans = (x - r.minimum) / r.pas;
  return Math.abs(crans - Math.round(crans)) < 1e-6;
}

function valider(registre, valeurs) {
  const erreurs = {};
  const fr = (x) => nombreFr(x, 3);
  for (const r of registre.reglages) {
    const v = valeurs[r.cle];
    if (r.genre === "interrupteur") {
      if (typeof v !== "boolean") erreurs[r.cle] = "Sélectionner activé ou désactivé.";
      continue;
    }
    const nombres = r.genre === "table_mois" ? (Array.isArray(v) && v.length === 12 ? v : null) : [v];
    if (!nombres || !nombres.every((x) => typeof x === "number" && Number.isFinite(x))) {
      erreurs[r.cle] = r.genre === "table_mois" ? "Il faut un nombre pour chaque mois." : "Il faut un nombre.";
    } else if (!nombres.every((x) => x >= r.minimum && x <= r.maximum)) {
      erreurs[r.cle] = `Sélectionner une valeur entre ${fr(r.minimum)} et ${fr(r.maximum)}.`;
    } else if (!nombres.every((x) => surLePas(r, x))) {
      erreurs[r.cle] = echelleDe(r)
        ? `Jusqu'à ${fr(r.seuil)}, la valeur avance de ${fr(r.pas)} en ${fr(r.pas)} ; au-delà, de ${fr(r.pas_haut)} en ${fr(r.pas_haut)}.`
        : `La valeur avance de ${fr(r.pas)} en ${fr(r.pas)}.`;
    }
  }
  const affichees = { ...erreurs };
  for (const c of registre.contraintes) {
    if (erreurs[c.gauche] || erreurs[c.droite]) continue;
    const g = valeurs[c.gauche];
    const d = valeurs[c.droite];
    if (g > d || (c.stricte && egal(g, d))) {
      erreurs[c.gauche] = erreurs[c.gauche] || c.message;
      // Affichée des DEUX côtés : on a souvent bougé l'autre curseur.
      affichees[c.gauche] = affichees[c.gauche] || c.message;
      affichees[c.droite] = affichees[c.droite] || c.message;
    }
  }
  return { erreurs, affichees };
}

// ─── Styles ──────────────────────────────────────────────────────────────────────────────

// ─── La police des grandes phrases et des chiffres ───────────────────────────────────────
// Barlow Condensed SemiBold, latin (accents français compris), 22 Ko, sous licence SIL Open Font
// License 1.1 : texte complet dans `OFL-barlow-condensed.txt`, à côté de ce fichier. Source :
// @fontsource/barlow-condensed 5.2.8, fichier barlow-condensed-latin-600-normal.woff2
// (SHA-256 215a93c696f442034a46fbb382958f753fda60e30490683aeea6b235fcbb2b66).
// Embarquée plutôt que chargée d'un site : Home Assistant doit marcher hors ligne, et rien ne doit
// partir vers un tiers. `@font-face` n'est pas appliqué dans un shadow DOM : on l'injecte une fois
// dans le document. Si l'injection échoue, la pile `--gz-police-aff` retombe sur la police de l'appareil.
const POLICE_CONDENSEE_BASE64 = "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";

// ─── La police du texte courant ─────────────────────────────────────────────────────────
// Barlow Regular (400), Medium (500) et SemiBold (600), latin (accents français compris), 22 Ko chacune, même
// licence SIL OFL 1.1 que la condensée : texte complet dans `OFL-barlow.txt`, à côté de ce fichier.
// Source : @fontsource/barlow 5.2.8, fichiers barlow-latin-{400,500,600}-normal.woff2. Empreintes :
//   barlow-latin-400-normal.woff2 sha256 b0a8ad37ac45f5fb22ced461576db72e44e295107aad7a9c8a7a4bad728fd03b
//   barlow-latin-500-normal.woff2 sha256 cd759df8ef9efc98fee14307b4eb5ba27f08b1f8f2f3ad2872432e25c89907a8
//   barlow-latin-600-normal.woff2 sha256 4b52ddd4836b592df0e4832b8286956883cdc651b015126bdd18f184b7f90cc3
// Le 600 sert aussi au gras (700) : une vraie graisse plutôt qu'un gras fabriqué par le navigateur. Même principe
// que la condensée : embarquée (hors ligne, rien vers un tiers), injectée une fois dans le document.
const POLICE_CORPS_400_BASE64 = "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";
const POLICE_CORPS_500_BASE64 = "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";
const POLICE_CORPS_600_BASE64 = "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";

function installerPolice() {
  if (typeof document === "undefined" || !document.head) return;
  if (document.getElementById("gazon-intelligent-police")) return;
  const style = document.createElement("style");
  style.id = "gazon-intelligent-police";
  const face = (famille, graisse, donnees) => `@font-face { font-family: "${famille}"; font-style: normal; font-weight: ${graisse}; font-display: swap;
    src: url(data:font/woff2;base64,${donnees}) format("woff2"); }`;
  style.textContent = [
    face("Barlow Condensed", "600", POLICE_CONDENSEE_BASE64),
    face("Barlow", "400", POLICE_CORPS_400_BASE64),
    face("Barlow", "500", POLICE_CORPS_500_BASE64),
    face("Barlow", "600 700", POLICE_CORPS_600_BASE64),
  ].join("\n");
  document.head.appendChild(style);
}

const STYLES = `
:host {
  display: block;
  position: relative;
  /* height: 100% seul dépend de l'ancêtre HA (ha-panel-custom / partial-panel-resolver)
     pour fournir une hauteur définie ; quand il ne le fait pas (25/09/2026, HA 2026.9.3),
     .page se dimensionne sur son propre contenu au lieu du viewport et son
     overflow-y: auto ne déclenche jamais de défilement. 100dvh fixe une hauteur
     définie indépendamment de l'ancêtre : la page défile de nouveau, sur ordinateur
     comme sur mobile. */
  height: 100dvh;
  --gz-accent: var(--gazon-accent, #10b981);
  --gz-accent-fort: #059669;
  /* La pelouse tondue du bandeau : deux verts voisins, une craie pour les traits, une police
     condensée pour les phrases et les chiffres (repli sur ce que l'appareil sait faire). */
  --gz-gazon-a: #2d6832;
  --gz-gazon-b: #357439;
  --gz-craie: #f4f7ee;
  --gz-ciel: #7cc8e8;
  --gz-soleil-peint: #f2c75c;
  --gz-encre-nuit: #0e2a38;
  --gz-police-aff: "Barlow Condensed", "Roboto Condensed", "Arial Narrow", sans-serif-condensed, var(--paper-font-headline_-_font-family, Roboto), sans-serif;
  --gz-accent-doux: color-mix(in srgb, var(--gz-accent) 14%, transparent);
  --gz-eau: #3b82f6;
  --gz-eau-doux: color-mix(in srgb, var(--gz-eau) 32%, var(--gz-carte));
  --gz-ambre: #f59e0b;
  --gz-rouge: #ef4444;
  --gz-froid: #60a5fa;
  --gz-nuit: #334155;
  --gz-germe: #eab308;
  --gz-racine: #a16207;
  --gz-pousse: #4ade80;
  --gz-produit: #8b5cf6;
  --gz-fond: var(--primary-background-color, #fafafa);
  --gz-carte: var(--ha-card-background, var(--card-background-color, #fff));
  --gz-surface: var(--secondary-background-color, #f3f4f6);
  --gz-texte: var(--primary-text-color, #111827);
  --gz-doux: var(--secondary-text-color, #6b7280);
  --gz-trait: var(--divider-color, rgba(0, 0, 0, 0.1));
  --gz-piste: color-mix(in srgb, var(--gz-texte) 12%, transparent);
  --gz-gris: color-mix(in srgb, var(--gz-texte) 16%, var(--gz-carte));
  --gz-rayon: var(--ha-card-border-radius, 20px);
  color: var(--gz-texte);
  background: var(--gz-fond);
  font-family: "Barlow", var(--ha-font-family-body, var(--mdc-typography-font-family, Roboto, -apple-system, "Segoe UI", sans-serif));
  -webkit-font-smoothing: antialiased;
}
:host([sombre]) {
  --gz-gazon-a: #1b3a20;
  --gz-gazon-b: #21452a;
  --gz-craie: #eef4e9;
  --gz-nuit: #475569;
  --gz-racine: #ca8a04;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
button { font: inherit; color: inherit; }
ha-icon { --mdc-icon-size: 20px; display: inline-flex; width: var(--mdc-icon-size); height: var(--mdc-icon-size); flex: none; }

/* La mise en page suit la largeur de la PAGE, pas celle de la fenêtre : dans Home Assistant, la
   barre latérale en prend une partie. D'où les requêtes de conteneur plutôt que @media. */
.page { height: 100%; overflow-y: auto; overscroll-behavior: contain; container: page / inline-size; }

/* ── Barre du haut ── */
.barre {
  position: sticky; top: 0; z-index: 5;
  height: var(--header-height, 56px);
  display: flex; align-items: center; gap: 4px;
  padding: 0 8px 0 4px;
  background: var(--app-header-background-color, var(--gz-fond));
  color: var(--app-header-text-color, var(--gz-texte));
  border-bottom: var(--app-header-border-bottom, 1px solid var(--gz-trait));
}
.barre h1 { margin: 0 0 0 8px; font-size: 20px; font-weight: 500; flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bouton-rond {
  width: 44px; height: 44px; border-radius: 50%; border: none; background: none;
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
  --mdc-icon-size: 24px;
}
.bouton-rond:hover { background: var(--gz-piste); }
.bouton-rond:active { background: color-mix(in srgb, var(--gz-texte) 22%, transparent); }
.choix-instance {
  font: inherit; font-size: 14px; color: inherit; background: var(--gz-surface);
  border: 1px solid var(--gz-trait); border-radius: 10px; padding: 6px 8px; max-width: 45vw;
}

/* ── Contenu ── */
/* PLEINE LARGEUR (16/09/2026) : sur un grand écran, la page prend toute la largeur et range
   ses blocs en colonnes plutôt que de s'étirer vers le bas. */
.contenu { padding: 16px 24px 120px; display: flex; flex-direction: column; gap: 16px; }
/* LA MOSAÏQUE (16/09/2026, sur demande : « adapte la taille de chaque cadre, ils sont tous à la même
   dimension »). Douze colonnes. Chaque cadre prend un COULOIR choisi pour son contenu : une jauge
   reste étroite, une frise s'étale. Sa hauteur est mesurée et convertie en rangées de 4 px, si bien
   que les cadres d'un même couloir s'empilent sans trou. Sur téléphone, tout s'empile dans l'ordre. */
.mosaique { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); grid-auto-rows: 4px; grid-auto-flow: row dense; column-gap: 16px; align-items: start; }
.mosaique > .tesselle { grid-column: 1 / -1; min-width: 0; display: flex; flex-direction: column; gap: 16px; }

.accueil {
  background: var(--gz-carte); border-radius: var(--gz-rayon);
  padding: 20px; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 16px; align-items: start;
  border: 1px solid var(--gz-trait);
}
.accueil > .puces { grid-column: 2; }
.accueil-icone {
  width: 52px; height: 52px; border-radius: 16px; flex: none;
  background: var(--gz-accent-doux); color: var(--gz-accent-fort);
  display: flex; align-items: center; justify-content: center; --mdc-icon-size: 30px;
}
:host([sombre]) .accueil-icone { color: var(--gz-accent); }
.accueil h2 { margin: 0 0 4px; font-size: 19px; font-weight: 600; text-wrap: balance; }
.accueil p { margin: 0; color: var(--gz-doux); font-size: 14.5px; line-height: 1.5; max-width: 62ch; }
.puces { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.puce {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 5px 10px; border-radius: 999px; font-size: 13px;
  background: var(--gz-surface); --mdc-icon-size: 16px;
}
.puce b { font-weight: 600; }
.puce.accent { background: var(--gz-accent-doux); }

/* ── Recherche des réglages (tous onglets confondus) ── */
.recherche-reglages {
  position: relative; display: flex; align-items: center; gap: 10px;
  background: var(--gz-carte); border: 1px solid var(--gz-trait); border-radius: var(--gz-rayon);
  padding: 10px 16px; color: var(--gz-doux); --mdc-icon-size: 20px;
}
.recherche-reglages input {
  flex: 1; min-width: 0; border: none; background: none; outline: none;
  font: inherit; font-size: 15px; color: var(--gz-texte);
}
.recherche-reglages input::placeholder { color: var(--gz-doux); }
.reg-groupe, .reg-resultats { display: flex; flex-direction: column; gap: 16px; }
.reg-groupe[hidden], .reg-resultats[hidden] { display: none; }
/* Les résultats de la recherche prennent la place de la famille ouverte (maquette) : une rangée par réglage. */
.reg-resultats { gap: 8px; }
.reg-resultats .reg-groupe-titre { font-size: 26px; margin-bottom: 6px; }
.resultat-recherche {
  display: flex; flex-direction: column; gap: 2px; width: 100%; text-align: left;
  padding: 12px 16px; border: 1px solid var(--gz-trait); border-radius: 12px; background: var(--gz-carte);
  font: inherit; color: var(--gz-texte); cursor: pointer;
}
.resultat-recherche:hover, .resultat-recherche:focus-visible { background: var(--gz-surface); border-color: var(--gz-trait-fort); }
.resultat-aide {
  font-size: 13px; color: var(--gz-doux); line-height: 1.4;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.resultat-titre { font-weight: 600; font-size: 14.5px; }
.resultat-chemin {
  display: flex; align-items: center; gap: 4px; font-size: 12.5px; color: var(--gz-doux);
  --mdc-icon-size: 14px;
}
.reg-resultats p.vide { margin: 0; font-size: 14px; color: var(--gz-doux); }

/* ── Onglets ── */
.onglets {
  display: flex; gap: 2px; overflow-x: auto; scrollbar-width: none;
  scroll-snap-type: x proximity;
  position: sticky; top: var(--header-height, 56px); z-index: 4;
  background: var(--gz-fond); margin: 0 -24px; padding: 0 24px; border-bottom: 1px solid var(--gz-trait);
}
.onglets::-webkit-scrollbar { display: none; }
.onglet {
  scroll-snap-align: start; flex: none;
  display: inline-flex; align-items: center; gap: 8px;
  padding: 12px 14px 11px; border: none; border-bottom: 3px solid transparent; margin-bottom: -1px; border-radius: 0;
  background: none; color: var(--gz-doux);
  cursor: pointer; font-size: 16px; font-weight: 500; position: relative;
  transition: color .15s, border-color .15s;
}
.onglet:hover { color: var(--gz-texte); }
.onglet:active { background: var(--gz-surface); }
.onglet[aria-selected="true"] { color: var(--gz-texte); border-bottom-color: var(--gz-accent-fort); }
:host([sombre]) .onglet[aria-selected="true"] { border-bottom-color: var(--gz-accent); }
.onglet .compteur {
  min-width: 20px; height: 20px; padding: 0 6px; border-radius: 999px;
  background: var(--gz-ambre); color: #1f2937; font-size: 12px; font-weight: 700;
  display: inline-flex; align-items: center; justify-content: center;
}

.intro-onglet { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.intro-onglet p { margin: 0; color: var(--gz-doux); font-size: 14.5px; }
.bouton-texte {
  border: none; background: none; cursor: pointer; color: var(--gz-accent-fort);
  font-weight: 600; font-size: 14px; padding: 8px 10px; border-radius: 10px;
  display: inline-flex; align-items: center; gap: 6px; --mdc-icon-size: 18px;
}
:host([sombre]) .bouton-texte { color: var(--gz-accent); }
.bouton-texte:hover { background: var(--gz-accent-doux); }
.bouton-texte:active { background: color-mix(in srgb, var(--gz-accent) 26%, transparent); }
.bouton-texte[disabled] { color: var(--gz-doux); cursor: default; background: none; }

/* ── Sections ── */
.section { background: var(--gz-carte); border-radius: var(--gz-rayon); border: 1px solid var(--gz-trait); overflow: hidden; container-type: inline-size; }
/* Une carte ÉTROITE (colonne d'un portable) : moins de graduations, noms de zone plus courts. */
@container (max-width: 440px) {
  .frise-ligne, .frise-heures { grid-template-columns: 84px minmax(0, 1fr); }
  .frise-heures .graduations span:nth-child(2n) { visibility: hidden; }
}
.section-tete { padding: 18px 20px 4px; }
.section-tete h3 { margin: 0; font-size: 18px; font-weight: 600; text-wrap: balance; }
.section-tete p { margin: 4px 0 0; color: var(--gz-doux); font-size: 14px; line-height: 1.45; max-width: 64ch; }

/* ── Groupes de l'onglet « Installation » : un repère avant chaque paquet de cartes ── */
.groupe-installation { display: flex; align-items: center; gap: 8px; padding: 10px 4px 0; --mdc-icon-size: 18px; color: var(--gz-accent-fort); }
.groupe-installation h2 { margin: 0; font: inherit; font-size: 13px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
:host([sombre]) .groupe-installation { color: var(--gz-accent); }
.dessin { padding: 12px 20px 4px; }
.lignes { display: flex; flex-direction: column; }

/* ── Une ligne de réglage ── */
.ligne { padding: 16px 20px 14px; border-top: 1px solid var(--gz-trait); position: relative; }
.ligne:first-child { border-top: none; }
.dessin + .lignes .ligne:first-child { border-top: 1px solid var(--gz-trait); margin-top: 12px; }
.ligne-tete { display: flex; gap: 12px; align-items: flex-start; }
.ligne-icone {
  width: 36px; height: 36px; border-radius: 12px; flex: none;
  display: flex; align-items: center; justify-content: center;
  background: var(--gz-surface); color: var(--gz-doux);
}
.ligne-textes { flex: 1; min-width: 0; }
.ligne-textes h4 { margin: 1px 0 3px; font-size: 16px; font-weight: 600; line-height: 1.35; }
.ligne-textes p { margin: 0; color: var(--gz-doux); font-size: 13.5px; line-height: 1.45; }
.bulle {
  flex: none; min-width: 76px; text-align: center;
  padding: 6px 12px; border-radius: 12px;
  background: var(--gz-accent-doux); color: var(--gz-texte);
  font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap;
}
.ligne.change .bulle { background: color-mix(in srgb, var(--gz-ambre) 22%, transparent); }
/* La valeur se lit au bout du curseur : la question garde toute la largeur (moins de lignes, page
   moins longue). Sur un téléphone, elle remonte à côté de la question pour laisser le curseur long. */
.ligne { --bulle: 104px; }
.bulle-haut { display: none; }
.bulle-bas { min-width: 94px; }
/* Ligne compacte (zones de débit, Installation) : la valeur reste à côté du nom, quelle que
   soit la largeur — inverse de la bascule mobile/ordinateur ci-dessus, spécificité (deux
   classes) l'emporte dans les deux cas sur .bulle-haut/.bulle-bas seules. */
.ligne-compacte .bulle-haut { display: inline-flex; min-width: 64px; font-size: 15px; padding: 4px 10px; }
.ligne-compacte .bulle-bas { display: none; }
.ligne-compacte { padding-bottom: 10px; }
.ligne-compacte .ligne-tete { align-items: center; }
.ligne-compacte .ligne-textes h4 { margin: 0; font-size: 14.5px; }
.reglette { display: flex; align-items: center; gap: 10px; margin-top: 8px; }
.pas-btn {
  width: 40px; height: 40px; border-radius: 50%; flex: none;
  border: 1px solid var(--gz-trait); background: var(--gz-surface);
  font-size: 22px; line-height: 1; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
  touch-action: manipulation; --mdc-icon-size: 20px;
}
.pas-btn:hover { border-color: var(--gz-accent); }
.pas-btn:active { background: var(--gz-accent); color: #fff; border-color: var(--gz-accent); }
.pas-btn[disabled] { opacity: .35; cursor: default; background: var(--gz-surface); color: inherit; }
.curseur-zone { position: relative; flex: 1; min-width: 0; height: 40px; }
.marque-conseil {
  position: absolute; top: 2px; width: 2px; height: 8px; border-radius: 2px;
  left: calc(14px + (100% - 28px) * var(--pos) / 100);
  background: var(--gz-doux); pointer-events: none; transform: translateX(-1px);
}
input[type="range"] {
  -webkit-appearance: none; appearance: none;
  position: absolute; inset: 0; width: 100%; height: 40px; margin: 0;
  background: transparent; cursor: pointer; touch-action: pan-y;
}
input[type="range"]::-webkit-slider-runnable-track {
  height: 8px; border-radius: 999px;
  background: linear-gradient(to right, var(--gz-accent) var(--rempli), var(--gz-piste) var(--rempli));
}
input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none; width: 28px; height: 28px; margin-top: -10px; border-radius: 50%;
  background: #fff; border: 3px solid var(--gz-accent); box-shadow: 0 1px 4px rgba(0, 0, 0, .3);
}
input[type="range"]:active::-webkit-slider-thumb { background: var(--gz-accent-doux); }
input[type="range"]::-moz-range-track { height: 8px; border-radius: 999px; background: var(--gz-piste); }
input[type="range"]::-moz-range-progress { height: 8px; border-radius: 999px; background: var(--gz-accent); }
input[type="range"]::-moz-range-thumb {
  width: 22px; height: 22px; border-radius: 50%;
  background: #fff; border: 3px solid var(--gz-accent); box-shadow: 0 1px 4px rgba(0, 0, 0, .3);
}
input[type="range"]:focus { outline: none; }
input[type="range"]:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 6px color-mix(in srgb, var(--gz-accent) 35%, transparent); }
input[type="range"]:focus-visible::-moz-range-thumb { box-shadow: 0 0 0 6px color-mix(in srgb, var(--gz-accent) 35%, transparent); }
input[type="range"][disabled] { cursor: default; opacity: .5; }
.ligne-pied {
  display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 8px;
  margin: 2px calc(50px + var(--bulle)) 0 50px; font-size: 12.5px; color: var(--gz-doux); font-variant-numeric: tabular-nums;
}
.ligne-pied .borne-max { text-align: right; }
.conseil { display: inline-flex; align-items: center; gap: 4px; --mdc-icon-size: 15px; }
.conseil button {
  border: none; cursor: pointer; border-radius: 999px; padding: 5px 11px;
  background: var(--gz-accent-doux); color: var(--gz-texte); font-size: 12.5px; font-weight: 600;
  display: inline-flex; align-items: center; gap: 5px; --mdc-icon-size: 15px;
}
.conseil button:hover { background: color-mix(in srgb, var(--gz-accent) 24%, transparent); }
.conseil button:active { background: var(--gz-accent); color: #fff; }
.a-enregistrer {
  position: absolute; top: 10px; right: 20px;
  font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase;
  color: #92400e; background: color-mix(in srgb, var(--gz-ambre) 26%, transparent);
  padding: 2px 8px; border-radius: 999px;
}
:host([sombre]) .a-enregistrer { color: #fcd34d; }
.ligne.change .ligne-tete { padding-top: 12px; }
.erreur {
  margin: 8px 0 0 48px; padding: 8px 12px; border-radius: 10px;
  background: color-mix(in srgb, var(--gz-rouge) 12%, transparent);
  color: var(--gz-texte); font-size: 13.5px; display: flex; gap: 8px; align-items: flex-start;
  --mdc-icon-size: 18px;
}
.erreur ha-icon { color: var(--gz-rouge); }
.ligne.en-erreur .bulle { background: color-mix(in srgb, var(--gz-rouge) 18%, transparent); }
/* Le réglage visé depuis la recherche : un bref rappel, pas une marque permanente. */
.ligne.reglage-vise, .section.reglage-vise { animation: reglage-vise 2.2s ease-out; }
@keyframes reglage-vise {
  0%, 35% { background: var(--gz-accent-doux); }
  100% { background: transparent; }
}
.avertissement-reglage {
  margin: 10px 0 0 48px; padding: 8px 12px; border-radius: 10px;
  background: color-mix(in srgb, var(--gz-ambre) 16%, transparent);
  color: var(--gz-texte); font-size: 13px; line-height: 1.4;
  display: flex; gap: 8px; align-items: flex-start; --mdc-icon-size: 18px;
}
.avertissement-reglage ha-icon { color: var(--gz-ambre); flex: none; }

/* ── Interrupteur ── */
.bascule {
  flex: none; width: 56px; height: 32px; border-radius: 999px; border: none; cursor: pointer;
  background: var(--gz-piste); position: relative; transition: background .15s;
}
.bascule::after {
  content: ""; position: absolute; top: 3px; left: 3px; width: 26px; height: 26px; border-radius: 50%;
  background: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, .3); transition: transform .15s;
}
.bascule[aria-checked="true"] { background: var(--gz-accent); }
.bascule[aria-checked="true"]::after { transform: translateX(24px); }
.bascule:active::after { width: 30px; }
.bascule:focus-visible { outline: 3px solid color-mix(in srgb, var(--gz-accent) 45%, transparent); outline-offset: 2px; }
.etat-bascule { font-size: 12.5px; color: var(--gz-doux); margin: 6px 0 0 48px; }

/* ── Frises ── */
.frise { margin-top: 4px; }
.frise-piste { position: relative; height: 44px; border-radius: 12px; overflow: hidden; background: var(--gz-gris); }
.seg {
  position: absolute; top: 0; bottom: 0; display: flex; align-items: center; justify-content: center;
  font-size: 12px; font-weight: 600; color: #fff; white-space: nowrap; overflow: hidden;
  transition: left .2s ease, width .2s ease;
}
.seg span { padding: 0 4px; overflow: hidden; text-overflow: ellipsis; }
.t-nuit { background: var(--gz-nuit); }
.t-gris { background: var(--gz-gris); color: var(--gz-texte); }
.t-vert { background: var(--gz-accent); }
.t-vert-clair { background: color-mix(in srgb, var(--gz-accent) 45%, var(--gz-carte)); color: var(--gz-texte); }
.t-ambre { background: var(--gz-ambre); color: #1f2937; }
.t-rouge { background: var(--gz-rouge); }
.t-eau { background: var(--gz-eau); }
.t-eau-clair { background: var(--gz-eau-doux); color: var(--gz-texte); }
.t-eau-raye { background: repeating-linear-gradient(135deg, var(--gz-eau) 0 6px, var(--gz-eau-doux) 6px 12px); }
.t-froid { background: var(--gz-froid); color: #0f172a; }
.t-germe { background: var(--gz-germe); color: #1f2937; }
.t-racine { background: var(--gz-racine); }
.t-pousse { background: var(--gz-pousse); color: #14532d; }
.t-gazon { background: var(--gz-accent); }
.reperes { position: relative; height: 26px; }
.reperes.haut { margin-bottom: 2px; }
.reperes.bas { margin-top: 2px; }
.repere {
  position: absolute; top: 0; transform: translateX(-50%);
  display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;
  font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums;
  padding: 3px 8px; border-radius: 999px; background: var(--gz-surface);
  --mdc-icon-size: 15px;
}
.repere.gauche { transform: none; }
.repere.droite { transform: translateX(-100%); }
.repere.soleil { color: #b45309; }
:host([sombre]) .repere.soleil { color: #fbbf24; }
.repere.eau { color: var(--gz-eau); }
.repere.maintenant { background: var(--gz-texte); color: var(--gz-carte); }
.aiguille {
  position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; pointer-events: none;
  background: color-mix(in srgb, #fff 70%, transparent);
}
.aiguille.maintenant { background: var(--gz-texte); width: 3px; margin-left: -1.5px; }
.aiguille.soleil { background: #f59e0b; width: 3px; }
.aiguille.eau { background: var(--gz-eau); width: 3px; }
.graduations { position: relative; height: 18px; margin-top: 4px; font-size: 11.5px; color: var(--gz-doux); font-variant-numeric: tabular-nums; }
.graduations span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
.graduations span:first-child { transform: none; }
.graduations span:last-child { transform: translateX(-100%); }
.legende { list-style: none; margin: 10px 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 6px 16px; }
.legende li { display: flex; align-items: baseline; gap: 8px; font-size: 13.5px; line-height: 1.4; }
.legende .pastille { width: 12px; height: 12px; border-radius: 4px; flex: none; transform: translateY(1px); }
.legende b { font-weight: 600; }
.legende .heures { color: var(--gz-doux); font-variant-numeric: tabular-nums; }
.note {
  margin: 10px 0 0; font-size: 13.5px; color: var(--gz-doux); line-height: 1.45;
  display: flex; gap: 8px; align-items: flex-start; --mdc-icon-size: 17px;
}
.note.alerte { color: var(--gz-texte); background: color-mix(in srgb, var(--gz-ambre) 16%, transparent); padding: 8px 12px; border-radius: 10px; }

/* ── Rythme ── */
.rythme { display: grid; grid-template-columns: repeat(14, minmax(0, 1fr)); gap: 4px; }
.jour { display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 0; }
.jour-nom { font-size: 11px; color: var(--gz-doux); white-space: nowrap; }
.jour-rond {
  width: 100%; max-width: 44px; aspect-ratio: 1; border-radius: 12px; background: var(--gz-surface);
  display: flex; align-items: center; justify-content: center; position: relative; --mdc-icon-size: 18px;
}
.jour.tonte .jour-rond { background: var(--gz-accent); color: #fff; }
.jour-rond b {
  position: absolute; right: -3px; top: -5px; font-size: 10.5px; line-height: 1;
  background: var(--gz-texte); color: var(--gz-carte); border-radius: 999px; padding: 2px 4px;
}

/* ── Hauteur par mois ── */
.mois-grille { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 6px; align-items: end; }
.mois {
  border: none; background: none; padding: 0; cursor: pointer; min-width: 0;
  display: flex; flex-direction: column; align-items: center; gap: 4px; position: relative;
}
/* La barre part de ZÉRO : 4 cm fait la moitié de 8 cm, l'écart entre les mois se voit. */
.mois-colonne {
  width: 100%; height: 150px; position: relative;
  display: flex; flex-direction: column; justify-content: flex-end; align-items: stretch;
}
.mois-valeur {
  font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap;
  text-align: center; line-height: 18px; height: 18px;
}
.mois-barre {
  height: calc((100% - 18px) * var(--part));
  border-radius: 8px 8px 4px 4px;
  background: color-mix(in srgb, var(--gz-accent) 42%, var(--gz-carte));
  transition: height .2s ease;
}
.mois-conseil {
  position: absolute; left: -2px; right: -2px; height: 0; border-top: 2px dashed var(--gz-texte);
  bottom: calc((100% - 18px) * var(--part)); opacity: .55;
}
.mois-nom { font-size: 12px; color: var(--gz-doux); font-weight: 600; position: relative; padding-bottom: 8px; }
.mois.ce-mois .mois-nom { color: var(--gz-accent-fort); }
:host([sombre]) .mois.ce-mois .mois-nom { color: var(--gz-accent); }
.mois.ce-mois .mois-nom::after {
  content: ""; position: absolute; left: 50%; bottom: 0; transform: translateX(-50%);
  width: 6px; height: 6px; border-radius: 50%; background: var(--gz-accent);
}
.mois[aria-pressed="true"] .mois-barre { background: var(--gz-accent); }
.mois.change .mois-barre { background: var(--gz-ambre); }
.mois:focus-visible { outline: 3px solid color-mix(in srgb, var(--gz-accent) 45%, transparent); outline-offset: 2px; border-radius: 8px; }
.mois-editeur {
  margin-top: 14px; padding: 12px; border-radius: 14px; background: var(--gz-surface);
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
}
.mois-editeur strong { font-size: 16px; min-width: 96px; text-transform: capitalize; }
.mois-editeur .bulle { min-width: 84px; }
.mois-editeur .conseil { margin-left: auto; font-size: 12.5px; color: var(--gz-doux); }

/* ── Voyages (graine, sursemis) ── */
.etapes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: 12px; }
.etape { border-radius: 14px; padding: 10px 12px; background: var(--gz-surface); min-width: 0; }
.etape-tete { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 14px; --mdc-icon-size: 18px; }
.etape-tete .pastille { width: 10px; height: 10px; border-radius: 3px; flex: none; }
.etape p { margin: 4px 0 0; font-size: 12.5px; color: var(--gz-doux); line-height: 1.4; }
.etape .jours { font-variant-numeric: tabular-nums; color: var(--gz-texte); font-weight: 600; }
.etape.en-cours { outline: 2px solid var(--gz-accent); }

/* ── Eau des graines ── */
.gouttes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.goutte-carte { border-radius: 14px; padding: 12px; background: var(--gz-surface); min-width: 0; }
.goutte-carte h5 { margin: 0 0 6px; font-size: 14px; font-weight: 600; }
.goutte-ligne { display: flex; flex-wrap: wrap; gap: 2px; color: var(--gz-eau); --mdc-icon-size: 22px; min-height: 22px; }
.goutte-carte p { margin: 6px 0 0; font-size: 13px; color: var(--gz-doux); font-variant-numeric: tabular-nums; }
.goutte-carte p b { color: var(--gz-texte); }
.goutte-carte.soir { display: flex; gap: 12px; align-items: center; --mdc-icon-size: 30px; }
.goutte-carte.soir > ha-icon { color: #d97706; flex: none; }
.goutte-carte.soir p { margin: 0; font-size: 14px; line-height: 1.5; }

/* ── Escalier et lame ── */
/* Alignées par le HAUT : les légendes n'ont pas toutes la même hauteur, les barres si. */
.escalier { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; align-items: start; }
.marche { display: flex; flex-direction: column; align-items: center; gap: 6px; min-width: 0; text-align: center; overflow-wrap: anywhere; }
.marche.en-cours .marche-barre { box-shadow: 0 0 0 3px var(--gz-carte), 0 0 0 5px var(--gz-texte); }
.marche em { font-style: normal; font-size: 11.5px; font-weight: 700; background: var(--gz-texte); color: var(--gz-carte); border-radius: 999px; padding: 1px 7px; }
.marche-colonne { width: 100%; height: 130px; display: flex; align-items: flex-end; }
.marche-barre {
  width: 100%; border-radius: 10px 10px 4px 4px; background: var(--gz-accent);
  display: flex; align-items: flex-start; justify-content: center; padding-top: 6px;
  color: #fff; font-weight: 700; font-size: 13px; font-variant-numeric: tabular-nums;
  transition: height .2s ease;
}
.marche-barre.sans-tonte { background: repeating-linear-gradient(135deg, var(--gz-accent) 0 7px, color-mix(in srgb, var(--gz-accent) 60%, var(--gz-carte)) 7px 14px); }
.marche-barre.base { background: var(--gz-gris); color: var(--gz-texte); }
.marche b { font-size: 13px; }
.marche span { font-size: 12px; color: var(--gz-doux); line-height: 1.3; }
.lame { display: flex; align-items: stretch; gap: 10px; flex-wrap: wrap; }
.lame-carte { flex: 1 1 180px; border-radius: 14px; padding: 12px 14px; background: var(--gz-surface); }
.lame-carte small { display: block; color: var(--gz-doux); font-size: 12.5px; }
.lame-carte strong { display: block; font-size: 24px; font-variant-numeric: tabular-nums; margin-top: 2px; }
.lame-fleche { align-self: center; color: var(--gz-doux); --mdc-icon-size: 26px; }

/* ── Chargement, erreur, lecture seule ── */
.etat-page { padding: 48px 20px; text-align: center; color: var(--gz-doux); }
.etat-page h2 { color: var(--gz-texte); font-size: 18px; margin: 12px 0 6px; }
.etat-page button { margin-top: 16px; }
.bouton-plein {
  border: none; border-radius: 12px; padding: 11px 18px; font-weight: 600; font-size: 15px;
  background: var(--gz-accent); color: #fff; cursor: pointer;
}
.bouton-plein, .bouton-contour { display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
.bouton-plein:hover { background: var(--gz-accent-fort); }
.bouton-plein:active { background: color-mix(in srgb, var(--gz-accent-fort) 80%, #000); }
.bouton-plein[disabled] { background: var(--gz-gris); color: var(--gz-doux); cursor: default; }
.bouton-contour {
  border: 1px solid var(--gz-trait); border-radius: 12px; padding: 10px 16px; font-weight: 600; font-size: 15px;
  background: var(--gz-carte); cursor: pointer;
}
.bouton-contour:hover { background: var(--gz-surface); }
.bouton-contour:active { background: var(--gz-piste); }
.lecture-seule { background: color-mix(in srgb, var(--gz-ambre) 16%, transparent); border-radius: 14px; padding: 12px 16px; font-size: 14px; }

/* ── Barre « Enregistrer » ── */
.barre-enregistrer {
  position: absolute; left: 50%; bottom: 16px; z-index: 6;
  transform: translate(-50%, calc(100% + 32px));
  opacity: 0; visibility: hidden; pointer-events: none;
  width: min(640px, calc(100% - 24px));
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 12px 12px 12px 18px; border-radius: 18px;
  background: var(--gz-carte); border: 1px solid var(--gz-trait);
  box-shadow: 0 10px 30px rgba(0, 0, 0, .18);
  transition: transform .22s ease, opacity .18s ease, visibility 0s linear .22s;
}
.barre-enregistrer.visible {
  transform: translate(-50%, 0); opacity: 1; visibility: visible; pointer-events: auto;
  transition: transform .22s ease, opacity .18s ease, visibility 0s;
}
.barre-enregistrer .resume { flex: 1 1 200px; font-size: 14.5px; font-weight: 600; }
.barre-enregistrer .resume small { display: block; font-weight: 400; color: var(--gz-doux); font-size: 13px; }
.barre-enregistrer .actions { display: flex; gap: 8px; margin-left: auto; }
.toast {
  position: absolute; left: 50%; top: calc(var(--header-height, 56px) + 12px); z-index: 7;
  transform: translate(-50%, -12px); opacity: 0; pointer-events: none;
  padding: 10px 16px; border-radius: 12px; font-weight: 600; font-size: 14.5px;
  background: var(--gz-texte); color: var(--gz-carte);
  display: inline-flex; align-items: center; gap: 8px; --mdc-icon-size: 18px;
  transition: opacity .2s, transform .2s; max-width: calc(100% - 32px);
}
.toast.visible { opacity: 1; transform: translate(-50%, 0); }
.toast.mauvais { background: var(--gz-rouge); color: #fff; }

/* ══ Base de contrôle (Accueil) ══════════════════════════════════════════════════════════ */

/* ── Navigation principale ── */
.bascule-vues { display: inline-flex; padding: 3px; gap: 2px; border-radius: 999px; background: var(--gz-surface); flex: none; }
.bascule-vues button {
  border: none; background: none; cursor: pointer; border-radius: 999px;
  padding: 7px 14px; font-size: 14px; font-weight: 600; color: var(--gz-doux);
  display: inline-flex; align-items: center; gap: 6px; --mdc-icon-size: 18px;
}
.bascule-vues button[aria-current="page"] { background: var(--gz-carte); color: var(--gz-texte); box-shadow: 0 1px 3px rgba(0, 0, 0, .18); }
.bascule-vues button:active { background: var(--gz-piste); }
.panneau { display: flex; flex-direction: column; gap: 16px; }
.onglet .signal { width: 8px; height: 8px; border-radius: 50%; background: var(--gz-eau); }
.onglet .signal.violet { background: var(--gz-produit); }

/* ── Bandeau « En ce moment » : une pelouse tondue dont les 24 bandes sont les 24 heures ── */
.en-ce-moment {
  --ton: var(--gz-gazon-a); --ton-b: var(--gz-gazon-b); --mx: 22px; --my: 20px;
  border-radius: var(--gz-rayon); padding: var(--my) var(--mx); color: var(--gz-craie); background-color: var(--ton);
  background-image: repeating-linear-gradient(90deg, transparent 0, transparent calc(100% / 24), var(--ton-b) calc(100% / 24), var(--ton-b) calc(100% / 12));
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px 24px; align-items: start; overflow: hidden;
}
.en-ce-moment.eau { --ton: var(--gz-gazon-a); --ton-b: var(--gz-gazon-b); }
.en-ce-moment.alerte { --ton: #4b5c4c; --ton-b: #526554; }
.en-ce-moment.danger { --ton: #6e5b28; --ton-b: #7b6630; }
:host([sombre]) .en-ce-moment.alerte { --ton: #26352a; --ton-b: #2c3d31; }
:host([sombre]) .en-ce-moment.danger { --ton: #4e4121; --ton-b: #5a4b27; }
.maintenant-principal { display: flex; gap: 16px; align-items: flex-start; min-width: 0; }
.maintenant-icone {
  width: 58px; height: 58px; border-radius: 18px; flex: none;
  background: rgba(255, 255, 255, .18); display: flex; align-items: center; justify-content: center; --mdc-icon-size: 34px;
}
.en-ce-moment .maintenant-icone { display: none; }
.maintenant-sur { font-size: 15px; font-weight: 400; opacity: .88; }
.en-ce-moment h2 {
  margin: 4px 0 6px; font-family: var(--gz-police-aff); font-size: clamp(38px, 7cqi, 76px); font-weight: 600;
  line-height: .96; letter-spacing: -.005em; text-wrap: balance;
}
.en-ce-moment p { margin: 0; font-size: 17px; line-height: 1.45; opacity: .95; max-width: 56ch; }
.en-ce-moment .puces { margin-top: 14px; }
.en-ce-moment .puce { background: rgba(14, 20, 16, .22); color: var(--gz-craie); border: 1.5px dashed rgba(244, 247, 238, .55); }
.en-ce-moment .progression { background: rgba(244, 247, 238, .28); margin-top: 12px; }
.en-ce-moment .progression i { background: var(--gz-craie); }
.maintenant-session { display: flex; align-items: center; gap: 12px; margin-top: 10px; flex-wrap: wrap; font-variant-numeric: tabular-nums; }
.bouton-blanc {
  border: none; border-radius: 11px; padding: 9px 14px; cursor: pointer;
  background: #fff; color: #b91c1c; font-weight: 700; font-size: 14px;
  display: inline-flex; align-items: center; gap: 6px; --mdc-icon-size: 19px;
}
.bouton-blanc:hover { background: #fee2e2; }
.bouton-blanc:active { background: #fecaca; }
.bouton-blanc[disabled] { opacity: .6; cursor: default; }
.meteo { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; text-align: right; }
.meteo-haut { display: flex; align-items: center; gap: 9px; --mdc-icon-size: 36px; }
.meteo-temp { font-family: var(--gz-police-aff); font-size: 32px; font-weight: 600; line-height: 1; font-variant-numeric: tabular-nums; }
.meteo-libelle { font-size: 12px; opacity: .9; margin-top: 2px; }
.meteo-ligne { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px 11px; font-size: 12px; opacity: .95; --mdc-icon-size: 14px; }
.meteo-ligne span { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.meteo-heure { font-size: 12px; opacity: .85; }

/* ── La frise des 24 heures, pleine largeur au bas du bandeau ── */
.ruban-jour { grid-column: 1 / -1; position: relative; margin: 6px calc(-1 * var(--mx)) calc(-1 * var(--my)); padding-top: 38px; }
.ruban-jour .rang { margin-bottom: 12px; }
.ruban-jour .rang-t { display: flex; flex-wrap: wrap; align-items: baseline; gap: 1px 12px; padding: 0 var(--mx); margin-bottom: 6px; max-width: 68%; font-size: 14px; }
.ruban-jour .rang-nom { font-weight: 600; font-size: 15px; }
.ruban-jour .rang-cap { opacity: .86; }
.ruban-jour .piste { position: relative; height: 28px; }
.ruban-jour .bande { position: absolute; top: 0; bottom: 0; border-radius: 4px; }
.ruban-jour .b-eau { background: var(--gz-ciel); border: 1.5px solid var(--gz-craie); }
.ruban-jour .b-eau.faible { opacity: .55; }
.ruban-jour .b-ouvert { background: var(--gz-craie); }
.ruban-jour .b-ouvert.faible { opacity: .5; }
.ruban-jour .b-ferme { border: 1.5px dashed rgba(244, 247, 238, .82); background: repeating-linear-gradient(135deg, transparent 0 6px, rgba(244, 247, 238, .32) 6px 7.5px); }
.ruban-jour .b-soleil { bottom: auto; height: 9px; border-radius: 5px; background: var(--gz-soleil-peint); }
/* Un liseré craie : un cycle fait hors fenêtre (arrosage à la main) tomberait sinon sombre sur gazon sombre. */
.ruban-jour .coup { position: absolute; top: 5px; bottom: 5px; min-width: 4px; border-radius: 2px; background: var(--gz-nuit); box-shadow: 0 0 0 1px rgba(244, 247, 238, .85); z-index: 1; }
.ruban-jour .b-live { background: var(--gz-craie); border: 1.5px solid var(--gz-craie); animation: pouls-ruban 1.6s ease-in-out infinite; }
.ruban-jour .soleil-nom { position: absolute; top: 13px; font-size: 12px; line-height: 1; }
.ruban-jour .maintenant { position: absolute; top: 26px; bottom: 26px; width: 0; border-left: 2px solid var(--gz-craie); z-index: 3; pointer-events: none; }
.ruban-jour .maintenant span {
  position: absolute; top: -26px; left: 0; transform: translateX(-50%); background: var(--gz-craie); color: var(--gz-gazon-a);
  font-size: 13px; font-weight: 600; line-height: 1; padding: 5px 8px; border-radius: 5px; white-space: nowrap;
}
.ruban-jour .maintenant.bord-g span { transform: translateX(-2px); }
.ruban-jour .maintenant.bord-d span { transform: translateX(calc(-100% + 2px)); }
.ruban-jour .echelle { position: relative; height: 28px; }
.ruban-jour .echelle span { position: absolute; top: 5px; transform: translateX(-50%); font-size: 12px; opacity: .82; font-variant-numeric: tabular-nums; }
.ruban-jour .echelle span::before { content: ""; position: absolute; left: 50%; top: -5px; height: 4px; border-left: 1px solid rgba(244, 247, 238, .55); }
.ruban-jour .echelle span:first-child { transform: none; left: var(--mx) !important; }
.ruban-jour .echelle span:last-child { transform: translateX(-100%); left: calc(100% - var(--mx)) !important; }
.ruban-jour .echelle span:first-child::before, .ruban-jour .echelle span:last-child::before { display: none; }
@keyframes pouls-ruban { 50% { opacity: .55; } }
@container page (max-width: 640px) {
  .ruban-jour .echelle span.mi, .ruban-jour .soleil-nom { display: none; }
}
@media (prefers-reduced-motion: reduce) { .ruban-jour .b-live { animation: none; } }

/* ── Bulletin ── */
.bulletin {
  background: var(--gz-carte); border: 1px solid var(--gz-trait); border-radius: var(--gz-rayon);
  padding: 16px 20px; display: flex; gap: 14px; align-items: flex-start;
}
.bulletin-icone {
  width: 40px; height: 40px; border-radius: 13px; flex: none; display: flex; align-items: center; justify-content: center;
  background: var(--gz-accent-doux); color: var(--gz-accent-fort); --mdc-icon-size: 22px;
}
:host([sombre]) .bulletin-icone { color: var(--gz-accent); }
.bulletin h3 { margin: 0 0 6px; font-size: 16px; }
.bulletin p { margin: 0 0 6px; font-size: 15px; line-height: 1.5; }
.bulletin p:last-child { margin-bottom: 0; }

/* ── Actions ── */
.actions-grille { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; padding: 12px 20px 20px; }
.action {
  border: 1px solid var(--gz-trait); background: var(--gz-carte); border-radius: 16px; padding: 14px;
  text-align: left; cursor: pointer; display: flex; flex-direction: column; gap: 8px; min-height: 104px;
  transition: border-color .15s, background .15s;
}
.action-icone {
  width: 40px; height: 40px; border-radius: 12px; display: flex; align-items: center; justify-content: center;
  background: var(--gz-accent-doux); color: var(--gz-accent-fort); --mdc-icon-size: 22px;
}
:host([sombre]) .action-icone { color: var(--gz-accent); }
.action b { font-size: 15px; line-height: 1.25; }
.action small { color: var(--gz-doux); font-size: 12.5px; line-height: 1.35; }
.action:hover { border-color: var(--gz-accent); }
.action:active { background: var(--gz-accent-doux); }
.action.eau .action-icone { background: color-mix(in srgb, var(--gz-eau) 16%, transparent); color: var(--gz-eau); }
.action.eau:hover { border-color: var(--gz-eau); }
.action.danger { border-color: color-mix(in srgb, var(--gz-rouge) 45%, var(--gz-trait)); }
.action.danger .action-icone { background: var(--gz-rouge); color: #fff; }
.action.danger:active { background: color-mix(in srgb, var(--gz-rouge) 12%, transparent); }
.rangee-boutons { display: flex; flex-wrap: wrap; gap: 8px; padding: 4px 20px 18px; }

/* ── Tuiles ── */
/* Elles suivent la largeur de LEUR bloc : quatre de front sur une grande colonne, deux sur un téléphone. */
.tuiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(165px, 1fr)); gap: 10px; }
.tuiles.carre { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.tuiles.deux { grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); }
.tuile {
  background: var(--gz-carte); border: 1px solid var(--gz-trait); border-radius: 16px; padding: 14px;
  display: flex; flex-direction: column; gap: 4px; min-width: 0;
}
.section .tuiles { padding: 12px 20px 18px; }
.section .tuile { background: var(--gz-surface); border-color: transparent; }
.tuile-titre { font-size: 12.5px; font-weight: 600; color: var(--gz-doux); display: flex; align-items: center; gap: 6px; --mdc-icon-size: 16px; }
.tuile-valeur { font-size: 22px; font-weight: 700; line-height: 1.2; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.tuile-valeur.petite { font-size: 17px; }
.tuile-sous { font-size: 12.5px; color: var(--gz-doux); line-height: 1.4; }
.tuile.ok .tuile-valeur { color: var(--gz-accent-fort); }
.tuile.attention .tuile-valeur { color: #b45309; }
.tuile.danger .tuile-valeur { color: #b91c1c; }
:host([sombre]) .tuile.ok .tuile-valeur { color: var(--gz-accent); }
:host([sombre]) .tuile.attention .tuile-valeur { color: #fbbf24; }
:host([sombre]) .tuile.danger .tuile-valeur { color: #f87171; }
.jauge { height: 8px; border-radius: 999px; background: var(--gz-piste); overflow: hidden; margin-top: 6px; }
.jauge i { display: block; height: 100%; border-radius: inherit; background: var(--couleur, var(--gz-accent)); }
.puce .point { width: 8px; height: 8px; border-radius: 50%; background: var(--gz-accent); flex: none; }
.puce .point.attention { background: var(--gz-ambre); }
.puce .point.arret { background: var(--gz-doux); }
.puce .point.eau { background: var(--gz-eau); }
.puce.alerte { background: color-mix(in srgb, var(--gz-ambre) 20%, transparent); }
.section .puces { padding: 0 20px 16px; margin-top: 0; }

/* ── État de l'arrosage ── */
.etat-bandeau { display: flex; gap: 14px; align-items: flex-start; padding: 18px 20px 8px; }
.etat-bandeau .etat-icone {
  width: 48px; height: 48px; border-radius: 15px; flex: none; display: flex; align-items: center; justify-content: center;
  background: var(--gz-accent-doux); color: var(--gz-accent-fort); --mdc-icon-size: 26px;
}
.etat-bandeau.eau .etat-icone { background: color-mix(in srgb, var(--gz-eau) 16%, transparent); color: var(--gz-eau); }
.etat-bandeau.alerte .etat-icone { background: color-mix(in srgb, var(--gz-ambre) 20%, transparent); color: #b45309; }
:host([sombre]) .etat-bandeau.alerte .etat-icone { color: #fbbf24; }
.etat-bandeau small { display: block; font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--gz-doux); }
.etat-bandeau b { display: block; font-size: 20px; line-height: 1.25; margin-top: 2px; }
.etat-bandeau p { margin: 4px 0 0; color: var(--gz-doux); font-size: 14px; line-height: 1.45; }
.progression { height: 10px; border-radius: 999px; background: var(--gz-piste); overflow: hidden; }
.progression i { display: block; height: 100%; border-radius: inherit; background: var(--gz-accent); transition: width .4s ease; }
.progression.repos i { background: var(--gz-doux); }
.progression.eau i { background: var(--gz-eau); }
.motifs-blocage { display: flex; flex-direction: column; gap: 10px; padding: 2px 20px 16px; }
.motif-blocage-tete { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; color: var(--gz-doux); margin-bottom: 4px; }
.motif-blocage-tete b { color: var(--gz-texte); font-weight: 600; }

/* ── Zones ── */
.zone { display: flex; align-items: center; gap: 12px; padding: 12px 20px; border-top: 1px solid var(--gz-trait); }
.zone:first-child { border-top: none; }
.zone-pastille {
  width: 38px; height: 38px; border-radius: 12px; flex: none; color: #fff; font-weight: 700; font-size: 13px;
  display: flex; align-items: center; justify-content: center; --mdc-icon-size: 20px;
}
.zone-texte { flex: 1; min-width: 0; }
.zone-texte b { display: block; font-size: 15.5px; }
.zone-texte small { color: var(--gz-doux); font-size: 13px; }
.zone.active { background: color-mix(in srgb, var(--gz-eau) 9%, transparent); }
.zone.active .zone-texte small { color: var(--gz-eau); font-weight: 600; }
.zone-boutons { display: flex; gap: 6px; flex: none; flex-wrap: wrap; justify-content: flex-end; }
.petit-bouton {
  border: 1px solid var(--gz-trait); background: var(--gz-surface); border-radius: 10px; padding: 8px 12px;
  font-size: 13.5px; font-weight: 600; cursor: pointer; white-space: nowrap;
  display: inline-flex; align-items: center; gap: 5px; --mdc-icon-size: 16px;
}
.petit-bouton:hover { border-color: var(--gz-accent); }
.petit-bouton:active { background: var(--gz-accent); border-color: var(--gz-accent); color: #fff; }
.petit-bouton.arret { background: var(--gz-rouge); border-color: var(--gz-rouge); color: #fff; }
.petit-bouton.arret:active { background: #b91c1c; }
.petit-bouton[disabled] { opacity: .55; cursor: default; }
.chrono { font-variant-numeric: tabular-nums; }

/* ── Frise des 24 heures ── */
.frise-zones { display: flex; flex-direction: column; gap: 8px; padding: 6px 20px 4px; }
.frise-ligne { display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 10px; align-items: center; }
.frise-ligne > span { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.frise-rail { position: relative; height: 22px; border-radius: 8px; background: var(--gz-piste); overflow: hidden; }
.frise-rail i { position: absolute; top: 3px; bottom: 3px; border-radius: 5px; min-width: 3px; }
.frise-heures { display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 10px; padding: 0 20px; }
.frise-heures .graduations { margin-top: 2px; }
.frise-vide { padding: 8px 20px 0; color: var(--gz-doux); font-size: 14px; }
.totaux { display: flex; flex-wrap: wrap; gap: 6px 16px; padding: 10px 20px 18px; font-size: 13px; }
.totaux span { display: inline-flex; align-items: center; gap: 6px; font-variant-numeric: tabular-nums; }
.totaux i { width: 10px; height: 10px; border-radius: 3px; }

/* ── Budget de la semaine ── */
.budget { padding: 8px 20px 18px; }
.budget-chiffres { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: 14px; margin-bottom: 8px; font-variant-numeric: tabular-nums; }
.budget-chiffres b { font-size: 18px; }
.budget-rail { position: relative; height: 14px; border-radius: 999px; background: var(--gz-piste); }
.budget-rail i { display: block; height: 100%; border-radius: 999px; }
.budget-plancher { position: absolute; top: -5px; bottom: -5px; width: 3px; margin-left: -1.5px; border-radius: 2px; background: var(--gz-texte); }

/* ── Journal ── */
.session { padding: 12px 20px; border-top: 1px solid var(--gz-trait); display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; }
.session:first-child { border-top: none; }
.session-mm { font-weight: 700; font-size: 17px; text-align: right; font-variant-numeric: tabular-nums; }
.session.technique .session-mm { color: var(--gz-doux); }
.etiquette {
  font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase;
  padding: 1px 7px; border-radius: 999px; background: var(--gz-surface); color: var(--gz-doux);
}
.entete-journal { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; padding: 0 20px 8px; font-variant-numeric: tabular-nums; }
.entete-journal b { font-size: 18px; }

/* ── Tondeuse ── */
.machine { display: flex; align-items: center; gap: 14px; padding: 18px 20px 12px; }
.machine-icone {
  width: 54px; height: 54px; border-radius: 17px; flex: none; display: flex; align-items: center; justify-content: center;
  background: var(--gz-accent-doux); color: var(--gz-accent-fort); --mdc-icon-size: 32px;
}
:host([sombre]) .machine-icone { color: var(--gz-accent); }
.machine-texte { flex: 1; min-width: 0; }
.machine-texte b { display: block; font-size: 18px; }
.machine-texte small { color: var(--gz-doux); font-size: 13.5px; }
.badge {
  padding: 5px 11px; border-radius: 999px; font-size: 12.5px; font-weight: 700; white-space: nowrap;
  background: var(--gz-accent-doux); color: var(--gz-accent-fort);
}
:host([sombre]) .badge { color: var(--gz-accent); }
.badge.arret { background: var(--gz-surface); color: var(--gz-doux); }
.travail { padding: 4px 20px 16px; display: flex; flex-direction: column; gap: 8px; }
.travail-tete { display: flex; justify-content: space-between; gap: 10px; font-size: 14px; font-variant-numeric: tabular-nums; }
.travail-tete b { font-size: 15px; }
.travail p { margin: 0; font-size: 13.5px; color: var(--gz-doux); line-height: 1.45; }
.travail p.ok { color: var(--gz-accent-fort); font-weight: 600; }
:host([sombre]) .travail p.ok { color: var(--gz-accent); }

/* Le déroulé d'un arrosage : un ruban dont chaque morceau dure son vrai temps. */
.deroule { padding: 4px 20px 16px; }
.deroule-tete { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 2px 12px; margin-bottom: 8px; font-size: 13px; color: var(--gz-doux); font-variant-numeric: tabular-nums; }
.deroule-tete b { color: var(--gz-texte); font-size: 14.5px; font-weight: 600; }
.deroule-ruban { display: flex; gap: 3px; height: 30px; }
.deroule-ruban i {
  min-width: 5px; border-radius: 7px; display: flex; align-items: center; justify-content: center; overflow: hidden;
  color: #fff; font-style: normal; font-size: 11.5px; font-weight: 700; letter-spacing: .02em; white-space: nowrap;
}
.deroule-pause {
  background: repeating-linear-gradient(135deg, var(--gz-piste) 0 5px, transparent 5px 10px);
  box-shadow: inset 0 0 0 1px var(--gz-trait);
}
.deroule-ruban .deroule-pause { color: var(--gz-doux); font-weight: 600; }
.deroule-heures { display: flex; justify-content: space-between; gap: 10px; margin-top: 5px; font-size: 12px; color: var(--gz-doux); font-variant-numeric: tabular-nums; }
.deroule-legende { list-style: none; margin: 10px 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 6px 16px; font-size: 13px; }
.deroule-legende li { display: flex; align-items: center; gap: 7px; min-width: 0; }
.deroule-legende li > i { width: 10px; height: 10px; border-radius: 3px; flex: none; }
.deroule-legende li span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.deroule-legende li b { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.deroule-note { margin: 8px 0 0; font-size: 12.5px; color: var(--gz-doux); line-height: 1.4; }
.deroule.compact .deroule-legende { grid-template-columns: minmax(0, 1fr); }

/* Les gros arrosages : deux rubans à la même échelle de temps. */
.decoupes { display: flex; flex-direction: column; gap: 10px; }
.decoupe-tete { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 0 8px; margin-bottom: 4px; font-size: 13px; color: var(--gz-doux); font-variant-numeric: tabular-nums; }
.decoupe-tete b { color: var(--gz-texte); font-size: 14.5px; }
.decoupe .deroule-ruban { height: 22px; }
.decoupe .deroule-ruban i { border-radius: 5px; }

/* La terre du jardin : une carte par option. */
.choix-sols { display: flex; flex-direction: column; gap: 8px; padding: 8px 20px 4px; }
.choix-sol {
  display: flex; flex-direction: column; gap: 4px; text-align: left; width: 100%;
  padding: 10px 12px; border-radius: 14px; border: 1px solid var(--gz-trait); background: var(--gz-carte); cursor: pointer;
}
.choix-sol:hover:not([disabled]) { border-color: var(--gz-accent); }
.choix-sol.choisi { border: 2px solid var(--gz-accent); padding: 9px 11px; background: var(--gz-accent-doux); }
.choix-sol[disabled] { cursor: default; }
.choix-sol-tete { display: flex; align-items: center; gap: 8px; }
.choix-sol-tete b { font-size: 15px; flex: 1; }
.choix-sol-tete small { color: var(--gz-doux); font-size: 12px; }
.choix-sol-tete ha-icon { color: var(--gz-accent-fort); }
:host([sombre]) .choix-sol-tete ha-icon { color: var(--gz-accent); }
.choix-sol-texte { font-size: 13px; color: var(--gz-doux); line-height: 1.4; }
.choix-sol-reserve { position: relative; height: 8px; border-radius: 999px; background: var(--gz-piste); margin-top: 4px; overflow: hidden; }
.choix-sol-reserve i { position: absolute; left: 0; top: 0; bottom: 0; border-radius: inherit; background: var(--gz-eau); }
.choix-sol-reserve i.max { background: var(--gz-eau-doux); z-index: -0; }
.choix-sol-reserve i:first-child { z-index: 1; }
.choix-sol-chiffres { font-size: 12px; color: var(--gz-doux); font-variant-numeric: tabular-nums; }
.choix-sol-note { margin: 8px 20px 16px; }

/* Les fiches produit. */
.catalogue li { position: relative; }
.catalogue li:has(.catalogue-boutons) { padding-right: 72px; }
.catalogue-boutons { position: absolute; top: 6px; right: 6px; display: flex; gap: 2px; }
.bouton-icone {
  width: 32px; height: 32px; border-radius: 10px; border: none; background: none; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; color: var(--gz-doux); --mdc-icon-size: 18px;
}
.bouton-icone:hover { background: var(--gz-piste); color: var(--gz-texte); }
.bouton-icone:focus-visible { outline: 2px solid var(--gz-accent); outline-offset: 1px; }
.champs-deux { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 0 12px; }
.plus-de-details { border: 1px solid var(--gz-trait); border-radius: 14px; padding: 4px 12px; margin: 4px 0 8px; }
.plus-de-details > summary { cursor: pointer; font-weight: 600; padding: 8px 0; }
.puces-choix { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.puce-choix { position: relative; }
.puce-choix input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
.puce-choix span { display: inline-block; padding: 6px 10px; border-radius: 999px; border: 1px solid var(--gz-trait); font-size: 13px; }
.puce-choix input:checked + span { background: var(--gz-accent-doux); border-color: var(--gz-accent); color: var(--gz-accent-fort); font-weight: 600; }
:host([sombre]) .puce-choix input:checked + span { color: var(--gz-accent); }
.puce-choix input:focus-visible + span { outline: 2px solid var(--gz-accent); outline-offset: 2px; }

/* Les modes : une case par jour. */
.modes-jours { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
.mode-jours-tete { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; font-size: 14px; }
.mode-jours-tete span { color: var(--gz-doux); font-size: 13px; font-variant-numeric: tabular-nums; }
.mode-jours-cases { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 3px; margin: 5px 0 3px; }
.mode-jours-cases i { height: 14px; border-radius: 4px; background: var(--gz-piste); }
.mode-jours-cases i.plein { background: var(--gz-produit); }
.modes-jours small { color: var(--gz-doux); font-size: 12.5px; }

/* Pendant un arrosage : la part de la dose que chaque zone a déjà reçue. */
.avance { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.avance li { display: grid; grid-template-columns: 10px minmax(80px, 1fr) minmax(60px, 1.2fr) auto; grid-template-rows: auto auto; align-items: center; gap: 0 8px; font-size: 13px; }
.avance li > i { width: 10px; height: 10px; border-radius: 3px; }
.avance li span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.avance li b { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.avance li small { grid-column: 2 / -1; color: var(--gz-doux); font-size: 12px; }
.avance li.active small { color: var(--gz-eau); font-weight: 600; }
.avance li.faite small { color: var(--gz-accent-fort); }
:host([sombre]) .avance li.faite small { color: var(--gz-accent); }
.avance-rail { height: 8px; border-radius: 999px; background: var(--gz-piste); overflow: hidden; }
.avance-rail > div { height: 100%; border-radius: inherit; transition: width .4s ease; }
.pousse { display: flex; gap: 18px; align-items: flex-end; padding: 8px 20px 18px; }
.pousse-colonne { width: 64px; height: 128px; border-radius: 14px; background: var(--gz-surface); position: relative; overflow: hidden; flex: none; }
.pousse-herbe {
  position: absolute; left: 0; right: 0; bottom: 0; border-radius: 10px 10px 0 0;
  background: repeating-linear-gradient(90deg, var(--gz-accent) 0 6px, color-mix(in srgb, var(--gz-accent) 72%, #064e3b) 6px 9px);
}
.pousse-lame { position: absolute; left: -2px; right: -2px; height: 0; border-top: 2px dashed var(--gz-rouge); }
.pousse-texte b { display: block; font-size: 28px; line-height: 1.1; font-variant-numeric: tabular-nums; }
.pousse-texte p { margin: 4px 0 0; font-size: 14px; color: var(--gz-doux); line-height: 1.45; }
.ligne-bascule { display: flex; align-items: center; gap: 12px; padding: 14px 20px 18px; }
.ligne-bascule .ligne-textes h4 { margin: 0 0 2px; }

/* ── Gazon ── */
.reservoir { padding: 6px 20px 18px; }
.reservoir-rail { position: relative; height: 30px; border-radius: 10px; background: var(--gz-surface); overflow: hidden; border: 1px solid var(--gz-trait); }
.reservoir-eau { position: absolute; left: 0; top: 0; bottom: 0; background: var(--gz-eau); }
.reservoir-seuil { position: absolute; top: 0; bottom: 0; width: 0; border-left: 2px dashed var(--gz-rouge); }
.reservoir-legende { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-top: 8px; font-size: 13px; color: var(--gz-doux); font-variant-numeric: tabular-nums; }
.liste-simple { list-style: none; margin: 0; padding: 0 20px 16px; display: flex; flex-direction: column; gap: 6px; }
.liste-simple li { display: flex; gap: 8px; align-items: flex-start; font-size: 14px; line-height: 1.45; --mdc-icon-size: 18px; }
.liste-simple li ha-icon { flex: none; color: var(--gz-doux); }
.liste-simple li.ok ha-icon { color: var(--gz-accent); }
.liste-simple li.retient ha-icon { color: var(--gz-ambre); }

/* ── Produits ── */
.produit-bandeau { background: #7c3aed; color: #fff; border-radius: var(--gz-rayon); padding: 18px 20px; display: flex; gap: 14px; align-items: flex-start; }
.produit-bandeau.a-preparer { background: #b45309; }
.produit-bandeau .maintenant-icone { width: 50px; height: 50px; --mdc-icon-size: 28px; }
.produit-bandeau h2 { margin: 2px 0 4px; font-size: 22px; }
.produit-bandeau p { margin: 0; opacity: .92; }
.produit-bandeau .puce { background: rgba(255, 255, 255, .2); color: #fff; margin-top: 10px; }
details.pourquoi { padding: 0 20px 16px; font-size: 14px; }
details.pourquoi summary { cursor: pointer; font-weight: 600; color: var(--gz-accent-fort); }
:host([sombre]) details.pourquoi summary { color: var(--gz-accent); }
details.pourquoi p { margin: 8px 0 0; color: var(--gz-doux); line-height: 1.5; }
.historique { list-style: none; margin: 0; padding: 0; }
.historique li { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 12px; padding: 12px 20px; border-top: 1px solid var(--gz-trait); }
.historique li:first-child { border-top: none; }
.historique time { font-size: 13px; color: var(--gz-doux); font-variant-numeric: tabular-nums; padding-top: 2px; }
.historique b { font-size: 15px; }
.historique .meta { font-size: 13px; color: var(--gz-doux); }
.note-produit {
  margin-top: 4px; font-size: 13px; line-height: 1.45; cursor: pointer; border: none; background: none; padding: 0; text-align: left; color: inherit;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.note-produit.ouverte { display: block; }
.catalogue { list-style: none; margin: 0; padding: 0 20px 16px; display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px; }
.catalogue li { background: var(--gz-surface); border-radius: 14px; padding: 10px 12px; font-size: 13px; color: var(--gz-doux); line-height: 1.4; }
.catalogue li b { display: block; color: var(--gz-texte); font-size: 14.5px; }
.catalogue-mode { grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); }
.catalogue-mode li { padding: 14px; }
.parametres-produit { margin: 10px 0 0; display: grid; gap: 6px; }
.parametres-produit div { display: grid; grid-template-columns: minmax(82px, .4fr) minmax(0, 1fr); gap: 10px; }
.parametres-produit dt { color: var(--gz-doux); }
.parametres-produit dd { margin: 0; color: var(--gz-texte); overflow-wrap: anywhere; }
.regles-mode { padding-bottom: 14px; }
@container page (max-width: 520px) {
  .catalogue-mode { grid-template-columns: minmax(0, 1fr); }
  .parametres-produit div { grid-template-columns: minmax(0, 1fr); gap: 1px; }
  .parametres-produit dt { font-size: 12px; }
}
.vide { padding: 4px 20px 18px; color: var(--gz-doux); font-size: 14px; }

/* ── Fenêtres ── */
dialog.dialogue {
  border: none; padding: 0; border-radius: 22px; width: min(500px, calc(100vw - 24px));
  width: min(500px, calc(var(--gz-page-width, 100vw) - 24px));
  max-height: calc(100vh - 32px); max-height: calc(100dvh - 32px);
  background: var(--gz-carte); color: var(--gz-texte); box-shadow: 0 24px 64px rgba(0, 0, 0, .38);
  font-family: inherit; overflow: hidden;
}
dialog.dialogue[open] { display: flex; flex-direction: column; }
dialog.dialogue::backdrop { background: rgba(15, 23, 42, .5); }
/* Le formulaire est le SEUL enfant de la fenêtre : sans hauteur bornée, il prenait toute la
   hauteur de son contenu, la fenêtre (overflow: hidden) le coupait, le corps ne défilait jamais
   et le bouton de validation restait hors d'atteinte (« Changer de mode », fiche produit, sur
   téléphone). Borné à la hauteur de la fenêtre, il laisse le corps défiler entre l'en-tête et
   les boutons, qui restent visibles. */
dialog.dialogue > form { display: flex; flex-direction: column; min-height: 0; max-height: inherit; }
.dialogue-tete { display: flex; align-items: center; gap: 12px; padding: 18px 20px 8px; flex: none; }
.dialogue-tete .action-icone { flex: none; }
.dialogue-tete h2 { margin: 0; font-size: 19px; flex: 1; line-height: 1.3; }
.dialogue-corps {
  padding: 4px 20px 8px; display: flex; flex-direction: column; gap: 14px;
  flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
}
/* C'est le corps qui défile, jamais ses blocs qui rétrécissent : un bloc qui coupe son contenu
   (le plan des zones de « Arroser ») se laissait écraser et n'affichait plus que la zone A. */
.dialogue-corps > * { flex-shrink: 0; }
.dialogue-corps > p { margin: 0; font-size: 14.5px; color: var(--gz-doux); line-height: 1.5; }
.dialogue-pied { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; padding: 12px 20px 20px; border-top: 1px solid var(--gz-trait); flex: none; }
.champ { display: flex; flex-direction: column; gap: 6px; }
.champ > label, .champ > span { font-weight: 600; font-size: 14.5px; }
.champ input:not([type="checkbox"]):not([type="radio"]), .champ select, .champ textarea {
  font: inherit; font-size: 16px; padding: 10px 12px; border-radius: 12px;
  border: 1px solid var(--gz-trait); background: var(--gz-surface); color: var(--gz-texte);
}
.champ input:focus-visible, .champ select:focus-visible, .champ textarea:focus-visible { outline: 3px solid color-mix(in srgb, var(--gz-accent) 40%, transparent); outline-offset: 1px; }
.champ small { color: var(--gz-doux); font-size: 13px; line-height: 1.4; }
.case { display: flex; gap: 10px; align-items: flex-start; font-size: 14.5px; cursor: pointer; }
.case input { margin-top: 3px; width: 18px; height: 18px; accent-color: var(--gz-accent); flex: none; }
.case small { display: block; color: var(--gz-doux); font-size: 13px; }
.dose { display: flex; align-items: center; gap: 12px; }
.dose output { font-size: 30px; font-weight: 700; min-width: 120px; text-align: center; font-variant-numeric: tabular-nums; }
.raccourcis { display: flex; gap: 6px; flex-wrap: wrap; }
/* ── Onglet Météo ── */
.meteo-maintenant { padding-bottom: 14px; }
.meteo-principal { display: flex; gap: 16px; align-items: center; padding: 18px 20px 8px; --mdc-icon-size: 64px; }
.meteo-principal > ha-icon { color: var(--gz-eau); flex: none; }
.meteo-principal small { display: block; font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--gz-doux); }
.meteo-grande { font-size: 44px; font-weight: 700; line-height: 1.05; font-variant-numeric: tabular-nums; }
.meteo-etat { font-size: 16px; font-weight: 600; }
.meteo-principal .note { margin-top: 4px; }
.mesures-meteo { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 8px; padding: 4px 20px 0; }
.mesure-meteo { display: grid; grid-template-columns: auto 1fr auto; column-gap: 8px; align-items: center; padding: 8px 10px; border-radius: 12px; background: var(--gz-surface); --mdc-icon-size: 18px; min-width: 0; }
.mesure-meteo > ha-icon { color: var(--gz-doux); grid-row: span 2; }
.mesure-meteo > span { font-size: 12.5px; color: var(--gz-doux); }
.mesure-meteo > b { grid-column: 2; font-size: 16px; font-variant-numeric: tabular-nums; }
.mesure-meteo > .origine { grid-column: 3; grid-row: 1 / span 2; }
.mesure-meteo > small:not(.origine) { grid-column: 2 / span 2; font-size: 12px; color: var(--gz-doux); }
.origine { font-size: 11px; font-weight: 700; padding: 2px 7px; border-radius: 999px; background: var(--gz-piste); color: var(--gz-doux); }
.origine.jardin { background: var(--gz-accent-doux); color: var(--gz-accent-fort); }
:host([sombre]) .origine.jardin { color: var(--gz-accent); }
.jours-meteo { list-style: none; margin: 0; padding: 4px 20px 16px; display: flex; flex-direction: column; }
.jours-meteo li { display: grid; grid-template-columns: minmax(0, 1fr) 28px auto minmax(70px, auto); gap: 10px; align-items: center; padding: 7px 0; border-top: 1px solid var(--gz-trait); font-size: 14px; --mdc-icon-size: 24px; }
.jours-meteo li:first-child { border-top: none; }
.jour-nom { font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.jour-temp, .jour-pluie { font-variant-numeric: tabular-nums; text-align: end; white-space: nowrap; }
.jour-pluie { color: var(--gz-doux); }
.jour-pluie.mouille, .heure-meteo .mouille { color: var(--gz-eau); font-weight: 600; }
.jour-pluie small { color: var(--gz-doux); font-weight: 400; }
.heures-meteo { display: flex; gap: 6px; overflow-x: auto; padding: 6px 20px 16px; scroll-snap-type: x proximity; }
.heure-meteo { flex: none; width: 78px; display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 8px 4px; border-radius: 14px; background: var(--gz-surface); font-size: 12.5px; scroll-snap-align: start; --mdc-icon-size: 26px; font-variant-numeric: tabular-nums; }
.heure-meteo b { font-size: 16px; }
.heure-meteo span { display: inline-flex; align-items: center; gap: 2px; color: var(--gz-doux); --mdc-icon-size: 14px; text-align: center; }
.lignes-meteo { list-style: none; margin: 0; padding: 0 20px 16px; display: flex; flex-direction: column; }
.lignes-meteo li { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 0; border-top: 1px solid var(--gz-trait); --mdc-icon-size: 20px; }
.lignes-meteo li:first-child { border-top: none; }
.lignes-meteo li > ha-icon { color: var(--gz-doux); }
.lignes-meteo li > span { font-size: 14px; min-width: 0; }
.lignes-meteo li > span small { display: block; font-size: 12.5px; color: var(--gz-doux); line-height: 1.35; }
.lignes-meteo li > b { font-size: 15.5px; font-variant-numeric: tabular-nums; white-space: nowrap; text-align: end; }
.lignes-meteo li.avec-jauge .jauge { grid-column: 2 / span 2; }
.discret { color: var(--gz-doux); font-weight: 400; }
.voyants-meteo { display: flex; flex-wrap: wrap; gap: 6px; padding: 4px 20px 16px; }
.voyant { display: inline-flex; align-items: center; gap: 4px; padding: 5px 10px; border-radius: 999px; font-size: 13px; font-weight: 600; background: var(--gz-accent-doux); color: var(--gz-accent-fort); --mdc-icon-size: 16px; }
.voyant.retient { background: color-mix(in srgb, var(--gz-ambre) 18%, transparent); color: #b45309; }
:host([sombre]) .voyant { color: var(--gz-accent); }
:host([sombre]) .voyant.retient { color: #fbbf24; }
.entrees-deux { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 600px), 1fr)); column-gap: 8px; }
.tableau-defilant { overflow-x: auto; padding: 0 20px 16px; }
.entrees-meteo { width: 100%; border-collapse: collapse; font-size: 14px; min-width: 560px; }
.entrees-meteo th { text-align: start; font-size: 12px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: var(--gz-doux); padding: 8px 10px 6px 0; }
.entrees-meteo tr.groupe th { padding-top: 16px; color: var(--gz-texte); font-size: 12.5px; }
.entrees-meteo td { padding: 9px 10px 9px 0; border-top: 1px solid var(--gz-trait); vertical-align: top; }
.entrees-meteo td small { display: block; font-size: 12.5px; color: var(--gz-doux); line-height: 1.35; margin-top: 2px; }
.entrees-meteo td:first-child { width: 30%; }
.entree-entite code { display: block; font-size: 12px; color: var(--gz-doux); overflow-wrap: anywhere; }
.entree-entite .idee { color: var(--gz-texte); background: var(--gz-accent-doux); border-radius: 8px; padding: 4px 8px; margin-top: 6px; }
.entree-valeur { white-space: nowrap; font-variant-numeric: tabular-nums; font-weight: 600; }
.statut { display: inline-flex; align-items: center; gap: 4px; font-size: 12.5px; font-weight: 600; white-space: nowrap; color: var(--gz-doux); --mdc-icon-size: 16px; }
.statut.ok { color: var(--gz-accent-fort); }
.statut.retient { color: #b45309; }
:host([sombre]) .statut.ok { color: var(--gz-accent); }
:host([sombre]) .statut.retient { color: #fbbf24; }
.puce-mini { display: inline-block !important; font-size: 11px !important; padding: 1px 6px; border-radius: 999px; background: var(--gz-piste); margin-top: 4px !important; }
.appareils-meteo { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 12px; padding: 0 20px 16px; }
.appareil-meteo h4 { margin: 4px 0 8px; font-size: 15px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; --mdc-icon-size: 18px; }
.appareil-meteo h4 small { font-weight: 400; color: var(--gz-doux); font-size: 12.5px; }
.voisines { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 6px; }
.voisine { display: flex; flex-direction: column; gap: 2px; padding: 7px 10px; border-radius: 12px; border: 1px solid var(--gz-trait); min-width: 0; }
.voisine span { font-size: 12px; color: var(--gz-doux); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.voisine b { font-size: 14.5px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.voisine.branchee { border-color: var(--gz-accent); background: var(--gz-accent-doux); }
.voisine.idee { border-style: dashed; border-color: var(--gz-accent); }
@media (max-width: 600px) {
  .meteo-principal { --mdc-icon-size: 48px; }
  .meteo-grande { font-size: 36px; }
}
/* Tableau des entrées sur petit écran : chaque entrée devient un bloc, sans défilement de côté. */
@container (max-width: 620px) {
  .tableau-defilant { overflow-x: visible; }
  .entrees-meteo { min-width: 0; }
  .entrees-meteo thead { display: none; }
  .entrees-meteo tbody, .entrees-meteo tr.groupe, .entrees-meteo tr.groupe th { display: block; }
  .entrees-meteo tr:not(.groupe) { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 10px; padding: 10px 0; border-top: 1px solid var(--gz-trait); }
  .entrees-meteo td { border-top: none; padding: 2px 0; }
  .entrees-meteo td:first-child { width: auto; grid-column: 1; }
  .entrees-meteo .entree-statut { grid-column: 2; grid-row: 1; }
  .entrees-meteo .entree-entite, .entrees-meteo .entree-valeur { grid-column: 1 / -1; }
  .entrees-meteo .entree-valeur small { display: inline; margin-left: 6px; }
}
/* Carte étroite : deux mesures par ligne, l'origine passe sous la valeur plutôt que d'être coupée. */
@container (max-width: 520px) {
  .mesures-meteo { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .mesure-meteo { grid-template-columns: auto minmax(0, 1fr); }
  .mesure-meteo > .origine { grid-column: 2; grid-row: auto; justify-self: start; margin-top: 3px; }
}
.champ-pompe { margin: 10px 0 0 48px; }
.champ-pompe select { width: 100%; }
.etat-garage {
  margin: 10px 0 0 48px; padding: 9px 11px; border-radius: 8px;
  background: var(--gz-surface); border: 1px solid var(--gz-trait);
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
}
.etat-garage .statut { flex: none; }
.commandes-garage { padding: 0 20px 4px; }
.commandes-garage .rangee-boutons { padding: 8px 0 4px; }
.commandes-tondeuse { padding: 0 20px 6px; }
.commandes-tondeuse .rangee-boutons { padding: 8px 0 4px; }
.commandes-tondeuse .note { margin: 6px 0; }
.volet-tonte { margin-top: 10px; }
.volet-tonte .etat-garage { margin: 0; }
.volet-tonte .commandes-garage { padding: 0; }
.pilote-garage { padding: 2px 20px 6px; font-size: 13px; color: var(--gz-doux); line-height: 1.45; }
.pilote-garage p { margin: 2px 0; }
.pilote-garage b { color: var(--gz-texte); }
.garage-reglages {
  margin: 10px 20px 18px; border: 1px solid var(--gz-trait); border-radius: 12px; overflow: hidden;
}
.garage-groupe + .garage-groupe { border-top: 1px solid var(--gz-trait); }
.garage-groupe > summary {
  list-style: none; padding: 12px 14px; cursor: pointer;
  display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; gap: 10px; align-items: center;
}
.garage-groupe > summary::-webkit-details-marker { display: none; }
.garage-groupe > summary:hover { background: var(--gz-surface); }
.garage-groupe > summary:focus-visible { outline: 2px solid var(--gz-accent); outline-offset: -3px; }
.garage-scenario-icone {
  width: 34px; height: 34px; border-radius: 10px; background: var(--gz-accent-doux);
  color: var(--gz-accent-fort); display: inline-flex; align-items: center; justify-content: center;
  --mdc-icon-size: 19px;
}
:host([sombre]) .garage-scenario-icone { color: var(--gz-accent); }
.garage-scenario-texte { min-width: 0; }
.garage-scenario-texte b { display: block; font-size: 14px; }
.garage-scenario-texte small { display: block; margin-top: 2px; color: var(--gz-doux); font-size: 12px; line-height: 1.35; }
.garage-chevron { color: var(--gz-doux); transition: transform .16s; --mdc-icon-size: 18px; }
.garage-groupe[open] .garage-chevron { transform: rotate(180deg); }
.garage-groupe[open] > summary { background: var(--gz-surface); }
.garage-groupe > .lignes { border-top: 1px solid var(--gz-trait); }
.garage-groupe > .lignes .ligne:first-child { border-top: 0; }
.garage-groupe .avertissement-reglage { margin-right: 0; }
.programme-reglages {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px;
}
.programme-reglages > .reglage-tout { grid-column: 1 / -1; }
.mode-reglages {
  display: grid; grid-template-columns: minmax(0, 2fr) minmax(280px, 1fr); gap: 16px;
  align-items: start;
}
.programme-groupe {
  min-width: 0; align-self: start; border: 1px solid var(--gz-trait); border-radius: 8px;
  overflow: hidden; background: var(--gz-carte);
}
.programme-groupe > summary {
  list-style: none; padding: 12px 14px; cursor: pointer;
  display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; gap: 10px; align-items: center;
}
.programme-groupe > summary::-webkit-details-marker { display: none; }
.programme-groupe > summary:hover,
.programme-groupe[open] > summary { background: var(--gz-surface); }
.programme-groupe > summary:focus-visible { outline: 2px solid var(--gz-accent); outline-offset: -3px; }
.programme-groupe[open] .garage-chevron { transform: rotate(180deg); }
.programme-groupe > .dessin,
.programme-groupe > .lignes { border-top: 1px solid var(--gz-trait); }
.programme-groupe > .dessin + .lignes { border-top: 0; }
.programme-groupe > .lignes .ligne:first-child { border-top: 0; }
.programme-groupe .avertissement-reglage { margin-right: 0; }
.programme-commun { color: var(--gz-accent-fort); }
:host([sombre]) .programme-commun { color: var(--gz-accent); }
.reglage-groupe-corps > .dessin { border-top: 1px solid var(--gz-trait); }
.reglage-groupe-corps > .lignes { border-top: 1px solid var(--gz-trait); }
.reglage-groupe-corps > .dessin + .lignes { border-top: 0; }
.reglage-groupe-corps > .lignes .ligne:first-child { border-top: 0; }
@container (max-width: 460px) {
  .garage-reglages { margin-left: 16px; margin-right: 16px; }
  .garage-groupe > summary { padding: 10px 12px; }
  .programme-reglages { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .programme-reglages > .reglage-tout { grid-column: auto; }
  .mode-reglages { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .programme-groupe > summary { padding: 10px 12px; }
}
@media (max-width: 600px) { .champ-pompe { margin-left: 0; } }
@media (max-width: 600px) {
  .etat-garage { margin-left: 0; align-items: flex-start; flex-direction: column; }
}
/* Une carte pleine largeur : ses réglages se rangent côte à côte quand la place le permet. */
@container (min-width: 820px) {
  .section-rangee .lignes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .section-rangee .ligne { border-top: none; }
  .section-rangee .ligne + .ligne { border-left: 1px solid var(--gz-trait); }
  .section-rangee[data-alertes] > .lignes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .section-rangee [data-cle="alertes-actives"] { grid-column: 1 / -1; border-bottom: 1px solid var(--gz-trait); }
  .section-rangee [data-cle="alertes-mode"] { grid-column: 1 / -1; border-left: none !important; border-bottom: 1px solid var(--gz-trait); }
  .section-rangee [data-cle="alertes-niveau"],
  .section-rangee [data-cle="alertes-heures-calmes"] { border-bottom: 1px solid var(--gz-trait); }
  .section-rangee [data-cle="alertes-categories"] { grid-column: 1 / -1; border-left: none !important; border-bottom: 1px solid var(--gz-trait); }
  .section-rangee .alertes-categories { grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 12px -20px -14px; border-top: 1px solid var(--gz-trait); }
  .section-rangee .alertes-categories .ligne { padding: 14px 16px; }
}
.heures-calmes-champs { display: flex; align-items: end; gap: 10px; margin-top: 12px; }
.heures-calmes-champs label { display: grid; gap: 5px; min-width: 0; color: var(--gz-doux); font-size: 12px; }
.heures-calmes-champs input { width: 126px; max-width: 100%; box-sizing: border-box; border: 1px solid var(--gz-trait); border-radius: 6px; padding: 8px; color: var(--gz-texte); background: var(--gz-carte); font: inherit; }
.profil-gazon { margin-bottom: 12px; }
.profil-gazon .section-tete { padding-bottom: 12px; }
.profils-selecteur {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 0 20px 16px; border: 1px solid var(--gz-trait); border-radius: 12px; overflow: hidden;
}
.profil-option {
  min-width: 0; min-height: 96px; padding: 10px 8px; border: 0; background: transparent;
  cursor: pointer; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 3px; text-align: center; --mdc-icon-size: 22px;
}
.profil-option + .profil-option { border-left: 1px solid var(--gz-trait); }
.profil-option:hover:not([disabled]) { background: var(--gz-surface); }
.profil-option:focus-visible { outline: 2px solid var(--gz-accent); outline-offset: -3px; }
.profil-option[disabled] { cursor: default; opacity: 1; }
.profil-option.actif { background: var(--gz-accent-doux); color: var(--gz-accent-fort); }
:host([sombre]) .profil-option.actif { color: var(--gz-accent); }
.profil-option b { font-size: 14px; line-height: 1.25; }
.profil-option small { color: var(--gz-doux); font-size: 11.5px; line-height: 1.25; }
.profil-option-etat {
  display: inline-flex; align-items: center; gap: 3px; margin-top: 2px;
  color: var(--gz-doux); font-size: 11px; font-weight: 600; --mdc-icon-size: 13px;
}
.profil-option.actif .profil-option-etat { color: inherit; }
@container (max-width: 420px) {
  .heures-calmes-champs { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: end; }
  .heures-calmes-champs input { width: 100%; }
}
.alertes-categories { margin-top: 10px; }
.alertes-categories .ligne.compacte { padding-top: 12px; padding-bottom: 12px; }
/* Puces à cocher des alertes : de vrais boutons, pour passer par le même clic que le reste. */
.puces-bascule { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 0 48px; }
.puce-bascule {
  font: inherit; font-size: 13.5px; cursor: pointer; color: inherit;
  display: inline-flex; align-items: center; gap: 4px; --mdc-icon-size: 16px;
  padding: 6px 12px; border-radius: 999px; border: 1px solid var(--gz-trait); background: var(--gz-carte);
}
.puce-bascule:hover:not([disabled]) { border-color: var(--gz-accent); }
.puce-bascule.active { background: var(--gz-accent-doux); border-color: var(--gz-accent); color: var(--gz-accent-fort); font-weight: 600; }
:host([sombre]) .puce-bascule.active { color: var(--gz-accent); }
.puce-bascule:focus-visible { outline: 2px solid var(--gz-accent); outline-offset: 2px; }
.puce-bascule[disabled] { cursor: default; opacity: .7; }
@media (max-width: 600px) { .puces-bascule { margin-left: 0; } }
/* Une question proposée est une phrase : elle passe à la ligne plutôt que de sortir de la fenêtre. */
.raccourcis.questions .petit-bouton { white-space: normal; text-align: start; max-width: 100%; }
.reponse-ia {
  border: 1px solid var(--gz-trait); border-radius: 14px; padding: 12px 14px;
  background: var(--gz-accent-doux); display: flex; flex-direction: column; gap: 6px;
}
.reponse-ia small { color: var(--gz-doux); font-size: 13px; }
.reponse-ia p { margin: 0; font-size: 15px; line-height: 1.55; }
.plan-zones { border: 1px solid var(--gz-trait); border-radius: 14px; overflow: hidden; }
.plan-zones .deroule { padding: 12px 14px; }
.plan-zones .vide { padding: 12px 14px; margin: 0; }
.choix-modes { display: flex; flex-direction: column; gap: 8px; }
.choix-mode { display: flex; gap: 10px; padding: 10px 12px; border: 1px solid var(--gz-trait); border-radius: 14px; cursor: pointer; align-items: flex-start; }
.choix-mode input { margin-top: 3px; accent-color: var(--gz-accent); flex: none; }
.choix-mode b { display: block; font-size: 15px; }
.choix-mode small { color: var(--gz-doux); font-size: 13px; line-height: 1.4; }
.choix-mode:has(input:checked) { border-color: var(--gz-accent); background: var(--gz-accent-doux); }
/* Réglages → Modes : une seule liste de modes, qui montre ; la carte d'action change. */
/* Neuf modes : une rangée sur grande page, trois fois trois en dessous. */
.modes-choix {
  display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)); gap: 8px;
  margin: 0 0 16px;
}
.mode-puce {
  position: relative; min-width: 0; min-height: 76px; padding: 10px 8px 9px;
  border: 1px solid var(--gz-trait); border-radius: 14px; background: var(--gz-carte);
  color: var(--gz-texte); font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; text-align: center;
  transition: border-color .16s, background .16s;
}
.mode-puce ha-icon { --mdc-icon-size: 22px; color: var(--gz-doux); }
.mode-puce:hover { border-color: var(--gz-accent); }
.mode-puce:focus-visible { outline: 2px solid var(--gz-accent); outline-offset: 2px; }
.mode-puce[aria-pressed="true"] { border: 2px solid var(--gz-accent); background: var(--gz-accent-doux); padding: 9px 7px 8px; }
.mode-puce[aria-pressed="true"] ha-icon { color: var(--gz-accent-fort); }
.mode-puce small { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; font-weight: 600; color: var(--gz-accent-fort); }
.mode-puce small i { width: 7px; height: 7px; border-radius: 50%; background: var(--gz-accent); }
:host([sombre]) .mode-puce[aria-pressed="true"] ha-icon, :host([sombre]) .mode-puce small { color: var(--gz-accent); }
.mode-detail-tete { display: flex; gap: 14px; align-items: flex-start; padding: 18px 20px 6px; }
.mode-detail-tete h3 { margin: 0 0 4px; font-size: 18px; }
.mode-detail-tete p { margin: 0; color: var(--gz-doux); font-size: 14px; line-height: 1.45; max-width: 62ch; }
.mode-detail .regles-mode { padding: 6px 20px 12px; }
.mode-liens { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 4px 20px 18px; font-size: 14px; color: var(--gz-doux); }
.mode-action-corps { display: flex; flex-direction: column; align-items: stretch; gap: 10px; padding: 4px 20px 20px; }
.mode-action-corps > p { margin: 0; font-size: 14px; line-height: 1.45; color: var(--gz-doux); }
.mode-action-corps > .note { margin: 0; }
.mode-action-corps > button { display: flex; --mdc-icon-size: 20px; text-align: center; }
.mode-etat { font-weight: 600; color: var(--gz-texte) !important; }
.bouton-contour.danger { color: var(--gz-rouge); border-color: color-mix(in srgb, var(--gz-rouge) 45%, var(--gz-trait)); }
.mode-raccourci {
  min-width: 0; min-height: 92px; padding: 14px 16px; border: 0; border-top: 1px solid var(--gz-trait);
  background: transparent; color: inherit; cursor: pointer; text-align: left;
  display: grid; grid-template-columns: 36px minmax(0, 1fr) auto; gap: 10px; align-items: start;
  transition: background .16s, color .16s;
}
.mode-raccourci:not(:nth-child(3n + 1)) { border-left: 1px solid var(--gz-trait); }
.mode-raccourci:hover:not([disabled]) { background: var(--gz-surface); }
.mode-raccourci:focus-visible { outline: 2px solid var(--gz-accent); outline-offset: -3px; }
.mode-raccourci[disabled] { cursor: default; }
.mode-raccourci[disabled]:not(.actif) { opacity: .6; }
.mode-raccourci.actif { background: var(--gz-accent-doux); }
.mode-raccourci > ha-icon {
  width: 36px; height: 36px; border-radius: 10px; background: var(--gz-surface);
  color: var(--gz-accent-fort); align-items: center; justify-content: center;
}
:host([sombre]) .mode-raccourci > ha-icon { color: var(--gz-accent); }
.mode-raccourci-texte { min-width: 0; }
.mode-raccourci-texte b { display: block; font-size: 14.5px; line-height: 1.3; }
.mode-raccourci-texte small { display: block; margin-top: 3px; color: var(--gz-doux); font-size: 12.5px; line-height: 1.35; }
.mode-raccourci > .chevron { align-self: center; color: var(--gz-doux); --mdc-icon-size: 18px; }
.mode-confirmation { min-height: 0; border: 1px solid var(--gz-accent); border-radius: 8px; cursor: default; }
.choix-entite small { overflow-wrap: anywhere; }
.choix-entites .vide { padding: 4px 2px; }
.bouton-entree { margin-top: 8px; }
.bouton-plein.eau { background: var(--gz-eau); }
.bouton-plein.eau:hover { background: #2563eb; }
.bouton-plein.danger { background: var(--gz-rouge); }
.bouton-plein.danger:hover { background: #dc2626; }
/* Page moyenne : trois colonnes, pastilles couchées (l'icône à gauche du nom). */
@container page (max-width: 900px) {
  .modes-choix { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
  .mode-puce {
    min-height: 48px; padding: 7px 12px; text-align: left;
    display: grid; grid-template-columns: 22px minmax(0, 1fr); column-gap: 10px; row-gap: 0; align-content: center;
  }
  .mode-puce ha-icon { grid-row: 1 / span 2; }
  .mode-puce small { grid-column: 2; }
  .mode-puce[aria-pressed="true"] { padding: 6px 11px; }
}
/* Téléphone : trois colonnes, pastilles debout et compactes. */
@container page (max-width: 600px) {
  .mode-puce {
    min-height: 60px; padding: 8px 4px; text-align: center; font-size: 12.5px;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
  }
  .mode-puce[aria-pressed="true"] { padding: 7px 3px; }
}
@media (max-width: 600px) {
  dialog.dialogue { width: 100vw; max-width: 100vw; margin: auto 0 0; border-radius: 22px 22px 0 0; max-height: 92vh; max-height: 92dvh; }
}

/* GRANDS ÉCRANS : plus serré, pour que la page descende moins. Le téléphone garde ses tailles. */
@container page (min-width: 901px) {
  .accueil { padding: 14px 18px; grid-template-columns: auto minmax(0, 1fr) minmax(0, auto); align-items: center; }
  .accueil-icone { width: 44px; height: 44px; border-radius: 14px; --mdc-icon-size: 26px; }
  .accueil h2 { font-size: 17px; margin-bottom: 2px; }
  .accueil p { font-size: 13.5px; }
  .accueil > .puces { grid-column: 3; margin: 0; justify-content: flex-end; max-width: 620px; }
  .ligne { padding: 12px 18px 10px; --bulle: 96px; }
  .ligne-tete { gap: 10px; }
  .ligne-icone { width: 32px; height: 32px; border-radius: 10px; --mdc-icon-size: 18px; }
  .ligne-textes h4 { font-size: 15px; margin: 0 0 2px; }
  .ligne-textes p { font-size: 13px; line-height: 1.4; }
  .reglette { margin-top: 6px; gap: 8px; }
  .pas-btn { width: 34px; height: 34px; }
  .curseur-zone, input[type="range"] { height: 34px; }
  .bulle { font-size: 16px; padding: 4px 10px; }
  .bulle-bas { min-width: 88px; }
  .ligne-pied { margin: 0 calc(42px + var(--bulle)) 0 42px; font-size: 12px; }
  .erreur, .avertissement-reglage, .etat-bascule { margin-left: 42px; }
  .section-tete { padding: 14px 18px 2px; }
  .section-tete h3 { font-size: 16.5px; }
  .section-tete p { font-size: 13.5px; }
  .dessin { padding: 10px 18px 2px; }
  .dessin + .lignes .ligne:first-child { margin-top: 8px; }
  .frise-piste { height: 36px; }
  .reperes { height: 24px; }
  .legende { margin-top: 8px; gap: 4px 14px; }
  .legende li { font-size: 13px; }
  .note { font-size: 13px; margin-top: 8px; }
  .mois-colonne { height: 120px; }
  .mois-editeur { margin-top: 10px; padding: 8px 12px; }
  .goutte-carte { padding: 10px 12px; }
}

/* Les couloirs de la mosaïque : --m sur une page moyenne, --l sur une grande. */
@container page (min-width: 901px) {
  .mosaique > .tesselle { grid-column: var(--m, 1 / -1); }
}
@container page (min-width: 1280px) {
  .mosaique > .tesselle { grid-column: var(--l, var(--m, 1 / -1)); }
}

@container page (max-width: 900px) {
  .en-ce-moment { grid-template-columns: minmax(0, 1fr); }
  .en-ce-moment h2 { font-size: clamp(34px, 9cqi, 52px); }
  .en-ce-moment p { font-size: 15px; line-height: 1.4; }
  .meteo-temp { font-size: 22px; }
  .meteo { align-items: flex-start; text-align: left; }
  .meteo-ligne { justify-content: flex-start; }
}

/* Un cadre ÉTROIT, même sur ordinateur (couloir de droite) : la valeur passe au-dessus du curseur,
   comme sur un téléphone, et les boutons d'une zone passent sous son nom. */
@container (max-width: 460px) {
  .ligne { --bulle: 0px; }
  .bulle-haut { display: block; }
  .bulle-bas { display: none; }
  .ligne-pied { margin: 2px 0 0; }
  .erreur, .avertissement-reglage, .etat-bascule { margin-left: 0; }
  .zone { flex-wrap: wrap; }
  .zone-boutons { width: 100%; justify-content: flex-start; padding-left: 50px; }
}

@container page (max-width: 600px) {
  .contenu { padding: 12px 12px 140px; gap: 12px; }
  .mosaique { column-gap: 12px; }
  .mosaique > .tesselle { gap: 12px; }
  .onglets { margin: 0 -12px; padding: 8px 12px; }
  .profils-selecteur { margin: 0 16px 14px; }
  .profil-option { min-height: 88px; padding: 8px 4px; }
  .profil-option b { font-size: 13px; }
  .profil-option small { font-size: 10.5px; }
  .profil-option-etat { font-size: 10.5px; }
  .mode-raccourci { min-height: 0; }
  .mode-detail-tete { padding: 16px 16px 4px; }
  .mode-detail .regles-mode, .mode-liens, .mode-action-corps { padding-left: 16px; padding-right: 16px; }
  .accueil { padding: 16px; }
  .intro-reglages {
    padding: 12px; grid-template-columns: 38px minmax(0, 1fr); gap: 0 10px; align-items: center;
  }
  .intro-reglages .accueil-icone { width: 38px; height: 38px; border-radius: 11px; --mdc-icon-size: 22px; }
  .intro-reglages h2 { margin: 0; font-size: 16px; }
  .intro-reglages p { display: none; }
  .intro-reglages > .puces {
    grid-column: 1 / -1; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none;
    margin: 9px -2px 0; padding: 0 2px 2px;
  }
  .intro-reglages > .puces::-webkit-scrollbar { display: none; }
  .intro-reglages .puce { flex: none; padding: 4px 8px; font-size: 12px; }
  .section-tete { padding: 16px 16px 2px; }
  .dessin { padding: 10px 16px 2px; }
  .ligne { padding: 14px 16px 12px; }
  .a-enregistrer { right: 16px; }
  .ligne-pied { margin: 2px 0 0; }
  .ligne { --bulle: 0px; }
  .bulle-haut { display: block; }
  .bulle-bas { display: none; }
  .erreur, .etat-bascule { margin-left: 0; }
  .ligne-textes h4 { font-size: 15.5px; }
  .bulle { min-width: 64px; font-size: 16px; padding: 6px 10px; }
  .etapes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .gouttes { grid-template-columns: 1fr; }
  .rythme { gap: 2px; }
  .jour-nom { font-size: 9.5px; }
  .jour-rond { border-radius: 8px; --mdc-icon-size: 14px; }
  .mois-grille { gap: 3px; }
  .mois-valeur { font-size: 10px; }
  .escalier { gap: 5px; }
  .marche span { font-size: 11px; }
  .lame { flex-direction: column; gap: 6px; }
  .lame-carte { flex: none; }
  .lame-fleche { transform: rotate(90deg); }
  .onglet { padding: 9px 12px; font-size: 14px; }
  /* Base de contrôle */
  .en-ce-moment { padding: 10px 12px; gap: 7px; border-radius: 14px; }
  .maintenant-principal { gap: 8px; }
  .maintenant-sur {
    font-size: 9.5px; line-height: 1.2; white-space: nowrap;
    overflow: hidden; text-overflow: ellipsis;
  }
  .en-ce-moment { --mx: 12px; --my: 10px; }
  .en-ce-moment h2 { margin: 1px 0 2px; font-size: 28px; line-height: 1; }
  .en-ce-moment p { font-size: 13px; line-height: 1.3; }
  .maintenant-icone { width: 34px; height: 34px; border-radius: 10px; --mdc-icon-size: 20px; }
  .en-ce-moment .puces {
    display: flex; flex-wrap: nowrap; gap: 5px; margin-top: 7px;
    max-width: 100%; overflow-x: auto; scrollbar-width: none; overscroll-behavior-inline: contain;
  }
  .en-ce-moment .puces::-webkit-scrollbar, .meteo-ligne::-webkit-scrollbar { display: none; }
  .en-ce-moment .puce {
    flex: 0 0 auto; max-width: 260px; min-height: 24px; padding: 3px 7px;
    border-radius: 7px; font-size: 10.75px; line-height: 1.2; white-space: nowrap;
  }
  .meteo {
    display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 10px;
    padding-top: 7px; border-top: 1px solid rgba(255, 255, 255, .24);
    align-items: center; text-align: left;
  }
  .meteo-haut { grid-row: 1 / span 2; gap: 0; --mdc-icon-size: 0; }
  .meteo-haut > ha-icon { display: none; }
  .meteo-temp { font-size: 17.5px; }
  .meteo-libelle { font-size: 10px; margin-top: 1px; }
  .meteo-ligne {
    display: flex; flex-wrap: nowrap; gap: 5px 10px; width: 100%;
    min-width: 0; overflow-x: auto; scrollbar-width: none; justify-content: flex-start;
  }
  .meteo-ligne span {
    flex: 0 0 auto; min-width: 0; min-height: 0; padding: 0; border-radius: 0;
    font-size: 10.75px; background: none; white-space: nowrap;
  }
  .meteo-ligne span:nth-child(n + 5) { display: none; }
  .meteo-heure { display: none; }
  .en-ce-moment .bouton-blanc {
    padding: 7px 10px; border-radius: 9px; font-size: 12.5px; --mdc-icon-size: 17px;
  }
  .en-ce-moment .maintenant-session { gap: 8px; margin-top: 7px; }
  .tuile-valeur { font-size: 19px; }
  .actions-grille { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; padding: 10px 16px 16px; }
  .action { min-height: 100px; padding: 12px; }
  .zone { padding: 12px 16px; flex-wrap: wrap; }
  .zone-boutons { width: 100%; justify-content: flex-start; padding-left: 50px; }
  .frise-ligne, .frise-heures { grid-template-columns: 70px minmax(0, 1fr); }
  .frise-zones { padding: 6px 16px 4px; }
  .frise-heures { padding: 0 16px; }
  .frise-vide, .totaux, .entete-journal { padding-left: 16px; padding-right: 16px; }
  .session { padding: 12px 16px; }
  .historique li { grid-template-columns: minmax(0, 1fr); gap: 2px; padding: 12px 16px; }
  .etat-bandeau, .machine, .budget, .reservoir, .travail, .pousse, .ligne-bascule,
  .liste-simple, .catalogue, .vide, details.pourquoi { padding-left: 16px; padding-right: 16px; }
  .rangee-boutons { padding: 4px 16px 16px; }
  .section .tuiles { padding: 10px 16px 16px; }
  .section .puces { padding: 0 16px 14px; }
  .bascule-vues button { padding: 7px 11px; }
  .barre h1 { font-size: 18px; }
  .accueil-titre-integration { display: none; }
}
@container page (max-width: 460px) {
  .barre:has(.bascule-vues) h1 {
    position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
    overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0;
  }
  .barre:has(.bascule-vues) .bascule-vues { margin-left: auto; }
}

/* Typographie commune : la hiérarchie reste la même dans toutes les pages, mais elle s'adapte à
   la largeur réellement disponible dans Home Assistant. Les dimensions tactiles ne changent pas. */
.page { font-size: 13.5px; }
.barre h1 { font-size: 18px; }
.choix-instance, .bascule-vues button, .onglet { font-size: 13px; }
.recherche-reglages input { font-size: 14px; }
.resultat-titre, .intro-onglet p, .bouton-texte { font-size: 13.5px; }
.resultat-chemin, .puce, .groupe-installation h2 { font-size: 12px; }
.accueil h2, .produit-bandeau h2 { font-size: 17px; }
.en-ce-moment p { font-size: 16px; }
.accueil p, .section-tete p, .mode-detail-tete p, .mode-liens,
.mode-action-corps > p, .liste-simple li, details.pourquoi, .vide { font-size: 13px; }
.section-tete h3, .mode-detail-tete h3 { font-size: 16px; }
.ligne-textes h4, .historique b, .catalogue li b { font-size: 14.5px; }
.ligne-textes p, .legende li, .note, .erreur, .avertissement-reglage,
.lecture-seule, .frise-vide, .budget-chiffres { font-size: 12.5px; }
.ligne-textes p { overflow-wrap: anywhere; }
.bulle, .budget-chiffres b, .session-mm { font-size: 16px; }
.tuile-valeur, .etat-bandeau b, .machine-texte b { font-size: 19px; }
.tuile-valeur.petite { font-size: 16px; }
.pousse-texte b { font-size: 24px; }
.pousse-texte p, .etat-bandeau p, .machine-texte small { font-size: 13px; }
.lame-carte strong { font-size: 22px; }
.dose output { font-size: 26px; }
.meteo-temp { font-size: 24px; }
.meteo-grande { font-size: 38px; }
.meteo-etat { font-size: 15px; }
.mesure-meteo > b { font-size: 15px; }
.jours-meteo li, .lignes-meteo li > span, .entrees-meteo { font-size: 13px; }
.lignes-meteo li > b { font-size: 14.5px; }
.action b { font-size: 14px; }
.action small, .historique time, .historique .meta,
.catalogue li, .note-produit, .totaux, .reservoir-legende { font-size: 12px; }
.bouton-plein, .bouton-contour { font-size: 14px; }
.petit-bouton, .bouton-blanc { font-size: 13px; }
.barre-enregistrer .resume, .toast { font-size: 13.5px; }
.barre-enregistrer .resume small { font-size: 12px; }
.dialogue-tete h2 { font-size: 18px; }
.dialogue-corps > p { font-size: 13.5px; }
.champ > label, .champ > span, .case, .choix-mode b { font-size: 14px; }
.champ small, .case small, .choix-mode small { font-size: 12.5px; }
.mode-raccourci-texte b { font-size: 14px; }
.mode-raccourci-texte small { font-size: 12px; }

@container page (max-width: 900px) {
  .page { font-size: 13.25px; }
  .barre h1 { font-size: 17.5px; }
  .accueil h2, .produit-bandeau h2 { font-size: 16.5px; }
  .en-ce-moment p { font-size: 15px; }
  .section-tete h3, .mode-detail-tete h3 { font-size: 15.5px; }
  .ligne-textes h4, .historique b, .catalogue li b { font-size: 14px; }
  .tuile-valeur, .etat-bandeau b, .machine-texte b { font-size: 18px; }
  .pousse-texte b { font-size: 22px; }
  .lame-carte strong { font-size: 21px; }
  .dose output { font-size: 25px; }
  .meteo-temp { font-size: 21px; }
  .meteo-grande { font-size: 34px; }
}

@container page (max-width: 600px) {
  .page { font-size: 13px; }
  .barre h1 { font-size: 17px; }
  .choix-instance, .bascule-vues button, .onglet { font-size: 12.5px; }
  /* 16 px empêche le navigateur mobile de zoomer au focus d'un champ. */
  .recherche-reglages input,
  .champ input:not([type="checkbox"]):not([type="radio"]), .champ select, .champ textarea { font-size: 16px; }
  .resultat-titre, .intro-onglet p, .bouton-texte { font-size: 13px; }
  .accueil h2, .produit-bandeau h2 { font-size: 16px; }
  .en-ce-moment p { font-size: 13px; }
  .accueil p, .section-tete p, .mode-detail-tete p, .mode-liens,
  .mode-action-corps > p, .liste-simple li, details.pourquoi, .vide { font-size: 12.5px; }
  .section-tete h3, .mode-detail-tete h3 { font-size: 15px; }
  .ligne-textes h4, .historique b, .catalogue li b { font-size: 14px; }
  .ligne-textes p, .legende li, .note, .erreur, .avertissement-reglage,
  .lecture-seule, .frise-vide, .budget-chiffres { font-size: 12px; }
  .bulle, .budget-chiffres b, .session-mm { font-size: 15px; }
  .tuile-valeur, .etat-bandeau b, .machine-texte b { font-size: 17px; }
  .tuile-valeur.petite { font-size: 15px; }
  .pousse-texte b { font-size: 20px; }
  .pousse-texte p, .etat-bandeau p, .machine-texte small { font-size: 12.5px; }
  .lame-carte strong { font-size: 20px; }
  .dose output { font-size: 24px; }
  .meteo-temp { font-size: 17.5px; }
  .meteo-grande { font-size: 30px; }
  .meteo-etat { font-size: 14px; }
  .mesure-meteo > b { font-size: 14px; }
  .jours-meteo li, .lignes-meteo li > span, .entrees-meteo { font-size: 12.5px; }
  .lignes-meteo li > b { font-size: 14px; }
  .action b { font-size: 13.5px; }
  .bouton-plein, .bouton-contour { font-size: 13.5px; }
}
:host([narrow]) .dialogue-tete h2 { font-size: 17px; }
:host([narrow]) .dialogue-corps > p { font-size: 12.5px; }
:host([narrow]) .champ > label, :host([narrow]) .champ > span,
:host([narrow]) .case, :host([narrow]) .choix-mode b { font-size: 13.5px; }
:host([narrow]) .champ small, :host([narrow]) .case small,
:host([narrow]) .choix-mode small { font-size: 12px; }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
}

/* ── Refonte 1.0 : les instruments, le bulletin, les actions et les titres ──
   Ce bloc est volontairement à la fin : il dit le nouveau dessin, les règles d'avant restent la base. */
.section-tete h3, .bulletin h3 { font-family: var(--gz-police-aff); font-size: 22px; font-weight: 600; letter-spacing: .01em; line-height: 1.1; }
@container page (max-width: 900px) { .section-tete h3, .bulletin h3 { font-size: 20px; } }
.instruments { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.instruments .section { margin: 0; }

/* Bulletin : de la prose posée sur la page, sans cadre ni icône. */
.bulletin { background: none; border: none; border-radius: 0; padding: 4px 2px; }
.bulletin-icone { display: none; }
.bulletin p { font-size: 17px; line-height: 1.5; max-width: 58ch; }

/* Réserve du sol : une éprouvette, le trait rouge en travers. */
.tuile.reserve .tuile-valeur { font-family: var(--gz-police-aff); font-size: 56px; font-weight: 600; line-height: .95; }
.tuile.reserve .tuile-valeur small { font-size: .4em; font-weight: 500; color: var(--gz-doux); }
.eprouvette-ligne { display: flex; align-items: flex-end; gap: 18px; padding-top: 6px; }
.eprouvette { position: relative; width: 150px; height: 170px; flex: none; }
.eprouvette-tube {
  position: absolute; left: 0; top: 0; bottom: 0; width: 54px; overflow: hidden;
  border: 2px solid color-mix(in srgb, var(--gz-texte) 28%, var(--gz-carte)); border-radius: 27px 27px 12px 12px; background: var(--gz-surface);
}
.eprouvette-tube i {
  position: absolute; left: 0; right: 0; bottom: 0; transition: height .4s;
  background: repeating-linear-gradient(0deg, rgba(255, 255, 255, .1) 0 6px, transparent 6px 12px), var(--couleur, var(--gz-eau));
}
.eprouvette-seuil { position: absolute; left: 0; width: 66px; border-top: 2px solid var(--gz-rouge); }
.eprouvette-seuil span { position: absolute; left: 70px; top: -10px; width: 80px; font-size: 12.5px; line-height: 1.2; font-weight: 500; color: var(--gz-rouge); }

/* Risque : quatre crans, le niveau actuel allumé. */
.echelle-risque { list-style: none; margin: 4px 0 2px; padding: 0; display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
.echelle-risque li {
  padding: 6px 4px; text-align: center; font-size: 13px; border-radius: 6px;
  background: var(--gz-surface); color: var(--gz-doux); border: 1px solid var(--gz-trait);
}
.echelle-risque li.on { background: color-mix(in srgb, var(--gz-ambre) 18%, var(--gz-carte)); color: #92400e; border-color: var(--gz-ambre); font-weight: 600; }
.echelle-risque li.on.bas { background: color-mix(in srgb, var(--gz-accent) 16%, var(--gz-carte)); color: var(--gz-accent-fort); border-color: var(--gz-accent); }
.echelle-risque li.on.haut { background: color-mix(in srgb, var(--gz-rouge) 16%, var(--gz-carte)); color: #b91c1c; border-color: var(--gz-rouge); }
:host([sombre]) .echelle-risque li.on { color: #fbbf24; }
:host([sombre]) .echelle-risque li.on.bas { color: var(--gz-accent); }
:host([sombre]) .echelle-risque li.on.haut { color: #f87171; }

/* Eau de la semaine : le repère est un trait pointillé, la barre est plus franche. */
.budget-rail { height: 18px; border-radius: 9px; border: 1.5px solid color-mix(in srgb, var(--gz-texte) 22%, var(--gz-carte)); overflow: visible; }
.budget-rail i { border-radius: 7px; }
.budget-plancher { width: 0; margin-left: 0; border-left: 2px dashed var(--gz-texte); background: none; border-radius: 0; }

/* Échéances : deux lignes, sans carte dans la carte. */
.tuiles.echeances { grid-template-columns: 1fr; }
.section .echeances .tuile { background: none; border: none; border-top: 1.5px dashed color-mix(in srgb, var(--gz-texte) 24%, var(--gz-carte)); border-radius: 0; padding: 12px 0 4px; }
.section .echeances .tuile:first-child { border-top: none; padding-top: 2px; }

/* Actions : des rangées, la principale pleine. */
.actions-grille { grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
.action {
  display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: 12px; row-gap: 1px; align-items: center;
  min-height: 0; padding: 12px 14px; border-width: 1.5px; border-radius: 12px; background: transparent;
}
.action-icone { grid-row: 1 / 3; width: 36px; height: 36px; }
.action b { grid-column: 2; align-self: end; }
.action small { grid-column: 2; align-self: start; }
.action.eau { background: var(--gz-eau); border-color: var(--gz-eau); color: #fff; }
.action.eau small { color: rgba(255, 255, 255, .88); }
.action.eau .action-icone { background: rgba(255, 255, 255, .2); color: #fff; }
.action.eau:hover { background: color-mix(in srgb, var(--gz-eau) 88%, #000); }

/* Fenêtres de confirmation : un titre en condensé, de l'air, des quantités en pastilles. */
dialog.dialogue { border-radius: 20px; box-shadow: 0 24px 80px rgba(0, 0, 0, .4); }
dialog.dialogue::backdrop { background: rgba(10, 18, 12, .6); }
.dialogue-tete { align-items: flex-start; padding: 22px 16px 6px 24px; }
.dialogue-tete .action-icone { display: none; }
.dialogue-tete h2, :host([narrow]) .dialogue-tete h2 {
  font-family: var(--gz-police-aff); font-size: 31px; font-weight: 600; line-height: 1.05; letter-spacing: .005em; text-wrap: balance; padding-top: 2px;
}
.dialogue-corps { padding: 8px 24px; gap: 18px; }
.dialogue-corps > p, :host([narrow]) .dialogue-corps > p { font-size: 15px; }
.dialogue-pied { padding: 16px 24px 22px; border-top: none; }
.dose output { font-family: var(--gz-police-aff); font-size: 46px; font-weight: 600; line-height: 1; }
.raccourcis { gap: 8px; }
.raccourcis .petit-bouton { border-radius: 999px; padding: 7px 14px; font-weight: 600; }
.raccourcis .petit-bouton[aria-pressed="true"] { background: var(--gz-texte); color: var(--gz-carte); border-color: var(--gz-texte); }
.choix-mode { border-width: 1.5px; border-radius: 12px; padding: 11px 14px; }
.plan-zones { border-width: 1.5px; border-radius: 12px; }
.effet-semaine { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border-radius: 12px; background: var(--gz-surface); border: 1px solid var(--gz-trait); }
.effet-semaine p { margin: 0; font-size: 15px; color: var(--gz-texte); }
.effet-semaine .note.alerte { padding: 0; background: none; color: var(--gz-rouge); }

/* Onglet Arrosage : le verdict est la phrase de la page, la frise est faite de bandes de gazon. */
.section.tete-onglet { background: none; border: none; border-radius: 0; overflow: visible; padding: 4px 2px; }
.tete-onglet .etat-bandeau { padding: 0 0 6px; }
.tete-onglet .etat-icone, .tete-onglet .etat-bandeau small { display: none; }
.tete-onglet .etat-bandeau b {
  font-family: var(--gz-police-aff); font-size: clamp(36px, 8cqi, 64px); font-weight: 600; line-height: .96; margin: 0; text-wrap: balance;
}
.tete-onglet .etat-bandeau p { font-size: 17px; color: var(--gz-texte); max-width: 56ch; margin-top: 12px; }
.tete-onglet .rangee-boutons { padding: 8px 0 4px; }
.tete-onglet .travail, .tete-onglet .plan, .tete-onglet .deroule { margin-inline: 0; }
.frise-rail {
  height: 26px; border-radius: 6px; background-color: var(--gz-gazon-a);
  background-image: repeating-linear-gradient(90deg, transparent 0, transparent calc(100% / 24), var(--gz-gazon-b) calc(100% / 24), var(--gz-gazon-b) calc(100% / 12));
}
.frise-rail i { top: 3px; bottom: 3px; box-shadow: 0 0 0 1.5px var(--gz-craie); }
.session-mm { font-family: var(--gz-police-aff); font-size: 28px; font-weight: 600; }

/* Le débit d'une zone, modifiable d'un clic. */
.lien-debit {
  display: inline-flex; align-items: center; gap: 4px; padding: 0; border: none; background: none; cursor: pointer; font: inherit; color: var(--gz-doux);
  border-bottom: 1.5px dashed color-mix(in srgb, var(--gz-texte) 35%, var(--gz-carte)); --mdc-icon-size: 14px;
}
.lien-debit:hover { color: var(--gz-texte); border-bottom-color: var(--gz-texte); }
.nombre-unite { display: flex; align-items: center; gap: 10px; }
.nombre-unite input { width: 120px; }
.dialogue-corps details.pourquoi { border-top: 1.5px dashed color-mix(in srgb, var(--gz-texte) 24%, var(--gz-carte)); padding: 12px 0 0; font-size: 14.5px; }
.dialogue-corps details.pourquoi summary { font-size: 14.5px; }
.dialogue-corps details.pourquoi[open] { display: flex; flex-direction: column; gap: 12px; }
.dialogue-corps details.pourquoi > * + * { margin-top: 12px; }
.pas-liste { margin: 0; padding-left: 22px; display: flex; flex-direction: column; gap: 4px; font-size: 14.5px; list-style: decimal; }
.deux { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
@container page (max-width: 640px) { .deux { grid-template-columns: 1fr; } }

/* Onglet Tonte : la machine, les trois portes, la frise des fenêtres, la règle de hauteur. */
.machine-tete .machine { padding: 0 0 4px; gap: 16px; flex-wrap: wrap; }
.machine-tete .machine-icone { width: 56px; height: 56px; border-radius: 14px; }
.machine-tete .machine-texte b { font-family: var(--gz-police-aff); font-size: 30px; font-weight: 600; line-height: 1.05; }
.machine-tete .machine-texte small { font-size: 15px; }
.batterie { width: 120px; height: 8px; border-radius: 5px; background: var(--gz-piste); overflow: hidden; margin-top: 6px; }
.batterie i { display: block; height: 100%; background: var(--gz-accent); }
.machine-suite { margin-left: auto; text-align: right; }
.machine-suite small { display: block; font-size: 13px; color: var(--gz-doux); }
.machine-suite b { font-family: var(--gz-police-aff); font-size: 26px; font-weight: 600; line-height: 1.05; }
.portes { display: grid; grid-template-columns: 1fr; padding: 8px 20px 14px; }
@container page (min-width: 700px) { .portes { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
.porte {
  --etat: var(--gz-accent); position: relative; display: flex; flex-direction: column; gap: 4px; padding: 18px 16px 14px;
  border-top: 1.5px dashed color-mix(in srgb, var(--gz-texte) 24%, var(--gz-carte));
}
.porte:first-child { border-top: none; }
@container page (min-width: 700px) { .porte { border-top: none; border-left: 1.5px dashed color-mix(in srgb, var(--gz-texte) 24%, var(--gz-carte)); } .porte:first-child { border-left: none; } }
.porte::before { content: ""; position: absolute; left: 16px; right: 16px; top: 0; height: 5px; border-radius: 3px; background: var(--etat); }
.porte[data-etat="attention"] { --etat: var(--gz-ambre); }
.porte[data-etat="non"] { --etat: var(--gz-rouge); }
.porte h4 { margin: 6px 0 0; font-size: 14px; font-weight: 600; color: var(--gz-doux); }
.porte .etat { font-family: var(--gz-police-aff); font-size: 30px; font-weight: 600; line-height: 1; color: var(--etat); }
:host([sombre]) .porte[data-etat="oui"] .etat { color: var(--gz-accent); }
.porte p { margin: 0; font-size: 14px; color: var(--gz-doux); line-height: 1.4; }
.section.ruban-section {
  --mx: 20px; border: none; color: var(--gz-craie); background-color: var(--gz-gazon-a);
  background-image: repeating-linear-gradient(90deg, transparent 0, transparent calc(100% / 24), var(--gz-gazon-b) calc(100% / 24), var(--gz-gazon-b) calc(100% / 12));
}
.ruban-section .section-tete h3, .ruban-section .section-tete p { color: var(--gz-craie); }
.ruban-section .section-tete p { opacity: .88; }
.ruban-section .ruban-jour { margin: 0; padding-top: 38px; }
.ruban-section .ruban-jour.reglage { padding-top: 12px; }
.ruban-jour .rang-t { position: relative; z-index: 4; }
.regle-coupe { padding: 34px 28px 6px; }
.regle-piste {
  position: relative; height: 16px; border-radius: 5px; border: 1px solid color-mix(in srgb, var(--gz-texte) 28%, var(--gz-carte)); background: var(--gz-surface);
}
.regle-plage { position: absolute; top: 0; bottom: 0; background: var(--gz-accent-doux); border-left: 2px solid var(--gz-accent); border-right: 2px solid var(--gz-accent); }
.regle-repere { position: absolute; top: -6px; bottom: -6px; width: 0; border-left: 3px solid var(--gz-rouge); }
.regle-repere.ok { border-left-color: var(--gz-accent); }
.regle-repere.haut { border-left-color: var(--gz-ambre); }
.regle-repere.conseil { border-left-color: var(--gz-accent); }
.regle-repere span { position: absolute; top: 26px; left: 0; transform: translateX(-50%); white-space: nowrap; font-size: 13px; font-weight: 600; color: var(--gz-rouge); }
.regle-repere.ok span { color: var(--gz-accent-fort); }
.regle-repere.haut span { color: #92400e; }
.regle-repere.conseil span { top: auto; bottom: 26px; color: var(--gz-accent-fort); }
:host([sombre]) .regle-repere.ok span, :host([sombre]) .regle-repere.conseil span { color: var(--gz-accent); }
:host([sombre]) .regle-repere.haut span { color: #fbbf24; }
.regle-axe { position: relative; height: 22px; margin-top: 30px; font-size: 12px; color: var(--gz-doux); }
.regle-axe span { position: absolute; transform: translateX(-50%); font-variant-numeric: tabular-nums; }
.regle-textes { padding: 4px 20px 8px; display: flex; flex-direction: column; gap: 6px; }
.regle-textes p { margin: 0; font-size: 14px; color: var(--gz-doux); line-height: 1.45; }

/* Onglet Gazon : le mode est la phrase de la page, l'escalier montre où en sont les graines. */
.phase-mode { margin-top: 6px !important; font-size: 14px !important; color: var(--gz-doux) !important; }
.escalier-mode { padding: 22px 0 4px; }
.escalier-piste { position: relative; padding-top: 30px; }
.etapes {
  position: relative; list-style: none; margin: 0; padding: 0; display: flex; overflow: hidden;
  border: 1.5px solid color-mix(in srgb, var(--gz-texte) 28%, var(--gz-carte)); border-radius: 10px; background: var(--gz-surface);
}
.etapes li {
  min-width: 0; padding: 14px 12px 14px; display: flex; flex-direction: column; gap: 2px;
  border-left: 1.5px dashed color-mix(in srgb, var(--gz-texte) 24%, var(--gz-carte));
}
.etapes li:first-child { border-left: none; }
.etapes li b { font-family: var(--gz-police-aff); font-size: 20px; font-weight: 600; line-height: 1.1; overflow-wrap: normal; hyphens: auto; }
.etapes li span { font-size: 13px; color: var(--gz-doux); }
.etapes li.ici { background: var(--gz-accent-doux); }
.etapes .suspendu {
  position: absolute; left: 0; bottom: 0; height: 7px;
  background: repeating-linear-gradient(135deg, var(--gz-rouge) 0 5px, transparent 5px 9px);
}
.escalier-piste .ici-marque {
  position: absolute; top: 0; transform: translateX(-50%); background: var(--gz-texte); color: var(--gz-carte);
  font-size: 12.5px; font-weight: 600; line-height: 1; padding: 5px 8px; border-radius: 5px; white-space: nowrap;
}
.escalier-piste .ici-marque::after {
  content: ""; position: absolute; left: 50%; bottom: -6px; transform: translateX(-50%); border: 6px solid transparent; border-top-color: var(--gz-texte); border-bottom: 0;
}
.escalier-note { margin: 8px 0 0; font-size: 13.5px; color: var(--gz-doux); }
.tuile.hauteur .tuile-valeur { font-family: var(--gz-police-aff); font-size: 52px; font-weight: 600; line-height: .95; }
.reservoir-rail { height: 34px; border-radius: 9px; border-width: 1.5px; }
.reservoir-eau { background: repeating-linear-gradient(90deg, rgba(255, 255, 255, .1) 0 6px, transparent 6px 12px), var(--gz-eau); }
@container page (max-width: 640px) { .etapes li { padding: 10px 5px; } .etapes li b { font-size: 14px; } .etapes li span { font-size: 11px; } }

/* Onglet Météo : la température est le titre de la page ; les jours ont leur plage, la pluie sa barre. */
.meteo-maintenant { padding-bottom: 6px; }
.meteo-principal { padding: 4px 0 8px; --mdc-icon-size: 72px; }
.meteo-principal small { text-transform: none; letter-spacing: 0; font-size: 14px; font-weight: 600; }
.meteo-grande { font-family: var(--gz-police-aff); font-weight: 600; font-size: clamp(64px, 9cqi, 104px); line-height: .95; }
.meteo-etat { font-size: 18px; }
.mesures-meteo { padding: 4px 0 0; }
.mesure-meteo { border: 1px solid var(--gz-trait); background: var(--gz-carte); }
.mesure-meteo > b { font-family: var(--gz-police-aff); font-weight: 600; font-size: 26px; line-height: 1; }
.jours-meteo li { grid-template-columns: minmax(92px, auto) 28px minmax(60px, 1fr) auto minmax(96px, auto); }
.jours-meteo li { border-top: 1.5px dashed var(--gz-trait-fort, var(--gz-trait)); }
.jours-meteo li:first-child { border-top: none; }
.plage-t { position: relative; height: 10px; border-radius: 5px; background: var(--gz-surface); border: 1px solid var(--gz-trait); }
.plage-t.vide-plage { border-color: transparent; background: none; }
.plage-t i { position: absolute; top: -1px; bottom: -1px; border-radius: 5px; background: linear-gradient(90deg, var(--gz-eau), var(--gz-soleil-peint)); }
.jour-pluie { display: grid; gap: 3px; justify-items: end; }
.barre-pluie { display: block; width: 100%; height: 7px; border-radius: 4px; background: var(--gz-surface); border: 1px solid var(--gz-trait); position: relative; overflow: hidden; }
.barre-pluie i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--gz-eau); }
.courbe-heures { position: relative; padding: 6px 20px 4px; }
.courbe-heures svg { width: 100%; height: 150px; display: block; }
.courbe-heures .t-ligne { fill: none; stroke: var(--gz-soleil-peint); stroke-width: 2.4; vector-effect: non-scaling-stroke; stroke-linecap: round; stroke-linejoin: round; }
.courbe-heures .pluie-b { fill: var(--gz-eau); }
.courbe-heures .grille { stroke: var(--gz-trait); stroke-width: 1; vector-effect: non-scaling-stroke; }
.courbe-bornes { display: flex; justify-content: space-between; font-size: 12.5px; color: var(--gz-doux); font-variant-numeric: tabular-nums; }
@container page (max-width: 640px) { .jours-meteo li { grid-template-columns: minmax(84px, auto) 26px minmax(0, 1fr) auto; } .jours-meteo .jour-pluie { display: none; } }

/* Onglet Produits : le produit conseillé est le titre de la page. */
.produit-bandeau, .produit-bandeau.a-preparer { background: none; color: var(--gz-texte); padding: 4px 2px; border-radius: 0; }
.produit-bandeau .maintenant-icone { display: none; }
.produit-bandeau .maintenant-sur { color: var(--gz-doux); font-size: 15px; font-weight: 600; text-transform: none; letter-spacing: 0; opacity: 1; }
.produit-bandeau h2 { font-family: var(--gz-police-aff); font-weight: 600; font-size: clamp(34px, 5cqi, 54px); line-height: .98; margin: 4px 0 8px; }
.produit-bandeau p { opacity: 1; color: var(--gz-texte); font-size: 16px; max-width: 56ch; }
.produit-bandeau .puce { background: #7c3aed; color: #fff; }
.produit-bandeau.a-preparer .puce { background: #b45309; }
.pertinence { margin-top: 12px; max-width: 260px; height: 10px; border-radius: 6px; background: var(--gz-trait); overflow: hidden; }
.pertinence i { display: block; height: 100%; background: #7c3aed; }
.produit-bandeau.a-preparer .pertinence i { background: #b45309; }

/* Bandeau « En ce moment » : les capteurs qui ne répondent pas encore. */
.capteurs-attente { margin-top: 12px; }
.capteurs-attente p { margin: 0 0 8px; font-size: 15px; }
.capteurs-attente ul { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px 14px; }
.capteurs-attente li { display: inline-flex; align-items: center; gap: 5px; font-size: 14px; --mdc-icon-size: 16px; }
.capteurs-attente li.att { opacity: .75; font-style: italic; }


@container page (max-width: 640px) { .dialogue-corps { padding: 8px 18px; } .dialogue-pied { padding: 14px 18px 20px; } }

/* Carte « Commander la tondeuse » : le pilote, le schéma garage → volet → pelouse, les raisons. */
:host { --gz-trait-fort: color-mix(in srgb, var(--gz-texte) 32%, transparent); }
.pilote-l { display: flex; gap: 12px; align-items: flex-start; font-size: 15px; margin: 2px 0 6px; }
.pilote-l > div > b { display: block; font-weight: 600; }
.pilote-l span:not(.pilote-point) { display: block; color: var(--gz-doux); font-size: 14.5px; }
.pilote-l p { margin: 4px 0 0; font-size: 14.5px; color: var(--gz-doux); }
.pilote-l p b { color: var(--gz-texte); font-weight: 600; }
.pilote-point { width: 12px; height: 12px; border-radius: 50%; margin-top: 6px; flex: none; border: 2px solid var(--gz-trait-fort); }
.pilote-point.actif { background: var(--gz-gazon-a); border-color: var(--gz-gazon-a); }
.pilote-point.observation { background: var(--gz-soleil-peint); border-color: var(--gz-ambre); }
.trajet { position: relative; display: grid; grid-template-columns: 1fr 120px 1fr; align-items: start; padding: 10px 0 6px; }
.trajet::before { content: ""; position: absolute; left: 14%; right: 14%; top: 44px; border-top: 2px dashed var(--gz-trait-fort); }
.tj-lieu, .tj-porte { position: relative; display: grid; justify-items: center; gap: 4px; text-align: center; font-size: 13.5px; color: var(--gz-doux); }
.tj-lieu b, .tj-porte b { color: var(--gz-texte); font-weight: 600; font-size: 15px; }
.tj-ico { width: 68px; height: 68px; border-radius: 50%; display: grid; place-items: center; border: 2px dashed var(--gz-trait-fort); background: var(--gz-carte); color: var(--gz-doux); position: relative; z-index: 1; --mdc-icon-size: 30px; }
.tj-lieu.ici .tj-ico { border-style: solid; border-color: var(--gz-gazon-a); background: color-mix(in srgb, var(--gz-gazon-a) 16%, var(--gz-carte)); color: var(--gz-gazon-a); }
.tj-lieu.tj-gazon .tj-ico { border-radius: 18px; }
.tj-lieu.tj-gazon.ici .tj-ico { background: repeating-linear-gradient(90deg, color-mix(in srgb, var(--gz-gazon-a) 16%, var(--gz-carte)) 0 9px, color-mix(in srgb, var(--gz-gazon-a) 30%, var(--gz-carte)) 9px 18px); }
.tj-cadre { position: relative; width: 40px; height: 68px; border: 2px solid var(--gz-trait-fort); border-bottom-width: 4px; border-radius: 6px 6px 0 0; overflow: hidden; background: var(--gz-carte); z-index: 1; }
.tj-cadre i { position: absolute; left: 0; right: 0; top: 0; background: repeating-linear-gradient(0deg, var(--gz-doux) 0 4px, transparent 4px 7px); transition: height .5s; }
.tj-porte.open .tj-cadre { border-color: var(--gz-gazon-a); }
.tj-porte.open .tj-cadre i { background: repeating-linear-gradient(0deg, var(--gz-gazon-a) 0 4px, transparent 4px 7px); }
.tj-porte.opening .tj-cadre, .tj-porte.closing .tj-cadre { border-color: var(--gz-ambre); }
.tj-porte.opening .tj-cadre i, .tj-porte.closing .tj-cadre i { background: repeating-linear-gradient(0deg, var(--gz-ambre) 0 4px, transparent 4px 7px); }
.trajet.anomalie .tj-cadre { border-color: var(--gz-rouge); }
.trajet.anomalie .tj-cadre i { background: repeating-linear-gradient(0deg, var(--gz-rouge) 0 4px, transparent 4px 7px); }
.trajet.anomalie .tj-porte span { color: var(--gz-rouge); font-weight: 600; }
.raisons { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 4px; font-size: 14px; color: var(--gz-doux); }
.raisons b { color: var(--gz-texte); font-weight: 600; }
.carte-garage .etat-garage { margin: 0 0 4px; }
.carte-garage .commandes-garage { padding: 0; }
.gar-reg { list-style: none; margin: 10px 0 12px; padding: 0; display: grid; }
.gar-reg li { display: grid; gap: 2px; padding: 10px 0; border-top: 1.5px dashed var(--gz-trait-fort); }
.gar-reg b { font-weight: 600; }
.gar-reg span { font-size: 14px; color: var(--gz-doux); }

.ruban-jour .avec-courbe .piste { height: 62px; }
.ruban-jour .courbe-t { position: absolute; left: 0; width: 100%; top: 26px; height: 34px; overflow: visible; }
.ruban-jour .courbe-t polyline { fill: none; stroke: var(--gz-craie); stroke-width: 2px; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.ruban-jour .t-etiquette { position: absolute; transform: translateX(-50%); font-size: 12px; font-weight: 600; line-height: 1; font-variant-numeric: tabular-nums; }
.ruban-jour .t-etiquette.bas { top: 40px; }
.ruban-jour .t-etiquette.haut { top: 12px; }

.en-ce-moment .badge-canicule { display: inline-block; margin-left: 8px; padding: 2px 9px; border-radius: 999px; background: var(--gz-craie); color: #8a1f13; font-size: 12.5px; font-weight: 600; line-height: 1.3; vertical-align: 1px; }

/* Les quatre repères du bandeau « En ce moment ». */
.faits-jour { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 18px 0; margin: 20px 0 4px; }
.fait-jour { padding: 0 14px 0 16px; border-left: 1.5px dashed rgba(244, 247, 238, .5); min-width: 0; }
.fait-jour dt { font-size: 13.5px; opacity: .9; }
.fait-jour dd { margin: 2px 0 0; font-family: var(--gz-police-aff); font-size: 30px; font-weight: 600; line-height: 1.05; font-variant-numeric: tabular-nums; }
.fait-jour small { display: block; margin-top: 2px; font-size: 13.5px; opacity: .88; line-height: 1.3; }
.bascule-jour { position: relative; display: block; width: 46px; height: 26px; margin-top: 8px; padding: 0; border: 1.5px solid rgba(244, 247, 238, .7); border-radius: 999px; background: rgba(14, 20, 16, .3); cursor: pointer; }
.bascule-jour i { position: absolute; top: 2px; left: 2px; width: 19px; height: 19px; border-radius: 50%; background: var(--gz-craie); transition: transform .18s; }
.bascule-jour[aria-checked="true"] { background: rgba(244, 247, 238, .32); }
.bascule-jour[aria-checked="true"] i { transform: translateX(20px); }
.bascule-jour:focus-visible { outline: 2px solid var(--gz-craie); outline-offset: 3px; }
@container page (max-width: 760px) {
  .faits-jour { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .fait-jour:nth-child(odd) { border-left-color: transparent; padding-left: 0; }
}
.fait-jour:only-child, .fait-jour:first-child { padding-left: 0; border-left-color: transparent; }
:host([narrow]) .fait-jour dd { font-size: 24px; white-space: nowrap; }

/* Titres condensés des instruments « Réserve du sol » et « Risque pour le gazon », comme « L'eau de la semaine ». */
.tuile.reserve .tuile-titre, .tuile.risque .tuile-titre { font-family: var(--gz-police-aff); font-size: 22px; font-weight: 600; letter-spacing: .01em; line-height: 1.1; color: var(--gz-texte); }
.tuile.reserve .tuile-titre ha-icon, .tuile.risque .tuile-titre ha-icon { display: none; }

/* Prochaines échéances en liste datée, et carte « Le prochain arrosage ». */
.echeances-liste { list-style: none; margin: 0; padding: 0 20px 14px; display: grid; }
.echeances-liste li { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 14px; align-items: start; padding: 12px 0; border-top: 1.5px dashed var(--gz-trait-fort); }
.echeances-liste li:first-child { border-top: none; padding-top: 2px; }
.ech-date { display: grid; justify-items: center; align-content: center; line-height: 1; padding-top: 2px; }
.ech-date b { font-family: var(--gz-police-aff); font-size: 38px; font-weight: 600; font-variant-numeric: tabular-nums; }
.ech-date span { font-size: 13px; color: var(--gz-doux); margin-top: 3px; }
.ech-date.sans { height: 44px; color: var(--gz-doux); --mdc-icon-size: 28px; }
.echeances-liste li > div > b { font-family: var(--gz-police-aff); font-size: 20px; font-weight: 600; letter-spacing: .01em; }
.echeances-liste li p { margin: 3px 0 0; font-size: 15px; line-height: 1.4; }
.echeances-liste li small { display: block; margin-top: 2px; font-size: 13.5px; color: var(--gz-doux); }
.prochain-corps { padding: 0 20px 18px; }
.prochain-valeur { margin: 0; font-family: var(--gz-police-aff); font-size: 38px; font-weight: 600; line-height: 1.05; }
.prochain-sous { margin: 4px 0 0; font-size: 14px; color: var(--gz-doux); }
.prochain-lignes { margin: 12px 0 0; display: grid; }
.prochain-lignes > div { display: flex; justify-content: space-between; gap: 12px; padding: 9px 0; border-top: 1.5px dashed var(--gz-trait-fort); font-size: 15px; }
.prochain-lignes dt { color: var(--gz-doux); }
.prochain-lignes dd { margin: 0; font-weight: 600; text-align: right; font-variant-numeric: tabular-nums; }
.prochain-note { margin: 10px 0 0; font-size: 13.5px; color: var(--gz-doux); }

/* ══ Page Réglages, d'après la maquette ═════════════════════════════════════════════════════
   En-tête (grand titre + recherche), liste des familles à gauche avec leur nombre de réglages, famille ouverte à
   droite, sections à plat, et — sur page large — chaque réglage en deux colonnes : la question à gauche, la valeur
   en grand, le curseur et la valeur conseillée à droite. Sur page étroite, la liste redevient la barre défilante
   d'avant et les réglages restent empilés. */
.reg-haut { display: flex; flex-wrap: wrap; gap: 14px 28px; align-items: flex-end; justify-content: space-between; }
.reg-titre { margin: 0; font-family: var(--gz-police-aff); font-size: clamp(38px, 6cqi, 58px); font-weight: 600; line-height: .95; }
.reg-titre .reg-pelouse { font-family: inherit; font-size: 15px; font-weight: 500; color: var(--gz-doux); margin-left: 10px; letter-spacing: 0; vertical-align: 6px; }
.reg-haut .recherche-reglages { flex: 0 1 400px; min-width: min(100%, 300px); border: 1.5px solid var(--gz-trait-fort); border-radius: 12px; background: var(--gz-carte); }
.intro-reglages p { margin: 0; color: var(--gz-doux); font-size: 14.5px; line-height: 1.5; max-width: 66ch; }
.intro-reglages .puces { margin-top: 10px; }
.reg-grille { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; align-items: start; }
.reg-contenu { min-width: 0; display: flex; flex-direction: column; gap: 16px; }
.reg-groupe-titre { margin: 0; font-family: var(--gz-police-aff); font-size: 32px; font-weight: 600; line-height: 1.05; }
.reg-n { margin-left: auto; font-size: 12.5px; font-weight: 500; opacity: .75; font-variant-numeric: tabular-nums; }
.reg-rail .onglet .compteur + .reg-n { margin-left: 8px; }

/* Sections à plat : le titre de la section, puis ses réglages séparés par un trait pointillé. */
.reg-contenu .programme-reglages { grid-template-columns: minmax(0, 1fr); gap: 0; }
.reg-contenu .programme-groupe { border: none; border-radius: 0; background: none; overflow: visible; border-top: 1.5px dashed var(--gz-trait-fort); }
.reg-contenu .programme-reglages > .programme-groupe:first-child { border-top: none; }
.reg-contenu .programme-groupe > summary { grid-template-columns: minmax(0, 1fr) auto; padding: 18px 2px 8px; background: none; }
.reg-contenu .programme-groupe > summary:hover, .reg-contenu .programme-groupe[open] > summary { background: none; }
.reg-contenu .programme-groupe > summary .garage-scenario-icone { display: none; }
.reg-contenu .programme-groupe > summary .garage-scenario-texte b { font-family: var(--gz-police-aff); font-size: 22px; font-weight: 600; letter-spacing: .01em; }
.reg-contenu .programme-groupe > summary .garage-scenario-texte small { font-size: 14px; }
.reg-contenu .programme-groupe > .dessin, .reg-contenu .programme-groupe > .lignes,
.reg-contenu .reglage-groupe-corps > .dessin, .reg-contenu .reglage-groupe-corps > .lignes { border-top: none; }
.reg-contenu .ligne { border-top: 1.5px dashed var(--gz-trait-fort); }
.reg-contenu .lignes > .ligne:first-child, .reg-contenu .programme-groupe .lignes > .ligne:first-child { border-top: none; }

@container page (min-width: 900px) {
  .reg-grille { grid-template-columns: 270px minmax(0, 1fr); gap: 34px; }
  .reg-rail { display: grid; gap: 2px; overflow: visible; position: sticky; top: calc(var(--header-height, 56px) + 12px);
    margin: 0; padding: 0; background: none; border-bottom: none; scroll-snap-type: none; }
  .reg-rail .onglet { width: 100%; justify-content: flex-start; gap: 12px; padding: 11px 14px; border: none; border-radius: 12px; margin: 0; font-weight: 500; }
  .reg-rail .onglet:hover { background: var(--gz-accent-doux); color: var(--gz-texte); }
  .reg-rail .onglet[aria-selected="true"] { background: var(--gz-texte); color: var(--gz-carte); }
  .reg-rail .onglet[aria-selected="true"] .reg-n { opacity: .8; }
}

/* Un réglage à curseur ou à bascule, en deux colonnes sur page large. */
@container page (min-width: 1000px) {
  .reg-contenu .ligne:has(> .reglette), .reg-contenu .ligne:has(> .ligne-tete > .bascule) {
    display: grid; grid-template-columns: minmax(0, 1fr) minmax(250px, 340px); column-gap: 28px; row-gap: 2px; align-items: center; padding: 18px 20px;
  }
  .reg-contenu .ligne:has(> .reglette) > .ligne-tete, .reg-contenu .ligne:has(> .ligne-tete > .bascule) > .ligne-tete { display: contents; }
  .reg-contenu .ligne:has(> .reglette) .ligne-icone, .reg-contenu .ligne:has(> .ligne-tete > .bascule) .ligne-icone { display: none; }
  .reg-contenu .ligne:has(> .reglette) .ligne-textes, .reg-contenu .ligne:has(> .ligne-tete > .bascule) .ligne-textes { grid-column: 1; grid-row: 1 / span 3; }
  .reg-contenu .ligne:has(> .reglette) .ligne-textes h4 { font-size: 17px; }
  .reg-contenu .ligne:has(> .reglette) .bulle-haut {
    display: block; grid-column: 2; grid-row: 1; justify-self: start; min-width: 0; padding: 0; background: none;
    font-family: var(--gz-police-aff); font-size: 32px; font-weight: 600; line-height: 1.05; text-align: left;
  }
  .reg-contenu .ligne.change:has(> .reglette) .bulle-haut { color: #b45309; background: none; }
  :host([sombre]) .reg-contenu .ligne.change:has(> .reglette) .bulle-haut { color: #fcd34d; }
  .reg-contenu .ligne:has(> .reglette) > .reglette { grid-column: 2; grid-row: 2; margin-top: 0; }
  .reg-contenu .ligne:has(> .reglette) > .reglette > .bulle-bas { display: none; }
  .reg-contenu .ligne:has(> .reglette) > .ligne-pied { grid-column: 2; grid-row: 3; margin: 0 50px; }
  .reg-contenu .ligne:has(> .ligne-tete > .bascule) .bascule { grid-column: 2; grid-row: 1; justify-self: start; }
  .reg-contenu .ligne:has(> .ligne-tete > .bascule) > .etat-bascule { grid-column: 2; grid-row: 2; margin: 4px 0 0; }
  .reg-contenu .ligne:has(> .reglette) > .avertissement-reglage, .reg-contenu .ligne:has(> .reglette) > .erreur,
  .reg-contenu .ligne:has(> .ligne-tete > .bascule) > .avertissement-reglage { grid-column: 1 / -1; grid-row: auto; margin-left: 0; }
}

/* Journal d'arrosage, d'après la maquette : le jour à gauche, la catégorie et ce qui s'est passé au milieu, la quantité à droite. */
.session { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 16px; align-items: start; padding: 13px 20px; border-top: 1.5px dashed var(--gz-trait-fort); }
.session:first-child { border-top: none; }
.session-jour { grid-column: 1; grid-row: 1; }
.session-jour b { display: block; font-family: var(--gz-police-aff); font-size: 21px; font-weight: 600; line-height: 1.1; letter-spacing: .01em; }
.session-jour small { display: block; margin-top: 3px; font-size: 13px; color: var(--gz-doux); }
.session-corps { grid-column: 1 / -1; grid-row: 2; min-width: 0; }
.session-corps h4 { margin: 0; font-size: 16.5px; font-weight: 600; line-height: 1.25; }
.session-corps p { margin: 3px 0 0; font-size: 14.5px; color: var(--gz-doux); max-width: 70ch; }
.session .session-mm { grid-column: 2; grid-row: 1; font-family: var(--gz-police-aff); font-size: 28px; font-weight: 600; line-height: 1; text-align: right; }
.session-mm small { font-family: inherit; font-size: .5em; font-weight: 500; color: var(--gz-doux); margin-left: 3px; }
.session-corps .etiquette { white-space: nowrap; }
.pastille-source { display: inline-block; margin-right: 8px; padding: 1px 9px; border-radius: 999px; font-size: 12.5px; font-weight: 500; vertical-align: 1px;
  background: color-mix(in srgb, var(--gz-gazon-a) 16%, var(--gz-carte)); color: var(--gz-gazon-a); }
.pastille-source.eau { background: color-mix(in srgb, var(--gz-eau) 18%, var(--gz-carte)); color: var(--gz-eau); }
.pastille-source.sol { background: color-mix(in srgb, var(--gz-ambre) 22%, var(--gz-carte)); color: #92400e; }
.pastille-source.prod { background: color-mix(in srgb, var(--gz-produit) 18%, var(--gz-carte)); color: var(--gz-produit); }
:host([sombre]) .pastille-source { color: var(--gz-accent); }
:host([sombre]) .pastille-source.eau { color: #93c5fd; }
:host([sombre]) .pastille-source.sol { color: #fcd34d; }
:host([sombre]) .pastille-source.prod { color: #c4b5fd; }
@container page (min-width: 640px) {
  .session { grid-template-columns: 112px minmax(0, 1fr) auto; }
  .session-jour { grid-column: 1; grid-row: 1; }
  .session-corps { grid-column: 2; grid-row: 1; }
  .session .session-mm { grid-column: 3; grid-row: 1; }
}

/* La pelouse dans la barre : l'étiquette puis la liste (plusieurs pelouses) ou le nom seul (une). Masquée sur téléphone
   quand il n'y en a qu'une : la barre y est trop étroite et le nom est déjà dans le bandeau. */
.pelouse-barre { display: inline-flex; align-items: center; gap: 8px; flex: none; font-size: 13.5px; color: var(--gz-doux); }
.pelouse-barre .choix-instance { max-width: min(36cqi, 320px); font-size: 14px; font-weight: 600; color: var(--gz-texte); }
.pelouse-barre.unique b { font-weight: 600; font-size: 14px; color: var(--gz-texte); white-space: nowrap; max-width: min(36cqi, 320px); overflow: hidden; text-overflow: ellipsis; }
:host([narrow]) .pelouse-barre > span { display: none; }
/* Avec plusieurs pelouses, la liste ne doit pas pousser « Réglages » hors de la barre : 402 px = menu + liste + pages (cqi : la largeur de la PAGE, pas celle de la fenêtre : la barre latérale de Home Assistant en prend une partie). */
:host([narrow]) .pelouse-barre .choix-instance { max-width: 28cqi; font-size: 13px; }
:host([narrow]) .pelouse-barre.unique { display: none; }

/* Échelle d'ensemble (voir ECHELLE_PANNEAU). La page, la fenêtre de dialogue (hors de la page, dans la
   couche supérieure), la barre « Enregistrer » et la confirmation sont réduites d'un même cran. */
.page, .dialogue, .barre-enregistrer, .toast { zoom: ${ECHELLE_PANNEAU}; }

/* Téléphone : texte un dixième plus grand, gros titres plafonnés (les plafonds sont en pixels de mise en page :
   à l'écran, ils valent ECHELLE_TELEPHONE fois plus). */
:host([narrow]) .page, :host([narrow]) .dialogue, :host([narrow]) .barre-enregistrer, :host([narrow]) .toast { zoom: ${ECHELLE_TELEPHONE}; }
:host([narrow]) .en-ce-moment h2 { font-size: clamp(30px, 8.5cqi, 36px); }
:host([narrow]) .tete-onglet .etat-bandeau b { font-size: clamp(28px, 8cqi, 34px); }
:host([narrow]) .tete-onglet .etat-bandeau p { font-size: 15px; }
:host([narrow]) .meteo-grande { font-size: clamp(42px, 12cqi, 52px); }
:host([narrow]) .produit-bandeau h2 { font-size: clamp(26px, 7cqi, 32px); }
:host([narrow]) .tuile.reserve .tuile-valeur { font-size: 44px; }
:host([narrow]) .bulletin p { font-size: 15px; }
:host([narrow]) .commandes-tondeuse > .rangee-boutons { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
:host([narrow]) .commandes-tondeuse > .rangee-boutons > button { width: 100%; justify-content: center; }
`;

// ─── Le composant ────────────────────────────────────────────────────────────────────────

class GazonIntelligentPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._hass = null;
    this._narrow = false;
    this._etat = "chargement"; // chargement | pret | erreur
    this._messageErreur = "";
    this._donnees = null; // réponse de `reglages/get`
    this._vue = "accueil"; // accueil | reglages
    this._ongletAccueil = "apercu";
    this._brouillon = {}; // réglages du registre modifiés, pas encore enregistrés
    this._brouillonEntites = {}; // réglages de l'installation modifiés
    this._brouillonChoix = {}; // choix modifiés (type de sol), pas encore enregistrés
    this._brouillonAlertes = {}; // téléphones, alertes, IA modifiés (0.93.0), pas encore enregistrés
    this._brouillonPompe = undefined; // pompe choisie (0.94.0) : undefined = pas de changement, "" = aucune
    this._brouillonGarageTondeuse = undefined;
    this._attenteEntites = {}; // valeurs envoyées, en attente du retour d'état
    this._onglet = "tonte";
    this._rechercheReglages = ""; // barre de recherche des réglages, tous onglets confondus
    this._modeReglage = null; // mode regardé dans Réglages → Modes (par défaut : celui du moment)
    this._moisChoisi = {}; // clé du tableau → mois choisi (0 à 11)
    this._enregistrement = false;
    this._refs = null;
    this._minuteurToast = null;
    this._dialogue = null;
    this._historique = null; // entity_id → [{debut, fin}] (ms)
    this._historiqueDate = 0;
    this._prevision = null;
    this._previsionDate = 0;
    this._historiqueTout = false;
    this._commandesEnCours = new Set();
    // Squelette PERSISTANT : seule la page est reconstruite. La barre d'enregistrement garde son
    // animation d'entrée, un message affiché survit à une mise à jour de Home Assistant, et une
    // fenêtre ouverte n'est jamais recréée pendant qu'on y tape.
    this.shadowRoot.innerHTML = `<style>${STYLES}</style>
      <div class="page"></div>
      <div class="barre-enregistrer" role="region" aria-label="Changements"></div>
      <div class="toast" role="status" aria-live="polite"></div>
      <dialog class="dialogue" aria-labelledby="titre-dialogue"></dialog>`;
    this._page = this.shadowRoot.querySelector(".page");
    this._barre = this.shadowRoot.querySelector(".barre-enregistrer");
    this._toast = this.shadowRoot.querySelector(".toast");
    this._fenetre = this.shadowRoot.querySelector("dialog");
    // `close` arrive APRÈS COUP : si une autre fenêtre s'est ouverte entre-temps, son état reste.
    this._fenetre.addEventListener("close", () => {
      if (!this._fenetre.open) this._dialogue = null;
    });
    this.shadowRoot.addEventListener("click", (e) => this._surClic(e));
    this.shadowRoot.addEventListener("input", (e) => this._surSaisie(e));
    this.shadowRoot.addEventListener("change", (e) => this._surChangement(e));

    // ⚠️ ON NE REMPLACE RIEN SOUS LE DOIGT (leçon de la carte, 10/09/2026). Un `click` n'existe
    // que si l'appui et le relâchement tombent sur le MÊME élément : un rendu entre les deux le
    // supprime. Tout rendu dû à Home Assistant attend donc la fin du geste. C'est le `click` qui
    // libère (après sa propre tâche), `pointerup` n'est qu'un filet, et deux secondes au plus
    // évitent une page figée si aucun des deux n'arrive.
    this._gesteEnCours = false;
    this._renduEnAttente = false;
    this._relacher = () => {
      if (!this._gesteEnCours) return;
      this._gesteEnCours = false;
      clearTimeout(this._filetGeste);
      this._rendreSiEnAttente();
    };
    // ⚠️ NI PENDANT UN DÉFILEMENT (0.94.1). Une position remise pendant que le doigt, la molette
    // ou l'élan fait défiler ne tient pas : un rendu à ce moment-là laissait la page tout en haut
    // (17/09, onglet Météo redessiné à chaque relevé de la station). Le rendu attend que
    // rien n'ait bougé depuis 400 ms.
    this._defilementEnCours = false;
    this._page.addEventListener("scroll", () => {
      this._defilementEnCours = true;
      clearTimeout(this._finDefilement);
      this._finDefilement = setTimeout(() => {
        this._defilementEnCours = false;
        this._rendreSiEnAttente();
      }, 400);
    }, { passive: true });
    this.shadowRoot.addEventListener("pointerdown", () => {
      this._gesteEnCours = true;
      clearTimeout(this._filetGeste);
      this._filetGeste = setTimeout(this._relacher, 2000);
    }, true);
    this.shadowRoot.addEventListener("click", () => setTimeout(this._relacher, 0), true);
    this._surPointeurRelache = () => {
      clearTimeout(this._apresGeste);
      this._apresGeste = setTimeout(this._relacher, 150);
    };

    this._avantDepart = (e) => {
      if (this._nombreChangements() > 0) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    // Les étiquettes des frises sont rangées d'après la largeur : on redessine quand elle change.
    this._largeurConnue = 0;
    this._observateur = typeof ResizeObserver === "function"
      ? new ResizeObserver(() => {
        const largeur = this._page.clientWidth;
        this.style.setProperty("--gz-page-width", `${largeur}px`);
        if (this._etat !== "pret" || Math.abs(largeur - this._largeurConnue) < 24) return;
        this._largeurConnue = largeur;
        this._rafraichirDessins();
      })
      : null;
    // Une case de la mosaïque qui grandit (note dépliée, dessin redessiné, autre largeur) reprend
    // aussitôt la bonne hauteur.
    this._observateurCases = typeof ResizeObserver === "function"
      ? new ResizeObserver((entrees) => this._caserMosaique(entrees.map((e) => e.target)))
      : null;
  }

  connectedCallback() {
    installerPolice();
    this.style.setProperty("--gz-page-width", `${this._page.clientWidth}px`);
    this._observateur?.observe(this._page);
    for (const c of this._page.querySelectorAll(".mosaique > .tesselle")) this._observateurCases?.observe(c);
    window.addEventListener("beforeunload", this._avantDepart);
    window.addEventListener("pointerup", this._surPointeurRelache, true);
    window.addEventListener("pointercancel", this._relacher, true);
    clearInterval(this._minuteur);
    this._minuteur = setInterval(() => this._tic(), 1000);
  }

  disconnectedCallback() {
    this._observateur?.disconnect();
    this._observateurCases?.disconnect();
    window.removeEventListener("beforeunload", this._avantDepart);
    window.removeEventListener("pointerup", this._surPointeurRelache, true);
    window.removeEventListener("pointercancel", this._relacher, true);
    clearInterval(this._minuteur);
    // ⚠️ Les arrêts différés du bouton « 5 min » ne sont PAS annulés : quitter la page ne doit
    // pas laisser une vanne ouverte. Ils partent même page fermée (voir `_signalerEchec`).
  }

  set hass(hass) {
    const premier = !this._hass;
    this._hass = hass;
    this.toggleAttribute("sombre", Boolean(hass?.themes?.darkMode));
    if (premier) {
      this._rendre();
      this._charger();
      return;
    }
    this._oublierAttentesArrivees();
    const sombreAvant = this._sombreConnu;
    if (this._etat !== "pret" || !this._aChange()) return;
    const themeChange = sombreAvant !== this._sombreConnu;
    if (this._vue === "reglages" && !themeChange) {
      this._rafraichirValeursReglages();
      return;
    }
    this._rendreQuandLibre();
  }

  get hass() {
    return this._hass;
  }

  set narrow(valeur) {
    const avant = this._narrow;
    this._narrow = Boolean(valeur);
    this.toggleAttribute("narrow", this._narrow);
    if (avant !== this._narrow && this._hass) this._rendre();
  }

  get narrow() {
    return this._narrow;
  }

  set panel(panel) {
    this._panel = panel;
  }

  // Home Assistant passe le chemin sous le panneau : « /reglages » ouvre les réglages, le reste
  // la base de contrôle. Le bouton « retour » du navigateur fonctionne donc entre les deux.
  set route(route) {
    this._route = route;
    const vue = String(route?.path || "").startsWith("/reglages") ? "reglages" : "accueil";
    if (vue !== this._vue) {
      this._vue = vue;
      this._oublierLesConfirmations();
      if (this._hass && this._etat === "pret") this._rendre();
    }
  }

  // Une confirmation d'ordre PHYSIQUE (volet, départ de la tondeuse) ne survit pas à un changement d'onglet ni de
  // vue : sans cela elle réapparaîtrait plus tard, ailleurs, sans nouveau premier clic (relecture croisée A-017).
  _oublierLesConfirmations() {
    this._garageConfirmation = undefined;
    this._tondeuseConfirmation = undefined;
  }

  _choisirVue(vue) {
    if (vue === this._vue) return;
    this._vue = vue;
    this._oublierLesConfirmations();
    const prefixe = this._route?.prefix;
    if (prefixe) {
      const cible = vue === "reglages" ? `${prefixe}/reglages` : prefixe;
      if (window.location.pathname !== cible) {
        window.history.pushState(null, "", cible);
        window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
      }
    }
    this._rendre();
    this._page.scrollTo({ top: 0 });
  }

  // Une seconde : les chronomètres des vannes. Trente secondes : l'heure affichée. Et, quand leur
  // délai est passé, l'historique des vannes (5 min) et la prévision météo (30 min).
  _tic() {
    if (this._etat !== "pret" || this._vue !== "accueil") return;
    const maintenant = Date.now();
    for (const el of this._page.querySelectorAll("[data-chrono]")) {
      const depuis = Date.parse(el.dataset.chrono);
      if (Number.isFinite(depuis)) el.textContent = chronoFr(maintenant - depuis);
    }
    if (maintenant - (this._dernierTicLent || 0) >= 30000) {
      this._dernierTicLent = maintenant;
      for (const el of this._page.querySelectorAll("[data-heure]")) el.textContent = this._texteHeure();
      this._chargerPrevision();
      if (this._ongletAccueil === "arrosage") this._chargerHistorique();
    }
  }

  // ── Données ──

  async _charger(entryId) {
    this._etat = "chargement";
    this._rendre();
    try {
      const message = { type: WS_LIRE };
      const voulu = entryId || this._panel?.config?.entry_id;
      if (voulu) message.entry_id = voulu;
      const donnees = await this._hass.callWS(message);
      this._donnees = donnees;
      this._brouillon = {};
      this._brouillonEntites = {};
      this._brouillonChoix = {};
      this._brouillonAlertes = {};
      this._brouillonPompe = undefined;
      this._brouillonGarageTondeuse = undefined;
      this._attenteEntites = {};
      this._etat = "pret";
      if (!this._groupeExiste(this._onglet)) this._onglet = donnees.registre.groupes[0]?.cle || ONGLET_INSTALLATION.cle;
      this._refs = null;
      this._aChange();
      this._chargerPrevision();
    } catch (e) {
      this._etat = "erreur";
      this._messageErreur = erreurLisible(e);
    }
    this._rendre();
  }

  _groupeExiste(cle) {
    return cle === ONGLET_INSTALLATION.cle || Boolean(this._donnees?.registre.groupes.some((g) => g.cle === cle));
  }

  get _registre() {
    return this._donnees.registre;
  }

  _reglage(cle) {
    if (!this._parCle || this._parCleSource !== this._donnees) {
      this._parCle = new Map(this._registre.reglages.map((r) => [r.cle, r]));
      this._parCleSource = this._donnees;
    }
    return this._parCle.get(cle);
  }

  _defaut(cle) {
    return this._reglage(cle).defaut;
  }

  _enregistree(cle) {
    const v = this._donnees.valeurs?.[cle];
    return v === undefined ? this._defaut(cle) : v;
  }

  _valeur(cle) {
    return cle in this._brouillon ? this._brouillon[cle] : this._enregistree(cle);
  }

  _toutesLesValeurs() {
    const v = {};
    for (const r of this._registre.reglages) v[r.cle] = this._valeur(r.cle);
    return v;
  }

  _changer(cle, valeur) {
    if (egal(valeur, this._enregistree(cle))) delete this._brouillon[cle];
    else this._brouillon[cle] = copie(valeur);
  }

  _entite(cle) {
    const id = this._donnees?.entites?.[cle];
    return id ? this._hass.states[id] : undefined;
  }

  _valeurEntite(cle) {
    if (cle in this._brouillonEntites) return this._brouillonEntites[cle];
    if (cle in this._attenteEntites) return this._attenteEntites[cle].valeur;
    return this._valeurEntiteReelle(cle);
  }

  _valeurEntiteReelle(cle) {
    const etat = this._entite(cle);
    if (!etat) return undefined;
    if (this._donnees.entites[cle].startsWith("switch.")) return etat.state === "on";
    const n = Number.parseFloat(etat.state);
    return Number.isFinite(n) ? n : undefined;
  }

  _oublierAttentesArrivees() {
    const maintenant = Date.now();
    for (const [cle, attente] of Object.entries(this._attenteEntites)) {
      if (egal(this._valeurEntiteReelle(cle), attente.valeur) || maintenant - attente.depuis > 15000) {
        delete this._attenteEntites[cle];
      }
    }
  }

  // Tout ce que la page lit dans Home Assistant.
  _etatsSuivis() {
    const ids = new Set(Object.values(this._donnees?.entites || {}));
    for (const z of this._donnees?.zones || []) {
      if (z.switch) ids.add(z.switch);
      if (z.etat) ids.add(z.etat);
    }
    if (this._donnees?.pompe) ids.add(this._donnees.pompe);
    if (this._donnees?.meteo) ids.add(this._donnees.meteo);
    if (this._vue === "reglages" && this._onglet === ONGLET_ENTITES.cle) {
      for (const source of [...(this._donnees?.sources || []), ...(this._donnees?.liaisons_materiel || [])]) {
        if (source.entity_id) ids.add(source.entity_id);
      }
      if (this._donnees?.garage_tondeuse?.choisie) ids.add(this._donnees.garage_tondeuse.choisie);
    }
    // Onglet Météo ouvert : ses entrées aussi (le vent bouge toutes les minutes, pas besoin de
    // redessiner les autres onglets pour autant). Leurs voisines se relisent au même moment.
    if (this._vue === "accueil" && this._ongletAccueil === "meteo") {
      for (const s of this._donnees?.sources || []) if (s.entity_id) ids.add(s.entity_id);
    }
    ids.add("sun.sun");
    return [...ids];
  }

  // Home Assistant remplace l'objet d'état d'une entité qui change, et garde les autres tels quels :
  // comparer les RÉFÉRENCES suffit, sans sérialiser des attributs de plusieurs kilo-octets à
  // chacune des mises à jour de la maison (plusieurs par seconde).
  _aChange() {
    const refs = this._etatsSuivis().map((id) => this._hass?.states?.[id]);
    const sombre = Boolean(this._hass?.themes?.darkMode);
    const change = !this._refs || this._sombreConnu !== sombre
      || refs.length !== this._refs.length || refs.some((r, i) => r !== this._refs[i]);
    this._refs = refs;
    this._sombreConnu = sombre;
    return change;
  }

  _nombreChangements() {
    return Object.keys(this._brouillon).length + Object.keys(this._brouillonEntites).length
      + Object.keys(this._brouillonChoix).length + Object.keys(this._brouillonAlertes).length
      + (this._brouillonPompe !== undefined ? 1 : 0)
      + (this._brouillonGarageTondeuse !== undefined ? 1 : 0);
  }

  _estAdmin() {
    return this._hass?.user?.is_admin !== false;
  }

  // ── Contexte réel : soleil, mode, semis ──

  _fuseau() {
    return this._hass?.config?.time_zone;
  }

  _soleil() {
    const s = this._hass?.states?.["sun.sun"];
    const lever = s?.attributes?.next_rising;
    const coucher = s?.attributes?.next_setting;
    if (!lever || !coucher) return null;
    const fuseau = this._fuseau();
    return {
      lever: partiesLocales(new Date(lever), fuseau).minute,
      coucher: partiesLocales(new Date(coucher), fuseau).minute,
    };
  }

  _contexte() {
    const fuseau = this._fuseau();
    const maintenant = partiesLocales(new Date(), fuseau);
    const mode = this._entite("mode")?.state;
    const hauteur = this._entite("hauteur_tonte");
    const a = hauteur?.attributes || {};
    const age = Number(a.semis_age_jours);
    const semis = a.semis_mode && Number.isFinite(age)
      ? { mode: a.semis_mode, age, coupes: Number(a.plantules_coupes) || 0 }
      : null;
    const conseillee = Number.parseFloat(hauteur?.state);
    const joursRestants = nombreOuNul(this._a("phase", "jours_restants"));
    return {
      maintenant,
      soleil: this._soleil(),
      mode,
      semis,
      // Combien de jours il reste au mode actif (Traitement, Fertilisation…) : absent pour
      // Normal (mode.jours_restants = 0) et sans objet pour l'Hivernage (durée non bornée).
      joursRestantsMode: mode && !semis && mode !== "Normal" && mode !== "Hivernage" ? joursRestants : null,
      hauteurConseillee: Number.isFinite(conseillee) ? conseillee : null,
      motif: a.hauteur_tonte_motif,
    };
  }

  // ── Rendu ──

  // Un rendu dû à Home Assistant (ou à une réponse qui arrive) attend la fin du geste et du défilement.
  _rendreQuandLibre() {
    if (this._gesteEnCours || this._defilementEnCours) this._renduEnAttente = true;
    else this._rendre();
  }

  _rendreSiEnAttente() {
    if (!this._renduEnAttente || this._gesteEnCours || this._defilementEnCours) return;
    this._renduEnAttente = false;
    setTimeout(() => this._rendre(), 0);
  }

  _rendre() {
    const defilement = this._page.scrollTop;
    const lateraux = new Map([...this._page.querySelectorAll("[data-garde-defilement]")].map((el) => [el.dataset.gardeDefilement, el.scrollLeft]));
    const focus = this._memoriserFocus();
    // ⚠️ LA PAGE NE SE TASSE PAS PENDANT LE RENDU (0.94.1). Une case neuve n'a pas encore sa
    // hauteur (une rangée de 4 px) : mesuré le 17/09 dans l'onglet Météo, la page tombait de
    // 3 688 à 1 671 px le temps de mesurer, et le défilement reculait d'autant. La page garde donc
    // sa hauteur, et chaque case reprend d'abord la hauteur de celle qu'elle remplace.
    const hauteurAvant = this._page.querySelector(":scope > main.contenu")?.offsetHeight || 0;
    const rangeesAvant = [...this._page.querySelectorAll(".mosaique > .tesselle")].map((c) => c.style.gridRowEnd);
    let corps;
    try {
      corps = this._corpsHtml();
    } catch (e) {
      // Un rendu qui plante laissait l'ancien écran en place : un clic « qui ne fait rien ».
      console.error("Réglages du gazon : rendu impossible", e);
      corps = `<div class="etat-page">
        <ha-icon icon="mdi:alert-circle-outline" style="--mdc-icon-size:40px"></ha-icon>
        <h2>Cette partie de la page n'a pas pu s'afficher</h2>
        <p>${esc(erreurLisible(e))}</p>
        <button class="bouton-plein" data-action="recharger">Recharger</button>
      </div>`;
    }
    this._observateurCases?.disconnect();
    this._page.innerHTML = `${this._barreHtml()}<main class="contenu"${hauteurAvant ? ` style="min-height:${hauteurAvant}px"` : ""}>${corps}</main>`;
    // Les cases prennent leur hauteur AVANT de rendre la position : sinon la page, encore
    // tassée, ramènerait le défilement vers le haut.
    const cases = [...this._page.querySelectorAll(".mosaique > .tesselle")];
    cases.forEach((c, i) => {
      if (rangeesAvant[i]) c.style.gridRowEnd = rangeesAvant[i];
    });
    this._caserMosaique(cases);
    for (const c of cases) this._observateurCases?.observe(c);
    if (this._page.scrollTop !== defilement) this._page.scrollTop = defilement;
    this._page.querySelector(":scope > main.contenu")?.style.removeProperty("min-height");
    for (const el of this._page.querySelectorAll("[data-garde-defilement]")) {
      const x = lateraux.get(el.dataset.gardeDefilement);
      if (x) el.scrollLeft = x;
    }
    this._majBarre();
    this._restaurerFocus(focus);
  }

  // Chaque case descend d'autant de rangées que sa hauteur, plus l'écart entre deux cadres.
  // Toutes les hauteurs sont lues AVANT la première écriture : une seule mise en page.
  _caserMosaique(cases) {
    const ecarts = new Map();
    const mesures = cases.filter((c) => c.isConnected && c.parentElement).map((c) => {
      const grille = c.parentElement;
      if (!ecarts.has(grille)) ecarts.set(grille, Number.parseFloat(getComputedStyle(grille).columnGap) || 16);
      const hauteur = c.getBoundingClientRect().height / (this.hasAttribute?.("narrow") ? ECHELLE_TELEPHONE : ECHELLE_PANNEAU);
      return [c, `span ${Math.max(1, Math.ceil((hauteur + ecarts.get(grille)) / RANGEE_MOSAIQUE_PX))}`];
    });
    for (const [c, rangees] of mesures) {
      if (c.style.gridRowEnd !== rangees) c.style.gridRowEnd = rangees;
    }
  }

  // Une case : `[html, couloir sur grande page, couloir sur page moyenne]`. Vide, elle disparaît.
  _mosaique(cases) {
    const pleines = cases.filter((c) => c && String(c[0] || "").trim());
    if (!pleines.length) return "";
    return `<div class="mosaique">${pleines.map(([html, l, m]) =>
      `<div class="tesselle" style="--l:${COULOIRS[l]};--m:${COULOIRS[m || l]}">${html}</div>`).join("")}</div>`;
  }

  _memoriserFocus() {
    const actif = this.shadowRoot.activeElement;
    if (!actif) return null;
    const ligne = actif.closest?.("[data-cle]");
    return {
      cle: ligne?.dataset.cle,
      action: actif.dataset?.action,
      mois: actif.dataset?.mois,
      onglet: actif.dataset?.onglet,
      range: actif.matches?.('input[type="range"]'),
    };
  }

  _restaurerFocus(f) {
    if (!f) return;
    let cible = null;
    if (f.onglet) cible = this.shadowRoot.querySelector(`[data-onglet="${f.onglet}"]`);
    else if (f.mois !== undefined) cible = this.shadowRoot.querySelector(`[data-cle="${f.cle}"] [data-mois="${f.mois}"]`);
    else if (f.cle) {
      const ligne = this.shadowRoot.querySelector(`[data-cle="${f.cle}"]`);
      if (ligne) cible = f.range ? ligne.querySelector('input[type="range"]') : ligne.querySelector(`[data-action="${f.action}"]`);
    }
    cible?.focus({ preventScroll: true });
  }

  // La surface ENREGISTRÉE de la pelouse ouverte, ou null : jamais la valeur par défaut du registre (elle ferait croire
  // à une surface que personne n'a saisie), ni un brouillon en cours de frappe.
  _surfacePelouse() {
    const m2 = Number(this._donnees?.valeurs?.surface_gazon_m2);
    return Number.isFinite(m2) && m2 > 0 ? m2 : null;
  }

  // « Pelouse » dans la barre, comme la maquette : une liste quand il y en a plusieurs, le nom seul quand il n'y en a
  // qu'une. Seule la pelouse ouverte a sa surface connue : elle est ajoutée à son nom.
  _pelouseBarreHtml() {
    const instances = this._donnees?.instances || [];
    if (!this._donnees || !instances.length) return "";
    const surface = this._surfacePelouse();
    const nom = (i) => `${i.titre}${i.entry_id === this._donnees.entry_id && surface !== null ? `, ${nombreFr(surface, 0)}\u00a0m²` : ""}`;
    if (instances.length === 1) {
      return `<div class="pelouse-barre unique"><span>Pelouse</span><b>${esc(nom(instances[0]))}</b></div>`;
    }
    return `<label class="pelouse-barre"><span>Pelouse</span>
      <select class="choix-instance" data-role="instance" aria-label="Quel gazon ?">
        ${instances.map((i) => `<option value="${esc(i.entry_id)}" ${i.entry_id === this._donnees.entry_id ? "selected" : ""}>${esc(nom(i))}</option>`).join("")}
      </select></label>`;
  }

  _barreHtml() {
    const choix = this._pelouseBarreHtml();
    const menu = this._narrow
      ? `<button class="bouton-rond" data-action="menu" aria-label="Ouvrir le menu"><ha-icon icon="mdi:menu"></ha-icon></button>`
      : "";
    const vues = this._etat === "pret"
      ? `<nav class="bascule-vues" aria-label="Pages">
          <button data-vue="accueil" aria-current="${this._vue === "accueil" ? "page" : "false"}"><ha-icon icon="mdi:home-variant-outline"></ha-icon>Accueil</button>
          <button data-vue="reglages" aria-current="${this._vue === "reglages" ? "page" : "false"}"><ha-icon icon="mdi:tune-variant"></ha-icon>Réglages</button>
        </nav>`
      : "";
    // Le titre de la barre est celui du produit : le nom de la pelouse est dans le sélecteur, à côté.
    return `<header class="barre">${menu}<h1>Gazon Intelligent</h1>${choix}${vues}</header>`;
  }

  _corpsHtml() {
    if (this._etat === "chargement") {
      return `<div class="etat-page"><ha-icon icon="mdi:sprout" style="--mdc-icon-size:40px"></ha-icon><h2>Un instant…</h2><p>Lecture des réglages du gazon.</p></div>`;
    }
    if (this._etat === "erreur") {
      return `<div class="etat-page">
        <ha-icon icon="mdi:alert-circle-outline" style="--mdc-icon-size:40px"></ha-icon>
        <h2>Impossible de lire les réglages</h2>
        <p>${esc(this._messageErreur)}</p>
        <button class="bouton-plein" data-action="recharger">Réessayer</button>
      </div>`;
    }
    return this._vue === "reglages" ? this._corpsReglagesHtml() : this._corpsAccueilHtml();
  }

  _corpsReglagesHtml() {
    // Les réglages « graines » sont communs aux deux programmes. Les laisser dans un troisième
    // onglet rendait Semis et Sursemis artificiellement incomplets ; ils sont désormais affichés
    // dans chacun de ces deux onglets, avec une seule valeur réellement enregistrée.
    const groupes = this._registre.groupes.filter((g) => g.cle !== "graines");
    if (!groupes.some((g) => g.cle === ONGLET_INSTALLATION.cle)) groupes.push(ONGLET_INSTALLATION);
    if (!groupes.some((g) => g.cle === ONGLET_ENTITES.cle)) groupes.push(ONGLET_ENTITES);
    const courant = groupes.find((g) => g.cle === this._onglet) || groupes[0];
    // Comme la maquette : un grand titre et la recherche en haut ; à gauche la liste des familles avec leur nombre
    // de réglages (en barre défilante sur un écran étroit), à droite la famille ouverte. Le « profil du gazon »
    // n'ajuste que la hauteur, le rythme et la pluie : il suit donc Tonte et Arrosage, pas toutes les familles.
    const pelouse = this._donnees?.titre ? ` <small class="reg-pelouse">${esc(this._donnees.titre)}</small>` : "";
    const profil = ["tonte", "arrosage"].includes(courant.cle) ? this._profilGazonHtml() : "";
    // Le bloc de la journée suit le brouillon : il porte `data-dessin`, rafraîchi à chaque curseur (`_rafraichirDessins`).
    const bloc = courant.cle === "arrosage" ? `<div class="reg-journee" data-dessin="journee_arrosage_reglages">${this._dessinHtml("journee_arrosage_reglages")}</div>` : "";
    const cherche = sansAccents(this._rechercheReglages).trim() !== "";
    return `
      <header class="reg-haut">
        <h1 class="reg-titre">Réglages${pelouse}</h1>
        ${this._rechercheReglagesHtml()}
      </header>
      ${this._introReglagesHtml()}
      ${this._estAdmin() ? "" : `<div class="lecture-seule">Seul un administrateur de Home Assistant peut modifier ces réglages. La consultation reste disponible.</div>`}
      <div class="reg-grille">
        <nav class="onglets reg-rail" role="tablist" aria-label="Familles de réglages">
          ${groupes.map((g) => this._ongletHtml(g, g.cle === courant.cle)).join("")}
        </nav>
        <div class="reg-contenu" role="tabpanel" aria-label="${esc(courant.titre)}">
          <div class="reg-groupe" data-contenu-groupe ${cherche ? "hidden" : ""}>
            <h2 class="reg-groupe-titre">${esc(courant.titre)}</h2>
            ${bloc}
            ${profil}
            <div style="display:flex;flex-direction:column;gap:16px">
              ${courant.cle === ONGLET_INSTALLATION.cle ? this._installationHtml()
                : courant.cle === ONGLET_ENTITES.cle ? this._entitesHtml()
                : this._groupeHtml(courant)}
            </div>
          </div>
          <div class="reg-resultats" data-liste-recherche aria-live="polite" ${cherche ? "" : "hidden"}>${this._rechercheResultatsHtml()}</div>
        </div>
      </div>`;
  }

  // Combien de réglages une famille réunit (la liste de gauche l'affiche). Semis et Sursemis comptent aussi les
  // réglages « graines » qu'ils partagent ; Entités ne liste pas de réglages du registre : pas de nombre.
  _nombreReglagesDuGroupe(g) {
    const cles = new Set(this._registre.reglages.filter((r) => r.groupe === g.cle).map((r) => r.cle));
    if (["semis", "sursemis"].includes(g.cle)) {
      for (const cle of [...(DISPOSITION.graines || []), ...(DISPOSITION[g.cle] || [])].flatMap((s) => s.cles)) {
        if (this._reglage(cle)) cles.add(cle);
      }
    }
    return cles.size;
  }

  // Figé tant que `_donnees` ne change pas (chargement, changement de pelouse, sauvegarde) :
  // sinon ce bandeau, nourri par le moteur de décision, se redessine à chaque cycle (~2 min) même
  // pendant que l'utilisateur règle un curseur plus bas, et décale toute la page sans qu'il ait touché à
  // rien (rapporté le 19/09/2026 : « pourquoi ma page bouge tout seul », sur toutes les pages de
  // réglages puisqu'il est commun à tous les onglets).
  _introReglagesHtml() {
    if (this._introFigeeSource !== this._donnees) {
      this._introFigeeHtml = this._calculerIntroReglagesHtml();
      this._introFigeeSource = this._donnees;
    }
    return this._introFigeeHtml;
  }

  _calculerIntroReglagesHtml() {
    const c = this._contexte();
    const puces = [];
    if (c.mode) puces.push(`<span class="puce accent"><ha-icon icon="mdi:grass"></ha-icon>Mode <b>${esc(c.mode)}</b>${c.semis ? ` · jour ${c.semis.age}` : ""}</span>`);
    if (c.hauteurConseillee !== null) puces.push(`<span class="puce"><ha-icon icon="mdi:ruler"></ha-icon>Hauteur conseillée <b>${esc(cmFr(c.hauteurConseillee))}</b></span>`);
    puces.push(...this._pucesProgrammeGraines(c));
    puces.push(...this._pucesProgrammeMode(c));
    if (c.soleil) puces.push(`<span class="puce"><ha-icon icon="mdi:weather-sunny"></ha-icon>Soleil <b>${heureFr(c.soleil.lever)} → ${heureFr(c.soleil.coucher)}</b></span>`);
    const perso = this._registre.reglages.filter((r) => !egal(this._enregistree(r.cle), r.defaut)).length;
    puces.push(`<span class="puce"><ha-icon icon="mdi:tune-variant"></ha-icon>${perso === 0 ? "Tout est sur les valeurs conseillées" : `<b>${perso}</b> réglage${perso > 1 ? "s" : ""} personnalisé${perso > 1 ? "s" : ""}`}</span>`);
    return `<section class="intro-reglages">
      <p>Chaque réglage répond à une question. Déplacer le curseur permet de voir le résultat avant d'utiliser « Enregistrer ». Le bouton « Rétablir » remet la valeur par défaut.</p>
      <div class="puces">${puces.join("")}</div>
    </section>`;
  }

  _profilGazonHtml() {
    const admin = this._estAdmin();
    const profils = PROFILS_GAZON.map((profil) => {
      const cles = Object.keys(profil.valeurs).filter((cle) => this._reglage(cle));
      if (!cles.length) return "";
      const choix = Object.entries(profil.choix || {}).filter(([cle]) => (this._registre.choix || []).some((c) => c.cle === cle));
      const actif = cles.every((cle) => egal(this._valeur(cle), profil.valeurs[cle]))
        && choix.every(([cle, valeur]) => this._valeurChoix(cle) === valeur);
      const modifie = cles.filter((cle) => !egal(this._valeur(cle), profil.valeurs[cle])).length
        + choix.filter(([cle, valeur]) => this._valeurChoix(cle) !== valeur).length;
      const etat = actif
        ? `<ha-icon icon="mdi:check-circle"></ha-icon>Actif`
        : `<ha-icon icon="mdi:arrow-right-circle-outline"></ha-icon>Appliquer · ${modifie}`;
      return `<button class="profil-option${actif ? " actif" : ""}" data-action="profil-gazon"
        data-profil="${esc(profil.cle)}" ${actif || !admin ? "disabled" : ""}
        aria-label="${actif ? "Profil actif" : "Appliquer"} : ${esc(profil.titre)}" title="${esc(profil.phrase)}">
        <ha-icon icon="${profil.icone}"></ha-icon>
        <b>${esc(profil.titreCourt)}</b>
        <small>${esc(profil.resume)}</small>
        <span class="profil-option-etat">${etat}</span>
      </button>`;
    }).join("");
    if (!profils) return "";
    return `<section class="section profil-gazon" data-profil-gazon="1">
      <div class="section-tete"><h3>Profil du gazon</h3><p>Ajuste la hauteur, le rythme et la confiance dans la pluie. Il ne modifie jamais les protections des vannes, de la pompe ou des zones.</p></div>
      <div class="profils-selecteur" role="group" aria-label="Profils du gazon">${profils}</div>
    </section>`;
  }

  // Un réglage, où qu'il vive : quel onglet, quelle section — pour la recherche ci-dessous.
  // Reconstruit à chaque appel (55 entrées, sans commune mesure avec le coût d'un rendu).
  _indexReglages() {
    if (!this._registre) return [];
    const groupes = new Map(this._registre.groupes.map((g) => [g.cle, g]));
    const sections = new Map();
    for (const dispositionGroupe of Object.values(DISPOSITION)) {
      for (const s of dispositionGroupe) for (const cle of s.cles) sections.set(cle, s.titre);
    }
    const versEntree = (r) => {
      if (r.groupe === "graines") {
        const modeActuel = this._hass && this._donnees?.entites ? this._s("mode") : null;
        const ongletCle = ["semis", "sursemis"].includes(this._onglet)
          ? this._onglet
          : modeActuel === "Sursemis" ? "sursemis" : "semis";
        const cible = groupes.get(ongletCle);
        return {
          cle: r.cle, titre: r.titre, aide: r.aide, ongletCle,
          ongletTitre: "Semis et Sursemis", ongletIcone: cible?.icone || "mdi:sprout",
          section: sections.get(r.cle) || "Arrosage commun",
        };
      }
      const g = groupes.get(r.groupe);
      if (!g) return null;
      return { cle: r.cle, titre: r.titre, aide: r.aide, ongletCle: g.cle, ongletTitre: g.titre, ongletIcone: g.icone, section: sections.get(r.cle) || "" };
    };
    return [...this._registre.reglages, ...(this._registre.choix || [])].map(versEntree).filter(Boolean);
  }

  _rechercheReglagesHtml() {
    return `<div class="recherche-reglages">
      <ha-icon icon="mdi:magnify"></ha-icon>
      <input id="recherche-reglages" type="search" placeholder="Chercher un réglage… (ex. vent, hauteur, graines)"
        value="${esc(this._rechercheReglages)}" autocomplete="off" aria-label="Chercher un réglage, où qu'il vive">
    </div>`;
  }

  _rechercheResultatsHtml() {
    const cherche = sansAccents(this._rechercheReglages).trim();
    if (!cherche) return "";
    const trouves = this._indexReglages().filter((it) =>
      sansAccents(`${it.titre} ${it.aide} ${it.cle} ${it.ongletTitre} ${it.section}`).includes(cherche));
    // Comme la maquette : la page montre « N résultats » à la place de la famille ouverte, sans en cacher aucun.
    const titre = `<h2 class="reg-groupe-titre">${trouves.length} résultat${trouves.length > 1 ? "s" : ""}</h2>`;
    if (!trouves.length) {
      return `${titre}<p class="vide">Aucun réglage ne correspond à la recherche. Essaie un mot plus court, comme « vent » ou « heure ».</p>`;
    }
    return `${titre}${trouves.map((it) => `
      <button type="button" class="resultat-recherche" data-action="aller-reglage" data-cle="${esc(it.cle)}" data-cible-onglet="${esc(it.ongletCle)}">
        <span class="resultat-titre">${esc(it.titre)}</span>
        <span class="resultat-chemin"><ha-icon icon="${esc(it.ongletIcone)}"></ha-icon>${esc(it.ongletTitre)}${it.section ? ` › ${esc(it.section)}` : ""}</span>
        ${it.aide ? `<span class="resultat-aide">${esc(it.aide)}</span>` : ""}
      </button>`).join("")}`;
  }

  // Toute navigation qui change ou vise une famille (clic sur la liste des familles, « Voir » d'une erreur) sort
  // d'abord de la recherche : sinon la famille visée resterait masquée derrière les résultats. Comme la maquette,
  // où choisir une famille vide la recherche. Sans effet quand aucune recherche n'est en cours.
  _viderRecherche() {
    if (!this._rechercheReglages) return;
    this._rechercheReglages = "";
    const champ = this.shadowRoot?.querySelector("#recherche-reglages");
    if (champ) champ.value = "";
    this._majRecherche();
  }

  // La saisie ne redessine pas la page (le champ garde le curseur) : elle bascule seulement entre la famille ouverte
  // (qui reste dans la page, brouillon compris) et la liste des résultats.
  _majRecherche() {
    const cherche = sansAccents(this._rechercheReglages).trim() !== "";
    const liste = this.shadowRoot.querySelector("[data-liste-recherche]");
    const groupe = this.shadowRoot.querySelector("[data-contenu-groupe]");
    if (liste) { liste.innerHTML = this._rechercheResultatsHtml(); liste.hidden = !cherche; }
    if (groupe) groupe.hidden = cherche;
  }

  _allerAuReglage(cle, ongletCible) {
    this._rechercheReglages = "";
    this._onglet = ongletCible;
    this._moisChoisi = {};
    this._rendre();
    const visee = this.shadowRoot.querySelector(`[data-cle="${cle}"]`);
    if (!visee) return;
    const sousMenu = visee.closest("details");
    if (sousMenu) sousMenu.open = true;
    const reduireMouvement = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    visee.scrollIntoView({ behavior: reduireMouvement ? "auto" : "smooth", block: "center" });
    visee.classList.add("reglage-vise");
    setTimeout(() => visee.classList.remove("reglage-vise"), 2200);
  }

  _ongletHtml(g, actif) {
    const alertesEntites = ["cibles", "ia"].filter((cle) => cle in this._brouillonAlertes).length;
    const groupesReglages = [g.cle, ...(["semis", "sursemis"].includes(g.cle) ? ["graines"] : [])];
    const n = g.cle === ONGLET_INSTALLATION.cle
      ? Object.keys(this._brouillonEntites).length + Object.keys(this._brouillonChoix).length
        + Object.keys(this._brouillonAlertes).length - alertesEntites
        + Object.keys(this._brouillon).filter((cle) => this._reglage(cle)?.groupe === "installation").length
      : g.cle === ONGLET_ENTITES.cle
        ? alertesEntites + (this._brouillonPompe !== undefined ? 1 : 0)
          + (this._brouillonGarageTondeuse !== undefined ? 1 : 0)
      : Object.keys(this._brouillon).filter((cle) => groupesReglages.includes(this._reglage(cle)?.groupe)).length;
    const total = g.cle === ONGLET_ENTITES.cle ? 0 : this._nombreReglagesDuGroupe(g);
    return `<button class="onglet" role="tab" data-onglet="${esc(g.cle)}" aria-selected="${actif}">
      <ha-icon icon="${esc(g.icone)}"></ha-icon>${esc(g.titre)}${n ? `<span class="compteur" aria-label="${n} à enregistrer">${n}</span>` : ""}${total ? `<span class="reg-n" aria-label="${total} réglage${total > 1 ? "s" : ""}">${total}</span>` : ""}
    </button>`;
  }

  _groupeHtml(g) {
    if (g.cle === "semis" || g.cle === "sursemis") return this._programmeSemisHtml(g);
    const zonesConnues = Array.isArray(this._donnees?.zones) ? new Set(this._donnees.zones.map((z) => Number(z.numero))) : null;
    const cles = this._registre.reglages
      .filter((r) => r.groupe === g.cle)
      .map((r) => r.cle)
      .filter((cle) => {
        const ombre = /^arrosage_reduction_ombre_zone_(\d)$/.exec(cle);
        return !ombre || zonesConnues === null || zonesConnues.has(Number(ombre[1]));
      });
    const places = new Set();
    const sections = (DISPOSITION[g.cle] || []).map((s) => {
      const presentes = s.cles.filter((cle) => cles.includes(cle));
      presentes.forEach((cle) => places.add(cle));
      return presentes.length || s.statique ? { ...s, cles: presentes } : null;
    }).filter(Boolean);
    const orphelines = cles.filter((cle) => !places.has(cle));
    if (orphelines.length) sections.push({ titre: "Autres réglages", cles: orphelines, place: ["gauche", "large"] });
    if (g.cle === "modes") return this._ongletModesHtml(g, sections);
    const aRevenir = cles.some((cle) => !egal(this._valeur(cle), this._defaut(cle)));
    return `
      <div class="intro-onglet">
        <p>${esc(g.phrase)}</p>
        <button class="bouton-texte" data-action="tout-revenir" data-groupe="${esc(g.cle)}" ${aRevenir && this._estAdmin() ? "" : "disabled"}>
          <ha-icon icon="mdi:backup-restore"></ha-icon>Tout remettre comme conseillé
        </button>
      </div>
      <div class="programme-reglages">${sections.map((s) => this._sectionHtml(s)).join("")}</div>`;
  }

  _resumeProgrammeSection(s) {
    const valeur = (cle) => valeurFr(this._reglage(cle), this._valeur(cle));
    const a = s.cles;
    if (a.includes("graines_duree")) return `${valeur("graines_duree")} · quatre étapes`;
    if (a.includes("graines_fin_germination")) {
      return `Germination J${this._valeur("graines_fin_germination")} · racines J${this._valeur("graines_fin_enracinement")} · reprise J${this._valeur("graines_fin_reprise")}`;
    }
    if (a.includes("graines_germination_dose")) return `${valeur("graines_germination_dose")} × ${valeur("graines_germination_cycles")}`;
    if (a.includes("graines_enracinement_dose")) return `${valeur("graines_enracinement_dose")} × ${valeur("graines_enracinement_cycles")}`;
    if (a.includes("graines_reprise_dose")) return `${valeur("graines_reprise_dose")} × ${valeur("graines_reprise_cycles")}`;
    if (a.includes("graines_fenetre_debut")) return `${valeur("graines_fenetre_debut")} → ${valeur("graines_fenetre_fin")}`;
    if (a.includes("graines_vent_max")) return `minimum ${valeur("graines_temperature_min")} · vent maximal ${valeur("graines_vent_max")}`;
    if (a.includes("graines_alerte_retard")) return `prévenir après ${valeur("graines_alerte_retard")}`;
    if (a.includes("semis_reprise_tonte_jours")) return `reprise à J${this._valeur("semis_reprise_tonte_jours")}`;
    if (a.includes("semis_hauteur_germination")) return `${valeur("semis_hauteur_germination")} → ${valeur("semis_hauteur_enracinement")}`;
    if (a.includes("semis_hauteur_reprise")) return `${valeur("semis_hauteur_reprise")} → ${valeur("semis_hauteur_stabilisation")}`;
    if (a.includes("sursemis_levee")) return `reprise à J${Number(this._valeur("sursemis_levee")) + 1} · écart ${valeur("sursemis_ecart_tontes")}`;
    if (a.includes("sursemis_pousse_plantules")) return `${valeur("sursemis_pousse_plantules")} · première coupe à ${valeur("sursemis_premiere_coupe")}`;
    if (a.includes("sursemis_lame")) return `${valeur("sursemis_lame")} → ${valeur("sursemis_lame_finale")}`;
    if (a.includes("sursemis_coupes_avant_remontee")) return `après ${valeur("sursemis_coupes_avant_remontee")}`;
    return `${a.length} réglage${a.length > 1 ? "s" : ""}`;
  }

  _programmeSemisHtml(g) {
    const commun = DISPOSITION.graines || [];
    const propre = DISPOSITION[g.cle] || [];
    const cles = [...new Set([...commun, ...propre].flatMap((s) => s.cles))];
    const aRevenir = cles.some((cle) => !egal(this._valeur(cle), this._defaut(cle)));
    const section = (s, estCommune) => {
      const ouverte = s.cles.some((cle) => Object.hasOwn(this._brouillon, cle) || !egal(this._valeur(cle), this._defaut(cle)));
      const dessin = s.dessin ? `<div class="dessin" data-dessin="${s.dessin}">${this._dessinHtml(s.dessin)}</div>` : "";
      return `<details class="programme-groupe" data-programme-groupe="${esc(s.titre)}" ${ouverte ? "open" : ""}>
        <summary>
          <span class="garage-scenario-icone ${estCommune ? "programme-commun" : ""}"><ha-icon icon="${estCommune ? "mdi:water-outline" : g.icone}"></ha-icon></span>
          <span class="garage-scenario-texte"><b>${esc(s.titre)}</b><small>${estCommune ? "Commun Semis / Sursemis · " : ""}${esc(this._resumeProgrammeSection(s))}</small></span>
          <ha-icon class="garage-chevron" icon="mdi:chevron-down"></ha-icon>
        </summary>
        ${dessin}${s.cles.length ? `<div class="lignes">${s.cles.map((cle) => this._ligneHtml(this._reglage(cle))).join("")}</div>` : ""}
      </details>`;
    };
    const phrase = g.cle === "semis"
      ? "Terrain nu : le programme complet réunit ici l'arrosage des graines et la tonte progressive du jeune gazon."
      : "Gazon déjà en place : le programme complet réunit ici l'arrosage des graines et les précautions de tonte du sursemis.";
    return `<div class="intro-onglet">
        <p>${esc(phrase)} Les réglages marqués « Commun Semis / Sursemis » pilotent l'arrosage des deux modes de la même façon ; leur effet sur la tonte peut différer d'un mode à l'autre (voir la case correspondante).</p>
        <button class="bouton-texte" data-action="tout-revenir" data-groupes="graines,${esc(g.cle)}" ${aRevenir && this._estAdmin() ? "" : "disabled"}>
          <ha-icon icon="mdi:backup-restore"></ha-icon>Tout remettre comme conseillé
        </button>
      </div>
      <div class="programme-reglages">
        <div class="reglage-tout"><div class="groupe-installation"><ha-icon icon="mdi:water-outline"></ha-icon><h2>Arrosage des graines</h2></div></div>
        ${commun.map((s) => section(s, true)).join("")}
        <div class="reglage-tout"><div class="groupe-installation"><ha-icon icon="${esc(g.icone)}"></ha-icon><h2>Tonte du ${esc(g.titre.toLowerCase())}</h2></div></div>
        ${propre.map((s) => section(s, false)).join("")}
      </div>`;
  }

  // ── Réglages → Modes : une seule liste de modes, puis le mode regardé ──
  // Choisir un mode dans la liste le MONTRE ; en changer passe par la carte d'action, avec
  // confirmation. Grande page : l'explication et les réglages à gauche, l'action à droite.

  _modeVisible() {
    const choisi = this._modeReglage;
    if (choisi && MODES[choisi]) return choisi;
    const actuel = this._s("mode");
    return MODES[actuel] ? actuel : "Normal";
  }

  _ongletModesHtml(g, sections) {
    const mode = this._modeVisible();
    const section = sections.find((s) => s.mode === mode) || null;
    const cles = section?.cles || [];
    const aRevenir = cles.some((cle) => !egal(this._valeur(cle), this._defaut(cle)));
    return `
      <div class="intro-onglet">
        <p>${esc(g.phrase)}</p>
        ${cles.length ? `<button class="bouton-texte" data-action="mode-revenir" data-groupe="modes" ${aRevenir && this._estAdmin() ? "" : "disabled"}>
          <ha-icon icon="mdi:backup-restore"></ha-icon>Remettre ${esc(mode)} comme conseillé
        </button>` : ""}
      </div>
      ${this._choixModesHtml(mode)}
      <div class="mode-reglages">
        ${this._detailModeHtml(mode, section)}
        ${this._actionModeHtml(mode)}
      </div>
      ${MODES_PRODUIT.includes(mode) ? this._catalogueHtml(mode) : ""}`;
  }

  _choixModesHtml(vu) {
    const actuel = this._s("mode");
    return `<nav class="modes-choix" aria-label="Les modes">${Object.keys(MODES).map((mode) => {
      const enCours = mode === actuel;
      return `<button type="button" class="mode-puce ${enCours ? "en-cours" : ""}" data-mode-reglage="${esc(mode)}"
          aria-pressed="${mode === vu}" title="${esc(MODES[mode])}">
        <ha-icon icon="${esc(ICONES_MODES[mode] || "mdi:grass")}"></ha-icon>
        <span>${esc(mode)}</span>
        ${enCours ? `<small><i aria-hidden="true"></i>en ce moment</small>` : ""}
      </button>`;
    }).join("")}</nav>`;
  }

  _detailModeHtml(mode, section) {
    const regles = REGLES_MODES[mode] || [];
    const dessin = section?.dessin ? `<div class="dessin" data-dessin="${section.dessin}">${this._dessinHtml(section.dessin)}</div>` : "";
    const cles = section?.cles || [];
    const liens = LIENS_MODES[mode] || [];
    const phrase = section?.phrase || "";
    const titre = section?.titre || `Mode ${mode}`;
    const corps = `
      ${regles.length ? `<ul class="liste-simple regles-mode">${regles.map((r) => `<li><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>${esc(r)}</span></li>`).join("")}</ul>` : ""}
      ${dessin}
      ${cles.length ? `<div class="lignes">${cles.map((cle) => this._ligneHtml(this._reglage(cle))).join("")}</div>` : ""}
      ${liens.length ? `<div class="mode-liens"><span>Ses réglages :</span>${liens.map(([onglet, titreLien]) => `<button type="button" class="petit-bouton" data-onglet="${esc(onglet)}"><ha-icon icon="mdi:arrow-right"></ha-icon>${esc(titreLien)}</button>`).join("")}</div>` : ""}`;
    return this._sectionReglageHtml({
      titre,
      phrase: `${MODES[mode]}${phrase ? ` ${phrase}` : ""}`,
      icone: ICONES_MODES[mode] || "mdi:grass",
      cles,
      corps,
      classes: "mode-detail",
    });
  }

  _actionModeHtml(mode) {
    const actuel = this._s("mode");
    const options = new Set(this._entite("mode")?.attributes?.options || Object.keys(MODES));
    const admin = this._estAdmin();
    const lignes = [];
    let titre;
    if (mode === actuel) {
      titre = "C'est le mode du moment";
      const semis = this._contexte().semis;
      if (semis && (mode === "Semis" || mode === "Sursemis")) {
        lignes.push(`<p class="mode-etat">Jour ${esc(String(semis.age))} depuis le semis.</p>`);
      }
      if (mode !== "Normal") {
        lignes.push(`<button class="bouton-contour danger" data-dialogue="normal" ${admin ? "" : "disabled"}><ha-icon icon="mdi:backup-restore"></ha-icon>Revenir au mode Normal</button>`);
        lignes.push(`<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Revenir au mode Normal efface le suivi en cours.</span></p>`);
      } else {
        lignes.push(`<p>Aucun évènement en cours : le gazon suit l'entretien de tous les jours.</p>`);
      }
    } else if (!options.has(mode)) {
      titre = `Mode ${mode}`;
      lignes.push(`<p>Ce mode n'est pas proposé par l'entité « mode » de Home Assistant.</p>`);
    } else {
      titre = `Passer en mode ${mode}`;
      if (MODES_PRODUIT.includes(mode)) {
        const produit = (this._a("catalogue_produits", "products_summary") || [])
          .find((p) => String(p.type || "").trim().toLocaleLowerCase("fr") === mode.toLocaleLowerCase("fr"));
        lignes.push(`<p>Après l'application d'un produit, le déclarer permet d'adapter le mode, de conserver une trace et d'appliquer la dose et les délais de sa fiche.</p>`);
        lignes.push(`<button class="bouton-plein" data-dialogue="produit" ${produit ? `data-produit="${esc(produit.id)}"` : ""} ${admin ? "" : "disabled"}><ha-icon icon="mdi:flask-outline"></ha-icon>Déclarer un produit</button>`);
        lignes.push(`<button class="bouton-contour" data-dialogue="mode" data-mode="${esc(mode)}" ${admin ? "" : "disabled"}>Passer en ${esc(mode)} sans produit</button>`);
      } else {
        lignes.push(`<button class="bouton-plein" data-dialogue="mode" data-mode="${esc(mode)}" ${admin ? "" : "disabled"}><ha-icon icon="${esc(ICONES_MODES[mode] || "mdi:swap-horizontal")}"></ha-icon>Passer en mode ${esc(mode)}</button>`);
      }
      if (mode === "Semis" || mode === "Sursemis") {
        const preparation = mode === "Semis"
          ? "le travail complet du sol est terminé et les graines sont au sol"
          : "la scarification est terminée et les graines sont au sol";
        lignes.push(`<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>À choisir une fois que ${preparation} : un arrosage des graines peut partir dès l'ouverture de leur fenêtre.</span></p>`);
      }
      if (mode === "Scarification") {
        lignes.push(`<p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>Ce mode correspond à une scarification seule, sans graines. Pour semer ensuite, choisir directement Semis ou Sursemis : ces chantiers comprennent déjà leur préparation du sol et aucun programme de Semis ou de Sursemis n'est lancé ici.</span></p>`);
      }
      if (mode === "Normal" && actuel && actuel !== "Normal") {
        lignes.push(`<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Revenir au mode Normal efface le suivi en cours (${esc(actuel)}).</span></p>`);
        if (this._verrouSecuriteActif()) {
          lignes.push(`<p class="note alerte"><ha-icon icon="mdi:shield-alert-outline"></ha-icon><span>Le verrou de sécurité restera posé. Il se lève séparément après vérification des vannes.</span></p>`);
        }
      }
      if (actuel) lignes.push(`<p class="mode-etat">En ce moment : ${esc(actuel)}.</p>`);
    }
    if (!admin) lignes.push(`<p class="note">Seul un administrateur de Home Assistant peut changer de mode.</p>`);
    return `<section class="section mode-action">
      <div class="section-tete"><h3>${esc(titre)}</h3></div>
      <div class="mode-action-corps">${lignes.join("")}</div>
    </section>`;
  }

  _sectionReglageHtml({ titre, phrase = "", icone = "mdi:tune-variant", cles = [], corps = "", classes = "", attributs = "", ouverte = false }) {
    const modifiee = cles.some((cle) => Object.hasOwn(this._brouillon || {}, cle)
      || Object.hasOwn(this._brouillonEntites || {}, cle)
      || Object.hasOwn(this._brouillonChoix || {}, cle)
      || Object.hasOwn(this._brouillonAlertes || {}, cle));
    const personnalisee = Boolean(this._donnees?.registre?.reglages) && cles.some((cle) => {
      const reglage = this._reglage(cle);
      return Boolean(reglage) && !egal(this._valeur(cle), reglage.defaut);
    });
    return `<details class="section programme-groupe reglage-groupe ${esc(classes)}" ${attributs} ${modifiee || personnalisee || ouverte ? "open" : ""}>
      <summary>
        <span class="garage-scenario-icone"><ha-icon icon="${esc(icone)}"></ha-icon></span>
        <span class="garage-scenario-texte"><b>${esc(titre)}</b>${phrase ? `<small>${esc(phrase)}</small>` : ""}</span>
        <ha-icon class="garage-chevron" icon="mdi:chevron-down"></ha-icon>
      </summary>
      <div class="reglage-groupe-corps">${corps}</div>
    </details>`;
  }

  _sectionHtml(s) {
    const dessin = s.dessin ? `<div class="dessin" data-dessin="${s.dessin}">${this._dessinHtml(s.dessin)}</div>` : "";
    const corps = `${dessin}${s.cles.length ? `<div class="lignes">${s.cles.map((cle) => this._ligneHtml(this._reglage(cle))).join("")}</div>` : ""}`;
    const premier = s.cles.map((cle) => this._reglage(cle)).find(Boolean);
    return this._sectionReglageHtml({
      titre: s.titre,
      phrase: s.phrase || "",
      icone: premier ? iconeDe(premier) : "mdi:tune-variant",
      cles: s.cles,
      corps,
    });
  }

  _ligneHtml(r) {
    const ombre = /^arrosage_reduction_ombre_zone_(\d)$/.exec(r.cle);
    if (ombre) {
      const numero = Number(ombre[1]);
      const zone = (this._donnees?.zones || []).find((z) => Number(z.numero) === numero);
      const nomZone = zone?.nom || `Zone ${numero}`;
      r = { ...r, titre: `${nomZone} · réduction pour l'ombre` };
    }
    if (r.genre === "table_mois") return this._moisHtml(r);
    if (r.genre === "interrupteur") return this._interrupteurReglageHtml(r);
    if (r.cle === "arrosage_sensibilite_pluie") return this._sensibilitePluieHtml(r);
    const v = this._valeur(r.cle);
    const d = r.defaut;
    const { affichees } = valider(this._registre, this._toutesLesValeurs());
    const erreur = affichees[r.cle];
    const enAttente = r.cle in this._brouillon;
    const lecture = !this._estAdmin();
    const c = attributsCurseur(r, v);
    return `<div class="ligne ${enAttente ? "change" : ""} ${erreur ? "en-erreur" : ""}" data-cle="${esc(r.cle)}">
      ${enAttente ? `<span class="a-enregistrer">à enregistrer</span>` : ""}
      <div class="ligne-tete">
        <span class="ligne-icone"><ha-icon icon="${iconeDe(r)}"></ha-icon></span>
        <div class="ligne-textes"><h4>${esc(r.titre)}</h4><p>${esc(r.aide)}</p></div>
        <output class="bulle bulle-haut">${esc(valeurFr(r, v))}</output>
      </div>
      <div class="reglette">
        <button class="pas-btn" data-action="moins" aria-label="Moins" ${lecture || v <= r.minimum ? "disabled" : ""}><ha-icon icon="mdi:minus"></ha-icon></button>
        <div class="curseur-zone">
          <span class="marque-conseil" style="--pos:${positionConseil(r, d)}" title="Par défaut : ${esc(valeurFr(r, d))}"></span>
          <input type="range" min="${c.min}" max="${c.max}" step="${c.step}" value="${c.valeur}"
            style="--rempli:${c.rempli}%"
            aria-label="${esc(r.titre)}" aria-valuetext="${esc(valeurFr(r, v))}" ${lecture ? "disabled" : ""}>
        </div>
        <button class="pas-btn" data-action="plus" aria-label="Plus" ${lecture || v >= r.maximum ? "disabled" : ""}><ha-icon icon="mdi:plus"></ha-icon></button>
        <output class="bulle bulle-bas" aria-hidden="true">${esc(valeurFr(r, v))}</output>
      </div>
      <div class="ligne-pied">
        <span>${esc(valeurFr(r, r.minimum))}</span>
        <span class="conseil">${this._conseilHtml(r, v)}</span>
        <span class="borne-max">${esc(valeurFr(r, r.maximum))}</span>
      </div>
      ${r.avertissement ? `<p class="avertissement-reglage"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${esc(r.avertissement)}</span></p>` : ""}
      ${erreur ? `<p class="erreur" role="alert"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><span>${esc(erreur)}</span></p>` : ""}
    </div>`;
  }

  _interrupteurReglageHtml(r) {
    const v = this._valeur(r.cle) === true;
    const enAttente = r.cle in this._brouillon;
    const lecture = !this._estAdmin();
    return `<div class="ligne ${enAttente ? "change" : ""}" data-cle="${esc(r.cle)}">
      ${enAttente ? `<span class="a-enregistrer">à enregistrer</span>` : ""}
      <div class="ligne-tete">
        <span class="ligne-icone"><ha-icon icon="mdi:garage-variant"></ha-icon></span>
        <div class="ligne-textes"><h4>${esc(r.titre)}</h4><p>${esc(r.aide)}</p></div>
        <button class="bascule" role="switch" data-action="basculer-reglage" aria-checked="${v}" aria-label="${esc(r.titre)}" ${lecture ? "disabled" : ""}></button>
      </div>
      <p class="etat-bascule">${v ? "Automatique" : "Manuel"}${enAttente ? " (pas encore enregistré)" : ""}</p>
      ${r.avertissement ? `<p class="avertissement-reglage"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${esc(r.avertissement)}</span></p>` : ""}
    </div>`;
  }

  _sensibilitePluieHtml(r) {
    const v = this._valeur(r.cle);
    const enAttente = r.cle in this._brouillon;
    const lecture = !this._estAdmin();
    const profils = [
      [1.25, "Prudente pour le gazon", "Attend davantage avant de compter sur la pluie prévue."],
      [1.0, "Équilibrée", "Conserve les seuils conseillés de l'intégration."],
      [0.75, "Économe en eau", "Reporte plus tôt quand une pluie suffisante est annoncée."],
    ];
    return `<div class="ligne ${enAttente ? "change" : ""}" data-cle="${esc(r.cle)}">
      ${enAttente ? `<span class="a-enregistrer">à enregistrer</span>` : ""}
      <div class="ligne-tete">
        <span class="ligne-icone"><ha-icon icon="mdi:weather-rainy"></ha-icon></span>
        <div class="ligne-textes"><h4>${esc(r.titre)}</h4><p>${esc(r.aide)}</p></div>
      </div>
      <div class="puces-bascule" role="radiogroup" aria-label="Sensibilité à la pluie annoncée">
        ${profils.map(([valeur, titre, aide]) => `<button class="puce-bascule ${egal(v, valeur) ? "active" : ""}" data-action="profil-pluie" data-valeur="${valeur}" aria-pressed="${egal(v, valeur)}" title="${esc(aide)}" ${lecture ? "disabled" : ""}>${egal(v, valeur) ? `<ha-icon icon="mdi:check"></ha-icon>` : ""}${esc(titre)}</button>`).join("")}
      </div>
      ${r.avertissement ? `<p class="avertissement-reglage"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${esc(r.avertissement)}</span></p>` : ""}
    </div>`;
  }

  // Comme la maquette : la valeur par défaut est toujours dite ; « Rétablir » n'apparaît que si la valeur a changé.
  _conseilHtml(r, v) {
    const defaut = esc(valeurFr(r, r.defaut));
    if (egal(v, r.defaut)) return `<ha-icon icon="mdi:check"></ha-icon>Par défaut : ${defaut}`;
    if (!this._estAdmin()) return `Par défaut : ${defaut}`;
    return `Par défaut : ${defaut}<button data-action="revenir" aria-label="Rétablir la valeur par défaut, ${defaut}"><ha-icon icon="mdi:restore"></ha-icon>Rétablir</button>`;
  }

  _moisHtml(r) {
    const valeurs = this._valeur(r.cle);
    const enregistrees = this._enregistree(r.cle);
    const c = this._contexte();
    const ceMois = c.maintenant.mois - 1;
    const choisi = this._moisChoisi[r.cle] ?? ceMois;
    const textes = TABLES_MOIS[r.cle] || { groupe: r.titre, moins: "Moins", plus: "Plus", note: "" };
    const texte = (x) => (r.unite === "cm" ? cmFr(x) : valeurFr(r, x));
    const part = (x) => Math.min(1, Math.max(0, x / r.maximum));
    const colonnes = valeurs.map((x, i) => {
      const change = !egal(x, enregistrees[i]);
      return `<button class="mois ${i === ceMois ? "ce-mois" : ""} ${change ? "change" : ""}" data-mois="${i}"
          aria-pressed="${i === choisi}" aria-label="${MOIS_LONGS[i]} : ${esc(texte(x))}">
        <span class="mois-colonne">
          <span class="mois-valeur">${nombreFr(x, 1)}</span>
          <span class="mois-barre" style="--part:${part(x)}"></span>
          ${egal(x, r.defaut[i]) ? "" : `<span class="mois-conseil" style="--part:${part(r.defaut[i])}" title="Conseillé : ${esc(texte(r.defaut[i]))}"></span>`}
        </span>
        <span class="mois-nom">${INITIALES_MOIS[i]}</span>
      </button>`;
    }).join("");
    const x = valeurs[choisi];
    const d = r.defaut[choisi];
    const lecture = !this._estAdmin();
    const enAttente = r.cle in this._brouillon;
    return `<div class="ligne ${enAttente ? "change" : ""}" data-cle="${esc(r.cle)}">
      ${enAttente ? `<span class="a-enregistrer">à enregistrer</span>` : ""}
      <div class="ligne-tete">
        <span class="ligne-icone"><ha-icon icon="${iconeDe(r)}"></ha-icon></span>
        <div class="ligne-textes"><h4>${esc(r.titre)}</h4><p>${esc(r.aide)}</p></div>
      </div>
      <div class="dessin" style="padding:14px 0 0">
        <div class="mois-grille" role="group" aria-label="${esc(textes.groupe)}">${colonnes}</div>
        <div class="mois-editeur">
          <strong>${MOIS_LONGS[choisi]}</strong>
          <button class="pas-btn" data-action="mois-moins" aria-label="${esc(textes.moins)}" ${lecture || x <= r.minimum ? "disabled" : ""}><ha-icon icon="mdi:minus"></ha-icon></button>
          <output class="bulle">${esc(texte(x))}</output>
          <button class="pas-btn" data-action="mois-plus" aria-label="${esc(textes.plus)}" ${lecture || x >= r.maximum ? "disabled" : ""}><ha-icon icon="mdi:plus"></ha-icon></button>
          <span class="conseil">${egal(x, d)
            ? `<ha-icon icon="mdi:check"></ha-icon>Par défaut : ${esc(texte(d))}`
            : lecture ? `Par défaut : ${esc(texte(d))}` : `Par défaut : ${esc(texte(d))}<button data-action="mois-revenir" aria-label="Rétablir la valeur par défaut, ${esc(texte(d))}"><ha-icon icon="mdi:restore"></ha-icon>Rétablir</button>`}</span>
        </div>
        ${textes.note ? `<p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>${esc(textes.note)}</span></p>` : ""}
      </div>
    </div>`;
  }

  // ── Dessins ──

  _dessinHtml(nom) {
    const v = this._toutesLesValeurs();
    const c = this._contexte();
    switch (nom) {
      case "journee_tonte": return this._dessinJourneeTonte(v, c);
      case "journee_arrosage_reglages": return this._journeeArrosageReglagesHtml(c);
      case "feu_vent": return this._feuHtml({
        min: 0, max: 60, unite: "km/h",
        zones: [
          { de: 0, a: v.tonte_vent_a_eviter, teinte: "vert", nom: "On tond" },
          { de: v.tonte_vent_a_eviter, a: v.tonte_vent_bloque, teinte: "ambre", nom: "Mieux vaut attendre" },
          { de: v.tonte_vent_bloque, a: 60, teinte: "rouge", nom: "Interdit" },
        ],
        precisions: `À ${nombreFr(v.tonte_vent_a_eviter)} km/h, on attend déjà. À ${nombreFr(v.tonte_vent_bloque)} km/h pile, c'est encore « attendre » : interdit seulement au-delà.`,
      });
      case "feu_chaleur": return this._feuHtml({
        min: 0, max: 40, unite: "°C",
        zones: [
          { de: 0, a: 8, teinte: "froid", nom: "Trop froid" },
          { de: 8, a: v.tonte_temperature_a_eviter, teinte: "vert", nom: "On tond" },
          { de: v.tonte_temperature_a_eviter, a: v.tonte_temperature_bloquee, teinte: "ambre", nom: "Mieux vaut attendre" },
          { de: v.tonte_temperature_bloquee, a: 40, teinte: "rouge", nom: "Interdit" },
        ],
        precisions: "Sous 8 °C, la tondeuse attend toujours (ce seuil-là n'est pas réglable).",
      });
      case "feu_humidite": return this._feuHtml({
        min: 40, max: 100, unite: "%",
        zones: [
          { de: 40, a: v.tonte_humidite_bloquee, teinte: "vert", nom: "On tond" },
          { de: v.tonte_humidite_bloquee, a: 100, teinte: "rouge", nom: "Interdit", texte: `à partir de ${nombreFr(v.tonte_humidite_bloquee)} %` },
        ],
      });
      case "rythme_tonte": return this._dessinRythme(v, c);
      case "matin_arrosage": return this._dessinMatin(v, c);
      case "decoupage": return this._dessinDecoupage(v);
      case "rafraichissement": return this._dessinRafraichissement(v);
      case "voyage_graine": return this._dessinVoyageGraine(v, c);
      case "soir_tonte": return this._dessinSoirTonte(v, c);
      case "eau_germination": return this._carteEau("Germination", v.graines_germination_dose, v.graines_germination_cycles, true, v, 120);
      case "eau_enracinement": return this._carteEau("Enracinement", v.graines_enracinement_dose, v.graines_enracinement_cycles, false, v, 270);
      case "eau_reprise": return this._carteEau("Reprise et stabilisation", v.graines_reprise_dose, v.graines_reprise_cycles, false, v, 240);
      case "journee_graines": return this._dessinJourneeGraines(v);
      case "feux_graines": return this._dessinFeuxGraines(v);
      case "voyage_sursemis": return this._dessinVoyageSursemis(v, c);
      case "lame_sursemis": return this._dessinLame(v, c);
      case "escalier_semis": return this._dessinEscalier(v, c);
      default:
        // « jours:cle1,cle2 » : les jours des modes nommés.
        if (nom.startsWith("jours:")) {
          const cles = nom.slice(6).split(",");
          return this._dessinJoursModes(v, c, MODES_DUREES.filter((m) => cles.includes(m.cle)));
        }
        return "";
    }
  }

  _friseHtml({ debut, fin, segments, classes, reperes = [], pasGraduation = 360, legende = true }) {
    const pct = (m) => pourcent(m, debut, fin);
    const segs = segments.map((s) => {
      const k = classes[s.classe];
      const largeur = pct(s.fin) - pct(s.debut);
      return `<div class="seg t-${k.teinte}" style="left:${pct(s.debut)}%;width:${largeur}%" title="${esc(k.nom)} · ${heureFr(s.debut)} → ${heureFr(s.fin)}">${largeur > 13 ? `<span>${esc(k.nom)}</span>` : ""}</div>`;
    }).join("");
    const visibles = reperes.filter((r) => r.min >= debut && r.min <= fin).map((r) => ({ ...r, p: pct(r.min) }));
    const rangee = (ligne) => this._rangeesHtml(visibles.filter((r) => r.ligne === ligne), ligne);
    const heureBord = (m) => (m <= 0 || m >= 1440 ? "minuit" : heureFr(m));
    const plage = (s) => {
      if (s.debut === debut && debut > 0) return `avant ${heureFr(s.fin)}`;
      if (s.fin === fin && fin < 1440) return `à partir de ${heureFr(s.debut)}`;
      return `${heureBord(s.debut)} → ${heureBord(s.fin)}`;
    };
    const aiguilles = visibles.map((r) => `<span class="aiguille ${r.genre}" style="left:${r.p}%"></span>`).join("");
    const graduations = [];
    for (let m = debut; m <= fin; m += pasGraduation) graduations.push(`<span style="left:${pct(m)}%">${Math.floor(m / 60)} h</span>`);
    let legendeHtml = "";
    if (legende) {
      const ordre = [];
      const plages = {};
      for (const s of segments) {
        if (!plages[s.classe]) { plages[s.classe] = []; ordre.push(s.classe); }
        plages[s.classe].push(plage(s));
      }
      legendeHtml = `<ul class="legende">${ordre.map((cl) => {
        const k = classes[cl];
        return `<li><span class="pastille t-${k.teinte}"></span><span><b>${esc(k.nom)}</b>${k.phrase ? ` — ${esc(k.phrase)}` : ""}<br><span class="heures">${plages[cl].join(" et ")}</span></span></li>`;
      }).join("")}</ul>`;
    }
    return `<div class="frise">
      ${rangee("haut")}
      <div class="frise-piste">${segs}${aiguilles}</div>
      ${rangee("bas")}
      <div class="graduations">${graduations.join("")}</div>
      ${legendeHtml}
    </div>`;
  }

  // Largeur utile d'un dessin : la page, moins les marges de la carte et du dessin.
  _largeurDessin() {
    const page = this._page?.clientWidth || 0;
    if (!page) return 600;
    const etroit = page <= 600;
    return Math.min(page, 880) - (etroit ? 56 : 72);
  }

  // `items` : {p (0-100), texte, icone?, genre?}. Au-dessus de la frise, la première rangée est
  // la plus proche de la piste, donc rendue en dernier.
  _rangeesHtml(items, ligne) {
    if (!items.length) return "";
    const n = rangerEtiquettes(items, this._largeurDessin());
    const rangees = [];
    for (let i = 0; i < n; i += 1) {
      rangees.push(`<div class="reperes ${ligne}">${items.filter((it) => it.rang === i).map((it) => (
        `<span class="repere ${it.genre || ""} ${it.cote}" style="left:${it.p}%">${it.icone ? `<ha-icon icon="${it.icone}"></ha-icon>` : ""}${esc(it.texte)}</span>`
      )).join("")}</div>`);
    }
    if (ligne === "haut") rangees.reverse();
    return rangees.join("");
  }

  _dessinJourneeTonte(v, c) {
    const classes = {
      nuit: { nom: "Nuit", phrase: "la tondeuse reste à sa base", teinte: "nuit" },
      tot: { nom: "Trop tôt", phrase: "l'herbe est encore mouillée", teinte: "gris" },
      ideal: { nom: "Idéal", phrase: "le meilleur moment", teinte: "vert" },
      eviter: { nom: "À éviter", phrase: "souvent trop chaud", teinte: "ambre" },
      possible: { nom: "Possible", phrase: "la fraîcheur du soir", teinte: "vert-clair" },
    };
    const segments = segmenter((m) => classeTonte(m, v, c.soleil), 0, 1440);
    const reperes = [];
    if (c.soleil) {
      reperes.push({ min: c.soleil.lever, ligne: "haut", genre: "soleil", icone: "mdi:weather-sunset-up", texte: heureFr(c.soleil.lever) });
      reperes.push({ min: c.soleil.coucher, ligne: "haut", genre: "soleil", icone: "mdi:weather-sunset-down", texte: heureFr(c.soleil.coucher) });
    }
    reperes.push({ min: c.maintenant.minute, ligne: "bas", genre: "maintenant", texte: `maintenant ${heureFr(c.maintenant.minute)}` });
    const note = c.soleil
      ? ""
      : `<p class="note alerte"><ha-icon icon="mdi:weather-sunny-off"></ha-icon><span>Le soleil est inconnu : le dessin utilise les heures de secours (soir 17 h → 19 h, nuit à 22 h).</span></p>`;
    return this._friseHtml({ debut: 0, fin: 1440, segments, classes, reperes }) + note +
      `<p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>La pluie, la rosée, le vent et la chaleur peuvent encore tout bloquer.</span></p>`;
  }

  _feuHtml({ min, max, unite, zones, precisions }) {
    const pct = (x) => pourcent(x, min, max);
    const segs = zones.filter((z) => z.a > z.de).map((z) => {
      const largeur = pct(z.a) - pct(z.de);
      return `<div class="seg t-${z.teinte}" style="left:${pct(z.de)}%;width:${largeur}%">${largeur > 16 ? `<span>${esc(z.nom)}</span>` : ""}</div>`;
    }).join("");
    const bornes = [min, ...zones.slice(0, -1).map((z) => z.a), max];
    const graduations = [...new Set(bornes)].map((b) => `<span style="left:${pct(b)}%">${nombreFr(b)}${b === max ? ` ${unite}` : ""}</span>`).join("");
    const legende = zones.filter((z) => z.a > z.de).map((z, i, liste) => {
      const texte = z.texte || (i === 0
        ? `moins de ${nombreFr(z.a)} ${unite}`
        : i === liste.length - 1 ? `plus de ${nombreFr(z.de)} ${unite}` : `de ${nombreFr(z.de)} à ${nombreFr(z.a)} ${unite}`);
      return `<li><span class="pastille t-${z.teinte}"></span><span><b>${esc(z.nom)}</b> <span class="heures">${esc(texte)}</span></span></li>`;
    }).join("");
    return `<div class="frise">
      <div class="frise-piste">${segs}</div>
      <div class="graduations">${graduations}</div>
      <ul class="legende">${legende}</ul>
      ${precisions ? `<p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>${esc(precisions)}</span></p>` : ""}
    </div>`;
  }

  _dessinRythme(v, c) {
    const base = c.maintenant;
    const jours = [];
    for (let j = 0; j < 14; j += 1) {
      const tonte = j % v.tonte_ecart_min_jours === 0;
      const nom = j === 0 ? "auj." : jourPlus(base, j, { weekday: "short" }).replace(".", "");
      jours.push(`<div class="jour ${tonte ? "tonte" : ""}">
        <span class="jour-nom">${esc(nom)}</span>
        <span class="jour-rond">${tonte ? `<ha-icon icon="mdi:robot-mower"></ha-icon>${v.tonte_max_par_jour > 1 ? `<b>×${v.tonte_max_par_jour}</b>` : ""}` : ""}</span>
      </div>`);
    }
    const n = Math.ceil(14 / v.tonte_ecart_min_jours);
    return `<div class="rythme" role="img" aria-label="Au plus ${n} jours de tonte sur deux semaines">${jours.join("")}</div>
      <p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>Au plus <b>${n} jours de tonte</b> sur deux semaines${v.tonte_max_par_jour > 1 ? `, et jusqu'à ${v.tonte_max_par_jour} tontes ces jours-là (×${v.tonte_max_par_jour})` : ""}. En vrai, la tondeuse sort moins : ça dépend de la pousse du mois.</span></p>`;
  }

  _dessinMatin(v, c) {
    const classes = {
      tot: { nom: "Trop tôt", phrase: "on attend", teinte: "gris" },
      ideal: { nom: "Le meilleur moment", phrase: "l'eau ne s'évapore presque pas", teinte: "eau" },
      possible: { nom: "Encore possible", phrase: "le soleil commence à chauffer", teinte: "eau-clair" },
      tard: { nom: "Trop tard", phrase: "on attend le lendemain", teinte: "gris" },
    };
    const segments = segmenter((m) => classeMatin(m, v), 0, 12 * 60);
    const reperes = [];
    if (c.soleil) {
      const fin = c.soleil.lever - v.arrosage_marge_avant_lever;
      reperes.push({ min: c.soleil.lever, ligne: "haut", genre: "soleil", icone: "mdi:weather-sunset-up", texte: `lever ${heureFr(c.soleil.lever)}` });
      reperes.push({ min: fin, ligne: "bas", genre: "eau", icone: "mdi:water-check", texte: `l'arrosage finit ${heureFr(fin)}` });
    }
    if (c.maintenant.minute < 12 * 60) {
      reperes.push({ min: c.maintenant.minute, ligne: c.soleil ? "haut" : "bas", genre: "maintenant", texte: "maintenant" });
    }
    const avertissement = c.soleil && c.soleil.lever - v.arrosage_marge_avant_lever <= v.arrosage_ouverture
      ? `<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Avec ces réglages, l'arrosage devrait finir avant même de pouvoir commencer : il partira à l'ouverture et finira un peu plus tard.</span></p>`
      : "";
    return this._friseHtml({ debut: 0, fin: 12 * 60, segments, classes, reperes, pasGraduation: 120 }) + avertissement +
      `<p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>L'arrosage démarre juste assez tôt pour finir ${dureeFr(v.arrosage_marge_avant_lever)} avant le lever, jamais avant ${heureFr(v.arrosage_ouverture)}.</span></p>`;
  }

  _dessinRafraichissement(v) {
    const eteint = this._valeurEntite("rafraichissement_soir") === false;
    const feu = this._feuHtml({
      min: 15, max: 42, unite: "°C",
      zones: [
        { de: 15, a: v.rafraichissement_temperature, teinte: "gris", nom: "Pas besoin" },
        {
          de: v.rafraichissement_temperature, a: 42, teinte: "eau", nom: `${mmFr(v.rafraichissement_dose)} le soir`,
          texte: `à partir de ${nombreFr(v.rafraichissement_temperature)} °C`,
        },
      ],
      precisions: "Il faut aussi que le gazon souffre de la chaleur, que l'air soit sec et qu'aucune pluie ne s'annonce. L'arrosage se fait avant le coucher du soleil.",
    });
    const etat = eteint
      ? `<p class="note alerte"><ha-icon icon="mdi:toggle-switch-off-outline"></ha-icon><span>Le rafraîchissement du soir est <b>éteint</b> : ces deux réglages ne servent pas pour l'instant. Il s'allume dans « Installation ».</span></p>`
      : "";
    return feu + etat;
  }

  _dessinVoyageGraine(v, c) {
    const etapes = etapesGraines(v);
    const age = c.semis ? c.semis.age : null;
    const base = c.maintenant;
    const decalage = age ?? 0;
    const date = (jour) => jourPlus(base, jour - decalage, { day: "numeric", month: "short" });
    const pct = (j) => pourcent(j, 0, v.graines_duree);
    const segs = etapes.map((e) => {
      const largeur = pct(e.a + 1) - pct(e.de);
      return `<div class="seg t-${e.teinte}" style="left:${pct(e.de)}%;width:${largeur}%">${largeur > 18 ? `<span>${esc(e.nom)}</span>` : ""}</div>`;
    }).join("");
    const ici = age !== null && age < v.graines_duree
      ? this._rangeesHtml([{ p: pct(age + 0.5), texte: `aujourd'hui · jour ${age}`, icone: "mdi:flag-variant", genre: "maintenant" }], "bas")
      : "";
    const aiguille = age !== null && age < v.graines_duree ? `<span class="aiguille" style="left:${pct(age + 0.5)}%"></span>` : "";
    const graduations = [0, ...etapes.slice(1).map((e) => e.de), v.graines_duree]
      .map((j) => `<span style="left:${pct(j)}%">J${j}</span>`).join("");
    const cartes = etapes.map((e) => {
      const enCours = age !== null && age >= e.de && age <= e.a;
      return `<div class="etape ${enCours ? "en-cours" : ""}">
        <div class="etape-tete"><span class="pastille t-${e.teinte}"></span>${esc(e.nom)}</div>
        <p><span class="jours">J${e.de} → J${e.a}</span> · ${date(e.de)} → ${date(e.a)}</p>
        <p>${esc(e.phrase)}</p>
      </div>`;
    }).join("");
    const intro = age === null
      ? `<p class="note"><ha-icon icon="mdi:calendar-start"></ha-icon><span>Les dates montrent le déroulement d'un semis commencé <b>aujourd'hui</b>.</span></p>`
      : `<p class="note"><ha-icon icon="mdi:calendar-check"></ha-icon><span>${esc(c.semis.mode)} du ${jourPlus(base, -age, { day: "numeric", month: "long" })} : le gazon en est au jour ${age}.</span></p>`;
    return `<div class="frise">
      <div class="frise-piste">${segs}${aiguille}</div>
      ${ici}
      <div class="graduations">${graduations}</div>
    </div>
    <div class="etapes">${cartes}</div>
    ${intro}`;
  }

  // Une carte par étape : chaque goutte est un arrosage de la journée.
  // Deux arrosages avec TES arroseurs : pile au seuil (d'une traite), puis 2 mm au-dessus.
  _dessinDecoupage(v) {
    const zones = this._zonesAvecDebit();
    if (!zones.length) {
      return `<p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>Régler le débit des arroseurs dans « Installation » pour afficher la durée des arrosages.</span></p>`;
    }
    // La borne haute du seuil EST la plus grosse séance du mode Normal (vérifié par les tests).
    const seance = this._reglage("arrosage_decoupage_seuil")?.maximum ?? 15;
    // guidance._profile_for_normal : au-delà de la plus grosse séance, des passages qui n'en
    // dépassent pas ; sinon deux passages au-delà du seuil. La pause, seulement pour une grosse dose.
    const decoupe = (mm) => {
      const passages = mm > seance ? Math.ceil(mm / seance) : mm > v.arrosage_decoupage_seuil ? 2 : 1;
      const pauseS = passages > 1 && mm >= v.arrosage_pause_dose_min ? v.arrosage_pause_duree * 60 : 0;
      return planArrosage(mm, zones, passages, pauseS);
    };
    const exemples = [v.arrosage_decoupage_seuil, v.arrosage_decoupage_seuil + 2]
      .map((mm) => ({ mm, plan: decoupe(mm) }))
      .filter((e) => e.plan);
    const echelle = Math.max(1, ...exemples.map((e) => e.plan.totalS));
    const lignes = exemples.map(({ mm, plan }) => {
      const morceaux = plan.etapes.map((e) => (e.genre === "pause"
        ? `<i class="deroule-pause" style="flex-grow:${e.secondes}"></i>`
        : `<i style="flex-grow:${e.secondes};background:${e.zone.couleur}"></i>`)).join("");
      const comment = plan.passages > 1
        ? `en ${plan.passages} fois, ${plan.pauseS ? `${dureeSecondesFr(plan.pauseS)} de pause` : "sans pause"}`
        : "d'une traite";
      return `<div class="decoupe">
        <div class="decoupe-tete"><b>${esc(mmFr(mm))}</b><span>${esc(comment)} · ${esc(dureeSecondesFr(plan.totalS))}</span></div>
        <div class="deroule-ruban" style="width:${((plan.totalS / echelle) * 100).toFixed(1)}%">${morceaux}</div>
      </div>`;
    }).join("");
    // Les vrais arrosages récents (hors arrosages techniques), relus dans le journal.
    const doses = (this._a("dernier_arrosage", "derniers_arrosages") || [])
      .filter((e) => !CAUSES_TECHNIQUES.includes(String(e.watering_cause || "").toLowerCase()))
      .map((e) => nombreOuNul(e.total_mm))
      .filter((x) => x !== null && x > 0);
    let bilan = "";
    if (doses.length) {
      const coupes = doses.filter((x) => x > v.arrosage_decoupage_seuil).length;
      const verdict = coupes === 0 ? "tous seraient partis d'une traite"
        : coupes === doses.length ? "tous seraient coupés en deux" : `${coupes} sur ${doses.length} seraient coupés en deux`;
      bilan = `Les ${doses.length} derniers arrosages allaient de ${mmFr(Math.min(...doses))} à ${mmFr(Math.max(...doses))} : ${verdict}.`;
    }
    return `<div class="decoupes">${lignes}</div>
      ${bilan ? `<p class="note"><ha-icon icon="mdi:history"></ha-icon><span>${esc(bilan)}</span></p>` : ""}`;
  }

  // Une case par jour, si le mode est déclaré aujourd'hui : le jour même compte.
  _dessinJoursModes(v, c, modes) {
    const presents = modes.filter((m) => Number.isFinite(v[m.cle]));
    if (!presents.length) return "";
    const echelle = Math.max(7, ...presents.map((m) => v[m.cle]));
    const lignes = presents.map((m) => {
      const n = v[m.cle];
      const cases = Array.from({ length: echelle }, (_, i) => `<i class="${i < n ? "plein" : ""}"></i>`).join("");
      const fin = n <= 1 ? "le jour même" : `jusqu'au ${jourPlus(c.maintenant, n - 1, { weekday: "long", day: "numeric", month: "long" })}`;
      return `<li>
        <div class="mode-jours-tete"><b>${esc(m.nom)}</b><span>${esc(valeurFr(this._reglage(m.cle), n))}</span></div>
        <div class="mode-jours-cases" style="--n:${echelle}" aria-hidden="true">${cases}</div>
        <small>${esc(fin)}${m.effet ? ` · ${esc(m.effet)}` : ""}</small>
      </li>`;
    }).join("");
    return `<ul class="modes-jours">${lignes}</ul>
      <p class="note"><ha-icon icon="mdi:calendar-today"></ha-icon><span>Les dates supposent une déclaration aujourd'hui. Ensuite, tout revient au mode Normal.</span></p>`;
  }

  _carteEau(titre, dose, cycles, avecNote, v, minimum) {
    const gouttes = Array.from({ length: cycles }, () => `<ha-icon icon="mdi:water"></ha-icon>`).join("");
    const horaires = repartirCreneauxGraines(v, cycles, minimum).map(heureFr).join(" · ");
    return `<div class="goutte-carte">
        <div class="goutte-ligne" aria-hidden="true">${gouttes}</div>
        <p>${cycles} arrosage${cycles > 1 ? "s" : ""} de ${mmFr(dose)} = <b>${mmFr(cycles * dose)} par jour</b></p>
        <p><ha-icon icon="mdi:clock-outline"></ha-icon> Départs prévus : <b>${esc(horaires)}</b></p>
      </div>
      ${avecNote ? `<p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>Chaque goutte est un arrosage. Il peut y en avoir un de plus les jours de grand vent ou de forte chaleur.</span></p>` : ""}`;
  }

  _dessinSoirTonte(v, c) {
    if (!c.soleil) {
      return `<p class="note alerte"><ha-icon icon="mdi:weather-sunny-off"></ha-icon><span>Le soleil est inconnu : le soir se replie sur 17 h → 19 h.</span></p>`;
    }
    const debut = c.soleil.coucher - v.tonte_soir_avant_coucher;
    const fin = c.soleil.coucher + finDuSoirApresCoucher(v);
    // Quand l'ouverture tombe avant la fin du meilleur moment, c'est lui qui passe le relais.
    const relais = debut <= v.tonte_fenetre_ideale_fin;
    const ouverture = relais ? v.tonte_fenetre_ideale_fin : debut;
    // Le créneau idéal ne dépasse jamais la fenêtre du soir (même intersection que le moteur) ;
    // si les réglages le font tomber hors de cette fenêtre, il n'existe pas : on ne l'annonce pas.
    const idealDebut = Math.max(c.soleil.coucher - v.tonte_soir_ideal_debut_avant_coucher, ouverture);
    const idealFin = Math.min(c.soleil.coucher - v.tonte_soir_ideal_fin_avant_coucher, fin);
    const ideal = idealDebut < idealFin
      ? `, dont de <b>${heureFr(idealDebut)}</b> à <b>${heureFr(idealFin)}</b> en créneau idéal`
      : "";
    return `<div class="goutte-carte soir">
        <ha-icon icon="mdi:weather-sunset-down"></ha-icon>
        <p>Aujourd'hui, le soleil se couche à <b>${heureFr(c.soleil.coucher)}</b> : la tondeuse peut tondre de <b>${heureFr(ouverture)}</b> à <b>${heureFr(fin)}</b>${ideal}.${relais ? " (Le soir commence dès la fin du meilleur moment.)" : ""}</p>
      </div>`;
  }

  _dessinJourneeGraines(v) {
    const classes = {
      tot: { nom: "Pas encore", phrase: "la surface est encore humide", teinte: "gris" },
      ouvert: { nom: "On arrose les graines", phrase: "", teinte: "eau" },
      parfois: { nom: "Certains jours seulement", phrase: "fermé s'il a plu, s'il va pleuvoir, si l'air est humide, s'il fait plus de 30 °C ou s'il y a du vent", teinte: "eau-raye" },
      soir: { nom: "Jamais le soir", phrase: "les pousses mouillées la nuit pourrissent", teinte: "nuit" },
    };
    const segments = segmenter((m) => classeGraines(m, v), 6 * 60, 21 * 60);
    return this._friseHtml({ debut: 6 * 60, fin: 21 * 60, segments, classes, pasGraduation: 180 });
  }

  _dessinFeuxGraines(v) {
    const vent = this._feuHtml({
      min: 0, max: 30, unite: "km/h",
      zones: [
        { de: 0, a: v.graines_vent_max, teinte: "eau", nom: "On arrose" },
        { de: v.graines_vent_max, a: 30, teinte: "gris", nom: "On attend demain", texte: `à partir de ${nombreFr(v.graines_vent_max)} km/h` },
      ],
    });
    const froid = this._feuHtml({
      min: 0, max: 30, unite: "°C",
      zones: [
        { de: 0, a: v.graines_temperature_min, teinte: "froid", nom: "Trop froid", texte: `${nombreFr(v.graines_temperature_min)} °C ou moins` },
        { de: v.graines_temperature_min, a: 30, teinte: "eau", nom: "On arrose" },
      ],
    });
    return vent + froid;
  }

  _dessinVoyageSursemis(v, c) {
    const duree = v.graines_duree;
    const repriseTonte = v.sursemis_levee + 1;
    const premiere = joursAvantPremiereCoupe(v);
    const n = v.sursemis_coupes_avant_remontee;
    const remontee = premiere + (n - 1) * v.sursemis_ecart_tontes;
    const pct = (j) => pourcent(j, 0, duree);
    const zones = [
      { de: 0, a: repriseTonte, teinte: "ambre", nom: "La tondeuse attend" },
      { de: repriseTonte, a: Math.min(remontee, duree), teinte: "vert-clair", nom: `Lame à ${cmFr(v.sursemis_lame)}` },
      { de: Math.min(remontee, duree), a: duree, teinte: "vert", nom: `Lame à ${cmFr(v.sursemis_lame_finale)}` },
    ].filter((z) => z.a > z.de);
    const segs = zones.map((z) => {
      const largeur = pct(z.a) - pct(z.de);
      return `<div class="seg t-${z.teinte}" style="left:${pct(z.de)}%;width:${largeur}%">${largeur > 20 ? `<span>${esc(z.nom)}</span>` : ""}</div>`;
    }).join("");
    const age = c.semis?.mode === "Sursemis" ? c.semis.age : null;
    const base = c.maintenant;
    const date = (jour) => jourPlus(base, jour - (age ?? 0), { weekday: "short", day: "numeric", month: "short" });
    const reperesHaut = [];
    if (premiere < duree) reperesHaut.push({ j: premiere, texte: `${ordinal(1)} coupe J${premiere}`, icone: "mdi:content-cut" });
    const reperesBas = [{ j: repriseTonte, texte: `la tondeuse repart J${repriseTonte}`, icone: "mdi:robot-mower" }];
    if (age !== null && age < duree) reperesBas.push({ j: age + 0.5, texte: `jour ${age}`, icone: "mdi:flag-variant", genre: "maintenant" });
    const rangee = (items, ligne) => this._rangeesHtml(items.map((r) => ({ ...r, p: pct(r.j) })), ligne);
    const aiguilles = [...reperesHaut, ...reperesBas].map((r) => `<span class="aiguille ${r.genre || ""}" style="left:${pct(r.j)}%"></span>`).join("");
    const hauteurCoupe = v.sursemis_premiere_coupe * v.sursemis_lame;
    const lignes = [
      `<li><span class="pastille t-ambre"></span><span><b>Jusqu'au jour ${v.sursemis_levee}</b> — la tondeuse attend que les graines s'accrochent<br><span class="heures">reprise au jour ${repriseTonte}, le ${date(repriseTonte)}</span></span></li>`,
      premiere < duree
        ? `<li><span class="pastille t-vert-clair"></span><span><b>Jour ${premiere} : ${ordinal(1)} coupe des pousses</b> — elles mesurent alors ${cmFr(hauteurCoupe)} (${nombreFr(v.sursemis_premiere_coupe)} × ${cmFr(v.sursemis_lame)})<br><span class="heures">vers le ${date(premiere)}</span></span></li>`
        : `<li><span class="pastille t-vert-clair"></span><span><b>Première coupe après la fin du suivi</b> — les pousses n'atteignent ${cmFr(hauteurCoupe)} qu'au jour ${premiere}</span></li>`,
      remontee < duree
        ? `<li><span class="pastille t-vert"></span><span><b>Après ${n} coupe${n > 1 ? "s" : ""} : lame à ${cmFr(v.sursemis_lame_finale)}</b> — au plus tôt le jour ${remontee}<br><span class="heures">vers le ${date(remontee)}</span></span></li>`
        : `<li><span class="pastille t-vert"></span><span><b>Lame à ${cmFr(v.sursemis_lame_finale)}</b> — pas avant la fin du suivi (jour ${duree})</span></li>`,
    ];
    const intro = age === null
      ? `<p class="note"><ha-icon icon="mdi:calendar-start"></ha-icon><span>Les dates montrent le déroulement d'un sursemis commencé <b>aujourd'hui</b>. Pousse estimée : ${nombreFr(v.sursemis_pousse_plantules)} cm par jour après la levée, une tonte tous les ${v.sursemis_ecart_tontes} jours au plus.</span></p>`
      : `<p class="note"><ha-icon icon="mdi:calendar-check"></ha-icon><span>Sursemis en cours : jour ${age}, ${c.semis.coupes} coupe${c.semis.coupes > 1 ? "s" : ""} des pousses comptée${c.semis.coupes > 1 ? "s" : ""}.</span></p>`;
    return `<div class="frise">
      ${rangee(reperesHaut, "haut")}
      <div class="frise-piste">${segs}${aiguilles}</div>
      ${rangee(reperesBas, "bas")}
      <div class="graduations"><span style="left:0%">J0</span><span style="left:100%">J${duree}</span></div>
      <ul class="legende">${lignes.join("")}</ul>
    </div>${intro}`;
  }

  _dessinLame(v, c) {
    const n = v.sursemis_coupes_avant_remontee;
    const reelle = this._valeurEntiteReelle("hauteur_coupe_tondeuse");
    const enCours = c.semis?.mode === "Sursemis";
    const consigne = enCours && c.semis.coupes >= n ? v.sursemis_lame_finale : v.sursemis_lame;
    let note = "";
    if (typeof reelle === "number" && enCours && !egal(reelle / 10, consigne)) {
      note = `<p class="note alerte"><ha-icon icon="mdi:content-cut"></ha-icon><span>La lame est à <b>${cmFr(reelle / 10)}</b>, le sursemis demande <b>${cmFr(consigne)}</b> : la ${reelle / 10 < consigne ? "remonter" : "descendre"} avant la prochaine tonte, d'abord sur la tondeuse puis dans « Installation ».</span></p>`;
    } else if (typeof reelle === "number") {
      note = `<p class="note"><ha-icon icon="mdi:content-cut"></ha-icon><span>La lame est réglée à <b>${cmFr(reelle / 10)}</b> en ce moment${enCours ? ", conformément au besoin du sursemis" : " (pas de sursemis en cours)"}.</span></p>`;
    }
    return `<div class="lame">
      <div class="lame-carte"><small>Pendant le sursemis</small><strong>${cmFr(v.sursemis_lame)}</strong><small>pour laisser passer la lumière</small></div>
      <span class="lame-fleche"><ha-icon icon="mdi:arrow-right-bold"></ha-icon></span>
      <div class="lame-carte"><small>Après ${n} coupe${n > 1 ? "s" : ""} des pousses</small><strong>${cmFr(v.sursemis_lame_finale)}</strong><small>jusqu'à la fin du suivi</small></div>
    </div>${note}`;
  }

  _dessinEscalier(v, c) {
    const ceMois = c.maintenant.mois - 1;
    const base = v.tonte_hauteur_par_mois[ceMois];
    const etapes = etapesGraines(v);
    // Césures douces : « Enracinement » ne tient pas dans une colonne de téléphone.
    const marches = [
      { nom: "Germi&shy;nation", h: v.semis_hauteur_germination, sousTitre: "jeunes pousses", classe: "", etape: etapes[0] },
      { nom: "Enraci&shy;nement", h: v.semis_hauteur_enracinement, sousTitre: "racines en formation", classe: "", etape: etapes[1] },
      { nom: "Reprise", h: v.semis_hauteur_reprise, sousTitre: "hauteur protégée", classe: "", etape: etapes[2] },
      { nom: "Stabili&shy;sation", h: v.semis_hauteur_stabilisation, sousTitre: "on descend", classe: "", etape: etapes[3] },
      { nom: "Ensuite", h: base, sousTitre: `hauteur de ${MOIS_LONGS[ceMois]}`, classe: "base", etape: null },
    ];
    const age = c.semis?.mode === "Semis" ? c.semis.age : null;
    const max = 10;
    return `<div class="escalier">${marches.map((m) => {
      const ici = age !== null && m.etape && age >= m.etape.de && age <= m.etape.a;
      return `<div class="marche ${ici ? "en-cours" : ""}">
        <div class="marche-colonne"><div class="marche-barre ${m.classe}" style="height:${Math.max(14, (m.h / max) * 100)}%">${nombreFr(m.h, 1)}</div></div>
        <b>${m.nom}</b><span>${esc(m.sousTitre)}</span>${ici ? `<em>jour ${age}</em>` : ""}
      </div>`;
    }).join("")}</div>
      <p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>Hauteurs en centimètres. Ce sont des minimums : la hauteur conseillée ne descend jamais en dessous pendant le semis.</span></p>
      <p class="note"><ha-icon icon="mdi:robot-mower"></ha-icon><span>La tondeuse reste à l'arrêt jusqu'au jour ${v.semis_reprise_tonte_jours - 1} inclus et peut reprendre à J${v.semis_reprise_tonte_jours}. Ce délai est réglé dans « Semis » et ne modifie pas les étapes d'arrosage.</span></p>`;
  }

  // ══ Base de contrôle (Accueil) ══════════════════════════════════════════════════════════

  // Lecture des entités de l'instance, par clé logique (`entites` du serveur).
  _a(cle, nom) {
    return this._entite(cle)?.attributes?.[nom];
  }

  _s(cle) {
    const e = this._entite(cle);
    return e ? e.state : null;
  }

  _allume(id) {
    return Boolean(id) && this._hass?.states?.[id]?.state === "on";
  }

  _zones() {
    return (this._donnees?.zones || []).map((z, i) => ({
      ...z,
      index: i,
      numero: z.numero || i + 1,
      nom: z.nom || `Zone ${z.numero || i + 1}`,
      couleur: COULEURS_ZONES[i % COULEURS_ZONES.length],
    }));
  }

  _zoneActive(z) {
    return this._allume(z.switch) || this._allume(z.etat);
  }

  _sessionActive() {
    return this._a("arrosage_en_cours", "active") === true;
  }

  _verrouSecuriteActif() {
    return this._a("blocage_arrosage", "safety_lock_actif") === true;
  }

  _arrosageEnCours() {
    return this._sessionActive() || this._zones().some((z) => this._zoneActive(z));
  }

  _tonduAujourdhui(c) {
    const j = jourDe(this._a("tonte_autorisee", "derniere_tonte_date"), this._fuseau());
    return Boolean(j) && ecartJours(j, c.maintenant) === 0;
  }

  // ⚠️ On LIT la retenue de l'intégration, on ne la recalcule pas (carte, 31/07/2026) : elle
  // retient dès le PLANCHER, sous conditions ; le plafond dur n'est qu'un repli.
  _retenuParLeBudget() {
    const code = String(this._a("prochain_arrosage", "block_reason") || "");
    if (code.includes("garde_fou") || code.includes("guardrail")) return true;
    // ⚠️ Ce repli suppose un lien entre dépassement et retenue qui n'existe pas en Semis/Sursemis :
    // `guidance._profile_for_sursemis` ne regarde jamais ce plafond (23/09/2026, relevé en direct
    // à 119 % du plafond pendant un cycle graines normalement autorisé).
    if (this._budgetEstInformatifSeul()) return false;
    const utilise = nombreOuNul(this._a("reserve", "arrosage_recent_7j"));
    const plafond = nombreOuNul(this._a("fenetre_optimale", "weekly_guardrail_mm_max"));
    return utilise !== null && plafond !== null && plafond > 0 && utilise >= plafond;
  }

  // ⚠️ `_profile_for_normal` (`guidance.py`) est le SEUL profil où `guardrail_max_effective`
  // borne réellement `mm_cible`. Tous les autres (`_profile_for_sursemis`, `_profile_for_
  // traitement`, `_profile_for_agro_phases` — Fertilisation/Biostimulant/Agent Mouillant/
  // Scarification —, `_profile_for_generic`, `_profile_for_blocked` pour l'Hivernage) ne font
  // que faire traverser `guardrail_min_mm`/`guardrail_max_mm` dans le payload sans jamais les
  // utiliser pour décider — vérifié dans les cinq fonctions, pas seulement Semis/Sursemis (revue
  // du 23/09/2026 sur la PR #63 : la première version de ce garde blanchissait Semis/Sursemis
  // seuls et traitait Traitement comme une vraie limite, alors qu'il ne l'est pas davantage).
  // Présenter ce plafond comme une limite bloquante hors phase Normal promettrait donc une
  // sécurité qui n'existe pas.
  //
  // ⚠️ LISTE BLANCHE, PAS `!== "Normal"` (revue du 23/09/2026) : si le capteur de phase est
  // indisponible, désactivé ou pas encore chargé, `_s("phase")` rend `null`, ce que `!== "Normal"`
  // aurait classé « pas Normal » et donc masqué un plafond qui, par défaut (`phases.py`,
  // `phase_dominante` vaut « Normal » tant que rien d'autre n'est actif), s'applique réellement.
  // Un plafond affiché par excès de prudence est sans conséquence (texte seul) ; un plafond
  // masqué à tort cache une vraie limite.
  _budgetEstInformatifSeul() {
    const phase = this._s("phase");
    return _PHASES_SANS_PLAFOND_HEBDO.has(phase);
  }

  // L'orange est une ALERTE : un blocage sain (déjà arrosé, pluie prévue) reste calme.
  _blocageMeriteAlerte() {
    const risque = String(this._s("risque") || "").toLowerCase();
    if (risque === "eleve" || risque === "critique") return true;
    const reserve = nombreOuNul(this._s("reserve"));
    const seuil = nombreOuNul(this._a("etat_hydrique", "reserve_minimale_mm") ?? this._a("reserve", "reserve_minimale_mm"));
    return reserve !== null && seuil !== null && reserve < seuil;
  }

  // Heure du prochain départ (0.90.0+) : publiée seulement pour un départ réellement attendu.
  _prochainDepart(c) {
    const hhmm = (v) => {
      const m = typeof v === "string" ? v.trim().match(/^(\d{2}):(\d{2})$/) : null;
      return m ? heureFr(Number(m[1]) * 60 + Number(m[2])) : "";
    };
    const depart = hhmm(this._a("prochain_arrosage", "departure_time"));
    if (!depart) return null;
    const cible = this._a("prochain_arrosage", "target_datetime");
    return {
      depart,
      fin: hhmm(this._a("prochain_arrosage", "end_time")),
      jour: cible ? dateHumaine(cible, c.maintenant, this._fuseau()) : "",
    };
  }

  _jourEstime(c) {
    const n = nombreOuNul(this._a("prochain_arrosage", "jours_avant_arrosage_estime"));
    const iso = this._a("prochain_arrosage", "date_prochain_arrosage_estime");
    if (n === null || !iso) return "";
    if (n <= 0) return "très bientôt";
    if (n <= 6) return dateHumaine(iso, c.maintenant, this._fuseau());
    return `dans ${Math.round(n)} jours environ`;
  }

  // La fenêtre « 03:45–10:00 » dite comme le reste de la page.
  _fenetreFr(texte) {
    return String(texte || "").replace(/(\d{1,2}):(\d{2})/g, (_, h, m) => heureFr(Number(h) * 60 + Number(m))).replace(/\s*[–-]\s*/, " → ");
  }

  // Semis et Sursemis : les graines sont arrosées CHAQUE jour par petits cycles. Leur prochain
  // arrosage n'est pas l'estimation du régime Normal (0.96.1 : le 17/09, en germination, la page
  // annonçait « Prochain arrosage : dimanche 20 septembre » ; le cycle suivant partait le
  // lendemain à 8 h 30).
  _suiviGraines(c) {
    const f = (k) => this._a("fenetre_optimale", k);
    if (f("watering_strategy") !== "semis_frequent") return null;
    const etat = String(f("semis_followup_state") || "");
    const motif = String(f("seeding_block_reason") || "");
    const echeance = f("semis_followup_due_at");
    const ouverture = nombreOuNul(f("watering_window_start_minute"));
    const iso = this._a("prochain_arrosage", "date_prochain_arrosage_estime");
    return {
      fini: etat === "complete" || motif === "semis_cycle_daily_target_reached",
      enAttente: etat === "waiting" || motif === "semis_cycle_pending",
      faits: nombreOuNul(f("semis_cycles_completed_today")),
      prevus: nombreOuNul(f("semis_daily_cycles_target") ?? f("daily_cycles_target")),
      fenetreReduite: f("semis_cycles_limited_by_window") === true,
      limiteMotif: f("semis_cycles_limit_reason"),
      dose: nombreOuNul(f("surface_cycle_mm")),
      ajustement: f("semis_meteo_ajustement") || null,
      heure: echeance ? heureFr(partiesLocales(new Date(echeance), this._fuseau()).minute) : "",
      ouverture: ouverture !== null ? heureFr(ouverture) : "",
      jour: iso ? dateHumaine(iso, c.maintenant, this._fuseau()) : "",
    };
  }

  // Le programme Semis/Sursemis reste visible dans le bandeau commun de toutes les pages et dans
  // l'introduction des réglages. Ce sont les valeurs effectivement choisies après adaptation
  // météo, pas les valeurs de base du registre.
  _pucesProgrammeGraines(c, sansReperes = false) {
    if (!c.semis || !["Semis", "Sursemis"].includes(c.semis.mode)) return [];
    const f = (k) => this._a("fenetre_optimale", k);
    const suivi = this._suiviGraines(c);
    const etapeBrute = this._a("objectif", "sous_phase") || f("watering_stage") || "";
    const etapes = { germination: "Germination", enracinement: "Enracinement", levee: "Reprise", reprise: "Reprise", stabilisation: "Stabilisation" };
    const etape = etapes[String(etapeBrute).toLowerCase()] || majuscule(String(etapeBrute));
    const fenetre = this._fenetreFr(f("watering_window_display"));
    const statutTonte = String(this._a("tonte_autorisee", "tonte_statut") || "");
    const tonte = statutTonte === "autorisee" ? "Tonte possible" : statutTonte ? `Tonte ${minuscule(libelleDe(STATUTS_TONTE, statutTonte))}` : "";
    const hauteur = c.hauteurConseillee !== null ? `${cmFr(c.hauteurConseillee)} conseillés` : "";
    const puces = [];
    // Dans le bandeau, l'étape, l'eau et la fenêtre sont les repères du haut : il ne reste que la tonte.
    if (sansReperes) {
      if (tonte || hauteur) puces.push(`<span class="puce" data-programme-graines="tonte"><ha-icon icon="mdi:robot-mower"></ha-icon>${esc([tonte, hauteur].filter(Boolean).join(" · "))}</span>`);
      return puces;
    }
    if (etape) puces.push(`<span class="puce" data-programme-graines="etape"><ha-icon icon="mdi:seed-outline"></ha-icon><b>${esc(etape)}</b> · J${esc(String(c.semis.age))}</span>`);
    if (suivi && (suivi.dose !== null || suivi.prevus !== null)) {
      const motif = suivi.limiteMotif === "closed" ? " (fenêtre du jour terminée)" : suivi.limiteMotif === "schedule" ? " (créneaux du jour limités)" : suivi.fenetreReduite ? " (fenêtre météo réduite)" : "";
      const cible = suivi.prevus !== null ? `objectif du jour ${nombreFr(suivi.prevus, 0)}${motif}` : "";
      const eau = [suivi.dose !== null ? `${mmFr(suivi.dose)} par cycle` : "", cible].filter(Boolean).join(" · ");
      puces.push(`<span class="puce" data-programme-graines="eau"><ha-icon icon="mdi:water-outline"></ha-icon>${esc(eau)}</span>`);
    }
    if (fenetre) puces.push(`<span class="puce" data-programme-graines="fenetre"><ha-icon icon="mdi:clock-outline"></ha-icon>${esc(fenetre)}</span>`);
    if (tonte || hauteur) puces.push(`<span class="puce" data-programme-graines="tonte"><ha-icon icon="mdi:robot-mower"></ha-icon>${esc([tonte, hauteur].filter(Boolean).join(" · "))}</span>`);
    return puces;
  }

  // Même principe pour les modes produit (Traitement, Fertilisation…) et l'hivernage (0.96.2) :
  // le bandeau et l'intro des réglages disent le besoin du mode, pas seulement son nom. Rien pour
  // Normal (déjà le régime par défaut) ni pour Semis/Sursemis (`_pucesProgrammeGraines` s'en charge).
  _pucesProgrammeMode(c) {
    // Une seule garde : la liste blanche suffit (elle exclut déjà Normal, un mode inconnu, et
    // Semis/Sursemis passe par `_pucesProgrammeGraines`). Un « c.mode !== Normal && !c.semis »
    // en plus serait retombé sur exactement le même verdict dans tous les cas.
    if (!MODES_PRODUIT.includes(c.mode) && c.mode !== "Hivernage") return [];
    const puces = [];
    // L'hivernage n'a pas de durée bornée (`PHASE_DURATIONS_DAYS.Hivernage = 999`) : jamais de
    // compte de jours pour lui, même si un appelant fournissait quand même une valeur.
    if (c.mode !== "Hivernage" && c.joursRestantsMode !== null) {
      const texte = c.joursRestantsMode <= 0 ? "dernier jour du mode" : `encore ${nombreFr(c.joursRestantsMode, 0)} jour${c.joursRestantsMode > 1 ? "s" : ""}`;
      puces.push(`<span class="puce" data-programme-mode="jours"><ha-icon icon="mdi:calendar-clock"></ha-icon>${esc(texte)}</span>`);
    }
    const besoin = BESOIN_MODES[c.mode];
    if (besoin) puces.push(`<span class="puce" data-programme-mode="besoin"><ha-icon icon="mdi:information-outline"></ha-icon>${esc(besoin)}</span>`);
    const statutTonte = String(this._a("tonte_autorisee", "tonte_statut") || "");
    const tonte = statutTonte === "autorisee" ? "Tonte possible" : statutTonte ? `Tonte ${minuscule(libelleDe(STATUTS_TONTE, statutTonte))}` : "";
    if (tonte) puces.push(`<span class="puce" data-programme-mode="tonte"><ha-icon icon="mdi:robot-mower"></ha-icon>${esc(tonte)}</span>`);
    return puces;
  }

  // Les mots des graines, pour la tuile, le bulletin et l'onglet Arrosage. Le moteur ajuste déjà
  // le nombre de cycles visé selon la météo (guidance._ajustement_meteo_graines) sans jamais le
  // dire ailleurs que dans l'avertissement du réglage : « 3 sur 4 » sans explication ressemblait
  // à un bug (signalé le 25/09/2026), alors que la météo du jour a simplement ajouté un cycle.
  _motsGraines(g) {
    const fait = g.faits === null ? "" : g.faits === 1 ? "1 cycle fait" : `${nombreFr(g.faits, 0)} cycles faits`;
    const sur = fait && g.prevus !== null && g.faits < g.prevus ? ` sur ${nombreFr(g.prevus, 0)}` : "";
    const raisonAjustement = sur ? AJUSTEMENT_METEO_GRAINES[g.ajustement] || "" : "";
    const ajustement = raisonAjustement ? ` (${raisonAjustement})` : "";
    const dose = g.dose !== null && g.dose > 0 ? `${mmFr(g.dose)} par cycle` : "";
    const des = g.ouverture ? ` dès ${g.ouverture}` : "";
    if (g.fini) {
      return {
        titre: "Graines : c'est fini pour aujourd'hui",
        texte: `${fait ? `${majuscule(fait)} aujourd'hui. ` : ""}Prochain cycle demain${des} ; leur nombre suivra la météo.`,
        valeur: `Demain${des}`,
        sous: ["graines", fait ? `${fait} aujourd'hui` : ""].filter(Boolean).join(" · "),
        phrase: `Graines : ${fait ? `<b>${esc(fait)} aujourd'hui</b>` : "<b>c'est fini pour aujourd'hui</b>"}. Prochain cycle demain${esc(des)}.`,
      };
    }
    if (g.enAttente) {
      const vers = g.heure ? `vers ${g.heure}` : "bientôt";
      return {
        titre: `Prochain cycle de graines ${vers}`,
        texte: [fait ? `${majuscule(fait)}${sur} aujourd'hui${ajustement}.` : "", dose ? `${majuscule(dose)}.` : ""].filter(Boolean).join(" "),
        valeur: majuscule(vers),
        sous: ["graines", fait ? `${fait}${sur}` : dose].filter(Boolean).join(" · "),
        phrase: `Graines : prochain cycle <b>${esc(vers)}</b>${fait ? ` (${esc(fait)}${esc(sur)} aujourd'hui${raisonAjustement ? ` · ${esc(raisonAjustement)}` : ""})` : ""}.`,
      };
    }
    const quand = g.jour || "bientôt";
    // « Aujourd'hui dès 8 h 30 » ne veut rien dire à 10 h : l'heure d'ouverture sert pour demain.
    const desQuand = quand === "aujourd'hui" || quand === "bientôt" ? "" : des;
    return {
      titre: `Prochain cycle de graines : ${quand}${desQuand}`,
      texte: [fait ? `${majuscule(fait)}${sur} aujourd'hui${ajustement}.` : "", dose ? `${majuscule(dose)}, selon la météo.` : ""].filter(Boolean).join(" "),
      valeur: `${majuscule(quand)}${desQuand}`,
      sous: ["graines", dose].filter(Boolean).join(" · "),
      phrase: `Graines : prochain cycle <b>${esc(quand)}${esc(desQuand)}</b>.`,
    };
  }

  // Un seul endroit décide de ce qu'on dit de l'arrosage : la tuile, le bulletin et l'onglet
  // Arrosage ne peuvent plus se contredire (ils ont divergé une fois sur la carte).
  _etatArrosage(c) {
    const a = (k) => this._a("prochain_arrosage", k);
    const etat = String(this._s("prochain_arrosage") || "");
    const fenetre = this._fenetreFr(a("watering_window_display"));
    const motif = String(a("block_reason_label") || "").trim();
    const code = String(a("block_reason") || "");
    const mm = nombreOuNul(a("objective_mm"));
    if (this._arrosageEnCours()) return { genre: "session", fenetre };
    // L'attente normale entre deux cycles de graines n'est pas un blocage : l'état publie pourtant
    // « Bloqué » pendant qu'un cycle attend son heure.
    const graines = this._suiviGraines(c);
    if (graines && (graines.fini || graines.enAttente)) return { genre: "graines", graines, fenetre };
    // Blocage lu sur l'ÉTAT : le libellé peut traîner alors que l'état dit « Non requis ».
    if (etat === "Bloqué" || etat === "Retenu") {
      return {
        genre: "bloque", titre: motif || "Arrosage bloqué", fenetre,
        pluie: code.includes("pluie") || code.includes("rain"), alerte: this._blocageMeriteAlerte(),
      };
    }
    if (mm !== null && mm > 0) return { genre: "prevu", mm, depart: this._prochainDepart(c), fenetre };
    if (this._retenuParLeBudget()) {
      return {
        genre: "retenu", titre: motif || "Semaine couverte", fenetre,
        besoin: nombreOuNul(this._a("objectif", "besoin_mm")), alerte: this._blocageMeriteAlerte(),
      };
    }
    if (graines) return { genre: "graines", graines, fenetre };
    const jour = this._jourEstime(c);
    if (jour) return { genre: "estime", jour, fenetre };
    return { genre: "rien", titre: String(a("summary") || etat || "Pas d'arrosage prévu"), fenetre };
  }

  _texteHeure() {
    const p = partiesLocales(new Date(), this._fuseau());
    return `${majuscule(jourPlus(p, 0, { weekday: "long", day: "numeric", month: "long" }))} · ${heureFr(p.minute)}`;
  }

  _corpsAccueilHtml() {
    const c = this._contexte();
    const courant = ONGLETS_ACCUEIL.find((o) => o.cle === this._ongletAccueil) || ONGLETS_ACCUEIL[0];
    const contenu = {
      apercu: () => this._ongletApercuHtml(c),
      arrosage: () => this._ongletArrosageHtml(c),
      tonte: () => this._ongletTonteHtml(c),
      gazon: () => this._ongletGazonHtml(c),
      meteo: () => this._ongletMeteoHtml(c),
      produits: () => this._ongletProduitsHtml(c),
    }[courant.cle]();
    const signaux = {
      arrosage: this._arrosageEnCours() ? `<span class="signal" aria-label="arrosage en cours"></span>` : "",
      produits: ["recommande", "recommended"].includes(String(this._s("prochaine_intervention") || ""))
        ? `<span class="signal violet" aria-label="produit conseillé"></span>` : "",
    };
    // Les onglets sont EN HAUT ; le bandeau « En ce moment » n'ouvre que l'Aperçu. Chaque autre onglet commence
    // par son propre titre (arrosage, machine, mode, température, produit) : plus de grand bandeau à franchir
    // à chaque changement d'onglet, surtout sur téléphone.
    return `
      <nav class="onglets" role="tablist" aria-label="Tableau de bord">
        ${ONGLETS_ACCUEIL.map((o) => `<button class="onglet" role="tab" data-onglet-accueil="${o.cle}" aria-selected="${o.cle === courant.cle}">
          <ha-icon icon="${o.icone}"></ha-icon>${esc(o.titre)}${signaux[o.cle] || ""}</button>`).join("")}
      </nav>
      <div class="panneau" role="tabpanel" aria-label="${esc(courant.titre)}">${courant.cle === "apercu" ? this._maintenantHtml(c) : ""}${contenu}</div>`;
  }

  // ── Le bandeau « En ce moment » ──

  _maintenantHtml(c) {
    const a = (k) => this._a("assistant", k);
    const action = String(a("action") || this._s("assistant") || "aucune_action");
    const statut = String(a("status") || "");
    // Canicule = arrosage de SURVIE signalé par l'intégration, pas le score composite de chaleur.
    const canicule = a("survie_canicule_active") === true;
    const enCours = this._arrosageEnCours();
    // L'entité de l'assistant ne répond pas encore (démarrage de Home Assistant, de l'intégration) : le
    // panneau écrivait « Unavailable » en gros titre. Une décision connue (attribut `action`) prime.
    const sansDonnee = !a("action") && ["unavailable", "unknown"].includes(String(this._s("assistant") ?? "").toLowerCase());
    const bloque = statut.includes("block") || ["aucune_action", "attente_conditions"].includes(action);
    const ton = canicule ? "danger" : enCours || (action === "arrosage" && !bloque) ? "eau"
      : bloque && this._blocageMeriteAlerte() ? "alerte" : "calme";
    const fiche = ACTIONS[action];
    let titre = fiche ? (bloque && fiche.attente) || fiche.titre : majuscule(action.replace(/_/g, " "));
    let icone = fiche?.icone || "mdi:timer-sand";
    if (action === "aucune_action" && statut === "no_need") titre = "Tout va bien";
    if (sansDonnee) { titre = "On attend les données"; icone = "mdi:timer-sand"; }
    // L'assistant range « autorisee_avec_precaution » et « a_surveiller » dans le même statut
    // « pas bloqué » que « autorisee » (assistant.py, actionable_statuses) : le titre suivait donc
    // ce regroupement et annonçait « possible » sans nuance, même en précaution ou à surveiller.
    if (action === "tonte" && !bloque) {
      const statutTonte = String(this._a("tonte_autorisee", "tonte_statut") || "");
      if (statutTonte === "autorisee_avec_precaution") titre = "La tonte est possible, avec précaution";
      else if (statutTonte && statutTonte !== "autorisee") titre = `Tonte ${minuscule(libelleDe(STATUTS_TONTE, statutTonte))}`;
    }
    let sous = sansDonnee ? "Les décisions de tonte et d'arrosage reprennent dès que les données sont revenues." : majuscule(a("reason") || "");
    let session = "";
    if (enCours) {
      titre = "Arrosage en cours";
      icone = "mdi:sprinkler-variant";
      sous = this._texteSession();
      const pct = Math.max(0, Math.min(100, nombreOuNul(this._a("arrosage_en_cours", "progress_percent")) ?? 0));
      const arret = this._commandesEnCours.has("arreter");
      session = `${this._sessionActive() ? `<div class="progression" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>` : ""}
        <div class="maintenant-session">
          ${this._sessionActive() ? `<b>${nombreFr(pct, 0)} %</b>` : ""}
          <button class="bouton-blanc" data-commande="arreter" ${arret ? "disabled" : ""}><ha-icon icon="mdi:stop-circle-outline"></ha-icon>${arret ? "Arrêt en cours…" : "Arrêter l'arrosage"}</button>
        </div>`;
    }
    const puces = [];
    const moment = String(a("moment") || "");
    const mm = nombreOuNul(a("quantity_mm"));
    const survieDite = Boolean(this._survieBandeau());
    if (!enCours && !survieDite && moment && moment !== "attendre" && moment !== "none") {
      puces.push(`<span class="puce"><ha-icon icon="mdi:clock-outline"></ha-icon>${esc(majuscule(MOMENTS[moment] || moment.replace(/_/g, " ")))}</span>`);
    }
    if (!enCours && !survieDite && mm !== null && mm > 0) puces.push(`<span class="puce"><ha-icon icon="mdi:water"></ha-icon>${esc(mmFr(mm))}</span>`);
    // Le mode, l'eau, la fenêtre et l'arrosage automatique sont les quatre repères du dessous : les chips
    // ne gardent que ce qu'ils ne disent pas (tonte, besoin du mode, jours restants).
    puces.push(...this._pucesProgrammeGraines(c, true));
    puces.push(...this._pucesProgrammeMode(c));
    const sur = ["En ce moment", this._donnees?.sous_titre].filter(Boolean).map(esc).join(" · ")
      + (canicule ? ` <span class="badge-canicule">Canicule</span>` : "");
    return `<section class="en-ce-moment ${ton}">
      <div class="maintenant-principal">
        <div class="maintenant-icone"><ha-icon icon="${icone}"></ha-icon></div>
        <div style="min-width:0">
          <div class="maintenant-sur">${sur}</div>
          <h2>${esc(titre)}</h2>
          ${sous ? `<p>${esc(sous)}</p>` : ""}
          ${canicule ? `<p><b>Canicule :</b> la survie du gazon passe avant tout.</p>` : ""}
          ${session}
          ${this._capteursEnAttenteHtml()}
          ${sansDonnee ? "" : this._reperesBandeauHtml(c)}
          ${puces.length ? `<div class="puces">${puces.join("")}</div>` : ""}
        </div>
      </div>
      ${this._meteoHtml()}
      ${this._rubanJourHtml(c)}
    </section>`;
  }

  // Les capteurs branchés qui ne répondent pas (indisponibles, introuvables, illisibles) : le nombre de ceux qui répondent sur
  // ceux qui sont branchés, puis chacun avec sa coche ou sa pause. Rien si tous répondent, et une
  // entrée non branchée n'est pas comptée (elle est facultative). Le texte ne dit pas POURQUOI ils se
  // taisent : un redémarrage, un capteur en panne, la page ne le sait pas.
  _capteursEnAttenteHtml() {
    const branches = (this._donnees?.sources || []).filter((s) => s?.entity_id);
    const lectures = branches.map((s) => ({ s, lecture: this._lectureSource(s) }));
    const muets = lectures.filter((l) => l.lecture.statut !== "ok");
    if (!muets.length) return "";
    const reponds = lectures.length - muets.length;
    return `<div class="capteurs-attente">
      <p><b>Capteurs : ${esc(reponds)} sur ${esc(lectures.length)} répondent.</b> Les autres ne répondent pas pour le moment.</p>
      <ul>${lectures.map(({ s, lecture }) => `<li class="${lecture.statut !== "ok" ? "att" : ""}"><ha-icon icon="${lecture.statut !== "ok" ? "mdi:pause-circle-outline" : "mdi:check"}"></ha-icon>${esc(s.titre || s.nom || s.cle)}</li>`).join("")}</ul>
    </div>`;
  }

  // Canicule = arrosage de SURVIE signalé par l'intégration (pas le score composite de chaleur). L'intégration ne publie
  // alors ni fenêtre ni heure : seulement le MOMENT (« ce soir ») et la quantité. La fenêtre du matin des réglages
  // n'est plus celle qui compte, le bandeau ne la donne donc plus comme si elle l'était.
  _canicule() {
    return this._a("assistant", "survie_canicule_active") === true;
  }

  // Ce que le bandeau sait de l'arrosage de survie : {moment, mm, fenetre}, ou null hors canicule ou sans rien à dire.
  // `fenetre` ({debut, fin}, minutes depuis minuit) n'existe que pour un arrosage de SOIR, et seulement si l'intégration
  // le publie : c'est la fenêtre du rafraîchissement du soir (du coucher −30 min au coucher), que `fenetre_optimale`
  // publie avec `watering_evening_allowed`. Pour un autre moment (matin, maintenant), aucune fenêtre n'est publiée
  // pour la survie : on ne la devine pas (la fenêtre du matin n'est pas celle d'aujourd'hui en canicule).
  _survieBandeau() {
    if (!this._canicule()) return null;
    const brut = String(this._a("assistant", "moment") || "");
    const moment = brut && !["attendre", "none"].includes(brut) ? majuscule(MOMENTS[brut] || brut.replace(/_/g, " ")) : "";
    const mm = nombreOuNul(this._a("assistant", "quantity_mm"));
    const debut = nombreOuNul(this._a("fenetre_optimale", "watering_evening_start_minute"));
    const fin = nombreOuNul(this._a("fenetre_optimale", "watering_evening_end_minute"));
    const fenetre = brut === "soir" && this._a("fenetre_optimale", "watering_evening_allowed") === true
      && debut !== null && fin !== null && debut >= 0 && fin <= 1440 && debut < fin ? { debut, fin } : null;
    return moment || (mm !== null && mm > 0) ? { moment, mm: mm !== null && mm > 0 ? mm : null, fenetre } : null;
  }

  // La fenêtre d'arrosage d'aujourd'hui : le programme des graines pendant un semis, la fenêtre du matin sinon.
  // Les segments viennent des mêmes fonctions que les dessins de Réglages ; `null` sans réglages chargés.
  _fenetresArrosage(c) {
    let v;
    try { v = this._toutesLesValeurs(); } catch { return null; }
    if (!v || !Number.isFinite(v.tonte_fenetre_ideale_debut)) return null;
    const graines = Boolean(c?.semis) && ["Semis", "Sursemis"].includes(c.semis.mode);
    const [forts, faibles, classer] = graines ? [["ouvert"], ["parfois"], (m) => classeGraines(m, v)] : [["ideal"], ["possible"], (m) => classeMatin(m, v)];
    const segments = segmenter(classer, 0, 1440).filter((s) => forts.includes(s.classe) || faibles.includes(s.classe))
      .map((s) => ({ ...s, fort: forts.includes(s.classe) }));
    return { graines, segments };
  }

  // Les quatre repères du bandeau : le mode, ce qui compte pour l'arrosage maintenant, la fenêtre d'arrosage
  // et l'interrupteur de l'arrosage automatique. Rien n'est inventé : chaque repère vient d'une valeur déjà
  // lue ailleurs, et un repère sans valeur n'est pas dessiné.
  _reperesBandeauHtml(c) {
    const faits = [];
    const graines = Boolean(c.semis) && ["Semis", "Sursemis"].includes(c.semis.mode);
    const suivi = graines ? this._suiviGraines(c) : null;
    const etapes = { germination: "germination", enracinement: "enracinement", levee: "reprise", reprise: "reprise", stabilisation: "stabilisation" };
    const etapeBrute = graines ? String(this._a("objectif", "sous_phase") || this._a("fenetre_optimale", "watering_stage") || "").toLowerCase() : "";
    if (c.mode) {
      const sous = graines ? [`Jour ${c.semis.age}`, etapes[etapeBrute] || etapeBrute].filter(Boolean).join(", ") : (MODES[c.mode] || "");
      faits.push({ nom: "Mode du gazon", valeur: esc(c.mode), sous: esc(sous), repere: "mode" });
    }
    if (suivi && suivi.dose !== null && suivi.dose > 0) {
      const cible = suivi.prevus !== null ? `Objectif du jour : ${nombreFr(suivi.prevus, 0)} cycle${suivi.prevus > 1 ? "s" : ""}` : "";
      faits.push({ nom: "Cycle des graines", valeur: esc(mmFr(suivi.dose)), sous: esc(cible), repere: "cycle" });
    } else if (!graines) {
      const ratio = nombreOuNul(this._a("etat_hydrique", "reserve_available_ratio") ?? this._a("reserve", "reserve_available_ratio"));
      const mm = nombreOuNul(this._a("etat_hydrique", "reserve_actuelle_mm") ?? this._s("reserve"));
      const utile = nombreOuNul(this._a("reserve", "reserve_utile_mm")) ?? 12;
      if (ratio !== null || mm !== null) {
        faits.push({ nom: "Réserve du sol", valeur: ratio !== null ? `${Math.round(ratio * 100)} %` : esc(mmFr(mm)), sous: mm !== null ? esc(`${mmFr(mm)} sur ${mmFr(utile)}`) : "", repere: "reserve" });
      }
    }
    const canicule = this._canicule();
    const survie = this._survieBandeau();
    if (survie) {
      faits.push({ nom: "Arrosage de survie", valeur: esc(survie.moment || mmFr(survie.mm)), sous: esc(survie.moment && survie.mm !== null ? mmFr(survie.mm) : ""), repere: "survie" });
      // La fenêtre chiffrée, quand l'intégration la publie (soir) : elle prend la place de « Fenêtre d'arrosage ».
      if (survie.fenetre) {
        faits.push({ nom: "Fenêtre de survie", valeur: esc(`${heureFr(survie.fenetre.debut)} à ${heureFr(survie.fenetre.fin)}`), sous: esc(survie.moment), repere: "fenetre" });
      }
    }
    const fenetres = this._fenetresArrosage(c);
    // Pendant les graines, la fenêtre EFFECTIVE (raccourcie par la météo) est celle que l'intégration publie
    // (`watering_window_display`) : la fenêtre des réglages n'est que le repli quand elle manque.
    const publiee = graines ? this._fenetreFr(this._a("fenetre_optimale", "watering_window_display")).replace(" → ", " à ") : "";
    const f = fenetres?.segments || [];
    const texteFenetre = publiee || (f.length ? `${heureFr(f[0].debut)} à ${heureFr(f[f.length - 1].fin)}` : "");
    // En canicule, la fenêtre du matin n'est pas celle d'aujourd'hui : on ne la donne pas.
    if (texteFenetre && !canicule) {
      const faits_ = suivi && suivi.faits !== null ? `${suivi.faits === 0 ? "Aucun" : nombreFr(suivi.faits, 0)} cycle${suivi.faits > 1 ? "s" : ""} fait${suivi.faits > 1 ? "s" : ""} aujourd'hui` : "";
      faits.push({ nom: "Fenêtre d'arrosage", valeur: esc(texteFenetre), sous: esc(faits_ || (graines ? "Fenêtre des graines" : "Fenêtre du matin")), repere: "fenetre" });
    }
    const auto = this._valeurEntiteReelle("arrosage_automatique");
    if (auto !== undefined) {
      const action = auto ? "Couper l'arrosage automatique" : "Allumer l'arrosage automatique";
      faits.push({ nom: "Arrosage automatique", valeur: auto ? "Allumé" : "Éteint", sous: "", repere: "auto",
        interrupteur: `<button type="button" class="bascule-jour" role="switch" aria-checked="${auto ? "true" : "false"}" aria-label="${esc(action)}" data-dialogue="auto"><i></i></button>` });
    }
    if (!faits.length) return "";
    return `<dl class="faits-jour">${faits.map((f) => `<div class="fait-jour" data-repere="${f.repere}"><dt>${esc(f.nom)}</dt><dd>${f.valeur}</dd>${f.sous ? `<small>${f.sous}</small>` : ""}${f.interrupteur || ""}</div>`).join("")}</dl>`;
  }

  // La température de la journée sur la piste du soleil : les prévisions HORAIRES d'aujourd'hui, telles que le
  // fournisseur météo les donne (les heures déjà passées n'y sont pas toujours : la courbe commence alors à la
  // première heure connue, rien n'est reconstitué). Moins de trois températures : pas de courbe.
  // Renvoie {points, min, max} (points en minutes depuis minuit), ou null.
  _temperaturesDuJour(c) {
    const heures = this._previsions?.heures;
    const jour = c?.maintenant;
    if (!Array.isArray(heures) || !jour || !Number.isFinite(jour.annee)) return null;
    const fuseau = this._fuseau();
    const points = [];
    for (const h of heures) {
      const date = new Date(h?.datetime);
      const t = Number(h?.temperature);
      if (Number.isNaN(date.getTime()) || h?.temperature === null || h?.temperature === undefined || !Number.isFinite(t)) continue;
      const p = partiesLocales(date, fuseau);
      if (p.annee !== jour.annee || p.mois !== jour.mois || p.jour !== jour.jour) continue;
      points.push({ minute: p.minute, t });
    }
    points.sort((a, b) => a.minute - b.minute);
    if (points.length < 3) return null;
    const valeurs = points.map((p) => p.t);
    return { points, min: Math.min(...valeurs), max: Math.max(...valeurs) };
  }

  // Les cycles d'arrosage DÉJÀ FAITS aujourd'hui, pour les traits de la frise : une entrée de l'historique publié
  // par l'intégration = un trait, du début (`started_at`) à la fermeture réelle de la dernière vanne (`ended_at`).
  // Jamais `recorded_at` (l'instant d'écriture) : sans début publié, l'entrée n'est pas dessinée ; sans fin
  // publiée, le trait est un simple repère à l'heure du début (pas de durée devinée). Un cycle qui passe minuit
  // s'arrête au bord droit. Renvoie [{debut, fin}] en minutes depuis minuit, triés (fin = null si inconnue).
  _cyclesDuJour(c) {
    const jour = c?.maintenant;
    const liste = this._a("dernier_arrosage", "derniers_arrosages");
    if (!jour || !Number.isFinite(jour.annee) || !Array.isArray(liste)) return [];
    const fuseau = this._fuseau();
    const cycles = [];
    for (const e of liste) {
      if (!e?.started_at) continue;
      const debut = new Date(e.started_at);
      if (Number.isNaN(debut.getTime())) continue;
      const p = partiesLocales(debut, fuseau);
      if (p.annee !== jour.annee || p.mois !== jour.mois || p.jour !== jour.jour) continue;
      let fin = null;
      const arret = e.ended_at ? new Date(e.ended_at) : null;
      if (arret && !Number.isNaN(arret.getTime()) && arret > debut) {
        const q = partiesLocales(arret, fuseau);
        fin = q.annee === p.annee && q.mois === p.mois && q.jour === p.jour ? q.minute : 1440;
      }
      cycles.push({ debut: p.minute, fin });
    }
    return cycles.sort((a, b) => a.debut - b.debut);
  }

  // La frise des 24 heures du bandeau. Les fenêtres sont celles des réglages, par les mêmes fonctions
  // que les dessins de Réglages (classeMatin, classeGraines, classeTonte) : rien n'est recalculé ici.
  // La tonte est hachurée quand le gazon ou la machine la retiennent maintenant, pleine sinon ; la
  // séance d'arrosage en cours s'allume. Sans heure ou sans réglages (page pas encore chargée), rien.
  // `reglage` : la même frise pour Réglages › Arrosage (« Ce que cela donne sur la journée »). Elle montre ce que
  // donnent les trois heures du matin, telles que réglées (brouillon compris) : pas de « maintenant », pas de cycles
  // faits, pas de séance en cours, et la canicule ne la modifie pas (ce sont des réglages, pas l'état d'aujourd'hui).
  _rubanJourHtml(c, { lignes = ["arrosage", "tonte", "soleil"], reglage = false } = {}) {
    const minute = c?.maintenant?.minute;
    if (!Number.isFinite(minute)) return "";
    let v;
    try { v = this._toutesLesValeurs(); } catch { return ""; }
    if (!v || !Number.isFinite(v.tonte_fenetre_ideale_debut)) return "";
    const pc = (m) => Math.max(0, Math.min(100, m / 14.4));
    const bande = (a, b, classe) => `<i class="bande ${classe}" style="left:${pc(a).toFixed(2)}%;width:${(pc(b) - pc(a)).toFixed(2)}%"></i>`;
    const rang = (nom, legende, piste, classe = "") => `<div class="rang ${classe}"><div class="rang-t"><span class="rang-nom">${nom}</span>${legende ? `<span class="rang-cap">${esc(legende)}</span>` : ""}</div><div class="piste">${piste}</div></div>`;
    const fenetres = (segments, forts, faibles) => segments.filter((s) => forts.includes(s.classe) || faibles.includes(s.classe))
      .map((s) => ({ ...s, fort: forts.includes(s.classe) }));

    // Arrosage : le programme des graines pendant un semis, la fenêtre du matin sinon.
    const { graines, segments: fenetresReglees } = reglage
      ? { graines: false, segments: fenetres(segmenter((m) => classeMatin(m, v), 0, 1440), ["ideal"], ["possible"]) }
      : this._fenetresArrosage(c);
    const survie = reglage ? null : this._survieBandeau();
    const canicule = reglage ? false : this._canicule();
    // En canicule, les fenêtres des réglages ne sont pas celles d'aujourd'hui : seule la fenêtre du soir, quand
    // l'intégration la publie (`_survieBandeau().fenetre`), est dessinée ; sinon, rien n'est deviné.
    const arrosage = canicule
      ? (survie?.fenetre ? [{ debut: survie.fenetre.debut, fin: survie.fenetre.fin, fort: true }] : [])
      : fenetresReglees;
    const enCours = reglage ? false : this._arrosageEnCours();
    let vivante = "";
    if (enCours) {
      const debutUtc = this._a("arrosage_en_cours", "started_at_utc");
      const t0 = debutUtc && !Number.isNaN(Date.parse(debutUtc)) ? partiesLocales(new Date(debutUtc), this._fuseau()).minute : minute - 5;
      vivante = bande(Math.min(t0, minute), Math.max(minute, t0 + 3), "b-live");
    }
    // Un trait sombre par cycle déjà fait, sur la fenêtre (maquette : `.coup`). Un titre dit l'heure, sans rien deviner.
    const cycles = lignes.includes("arrosage") && !reglage ? this._cyclesDuJour(c) : [];
    const coups = cycles.map((y) => {
      const largeur = y.fin === null ? 0 : pc(y.fin) - pc(y.debut);
      const titre = y.fin !== null && y.fin - y.debut >= 1 ? `Cycle de ${heureFr(y.debut)} à ${heureFr(y.fin)}` : `Cycle commencé à ${heureFr(y.debut)}`;
      return `<i class="coup" style="left:${pc(y.debut).toFixed(2)}%;width:${largeur.toFixed(2)}%" title="${esc(titre)}"></i>`;
    }).join("");
    const legendeArrosage = reglage
      ? `possible à partir de ${heureFr(v.arrosage_ouverture)}, idéal jusqu'à ${heureFr(v.arrosage_fin_optimale)}, au plus tard à ${heureFr(v.arrosage_fin_acceptable)}`
      : enCours ? "en cours" : canicule ? `arrosage de survie${survie?.moment ? ` : ${minuscule(survie.moment)}` : ""}${survie?.fenetre ? `, de ${heureFr(survie.fenetre.debut)} à ${heureFr(survie.fenetre.fin)}` : ""}` : arrosage.length
      ? `${graines ? "fenêtre des graines" : "fenêtre du matin"}, de ${heureFr(arrosage[0].debut)} à ${heureFr(arrosage[arrosage.length - 1].fin)}`
      : "aucune fenêtre";

    // Tonte : les fenêtres idéale et du soir, pleines ou hachurées selon l'état d'aujourd'hui.
    // Le moteur ne laisse sortir la tondeuse que si le gazon, la machine ET l'absence de blocage sont
    // réunis (`action_possible`, binary_sensor.py) : le statut du gazon seul ne suffit pas.
    const statut = String(this._a("tonte_autorisee", "tonte_statut") || "");
    const gazonLibre = statut === "" || statut === "autorisee" || statut === "autorisee_avec_precaution";
    const machineOk = this._a("tonte_autorisee", "machine_permet_tonte");
    const bloqueeParLeMoteur = this._a("tonte_autorisee", "mowing_blocked") === true;
    const libre = gazonLibre && machineOk !== false && !bloqueeParLeMoteur;
    const tonte = fenetres(segmenter((m) => classeTonte(m, v, c.soleil), 0, 1440), ["ideal"], ["possible"]);
    const motif = String(this._a("tonte_autorisee", "mowing_block_reason_label") || "").replace(/\.\s*$/, "")
      || (machineOk === false && gazonLibre ? "machine indisponible" : "");
    const legendeTonte = libre ? "fenêtres ouvertes" : `fermée${motif ? ` : ${motif.charAt(0).toLowerCase()}${motif.slice(1)}` : ""}`;

    // Soleil : du lever au coucher.
    const soleil = c.soleil
      ? bande(c.soleil.lever, c.soleil.coucher, "b-soleil")
        + `<span class="soleil-nom" style="left:${pc(c.soleil.lever).toFixed(2)}%;margin-left:2px">lever ${heureFr(c.soleil.lever)}</span>`
        + `<span class="soleil-nom" style="left:${pc(c.soleil.coucher).toFixed(2)}%;transform:translateX(-100%);margin-left:-2px">coucher ${heureFr(c.soleil.coucher)}</span>`
      : "";
    // Température : la courbe passe sous la barre du soleil, de la plus froide à la plus chaude heure connue.
    const temperatures = lignes.includes("soleil") ? this._temperaturesDuJour(c) : null;
    let courbe = "";
    if (temperatures) {
      const ecart = temperatures.max - temperatures.min;
      const y = (valeur) => (ecart === 0 ? 17 : 32 - ((valeur - temperatures.min) / ecart) * 30).toFixed(1);
      const trace = temperatures.points.map((p) => `${(pc(p.minute) * 10).toFixed(1)},${y(p.t)}`).join(" ");
      const bas = temperatures.points.find((p) => p.t === temperatures.min);
      const haut = temperatures.points.find((p) => p.t === temperatures.max);
      const etiquette = (p, classe) => `<span class="t-etiquette ${classe}" style="left:${pc(p.minute).toFixed(2)}%">${esc(nombreFr(p.t, 0))}°</span>`;
      courbe = `<svg class="courbe-t" viewBox="0 0 1000 34" preserveAspectRatio="none" aria-hidden="true"><polyline points="${trace}"/></svg>`
        + (ecart === 0 ? etiquette(bas, "bas") : etiquette(bas, "bas") + etiquette(haut, "haut"));
    }
    const echelle = [];
    for (let h = 0; h <= 24; h += 3) echelle.push(`<span${h % 6 ? ' class="mi"' : ""} style="left:${pc(h * 60).toFixed(2)}%">${h}\u00a0h</span>`);
    const resume = reglage ? `Journée de 0 h à 24 h. Arrosage du matin : ${legendeArrosage}.` : `Journée de 0 h à 24 h. Arrosage : ${legendeArrosage}. Tonte : ${legendeTonte}.${cycles.length ? ` ${cycles.length} cycle${cycles.length > 1 ? "s" : ""} d'arrosage fait${cycles.length > 1 ? "s" : ""} aujourd'hui.` : ""}${temperatures ? ` Température de ${nombreFr(temperatures.min, 0)} à ${nombreFr(temperatures.max, 0)} degrés.` : ""}`;
    return `<div class="ruban-jour${reglage ? " reglage" : ""}" role="img" aria-label="${esc(resume)}">
      ${lignes.includes("arrosage") ? rang(reglage ? "Arrosage du matin" : "Arrosage", legendeArrosage, arrosage.map((s) => bande(s.debut, s.fin, `b-eau${s.fort ? "" : " faible"}`)).join("") + coups + vivante) : ""}
      ${lignes.includes("tonte") ? rang("Tonte", legendeTonte, tonte.map((s) => bande(s.debut, s.fin, libre ? `b-ouvert${s.fort ? "" : " faible"}` : "b-ferme")).join("")) : ""}
      ${lignes.includes("soleil") ? rang(temperatures ? "Soleil et température" : "Soleil", c.soleil ? "" : "inconnu", soleil + courbe, temperatures ? "avec-courbe" : "") : ""}
      <div class="echelle">${echelle.join("")}</div>
      ${reglage ? "" : `<div class="maintenant${pc(minute) < 9 ? " bord-g" : pc(minute) > 91 ? " bord-d" : ""}" style="left:${pc(minute).toFixed(2)}%"><span>${heureFr(minute)}</span></div>`}
    </div>`;
  }

  _texteSession() {
    const a = (k) => this._a("arrosage_en_cours", k);
    const morceaux = [];
    const debut = a("started_at_utc");
    if (debut && !Number.isNaN(Date.parse(debut))) {
      morceaux.push(`commencé à ${heureFr(partiesLocales(new Date(debut), this._fuseau()).minute)}`);
    }
    const reste = nombreOuNul(a("remaining_session_seconds"));
    if (reste !== null && reste > 0) morceaux.push(`encore ${dureeFr(Math.ceil(reste / 60))} environ`);
    const actives = this._zones().filter((z) => this._zoneActive(z)).map((z) => z.nom);
    if (actives.length) morceaux.push(`en ce moment : ${actives.join(", ")}`);
    else if (this._sessionActive() && (nombreOuNul(a("current_passage")) ?? 1) > 1) morceaux.push("pause entre deux passages");
    return majuscule(morceaux.join(" · ")) || majuscule(a("detail") || "");
  }

  _meteoHtml() {
    const id = this._donnees?.meteo;
    const e = id ? this._hass.states[id] : null;
    const heure = `<div class="meteo-heure" data-heure>${esc(this._texteHeure())}</div>`;
    if (!e) return `<div class="meteo">${heure}</div>`;
    const a = e.attributes || {};
    const [icone, libelle] = conditionActuelle(e.state);
    const unite = a.temperature_unit || "°C";
    const p = this._prevision;
    const temp = nombreOuNul(a.temperature);
    const lignes = [];
    if (p && nombreOuNul(p.templow) !== null && nombreOuNul(p.temperature) !== null) {
      lignes.push(`<span title="Plus bas et plus haut du jour">${nombreFr(p.templow, 0)} → ${nombreFr(p.temperature, 0)} ${esc(unite)}</span>`);
    }
    if (nombreOuNul(a.humidity) !== null) lignes.push(`<span title="Humidité de l'air"><ha-icon icon="mdi:water-percent"></ha-icon>${nombreFr(a.humidity, 0)} %</span>`);
    if (nombreOuNul(a.wind_speed) !== null) lignes.push(`<span title="Vent"><ha-icon icon="mdi:weather-windy"></ha-icon>${nombreFr(a.wind_speed, 0)} ${esc(a.wind_speed_unit || "km/h")}</span>`);
    if (p && nombreOuNul(p.precipitation) !== null) lignes.push(`<span title="Pluie attendue aujourd'hui"><ha-icon icon="mdi:weather-rainy"></ha-icon>${nombreFr(p.precipitation, 1)} mm</span>`);
    // UV et point de rosée : utiles POUR UN GAZON (stress lumineux, rosée du matin qui retarde la tonte).
    if (nombreOuNul(a.uv_index) !== null) lignes.push(`<span title="Indice UV : au-delà de 6, le gazon encaisse"><ha-icon icon="mdi:white-balance-sunny"></ha-icon>UV ${nombreFr(a.uv_index, 1)}</span>`);
    if (nombreOuNul(a.dew_point) !== null) lignes.push(`<span title="Point de rosée : proche de la température, la rosée arrive au petit matin"><ha-icon icon="mdi:water-outline"></ha-icon>Point de rosée ${nombreFr(a.dew_point, 0)} ${esc(unite)}</span>`);
    return `<div class="meteo">
      <div class="meteo-haut"><ha-icon icon="${icone}"></ha-icon><div>
        <div class="meteo-temp">${temp !== null ? `${nombreFr(temp, 1)} ${esc(unite)}` : "—"}</div>
        <div class="meteo-libelle">${esc(libelle)}</div>
      </div></div>
      ${lignes.length ? `<div class="meteo-ligne">${lignes.join("")}</div>` : ""}
      ${heure}
    </div>`;
  }

  // ── Aperçu ──

  // Le bulletin se lit en phrases (couloir large), les quatre chiffres tiennent en carré à côté,
  // et les boutons s'alignent sur toute la largeur.
  _ongletApercuHtml(c) {
    return this._mosaique([
      [this._bulletinHtml(c) + this._pastillesHtml(), "large", "large"],
      [this._instrumentsHtml(), "etroit", "etroit"],
      [this._echeancesHtml(c), "etroitG", "etroitG"],
      [this._actionsHtml(c), "largeD", "largeD"],
    ]);
  }

  // Les trois instruments : ce que le sol contient, ce que la semaine a reçu, ce que le gazon risque.
  _instrumentsHtml() {
    return `<div class="instruments">${this._tuileReserve()}${this._budgetHtml()}${this._tuileRisque()}</div>`;
  }

  // Ce qui vient : le prochain arrosage et la prochaine tonte, avec les mêmes mots que les tuiles.
  // Les prochaines échéances en liste : chacune avec son JOUR (numéro et nom) quand l'intégration publie une date,
  // une pastille neutre sinon. Les datées passent d'abord, par ordre de date ; la date n'est jamais devinée.
  _echeancesHtml(c) {
    const fuseau = this._fuseau();
    const arrosage = this._textesProchainArrosage(c);
    const tonte = this._textesProchaineTonte(c);
    const produit = this._textesProchainProduit();
    const lignes = [
      { titre: "Prochain arrosage", icone: "mdi:sprinkler-variant", valeur: arrosage.valeur, sous: arrosage.sous, jour: jourDe(arrosage.iso, fuseau) },
      { titre: "Prochaine tonte", icone: "mdi:robot-mower", valeur: tonte.valeur, sous: tonte.sous, jour: jourDe(tonte.iso, fuseau) },
      ...(produit ? [{ titre: "Prochain produit", icone: "mdi:flask-outline", valeur: produit.valeur, sous: produit.sous, jour: null }] : []),
    ].map((l, rang) => ({ ...l, rang, cle: l.jour ? Date.UTC(l.jour.annee, l.jour.mois - 1, l.jour.jour) : Infinity }))
      .sort((x, y) => (x.cle === y.cle ? x.rang - y.rang : x.cle < y.cle ? -1 : 1));
    const date = (l) => l.jour
      ? `<time class="ech-date" datetime="${esc(isoDuJour(l.jour))}"><b>${l.jour.jour}</b><span>${esc(jourPlus(l.jour, 0, { weekday: "long" }))}</span></time>`
      : `<span class="ech-date sans" aria-hidden="true"><ha-icon icon="${l.icone}"></ha-icon></span>`;
    return `<section class="section">
      <div class="section-tete"><h3>Prochaines échéances</h3></div>
      <ol class="echeances-liste">${lignes.map((l) => `<li>${date(l)}
        <div><b>${esc(l.titre)}</b><p>${l.valeur}${l.sous ? ` <small>${l.sous}</small>` : ""}</p></div></li>`).join("")}</ol>
    </section>`;
  }

  // Le prochain arrosage en détail : ce qui est prévu, l'objectif du jour, la fenêtre, la confiance du moteur.
  // Chaque ligne n'existe que si la valeur est publiée ; aucune carte pendant un arrosage (il a la sienne).
  _prochainArrosageCarteHtml(c) {
    const ea = this._etatArrosage(c);
    if (ea.genre === "session") return "";
    const { valeur, sous } = this._textesProchainArrosage(c);
    if (valeur === "—") return "";
    const lignes = [];
    const objectif = nombreOuNul(this._s("objectif"));
    let prevu = "";
    if (ea.genre === "prevu" && ea.mm) prevu = mmFr(ea.mm);
    else if (ea.genre === "graines" && ea.graines?.prevus !== null && ea.graines?.dose !== null && ea.graines.dose > 0) {
      prevu = `${nombreFr(ea.graines.prevus, 0)} cycle${ea.graines.prevus > 1 ? "s" : ""} de ${mmFr(ea.graines.dose)}`;
    }
    if (prevu) lignes.push(["Ce qui est prévu", prevu]);
    if (objectif !== null && objectif > 0) lignes.push(["Objectif du jour", mmFr(objectif)]);
    if (ea.fenetre) lignes.push(["Fenêtre", ea.fenetre]);
    const score = nombreOuNul(this._a("objectif", "confidence_score") ?? this._a("prochain_arrosage", "confidence_score") ?? this._a("assistant", "confidence_score"));
    if (score !== null && score >= 0 && score <= 100) lignes.push(["Confiance de la décision", `${nombreFr(score, 0)} %`]);
    const pluie = nombreOuNul(this._a("objectif", "pluie_demain"));
    const note = pluie !== null && pluie > 0 ? `${mmFr(pluie)} de pluie annoncés demain : la météo peut changer la dose.` : "";
    return `<section class="section carte-prochain">
      <div class="section-tete"><h3>Le prochain arrosage</h3></div>
      <div class="prochain-corps">
        <p class="prochain-valeur">${valeur}</p>${sous ? `<p class="prochain-sous">${sous}</p>` : ""}
        ${lignes.length ? `<dl class="prochain-lignes">${lignes.map(([nom, v]) => `<div><dt>${esc(nom)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : ""}
        ${note ? `<p class="prochain-note">${esc(note)}</p>` : ""}
      </div></section>`;
  }

  // Le bulletin : des PHRASES composées sur les valeurs réelles. Rien à dire = rien d'écrit.
  _bulletinHtml(c) {
    const fuseau = this._fuseau();
    const lignes = [];
    const dernier = nombreOuNul(this._s("dernier_arrosage"));
    const quand = String(this._a("dernier_arrosage", "last_watering_when") || "");
    const jQuand = jourDe(quand, fuseau);
    if (jQuand && dernier !== null && dernier > 0) {
      const heure = (quand.split(" à ")[1] || "").trim();
      const m = heure.match(/^(\d{1,2}):(\d{2})$/);
      const aHeure = m ? ` à ${heureFr(Number(m[1]) * 60 + Number(m[2]))}` : "";
      if (ecartJours(jQuand, c.maintenant) === 0) {
        const n = nombreOuNul(this._a("dernier_arrosage", "zone_count"));
        lignes.push(`<b>${esc(mmFr(dernier))}</b> ont été arrosés aujourd'hui${aHeure}${n ? `, sur ${n} zone${n > 1 ? "s" : ""}` : ""}.`);
      } else {
        lignes.push(`Dernier arrosage : <b>${esc(mmFr(dernier))}</b>, ${esc(dateHumaine(isoDuJour(jQuand), c.maintenant, fuseau))}${aHeure}.`);
      }
    }
    const reserve = nombreOuNul(this._s("reserve"));
    const utile = nombreOuNul(this._a("reserve", "reserve_utile_mm")) ?? 12;
    const seuil = nombreOuNul(this._a("objectif", "reserve_minimale_mm") ?? this._a("etat_hydrique", "reserve_minimale_mm") ?? this._a("reserve", "reserve_minimale_mm"));
    if (reserve !== null) {
      const etat = seuil !== null && reserve < seuil ? "le sol commence à manquer d'eau"
        : reserve >= utile * 0.85 ? "le sol est bien pourvu" : "le sol est confortable";
      lignes.push(`La réserve du sol est à <b>${esc(mmFr(reserve))}</b> sur ${nombreFr(utile, 0)} : ${etat}.`);
    }
    const ea = this._etatArrosage(c);
    if (ea.genre === "session") lignes.push("<b>Un arrosage est en cours.</b>");
    else if (ea.genre === "bloque") lignes.push(`Pas d'arrosage pour l'instant : <b>${esc(minuscule(premierePhrase(ea.titre)))}</b>.`);
    else if (ea.genre === "prevu") {
      const quandDepart = ea.depart ? `, ${ea.depart.jour ? `${esc(ea.depart.jour)} ` : ""}à ${esc(ea.depart.depart)}` : "";
      lignes.push(`Arrosage prévu : <b>${esc(mmFr(ea.mm))}</b>${quandDepart}.`);
    } else if (ea.genre === "retenu") lignes.push("Pas d'arrosage : <b>la semaine est couverte</b>. Ça reprend dès que le gazon a de nouveau soif.");
    else if (ea.genre === "estime") lignes.push(`Pas besoin d'arroser pour l'instant. Prochain arrosage estimé : <b>${esc(ea.jour)}</b>, à l'aube.`);
    else if (ea.genre === "graines") lignes.push(this._motsGraines(ea.graines).phrase);
    // La tonte : le gazon et la machine sont deux choses distinctes.
    const gazonOk = this._a("assistant", "gazon_permet_tonte");
    const machineOk = this._a("assistant", "machine_permet_tonte");
    const motifTonte = this._a("tonte_autorisee", "raison_blocage_tonte");
    if (gazonOk === false) {
      const court = motifTonte
        ? String(motifTonte).split(/\s*:\s*/)[0].split(/\.\s/)[0].replace(/\.$/, "")
        : "conditions non réunies";
      const prochaine = this._a("prochaine_tonte", "target_date");
      const quandTonte = prochaine ? ` Prochaine tonte possible : <b>${esc(dateHumaine(prochaine, c.maintenant, fuseau))}</b>.` : "";
      lignes.push(`La tonte attend : <b>${esc(minuscule(court))}</b>.${quandTonte}`);
    } else if (gazonOk === true && machineOk === false) {
      lignes.push("Le gazon est prêt à être tondu, mais <b>la tondeuse n'est pas disponible</b>.");
    } else if (gazonOk === true && machineOk === true) {
      const statut = String(this._a("tonte_autorisee", "tonte_statut") || "");
      if (statut === "autorisee_avec_precaution") {
        lignes.push("La tonte est <b>possible avec précaution</b>.");
      } else if (statut === "a_surveiller" || statut === "deconseillee" || statut === "interdite") {
        lignes.push(`La tonte est <b>${esc(minuscule(libelleDe(STATUTS_TONTE, statut)))}</b> pour l'instant.`);
      } else {
        lignes.push("La tonte est <b>possible dès maintenant</b>.");
      }
    }
    if (["recommande", "recommended"].includes(String(this._s("prochaine_intervention") || ""))) {
      lignes.push(`Un produit est conseillé : <b>${esc(this._a("prochaine_intervention", "product_name") || "voir l'onglet Produits")}</b>.`);
    }
    if (!lignes.length) return "";
    return `<section class="bulletin">
      <div class="bulletin-icone"><ha-icon icon="mdi:message-text-outline"></ha-icon></div>
      <div><h3>Ce qu'il faut savoir</h3>${lignes.map((l) => `<p>${l}</p>`).join("")}</div>
    </section>`;
  }

  _boutonAction(b) {
    const attr = b.commande ? `data-commande="${b.commande}"` : `data-dialogue="${b.dialogue}"`;
    const occupe = b.commande && this._commandesEnCours.has(b.commande);
    return `<button class="action ${b.genre || ""}" ${attr} ${occupe ? "disabled" : ""}>
      <span class="action-icone"><ha-icon icon="${b.icone}"></ha-icon></span>
      <b>${esc(occupe ? "Un instant…" : b.titre)}</b>
      ${b.aide ? `<small>${esc(b.aide)}</small>` : ""}
    </button>`;
  }

  _actionsHtml(c) {
    const enCours = this._arrosageEnCours();
    const objectif = nombreOuNul(this._s("objectif")) ?? 0;
    const liste = [];
    if (this._verrouSecuriteActif()) {
      liste.push({
        dialogue: "deverrouiller", icone: "mdi:shield-alert-outline",
        titre: "Lever le verrou de sécurité", genre: "danger",
        aide: "Seulement après avoir vérifié les vannes.",
      });
    }
    if (enCours) {
      liste.push({ commande: "arreter", icone: "mdi:stop", titre: "Arrêter l'arrosage", aide: "Fermeture immédiate des vannes.", genre: "danger" });
    } else {
      liste.push({
        dialogue: "arroser", icone: "mdi:sprinkler-variant", titre: "Arroser maintenant", genre: "eau",
        aide: objectif > 0 ? `Conseillé : ${mmFr(objectif)}` : "Quantité à définir.",
      });
      liste.push({ dialogue: "arrose_main", icone: "mdi:watering-can-outline", titre: "Déclarer un arrosage manuel", aide: "Pour que cette eau soit comptée." });
    }
    // Proposer « Déclarer une tonte » le jour d'une tonte déjà inscrite n'aurait pas de sens.
    if (!this._tonduAujourdhui(c)) {
      liste.push({ dialogue: "tondu", icone: "mdi:robot-mower-outline", titre: "Déclarer une tonte", aide: "Pour repartir de la bonne hauteur." });
    }
    liste.push({ dialogue: "produit", icone: "mdi:flask-outline", titre: "Déclarer un produit", aide: "Engrais, biostimulant, traitement…" });
    liste.push({ dialogue: "mode", icone: "mdi:swap-horizontal", titre: "Changer de mode", aide: `En ce moment : ${c.mode || "—"}` });
    liste.push({ dialogue: "reserve", icone: "mdi:cup-water", titre: "Recaler la réserve", aide: "Après une mesure dans le sol." });
    return `<section class="section">
      <div class="section-tete"><h3>Actions disponibles</h3><p>Chaque bouton ouvre une fenêtre qui décrit l'action avant validation.</p></div>
      <div class="actions-grille">${liste.map((b) => this._boutonAction(b)).join("")}</div>
    </section>`;
  }

  _tuile({ icone, titre, valeur, sous = "", ton = "", petite = false, jauge = null, couleur = "" }) {
    return `<div class="tuile ${ton}">
      <div class="tuile-titre"><ha-icon icon="${icone}"></ha-icon>${esc(titre)}</div>
      <div class="tuile-valeur ${petite ? "petite" : ""}">${valeur}</div>
      ${sous ? `<div class="tuile-sous">${sous}</div>` : ""}
      ${jauge !== null ? `<div class="jauge" style="--couleur:${couleur}"><i style="width:${Math.max(0, Math.min(100, jauge))}%"></i></div>` : ""}
    </div>`;
  }

  // Une éprouvette : le niveau d'eau du sol, et le trait rouge sous lequel l'arrosage se déclenche
  // (mêmes valeurs que « Le réservoir du sol » de l'onglet Gazon).
  _tuileReserve() {
    const ratio = nombreOuNul(this._a("etat_hydrique", "reserve_available_ratio") ?? this._a("reserve", "reserve_available_ratio"));
    const mm = nombreOuNul(this._a("etat_hydrique", "reserve_actuelle_mm") ?? this._s("reserve"));
    const utile = nombreOuNul(this._a("reserve", "reserve_utile_mm")) ?? 12;
    const seuil = nombreOuNul(this._a("etat_hydrique", "reserve_minimale_mm") ?? this._a("reserve", "reserve_minimale_mm"));
    const pct = ratio !== null ? Math.round(ratio * 100) : null;
    const ton = ratio === null ? "" : ratio < 0.25 ? "danger" : ratio < 0.5 ? "attention" : "ok";
    const couleur = ton === "danger" ? "var(--gz-rouge)" : ton === "attention" ? "var(--gz-ambre)" : "var(--gz-eau)";
    const niveau = pct !== null ? pct : mm !== null ? pourcent(mm, 0, utile) : null;
    if (niveau === null) {
      return this._tuile({ icone: "mdi:cup-water", titre: "Réserve du sol", ton, valeur: mm !== null ? esc(mmFr(mm)) : "—" });
    }
    const resume = `Réserve du sol : ${pct !== null ? `${pct} %` : ""}${mm !== null ? `${pct !== null ? ", " : ""}${mmFr(mm)} sur ${mmFr(utile)}` : ""}${seuil !== null ? `. Le trait rouge est à ${mmFr(seuil)}.` : ""}`;
    return `<div class="tuile reserve ${ton}">
      <div class="tuile-titre"><ha-icon icon="mdi:cup-water"></ha-icon>Réserve du sol</div>
      <div class="eprouvette-ligne">
        <div class="eprouvette" role="img" aria-label="${esc(resume)}">
          <div class="eprouvette-tube"><i style="height:${Math.max(0, Math.min(100, niveau))}%;--couleur:${couleur}"></i></div>
          ${seuil !== null ? `<span class="eprouvette-seuil" style="bottom:${pourcent(seuil, 0, utile)}%"><span>Arrosage sous ${esc(mmFr(seuil))}</span></span>` : ""}
        </div>
        <div>
          <div class="tuile-valeur">${pct !== null ? `${pct}<small> %</small>` : esc(mmFr(mm))}</div>
          ${mm !== null ? `<div class="tuile-sous">${esc(mmFr(mm))} sur ${esc(mmFr(utile))}</div>` : ""}
        </div>
      </div>
    </div>`;
  }

  _tuileRisque() {
    const risque = String(this._s("risque") || "");
    const ton = risque === "eleve" || risque === "critique" ? "danger" : risque === "modere" ? "attention" : "ok";
    const raisons = this._a("risque", "risque_gazon_raisons");
    const premiere = Array.isArray(raisons) && raisons.length ? majuscule(raisons[0]) : "";
    const crans = [["faible", "Faible"], ["modere", "Modéré"], ["eleve", "Élevé"], ["critique", "Critique"]];
    const rang = crans.findIndex(([cle]) => cle === risque);
    // Un niveau que la page ne connaît pas garde l'ancien affichage en texte : rien n'est inventé.
    if (rang === -1) {
      return this._tuile({ icone: "mdi:shield-half-full", titre: "Risque pour le gazon", ton, valeur: esc(libelleDe(RISQUES, risque)), sous: esc(premiere), petite: true });
    }
    return `<div class="tuile risque ${ton}">
      <div class="tuile-titre"><ha-icon icon="mdi:shield-half-full"></ha-icon>Risque pour le gazon</div>
      <ol class="echelle-risque" aria-label="Niveau de risque : ${esc(crans[rang][1].toLowerCase())}">
        ${crans.map(([, nom], i) => `<li${i === rang ? ` class="on${rang === 0 ? " bas" : rang >= 2 ? " haut" : ""}"` : ""}>${esc(nom)}</li>`).join("")}
      </ol>
      ${premiere ? `<div class="tuile-sous">${esc(premiere)}</div>` : ""}
    </div>`;
  }

  // Les mots du prochain arrosage (déjà échappés) et sa date quand l'intégration en publie une.
  _textesProchainArrosage(c) {
    const ea = this._etatArrosage(c);
    let valeur = "—";
    let sous = "";
    if (ea.genre === "session") {
      valeur = "En cours";
      const pct = nombreOuNul(this._a("arrosage_en_cours", "progress_percent"));
      sous = pct !== null && this._sessionActive() ? `${nombreFr(pct, 0)} % fait` : "une vanne est ouverte";
    } else if (ea.genre === "bloque") {
      valeur = esc(premierePhrase(ea.titre));
    } else if (ea.genre === "prevu") {
      valeur = ea.depart ? `${esc(ea.depart.depart)}${ea.depart.fin ? ` → ${esc(ea.depart.fin)}` : ""}` : esc(ea.fenetre || "—");
      sous = [mmFr(ea.mm), ea.depart?.jour].filter(Boolean).map(esc).join(" · ");
    } else if (ea.genre === "retenu") {
      valeur = "Semaine couverte";
      sous = "reprise dès que le gazon a soif";
    } else if (ea.genre === "estime") {
      valeur = esc(majuscule(ea.jour));
      sous = `estimé, à l'aube${ea.fenetre ? ` · ${esc(ea.fenetre)}` : ""}`;
    } else if (ea.genre === "graines") {
      const mots = this._motsGraines(ea.graines);
      valeur = esc(mots.valeur);
      sous = esc(mots.sous);
    } else {
      valeur = esc(ea.titre);
    }
    // La date : l'estimation de l'intégration, ou le jour du prochain départ prévu. Sinon, aucune.
    const iso = ea.genre === "estime" ? this._a("prochain_arrosage", "date_prochain_arrosage_estime")
      : ea.genre === "prevu" ? this._a("prochain_arrosage", "target_datetime") : null;
    return { valeur, sous, iso: iso || null, ton: ea.genre === "bloque" && ea.alerte ? "attention" : "", genre: ea.genre };
  }

  _tuileProchainArrosage(c) {
    const { valeur, sous, ton } = this._textesProchainArrosage(c);
    return this._tuile({ icone: "mdi:sprinkler-variant", titre: "Prochain arrosage", valeur, sous, petite: true, ton });
  }

  _textesProchaineTonte(c) {
    const date = this._a("prochaine_tonte", "target_date") || this._s("prochaine_tonte");
    const statut = String(this._a("tonte_autorisee", "tonte_statut") || this._a("prochaine_tonte", "tonte_statut") || "");
    return {
      valeur: date ? esc(majuscule(dateHumaine(date, c.maintenant, this._fuseau()))) : "—",
      sous: statut ? `Tonte : ${esc(minuscule(libelleDe(STATUTS_TONTE, statut)))}` : "",
      iso: date || null,
    };
  }

  // Le prochain produit : son nom, son état et sa pertinence, avec les mots de l'onglet Produits. L'intégration ne publie
  // PAS de date pour lui : l'échéance n'en a donc jamais. `null` quand il n'y a rien à conseiller ou pas de nom.
  _textesProchainProduit() {
    const i = (cle) => this._a("prochaine_intervention", cle);
    const etat = String(this._s("prochaine_intervention") || "");
    const nom = String(i("product_name") || i("produit_nom") || "").trim();
    if (ETATS_INTERVENTION_INACTIFS.includes(etat) || !nom) return null;
    const score = nombreOuNul(i("score"));
    const etatTexte = `${libelleDe(ETATS_INTERVENTION, etat)}${score !== null && score > 0 ? ` · pertinence ${nombreFr(score, 0)} %` : ""}`;
    const aide = String(i("hint") || "").trim();
    return { valeur: esc(nom), sous: esc([etatTexte, aide].filter(Boolean).join(". ")), iso: null };
  }

  _tuileProchaineTonte(c) {
    const { valeur, sous } = this._textesProchaineTonte(c);
    return this._tuile({ icone: "mdi:robot-mower", titre: "Prochaine tonte", petite: true, valeur, sous });
  }

  _tuilesHtml(c, { carre = false } = {}) {
    return `<div class="tuiles ${carre ? "carre" : ""}">${this._tuileReserve()}${this._tuileRisque()}${this._tuileProchainArrosage(c)}${this._tuileProchaineTonte(c)}</div>`;
  }

  _pastillesHtml() {
    const puces = [];
    const phase = this._s("phase");
    if (phase) puces.push(`<span class="puce"><ha-icon icon="mdi:leaf"></ha-icon>Phase ${esc(phase)}</span>`);
    const et0 = nombreOuNul(this._a("objectif", "et0_mm") ?? this._a("reserve", "et0_mm"));
    if (et0 !== null) puces.push(`<span class="puce" title="Évapotranspiration de référence (ET₀) du jour"><ha-icon icon="mdi:weather-sunny"></ha-icon>Le soleil et le vent boivent ${esc(mmFr(et0))} aujourd'hui</span>`);
    // La qualité de l'ET₀ ne se montre que si un repli est actif : en marche normale, rien.
    const sante = this._a("reserve", "sensor_health") || this._a("risque", "sensor_health") || {};
    if (sante.eto_hourly_available === false) {
      puces.push(`<span class="puce alerte"><ha-icon icon="mdi:alert-outline"></ha-icon>Évaporation estimée, pas mesurée</span>`);
    } else if (sante.eto_radiation_measured === false || sante.eto_pressure_measured === false) {
      const manquants = [sante.eto_radiation_measured === false ? "rayonnement" : "", sante.eto_pressure_measured === false ? "pression" : ""].filter(Boolean).join(" et ");
      puces.push(`<span class="puce alerte" title="Calculée sans ${esc(manquants)} mesuré"><ha-icon icon="mdi:alert-outline"></ha-icon>Évaporation approchée</span>`);
    }
    const pluie = nombreOuNul(this._a("objectif", "pluie_demain"));
    if (pluie !== null && pluie > 0) puces.push(`<span class="puce"><ha-icon icon="mdi:weather-rainy"></ha-icon>${esc(mmFr(pluie))} de pluie attendus demain</span>`);
    return puces.length ? `<div class="puces">${puces.join("")}</div>` : "";
  }

  // ── Arrosage ──

  // Grande page : ce qui se commande (l'état, les vannes) à gauche, ce qui se regarde (la frise, la
  // jauge) au milieu, le journal dans le couloir étroit. Page moyenne : deux couloirs.
  _ongletArrosageHtml(c) {
    return this._mosaique([
      [this._etatArrosageHtml(c), "large", "large"],
      [this._budgetHtml(), "etroit", "etroit"],
      [this._friseArrosageHtml(), "large", "large"],
      [this._zonesHtml(), "etroit", "etroit"],
      [this._prochainArrosageCarteHtml(c), "etroit", "etroit"],
      [this._journalHtml(c), "tout", "tout"],
    ]);
  }

  _etatArrosageHtml(c) {
    const ea = this._etatArrosage(c);
    let icone = "mdi:water-check-outline";
    let ton = "";
    let titre = "";
    let texte = "";
    let extra = "";
    if (ea.genre === "session") {
      icone = "mdi:sprinkler-variant";
      ton = "eau";
      titre = "Arrosage en cours";
      texte = this._texteSession();
      const a = (k) => this._a("arrosage_en_cours", k);
      const pct = Math.max(0, Math.min(100, nombreOuNul(a("progress_percent")) ?? 0));
      // La lame d'eau sur la PELOUSE (moyenne des zones) : `total_mm_applied` additionne les zones.
      const verse = nombreOuNul(a("surface_mm_applied") ?? a("total_mm_applied"));
      extra = `${this._sessionActive() ? `<div class="travail"><div class="travail-tete"><span>Avancement</span><b>${nombreFr(pct, 0)} %${verse !== null && verse > 0 ? ` · ${esc(mmFr(verse))} versés` : ""}</b></div>
        <div class="progression eau"><i style="width:${pct}%"></i></div></div>${this._avancementZonesHtml()}` : ""}
        <div class="rangee-boutons"><button class="bouton-plein danger" data-commande="arreter" ${this._commandesEnCours.has("arreter") ? "disabled" : ""}>Arrêter l'arrosage</button></div>`;
    } else if (ea.genre === "bloque") {
      icone = ea.pluie ? "mdi:weather-rainy" : "mdi:timer-sand";
      ton = ea.pluie ? "eau" : ea.alerte ? "alerte" : "";
      titre = premierePhrase(ea.titre);
      texte = ea.fenetre ? `Fenêtre du matin : ${ea.fenetre}.` : "";
    } else if (ea.genre === "prevu") {
      icone = "mdi:water";
      ton = "eau";
      titre = `${mmFr(ea.mm)} prévus`;
      texte = ea.depart
        ? [ea.depart.jour ? majuscule(ea.depart.jour) : "", `départ ${ea.depart.depart}`, ea.depart.fin ? `fin vers ${ea.depart.fin}` : ""].filter(Boolean).join(" · ")
        : ea.fenetre ? `Dans la fenêtre ${ea.fenetre}.` : "";
      extra = this._derouleHtml(this._planPrevu(), {
        depart: ea.depart ? `départ ${ea.depart.depart}` : "",
        fin: ea.depart?.fin ? `fin ${ea.depart.fin}` : "",
      });
    } else if (ea.genre === "retenu") {
      icone = "mdi:pause-circle-outline";
      ton = ea.alerte ? "alerte" : "";
      titre = premierePhrase(ea.titre);
      // BESOIN ≠ DOSE : l'objectif vaut 0 pendant la retenue, le sol, lui, peut réclamer.
      texte = `La semaine est couverte : ça reprend dès que le gazon a de nouveau soif.${ea.besoin !== null && ea.besoin > 0 ? ` Le sol réclame encore ${mmFr(ea.besoin)}.` : ""}`;
    } else if (ea.genre === "estime") {
      icone = "mdi:calendar-clock";
      titre = `Prochain arrosage : ${ea.jour}`;
      texte = `C'est une estimation, à l'aube${ea.fenetre ? ` (fenêtre ${ea.fenetre})` : ""}. Elle suit la soif du sol.`;
    } else if (ea.genre === "graines") {
      const mots = this._motsGraines(ea.graines);
      icone = ea.graines.fini ? "mdi:check-circle-outline" : "mdi:sprout-outline";
      titre = mots.titre;
      texte = mots.texte;
    } else {
      titre = ea.titre;
      texte = ea.fenetre ? `Fenêtre du matin : ${ea.fenetre}.` : "";
    }
    const objectif = nombreOuNul(this._s("objectif")) ?? 0;
    const boutons = ea.genre === "session" ? "" : `<div class="rangee-boutons">
      <button class="bouton-plein eau" data-dialogue="arroser"><ha-icon icon="mdi:sprinkler-variant"></ha-icon> Arroser maintenant${objectif > 0 ? ` (${esc(mmFr(objectif))} conseillés)` : ""}</button>
      <button class="bouton-contour" data-dialogue="arrose_main">Déclarer un arrosage manuel</button>
    </div>`;
    return `<section class="section tete-onglet">
      <div class="etat-bandeau ${ton}">
        <div class="etat-icone"><ha-icon icon="${icone}"></ha-icon></div>
        <div><small>L'arrosage</small><b>${esc(majuscule(titre))}</b>${texte ? `<p>${esc(texte)}</p>` : ""}</div>
      </div>
      ${extra}${boutons}
    </section>`;
  }

  // ── Le plan d'arrosage ──

  // Les zones que le moteur arrose : un débit réglé, dans l'ordre des zones.
  _zonesAvecDebit() {
    return this._zones()
      .map((z) => ({ ...z, debit: nombreOuNul(this._s(`debit_zone_${z.numero}`)) }))
      .filter((z) => z.debit !== null && z.debit > 0);
  }

  // Le découpage du jour (capteur « Cycle calculé »). ⚠️ Le moteur l'applique aussi à un arrosage
  // lancé à la main, QUELLE QUE SOIT la dose choisie (coordinator._get_canonical_watering_plan).
  _decoupageDuJour() {
    const a = (k) => nombreOuNul(this._a("plan_arrosage", k));
    return {
      passages: a("passages") ?? 1,
      pauseS: a("pause_between_passages_s") ?? (a("pause_between_passages_minutes") ?? 0) * 60,
    };
  }

  // Le plan du prochain arrosage, tel que le moteur l'exécutera : il relit ce capteur au départ.
  _planPrevu() {
    const brutes = this._a("plan_arrosage", "zones");
    if (!Array.isArray(brutes) || !brutes.length) return null;
    const parSwitch = new Map(this._zones().map((z) => [z.switch, z]));
    const zones = brutes.map((b, i) => {
      const id = String(b.entity_id || b.zone || "");
      const z = parSwitch.get(id);
      return {
        switch: id,
        numero: z?.numero ?? i + 1,
        nom: z?.nom || id,
        couleur: z?.couleur || COULEURS_ZONES[i % COULEURS_ZONES.length],
        debit: nombreOuNul(b.rate_mm_h),
        secondes: nombreOuNul(b.duration_seconds ?? b.duration_s) ?? 0,
      };
    }).filter((z) => z.secondes > 0);
    if (!zones.length) return null;
    const { passages, pauseS } = this._decoupageDuJour();
    return planDepuisZones(zones, passages, pauseS);
  }

  // Le ruban d'un arrosage : chaque morceau dure son vrai temps, la pause est rayée.
  _derouleHtml(plan, { depart = "", fin = "", compact = false } = {}) {
    if (!plan) return "";
    const total = plan.totalS || 1;
    const morceaux = plan.etapes.map((e) => {
      const part = (e.secondes / total) * 100;
      if (e.genre === "pause") {
        return `<i class="deroule-pause" style="flex-grow:${e.secondes}" title="Pause : ${esc(dureeSecondesFr(e.secondes))}">${part >= 10 ? "pause" : ""}</i>`;
      }
      return `<i style="flex-grow:${e.secondes};background:${e.zone.couleur}" title="${esc(e.zone.nom)}${plan.passages > 1 ? ` (${ordinalM(e.passage)} passage)` : ""} : ${esc(dureeSecondesFr(e.secondes))}">${part >= 5 ? `Z${esc(e.zone.numero)}` : ""}</i>`;
    }).join("");
    const legende = plan.zones.map((z) => {
      const parPassage = plan.passages > 1 ? `${plan.passages} × ${dureeSecondesFr(z.secondes / plan.passages)}` : dureeSecondesFr(z.secondes);
      return `<li><i style="background:${z.couleur}"></i><span>${esc(z.nom)}</span><b>${esc(parPassage)}</b></li>`;
    });
    if (plan.pauseS > 0) {
      legende.push(`<li><i class="deroule-pause"></i><span>Pause</span><b>${esc(dureeSecondesFr(plan.pauseS))}</b></li>`);
    }
    const eau = dureeSecondesFr(plan.eauS);
    const resume = plan.passages > 1
      ? `${plan.passages} passages · ${eau} d'eau${plan.pauseS > 0 ? ` · ${dureeSecondesFr(plan.totalS)} en tout` : ""}`
      : `${plan.zones.length > 1 ? "Les zones l'une après l'autre" : "Une zone"} · ${eau}`;
    return `<div class="deroule ${compact ? "compact" : ""}">
      <div class="deroule-tete"><b>${compact ? "Comment ça va se passer" : "Le déroulé"}</b><span>${esc(resume)}</span></div>
      <div class="deroule-ruban" role="img" aria-label="${esc(resume)}">${morceaux}</div>
      ${depart || fin ? `<div class="deroule-heures"><span>${esc(depart)}</span><span>${esc(fin)}</span></div>` : ""}
      <ul class="deroule-legende">${legende.join("")}</ul>
      ${plan.pauseS > 0 ? `<p class="deroule-note">La pause laisse l'eau du premier passage s'enfoncer dans la terre avant le second.</p>` : ""}
    </div>`;
  }

  // Pendant un arrosage : combien chaque zone a déjà reçu, sur SA PROPRE dose planifiée. ⚠️
  // Trouvé en revue (24/09/2026) : `target_mm` de la session est `plan.planned_surface_mm`, une
  // MOYENNE entre zones (tirée vers le bas par toute zone en réduction d'ombre, ex. zone 3) —
  // jamais la cible d'une zone précise. Comparer chaque zone à cette moyenne faisait paraître une
  // zone sans réduction en dépassement (ex. 1,3 / 1,1 mm) alors qu'elle atteignait tout juste SA
  // propre cible (`ZonePlan.mm`, publiée par zone via `zone_target_mm`, avant moyennage). Que des
  // valeurs publiées par l'intégration, aucune reconstruction ; repli sur la moyenne de session
  // si une zone n'a pas de cible propre publiée (anciennes sessions, ou zone hors plan courant).
  _avancementZonesHtml() {
    const a = (k) => this._a("arrosage_en_cours", k);
    const cibleMoyenne = nombreOuNul(a("target_mm"));
    const ciblesParZone = a("zone_target_mm") && typeof a("zone_target_mm") === "object" ? a("zone_target_mm") : {};
    const verses = a("zone_mm_applied") && typeof a("zone_mm_applied") === "object" ? a("zone_mm_applied") : {};
    const arrosees = new Set(this._zonesAvecDebit().map((z) => z.switch));
    const zones = this._zones().filter((z) => arrosees.has(z.switch) || this._zoneActive(z) || nombreOuNul(verses[z.switch]) !== null);
    if (cibleMoyenne === null || cibleMoyenne <= 0 || !zones.length) return "";
    const passages = nombreOuNul(a("passage_count")) ?? 1;
    const passage = nombreOuNul(a("current_passage"));
    const actives = zones.filter((z) => this._zoneActive(z));
    // Pendant la pause, le moteur annonce déjà le passage suivant et ne garde aucune vanne ouverte.
    const enPause = this._sessionActive() && passages > 1 && (passage ?? 1) > 1 && !actives.length;
    const lignes = zones.map((z) => {
      const cible = nombreOuNul(ciblesParZone[z.switch]) ?? cibleMoyenne;
      const mm = nombreOuNul(verses[z.switch]) ?? 0;
      const fait = mm >= cible - 0.05;
      const active = this._zoneActive(z);
      // Une zone reçoit la même part à chaque passage : ce qui manque dit combien de tours restent.
      const tours = Math.max(1, Math.round(((cible - mm) / cible) * passages));
      const etat = active ? "en cours" : fait ? "fini" : mm <= 0 ? "à venir"
        : passages > 1 ? `encore ${tours} passage${tours > 1 ? "s" : ""}` : "pas fini";
      return `<li class="${active ? "active" : fait ? "faite" : ""}">
        <i style="background:${z.couleur}"></i><span>${esc(z.nom)}</span>
        <div class="avance-rail"><div style="width:${pourcent(mm, 0, cible)}%;background:${z.couleur}"></div></div>
        <b>${esc(nombreFr(mm, 1))}&nbsp;/&nbsp;${esc(mmFr(cible))}</b><small>${etat}</small>
      </li>`;
    }).join("");
    const tete = [
      passages > 1 && passage !== null ? `${ordinalM(Math.min(passage, passages))} passage sur ${passages}` : "",
      enPause ? "pause : l'eau s'enfonce avant la suite" : actives.length ? `en ce moment : ${actives.map((z) => z.nom).join(", ")}` : "",
    ].filter(Boolean).join(" · ");
    return `<div class="deroule">
      <div class="deroule-tete"><b>Chaque zone</b><span>${esc(majuscule(tete))}</span></div>
      <ul class="avance">${lignes}</ul>
    </div>`;
  }

  // Le débit d'une zone, affiché dans la liste et modifiable d'un clic (administrateur) : même valeur
  // que Réglages → Installation → Arroseurs, une seule entité derrière.
  _debitLienHtml(z, debit) {
    const texte = debit !== null && debit > 0 ? `${nombreFr(debit, 1)} mm/h` : "Débit à régler";
    if (!this._estAdmin() || !this._donnees?.entites?.[`debit_zone_${z.numero}`]) {
      return debit !== null && debit > 0 ? `${texte} · ` : "";
    }
    return `<button type="button" class="lien-debit" data-dialogue="debit" data-zone="${esc(z.numero)}" aria-label="Modifier le débit de la zone ${esc(z.numero)}"><span>${texte}</span><ha-icon icon="mdi:pencil-outline"></ha-icon></button> · `;
  }

  _zonesHtml() {
    const zones = this._zones();
    const tete = `<div class="section-tete"><h3>Les zones</h3><p>Une vanne peut être ouverte manuellement. Pour comptabiliser l'eau dans la réserve, utiliser de préférence « Arroser maintenant ».</p></div>`;
    if (!zones.length) return `<section class="section">${tete}<p class="vide">Aucune zone configurée.</p></section>`;
    const lignes = zones.map((z) => {
      const active = this._zoneActive(z);
      const debit = nombreOuNul(this._s(`debit_zone_${z.numero}`));
      const depuis = active ? this._hass.states[z.switch]?.last_changed : null;
      const occupe = this._commandesEnCours.has(`zone-${z.switch}`);
      const detail = active
        ? `Arrose depuis <span class="chrono" data-chrono="${esc(depuis || "")}">${depuis ? chronoFr(Date.now() - Date.parse(depuis)) : "…"}</span>`
        : `${this._debitLienHtml(z, debit)}à l'arrêt`;
      const boutons = active
        ? `<button class="petit-bouton arret" data-commande="zone-arret" data-switch="${esc(z.switch)}" ${occupe ? "disabled" : ""}><ha-icon icon="mdi:stop"></ha-icon>Arrêter</button>`
        : `<button class="petit-bouton" data-commande="zone-marche" data-switch="${esc(z.switch)}" ${occupe ? "disabled" : ""}><ha-icon icon="mdi:play"></ha-icon>Ouvrir</button>
           <button class="petit-bouton" data-commande="zone-5min" data-switch="${esc(z.switch)}" ${occupe ? "disabled" : ""} title="Home Assistant referme automatiquement la vanne après 5 minutes, même si cette page est fermée">5 min</button>`;
      return `<div class="zone ${active ? "active" : ""}">
        <span class="zone-pastille" style="background:${z.couleur}">Z${z.numero}</span>
        <div class="zone-texte"><b>${esc(z.nom)}</b><small>${detail}</small></div>
        <div class="zone-boutons">${boutons}</div>
      </div>`;
    });
    const pompe = this._donnees?.pompe;
    if (pompe && this._hass.states[pompe]) {
      const marche = this._allume(pompe);
      lignes.push(`<div class="zone ${marche ? "active" : ""}">
        <span class="zone-pastille" style="background:var(--gz-nuit)"><ha-icon icon="mdi:pump"></ha-icon></span>
        <div class="zone-texte"><b>Pompe</b><small>${marche ? "En marche" : "À l'arrêt"}</small></div>
        <div class="zone-boutons">${marche
          ? `<button class="petit-bouton arret" data-commande="pompe-arret">Arrêter</button>`
          : `<button class="petit-bouton" data-commande="pompe-marche">Mettre en marche</button>`}</div>
      </div>`);
    }
    return `<section class="section">${tete}<div>${lignes.join("")}</div></section>`;
  }

  // Sessions d'une vanne dans la fenêtre. L'historique des vannes est la VÉRITÉ TERRAIN ; la
  // reconstruction depuis le journal n'est qu'un REPLI (elle ignore la pause entre passages).
  _sessionsFenetre(zones, debut, fin) {
    const reconstruites = {};
    for (const session of this._a("dernier_arrosage", "derniers_arrosages") || []) {
      const finSession = Date.parse(session.recorded_at);
      if (!Number.isFinite(finSession) || finSession < debut) continue;
      let curseur = finSession;
      for (const z of [...(session.zones || [])].reverse()) {
        const duree = (Number(z.duration_min) || 0) * 60000;
        (reconstruites[z.entity_id] ||= []).push({ debut: curseur - duree, fin: curseur });
        curseur -= duree;
      }
    }
    const dansFenetre = (s) => s.fin >= debut && s.debut <= fin;
    const resultat = {};
    const actif = this._sessionActive();
    const debutActif = Date.parse(this._a("arrosage_en_cours", "started_at_utc") || "");
    for (const z of zones) {
      const brutes = (this._historique?.[z.switch] || []).filter(dansFenetre);
      const sessions = [...(brutes.length ? brutes : (reconstruites[z.switch] || []).filter(dansFenetre))];
      if (this._zoneActive(z)) {
        const depuis = Date.parse(this._hass.states[z.switch]?.last_changed || "") || (actif && Number.isFinite(debutActif) ? debutActif : fin - 60000);
        const derniere = sessions[sessions.length - 1];
        if (derniere && derniere.fin >= depuis) derniere.fin = fin;
        else sessions.push({ debut: depuis, fin });
      }
      resultat[z.switch] = sessions;
    }
    return resultat;
  }

  _friseArrosageHtml() {
    const zones = this._zones();
    if (!zones.length) return "";
    this._chargerHistorique();
    // Ancrée à la minute : la frise ne change pas toutes les secondes sous le doigt.
    const fin = Math.floor(Date.now() / 60000) * 60000;
    const debut = fin - 24 * 3600 * 1000;
    const sessions = this._sessionsFenetre(zones, debut, fin);
    const pct = (t) => pourcent(t, debut, fin);
    const lignes = zones.map((z) => {
      const barres = sessions[z.switch].map((s) => {
        const gauche = pct(s.debut);
        const largeur = Math.max(0.5, pct(s.fin) - gauche);
        return `<i style="left:${gauche.toFixed(2)}%;width:${largeur.toFixed(2)}%;background:${z.couleur}" title="${esc(z.nom)} : ${heureFr(partiesLocales(new Date(s.debut), this._fuseau()).minute)} → ${heureFr(partiesLocales(new Date(s.fin), this._fuseau()).minute)}"></i>`;
      }).join("");
      // Le nom complet de l'entité (ex. « Zone 1 Arrosage ») ne tient pas dans la colonne
      // étroite d'un téléphone : on y affiche « Zone 1 », le nom complet reste au survol.
      return `<div class="frise-ligne"><span title="${esc(z.nom)}">Zone ${esc(z.numero)}</span><div class="frise-rail">${barres}</div></div>`;
    }).join("");
    const graduations = [0, 6, 12, 18, 24].map((h) => {
      const t = debut + h * 3600 * 1000;
      return `<span style="left:${(h / 24) * 100}%">${heureFr(partiesLocales(new Date(t), this._fuseau()).minute)}</span>`;
    }).join("");
    const totaux = zones.map((z) => {
      const liste = sessions[z.switch];
      if (!liste.length) return "";
      const minutes = liste.reduce((s, x) => s + (Math.min(x.fin, fin) - Math.max(x.debut, debut)), 0) / 60000;
      return `<span><i style="background:${z.couleur}"></i>${esc(z.nom)} : <b>${esc(dureeFr(Math.max(1, Math.round(minutes))))}</b> · ${liste.length} fois</span>`;
    }).join("");
    const vide = !zones.some((z) => sessions[z.switch].length);
    return `<section class="section frise-gazon">
      <div class="section-tete"><h3>Les 24 dernières heures</h3><p>Chaque barre est une vanne ouverte.</p></div>
      <div class="frise-zones">${lignes}</div>
      <div class="frise-heures"><span></span><div class="graduations">${graduations}</div></div>
      ${vide ? `<p class="frise-vide">${this._historique === null ? "Lecture de l'historique des vannes…" : "Aucun arrosage ces dernières 24 heures."}</p>` : ""}
      ${totaux ? `<div class="totaux">${totaux}</div>` : `<div style="height:14px"></div>`}
    </section>`;
  }

  // Les deux chiffres viennent de l'intégration, qui seule connaît la vraie fenêtre de 7 jours.
  _budgetHtml() {
    const utilise = nombreOuNul(this._a("reserve", "arrosage_recent_7j"));
    const recu = nombreOuNul(this._a("reserve", "arrosage_applique_7j"));
    const plafond = nombreOuNul(this._a("fenetre_optimale", "weekly_guardrail_mm_max"));
    const plancher = nombreOuNul(this._a("fenetre_optimale", "weekly_guardrail_mm_min"));
    if (utilise === null || plafond === null || plafond <= 0) return "";
    const retenu = this._retenuParLeBudget();
    // Un motif de blocage qui cite EXPLICITEMENT le garde-fou hebdomadaire (`retenu` via ce motif
    // nommé, pas via la simple présomption de phase) prime sur la présentation informative : le
    // moteur affirme alors une vraie retenue, la carte ne doit pas dire le contraire au même endroit.
    const informatifSeul = this._budgetEstInformatifSeul() && !retenu;
    const pct = Math.round((utilise / plafond) * 100);
    const depasse = !informatifSeul && utilise >= plafond;
    // « Semaine couverte » n'est PAS une alerte : l'orange est réservé à l'approche du plafond dur.
    const couleur = informatifSeul ? "var(--gz-accent)" : depasse ? "var(--gz-rouge)" : pct >= 80 ? "var(--gz-ambre)" : "var(--gz-accent)";
    const horsBudget = recu !== null ? Math.max(0, recu - utilise) : 0;
    const plancherPct = !informatifSeul && plancher !== null && plancher > 0 ? Math.min(100, (plancher / plafond) * 100) : null;
    const motLimite = informatifSeul ? "ce repère" : "cette limite";
    const notes = [];
    if (informatifSeul) {
      // Texte volontairement neutre vis-à-vis de la phase (revue du 23/09/2026, PR #63) : le
      // mécanisme réel diffère selon la phase (fenêtre/pluie/saturation pour Semis/Sursemis,
      // fiche produit pour Traitement/Fertilisation/Biostimulant/Agent Mouillant/Scarification,
      // arrosage bloqué pour Hivernage) — nommer « Semis/Sursemis » ou « les graines » ici serait
      // faux pour les autres phases de la liste blanche `_PHASES_SANS_PLAFOND_HEBDO`.
      notes.push("Hors de la phase Normal, l'arrosage suit d'autres règles que ce plafond hebdomadaire : ce cumul est informatif, pas une limite qui le retiendrait.");
    } else if (plancherPct !== null) {
      notes.push(`Le trait marque <b>${esc(mmFr(plancher))}</b> : au-delà, l'arrosage peut se retenir si le gazon a peu soif.`);
    }
    if (retenu && !depasse) notes.push("<b>Semaine couverte</b> : ça reprend dès que le gazon a de nouveau soif.");
    if (horsBudget >= 0.1) notes.push(`En plus : <b>${esc(mmFr(horsBudget))}</b> qui ne comptent pas dans ${motLimite}. Total reçu : <b>${esc(mmFr(recu))}</b>.`);
    return `<section class="section">
      <div class="section-tete"><h3>L'eau de la semaine</h3><p>${informatifSeul ? "Cumul informatif des 7 derniers jours, sans limiter l'arrosage prévu pendant cette phase." : "Pour ne pas trop arroser, l'intégration surveille ce qui a été versé sur 7 jours."}</p></div>
      <div class="budget">
        <div class="budget-chiffres"><span><b>${esc(mmFr(utilise))}</b> sur 7 jours</span><span>${informatifSeul ? "repère" : "limite"} ${esc(mmFr(plafond))} · ${pct} %</span></div>
        <div class="budget-rail" role="img" aria-label="${pct} % ${informatifSeul ? "du repère" : "de la limite"}">
          <i style="width:${Math.min(100, pct)}%;background:${couleur}"></i>
          ${plancherPct !== null ? `<span class="budget-plancher" style="left:${plancherPct}%"></span>` : ""}
        </div>
      </div>
      ${notes.length ? `<ul class="liste-simple">${notes.map((n) => `<li><ha-icon icon="mdi:information-outline"></ha-icon><span>${n}</span></li>`).join("")}</ul>` : ""}
    </section>`;
  }

  _journalHtml(c) {
    const fuseau = this._fuseau();
    const zonesParSwitch = new Map(this._zones().map((z) => [z.switch, z]));
    // Même fenêtre que le budget : 7 jours calendaires.
    const sessions = (this._a("dernier_arrosage", "derniers_arrosages") || []).filter((e) => {
      const j = jourDe(e.date || e.recorded_at, fuseau);
      return !j || ecartJours(j, c.maintenant) <= 6;
    });
    const tete = `<div class="section-tete"><h3>Les derniers arrosages</h3><p>Les 7 derniers jours, du plus récent au plus ancien.</p></div>`;
    if (!sessions.length) return `<section class="section">${tete}<p class="vide">Aucun arrosage ces 7 derniers jours.</p></section>`;
    const minutesTotales = sessions.reduce((s, e) => s + (e.zones || []).reduce((t, z) => t + (Number(z.duration_min) || 0), 0), 0);
    const lignes = sessions.map((e) => this._sessionJournalHtml(e, c, zonesParSwitch)).join("");
    return `<section class="section">${tete}
      <div class="entete-journal"><span><b>${esc(dureeFr(Math.round(minutesTotales)))}</b> d'arrosage</span><span>${sessions.length} arrosage${sessions.length > 1 ? "s" : ""}</span></div>
      <div>${lignes}</div>
    </section>`;
  }

  // Une ligne du journal, comme la maquette : à gauche le jour et l'heure, au milieu la catégorie (pastille), ce qui
  // s'est passé et les zones en phrase, à droite la quantité en grand. Tout vient de l'entrée publiée par
  // l'intégration ; rien n'est deviné (pas de « graines » ni de « matin » qui ne soient dans les données).
  _sessionJournalHtml(e, c, zonesParSwitch) {
    const fuseau = this._fuseau();
    const instant = new Date(e.started_at || e.recorded_at);
    const p = partiesLocales(instant, fuseau);
    // Le DÉBUT du cycle (`started_at`) ; `recorded_at` n'est que l'instant d'écriture.
    const jour = { annee: p.annee, mois: p.mois, jour: p.jour };
    const ecart = ecartJours(jour, c.maintenant);
    const nomJour = ecart === 0 ? "Aujourd'hui" : ecart === 1 ? "Hier" : majuscule(jourPlus(jour, 0, { weekday: "long", day: "numeric" }));
    // La FIN réelle (`ended_at`, la dernière vanne fermée), jamais `recorded_at` : celui-ci est l'instant d'écriture
    // dans l'historique, plus tardif (délai de grâce d'une vanne ouverte à la main, minuit parfois dépassé).
    // Sans `ended_at` publié, on n'affiche que le début : pas de plage devinée.
    const fin = e.started_at && e.ended_at ? new Date(e.ended_at) : null;
    const finLocale = fin && !Number.isNaN(fin.getTime()) ? partiesLocales(fin, fuseau) : null;
    const memeJour = finLocale && finLocale.annee === p.annee && finLocale.mois === p.mois && finLocale.jour === p.jour;
    const heures = memeJour && finLocale.minute - p.minute >= 2 ? `de ${heureFr(p.minute)} à ${heureFr(finLocale.minute)}` : heureFr(p.minute);
    const cause = String(e.watering_cause || "").toLowerCase();
    const technique = CAUSES_TECHNIQUES.includes(cause);
    const source = libelleDe(SOURCES_ARROSAGE, e.source);
    const [pastille, teinte] = PASTILLES_SOURCE[e.source] || [source, ""];
    const titre = TITRES_SOURCE[e.source] || source;
    const pourquoi = cause && cause !== e.source ? CAUSES_ARROSAGE[cause] || cause.replace(/_/g, " ") : "";
    // Un cycle fractionné répète les zones : on cumule par zone et on compte les passages.
    const parZone = new Map();
    for (const z of e.zones || []) {
      const cur = parZone.get(z.entity_id) || { minutes: 0, passages: 0 };
      cur.minutes += Number(z.duration_min) || 0;
      cur.passages += 1;
      parZone.set(z.entity_id, cur);
    }
    const passages = parZone.size ? Math.max(...[...parZone.values()].map((v) => v.passages)) : 0;
    const zones = [...parZone.entries()].map(([id, v]) => {
      const z = zonesParSwitch.get(id);
      const duree = v.minutes >= 1 ? dureeFr(Math.round(v.minutes)) : `${Math.round(v.minutes * 60)}\u00a0s`;
      return `${z ? z.nom : id} ${duree}`;
    });
    const phrase = [pourquoi ? majuscule(pourquoi) : "", zones.length ? `${zones.join(", ")}${passages > 1 ? ` (${passages}\u00a0passages)` : ""}` : ""].filter(Boolean).join(". ");
    const mm = nombreOuNul(e.total_mm);
    const quantite = mm !== null && mm >= 0.1 ? `${nombreFr(mm, 1)}<small>mm</small>` : `&lt;\u00a00,1<small>mm</small>`;
    return `<div class="session ${technique ? "technique" : ""}">
      <div class="session-jour"><b>${esc(nomJour)}</b><small>${esc(heures)}</small></div>
      <div class="session-corps">
        <h4><span class="pastille-source ${teinte}">${esc(pastille)}</span>${esc(titre)}${technique ? ` <span class="etiquette">hors budget</span>` : ""}</h4>
        ${phrase ? `<p>${esc(phrase)}</p>` : ""}
      </div>
      <div class="session-mm">${quantite}</div>
    </div>`;
  }

  async _chargerHistorique() {
    if (this._historiqueEnCours || Date.now() - this._historiqueDate < 5 * 60000) return;
    const ids = this._zones().map((z) => z.switch).filter(Boolean);
    if (!ids.length || typeof this._hass?.callApi !== "function") return;
    this._historiqueEnCours = true;
    this._historiqueDate = Date.now();
    try {
      const debut = new Date(Date.now() - 7 * 86400000).toISOString();
      const listes = await this._hass.callApi("GET",
        `history/period/${debut}?filter_entity_id=${ids.join(",")}&minimal_response=true&no_attributes=true`);
      const resultat = {};
      (listes || []).forEach((liste, rang) => {
        if (!Array.isArray(liste) || !liste.length) return;
        // Par POSITION d'abord : les entrées compactées n'ont pas toujours d'`entity_id`.
        const id = typeof liste[0].entity_id === "string" && liste[0].entity_id ? liste[0].entity_id : ids[rang];
        const sessions = [];
        let ouverte = null;
        for (const s of liste) {
          const t = Date.parse(s.last_changed);
          if (s.state === "on" && ouverte === null) ouverte = t;
          else if (s.state !== "on" && ouverte !== null) {
            sessions.push({ debut: ouverte, fin: t });
            ouverte = null;
          }
        }
        // Une session encore ouverte n'est réelle que si la vanne l'est ENCORE (barre de 144 h).
        if (ouverte !== null && this._allume(id)) sessions.push({ debut: ouverte, fin: Date.now() });
        resultat[id] = sessions.filter((s) => Number.isFinite(s.debut) && Number.isFinite(s.fin)
          && s.fin > s.debut && s.fin - s.debut <= SESSION_PLAUSIBLE_MAX_MS);
      });
      this._historique = resultat;
    } catch (e) {
      console.warn("Gazon Intelligent : historique des vannes illisible", e);
      this._historique = this._historique || {};
    } finally {
      this._historiqueEnCours = false;
    }
    if (this._vue === "accueil" && this._ongletAccueil === "arrosage") {
      this._rendreQuandLibre();
    }
  }

  async _chargerPrevision() {
    const id = this._donnees?.meteo;
    const connexion = this._hass?.connection;
    if (!id || !connexion?.sendMessagePromise || this._previsionEnCours || Date.now() - this._previsionDate < 30 * 60000) return;
    this._previsionEnCours = true;
    this._previsionDate = Date.now();
    // Par jour ET par heure (onglet Météo). Une entité peut ne pas savoir l'un des deux : chacun
    // est demandé à part, un refus n'emporte pas l'autre.
    const demander = async (type) => {
      try {
        const reponse = await connexion.sendMessagePromise({
          type: "call_service", domain: "weather", service: "get_forecasts",
          service_data: { entity_id: id, type }, return_response: true,
        });
        return reponse?.response?.[id]?.forecast || [];
      } catch (e) {
        console.warn(`Gazon Intelligent : prévision météo « ${type} » illisible`, e);
        return null;
      }
    };
    try {
      const [jours, heures] = await Promise.all([demander("daily"), demander("hourly")]);
      this._previsions = { jours: jours || [], heures: heures || [], jourRefuse: jours === null, heureRefusee: heures === null };
      this._prevision = (jours || [])[0] || null;
    } finally {
      this._previsionEnCours = false;
    }
    if (this._vue === "accueil" && (this._prevision || this._ongletAccueil === "meteo")) {
      this._rendreQuandLibre();
    }
  }

  // ── Météo ──

  _sourceMeteo(cle) {
    return [...(this._donnees?.sources || []), ...(this._donnees?.liaisons_materiel || [])]
      .find((s) => s.cle === cle) || null;
  }

  // L'état d'une entrée : branchée ou non, et si sa valeur est utilisable.
  _lectureSource(ligne) {
    if (!ligne?.entity_id) return { statut: "absente", etat: null };
    const etat = this._hass.states[ligne.entity_id];
    if (!etat) return { statut: "introuvable", etat: null };
    const brut = String(etat.state ?? "").toLowerCase();
    if (ETATS_SANS_VALEUR.has(brut)) return { statut: "indisponible", etat };
    if (ligne.numerique && nombreOuNul(etat.state) === null) return { statut: "illisible", etat };
    return { statut: "ok", etat, nombre: nombreOuNul(etat.state) };
  }

  // Une mesure du jardin si elle est lisible, sinon celle de l'entité météo : `{valeur, jardin}`.
  _mesureMeteo(cle, attribut) {
    const lecture = this._lectureSource(this._sourceMeteo(cle));
    if (lecture.statut === "ok" && lecture.nombre !== null) {
      return { valeur: lecture.nombre, unite: lecture.etat.attributes?.unit_of_measurement || "", jardin: true, etat: lecture.etat };
    }
    const meteo = this._donnees?.meteo ? this._hass.states[this._donnees.meteo] : null;
    const v = nombreOuNul(meteo?.attributes?.[attribut]);
    if (v === null) return null;
    const unites = { temperature: "temperature_unit", dew_point: "temperature_unit", apparent_temperature: "temperature_unit", wind_speed: "wind_speed_unit", wind_gust_speed: "wind_speed_unit", pressure: "pressure_unit", visibility: "visibility_unit" };
    const unite = unites[attribut] ? meteo.attributes[unites[attribut]] || "" : attribut === "humidity" || attribut === "cloud_coverage" ? "%" : "";
    return { valeur: v, unite, jardin: false };
  }

  _sante() {
    const s = this._a("risque", "sensor_health") ?? this._a("reserve", "sensor_health");
    return s && typeof s === "object" ? s : {};
  }

  // L'herbe mouillée, jugée comme le moteur (0.94.1) : le capteur « Rosée sur l'herbe » s'il
  // répond (au-dessus de 0 : mouillée), sinon `estimate_rosee` — l'air à 2 °C ou moins du point
  // de rosée de l'entité météo, une humidité d'au moins 88 %, du brouillard ou de la pluie.
  // ⚠️ Une fois présente, le moteur MAINTIENT la rosée estimée (hystérésis : jusqu'à 2,5 °C d'écart
  // et 86 % d'humidité) et le publie dans `sensor_health.rosee_maintenue`. La page lit ce verdict au
  // lieu de refaire le calcul de l'instant : sans cela elle affichait « Herbe sèche » pendant que la
  // tonte attendait encore (écart de 2,2 °C, humidité de 87 %).
  _herbeMouillee() {
    const ligne = this._sourceMeteo("capteur_rosee");
    const lecture = this._lectureSource(ligne);
    // Un point de rosée branché là est ignoré par le moteur (0.96.0) : la page l'ignore aussi.
    if (lecture.statut === "ok" && lecture.nombre !== null && !lectureInterdite(ligne, lecture.etat.attributes || {})) {
      return { mouillee: lecture.nombre > 0, raison: `${ligne.nom || ligne.entity_id} : ${valeurEtat(lecture.etat)}` };
    }
    const meteo = this._donnees?.meteo ? this._hass.states[this._donnees.meteo] : null;
    const temp = this._mesureMeteo("capteur_temperature", "temperature");
    const pointDeRosee = nombreOuNul(meteo?.attributes?.dew_point ?? meteo?.attributes?.native_dew_point);
    const ecart = temp && pointDeRosee !== null ? temp.valeur - pointDeRosee : null;
    const air = ecart !== null ? `air à ${nombreFr(ecart, 1)} °C de son point de rosée` : "";
    if (this._sante().rosee_maintenue === true) {
      return { mouillee: true, raison: `rosée maintenue jusqu'à 2,5 °C d'écart et 86 % d'humidité${air ? ` — ${air}` : ""}` };
    }
    if (ecart !== null && ecart <= 2) return { mouillee: true, raison: air };
    const humidite = this._mesureMeteo("capteur_humidite", "humidity");
    if (humidite && humidite.valeur >= 88) return { mouillee: true, raison: `humidité de l'air ${nombreFr(humidite.valeur, 0)} %` };
    if (["fog", "rainy", "pouring"].includes(meteo?.state)) return { mouillee: true, raison: minuscule(METEOS[meteo.state][1]) };
    if (!temp && !humidite) return null;
    return { mouillee: false, raison: air || "ni air saturé, ni brouillard, ni pluie" };
  }

  _ongletMeteoHtml(c) {
    if (!this._previsions && !this._previsionEnCours) this._chargerPrevision();
    return this._mosaique([
      [this._meteoMaintenantHtml(c), "large", "large"],
      [this._meteoJoursHtml(c), "etroit", "etroit"],
      [this._meteoHeuresHtml(), "tout", "tout"],
      [this._meteoPluieHtml(c), "gauche", "etroitG"],
      [this._meteoEvaporationHtml(), "milieu", "largeD"],
      [this._meteoVentHtml(), "droite", "etroitG"],
      [this._meteoSanteHtml(), "droite", "largeD"],
      [this._meteoAppareilsHtml(), "tout", "tout"],
    ]);
  }

  _meteoMaintenantHtml() {
    const id = this._donnees?.meteo;
    const meteo = id ? this._hass.states[id] : null;
    const [icone, libelle] = meteo ? conditionActuelle(meteo.state) : ["mdi:weather-cloudy-alert", "Entité météo introuvable"];
    const temp = this._mesureMeteo("capteur_temperature", "temperature");
    const origine = (m) => (m ? `<small class="origine ${m.jardin ? "jardin" : ""}">${m.jardin ? "jardin" : "prévision"}</small>` : "");
    const mesure = (icone_, titre, m, formatage) => (m ? `<div class="mesure-meteo"><ha-icon icon="${icone_}"></ha-icon><span>${esc(titre)}</span><b>${formatage(m)}</b>${origine(m)}</div>` : "");
    const avecUnite = (decimales) => (m) => `${esc(nombreFr(m.valeur, decimales))}${m.unite ? `\u00a0${esc(m.unite)}` : ""}`;
    const a = meteo?.attributes || {};
    const vent = this._mesureMeteo("capteur_vent", "wind_speed");
    const rafales = nombreOuNul(a.wind_gust_speed);
    // La direction vient de l'entité météo : l'afficher à côté d'un vent MESURÉ mélangerait deux sources.
    const direction = vent && !vent.jardin ? directionFr(a.wind_bearing) : null;
    const lignes = [
      mesure("mdi:water-percent", "Humidité", this._mesureMeteo("capteur_humidite", "humidity"), avecUnite(0)),
      vent ? `<div class="mesure-meteo"><ha-icon icon="mdi:weather-windy"></ha-icon><span>Vent</span><b>${avecUnite(1)(vent)}${direction ? ` · ${esc(direction)}` : ""}</b>${origine(vent)}${rafales !== null ? `<small>rafales prévues ${esc(nombreFr(rafales, 0))}\u00a0${esc(a.wind_speed_unit || "km/h")}</small>` : ""}</div>` : "",
      mesure("mdi:gauge", "Pression", this._mesureMeteo("capteur_pression", "pressure"), avecUnite(1)),
      mesure("mdi:white-balance-sunny", "Rayonnement", this._mesureMeteo("capteur_rayonnement", "__aucun__"), avecUnite(0)),
      // Celui de l'entité météo : « Rosée sur l'herbe » n'est pas un point de rosée (0.94.1).
      mesure("mdi:water-outline", "Point de rosée", this._mesureMeteo(null, "dew_point"), avecUnite(1)),
      nombreOuNul(a.apparent_temperature) !== null ? mesure("mdi:thermometer-lines", "Ressenti", { valeur: nombreOuNul(a.apparent_temperature), unite: a.temperature_unit || "°C", jardin: false }, avecUnite(0)) : "",
      nombreOuNul(a.uv_index) !== null ? mesure("mdi:sun-wireless-outline", "Indice UV", { valeur: nombreOuNul(a.uv_index), unite: "", jardin: false }, avecUnite(1)) : "",
      nombreOuNul(a.cloud_coverage) !== null ? mesure("mdi:cloud-outline", "Nuages", { valeur: nombreOuNul(a.cloud_coverage), unite: "%", jardin: false }, avecUnite(0)) : "",
    ].filter(Boolean);
    const releve = temp?.jardin && temp.etat ? `Relevé au jardin ${esc(ilYA(temp.etat.last_updated))}.` : meteo ? `Prévision mise à jour ${esc(ilYA(meteo.last_updated))}.` : "";
    return `<section class="section tete-onglet meteo-maintenant">
      <div class="meteo-principal">
        <ha-icon icon="${icone}"></ha-icon>
        <div>
          <small>Au jardin, en ce moment</small>
          <div class="meteo-grande">${temp ? `${esc(nombreFr(temp.valeur, 1))}\u00a0${esc(temp.unite || "°C")}` : "—"}</div>
          <div class="meteo-etat">${esc(libelle)}${temp && !temp.jardin ? " · température prévue" : ""}</div>
          ${releve ? `<p class="note">${releve}</p>` : ""}
        </div>
      </div>
      ${lignes.length ? `<div class="mesures-meteo">${lignes.join("")}</div>` : ""}
    </section>`;
  }

  _meteoJoursHtml(c) {
    const p = this._previsions;
    const jours = (p?.jours || []).slice(0, 7);
    const fuseau = this._fuseau();
    let corps;
    if (!p) corps = `<p class="vide">Prévisions en cours de lecture…</p>`;
    else if (!jours.length) corps = `<p class="vide">${p.jourRefuse ? "L'entité météo ne donne pas de prévision par jour." : "Aucune prévision pour les prochains jours."}</p>`;
    else {
      const bas0 = jours.map((j) => nombreOuNul(j.templow)).filter((x) => x !== null);
      const haut0 = jours.map((j) => nombreOuNul(j.temperature)).filter((x) => x !== null);
      const tMin = bas0.length ? Math.min(...bas0) : null;
      const tMax = haut0.length ? Math.max(...haut0) : null;
      const etendue = tMin !== null && tMax !== null && tMax > tMin ? tMax - tMin : null;
      // Une barre de pluie pleine = le plus gros jour de la semaine, mais au moins 5 mm : un jour à
      // 0,4 mm ne doit pas ressembler à une averse.
      const pluieMax = Math.max(5, ...jours.map((j) => nombreOuNul(j.precipitation) || 0));
      corps = `<ol class="jours-meteo">${jours.map((j) => {
        const [icone, libelle] = METEOS[j.condition] || ["mdi:weather-cloudy", majuscule(String(j.condition || "").replace(/[-_]/g, " "))];
        const pluie = nombreOuNul(j.precipitation);
        const proba = nombreOuNul(j.precipitation_probability);
        const bas = nombreOuNul(j.templow);
        const haut = nombreOuNul(j.temperature);
        const plage = etendue !== null && bas !== null && haut !== null
          ? `<span class="plage-t" role="img" aria-label="de ${esc(nombreFr(bas, 0))} à ${esc(nombreFr(haut, 0))} degrés"><i style="left:${(((bas - tMin) / etendue) * 100).toFixed(1)}%;width:${Math.max(4, ((haut - bas) / etendue) * 100).toFixed(1)}%"></i></span>`
          : `<span class="plage-t vide-plage"></span>`;
        const barre = pluie !== null && pluie > 0
          ? `<span class="barre-pluie" aria-hidden="true"><i style="width:${Math.min(100, (pluie / pluieMax) * 100).toFixed(1)}%"></i></span>` : "";
        return `<li>
          <span class="jour-nom">${esc(jourCourt(j.datetime, c.maintenant, fuseau))}</span>
          <ha-icon icon="${icone}" title="${esc(libelle)}"></ha-icon>
          ${plage}
          <span class="jour-temp">${bas !== null ? `${esc(nombreFr(bas, 0))}°` : ""}${bas !== null && haut !== null ? " → " : ""}${haut !== null ? `<b>${esc(nombreFr(haut, 0))}°</b>` : ""}</span>
          <span class="jour-pluie ${pluie ? "mouille" : ""}">${barre}<span>${pluie !== null ? esc(mmFr(pluie)) : ""}${proba !== null ? ` <small>${esc(nombreFr(proba, 0))}\u00a0%</small>` : ""}</span></span>
        </li>`;
      }).join("")}</ol>`;
    }
    return `<section class="section">
      <div class="section-tete"><h3>Les prochains jours</h3><p>La prévision de l'entité météo : c'est elle qui annonce la pluie à l'intégration.</p></div>
      ${corps}
    </section>`;
  }

  _meteoHeuresHtml() {
    const p = this._previsions;
    const heures = (p?.heures || []).filter((h) => Date.parse(h.datetime) >= Date.now() - 3600000).slice(0, 24);
    if (!p || (!heures.length && !p.heureRefusee)) return "";
    const fuseau = this._fuseau();
    const corps = heures.length
      ? `<div class="heures-meteo" data-garde-defilement="heures">${heures.map((h) => {
        const [icone, libelle] = METEOS[h.condition] || ["mdi:weather-cloudy", majuscule(String(h.condition || "").replace(/[-_]/g, " "))];
        const temp = nombreOuNul(h.temperature);
        const pluie = nombreOuNul(h.precipitation);
        const proba = nombreOuNul(h.precipitation_probability);
        const vent = nombreOuNul(h.wind_speed);
        return `<div class="heure-meteo">
          <small>${esc(heureFr(partiesLocales(new Date(h.datetime), fuseau).minute))}</small>
          <ha-icon icon="${icone}" title="${esc(libelle)}"></ha-icon>
          <b>${temp !== null ? `${esc(nombreFr(temp, 0))}°` : "—"}</b>
          <span class="${pluie ? "mouille" : ""}">${pluie !== null ? esc(mmFr(pluie)) : ""}${proba !== null && proba > 0 ? ` · ${esc(nombreFr(proba, 0))}\u00a0%` : ""}</span>
          ${vent !== null ? `<span><ha-icon icon="mdi:weather-windy"></ha-icon>${esc(nombreFr(vent, 0))}</span>` : ""}
        </div>`;
      }).join("")}</div>`
      : `<p class="vide">L'entité météo ne donne pas de prévision heure par heure.</p>`;
    return `<section class="section">
      <div class="section-tete"><h3>Les prochaines heures</h3><p>Température, pluie et vent annoncés, heure par heure.</p></div>
      ${this._courbeHeuresHtml(heures)}
      ${corps}
    </section>`;
  }

  // La température en ligne, la pluie en barres, sur les mêmes heures que les vignettes dessous.
  // Moins de trois points de température : pas de courbe (une ligne de deux points ne dit rien).
  _courbeHeuresHtml(heures) {
    const temps = heures.map((h) => nombreOuNul(h.temperature));
    if (temps.filter((x) => x !== null).length < 3) return "";
    const L = 240; const H = 100;
    const vus = temps.filter((x) => x !== null);
    const bas = Math.floor(Math.min(...vus)) - 1;
    const haut = Math.max(Math.ceil(Math.max(...vus)) + 1, bas + 4);
    const n = heures.length;
    const x = (i) => (n > 1 ? (i * L) / (n - 1) : L / 2);
    const y = (v) => H - ((v - bas) / (haut - bas)) * H;
    const points = temps.map((v, i) => (v === null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean);
    const pluies = heures.map((h) => nombreOuNul(h.precipitation) || 0);
    const pluieMax = Math.max(1, ...pluies);
    const largeur = Math.max(2, Math.min(9, (L / Math.max(n, 1)) * 0.7));
    const barres = pluies.map((p, i) => (p > 0
      ? `<rect class="pluie-b" x="${(x(i) - largeur / 2).toFixed(1)}" y="${(H - (p / pluieMax) * 40).toFixed(1)}" width="${largeur.toFixed(1)}" height="${((p / pluieMax) * 40).toFixed(1)}" rx="1.5"/>` : "")).join("");
    const grille = [0, 1, 2, 3].map((k) => `<line class="grille" x1="0" x2="${L}" y1="${(k * H) / 3}" y2="${(k * H) / 3}"/>`).join("");
    const premier = temps.find((v) => v !== null);
    const dernier = [...temps].reverse().find((v) => v !== null);
    return `<div class="courbe-heures">
      <svg viewBox="0 0 ${L} ${H}" preserveAspectRatio="none" role="img" aria-label="Température de ${esc(nombreFr(premier, 0))} à ${esc(nombreFr(dernier, 0))} degrés, de ${esc(nombreFr(Math.min(...vus), 0))} à ${esc(nombreFr(Math.max(...vus), 0))} degrés au plus, et pluie, sur les ${n} prochaines heures">
        ${grille}${barres}<polyline class="t-ligne" points="${points.join(" ")}"/>
      </svg>
      <div class="courbe-bornes"><span>${esc(nombreFr(Math.min(...vus), 0))}°</span><span>${esc(nombreFr(Math.max(...vus), 0))}°</span></div>
    </div>`;
  }

  _meteoPluieHtml(c) {
    const s = this._sante();
    const ligne = (icone, titre, valeur, detail = "") => `<li><ha-icon icon="${icone}"></ha-icon><span>${esc(titre)}${detail ? `<small>${detail}</small>` : ""}</span><b>${valeur}</b></li>`;
    const lignes = [];
    const pleut = s.pluie_actuelle_active === true || s.pluie_mesuree_active === true;
    const actuelle = this._lectureSource(this._sourceMeteo("capteur_pluie_actuelle"));
    lignes.push(ligne(pleut ? "mdi:weather-pouring" : "mdi:weather-cloudy", "En ce moment", pleut ? "il pleut" : "pas de pluie",
      actuelle.statut === "ok" ? esc(`${this._sourceMeteo("capteur_pluie_actuelle").nom} : ${valeurEtat(actuelle.etat)}`) : ""));
    const cumul = nombreOuNul(s.pluie_cumul_jour_mm);
    if (cumul !== null) lignes.push(ligne("mdi:cup-water", "Aujourd'hui au jardin", esc(mmFr(cumul)), "compteur de la station, remis à zéro à minuit"));
    const jour = this._lectureSource(this._sourceMeteo("capteur_pluie_24h"));
    if (jour.statut === "ok") lignes.push(ligne("mdi:weather-rainy", cumul !== null ? "Aujourd'hui, second capteur" : "Aujourd'hui", esc(valeurEtat(jour.etat)), esc(this._sourceMeteo("capteur_pluie_24h").nom || "")));
    const depuis = nombreOuNul(s.pluie_mesuree_minutes_depuis_hausse);
    if (depuis !== null) lignes.push(ligne("mdi:history", "Dernière pluie mesurée", esc(depuis < 1 ? "à l'instant" : `il y a ${ageFr(depuis)}`)));
    const efficace = nombreOuNul(this._a("reserve", "pluie_efficace"));
    if (efficace !== null) lignes.push(ligne("mdi:sprout-outline", "Comptée pour le sol", esc(mmFr(efficace)), "la part de la pluie récente créditée à la réserve"));
    const demain = nombreOuNul(this._a("objectif", "pluie_demain"));
    const origineDemain = String(this._a("phase", "pluie_demain_source") || "");
    if (demain !== null) lignes.push(ligne("mdi:calendar-arrow-right", "Demain", esc(mmFr(demain)), esc(origineDemain.startsWith("capteur") ? "capteur de pluie de demain" : "prévision de l'entité météo")));
    const jours = (this._previsions?.jours || []).slice(1, 4);
    const trois = jours.reduce((total, j) => total + (nombreOuNul(j.precipitation) || 0), 0);
    if (jours.length) lignes.push(ligne("mdi:calendar-range", `Les ${jours.length} prochains jours`, esc(mmFr(trois)), "somme des prévisions par jour"));
    return `<section class="section">
      <div class="section-tete"><h3>La pluie</h3><p>Mesurée au jardin pour ce qui est tombé, prévue pour ce qui vient.</p></div>
      <ul class="lignes-meteo">${lignes.join("")}</ul>
    </section>`;
  }

  _meteoEvaporationHtml() {
    const s = this._sante();
    const et0 = nombreOuNul(this._s("et0"));
    const source = String(this._a("et0", "et0_source") || "");
    const horaire = nombreOuNul(this._s("eto_horaire"));
    const etc = nombreOuNul(this._s("etc"));
    const kc = nombreOuNul(this._a("etc", "kc_gazon"));
    const ecoulee = nombreOuNul(s.etp_ecoulee_mm);
    const estimee = nombreOuNul(s.etp_jour_estime_mm);
    const rayonnement = nombreOuNul(this._a("eto_horaire", "radiation_wm2"));
    const mesuree = (v) => (v === "capteur" ? "mesuré" : v ? "estimé" : "");
    const ligne = (icone, titre, valeur, detail = "") => `<li><ha-icon icon="${icone}"></ha-icon><span>${esc(titre)}${detail ? `<small>${detail}</small>` : ""}</span><b>${valeur}</b></li>`;
    const lignes = [];
    if (et0 !== null) lignes.push(ligne("mdi:weather-sunny", "Évaporation du jour (ET0)", esc(mmFr(et0)), esc(SOURCES_ET0[source] || source.replace(/_/g, " "))));
    if (ecoulee !== null) {
      const pct = estimee ? Math.min(100, (ecoulee / estimee) * 100) : null;
      lignes.push(`<li class="avec-jauge"><ha-icon icon="mdi:timer-sand"></ha-icon><span>Déjà partie aujourd'hui<small>ce que le sol a vraiment perdu depuis minuit${estimee !== null ? `, sur ${esc(mmFr(estimee))} estimés pour la journée` : ""}</small></span><b>${esc(mmFr(ecoulee))}</b>${pct !== null ? `<div class="jauge" style="--couleur:var(--gz-ambre)"><i style="width:${pct}%"></i></div>` : ""}</li>`);
    }
    if (horaire !== null) {
      const details = [
        rayonnement !== null ? `soleil ${nombreFr(rayonnement, 0)} W/m² (${mesuree(this._a("eto_horaire", "radiation_source"))})` : "",
        this._a("eto_horaire", "pressure_source") ? `pression ${mesuree(this._a("eto_horaire", "pressure_source"))}e` : "",
      ].filter(Boolean).join(", ");
      lignes.push(ligne("mdi:water-thermometer-outline", "En ce moment", `${esc(nombreFr(horaire, 2))}\u00a0mm/h`, esc(details)));
    }
    if (etc !== null) lignes.push(ligne("mdi:grass", "Pour le gazon (ETc)", esc(mmFr(etc)), kc !== null ? esc(`coefficient du gazon ${nombreFr(kc, 2)}`) : ""));
    const reference = nombreOuNul(this._a("et0", "temperature_reference_hydrique"));
    const prevue = nombreOuNul(this._a("et0", "forecast_temperature_today"));
    if (reference !== null) lignes.push(ligne("mdi:thermometer", "Température de référence", `${esc(nombreFr(reference, 1))}\u00a0°C`, prevue !== null ? esc(`plus haut prévu pour le reste du jour : ${nombreFr(prevue, 1)} °C`) : ""));
    if (!lignes.length) return "";
    return `<section class="section">
      <div class="section-tete"><h3>L'évaporation</h3><p>L'eau que le soleil, l'air et le vent prennent au sol : c'est elle qui vide la réserve.</p></div>
      <ul class="lignes-meteo">${lignes.join("")}</ul>
    </section>`;
  }

  _meteoVentHtml() {
    const s = this._sante();
    const v = this._donnees?.valeurs || {};
    const vent = nombreOuNul(s.vent_utilise_kmh);
    const feux = [];
    if (vent !== null) {
      const graines = nombreOuNul(v.graines_vent_max);
      const eviter = nombreOuNul(v.tonte_vent_a_eviter);
      const bloque = nombreOuNul(v.tonte_vent_bloque);
      if (graines !== null) feux.push([vent < graines ? "ok" : "retient", `Arroser les graines : ${vent < graines ? "oui" : "non"}`, `limite ${nombreFr(graines, 0)} km/h`]);
      if (eviter !== null && bloque !== null) {
        const etat = vent >= bloque ? ["retient", "Tondre : non", `bloqué dès ${nombreFr(bloque, 0)} km/h`] : vent >= eviter ? ["attention", "Tondre : à éviter", `déconseillé dès ${nombreFr(eviter, 0)} km/h`] : ["ok", "Tondre : oui", `déconseillé dès ${nombreFr(eviter, 0)} km/h`];
        feux.push(etat);
      }
    }
    const herbe = this._herbeMouillee();
    const niveau = String(this._a("risque", "fungal_risk_level") || "");
    const raisons = this._a("risque", "fungal_risk_reasons");
    const chaleur = String(this._a("fenetre_optimale", "heat_stress_level") || "");
    return `<section class="section">
      <div class="section-tete"><h3>Vent, rosée et maladies</h3><p>Ce que la météo autorise en ce moment.</p></div>
      <ul class="liste-simple">
        ${vent !== null ? `<li><ha-icon icon="mdi:weather-windy"></ha-icon><span>Vent pris en compte : <b>${esc(nombreFr(vent, 1))}\u00a0km/h</b></span></li>` : ""}
        ${feux.map(([ton, texte, detail]) => `<li class="${ton === "ok" ? "ok" : "retient"}"><ha-icon icon="${ton === "ok" ? "mdi:check-circle-outline" : ton === "attention" ? "mdi:alert-outline" : "mdi:close-circle-outline"}"></ha-icon><span>${esc(texte)} <small class="discret">(${esc(detail)})</small></span></li>`).join("")}
        ${herbe ? `<li class="${herbe.mouillee ? "retient" : "ok"}"><ha-icon icon="mdi:water-outline"></ha-icon><span>${herbe.mouillee ? "Herbe mouillée : la tonte attend" : "Herbe sèche"} <small class="discret">(${esc(herbe.raison)})</small></span></li>` : ""}
        ${niveau ? `<li class="${["low", "faible"].includes(niveau) ? "ok" : "retient"}"><ha-icon icon="mdi:mushroom-outline"></ha-icon><span>Risque de maladies : <b>${esc(NIVEAUX_RISQUE[niveau] || niveau)}</b>${Array.isArray(raisons) && raisons.length ? ` <small class="discret">(${esc(raisons.join(", "))})</small>` : ""}</span></li>` : ""}
        ${chaleur ? `<li><ha-icon icon="mdi:thermometer-high"></ha-icon><span>Stress du gazon : <b>${esc(libelleDe(NIVEAUX_RISQUE, chaleur))}</b></span></li>` : ""}
      </ul>
    </section>`;
  }

  _meteoSanteHtml() {
    const s = this._sante();
    if (!Object.keys(s).length) return "";
    const voyants = [
      ["temperature_valid", "Température", "la température vient du capteur"],
      ["humidity_valid", "Humidité", "l'humidité vient du capteur"],
      ["wind_valid", "Vent", "le vent vient du capteur"],
      ["pluie_valid", "Pluie du jour", "la pluie du jour vient du capteur"],
      ["etp_valid", "Évaporation lue", "l'évaporation du jour est lisible"],
      ["eto_radiation_measured", "Soleil mesuré", "le soleil est mesuré, pas déduit des nuages"],
      ["eto_pressure_measured", "Pression mesurée", "la pression est mesurée"],
      ["weather_profile_available", "Prévisions", "l'entité météo répond"],
      ["eto_hourly_available", "Évaporation horaire", "l'évaporation heure par heure est calculée"],
    ].filter(([cle]) => typeof s[cle] === "boolean");
    const repli = voyants.filter(([cle]) => !s[cle]).length;
    return `<section class="section">
      <div class="section-tete"><h3>Ce que l'intégration utilise vraiment</h3><p>${repli
        ? `${repli} voyant${repli > 1 ? "s" : ""} en orange : une valeur prévue remplace la mesure.`
        : "Tout est au vert : les calculs utilisent les mesures configurées."}</p></div>
      <div class="voyants-meteo">${voyants.map(([cle, court, long]) => `<span class="voyant ${s[cle] ? "ok" : "retient"}" title="${esc(majuscule(long))}${s[cle] ? "" : " : non"}"><ha-icon icon="${s[cle] ? "mdi:check-circle-outline" : "mdi:alert-outline"}"></ha-icon>${esc(court)}</span>`).join("")}</div>
    </section>`;
  }

  _meteoEntreesHtml(repliable = false) {
    const lignes = this._donnees?.sources || [];
    if (!lignes.length) return "";
    const pourrait = new Map();
    for (const appareil of this._donnees?.appareils || []) {
      for (const e of appareil.entites || []) for (const cle of e.pourrait || []) {
        if (!pourrait.has(cle)) pourrait.set(cle, []);
        pourrait.get(cle).push(`« ${nomCourt(e.nom, appareil.nom)} »${appareil.nom ? ` (${appareil.nom})` : ""}`);
      }
    }
    const statuts = {
      ok: ["ok", "mdi:check-circle-outline", "mesure lue"],
      absente: ["", "mdi:minus-circle-outline", "non branchée"],
      introuvable: ["retient", "mdi:help-circle-outline", "entité introuvable"],
      indisponible: ["retient", "mdi:alert-outline", "indisponible"],
      illisible: ["retient", "mdi:alert-outline", "valeur illisible"],
    };
    const admin = this._estAdmin();
    const tableau = (cles) => cles.map((cle) => [cle, GROUPES_METEO[cle]]).map(([cle, titre]) => {
      const rangees = lignes.filter((l) => l.groupe === cle).map((l) => {
        const lecture = this._lectureSource(l);
        // Une entité branchée que le moteur lirait de travers (branchée avant la 0.95.0).
        const deTravers = lecture.etat && l.domaine && !entreeAcceptee(l, l.entity_id, lecture.etat.attributes || {}, lecture.etat.state);
        const [ton, icone, libelleBrut] = deTravers ? ["retient", "mdi:alert-outline", "unité inattendue"] : statuts[lecture.statut];
        const libelle = lecture.statut === "ok" && !l.numerique && !deTravers ? "répond" : libelleBrut;
        const idees = pourrait.get(l.cle) || [];
        const bouton = admin
          ? `<button class="petit-bouton bouton-entree" data-dialogue="entree" data-entree="${esc(l.cle)}"><ha-icon icon="${l.entity_id ? "mdi:swap-horizontal" : "mdi:power-plug-outline"}"></ha-icon>${l.entity_id ? "Changer" : "Brancher"}</button>`
          : "";
        const entite = l.entity_id
          ? `<b>${esc(l.nom || l.entity_id)}</b><code>${esc(l.entity_id)}</code>${l.partagee ? `<small class="puce-mini">partagée entre pelouses</small>` : ""}`
          : `<span class="discret">Sans elle : ${esc(minuscule(l.sans_elle))}</span>${idees.length ? `<small class="idee">Entités disponibles : ${esc(idees.join(", "))}.</small>` : ""}`;
        return `<tr class="${ton}" data-source-meteo="${esc(l.cle)}">
          <td><b>${esc(l.titre)}</b><small>${esc(l.apporte)}</small></td>
          <td class="entree-entite">${entite}${bouton}</td>
          <td class="entree-valeur">${lecture.etat ? esc(valeurEtat(lecture.etat)) : "—"}${lecture.etat ? `<small>${esc(ilYA(lecture.etat.last_updated))}</small>` : ""}</td>
          <td class="entree-statut"><span class="statut ${ton}"${deTravers ? ` title="${esc(this._unitesAttendues(l))}"` : ""}><ha-icon icon="${icone}"></ha-icon>${esc(libelle)}</span></td>
        </tr>`;
      }).join("");
      return rangees ? `<tr class="groupe"><th colspan="4">${esc(titre)}</th></tr>${rangees}` : "";
    }).join("");
    const table = (cles) => `<div class="tableau-defilant"><table class="entrees-meteo">
        <thead><tr><th>Rôle</th><th>Entité</th><th>Valeur</th><th>État</th></tr></thead>
        <tbody>${tableau(cles)}</tbody>
      </table></div>`;
    const titre = "Entrées de l'intégration";
    const phrase = `Chaque entité configurée, son rôle et sa valeur actuelle. Une entrée non branchée est remplacée comme indiqué.${admin ? " « Changer » et « Brancher » permettent de sélectionner une autre entité." : ""}`;
    const corps = `<div class="entrees-deux">${table(["meteo", "air"])}${table(["pluie", "sol"])}</div>`;
    if (repliable) return this._sectionReglageHtml({
      titre, phrase, icone: "mdi:weather-partly-cloudy", corps, attributs: 'data-entrees-meteo="1"',
    });
    return `<section class="section"><div class="section-tete"><h3>${titre}</h3><p>${phrase}</p></div>${corps}</section>`;
  }

  _meteoAppareilsHtml() {
    const appareils = this._donnees?.appareils || [];
    if (!appareils.length) return "";
    const titres = new Map((this._donnees?.sources || []).map((s) => [s.cle, s.titre]));
    return `<section class="section">
      <div class="section-tete"><h3>Stations et appareils météo détectés</h3><p>Les stations personnelles compatibles sont reconnues par leurs mesures. Elles sont proposées sans être branchées automatiquement. En vert, les entités déjà utilisées.</p></div>
      <div class="appareils-meteo">${appareils.map((ap) => `<div class="appareil-meteo">
        <h4><ha-icon icon="mdi:${ap.station_personnelle ? "weather-partly-cloudy" : "access-point"}"></ha-icon>${esc(ap.nom || "Appareil")}${ap.fabricant || ap.modele ? `<small>${esc([ap.fabricant, ap.modele].filter(Boolean).join(" · "))}</small>` : ""}${ap.station_personnelle ? `<small class="puce-mini">Station météo personnelle${ap.detectee ? " détectée" : ""}</small>` : ""}</h4>
        <div class="voisines">${ap.entites.map((e) => {
          const etat = this._hass.states[e.entity_id];
          const titre = e.branchee ? `lue par l'intégration : ${titres.get(e.branchee) || e.branchee}` : e.pourrait?.length ? `pourrait servir : ${e.pourrait.map((c) => titres.get(c) || c).join(", ")}` : e.entity_id;
          return `<div class="voisine ${e.branchee ? "branchee" : ""} ${e.pourrait?.length ? "idee" : ""}" title="${esc(titre)}">
            <span>${esc(nomCourt(e.nom, ap.nom))}</span><b>${esc(valeurEtat(etat))}</b>
          </div>`;
        }).join("")}</div>
      </div>`).join("")}</div>
    </section>`;
  }

  // ── Changer une entrée (0.95.0) ──

  _unitesAttendues(ligne) {
    if (ligne.domaine === "weather") return "Une entité météo de Home Assistant.";
    const unites = (ligne.unites || []).filter((u) => u !== "W/m2");
    if (!unites.length) return ligne.domaine === "sensor" ? "Un capteur." : "";
    const liste = unites.length === 1 ? unites[0] : `${unites.slice(0, -1).join(", ")} ou ${unites[unites.length - 1]}`;
    return `Un capteur en ${liste}${ligne.sans_unite ? ", ou sans unité" : ""}.`;
  }

  _choixEntitesHtml(d, ligne) {
    const propres = new Set(Object.values(this._donnees?.entites || {}));
    const appareils = new Map();
    for (const ap of this._donnees?.appareils || []) for (const e of ap.entites || []) appareils.set(e.entity_id, {
      nom: ap.nom || "",
      stationPersonnelle: Boolean(ap.station_personnelle),
    });
    const utilisees = new Map((this._donnees?.sources || [])
      .filter((s) => s.entity_id && s.cle !== ligne.cle).map((s) => [s.entity_id, s.titre]));
    const actuelle = ligne.entity_id || "";
    const cherche = sansAccents(d.recherche).trim();
    const autorisees = Array.isArray(ligne.choix) ? new Set(ligne.choix.map((c) => c.entity_id)) : null;
    const tous = candidatsEntree(ligne, this._hass.states, { propres, appareils })
      .filter((c) => !autorisees || autorisees.has(c.id));
    const trouves = cherche ? tous.filter((c) => sansAccents(`${c.nom} ${c.id}`).includes(cherche)) : tous;
    const montres = trouves.slice(0, CANDIDATS_MONTRES);
    // L'entité branchée reste visible, même quand elle ne convient pas (branchée avant la 0.95.0).
    if (actuelle && !cherche && !montres.some((c) => c.id === actuelle)) {
      const etat = this._hass.states[actuelle];
      montres.unshift({ id: actuelle, nom: String(etat?.attributes?.friendly_name || actuelle), appareil: appareils.get(actuelle) || null, deTravers: true });
    }
    const choix = (valeur, titre, details) => `<label class="choix-mode choix-entite">
        <input type="radio" name="dlg-entite" value="${esc(valeur)}" data-dlg="entite" ${d.choix === valeur ? "checked" : ""}>
        <span><b>${esc(titre)}</b><small>${esc(details.filter(Boolean).join(" · "))}</small></span></label>`;
    const options = montres.map((c) => {
      const etat = this._hass.states[c.id];
      return choix(c.id, nomCourt(c.nom, c.appareil), [
        etat ? valeurEtat(etat) : "introuvable",
        c.appareil,
        c.stationPersonnelle ? "station météo personnelle" : "",
        c.id === actuelle ? "branchée en ce moment" : "",
        utilisees.has(c.id) ? `déjà lue pour « ${utilisees.get(c.id)} »` : "",
        c.deTravers && etat ? "ne convient pas à ce rôle" : "",
        c.id,
      ]);
    }).join("");
    const reste = trouves.length - montres.filter((c) => !c.deTravers).length;
    return `${ligne.obligatoire ? "" : choix("", "Aucune", [ligne.sans_elle])}${options}
      ${trouves.length ? "" : `<p class="vide">${cherche ? "Aucune entité ne correspond à la recherche." : "Aucune entité de Home Assistant ne convient à ce rôle."}</p>`}
      ${reste > 0 ? `<p class="vide">Et ${reste} autre${reste > 1 ? "s" : ""} : cherche par nom.</p>` : ""}`;
  }

  _libelleEntree(d, actuelle) {
    if (d.enCours) return "Un instant…";
    if (d.choix === actuelle) return "Rien à changer";
    return d.choix ? "Brancher" : "Retirer";
  }

  // Un autre choix ne redessine que le bouton : la liste garde sa position.
  _majPiedEntree() {
    const d = this._dialogue;
    const ligne = this._sourceMeteo(d?.cle);
    const bouton = this._fenetre.querySelector("[data-valider]");
    if (!ligne || !bouton) return;
    const actuelle = ligne.entity_id || "";
    bouton.disabled = Boolean(d.enCours) || d.choix === actuelle;
    bouton.textContent = this._libelleEntree(d, actuelle);
    this._fenetre.querySelector("[data-erreur-entree]")?.remove();
  }

  async _changerEntree(d) {
    const ligne = this._sourceMeteo(d.cle);
    if (d.enCours || !ligne) return;
    if (!this._estAdmin()) {
      this._afficherToast("Seul un administrateur peut faire ça.", true);
      return;
    }
    const actuelle = ligne.entity_id || "";
    if (d.choix === actuelle) {
      this._fermerDialogue();
      return;
    }
    d.enCours = true;
    d.erreur = null;
    this._majPiedEntree();
    try {
      const materiel = (this._donnees?.liaisons_materiel || []).some((l) => l.cle === d.cle);
      const reponse = await this._hass.callWS({
        type: WS_ECRIRE,
        entry_id: this._donnees.entry_id,
        [materiel ? "liaisons_materiel" : "entrees"]: { [d.cle]: d.choix || null },
      });
      if (reponse?.ok === false) throw new Error(Object.values(reponse.erreurs || {})[0] || "entrée refusée");
      this._donnees = {
        ...this._donnees,
        ...(reponse.sources ? { sources: reponse.sources, appareils: reponse.appareils || [] } : {}),
        ...(reponse.liaisons_materiel ? { liaisons_materiel: reponse.liaisons_materiel } : {}),
        ...(reponse.zones ? { zones: reponse.zones } : {}),
        ...(reponse.meteo !== undefined ? { meteo: reponse.meteo } : {}),
      };
      if (d.cle === "entite_meteo") {
        // Les prévisions viennent de l'entité météo : on redemande celles de la nouvelle.
        this._previsions = null;
        this._prevision = null;
        this._previsionDate = 0;
        this._chargerPrevision();
      }
      const nom = d.choix ? String(this._hass.states[d.choix]?.attributes?.friendly_name || d.choix) : "";
      const message = d.choix
        ? `« ${nom} » sert maintenant pour « ${ligne.titre} ».`
        : `« ${ligne.titre} » n'a plus d'entité : ${minuscule(ligne.sans_elle)}`;
      d.enCours = false;
      if (this._dialogue === d) this._fermerDialogue();
      this._refs = null;
      this._aChange();
      this._rendre();
      this._afficherToast(reponse.recharge ? `${message} L'intégration se recharge, quelques secondes.` : message);
    } catch (e) {
      console.error("Gazon Intelligent : entrée non changée", e);
      d.enCours = false;
      d.erreur = erreurLisible(e);
      this.dispatchEvent(new CustomEvent("haptic", { detail: "failure", bubbles: true, composed: true }));
      if (this._dialogue === d) {
        this._redessinerDialogue();
        this._fenetre.querySelector(".dialogue-corps")?.scrollTo({ top: 0 });
      }
    }
  }

  // ── Tonte ──

  _ongletTonteHtml(c) {
    const t = (k) => this._a("tonte_autorisee", k);
    const statut = String(t("tonte_statut") || "");
    const motifBlocage = String(t("mowing_block_reason_label") || "").trim();
    const gazonOk = t("gazon_permet_tonte");
    const machineOk = t("machine_permet_tonte");
    const batterie = nombreOuNul(t("tondeuse_batterie"));
    const date = this._a("prochaine_tonte", "target_date") || this._s("prochaine_tonte");
    const prochaine = /^\d{4}-\d{2}-\d{2}/.test(String(date || "")) && c.maintenant ? majuscule(dateHumaine(date, c.maintenant, this._fuseau())) : "";

    // En tête : la machine, sa batterie, et quand elle repartira. (Le badge « Disponible » est devenu
    // la troisième porte.)
    const entete = `<section class="section tete-onglet machine-tete">
      <div class="machine">
        <div class="machine-icone"><ha-icon icon="mdi:robot-mower"></ha-icon></div>
        <div class="machine-texte"><b>${esc(t("tondeuse_nom") || "Tondeuse")}</b>
          <small>${esc(t("tondeuse_statut_libelle") || "")}${batterie !== null ? ` · batterie ${nombreFr(batterie, 0)} %` : ""}</small>
          ${batterie !== null ? `<div class="batterie" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, batterie))}%"></i></div>` : ""}</div>
        ${prochaine ? `<div class="machine-suite"><small>Prochaine tonte</small><b>${esc(prochaine)}</b></div>` : ""}
      </div>
    </section>`;

    // ⚠️ TROIS AXES, TROIS PORTES : le gazon (prêt ?), le créneau (ouvert ?), la machine (disponible ?).
    // Jamais fusionnés : la tondeuse ne sort que si les trois sont au vert.
    const ton = (x) => (x === "ok" ? "oui" : x === "attention" ? "attention" : "non");
    const porte = (axe, titre, tonPorte, etat, detail) => `<div class="porte" data-axe="${axe}" data-etat="${tonPorte}">
        <h4>${titre}</h4><div class="etat">${esc(etat)}</div>${detail ? `<p>${esc(detail)}</p>` : ""}</div>`;
    const libelleGazon = {
      autorisee: "prêt",
      autorisee_avec_precaution: "prêt avec précaution",
      a_surveiller: "à surveiller",
      deconseillee: "tonte à éviter",
      interdite: "pas prêt",
    }[statut] || (gazonOk === undefined ? "" : gazonOk ? "prêt" : "pas prêt");
    const portes = [];
    if (libelleGazon) {
      const tonGazon = statut ? TONS_TONTE[statut] : gazonOk ? "ok" : "arret";
      const detailGazon = motifBlocage || (gazonOk === false && t("raison_blocage_tonte") ? `${premierePhrase(t("raison_blocage_tonte"))}.` : "");
      portes.push(porte("gazon", "Le gazon", ton(tonGazon), majuscule(libelleGazon), detailGazon));
    }
    if (t("mowing_window_label")) {
      const etat = t("mowing_window_state");
      portes.push(porte("creneau", "Le créneau", etat === "discouraged" ? "attention" : etat === "blocked" ? "non" : "oui", majuscule(t("mowing_window_label")), t("mowing_window_reason") || ""));
    }
    if (machineOk !== undefined) {
      portes.push(porte("machine", "La machine", machineOk ? "oui" : "non", machineOk ? "Disponible" : "Pas disponible",
        `${t("tondeuse_statut_libelle") || ""}${batterie !== null ? `${t("tondeuse_statut_libelle") ? ", " : ""}batterie ${nombreFr(batterie, 0)} %` : ""}`));
    }
    const frequence = t("mowing_frequency_label");
    const puces = [];
    if (frequence) {
      const modeGraines = ["Semis", "Sursemis"].includes(c.semis?.mode) ? c.semis.mode : null;
      const libelleFrequence = modeGraines
        ? `Rythme actuel : ${frequence} (${modeGraines})`
        : `Ce mois-ci : ${frequence}`;
      puces.push(`<span class="puce"><ha-icon icon="mdi:calendar-sync"></ha-icon>${esc(libelleFrequence)}</span>`);
    }
    const actions = this._tonduAujourdhui(c)
      ? `<p class="vide">Une tonte est déjà inscrite aujourd'hui.</p>`
      : `<div class="rangee-boutons"><button class="bouton-plein" data-dialogue="tondu">Déclarer une tonte</button></div>`;
    const sectionPortes = `<section class="section portes-tonte">
      ${portes.length ? `<div class="section-tete"><h3>${portes.length === 3 ? "La tondeuse sort quand les trois sont au vert" : "Ce qui décide de la tonte"}</h3></div>
      <div class="portes">${portes.join("")}</div>` : ""}
      ${puces.length ? `<div class="puces" style="padding:0 20px 14px">${puces.join("")}</div>` : ""}
      ${actions}
    </section>`;
    return this._mosaique([
      [entete, "tout", "tout"],
      [sectionPortes, "tout", "tout"],
      [this._fenetresTonteHtml(c), "large", "large"],
      [this._hauteursHtml(c), "etroit", "etroit"],
      [this._travailHtml(), "gauche", "large"],
      [this._commandesTondeuseHtml(), "gauche", "large"],
      [this._pousseHtml(), "milieu", "etroit"],
      [this._carteGarageTonteHtml(), "droite", "etroit"],
      [this._coordinationHtml() + (this._pilotageEnLigne() ? "" : this._pilotageTondeuseEtatHtml()), "droite", "etroit"],
      [this._motifsBlocageTonteHtml(), "droite", "etroit"],
    ]);
  }

  // Les fenêtres de la journée : la tonte (pleine si elle peut sortir, hachurée si quelque chose la
  // retient) et le soleil, sur la même pelouse que le bandeau.
  // Réglages › Arrosage, comme la maquette : « Ce que cela donne sur la journée ». Les trois heures du matin
  // (ouverture, fin idéale, fin acceptable) sur la frise des 24 heures, sur le gazon rayé du bandeau.
  _journeeArrosageReglagesHtml(c) {
    const ruban = this._rubanJourHtml(c, { lignes: ["arrosage"], reglage: true });
    if (!ruban) return "";
    return `<section class="section ruban-section">
      <div class="section-tete"><h3>Ce que cela donne sur la journée</h3></div>
      ${ruban}
    </section>`;
  }

  _fenetresTonteHtml(c) {
    const ruban = this._rubanJourHtml(c, { lignes: ["tonte", "soleil"] });
    if (!ruban) return "";
    return `<section class="section ruban-section">
      <div class="section-tete"><h3>Les fenêtres de la journée</h3><p>Pleines, la tondeuse peut sortir ; hachurées, quelque chose la retient aujourd'hui.</p></div>
      ${ruban}
    </section>`;
  }

  // Répartition des motifs de blocage sur les derniers jours (relevé HA, 28/09/2026) : sans
  // cette carte, la page ne dit que le motif de l'INSTANT présent — impossible de voir qu'une
  // semaine « toujours bloquée » l'est surtout par la météo, ou surtout par l'espacement
  // minimum entre deux tontes, sans rejouer l'historique à la main.
  _motifsBlocageTonteHtml() {
    const resume = this._a("tonte_etat", "mowing_block_summary_7j");
    const motifs = Array.isArray(resume?.top_reasons) ? resume.top_reasons : [];
    if (!motifs.length) return "";
    const jours = nombreOuNul(resume.days_covered);
    const lignes = motifs.map((m) => {
      const pct = nombreOuNul(m.pct) ?? 0;
      return `<div class="motif-blocage">
        <div class="motif-blocage-tete"><span>${esc(m.label || m.code || "")}</span><b>${nombreFr(pct, 0)} %</b></div>
        <div class="progression"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>
      </div>`;
    }).join("");
    return `<section class="section">
      <div class="section-tete"><h3>Motifs de blocage</h3><p>Répartition sur les ${jours !== null ? `${nombreFr(jours, 0)} derniers jours` : "derniers jours"}.</p></div>
      <div class="motifs-blocage">${lignes}</div>
    </section>`;
  }

  // Le travail de la tondeuse. Chaque valeur n'est montrée que si elle EXISTE : null = injoignable.
  _travailHtml() {
    const a = (k) => this._a("tonte_etat", k);
    const progres = nombreOuNul(a("mower_job_progress_pct"));
    const etat = a("mower_job_completion_state");
    const declaration = a("mower_auto_declaration_state");
    const reprisePossible = a("mower_job_resume_possible") === true;
    const pauseDepuis = a("mower_job_paused_since");
    const minutes = nombreOuNul(a("mower_mowing_minutes_today"));
    if (progres === null && !declaration && minutes === null) return "";
    const passes = nombreOuNul(a("mower_pass_count_today"));
    const mediane = nombreOuNul(a("mower_full_pass_minutes_median"));
    const plancher = nombreOuNul(a("mower_auto_declaration_threshold_minutes"));
    const fin = a("mower_last_pass_end_reason");
    const etatTexte = etat === "termine" ? "terminé" : etat === "repos" ? "aucun travail en cours" : etat === "en_pause" ? "en pause à la base" : etat === "en_cours" ? "en cours" : "";
    const inscrit = declaration === "declaree" || declaration === "deja_declaree";
    const details = [];
    let ancienTravail = "";
    if (reprisePossible && progres !== null) {
      const instant = pauseDepuis ? new Date(pauseDepuis) : null;
      const valide = instant && !Number.isNaN(instant.getTime());
      const quand = valide
        ? `${dateHumaine(pauseDepuis, partiesLocales(new Date(), this._fuseau()), this._fuseau())} à ${heureFr(partiesLocales(instant, this._fuseau()).minute)}`
        : "à une date inconnue";
      ancienTravail = `<p><b>Travail précédent :</b> ${nombreFr(progres, 0)} % · interrompu ${esc(quand)} · reprise possible.</p>`;
    }
    // Zéro est une MESURE (pas encore tourné aujourd'hui), pas une absence.
    if (minutes !== null) details.push(`Tondu aujourd'hui : <b>${minutes > 0 ? esc(dureeFr(Math.round(minutes))) : "0 min"}</b>`);
    if (passes !== null && passes > 0) details.push(`${nombreFr(passes, 0)} passe${passes > 1 ? "s" : ""}`);
    if (fin) details.push(`dernière passe : ${esc(libelleDe(FINS_DE_PASSE, fin))}`);
    if (mediane !== null) details.push(`une passe complète dure ${esc(dureeFr(Math.round(mediane)))}`);
    return `<section class="section">
      <div class="section-tete"><h3>Le travail de la tondeuse</h3><p>L'activité actuelle et le dernier travail qui peut reprendre.</p></div>
      <div class="travail">
        ${progres !== null && !reprisePossible ? `<div class="travail-tete"><span>Progression${etatTexte ? ` · ${esc(etatTexte)}` : ""}</span><b>${nombreFr(progres, 0)} %</b></div>
        <div class="progression ${etat === "repos" ? "repos" : ""}" role="progressbar" aria-valuenow="${Math.round(progres)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${Math.max(0, Math.min(100, progres))}%"></i></div>` : ""}
        ${ancienTravail}
        ${declaration ? `<p class="${inscrit ? "ok" : ""}">Inscription de la tonte : ${esc(minuscule(libelleDe(DECLARATIONS, declaration)))}${!inscrit && declaration === "travail_trop_court" && plancher !== null ? ` (il faut ${esc(dureeFr(plancher))})` : ""}</p>` : ""}
        ${details.length ? `<p>${details.join(" · ")}</p>` : ""}
      </div>
    </section>`;
  }

  // ⚠️ DEUX HAUTEURS, ET C'EST LA LAME RÉELLE QUI FAIT FOI (arbitrage du 30/08/2026).
  // Une règle graduée : la plage de la tondeuse, la lame réglée et la hauteur conseillée. La lame
  // réelle fait foi (arbitrage du 30/08/2026) ; quand elle est au cran conseillé, les deux repères
  // n'en font qu'un.
  _hauteursHtml(c) {
    const h = (k) => this._a("hauteur_tonte", k);
    const lameMm = nombreOuNul(this._a("tonte_etat", "tondeuse_hauteur_coupe_mm") ?? h("tondeuse_hauteur_coupe_mm"));
    const lame = lameMm !== null ? lameMm / 10 : null;
    const conseil = nombreOuNul(this._s("hauteur_tonte"));
    const motif = typeof h("hauteur_tonte_motif") === "string" ? h("hauteur_tonte_motif").trim().replace(/\.$/, "") : "";
    const min = nombreOuNul(h("hauteur_tonte_min_cm"));
    const max = nombreOuNul(h("hauteur_tonte_max_cm"));
    const gardeFou = h("hauteur_tonte_garde_fou_label");
    if (lame === null && conseil === null) return "";
    const valeurs = [min, max, lame, conseil].filter((x) => x !== null);
    const bas = Math.floor(Math.min(...valeurs)) - 1;
    const haut = Math.ceil(Math.max(...valeurs)) + 1;
    const pos = (x) => (((x - bas) / (haut - bas)) * 100).toFixed(2);
    const confondus = lame !== null && conseil !== null && Math.abs(lame - conseil) < 0.05;
    const ecart = lame === null || conseil === null || confondus ? "" : lame < conseil ? "bas" : "haut";
    const graduations = [];
    for (let x = bas; x <= haut; x += 1) graduations.push(`<span style="left:${pos(x)}%">${x}</span>`);
    const phrases = [];
    if (lame !== null && conseil !== null) {
      if (confondus) phrases.push(`La lame est au cran conseillé, ${cmFr(conseil)}.`);
      else if (ecart === "bas") phrases.push(`La lame est plus basse que le conseil (${cmFr(conseil)}). Remonter la molette, puis reporter la valeur.`);
      else phrases.push(`La lame est plus haute que le conseil (${cmFr(conseil)}).`);
    }
    if (motif) phrases.push(`${motif}.`);
    if (min !== null && max !== null) phrases.push(`La tondeuse va de ${cmFr(min)} à ${cmFr(max)}.`);
    if (gardeFou) phrases.push(String(gardeFou));
    const resume = `Hauteur de coupe${lame !== null ? `, lame à ${cmFr(lame)}` : ""}${conseil !== null ? `, conseillée à ${cmFr(conseil)}` : ""}`;
    const peutRegler = this._estAdmin() && Boolean(this._donnees?.entites?.hauteur_coupe_tondeuse);
    return `<section class="section">
      <div class="section-tete"><h3>Hauteur de coupe</h3></div>
      <div class="regle-coupe">
        <div class="regle-piste" role="img" aria-label="${esc(resume)}">
          ${min !== null && max !== null ? `<div class="regle-plage" style="left:${pos(min)}%;width:${(pos(max) - pos(min)).toFixed(2)}%"></div>` : ""}
          ${lame !== null ? `<div class="regle-repere lame ${confondus ? "ok" : ecart}" style="left:${pos(lame)}%"><span>${confondus ? `Lame et conseil ${esc(cmFr(lame))}` : `Lame ${esc(cmFr(lame))}`}</span></div>` : ""}
          ${conseil !== null && !confondus ? `<div class="regle-repere conseil" style="left:${pos(conseil)}%"><span>Conseillé ${esc(cmFr(conseil))}</span></div>` : ""}
        </div>
        <div class="regle-axe">${graduations.join("")}</div>
      </div>
      ${phrases.length ? `<div class="regle-textes">${phrases.map((p) => `<p>${esc(p)}</p>`).join("")}</div>` : ""}
      ${peutRegler ? `<div class="rangee-boutons"><button class="bouton-contour" data-dialogue="lame"><ha-icon icon="mdi:content-cut"></ha-icon>J'ai réglé la lame</button></div>` : ""}
    </section>`;
  }

  _pousseHtml() {
    const estimee = nombreOuNul(this._s("hauteur_gazon_estimee"));
    if (estimee === null) return "";
    const lameMm = nombreOuNul(this._a("tonte_etat", "tondeuse_hauteur_coupe_mm"));
    const cible = lameMm !== null ? lameMm / 10 : nombreOuNul(this._s("hauteur_tonte"));
    const haut = Math.max(estimee, cible ?? 0) * 1.25 || 1;
    const aCouper = cible !== null && estimee > cible ? estimee - cible : 0;
    let phrase = "pile à la hauteur de coupe";
    if (aCouper > 0.05) phrase = `soit ${cmFr(aCouper)} à couper pour revenir à ${cmFr(cible)}`;
    else if (cible !== null && estimee < cible - 0.05) phrase = `${cmFr(cible - estimee)} sous la lame, réglée à ${cmFr(cible)}`;
    const jour = nombreOuNul(this._a("hauteur_gazon_estimee", "gazon_pousse_jour_cm"));
    return `<section class="section">
      <div class="section-tete"><h3>La hauteur de l'herbe</h3><p>Une estimation : l'herbe repousse depuis la dernière tonte.</p></div>
      <div class="pousse">
        <div class="pousse-colonne" role="img" aria-label="Herbe ${esc(cmFr(estimee))}">
          <div class="pousse-herbe" style="height:${Math.max(6, (estimee / haut) * 100)}%"></div>
          ${cible !== null ? `<div class="pousse-lame" style="bottom:${(cible / haut) * 100}%" title="Lame à ${esc(cmFr(cible))}"></div>` : ""}
        </div>
        <div class="pousse-texte">
          <b>${esc(cmFr(estimee))}</b>
          <p>de haut aujourd'hui, ${esc(phrase)}.</p>
          ${jour !== null && jour > 0 ? `<p>+ ${nombreFr(jour, 2)} cm poussés aujourd'hui.</p>` : ""}
          ${cible !== null ? `<p>Le trait rouge montre la lame.</p>` : ""}
        </div>
      </div>
    </section>`;
  }

  _coordinationHtml() {
    const id = this._donnees?.entites?.coordination_tondeuse;
    if (!id || !this._hass.states[id]) return "";
    const allume = this._allume(id);
    return `<section class="section"><div class="ligne-bascule">
      <span class="ligne-icone"><ha-icon icon="mdi:robot-mower"></ha-icon></span>
      <div class="ligne-textes"><h4>Attendre la tondeuse avant d'arroser</h4>
        <p>${allume ? "Allumé : les vannes restent fermées tant que la tondeuse travaille ou rentre." : "Éteint : l'arrosage ne regarde pas la tondeuse."}</p></div>
      <button class="bascule" role="switch" aria-checked="${allume}" data-dialogue="coordination" aria-label="Attendre la tondeuse avant d'arroser"></button>
    </div></section>`;
  }

  // ── Commandes manuelles : départ, coupe de bordure, retour, pause, reprise ──
  // Le volet est géré PAR L'INTÉGRATION (ouverture, délai de sécurité, départ) : la page ne fait
  // qu'envoyer la demande. Les refus ci-dessous ne sont qu'un miroir pratique des gardes du
  // serveur, qui reste seul juge — rejugé ici au dernier moment, comme pour le volet.
  _refusTondeuse(commande) {
    const a = (cle) => this._a("tonte_etat", cle);
    if (commande === "annuler") return a("mower_manual_active") === true ? "" : "Aucune commande manuelle en cours.";
    const enCours = a("mower_manual_active") === true ? a("mower_manual_command") : null;
    const prioritaire = commande === "retour" || commande === "pause" || commande === "reprendre";
    if (enCours && (!prioritaire || enCours === commande)) {
      return "Une commande manuelle est déjà en cours : attendre sa fin ou l'annuler.";
    }
    if (a("tondeuse_connectee") !== true) return "La tondeuse n'est pas connectée.";
    const volet = this._donnees?.garage_tondeuse?.choisie;
    const etatVolet = volet ? String(this._hass?.states?.[volet]?.state || "").toLowerCase() : "";
    const voletMuet = Boolean(volet) && (etatVolet === "" || etatVolet === "unavailable" || etatVolet === "unknown");
    const aQuai = a("mower_is_docked") === true;
    const dehors = a("mower_is_outside") === true;
    if (commande === "demarrer" || commande === "bordure") {
      if (commande === "bordure" && a("mower_edgecut_available") === false) return "La coupe de bordure n'est pas disponible avec cette tondeuse.";
      if (voletMuet) return "Le volet ne répond pas : la tondeuse ne peut pas sortir ni rentrer.";
      if (a("tondeuse_prete") !== true) return "La tondeuse n'est pas prête.";
      if (!aQuai) return "La tondeuse doit être à sa base pour partir.";
      const batterie = nombreOuNul(a("tondeuse_batterie"));
      if (batterie !== null && batterie < 20) return `La batterie est trop basse pour partir (${nombreFr(batterie, 0)} %, minimum 20 %).`;
    } else if (commande === "retour") {
      if (voletMuet) return "Le volet ne répond pas : la tondeuse ne peut pas sortir ni rentrer.";
      if (aQuai && !dehors) return "La tondeuse est déjà à sa base.";
    } else if (commande === "pause") {
      if (!dehors) return "La tondeuse n'est pas dehors : rien à mettre en pause.";
    } else if (commande === "reprendre") {
      if (voletMuet) return "Le volet ne répond pas : la tondeuse ne peut pas sortir ni rentrer.";
      if (!dehors) return "La tondeuse n'est pas dehors : rien à reprendre.";
      if (enCours !== "pause" && !this._tondeuseEnPause()) return "La tondeuse n'est pas en pause.";
    }
    return "";
  }

  // En pause — depuis cette page, l'appli du constructeur ou à la main. ⚠️ L'état de travail ne suffit
  // pas : `en_pause` n'existe que tondeuse À QUAI ; dehors il vaut `en_cours`. Même règle que le serveur.
  _tondeuseEnPause() {
    const a = (cle) => this._a("tonte_etat", cle);
    const machine = String(a("mower_operation_state") || "").toLowerCase();
    return machine === "paused" || machine === "pause"
      || String(a("tondeuse_statut") || "").toLowerCase() === "pause"
      || a("mower_job_completion_state") === "en_pause";
  }

  _commandesTondeuseHtml() {
    const a = (cle) => this._a("tonte_etat", cle);
    if (!a("tondeuse_source_entity")) return "";
    const admin = this._estAdmin();
    const occupe = (cle) => this._commandesEnCours.has(cle);
    const fuseau = this._fuseau();
    const volet = this._donnees?.garage_tondeuse?.choisie;
    const libelles = { demarrer: "un départ", bordure: "une coupe de bordure", retour: "un retour à la base", pause: "une pause", reprendre: "une reprise" };
    const active = a("mower_manual_active") === true;
    const commandeActive = active ? a("mower_manual_command") : null;
    const bordureDispo = a("mower_edgecut_available") !== false;

    // Confirmation d'un départ : le volet s'ouvre tout seul, la tondeuse part sans personne.
    const demande = this._tondeuseConfirmation;
    if (admin && (demande === "demarrer" || demande === "bordure")) {
      const refus = this._refusTondeuse(demande);
      if (refus) {
        return `<section class="section"><div class="section-tete"><h3>Commander la tondeuse</h3></div>
          <div class="commandes-tondeuse"><p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${esc(refus)} La demande est annulée.</span></p>
          <div class="rangee-boutons"><button class="bouton-contour" data-tondeuse-annuler>Compris</button></div></div></section>`;
      }
      const quoi = demande === "bordure"
        ? "La tondeuse va faire le tour du gazon (coupe de bordure automatique, sans durée à régler : elle rentre seule à la fin)"
        : "La tondeuse va partir tondre";
      const volets = volet ? " Le volet va d'abord s'ouvrir, puis elle partira après le délai de sécurité." : "";
      return `<section class="section"><div class="section-tete"><h3>Commander la tondeuse</h3></div>
        <div class="commandes-tondeuse"><p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${esc(quoi)}.${esc(volets)} Vérifier que le passage est dégagé et que personne n'est sur le gazon.</span></p>
        <div class="rangee-boutons">
          <button class="bouton-plein" data-commande="tondeuse-${demande}" ${occupe(`tondeuse-${demande}`) ? "disabled" : ""}><ha-icon icon="${demande === "bordure" ? "mdi:vector-polyline" : "mdi:play"}"></ha-icon>${demande === "bordure" ? "Lancer la bordure" : "Démarrer maintenant"}</button>
          <button class="bouton-contour" data-tondeuse-annuler>Annuler</button>
        </div></div></section>`;
    }

    const refus = {};
    for (const c of ["demarrer", "bordure", "retour", "pause", "reprendre"]) refus[c] = this._refusTondeuse(c);
    const inactif = (c) => !admin || Boolean(refus[c]) || occupe(`tondeuse-${c}`);
    const bouton = (c, texte, icone, demander) => `<button class="${c === "demarrer" ? "bouton-plein" : "bouton-contour"}" ${demander ? `data-tondeuse-demander="${c}"` : `data-commande="tondeuse-${c}"`}
      ${inactif(c) ? `disabled${refus[c] ? ` title="${esc(refus[c])}"` : ""}` : ""}><ha-icon icon="${icone}"></ha-icon>${esc(texte)}</button>`;
    const reprise = commandeActive === "pause" || this._tondeuseEnPause();
    const boutons = [
      bouton("demarrer", "Démarrer la tonte", "mdi:play", true),
      bordureDispo ? bouton("bordure", "Coupe de bordure", "mdi:vector-polyline", true) : "",
      bouton("retour", "Retour à la base", "mdi:home-import-outline", false),
      reprise ? bouton("reprendre", "Reprendre", "mdi:play-pause", false) : bouton("pause", "Pause", "mdi:pause", false),
    ].join("");

    let bandeau = "";
    if (active) {
      const jusqua = instantFr(a("mower_manual_until"), fuseau);
      const pilote = a("mower_control_mode") && a("mower_control_mode") !== "desactive" ? " Le pilote automatique attend la fin de cette commande." : "";
      const motif = String(a("mower_manual_reason") || "").replace(/\.\s*$/, "");
      bandeau = `<p class="note"><ha-icon icon="mdi:hand-back-right-outline"></ha-icon><span><b>Mode manuel : ${esc(libelles[commandeActive] || "commande")}</b>${motif ? ` — ${esc(motif)}` : ""}${jusqua ? ` (au plus tard ${esc(jusqua)})` : ""}.${esc(pilote)} Annuler rend la main au pilote sans arrêter la tondeuse.</span></p>
        <div class="rangee-boutons"><button class="bouton-blanc" data-commande="tondeuse-annuler" ${admin && !occupe("tondeuse-annuler") ? "" : "disabled"}><ha-icon icon="mdi:close-circle-outline"></ha-icon>Annuler la commande</button></div>`;
    } else if (a("mower_manual_step") === "erreur") {
      const fini = a("mower_manual_ended_at") ? new Date(a("mower_manual_ended_at")).getTime() : 0;
      if (fini && Date.now() - fini < 3600 * 1000) {
        bandeau = `<p class="note alerte" role="alert"><ha-icon icon="mdi:alert-outline"></ha-icon><span><b>Commande abandonnée</b> : ${esc(a("mower_manual_reason") || "voir le journal de Home Assistant")}</span></p>`;
      }
    }
    let suspension = "";
    if (a("mower_manual_suspension_active") === true) {
      const jusqua = instantFr(a("mower_manual_suspension_until"), fuseau);
      suspension = `<p class="note"><ha-icon icon="mdi:timer-pause-outline"></ha-icon><span>Retour manuel : le pilote ne relance pas la tondeuse${jusqua ? ` avant ${esc(jusqua)}` : " pour l'instant"}.</span></p>`;
    }
    const aide = volet
      ? "Le volet s'ouvre tout seul avant un départ ou un retour, et le pilote le referme après la rentrée."
      : "Départ, retour et pause envoyés directement à la tondeuse.";
    const note = admin ? "" : `<p class="note"><ha-icon icon="mdi:lock-outline"></ha-icon><span>Seul un administrateur peut commander la tondeuse.</span></p>`;
    // Pourquoi un bouton est grisé, écrit en clair sous les boutons (et plus seulement en infobulle, que le
    // toucher ne montre pas). Le volet a sa propre carte, « Le garage ».
    const nomsBoutons = { demarrer: "Démarrer la tonte", bordure: "Coupe de bordure", retour: "Retour à la base", pause: "Pause", reprendre: "Reprendre" };
    const visibles = ["demarrer", ...(bordureDispo ? ["bordure"] : []), "retour", reprise ? "reprendre" : "pause"];
    const raisons = visibles.filter((c) => refus[c]).map((c) => `<li><b>${esc(nomsBoutons[c])}</b> : ${esc(refus[c])}</li>`).join("");
    return `<section class="section"><div class="section-tete"><h3>Commander la tondeuse</h3><p>${esc(aide)}</p></div>
      <div class="commandes-tondeuse">${this._pilotageTondeuseEtatHtml(true)}${this._trajetTondeuseHtml()}${this._alerteVoletHtml()}${bandeau}${suspension}<div class="rangee-boutons">${boutons}</div>${raisons ? `<ul class="raisons">${raisons}</ul>` : ""}${note}</div></section>`;
  }

  // Le volet du garage : son état, ses commandes (mêmes boutons, mêmes confirmations et mêmes refus qu'avant),
  // ce que les automatismes en font, et un lien vers leurs réglages.
  _carteGarageTonteHtml() {
    const volet = this._donnees?.garage_tondeuse?.choisie;
    if (!volet || !this._hass?.states?.[volet]) return "";
    const r = this._garageResumesSiConnus();
    const lignes = r ? [["Avant le départ", r.avant], ["Au retour", r.retour], ["Pendant la tonte", r.pendant], ["Si le volet ne répond pas", r.silence]]
      .map(([titre, resume]) => `<li><b>${esc(titre)}</b><span>${esc(resume)}</span></li>`).join("") : "";
    return `<section class="section carte-garage"><div class="section-tete"><h3>Le garage</h3></div>
      <div class="commandes-tondeuse">${this._etatGarageTondeuseHtml(volet)}${this._commandesGarageHtml(volet)}
        ${lignes ? `<ul class="gar-reg">${lignes}</ul>
        <div class="rangee-boutons"><button class="bouton-contour" data-action="regler-garage"><ha-icon icon="mdi:tune-variant"></ha-icon>Régler le garage</button></div>` : ""}
      </div></section>`;
  }

  // Où est la tondeuse et que fait le volet : trois repères reliés par un trait. Rien n'est supposé :
  // une position que l'intégration ne publie pas s'affiche « position inconnue ».
  _trajetTondeuseHtml() {
    const volet = this._donnees?.garage_tondeuse?.choisie;
    const etat = volet ? this._hass?.states?.[volet] : null;
    if (!etat) return "";
    const brut = String(etat.state || "").toLowerCase();
    const dehors = this._a("tonte_etat", "mower_is_outside") === true;
    const aQuai = this._a("tonte_etat", "mower_is_docked") === true;
    const libelles = { open: "ouvert", opening: "ouverture en cours", closed: "fermé", closing: "fermeture en cours", unavailable: "indisponible", unknown: "état inconnu" };
    const position = Number(etat.attributes?.current_position);
    const connue = Number.isFinite(position) ? Math.min(100, Math.max(0, position)) : null;
    let libelle = libelles[brut] || valeurEtat(etat);
    if (connue !== null && ["open", "opening", "closing"].includes(brut)) libelle += ` · ${nombreFr(connue, 3)} %`;
    // Le rideau : plein quand le volet est fermé, presque vide quand il est ouvert.
    const hauteur = connue !== null ? 100 - connue : { closed: 100, open: 16 }[brut] ?? 58;
    const anomalie = (brut === "closed" && dehors) || Boolean(this._a("tonte_etat", "mower_garage_alert"));
    const garage = dehors ? "vide" : aQuai ? "tondeuse à quai" : "position inconnue";
    const pelouse = dehors ? "tondeuse dehors" : aQuai ? "personne dehors" : "position inconnue";
    return `<div class="trajet${anomalie ? " anomalie" : ""}" role="img" aria-label="${esc(`La tondeuse est ${dehors ? "sur la pelouse" : aQuai ? "au garage" : "à une position inconnue"}, le volet est ${libelle}`)}">
      <div class="tj-lieu${aQuai ? " ici" : ""}"><div class="tj-ico"><ha-icon icon="${dehors ? "mdi:garage-variant" : "mdi:robot-mower"}"></ha-icon></div><b>Garage</b><span>${esc(garage)}</span></div>
      <div class="tj-porte ${esc(brut)}"><div class="tj-cadre"><i style="height:${hauteur}%"></i></div><b>Volet</b><span>${esc(brut === "closed" && dehors ? "fermé alors que la tondeuse est dehors" : libelle)}</span></div>
      <div class="tj-lieu tj-gazon${dehors ? " ici" : ""}"><div class="tj-ico"><ha-icon icon="${dehors ? "mdi:robot-mower" : "mdi:sprout"}"></ha-icon></div><b>Pelouse</b><span>${esc(pelouse)}</span></div>
    </div>`;
  }

  async _commandeTondeuse(commande) {
    if (!this._estAdmin()) {
      this._afficherToast("Seul un administrateur peut faire ça.", true);
      return false;
    }
    const message = { type: WS_COMMANDE_TONDEUSE, entry_id: this._donnees.entry_id, commande };
    try {
      const reponse = await this._hass.callWS(message);
      if (reponse?.ok) {
        this._afficherToast(reponse.message || "Commande envoyée.");
        return true;
      }
      this._afficherToast(`Commande refusée : ${reponse?.message || "raison inconnue"}`, true);
    } catch (e) {
      console.error("Gazon Intelligent : commande de tondeuse", message, e);
      await this._signalerEchec(e);
    }
    return false;
  }

  // Le pilote est EN LIGNE dans la carte « Commander la tondeuse » dès qu'elle est affichée normalement ;
  // sinon (pas de tondeuse reliée, ou confirmation d'un départ en cours) il garde sa carte à part.
  _pilotageEnLigne() {
    if (!this._a("tonte_etat", "tondeuse_source_entity")) return false;
    const demande = this._tondeuseConfirmation;
    return !(this._estAdmin() && (demande === "demarrer" || demande === "bordure"));
  }

  _pilotageTondeuseEtatHtml(enLigne = false) {
    const a = (cle) => this._a("tonte_etat", cle);
    const mode = a("mower_control_mode") || this._donnees?.choix?.pilotage_tondeuse || "desactive";
    const etat = a("mower_control_state");
    const raison = a("mower_control_reason");
    const action = a("mower_control_pending_action");
    const erreur = a("mower_control_last_error");
    const cycle = a("mower_control_cycle_state");
    const motifReprise = a("mower_control_resume_reason");
    const titres = { desactive: "Pilotage désactivé", observation: "Pilotage en observation", actif: "Pilotage actif" };
    const actions = { start_mowing: "départ", dock: "retour à la base", open_cover: "ouverture du garage", close_cover: "fermeture du garage" };
    const cycles = {
      depart_envoye: "Départ envoyé, attente de sortie",
      cycle_autonome: "Cycle autonome : recharges gérées par la tondeuse",
      reprise_attendue: "Reprise attendue après un rappel de l'intégration",
    };
    const derniere = a("mower_control_last_action");
    const quand = instantFr(a("mower_control_last_action_at"), this._fuseau());
    const derniereCommande = derniere && quand
      ? `<p>Dernière commande envoyée : <b>${esc(actions[derniere] || derniere)}</b>, ${esc(quand)}.</p>`
      : "";
    const suiviCycle = mode === "actif" && cycles[cycle]
      ? `<p><b>${esc(cycles[cycle])}</b>${cycle === "reprise_attendue" && motifReprise ? ` · ${esc(motifReprise)}` : ""}</p>`
      : "";
    const phrase = mode === "observation" ? "Aucune commande n'est envoyée." : mode === "actif" ? "Gazon Intelligent commande la tondeuse selon ses sécurités." : "La tondeuse reste gérée par son système actuel.";
    if (enLigne) {
      return `<div class="pilote-l"><span class="pilote-point ${esc(mode)}" aria-hidden="true"></span>
        <div><b>${esc(titres[mode] || "Pilotage de la tondeuse")}</b>
          <span>${esc(phrase)}</span>
          ${action ? `<p>Prochaine action prévue : <b>${esc(actions[action] || action)}</b>${mode === "observation" ? " (affichée seulement, pilotage en observation)" : ""}.</p>` : ""}
          ${erreur || raison ? `<p>${esc(erreur || raison)}</p>` : ""}
          ${suiviCycle}
          ${derniereCommande}
        </div></div>`;
    }
    return `<section class="section"><div class="section-tete"><h3>${esc(titres[mode] || "Pilotage de la tondeuse")}</h3><p>${esc(phrase)}</p></div>
      <div class="lignes"><div class="ligne compacte">
        <div class="ligne-tete"><span class="ligne-icone"><ha-icon icon="${mode === "actif" ? "mdi:robot-mower" : mode === "observation" ? "mdi:eye-outline" : "mdi:power-off"}"></ha-icon></span>
          <div class="ligne-textes"><h4>${action ? `Décision : ${esc(actions[action] || action)}` : esc(etat || "En attente")}</h4><p>${esc(erreur || raison || "Le prochain cycle précisera la décision.")}</p></div>
        </div>
        ${suiviCycle}
        ${derniereCommande}
        ${this._alerteVoletHtml()}
      </div></div>
    </section>`;
  }

  // ── Gazon ──

  _ongletGazonHtml(c) {
    const mode = c.mode || this._s("phase") || "—";
    const risque = String(this._s("risque") || "");
    const hydrique = String(this._s("etat_hydrique") || "");
    const raisons = this._a("risque", "risque_gazon_raisons");
    const fongique = this._a("risque", "fungal_risk_reasons");
    const niveauFongique = { low: "faible", moderate: "modéré", medium: "modéré", high: "élevé", critical: "critique" }[this._a("risque", "fungal_risk_level")] || this._a("risque", "fungal_risk_level");
    const auto = this._valeurEntiteReelle("arrosage_automatique");
    const lignesRisque = [
      ...(Array.isArray(raisons) ? raisons : []).map((r) => `<li><ha-icon icon="mdi:shield-half-full"></ha-icon><span>${esc(majuscule(r))}</span></li>`),
      ...(Array.isArray(fongique) ? fongique : []).map((r) => `<li><ha-icon icon="mdi:mushroom-outline"></ha-icon><span>Maladies${niveauFongique ? ` (risque ${esc(niveauFongique)})` : ""} : ${esc(r)}</span></li>`),
    ];
    const arros7 = nombreOuNul(this._a("reserve", "arrosage_recent_7j"));
    const pluie = nombreOuNul(this._a("reserve", "pluie_efficace"));
    const bilan = [
      arros7 !== null ? `Arrosage sur 7 jours : <b>${esc(mmFr(arros7))}</b>` : "",
      pluie !== null && pluie > 0 ? `pluie utile : <b>${esc(mmFr(pluie))}</b>` : "",
    ].filter(Boolean).join(" · ");
    const phase = String(this._s("phase") || "");
    const carteMode = `<section class="section tete-onglet">
        <div class="etat-bandeau">
          <div class="etat-icone"><ha-icon icon="mdi:sprout"></ha-icon></div>
          <div><small>Le mode du gazon</small><b>${esc(mode)}${c.semis ? ` · jour ${c.semis.age}` : ""}</b><p>${esc(MODES[mode] || "")}</p>
            ${phase && phase !== mode ? `<p class="phase-mode">Phase : ${esc(phase)}</p>` : ""}</div>
        </div>
        ${this._etapesModeHtml(c)}
        <div class="rangee-boutons">
          <button class="bouton-plein" data-dialogue="mode">Changer de mode</button>
          ${mode !== "Normal" ? `<button class="bouton-contour" data-dialogue="normal">Revenir au mode Normal</button>` : ""}
        </div>
      </section>`;
    // La phase est dans la phrase du haut ; la réserve a sa carte (le réservoir) : restent la hauteur
    // conseillée et le risque.
    const instruments = `<div class="instruments">
        ${this._tuile({ icone: "mdi:ruler", titre: "Hauteur conseillée", ton: "hauteur", valeur: c.hauteurConseillee !== null ? esc(cmFr(c.hauteurConseillee)) : "—", sous: esc(c.motif || "") })}
        ${this._tuileRisque()}
      </div>`;
    const risques = lignesRisque.length
      ? `<section class="section"><div class="section-tete"><h3>Ce qui menace le gazon</h3></div><ul class="liste-simple">${lignesRisque.join("")}</ul></section>`
      : "";
    const outils = `<section class="section">
        <div class="section-tete"><h3>Les outils</h3><p>À utiliser de temps en temps, quand quelque chose ne colle pas.</p></div>
        <div class="rangee-boutons">
          <button class="bouton-contour" data-dialogue="reserve">Recaler la réserve du sol</button>
          ${auto !== undefined ? `<button class="bouton-contour" data-dialogue="auto">${auto ? "Couper" : "Allumer"} l'arrosage automatique</button>` : ""}
          ${this._verrouSecuriteActif() ? `<button class="bouton-contour danger" data-dialogue="deverrouiller"><ha-icon icon="mdi:shield-alert-outline"></ha-icon>Lever le verrou de sécurité</button>` : ""}
        </div>
      </section>`;
    return this._mosaique([
      [carteMode, "tout", "tout"],
      [this._reservoirHtml(hydrique, bilan), "large", "large"],
      [instruments, "etroit", "etroit"],
      [risques, "etroitG", "etroitG"],
      [this._conseilsHtml(), "largeD", "largeD"],
      [outils, "tout", "tout"],
    ]);
  }

  // L'escalier du semis : les étapes de la graine, le jour où l'on est, et jusqu'à quand la tondeuse
  // attend. Les bornes sont celles des réglages (`etapesGraines`, `sursemis_levee`,
  // `semis_reprise_tonte_jours`) : rien n'est recalculé ici. Hors Semis et Sursemis, rien.
  _etapesModeHtml(c) {
    if (!c?.semis || !["Semis", "Sursemis"].includes(c.semis.mode)) return "";
    let v;
    try { v = this._toutesLesValeurs(); } catch { return ""; }
    const duree = Number(v?.graines_duree);
    if (!Number.isFinite(duree) || duree <= 0) return "";
    const age = Number(c.semis.age);
    const reprise = c.semis.mode === "Sursemis" ? Number(v.sursemis_levee) + 1 : Number(v.semis_reprise_tonte_jours);
    const part = (jours) => ((Math.max(0, Math.min(duree, jours)) / duree) * 100).toFixed(2);
    const etapes = etapesGraines(v).filter((e) => Number.isFinite(e.de) && Number.isFinite(e.a) && e.a >= e.de);
    const cases = etapes.map((e) => {
      const ici = Number.isFinite(age) && age >= e.de && age <= e.a;
      return `<li class="${ici ? "ici" : ""}" style="flex:${e.a - e.de + 1}" ${ici ? 'aria-current="step"' : ""}>
        <b>${esc(e.nom)}</b><span>jours ${e.de} à ${e.a}</span></li>`;
    });
    const dansLeSuivi = Number.isFinite(age) && age >= 0 && age < duree;
    const attente = Number.isFinite(reprise) && reprise > 0
      ? `<i class="suspendu" style="width:${part(reprise)}%" title="La tondeuse attend jusqu'au jour ${reprise - 1}"></i>` : "";
    return `<div class="escalier-mode">
      <div class="escalier-piste">
        ${dansLeSuivi ? `<span class="ici-marque" style="left:${part(age + 0.5)}%">Jour ${esc(age)}</span>` : ""}
        <ol class="etapes" lang="fr" aria-label="Étapes du suivi des graines, ${esc(duree)} jours">${cases.join("")}${attente}</ol>
      </div>
      ${Number.isFinite(reprise) && reprise > 0 ? `<p class="escalier-note">La bande rayée marque l'attente de la tondeuse : elle peut repartir au jour ${esc(reprise)}.</p>` : ""}
    </div>`;
  }

  // Les alertes (téléphones, trace dans Home Assistant) et le conseil de l'IA (0.93.0).
  _conseilsHtml() {
    const n = this._donnees?.notifications;
    if (!n) return "";
    const cibles = Array.isArray(n.cibles) ? n.cibles : [];
    const noms = cibles.map((x) => x.nom || x.entity_id);
    const categories = n.categories || {};
    const categoriesActives = [
      ["arrosage_graines", "arrosage et graines"],
      ["securite_arrosage", "sécurité arrosage"],
      ["capteurs_meteo", "capteurs et météo"],
      ["tondeuse", "tondeuse"],
    ].filter(([cle]) => categories[cle] !== false).map(([, nom]) => nom);
    const alertes = n.alertes === false
      ? "Alertes coupées (Réglages → Installation)."
      : !categoriesActives.length
        ? "Aucune catégorie de notification n'est cochée."
        : noms.length
          ? `${esc(categoriesActives.join(", "))} : ${esc(noms.join(", "))} ${noms.length > 1 ? "sont prévenus" : "est prévenu"}. Une trace reste aussi dans Home Assistant.`
          : `${esc(categoriesActives.join(", "))} : les alertes restent dans Home Assistant. Sélectionner un appareil pour les recevoir également.`;
    const ia = n.ia_disponible
      ? `L'IA lit l'état du gazon et répond aux questions${n.ia_nom ? ` (${esc(n.ia_nom)})` : ""}. Elle ne commande rien.`
      : "Aucune IA dans Home Assistant : ajoute une intégration qui en fournit une (OpenAI, Google Gemini, Ollama…).";
    const occupe = this._commandesEnCours.has("envoyer_etat");
    return `<section class="section">
        <div class="section-tete"><h3>Conseils et alertes</h3></div>
        <ul class="liste-simple">
          <li class="${n.alertes === false ? "retient" : "ok"}"><ha-icon icon="${n.alertes === false ? "mdi:bell-off-outline" : "mdi:bell-ring-outline"}"></ha-icon><span>${alertes}</span></li>
          <li class="${n.ia_disponible ? "ok" : "retient"}"><ha-icon icon="mdi:robot-outline"></ha-icon><span>${ia}</span></li>
        </ul>
        <div class="rangee-boutons">
          <button class="bouton-plein" data-dialogue="conseil_ia" ${n.ia_disponible ? "" : "disabled"}><ha-icon icon="mdi:robot-outline"></ha-icon> Demander conseil à l'IA</button>
          ${noms.length ? `<button class="bouton-contour" data-commande="envoyer_etat" ${occupe ? "disabled" : ""}>${occupe ? "Un instant…" : "Envoyer l'état aux appareils configurés"}</button>` : ""}
        </div>
      </section>`;
  }

  // Le réservoir du sol : l'eau disponible, et le trait sous lequel l'arrosage se déclenche.
  _reservoirHtml(hydrique, bilan) {
    const utile = nombreOuNul(this._a("reserve", "reserve_utile_mm")) ?? 12;
    const actuelle = nombreOuNul(this._a("etat_hydrique", "reserve_actuelle_mm") ?? this._s("reserve"));
    const seuil = nombreOuNul(this._a("etat_hydrique", "reserve_minimale_mm") ?? this._a("reserve", "reserve_minimale_mm"));
    const manque = nombreOuNul(this._a("etat_hydrique", "depletion_mm"));
    if (actuelle === null) return "";
    return `<section class="section">
      <div class="section-tete"><h3>Le réservoir du sol</h3><p>${esc(libelleDe(ETATS_HYDRIQUES, hydrique))}. L'arrosage se déclenche quand l'eau passe sous le trait rouge.</p></div>
      <div class="reservoir">
        <div class="reservoir-rail" role="img" aria-label="${esc(mmFr(actuelle))} sur ${esc(mmFr(utile))}">
          <div class="reservoir-eau" style="width:${pourcent(actuelle, 0, utile)}%"></div>
          ${seuil !== null ? `<div class="reservoir-seuil" style="left:${pourcent(seuil, 0, utile)}%"></div>` : ""}
        </div>
        <div class="reservoir-legende">
          <span><b>${esc(mmFr(actuelle))}</b> sur ${esc(mmFr(utile))}</span>
          ${manque !== null ? `<span>il manque ${esc(mmFr(manque))} pour être plein</span>` : ""}
          ${seuil !== null ? `<span>trait rouge : ${esc(mmFr(seuil))}</span>` : ""}
        </div>
      </div>
      ${bilan ? `<p class="vide">${bilan}</p>` : ""}
    </section>`;
  }

  // ── Produits ──

  _ongletProduitsHtml(c) {
    const i = (k) => this._a("prochaine_intervention", k);
    const etat = String(this._s("prochaine_intervention") || "");
    const inactifs = ETATS_INTERVENTION_INACTIFS;
    const recommande = etat === "recommande" || etat === "recommended";
    const score = nombreOuNul(i("score"));
    const bandeau = inactifs.includes(etat) ? "" : `<section class="produit-bandeau ${recommande ? "" : "a-preparer"}">
        <div class="maintenant-icone"><ha-icon icon="mdi:flask-outline"></ha-icon></div>
        <div style="min-width:0">
          <div class="maintenant-sur">Prochain produit</div>
          <h2>${esc(i("product_name") || i("produit_nom") || "—")}</h2>
          ${i("hint") ? `<p>${esc(i("hint"))}</p>` : ""}
          <span class="puce">${esc(libelleDe(ETATS_INTERVENTION, etat))}${score !== null && score > 0 ? ` · pertinence ${nombreFr(score, 0)} %` : ""}</span>
          ${score !== null && score > 0 ? `<div class="pertinence" role="img" aria-label="Pertinence ${esc(nombreFr(score, 0))} %"><i style="width:${Math.max(0, Math.min(100, score)).toFixed(0)}%"></i></div>` : ""}
        </div>
      </section>`;
    const contraintes = Array.isArray(i("application_constraints")) && i("application_constraints").length
      ? i("application_constraints").map((x) => ({ texte: String(x.label || ""), classe: x.met ? "ok" : x.blocking ? "retient" : "" }))
      : String(i("reason") || "").split("·").map((x) => ({ texte: x.trim(), classe: "" }));
    const liste = contraintes.filter((x) => x.texte).map((x) => `<li class="${x.classe}"><ha-icon icon="${x.classe === "ok" ? "mdi:check-circle" : x.classe === "retient" ? "mdi:pause-circle" : "mdi:circle-small"}"></ha-icon><span>${esc(x.texte)}</span></li>`).join("");
    const conditions = liste || i("why_now") ? `<section class="section">
        <div class="section-tete"><h3>Les conditions</h3><p>Coche verte : c'est bon. Pause orange : c'est ce qui retient le produit.</p></div>
        ${liste ? `<ul class="liste-simple">${liste}</ul>` : ""}
        ${i("why_now") ? `<details class="pourquoi"><summary>Pourquoi maintenant ?</summary><p>${esc(i("why_now"))}</p></details>` : ""}
      </section>` : "";
    const resume = !bandeau && i("summary") ? `<section class="section"><p class="vide" style="padding-top:18px">${esc(i("summary"))}</p></section>` : "";
    const aucun = !bandeau && !i("summary") ? `<section class="section"><p class="vide" style="padding-top:18px">Aucun produit conseillé pour l'instant.</p></section>` : "";
    // Grande page : le conseil puis les fiches à gauche (leurs boutons ont besoin de largeur), le
    // carnet au milieu, les conditions à droite. Mesuré à 1 664 px : 1 136 px, contre 1 256 quand
    // le carnet prenait un couloir de 7 colonnes à côté d'une pile de trois cadres.
    // Page moyenne : les fiches ont besoin de largeur, le carnet passe à droite.
    return this._mosaique([
      [bandeau + resume + aucun, "gauche", "large"],
      [conditions, "droite", "large"],
      [this._historiqueProduitsHtml(), "milieu", "etroit"],
      [this._catalogueHtml(), "gauche", "large"],
    ]);
  }

  _historiqueProduitsHtml() {
    const historique = [...(this._a("derniere_application", "application_history") || [])].reverse();
    const boutons = `<div class="rangee-boutons">
      <button class="bouton-plein" data-dialogue="produit"><ha-icon icon="mdi:plus"></ha-icon> Déclarer un produit</button>
      ${historique.length ? `<button class="bouton-contour" data-dialogue="annuler_application">Annuler la dernière</button>` : ""}
    </div>`;
    if (!historique.length) {
      return `<section class="section"><div class="section-tete"><h3>Produits appliqués</h3></div><p class="vide">Rien n'est encore noté.</p>${boutons}</section>`;
    }
    const n = this._historiqueTout ? historique.length : 5;
    const fuseau = this._fuseau();
    const lignes = historique.slice(0, n).map((e) => {
      const j = jourDe(e.date_action || e.date, fuseau);
      const date = j ? `${deuxChiffres(j.jour)}/${deuxChiffres(j.mois)}/${j.annee}` : "";
      return `<li>
        <time>${esc(date)}</time>
        <div style="min-width:0">
          <b>${esc(e.libelle || e.produit || e.type || "—")}</b>
          <div class="meta">${[e.type, e.dose].filter(Boolean).map(esc).join(" · ")}</div>
          ${e.note ? `<button class="note-produit" data-bascule-note title="Toucher pour tout lire">${esc(e.note)}</button>` : ""}
        </div>
      </li>`;
    }).join("");
    return `<section class="section">
      <div class="section-tete"><h3>Produits appliqués · ${historique.length}</h3><p>Du plus récent au plus ancien. Sélectionner une note pour la lire en entier.</p></div>
      <ul class="historique">${lignes}</ul>
      ${historique.length > 5 ? `<div class="rangee-boutons"><button class="bouton-texte" data-action-locale="historique-tout">${this._historiqueTout ? "Réduire" : `Voir les ${historique.length - 5} plus anciennes`}</button></div>` : ""}
      ${boutons}
    </section>`;
  }

  // Les boutons n'apparaissent que si la page a reçu les fiches COMPLÈTES : sinon une
  // modification effacerait ce que le résumé du capteur ne montre pas.
  _catalogueHtml(type = null) {
    const tous = this._a("catalogue_produits", "products_summary") || [];
    const complets = Array.isArray(this._donnees?.produits) ? this._donnees.produits : [];
    const source = type && complets.length ? complets : tous;
    const produits = type
      ? source.filter((p) => String(p.type || "").trim().toLocaleLowerCase("fr") === type.toLocaleLowerCase("fr"))
      : source;
    const modifiable = Array.isArray(this._donnees?.produits) && this._estAdmin();
    const lignes = produits.map((p) => `<li>
      <b>${esc(p.nom || p.id)}</b>${type ? this._resumeProduitModeHtml(p) : `${esc([p.type, p.dose_conseillee].filter(Boolean).join(" · "))}${p.application_months_label ? `<br>${esc(p.application_months_label)}` : ""}${p.max_applications_per_year ? ` · ${esc(String(p.max_applications_per_year))} fois par an au plus` : ""}`}
      ${modifiable ? `<span class="catalogue-boutons">
        <button class="bouton-icone" data-dialogue="fiche_produit" data-produit="${esc(p.id)}" aria-label="Modifier ${esc(p.nom || p.id)}" title="Modifier la fiche"><ha-icon icon="mdi:pencil-outline"></ha-icon></button>
        <button class="bouton-icone" data-dialogue="retirer_produit" data-produit="${esc(p.id)}" aria-label="Retirer ${esc(p.nom || p.id)}" title="Retirer de la liste"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
      </span>` : ""}
    </li>`).join("");
    if (!produits.length && !modifiable) return "";
    const titre = type ? `Produits · ${type}` : "Produits enregistrés";
    return `<section class="section">
      <div class="section-tete"><h3>${esc(titre)} · ${produits.length}</h3><p>${modifiable ? "Une fiche par produit peut être modifiée ou ajoutée." : "Une fiche est disponible pour chaque produit."}</p></div>
      ${produits.length ? `<ul class="catalogue ${type ? "catalogue-mode" : ""}">${lignes}</ul>` : `<p class="vide">Aucun produit pour l'instant.</p>`}
      ${modifiable ? `<div class="rangee-boutons"><button class="bouton-contour" data-dialogue="fiche_produit" ${type ? `data-mode="${esc(type)}"` : ""}><ha-icon icon="mdi:plus"></ha-icon> Ajouter un produit</button></div>` : ""}
    </section>`;
  }

  _resumeProduitModeHtml(f) {
    const application = f.application_type === "foliaire" ? "Foliaire" : f.application_type === "sol" || f.application_type === "racinaire" ? "Racinaire" : "Non précisé";
    const arrosage = f.application_requires_watering_after
      ? `${mmFr(nombreOuNul(f.application_post_watering_mm) ?? 0)} après l'application`
      : "Aucun arrosage après";
    const pilotage = MODES_ARROSAGE_PRODUIT[f.application_irrigation_mode] || "Selon la sorte";
    const attente = nombreOuNul(f.application_irrigation_delay_minutes);
    const blocage = nombreOuNul(f.application_irrigation_block_hours);
    const temperatureMin = nombreOuNul(f.temperature_min);
    const temperatureMax = nombreOuNul(f.temperature_max);
    const temperature = temperatureMin !== null || temperatureMax !== null
      ? `${temperatureMin !== null ? `${nombreFr(temperatureMin, 1)} °C` : "—"} à ${temperatureMax !== null ? `${nombreFr(temperatureMax, 1)} °C` : "—"}`
      : "Non précisée";
    const tonte = nombreOuNul(f.delai_avant_tonte_jours);
    const maximumAnnuel = nombreOuNul(f.max_applications_per_year);
    const rappel = nombreOuNul(f.reapplication_after_days);
    const frequence = [
      maximumAnnuel !== null ? `${nombreFr(maximumAnnuel, 0)} fois/an max.` : "",
      rappel !== null ? `${nombreFr(rappel, 0)} jours avant rappel` : "",
    ].filter(Boolean).join(" · ") || "Non précisée";
    const phases = Array.isArray(f.phase_compatible) && f.phase_compatible.length ? f.phase_compatible.join(", ") : "Toutes";
    const lignes = [
      ["Application", `${application}${f.dose_conseillee ? ` · ${f.dose_conseillee}` : ""}`],
      ["Arrosage", `${arrosage} · ${pilotage}`],
      ["Attente", `${attente !== null ? `${nombreFr(attente, 0)} min` : "0 min"}${blocage ? ` · blocage ${nombreFr(blocage, 1)} h` : ""}`],
      ["Température", temperature],
      ["Tonte", tonte !== null ? `${nombreFr(tonte, 0)} jours sans tondre` : "Aucun délai précisé"],
      ["Période", f.application_months_label || "Toute l'année"],
      ["Fréquence", frequence],
      ["Phases", phases],
    ];
    return `<dl class="parametres-produit">${lignes.map(([nom, valeur]) => `<div><dt>${esc(nom)}</dt><dd>${esc(valeur)}</dd></div>`).join("")}</dl>`;
  }

  // ── Fenêtres d'action ──

  // ── La lame : la hauteur réglée sur la molette de la tondeuse ──
  // Home Assistant ne peut pas lire la molette : on la lui dit ici. Même entité que Réglages →
  // Installation → Tondeuse, une seule valeur derrière ; les bornes sont celles de la machine.

  _lameInfos() {
    const a = this._entite("hauteur_coupe_tondeuse")?.attributes || {};
    const facteur = a.unit_of_measurement === "cm" ? 1 : 0.1; // la valeur de l'entité est en mm
    const brute = nombreOuNul(this._s("hauteur_coupe_tondeuse"));
    const bornesMachine = [this._valeurEntite("hauteur_min_tondeuse_cm"), this._valeurEntite("hauteur_max_tondeuse_cm")].map((x) => (typeof x === "number" ? x : null));
    const minEntite = Number.isFinite(Number(a.min)) ? Number(a.min) * facteur : 1;
    const maxEntite = Number.isFinite(Number(a.max)) ? Number(a.max) * facteur : 15;
    return {
      facteur,
      actuelle: brute !== null ? brute * facteur : null,
      min: Math.max(minEntite, bornesMachine[0] ?? minEntite),
      max: Math.min(maxEntite, bornesMachine[1] ?? maxEntite),
      pas: (Number(a.step) || 5) * facteur,
      conseil: nombreOuNul(this._s("hauteur_tonte")),
    };
  }

  _lameSaisie(d) {
    return Number.parseFloat(String(d.valeur ?? this._lameInfos().actuelle ?? "").replace(",", "."));
  }

  _lameEffetHtml(d) {
    const i = this._lameInfos();
    const v = this._lameSaisie(d);
    if (!Number.isFinite(v) || v < i.min - 1e-9 || v > i.max + 1e-9) {
      return `<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Saisir une hauteur entre ${esc(cmFr(i.min))} et ${esc(cmFr(i.max))} : les crans de la tondeuse.</span></p>`;
    }
    let html = "";
    if (i.conseil !== null) {
      if (Math.abs(v - i.conseil) < 0.05) html += `<p>C'est le cran conseillé, ${esc(cmFr(i.conseil))}.</p>`;
      else if (v < i.conseil) html += `<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Plus bas que le conseil (${esc(cmFr(i.conseil))}).</span></p>`;
      else html += `<p>Plus haut que le conseil (${esc(cmFr(i.conseil))}).</p>`;
    }
    return `${html}<p>La hauteur d'herbe à couper se calcule depuis cette lame.</p>`;
  }

  _lameBouton(d) {
    const i = this._lameInfos();
    const v = this._lameSaisie(d);
    const valide = Number.isFinite(v) && v >= i.min - 1e-9 && v <= i.max + 1e-9;
    return { texte: Number.isFinite(v) ? `Enregistrer ${cmFr(v)}` : "Enregistrer", off: !valide || (i.actuelle !== null && Math.abs(v - i.actuelle) < 1e-9) };
  }

  _majLameDialogue() {
    const f = this._fenetre;
    const effet = f.querySelector("[data-lame-effet]");
    const bouton = f.querySelector("[data-valider]");
    if (effet) effet.innerHTML = this._lameEffetHtml(this._dialogue);
    if (bouton) {
      const { texte, off } = this._lameBouton(this._dialogue);
      bouton.textContent = texte;
      bouton.disabled = off;
    }
  }

  _lameDialogueCorps(d) {
    const i = this._lameInfos();
    const valeur = d.valeur ?? (i.actuelle !== null ? String(Math.round(i.actuelle * 100) / 100) : "");
    return `<p>Régler d'abord la molette de la tondeuse, puis reporter la même valeur ici : Home Assistant ne peut pas lire la molette.</p>
      <div class="champ"><label for="dlg-lame-cm">Hauteur de la lame</label>
        <div class="nombre-unite"><input id="dlg-lame-cm" type="number" min="${esc(i.min)}" max="${esc(i.max)}" step="${esc(i.pas)}" value="${esc(valeur)}" inputmode="decimal"><span>cm</span></div>
        <small>La tondeuse va de ${esc(cmFr(i.min))} à ${esc(cmFr(i.max))}${i.conseil !== null ? `, conseillé : ${esc(cmFr(i.conseil))}` : ""}.</small></div>
      <div class="effet-semaine" data-lame-effet aria-live="polite">${this._lameEffetHtml(d)}</div>`;
  }

  // ── Le débit d'une zone : combien d'eau elle reçoit en une heure ──

  _debitZone(numero) {
    return nombreOuNul(this._s(`debit_zone_${numero}`)) ?? 0;
  }

  _debitSaisi(d) {
    return Number.parseFloat(String(d.valeur ?? this._debitZone(d.numero)).replace(",", "."));
  }

  // Ce que la valeur saisie change, dit en durée d'arrosage pour la dose du jour (3 mm sans conseil).
  _debitEffetHtml(d) {
    const avant = this._debitZone(d.numero);
    const v = this._debitSaisi(d);
    if (!Number.isFinite(v) || v < 0) {
      return `<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Saisir un nombre positif.</span></p>`;
    }
    if (v === 0) {
      return `<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Zone pas utilisée : elle ne sera plus arrosée.</span></p>`;
    }
    const objectif = nombreOuNul(this._s("objectif")) ?? 0;
    const dose = objectif > 0 ? objectif : 3;
    // La durée du plan, pas un simple quotient : le moteur arrondit à la demi-minute, ne descend pas
    // sous 30 s et plafonne chaque zone à 3 h (`planArrosage`, comparé au moteur par un test).
    const minutes = (debit) => {
      const plan = planArrosage(dose, [{ debit }]);
      return plan ? plan.eauS / 60 : null;
    };
    const apres = minutes(v);
    const plafonne = (dose / v) * 60 > DUREE_ZONE_MAX_MIN;
    const duree = (m) => (m === null ? "—" : dureeFr(m));
    let html = `<p>Pour ${esc(mmFr(dose))} d'eau, cette zone arrosera <b>${esc(duree(apres))}</b>${avant > 0 ? ` (avant : ${esc(duree(minutes(avant)))})` : ""}.</p>`;
    if (plafonne) {
      html += `<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Le plan plafonne chaque zone à ${esc(dureeFr(DUREE_ZONE_MAX_MIN))} : la dose entière ne passerait pas en une fois.</span></p>`;
    }
    if (avant > 0 && Math.abs(v - avant) / avant > 0.3) {
      html += `<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Le débit change de plus de 30 %. Vérifier la mesure : elle fixe toutes les durées de cette zone.</span></p>`;
    }
    return html;
  }

  // Le petit calcul d'un test plus court qu'une heure : l'eau recueillie ramenée à une heure.
  _debitCalculHtml(d) {
    const haut = Number.parseFloat(String(d.haut ?? "").replace(",", "."));
    const duree = Number.parseFloat(d.duree) || 60;
    if (!(haut > 0)) return `<p class="note">Renseigner la hauteur d'eau mesurée.</p>`;
    const debit = Math.round(((haut * 60) / duree) * 10) / 10;
    return `<p>Soit <b>${esc(nombreFr(debit, 1))} mm par heure</b>.</p>
      <div><button type="button" class="petit-bouton" data-debit-utiliser="${debit}">Utiliser ce débit</button></div>`;
  }

  // Le texte du bouton de validation, et s'il peut partir.
  _debitBouton(d) {
    const v = this._debitSaisi(d);
    const valide = Number.isFinite(v) && v >= 0 && v <= this._debitMax(d.numero);
    const inchange = v === this._debitZone(d.numero);
    return { texte: Number.isFinite(v) && v > 0 ? `Enregistrer ${nombreFr(v, 1)} mm/h` : "Enregistrer : zone pas utilisée", off: !valide || inchange };
  }

  _debitMax(numero) {
    const max = Number(this._entite(`debit_zone_${numero}`)?.attributes?.max);
    return Number.isFinite(max) && max > 0 ? max : 60;
  }

  // Seules les parties qui changent sont redessinées : le champ garde son curseur.
  _majDebitDialogue() {
    const d = this._dialogue;
    const f = this._fenetre;
    const effet = f.querySelector("[data-debit-effet]");
    const calcul = f.querySelector("[data-debit-calcul]");
    const bouton = f.querySelector("[data-valider]");
    if (effet) effet.innerHTML = this._debitEffetHtml(d);
    if (calcul) calcul.innerHTML = this._debitCalculHtml(d);
    if (bouton) {
      const { texte, off } = this._debitBouton(d);
      bouton.textContent = texte;
      bouton.disabled = off;
    }
  }

  _debitDialogueCorps(d) {
    const valeur = d.valeur ?? String(this._debitZone(d.numero));
    return `<p>Combien d'eau cette zone reçoit en une heure. C'est ce qui donne la durée de chaque arrosage.</p>
      <div class="champ"><label for="dlg-debit">Débit de la zone</label>
        <div class="nombre-unite"><input id="dlg-debit" type="number" min="0" max="${this._debitMax(d.numero)}" step="0.5" value="${esc(valeur)}" inputmode="decimal"><span>mm par heure</span></div>
        <small>0 = zone pas utilisée.</small></div>
      <details class="pourquoi"><summary>Je ne l'ai pas encore mesuré</summary>
        <ol class="pas-liste"><li>Poser un verre à fond plat au milieu de la zone.</li><li>Arroser pendant la durée du test.</li><li>Mesurer la hauteur d'eau dans le verre.</li></ol>
        <div class="deux">
          <div class="champ"><label for="dlg-debit-duree">Durée du test</label>
            <select id="dlg-debit-duree">${[["10", "10 min"], ["30", "30 min"], ["60", "1 heure"]].map(([v, n]) => `<option value="${v}" ${v === String(d.duree) ? "selected" : ""}>${n}</option>`).join("")}</select>
            <small>Plus le test est long, plus la mesure est juste.</small></div>
          <div class="champ"><label for="dlg-debit-haut">Eau dans le verre (mm)</label>
            <input id="dlg-debit-haut" type="number" min="0" step="0.5" value="${esc(d.haut || "")}" inputmode="decimal"></div>
        </div>
        <div data-debit-calcul>${this._debitCalculHtml(d)}</div>
      </details>
      <div class="effet-semaine" data-debit-effet aria-live="polite">${this._debitEffetHtml(d)}</div>`;
  }

  // Ce que l'arrosage demandé ajoute à l'eau de la semaine : les deux mêmes chiffres que la carte
  // « L'eau de la semaine ». On ne dit que l'arithmétique et le dépassement, jamais ce que le moteur en
  // ferait. Hors de la phase Normal, le plafond n'est qu'un repère : aucun dépassement n'est signalé.
  _semaineDialogueHtml(mm) {
    const utilise = nombreOuNul(this._a("reserve", "arrosage_recent_7j"));
    const plafond = nombreOuNul(this._a("fenetre_optimale", "weekly_guardrail_mm_max"));
    if (utilise === null || plafond === null || plafond <= 0 || !Number.isFinite(mm)) return "";
    const nouveau = utilise + mm;
    const informatif = this._budgetEstInformatifSeul();
    const depasse = !informatif && nouveau > plafond;
    return `<div class="effet-semaine">
      <p>Eau de la semaine : ${esc(mmFr(utilise))} → <b>${esc(mmFr(nouveau))}</b> sur ${esc(mmFr(plafond))} (${informatif ? "repère" : "limite"}).</p>
      <div class="budget-rail" role="img" aria-label="${esc(`Avec cet arrosage : ${mmFr(nouveau)} sur ${mmFr(plafond)}`)}"><i style="width:${Math.min(100, (nouveau / plafond) * 100).toFixed(1)}%;background:${depasse ? "var(--gz-rouge)" : "var(--gz-eau)"}"></i></div>
      ${depasse ? `<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Cela dépasse la limite de la semaine (${esc(mmFr(plafond))}).</span></p>` : ""}
    </div>`;
  }

  _ouvrirDialogue(nom, { produit = null, entree = null, mode = null, numero = null } = {}) {
    const objectif = nombreOuNul(this._s("objectif")) ?? 0;
    const etat = { nom };
    if (nom === "entree") {
      const ligne = this._sourceMeteo(entree);
      if (!ligne) return;
      Object.assign(etat, { cle: ligne.cle, choix: ligne.entity_id || "", recherche: "" });
    }
    if (nom === "arroser") etat.mm = objectif > 0 ? objectif : 3;
    if (nom === "lame") {
      // Sans l'entité de la lame (page périmée), rien à écrire.
      if (!this._donnees?.entites?.hauteur_coupe_tondeuse) return;
      etat.valeur = null;
    }
    if (nom === "debit") {
      // Une zone qui n'existe pas (page périmée) ne s'ouvre pas : on écrirait une entité inconnue.
      if (!numero || !this._donnees?.entites?.[`debit_zone_${numero}`]) return;
      Object.assign(etat, { numero: String(numero), duree: "60", haut: "" });
    }
    if (nom === "produit" && produit) etat.produit = produit;
    if (nom === "mode") {
      const options = this._entite("mode")?.attributes?.options || Object.keys(MODES);
      etat.choix = mode && options.includes(mode) ? mode : this._s("mode") || "Normal";
      etat.direct = Boolean(mode && options.includes(mode));
    }
    if (nom === "fiche_produit" || nom === "retirer_produit") {
      const fiche = produit ? this._ficheProduit(produit) : null;
      // Une fiche introuvable ne s'édite pas : on la réécrirait à moitié.
      if (produit && !fiche) {
        this._afficherToast("Cette fiche n'est plus là. Recharge la page.", true);
        return;
      }
      etat.id = produit;
      etat.fiche = fiche ? structuredClone(fiche) : (mode ? { type: mode } : {});
    }
    this._dialogue = etat;
    this._fenetre.innerHTML = this._dialogueHtml();
    if (!this._fenetre.open) this._fenetre.showModal();
    // Le choix en cours plutôt que la recherche : sur téléphone, le clavier cacherait la liste.
    const premier = nom === "entree"
      ? this._fenetre.querySelector('[data-dlg="entite"]:checked') || this._fenetre.querySelector('[data-dlg="entite"]')
      : this._fenetre.querySelector("input:not([type=hidden]), select, [data-valider]");
    premier?.focus();
  }

  _fermerDialogue() {
    if (this._fenetre.open) this._fenetre.close();
    this._dialogue = null;
  }

  _redessinerDialogue() {
    if (!this._dialogue) return;
    const focus = this._fenetre.querySelector(":focus");
    const cle = focus?.dataset?.dlg || focus?.id;
    this._fenetre.innerHTML = this._dialogueHtml();
    if (cle) this._fenetre.querySelector(`[data-dlg="${cle}"], #${CSS.escape(cle)}`)?.focus();
  }

  _dialogueHtml() {
    const d = this._dialogue;
    if (!d) return "";
    const c = this._contexte();
    const aujourdhui = isoDuJour(c.maintenant);
    const champDate = (libelle = "Quand ?") => `<div class="champ"><label for="dlg-date">${libelle}</label><input id="dlg-date" type="date" value="${aujourdhui}" max="${aujourdhui}"></div>`;
    const cadre = ({ icone, genre = "", titre, corps, bouton, genreBouton = "", annuler = "Annuler", occupe = false }) => `
      <form method="dialog" data-formulaire="${d.nom}">
        <div class="dialogue-tete"><span class="action-icone ${genre}"><ha-icon icon="${icone}"></ha-icon></span><h2 id="titre-dialogue">${esc(titre)}</h2>
          <button type="button" class="bouton-rond" data-fermer aria-label="Fermer"><ha-icon icon="mdi:close"></ha-icon></button></div>
        <div class="dialogue-corps">${corps}</div>
        <div class="dialogue-pied">
          <button type="button" class="bouton-contour" data-fermer>${annuler}</button>
          <button type="button" class="bouton-plein ${genreBouton}" data-valider ${occupe ? "disabled" : ""}>${bouton}</button>
        </div>
      </form>`;

    if (d.nom === "arroser") {
      const objectif = nombreOuNul(this._s("objectif")) ?? 0;
      const reserve = nombreOuNul(this._a("reserve", "reserve_actuelle_mm") ?? this._s("reserve"));
      const utile = nombreOuNul(this._a("reserve", "reserve_utile_mm"));
      const motif = this._a("prochain_arrosage", "block_reason_label");
      const heure = partiesLocales(new Date(), this._fuseau()).minute;
      const raccourcis = [...new Set([objectif > 0 ? objectif : null, 2, 5, 8].filter((v) => v !== null))];
      const corps = `
        <p>L'arrosage part tout de suite, zone après zone. Il compte dans la réserve du sol.</p>
        <div class="champ"><span>Combien d'eau ?</span>
          <div class="dose">
            <button type="button" class="pas-btn" data-dlg="dose-moins" aria-label="Moins" ${d.mm <= 0.5 ? "disabled" : ""}><ha-icon icon="mdi:minus"></ha-icon></button>
            <output data-dose>${esc(mmFr(d.mm))}</output>
            <button type="button" class="pas-btn" data-dlg="dose-plus" aria-label="Plus" ${d.mm >= 30 ? "disabled" : ""}><ha-icon icon="mdi:plus"></ha-icon></button>
          </div>
          <div class="raccourcis">${raccourcis.map((v) => `<button type="button" class="petit-bouton" data-dlg="dose-${v}" data-mm="${v}" aria-pressed="${v === d.mm}">${v === objectif ? "Conseillé : " : ""}${esc(mmFr(v))}</button>`).join("")}</div>
        </div>
        <div class="plan-zones">${this._planZonesHtml(d.mm)}</div>
        ${reserve !== null && utile !== null ? `<p>Réserve du sol : ${esc(mmFr(reserve))} → <b>${esc(mmFr(Math.min(reserve + d.mm, utile)))}</b> sur ${esc(mmFr(utile))}.</p>` : ""}
        ${this._semaineDialogueHtml(d.mm)}
        ${motif ? `<p class="note alerte"><ha-icon icon="mdi:information-outline"></ha-icon><span>L'arrosage automatique attend en ce moment (${esc(minuscule(premierePhrase(motif)))}). Un arrosage lancé ici passe outre.</span></p>` : ""}
        ${heure >= 10 * 60 && heure < 18 * 60 ? `<p class="note alerte"><ha-icon icon="mdi:weather-sunny-alert"></ha-icon><span>En plein soleil, une partie de l'eau s'évapore. Le petit matin est plus efficace.</span></p>` : ""}`;
      return cadre({ icone: "mdi:sprinkler-variant", genre: "eau", titre: "Arroser maintenant", corps, bouton: `Arroser ${esc(mmFr(d.mm))}`, genreBouton: "eau" });
    }

    if (d.nom === "lame") {
      const { texte, off } = this._lameBouton(d);
      return cadre({ icone: "mdi:content-cut", titre: "Hauteur de la lame", corps: this._lameDialogueCorps(d), bouton: texte, occupe: off });
    }

    if (d.nom === "debit") {
      const z = this._zones().find((x) => String(x.numero) === d.numero);
      const { texte, off } = this._debitBouton(d);
      return cadre({
        icone: "mdi:water-pump", genre: "eau", titre: z ? `Débit : ${z.nom}` : `Débit de la zone ${d.numero}`,
        corps: this._debitDialogueCorps(d), bouton: texte, occupe: off,
      });
    }

    if (d.nom === "arrose_main") {
      const corps = `
        <p>Un arrosage réalisé hors de Gazon Intelligent (tuyau, arrosoir) peut être noté ici afin que cette eau soit comptabilisée.</p>
        ${champDate()}
        <div class="champ"><label for="dlg-mm">Combien de millimètres ?</label><input id="dlg-mm" type="number" min="0" max="30" step="0.5" value="5" inputmode="decimal">
          <small>Un verre à fond plat posé dans la zone permet de mesurer ce débit.</small></div>`;
      return cadre({ icone: "mdi:watering-can-outline", genre: "eau", titre: "Déclarer un arrosage manuel", corps, bouton: "Noter l'arrosage", genreBouton: "eau" });
    }

    if (d.nom === "tondu") {
      const lame = nombreOuNul(this._s("hauteur_coupe_tondeuse"));
      const corps = `
        <p>La hauteur de l'herbe repart de la lame à partir de cette tonte.</p>
        ${champDate()}
        <div class="champ"><label for="dlg-lame">Hauteur de la lame (mm), si elle a changé</label><input id="dlg-lame" type="number" min="10" max="120" step="5" placeholder="${lame !== null ? esc(nombreFr(lame, 0)) : ""}" inputmode="numeric">
          <small>Laisser vide si la lame n'a pas été réglée${lame !== null ? ` (${esc(nombreFr(lame, 0))} mm)` : ""}.</small></div>`;
      return cadre({ icone: "mdi:robot-mower-outline", titre: "Déclarer une tonte", corps, bouton: "Noter la tonte" });
    }

    if (d.nom === "produit") {
      const produits = this._a("catalogue_produits", "products_summary") || [];
      if (!produits.length) {
        return cadre({ icone: "mdi:flask-outline", titre: "Déclarer un produit", bouton: "Fermer",
          corps: "<p>Aucun produit n'est encore enregistré. Ajouter d'abord sa fiche dans l'onglet Produits (« Ajouter un produit »).</p>" });
      }
      const choisi = d.produit || produits[0]?.id;
      const fiche = produits.find((p) => p.id === choisi) || produits[0];
      const corps = `
        <div class="champ"><label for="dlg-produit">Quel produit ?</label>
          <select id="dlg-produit" data-dlg="produit">${produits.map((p) => `<option value="${esc(p.id)}" ${p.id === fiche.id ? "selected" : ""}>${esc(p.nom || p.id)}</option>`).join("")}</select>
          <small>${esc([fiche.type, fiche.dose_conseillee ? `dose conseillée ${fiche.dose_conseillee}` : "", fiche.application_requires_watering_after ? "demande un arrosage après" : ""].filter(Boolean).join(" · "))}</small></div>
        ${champDate()}
        <div class="champ"><label for="dlg-note">Une note ? (facultatif)</label><textarea id="dlg-note" rows="3" placeholder="Par exemple : dose réelle, surface, météo…"></textarea></div>`;
      return cadre({ icone: "mdi:flask-outline", titre: "Déclarer un produit", corps, bouton: "Noter le produit" });
    }

    if (d.nom === "annuler_application") {
      const historique = this._a("derniere_application", "application_history") || [];
      const dernier = historique[historique.length - 1];
      const j = dernier ? jourDe(dernier.date_action || dernier.date, this._fuseau()) : null;
      const corps = dernier
        ? `<p>Ceci retire la dernière application notée : <b>${esc(dernier.libelle || dernier.produit || dernier.type)}</b>${j ? `, du ${esc(dateHumaine(isoDuJour(j), c.maintenant, this._fuseau()))}` : ""}.</p><p>À utiliser en cas d'erreur de saisie.</p>`
        : "<p>Il n'y a rien à annuler.</p>";
      return cadre({ icone: "mdi:delete-outline", genre: "danger", titre: "Annuler la dernière application", corps, bouton: "Oui, l'annuler", genreBouton: "danger" });
    }

    if (d.nom === "mode") {
      const options = this._entite("mode")?.attributes?.options || Object.keys(MODES);
      const actuel = this._s("mode");
      const avertissements = [];
      if (d.choix === "Normal" && actuel && actuel !== "Normal") avertissements.push("Revenir au mode Normal efface le suivi en cours (semis, traitement…).");
      if (d.choix === "Normal" && this._verrouSecuriteActif()) avertissements.push("Le verrou de sécurité de l'arrosage restera posé : il se lève séparément, après vérification des vannes.");
      if (d.choix === "Semis") avertissements.push("À choisir une fois le travail complet du sol terminé et les graines au sol : un arrosage des graines peut partir dès l'ouverture de leur fenêtre.");
      if (d.choix === "Sursemis") avertissements.push("À choisir une fois la scarification terminée et les graines au sol : un arrosage des graines peut partir dès l'ouverture de leur fenêtre.");
      if (d.choix === "Scarification") avertissements.push("Ce mode note une scarification seule. Il ne lance aucun programme de Semis ou de Sursemis.");
      if (d.direct) {
        const produit = ["Traitement", "Fertilisation", "Biostimulant", "Agent Mouillant", "Scarification"].includes(d.choix);
        const corps = `
          <div class="mode-raccourci actif mode-confirmation">
            <ha-icon icon="${esc(ICONES_MODES[d.choix] || "mdi:grass")}"></ha-icon>
            <span class="mode-raccourci-texte"><b>${esc(d.choix)}</b><small>${esc(MODES[d.choix] || "")}</small></span>
          </div>
          ${produit ? `<p>Pour enregistrer aussi le produit utilisé, passer plutôt par « Déclarer un produit ».</p>` : ""}
          ${avertissements.map((t) => `<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${esc(t)}</span></p>`).join("")}`;
        return cadre({ icone: ICONES_MODES[d.choix] || "mdi:swap-horizontal", titre: `Passer en mode ${d.choix}`, corps,
          bouton: `Confirmer le mode ${d.choix}` });
      }
      const corps = `
        <p>Le mode indique à Gazon Intelligent ce qui arrive au gazon. Pour une application, utiliser de préférence « Déclarer un produit » afin de la noter en même temps.</p>
        <div class="choix-modes" role="radiogroup">${options.map((m) => `<label class="choix-mode"><input type="radio" name="mode" value="${esc(m)}" data-dlg="mode" ${m === d.choix ? "checked" : ""}><span><b>${esc(m)}${m === actuel ? " · en ce moment" : ""}</b><small>${esc(MODES[m] || "")}</small></span></label>`).join("")}</div>
        ${avertissements.map((t) => `<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${esc(t)}</span></p>`).join("")}`;
      return cadre({ icone: "mdi:swap-horizontal", titre: "Changer de mode", corps, bouton: d.choix === actuel ? "Garder ce mode" : `Passer en ${esc(d.choix)}` });
    }

    if (d.nom === "normal") {
      const avertissement = this._verrouSecuriteActif()
        ? `<p class="note alerte"><ha-icon icon="mdi:shield-alert-outline"></ha-icon><span>Le verrou de sécurité restera posé. Il se lève séparément après avoir vérifié les vannes.</span></p>`
        : "";
      const corps = `<p>Le gazon est en mode <b>${esc(this._s("mode") || "—")}</b>. Revenir au mode Normal efface ce suivi : les arrosages et la tonte reprennent le rythme de tous les jours.</p>${avertissement}`;
      return cadre({ icone: "mdi:backup-restore", genre: "danger", titre: "Revenir au mode Normal", corps, bouton: "Revenir au mode Normal", genreBouton: "danger" });
    }

    if (d.nom === "deverrouiller") {
      const corps = `<p>Cette action doit être utilisée seulement après avoir vérifié physiquement que toutes les vannes sont fermées et que la pompe est arrêtée.</p>
        <p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>La levée sera refusée si une zone est encore active. Le mode du gazon et le suivi Semis ou Sursemis sont conservés.</span></p>`;
      return cadre({ icone: "mdi:shield-check-outline", genre: "danger", titre: "Lever le verrou de sécurité", corps, bouton: "Confirmer la vérification et lever le verrou", genreBouton: "danger" });
    }

    if (d.nom === "reserve") {
      const actuelle = nombreOuNul(this._a("reserve", "reserve_stock_mm") ?? this._s("reserve"));
      const corps = `
        <p>Après une mesure dans le sol (au tournevis ou à la sonde), donne la vraie quantité d'eau. Le calcul repart de là.</p>
        <div class="champ"><label for="dlg-reserve">Eau dans le sol (mm)</label><input id="dlg-reserve" type="number" min="0" max="100" step="0.1" value="${actuelle !== null ? actuelle : 10}" inputmode="decimal">
          <small>En ce moment, le calcul dit ${actuelle !== null ? esc(mmFr(actuelle)) : "—"}.</small></div>
        <label class="case"><input id="dlg-figer" type="checkbox" checked><span>Garder cette valeur jusqu'à minuit
          <small>Coché, la réserve ne bouge plus aujourd'hui. Décoché, le calcul de la journée continue à partir de la valeur saisie.</small></span></label>`;
      return cadre({ icone: "mdi:cup-water", titre: "Recaler la réserve du sol", corps, bouton: "Recaler" });
    }

    if (d.nom === "fiche_produit") {
      return cadre({
        icone: d.id ? "mdi:pencil-outline" : "mdi:flask-plus-outline",
        titre: d.id ? `Modifier « ${d.fiche.nom || d.id} »` : "Ajouter un produit",
        corps: this._ficheProduitHtml(d),
        bouton: d.id ? "Enregistrer la fiche" : "Ajouter le produit",
      });
    }

    if (d.nom === "retirer_produit") {
      const corps = `<p>Retirer <b>${esc(d.fiche.nom || d.id)}</b> de la liste ?</p>
        <p>Les applications déjà notées restent dans le carnet. Pour réutiliser ce produit, une nouvelle fiche devra être créée.</p>`;
      return cadre({ icone: "mdi:delete-outline", genre: "danger", titre: "Retirer un produit", corps, bouton: "Oui, le retirer", genreBouton: "danger" });
    }

    if (d.nom === "entree") {
      const ligne = this._sourceMeteo(d.cle);
      if (!ligne) return "";
      const actuelle = ligne.entity_id || "";
      // Le refus en tête : en bas, il restait sous la liste, hors de vue.
      const corps = `
        ${d.erreur ? `<p class="note alerte" role="alert" data-erreur-entree><ha-icon icon="mdi:alert-circle-outline"></ha-icon><span>Pas enregistré : ${esc(d.erreur)}</span></p>` : ""}
        <p>${esc(ligne.apporte)} Sans elle : ${esc(minuscule(ligne.sans_elle))}</p>
        ${d.cle === "capteur_rosee" ? `<p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>Un point de rosée est une température : branché ici, il ferait croire l'herbe toujours mouillée. Il n'est pas proposé.</span></p>` : ""}
        <div class="champ"><label for="dlg-recherche">Quelle entité ?</label>
          <input id="dlg-recherche" type="search" placeholder="Chercher par nom" value="${esc(d.recherche || "")}" autocomplete="off">
          <small>${esc(this._unitesAttendues(ligne))} Seules celles que l'intégration sait lire sont proposées.</small></div>
        <div class="choix-modes choix-entites" role="radiogroup" aria-label="${esc(ligne.titre)}" data-liste-entites>${this._choixEntitesHtml(d, ligne)}</div>
        <p class="note"><ha-icon icon="mdi:restart"></ha-icon><span>Le changement vaut dès le calcul suivant, et recharge souvent l'intégration : ses capteurs disparaissent alors quelques secondes. Jamais pendant un arrosage.</span></p>`;
      return cadre({
        icone: actuelle ? "mdi:swap-horizontal" : "mdi:power-plug-outline",
        titre: `${actuelle ? "Changer" : "Brancher"} : ${ligne.titre}`,
        corps,
        bouton: this._libelleEntree(d, actuelle),
        occupe: Boolean(d.enCours) || d.choix === actuelle,
      });
    }

    if (d.nom === "conseil_ia") {
      const telephones = (this._donnees?.notifications?.cibles || []).length > 0;
      const corps = `
        <p>L'IA lit l'état du gazon (phase, arrosages, réserve, météo, tonte) et répond. Elle ne lance aucune action. Chaque question compte auprès du fournisseur d'IA configuré.</p>
        <div class="champ"><label for="dlg-question">Question</label>
          <textarea id="dlg-question" rows="3" maxlength="1000" placeholder="Laisser vide pour obtenir un point sur la journée.">${esc(d.question || "")}</textarea>
          <div class="raccourcis questions">${QUESTIONS_IA.map((q, i) => `<button type="button" class="petit-bouton" data-dlg="question-${i}" data-question="${esc(q)}">${esc(q)}</button>`).join("")}</div></div>
        ${telephones ? `<label class="case"><input id="dlg-notifier" type="checkbox" ${d.notifier ? "checked" : ""}><span>Envoyer aussi la réponse aux appareils configurés</span></label>` : ""}
        ${d.enCours ? `<p class="note"><ha-icon icon="mdi:timer-sand"></ha-icon><span>L'IA réfléchit… Cela prend quelques secondes.</span></p>` : ""}
        ${d.erreur ? `<p class="note alerte" role="alert"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><span>Ça n'a pas marché : ${esc(d.erreur)}</span></p>` : ""}
        ${d.reponse ? `<div class="reponse-ia" aria-live="polite"><small>${d.questionPosee ? `« ${esc(d.questionPosee)} »` : "Le point sur la journée"}</small>${String(d.reponse).split(/\n+/).filter((l) => l.trim()).map((l) => `<p>${esc(l)}</p>`).join("")}${
          d.envoi === "ok" ? `<small>Réponse envoyée aux appareils configurés.</small>` : d.envoi === "echec" ? `<small>La réponse n'a pu être envoyée à aucun appareil.</small>` : ""}</div>` : ""}`;
      return cadre({
        icone: "mdi:robot-outline", titre: "Demander conseil à l'IA", corps, annuler: "Fermer", occupe: d.enCours,
        bouton: d.enCours ? "Un instant…" : d.reponse ? "Demander à nouveau" : "Demander",
      });
    }

    if (d.nom === "auto" || d.nom === "coordination") {
      const cle = d.nom === "auto" ? "arrosage_automatique" : "coordination_tondeuse";
      const allume = this._valeurEntiteReelle(cle) === true;
      const textes = d.nom === "auto"
        ? { titre: `${allume ? "Couper" : "Allumer"} l'arrosage automatique`, icone: "mdi:autorenew",
          corps: allume ? "Gazon Intelligent ne lancera plus d'arrosage tout seul. Les recommandations continueront d'indiquer quand arroser." : "Gazon Intelligent pourra de nouveau lancer l'arrosage tout seul, quand le gazon en a besoin." }
        : { titre: `${allume ? "Ne plus attendre" : "Attendre"} la tondeuse`, icone: "mdi:robot-mower",
          corps: allume ? "L'arrosage ne regardera plus si la tondeuse est dehors." : "Les vannes resteront fermées tant que la tondeuse travaille ou rentre à sa base." };
      return cadre({ icone: textes.icone, titre: textes.titre, corps: `<p>${esc(textes.corps)}</p>`, bouton: allume ? "Couper" : "Allumer", genreBouton: allume ? "danger" : "" });
    }
    return "";
  }

  // Ce que le moteur fera de cette dose : les mêmes durées arrondies, et le découpage DU JOUR.
  _planZonesHtml(mm) {
    const zones = this._zonesAvecDebit();
    if (!zones.length) return `<p class="vide">Aucune zone n'a de débit réglé : rien ne peut partir.</p>`;
    const { passages, pauseS } = this._decoupageDuJour();
    const plan = planArrosage(mm, zones, passages, pauseS);
    if (!plan) return "";
    const fin = partiesLocales(new Date(Date.now() + plan.totalS * 1000), this._fuseau()).minute;
    const sansDebit = this._zones().filter((z) => !zones.some((x) => x.switch === z.switch)).map((z) => z.nom);
    return `${this._derouleHtml(plan, { depart: "tout de suite", fin: `fin vers ${heureFr(fin)}`, compact: true })}
      ${sansDebit.length ? `<p class="vide">Pas arrosée${sansDebit.length > 1 ? "s" : ""} (aucun débit réglé) : ${esc(sansDebit.join(", "))}.</p>` : ""}`;
  }

  async _validerDialogue() {
    const d = this._dialogue;
    if (!d) return;
    const f = this._fenetre;
    const val = (id) => f.querySelector(`#${id}`)?.value ?? "";
    const dateService = () => {
      const v = val("dlg-date");
      const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return m ? `${m[3]}/${m[2]}/${m[1]}` : undefined;
    };
    const entites = this._donnees.entites || {};
    if (d.nom === "conseil_ia") {
      await this._demanderConseil(d, f);
      return;
    }
    if (d.nom === "entree") {
      await this._changerEntree(d);
      return;
    }
    let appel = null;
    let message = "";
    if (d.nom === "arroser") {
      appel = ["gazon_intelligent", "start_manual_irrigation", { entity_id: entites.objectif, objectif_mm: d.mm }];
      message = `Arrosage de ${mmFr(d.mm)} lancé.`;
    } else if (d.nom === "lame") {
      const i = this._lameInfos();
      const v = Number.parseFloat(val("dlg-lame-cm").replace(",", "."));
      const entityId = entites.hauteur_coupe_tondeuse;
      if (!entityId || !Number.isFinite(v) || v < i.min - 1e-9 || v > i.max + 1e-9) {
        this._afficherToast(`Saisir une hauteur entre ${cmFr(i.min)} et ${cmFr(i.max)}.`, true);
        return;
      }
      appel = ["number", "set_value", { entity_id: entityId, value: Math.round((v / i.facteur) * 100) / 100 }];
      message = `Lame enregistrée à ${cmFr(v)}.`;
    } else if (d.nom === "debit") {
      const v = Number.parseFloat(val("dlg-debit").replace(",", "."));
      const entityId = entites[`debit_zone_${d.numero}`];
      if (!entityId || !Number.isFinite(v) || v < 0 || v > this._debitMax(d.numero)) {
        this._afficherToast(`Saisir un débit entre 0 et ${nombreFr(this._debitMax(d.numero), 0)} mm/h.`, true);
        return;
      }
      appel = ["number", "set_value", { entity_id: entityId, value: v }];
      message = v > 0 ? `Débit de la zone ${d.numero} enregistré : ${nombreFr(v, 1)} mm/h.` : `La zone ${d.numero} n'est plus arrosée.`;
    } else if (d.nom === "arrose_main") {
      const mm = Number.parseFloat(val("dlg-mm"));
      if (!Number.isFinite(mm) || mm < 0 || mm > 30) {
        this._afficherToast("Sélectionner une quantité entre 0 et 30 mm.", true);
        return;
      }
      appel = ["gazon_intelligent", "declare_watering", { entity_id: entites.objectif, objectif_mm: mm, ...(dateService() ? { date_action: dateService() } : {}) }];
      message = `Arrosage de ${mmFr(mm)} noté.`;
    } else if (d.nom === "tondu") {
      const lame = Number.parseFloat(val("dlg-lame"));
      if (val("dlg-lame") !== "" && (!Number.isFinite(lame) || lame < 10 || lame > 120)) {
        this._afficherToast("La lame se règle entre 10 et 120 mm.", true);
        return;
      }
      appel = ["gazon_intelligent", "declare_mowing", {
        entity_id: entites.tonte_autorisee,
        ...(dateService() ? { date_action: dateService() } : {}),
        ...(Number.isFinite(lame) ? { hauteur_coupe_mm: lame } : {}),
      }];
      message = "Tonte notée.";
    } else if (d.nom === "produit") {
      const produits = this._a("catalogue_produits", "products_summary") || [];
      const fiche = produits.find((p) => p.id === val("dlg-produit"));
      if (!fiche) {
        this._fermerDialogue();
        return;
      }
      const note = val("dlg-note").trim();
      appel = ["gazon_intelligent", "declare_intervention", {
        entity_id: entites.prochaine_intervention, intervention: fiche.type, produit_id: fiche.id,
        ...(dateService() ? { date_action: dateService() } : {}), ...(note ? { note } : {}),
      }];
      message = `${fiche.nom || fiche.id} noté.`;
    } else if (d.nom === "annuler_application") {
      if (!(this._a("derniere_application", "application_history") || []).length) {
        this._fermerDialogue();
        return;
      }
      appel = ["gazon_intelligent", "remove_last_application", { entity_id: entites.prochaine_intervention }];
      message = "Dernière application annulée.";
    } else if (d.nom === "mode") {
      if (d.choix === this._s("mode")) {
        this._fermerDialogue();
        return;
      }
      appel = ["select", "select_option", { entity_id: entites.mode, option: d.choix }];
      message = `Le gazon passe en mode ${d.choix}.`;
    } else if (d.nom === "normal") {
      appel = ["gazon_intelligent", "reset_mode", { entity_id: entites.phase }];
      message = "Retour au mode Normal.";
    } else if (d.nom === "deverrouiller") {
      appel = ["gazon_intelligent", "clear_irrigation_safety_lock", { entity_id: entites.blocage_arrosage }];
      message = "Verrou de sécurité levé.";
    } else if (d.nom === "reserve") {
      const mm = Number.parseFloat(val("dlg-reserve"));
      if (!Number.isFinite(mm) || mm < 0 || mm > 100) {
        this._afficherToast("Sélectionner une valeur entre 0 et 100 mm.", true);
        return;
      }
      appel = ["gazon_intelligent", "recalibrate_reserve", { entity_id: entites.reserve, reserve_mm: mm, figer_la_journee: f.querySelector("#dlg-figer")?.checked !== false }];
      message = `Réserve recalée à ${mmFr(mm)}.`;
    } else if (d.nom === "fiche_produit") {
      const lu = this._lireFicheProduit(f, d);
      if (lu.erreur) {
        this._afficherToast(lu.erreur, true);
        return;
      }
      appel = ["gazon_intelligent", "register_product", { entity_id: entites.catalogue_produits, ...lu.donnees }];
      message = d.id ? `Fiche de ${lu.donnees.nom} enregistrée.` : `${lu.donnees.nom} ajouté aux produits.`;
    } else if (d.nom === "retirer_produit") {
      appel = ["gazon_intelligent", "remove_product", { entity_id: entites.catalogue_produits, product_id: d.id }];
      message = `${d.fiche.nom || d.id} retiré des produits.`;
    } else if (d.nom === "auto" || d.nom === "coordination") {
      const cle = d.nom === "auto" ? "arrosage_automatique" : "coordination_tondeuse";
      const allume = this._valeurEntiteReelle(cle) === true;
      appel = ["switch", allume ? "turn_off" : "turn_on", { entity_id: entites[cle] }];
      message = d.nom === "auto" ? `Arrosage automatique ${allume ? "coupé" : "allumé"}.` : `Attente de la tondeuse ${allume ? "coupée" : "allumée"}.`;
    }
    if (!appel) {
      this._fermerDialogue();
      return;
    }
    const bouton = f.querySelector("[data-valider]");
    if (bouton) {
      bouton.disabled = true;
      bouton.textContent = "Un instant…";
    }
    const ok = await this._service(...appel, message);
    if (ok && (d.nom === "fiche_produit" || d.nom === "retirer_produit")) await this._rechargerProduits();
    if (ok) this._fermerDialogue();
    else if (bouton) {
      bouton.disabled = false;
      this._redessinerDialogue();
    }
  }

  // La réponse de l'IA s'affiche dans la fenêtre : l'action rend son texte (`return_response`).
  async _demanderConseil(d, f) {
    if (d.enCours) return;
    if (!this._estAdmin()) {
      this._afficherToast("Seul un administrateur peut faire ça.", true);
      return;
    }
    d.question = f.querySelector("#dlg-question")?.value?.trim() ?? "";
    d.notifier = f.querySelector("#dlg-notifier")?.checked === true;
    d.enCours = true;
    d.erreur = null;
    this._redessinerDialogue();
    try {
      const retour = await this._hass.callWS({
        type: "call_service",
        domain: "gazon_intelligent",
        service: "ask_ai",
        service_data: {
          entity_id: (this._donnees.entites || {}).assistant,
          ...(d.question ? { question: d.question } : {}),
          notifier: d.notifier,
        },
        return_response: true,
      });
      if (this._dialogue !== d) return;
      const reponse = retour?.response || {};
      d.reponse = String(reponse.reponse || "").trim() || "L'IA n'a rien répondu.";
      d.questionPosee = d.question;
      // Dit DANS la fenêtre : un toast passerait sous elle, qui reste ouverte pour la lecture.
      d.envoi = d.notifier ? (Array.isArray(reponse.envoye_a) && reponse.envoye_a.length ? "ok" : "echec") : null;
    } catch (e) {
      console.error("Gazon Intelligent : échec du conseil IA", e);
      d.erreur = erreurLisible(e);
      this.dispatchEvent(new CustomEvent("haptic", { detail: "failure", bubbles: true, composed: true }));
    } finally {
      d.enCours = false;
      if (this._dialogue === d) this._redessinerDialogue();
    }
  }

  // ── Les fiches produit ──

  _ficheProduit(id) {
    return (this._donnees?.produits || []).find((p) => p.id === id) || null;
  }

  _ficheProduitHtml(d) {
    const f = d.fiche;
    const champ = (id, libelle, contenu, aide = "") => `<div class="champ"><label for="${id}">${libelle}</label>${contenu}${aide ? `<small>${aide}</small>` : ""}</div>`;
    const nombre = (id, valeur, min, max, pas, placeholder = "") => `<input id="${id}" type="number" min="${min}" max="${max}" step="${pas}" inputmode="decimal" value="${valeur ?? ""}" placeholder="${esc(placeholder)}">`;
    const options = (table, actuel, vide) => `${vide ? `<option value="">${esc(vide)}</option>` : ""}${Object.entries(table).map(([v, l]) => `<option value="${esc(v)}" ${v === actuel ? "selected" : ""}>${esc(l)}</option>`).join("")}`;
    const mois = new Set(Array.isArray(f.application_months) ? f.application_months : []);
    const phases = new Set(Array.isArray(f.phase_compatible) ? f.phase_compatible : []);
    const types = Object.fromEntries(TYPES_PRODUIT.map((x) => [x, x === "Agent Mouillant" ? "Agent mouillant" : x]));
    return `
      <p>${d.id ? "Change ce qui doit l'être : le reste de la fiche est gardé tel quel." : "Les premières questions suffisent. Le reste affine les conseils."}</p>
      ${champ("fp-nom", "Son nom", `<input id="fp-nom" type="text" value="${esc(f.nom || "")}" placeholder="Par exemple : Engrais d'automne" autocomplete="off">`,
        d.id ? `Identifiant : <code>${esc(d.id)}</code> (il ne change pas).` : "")}
      <div class="champs-deux">
        ${champ("fp-type", "Quelle sorte de produit ?", `<select id="fp-type">${options(types, f.type || "Fertilisation")}</select>`)}
        ${champ("fp-dose", "Quelle dose ?", `<input id="fp-dose" type="text" value="${esc(f.dose_conseillee || "")}" placeholder="30 g/m²">`)}
      </div>
      <label class="case"><input id="fp-arroser" type="checkbox" ${f.application_requires_watering_after ? "checked" : ""}><span>Il faut arroser après
        <small>Coché, Gazon Intelligent prévoit l'arrosage qui fait entrer le produit dans la terre.</small></span></label>
      ${champ("fp-arroser-mm", "Combien d'eau après ? (mm)", nombre("fp-arroser-mm", f.application_post_watering_mm, 0, 10, 0.1, "5"))}
      <details class="plus-de-details">
        <summary>Plus de détails</summary>
        <div class="champs-deux">
          ${champ("fp-max", "Combien de fois par an, au plus ?", nombre("fp-max", f.max_applications_per_year, 0, 3650, 1))}
          ${champ("fp-reapp", "Combien de jours avant d'en remettre ?", nombre("fp-reapp", f.reapplication_after_days, 0, 3650, 1))}
          ${champ("fp-tonte", "Combien de jours sans tondre après ?", nombre("fp-tonte", f.delai_avant_tonte_jours, 0, 3650, 1))}
          ${champ("fp-usage", "À quoi sert-il ?", `<select id="fp-usage">${options(USAGES_PRODUIT, f.usage_mode, "Usage inconnu")}</select>`)}
          ${champ("fp-tmin", "Température la plus basse (°C)", nombre("fp-tmin", f.temperature_min, -30, 60, 0.5))}
          ${champ("fp-tmax", "Température la plus haute (°C)", nombre("fp-tmax", f.temperature_max, -30, 60, 0.5))}
        </div>
        <div class="champ"><span>Quels mois ?</span>
          <div class="puces-choix">${INITIALES_MOIS.map((_, i) => `<label class="puce-choix"><input type="checkbox" data-fp-mois="${i + 1}" ${mois.has(i + 1) ? "checked" : ""}><span>${esc(MOIS_LONGS[i].slice(0, 4))}</span></label>`).join("")}</div>
          <small>Aucun mois coché : toute l'année.</small></div>
        <div class="champ"><span>Pour quel gazon ?</span>
          <div class="puces-choix">${Object.entries(PHASES_PRODUIT).map(([v, l]) => `<label class="puce-choix"><input type="checkbox" data-fp-phase="${esc(v)}" ${phases.has(v) ? "checked" : ""}><span>${esc(l)}</span></label>`).join("")}</div></div>
        <div class="champs-deux">
          ${champ("fp-app-type", "Où va-t-il ?", `<select id="fp-app-type">${options({ sol: "Sur la terre", foliaire: "Sur les feuilles" }, f.application_type, "Selon la sorte")}</select>`)}
          ${champ("fp-mode", "L'arrosage d'après se lance…", `<select id="fp-mode">${options(MODES_ARROSAGE_PRODUIT, f.application_irrigation_mode, "Selon la sorte")}</select>`)}
          ${champ("fp-delai", "Attendre avant cet arrosage (min)", nombre("fp-delai", f.application_irrigation_delay_minutes, 0, 1440, 1))}
          ${champ("fp-blocage", "Pas d'arrosage pendant (h)", nombre("fp-blocage", f.application_irrigation_block_hours, 0, 72, 1))}
        </div>
        ${champ("fp-etiquette", "Ce que dit l'étiquette", `<textarea id="fp-etiquette" rows="2">${esc(f.application_label_notes || "")}</textarea>`)}
        ${champ("fp-note", "Note", `<textarea id="fp-note" rows="3">${esc(f.note || "")}</textarea>`)}
      </details>`;
  }

  // Relit le formulaire PAR-DESSUS la fiche complète : un champ absent du formulaire reste intact.
  _lireFicheProduit(fenetre, d) {
    const val = (id) => fenetre.querySelector(`#${id}`)?.value?.trim() ?? "";
    const nom = val("fp-nom");
    if (!nom) return { erreur: "Donne un nom au produit." };
    const id = d.id || idProduit(nom);
    if (!id) return { erreur: "Ce nom ne donne pas d'identifiant : ajouter une lettre ou un chiffre." };
    if (!d.id && this._ficheProduit(id)) return { erreur: `« ${nom} » existe déjà : modifie sa fiche plutôt.` };
    const nombres = [
      ["application_post_watering_mm", "fp-arroser-mm", 0, 10, "L'eau après : entre 0 et 10 mm."],
      ["max_applications_per_year", "fp-max", 0, 3650, "Le nombre par an : entre 0 et 3 650."],
      ["reapplication_after_days", "fp-reapp", 0, 3650, "Les jours avant d'en remettre : entre 0 et 3 650."],
      ["delai_avant_tonte_jours", "fp-tonte", 0, 3650, "Les jours sans tondre : entre 0 et 3 650."],
      ["temperature_min", "fp-tmin", -30, 60, "La température : entre -30 et 60 °C."],
      ["temperature_max", "fp-tmax", -30, 60, "La température : entre -30 et 60 °C."],
      ["application_irrigation_delay_minutes", "fp-delai", 0, 1440, "L'attente : entre 0 et 1 440 minutes."],
      ["application_irrigation_block_hours", "fp-blocage", 0, 72, "La pause d'arrosage : entre 0 et 72 heures."],
    ];
    const donnees = {};
    for (const cle of CHAMPS_PRODUIT) {
      if (d.fiche[cle] !== undefined && d.fiche[cle] !== null && d.fiche[cle] !== "") donnees[cle] = d.fiche[cle];
    }
    for (const [cle, id_, min, max, erreur] of nombres) {
      const brut = val(id_);
      if (brut === "") {
        delete donnees[cle];
        continue;
      }
      const n = Number(brut.replace(",", "."));
      if (!Number.isFinite(n) || n < min || n > max) return { erreur };
      donnees[cle] = ["max_applications_per_year", "reapplication_after_days", "delai_avant_tonte_jours"].includes(cle) ? Math.round(n) : n;
    }
    if (donnees.temperature_min !== undefined && donnees.temperature_max !== undefined && donnees.temperature_min > donnees.temperature_max) {
      return { erreur: "La température la plus basse doit être sous la plus haute." };
    }
    const texte = (cle, id_) => {
      const v = val(id_);
      if (v) donnees[cle] = v;
      else delete donnees[cle];
    };
    donnees.nom = nom;
    donnees.type = val("fp-type") || "Fertilisation";
    texte("dose_conseillee", "fp-dose");
    texte("usage_mode", "fp-usage");
    texte("application_type", "fp-app-type");
    texte("application_irrigation_mode", "fp-mode");
    texte("application_label_notes", "fp-etiquette");
    texte("note", "fp-note");
    donnees.application_requires_watering_after = fenetre.querySelector("#fp-arroser")?.checked === true;
    const mois = [...fenetre.querySelectorAll("[data-fp-mois]:checked")].map((x) => Number(x.dataset.fpMois));
    if (mois.length) donnees.application_months = mois;
    else delete donnees.application_months;
    // L'ordre d'origine est gardé : une fiche relue puis enregistrée telle quelle ne change pas.
    const cochees = [...fenetre.querySelectorAll("[data-fp-phase]:checked")].map((x) => x.dataset.fpPhase);
    const avant = Array.isArray(d.fiche.phase_compatible) ? d.fiche.phase_compatible : [];
    const phases = [...avant.filter((x) => cochees.includes(x)), ...cochees.filter((x) => !avant.includes(x))];
    if (phases.length) donnees.phase_compatible = phases;
    else delete donnees.phase_compatible;
    return { donnees: { product_id: id, ...donnees } };
  }

  // Après un ajout ou un retrait : les fiches complètes, relues sans toucher aux brouillons.
  async _rechargerProduits() {
    try {
      const message = { type: WS_LIRE, entry_id: this._donnees.entry_id };
      const donnees = await this._hass.callWS(message);
      this._donnees = { ...this._donnees, produits: donnees.produits };
    } catch (e) {
      console.warn("Gazon Intelligent : fiches produit illisibles", e);
    }
    this._rendreQuandLibre();
  }

  async _service(domaine, service, donnees, message) {
    if (!this._estAdmin()) {
      this._afficherToast("Seul un administrateur peut faire ça.", true);
      return false;
    }
    try {
      // 5ᵉ argument à `false` : Home Assistant afficherait sinon SON message d'échec (générique,
      // en anglais) en plus du nôtre. Relu dans le frontend servi (20260826.7).
      await this._hass.callService(domaine, service, donnees, undefined, false);
      if (message && this.isConnected) this._afficherToast(message);
      return true;
    } catch (e) {
      console.error(`Gazon Intelligent : échec de ${domaine}.${service}`, donnees, e);
      await this._signalerEchec(e);
      return false;
    }
  }

  // Ce que faisait le message natif qu'on a coupé (même traitement que la carte 0.30.1) : le
  // texte traduit quand l'erreur porte une clé, la vibration d'échec, et l'affichage même quand
  // la page n'est plus à l'écran (l'arrêt différé du bouton « 5 min » peut échouer plus tard).
  async _signalerEchec(e) {
    let detail = "";
    try {
      if (e?.translation_domain && e?.translation_key && this._hass?.loadBackendTranslation) {
        const localize = await this._hass.loadBackendTranslation("exceptions", e.translation_domain);
        detail = localize(`component.${e.translation_domain}.exceptions.${e.translation_key}.message`, e.translation_placeholders) || "";
      }
    } catch {
      // Repli sur le message brut.
    }
    const texte = `Ça n'a pas marché : ${detail || erreurLisible(e)}`;
    const source = this.isConnected ? this : (this.ownerDocument?.querySelector("home-assistant") || this);
    const emettre = (type, contenu) => source.dispatchEvent(new CustomEvent(type, { detail: contenu, bubbles: true, composed: true }));
    emettre("haptic", "failure");
    if (this.isConnected) this._afficherToast(texte, true);
    else emettre("hass-notification", { message: texte, duration: 10000 });
  }

  // Commandes immédiates (sans fenêtre) : arrêt d'urgence, vannes, pompe. Le bouton accuse
  // réception tout de suite, puis se libère au retour de Home Assistant.
  async _commande(nom, bouton) {
    const cle = nom.startsWith("zone-") ? `zone-${bouton?.dataset.switch}` : nom;
    if (this._commandesEnCours.has(cle)) return;
    const entites = this._donnees.entites || {};
    const pompe = this._donnees.pompe;
    const id = bouton?.dataset.switch;
    this._commandesEnCours.add(cle);
    this._rendre();
    try {
      if (nom === "arreter") {
        // Un arrêt d'urgence ne demande pas « êtes-vous sûr ? ». L'intégration ferme la vanne,
        // compte l'eau déjà versée et libère le cycle.
        if (this._sessionActive()) {
          await this._service("gazon_intelligent", "stop_irrigation", { entity_id: entites.objectif, raison: "Arrêt depuis la page Gazon." }, "Arrosage arrêté.");
        } else {
          const ouvertes = this._zones().filter((z) => this._zoneActive(z)).map((z) => z.switch);
          if (ouvertes.length) await this._service("switch", "turn_off", { entity_id: ouvertes }, "Vannes fermées.");
        }
      } else if (nom === "zone-marche") {
        if (pompe) await this._service("switch", "turn_on", { entity_id: pompe });
        await this._service("switch", "turn_on", { entity_id: id }, "Vanne ouverte.");
      } else if (nom === "zone-5min") {
        await this._service("gazon_intelligent", "run_zone_for_duration", {
          entity_id: entites.objectif,
          zone_entity_id: id,
          duration_minutes: 5,
        }, "Vanne ouverte pour 5 minutes. Home Assistant la refermera automatiquement.");
      } else if (nom === "zone-arret") {
        // Une zone temporisée appartient au moteur persistant : l'arrêter par son service
        // annule aussi la reprise après redémarrage et coupe la pompe qu'il a démarrée.
        await this._service("gazon_intelligent", "stop_irrigation", {
          entity_id: entites.objectif,
          raison: "Arrêt de la zone depuis la page Gazon.",
        });
        await this._service("switch", "turn_off", { entity_id: id }, "Vanne fermée.");
      } else if (nom === "envoyer_etat") {
        await this._service("gazon_intelligent", "send_notification", { entity_id: entites.assistant }, "État du gazon envoyé aux appareils configurés.");
      } else if (nom === "garage-ouvrir" || nom === "garage-fermer" || nom === "garage-arreter") {
        const volet = this._donnees?.garage_tondeuse?.choisie;
        this._garageConfirmation = undefined;
        // Rejugé ICI, avec l'état d'AUJOURD'HUI : la confirmation date d'un clic précédent. Et le volet
        // que le bouton MONTRAIT doit être celui qu'on commande : sinon on n'envoie rien.
        const refus = bouton?.dataset?.volet !== volet
          ? "Le volet affiché n'est plus celui qui est enregistré."
          : nom === "garage-arreter" ? "" : this._refusVolet(nom);
        if (refus) {
          this._afficherToast(`Commande annulée : ${refus}`, true);
        } else if (volet) {
          const [service, message] = {
            "garage-ouvrir": ["open_cover", "Ouverture du volet demandée."],
            "garage-fermer": ["close_cover", "Fermeture du volet demandée."],
            "garage-arreter": ["stop_cover", "Volet arrêté."],
          }[nom];
          await this._service("cover", service, { entity_id: volet }, message);
        }
      } else if (nom.startsWith("tondeuse-")) {
        const commande = nom.slice("tondeuse-".length);
        this._tondeuseConfirmation = undefined;
        // Rejugé ICI, avec l'état d'AUJOURD'HUI : la confirmation date d'un clic précédent et la
        // tondeuse a pu bouger entre-temps (le serveur rejuge aussi, c'est lui qui décide).
        const refus = this._refusTondeuse(commande);
        if (refus) this._afficherToast(`Commande annulée : ${refus}`, true);
        else await this._commandeTondeuse(commande);
      } else if (nom === "pompe-marche" || nom === "pompe-arret") {
        await this._service("switch", nom === "pompe-marche" ? "turn_on" : "turn_off", { entity_id: pompe }, nom === "pompe-marche" ? "Pompe en marche." : "Pompe arrêtée.");
      }
    } finally {
      // Le retour d'état arrive juste après : on garde l'accusé de réception un court instant.
      setTimeout(() => {
        this._commandesEnCours.delete(cle);
        this._rendreQuandLibre();
      }, 1200);
    }
  }

  // ── Onglet « Entités » : toutes les liaisons externes au même endroit ──

  _entitesHtml() {
    const annulables = ["cibles", "ia"].filter((cle) => cle in this._brouillonAlertes).length
      + (this._brouillonPompe !== undefined ? 1 : 0)
      + (this._brouillonGarageTondeuse !== undefined ? 1 : 0);
    const cases = [
      [this._liaisonsMaterielHtml("arrosage"), "tout", "tout"],
      [this._liaisonsMaterielHtml("tondeuse"), "tout", "tout"],
      [this._meteoEntreesHtml(true), "tout", "tout"],
      [this._pompeReglageHtml(), "gauche", "large"],
      [this._garageTondeuseHtml(true), "droite", "etroit"],
      [this._notificationsEntitesHtml(), "tout", "tout"],
    ];
    return `<div class="intro-onglet">
        <p>${esc(ONGLET_ENTITES.phrase)} Changer une liaison ne renomme ni ne supprime l'entité Home Assistant : seule la source utilisée par ce gazon change.</p>
        <button class="bouton-texte" data-action="annuler-entites" ${annulables ? "" : "disabled"}><ha-icon icon="mdi:undo"></ha-icon>Annuler les changements en attente</button>
      </div>
      <p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Réglage sensible : les vannes et la tondeuse peuvent commander du matériel réel. L'intégration vérifie le type d'entité et refuse tout changement pendant un arrosage.</span></p>
      <div class="programme-reglages entites-reglages">${cases.map(([html, largeur]) =>
        `<div class="${largeur === "tout" ? "reglage-tout" : ""}">${html}</div>`).join("")}</div>`;
  }

  _liaisonsMaterielHtml(groupe) {
    const lignes = (this._donnees?.liaisons_materiel || []).filter((l) => l.groupe === groupe);
    if (!lignes.length) return "";
    const titres = {
      arrosage: ["Vannes d'arrosage", "Chaque zone doit pointer vers son propre interrupteur. Une zone sans débit reste inactive."],
      tondeuse: ["Tondeuse et ses signaux", "La tondeuse principale est prioritaire. Les signaux facultatifs complètent ses attributs quand le constructeur les publie séparément."],
    };
    const [titre, phrase] = titres[groupe];
    const corps = `<div class="lignes">${lignes.map((l) => {
        const etat = l.entity_id ? this._hass.states[l.entity_id] : null;
        const statut = !l.entity_id ? "non branchée" : !etat ? "introuvable" : valeurEtat(etat);
        return `<div class="ligne compacte" data-cle="${esc(l.cle)}">
          <div class="ligne-tete"><span class="ligne-icone"><ha-icon icon="${groupe === "arrosage" ? "mdi:valve" : "mdi:robot-mower-outline"}"></ha-icon></span>
            <div class="ligne-textes"><h4>${esc(l.titre)}</h4><p>${esc(l.apporte)} ${l.entity_id ? `<code>${esc(l.entity_id)}</code>` : `Sans elle : ${esc(minuscule(l.sans_elle))}`}</p></div>
            ${this._estAdmin() ? `<button class="petit-bouton" data-dialogue="entree" data-entree="${esc(l.cle)}"><ha-icon icon="${l.entity_id ? "mdi:swap-horizontal" : "mdi:power-plug-outline"}"></ha-icon>${l.entity_id ? "Changer" : "Brancher"}</button>` : ""}
          </div><p class="etat-bascule">État : ${esc(statut)}</p>
        </div>`;
      }).join("")}</div>`;
    return this._sectionReglageHtml({
      titre,
      phrase,
      icone: groupe === "arrosage" ? "mdi:valve" : "mdi:robot-mower-outline",
      corps,
      attributs: `data-liaisons-materiel="${esc(groupe)}"`,
    });
  }

  // ── Onglet « Installation » ──

  _installationHtml() {
    const entites = this._donnees.entites || {};
    // Une carte par groupe (arrosage, tondeuse, capteurs, notifications) : un en-tête visible
    // avant chaque paquet, plutôt qu'une suite de cartes sans repère commun.
    const parGroupe = new Map(GROUPES_INSTALLATION.map((g) => [g.cle, []]));
    for (const s of INSTALLATION) {
      const lignes = s.lignes.filter((l) => entites[l.cle] && this._entite(l.cle));
      if (!lignes.length) continue;
      parGroupe.get(s.groupe).push([this._sectionReglageHtml({
        titre: s.titre,
        phrase: s.phrase,
        icone: lignes[0]?.icone || "mdi:tune-variant",
        cles: lignes.map((l) => l.cle),
        corps: `<div class="lignes">${lignes.map((l) => this._ligneEntiteHtml(l)).join("")}</div>`,
      }), ...s.place]);
    }
    for (const c of (this._registre.choix || []).filter((c) => c.cle === "type_sol")) {
      parGroupe.get("arrosage").push([this._choixHtml(c), "droite", "etroit"]);
    }
    if (this._reglage("surface_gazon_m2")) {
      const reglagesSurface = this._sectionHtml({
        titre: "Consommation d'eau estimée",
        phrase: "La surface totale du gazon sert à convertir les arrosages en litres estimés.",
        cles: ["surface_gazon_m2"],
      });
      parGroupe.get("arrosage").push([reglagesSurface, "droite", "etroit"]);
    }
    const pilotage = (this._registre.choix || []).find((c) => c.cle === "pilotage_tondeuse");
    if (pilotage) parGroupe.get("tondeuse").push([this._choixHtml(pilotage), "tout", "tout"]);
    const creneauxDepart = (this._registre.choix || []).find((c) => c.cle === "tondeuse_creneaux_depart");
    if (creneauxDepart) parGroupe.get("tondeuse").push([this._choixHtml(creneauxDepart), "tout", "tout"]);
    const reglagesPilotage = this._sectionHtml({
      titre: "Sécurités du pilotage",
      phrase: "Ces seuils protègent les commandes automatiques de la tondeuse.",
      cles: ["tondeuse_pilotage_batterie_min", "tondeuse_pilotage_delai_commandes"],
    });
    parGroupe.get("tondeuse").push([reglagesPilotage, "milieu", "large"], [this._garageTondeuseHtml(), "droite", "etroit"]);
    parGroupe.get("notifications").push([this._alertesReglagesHtml(), "tout", "tout"]);

    const cases = [];
    for (const g of GROUPES_INSTALLATION) {
      const contenu = parGroupe.get(g.cle).filter(([html]) => String(html || "").trim());
      if (!contenu.length) continue;
      cases.push([`<div class="groupe-installation"><ha-icon icon="${g.icone}"></ha-icon><h2>${esc(g.titre)}</h2></div>`, "tout", "tout"]);
      cases.push(...contenu);
    }
    const mosaique = `<div class="programme-reglages installation-reglages">${cases.map(([html, largeur]) =>
      `<div class="${largeur === "tout" ? "reglage-tout" : ""}">${html}</div>`).join("")}</div>`;
    const annulables = Object.keys(this._brouillonEntites).length + Object.keys(this._brouillonChoix).length
      + Object.keys(this._brouillonAlertes).filter((cle) => !["cibles", "ia"].includes(cle)).length
      + Object.keys(this._brouillon).filter((cle) => this._reglage(cle)?.groupe === "installation").length;
    return `<div class="intro-onglet">
        <p>${esc(ONGLET_INSTALLATION.phrase)} Les branchements vers Home Assistant sont regroupés dans l'onglet « Entités ».</p>
        <button class="bouton-texte" data-action="annuler-installation" ${annulables ? "" : "disabled"}><ha-icon icon="mdi:undo"></ha-icon>Annuler les changements</button>
      </div>
      ${mosaique || `<div class="etat-page"><p>Aucune entité trouvée pour cette installation.</p></div>`}`;
  }

  // ── La pompe (0.94.0) : écrite dans les options de l'entrée, comme la terre ──

  _changerPompe(valeur) {
    const enregistree = this._donnees?.pompe_choix?.choisie || "";
    this._brouillonPompe = valeur === enregistree ? undefined : valeur;
  }

  _pompeReglageHtml() {
    const c = this._donnees?.pompe_choix;
    if (!c) return "";
    const lecture = !this._estAdmin();
    const change = this._brouillonPompe !== undefined;
    const choisie = change ? this._brouillonPompe : c.choisie || "";
    const interrupteurs = Array.isArray(c.interrupteurs) ? c.interrupteurs : [];
    const proposees = interrupteurs.filter((i) => i.proposee);
    const autres = interrupteurs.filter((i) => !i.proposee);
    const option = (i) => `<option value="${esc(i.entity_id)}" ${i.entity_id === choisie ? "selected" : ""}>${esc(i.nom)}</option>`;
    // Une pompe choisie puis retirée de Home Assistant reste visible : on peut la remplacer.
    const perdue = choisie && !interrupteurs.some((i) => i.entity_id === choisie)
      ? `<option value="${esc(choisie)}" selected>${esc(choisie)} (introuvable)</option>` : "";
    const etat = choisie ? this._hass.states[choisie] : null;
    const texteEtat = !choisie ? "Aucune : la page n'en montre pas."
      : !etat ? "Introuvable dans Home Assistant."
      : `En ce moment : ${etat.state === "on" ? "en marche" : etat.state === "off" ? "arrêtée" : valeurEtat(etat)}.`;
    const corps = `<div class="lignes"><div class="ligne ${change ? "change" : ""}" data-cle="pompe">
        ${change ? `<span class="a-enregistrer">à enregistrer</span>` : ""}
        <div class="ligne-tete">
          <span class="ligne-icone"><ha-icon icon="mdi:pump"></ha-icon></span>
          <div class="ligne-textes"><h4>Quel interrupteur allume la pompe ?</h4><p>${esc(texteEtat)}</p></div>
        </div>
        <div class="champ champ-pompe"><select data-role="pompe" aria-label="Interrupteur de la pompe" ${lecture ? "disabled" : ""}>
          <option value="" ${choisie ? "" : "selected"}>Aucune pompe</option>
          ${perdue}
          ${proposees.length ? `<optgroup label="Leur nom parle d'une pompe">${proposees.map(option).join("")}</optgroup>` : ""}
          ${autres.length ? `<optgroup label="Les autres interrupteurs">${autres.map(option).join("")}</optgroup>` : ""}
        </select></div>
      </div></div>`;
    return this._sectionReglageHtml({
      titre: "Pompe",
      phrase: "L'intégration ne la pilote pas : la page la montre et la commande avec les vannes.",
      icone: "mdi:pump",
      corps,
      attributs: 'data-pompe="1"',
      ouverte: change,
    });
  }

  _changerGarageTondeuse(valeur) {
    const enregistree = this._donnees?.garage_tondeuse?.choisie || "";
    this._brouillonGarageTondeuse = valeur === enregistree ? undefined : valeur;
  }

  // Les quatre phrases qui résument les automatismes du volet, d'après les réglages ENREGISTRÉS ou en cours
  // de modification : la même source pour la page Réglages et pour la carte « Le garage » de l'onglet Tonte.
  _garageResumes() {
    const ouvertureAuto = this._valeur("tondeuse_garage_ouvrir_avant_depart") === true;
    const retourAuto = this._valeur("tondeuse_garage_ouvrir_pour_retour") === true;
    const fermetureAuto = this._valeur("tondeuse_garage_fermer_apres_retour") === true;
    const avance = secondesFr(Number(this._valeur("tondeuse_garage_avance_ouverture_secondes")));
    const ouvertureMin = nombreFr(this._valeur("tondeuse_garage_ouverture_min"), 3);
    const fermeture = secondesFr(Number(this._valeur("tondeuse_garage_delai_fermeture_secondes")));
    const fermetureManuelle = secondesFr(this._valeur("tondeuse_garage_delai_fermeture_manuel_secondes"));
    const fermePendantTonte = this._valeur("tondeuse_garage_ferme_pendant_tonte") === true;
    const secondesTonte = Number(this._valeur("tondeuse_garage_delai_fermeture_tonte_secondes"));
    const delaiTonte = secondesTonte > 0 ? `après ${secondesFr(secondesTonte)}` : "sans attente";
    const tentatives = nombreFr(this._valeur("tondeuse_garage_tentatives_max"), 0);
    const delaiMax = secondesFr(this._valeur("tondeuse_garage_delai_max_mouvement_secondes"));
    return {
      avant: `${ouvertureAuto ? "Ouverture automatique" : "Ouverture manuelle"} · passage à ${ouvertureMin} % · attente ${avance}`,
      retour: `${retourAuto ? "Ouverture automatique" : "Ouverture manuelle"} · ${fermetureAuto ? `fermeture après ${fermeture} (${fermetureManuelle} si ouvert à la main)` : "reste ouvert"}`,
      pendant: fermePendantTonte ? `Volet fermé dès qu'elle tond (${delaiTonte}) · ouvert seulement pour la laisser passer` : "Volet laissé ouvert tant que la tondeuse est dehors",
      silence: `${tentatives} tentatives au plus · alerte après ${delaiMax}`,
    };
  }

  // Pour l'onglet Tonte : un registre qui ne connaît pas ces réglages (page chargée sans eux) donne « pas de
  // résumé » plutôt qu'un onglet entier qui plante.
  _garageResumesSiConnus() {
    if (!this._registre?.reglages) return null;
    if (!this._reglage("tondeuse_garage_ouvrir_avant_depart") || !this._reglage("tondeuse_garage_delai_max_mouvement_secondes")) return null;
    return this._garageResumes();
  }

  _garageTondeuseHtml(choixSeulement = false) {
    const c = this._donnees?.garage_tondeuse;
    if (!c) return "";
    const lecture = !this._estAdmin();
    const change = this._brouillonGarageTondeuse !== undefined;
    const choisie = change ? this._brouillonGarageTondeuse : c.choisie || "";
    const volets = Array.isArray(c.volets) ? c.volets : [];
    const option = (v) => `<option value="${esc(v.entity_id)}" ${v.entity_id === choisie ? "selected" : ""}>${esc(v.nom)}</option>`;
    const perdue = choisie && !volets.some((v) => v.entity_id === choisie)
      ? `<option value="${esc(choisie)}" selected>${esc(choisie)} (introuvable)</option>` : "";
    const choix = `<div class="lignes"><div class="ligne ${change ? "change" : ""}" data-cle="garage-tondeuse">
        ${change ? `<span class="a-enregistrer">à enregistrer</span>` : ""}
        <div class="ligne-tete">
          <span class="ligne-icone"><ha-icon icon="mdi:garage"></ha-icon></span>
          <div class="ligne-textes"><h4>Quel volet protège le passage de la tondeuse ?</h4><p>Le départ attend son ouverture. Il ne se ferme qu'après une rentrée confirmée.</p></div>
        </div>
        <div class="champ champ-pompe"><select data-role="garage-tondeuse" aria-label="Volet du garage de la tondeuse" ${lecture ? "disabled" : ""}>
          <option value="" ${choisie ? "" : "selected"}>Aucun volet</option>
          ${perdue}${volets.map(option).join("")}
        </select></div>
        ${choisie ? this._etatGarageTondeuseHtml(choisie) : ""}
        <p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Réglage sensible : en cas d'état inconnu, la tondeuse ne démarre pas et le volet ne se ferme pas.</span></p>
      </div></div>`;
    if (choixSeulement) return this._sectionReglageHtml({
      titre: "Garage de la tondeuse",
      phrase: "Facultatif. Sans volet choisi, cette protection reste entièrement inactive.",
      icone: "mdi:garage-variant",
      corps: choix,
      attributs: 'data-garage-tondeuse="1"',
      ouverte: change,
    });
    const scenario = (titre, icone, resume, cles) => {
      const ouvert = cles.some((cle) => Object.hasOwn(this._brouillon, cle) || !egal(this._valeur(cle), this._defaut(cle)));
      return `<details class="garage-groupe" data-garage-groupe="${esc(titre)}" ${ouvert ? "open" : ""}>
        <summary>
          <span class="garage-scenario-icone"><ha-icon icon="${icone}"></ha-icon></span>
          <span class="garage-scenario-texte"><b>${esc(titre)}</b><small>${esc(resume)}</small></span>
          <ha-icon class="garage-chevron" icon="mdi:chevron-down"></ha-icon>
        </summary>
        <div class="lignes">${cles.map((cle) => this._ligneHtml(this._reglage(cle))).join("")}</div>
      </details>`;
    };
    const r = this._garageResumes() || { avant: "", retour: "", pendant: "", silence: "" };
    const phrase = choisie
      ? `Le passage est protégé par ${volets.find((v) => v.entity_id === choisie)?.nom || choisie}. Chaque étape reste indépendante.`
      : "Aucun volet n'est branché.";
    // ⚠️ Les commandes visent le volet ENREGISTRÉ, jamais celui d'un choix pas encore enregistré :
    // sinon le bouton montrerait un volet et ordonnerait l'autre (ou rien, au premier branchement).
    const enregistre = c.choisie || "";
    const commandes = !choisie ? ""
      : choisie !== enregistre
        ? `<div class="commandes-garage"><p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>Le choix du volet n'est pas enregistré : l'enregistrer avant de le commander.</span></p></div>`
        : this._commandesGarageHtml(enregistre);
    const corps = `${choisie ? this._etatGarageTondeuseHtml(choisie) + commandes + this._garagePiloteHtml() : ""}
      ${choisie ? `<div class="garage-reglages">
        ${scenario("Avant le départ", "mdi:garage-open-variant", r.avant, [
          "tondeuse_garage_ouvrir_avant_depart",
          "tondeuse_garage_ouverture_min",
          "tondeuse_garage_avance_ouverture_secondes",
        ])}
        ${scenario("Au retour", "mdi:home-import-outline", r.retour, [
          "tondeuse_garage_ouvrir_pour_retour",
          "tondeuse_garage_fermer_apres_retour",
          "tondeuse_garage_delai_fermeture_secondes",
          "tondeuse_garage_delai_fermeture_manuel_secondes",
        ])}
        ${scenario("Pendant la tonte", "mdi:cat", r.pendant, [
          "tondeuse_garage_ferme_pendant_tonte",
          "tondeuse_garage_delai_fermeture_tonte_secondes",
        ])}
        ${scenario("Si le volet ne répond pas", "mdi:garage-alert-variant", r.silence, [
          "tondeuse_garage_delai_max_mouvement_secondes",
          "tondeuse_garage_tentatives_max",
          "tondeuse_garage_delai_reprise_secondes",
        ])}
      </div>` : `<p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>Sélectionner un volet dans Réglages → Entités pour afficher ses automatismes et ses délais.</span></p>`}`;
    return this._sectionReglageHtml({
      titre: "Garage de la tondeuse",
      phrase,
      icone: "mdi:garage-variant",
      corps,
      cles: choisie ? [
        "tondeuse_garage_ouvrir_avant_depart", "tondeuse_garage_ouverture_min", "tondeuse_garage_avance_ouverture_secondes",
        "tondeuse_garage_ouvrir_pour_retour", "tondeuse_garage_fermer_apres_retour", "tondeuse_garage_delai_fermeture_secondes",
        "tondeuse_garage_delai_fermeture_manuel_secondes", "tondeuse_garage_delai_max_mouvement_secondes",
        "tondeuse_garage_tentatives_max", "tondeuse_garage_delai_reprise_secondes",
        "tondeuse_garage_ferme_pendant_tonte", "tondeuse_garage_delai_fermeture_tonte_secondes",
      ] : [],
      attributs: 'data-garage-tondeuse="1"',
      ouverte: change,
    });
  }

  // Pourquoi un ordre de volet est REFUSÉ maintenant, ou une chaîne vide s'il peut partir.
  // ⚠️ JUGÉ À CHAQUE FOIS, jamais mémorisé : la confirmation demandée par un premier clic survit aux
  // mises à jour de Home Assistant, et la tondeuse peut sortir entre les deux clics. Une fermeture
  // sur une tondeuse dehors — ou dont la position n'est pas confirmée — l'enfermerait dehors ; le
  // texte « vérifier que la tondeuse n'est pas dehors » n'est pas une garde. Appelée à l'affichage
  // du bouton ET juste avant l'envoi (`_commande`). L'arrêt n'est jamais refusé : il est sans risque.
  _refusVolet(commande) {
    const volet = this._donnees?.garage_tondeuse?.choisie;
    const etat = volet ? this._hass?.states?.[volet] : null;
    if (!etat) return "Le volet n'est pas disponible.";
    const brut = String(etat.state || "").toLowerCase();
    if (brut === "unavailable" || brut === "unknown") return "Le volet ne répond pas.";
    // Capacités publiées par le volet (OPEN = 1, CLOSE = 2) : un volet qui ne sait pas faire l'ordre
    // ne le reçoit pas — comme l'arrêt, qui teste son bit (STOP = 8). Un attribut ABSENT ne dit rien :
    // on ne bloque pas sur ce qu'on ne sait pas.
    const fonctions = Number(etat.attributes?.supported_features);
    if (commande === "garage-ouvrir" && Number.isFinite(fonctions) && !(fonctions & 1)) return "Ce volet ne sait pas s'ouvrir.";
    if (commande === "garage-fermer" && Number.isFinite(fonctions) && !(fonctions & 2)) return "Ce volet ne sait pas se fermer.";
    // ⚠️ Une confirmation ouverte AVANT un mouvement survit à ce mouvement : l'ordre inverse enverrait
    // le volet repartir dans l'autre sens. Seul l'arrêt (jamais jugé ici) passe pendant un mouvement.
    if (brut === "opening" || brut === "closing") return "Le volet est en mouvement : attendre la fin ou l'arrêter.";
    if (commande === "garage-ouvrir" && brut === "open") return "Le volet est déjà ouvert.";
    if (commande === "garage-fermer") {
      if (brut === "closed") return "Le volet est déjà fermé.";
      if (this._a("tonte_etat", "mower_is_outside") === true) {
        return "La tondeuse est dehors : le volet reste ouvert pour son retour.";
      }
      // STRICT : sans confirmation que la tondeuse est rentrée (position inconnue, intégration qui
      // ne publie rien, redémarrage de Home Assistant en cours), on ne ferme pas à l'aveugle. Le
      // volet reste commandable depuis son entité dans Home Assistant.
      if (this._a("tonte_etat", "mower_is_docked") !== true) {
        return "La position de la tondeuse n'est pas confirmée à sa base : le volet reste ouvert.";
      }
    }
    return "";
  }

  // Ouvrir, fermer, arrêter le volet à la main (test, dépannage). L'ordre d'ouverture ou de
  // fermeture demande une confirmation ; l'arrêt, lui, agit tout de suite.
  _commandesGarageHtml(entityId) {
    const etat = this._hass.states[entityId];
    if (!etat) return "";
    const brut = String(etat.state || "").toLowerCase();
    const fonctions = Number(etat.attributes?.supported_features) || 0;
    const indisponible = brut === "unavailable" || brut === "unknown";
    const enMouvement = brut === "opening" || brut === "closing";
    const admin = this._estAdmin();
    const occupe = (cle) => this._commandesEnCours.has(cle);
    const demandes = {
      ouvrir: { commande: "garage-ouvrir", texte: "Ouvrir", icone: "mdi:garage-open-variant", question: "Ouvrir le volet ? Vérifier que rien ne gêne le passage." },
      fermer: { commande: "garage-fermer", texte: "Fermer", icone: "mdi:garage-variant", question: "Fermer le volet ? Vérifier que personne et rien n'est sous le volet, et que la tondeuse n'est pas dehors." },
    };
    const confirmation = this._garageConfirmation;
    if (admin && demandes[confirmation]) {
      const d = demandes[confirmation];
      const refus = this._refusVolet(d.commande);
      if (refus) {
        return `<div class="commandes-garage">
        <p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${esc(refus)} La confirmation est annulée.</span></p>
        <div class="rangee-boutons"><button class="bouton-contour" data-garage-annuler>Compris</button></div></div>`;
      }
      return `<div class="commandes-garage">
        <p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${esc(d.question)}</span></p>
        <div class="rangee-boutons">
          <button class="bouton-plein" data-commande="${d.commande}" data-volet="${esc(entityId)}" ${occupe(d.commande) ? "disabled" : ""}><ha-icon icon="${d.icone}"></ha-icon>${esc(d.texte)} maintenant</button>
          <button class="bouton-contour" data-garage-annuler>Annuler</button>
        </div></div>`;
    }
    const refus = { ouvrir: this._refusVolet("garage-ouvrir"), fermer: this._refusVolet("garage-fermer") };
    const inactif = (verbe) => !admin || indisponible || enMouvement || Boolean(refus[verbe]);
    const bouton = (verbe) => `<button class="bouton-contour" data-garage-demander="${verbe}" ${inactif(verbe) ? `disabled${refus[verbe] ? ` title="${esc(refus[verbe])}"` : ""}` : ""}><ha-icon icon="${demandes[verbe].icone}"></ha-icon>${esc(demandes[verbe].texte)}</button>`;
    const arret = (fonctions & 8) !== 0
      ? `<button class="bouton-blanc" data-commande="garage-arreter" data-volet="${esc(entityId)}" ${admin && enMouvement && !occupe("garage-arreter") ? "" : "disabled"}><ha-icon icon="mdi:stop-circle-outline"></ha-icon>Arrêter</button>`
      : "";
    const actif = this._a("tonte_etat", "mower_control_mode") === "actif";
    const note = indisponible
      ? `<p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Le volet ne répond pas : les commandes sont désactivées.</span></p>`
      : actif
        ? `<p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>Pilotage actif : le pilote peut reprendre la main, par exemple refermer le volet après une rentrée confirmée.</span></p>`
        : "";
    // Pourquoi un bouton est grisé, écrit sous les boutons (l'infobulle seule ne se voit pas au toucher). Le volet
    // qui ne répond pas a déjà sa note : pas de doublon de la même raison pour chaque bouton.
    const nomsVerbes = { ouvrir: "Ouvrir", fermer: "Fermer" };
    const raisons = indisponible ? "" : ["ouvrir", "fermer"].filter((verbe) => refus[verbe])
      .map((verbe) => `<li><b>${nomsVerbes[verbe]}</b> : ${esc(refus[verbe])}</li>`).join("");
    return `<div class="commandes-garage"><div class="rangee-boutons">${bouton("ouvrir")}${bouton("fermer")}${arret}</div>${raisons ? `<ul class="raisons">${raisons}</ul>` : ""}${note}</div>`;
  }

  // Une anomalie du volet publiée par l'intégration (bloqué, injoignable tondeuse dehors).
  _alerteVoletHtml() {
    const code = this._a("tonte_etat", "mower_garage_alert");
    if (!code) return "";
    const motif = this._a("tonte_etat", "mower_garage_alert_reason");
    const titre = code === "volet_indisponible" ? "Volet injoignable"
      : code === "volet_ferme_dehors" ? "Volet fermé, tondeuse dehors" : "Volet bloqué";
    return `<p class="note alerte alerte-volet" role="alert"><ha-icon icon="mdi:garage-alert-variant"></ha-icon><span><b>${esc(titre)}</b>${motif ? ` : ${esc(motif)}` : ""}</span></p>`;
  }

  // Ce que le pilote a fait en dernier et ce qu'il compte faire du volet, tels que l'intégration
  // les publie. En observation, la « prochaine action » n'est PAS envoyée : on le dit.
  _garagePiloteHtml() {
    const a = (cle) => this._a("tonte_etat", cle);
    const actions = { start_mowing: "départ", dock: "retour à la base", open_cover: "ouverture du garage", close_cover: "fermeture du garage" };
    const lignes = [];
    const derniere = a("mower_control_last_action");
    const quand = instantFr(a("mower_control_last_action_at"), this._fuseau());
    if (derniere && quand) lignes.push(`Dernière commande du pilote : <b>${esc(actions[derniere] || derniere)}</b>, ${esc(quand)}.`);
    const prevue = a("mower_control_pending_action");
    if (prevue === "open_cover" || prevue === "close_cover") {
      const mode = a("mower_control_mode");
      lignes.push(`Prochaine action prévue : <b>${esc(actions[prevue])}</b>${mode === "observation" ? " (affichée seulement, pilotage en observation)" : ""}.`);
    }
    const texte = lignes.length ? `<div class="pilote-garage">${lignes.map((l) => `<p>${l}</p>`).join("")}</div>` : "";
    const alerte = this._alerteVoletHtml();
    return alerte ? `<div class="commandes-garage">${alerte}</div>${texte}` : texte;
  }

  _etatGarageTondeuseHtml(entityId) {
    const etat = this._hass.states[entityId];
    if (!etat) {
      return `<div class="etat-garage"><span>${esc(entityId)}</span><span class="statut retient"><ha-icon icon="mdi:help-circle-outline"></ha-icon>introuvable</span></div>`;
    }
    const brut = String(etat.state || "").toLowerCase();
    const etats = {
      open: ["ok", "mdi:garage-open-variant", "ouvert"],
      opening: ["retient", "mdi:garage-alert-variant", "ouverture en cours"],
      closed: ["neutre", "mdi:garage-variant", "fermé"],
      closing: ["retient", "mdi:garage-alert-variant", "fermeture en cours"],
      unavailable: ["retient", "mdi:alert-outline", "indisponible"],
      unknown: ["retient", "mdi:alert-outline", "état inconnu"],
    };
    let [ton, icone, libelle] = etats[brut] || ["retient", "mdi:garage-alert-variant", valeurEtat(etat)];
    // Fermé est l'état NORMAL au repos ; il n'inquiète que si la tondeuse est dehors.
    if (brut === "closed" && this._a("tonte_etat", "mower_is_outside") === true) {
      [ton, icone, libelle] = ["retient", "mdi:garage-alert-variant", "fermé alors que la tondeuse est dehors"];
    }
    const nom = etat.attributes?.friendly_name || entityId;
    const position = Number(etat.attributes?.current_position);
    const libelleComplet = Number.isFinite(position) && ["open", "opening", "closing"].includes(brut)
      ? `${libelle} · ${nombreFr(position, 3)} %` : libelle;
    return `<div class="etat-garage">
      <span>${esc(nom)}</span>
      <span class="statut ${ton}"><ha-icon icon="${icone}"></ha-icon>${esc(libelleComplet)}</span>
    </div>`;
  }

  // ── Alertes et conseils (0.93.0) : écrits dans les options de l'entrée, comme la terre ──

  _alerteEnregistree(cle) {
    const n = this._donnees?.notifications || {};
    if (cle === "cibles") return (n.cibles || []).map((c) => c.entity_id).sort();
    if (cle === "alertes") return n.alertes !== false;
    if (cle === "mode") return n.mode === "veille_intelligente" ? "veille_intelligente" : "manuel";
    if (cle === "source") return n.source === "conseiller_gazon" ? "conseiller_gazon" : "integration";
    if (cle === "niveau_minimal") return ["information", "action", "critique"].includes(n.niveau_minimal) ? n.niveau_minimal : "information";
    if (cle === "heures_calmes") return {
      active: n.heures_calmes?.active === true,
      debut: Number.isInteger(n.heures_calmes?.debut) ? n.heures_calmes.debut : 22 * 60,
      fin: Number.isInteger(n.heures_calmes?.fin) ? n.heures_calmes.fin : 7 * 60,
    };
    if (cle === "categories") return {
      arrosage_graines: n.categories?.arrosage_graines !== false,
      securite_arrosage: n.categories?.securite_arrosage !== false,
      capteurs_meteo: n.categories?.capteurs_meteo !== false,
      tondeuse: n.categories?.tondeuse !== false,
    };
    return n.ia_choisie || "";
  }

  _valeurAlerte(cle) {
    return cle in this._brouillonAlertes ? this._brouillonAlertes[cle] : this._alerteEnregistree(cle);
  }

  _changerAlerte(cle, valeur) {
    const v = cle === "cibles" ? [...valeur].sort()
      : ["categories", "heures_calmes"].includes(cle) ? { ...valeur } : valeur;
    const enregistree = this._alerteEnregistree(cle);
    const identique = ["categories", "heures_calmes"].includes(cle)
      ? Object.keys(enregistree).every((categorie) => v[categorie] === enregistree[categorie])
      : egal(v, enregistree);
    if (identique) delete this._brouillonAlertes[cle];
    else this._brouillonAlertes[cle] = v;
  }

  _alertesReglagesHtml() {
    const n = this._donnees?.notifications;
    if (!n) return "";
    const lecture = !this._estAdmin();
    const change = (cle) => cle in this._brouillonAlertes;
    const marque = (cle) => (change(cle) ? `<span class="a-enregistrer">à enregistrer</span>` : "");
    const alertes = this._valeurAlerte("alertes");
    const sourceNotifications = this._valeurAlerte("source");
    const niveauMinimal = this._valeurAlerte("niveau_minimal");
    const heuresCalmes = this._valeurAlerte("heures_calmes");
    const categories = this._valeurAlerte("categories");
    const puce = (action, valeur, nom, actif) => `<button class="puce-bascule ${actif ? "active" : ""}" data-action="${action}" data-valeur="${esc(valeur)}" aria-pressed="${actif}" ${lecture ? "disabled" : ""}>${actif ? `<ha-icon icon="mdi:check"></ha-icon>` : ""}${esc(nom)}</button>`;
    const choixCategories = [
      ["arrosage_graines", "mdi:sprinkler-variant", "Arrosage et graines", "Cycle retardé, suspendu ou rattrapé."],
      ["securite_arrosage", "mdi:shield-alert-outline", "Sécurité arrosage", "Vanne non fermée et verrou de sécurité posé."],
      ["capteurs_meteo", "mdi:access-point-off", "Capteurs et météo", "Mesure absente depuis une heure, puis revenue."],
      ["tondeuse", "mdi:robot-mower-outline", "Tondeuse en erreur", "Nouvelle erreur du robot, sans répétition tant qu'elle reste identique."],
      ["activite_arrosage", "mdi:water-check-outline", "Activité arrosage", "Début et fin d'un cycle, quantité et zones exécutées."],
      ["activite_tondeuse", "mdi:robot-mower", "Activité tondeuse", "Départ, retour vers la station et rentrée confirmée."],
      ["garage_tondeuse", "mdi:garage-variant", "Garage tondeuse", "Ouverture ou fermeture ordonnée par le pilote, erreur de commande, volet bloqué ou injoignable."],
    ];
    const choixHtml = choixCategories.map(([cle, icone, titre, aide]) => `<div class="ligne compacte">
      <div class="ligne-tete">
        <span class="ligne-icone"><ha-icon icon="${icone}"></ha-icon></span>
        <div class="ligne-textes"><h4>${titre}</h4><p>${aide}</p></div>
        <button class="bascule" role="switch" data-action="alerte-categorie" data-valeur="${cle}" aria-checked="${categories[cle] !== false}" aria-label="Recevoir : ${titre}" ${lecture ? "disabled" : ""}></button>
      </div>
    </div>`).join("");
    const corps = `<div class="lignes">
        <div class="ligne ${change("alertes") ? "change" : ""}" data-cle="alertes-actives">
          ${marque("alertes")}
          <div class="ligne-tete">
            <span class="ligne-icone"><ha-icon icon="${alertes ? "mdi:bell-ring-outline" : "mdi:bell-off-outline"}"></ha-icon></span>
            <div class="ligne-textes"><h4>Activer les notifications automatiques ?</h4><p>Interrupteur général. Chaque alerte laisse aussi une trace dans les notifications de Home Assistant.</p></div>
            <button class="bascule" role="switch" data-action="alerte-bascule" aria-checked="${alertes}" aria-label="Activer les notifications automatiques" ${lecture ? "disabled" : ""}></button>
          </div>
          <p class="etat-bascule">${alertes ? "Allumé" : "Éteint"}${change("alertes") ? " (pas encore enregistré)" : ""}</p>
        </div>
        <div class="ligne ${change("source") ? "change" : ""}" data-cle="alertes-source">
          ${marque("source")}
          <div class="ligne-tete">
            <span class="ligne-icone"><ha-icon icon="mdi:brain"></ha-icon></span>
            <div class="ligne-textes"><h4>Qui rédige les notifications ?</h4><p>L'intégration écrit un message factuel. Conseiller Gazon le personnalise avec l'IA ; si elle ne répond pas, le message factuel part quand même.</p></div>
          </div>
          <div class="puces-bascule" role="radiogroup" aria-label="Rédaction des notifications">
            ${puce("alerte-source", "integration", "Gazon Intelligent", sourceNotifications === "integration")}
            ${puce("alerte-source", "conseiller_gazon", "Conseiller Gazon", sourceNotifications === "conseiller_gazon")}
          </div>
        </div>
        <div class="ligne ${change("niveau_minimal") ? "change" : ""}" data-cle="alertes-niveau">
          ${marque("niveau_minimal")}
          <div class="ligne-tete">
            <span class="ligne-icone"><ha-icon icon="mdi:filter-variant"></ha-icon></span>
            <div class="ligne-textes"><h4>Quel niveau doit déclencher une notification ?</h4><p>Les messages filtrés restent visibles dans les notifications de Home Assistant.</p></div>
          </div>
          <div class="puces-bascule" role="radiogroup" aria-label="Niveau minimal des notifications">
            ${puce("alerte-niveau", "information", "Tout recevoir", niveauMinimal === "information")}
            ${puce("alerte-niveau", "action", "Important", niveauMinimal === "action")}
            ${puce("alerte-niveau", "critique", "Urgences seulement", niveauMinimal === "critique")}
          </div>
        </div>
        <div class="ligne ${change("heures_calmes") ? "change" : ""}" data-cle="alertes-heures-calmes">
          ${marque("heures_calmes")}
          <div class="ligne-tete">
            <span class="ligne-icone"><ha-icon icon="mdi:weather-night"></ha-icon></span>
            <div class="ligne-textes"><h4>Heures calmes</h4><p>Les alertes non critiques attendent dans Home Assistant sans alerter les appareils. Une vanne bloquée reste toujours urgente.</p></div>
            <button class="bascule" role="switch" data-action="alerte-heures-calmes" aria-checked="${heuresCalmes.active}" aria-label="Activer les heures calmes" ${lecture ? "disabled" : ""}></button>
          </div>
          <div class="heures-calmes-champs">
            <label>Début<input type="time" data-alerte-heure="debut" value="${heurePourChamp(heuresCalmes.debut)}" ${lecture || !heuresCalmes.active ? "disabled" : ""}></label>
            <span aria-hidden="true">→</span>
            <label>Fin<input type="time" data-alerte-heure="fin" value="${heurePourChamp(heuresCalmes.fin)}" ${lecture || !heuresCalmes.active ? "disabled" : ""}></label>
          </div>
        </div>
        <div class="ligne ${change("categories") ? "change" : ""}" data-cle="alertes-categories">
          ${marque("categories")}
          <div class="ligne-tete">
            <span class="ligne-icone"><ha-icon icon="mdi:bell-cog-outline"></ha-icon></span>
            <div class="ligne-textes"><h4>Quelles notifications recevoir ?</h4><p>Chaque catégorie est indépendante. Une même panne n'est envoyée qu'une fois.</p></div>
          </div>
          <div class="lignes alertes-categories">${choixHtml}</div>
        </div>
      </div>`;
    return this._sectionReglageHtml({
      titre: "Alertes et conseils",
      phrase: "Configurer les messages à recevoir. Les appareils destinataires et l'IA se choisissent dans Entités.",
      icone: "mdi:bell-cog-outline",
      cles: ["alertes", "source", "niveau_minimal", "heures_calmes", "categories"],
      corps,
      classes: "section-rangee",
      attributs: 'data-alertes="1"',
    });
  }

  _notificationsEntitesHtml() {
    const n = this._donnees?.notifications;
    if (!n) return "";
    const lecture = !this._estAdmin();
    const change = (cle) => cle in this._brouillonAlertes;
    const marque = (cle) => change(cle) ? `<span class="a-enregistrer">à enregistrer</span>` : "";
    const cibles = new Set(this._valeurAlerte("cibles"));
    const ia = this._valeurAlerte("ia");
    const telephones = [...(Array.isArray(n.telephones) ? n.telephones : [])];
    for (const cible of n.cibles || []) {
      if (!telephones.some((t) => t.entity_id === cible.entity_id)) telephones.push(cible);
    }
    const ias = [{ entity_id: "", nom: "Automatique" }, ...(Array.isArray(n.ias) ? n.ias : [])];
    const puce = (action, valeur, nom, actif) => `<button class="puce-bascule ${actif ? "active" : ""}" data-action="${action}" data-valeur="${esc(valeur)}" aria-pressed="${actif}" ${lecture ? "disabled" : ""}>${actif ? `<ha-icon icon="mdi:check"></ha-icon>` : ""}${esc(nom)}</button>`;
    const corps = `<div class="lignes">
        <div class="ligne ${change("cibles") ? "change" : ""}" data-cle="alertes-telephones">
          ${marque("cibles")}<div class="ligne-tete"><span class="ligne-icone"><ha-icon icon="mdi:cellphone-message"></ha-icon></span>
            <div class="ligne-textes"><h4>Appareils à prévenir</h4><p>Entités <code>notify.*</code> qui reçoivent les alertes et « Envoyer l'état ». Aucun : seulement dans Home Assistant.</p></div></div>
          ${telephones.length ? `<div class="puces-bascule">${telephones.map((t) => puce("alerte-telephone", t.entity_id, t.nom, cibles.has(t.entity_id))).join("")}</div>`
            : `<p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>Aucune entité de notification disponible. Installer l'application Home Assistant sur un téléphone pour en créer une.</span></p>`}
        </div>
        <div class="ligne ${change("ia") ? "change" : ""}" data-cle="alertes-ia">
          ${marque("ia")}<div class="ligne-tete"><span class="ligne-icone"><ha-icon icon="mdi:robot-outline"></ha-icon></span>
            <div class="ligne-textes"><h4>IA du Conseiller Gazon</h4><p>Entité <code>ai_task.*</code> utilisée pour personnaliser les messages et répondre aux questions. Elle ne commande jamais les machines.</p></div></div>
          ${n.ia_disponible || ias.length > 1 ? `<div class="puces-bascule" role="radiogroup" aria-label="Quelle IA pour les conseils ?">${ias.map((x) => puce("alerte-ia", x.entity_id, x.nom, ia === x.entity_id)).join("")}</div>`
            : `<p class="note"><ha-icon icon="mdi:information-outline"></ha-icon><span>Aucune entité d'IA dans Home Assistant.</span></p>`}
        </div>
      </div>`;
    return this._sectionReglageHtml({
      titre: "Notifications et intelligence artificielle",
      phrase: "Les entités qui reçoivent ou rédigent les messages. Le contenu et les catégories restent dans Installation.",
      icone: "mdi:bell-outline",
      cles: ["cibles", "ia"],
      corps,
      classes: "section-rangee",
      attributs: 'data-entites-notifications="1"',
    });
  }

  // ── Les choix (type de sol) ──

  _valeurChoix(cle) {
    const c = (this._registre.choix || []).find((x) => x.cle === cle);
    return this._brouillonChoix[cle] ?? this._donnees?.choix?.[cle] ?? c?.defaut;
  }

  _changerChoix(cle, valeur) {
    const enregistre = this._donnees?.choix?.[cle]
      ?? (this._registre.choix || []).find((c) => c.cle === cle)?.defaut;
    if (valeur === enregistre) delete this._brouillonChoix[cle];
    else this._brouillonChoix[cle] = valeur;
  }

  // Une carte par option : on voit tout de suite ce que la terre change.
  _choixHtml(c) {
    if (c.cle === "pilotage_tondeuse") return this._pilotageTondeuseHtml(c);
    if (c.cle === "tondeuse_creneaux_depart") return this._creneauxDepartTondeuseHtml(c);
    const actuel = this._valeurChoix(c.cle);
    const enregistre = this._donnees?.choix?.[c.cle] ?? c.defaut;
    const enAttente = c.cle in this._brouillonChoix;
    const lecture = !this._estAdmin();
    const plafond = Math.max(...c.options.map((o) => o.reserve_max_mm || 0), 1);
    const options = c.options.map((o) => {
      const choisi = o.valeur === actuel;
      return `<button class="choix-sol ${choisi ? "choisi" : ""}" role="radio" aria-checked="${choisi}"
          data-action="choisir" data-choix="${esc(c.cle)}" data-valeur="${esc(o.valeur)}" ${lecture ? "disabled" : ""}>
        <span class="choix-sol-tete"><b>${esc(o.titre)}</b>${o.valeur === enregistre && !choisi ? `<small>enregistrée</small>` : ""}${choisi ? `<ha-icon icon="mdi:check-circle"></ha-icon>` : ""}</span>
        <span class="choix-sol-texte">${esc(o.aide)}</span>
        <span class="choix-sol-reserve" aria-hidden="true"><i style="width:${pourcent(o.reserve_mm, 0, plafond)}%"></i><i class="max" style="width:${pourcent(o.reserve_max_mm, 0, plafond)}%"></i></span>
        <span class="choix-sol-chiffres">garde ${esc(mmFr(o.reserve_mm))} pour le gazon · ${esc(mmFr(o.reserve_max_mm))} au plus</span>
      </button>`;
    }).join("");
    const corps = `<div class="choix-sols" role="radiogroup" aria-label="${esc(c.titre)}">${options}</div>
      <p class="note choix-sol-note"><ha-icon icon="mdi:information-outline"></ha-icon><span>${enAttente
        ? "Pas encore enregistré. Une fois enregistré, le calcul de la réserve suit la nouvelle terre dès son prochain passage."
        : "En cas de doute, prendre une poignée de terre humide : elle file entre les doigts (sableuse), reste douce (limoneuse) ou colle (argileuse)."}</span></p>`;
    return this._sectionReglageHtml({
      titre: "La terre du jardin", phrase: `${c.titre} ${c.aide}`, icone: "mdi:terrain",
      cles: [c.cle], corps, classes: enAttente ? "change" : "",
      attributs: `data-cle="${esc(c.cle)}" data-choix-carte="1"`,
    });
  }

  _creneauxDepartTondeuseHtml(c) {
    const actuel = this._valeurChoix(c.cle);
    const enregistre = this._donnees?.choix?.[c.cle] ?? c.defaut;
    const enAttente = c.cle in this._brouillonChoix;
    const lecture = !this._estAdmin();
    const icones = {
      ideal_seulement: "mdi:weather-sunny",
      ideal_acceptable: "mdi:weather-sunset",
      tout_non_bloque: "mdi:clock-outline",
    };
    const options = c.options.map((o) => {
      const choisi = o.valeur === actuel;
      return `<button class="choix-sol ${choisi ? "choisi" : ""}" role="radio" aria-checked="${choisi}"
          data-action="choisir" data-choix="${esc(c.cle)}" data-valeur="${esc(o.valeur)}" ${lecture ? "disabled" : ""}>
        <span class="choix-sol-tete"><ha-icon icon="${icones[o.valeur] || "mdi:circle-outline"}"></ha-icon><b>${esc(o.titre)}</b>${o.valeur === enregistre && !choisi ? `<small>enregistré</small>` : ""}${choisi ? `<ha-icon icon="mdi:check-circle"></ha-icon>` : ""}</span>
        <span class="choix-sol-texte">${esc(o.aide)}</span>
      </button>`;
    }).join("");
    const corps = `<div class="choix-sols" role="radiogroup" aria-label="${esc(c.titre)}">${options}</div>
      <p class="note"><ha-icon icon="mdi:shield-check-outline"></ha-icon><span>Un créneau déconseillé reste visible dans les conseils, mais ne déclenche un départ que lorsque « Tout créneau non bloqué » est sélectionné explicitement.</span></p>`;
    return this._sectionReglageHtml({
      titre: "Créneau des départs automatiques", phrase: c.aide, icone: "mdi:clock-outline",
      cles: [c.cle], corps, classes: enAttente ? "change" : "",
      attributs: `data-cle="${esc(c.cle)}" data-choix-carte="1"`,
    });
  }

  _pilotageTondeuseHtml(c) {
    const actuel = this._valeurChoix(c.cle);
    const enregistre = this._donnees?.choix?.[c.cle] ?? c.defaut;
    const enAttente = c.cle in this._brouillonChoix;
    const lecture = !this._estAdmin();
    const icones = { desactive: "mdi:power-off", observation: "mdi:eye-outline", actif: "mdi:robot-mower" };
    const options = c.options.map((o) => {
      const choisi = o.valeur === actuel;
      return `<button class="choix-sol ${choisi ? "choisi" : ""}" role="radio" aria-checked="${choisi}"
          data-action="choisir" data-choix="${esc(c.cle)}" data-valeur="${esc(o.valeur)}" ${lecture ? "disabled" : ""}>
        <span class="choix-sol-tete"><ha-icon icon="${icones[o.valeur] || "mdi:circle-outline"}"></ha-icon><b>${esc(o.titre)}</b>${o.valeur === enregistre && !choisi ? `<small>enregistré</small>` : ""}${choisi ? `<ha-icon icon="mdi:check-circle"></ha-icon>` : ""}</span>
        <span class="choix-sol-texte">${esc(o.aide)}</span>
      </button>`;
    }).join("");
    const corps = `<div class="choix-sols" role="radiogroup" aria-label="${esc(c.titre)}">${options}</div>
      <p class="note"><ha-icon icon="mdi:sync"></ha-icon><span>Après un départ, la tondeuse gère seule ses retours batterie et ses redéparts. Si Gazon Intelligent la rappelle pour une condition bloquante, il envoie une seule reprise lorsque toutes les sécurités sont de nouveau réunies.</span></p>
      <p class="note alerte"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Actif doit rester éteint tant qu'un autre automatisme, notamment Node-RED, peut encore commander la tondeuse.</span></p>`;
    return this._sectionReglageHtml({
      titre: "Pilotage automatique de la tondeuse", phrase: c.aide, icone: "mdi:robot-mower",
      cles: [c.cle], corps, classes: enAttente ? "change" : "",
      attributs: `data-cle="${esc(c.cle)}" data-choix-carte="1"`,
    });
  }

  _ligneEntiteHtml(ligne) {
    const numero = /^debit_zone_(\d)$/.exec(ligne.cle)?.[1];
    const zone = numero ? (this._donnees?.zones || []).find((z) => String(z.numero) === numero && z.nom) : null;
    const l = zone ? { ...ligne, titre: `${zone.nom} (zone ${numero}) : combien de millimètres d'eau en une heure ?` } : ligne;
    const etat = this._entite(l.cle);
    const a = etat.attributes || {};
    const v = this._valeurEntite(l.cle);
    const enAttente = l.cle in this._brouillonEntites;
    const lecture = !this._estAdmin();
    const indisponible = etat.state === "unavailable" || etat.state === "unknown";
    if (l.genre === "interrupteur") {
      return `<div class="ligne ${enAttente ? "change" : ""}" data-cle="${esc(l.cle)}" data-entite="1">
        ${enAttente ? `<span class="a-enregistrer">à enregistrer</span>` : ""}
        <div class="ligne-tete">
          <span class="ligne-icone"><ha-icon icon="${esc(l.icone)}"></ha-icon></span>
          <div class="ligne-textes"><h4>${esc(l.titre)}</h4><p>${esc(l.aide)}</p></div>
          <button class="bascule" role="switch" data-action="basculer" aria-checked="${v === true}" aria-label="${esc(l.titre)}" ${lecture || indisponible ? "disabled" : ""}></button>
        </div>
        <p class="etat-bascule">${indisponible ? "Indisponible pour l'instant." : v ? "Allumé" : "Éteint"}${enAttente ? " (pas encore enregistré)" : ""}</p>
      </div>`;
    }
    const r = this._reglageEntite(l, a);
    if (numero) {
      // Zones de débit : une ligne compacte par zone (nom + valeur + curseur), sans la question
      // et l'aide complètes répétées à chaque zone — le titre de la carte les explique déjà une
      // seule fois. Le curseur (`.reglette`) garde exactement le même balisage que la ligne
      // complète ci-dessous : `_rafraichirApresChangement` le repère par ses classes pendant un
      // glissement, quelle que soit la ligne qui l'entoure.
      const nomCourt = zone ? zone.nom : `Zone ${numero}`;
      return `<div class="ligne ligne-compacte ${enAttente ? "change" : ""}" data-cle="${esc(l.cle)}" data-entite="1">
        <div class="ligne-tete">
          <span class="ligne-icone"><ha-icon icon="${esc(l.icone)}"></ha-icon></span>
          <div class="ligne-textes"><h4>${esc(nomCourt)}</h4></div>
          <output class="bulle bulle-haut">${indisponible || v === undefined ? "—" : esc(valeurFr(r, v))}</output>
          ${enAttente ? `<span class="a-enregistrer">à enregistrer</span>` : ""}
        </div>
        <div class="reglette">
          <button class="pas-btn" data-action="moins" aria-label="Moins, ${esc(nomCourt)}" ${lecture || indisponible || v <= r.minimum ? "disabled" : ""}><ha-icon icon="mdi:minus"></ha-icon></button>
          <div class="curseur-zone">
            <input type="range" min="${r.minimum}" max="${r.maximum}" step="${r.pas}" value="${v ?? r.minimum}"
              style="--rempli:${pourcent(v ?? r.minimum, r.minimum, r.maximum)}%"
              aria-label="${esc(nomCourt)}" aria-valuetext="${esc(valeurFr(r, v))}" ${lecture || indisponible ? "disabled" : ""}>
          </div>
          <button class="pas-btn" data-action="plus" aria-label="Plus, ${esc(nomCourt)}" ${lecture || indisponible || v >= r.maximum ? "disabled" : ""}><ha-icon icon="mdi:plus"></ha-icon></button>
          <output class="bulle bulle-bas" aria-hidden="true">${indisponible || v === undefined ? "—" : esc(valeurFr(r, v))}</output>
        </div>
      </div>`;
    }
    const ligneErreur = this._erreurEntite(l.cle);
    return `<div class="ligne ${enAttente ? "change" : ""} ${ligneErreur ? "en-erreur" : ""}" data-cle="${esc(l.cle)}" data-entite="1">
      ${enAttente ? `<span class="a-enregistrer">à enregistrer</span>` : ""}
      <div class="ligne-tete">
        <span class="ligne-icone"><ha-icon icon="${esc(l.icone)}"></ha-icon></span>
        <div class="ligne-textes"><h4>${esc(l.titre)}</h4><p>${esc(l.aide)}</p></div>
        <output class="bulle bulle-haut">${indisponible || v === undefined ? "—" : esc(valeurFr(r, v))}</output>
      </div>
      <div class="reglette">
        <button class="pas-btn" data-action="moins" aria-label="Moins" ${lecture || indisponible || v <= r.minimum ? "disabled" : ""}><ha-icon icon="mdi:minus"></ha-icon></button>
        <div class="curseur-zone">
          <input type="range" min="${r.minimum}" max="${r.maximum}" step="${r.pas}" value="${v ?? r.minimum}"
            style="--rempli:${pourcent(v ?? r.minimum, r.minimum, r.maximum)}%"
            aria-label="${esc(l.titre)}" aria-valuetext="${esc(valeurFr(r, v))}" ${lecture || indisponible ? "disabled" : ""}>
        </div>
        <button class="pas-btn" data-action="plus" aria-label="Plus" ${lecture || indisponible || v >= r.maximum ? "disabled" : ""}><ha-icon icon="mdi:plus"></ha-icon></button>
        <output class="bulle bulle-bas" aria-hidden="true">${indisponible || v === undefined ? "—" : esc(valeurFr(r, v))}</output>
      </div>
      <div class="ligne-pied">
        <span>${esc(valeurFr(r, r.minimum))}</span>
        <span class="conseil">${enAttente && !lecture ? `<button data-action="annuler-entite"><ha-icon icon="mdi:undo"></ha-icon>Revenir à ${esc(valeurFr(r, this._valeurEntiteReelle(l.cle)))}</button>` : ""}</span>
        <span class="borne-max">${esc(valeurFr(r, r.maximum))}</span>
      </div>
      ${ligneErreur ? `<p class="erreur" role="alert"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><span>${esc(ligneErreur)}</span></p>` : ""}
    </div>`;
  }

  _reglageEntite(l, a) {
    const unite = a.unit_of_measurement || "";
    const pas = Number(a.step) || 1;
    return {
      cle: l.cle,
      genre: l.genre === "duree" && unite === "min" ? "duree" : "nombre",
      minimum: Number.isFinite(Number(a.min)) ? Number(a.min) : 0,
      maximum: Number.isFinite(Number(a.max)) ? Number(a.max) : 100,
      pas,
      unite,
    };
  }

  _erreurEntite(cle) {
    const min = this._valeurEntite("hauteur_min_tondeuse_cm");
    const max = this._valeurEntite("hauteur_max_tondeuse_cm");
    if ((cle === "hauteur_min_tondeuse_cm" || cle === "hauteur_max_tondeuse_cm") && typeof min === "number" && typeof max === "number" && min >= max) {
      return "La hauteur la plus basse doit être plus petite que la plus haute.";
    }
    return "";
  }

  // ── Barre d'enregistrement et messages ──

  _majBarre() {
    const n = this._etat === "pret" ? this._nombreChangements() : 0;
    // Pendant l'enregistrement, la barre reste là même si les brouillons se vident un à un.
    const visible = n > 0 || this._enregistrement;
    this._barre.classList.toggle("visible", visible);
    this._barre.setAttribute("aria-hidden", String(!visible));
    if (!visible) return;
    const { erreurs } = valider(this._registre, this._toutesLesValeurs());
    const nErreurs = Object.keys(erreurs).length + (this._erreurEntite("hauteur_min_tondeuse_cm") ? 1 : 0);
    const resume = nErreurs
      ? `${nErreurs} réglage${nErreurs > 1 ? "s" : ""} à corriger<small>Consulter le message en rouge.</small>`
      : `${n} changement${n > 1 ? "s" : ""} à enregistrer<small>Rien n'est appliqué avant l'enregistrement.</small>`;
    this._barre.innerHTML = `
      <div class="resume">${this._enregistrement ? "Enregistrement…<small>Un instant.</small>" : resume}</div>
      <div class="actions">
        <button class="bouton-contour" data-action="annuler" ${this._enregistrement ? "disabled" : ""}>Annuler</button>
        ${nErreurs && !this._enregistrement
          ? `<button class="bouton-plein" data-action="voir-erreur">Voir</button>`
          : `<button class="bouton-plein" data-action="enregistrer" ${this._enregistrement ? "disabled" : ""}>Enregistrer</button>`}
      </div>`;
  }

  _afficherToast(texte, mauvais = false) {
    this._toast.className = `toast visible ${mauvais ? "mauvais" : ""}`;
    this._toast.innerHTML = `<ha-icon icon="${mauvais ? "mdi:alert-circle-outline" : "mdi:check-circle-outline"}"></ha-icon><span>${esc(texte)}</span>`;
    clearTimeout(this._minuteurToast);
    this._minuteurToast = setTimeout(() => this._toast.classList.remove("visible"), mauvais ? 6000 : 2600);
  }

  // ── Mises à jour partielles pendant un glissement ──

  _rafraichirApresChangement(cle, { depuisCurseur = false } = {}) {
    if (!depuisCurseur) {
      this._rendre();
      return;
    }
    // Le curseur tenu sous le doigt n'est JAMAIS reconstruit (le glissement s'arrêterait net) :
    // on remplace tout ce qui l'entoure dans sa ligne, puis les dessins, onglets et la barre.
    const fabriquer = (html) => {
      const t = document.createElement("template");
      t.innerHTML = html.trim();
      return t.content.firstElementChild;
    };
    const ligne = this._page.querySelector(`[data-cle="${cle}"]`);
    const reglette = ligne?.querySelector(".reglette");
    const entite = ligne?.dataset.entite === "1";
    if (ligne && reglette) {
      const neuve = fabriquer(entite ? this._ligneEntiteHtml(this._ligneInstallation(cle)) : this._ligneHtml(this._reglage(cle)));
      const avant = [];
      const apres = [];
      let passee = false;
      for (const enfant of [...neuve.children]) {
        if (enfant.classList.contains("reglette")) {
          passee = true;
          const range = reglette.querySelector('input[type="range"]');
          const neuf = enfant.querySelector('input[type="range"]');
          range.style.cssText = neuf.style.cssText;
          range.setAttribute("aria-valuetext", neuf.getAttribute("aria-valuetext") || "");
          const boutons = reglette.querySelectorAll(".pas-btn");
          enfant.querySelectorAll(".pas-btn").forEach((b, i) => { boutons[i].disabled = b.disabled; });
          const bulle = reglette.querySelector(".bulle-bas");
          const neuveBulle = enfant.querySelector(".bulle-bas");
          if (bulle && neuveBulle) bulle.textContent = neuveBulle.textContent;
        } else {
          (passee ? apres : avant).push(enfant);
        }
      }
      for (const enfant of [...ligne.children]) if (enfant !== reglette) enfant.remove();
      reglette.before(...avant);
      reglette.after(...apres);
      ligne.className = neuve.className;
    }
    if (!entite) {
      // Une contrainte croisée peut faire apparaître (ou disparaître) un message sur une autre ligne.
      for (const autre of this._page.querySelectorAll(".ligne[data-cle]:not([data-entite])")) {
        const r = this._reglage(autre.dataset.cle);
        if (autre === ligne || !r || r.genre === "table_mois") continue;
        const neuve = fabriquer(this._ligneHtml(r));
        const texte = (el) => el.querySelector(".erreur")?.textContent.trim() || "";
        if (texte(neuve) !== texte(autre)) autre.replaceWith(neuve);
      }
    }
    this._rafraichirDessins();
    const groupes = [...this._registre.groupes, ONGLET_INSTALLATION];
    for (const bouton of this._page.querySelectorAll(".onglets [data-onglet]")) {
      const g = groupes.find((x) => x.cle === bouton.dataset.onglet);
      if (g) bouton.replaceWith(fabriquer(this._ongletHtml(g, bouton.getAttribute("aria-selected") === "true")));
    }
    this._majBarre();
  }

  _rafraichirDessins() {
    for (const bloc of this._page.querySelectorAll("[data-dessin]")) bloc.innerHTML = this._dessinHtml(bloc.dataset.dessin);
  }

  _rafraichirValeursReglages() {
    if (this._vue !== "reglages" || !this._page) return;
    for (const ligne of this._page.querySelectorAll('.ligne[data-entite="1"][data-cle]')) {
      this._rafraichirLigneEntite(ligne);
    }
    this._rafraichirPompeInstallation();
    this._rafraichirEntreesMeteoInstallation();
    this._majBarre();
  }

  _rafraichirLigneEntite(ligne) {
    const cle = ligne.dataset.cle;
    const description = this._ligneInstallation(cle);
    const etat = description ? this._entite(cle) : null;
    if (!description || !etat) return;
    const indisponible = etat.state === "unavailable" || etat.state === "unknown";
    const valeur = this._valeurEntite(cle);
    const enAttente = cle in this._brouillonEntites;
    ligne.classList.toggle("change", enAttente);
    const attente = ligne.querySelector(".a-enregistrer");
    if (enAttente && !attente) ligne.insertAdjacentHTML("afterbegin", '<span class="a-enregistrer">à enregistrer</span>');
    if (!enAttente) attente?.remove();

    if (description.genre === "interrupteur") {
      const bouton = ligne.querySelector(".bascule");
      if (bouton) {
        bouton.setAttribute("aria-checked", String(valeur === true));
        bouton.disabled = !this._estAdmin() || indisponible;
      }
      const texte = ligne.querySelector(".etat-bascule");
      if (texte) texte.textContent = `${indisponible ? "Indisponible pour l'instant." : valeur ? "Allumé" : "Éteint"}${enAttente ? " (pas encore enregistré)" : ""}`;
      return;
    }

    const reglage = this._reglageEntite(description, etat.attributes || {});
    const texte = indisponible || valeur === undefined ? "—" : valeurFr(reglage, valeur);
    for (const bulle of ligne.querySelectorAll(".bulle")) bulle.textContent = texte;
    const range = ligne.querySelector('input[type="range"]');
    if (range) {
      const affichee = valeur ?? reglage.minimum;
      range.min = String(reglage.minimum);
      range.max = String(reglage.maximum);
      range.step = String(reglage.pas);
      range.value = String(affichee);
      range.style.setProperty("--rempli", `${pourcent(affichee, reglage.minimum, reglage.maximum)}%`);
      range.setAttribute("aria-valuetext", valeurFr(reglage, valeur));
      range.disabled = !this._estAdmin() || indisponible;
    }
    const [moins, plus] = ligne.querySelectorAll(".pas-btn");
    if (moins) moins.disabled = !this._estAdmin() || indisponible || valeur <= reglage.minimum;
    if (plus) plus.disabled = !this._estAdmin() || indisponible || valeur >= reglage.maximum;
    const erreur = this._erreurEntite(cle);
    ligne.classList.toggle("en-erreur", Boolean(erreur));
    const blocErreur = ligne.querySelector(".erreur");
    if (blocErreur) {
      if (erreur) blocErreur.querySelector("span").textContent = erreur;
      else blocErreur.remove();
    } else if (erreur) {
      ligne.insertAdjacentHTML("beforeend", `<p class="erreur" role="alert"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><span>${esc(erreur)}</span></p>`);
    }
  }

  _rafraichirPompeInstallation() {
    const ligne = this._page.querySelector('[data-cle="pompe"] .ligne-textes p');
    const choisie = this._brouillonPompe !== undefined ? this._brouillonPompe : this._donnees?.pompe_choix?.choisie || "";
    if (!ligne) return;
    const etat = choisie ? this._hass.states[choisie] : null;
    ligne.textContent = !choisie ? "Aucune : la page n'en montre pas."
      : !etat ? "Introuvable dans Home Assistant."
      : `En ce moment : ${etat.state === "on" ? "en marche" : etat.state === "off" ? "arrêtée" : valeurEtat(etat)}.`;
  }

  _rafraichirEntreesMeteoInstallation() {
    for (const ligne of this._page.querySelectorAll("tr[data-source-meteo]")) {
      const source = this._sourceMeteo(ligne.dataset.sourceMeteo);
      if (!source) continue;
      const lecture = this._lectureSource(source);
      const deTravers = lecture.etat && source.domaine && !entreeAcceptee(source, source.entity_id, lecture.etat.attributes || {}, lecture.etat.state);
      const statuts = {
        ok: ["ok", "mdi:check-circle-outline", lecture.statut === "ok" && !source.numerique && !deTravers ? "répond" : "mesure lue"],
        absente: ["", "mdi:minus-circle-outline", "non branchée"],
        introuvable: ["retient", "mdi:help-circle-outline", "entité introuvable"],
        indisponible: ["retient", "mdi:alert-outline", "indisponible"],
        illisible: ["retient", "mdi:alert-outline", "valeur illisible"],
      };
      const [ton, icone, libelle] = deTravers ? ["retient", "mdi:alert-outline", "unité inattendue"] : statuts[lecture.statut];
      ligne.className = ton;
      const valeur = ligne.querySelector(".entree-valeur");
      if (valeur) valeur.innerHTML = lecture.etat ? `${esc(valeurEtat(lecture.etat))}<small>${esc(ilYA(lecture.etat.last_updated))}</small>` : "—";
      const statut = ligne.querySelector(".entree-statut .statut");
      if (statut) {
        statut.className = `statut ${ton}`;
        statut.innerHTML = `<ha-icon icon="${icone}"></ha-icon>${esc(libelle)}`;
        if (deTravers) statut.title = this._unitesAttendues(source);
        else statut.removeAttribute("title");
      }
    }
  }

  _ligneInstallation(cle) {
    return INSTALLATION.flatMap((s) => s.lignes).find((l) => l.cle === cle);
  }

  // ── Événements ──

  _surSaisie(e) {
    const cible = e.target;
    if (this._dialogue?.nom === "entree" && cible.id === "dlg-recherche") {
      // Seule la liste change : le champ garde le curseur, la fenêtre sa position.
      this._dialogue.recherche = cible.value;
      const liste = this._fenetre.querySelector("[data-liste-entites]");
      const ligne = this._sourceMeteo(this._dialogue.cle);
      if (liste && ligne) liste.innerHTML = this._choixEntitesHtml(this._dialogue, ligne);
      return;
    }
    if (this._dialogue?.nom === "lame" && this._fenetre.contains(cible)) {
      if (cible.id === "dlg-lame-cm") this._dialogue.valeur = cible.value;
      this._majLameDialogue();
      return;
    }
    if (this._dialogue?.nom === "debit" && this._fenetre.contains(cible)) {
      const d = this._dialogue;
      if (cible.id === "dlg-debit") d.valeur = cible.value;
      else if (cible.id === "dlg-debit-duree") d.duree = cible.value;
      else if (cible.id === "dlg-debit-haut") d.haut = cible.value;
      this._majDebitDialogue();
      return;
    }
    if (cible.id === "recherche-reglages") {
      // Même principe : seuls les résultats et la famille affichée changent, le champ garde le curseur.
      this._rechercheReglages = cible.value;
      this._majRecherche();
      return;
    }
    if (this._fenetre.contains(cible)) return;
    if (!cible.matches?.('input[type="range"]')) return;
    const ligne = cible.closest("[data-cle]");
    if (!ligne) return;
    const cle = ligne.dataset.cle;
    const brute = Number(cible.value);
    if (ligne.dataset.entite === "1") {
      const r = this._reglageEntite(this._ligneInstallation(cle), this._entite(cle)?.attributes || {});
      this._changerEntite(cle, caler(r, brute));
    } else {
      const r = this._reglage(cle);
      // Une échelle à deux pas : le curseur donne une POSITION, pas une valeur.
      this._changer(cle, echelleDe(r) ? valeurDePosition(r, brute) : caler(r, brute));
    }
    this._rafraichirApresChangement(cle, { depuisCurseur: true });
  }

  _surChangement(e) {
    const cible = e.target;
    if (this._dialogue && this._fenetre.contains(cible)) {
      if (cible.dataset.dlg === "entite" && this._dialogue.nom === "entree") {
        this._dialogue.choix = cible.value;
        this._dialogue.erreur = null;
        this._majPiedEntree();
      } else if (cible.dataset.dlg === "mode") {
        this._dialogue.choix = cible.value;
        this._redessinerDialogue();
      } else if (cible.dataset.dlg === "produit") {
        // On garde la date et la note déjà saisies.
        const date = this._fenetre.querySelector("#dlg-date")?.value;
        const note = this._fenetre.querySelector("#dlg-note")?.value;
        this._dialogue.produit = cible.value;
        this._redessinerDialogue();
        if (date) this._fenetre.querySelector("#dlg-date").value = date;
        if (note) this._fenetre.querySelector("#dlg-note").value = note;
      }
      return;
    }
    if (cible.matches?.('select[data-role="pompe"]')) {
      this._changerPompe(cible.value);
      this._rendre();
      return;
    }
    if (cible.matches?.('select[data-role="garage-tondeuse"]')) {
      this._changerGarageTondeuse(cible.value);
      this._rendre();
      return;
    }
    if (cible.matches?.('input[data-alerte-heure]')) {
      const minute = minuteDepuisChamp(cible.value);
      if (minute === null) return;
      const heures = { ...this._valeurAlerte("heures_calmes"), [cible.dataset.alerteHeure]: minute };
      this._changerAlerte("heures_calmes", heures);
      this._rendre();
      return;
    }
    if (cible.matches?.('select[data-role="instance"]')) {
      if (this._nombreChangements()) {
        cible.value = this._donnees.entry_id;
        this._afficherToast("Enregistrer ou annuler les changements en cours avant de continuer.", true);
        return;
      }
      this._charger(cible.value);
      return;
    }
    if (cible.matches?.('input[type="range"]')) {
      // Fin du glissement (ou flèche du clavier) : un rendu complet remet tout d'aplomb.
      this._renduEnAttente = false;
      this._rendre();
    }
  }

  // Rend vrai si le clic concernait la navigation, la base de contrôle ou une fenêtre.
  _surClicAccueil(e) {
    const cible = e.target;
    if (cible === this._fenetre) {
      // Un clic sur le fond sombre ferme la fenêtre.
      this._fermerDialogue();
      return true;
    }
    if (this._fenetre.contains(cible)) {
      const bouton = cible.closest?.("button");
      if (!bouton || bouton.disabled) return true;
      if (bouton.hasAttribute("data-fermer")) this._fermerDialogue();
      else if (bouton.hasAttribute("data-valider")) this._validerDialogue();
      else if (bouton.dataset.question !== undefined && this._dialogue?.nom === "conseil_ia") {
        const zone = this._fenetre.querySelector("#dlg-question");
        if (zone) {
          zone.value = bouton.dataset.question;
          zone.focus();
        }
      } else if (bouton.dataset.debitUtiliser !== undefined && this._dialogue?.nom === "debit") {
        this._dialogue.valeur = bouton.dataset.debitUtiliser;
        this._redessinerDialogue();
      } else if (bouton.dataset.dlg && this._dialogue?.nom === "arroser") {
        const d = this._dialogue;
        if (bouton.dataset.dlg === "dose-moins") d.mm = Math.max(0.5, Math.round((d.mm - 0.5) * 2) / 2);
        else if (bouton.dataset.dlg === "dose-plus") d.mm = Math.min(30, Math.round((d.mm + 0.5) * 2) / 2);
        else if (bouton.dataset.mm) d.mm = Number(bouton.dataset.mm);
        this._redessinerDialogue();
      }
      return true;
    }
    const vue = cible.closest?.("[data-vue]");
    if (vue) {
      this._choisirVue(vue.dataset.vue);
      return true;
    }
    const onglet = cible.closest?.("[data-onglet-accueil]");
    if (onglet) {
      this._ongletAccueil = onglet.dataset.ongletAccueil;
      this._oublierLesConfirmations();
      this._rendre();
      this._page.scrollTo({ top: 0 });
      if (this._ongletAccueil === "arrosage") this._chargerHistorique();
      return true;
    }
    const dialogue = cible.closest?.("[data-dialogue]");
    if (dialogue) {
      if (!dialogue.disabled) {
        this._ouvrirDialogue(dialogue.dataset.dialogue, {
          produit: dialogue.dataset.produit,
          entree: dialogue.dataset.entree,
          mode: dialogue.dataset.mode,
          numero: dialogue.dataset.zone,
        });
      }
      return true;
    }
    const commande = cible.closest?.("[data-commande]");
    if (commande) {
      if (!commande.disabled) this._commande(commande.dataset.commande, commande);
      return true;
    }
    const demande = cible.closest?.("[data-garage-demander]");
    if (demande) {
      if (!demande.disabled) {
        this._garageConfirmation = demande.dataset.garageDemander;
        this._rendre();
      }
      return true;
    }
    if (cible.closest?.("[data-garage-annuler]")) {
      this._garageConfirmation = undefined;
      this._rendre();
      return true;
    }
    const departTondeuse = cible.closest?.("[data-tondeuse-demander]");
    if (departTondeuse) {
      if (!departTondeuse.disabled) {
        this._tondeuseConfirmation = departTondeuse.dataset.tondeuseDemander;
        this._rendre();
      }
      return true;
    }
    if (cible.closest?.("[data-tondeuse-annuler]")) {
      this._tondeuseConfirmation = undefined;
      this._rendre();
      return true;
    }
    const note = cible.closest?.("[data-bascule-note]");
    if (note) {
      // Dépliage local, sans rendu : un rendu replierait les autres notes.
      note.classList.toggle("ouverte");
      return true;
    }
    if (cible.closest?.('[data-action-locale="historique-tout"]')) {
      this._historiqueTout = !this._historiqueTout;
      this._rendre();
      return true;
    }
    return false;
  }

  _changerEntite(cle, valeur) {
    if (egal(valeur, this._valeurEntiteReelle(cle))) delete this._brouillonEntites[cle];
    else this._brouillonEntites[cle] = valeur;
  }

  _surClic(e) {
    if (this._surClicAccueil(e)) return;
    const modeReglage = e.target.closest?.("[data-mode-reglage]");
    if (modeReglage) {
      this._modeReglage = modeReglage.dataset.modeReglage;
      this._rendre();
      return;
    }
    const onglet = e.target.closest?.("[data-onglet]");
    if (onglet) {
      this._viderRecherche();
      this._onglet = onglet.dataset.onglet;
      this._moisChoisi = {};
      this._rendre();
      this.shadowRoot.querySelector(".page")?.scrollTo({ top: 0 });
      return;
    }
    const mois = e.target.closest?.("[data-mois]");
    const tableau = mois?.closest("[data-cle]")?.dataset.cle;
    if (mois && tableau) {
      this._moisChoisi = { ...this._moisChoisi, [tableau]: Number(mois.dataset.mois) };
      this._rendre();
      return;
    }
    const bouton = e.target.closest?.("[data-action]");
    if (!bouton || bouton.disabled) return;
    const action = bouton.dataset.action;
    const ligne = bouton.closest("[data-cle]");
    const cle = ligne?.dataset.cle;
    switch (action) {
      case "menu":
        this.dispatchEvent(new CustomEvent("hass-toggle-menu", { bubbles: true, composed: true }));
        return;
      case "recharger":
        this._charger(this._donnees?.entry_id);
        return;
      case "aller-reglage":
        this._allerAuReglage(cle, bouton.dataset.cibleOnglet);
        return;
      case "regler-garage":
        // Les automatismes du volet vivent dans Réglages → Installation : on y va et on y surligne le premier.
        this._choisirVue("reglages");
        this._allerAuReglage("tondeuse_garage_ouvrir_avant_depart", ONGLET_INSTALLATION.cle);
        return;
      case "moins":
      case "plus":
        this._pas(ligne, action === "plus" ? 1 : -1);
        return;
      case "revenir":
        this._changer(cle, copie(this._defaut(cle)));
        this._rendre();
        return;
      case "mois-moins":
      case "mois-plus":
      case "mois-revenir":
        this._pasMois(action, cle);
        return;
      case "tout-revenir":
        const groupesARestaurer = String(bouton.dataset.groupes || bouton.dataset.groupe || "")
          .split(",").filter(Boolean);
        for (const r of this._registre.reglages) {
          if (groupesARestaurer.includes(r.groupe)) this._changer(r.cle, copie(r.defaut));
        }
        this._rendre();
        this._afficherToast("Valeurs conseillées restaurées. Utiliser « Enregistrer » pour les conserver.");
        return;
      case "profil-gazon": {
        const profil = PROFILS_GAZON.find((p) => p.cle === bouton.dataset.profil);
        if (!profil) return;
        for (const [cleProfil, valeur] of Object.entries(profil.valeurs)) {
          if (this._reglage(cleProfil)) this._changer(cleProfil, copie(valeur));
        }
        for (const [cleProfil, valeur] of Object.entries(profil.choix || {})) {
          if ((this._registre.choix || []).some((c) => c.cle === cleProfil)) this._changerChoix(cleProfil, valeur);
        }
        this._rendre();
        this._afficherToast(`Profil « ${profil.titre} » préparé. Utiliser « Enregistrer » pour l'appliquer.`);
        return;
      }
      case "profil-pluie":
        this._changer("arrosage_sensibilite_pluie", Number(bouton.dataset.valeur));
        this._rendre();
        return;
      case "mode-revenir": {
        const section = (DISPOSITION.modes || []).find((s) => s.mode === this._modeVisible());
        for (const cleMode of section?.cles || []) {
          const r = this._reglage(cleMode);
          if (r) this._changer(cleMode, copie(r.defaut));
        }
        this._rendre();
        this._afficherToast("Valeurs conseillées restaurées pour ce mode. Utiliser « Enregistrer » pour les conserver.");
        return;
      }
      case "basculer":
        this._changerEntite(cle, !(this._valeurEntite(cle) === true));
        this._rendre();
        return;
      case "basculer-reglage":
        this._changer(cle, !(this._valeur(cle) === true));
        this._rendre();
        return;
      case "annuler-entite":
        delete this._brouillonEntites[cle];
        this._rendre();
        return;
      case "choisir": {
        const cleChoix = bouton.dataset.choix;
        const valeur = bouton.dataset.valeur;
        this._changerChoix(cleChoix, valeur);
        this._rendre();
        return;
      }
      case "alerte-bascule":
        this._changerAlerte("alertes", !this._valeurAlerte("alertes"));
        this._rendre();
        return;
      case "alerte-categorie": {
        const categories = { ...this._valeurAlerte("categories") };
        const categorie = bouton.dataset.valeur;
        categories[categorie] = categories[categorie] === false;
        this._changerAlerte("categories", categories);
        this._rendre();
        return;
      }
      case "alerte-source":
        this._changerAlerte("source", bouton.dataset.valeur || "integration");
        this._rendre();
        return;
      case "alerte-niveau":
        this._changerAlerte("niveau_minimal", bouton.dataset.valeur || "information");
        this._rendre();
        return;
      case "alerte-heures-calmes": {
        const heures = { ...this._valeurAlerte("heures_calmes") };
        heures.active = !heures.active;
        this._changerAlerte("heures_calmes", heures);
        this._rendre();
        return;
      }
      case "alerte-telephone": {
        const choisis = new Set(this._valeurAlerte("cibles"));
        if (choisis.has(bouton.dataset.valeur)) choisis.delete(bouton.dataset.valeur);
        else choisis.add(bouton.dataset.valeur);
        this._changerAlerte("cibles", [...choisis]);
        this._rendre();
        return;
      }
      case "alerte-ia":
        this._changerAlerte("ia", bouton.dataset.valeur || "");
        this._rendre();
        return;
      case "annuler-entites":
        delete this._brouillonAlertes.cibles;
        delete this._brouillonAlertes.ia;
        this._brouillonPompe = undefined;
        this._brouillonGarageTondeuse = undefined;
        this._rendre();
        return;
      case "annuler-installation":
        this._brouillonEntites = {};
        this._brouillonChoix = {};
        for (const cleAlerte of Object.keys(this._brouillonAlertes)) {
          if (!["cibles", "ia"].includes(cleAlerte)) delete this._brouillonAlertes[cleAlerte];
        }
        for (const cleReglage of Object.keys(this._brouillon)) {
          if (this._reglage(cleReglage)?.groupe === "installation") delete this._brouillon[cleReglage];
        }
        this._rendre();
        return;
      case "annuler":
        this._brouillon = {};
        this._brouillonEntites = {};
        this._brouillonChoix = {};
        this._brouillonAlertes = {};
        this._brouillonPompe = undefined;
        this._brouillonGarageTondeuse = undefined;
        this._rendre();
        this._afficherToast("Changements annulés.");
        return;
      case "voir-erreur":
        this._allerALErreur();
        return;
      case "enregistrer":
        this._enregistrer();
        return;
      default:
    }
  }

  _pas(ligne, sens) {
    const cle = ligne.dataset.cle;
    if (ligne.dataset.entite === "1") {
      const r = this._reglageEntite(this._ligneInstallation(cle), this._entite(cle)?.attributes || {});
      const v = this._valeurEntite(cle) ?? r.minimum;
      this._changerEntite(cle, caler(r, v + sens * r.pas));
    } else {
      const r = this._reglage(cle);
      this._changer(cle, voisine(r, this._valeur(cle), sens));
    }
    this._rendre();
  }

  _pasMois(action, cle) {
    const r = this._reglage(cle);
    if (!r || r.genre !== "table_mois") return;
    const i = this._moisChoisi[r.cle] ?? (this._contexte().maintenant.mois - 1);
    const valeurs = [...this._valeur(r.cle)];
    if (action === "mois-revenir") valeurs[i] = r.defaut[i];
    else valeurs[i] = caler(r, valeurs[i] + (action === "mois-plus" ? r.pas : -r.pas));
    this._moisChoisi = { ...this._moisChoisi, [r.cle]: i };
    this._changer(r.cle, valeurs);
    this._rendre();
  }

  _allerALErreur() {
    // Une recherche en cours masque la famille : le réglage en erreur doit redevenir visible.
    this._viderRecherche();
    const { erreurs } = valider(this._registre, this._toutesLesValeurs());
    const cle = Object.keys(erreurs)[0];
    if (cle) {
      const groupe = this._reglage(cle)?.groupe;
      if (groupe && groupe !== this._onglet) {
        this._onglet = groupe;
        this._rendre();
      }
    } else if (this._erreurEntite("hauteur_min_tondeuse_cm") && this._onglet !== ONGLET_INSTALLATION.cle) {
      this._onglet = ONGLET_INSTALLATION.cle;
      this._rendre();
    }
    const cible = this.shadowRoot.querySelector(".ligne.en-erreur");
    cible?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async _enregistrer() {
    if (this._enregistrement || !this._nombreChangements()) return;
    const { erreurs } = valider(this._registre, this._toutesLesValeurs());
    if (Object.keys(erreurs).length || this._erreurEntite("hauteur_min_tondeuse_cm")) {
      this._allerALErreur();
      return;
    }
    this._enregistrement = true;
    this._rendre();
    let echec = null;
    try {
      const alertes = Object.keys(this._brouillonAlertes).length ? { ...this._brouillonAlertes } : null;
      const pompe = this._brouillonPompe;
      const garageTondeuse = this._brouillonGarageTondeuse;
      if (Object.keys(this._brouillon).length || Object.keys(this._brouillonChoix).length || alertes || pompe !== undefined || garageTondeuse !== undefined) {
        const reponse = await this._hass.callWS({
          type: WS_ECRIRE,
          entry_id: this._donnees.entry_id,
          valeurs: this._brouillon,
          choix: this._brouillonChoix,
          ...(alertes ? { notifications: alertes } : {}),
          ...(pompe !== undefined ? { pompe: pompe || null } : {}),
          ...(garageTondeuse !== undefined ? { garage_tondeuse: garageTondeuse || null } : {}),
        });
        if (reponse?.ok === false) {
          const premiere = Object.entries(reponse.erreurs || {})[0];
          // Le message des alertes se suffit ; celui d'un réglage suit son titre.
          const titre = premiere && !["notifications", "pompe", "garage_tondeuse"].includes(premiere[0]) ? `${this._reglage(premiere[0])?.titre || premiere[0]} ` : "";
          throw new Error(premiere ? `${titre}${premiere[1]}` : "valeurs refusées");
        }
        this._donnees = {
          ...this._donnees,
          valeurs: reponse.valeurs,
          choix: reponse.choix ?? this._donnees.choix,
          notifications: reponse.notifications ?? this._donnees.notifications,
          ...(reponse.pompe_choix ? { pompe: reponse.pompe ?? null, pompe_choix: reponse.pompe_choix } : {}),
          ...(reponse.garage_tondeuse ? { garage_tondeuse: reponse.garage_tondeuse } : {}),
        };
        this._brouillon = {};
        this._brouillonChoix = {};
        this._brouillonAlertes = {};
        this._brouillonPompe = undefined;
        this._brouillonGarageTondeuse = undefined;
      }
      const cles = Object.keys(this._brouillonEntites).sort((a, b) => {
        const rang = (x) => (ORDRE_ECRITURE.includes(x) ? ORDRE_ECRITURE.indexOf(x) : ORDRE_ECRITURE.length);
        return rang(a) - rang(b);
      });
      for (const cle of cles) {
        const valeur = this._brouillonEntites[cle];
        const entityId = this._donnees.entites[cle];
        if (entityId.startsWith("switch.")) {
          await this._hass.callService("switch", valeur ? "turn_on" : "turn_off", { entity_id: entityId }, undefined, false);
        } else {
          await this._hass.callService("number", "set_value", { entity_id: entityId, value: valeur }, undefined, false);
        }
        this._attenteEntites[cle] = { valeur, depuis: Date.now() };
        delete this._brouillonEntites[cle];
      }
    } catch (e) {
      echec = erreurLisible(e);
    }
    this._enregistrement = false;
    this._aChange();
    this._rendre();
    if (echec) this._afficherToast(`Pas enregistré : ${echec}`, true);
    else this._afficherToast("C'est enregistré.");
  }
}

if (!customElements.get("gazon-intelligent-panel")) {
  customElements.define("gazon-intelligent-panel", GazonIntelligentPanel);
}
