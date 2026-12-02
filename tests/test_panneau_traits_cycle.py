"""Les traits de cycle sur la frise des 24 heures : un trait par arrosage DÉJÀ FAIT aujourd'hui.

Maquette : un trait sombre (`.coup`) par cycle, posé sur la ligne « Arrosage ». Ici, un trait = une
entrée de l'historique publié par l'intégration (`dernier_arrosage.derniers_arrosages`), du début
(`started_at`) à la fermeture réelle de la dernière vanne (`ended_at`). Ce que ces tests figent : rien
n'est deviné (pas de début publié, pas de trait ; pas de fin publiée, un simple repère), seul le jour
courant compte, le fuseau est celui de la maison, la frise reste lisible sans la voir. Le vrai JS est
exécuté dans Node, comme les autres tests de la frise.
"""

from __future__ import annotations

import re
import unittest

from tests.test_panneau_ruban_jour import NODE, PANNEAU, _rendre

# 17/09/2026, Europe/Paris = UTC+2 : 07:00 UTC = 9 h 00 locale.
def _cycle(debut: str | None, fin: str | None = None, **autres: object) -> dict:
    entree: dict = {"source": "auto_irrigation", **autres}
    if debut is not None:
        entree["started_at"] = debut
    if fin is not None:
        entree["ended_at"] = fin
    return entree


def _attrs(*cycles: dict) -> dict:
    return {"attrs": {"dernier_arrosage": {"derniers_arrosages": list(cycles)}}}


def _traits(html: str) -> list[tuple[float, float, str]]:
    """[(left %, width %, titre)] de chaque trait de cycle."""
    return [(float(a), float(b), c) for a, b, c in re.findall(
        r'<i class="coup" style="left:([\d.]+)%;width:([\d.]+)%" title="([^"]*)"></i>', html)]


