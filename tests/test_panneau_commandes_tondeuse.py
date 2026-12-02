"""La carte « Commander la tondeuse » : départ, bordure, retour, pause, reprise — et le mode manuel.

La page n'orchestre RIEN : elle envoie une demande (`gazon_intelligent/tondeuse/commande`) et le
serveur joue la séquence (volet, délai de sécurité, départ). Ici : ce que la carte montre, ce qu'elle
grise, les confirmations, et ce qu'elle envoie.
"""

from __future__ import annotations

import html as html_module
import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path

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
  console, structuredClone, setTimeout: () => 0,
};
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(chemin, "utf8"), ctx);

function fabriquer(c) {
  const p = Object.create(ctx.Classe.prototype);
  const volet = c.volet === undefined ? "closed" : c.volet;
  p._hass = {
    config: { time_zone: "Europe/Paris" },
    user: { is_admin: c.admin !== false },
    states: {
      "sensor.etat": { state: "a_surveiller", attributes: c.attributs || {} },
      ...(volet === null ? {} : { "cover.garage": { state: volet, attributes: c.volet_attributs || { friendly_name: "Garage tondeuse" } } }),
    },
    callService: async (domaine, service, donnees) => {
      if (c.echec_service) throw new Error(c.echec_service);
      p.services.push([domaine, service, donnees]);
    },
    callWS: async (message) => {
      p.messages.push(message);
      if (c.echec) throw new Error(c.echec);
      return c.reponse || { ok: true, message: "Commande manuelle prise en compte." };
    },
  };
  p._donnees = {
    entry_id: "entree-1", entites: { tonte_etat: "sensor.etat", tonte_autorisee: "sensor.etat", assistant: "sensor.etat" },
    garage_tondeuse: { choisie: c.sans_volet ? "" : "cover.garage", volets: [] },
  };
  p._commandesEnCours = new Set();
  p._tondeuseConfirmation = c.confirmation;
  p._garageConfirmation = c.confirmation_volet;
  p.services = [];
  p._fenetre = { contains: () => false };
  p._dialogue = null;
  p.messages = [];
  p.toasts = [];
  p._afficherToast = (texte, erreur) => p.toasts.push([texte, Boolean(erreur)]);
  p._signalerEchec = async (e) => p.toasts.push([`échec : ${e.message}`, true]);
  p._rendre = () => {};
  p._rendreQuandLibre = () => {};
  return p;
}

function clic(p, selecteurs) {
  p._surClicAccueil({ target: { closest: (sel) => selecteurs[sel] || null } });
}

const sorties = cas.map(() => null);
(async () => {
  for (let i = 0; i < cas.length; i++) {
    const c = cas[i];
    const p = fabriquer(c);
    if (c.type === "carte") {
      sorties[i] = { html: p._commandesTondeuseHtml() };
    } else if (c.type === "resumes") {
      // Les quatre phrases des automatismes du volet, d'après les valeurs données (le registre est simulé).
      p._donnees.registre = { reglages: [] };  // `_registre` est un accesseur sur `_donnees`
      p._reglage = (cle) => ({ cle });
      p._valeur = (cle) => c.valeurs[cle];
      sorties[i] = { resumes: p._garageResumes() };
    } else if (c.type === "resumes_sans_registre") {
      sorties[i] = { resumes: p._garageResumesSiConnus() };
    } else if (c.type === "regler_garage") {
      // Le clic « Régler le garage » : on bascule sur Réglages, puis on vise le premier automatisme du volet.
      const trace = [];
      p._choisirVue = (vue) => trace.push(["vue", vue]);
      p._allerAuReglage = (cle, onglet) => trace.push(["aller", cle, onglet]);
      const bouton = { dataset: { action: "regler-garage" }, disabled: false, closest: () => null };
      p._surClic({ target: { closest: (sel) => (sel === "[data-action]" ? bouton : null) } });
      sorties[i] = { trace };
    } else if (c.type === "pilote_seul") {
      sorties[i] = { html: p._pilotageTondeuseEtatHtml() };
    } else if (c.type === "pilote_en_ligne") {
      sorties[i] = { enLigne: p._pilotageEnLigne() };
    } else if (c.type === "garage") {
      // La carte « Le garage » de l'onglet Tonte (les commandes du volet y vivent, plus dans la carte de commande).
      p._garageResumesSiConnus = () => (c.resumes === undefined ? null : c.resumes);
      sorties[i] = { html: p._carteGarageTonteHtml() };
    } else if (c.type === "onglet") {
      // L'onglet Tonte COMPLET, pas la carte seule : la carte doit y être posée.
      p._mosaique = (items) => items.map((item) => item[0]).join("");
      p._coordinationHtml = () => "";
      p._pilotageTondeuseEtatHtml = () => "";
      p._arrosageEnCours = () => false;
      p._travailHtml = () => "";
      p._hauteursHtml = () => "";
      p._pousseHtml = () => "";
      p._motifsBlocageTonteHtml = () => "";
      p._tonduAujourdhui = () => true;
      sorties[i] = { html: p._ongletTonteHtml({}) };
    } else if (c.type === "refus") {
      sorties[i] = { refus: p._refusTondeuse(c.commande) };
    } else if (c.type === "commande") {
      await p._commande(c.nom, { dataset: c.dataset || {} });
      sorties[i] = { messages: p.messages, toasts: p.toasts, services: p.services, confirmation: p._tondeuseConfirmation === undefined ? "aucune" : p._tondeuseConfirmation, confirmationVolet: p._garageConfirmation === undefined ? "aucune" : p._garageConfirmation };
    } else if (c.type === "course") {
      // La confirmation est ouverte, puis l'état de Home Assistant change avant le second clic.
      Object.assign(p._hass.states["sensor.etat"].attributes, c.changement || {});
      await p._commande(c.nom, { dataset: {} });
      sorties[i] = { messages: p.messages, toasts: p.toasts };
    } else if (c.type === "navigation") {
      p.defilements = [];
      p._page = { scrollTo: (o) => p.defilements.push(o.top) };
      p._chargerHistorique = () => {};
      p._ongletAccueil = "tonte";
      const vue = (() => `${p._garageConfirmation === undefined ? "-" : p._garageConfirmation}/${p._tondeuseConfirmation === undefined ? "-" : p._tondeuseConfirmation}`);
      const trace = { avant: vue() };
      if (c.geste === "onglet") {
        clic(p, { "[data-onglet-accueil]": { dataset: { ongletAccueil: c.cible || "apercu" } } });
        trace.onglet = p._ongletAccueil;
        trace.defilements = p.defilements;
      } else if (c.geste === "vue") {
        p._choisirVue("reglages");
        trace.vue = p._vue;
      } else if (c.geste === "route") {
        p._vue = "accueil";
        p.route = { path: "/reglages" };
        trace.vue = p._vue;
      } else if (c.geste === "meme_vue") {
        p._vue = "accueil";
        p._choisirVue("accueil");
      }
      trace.apres = vue();
      sorties[i] = trace;
    } else if (c.type === "clics_volet") {
      const trace = [];
      clic(p, { "[data-garage-demander]": { dataset: { garageDemander: "fermer" }, disabled: false } });
      trace.push(p._garageConfirmation);
      clic(p, { "[data-garage-annuler]": {} });
      trace.push(p._garageConfirmation === undefined ? "aucune" : p._garageConfirmation);
      clic(p, { "[data-garage-demander]": { dataset: { garageDemander: "ouvrir" }, disabled: true } });
      trace.push(p._garageConfirmation === undefined ? "aucune" : p._garageConfirmation);
      sorties[i] = { trace, services: p.services };
    } else if (c.type === "clics") {
      const trace = [];
      clic(p, { "[data-tondeuse-demander]": { dataset: { tondeuseDemander: "demarrer" }, disabled: false } });
      trace.push(p._tondeuseConfirmation);
      clic(p, { "[data-tondeuse-annuler]": {} });
      trace.push(p._tondeuseConfirmation === undefined ? "aucune" : p._tondeuseConfirmation);
      clic(p, { "[data-tondeuse-demander]": { dataset: { tondeuseDemander: "bordure" }, disabled: false } });
      trace.push(p._tondeuseConfirmation);
      sorties[i] = { trace, messages: p.messages };
    }
  }
  process.stdout.write(JSON.stringify(sorties));
  process.exit(0);
})();
"""


def _rendre(cas: list[dict]) -> list[dict]:
    assert NODE
    sortie = subprocess.run(
        [NODE, "-e", SCRIPT],
        input=json.dumps({"chemin": str(PANNEAU), "cas": cas}),
        capture_output=True, text=True, check=True, timeout=60,
    )
    return json.loads(sortie.stdout)


A_QUAI = {
    "tondeuse_source_entity": "lawn_mower.esperance_jr", "tondeuse_connectee": True, "tondeuse_prete": True,
    "tondeuse_batterie": 100, "mower_is_docked": True, "mower_is_outside": False,
    "mower_edgecut_available": True, "mower_job_completion_state": "repos", "mower_manual_active": False,
}
DEHORS = {**A_QUAI, "mower_is_docked": False, "mower_is_outside": True, "mower_job_completion_state": "en_cours"}


def _carte(attributs: dict, **extra) -> str:
    """Le HTML de la carte, apostrophes et guillemets déséchappés : on lit ce que verra l'utilisateur."""
    (sortie,) = _rendre([{"type": "carte", "attributs": attributs, **extra}])
    return html_module.unescape(sortie["html"])


