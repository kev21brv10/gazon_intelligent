"""Le journal d'arrosage d'après la maquette : jour et heures, pastille de catégorie, phrase des zones, quantité en grand.

Rien n'y est deviné : la catégorie vient de la source publiée par l'intégration, la cause de `watering_cause`, les
zones et les minutes de l'entrée elle-même. Le vrai JS est exécuté dans Node (jeudi 17 septembre 2026, fuseau de Paris).
"""

from __future__ import annotations

import html as html_module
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
  p._fuseau = () => "Europe/Paris";
  p._zones = () => [
    { switch: "switch.z1", nom: "Vanne devant", numero: 1, couleur: "#10b981" },
    { switch: "switch.z2", nom: c.nomZone2 || "Vanne derrière", numero: 2, couleur: "#3b82f6" },
  ];
  p._a = (cle, nom) => (cle === "dernier_arrosage" && nom === "derniers_arrosages" ? c.entrees : undefined);
  return p._journalHtml({ maintenant: { annee: 2026, mois: 9, jour: 17, minute: 12 * 60 } });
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


def _journal(*entrees: dict, brut: bool = False, **extra) -> str:
    (sortie,) = _rendre([{"entrees": list(entrees), **extra}])
    return sortie if brut else html_module.unescape(sortie).replace(" ", " ")


def _entree(jour: int = 17, debut: str = "09:00", fin: str | None = "09:44", **extra) -> dict:
    e = {"started_at": f"2026-09-{jour:02d}T{debut}:00+02:00", "source": "auto_irrigation", "watering_cause": "hydrique",
         "total_mm": 3.2, "zones": [{"entity_id": "switch.z1", "duration_min": 21}, {"entity_id": "switch.z2", "duration_min": 21}]}
    if fin:
        e["ended_at"] = f"2026-09-{jour:02d}T{fin}:00+02:00"
        e["recorded_at"] = f"2026-09-{jour:02d}T{fin}:00+02:00"
    return {**e, **extra}


@unittest.skipUnless(NODE, "Node n'est pas installé")
class JourEtHeuresTests(unittest.TestCase):
    def _jour(self, **entree) -> tuple[str, str]:
        html = _journal(_entree(**entree))
        m = re.search(r'<div class="session-jour"><b>([^<]*)</b><small>([^<]*)</small>', html)
        assert m, html
        return m.group(1), m.group(2)

    def test_aujourd_hui_hier_puis_le_jour_de_la_semaine_et_son_numero(self) -> None:
        self.assertEqual(self._jour(jour=17)[0], "Aujourd'hui")
        self.assertEqual(self._jour(jour=16)[0], "Hier")
        self.assertEqual(self._jour(jour=14)[0], "Lundi 14")
        self.assertEqual(self._jour(jour=11)[0], "Vendredi 11")

    def test_les_heures_de_debut_et_de_fin_quand_le_cycle_a_dure(self) -> None:
        self.assertEqual(self._jour(debut="04:12", fin="04:50")[1], "de 4 h 12 à 4 h 50")

    def test_un_cycle_de_moins_de_deux_minutes_ne_donne_que_son_debut(self) -> None:
        self.assertEqual(self._jour(debut="04:12", fin="04:13")[1], "4 h 12")
        self.assertEqual(self._jour(debut="04:12", fin="04:14")[1], "de 4 h 12 à 4 h 14")

    def test_sans_debut_publie_on_lit_l_heure_d_ecriture_seule(self) -> None:
        e = _entree()
        del e["started_at"]
        html = _journal(e)
        self.assertIn("<small>9 h 44</small>", html)

    def test_un_cycle_a_cheval_sur_deux_jours_ne_donne_que_son_debut(self) -> None:
        e = _entree(jour=16, debut="23:50", fin=None, ended_at="2026-09-17T00:20:00+02:00", recorded_at="2026-09-17T00:20:00+02:00")
        self.assertIn("<small>23 h 50</small>", _journal(e))

    def test_une_fin_le_lendemain_a_une_heure_plus_tardive_ne_donne_pas_de_plage(self) -> None:
        # Début le 16 à 9 h 00, fin le 17 à 10 h 00 : « de 9 h 00 à 10 h 00 » serait faux (25 h et non 1 h).
        e = _entree(jour=16, debut="09:00", fin=None, ended_at="2026-09-17T10:00:00+02:00", recorded_at="2026-09-17T10:00:00+02:00")
        self.assertIn("<small>9 h 00</small>", _journal(e))

    def test_la_fin_est_la_fermeture_reelle_pas_l_instant_d_ecriture(self) -> None:
        # Vanne ouverte à la main, fermée à 9 h 44 min 50 s ; l'écriture dans l'historique vient 20 s plus tard.
        e = _entree(debut="09:00", fin=None, ended_at="2026-09-17T09:44:50+02:00", recorded_at="2026-09-17T09:45:10+02:00")
        self.assertIn("<small>de 9 h 00 à 9 h 44</small>", _journal(e))

    def test_un_cycle_fini_juste_avant_minuit_garde_sa_plage_meme_ecrit_apres_minuit(self) -> None:
        e = _entree(jour=16, debut="23:50", fin=None, ended_at="2026-09-16T23:59:30+02:00", recorded_at="2026-09-17T00:00:15+02:00")
        self.assertIn("<small>de 23 h 50 à 23 h 59</small>", _journal(e))

    def test_sans_fin_reelle_publiee_pas_de_plage_meme_avec_une_heure_d_ecriture(self) -> None:
        e = _entree(debut="09:00", fin=None, recorded_at="2026-09-17T09:45:10+02:00")
        self.assertIn("<small>9 h 00</small>", _journal(e))

    def test_le_jour_se_lit_dans_le_fuseau_de_home_assistant_pas_en_utc(self) -> None:
        # 00 h 30 à Paris = la veille à 22 h 30 UTC : c'est bien « Aujourd'hui », pas « Hier ».
        self.assertEqual(self._jour(jour=17, debut="00:30", fin="00:45")[0], "Aujourd'hui")


