"""Le bandeau « En ce moment » n'ouvre que l'Aperçu ; les onglets sont en haut de l'accueil.

Maquette du panneau : l'Aperçu commence par le bandeau, chaque autre onglet par son propre titre. Avant, le
grand bandeau était posé au-dessus de la barre d'onglets, donc sur TOUS les onglets : sur téléphone il tenait tout
l'écran à chaque changement d'onglet. Le vrai JS est exécuté dans Node.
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
  p._ongletAccueil = c.onglet;
  p._contexte = () => ({ maintenant: { annee: 2026, mois: 9, jour: 17, minute: 720 } });
  p._maintenantHtml = () => '<section class="en-ce-moment">BANDEAU</section>';
  for (const nom of ["apercu", "arrosage", "tonte", "gazon", "meteo", "produits"]) {
    const methode = "_onglet" + nom.charAt(0).toUpperCase() + nom.slice(1) + "Html";
    p[methode] = () => `<section class="tete-onglet">CONTENU ${nom}</section>`;
  }
  p._arrosageEnCours = () => Boolean(c.enCours);
  p._s = () => c.produit || "";
  return p._corpsAccueilHtml();
});
process.stdout.write(JSON.stringify(sorties));
"""

ONGLETS = ("apercu", "arrosage", "tonte", "gazon", "meteo", "produits")


def _rendre(cas: list[dict]) -> list[str]:
    assert NODE
    sortie = subprocess.run(
        [NODE, "-e", SCRIPT], input=json.dumps({"chemin": str(PANNEAU), "cas": cas}),
        capture_output=True, text=True, check=True, timeout=60,
    )
    return json.loads(sortie.stdout)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class BandeauSeulementSurLApercuTests(unittest.TestCase):
    def test_l_apercu_a_le_bandeau_apres_les_onglets_et_avant_son_contenu(self) -> None:
        (html,) = _rendre([{"onglet": "apercu"}])
        self.assertEqual(html.count("BANDEAU"), 1)
        self.assertLess(html.index('<nav class="onglets"'), html.index("BANDEAU"))
        self.assertLess(html.index("BANDEAU"), html.index("CONTENU apercu"))
        self.assertLess(html.index('role="tabpanel"'), html.index("BANDEAU"), "le bandeau est DANS le panneau de l'Aperçu")

    def test_les_autres_onglets_n_ont_pas_de_bandeau_et_commencent_par_leur_titre(self) -> None:
        for onglet in ONGLETS[1:]:
            with self.subTest(onglet=onglet):
                (html,) = _rendre([{"onglet": onglet}])
                self.assertNotIn("BANDEAU", html)
                self.assertNotIn("en-ce-moment", html)
                self.assertIn(f"CONTENU {onglet}", html)
                panneau = html[html.index('role="tabpanel"'):]
                self.assertTrue(panneau.split(">", 1)[1].startswith('<section class="tete-onglet">'), panneau[:120])

    def test_la_barre_d_onglets_est_toujours_en_tete_et_dit_l_onglet_courant(self) -> None:
        for onglet in ONGLETS:
            with self.subTest(onglet=onglet):
                (html,) = _rendre([{"onglet": onglet}])
                self.assertTrue(html.lstrip().startswith('<nav class="onglets"'))
                choisis = re.findall(r'data-onglet-accueil="(\w+)" aria-selected="true"', html)
                self.assertEqual(choisis, [onglet])
                self.assertEqual(len(re.findall(r'data-onglet-accueil="', html)), 6)

    def test_un_onglet_inconnu_retombe_sur_l_apercu_avec_son_bandeau(self) -> None:
        (html,) = _rendre([{"onglet": "n_importe_quoi"}])
        self.assertIn("BANDEAU", html)
        self.assertIn("CONTENU apercu", html)

    def test_les_signaux_des_onglets_restent_visibles_sans_le_bandeau(self) -> None:
        (html,) = _rendre([{"onglet": "tonte", "enCours": True, "produit": "recommande"}])
        self.assertIn('aria-label="arrosage en cours"', html)
        self.assertIn('aria-label="produit conseillé"', html)


if __name__ == "__main__":
    unittest.main()