def _garage(attributs: dict, **extra) -> str:
    """Le HTML de la carte « Le garage », déséchappé comme `_carte`."""
    (sortie,) = _rendre([{"type": "garage", "attributs": attributs, **extra}])
    return html_module.unescape(sortie["html"])


def _refus(commande: str, attributs: dict, **extra) -> str:
    (sortie,) = _rendre([{"type": "refus", "commande": commande, "attributs": attributs, **extra}])
    return sortie["refus"]


def _bouton(html: str, repere: str) -> str:
    debut = html.index(repere)
    debut = html.rfind("<button", 0, debut)
    return html[debut:html.index("</button>", debut)]


def _actif(html: str, repere: str) -> bool:
    return " disabled" not in _bouton(html, repere).split(">", 1)[0]


@unittest.skipUnless(NODE, "Node n'est pas installé")
class AffichageTests(unittest.TestCase):
    def test_sans_tondeuse_la_carte_n_existe_pas(self) -> None:
        self.assertEqual(_carte({}).strip(), "")
        self.assertEqual(_carte({"tondeuse_source_entity": None}).strip(), "")

    def test_a_quai_on_peut_partir_pas_rentrer_ni_mettre_en_pause(self) -> None:
        html = _carte(A_QUAI)
        self.assertTrue(_actif(html, 'data-tondeuse-demander="demarrer"'))
        self.assertTrue(_actif(html, 'data-tondeuse-demander="bordure"'))
        self.assertFalse(_actif(html, 'data-commande="tondeuse-retour"'))
        self.assertFalse(_actif(html, 'data-commande="tondeuse-pause"'))
        self.assertIn("déjà à sa base", _bouton(html, 'data-commande="tondeuse-retour"'))

    def test_dehors_on_peut_rentrer_ou_mettre_en_pause_pas_partir(self) -> None:
        html = _carte(DEHORS)
        self.assertTrue(_actif(html, 'data-commande="tondeuse-retour"'))
        self.assertTrue(_actif(html, 'data-commande="tondeuse-pause"'))
        self.assertFalse(_actif(html, 'data-tondeuse-demander="demarrer"'))
        self.assertIn("à sa base", _bouton(html, 'data-tondeuse-demander="demarrer"'))

    def test_une_tondeuse_en_pause_propose_de_reprendre_a_la_place_de_pause(self) -> None:
        html = _carte({**DEHORS, "mower_job_completion_state": "en_pause"})
        self.assertIn('data-commande="tondeuse-reprendre"', html)
        self.assertNotIn('data-commande="tondeuse-pause"', html)
        self.assertTrue(_actif(html, 'data-commande="tondeuse-reprendre"'))
        self.assertNotIn('tondeuse-reprendre"', _carte(DEHORS))

    def test_une_tondeuse_mise_en_pause_ailleurs_propose_de_reprendre(self) -> None:
        """⚠️ Dehors, l'état de travail reste `en_cours` même en pause : seul l'état de la machine le dit."""
        for nom, maj in (
            ("état machine", {"mower_operation_state": "paused"}),
            ("état machine (variante)", {"mower_operation_state": "pause"}),
            ("statut normalisé", {"tondeuse_statut": "pause"}),
        ):
            with self.subTest(source=nom):
                html = _carte({**DEHORS, "mower_job_completion_state": "en_cours", **maj})
                self.assertIn('data-commande="tondeuse-reprendre"', html)
                self.assertNotIn('data-commande="tondeuse-pause"', html)
                self.assertTrue(_actif(html, 'data-commande="tondeuse-reprendre"'))
                self.assertEqual(_refus("reprendre", {**DEHORS, "mower_job_completion_state": "en_cours", **maj}), "")

    def test_une_tondeuse_qui_tond_ne_propose_pas_de_reprendre(self) -> None:
        html = _carte({**DEHORS, "mower_operation_state": "tonte", "tondeuse_statut": "tonte_en_cours"})
        self.assertNotIn('tondeuse-reprendre"', html)
        self.assertIn("pas en pause", _refus("reprendre", {**DEHORS, "mower_operation_state": "tonte"}))

    def test_pas_de_bouton_bordure_sans_le_bouton_de_la_tondeuse(self) -> None:
        html = _carte({**A_QUAI, "mower_edgecut_available": False})
        self.assertNotIn('data-tondeuse-demander="bordure"', html)

    def test_un_lecteur_non_administrateur_ne_peut_rien_commander(self) -> None:
        html = _carte(A_QUAI, admin=False)
        for repere in ('data-tondeuse-demander="demarrer"', 'data-tondeuse-demander="bordure"'):
            self.assertFalse(_actif(html, repere))
        self.assertIn("administrateur", html)

    def test_la_note_dit_si_le_volet_est_gere(self) -> None:
        self.assertIn("Le volet s'ouvre tout seul", _carte(A_QUAI))
        self.assertNotIn("Le volet s'ouvre tout seul", _carte(A_QUAI, sans_volet=True))

    def test_la_coupe_de_bordure_n_a_aucune_duree_a_regler(self) -> None:
        """La bordure est automatique : ni curseur, ni durée affichée, que le bouton soit proposé ou non."""
        for attributs in (A_QUAI, {**A_QUAI, "mower_edgecut_available": True}, {**A_QUAI, "mower_edgecut_available": False}):
            with self.subTest(attributs=attributs.get("mower_edgecut_available")):
                html = _carte(attributs)
                self.assertNotIn("data-bordure-duree", html)
                self.assertNotIn("bordure-duree", html)
                self.assertNotIn('type="range"', html)
                self.assertNotIn("Durée de la coupe", html)
        self.assertIn('data-tondeuse-demander="bordure"', _carte(A_QUAI), "le bouton lui-même reste proposé")