@unittest.skipUnless(NODE, "Node n'est pas installé")
class PastillesEtTitresTests(unittest.TestCase):
    def _pastille(self, **entree) -> tuple[str, str, str]:
        html = _journal(_entree(**entree))
        m = re.search(r'<h4><span class="pastille-source ?([^"]*)">([^<]*)</span>([^<]*)', html)
        assert m, html
        return m.group(1), m.group(2), m.group(3).strip()

    def test_l_arrosage_automatique_a_sa_pastille_neutre_et_son_titre(self) -> None:
        self.assertEqual(self._pastille(source="auto_irrigation"), ("", "Automatique", "Arrosage automatique"))

    def test_chaque_categorie_a_sa_teinte(self) -> None:
        attendu = {
            "rafraichissement_soir": ("sol", "Soir", "Rafraîchissement du soir"),
            "application_technique_auto": ("prod", "Produit", "Après un produit"),
            "manual_irrigation": ("eau", "Manuel", "Lancé à la main"),
            "zone_session": ("eau", "Manuel", "Vanne ouverte à la main"),
            "manual_force": ("eau", "Manuel", "Forcé à la main"),
            "service": ("eau", "Déclaré", "Déclaré"),
        }
        for source, resultat in attendu.items():
            with self.subTest(source=source):
                self.assertEqual(self._pastille(source=source), resultat)

    def test_une_source_inconnue_garde_son_nom_lisible_sans_teinte(self) -> None:
        self.assertEqual(self._pastille(source="pompe_speciale"), ("", "Pompe speciale", "Pompe speciale"))

    def test_une_cause_technique_est_marquee_hors_budget(self) -> None:
        self.assertIn('<span class="etiquette">hors budget</span>', _journal(_entree(watering_cause="post_application")))
        self.assertIn("hors budget", _journal(_entree(watering_cause="rafraichissement_soir", source="rafraichissement_soir")))
        self.assertNotIn("hors budget", _journal(_entree(watering_cause="hydrique")))

    def test_une_ligne_technique_a_sa_classe_pour_griser_la_quantite(self) -> None:
        self.assertIn('class="session technique"', _journal(_entree(watering_cause="post_application")))
        self.assertNotIn("technique", _journal(_entree(watering_cause="hydrique")))


