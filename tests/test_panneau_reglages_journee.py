"""Réglages d'après la maquette : « Ce que cela donne sur la journée », « Par défaut : X · Rétablir », résultats dans la page.

Trois reprises de la maquette, figées ici (le vrai JS est exécuté dans Node) :

1. Réglages › Arrosage ouvre sur un bloc vert, « Ce que cela donne sur la journée » : la frise des 24 heures avec les
   trois heures du matin (ouverture, fin idéale, fin acceptable). Il suit le brouillon en direct, ne montre ni
   « maintenant » ni cycles faits ni séance en cours, et la canicule ou un semis ne le changent pas : ce sont des
   réglages, pas l'état d'aujourd'hui. Il ne vit que dans Arrosage.
2. Chaque réglage dit sa valeur par défaut, toujours ; « Rétablir » n'apparaît que si la valeur a changé et que
   l'on peut la modifier.
3. La recherche remplace la famille ouverte, dans la page, par « N résultats » (sans en cacher aucun) ; la famille
   reste dans la page, masquée, pour que le brouillon survive.
"""

from __future__ import annotations

import json
from pathlib import Path
import re
import shutil
import subprocess
import unittest


ROOT = Path(__file__).resolve().parents[1]
PANNEAU = ROOT / "custom_components" / "gazon_intelligent" / "frontend" / "gazon-intelligent-panel.js"
NODE = shutil.which("node")

