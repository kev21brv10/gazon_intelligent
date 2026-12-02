"""Aperçu et Arrosage d'après la maquette : repères du bandeau, échéances datées, carte « Le prochain arrosage ».

Rien n'y est inventé : chaque repère, chaque date, chaque ligne vient d'une valeur déjà publiée, et ce qui
n'est pas publié n'est pas dessiné. Le vrai JS est exécuté dans Node.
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
const REGLAGES = {
  tonte_fenetre_ideale_debut: 600, tonte_fenetre_ideale_fin: 840,
  tonte_soir_avant_coucher: 300, tonte_soir_apres_coucher: 30,
  arrosage_ouverture: 225, arrosage_fin_optimale: 480, arrosage_fin_acceptable: 600,
  graines_fenetre_debut: 510, graines_fenetre_fin: 960,
};
const MAINTENANT = { annee: 2026, mois: 9, jour: 17, minute: 12 * 60 };
const sorties = cas.map((c) => {
  const p = Object.create(ctx.Classe.prototype);
  const attrs = c.attrs || {};
  p._a = (cle, nom) => (attrs[cle] || {})[nom];
  p._s = (cle) => (c.etats || {})[cle];
  p._fuseau = () => "Europe/Paris";
  p._toutesLesValeurs = () => (c.sansReglages ? {} : REGLAGES);
  p._valeurEntiteReelle = () => (c.auto === null ? undefined : c.auto);  // absent = undefined, comme dans la page
  if (c.ea) p._etatArrosage = () => c.ea;
  const contexte = {
    maintenant: MAINTENANT, mode: c.mode ?? "Normal",
    semis: c.semis || null, hauteurConseillee: null,
  };
  if (c.quoi === "reperes") return p._reperesBandeauHtml(contexte);
  if (c.quoi === "echeances") return p._echeancesHtml(contexte);
  if (c.quoi === "prochain") return p._prochainArrosageCarteHtml(contexte);
  throw new Error("quoi ?");
});
process.stdout.write(JSON.stringify(sorties));
"""


def _rendre(cas: list[dict], brut: bool = False) -> list[str]:
    assert NODE
    sortie = subprocess.run(
        [NODE, "-e", SCRIPT], input=json.dumps({"chemin": str(PANNEAU), "cas": cas}),
        capture_output=True, text=True, check=True, timeout=60,
    )
    # Espaces insécables → espaces simples, entités déséchappées : on lit ce que verra l'utilisateur.
    sorties = json.loads(sortie.stdout)
    if brut:
        return sorties
    return [html_module.unescape(h).replace("\u00a0", " ").replace("\u202f", " ") for h in sorties]


def _un(**cas) -> str:
    (html,) = _rendre([cas])
    return html


def _repere(html: str, nom: str) -> str:
    m = re.search(rf'<div class="fait-jour" data-repere="{nom}">(.*?)</div>', html, re.S)
    assert m, f"repère {nom} absent de : {html}"
    return re.sub(r"<[^>]+>", " ", m.group(1)).split()  # type: ignore[return-value]


def _texte(html: str, nom: str) -> str:
    return " ".join(_repere(html, nom))


SEMIS = {"mode": "Sursemis", "age": 3, "coupes": 0}
GRAINES = {
    "fenetre_optimale": {"semis_cycles_completed_today": 3, "semis_daily_cycles_target": 3, "surface_cycle_mm": 1.5,
                         "watering_strategy": "semis_frequent"},
    "objectif": {"sous_phase": "germination"},
}