@unittest.skipUnless(NODE, "Node n'est pas installé")
class DansLOngletTonteTests(unittest.TestCase):
    def test_la_carte_est_posee_dans_l_onglet_tonte(self) -> None:
        (sortie,) = _rendre([{"type": "onglet", "attributs": {**A_QUAI, "tonte_statut": "autorisee", "gazon_permet_tonte": True,
                                                            "machine_permet_tonte": True}}])
        self.assertIn("Commander la tondeuse", sortie["html"])
        self.assertIn('data-tondeuse-demander="demarrer"', sortie["html"])

    def test_sans_tondeuse_l_onglet_n_a_pas_la_carte(self) -> None:
        (sortie,) = _rendre([{"type": "onglet", "attributs": {"tonte_statut": "autorisee", "gazon_permet_tonte": True,
                                                            "machine_permet_tonte": False}}])
        self.assertNotIn("Commander la tondeuse", sortie["html"])


@unittest.skipUnless(NODE, "Node n'est pas installé")
class ModeManuelTests(unittest.TestCase):
    def _actif(self, **maj) -> dict:
        return {**DEHORS, "mower_manual_active": True, "mower_manual_command": "demarrer",
                "mower_manual_step": "dehors", "mower_manual_reason": "La tondeuse travaille.",
                "mower_manual_until": "2026-10-04T18:00:00+00:00", "mower_control_mode": "actif", **maj}

    def test_le_bandeau_dit_le_mode_manuel_et_propose_d_annuler(self) -> None:
        html = _carte(self._actif())
        self.assertIn("Mode manuel : un départ", html)
        self.assertIn("La tondeuse travaille (au plus tard", html)
        self.assertIn("Le pilote automatique attend la fin de cette commande.", html)
        self.assertIn("Annuler rend la main au pilote sans arrêter la tondeuse.", html)
        self.assertNotRegex(html, r"\.\s*\(au plus tard", "pas de point avant la parenthèse de l'échéance")
        self.assertIn("Annuler la commande", html)
        self.assertTrue(_actif(html, 'data-commande="tondeuse-annuler"'))

    def test_pilote_desactive_le_bandeau_ne_parle_pas_du_pilote(self) -> None:
        self.assertNotIn("pilote automatique attend", _carte(self._actif(mower_control_mode="desactive")))

    def test_pendant_une_sortie_manuelle_pause_et_retour_restent_possibles(self) -> None:
        html = _carte(self._actif())
        self.assertTrue(_actif(html, 'data-commande="tondeuse-retour"'))
        self.assertTrue(_actif(html, 'data-commande="tondeuse-pause"'))

    def test_pendant_une_commande_un_second_depart_est_grise(self) -> None:
        html = _carte(self._actif(mower_is_docked=True, mower_is_outside=False, mower_manual_step="attente_garage"))
        self.assertFalse(_actif(html, 'data-tondeuse-demander="demarrer"'))
        self.assertIn("déjà en cours", _bouton(html, 'data-tondeuse-demander="demarrer"'))

    def test_pendant_un_retour_le_bouton_retour_est_grise(self) -> None:
        html = _carte(self._actif(mower_manual_command="retour", mower_manual_step="retour_envoye"))
        self.assertFalse(_actif(html, 'data-commande="tondeuse-retour"'))
        self.assertTrue(_actif(html, 'data-commande="tondeuse-pause"'))

    def test_une_commande_abandonnee_recente_est_signalee(self) -> None:
        recent = "2099-01-01T00:00:00+00:00"
        html = _carte({**A_QUAI, "mower_manual_step": "erreur", "mower_manual_command": "demarrer",
                       "mower_manual_reason": "Le volet ne répond pas : départ abandonné.",
                       "mower_manual_ended_at": recent})
        self.assertIn("Commande abandonnée", html)
        self.assertIn("Le volet ne répond pas", html)

    def test_une_ancienne_erreur_n_est_plus_affichee(self) -> None:
        html = _carte({**A_QUAI, "mower_manual_step": "erreur", "mower_manual_reason": "Ancienne.",
                       "mower_manual_ended_at": "2026-01-01T00:00:00+00:00"})
        self.assertNotIn("Commande abandonnée", html)

    def test_la_suspension_apres_un_retour_est_expliquee(self) -> None:
        html = _carte({**A_QUAI, "mower_manual_suspension_active": True,
                       "mower_manual_suspension_until": "2026-10-04T18:00:00+00:00"})
        self.assertIn("le pilote ne relance pas la tondeuse", html)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class ConfirmationTests(unittest.TestCase):
    def test_un_depart_demande_une_confirmation_qui_parle_du_volet(self) -> None:
        html = _carte(A_QUAI, confirmation="demarrer")
        self.assertIn("Le volet va d'abord s'ouvrir", html)
        self.assertIn("passage est dégagé", html)
        self.assertIn('data-commande="tondeuse-demarrer"', html)
        self.assertIn("data-tondeuse-annuler", html)

    def test_sans_volet_la_confirmation_ne_parle_pas_de_volet(self) -> None:
        html = _carte(A_QUAI, confirmation="demarrer", sans_volet=True)
        self.assertNotIn("volet", html.lower().split("passage")[0].replace("le volet s'ouvre tout seul", ""))

    def test_la_confirmation_de_la_bordure_dit_qu_elle_est_automatique_sans_duree(self) -> None:
        html = _carte(A_QUAI, confirmation="bordure")
        self.assertIn("coupe de bordure automatique", html)
        self.assertIn("rentre seule", html)
        self.assertNotIn("pendant", html)
        self.assertNotRegex(html, r"\d+\s*min")
        self.assertIn('data-commande="tondeuse-bordure"', html)

    def test_demander_puis_annuler_n_envoie_rien(self) -> None:
        (sortie,) = _rendre([{"type": "clics", "attributs": A_QUAI}])
        self.assertEqual(sortie["trace"], ["demarrer", "aucune", "bordure"])
        self.assertEqual(sortie["messages"], [])

    def test_la_tondeuse_sort_entre_la_demande_et_la_confirmation_la_page_le_dit(self) -> None:
        html = _carte(DEHORS, confirmation="demarrer")
        self.assertIn("La demande est annulée", html)
        self.assertNotIn('data-commande="tondeuse-demarrer"', html)

    def test_pause_et_retour_n_ont_pas_de_confirmation(self) -> None:
        html = _carte(DEHORS)
        self.assertIn('data-commande="tondeuse-retour"', html)
        self.assertIn('data-commande="tondeuse-pause"', html)
        self.assertNotIn('data-tondeuse-demander="retour"', html)
        self.assertNotIn('data-tondeuse-demander="pause"', html)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class VoletDuGarageDansLaCarteTests(unittest.TestCase):
    """Demande du 04/10/2026 : « les actions du garage (volet) ne sont pas dans Accueil → Tonte, ce serait bien de les avoir là aussi ».
    Mêmes boutons, mêmes confirmations et mêmes refus que dans Installation → Tondeuse → Garage."""

    def test_le_volet_enregistre_est_commandable_depuis_la_garage(self) -> None:
        html = _garage(A_QUAI, volet="open")
        self.assertIn('carte-garage', html)
        self.assertIn("Garage tondeuse", html)
        self.assertIn("ouvert", html)
        self.assertIn('data-garage-demander="ouvrir"', html)
        self.assertIn('data-garage-demander="fermer"', html)

    def test_les_boutons_suivent_l_etat_du_volet_et_de_la_tondeuse(self) -> None:
        # (état du volet, tondeuse, bouton, actif ?, mot attendu dans l'info-bulle quand grisé)
        for volet, attributs, verbe, actif, mot in (
            ("closed", A_QUAI, "ouvrir", True, ""),
            ("closed", A_QUAI, "fermer", False, "déjà fermé"),
            ("open", A_QUAI, "fermer", True, ""),
            ("open", A_QUAI, "ouvrir", False, "déjà ouvert"),
            ("open", DEHORS, "fermer", False, "dehors"),
            ("opening", A_QUAI, "ouvrir", False, ""),
            ("closing", A_QUAI, "fermer", False, ""),
            ("unavailable", A_QUAI, "ouvrir", False, "ne répond pas"),
            ("unknown", A_QUAI, "fermer", False, "ne répond pas"),
        ):
            with self.subTest(volet=volet, verbe=verbe, dehors=attributs is DEHORS):
                html = _garage(attributs, volet=volet)
                repere = f'data-garage-demander="{verbe}"'
                self.assertIn(repere, html)
                self.assertEqual(_actif(html, repere), actif)
                if mot:
                    self.assertIn(mot, _bouton(html, repere))

    def test_la_fermeture_exige_la_tondeuse_confirmee_a_sa_base(self) -> None:
        """Position inconnue : on ne ferme pas à l'aveugle (même règle qu'Installation)."""
        html = _garage({**A_QUAI, "mower_is_docked": False, "mower_is_outside": False}, volet="open")
        self.assertFalse(_actif(html, 'data-garage-demander="fermer"'))
        self.assertIn("pas confirmée", _bouton(html, 'data-garage-demander="fermer"'))

    def test_sans_volet_enregistre_ou_sans_etat_aucune_ligne_de_volet(self) -> None:
        self.assertNotIn("carte-garage", _garage(A_QUAI, sans_volet=True))
        self.assertNotIn("data-garage-demander", _garage(A_QUAI, sans_volet=True))
        self.assertNotIn("carte-garage", _garage(A_QUAI, volet=None))

    def test_un_lecteur_non_administrateur_ne_commande_pas_le_volet(self) -> None:
        html = _garage(A_QUAI, volet="open", admin=False)
        for verbe in ("ouvrir", "fermer"):
            self.assertFalse(_actif(html, f'data-garage-demander="{verbe}"'))

    def test_la_confirmation_dit_ce_qui_va_se_passer_et_cible_le_volet_enregistre(self) -> None:
        ouvrir = _garage(A_QUAI, volet="closed", confirmation_volet="ouvrir")
        self.assertIn("Ouvrir le volet ?", ouvrir)
        self.assertIn('data-commande="garage-ouvrir"', ouvrir)
        self.assertIn('data-volet="cover.garage"', ouvrir)
        self.assertIn("data-garage-annuler", ouvrir)
        fermer = _garage(A_QUAI, volet="open", confirmation_volet="fermer")
        self.assertIn("Fermer le volet ?", fermer)
        self.assertIn('data-commande="garage-fermer"', fermer)
        self.assertIn("la tondeuse n'est pas dehors", fermer)

    def test_une_confirmation_devenue_impossible_est_annulee_en_clair(self) -> None:
        html = _garage(DEHORS, volet="open", confirmation_volet="fermer")
        self.assertIn("La confirmation est annulée", html)
        self.assertNotIn('data-commande="garage-fermer"', html)

    def test_une_confirmation_ne_survit_pas_a_un_changement_d_onglet_ni_de_vue(self) -> None:
        """Relecture croisée (A-017) : une confirmation commencée dans Tonte réapparaissait dans Installation sans nouveau premier clic."""
        for geste in ("onglet", "vue", "route"):
            with self.subTest(geste=geste):
                (sortie,) = _rendre([{"type": "navigation", "geste": geste, "attributs": A_QUAI, "volet": "open",
                                      "confirmation_volet": "fermer", "confirmation": "demarrer"}])
                self.assertEqual(sortie["avant"], "fermer/demarrer")
                self.assertEqual(sortie["apres"], "-/-", "les deux confirmations d'ordres physiques sont oubliées")

    def test_rester_sur_la_meme_vue_ne_perd_pas_la_confirmation(self) -> None:
        (sortie,) = _rendre([{"type": "navigation", "geste": "meme_vue", "attributs": A_QUAI, "volet": "open",
                              "confirmation_volet": "fermer"}])
        self.assertEqual(sortie["apres"], sortie["avant"])

    def test_demander_puis_annuler_n_envoie_rien(self) -> None:
        (sortie,) = _rendre([{"type": "clics_volet", "attributs": A_QUAI, "volet": "open"}])
        self.assertEqual(sortie["trace"], ["fermer", "aucune", "aucune"], "un bouton grisé n'ouvre pas de confirmation")
        self.assertEqual(sortie["services"], [])

    def test_l_ordre_confirme_part_vers_le_volet_enregistre(self) -> None:
        for nom, volet, service in (("garage-ouvrir", "closed", "open_cover"), ("garage-fermer", "open", "close_cover")):
            with self.subTest(nom=nom):
                (sortie,) = _rendre([{"type": "commande", "nom": nom, "attributs": A_QUAI, "volet": volet,
                                      "dataset": {"volet": "cover.garage"}}])
                self.assertEqual(sortie["services"], [["cover", service, {"entity_id": "cover.garage"}]])
                self.assertEqual(sortie["confirmationVolet"], "aucune")

    def test_un_ordre_rejuge_au_moment_de_l_envoi_n_est_pas_envoye_si_l_etat_a_change(self) -> None:
        """La tondeuse est sortie entre la confirmation et le second clic : le volet n'est PAS fermé devant elle."""
        (sortie,) = _rendre([{"type": "commande", "nom": "garage-fermer", "attributs": DEHORS, "volet": "open",
                              "dataset": {"volet": "cover.garage"}}])
        self.assertEqual(sortie["services"], [])
        self.assertIn("Commande annulée", sortie["toasts"][0][0])
        self.assertIn("dehors", sortie["toasts"][0][0])

    def test_un_bouton_qui_montrait_un_autre_volet_n_envoie_rien(self) -> None:
        (sortie,) = _rendre([{"type": "commande", "nom": "garage-ouvrir", "attributs": A_QUAI, "volet": "closed",
                              "dataset": {"volet": "cover.ancien"}}])
        self.assertEqual(sortie["services"], [])
        self.assertIn("n'est plus celui qui est enregistré", sortie["toasts"][0][0])

    def test_un_volet_sans_la_fonction_n_est_pas_commande(self) -> None:
        """Capacités du volet (OPEN = 1, CLOSE = 2) : sans fermeture, le bouton Fermer est grisé."""
        html = _garage(A_QUAI, volet="open", volet_attributs={"friendly_name": "Garage", "supported_features": 1})
        self.assertFalse(_actif(html, 'data-garage-demander="fermer"'))
        self.assertIn("ne sait pas se fermer", _bouton(html, 'data-garage-demander="fermer"'))
        self.assertFalse(_actif(_garage(A_QUAI, volet="closed", volet_attributs={"friendly_name": "G", "supported_features": 2}),
                                'data-garage-demander="ouvrir"'))