SCRIPT = r"""
const fs = require("fs");
const vm = require("vm");
const { chemin, cas } = JSON.parse(fs.readFileSync(0, "utf8"));
const ctx = {
  HTMLElement: class {},
  customElements: { get: () => undefined, define: (nom, classe) => { ctx.Classe = classe; } },
  console, structuredClone,
};
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(chemin, "utf8"), ctx);
const REGLAGES = {
  tonte_fenetre_ideale_debut: 600, tonte_fenetre_ideale_fin: 840,
  tonte_soir_avant_coucher: 300, tonte_soir_apres_coucher: 30,
  arrosage_ouverture: 225, arrosage_fin_optimale: 480, arrosage_fin_acceptable: 600,
  graines_fenetre_debut: 510, graines_fenetre_fin: 960,
};
const GROUPES = [
  { cle: "tonte", titre: "Tonte", icone: "mdi:robot-mower", phrase: "t" },
  { cle: "arrosage", titre: "Arrosage", icone: "mdi:water", phrase: "a" },
  { cle: "installation", titre: "Installation", icone: "mdi:tune", phrase: "i" },
];
const sorties = cas.map((c) => {
  const p = Object.create(ctx.Classe.prototype);
  p._toutesLesValeurs = () => ({ ...REGLAGES, ...(c.valeurs || {}) });
  p._a = (cle, nom) => (c.attrs?.[cle] || {})[nom];
  p._arrosageEnCours = () => Boolean(c.enCours);
  p._fuseau = () => "Europe/Paris";
  p._previsions = undefined;
  p._estAdmin = () => c.admin !== false;
  const contexte = {
    maintenant: c.sansHeure ? {} : { annee: 2026, mois: 9, jour: 17, minute: 12 * 60 },
    soleil: { lever: 450, coucher: 1200 },
    semis: c.mode ? { mode: c.mode, age: 3, coupes: 0 } : null,
  };
  p._contexte = () => contexte;
  if (c.quoi === "frise") return p._rubanJourHtml(contexte, { lignes: c.lignes || ["arrosage"], reglage: c.reglage !== false });
  if (c.quoi === "bloc") return p._journeeArrosageReglagesHtml(contexte);
  if (c.quoi === "dessin") return p._dessinHtml("journee_arrosage_reglages");
  if (c.quoi === "conseil") {
    const r = { cle: "x", titre: "X", defaut: c.defaut, minimum: 0, maximum: 1000, unite: "min", genre: "nombre" };
    return JSON.stringify({ html: p._conseilHtml(r, c.valeur), attendu: ctx.valeurFr(r, c.defaut) });
  }
  if (c.quoi === "navig") {
    // Navigation pendant une recherche : le champ contient « vent », la famille est masquée, les résultats sont montrés.
    const liste = { hidden: false, innerHTML: "" }, groupe = { hidden: true }, champ = { value: "vent" };
    p.shadowRoot = {
      querySelector: (s) => (s === "[data-liste-recherche]" ? liste : s === "[data-contenu-groupe]" ? groupe
        : s === "#recherche-reglages" ? champ : s === ".page" ? { scrollTo() {} } : null),
    };
    p._rechercheReglages = c.recherche === undefined ? "vent" : c.recherche;
    p._indexReglages = () => [];
    p._onglet = c.depart || "arrosage";
    p._moisChoisi = {};
    p._donnees = { registre: {} };  // `_registre` est un accesseur : il lit `_donnees.registre`
    p._surClicAccueil = () => false;
    let rendus = 0;
    p._rendre = () => { rendus += 1; };
    if (c.action === "onglet") {
      p._surClic({ target: { closest: (s) => (s === "[data-onglet]" ? { dataset: { onglet: "tonte" } } : null) } });
    } else {
      const origine = ctx.valider;
      vm.runInContext('valider = () => ({ erreurs: { tonte_vent_bloque: "trop haut" } })', ctx);
      p._reglage = () => ({ groupe: "tonte" });
      p._allerALErreur();
      ctx.valider = origine;
    }
    return JSON.stringify({ recherche: p._rechercheReglages, champ: champ.value, groupeCache: groupe.hidden, listeCachee: liste.hidden, onglet: p._onglet, rendus });
  }
  // La page Réglages : on remplace ce qui n'est pas l'objet du test par des repères.
  p._donnees = { registre: { groupes: GROUPES, reglages: [] }, titre: "Pelouse test" };
  p._registre = p._donnees.registre;
  p._onglet = c.onglet;
  p._brouillon = {}; p._brouillonEntites = {}; p._brouillonChoix = {}; p._brouillonAlertes = {};
  p._rechercheReglages = c.recherche || "";
  p._introReglagesHtml = () => "<!--INTRO-->";
  p._rechercheReglagesHtml = () => "<!--RECHERCHE-->";
  p._profilGazonHtml = () => "<!--PROFIL-->";
  p._groupeHtml = (g) => `<!--GROUPE ${g.cle}-->`;
  p._installationHtml = () => "<!--INSTALLATION-->";
  p._entitesHtml = () => "<!--ENTITES-->";
  p._dessinHtml = (nom) => `<!--DESSIN ${nom}-->`;
  p._indexReglages = () => [
    { cle: "tonte_vent_bloque", titre: "Vent maximal", aide: "Au-delà, la tonte attend.", ongletCle: "tonte", ongletTitre: "Tonte", ongletIcone: "mdi:robot-mower", section: "Vent" },
    { cle: "arrosage_ouverture", titre: "Ouverture du matin", aide: "", ongletCle: "arrosage", ongletTitre: "Arrosage", ongletIcone: "mdi:water", section: "" },
  ];
  if (c.quoi === "maj") {
    const el = (hidden) => ({ hidden, innerHTML: "" });
    const liste = el(true), groupe = el(false);
    p.shadowRoot = { querySelector: (s) => (s === "[data-liste-recherche]" ? liste : s === "[data-contenu-groupe]" ? groupe : null) };
    p._rechercheReglages = c.recherche;
    p._majRecherche();
    return JSON.stringify({ listeCachee: liste.hidden, groupeCache: groupe.hidden, html: liste.innerHTML });
  }
  return p._corpsReglagesHtml();
});
process.stdout.write(JSON.stringify(sorties));
"""


def _rendre(cas: list[dict]) -> list[str]:
    assert NODE
    sortie = subprocess.run(
        [NODE, "-e", SCRIPT], input=json.dumps({"chemin": str(PANNEAU), "cas": cas}),
        capture_output=True, text=True, check=True, timeout=60,
    )
    # Les heures françaises utilisent des espaces insécables, et l'apostrophe est échappée dans le HTML :
    # on compare avec des espaces simples et l'apostrophe lue comme le navigateur la lit.
    return [html.replace("\u00a0", " ").replace("&#39;", "'") for html in json.loads(sortie.stdout)]


