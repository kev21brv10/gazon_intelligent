"""La fenêtre de survie chiffrée : l'arrosage de survie du soir donne ses heures, publiées par l'intégration.

Maquette : « Fenêtre de survie 20 h 30 à 22 h 00 ». Le moteur publie déjà la fenêtre du soir
(`fenetre_optimale` : `watering_evening_allowed`, `watering_evening_start_minute`,
`watering_evening_end_minute`) : du coucher −30 min au coucher, quand un rafraîchissement du soir est plausible.
Ce que ces tests figent : la fenêtre n'est dite et dessinée que pour un arrosage de SOIR en canicule et seulement
si elle est publiée, autorisée et cohérente ; pour tout autre moment, ou hors canicule, rien n'est deviné et la
fenêtre du matin n'est toujours pas donnée comme celle d'aujourd'hui. Le vrai JS est exécuté dans Node.
"""

from __future__ import annotations

import re
import unittest

from tests.test_panneau_apercu_maquette import NODE, PANNEAU, _texte, _un as _repere
from tests.test_panneau_ruban_jour import _rendre as _frise

CANICULE = {"survie_canicule_active": True, "moment": "soir", "quantity_mm": 3}
SOIR = {"watering_evening_allowed": True, "watering_evening_start_minute": 1230, "watering_evening_end_minute": 1260}


def _attrs(assistant: dict | None = None, soir: dict | None = None) -> dict:
    return {"assistant": {**CANICULE, **(assistant or {})}, "fenetre_optimale": {**SOIR, **(soir or {})}}


def _bandes(html: str) -> list[tuple[str, float, float]]:
    return [(c, float(g), float(w)) for c, g, w in re.findall(
        r'<i class="bande ([^"]*)" style="left:([\d.]+)%;width:([\d.]+)%"></i>', html)]