@unittest.skipUnless(NODE, "Node n'est pas installé")
class EnvoiTests(unittest.TestCase):
    def _envoyer(self, nom: str, attributs: dict, **extra) -> dict:
        (sortie,) = _rendre([{"type": "commande", "nom": nom, "attributs": attributs, **extra}])
        return sortie

    def test_chaque_commande_envoie_la_demande_au_serveur_avec_l_instance(self) -> None:
        for commande, attributs in (("demarrer", A_QUAI), ("retour", DEHORS), ("pause", DEHORS)):
            with self.subTest(commande=commande):
                sortie = self._envoyer(f"tondeuse-{commande}", attributs, confirmation=commande)
                self.assertEqual(sortie["messages"], [{
                    "type": "gazon_intelligent/tondeuse/commande", "entry_id": "entree-1", "commande": commande,
                }])
                self.assertEqual(sortie["confirmation"], "aucune", "la confirmation retombe après l'envoi")

    def test_la_bordure_n_envoie_aucune_duree(self) -> None:
        sortie = self._envoyer("tondeuse-bordure", A_QUAI, confirmation="bordure")
        self.assertEqual(sortie["messages"], [{
            "type": "gazon_intelligent/tondeuse/commande", "entry_id": "entree-1", "commande": "bordure",
        }])

    def test_aucune_commande_n_envoie_de_duree(self) -> None:
        for commande, attributs in (("demarrer", A_QUAI), ("bordure", A_QUAI), ("retour", DEHORS), ("pause", DEHORS)):
            with self.subTest(commande=commande):
                message = self._envoyer(f"tondeuse-{commande}", attributs, confirmation=commande)["messages"][0]
                self.assertNotIn("duree_min", message)

    def test_annuler_la_commande_en_cours_part_sans_jugement_de_position(self) -> None:
        sortie = self._envoyer("tondeuse-annuler", {**DEHORS, "mower_manual_active": True, "mower_manual_command": "demarrer"})
        self.assertEqual(sortie["messages"][0]["commande"], "annuler")

    def test_annuler_sans_commande_en_cours_n_envoie_rien(self) -> None:
        sortie = self._envoyer("tondeuse-annuler", A_QUAI)
        self.assertEqual(sortie["messages"], [])
        self.assertIn("Aucune commande manuelle", sortie["toasts"][0][0])

    def test_un_lecteur_non_administrateur_n_envoie_rien(self) -> None:
        sortie = self._envoyer("tondeuse-demarrer", A_QUAI, admin=False)
        self.assertEqual(sortie["messages"], [])
        self.assertTrue(sortie["toasts"][0][1])

    def test_le_refus_du_serveur_est_montre_en_clair_comme_une_erreur(self) -> None:
        sortie = self._envoyer("tondeuse-demarrer", A_QUAI,
                               reponse={"ok": False, "message": "Un arrosage est en cours : la tondeuse ne part pas pendant l'eau."})
        texte, erreur = sortie["toasts"][0]
        self.assertTrue(erreur)
        self.assertIn("Un arrosage est en cours", texte)

    def test_l_acceptation_est_montree_sans_erreur(self) -> None:
        texte, erreur = self._envoyer("tondeuse-demarrer", A_QUAI)["toasts"][0]
        self.assertFalse(erreur)
        self.assertIn("prise en compte", texte)

    def test_une_erreur_de_connexion_est_signalee_sans_planter(self) -> None:
        sortie = self._envoyer("tondeuse-demarrer", A_QUAI, echec="connexion perdue")
        self.assertTrue(sortie["toasts"][0][1])
        self.assertIn("connexion perdue", sortie["toasts"][0][0])

    def test_la_tondeuse_sort_entre_les_deux_clics_l_ordre_n_est_jamais_envoye(self) -> None:
        (sortie,) = _rendre([{"type": "course", "nom": "tondeuse-demarrer", "attributs": A_QUAI,
                              "changement": {"mower_is_docked": False, "mower_is_outside": True}}])
        self.assertEqual(sortie["messages"], [])
        self.assertIn("Commande annulée", sortie["toasts"][0][0])

    def test_le_volet_devenu_muet_entre_les_deux_clics_bloque_le_depart(self) -> None:
        (sortie,) = _rendre([{"type": "commande", "nom": "tondeuse-demarrer", "attributs": A_QUAI, "volet": "unavailable"}])
        self.assertEqual(sortie["messages"], [])
        self.assertIn("volet ne répond pas", sortie["toasts"][0][0])

    def test_une_batterie_basse_bloque_le_depart_cote_page_aussi(self) -> None:
        sortie = self._envoyer("tondeuse-demarrer", {**A_QUAI, "tondeuse_batterie": 12})
        self.assertEqual(sortie["messages"], [])
        self.assertIn("batterie est trop basse", sortie["toasts"][0][0])