def _un(**cas) -> str:
    (html,) = _rendre([cas])
    return html


def _bandes(html: str) -> list[tuple[str, float, float]]:
    return [(c, float(g), float(w)) for c, g, w in re.findall(
        r'<i class="bande ([^"]*)" style="left:([\d.]+)%;width:([\d.]+)%"></i>', html)]


@unittest.skipUnless(NODE, "Node n'est pas installé")
class FriseDesReglagesTests(unittest.TestCase):
    def test_la_legende_dit_les_trois_heures_du_matin(self) -> None:
        html = _un(quoi="frise")
        self.assertIn("possible à partir de 3 h 45, idéal jusqu'à 8 h 00, au plus tard à 10 h 00", html)
        self.assertIn('<span class="rang-nom">Arrosage du matin</span>', html)
        self.assertIn('class="ruban-jour reglage"', html)

    def test_l_ideal_est_plein_et_le_possible_est_estompe_aux_bonnes_heures(self) -> None:
        bandes = _bandes(_un(quoi="frise"))
        pc = lambda minutes: minutes / 14.4  # noqa: E731
        ideal = [b for b in bandes if b[0] == "b-eau"]
        possible = [b for b in bandes if b[0] == "b-eau faible"]
        self.assertEqual(len(ideal), 1)
        self.assertEqual(len(possible), 1)
        self.assertAlmostEqual(ideal[0][1], pc(225), places=1)
        self.assertAlmostEqual(ideal[0][1] + ideal[0][2], pc(480), places=1)
        self.assertAlmostEqual(possible[0][1], pc(480), places=1)
        self.assertAlmostEqual(possible[0][1] + possible[0][2], pc(600), places=1)

    def test_elle_suit_les_reglages_donc_le_brouillon(self) -> None:
        html = _un(quoi="frise", valeurs={"arrosage_ouverture": 300, "arrosage_fin_optimale": 420, "arrosage_fin_acceptable": 540})
        self.assertIn("possible à partir de 5 h 00, idéal jusqu'à 7 h 00, au plus tard à 9 h 00", html)

    def test_ni_maintenant_ni_cycles_ni_seance_en_cours_ni_tonte_ni_soleil(self) -> None:
        html = _un(quoi="frise", enCours=True, lignes=["arrosage", "tonte", "soleil"],
                   attrs={"dernier_arrosage": {"derniers_arrosages": [
                       {"started_at": "2026-09-17T07:00:00+00:00", "ended_at": "2026-09-17T07:12:00+00:00"}]}})
        self.assertNotIn('class="maintenant', html)
        self.assertNotIn('class="coup"', html)
        self.assertNotIn("b-live", html)
        self.assertNotIn("Tonte :", html)

    def test_la_canicule_et_un_semis_ne_changent_pas_les_heures_reglees(self) -> None:
        normal = _un(quoi="frise")
        canicule = _un(quoi="frise", attrs={"assistant": {"survie_canicule_active": True, "moment": "soir"}})
        semis = _un(quoi="frise", mode="Semis")
        self.assertEqual(_bandes(canicule), _bandes(normal))
        self.assertEqual(_bandes(semis), _bandes(normal))
        self.assertNotIn("survie", canicule)
        self.assertNotIn("graines", semis)

    def test_elle_se_lit_sans_la_voir_et_sans_parler_de_tonte(self) -> None:
        html = _un(quoi="frise")
        etiquette = html.split('aria-label="')[1].split('"')[0]
        self.assertEqual(etiquette, "Journée de 0 h à 24 h. Arrosage du matin : possible à partir de 3 h 45, idéal jusqu'à 8 h 00, au plus tard à 10 h 00.")

    def test_sans_option_la_frise_du_bandeau_n_a_pas_change(self) -> None:
        html = _un(quoi="frise", reglage=False, lignes=["arrosage", "tonte", "soleil"])
        self.assertIn("fenêtre du matin, de 3 h 45 à 10 h 00", html)
        self.assertIn('class="maintenant', html)
        self.assertNotIn("reglage", html.split('class="ruban-jour')[1].split('"')[0])


