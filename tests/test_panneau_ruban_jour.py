"""La frise des 24 heures du bandeau « En ce moment » dit la vérité sur la journée.

Elle ne recalcule rien : les fenêtres viennent des mêmes fonctions que les dessins de Réglages
(`classeMatin`, `classeGraines`, `classeTonte`). Ce qu'elle ajoute, et que ces tests figent :
la tonte est hachurée quand le gazon ou la machine la retiennent, pleine sinon ; la séance
d'arrosage en cours s'allume ; le curseur « maintenant » est à la bonne place ; le motif d'un
blocage ne s'injecte jamais en HTML brut. Le vrai JS est exécuté dans Node, comme les autres tests.
"""

from __future__ import annotations

import json
from pathlib import Path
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
const sorties = cas.map((c) => {
  const p = Object.create(ctx.Classe.prototype);
  p._toutesLesValeurs = () => (c.sansReglages ? {} : REGLAGES);
  p._a = (cle, nom) => (c.attrs?.[cle] || {})[nom];
  p._arrosageEnCours = () => Boolean(c.enCours);
  p._fuseau = () => "Europe/Paris";
  p._previsions = c.previsions;
  const contexte = {
    maintenant: c.sansHeure ? {} : { annee: 2026, mois: 9, jour: 17, minute: c.minute ?? 12 * 60 },
    soleil: { lever: 450, coucher: 1200 },
    semis: c.mode ? { mode: c.mode, age: 3, coupes: 0 } : null,
  };
  return p._rubanJourHtml(contexte, c.lignes ? { lignes: c.lignes } : undefined);
});
process.stdout.write(JSON.stringify(sorties));
"""


def _rendre(cas: list[dict]) -> list[str]:
    assert NODE
    sortie = subprocess.run(
        [NODE, "-e", SCRIPT],
        input=json.dumps({"chemin": str(PANNEAU), "cas": cas}),
        capture_output=True, text=True, check=True, timeout=60,
    )
    # Les heures françaises utilisent des espaces insécables : on compare avec des espaces simples.
    return [html.replace(" ", " ") for html in json.loads(sortie.stdout)]


@unittest.skipUnless(NODE, "Node n'est pas installé")
class RubanJourTests(unittest.TestCase):
    def test_sans_heure_ou_sans_reglages_la_frise_ne_s_affiche_pas(self) -> None:
        sans_heure, sans_reglages = _rendre([{"sansHeure": True}, {"sansReglages": True}])
        self.assertEqual(sans_heure, "")
        self.assertEqual(sans_reglages, "")

    def test_la_fenetre_du_matin_suit_les_reglages(self) -> None:
        (html,) = _rendre([{}])
        self.assertIn("fenêtre du matin, de 3 h 45 à 10 h 00", html)
        self.assertNotIn("fenêtre des graines", html)

    def test_pendant_un_semis_c_est_la_fenetre_des_graines(self) -> None:
        sursemis, semis = _rendre([{"mode": "Sursemis"}, {"mode": "Semis"}])
        for html in (sursemis, semis):
            self.assertIn("fenêtre des graines, de 8 h 30 à 16 h 00", html)
            self.assertNotIn("fenêtre du matin", html)

    def test_la_tonte_est_pleine_quand_elle_est_libre_et_hachuree_quand_elle_est_retenue(self) -> None:
        libre, precaution, inconnue, retenue = _rendre([
            {"attrs": {"tonte_autorisee": {"tonte_statut": "autorisee"}}},
            {"attrs": {"tonte_autorisee": {"tonte_statut": "autorisee_avec_precaution"}}},
            {},
            {"attrs": {"tonte_autorisee": {
                "tonte_statut": "deconseillee", "mowing_block_reason_label": "Sursemis : tonte suspendue jusqu'à J+7.",
            }}},
        ])
        for html in (libre, precaution, inconnue):
            self.assertIn("b-ouvert", html)
            self.assertNotIn("b-ferme", html)
            self.assertIn("fenêtres ouvertes", html)
        self.assertIn("b-ferme", retenue)
        self.assertNotIn("b-ouvert", retenue)
        # Le texte du motif est échappé (l'apostrophe devient &#39;) : jamais de HTML brut venu d'une entité.
        self.assertIn("fermée : sursemis : tonte suspendue jusqu&#39;à J+7", retenue)

    def test_la_machine_indisponible_ou_le_blocage_du_moteur_hachurent_meme_quand_le_gazon_est_pret(self) -> None:
        # Le moteur ne laisse sortir la tondeuse que si gazon, machine ET absence de blocage sont réunis
        # (`action_possible`) : le statut du gazon seul ne doit jamais afficher « fenêtres ouvertes ».
        machine, machine_motif, bloquee = _rendre([
            {"attrs": {"tonte_autorisee": {"tonte_statut": "autorisee", "machine_permet_tonte": False}}},
            {"attrs": {"tonte_autorisee": {"tonte_statut": "autorisee", "machine_permet_tonte": False,
                                           "mowing_block_reason_label": "Tondeuse en erreur."}}},
            {"attrs": {"tonte_autorisee": {"tonte_statut": "autorisee", "machine_permet_tonte": True,
                                           "mowing_blocked": True, "mowing_block_reason_label": "Garage fermé."}}},
        ])
        for html in (machine, machine_motif, bloquee):
            self.assertIn("b-ferme", html)
            self.assertNotIn("b-ouvert", html)
            self.assertNotIn("fenêtres ouvertes", html)
        self.assertIn("fermée : machine indisponible", machine)
        self.assertIn("fermée : tondeuse en erreur", machine_motif)
        self.assertNotIn("machine indisponible", machine_motif)
        self.assertIn("fermée : garage fermé", bloquee)

    def test_une_machine_disponible_ou_non_renseignee_laisse_la_tonte_ouverte(self) -> None:
        disponible, ancien = _rendre([
            {"attrs": {"tonte_autorisee": {"tonte_statut": "autorisee", "machine_permet_tonte": True, "mowing_blocked": False}}},
            {"attrs": {"tonte_autorisee": {"tonte_statut": "autorisee"}}},
        ])
        for html in (disponible, ancien):
            self.assertIn("b-ouvert", html)
            self.assertNotIn("b-ferme", html)
            self.assertIn("fenêtres ouvertes", html)

    def test_le_motif_d_un_blocage_n_entre_jamais_en_html_brut(self) -> None:
        (html,) = _rendre([{"attrs": {"tonte_autorisee": {
            "tonte_statut": "interdite", "mowing_block_reason_label": '<img src=x onerror="alert(1)">',
        }}}])
        self.assertNotIn("<img", html)
        self.assertIn("&lt;img", html)

    def test_l_arrosage_en_cours_s_allume(self) -> None:
        calme, vivant = _rendre([{}, {"enCours": True}])
        self.assertNotIn("b-live", calme)
        self.assertIn("b-live", vivant)
        self.assertIn("en cours", vivant)

    def test_le_curseur_est_a_la_bonne_heure(self) -> None:
        (html,) = _rendre([{"minute": 17 * 60 + 55}])
        self.assertIn('class="maintenant" style="left:74.65%"', html)
        self.assertIn("17 h 55", html)

    def test_l_etiquette_du_curseur_reste_dans_la_frise_aux_deux_bords(self) -> None:
        # 9 % de 1 440 min = 129,6 min ; 91 % = 1 310,4 min : en deçà / au-delà, l'étiquette s'aligne sur le bord.
        for minute, classe in (
            (30, "maintenant bord-g"), (129, "maintenant bord-g"), (130, "maintenant"),
            (12 * 60, "maintenant"), (1310, "maintenant"), (1311, "maintenant bord-d"), (23 * 60 + 50, "maintenant bord-d"),
        ):
            with self.subTest(minute=minute):
                (html,) = _rendre([{"minute": minute}])
                self.assertIn(f'<div class="{classe}" style="left:', html)

    # ── Canicule : pas de fenêtre du matin dessinée ──

    def test_en_canicule_aucune_fenetre_du_matin_et_la_legende_dit_la_survie(self) -> None:
        (html,) = _rendre([{"attrs": {"assistant": {"survie_canicule_active": True, "moment": "soir"}}}])
        self.assertNotIn("b-eau", html)
        self.assertIn("arrosage de survie : ce soir", html)
        self.assertNotIn("fenêtre du matin", html)
        self.assertNotIn("3 h 45", html)
        self.assertIn("Arrosage : arrosage de survie : ce soir.", html)

    def test_en_canicule_sans_moment_la_legende_ne_dit_que_la_survie(self) -> None:
        (html,) = _rendre([{"attrs": {"assistant": {"survie_canicule_active": True}}}])
        self.assertNotIn("b-eau", html)
        self.assertIn(">arrosage de survie</span>", html)

    def test_en_canicule_pendant_un_arrosage_la_legende_reste_en_cours(self) -> None:
        (html,) = _rendre([{"attrs": {"assistant": {"survie_canicule_active": True, "moment": "soir"}}, "enCours": True}])
        self.assertIn(">en cours</span>", html)
        self.assertIn("b-live", html)
        self.assertNotIn("b-eau", html)

    def test_hors_canicule_la_fenetre_du_matin_est_dessinee_comme_avant(self) -> None:
        for attrs in ({}, {"assistant": {"survie_canicule_active": False, "moment": "soir"}}):
            with self.subTest(attrs=attrs):
                (html,) = _rendre([{"attrs": attrs}])
                self.assertIn("b-eau", html)
                self.assertIn("fenêtre du matin, de 3 h 45 à 10 h 00", html)

    # ── La courbe de température (prévisions horaires d'aujourd'hui) ──

    @staticmethod
    def _heures(*temperatures, jour: int = 17, premiere: int = 8) -> dict:
        return {"heures": [
            {"datetime": f"2026-09-{jour:02d}T{premiere + i:02d}:00:00+02:00", "temperature": t}
            for i, t in enumerate(temperatures)
        ]}

    def test_une_courbe_apparait_avec_trois_temperatures_du_jour_et_ses_extremes(self) -> None:
        (html,) = _rendre([{"previsions": self._heures(11, 16, 22, 18)}])
        self.assertIn('<svg class="courbe-t"', html)
        self.assertIn("Soleil et température", html)
        self.assertIn('class="rang avec-courbe"', html)
        self.assertIn(">11°</span>", html)
        self.assertIn(">22°</span>", html)
        self.assertIn("Température de 11 à 22 degrés.", html)

    def test_la_courbe_place_le_plus_chaud_en_haut_et_chaque_heure_a_sa_place(self) -> None:
        (html,) = _rendre([{"previsions": self._heures(10, 20, 15)}])
        # 8 h = 480 min -> 480 / 14,4 = 33,33 % -> x = 333,3 ; une heure de plus = 41,7. 10 °C = bas (y 32), 20 °C = haut (y 2), 15 °C = milieu (y 17).
        self.assertIn('points="333.3,32.0 375.0,2.0 416.7,17.0"', html)

    def test_moins_de_trois_temperatures_pas_de_courbe(self) -> None:
        for previsions in (None, {}, {"heures": []}, self._heures(10, 12), self._heures(10, None, "abc", 14)):
            with self.subTest(previsions=previsions):
                (html,) = _rendre([{"previsions": previsions}])
                self.assertNotIn("courbe-t", html)
                self.assertIn(">Soleil</span>", html)

    def test_seules_les_heures_d_aujourd_hui_comptent(self) -> None:
        (html,) = _rendre([{"previsions": self._heures(11, 16, 22, 18, jour=18)}])
        self.assertNotIn("courbe-t", html)
        melange = {"heures": self._heures(5, 6, jour=16)["heures"] + self._heures(11, 16, 22)["heures"]}
        (html,) = _rendre([{"previsions": melange}])
        self.assertIn("Température de 11 à 22 degrés.", html)

    def test_une_temperature_absente_ou_illisible_n_est_pas_comptee_comme_zero(self) -> None:
        (html,) = _rendre([{"previsions": self._heures(11, None, 16, "abc", 22)}])
        self.assertIn("Température de 11 à 22 degrés.", html)
        self.assertNotIn("NaN", html)

    def test_une_temperature_constante_donne_une_ligne_et_une_seule_etiquette(self) -> None:
        (html,) = _rendre([{"previsions": self._heures(15, 15, 15)}])
        self.assertIn('class="courbe-t"', html)
        self.assertEqual(html.count('class="t-etiquette'), 1)
        self.assertNotIn("NaN", html)
        self.assertIn(",17.0", html)

    def test_sans_la_ligne_du_soleil_il_n_y_a_pas_de_courbe(self) -> None:
        (html,) = _rendre([{"previsions": self._heures(11, 16, 22), "lignes": ["tonte"]}])
        self.assertNotIn("courbe-t", html)

    def test_la_frise_est_lisible_sans_la_voir(self) -> None:
        (html,) = _rendre([{}])
        self.assertIn('role="img"', html)
        self.assertIn("aria-label=\"Journée de 0 h à 24 h. Arrosage : fenêtre du matin", html)


if __name__ == "__main__":
    unittest.main()