@unittest.skipUnless(NODE, "Node n'est pas installé")
class ReperesDuBandeauTests(unittest.TestCase):
    def test_en_mode_normal_mode_reserve_fenetre_et_arrosage_automatique(self) -> None:
        html = _un(quoi="reperes", auto=True, attrs={"etat_hydrique": {"reserve_available_ratio": 0.75, "reserve_actuelle_mm": 9},
                                                       "reserve": {"reserve_utile_mm": 12}})
        self.assertEqual(html.count('class="fait-jour"'), 4)
        self.assertIn("Mode du gazon Normal", _texte(html, "mode"))
        self.assertEqual(_texte(html, "reserve"), "Réserve du sol 75 % 9 mm sur 12 mm")
        self.assertEqual(_texte(html, "fenetre"), "Fenêtre d'arrosage 3 h 45 à 10 h 00 Fenêtre du matin")
        self.assertEqual(_texte(html, "auto"), "Arrosage automatique Allumé")

    def test_pendant_un_sursemis_le_cycle_des_graines_remplace_la_reserve(self) -> None:
        html = _un(quoi="reperes", auto=True, mode="Sursemis", semis=SEMIS, attrs=GRAINES)
        self.assertEqual(_texte(html, "mode"), "Mode du gazon Sursemis Jour 3, germination")
        self.assertEqual(_texte(html, "cycle"), "Cycle des graines 1,5 mm Objectif du jour : 3 cycles")
        self.assertNotIn('data-repere="reserve"', html)
        self.assertEqual(_texte(html, "fenetre"), "Fenêtre d'arrosage 8 h 30 à 16 h 00 3 cycles faits aujourd'hui")

    def test_pendant_un_sursemis_sans_dose_connue_ni_cycle_ni_reserve(self) -> None:
        # La dose du cycle n'est pas publiée : on ne la remplace pas par la réserve du sol (autre grandeur).
        attrs = {"etat_hydrique": {"reserve_available_ratio": 0.75, "reserve_actuelle_mm": 9}, "reserve": {"reserve_utile_mm": 12},
                 "fenetre_optimale": {"watering_strategy": "semis_frequent"}}
        html = _un(quoi="reperes", mode="Sursemis", semis=SEMIS, attrs=attrs)
        self.assertNotIn('data-repere="cycle"', html)
        self.assertNotIn('data-repere="reserve"', html)

    def test_en_sursemis_la_fenetre_effective_publiee_prime_sur_celle_des_reglages(self) -> None:
        # Pluie annoncée : l'intégration raccourcit la fenêtre (14 h 00 au lieu des 16 h 00 réglés).
        attrs = {**GRAINES, "fenetre_optimale": {**GRAINES["fenetre_optimale"], "watering_window_display": "08:30 - 14:00"}}
        html = _un(quoi="reperes", mode="Sursemis", semis=SEMIS, attrs=attrs)
        self.assertIn("Fenêtre d'arrosage 8 h 30 à 14 h 00", _texte(html, "fenetre"))
        self.assertNotIn("16 h 00", _texte(html, "fenetre"))

    def test_en_sursemis_sans_fenetre_publiee_on_retombe_sur_les_reglages(self) -> None:
        self.assertIn("Fenêtre d'arrosage 8 h 30 à 16 h 00", _texte(_un(quoi="reperes", mode="Sursemis", semis=SEMIS, attrs=GRAINES), "fenetre"))

    def test_en_sursemis_la_fenetre_publiee_s_affiche_meme_sans_reglages_charges(self) -> None:
        attrs = {**GRAINES, "fenetre_optimale": {**GRAINES["fenetre_optimale"], "watering_window_display": "08:30 - 14:00"}}
        html = _un(quoi="reperes", mode="Sursemis", semis=SEMIS, attrs=attrs, sansReglages=True)
        self.assertIn("8 h 30 à 14 h 00", _texte(html, "fenetre"))

    def test_hors_graines_la_fenetre_publiee_des_graines_est_ignoree(self) -> None:
        # Mode Normal : c'est la fenêtre du matin, même si un attribut de graines traîne.
        attrs = {"fenetre_optimale": {"watering_window_display": "08:30 - 14:00"}}
        self.assertEqual(_texte(_un(quoi="reperes", attrs=attrs), "fenetre"), "Fenêtre d'arrosage 3 h 45 à 10 h 00 Fenêtre du matin")

    # ── Canicule : l'arrosage de survie remplace la fenêtre du matin ──

    CANICULE = {"survie_canicule_active": True, "moment": "soir", "quantity_mm": 3}

    def _canicule(self, **assistant) -> str:
        return _un(quoi="reperes", auto=True, attrs={"assistant": {**self.CANICULE, **assistant},
                                                     "etat_hydrique": {"reserve_available_ratio": 0.33, "reserve_actuelle_mm": 4},
                                                     "reserve": {"reserve_utile_mm": 12}})

    def test_en_canicule_la_survie_remplace_la_fenetre_du_matin(self) -> None:
        html = self._canicule()
        self.assertEqual(_texte(html, "survie"), "Arrosage de survie Ce soir 3 mm")
        self.assertNotIn('data-repere="fenetre"', html)
        self.assertNotIn("3 h 45", html)
        self.assertIn('data-repere="reserve"', html, "la réserve basse reste dite")

    def test_en_canicule_le_moment_seul_ou_la_quantite_seule_suffisent(self) -> None:
        self.assertEqual(_texte(self._canicule(quantity_mm=None), "survie"), "Arrosage de survie Ce soir")
        self.assertEqual(_texte(self._canicule(moment=None), "survie"), "Arrosage de survie 3 mm")

    def test_en_canicule_sans_moment_ni_quantite_ni_survie_ni_fenetre(self) -> None:
        html = self._canicule(moment=None, quantity_mm=None)
        self.assertNotIn('data-repere="survie"', html)
        self.assertNotIn('data-repere="fenetre"', html)

    def test_un_moment_attendre_ou_none_n_est_pas_un_moment_de_survie(self) -> None:
        for moment in ("attendre", "none"):
            with self.subTest(moment=moment):
                self.assertNotIn("Ce soir", self._canicule(moment=moment, quantity_mm=None))
                self.assertNotIn('data-repere="survie"', self._canicule(moment=moment, quantity_mm=None))

    def test_hors_canicule_la_fenetre_du_matin_reste_et_la_survie_n_apparait_pas(self) -> None:
        for assistant in ({"moment": "soir", "quantity_mm": 3}, {**self.CANICULE, "survie_canicule_active": False}):
            with self.subTest(assistant=assistant):
                html = _un(quoi="reperes", auto=True, attrs={"assistant": assistant})
                self.assertNotIn('data-repere="survie"', html)
                self.assertEqual(_texte(html, "fenetre"), "Fenêtre d'arrosage 3 h 45 à 10 h 00 Fenêtre du matin")

    def test_en_canicule_pendant_un_sursemis_aussi(self) -> None:
        attrs = {**GRAINES, "assistant": self.CANICULE}
        html = _un(quoi="reperes", mode="Sursemis", semis=SEMIS, attrs=attrs)
        self.assertEqual(_texte(html, "survie"), "Arrosage de survie Ce soir 3 mm")
        self.assertNotIn('data-repere="fenetre"', html)

    def test_un_moment_inconnu_n_entre_jamais_en_html_brut(self) -> None:
        (html,) = _rendre([{"quoi": "reperes", "auto": True, "attrs": {"assistant": {"survie_canicule_active": True, "moment": "<img src=x>"}}}], brut=True)
        self.assertNotIn("<img", html)

    def test_le_compte_des_cycles_faits_s_accorde(self) -> None:
        for faits, attendu in ((0, "Aucun cycle fait aujourd'hui"), (1, "1 cycle fait aujourd'hui"), (4, "4 cycles faits aujourd'hui")):
            with self.subTest(faits=faits):
                attrs = {**GRAINES, "fenetre_optimale": {**GRAINES["fenetre_optimale"], "semis_cycles_completed_today": faits}}
                html = _un(quoi="reperes", mode="Sursemis", semis=SEMIS, attrs=attrs)
                self.assertIn(attendu, _texte(html, "fenetre"))

    def test_l_interrupteur_dit_l_etat_et_ouvre_la_fenetre_de_confirmation(self) -> None:
        allume = _un(quoi="reperes", auto=True)
        self.assertIn('role="switch" aria-checked="true"', allume)
        self.assertIn('data-dialogue="auto"', allume)
        self.assertIn('aria-label="Couper l\'arrosage automatique"', allume)
        eteint = _un(quoi="reperes", auto=False)
        self.assertIn('aria-checked="false"', eteint)
        self.assertIn('aria-label="Allumer l\'arrosage automatique"', eteint)
        self.assertEqual(_texte(eteint, "auto"), "Arrosage automatique Éteint")

    def test_un_arrosage_automatique_inconnu_n_a_pas_de_repere(self) -> None:
        html = _un(quoi="reperes", auto=None)
        self.assertNotIn('data-repere="auto"', html)
        self.assertNotIn("switch", html)

    def test_sans_reglages_pas_de_fenetre_d_arrosage(self) -> None:
        self.assertNotIn('data-repere="fenetre"', _un(quoi="reperes", auto=True, sansReglages=True))

    def test_sans_aucune_valeur_rien_n_est_dessine(self) -> None:
        self.assertEqual(_un(quoi="reperes", mode="", sansReglages=True, auto=None), "")

    def test_un_nom_de_mode_n_entre_jamais_en_html_brut(self) -> None:
        (html,) = _rendre([{"quoi": "reperes", "mode": "<img src=x onerror=1>", "auto": None, "sansReglages": True}], brut=True)
        self.assertNotIn("<img", html)
        self.assertIn("&lt;img", html)