@unittest.skipUnless(NODE, "Node n'est pas installé")
class BlocDeLaJourneeTests(unittest.TestCase):
    def test_le_bloc_porte_le_titre_de_la_maquette_sur_le_gazon_raye(self) -> None:
        html = _un(quoi="bloc")
        self.assertIn("<h3>Ce que cela donne sur la journée</h3>", html)
        self.assertIn('class="section ruban-section"', html)
        self.assertIn("Arrosage du matin", html)

    def test_sans_heure_connue_le_bloc_ne_dessine_rien(self) -> None:
        self.assertEqual(_un(quoi="bloc", sansHeure=True), "")

    def test_il_est_branche_au_rafraichissement_des_dessins(self) -> None:
        self.assertEqual(_un(quoi="dessin"), _un(quoi="bloc"))

    def test_il_ouvre_arrosage_avant_le_profil_et_nulle_part_ailleurs(self) -> None:
        arrosage, tonte, installation = _rendre([{"onglet": "arrosage"}, {"onglet": "tonte"}, {"onglet": "installation"}])
        marque = '<div class="reg-journee" data-dessin="journee_arrosage_reglages"><!--DESSIN journee_arrosage_reglages--></div>'
        self.assertIn(marque, arrosage)
        self.assertLess(arrosage.index('<h2 class="reg-groupe-titre">Arrosage</h2>'), arrosage.index(marque))
        self.assertLess(arrosage.index(marque), arrosage.index("<!--PROFIL-->"))
        self.assertNotIn("journee_arrosage_reglages", tonte)
        self.assertNotIn("journee_arrosage_reglages", installation)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class ParDefautEtRetablirTests(unittest.TestCase):
    def test_a_la_valeur_par_defaut_la_valeur_est_dite_sans_bouton(self) -> None:
        r = json.loads(_un(quoi="conseil", defaut=225, valeur=225))
        self.assertIn(f"Par défaut : {r['attendu']}", r["html"])
        self.assertIn("mdi:check", r["html"])
        self.assertNotIn("<button", r["html"])

    def test_change_et_administrateur_le_bouton_retablir_apparait_avec_la_valeur(self) -> None:
        r = json.loads(_un(quoi="conseil", defaut=225, valeur=300))
        html = r["html"]
        self.assertIn(f"Par défaut : {r['attendu']}", html)
        self.assertIn('data-action="revenir"', html)
        self.assertRegex(html, r"</ha-icon>Rétablir</button>")
        self.assertIn(f'aria-label="Rétablir la valeur par défaut, {r["attendu"]}"', html)

    def test_change_et_lecture_seule_la_valeur_est_dite_sans_bouton(self) -> None:
        r = json.loads(_un(quoi="conseil", defaut=225, valeur=300, admin=False))
        self.assertIn("Par défaut :", r["html"])
        self.assertNotIn("<button", r["html"])

    def test_l_ancien_vocabulaire_a_disparu_des_lignes_et_du_tableau_des_mois(self) -> None:
        source = PANNEAU.read_text(encoding="utf-8")
        self.assertNotIn("Valeur conseillée", source)
        # L'introduction nomme le bouton tel qu'il s'appelle maintenant.
        self.assertIn("Le bouton « Rétablir » remet la valeur par défaut.", source)
        self.assertNotIn("Le bouton « Revenir » restaure", source)
        self.assertNotIn("Revenir à ${esc(texte(d))}", source)
        self.assertIn('data-action="mois-revenir" aria-label="Rétablir la valeur par défaut', source)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class ResultatsDansLaPageTests(unittest.TestCase):
    def test_sans_recherche_la_famille_est_affichee_et_les_resultats_caches(self) -> None:
        html = _un(onglet="tonte")
        self.assertIn('<div class="reg-groupe" data-contenu-groupe >', html)
        self.assertIn('<div class="reg-resultats" data-liste-recherche aria-live="polite" hidden>', html)
        self.assertIn("<!--GROUPE tonte-->", html)

    def test_avec_une_recherche_les_resultats_remplacent_la_famille_qui_reste_dans_la_page(self) -> None:
        html = _un(onglet="tonte", recherche="vent")
        self.assertIn('<div class="reg-groupe" data-contenu-groupe hidden>', html)
        self.assertIn('<div class="reg-resultats" data-liste-recherche aria-live="polite" >', html)
        # La famille reste dans la page (masquée) : le brouillon et les sections ouvertes survivent.
        self.assertIn("<!--GROUPE tonte-->", html)
        self.assertIn("résultat", html)

    def test_une_recherche_faite_que_d_espaces_ou_d_accents_nu_est_une_recherche_vide(self) -> None:
        html = _un(onglet="tonte", recherche="   ")
        self.assertIn('data-contenu-groupe >', html)

    def test_la_saisie_bascule_sans_redessiner_la_page(self) -> None:
        avec, sans = _rendre([{"quoi": "maj", "recherche": "vent", "onglet": "tonte"}, {"quoi": "maj", "recherche": "", "onglet": "tonte"}])
        avec, sans = json.loads(avec), json.loads(sans)
        self.assertFalse(avec["listeCachee"])
        self.assertTrue(avec["groupeCache"])
        self.assertIn("résultat", avec["html"])
        self.assertTrue(sans["listeCachee"])
        self.assertFalse(sans["groupeCache"])
        self.assertEqual(sans["html"], "")

    def test_chaque_resultat_dit_son_chemin_et_son_aide(self) -> None:
        html = _un(onglet="tonte", recherche="vent")
        self.assertIn('<span class="resultat-aide">Au-delà, la tonte attend.</span>', html)

    def test_les_regles_css_masquent_vraiment_et_la_liste_deroulante_a_disparu(self) -> None:
        css = PANNEAU.read_text(encoding="utf-8")
        self.assertIn(".reg-groupe[hidden], .reg-resultats[hidden] { display: none; }", css)
        self.assertNotIn(".recherche-resultats", css)
        self.assertNotIn("data-liste-recherche>", css)
        self.assertIn(".ruban-section .ruban-jour.reglage { padding-top: 12px; }", css)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class SortirDeLaRechercheTests(unittest.TestCase):
    """Une recherche en cours masque la famille : toute navigation vers une famille doit d'abord en sortir.

    Relevé en revue : « Voir » (barre d'enregistrement) menait à un réglage en erreur resté invisible derrière les
    résultats, et un clic sur la liste des familles laissait les résultats affichés par-dessus la famille choisie.
    """

    def _navig(self, **cas) -> dict:
        return json.loads(_un(quoi="navig", **cas))

    def test_un_clic_sur_une_famille_sort_de_la_recherche_et_montre_la_famille(self) -> None:
        r = self._navig(action="onglet")
        self.assertEqual(r["recherche"], "")
        self.assertEqual(r["champ"], "", "le champ doit être vidé avec la recherche")
        self.assertFalse(r["groupeCache"])
        self.assertTrue(r["listeCachee"])
        self.assertEqual(r["onglet"], "tonte")
        self.assertEqual(r["rendus"], 1)

    def test_voir_l_erreur_dans_la_famille_deja_ouverte_la_reaffiche_sans_redessiner(self) -> None:
        r = self._navig(action="erreur", depart="tonte")
        self.assertEqual(r["recherche"], "")
        self.assertEqual(r["champ"], "")
        self.assertFalse(r["groupeCache"], "la famille du réglage en erreur reste masquée")
        self.assertTrue(r["listeCachee"])
        self.assertEqual(r["rendus"], 0, "même famille : pas de redessin, la bascule suffit")

    def test_voir_l_erreur_dans_une_autre_famille_change_d_onglet_et_sort_de_la_recherche(self) -> None:
        r = self._navig(action="erreur", depart="arrosage")
        self.assertEqual(r["onglet"], "tonte")
        self.assertEqual(r["recherche"], "")
        self.assertFalse(r["groupeCache"])
        self.assertEqual(r["rendus"], 1)

    def test_sans_recherche_en_cours_rien_n_est_touche(self) -> None:
        for action in ("onglet", "erreur"):
            with self.subTest(action=action):
                r = self._navig(action=action, recherche="", depart="tonte")
                self.assertEqual(r["champ"], "vent", "le champ ne doit être touché que si une recherche est en cours")
                self.assertTrue(r["groupeCache"], "aucune bascule sans recherche")


if __name__ == "__main__":
    unittest.main()