@unittest.skipUnless(NODE, "Node n'est pas installé")
class RefusTests(unittest.TestCase):
    def test_les_gardes_miroir_du_serveur(self) -> None:
        cas = [
            ("demarrer", {**A_QUAI, "tondeuse_connectee": False}, "pas connectée"),
            ("demarrer", {**A_QUAI, "tondeuse_prete": False}, "pas prête"),
            ("demarrer", DEHORS, "à sa base"),
            ("bordure", {**A_QUAI, "mower_edgecut_available": False}, "pas disponible"),
            ("retour", A_QUAI, "déjà à sa base"),
            ("pause", A_QUAI, "pas dehors"),
            ("reprendre", A_QUAI, "pas dehors"),
            ("reprendre", DEHORS, "pas en pause"),
        ]
        for commande, attributs, attendu in cas:
            with self.subTest(commande=commande, attendu=attendu):
                self.assertIn(attendu, _refus(commande, attributs))

    def test_commandes_possibles(self) -> None:
        for commande, attributs in (
            ("demarrer", A_QUAI), ("bordure", A_QUAI), ("retour", DEHORS), ("pause", DEHORS),
            ("reprendre", {**DEHORS, "mower_job_completion_state": "en_pause"}),
        ):
            with self.subTest(commande=commande):
                self.assertEqual(_refus(commande, attributs), "")

    def test_une_batterie_inconnue_ne_bloque_pas(self) -> None:
        self.assertEqual(_refus("demarrer", {**A_QUAI, "tondeuse_batterie": None}), "")

    def test_un_etat_de_volet_absent_est_traite_comme_muet(self) -> None:
        self.assertIn("volet ne répond pas", _refus("demarrer", A_QUAI, volet=None))
        self.assertIn("volet ne répond pas", _refus("retour", DEHORS, volet=None))
        self.assertEqual(_refus("pause", DEHORS, volet=None), "", "la pause ne touche pas au volet")
        en_pause = {**DEHORS, "mower_operation_state": "paused"}
        self.assertIn("volet ne répond pas", _refus("reprendre", en_pause, volet=None), "la reprise attend le volet")
        self.assertEqual(_refus("reprendre", en_pause), "", "volet fermé mais joignable : la reprise l'ouvrira")

    def test_sans_volet_enregistre_son_etat_ne_compte_pas(self) -> None:
        self.assertEqual(_refus("demarrer", A_QUAI, volet=None, sans_volet=True), "")