@unittest.skipUnless(NODE, "Node n'est pas installé")
class TraitsDeCycleTests(unittest.TestCase):
    def test_un_trait_par_cycle_fait_aujourd_hui_a_sa_place_et_sa_largeur(self) -> None:
        (html,) = _rendre([_attrs(
            _cycle("2026-09-17T07:00:00+00:00", "2026-09-17T07:12:00+00:00"),
            _cycle("2026-09-17T09:30:00+00:00", "2026-09-17T09:42:00+00:00"),
        )])
        traits = _traits(html)
        self.assertEqual(len(traits), 2)
        # 9 h 00 = 540 min -> 37,5 % ; 12 min -> 0,83 % de la journée.
        self.assertAlmostEqual(traits[0][0], 37.5, places=2)
        self.assertAlmostEqual(traits[0][1], 12 / 14.4, places=2)
        self.assertEqual(traits[0][2], "Cycle de 9 h 00 à 9 h 12")
        # 11 h 30 = 690 min.
        self.assertAlmostEqual(traits[1][0], 690 / 14.4, places=2)
        self.assertEqual(traits[1][2], "Cycle de 11 h 30 à 11 h 42")

    def test_les_traits_sont_sur_la_ligne_arrosage_et_pas_ailleurs(self) -> None:
        (html,) = _rendre([_attrs(_cycle("2026-09-17T07:00:00+00:00", "2026-09-17T07:12:00+00:00"))])
        arrosage = html.split('<span class="rang-nom">Arrosage</span>')[1].split('<span class="rang-nom">Tonte</span>')[0]
        reste = html.replace(arrosage, "")
        self.assertIn('class="coup"', arrosage)
        self.assertNotIn('class="coup"', reste)

    def test_sans_historique_ou_sans_cycle_du_jour_aucun_trait(self) -> None:
        sans, vide, autre_jour, hier_soir = _rendre([
            {},
            _attrs(),
            _attrs(_cycle("2026-09-16T07:00:00+00:00", "2026-09-16T07:12:00+00:00")),
            # 16/09 à 22 h 30 UTC = 17/09 à 0 h 30 locale : c'est bien aujourd'hui pour la maison.
            _attrs(_cycle("2026-09-16T22:30:00+00:00", "2026-09-16T22:42:00+00:00")),
        ])
        self.assertEqual(_traits(sans), [])
        self.assertEqual(_traits(vide), [])
        self.assertEqual(_traits(autre_jour), [])
        # 22 h 30 UTC le 16 = 0 h 30 le 17 : dessiné, car le jour se juge dans le fuseau de la maison.
        self.assertEqual(len(_traits(hier_soir)), 1)
        self.assertAlmostEqual(_traits(hier_soir)[0][0], 30 / 14.4, places=2)

    def test_le_jour_se_juge_dans_le_fuseau_de_la_maison_pas_en_utc(self) -> None:
        # 17/09 à 22 h 30 UTC = 18/09 à 0 h 30 locale : demain pour la maison, donc pas de trait aujourd'hui.
        (html,) = _rendre([_attrs(_cycle("2026-09-17T22:30:00+00:00", "2026-09-17T22:42:00+00:00"))])
        self.assertEqual(_traits(html), [])

    def test_sans_debut_publie_pas_de_trait_meme_avec_l_instant_d_ecriture(self) -> None:
        # `recorded_at` est l'instant d'écriture dans l'historique, jamais un début.
        (html,) = _rendre([_attrs(
            _cycle(None, "2026-09-17T07:12:00+00:00", recorded_at="2026-09-17T07:12:15+00:00"),
            _cycle("pas une date", "2026-09-17T07:12:00+00:00"),
            {"started_at": None, "recorded_at": "2026-09-17T07:12:15+00:00"},
            None,
        )])
        self.assertEqual(_traits(html), [])

    def test_sans_fin_publiee_le_trait_est_un_repere_sans_duree_devinee(self) -> None:
        (html,) = _rendre([_attrs(
            _cycle("2026-09-17T07:00:00+00:00"),
            _cycle("2026-09-17T09:00:00+00:00", "pas une date"),
            # fin avant le début : incohérente, ignorée aussi.
            _cycle("2026-09-17T10:00:00+00:00", "2026-09-17T09:00:00+00:00"),
        )])
        traits = _traits(html)
        self.assertEqual(len(traits), 3)
        for _, largeur, titre in traits:
            self.assertEqual(largeur, 0)
            self.assertTrue(titre.startswith("Cycle commencé à "), titre)
        self.assertEqual(traits[0][2], "Cycle commencé à 9 h 00")

    def test_un_cycle_qui_passe_minuit_s_arrete_au_bord_droit(self) -> None:
        # 17/09 à 23 h 50 locale (21:50 UTC) jusqu'à 0 h 20 le 18/09.
        (html,) = _rendre([_attrs(_cycle("2026-09-17T21:50:00+00:00", "2026-09-17T22:20:00+00:00"))])
        ((gauche, largeur, _),) = _traits(html)
        self.assertAlmostEqual(gauche + largeur, 100.0, places=1)

    def test_les_cycles_sont_dessines_dans_l_ordre_du_jour(self) -> None:
        (html,) = _rendre([_attrs(
            _cycle("2026-09-17T11:00:00+00:00", "2026-09-17T11:12:00+00:00"),
            _cycle("2026-09-17T05:00:00+00:00", "2026-09-17T05:12:00+00:00"),
        )])
        gauches = [t[0] for t in _traits(html)]
        self.assertEqual(gauches, sorted(gauches))

    def test_les_traits_restent_dessines_en_canicule_et_en_semis(self) -> None:
        cycle = _cycle("2026-09-17T07:00:00+00:00", "2026-09-17T07:12:00+00:00")
        canicule, semis = _rendre([
            {"attrs": {"assistant": {"survie_canicule_active": True, "moment": "soir"},
                       "dernier_arrosage": {"derniers_arrosages": [cycle]}}},
            {**_attrs(cycle), "mode": "semis"},
        ])
        # Un cycle fait est un fait : il ne dépend ni de la fenêtre ni du mode.
        self.assertEqual(len(_traits(canicule)), 1)
        self.assertNotIn("b-eau", canicule)
        self.assertEqual(len(_traits(semis)), 1)

    def test_sans_la_ligne_arrosage_pas_de_traits(self) -> None:
        (html,) = _rendre([{**_attrs(_cycle("2026-09-17T07:00:00+00:00", "2026-09-17T07:12:00+00:00")),
                            "lignes": ["tonte", "soleil"]}])
        self.assertNotIn('class="coup"', html)
        self.assertNotIn("cycle", html.split('aria-label="')[1].split('"')[0])

    def test_la_frise_dit_le_nombre_de_cycles_a_qui_ne_la_voit_pas(self) -> None:
        un, deux, aucun = _rendre([
            _attrs(_cycle("2026-09-17T07:00:00+00:00", "2026-09-17T07:12:00+00:00")),
            _attrs(_cycle("2026-09-17T07:00:00+00:00"), _cycle("2026-09-17T09:00:00+00:00")),
            {},
        ])
        # L'apostrophe est échappée dans l'attribut HTML : on la relit comme le navigateur.
        etiquette = lambda h: h.split('aria-label="')[1].split('"')[0].replace("&#39;", "'")  # noqa: E731
        self.assertIn("1 cycle d'arrosage fait aujourd'hui.", etiquette(un))
        self.assertIn("2 cycles d'arrosage faits aujourd'hui.", etiquette(deux))
        self.assertNotIn("cycle", etiquette(aucun))

    def test_l_arrosage_en_cours_reste_distinct_des_traits(self) -> None:
        (html,) = _rendre([{**_attrs(_cycle("2026-09-17T07:00:00+00:00", "2026-09-17T07:12:00+00:00")), "enCours": True}])
        self.assertIn("b-live", html)
        self.assertEqual(len(_traits(html)), 1)

    def test_le_trait_est_sombre_et_ne_prend_pas_les_clics(self) -> None:
        css = PANNEAU.read_text(encoding="utf-8")
        regle = re.search(r"\.ruban-jour \.coup \{([^}]*)\}", css)
        self.assertIsNotNone(regle)
        self.assertIn("var(--gz-nuit)", regle.group(1))
        self.assertIn("min-width: 4px", regle.group(1))
        # Le liseré clair : sans lui, un cycle hors fenêtre serait sombre sur gazon sombre.
        self.assertIn("box-shadow: 0 0 0 1px rgba(244, 247, 238", regle.group(1))
        self.assertIn("--gz-nuit:", css)


if __name__ == "__main__":
    unittest.main()