def _arrosage(html: str) -> list[tuple[str, float, float]]:
    """Les bandes de la ligne « Arrosage » seulement."""
    ligne = html.split('<span class="rang-nom">Arrosage</span>')[1].split('<span class="rang-nom">Tonte</span>')[0]
    return _bandes(ligne)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class FriseDeSurvieTests(unittest.TestCase):
    def test_la_fenetre_du_soir_est_dessinee_et_dite(self) -> None:
        (html,) = _frise([{"attrs": _attrs()}])
        bandes = _arrosage(html)
        self.assertEqual(len(bandes), 1)
        classe, gauche, largeur = bandes[0]
        self.assertEqual(classe, "b-eau")
        self.assertAlmostEqual(gauche, 1230 / 14.4, places=1)
        self.assertAlmostEqual(gauche + largeur, 1260 / 14.4, places=1)
        self.assertIn("arrosage de survie : ce soir, de 20 h 30 à 21 h 00", html)
        self.assertIn("Arrosage : arrosage de survie : ce soir, de 20 h 30 à 21 h 00.", html)

    def test_aucune_fenetre_du_matin_n_est_donnee_comme_celle_d_aujourd_hui(self) -> None:
        (html,) = _frise([{"attrs": _attrs()}])
        self.assertNotIn("3 h 45", html)
        self.assertNotIn("fenêtre du matin", html)
        # Une seule bande : celle du soir, pas celle du matin.
        self.assertEqual(len(_arrosage(html)), 1)

    def test_sans_fenetre_publiee_rien_n_est_devine(self) -> None:
        (html,) = _frise([{"attrs": {"assistant": CANICULE}}])
        self.assertEqual(_arrosage(html), [])
        self.assertIn("arrosage de survie : ce soir.", html)
        self.assertNotIn(", de ", html.split('aria-label="')[1].split('"')[0])

    def test_une_fenetre_non_autorisee_n_est_pas_dessinee(self) -> None:
        for soir in ({"watering_evening_allowed": False}, {"watering_evening_allowed": None}, {"watering_evening_allowed": "true"}):
            with self.subTest(soir=soir):
                (html,) = _frise([{"attrs": _attrs(soir=soir)}])
                self.assertEqual(_arrosage(html), [])

    def test_une_fenetre_incoherente_n_est_pas_dessinee(self) -> None:
        incoherentes = [
            {"watering_evening_start_minute": 1260, "watering_evening_end_minute": 1230},
            {"watering_evening_start_minute": 1230, "watering_evening_end_minute": 1230},
            {"watering_evening_start_minute": -5, "watering_evening_end_minute": 60},
            {"watering_evening_start_minute": 1300, "watering_evening_end_minute": 1500},
            {"watering_evening_start_minute": None, "watering_evening_end_minute": 1260},
            {"watering_evening_start_minute": 1230, "watering_evening_end_minute": "bientôt"},
        ]
        for soir in incoherentes:
            with self.subTest(soir=soir):
                (html,) = _frise([{"attrs": _attrs(soir=soir)}])
                self.assertEqual(_arrosage(html), [])
                self.assertNotIn(", de ", html.split('aria-label="')[1].split('"')[0])

    def test_seul_un_arrosage_du_soir_a_une_fenetre(self) -> None:
        for moment in ("maintenant", "ce_matin", "demain_matin", "apres_pluie", "attendre", "none"):
            with self.subTest(moment=moment):
                (html,) = _frise([{"attrs": _attrs({"moment": moment})}])
                self.assertEqual(_arrosage(html), [])
                self.assertNotIn(", de 20", html)

    def test_hors_canicule_les_attributs_du_soir_sont_ignores(self) -> None:
        normal, = _frise([{"attrs": _attrs({"survie_canicule_active": False})}])
        self.assertIn("fenêtre du matin, de 3 h 45 à 10 h 00", normal)
        self.assertNotIn("survie", normal)
        self.assertTrue(all(g < 50 for _, g, _w in _arrosage(normal)))

    def test_pendant_un_arrosage_la_legende_reste_en_cours_et_la_fenetre_reste_dessinee(self) -> None:
        (html,) = _frise([{"attrs": _attrs(), "enCours": True}])
        self.assertIn("en cours", html)
        self.assertEqual(len([b for b in _arrosage(html) if b[0] == "b-eau"]), 1)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class RepereDeSurvieTests(unittest.TestCase):
    def _canicule(self, **cas) -> str:
        attrs = cas.pop("attrs", _attrs())
        return _repere(quoi="reperes", auto=True, attrs={
            **attrs, "etat_hydrique": {"reserve_available_ratio": 0.33, "reserve_actuelle_mm": 4}, "reserve": {"reserve_utile_mm": 12},
        }, **cas)

    def test_la_fenetre_de_survie_est_un_repere_a_cote_de_l_arrosage_de_survie(self) -> None:
        html = self._canicule()
        self.assertEqual(_texte(html, "survie"), "Arrosage de survie Ce soir 3 mm")
        self.assertEqual(_texte(html, "fenetre"), "Fenêtre de survie 20 h 30 à 21 h 00 Ce soir")
        self.assertLess(html.index('data-repere="survie"'), html.index('data-repere="fenetre"'))

    def test_sans_fenetre_publiee_ou_hors_du_soir_pas_de_repere_de_fenetre(self) -> None:
        for attrs in ({"assistant": CANICULE}, _attrs({"moment": "ce_matin"}), _attrs(soir={"watering_evening_allowed": False})):
            with self.subTest(attrs=attrs):
                html = self._canicule(attrs=attrs)
                self.assertNotIn('data-repere="fenetre"', html)
                self.assertNotIn("3 h 45", html)

    def test_hors_canicule_la_fenetre_du_matin_reste_et_celle_du_soir_n_apparait_pas(self) -> None:
        html = self._canicule(attrs=_attrs({"survie_canicule_active": False}))
        self.assertEqual(_texte(html, "fenetre"), "Fenêtre d'arrosage 3 h 45 à 10 h 00 Fenêtre du matin")
        self.assertNotIn("Fenêtre de survie", html)
        self.assertNotIn('data-repere="survie"', html)

    def test_pendant_un_sursemis_la_fenetre_de_survie_prime_aussi(self) -> None:
        html = self._canicule(semis={"mode": "Sursemis", "age": 3, "coupes": 0})
        self.assertEqual(_texte(html, "fenetre"), "Fenêtre de survie 20 h 30 à 21 h 00 Ce soir")


@unittest.skipUnless(NODE, "Node n'est pas installé")
class SourceDeLaFenetreTests(unittest.TestCase):
    def test_la_fenetre_vient_de_l_entite_fenetre_optimale_et_aucun_python_ne_change(self) -> None:
        source = PANNEAU.read_text(encoding="utf-8")
        for cle in ("watering_evening_allowed", "watering_evening_start_minute", "watering_evening_end_minute"):
            self.assertIn(f'this._a("fenetre_optimale", "{cle}")', source)


if __name__ == "__main__":
    unittest.main()