ARROSAGE_PREVU = {"genre": "prevu", "mm": 6, "fenetre": "3 h 45 → 10 h 00", "depart": {"depart": "4 h 45", "fin": "5 h 45", "jour": "demain"}}


@unittest.skipUnless(NODE, "Node n'est pas installé")
class EcheancesDateesTests(unittest.TestCase):
    def test_chaque_echeance_a_son_jour_et_la_plus_proche_passe_d_abord(self) -> None:
        html = _un(quoi="echeances", ea=ARROSAGE_PREVU,
                   attrs={"prochain_arrosage": {"target_datetime": "2026-09-18T04:45:00+02:00"},
                          "prochaine_tonte": {"target_date": "2026-09-22"}})
        dates = re.findall(r'<time class="ech-date" datetime="([^"]+)"><b>(\d+)</b><span>([^<]+)</span></time>', html)
        self.assertEqual(dates, [("2026-09-18", "18", "vendredi"), ("2026-09-22", "22", "mardi")])
        self.assertLess(html.index("Prochain arrosage"), html.index("Prochaine tonte"))

    def test_la_tonte_plus_proche_passe_avant_l_arrosage(self) -> None:
        html = _un(quoi="echeances", ea=ARROSAGE_PREVU,
                   attrs={"prochain_arrosage": {"target_datetime": "2026-09-25T04:45:00+02:00"},
                          "prochaine_tonte": {"target_date": "2026-09-19"}})
        self.assertLess(html.index("Prochaine tonte"), html.index("Prochain arrosage"))

    def test_une_echeance_sans_date_garde_une_pastille_et_passe_apres_les_datees(self) -> None:
        html = _un(quoi="echeances", ea={"genre": "retenu", "titre": "Semaine couverte"},
                   attrs={"prochaine_tonte": {"target_date": "2026-09-22"}})
        self.assertEqual(html.count("<time"), 1)
        self.assertEqual(html.count('class="ech-date sans"'), 1)
        self.assertLess(html.index("Prochaine tonte"), html.index("Prochain arrosage"))

    def test_aucune_date_devinee_quand_rien_n_est_publie(self) -> None:
        html = _un(quoi="echeances", ea={"genre": "rien", "titre": "Pas d'arrosage prévu"})
        self.assertNotIn("<time", html)
        self.assertEqual(html.count('class="ech-date sans"'), 2)
        self.assertNotIn("NaN", html)

    def test_l_estimation_de_l_integration_donne_la_date_de_l_arrosage(self) -> None:
        html = _un(quoi="echeances", ea={"genre": "estime", "jour": "mercredi 23 septembre", "fenetre": ""},
                   attrs={"prochain_arrosage": {"date_prochain_arrosage_estime": "2026-09-23"}})
        self.assertIn('datetime="2026-09-23"><b>23</b><span>mercredi</span>', html)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class EcheanceDuProchainProduitTests(unittest.TestCase):
    """Le prochain produit est la troisième échéance. L'intégration ne publie pas de date pour lui : jamais de date."""

    INTERVENTION = {"product_name": "Humuslight Leonardita", "score": 71, "hint": "À déclarer une fois appliqué"}

    def _echeances(self, etat: str | None = "recommande", **intervention) -> str:
        attrs = {"prochaine_intervention": {**self.INTERVENTION, **intervention}}
        return _un(quoi="echeances", ea={"genre": "retenu", "titre": "Semaine couverte"}, etats={"prochaine_intervention": etat}, attrs=attrs)

    @staticmethod
    def _produit(html: str) -> str:
        debut = html.rfind("<li>", 0, html.index("Prochain produit"))
        return html[debut:html.find("</li>", debut)]

    def test_un_produit_conseille_est_la_troisieme_echeance_avec_son_nom_son_etat_et_son_aide(self) -> None:
        html = self._echeances()
        self.assertEqual(html.count("<li>"), 3)
        texte = re.sub(r"<[^>]+>", " ", self._produit(html))
        texte = re.sub(r"\s+", " ", texte).strip()
        self.assertEqual(texte, "Prochain produit Humuslight Leonardita Conseillé · pertinence 71 %. À déclarer une fois appliqué")

    def test_le_produit_n_a_jamais_de_date_et_passe_apres_les_echeances_datees(self) -> None:
        html = self._echeances()
        self.assertNotIn("<time", self._produit(html))
        self.assertIn('class="ech-date sans"', self._produit(html))
        dates = _un(quoi="echeances", ea=ARROSAGE_PREVU, etats={"prochaine_intervention": "recommande"},
                    attrs={"prochaine_intervention": self.INTERVENTION, "prochain_arrosage": {"target_datetime": "2026-09-25T04:45:00+02:00"},
                           "prochaine_tonte": {"target_date": "2026-09-22"}})
        self.assertLess(dates.index("Prochaine tonte"), dates.index("Prochain arrosage"))
        self.assertLess(dates.index("Prochain arrosage"), dates.index("Prochain produit"))

    def test_sans_aucune_date_l_ordre_est_arrosage_tonte_produit(self) -> None:
        html = self._echeances()
        self.assertLess(html.index("Prochain arrosage"), html.index("Prochaine tonte"))
        self.assertLess(html.index("Prochaine tonte"), html.index("Prochain produit"))

    def test_un_produit_a_preparer_le_dit(self) -> None:
        for etat in ("preparation", "possible"):
            with self.subTest(etat=etat):
                self.assertIn("À préparer · pertinence 71 %", self._produit(self._echeances(etat=etat)))

    def test_rien_a_conseiller_pas_d_echeance_produit(self) -> None:
        for etat in ("non_requis", "not_required", "none", "unavailable", "unknown", ""):
            with self.subTest(etat=etat):
                html = self._echeances(etat=etat)
                self.assertNotIn("Prochain produit", html)
                self.assertEqual(html.count("<li>"), 2)
        self.assertNotIn("Prochain produit", self._echeances(etat=None))

    def test_sans_nom_de_produit_pas_d_echeance(self) -> None:
        self.assertNotIn("Prochain produit", self._echeances(product_name=""))
        self.assertNotIn("Prochain produit", self._echeances(product_name=None))

    def test_le_nom_peut_venir_de_l_ancien_attribut(self) -> None:
        html = self._echeances(product_name=None, produit_nom="Engrais maison")
        self.assertIn("Engrais maison", html)

    def test_une_pertinence_absente_ou_nulle_n_est_pas_ecrite(self) -> None:
        for score in (None, 0, -3):
            with self.subTest(score=score):
                produit = self._produit(self._echeances(score=score))
                self.assertNotIn("pertinence", produit)
                self.assertIn("Conseillé", produit)

    def test_sans_aide_pas_de_phrase_en_plus(self) -> None:
        produit = re.sub(r"<[^>]+>", " ", self._produit(self._echeances(hint=None)))
        self.assertEqual(re.sub(r"\s+", " ", produit).strip(), "Prochain produit Humuslight Leonardita Conseillé · pertinence 71 %")

    def test_le_nom_et_l_aide_n_entrent_jamais_en_html_brut(self) -> None:
        (html,) = _rendre([{"quoi": "echeances", "ea": {"genre": "retenu", "titre": "x"}, "etats": {"prochaine_intervention": "recommande"},
                            "attrs": {"prochaine_intervention": {"product_name": "<img src=x onerror=1>", "hint": "<script>1</script>", "score": 50}}}], brut=True)
        self.assertNotIn("<img", html)
        self.assertNotIn("<script", html)
        self.assertIn("&lt;img", html)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class CarteProchainArrosageTests(unittest.TestCase):
    ATTRS = {"objectif": {"confidence_score": 90, "pluie_demain": 0.7}, "prochain_arrosage": {"target_datetime": "2026-09-18T04:45:00+02:00"}}

    def _carte(self, **extra) -> str:
        return _un(quoi="prochain", ea=ARROSAGE_PREVU, etats={"objectif": 6}, attrs=self.ATTRS, **extra)

    @staticmethod
    def _lignes(html: str) -> dict[str, str]:
        return dict(re.findall(r"<dt>([^<]+)</dt><dd>([^<]+)</dd>", html))

    def test_la_carte_donne_le_prevu_l_objectif_la_fenetre_et_la_confiance(self) -> None:
        html = self._carte()
        self.assertIn("<h3>Le prochain arrosage</h3>", html)
        self.assertIn('<p class="prochain-valeur">4 h 45 → 5 h 45</p>', html)
        self.assertEqual(self._lignes(html), {"Ce qui est prévu": "6 mm", "Objectif du jour": "6 mm",
                                              "Fenêtre": "3 h 45 → 10 h 00", "Confiance de la décision": "90 %"})
        self.assertIn("0,7 mm de pluie annoncés demain", html)

    def test_pas_de_carte_pendant_un_arrosage_ni_sans_rien_a_dire(self) -> None:
        self.assertEqual(_un(quoi="prochain", ea={"genre": "session", "fenetre": ""}), "")
        self.assertEqual(_un(quoi="prochain", ea={"genre": "rien", "titre": "—", "fenetre": ""}, attrs={}), "")

    def test_une_ligne_sans_valeur_n_est_pas_dessinee(self) -> None:
        html = _un(quoi="prochain", ea={**ARROSAGE_PREVU, "fenetre": ""}, etats={"objectif": 0}, attrs={"prochain_arrosage": {}})
        self.assertEqual(self._lignes(html), {"Ce qui est prévu": "6 mm"})
        self.assertNotIn("prochain-note", html)

    def test_une_confiance_hors_de_zero_a_cent_est_ignoree(self) -> None:
        for score in (-5, 140, None, "abc"):
            with self.subTest(score=score):
                html = _un(quoi="prochain", ea=ARROSAGE_PREVU, attrs={"objectif": {"confidence_score": score}})
                self.assertNotIn("Confiance de la décision", html)
        html = _un(quoi="prochain", ea=ARROSAGE_PREVU, attrs={"objectif": {"confidence_score": 0}})
        self.assertEqual(self._lignes(html)["Confiance de la décision"], "0 %")

    def test_pendant_les_graines_le_prevu_est_le_nombre_de_cycles_et_leur_dose(self) -> None:
        graines = {"faits": 1, "prevus": 4, "dose": 1.5, "fini": False, "enAttente": False, "ajustement": None,
                   "ouverture": "8 h 30", "jour": "", "heure": "", "fenetreReduite": False, "limiteMotif": None}
        html = _un(quoi="prochain", ea={"genre": "graines", "graines": graines, "fenetre": "8 h 30 → 16 h 00"}, attrs={})
        self.assertEqual(self._lignes(html)["Ce qui est prévu"], "4 cycles de 1,5 mm")
        un = _un(quoi="prochain", ea={"genre": "graines", "graines": {**graines, "prevus": 1}, "fenetre": ""}, attrs={})
        self.assertEqual(self._lignes(un)["Ce qui est prévu"], "1 cycle de 1,5 mm")


@unittest.skipUnless(NODE, "Node n'est pas installé")
class InstrumentsEtMiseEnPageTests(unittest.TestCase):
    def test_les_titres_des_instruments_et_des_echeances_ont_le_style_condense(self) -> None:
        source = PANNEAU.read_text(encoding="utf-8")
        self.assertIn(".tuile.reserve .tuile-titre, .tuile.risque .tuile-titre { font-family: var(--gz-police-aff);", source)
        self.assertIn(".echeances-liste li > div > b { font-family: var(--gz-police-aff);", source)

    def test_la_carte_du_prochain_arrosage_est_posee_dans_l_onglet_arrosage(self) -> None:
        source = PANNEAU.read_text(encoding="utf-8")
        self.assertIn('[this._prochainArrosageCarteHtml(c), "etroit", "etroit"],', source)


if __name__ == "__main__":
    unittest.main()