def _trajet(attributs: dict, **extra) -> str:
    """Le schéma garage → volet → pelouse seul (la carte de commande le contient)."""
    html = _carte(attributs, **extra)
    debut = html.find('<div class="trajet')
    return "" if debut < 0 else html[debut:html.index("</div>\n    </div>", debut) + len("</div>\n    </div>")]


@unittest.skipUnless(NODE, "Node n'est pas installé")
class SchemaGarageVoletPelouseTests(unittest.TestCase):
    """Maquette du panneau : où est la tondeuse et que fait le volet, en un coup d'œil."""

    def test_a_quai_le_garage_est_allume_et_le_volet_ferme_est_plein(self) -> None:
        schema = _trajet(A_QUAI, volet="closed")
        self.assertIn('<div class="tj-lieu ici">', schema)
        self.assertIn("tondeuse à quai", schema)
        self.assertIn("personne dehors", schema)
        self.assertIn('<i style="height:100%">', schema)
        self.assertNotIn("anomalie", schema)

    def test_dehors_c_est_la_pelouse_qui_est_allumee_et_le_garage_est_vide(self) -> None:
        schema = _trajet(DEHORS, volet="open")
        self.assertIn('class="tj-lieu tj-gazon ici"', schema)
        self.assertIn("tondeuse dehors", schema)
        self.assertIn("vide", schema)
        self.assertIn('<i style="height:16%">', schema)
        self.assertIn("tj-porte open", schema)

    def test_un_volet_ferme_alors_que_la_tondeuse_est_dehors_est_une_anomalie(self) -> None:
        schema = _trajet(DEHORS, volet="closed")
        self.assertIn('class="trajet anomalie"', schema)
        self.assertIn("fermé alors que la tondeuse est dehors", schema)

    def test_une_position_inconnue_n_est_jamais_devinee(self) -> None:
        schema = _trajet({**A_QUAI, "mower_is_docked": False, "mower_is_outside": False}, volet="open")
        self.assertEqual(schema.count("position inconnue"), 3)  # étiquette lue + garage + pelouse
        self.assertNotIn(" ici", schema)

    def test_la_position_publiee_par_le_volet_dessine_le_rideau_et_s_affiche(self) -> None:
        schema = _trajet(A_QUAI, volet="opening", volet_attributs={"friendly_name": "Garage", "current_position": 40})
        self.assertIn('<i style="height:60%">', schema)
        self.assertIn("ouverture en cours · 40 %", schema)
        self.assertIn("tj-porte opening", schema)

    def test_une_alerte_du_volet_publiee_par_l_integration_met_le_schema_en_alerte(self) -> None:
        schema = _trajet({**A_QUAI, "mower_garage_alert": "volet_bloque"}, volet="open")
        self.assertIn('class="trajet anomalie"', schema)

    def test_sans_volet_enregistre_il_n_y_a_pas_de_schema(self) -> None:
        self.assertNotIn('class="trajet', _carte(A_QUAI, sans_volet=True))
        self.assertNotIn('class="trajet', _carte(A_QUAI, volet=None))

    def test_le_schema_a_un_texte_alternatif(self) -> None:
        self.assertIn('aria-label="La tondeuse est au garage, le volet est fermé"', _carte(A_QUAI, volet="closed"))
        self.assertIn('aria-label="La tondeuse est sur la pelouse, le volet est ouvert"', _carte(DEHORS, volet="open"))


@unittest.skipUnless(NODE, "Node n'est pas installé")
class DefilementAuChangementDOngletTests(unittest.TestCase):
    def test_chaque_onglet_recommence_en_haut_la_barre_d_onglets_y_est(self) -> None:
        for cible in ("apercu", "arrosage", "tonte", "gazon", "meteo", "produits"):
            with self.subTest(onglet=cible):
                (sortie,) = _rendre([{"type": "navigation", "geste": "onglet", "cible": cible, "attributs": A_QUAI}])
                self.assertEqual(sortie["defilements"], [0])