@unittest.skipUnless(NODE, "Node n'est pas installé")
class PhraseDesZonesTests(unittest.TestCase):
    def _phrase(self, **entree) -> str:
        html = _journal(_entree(**entree))
        m = re.search(r'<div class="session-corps">.*?<p>([^<]*)</p>', html, re.S)
        return m.group(1) if m else ""

    def test_la_cause_puis_les_zones_en_phrase(self) -> None:
        self.assertEqual(self._phrase(), "Soif du sol. Vanne devant 21 min, Vanne derrière 21 min")

    def test_les_causes_connues_sont_traduites_et_l_inconnue_reste_lisible(self) -> None:
        self.assertTrue(self._phrase(watering_cause="post_application").startswith("Incorporation du produit. "))
        self.assertTrue(self._phrase(watering_cause="arret_manuel").startswith("Arrêté à la main. "))
        self.assertTrue(self._phrase(watering_cause="cause_nouvelle").startswith("Cause nouvelle. "))

    def test_une_cause_identique_a_la_source_n_est_pas_repetee(self) -> None:
        phrase = self._phrase(source="rafraichissement_soir", watering_cause="rafraichissement_soir")
        self.assertEqual(phrase, "Vanne devant 21 min, Vanne derrière 21 min")

    def test_un_cycle_fractionne_cumule_les_minutes_par_zone_et_compte_les_passages(self) -> None:
        zones = [{"entity_id": "switch.z1", "duration_min": 10}, {"entity_id": "switch.z2", "duration_min": 10},
                 {"entity_id": "switch.z1", "duration_min": 10}, {"entity_id": "switch.z2", "duration_min": 10}]
        self.assertEqual(self._phrase(zones=zones, watering_cause=""), "Vanne devant 20 min, Vanne derrière 20 min (2 passages)")

    def test_moins_d_une_minute_s_ecrit_en_secondes(self) -> None:
        self.assertEqual(self._phrase(zones=[{"entity_id": "switch.z1", "duration_min": 0.5}], watering_cause=""), "Vanne devant 30 s")

    def test_une_zone_inconnue_garde_son_identifiant(self) -> None:
        self.assertEqual(self._phrase(zones=[{"entity_id": "switch.autre", "duration_min": 5}], watering_cause=""), "switch.autre 5 min")

    def test_sans_zone_ni_cause_pas_de_phrase(self) -> None:
        html = _journal(_entree(zones=[], watering_cause=""))
        self.assertNotIn("<p>", html[html.index('class="session-corps"'):])

    def test_les_noms_de_zone_n_entrent_jamais_en_html_brut(self) -> None:
        brut = _journal(_entree(), brut=True, nomZone2="<img src=x onerror=1>")
        self.assertNotIn("<img", brut)
        self.assertIn("&lt;img", brut)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class QuantiteEtTotauxTests(unittest.TestCase):
    def _quantite(self, mm) -> str:
        html = _journal(_entree(total_mm=mm), brut=True)
        return re.search(r'<div class="session-mm">(.*?)</div>', html).group(1).replace(" ", " ")

    def test_la_quantite_est_arrondie_au_dixieme_avec_son_unite_en_petit(self) -> None:
        self.assertEqual(self._quantite(3.2), "3,2<small>mm</small>")
        self.assertEqual(self._quantite(4.64), "4,6<small>mm</small>")
        self.assertEqual(self._quantite(2.04), "2<small>mm</small>")

    def test_moins_d_un_dixieme_est_dit_comme_tel(self) -> None:
        self.assertEqual(self._quantite(0.05), "&lt; 0,1<small>mm</small>")
        self.assertEqual(self._quantite(0.09), "&lt; 0,1<small>mm</small>")
        self.assertEqual(self._quantite(0.1), "0,1<small>mm</small>")

    def test_une_quantite_absente_n_est_pas_un_zero(self) -> None:
        self.assertEqual(self._quantite(None), "&lt; 0,1<small>mm</small>")

    def test_l_en_tete_donne_la_duree_totale_et_le_nombre_d_arrosages(self) -> None:
        html = _journal(_entree(), _entree(jour=16, debut="04:12", fin="04:50"))
        self.assertIn("<b>1 h 24</b> d'arrosage", html)
        self.assertIn("2 arrosages", html)
        self.assertIn("1 arrosage<", _journal(_entree()).replace("</span>", "<"))

    def test_seuls_les_sept_derniers_jours_sont_listes(self) -> None:
        html = _journal(_entree(jour=17), _entree(jour=11), _entree(jour=10))
        self.assertEqual(len(re.findall(r'<div class="session(?: technique)? ?">', html)), 2)

    def test_un_journal_vide_le_dit(self) -> None:
        self.assertIn("Aucun arrosage ces 7 derniers jours.", _journal())
        self.assertIn("Aucun arrosage ces 7 derniers jours.", _journal(_entree(jour=1)))

    def test_l_ordre_publie_est_conserve(self) -> None:
        html = _journal(_entree(jour=17), _entree(jour=16), _entree(jour=15))
        self.assertLess(html.index("Aujourd'hui"), html.index("Hier"))
        self.assertLess(html.index("Hier"), html.index("Mardi 15"))


class MiseEnPageTests(unittest.TestCase):
    def setUp(self) -> None:
        self.source = PANNEAU.read_text(encoding="utf-8")

    def test_trois_colonnes_seulement_sur_page_assez_large(self) -> None:
        bloc = self.source[self.source.index("@container page (min-width: 640px) {\n  .session {"):]
        bloc = bloc[:bloc.index("\n}\n")]
        self.assertIn("grid-template-columns: 112px minmax(0, 1fr) auto", bloc)
        self.assertNotIn("112px minmax(0, 1fr) auto", self.source.split("@container page (min-width: 640px) {\n  .session {")[0])

    def test_les_anciennes_regles_du_journal_ont_disparu(self) -> None:
        for mort in (".session-quand", ".session-quoi", ".session-zone ", ".session-zones"):
            self.assertNotIn(mort, self.source)

    def test_les_pastilles_ont_une_version_sombre(self) -> None:
        for teinte in (".pastille-source.eau", ".pastille-source.sol", ".pastille-source.prod"):
            self.assertIn(f":host([sombre]) {teinte}", self.source)


if __name__ == "__main__":
    unittest.main()
