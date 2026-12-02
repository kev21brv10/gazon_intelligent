"""La pelouse dans la barre du haut, d'après la maquette : étiquette « Pelouse », liste ou nom seul, surface.

Figé ici : le titre de la barre est celui du produit ; une pelouse seule est un nom (sans liste) et plusieurs sont une liste ;
la surface n'est donnée que pour la pelouse ouverte et seulement si elle est ENREGISTRÉE (jamais la valeur par défaut) ;
rien n'est dessiné sans données ; les noms sont échappés. Le vrai JS est exécuté dans Node.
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
const sorties = cas.map((c) => {
  const p = Object.create(ctx.Classe.prototype);
  p._narrow = Boolean(c.narrow);
  p._etat = c.etat || "pret";
  p._vue = "accueil";
  p._donnees = c.donnees === null ? null : { entry_id: "e1", titre: "Jardin", instances: [{ entry_id: "e1", titre: "Jardin" }], valeurs: {}, ...(c.donnees || {}) };
  return p._barreHtml();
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


def _barre(**cas) -> str:
    (html,) = _rendre([cas])
    return html.replace(" ", " ")


DEUX = [{"entry_id": "e1", "titre": "Jardin"}, {"entry_id": "e2", "titre": "Pelouse du fond"}]


@unittest.skipUnless(NODE, "Node n'est pas installé")
class PelouseUniqueTests(unittest.TestCase):
    def test_une_pelouse_seule_est_un_nom_sans_liste(self) -> None:
        html = _barre()
        self.assertIn('<div class="pelouse-barre unique"><span>Pelouse</span><b>Jardin</b></div>', html)
        self.assertNotIn("<select", html)

    def test_sa_surface_enregistree_est_ajoutee_a_son_nom(self) -> None:
        html = _barre(donnees={"valeurs": {"surface_gazon_m2": 255}})
        self.assertIn("<b>Jardin, 255 m²</b>", html)

    def test_la_surface_est_arrondie_a_l_unite(self) -> None:
        self.assertIn("<b>Jardin, 255 m²</b>", _barre(donnees={"valeurs": {"surface_gazon_m2": 254.6}}))

    def test_sans_surface_enregistree_ou_invalide_pas_de_surface(self) -> None:
        for valeurs in ({}, {"surface_gazon_m2": None}, {"surface_gazon_m2": 0}, {"surface_gazon_m2": -5}, {"surface_gazon_m2": "abc"}):
            with self.subTest(valeurs=valeurs):
                html = _barre(donnees={"valeurs": valeurs})
                self.assertIn("<b>Jardin</b>", html)
                self.assertNotIn("m²", html)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class PlusieursPelousesTests(unittest.TestCase):
    def test_plusieurs_pelouses_donnent_une_liste_avec_l_etiquette(self) -> None:
        html = _barre(donnees={"instances": DEUX})
        self.assertIn('<label class="pelouse-barre"><span>Pelouse</span>', html)
        self.assertIn('data-role="instance"', html)
        self.assertIn('aria-label="Quel gazon ?"', html)
        self.assertEqual(html.count("<option"), 2)

    def test_la_pelouse_ouverte_est_selectionnee_et_porte_sa_surface(self) -> None:
        html = _barre(donnees={"instances": DEUX, "valeurs": {"surface_gazon_m2": 255}})
        self.assertIn('<option value="e1" selected>Jardin, 255 m²</option>', html)

    def test_les_autres_pelouses_n_ont_pas_de_surface_inventee(self) -> None:
        html = _barre(donnees={"instances": DEUX, "valeurs": {"surface_gazon_m2": 255}})
        self.assertIn('<option value="e2" >Pelouse du fond</option>', html)

    def test_la_surface_suit_la_pelouse_ouverte(self) -> None:
        html = _barre(donnees={"instances": DEUX, "entry_id": "e2", "valeurs": {"surface_gazon_m2": 80}})
        self.assertIn('<option value="e2" selected>Pelouse du fond, 80 m²</option>', html)
        self.assertIn('<option value="e1" >Jardin</option>', html)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class BarreTests(unittest.TestCase):
    def test_le_titre_de_la_barre_est_celui_du_produit_pas_celui_de_la_pelouse(self) -> None:
        html = _barre(donnees={"titre": "Mon jardin secret"})
        self.assertIn("<h1>Gazon Intelligent</h1>", html)
        self.assertNotIn("<h1>Mon jardin secret</h1>", html)

    def test_la_pelouse_est_entre_le_titre_et_les_pages(self) -> None:
        html = _barre()
        self.assertLess(html.index("<h1>"), html.index("pelouse-barre"))
        self.assertLess(html.index("pelouse-barre"), html.index('class="bascule-vues"'))

    def test_sans_donnees_ni_instances_pas_de_pelouse(self) -> None:
        self.assertNotIn("pelouse-barre", _barre(donnees=None))
        self.assertNotIn("pelouse-barre", _barre(donnees={"instances": []}))
        self.assertNotIn("pelouse-barre", _barre(donnees={"instances": None}))

    def test_la_barre_garde_ses_autres_elements(self) -> None:
        self.assertIn('class="bascule-vues"', _barre())
        self.assertNotIn('class="bascule-vues"', _barre(etat="chargement"))
        self.assertIn('data-action="menu"', _barre(narrow=True))
        self.assertNotIn('data-action="menu"', _barre())

    def test_les_noms_n_entrent_jamais_en_html_brut(self) -> None:
        instances = [{"entry_id": "e1", "titre": "<img src=x onerror=1>"}, {"entry_id": "e2", "titre": "B"}]
        (html,) = _rendre([{"donnees": {"instances": instances}}])
        self.assertNotIn("<img", html)
        self.assertIn("&lt;img", html)
        (html,) = _rendre([{"donnees": {"instances": instances[:1]}}])
        self.assertNotIn("<img", html)


class MiseEnPageTests(unittest.TestCase):
    def setUp(self) -> None:
        self.source = PANNEAU.read_text(encoding="utf-8")

    def test_sur_telephone_le_nom_seul_est_masque_et_l_etiquette_aussi(self) -> None:
        self.assertIn(":host([narrow]) .pelouse-barre.unique { display: none; }", self.source)
        self.assertIn(":host([narrow]) .pelouse-barre > span { display: none; }", self.source)

    def test_sur_telephone_la_liste_est_etroite_pour_laisser_la_place_aux_pages(self) -> None:
        m = re.search(r":host\(\[narrow\]\) \.pelouse-barre \.choix-instance \{ max-width: (\d+)cqi;", self.source)
        self.assertIsNotNone(m)
        self.assertLessEqual(int(m.group(1)), 30, "menu (44 px) + liste + pages (≈ 180 px) doivent tenir dans la page")

    def test_les_largeurs_de_la_barre_suivent_la_page_pas_la_fenetre(self) -> None:
        # Dans Home Assistant la barre latérale prend une partie de la fenêtre : `vw` surestimerait la place.
        bloc = self.source[self.source.index(".pelouse-barre {"):self.source.index(":host([narrow]) .pelouse-barre > span")]
        self.assertNotIn("vw", bloc)

    def test_la_liste_des_pelouses_reste_visible_sur_telephone(self) -> None:
        self.assertNotIn(":host([narrow]) .choix-instance { display: none", self.source)
        self.assertNotRegex(self.source, r":host\(\[narrow\]\) \.pelouse-barre \{ display: none")


if __name__ == "__main__":
    unittest.main()