@unittest.skipUnless(NODE, "Node n'est pas installé")
class PiloteEtRaisonsDansLaCarteTests(unittest.TestCase):
    def test_le_pilote_est_dans_la_carte_de_commande(self) -> None:
        html = _carte(A_QUAI)
        self.assertIn('class="pilote-l"', html)
        self.assertIn("Pilotage désactivé", html)
        self.assertIn('pilote-point desactive', html)

    def test_un_pilote_actif_montre_sa_derniere_commande_et_son_point_plein(self) -> None:
        html = _carte({**A_QUAI, "mower_control_mode": "actif", "mower_control_last_action": "open_cover",
                       "mower_control_last_action_at": "2026-10-03T10:31:00+00:00"})
        self.assertIn("Pilotage actif", html)
        self.assertIn("pilote-point actif", html)
        self.assertIn("Dernière commande envoyée : <b>ouverture du garage</b>", html)

    def test_pendant_une_confirmation_la_carte_de_commande_n_a_plus_le_pilote_qui_garde_sa_carte(self) -> None:
        html = _carte(A_QUAI, confirmation="demarrer")
        self.assertNotIn('class="pilote-l"', html)
        (a_quai,) = _rendre([{"type": "pilote_en_ligne", "attributs": A_QUAI}])
        (confirme,) = _rendre([{"type": "pilote_en_ligne", "attributs": A_QUAI, "confirmation": "demarrer"}])
        (sans_tondeuse,) = _rendre([{"type": "pilote_en_ligne", "attributs": {}}])
        (lecteur,) = _rendre([{"type": "pilote_en_ligne", "attributs": A_QUAI, "confirmation": "demarrer", "admin": False}])
        self.assertTrue(a_quai["enLigne"])
        self.assertFalse(confirme["enLigne"], "la carte à part reprend le pilote pendant la confirmation")
        self.assertFalse(sans_tondeuse["enLigne"])
        self.assertTrue(lecteur["enLigne"], "un lecteur n'a pas de confirmation : le pilote reste en ligne")

    def test_un_bouton_grise_dit_pourquoi_sous_les_boutons(self) -> None:
        html = _carte(DEHORS)
        self.assertIn('<ul class="raisons">', html)
        self.assertIn("<li><b>Démarrer la tonte</b> : La tondeuse doit être à sa base pour partir.</li>", html)
        self.assertIn("<li><b>Coupe de bordure</b> :", html)
        self.assertNotIn("<li><b>Retour à la base</b>", html)
        self.assertNotIn("<li><b>Pause</b>", html)

    def test_a_quai_ce_sont_le_retour_et_la_pause_qui_sont_expliques(self) -> None:
        html = _carte(A_QUAI)
        self.assertIn("<li><b>Retour à la base</b> : La tondeuse est déjà à sa base.</li>", html)
        self.assertIn("<li><b>Pause</b> :", html)
        self.assertNotIn("<li><b>Démarrer la tonte</b>", html)

    def test_une_tondeuse_en_pause_explique_la_reprise_pas_la_pause(self) -> None:
        # En pause à la base : « Reprendre » remplace « Pause », et c'est LUI qui est expliqué (rien à reprendre).
        html = _carte({**A_QUAI, "mower_job_completion_state": "en_pause"})
        self.assertIn("<li><b>Reprendre</b> :", html)
        self.assertNotIn("<li><b>Pause</b>", html)

    def test_rien_a_expliquer_pas_de_liste(self) -> None:
        html = _carte({**A_QUAI, "mower_is_docked": True}, admin=True)
        self.assertEqual(html.count('<ul class="raisons">') <= 1, True)
        sortie = _carte({**DEHORS, "mower_job_completion_state": "en_cours"})
        self.assertNotIn("<li><b>Retour à la base</b>", sortie)


RESUMES = {
    "tondeuse_garage_ouvrir_avant_depart": True, "tondeuse_garage_ouverture_min": 95,
    "tondeuse_garage_avance_ouverture_secondes": 120,
    "tondeuse_garage_ouvrir_pour_retour": True, "tondeuse_garage_fermer_apres_retour": True,
    "tondeuse_garage_delai_fermeture_secondes": 120, "tondeuse_garage_delai_fermeture_manuel_secondes": 600,
    "tondeuse_garage_ferme_pendant_tonte": False, "tondeuse_garage_delai_fermeture_tonte_secondes": 0,
    "tondeuse_garage_tentatives_max": 3, "tondeuse_garage_delai_max_mouvement_secondes": 180,
}


def _resumes(**valeurs) -> dict | None:
    (sortie,) = _rendre([{"type": "resumes", "attributs": {}, "valeurs": {**RESUMES, **valeurs}}])
    return sortie["resumes"]


@unittest.skipUnless(NODE, "Node n'est pas installé")
class CarteLeGarageTests(unittest.TestCase):
    """La carte « Le garage » de l'onglet Tonte : état, commandes, résumé des automatismes, lien vers leurs réglages."""

    def test_les_quatre_scenarios_sont_resumes_avec_leurs_valeurs(self) -> None:
        r = _resumes()
        self.assertIn("Ouverture automatique", r["avant"])
        self.assertIn("passage à 95 %", r["avant"])
        self.assertIn("fermeture après", r["retour"])
        self.assertEqual(r["pendant"], "Volet laissé ouvert tant que la tondeuse est dehors")
        self.assertIn("3 tentatives au plus", r["silence"])

    def test_les_resumes_suivent_les_reglages(self) -> None:
        self.assertIn("Ouverture manuelle", _resumes(tondeuse_garage_ouvrir_avant_depart=False)["avant"])
        self.assertIn("reste ouvert", _resumes(tondeuse_garage_fermer_apres_retour=False)["retour"])
        pendant = _resumes(tondeuse_garage_ferme_pendant_tonte=True, tondeuse_garage_delai_fermeture_tonte_secondes=60)["pendant"]
        self.assertIn("Volet fermé dès qu'elle tond (après", pendant)
        self.assertIn("sans attente", _resumes(tondeuse_garage_ferme_pendant_tonte=True)["pendant"])
        self.assertIn("5 tentatives", _resumes(tondeuse_garage_tentatives_max=5)["silence"])

    def test_un_registre_qui_ne_connait_pas_ces_reglages_ne_fait_pas_planter_l_onglet(self) -> None:
        (sortie,) = _rendre([{"type": "resumes_sans_registre", "attributs": {}}])
        self.assertIsNone(sortie["resumes"])

    def test_la_carte_montre_l_etat_les_commandes_et_les_quatre_resumes(self) -> None:
        html = _garage(A_QUAI, volet="open", resumes={"avant": "AV", "retour": "RE", "pendant": "PE", "silence": "SI"})
        self.assertIn("<h3>Le garage</h3>", html)
        self.assertIn("Garage tondeuse", html)
        self.assertIn('data-garage-demander="fermer"', html)
        for titre, texte in (("Avant le départ", "AV"), ("Au retour", "RE"), ("Pendant la tonte", "PE"), ("Si le volet ne répond pas", "SI")):
            self.assertIn(f"<li><b>{titre}</b><span>{texte}</span></li>", html)

    def test_sans_resumes_la_carte_garde_ses_commandes_mais_pas_le_lien(self) -> None:
        html = _garage(A_QUAI, volet="open")
        self.assertIn('data-garage-demander="fermer"', html)
        self.assertNotIn("gar-reg", html)
        self.assertNotIn("Régler le garage", html)

    def test_le_lien_regler_le_garage_est_propose_avec_les_resumes(self) -> None:
        html = _garage(A_QUAI, volet="closed", resumes={"avant": "a", "retour": "b", "pendant": "c", "silence": "d"})
        self.assertIn('data-action="regler-garage"', html)
        self.assertIn("Régler le garage", html)

    def test_le_clic_mene_aux_reglages_du_garage(self) -> None:
        (sortie,) = _rendre([{"type": "regler_garage", "attributs": A_QUAI}])
        self.assertEqual(sortie["trace"], [["vue", "reglages"], ["aller", "tondeuse_garage_ouvrir_avant_depart", "installation"]])

    def test_pas_de_carte_sans_volet_enregistre_ni_sans_etat(self) -> None:
        self.assertEqual(_garage(A_QUAI, sans_volet=True), "")
        self.assertEqual(_garage(A_QUAI, volet=None), "")

    def test_la_carte_de_commande_ne_porte_plus_les_boutons_du_volet(self) -> None:
        html = _carte(A_QUAI, volet="open")
        self.assertNotIn("data-garage-demander", html)
        self.assertNotIn("volet-tonte", html)


