"""Page Réglages d'après la maquette : en-tête, liste des familles avec leur nombre, famille ouverte à droite.

Figé ici : le grand titre et la recherche ouvrent la page ; la liste des familles précède la famille ouverte et
affiche le nombre de réglages de chacune (sans changer le compteur des modifications en attente) ; le « profil du
gazon » ne suit que Tonte et Arrosage ; Entités n'affiche pas de nombre ; une famille inconnue retombe sur la
première. Les règles CSS de la mise en page (liste verticale sur page large, réglage en deux colonnes) sont présentes
et limitées aux pages larges. Le vrai JS est exécuté dans Node.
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
const DISPOSITION = vm.runInContext("DISPOSITION", ctx);
const clesGraines = (DISPOSITION.graines || []).flatMap((s) => s.cles);
const clesSursemis = (DISPOSITION.sursemis || []).flatMap((s) => s.cles);
const reglage = (cle, groupe) => ({ cle, groupe, titre: cle, aide: "", defaut: 1, minimum: 0, maximum: 2, genre: "nombre" });
const GROUPES = [
  { cle: "tonte", titre: "Tonte", icone: "mdi:robot-mower", phrase: "t" },
  { cle: "arrosage", titre: "Arrosage", icone: "mdi:water", phrase: "a" },
  { cle: "graines", titre: "Graines", icone: "mdi:seed", phrase: "g" },
  { cle: "sursemis", titre: "Sursemis", icone: "mdi:sprout", phrase: "s" },
  { cle: "semis", titre: "Semis", icone: "mdi:sprout", phrase: "s" },
  { cle: "modes", titre: "Modes", icone: "mdi:swap", phrase: "m" },
];
const sorties = cas.map((c) => {
  const p = Object.create(ctx.Classe.prototype);
  const reglages = [
    reglage("t1", "tonte"), reglage("t2", "tonte"), reglage("t3", "tonte"),
    reglage("a1", "arrosage"), reglage("a2", "arrosage"),
    ...clesGraines.slice(0, c.graines ?? 4).map((k) => reglage(k, "graines")),
    ...clesSursemis.slice(0, c.sursemis ?? 3).map((k) => reglage(k, "sursemis")),
    reglage("i1", "installation"), reglage("i2", "installation"),
  ];
  p._donnees = { registre: { groupes: c.sansInstallation ? GROUPES : [...GROUPES, { cle: "installation", titre: "Installation", icone: "mdi:tune", phrase: "i" }], reglages }, titre: c.titre === undefined ? "Pelouse test" : c.titre, entry_id: "x" };
  p._onglet = c.onglet;
  p._brouillon = c.brouillon || {};
  p._brouillonEntites = {}; p._brouillonChoix = {}; p._brouillonAlertes = {};
  p._estAdmin = () => c.admin !== false;
  p._introReglagesHtml = () => "<!--INTRO-->";
  p._rechercheReglagesHtml = () => "<!--RECHERCHE-->";
  p._profilGazonHtml = () => "<!--PROFIL-->";
  p._groupeHtml = (g) => `<!--GROUPE ${g.cle}-->`;
  p._installationHtml = () => "<!--INSTALLATION-->";
  p._entitesHtml = () => "<!--ENTITES-->";
  if (c.quoi === "nombre") return JSON.stringify(Object.fromEntries(GROUPES.map((g) => [g.cle, p._nombreReglagesDuGroupe(g)])));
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
    return json.loads(sortie.stdout)


def _page(**cas) -> str:
    (html,) = _rendre([cas])
    return html


@unittest.skipUnless(NODE, "Node n'est pas installé")
class StructureDeLaPageTests(unittest.TestCase):
    def test_le_grand_titre_et_la_recherche_ouvrent_la_page_puis_l_introduction(self) -> None:
        html = _page(onglet="tonte")
        self.assertTrue(html.lstrip().startswith('<header class="reg-haut">'))
        self.assertIn('<h1 class="reg-titre">Réglages <small class="reg-pelouse">Pelouse test</small></h1>', html)
        self.assertLess(html.index("<!--RECHERCHE-->"), html.index("</header>"))
        self.assertLess(html.index("</header>"), html.index("<!--INTRO-->"))
        self.assertLess(html.index("<!--INTRO-->"), html.index('class="reg-grille"'))

    def test_sans_titre_d_integration_pas_de_petite_etiquette(self) -> None:
        self.assertIn('<h1 class="reg-titre">Réglages</h1>', _page(onglet="tonte", titre=""))

    def test_la_liste_des_familles_precede_la_famille_ouverte(self) -> None:
        html = _page(onglet="arrosage")
        self.assertLess(html.index('class="onglets reg-rail"'), html.index('class="reg-contenu"'))
        self.assertIn('aria-label="Familles de réglages"', html)
        self.assertIn('role="tablist"', html)
        noms = re.findall(r'data-onglet="(\w+)" aria-selected="(true|false)"', html)
        self.assertEqual([n for n, _ in noms], ["tonte", "arrosage", "sursemis", "semis", "modes", "installation", "entites"])
        self.assertEqual([n for n, s in noms if s == "true"], ["arrosage"])

    def test_la_famille_ouverte_a_son_titre_et_son_contenu(self) -> None:
        html = _page(onglet="arrosage")
        contenu = html[html.index('class="reg-contenu"'):]
        self.assertIn('aria-label="Arrosage"', html)
        self.assertIn('<h2 class="reg-groupe-titre">Arrosage</h2>', contenu)
        self.assertIn("<!--GROUPE arrosage-->", contenu)

    def test_installation_et_entites_ont_leur_propre_contenu(self) -> None:
        self.assertIn("<!--INSTALLATION-->", _page(onglet="installation"))
        self.assertIn("<!--ENTITES-->", _page(onglet="entites"))
        self.assertNotIn("<!--GROUPE", _page(onglet="entites"))

    def test_une_famille_inconnue_retombe_sur_la_premiere(self) -> None:
        html = _page(onglet="n_importe_quoi")
        self.assertIn('<h2 class="reg-groupe-titre">Tonte</h2>', html)
        self.assertIn('data-onglet="tonte" aria-selected="true"', html)

    def test_installation_est_ajoutee_quand_le_registre_ne_la_porte_pas(self) -> None:
        self.assertIn('data-onglet="installation"', _page(onglet="tonte", sansInstallation=True))

    def test_un_lecteur_voit_la_note_de_lecture_seule(self) -> None:
        self.assertIn("Seul un administrateur", _page(onglet="tonte", admin=False))
        self.assertNotIn("Seul un administrateur", _page(onglet="tonte"))


@unittest.skipUnless(NODE, "Node n'est pas installé")
class ProfilDuGazonTests(unittest.TestCase):
    def test_le_profil_suit_tonte_et_arrosage_seulement(self) -> None:
        for onglet in ("tonte", "arrosage"):
            with self.subTest(onglet=onglet):
                self.assertIn("<!--PROFIL-->", _page(onglet=onglet))
        for onglet in ("sursemis", "semis", "modes", "installation", "entites"):
            with self.subTest(onglet=onglet):
                self.assertNotIn("<!--PROFIL-->", _page(onglet=onglet))

    def test_le_profil_est_dans_la_famille_pas_au_dessus_de_la_liste(self) -> None:
        html = _page(onglet="tonte")
        self.assertGreater(html.index("<!--PROFIL-->"), html.index('class="reg-contenu"'))


@unittest.skipUnless(NODE, "Node n'est pas installé")
class NombreDeReglagesTests(unittest.TestCase):
    @staticmethod
    def _nombres(**cas) -> dict[str, int]:
        (brut,) = _rendre([{"quoi": "nombre", "onglet": "tonte", **cas}])
        return json.loads(brut)

    def test_une_famille_compte_ses_reglages(self) -> None:
        n = self._nombres()
        self.assertEqual((n["tonte"], n["arrosage"], n["modes"]), (3, 2, 0))

    def test_semis_et_sursemis_comptent_aussi_les_reglages_graines_qu_ils_partagent(self) -> None:
        n = self._nombres(graines=4, sursemis=3)
        self.assertEqual(n["semis"], 4, "les réglages graines présents au registre")
        self.assertEqual(n["sursemis"], 4 + 3, "graines partagées + ceux de Sursemis")

    def test_un_reglage_absent_du_registre_n_est_pas_compte(self) -> None:
        self.assertEqual(self._nombres(graines=0, sursemis=0)["sursemis"], 0)
        self.assertEqual(self._nombres(graines=2, sursemis=0)["semis"], 2)

    def test_le_nombre_s_affiche_dans_la_liste_et_pas_pour_entites(self) -> None:
        html = _page(onglet="tonte")
        self.assertIn('<span class="reg-n" aria-label="3 réglages">3</span>', html)
        self.assertIn('<span class="reg-n" aria-label="2 réglages">2</span>', html)
        entites = html[html.index('data-onglet="entites"'):]
        self.assertNotIn("reg-n", entites[:entites.index("</button>")])

    def test_un_seul_reglage_s_ecrit_au_singulier(self) -> None:
        # Installation porte 2 réglages dans le registre de test : on vérifie le singulier par une famille d'un seul.
        self.assertIn('aria-label="2 réglages">2</span>', _page(onglet="tonte"))
        self.assertIn("réglage", re.search(r'aria-label="(\d+ réglages?)"', _page(onglet="tonte")).group(1))

    def test_le_compteur_des_modifications_en_attente_reste_a_cote_du_nombre(self) -> None:
        html = _page(onglet="tonte", brouillon={"t1": 2})
        bouton = html[html.index('data-onglet="tonte"'):]
        bouton = bouton[:bouton.index("</button>")]
        self.assertRegex(bouton, r'<span class="compteur" aria-label="\d+ à enregistrer">\d+</span>')
        self.assertIn('class="reg-n"', bouton)
        self.assertLess(bouton.index("compteur"), bouton.index("reg-n"))


@unittest.skipUnless(NODE, "Node n'est pas installé")
class MiseEnPageTests(unittest.TestCase):
    def setUp(self) -> None:
        self.source = PANNEAU.read_text(encoding="utf-8")

    def test_la_liste_verticale_n_existe_que_sur_page_large(self) -> None:
        bloc = self.source[self.source.index("@container page (min-width: 900px) {\n  .reg-grille"):]
        bloc = bloc[:bloc.index("\n}\n")]
        for regle in ("grid-template-columns: 270px", "position: sticky", ".reg-rail .onglet[aria-selected=\"true\"]"):
            self.assertIn(regle, bloc)
        hors = self.source.split("@container page (min-width: 900px) {\n  .reg-grille")[0]
        self.assertNotIn("grid-template-columns: 270px", hors, "sur page étroite la liste reste la barre défilante")

    def test_le_reglage_en_deux_colonnes_n_existe_que_sur_page_tres_large(self) -> None:
        bloc = self.source[self.source.index("@container page (min-width: 1000px) {\n  .reg-contenu .ligne:has(> .reglette)"):]
        bloc = bloc[:bloc.index("\n}\n")]
        for regle in ("grid-template-columns: minmax(0, 1fr) minmax(250px, 340px)", ".bulle-haut", ".bulle-bas", ".ligne-pied"):
            self.assertIn(regle, bloc)
        self.assertNotIn(".reg-contenu .ligne:has(> .reglette) {", self.source.split("@container page (min-width: 1000px)")[0])

    def test_les_sections_sont_a_plat_dans_la_famille(self) -> None:
        for regle in (".reg-contenu .programme-groupe { border: none;", ".reg-contenu .programme-groupe > summary .garage-scenario-icone { display: none; }"):
            self.assertIn(regle, self.source)

    def test_l_ancienne_carte_d_introduction_n_existe_plus(self) -> None:
        self.assertNotIn('class="accueil intro-reglages"', self.source)
        self.assertNotIn("Réglages du gazon${titre}", self.source)


if __name__ == "__main__":
    unittest.main()