@unittest.skipUnless(NODE, "Node n'est pas installé")
class RaisonsDesBoutonsDuVoletTests(unittest.TestCase):
    """Sous les boutons du volet, la raison de chaque bouton grisé est ÉCRITE (l'infobulle ne se voit pas au toucher)."""

    @staticmethod
    def _raisons(html: str) -> list[tuple[str, str]]:
        return re.findall(r"<li><b>(Ouvrir|Fermer)</b> : ([^<]+)</li>", html)

    def test_un_volet_ferme_explique_pourquoi_fermer_est_grise(self) -> None:
        self.assertEqual(self._raisons(_garage(A_QUAI, volet="closed")), [("Fermer", "Le volet est déjà fermé.")])

    def test_un_volet_ouvert_explique_pourquoi_ouvrir_est_grise(self) -> None:
        self.assertEqual(self._raisons(_garage(A_QUAI, volet="open")), [("Ouvrir", "Le volet est déjà ouvert.")])

    def test_tondeuse_dehors_fermer_est_explique_une_seule_fois(self) -> None:
        html = _garage(DEHORS, volet="open")
        self.assertEqual(self._raisons(html), [("Ouvrir", "Le volet est déjà ouvert."),
                                               ("Fermer", "La tondeuse est dehors : le volet reste ouvert pour son retour.")])
        self.assertEqual(html.count("le volet reste ouvert pour son retour"), 2, "la liste et l'infobulle du bouton, pas un 3e doublon")

    def test_position_inconnue_la_fermeture_dit_qu_elle_n_est_pas_confirmee(self) -> None:
        html = _garage({**A_QUAI, "mower_is_docked": False, "mower_is_outside": False}, volet="open")
        self.assertIn(("Fermer", "La position de la tondeuse n'est pas confirmée à sa base : le volet reste ouvert."), self._raisons(html))

    def test_un_volet_en_mouvement_explique_les_deux_boutons(self) -> None:
        for etat in ("opening", "closing"):
            with self.subTest(etat=etat):
                self.assertEqual([v for v, _ in self._raisons(_garage(A_QUAI, volet=etat))], ["Ouvrir", "Fermer"])

    def test_un_volet_qui_ne_repond_pas_a_sa_note_et_pas_de_liste_en_double(self) -> None:
        for etat in ("unavailable", "unknown"):
            with self.subTest(etat=etat):
                html = _garage(A_QUAI, volet=etat)
                self.assertEqual(self._raisons(html), [])
                self.assertIn("Le volet ne répond pas : les commandes sont désactivées.", html)

    def test_aucun_bouton_grise_pas_de_liste(self) -> None:
        # À quai, volet ouvert : « Fermer » est possible, « Ouvrir » ne l'est pas : une raison. Volet fermé tondeuse dehors :
        # « Ouvrir » est possible, « Fermer » ne l'est pas. Jamais de liste vide.
        self.assertNotIn("<ul class=\"raisons\"></ul>", _garage(A_QUAI, volet="open"))
        self.assertNotIn("<ul class=\"raisons\"></ul>", _garage(A_QUAI, volet="closed"))

    def test_une_confirmation_ouverte_ne_montre_pas_la_liste(self) -> None:
        html = _garage(A_QUAI, volet="closed", confirmation_volet="ouvrir")
        self.assertNotIn('<ul class="raisons">', html)

    def test_la_raison_est_echappee(self) -> None:
        # Les raisons viennent de la page, jamais d'un texte libre : on s'assure tout de même qu'aucune balise n'y passe.
        html = _garage(A_QUAI, volet="open")
        self.assertNotRegex(html, r"<li><b>(Ouvrir|Fermer)</b> : [^<]*<[^/]")


@unittest.skipUnless(NODE, "Node n'est pas installé")
class PiloteEnLigneLibellesEtAlerteTests(unittest.TestCase):
    PENDANTE = {"mower_control_mode": "actif", "mower_control_pending_action": "close_cover"}

    def test_l_action_en_attente_est_la_prochaine_action_prevue(self) -> None:
        html = _carte({**A_QUAI, **self.PENDANTE})
        self.assertIn("Prochaine action prévue : <b>fermeture du garage</b>.", html)
        self.assertNotIn("Décision :", html)

    def test_en_observation_on_dit_qu_elle_n_est_pas_envoyee(self) -> None:
        html = _carte({**A_QUAI, **self.PENDANTE, "mower_control_mode": "observation"})
        self.assertIn("Prochaine action prévue : <b>fermeture du garage</b> (affichée seulement, pilotage en observation).", html)

    def test_en_mode_actif_pas_de_precision_d_observation(self) -> None:
        self.assertNotIn("affichée seulement", _carte({**A_QUAI, **self.PENDANTE}))

    def test_sans_action_en_attente_pas_de_ligne(self) -> None:
        self.assertNotIn("Prochaine action prévue", _carte({**A_QUAI, "mower_control_mode": "actif"}))

    def test_le_depart_et_le_retour_aussi_sont_des_actions_prevues(self) -> None:
        for brut, libelle in (("start_mowing", "départ"), ("dock", "retour à la base"), ("open_cover", "ouverture du garage")):
            with self.subTest(action=brut):
                html = _carte({**A_QUAI, "mower_control_mode": "actif", "mower_control_pending_action": brut})
                self.assertIn(f"Prochaine action prévue : <b>{libelle}</b>.", html)

    ALERTE = {"mower_garage_alert": "volet_ferme_dehors", "mower_garage_alert_reason": "La tondeuse est dehors et le volet est fermé : elle ne pourra pas rentrer."}

    def test_l_alerte_du_volet_est_un_bandeau_au_dessus_des_boutons_pas_dans_le_pilote(self) -> None:
        html = _carte({**DEHORS, "mower_control_mode": "actif", **self.ALERTE}, volet="closed")
        self.assertEqual(html.count("alerte-volet"), 1)
        pilote = html[html.index('class="pilote-l"'):html.index('class="trajet')]
        self.assertNotIn("alerte-volet", pilote)
        self.assertLess(html.index('class="trajet'), html.index("alerte-volet"))
        self.assertLess(html.index("alerte-volet"), html.index('class="rangee-boutons"'))
        self.assertIn("Volet fermé, tondeuse dehors", html)

    def test_sans_alerte_pas_de_bandeau(self) -> None:
        self.assertNotIn("alerte-volet", _carte({**DEHORS, "mower_control_mode": "actif"}, volet="open"))

    def test_la_carte_a_part_du_pilote_garde_son_alerte(self) -> None:
        # Sans tondeuse reliée (carte de commande absente), le pilote garde sa carte et son alerte : on ne la perd pas.
        (sortie,) = _rendre([{"type": "pilote_seul", "attributs": {"mower_control_mode": "actif", **self.ALERTE}}])
        self.assertIn("alerte-volet", sortie["html"])


@unittest.skipUnless(NODE, "Node n'est pas installé")
class CarteGarageDansLOngletTests(unittest.TestCase):
    def test_l_onglet_tonte_pose_les_deux_cartes(self) -> None:
        (sortie,) = _rendre([{"type": "onglet", "attributs": {**A_QUAI, "tonte_statut": "autorisee", "gazon_permet_tonte": True,
                                                            "machine_permet_tonte": True}}])
        self.assertIn("Commander la tondeuse", sortie["html"])
        self.assertIn("<h3>Le garage</h3>", sortie["html"])


if __name__ == "__main__":
    unittest.main()
