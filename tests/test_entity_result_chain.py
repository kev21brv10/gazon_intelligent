from __future__ import annotations

import unittest
from dataclasses import dataclass
import asyncio
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import sys
import types
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo


ROOT = Path(__file__).resolve().parents[1]
PACKAGE_DIR = ROOT / "custom_components" / "gazon_intelligent"
TEST_TZ = ZoneInfo("Europe/Paris")
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def _ensure_package(name: str, path: Path) -> None:
    if name in sys.modules:
        return
    module = types.ModuleType(name)
    module.__path__ = [str(path)]  # type: ignore[attr-defined]
    sys.modules[name] = module


def _install_homeassistant_stubs() -> None:
    def ensure_module(name: str) -> types.ModuleType:
        module = sys.modules.get(name)
        if module is None:
            module = types.ModuleType(name)
            sys.modules[name] = module
        return module

    ensure_module("homeassistant")
    ensure_module("homeassistant.components")
    ensure_module("homeassistant.helpers")
    core_mod = ensure_module("homeassistant.core")
    if not hasattr(core_mod, "callback"):
        core_mod.callback = lambda func: func
    const_mod = ensure_module("homeassistant.const")
    if not hasattr(const_mod, "MATCH_ALL"):
        const_mod.MATCH_ALL = "*"
    util_mod = ensure_module("homeassistant.util")
    if not hasattr(util_mod, "__path__"):
        util_mod.__path__ = []  # type: ignore[attr-defined]
    dt_mod = ensure_module("homeassistant.util.dt")
    dt_mod.now = lambda: datetime(2026, 4, 4, 14, 15, tzinfo=TEST_TZ)  # type: ignore[attr-defined]

    sensor_mod = ensure_module("homeassistant.components.sensor")
    if not hasattr(sensor_mod, "SensorEntity"):
        sensor_mod.SensorEntity = type("SensorEntity", (), {"__init__": lambda self, *args, **kwargs: None})
    if not hasattr(sensor_mod, "SensorStateClass"):
        sensor_mod.SensorStateClass = type("SensorStateClass", (), {"MEASUREMENT": "measurement"})
    if not hasattr(sensor_mod, "SensorEntityCategory"):
        sensor_mod.SensorEntityCategory = type("SensorEntityCategory", (), {"DIAGNOSTIC": "diagnostic"})

    binary_sensor_mod = ensure_module("homeassistant.components.binary_sensor")
    if not hasattr(binary_sensor_mod, "BinarySensorEntity"):
        binary_sensor_mod.BinarySensorEntity = type("BinarySensorEntity", (), {"__init__": lambda self, *args, **kwargs: None})

    select_mod = ensure_module("homeassistant.components.select")
    if not hasattr(select_mod, "SelectEntity"):
        select_mod.SelectEntity = type("SelectEntity", (), {"__init__": lambda self, *args, **kwargs: None})

    helpers_entity_mod = ensure_module("homeassistant.helpers.entity")
    if not hasattr(helpers_entity_mod, "DeviceInfo"):
        class DeviceInfo(dict):
            pass

        helpers_entity_mod.DeviceInfo = DeviceInfo
    if not hasattr(helpers_entity_mod, "EntityCategory"):
        class EntityCategory:
            CONFIG = "config"
            DIAGNOSTIC = "diagnostic"

        helpers_entity_mod.EntityCategory = EntityCategory

    update_coordinator_mod = ensure_module("homeassistant.helpers.update_coordinator")
    if not hasattr(update_coordinator_mod, "CoordinatorEntity"):
        class CoordinatorEntity:
            def __init__(self, coordinator):
                self.coordinator = coordinator

        update_coordinator_mod.CoordinatorEntity = CoordinatorEntity

    exceptions_mod = ensure_module("homeassistant.exceptions")
    if not hasattr(exceptions_mod, "HomeAssistantError"):
        class HomeAssistantError(Exception):
            pass

        exceptions_mod.HomeAssistantError = HomeAssistantError


_ensure_package("custom_components", PACKAGE_DIR.parent)
_ensure_package("custom_components.gazon_intelligent", PACKAGE_DIR)
_install_homeassistant_stubs()

decision_models = __import__("custom_components.gazon_intelligent.decision_models", fromlist=["DecisionResult"])
sensor = __import__("custom_components.gazon_intelligent.sensor", fromlist=["GazonPhaseActiveSensor"])
water = __import__("custom_components.gazon_intelligent.water", fromlist=["resolve_history_moment"])
binary_sensor = __import__("custom_components.gazon_intelligent.binary_sensor", fromlist=["GazonTonteAutoriseeBinarySensor"])
select = __import__("custom_components.gazon_intelligent.select", fromlist=["GazonModeSelect"])
from custom_components.gazon_intelligent.const import PLUIE_SOURCE_NON_DISPONIBLE


@dataclass
class _FakeEntry:
    entry_id: str = "entry123"


@dataclass
class _FakeCoordinator:
    entry: _FakeEntry
    data: dict[str, object]
    result: object | None = None
    last_result: object | None = None
    history: list[dict[str, object]] | None = None
    memory: dict[str, object] | None = None


def _make_result():
    return decision_models.DecisionResult(
        phase_dominante="Sursemis",
        sous_phase="Enracinement",
        action_recommandee="Arroser demain matin en 2 passages courts.",
        action_a_eviter="Tondre avant levée complète.",
        niveau_action="critique",
        fenetre_optimale="demain_matin",
        risque_gazon="eleve",
        objectif_arrosage=1.2,
        tonte_autorisee=True,
        hauteur_tonte_recommandee_cm=7.0,
        hauteur_tonte_min_cm=3.0,
        hauteur_tonte_max_cm=8.0,
        conseil_principal="Arroser demain matin.",
        tonte_statut="autorisee",
        arrosage_recommande=True,
        arrosage_auto_autorise=True,
        type_arrosage="fractionne",
        arrosage_conseille="fractionne",
        watering_passages=2,
        watering_pause_minutes=25,
        phase_dominante_source="historique_actif",
        sous_phase_detail="Sursemis / Enracinement",
        sous_phase_age_days=12,
        sous_phase_progression=57,
        prochaine_reevaluation="dans 24 h",
        urgence="moyenne",
        raison_decision="Test DecisionResult-first.",
        score_hydrique=42,
        score_stress=33,
        score_tonte=12,
        extra={
            "configuration": {"type_sol": "argileux"},
            "pluie_demain_source": "meteo_forecast",
            "temperature_source": "capteur",
            "forecast_temperature_today": 18.2,
            "bilan_hydrique_mm": -1.8,
            "deficit_3j": 1.2,
            "deficit_7j": 2.4,
            "pluie_demain": 0.8,
            "temperature": 26.5,
            "etp": 3.1,
            "watering_target_date": "2026-03-18",
            "mowing_frequency_target_per_week": 2.5,
            "mowing_frequency_label": "2 à 3 / semaine",
            "mowing_window_state": "acceptable",
            "mowing_window_label": "Fenêtre acceptable",
            "mowing_window_reason": "Fenêtre acceptable de milieu de journée.",
            "mowing_block_reason": "recent_watering",
            "mowing_blocked": False,
            "watering_window_start_minute": 360,
            "watering_window_end_minute": 570,
            "watering_evening_start_minute": 1080,
            "watering_evening_end_minute": 1260,
            "watering_window_profile": "mild",
            "watering_evening_allowed": False,
        },
    )


def _local_text(iso_value: str) -> str:
    return datetime.fromisoformat(iso_value).astimezone(TEST_TZ).strftime("%d/%m/%Y à %H:%M")


class FormatteursIndisponiblesTests(unittest.TestCase):
    """Les formateurs d'affichage ne doivent JAMAIS restituer un état « pas de donnée »."""

    def test_formateurs_ne_restituent_pas_unavailable(self) -> None:
        # RÉGRESSION (28/07/2026) : les deux formateurs terminaient par `return text`, donc un
        # `unavailable`/`unknown` ressortait tel quel — l'utilisateur lisait « unavailable » à la
        # place d'une date. Filtré en amont côté coordinateur, mais ces fonctions restent
        # atteignables depuis un état restauré ou un attribut.
        for absent in ("unavailable", "unknown", "UNAVAILABLE", "  Unknown  "):
            self.assertIsNone(sensor._human_datetime_text(absent), f"datetime: « {absent} »")
            self.assertIsNone(sensor._human_date_text(absent), f"date: « {absent} »")

        # Non-régression : une vraie date reste formatée.
        self.assertEqual(sensor._human_date_text("2026-07-29"), "29/07/2026")


class DecisionResultChainTests(unittest.TestCase):
    def test_public_mowing_facade_smooths_tonte_entities_and_assistant(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "_public_mowing_facade": {
                    "tonte_autorisee": False,
                    "tonte_statut": "a_surveiller",
                    "mowing_blocked": True,
                    "next_mowing_date": "2026-05-10",
                    "next_mowing_display": "10/05/2026",
                    "raison_blocage_tonte": "Dernière tonte récente.",
                    "raison_blocage_code": "mowing_spacing",
                    "assistant": {
                        "action": "none",
                        "moment": "attendre",
                        "status": "blocked_due_to_conditions",
                        "reason": "Dernière tonte récente.",
                    },
                },
                "tonte_autorisee": True,
                "tonte_statut": "autorisee",
                "mowing_blocked": False,
                "next_mowing_date": "2026-05-09",
                "next_mowing_display": "09/05/2026",
                "assistant": {
                    "action": "tonte",
                    "moment": "maintenant",
                    "status": "action_required",
                    "reason": "Tonte possible maintenant.",
                },
                "tondeuse_prete": True,
                "mower_coordination_enabled": True,
                "mower_coordination_ready": True,
            },
            result=None,
            history=[],
            memory={},
        )

        tonte_binary = binary_sensor.GazonTonteAutoriseeBinarySensor(coordinator)
        prochaine_tonte = sensor.GazonProchaineTonteSensor(coordinator)
        assistant_sensor = sensor.GazonAssistantSensor(coordinator)
        niveau_action_sensor = sensor.GazonNiveauActionSensor(coordinator)

        self.assertFalse(tonte_binary.is_on)
        self.assertEqual(tonte_binary.extra_state_attributes["tonte_statut"], "a_surveiller")
        self.assertEqual(prochaine_tonte.native_value, "10/05/2026")
        self.assertEqual(assistant_sensor.native_value, "attente_conditions")
        self.assertEqual(niveau_action_sensor.native_value, "aucune_action")

    def test_le_suivi_des_graines_arrive_sur_la_fenetre_optimale(self) -> None:
        # 0.96.1 : avec une décision, `_attrs_from_result` ignorait les données du coordinateur,
        # donc le suivi des cycles de graines n'était publié nulle part.
        suivi = {
            "semis_followup_state": "complete",
            "semis_followup_due_at": None,
            "semis_cycles_completed_today": 4,
            "semis_cycles_remaining_today": 0,
            "semis_daily_cycles_target": 3,
            "semis_cycle_spacing_minutes": 120,
            "semis_last_cycle_at": "2026-09-17T13:12:28+00:00",
            "semis_last_cycle_display": "17/09/2026 à 15:12",
        }
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(), data={"watering_strategy": "semis_frequent", **suivi},
            result=_make_result(), history=[], memory={},
        )
        attrs = sensor.GazonFenetreOptimaleSensor(coordinator).extra_state_attributes
        self.assertIn("watering_strategy", attrs, "prémisse : les attributs viennent bien de la décision")
        for cle, valeur in suivi.items():
            if valeur is None:
                self.assertNotIn(cle, attrs)
            else:
                self.assertEqual(attrs.get(cle), valeur, cle)

        hors_graines = _FakeCoordinator(entry=_FakeEntry(), data={}, result=_make_result(), history=[], memory={})
        attrs = sensor.GazonFenetreOptimaleSensor(hors_graines).extra_state_attributes
        self.assertFalse([cle for cle in attrs if cle.startswith("semis_")])

    def test_cible_effective_des_graines_est_publiee_avec_la_demande_brute(self) -> None:
        result = _make_result()
        result.daily_cycles_target = 2
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={"semis_daily_cycles_target": 1, "semis_weather_cycles_target": 2,
                  "semis_cycles_limited_by_window": True},
            result=result, history=[], memory={},
        )
        attrs = sensor.GazonFenetreOptimaleSensor(coordinator).extra_state_attributes
        self.assertEqual(attrs["daily_cycles_target"], 1)
        self.assertEqual(attrs["semis_weather_cycles_target"], 2)
        self.assertTrue(attrs["semis_cycles_limited_by_window"])

    def test_sensor_setup_entry_tolerates_missing_hass_domain_data(self) -> None:
        hass = types.SimpleNamespace(data={})
        added_entities: list[object] = []
        original = sensor._async_ensure_assistant_entity_id
        sensor._async_ensure_assistant_entity_id = AsyncMock(return_value=None)
        try:
            asyncio.run(
                sensor.async_setup_entry(
                    hass,
                    _FakeEntry(),
                    added_entities.extend,
                )
            )
        finally:
            sensor._async_ensure_assistant_entity_id = original

        self.assertEqual(added_entities, [])

    def test_phase_sensor_tolerates_missing_used_entities_helper(self) -> None:
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=None, history=[], memory={})

        entity = sensor.GazonPhaseActiveSensor(coordinator)

        self.assertIsNone(entity.native_value)
        self.assertEqual(
            entity.extra_state_attributes,
            {
                "possible_values": [
                    "Normal",
                    "Semis",
                    "Sursemis",
                    "Traitement",
                    "Fertilisation",
                    "Biostimulant",
                    "Agent Mouillant",
                    "Scarification",
                    "Hivernage",
                ]
            },
        )

    def test_critical_sensors_tolerate_partial_snapshot_without_crashing(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "phase_active": "Normal",
                "fenetre_optimale": "attendre",
                "arrosage_auto_autorise": False,
            },
            result=None,
            history=[],
            memory={},
        )

        assistant_sensor = sensor.GazonAssistantSensor(coordinator)
        conseil_sensor = sensor.GazonConseilPrincipalSensor(coordinator)
        fenetre_sensor = sensor.GazonFenetreOptimaleSensor(coordinator)
        plan_sensor = sensor.GazonPlanArrosageSensor(coordinator)
        hydric_sensor = sensor.GazonEtatHydriqueSensor(coordinator)

        self.assertEqual(assistant_sensor.native_value, "aucune_action")
        self.assertEqual(assistant_sensor.extra_state_attributes["status"], "no_need")
        self.assertEqual(assistant_sensor.extra_state_attributes["moment"], "attendre")
        self.assertFalse(assistant_sensor.extra_state_attributes["gazon_permet_tonte"])
        self.assertFalse(assistant_sensor.extra_state_attributes["machine_permet_tonte"])
        self.assertFalse(assistant_sensor.extra_state_attributes["action_possible"])
        self.assertEqual(conseil_sensor.native_value, "Pas d'arrosage nécessaire.")
        self.assertEqual(conseil_sensor.extra_state_attributes["niveau_action"], "aucune_action")
        self.assertEqual(conseil_sensor.extra_state_attributes["niveau_action_hydrique"], "aucune_action")
        self.assertFalse(conseil_sensor.extra_state_attributes["gazon_permet_tonte"])
        self.assertFalse(conseil_sensor.extra_state_attributes["machine_permet_tonte"])
        self.assertFalse(conseil_sensor.extra_state_attributes["action_possible"])
        self.assertEqual(fenetre_sensor.native_value, "attendre")
        self.assertEqual(fenetre_sensor.extra_state_attributes["summary"], "Aucun arrosage nécessaire")
        self.assertEqual(fenetre_sensor.extra_state_attributes["status"], "termine")
        self.assertEqual(
            fenetre_sensor.extra_state_attributes["window_reason_summary"],
            "Aucun arrosage nécessaire",
        )
        self.assertEqual(plan_sensor.native_value, 0.0)
        self.assertEqual(plan_sensor.extra_state_attributes["summary"], "Aucun cycle calculé")
        self.assertEqual(plan_sensor.extra_state_attributes["reason"], "objective_non_positive")
        self.assertEqual(hydric_sensor.native_value, None)
        self.assertIsNone(hydric_sensor.extra_state_attributes)

    def test_watering_sensors_return_explicit_defaults_without_history(self) -> None:
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=None, history=[], memory={})

        plan_sensor = sensor.GazonPlanArrosageSensor(coordinator)
        watering_progress_sensor = sensor.GazonArrosageEnCoursSensor(coordinator)
        last_watering_sensor = sensor.GazonDernierArrosageDetecteSensor(coordinator)
        last_watering_total_sensor = sensor.GazonDernierArrosageTotalZonesSensor(coordinator)
        last_application_sensor = sensor.GazonDerniereApplicationSensor(coordinator)
        last_user_action_sensor = sensor.GazonDerniereActionUtilisateurSensor(coordinator)
        catalogue_sensor = sensor.GazonCatalogueProduitsSensor(coordinator)
        application_allowed_sensor = binary_sensor.GazonApplicationArrosageAutoriseBinarySensor(coordinator)

        self.assertEqual(plan_sensor.native_value, 0.0)
        self.assertEqual(plan_sensor.extra_state_attributes["objective_mm"], 0.0)
        self.assertEqual(plan_sensor.extra_state_attributes["zone_count"], 0)
        self.assertEqual(plan_sensor.extra_state_attributes["total_duration_min"], 0.0)
        self.assertEqual(plan_sensor.extra_state_attributes["duration_human"], "0 min")
        self.assertEqual(plan_sensor.extra_state_attributes["source"], "no_plan")
        self.assertEqual(plan_sensor.extra_state_attributes["reason"], "objective_non_positive")
        self.assertEqual(plan_sensor.extra_state_attributes["plan_type"], "no_plan")
        self.assertEqual(plan_sensor.extra_state_attributes["summary"], "Aucun cycle calculé")
        self.assertFalse(plan_sensor.extra_state_attributes["fractionation"])

        self.assertEqual(watering_progress_sensor.native_value, 0.0)
        self.assertFalse(watering_progress_sensor.extra_state_attributes["active"])
        self.assertEqual(watering_progress_sensor.extra_state_attributes["summary"], "Aucun arrosage en cours")
        self.assertEqual(watering_progress_sensor.extra_state_attributes["detail"], "Aucune session active")

        self.assertEqual(last_watering_sensor.native_value, 0.0)
        self.assertEqual(last_watering_sensor.extra_state_attributes["source"], "none")
        self.assertEqual(last_watering_sensor.extra_state_attributes["zone_count"], 0)
        self.assertEqual(last_watering_sensor.extra_state_attributes["surface_mm"], 0.0)
        self.assertEqual(last_watering_sensor.extra_state_attributes["total_mm"], 0.0)
        self.assertEqual(last_watering_sensor.extra_state_attributes["summary"], "Aucun arrosage détecté")
        self.assertNotIn("objectif_mm", last_watering_sensor.extra_state_attributes)
        self.assertNotIn("session_total_mm", last_watering_sensor.extra_state_attributes)
        self.assertEqual(last_watering_total_sensor.native_value, 0.0)
        self.assertEqual(last_watering_total_sensor.extra_state_attributes["source"], "none")
        self.assertEqual(last_watering_total_sensor.extra_state_attributes["surface_mm"], 0.0)
        self.assertEqual(last_watering_total_sensor.extra_state_attributes["total_mm"], 0.0)
        self.assertEqual(last_watering_total_sensor.extra_state_attributes["summary"], "Aucun arrosage détecté")
        self.assertEqual(last_application_sensor.native_value, "Aucune application")
        self.assertEqual(last_application_sensor.extra_state_attributes["summary"], "Aucune application détectée")
        self.assertEqual(last_user_action_sensor.native_value, "aucune_action")
        self.assertEqual(last_user_action_sensor.extra_state_attributes["summary"], "Aucune action récente")
        self.assertEqual(catalogue_sensor.native_value, 0)
        self.assertEqual(catalogue_sensor.extra_state_attributes["products_count"], 0)
        self.assertEqual(catalogue_sensor.extra_state_attributes["summary"], "Aucun produit enregistré")
        self.assertFalse(application_allowed_sensor.is_on)
        self.assertNotIn("application_type", application_allowed_sensor.extra_state_attributes)

    def test_watering_plan_zeroes_pause_when_single_passage(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "watering_passages": 1,
                "watering_pause_minutes": 25,
            },
            result=None,
            history=[],
            memory={},
        )

        plan_sensor = sensor.GazonPlanArrosageSensor(coordinator)

        self.assertEqual(plan_sensor.native_value, 0.0)
        self.assertEqual(plan_sensor.extra_state_attributes["passages"], 1)
        self.assertEqual(plan_sensor.extra_state_attributes["pause_between_passages_minutes"], 0)
        self.assertEqual(plan_sensor.extra_state_attributes["pause_between_passages_s"], 0)

    def test_intervention_product_select_reflects_catalogue_and_selection(self) -> None:
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=None, history=[], memory={})
        coordinator.products = {
            "bio-1": {"id": "bio-1", "nom": "Bio Boost"},
            "engrais-printemps": {"id": "engrais-printemps", "nom": "Engrais Printemps"},
        }
        coordinator.selected_product_id = "engrais-printemps"

        product_select = select.GazonInterventionProductSelect(coordinator)

        # « Aucun produit sélectionné » doit rester proposé alors même qu'un produit est
        # sélectionné : sans lui, la désélection est inatteignable depuis Home Assistant.
        self.assertEqual(
            product_select.options,
            ["Aucun produit sélectionné", "Bio Boost", "Engrais Printemps"],
        )
        self.assertEqual(product_select.current_option, "Engrais Printemps")
        self.assertEqual(product_select.extra_state_attributes["selected_product_id"], "engrais-printemps")
        self.assertEqual(product_select.extra_state_attributes["selected_product_name"], "Engrais Printemps")

    def test_debug_intervention_sensor_exposes_existing_payload(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "intervention_recommendation": {
                    "status": "possible",
                    "score": 23,
                    "recommended_action": "select_product",
                    "reason": "Phase moins adaptée (Croissance, Entretien)",
                    "why_now": "Phase moins adaptée (Croissance, Entretien) · Température compatible (15.3 °C, attendu 10 à 30 °C)",
                    "reasons": [
                        "Phase moins adaptée (Croissance, Entretien)",
                        "Mois compatibles (Avril à Septembre)",
                        "Température compatible (15.3 °C, attendu 10 à 30 °C)",
                    ],
                    "missing_requirements": [
                        {
                            "code": "prepare_declaration",
                            "label": "Préparer la déclaration avec le produit proposé",
                            "blocking": False,
                            "value": {"product_id": "h2pro_trismart", "product_name": "H2Pro TriSmart"},
                        }
                    ],
                    "constraints": [
                        {
                            "code": "phase_compatibility",
                            "label": "Phase moins adaptée (Croissance, Entretien)",
                            "blocking": False,
                            "met": False,
                        },
                        {
                            "code": "temperature_range",
                            "label": "Température compatible (15.3 °C, attendu 10 à 30 °C)",
                            "blocking": False,
                            "met": True,
                        },
                        {
                            "code": "catalogue_empty",
                            "label": "Aucun produit enregistré",
                            "blocking": True,
                            "met": False,
                        },
                    ],
                    "product": {
                        "id": "h2pro_trismart",
                        "name": "H2Pro TriSmart",
                        "type": "Agent Mouillant",
                        "months": [4, 5, 6, 7, 8, 9],
                        "months_label": "Avril à Septembre",
                        "temperature_value": 15.3,
                        "temperature_min": 10,
                        "temperature_max": 30,
                        "temperature_source": "capteur",
                    },
                    "context": {
                        "catalogue_count": 4,
                        "eligible_count": 0,
                        "blocked_products_count": 1,
                        "current_month": 4,
                        "current_phase": "Normal",
                        "current_sub_phase": "Normal",
                    },
                    "ui": {
                        "summary": "À préparer",
                        "hint": "Phase moins adaptée (Croissance, Entretien)",
                    },
                }
            },
            result=None,
            history=[],
            memory={},
        )

        debug_sensor = sensor.GazonDebugInterventionSensor(coordinator)

        self.assertEqual(debug_sensor.native_value, "preparation")
        attrs = debug_sensor.extra_state_attributes
        self.assertEqual(attrs["runtime_probe"], "constraints_probe_20260404_01")
        self.assertEqual(attrs["score"], 23)
        self.assertEqual(attrs["status"], "preparation")
        self.assertEqual(attrs["recommended_action"], "select_product")
        self.assertEqual(attrs["product_id"], "h2pro_trismart")
        self.assertEqual(attrs["product_name"], "H2Pro TriSmart")
        self.assertEqual(attrs["summary"], "À préparer")
        self.assertEqual(attrs["context"]["phase"], "Normal")
        self.assertEqual(attrs["context"]["month"], 4)
        self.assertEqual(attrs["context"]["temperature"], 15.3)
        blocking_constraints = [item for item in attrs["constraints"] if item["impact"] == "bloquant"]
        non_blocking_constraints = [item for item in attrs["constraints"] if item["impact"] != "bloquant"]
        self.assertEqual(len(blocking_constraints), 1)
        self.assertEqual(len(non_blocking_constraints), 2)
        self.assertEqual(blocking_constraints[0]["impact"], "bloquant")
        self.assertEqual(non_blocking_constraints[0]["impact"], "dégradant")
        self.assertEqual(attrs["constraints"][0]["impact"], "dégradant")
        self.assertEqual(attrs["constraints"][1]["impact"], "neutre")
        self.assertEqual(attrs["constraints"][2]["impact"], "bloquant")
        self.assertNotIn("ui_summary", attrs)
        self.assertNotIn("ui_hint", attrs)
        self.assertEqual(attrs["reasons"], [
            "Phase moins adaptée (Croissance, Entretien)",
            "Mois compatibles (Avril à Septembre)",
            "Température compatible (15.3 °C, attendu 10 à 30 °C)",
        ])

    def test_intervention_recommendation_sensor_normalizes_constraint_context(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "intervention_recommendation": {
                    "status": "possible",
                    "score": 23,
                    "recommended_action": "select_product",
                    "reason": "Phase moins adaptée (Croissance, Entretien)",
                    "why_now": "Phase moins adaptée (Croissance, Entretien) · Température compatible (15.3 °C, attendu 10 à 30 °C)",
                    "reasons": [
                        "Phase moins adaptée (Croissance, Entretien)",
                        "Mois compatibles (Avril à Septembre)",
                        "Température compatible (15.3 °C, attendu 10 à 30 °C)",
                    ],
                    "constraints": [
                        {
                            "code": "phase_compatibility",
                            "label": "Phase moins adaptée (Croissance, Entretien)",
                            "blocking": False,
                            "met": False,
                            "value": {
                                "expected": ["Croissance", "Entretien"],
                                "current": None,
                                "matched": False,
                            },
                        },
                        {
                            "code": "application_months",
                            "label": "Mois compatibles (Avril à Septembre)",
                            "blocking": False,
                            "met": True,
                            "value": {
                                "months": [4, 5, 6, 7, 8, 9],
                                "current_month": None,
                                "matched": True,
                            },
                        },
                    ],
                    "product": {
                        "id": "h2pro_trismart",
                        "name": "H2Pro TriSmart",
                        "type": "Agent Mouillant",
                        "months": [4, 5, 6, 7, 8, 9],
                        "months_label": "Avril à Septembre",
                        "temperature_value": 15.3,
                        "temperature_min": 10,
                        "temperature_max": 30,
                        "temperature_source": "capteur",
                    },
                    "context": {
                        "catalogue_count": 4,
                        "eligible_count": 0,
                        "blocked_products_count": 1,
                        "current_month": 4,
                        "current_phase": "Normal",
                        "current_sub_phase": "Normal",
                    },
                    "ui": {
                        "summary": "À préparer",
                        "hint": "Phase moins adaptée (Croissance, Entretien)",
                    },
                }
            },
            result=None,
            history=[],
            memory={},
        )

        recommendation_sensor = sensor.GazonInterventionRecommendationSensor(coordinator)

        attrs = recommendation_sensor.extra_state_attributes
        self.assertNotIn("runtime_probe", attrs)
        self.assertNotIn("constraints", attrs)
        self.assertNotIn("missing_requirements", attrs)
        self.assertEqual(attrs["current_phase"], "Normal")
        self.assertEqual(attrs["current_month"], 4)
        self.assertEqual(attrs["summary"], "À préparer : H2Pro TriSmart")
        self.assertEqual(attrs["hint"], "Prépare le produit pour la prochaine intervention.")

        debug_sensor = sensor.GazonDebugInterventionSensor(coordinator)
        payload = debug_sensor.extra_state_attributes
        phase_constraint = next(item for item in payload["constraints"] if item.get("code") == "phase_compatibility")
        month_constraint = next(item for item in payload["constraints"] if item.get("code") == "application_months")
        self.assertEqual(phase_constraint["value"]["current"], "Normal")
        self.assertEqual(month_constraint["value"]["current_month"], 4)

    def test_intervention_recommendation_sensor_prefers_coordinator_data_over_result_cache(self) -> None:
        stale_result = _make_result()
        stale_result.extra["intervention_recommendation"] = {
            "status": "blocked",
            "score": 12,
            "recommended_action": "wait",
            "constraints": [
                {
                    "code": "phase_compatibility",
                    "label": "Phase moins adaptée",
                    "blocking": False,
                    "met": False,
                    "value": {
                        "expected": ["Croissance", "Entretien"],
                        "current": None,
                        "matched": False,
                    },
                },
                {
                    "code": "application_months",
                    "label": "Mois compatibles",
                    "blocking": False,
                    "met": True,
                    "value": {
                        "months": [4, 5, 6, 7, 8, 9],
                        "current_month": None,
                        "matched": True,
                    },
                },
            ],
            "context": {
                "current_phase": "Normal",
                "current_month": 4,
            },
        }
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "intervention_recommendation": {
                    "status": "possible",
                    "score": 23,
                    "recommended_action": "select_product",
                    "constraints": [
                        {
                            "code": "phase_compatibility",
                            "label": "Phase moins adaptée (Croissance, Entretien)",
                            "blocking": False,
                            "met": False,
                            "value": {
                                "expected": ["Croissance", "Entretien"],
                                "current": None,
                                "matched": False,
                            },
                        },
                        {
                            "code": "application_months",
                            "label": "Mois compatibles (Avril à Septembre)",
                            "blocking": False,
                            "met": True,
                            "value": {
                                "months": [4, 5, 6, 7, 8, 9],
                                "current_month": None,
                                "matched": True,
                            },
                        },
                    ],
                    "product": {
                        "id": "h2pro_trismart",
                        "name": "H2Pro TriSmart",
                        "type": "Agent Mouillant",
                        "months": [4, 5, 6, 7, 8, 9],
                        "months_label": "Avril à Septembre",
                        "temperature_value": 15.3,
                        "temperature_min": 10,
                        "temperature_max": 30,
                        "temperature_source": "capteur",
                    },
                    "context": {
                        "catalogue_count": 4,
                        "eligible_count": 0,
                        "blocked_products_count": 1,
                        "current_month": 4,
                        "current_phase": "Normal",
                        "current_sub_phase": "Normal",
                    },
                    "ui": {
                        "summary": "À préparer",
                        "hint": "Phase moins adaptée (Croissance, Entretien)",
                    },
                }
            },
            result=stale_result,
            history=[],
            memory={},
        )

        recommendation_sensor = sensor.GazonInterventionRecommendationSensor(coordinator)
        attrs = recommendation_sensor.extra_state_attributes
        self.assertNotIn("runtime_probe", attrs)
        self.assertNotIn("constraints", attrs)
        self.assertNotIn("missing_requirements", attrs)
        self.assertEqual(attrs["current_phase"], "Normal")
        self.assertEqual(attrs["current_month"], 4)
        self.assertEqual(attrs["product_id"], "h2pro_trismart")
        self.assertEqual(attrs["product_name"], "H2Pro TriSmart")

        debug_sensor = sensor.GazonDebugInterventionSensor(coordinator)
        debug_attrs = debug_sensor.extra_state_attributes
        phase_constraint = next(item for item in debug_attrs["constraints"] if item.get("code") == "phase_compatibility")
        month_constraint = next(item for item in debug_attrs["constraints"] if item.get("code") == "application_months")
        self.assertEqual(phase_constraint["value"]["current"], "Normal")
        self.assertEqual(month_constraint["value"]["current_month"], 4)

    def test_intervention_recommendation_sensor_uses_standardized_public_summary_for_weak_opportunity(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "intervention_recommendation": {
                    "status": "preparation",
                    "score": 31,
                    "recommended_action": "select_product",
                    "ready_to_declare": False,
                    "selected_product_ready": False,
                    "product": {
                        "id": "humuslight",
                        "name": "Humuslight",
                    },
                    "context": {
                        "current_phase": "Normal",
                        "current_month": 4,
                        "opportunity_level": "weak",
                    },
                    "ui": {
                        "summary": "À préparer : Humuslight",
                        "hint": "Phase moins adaptée (Sursemis, Croissance, Entretien)",
                        "action_label": "Choisir le produit",
                    },
                }
            },
            result=None,
            history=[],
            memory={},
        )

        recommendation_sensor = sensor.GazonInterventionRecommendationSensor(coordinator)

        attrs = recommendation_sensor.extra_state_attributes
        self.assertEqual(recommendation_sensor.native_value, "preparation")
        self.assertEqual(attrs["summary"], "À envisager : Humuslight")
        self.assertEqual(attrs["hint"], "Pertinence limitée dans le contexte actuel.")
        self.assertEqual(attrs["action_label"], "Choisir le produit")

    def test_projection_entities_use_existing_states_and_signals(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "intervention_recommendation": {
                    "status": "possible",
                    "score": 7,
                    "recommended_action": "select_product",
                    "ready_to_declare": False,
                    "selected_product_ready": False,
                    "product": {
                        "id": "floranid_twin_permanent",
                        "name": "Floranid Twin Permanent",
                    },
                    "ui": {
                        "summary": "À préparer : Floranid Twin Permanent",
                        "hint": "Phase moins adaptée (Croissance, Entretien)",
                    },
                    "context": {
                        "current_phase": "Normal",
                        "current_month": 4,
                    },
                },
                "fenetre_optimale": "attendre",
                "block_reason": "sol_deja_humide",
                "confidence_score": 90,
                "phase_active": "Normal",
                "temperature": 6.9,
                "application_post_watering_status": "non_requis",
                "arrosage_recommande": False,
                "type_arrosage": "bloque",
                "auto_irrigation_enabled": True,
            },
            result=None,
            history=[],
            memory={},
        )

        score_sensor = sensor.GazonScoreNiveauSensor(coordinator)
        window_sensor = sensor.GazonProchaineFenetreOptimaleSensor(coordinator)
        block_sensor = sensor.GazonProchainBlocageAttenduSensor(coordinator)
        irrigation_signal = binary_sensor.GazonSignalIrrigationBinarySensor(coordinator)
        intervention_signal = binary_sensor.GazonSignalInterventionBinarySensor(coordinator)

        self.assertEqual(score_sensor.native_value, "faible")
        score_attrs = score_sensor.extra_state_attributes
        self.assertIsNotNone(score_attrs)
        assert score_attrs is not None
        self.assertEqual(score_attrs["score"], 7)
        self.assertEqual(score_attrs["score_level"], "faible")
        self.assertEqual(score_attrs["tone"], "neutral")
        self.assertEqual(score_attrs["summary"], "Pertinence faible (7/100)")
        self.assertEqual(score_attrs["source_entity"], "sensor.gazon_intelligent_prochaine_intervention")

        coordinator.data["intervention_recommendation"] = {
            **coordinator.data["intervention_recommendation"],
            "score": 31,
        }
        score_attrs = score_sensor.extra_state_attributes
        self.assertIsNotNone(score_attrs)
        assert score_attrs is not None
        self.assertEqual(score_attrs["score_level"], "moyen")
        self.assertEqual(score_attrs["summary"], "Pertinence moyenne (31/100)")

        self.assertEqual(window_sensor.native_value, "attendre")
        window_attrs = window_sensor.extra_state_attributes
        self.assertIsNotNone(window_attrs)
        assert window_attrs is not None
        self.assertEqual(window_attrs["source_state"], "attendre")
        self.assertEqual(window_attrs["confidence_score"], 90)
        self.assertEqual(window_attrs["phase"], "Normal")
        self.assertEqual(window_attrs["month"], 4)
        self.assertEqual(window_attrs["temperature"], 6.9)
        self.assertEqual(window_attrs["summary"], "Prochaine fenêtre: Attendre")
        self.assertNotIn("block_reason", window_attrs)

        self.assertEqual(block_sensor.native_value, "aucun")
        block_attrs = block_sensor.extra_state_attributes
        self.assertIsNotNone(block_attrs)
        assert block_attrs is not None
        self.assertEqual(block_attrs["source_status"], "attendre")
        self.assertEqual(block_attrs["summary"], "Aucun blocage attendu")
        self.assertNotIn("block_reason", block_attrs)
        self.assertNotIn("block_label", block_attrs)

        self.assertFalse(irrigation_signal.is_on)
        irrigation_attrs = irrigation_signal.extra_state_attributes
        self.assertIsNotNone(irrigation_attrs)
        assert irrigation_attrs is not None
        self.assertEqual(irrigation_attrs["trigger_kind"], "blocked_due_to_conditions")
        self.assertEqual(irrigation_attrs["application_post_watering_status"], "non_requis")
        self.assertEqual(irrigation_attrs["reason_kind"], "blocked_due_to_conditions")
        self.assertEqual(irrigation_attrs["action_label"], "Aucune action")
        self.assertEqual(irrigation_attrs["summary"], "Arrosage bloqué par conditions : Sol déjà humide")
        self.assertEqual(irrigation_attrs["execution_state"], "blocked")
        self.assertFalse(irrigation_attrs["action_executable"])

        self.assertFalse(intervention_signal.is_on)
        intervention_attrs = intervention_signal.extra_state_attributes
        self.assertIsNotNone(intervention_attrs)
        assert intervention_attrs is not None
        self.assertEqual(intervention_attrs["source_status"], "preparation")
        self.assertEqual(intervention_attrs["trigger_kind"], "soft")
        self.assertEqual(intervention_attrs["summary"], "À préparer : Floranid Twin Permanent")

        coordinator.data["intervention_recommendation"] = {
            **coordinator.data["intervention_recommendation"],
            "status": "recommended",
            "ready_to_declare": False,
            "selected_product_ready": False,
            "ui": {
                "summary": "Recommandé",
            },
        }
        self.assertTrue(intervention_signal.is_on)
        intervention_attrs = intervention_signal.extra_state_attributes
        self.assertIsNotNone(intervention_attrs)
        assert intervention_attrs is not None
        self.assertEqual(intervention_attrs["trigger_kind"], "recommended")
        self.assertEqual(intervention_attrs["summary"], "Recommandé")

        coordinator.data["intervention_recommendation"] = {
            **coordinator.data["intervention_recommendation"],
            "ready_to_declare": True,
            "selected_product_ready": True,
            "ui": {
                "summary": "Prêt à déclarer",
            },
        }
        self.assertTrue(intervention_signal.is_on)
        intervention_attrs = intervention_signal.extra_state_attributes
        self.assertIsNotNone(intervention_attrs)
        assert intervention_attrs is not None
        self.assertEqual(intervention_attrs["trigger_kind"], "ready")
        self.assertEqual(intervention_attrs["summary"], "Prêt à déclarer : Floranid Twin Permanent")

        coordinator.data["application_post_watering_status"] = "autorise"
        coordinator.data["watering_cause"] = "post_application"
        self.assertTrue(irrigation_signal.is_on)
        irrigation_attrs = irrigation_signal.extra_state_attributes
        self.assertIsNotNone(irrigation_attrs)
        assert irrigation_attrs is not None
        self.assertEqual(irrigation_attrs["trigger_kind"], "post_application")
        self.assertEqual(irrigation_attrs["source_status"], "autorise")
        self.assertEqual(irrigation_attrs["reason_kind"], "post_application")
        self.assertEqual(irrigation_attrs["watering_cause"], "post_application")
        self.assertEqual(irrigation_attrs["action_label"], "Arrosage post-application")
        self.assertEqual(irrigation_attrs["summary"], "Arrosage post-produit autorisé")
        self.assertEqual(irrigation_attrs["execution_state"], "executable")
        self.assertTrue(irrigation_attrs["action_executable"])

        coordinator.data["application_post_watering_status"] = "non_requis"
        coordinator.data["arrosage_recommande"] = True
        coordinator.data["type_arrosage"] = "auto"
        coordinator.data["fenetre_optimale"] = "maintenant"
        coordinator.data["block_reason"] = None
        self.assertTrue(irrigation_signal.is_on)
        irrigation_attrs = irrigation_signal.extra_state_attributes
        self.assertIsNotNone(irrigation_attrs)
        assert irrigation_attrs is not None
        self.assertEqual(irrigation_attrs["trigger_kind"], "hydrique")
        self.assertEqual(irrigation_attrs["source_status"], "auto")
        self.assertEqual(irrigation_attrs["reason_kind"], "hydric_need")
        self.assertEqual(irrigation_attrs["action_label"], "Arrosage automatique")
        self.assertEqual(irrigation_attrs["summary"], "Irrigation hydrique actionnable")
        self.assertEqual(irrigation_attrs["execution_state"], "executable")
        self.assertTrue(irrigation_attrs["action_executable"])

    def test_signal_irrigation_marks_phase_support_when_intervention_phase_drives_watering(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "application_post_watering_status": "non_requis",
                "arrosage_recommande": True,
                "type_arrosage": "auto",
                "objectif_mm": 5.0,
                "phase_dominante": "Biostimulant",
                "reserve_available_ratio": 1.0,
                "depletion_ratio": 0.0,
                "hydric_state": "plein",
            },
            result=None,
            history=[],
            memory={},
        )

        irrigation_signal = binary_sensor.GazonSignalIrrigationBinarySensor(coordinator)

        self.assertTrue(irrigation_signal.is_on)
        irrigation_attrs = irrigation_signal.extra_state_attributes
        self.assertIsNotNone(irrigation_attrs)
        assert irrigation_attrs is not None
        self.assertEqual(irrigation_attrs["trigger_kind"], "hydrique")
        self.assertEqual(irrigation_attrs["reason_kind"], "phase_support")
        self.assertEqual(irrigation_attrs["support_phase"], "Biostimulant")
        self.assertEqual(irrigation_attrs["action_label"], "Arrosage automatique")
        self.assertEqual(irrigation_attrs["summary"], "Irrigation de soutien actionnable")
        self.assertEqual(irrigation_attrs["execution_state"], "executable")
        self.assertTrue(irrigation_attrs["action_executable"])

    def test_signal_irrigation_marks_blocked_when_rain_blocks_phase_support(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "application_post_watering_status": "non_requis",
                "arrosage_recommande": False,
                "type_arrosage": "bloque",
                "objectif_mm": 0.0,
                "mm_requested": 3.0,
                "phase_dominante": "Biostimulant",
                "block_reason": "pluie_prevue_suffisante",
                "reserve_available_ratio": 1.0,
                "depletion_ratio": 0.0,
                "hydric_state": "plein",
            },
            result=None,
            history=[],
            memory={},
        )

        irrigation_signal = binary_sensor.GazonSignalIrrigationBinarySensor(coordinator)

        self.assertFalse(irrigation_signal.is_on)
        irrigation_attrs = irrigation_signal.extra_state_attributes
        self.assertIsNotNone(irrigation_attrs)
        assert irrigation_attrs is not None
        self.assertEqual(irrigation_attrs["trigger_kind"], "blocked")
        self.assertEqual(irrigation_attrs["reason_kind"], "blocked")
        self.assertEqual(irrigation_attrs["action_label"], "Attendre")
        self.assertEqual(irrigation_attrs["summary"], "Irrigation bloquée : Pluie prévue suffisante")
        self.assertEqual(irrigation_attrs["execution_state"], "blocked")
        self.assertFalse(irrigation_attrs["action_executable"])

    def test_signal_irrigation_stays_off_while_post_application_is_waiting(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "application_post_watering_status": "en_attente",
                "arrosage_recommande": True,
                "type_arrosage": "auto",
                "objectif_mm": 2.0,
            },
            result=None,
            history=[],
            memory={},
        )

        irrigation_signal = binary_sensor.GazonSignalIrrigationBinarySensor(coordinator)

        self.assertFalse(irrigation_signal.is_on)
        attrs = irrigation_signal.extra_state_attributes
        self.assertIsNotNone(attrs)
        assert attrs is not None
        self.assertEqual(attrs["execution_state"], "waiting")
        self.assertFalse(attrs["action_executable"])
        self.assertEqual(attrs["action_label"], "Attendre")
        self.assertEqual(attrs["summary"], "Arrosage post-produit en attente")

    def test_signal_irrigation_waits_when_hydric_need_is_for_tomorrow_morning(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "application_post_watering_status": "non_requis",
                "arrosage_recommande": True,
                "type_arrosage": "manuel_frequent",
                "objectif_mm": 2.5,
                "fenetre_optimale": "demain_matin",
                "watering_cause": "hydrique",
            },
            result=None,
            history=[],
            memory={},
        )

        irrigation_signal = binary_sensor.GazonSignalIrrigationBinarySensor(coordinator)

        self.assertFalse(irrigation_signal.is_on)
        attrs = irrigation_signal.extra_state_attributes
        self.assertIsNotNone(attrs)
        assert attrs is not None
        self.assertEqual(attrs["trigger_kind"], "waiting")
        self.assertEqual(attrs["reason_kind"], "hydric_need")
        self.assertEqual(attrs["execution_state"], "waiting")
        self.assertFalse(attrs["action_executable"])
        self.assertEqual(attrs["action_label"], "Attendre")
        self.assertEqual(attrs["summary"], "Irrigation en attente")

    def test_public_action_recommandee_aligns_with_single_pass_plan(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "action_recommandee": "Applique 5.0 mm en 3 passages courts espacés de 20 à 30 min.",
                "conseil_principal": "Biostimulant: garde un niveau hydrique modéré.",
                "arrosage_recommande": True,
                "objectif_mm": 5.0,
                "type_arrosage": "auto",
                "watering_passages": 1,
                "watering_pause_minutes": 25,
            },
            result=None,
            history=[],
            memory={},
        )

        action_sensor = sensor.GazonActionRecommandeeSensor(coordinator)
        conseil_sensor = sensor.GazonConseilPrincipalSensor(coordinator)

        self.assertEqual(action_sensor.native_value, "Applique 5.0 mm en arrosage automatique.")
        self.assertEqual(
            conseil_sensor.extra_state_attributes["action_recommandee"],
            "Applique 5.0 mm en arrosage automatique.",
        )

    def test_expected_block_sensor_reports_none_cleanly_without_real_block_reason(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "fenetre_optimale": "attendre",
                "confidence_score": 92,
                "phase_active": "Normal",
                "temperature": 18.9,
            },
            result=None,
            history=[],
            memory={},
        )

        block_sensor = sensor.GazonProchainBlocageAttenduSensor(coordinator)

        self.assertEqual(block_sensor.native_value, "aucun")
        attrs = block_sensor.extra_state_attributes
        self.assertIsNotNone(attrs)
        assert attrs is not None
        self.assertEqual(attrs["source_status"], "attendre")
        self.assertEqual(attrs["summary"], "Aucun blocage attendu")
        self.assertNotIn("block_reason", attrs)
        self.assertNotIn("block_label", attrs)

    def test_expected_block_sensor_hides_completed_post_application_block_reason(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "block_reason": "garde_fou_hebdomadaire",
                "fenetre_optimale": "attendre",
                "objectif_mm": 0.0,
                "arrosage_recommande": False,
                "application_post_watering_status": "termine",
                "confidence_score": 90,
                "phase_active": "Normal",
                "temperature": 11.4,
            },
            result=None,
            history=[],
            memory={},
        )

        block_sensor = sensor.GazonProchainBlocageAttenduSensor(coordinator)

        self.assertEqual(block_sensor.native_value, "aucun")
        attrs = block_sensor.extra_state_attributes
        self.assertIsNotNone(attrs)
        assert attrs is not None
        self.assertEqual(attrs["source_status"], "attendre")
        self.assertEqual(attrs["summary"], "Aucun blocage attendu")
        self.assertNotIn("block_reason", attrs)
        self.assertNotIn("block_label", attrs)

    def test_objectif_sensor_shows_daily_balance_and_soil_reserve_separately(self) -> None:
        result = _make_result()
        result.extra.update(
            {
                "bilan_hydrique_mm": -1.1,
                "reserve_hydrique_sol_mm": 15.6,
                "bilan_hydrique_precedent_mm": 16.7,
                "deficit_3j": 3.4,
                "deficit_7j": 8.0,
            }
        )
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
            memory={},
        )

        objectif_sensor = sensor.GazonObjectifMmSensor(coordinator)
        attrs = objectif_sensor.extra_state_attributes

        self.assertEqual(objectif_sensor.native_value, 1.2)
        self.assertEqual(attrs["bilan_hydrique_mm"], -1.1)
        self.assertNotIn("bilan_hydrique_journalier_mm", attrs)
        self.assertEqual(attrs["reserve_hydrique_sol_mm"], 15.6)
        # Ce cas n'a PAS de `reserve_minimale_mm` → repli documenté sur la réserve brute
        # (`_objective_display_balance`, cas « tout premier cycle »), soit 15,6 mm → excédentaire.
        # Il attendait « déficit » avant la 0.26.0, mais cette valeur ne venait PAS du bilan :
        # elle sortait du veto par cumul (`stress <= 8.0` avec deficit_7j = 8.0, pile à la borne),
        # qui écrasait le niveau quel que soit l'état réel du sol. Veto retiré → le niveau reflète
        # enfin la réserve. Cf. `_hydric_balance_level` pour la mesure qui a motivé le retrait.
        self.assertEqual(attrs["hydric_balance_level"], "excédentaire")
        # La stratégie suit mécaniquement le niveau : « excédentaire » → « reporter ».
        self.assertEqual(attrs["hydric_strategy"], "reporter")

    def test_lalerte_de_raccord_atteint_une_entite_ACTIVE_par_defaut(self) -> None:
        """⚠️ PUBLIER SUR UNE ENTITÉ ÉTEINTE, C'EST NE PAS PUBLIER (revue Codex, PR #48).

        La 0.74.0 câblait `sol_ecart_raccord_mm` sur la seule « Réserve utile actuelle », qui
        porte `_attr_entity_registry_enabled_default = False` : sur une installation neuve
        l'entité n'est même pas créée. Le garde censé rompre une semaine de silence était donc
        muet, alors que son propre CHANGELOG promettait l'attribut « sur l'objectif d'arrosage ».

        Ce test tient les DEUX bouts : la valeur arrive, et elle arrive sur une entité active.
        """
        result = _make_result()
        result.extra.update({"soil_balance": {"reserve_mm": 12.5, "ecart_raccord_mm": -2.9}})
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[], memory={})

        objectif = sensor.GazonObjectifMmSensor(coordinator)
        self.assertNotEqual(
            getattr(objectif, "_attr_entity_registry_enabled_default", True), False,
            "l'entité porteuse de l'alerte doit être active par défaut, sinon l'alerte n'existe pas",
        )
        self.assertEqual(
            objectif.extra_state_attributes["sol_ecart_raccord_mm"], -2.9,
            "l'écart de raccord n'atteint pas l'objectif d'arrosage",
        )

    def test_pas_de_raccord_rompu_pas_dattribut(self) -> None:
        """Sa PRÉSENCE est l'alerte : sans rupture, l'attribut ne doit pas exister."""
        result = _make_result()
        result.extra.update({"soil_balance": {"reserve_mm": 12.5, "ecart_raccord_mm": None}})
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[], memory={})
        attrs = sensor.GazonObjectifMmSensor(coordinator).extra_state_attributes or {}
        self.assertNotIn("sol_ecart_raccord_mm", attrs)

    def test_objectif_sensor_fort_deficit_atteignable_via_recentrage_mad(self) -> None:
        # [8] Le libellé hydrique était nourri par la réserve brute (≥ 0) → « fort déficit »
        # inatteignable. Recentré sur le seuil MAD (`reserve_minimale_mm`), une réserve bien SOUS le
        # seuil + fort déficit récent doit désormais produire « fort déficit ».
        result = _make_result()
        result.objectif_arrosage = 5.0  # objectif > 0 → l'harmonisation laisse passer le niveau brut
        result.arrosage_recommande = True
        result.extra.update(
            {
                "reserve_hydrique_sol_mm": 3.0,   # bien sous le seuil MAD (6.0)
                "reserve_minimale_mm": 6.0,
                "deficit_3j": 9.0,
                "deficit_7j": 9.0,
                "depletion_ratio": 0.9,
            }
        )
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[], memory={})
        attrs = sensor.GazonObjectifMmSensor(coordinator).extra_state_attributes
        self.assertEqual(attrs["hydric_balance_level"], "fort déficit")

    def test_objectif_sensor_reserve_au_seuil_mad_nest_pas_excedentaire(self) -> None:
        # [8] Une réserve pile au seuil MAD (à la limite de déclencher l'arrosage) ne doit plus
        # s'afficher « excédentaire » : recentrée, elle vaut 0 → « léger déficit » au mieux.
        result = _make_result()
        result.objectif_arrosage = 2.0
        result.arrosage_recommande = True
        result.extra.update(
            {
                "reserve_hydrique_sol_mm": 6.0,   # pile au seuil MAD
                "reserve_minimale_mm": 6.0,
                "deficit_3j": 0.5,
                "deficit_7j": 0.5,
                "depletion_ratio": 0.5,
            }
        )
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[], memory={})
        attrs = sensor.GazonObjectifMmSensor(coordinator).extra_state_attributes
        self.assertNotEqual(attrs["hydric_balance_level"], "excédentaire")

    def test_objectif_sensor_harmonizes_hydric_labels_when_no_irrigation_is_needed(self) -> None:
        result = _make_result()
        result.objectif_arrosage = 0.0
        result.arrosage_recommande = False
        result.type_arrosage = "aucune_action"
        result.extra.update(
            {
                "bilan_hydrique_mm": 15.6,
                "bilan_hydrique_journalier_mm": -1.1,
                "deficit_3j": 3.4,
                "deficit_7j": 8.0,
                "depletion_ratio": 0.0,
                "reserve_actuelle_mm": 16.0,
                "reserve_utile_mm": 16.0,
                "application_post_watering_status": "non_requis",
            }
        )
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
            memory={},
        )

        objectif_sensor = sensor.GazonObjectifMmSensor(coordinator)
        attrs = objectif_sensor.extra_state_attributes

        self.assertEqual(objectif_sensor.native_value, 0.0)
        self.assertEqual(attrs["hydric_state"], "plein")
        self.assertEqual(attrs["hydric_balance_level"], "excédentaire")
        self.assertEqual(attrs["hydric_strategy"], "reporter")

    def test_objectif_sensor_harmonizes_phase_support_labels_when_reserve_is_full(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "objectif_mm": 5.0,
                "arrosage_recommande": True,
                "type_arrosage": "auto",
                "phase_dominante": "Biostimulant",
                "bilan_hydrique_mm": 21.3,
                "bilan_hydrique_journalier_mm": -1.5,
                "deficit_3j": 0.0,
                "deficit_7j": 0.0,
                "depletion_ratio": 0.0,
                "reserve_actuelle_mm": 12.0,
                "reserve_utile_mm": 12.0,
                "reserve_available_ratio": 1.0,
                "application_post_watering_status": "non_requis",
            },
            result=None,
            history=[],
            memory={},
        )

        objectif_sensor = sensor.GazonObjectifMmSensor(coordinator)
        attrs = objectif_sensor.extra_state_attributes

        self.assertEqual(objectif_sensor.native_value, 5.0)
        self.assertEqual(attrs["hydric_state"], "plein")
        self.assertEqual(attrs["hydric_balance_level"], "équilibré")
        self.assertEqual(attrs["hydric_strategy"], "maintenir le niveau hydrique")

    def test_objectif_legacy_sensor_prefers_final_value_when_blocked(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "mm_cible": 3.0,
                "objectif_mm": 0.0,
                "mm_final_recommande": 0.0,
                "type_arrosage": "bloque",
            },
            result=None,
            history=[],
            memory={},
        )

        legacy_sensor = sensor.GazonObjectifLegacySensor(coordinator)

        self.assertEqual(legacy_sensor.native_value, 0.0)

    def test_objectif_sensor_infers_full_state_from_legacy_reserve_when_passive(self) -> None:
        result = _make_result()
        result.objectif_arrosage = 0.0
        result.arrosage_recommande = False
        result.type_arrosage = "aucune_action"
        result.extra.update(
            {
                "bilan_hydrique_mm": -1.0,
                "reserve_hydrique_sol_mm": 21.8,
                "deficit_3j": 0.0,
                "deficit_7j": 0.0,
                "application_post_watering_status": "non_requis",
            }
        )
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
            memory={},
        )

        objectif_sensor = sensor.GazonObjectifMmSensor(coordinator)
        attrs = objectif_sensor.extra_state_attributes

        self.assertEqual(objectif_sensor.native_value, 0.0)
        self.assertEqual(attrs["reserve_hydrique_sol_mm"], 21.8)
        self.assertEqual(attrs["hydric_state"], "plein")
        self.assertEqual(attrs["hydric_balance_level"], "excédentaire")
        self.assertEqual(attrs["hydric_strategy"], "reporter")

    def test_watering_window_sensor_hides_block_reason_when_no_irrigation_is_needed(self) -> None:
        result = _make_result()
        result.objectif_arrosage = 0.0
        result.arrosage_recommande = False
        result.type_arrosage = "aucune_action"
        result.fenetre_optimale = "attendre"
        result.extra.update(
            {
                "block_reason": "garde_fou_hebdomadaire",
                "confidence_score": 90,
                "confidence_reasons": ["blocage=garde_fou_hebdomadaire"],
                "application_post_watering_status": "non_requis",
                "temperature": 16.0,
            }
        )
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[], memory={})

        fenetre_sensor = sensor.GazonFenetreOptimaleSensor(coordinator)

        attrs = fenetre_sensor.extra_state_attributes
        self.assertIsNotNone(attrs)
        assert attrs is not None
        self.assertEqual(attrs["status"], "termine")
        self.assertEqual(attrs["summary"], "Aucun arrosage nécessaire")
        self.assertNotIn("block_reason", attrs)
        self.assertNotIn("confidence_reasons", attrs)
        self.assertEqual(attrs["window_reason_summary"], "Aucun arrosage nécessaire")

    def test_heat_stress_display_label_mapping(self) -> None:
        # Le niveau interne est un score de stress HYDRIQUE, pas une canicule → libellé honnête.
        self.assertEqual(sensor._heat_stress_display_label("severe"), "Stress hydrique sévère")
        self.assertEqual(sensor._heat_stress_display_label("eleve"), "Stress hydrique élevé")
        self.assertEqual(sensor._heat_stress_display_label("vigilance"), "Vigilance")
        self.assertIsNone(sensor._heat_stress_display_label(""))
        self.assertIsNone(sensor._heat_stress_display_label("inconnu"))

    def test_watering_window_sensor_exposes_honest_stress_label(self) -> None:
        # `stress_hydrique` (libellé d'affichage) ajouté UNE fois à côté de la clé technique
        # `heat_stress_level` (inchangée) → la carte peut afficher sans « canicule », sans doublon d'état.
        result = _make_result()
        result.extra.update({"heat_stress_level": "severe", "heat_stress_phase": "stress_court"})
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[], memory={})
        attrs = sensor.GazonFenetreOptimaleSensor(coordinator).extra_state_attributes
        assert attrs is not None
        self.assertEqual(attrs["stress_hydrique"], "Stress hydrique sévère")
        self.assertEqual(attrs["heat_stress_level"], "severe")  # clé technique inchangée

    def test_watering_window_sensor_surfaces_weekly_cap_when_soil_needs_water(self) -> None:
        result = _make_result()
        result.objectif_arrosage = 0.0
        result.arrosage_recommande = False
        result.type_arrosage = "aucune_action"
        result.fenetre_optimale = "attendre"
        result.extra.update(
            {
                "block_reason": "garde_fou_hebdomadaire",
                "depletion_ratio": 1.0,  # réserve totalement épuisée → besoin réel
                "mad_ratio": 0.5,
                "temperature": 30.0,
            }
        )
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[], memory={})

        fenetre_sensor = sensor.GazonFenetreOptimaleSensor(coordinator)
        attrs = fenetre_sensor.extra_state_attributes

        # Plafonné par le garde-fou alors que le sol a besoin : affichage honnête.
        self.assertEqual(attrs["status"], "bloque")
        self.assertIn("plafonné", attrs["summary"].lower())
        self.assertEqual(attrs["block_reason"], "garde_fou_hebdomadaire")
        self.assertEqual(attrs["block_reason_label"], "Garde-fou hebdomadaire")

    def test_signal_irrigation_prefers_no_need_over_blocked_when_objective_is_zero(self) -> None:
        result = _make_result()
        result.objectif_arrosage = 0.0
        result.arrosage_recommande = False
        result.type_arrosage = "bloque"
        result.extra.update(
            {
                "block_reason": "garde_fou_hebdomadaire",
                "application_post_watering_status": "non_requis",
            }
        )
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[], memory={})

        irrigation_signal = binary_sensor.GazonSignalIrrigationBinarySensor(coordinator)

        self.assertFalse(irrigation_signal.is_on)
        attrs = irrigation_signal.extra_state_attributes
        self.assertIsNotNone(attrs)
        assert attrs is not None
        self.assertEqual(attrs["reason_kind"], "blocked_due_to_conditions")
        self.assertEqual(attrs["action_label"], "Aucune action")
        self.assertEqual(attrs["summary"], "Arrosage bloqué par conditions : Garde-fou hebdomadaire")

    def test_snapshot_only_public_entities_keep_public_contracts(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "conseil_principal": "Tonte possible maintenant.",
                "action_recommandee": "Tonte possible maintenant.",
                "action_a_eviter": "Éviter tout arrosage inutile.",
                "niveau_action": "aucune_action",
                "fenetre_optimale": "attendre",
                "risque_gazon": "faible",
                "application_post_watering_status": "non_requis",
                "type_arrosage": "aucune_action",
                "objectif_mm": 0.0,
                "arrosage_recommande": False,
                "assistant": {
                    "action": "tonte",
                    "moment": "maintenant",
                    "quantity_mm": 0.0,
                    "status": "action_required",
                    "reason": "Tonte autorisée",
                },
                "intervention_recommendation": {
                    "status": "preparation",
                    "recommended_action": "select_product",
                    "priority": "medium",
                    "score": 31,
                    "reason": "Phase moins adaptée",
                    "why_now": "Phase moins adaptée · Phase actuelle: Normal.",
                    "product": {"id": "humuslight", "name": "Humuslight"},
                    "ready_to_declare": False,
                    "selected_product_ready": False,
                    "month_match": True,
                    "context": {
                        "current_phase": "Normal",
                        "current_month": 4,
                        "opportunity_level": "weak",
                    },
                    "ui": {
                        "summary": "À préparer : Humuslight",
                        "hint": "Phase moins adaptée",
                        "action_label": "Choisir le produit",
                    },
                },
                "watering_window_start_minute": 240,
                "watering_window_end_minute": 600,
                "watering_window_optimal_start_minute": 240,
                "watering_window_optimal_end_minute": 480,
                "watering_evening_start_minute": 1080,
                "watering_evening_end_minute": 1200,
                "watering_window_profile": "mild",
                "watering_evening_allowed": False,
                "heat_stress_level": "normal",
                "heat_stress_phase": "normal",
                "confidence_score": 90,
                "mm_requested": 0.0,
                "mm_applied": 0.0,
                "mm_detected": 0.0,
                "weekly_guardrail_mm_min": 19.0,
                "weekly_guardrail_mm_max": 24.0,
                "weekly_guardrail_reason": "saison=shoulder; sol=limoneux; phase=normal; pluie_support=0.0",
                "phase_active": "Normal",
                "phase_dominante": "Normal",
                "sous_phase": "Normal",
                "bilan_hydrique_mm": -1.1,
                "bilan_hydrique_journalier_mm": -1.1,
                "bilan_hydrique_precedent_mm": 22.9,
                "deficit_3j": 0.0,
                "deficit_7j": 0.0,
                "pluie_demain": 0.0,
                "temperature": 20.8,
                "forecast_temperature_today": 24.9,
                "temperature_source": "capteur",
                "etp": 1.2,
                "reserve_actuelle_mm": 12.0,
                "reserve_utile_mm": 12.0,
                "reserve_stock_mm": 21.7,
            },
            result=None,
            history=[],
            memory={},
        )

        niveau_sensor = sensor.GazonNiveauActionSensor(coordinator)
        fenetre_sensor = sensor.GazonFenetreOptimaleSensor(coordinator)
        irrigation_signal = binary_sensor.GazonSignalIrrigationBinarySensor(coordinator)
        intervention_sensor = sensor.GazonInterventionRecommendationSensor(coordinator)
        objectif_sensor = sensor.GazonObjectifMmSensor(coordinator)
        type_sensor = sensor.GazonTypeArrosageSensor(coordinator)

        self.assertIn("aucune_action", niveau_sensor.extra_state_attributes["possible_values"])
        self.assertEqual(niveau_sensor.extra_state_attributes["niveau_action_hydrique"], "aucune_action")
        self.assertEqual(type_sensor.native_value, "Aucune action")
        self.assertIn("Aucune action", type_sensor.extra_state_attributes["possible_values"])

        fenetre_attrs = fenetre_sensor.extra_state_attributes
        self.assertEqual(fenetre_attrs["status"], "termine")
        self.assertEqual(fenetre_attrs["summary"], "Aucun arrosage nécessaire")
        self.assertEqual(fenetre_attrs["watering_window_display"], "04:00–10:00")
        self.assertEqual(fenetre_attrs["optimal_window_display"], "04:00–08:00")
        self.assertNotIn("evening_window_display", fenetre_attrs)
        self.assertEqual(fenetre_attrs["window_reason_summary"], "Aucun arrosage nécessaire")
        self.assertIn("attendre", fenetre_attrs["possible_values"])

        irrigation_attrs = irrigation_signal.extra_state_attributes
        self.assertEqual(irrigation_attrs["reason_kind"], "no_need")
        self.assertEqual(irrigation_attrs["action_label"], "Aucune action")
        self.assertEqual(irrigation_attrs["summary"], "Aucune irrigation actionnable")

        intervention_attrs = intervention_sensor.extra_state_attributes
        self.assertEqual(intervention_attrs["summary"], "À envisager : Humuslight")
        self.assertEqual(intervention_attrs["hint"], "Pertinence limitée dans le contexte actuel.")

        objectif_attrs = objectif_sensor.extra_state_attributes
        self.assertEqual(objectif_attrs["hydric_state"], "plein")
        self.assertEqual(objectif_attrs["hydric_balance_level"], "excédentaire")
        self.assertEqual(objectif_attrs["hydric_strategy"], "reporter")

    def test_optional_hydric_diagnostic_sensors_expose_monitoring_snapshot(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "mm_cible": 0.0,
                "mm_cible_depletion": 0.0,
                "objectif_mm": 0.0,
                "mm_final_recommande": 0.0,
                "use_depletion_logic": False,
                "type_arrosage": "aucune_action",
                "et0_mm": 1.3,
                "et0_source": "fallback_temperature",
                "etc_mm": 1.0,
                "kc_gazon": 0.8,
                "phase_dominante": "Normal",
                "sous_phase": "Normal",
                "temperature": 15.9,
                "forecast_temperature_today": 24.9,
                "temperature_reference_hydrique": 22.2,
                "reserve_utile_mm": 12.0,
                "reserve_actuelle_mm": 12.0,
                "reserve_stock_mm": 21.6,
                "reserve_stock_max_mm": 24.0,
                "reserve_surplus_mm": 9.6,
                "reserve_fill_ratio": 0.9,
                "reserve_available_ratio": 1.0,
                "reserve_minimale_mm": 6.0,
                "depletion_mm": 0.0,
                "depletion_ratio": 0.0,
                "reserve_actuelle_source": 21.6,
                "bilan_hydrique_mm": -1.8,
                "reserve_hydrique_sol_mm": 21.6,
                "arrosage_recent_jour": 0.0,
                "arrosage_recent_3j": 0.0,
                "arrosage_recent_7j": 0.0,
                "pluie_efficace": 0.0,
                "retour_arrosage": 0.0,
                "soil_balance": {
                    "reserve_mm": 21.6,
                    "previous_reserve_mm": 23.4,
                    "delta_mm": -1.8,
                },
                "hydric_state": "plein",
            },
            result=None,
            history=[],
            memory={},
        )

        legacy_sensor = sensor.GazonObjectifLegacySensor(coordinator)
        depletion_sensor = sensor.GazonObjectifDepletionSensor(coordinator)
        et0_sensor = sensor.GazonEt0Sensor(coordinator)
        etc_sensor = sensor.GazonEtcSensor(coordinator)
        reserve_sensor = sensor.GazonReserveActuelleSensor(coordinator)
        depletion_ratio_sensor = sensor.GazonDepletionRatioSensor(coordinator)
        hydric_sensor = sensor.GazonEtatHydriqueSensor(coordinator)

        self.assertEqual(legacy_sensor.native_value, 0.0)
        self.assertEqual(legacy_sensor.extra_state_attributes["comparison_mode"], "legacy")
        self.assertEqual(depletion_sensor.native_value, 0.0)
        self.assertEqual(depletion_sensor.extra_state_attributes["comparison_mode"], "depletion")
        self.assertEqual(et0_sensor.native_value, 1.3)
        self.assertEqual(et0_sensor.extra_state_attributes["et0_source"], "fallback_temperature")
        self.assertEqual(etc_sensor.native_value, 1.0)
        self.assertEqual(etc_sensor.extra_state_attributes["kc_gazon"], 0.8)
        self.assertEqual(reserve_sensor.native_value, 12.0)
        self.assertEqual(reserve_sensor.extra_state_attributes["hydric_state"], "plein")
        self.assertNotIn("reserve_utile_max_mm", reserve_sensor.extra_state_attributes)
        self.assertNotIn("reserve_utile_actuelle_mm", reserve_sensor.extra_state_attributes)
        self.assertNotIn("reserve_totale_sol_mm", reserve_sensor.extra_state_attributes)
        self.assertNotIn("surplus_hydrique_mm", reserve_sensor.extra_state_attributes)
        self.assertNotIn("reserve_actuelle_source", reserve_sensor.extra_state_attributes)
        self.assertEqual(reserve_sensor.extra_state_attributes["bilan_hydrique_mm"], -1.8)
        self.assertEqual(reserve_sensor.extra_state_attributes["reserve_hydrique_sol_mm"], 21.6)
        self.assertNotIn("bilan_hydrique_journalier_mm", reserve_sensor.extra_state_attributes)
        self.assertNotIn("soil_balance_reserve_mm", reserve_sensor.extra_state_attributes)
        self.assertEqual(reserve_sensor.extra_state_attributes["sol_reserve_precedente_mm"], 23.4)
        self.assertEqual(reserve_sensor.extra_state_attributes["sol_delta_mm"], -1.8)
        self.assertEqual(depletion_ratio_sensor.native_value, 0.0)
        self.assertEqual(depletion_ratio_sensor.extra_state_attributes["depletion_ratio_raw"], 0.0)
        self.assertEqual(depletion_ratio_sensor.extra_state_attributes["hydric_state"], "plein")
        self.assertEqual(hydric_sensor.native_value, "plein")
        self.assertEqual(hydric_sensor.extra_state_attributes["reserve_stock_mm"], 21.6)
        self.assertNotIn("reserve_totale_sol_mm", hydric_sensor.extra_state_attributes)

    def test_entity_exposure_rounds_float_attributes_consistently(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "et0_mm": 1.3999999999999999,
                "et0_source": "fallback_temperature",
                "temperature": 23.200000000000003,
                "forecast_temperature_today": 24.900000000000002,
                "temperature_reference_hydrique": 23.709999999999997,
                "etc_mm": 1.1199999999999999,
                "kc_gazon": 0.8000000000000002,
                "phase_dominante": "Normal",
                "sous_phase": "Normal",
                "depletion_ratio": 0.1234567,
                "reserve_utile_mm": 12,
                "reserve_stock_max_mm": 24,
                "depletion_ratio_raw": 0,
            },
            result=None,
            history=[],
            memory={},
        )

        et0_sensor = sensor.GazonEt0Sensor(coordinator)
        etc_sensor = sensor.GazonEtcSensor(coordinator)
        depletion_ratio_sensor = sensor.GazonDepletionRatioSensor(coordinator)
        reserve_sensor = sensor.GazonReserveActuelleSensor(coordinator)

        self.assertEqual(et0_sensor.native_value, 1.4)
        self.assertEqual(et0_sensor.extra_state_attributes["temperature"], 23.2)
        self.assertEqual(et0_sensor.extra_state_attributes["forecast_temperature_today"], 24.9)
        self.assertEqual(et0_sensor.extra_state_attributes["temperature_reference_hydrique"], 23.7)
        self.assertEqual(etc_sensor.native_value, 1.1)
        self.assertEqual(etc_sensor.extra_state_attributes["kc_gazon"], 0.8)
        self.assertEqual(depletion_ratio_sensor.extra_state_attributes["depletion_ratio_raw"], 0.123)
        self.assertEqual(reserve_sensor.extra_state_attributes["reserve_utile_mm"], 12.0)
        self.assertEqual(reserve_sensor.extra_state_attributes["reserve_stock_max_mm"], 24.0)

    def test_et_sensors_keep_restored_state_when_bootstrap_temporarily_returns_zero(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "et0_mm": 0.0,
                "etc_mm": 0.0,
                "phase_dominante": "Normal",
                "sous_phase": "Normal",
            },
            result=None,
            history=[],
            memory={},
        )

        et0_sensor = sensor.GazonEt0Sensor(coordinator)
        etc_sensor = sensor.GazonEtcSensor(coordinator)
        restored_states = {
            et0_sensor.entity_id: types.SimpleNamespace(state="0.7"),
            etc_sensor.entity_id: types.SimpleNamespace(state="0.6"),
        }
        hass = types.SimpleNamespace(states=types.SimpleNamespace(get=lambda entity_id: restored_states.get(entity_id)))
        et0_sensor.hass = hass
        etc_sensor.hass = hass

        self.assertEqual(et0_sensor.native_value, 0.7)
        self.assertEqual(etc_sensor.native_value, 0.6)

    def test_intervention_product_select_includes_application_months(self) -> None:
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=None, history=[], memory={})
        coordinator.products = {
            "humuslight": {
                "id": "humuslight",
                "nom": "Humuslight",
                "application_months": [3, 4, 5, 9, 10],
                "application_months_label": "Mars à Mai, Septembre à Octobre",
            }
        }
        coordinator.selected_product_id = "humuslight"

        product_select = select.GazonInterventionProductSelect(coordinator)

        self.assertEqual(product_select.options, ["Humuslight · Mars à Mai, Septembre à Octobre"])
        self.assertEqual(product_select.current_option, "Humuslight · Mars à Mai, Septembre à Octobre")
        self.assertEqual(
            product_select.extra_state_attributes["selected_product_months_label"],
            "Mars à Mai, Septembre à Octobre",
        )

    def test_intervention_product_select_handles_empty_catalogue(self) -> None:
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=None, history=[], memory={})

        product_select = select.GazonInterventionProductSelect(coordinator)

        self.assertEqual(product_select.options, [])
        self.assertIsNone(product_select.current_option)
        self.assertIsNone(product_select.extra_state_attributes["selected_product_id"])
        self.assertIsNone(product_select.extra_state_attributes["selected_product_name"])
        self.assertNotIn("selected_product_months", product_select.extra_state_attributes)
        self.assertEqual(product_select.extra_state_attributes["summary"], "Aucun produit enregistré")

    def test_intervention_product_select_maps_label_to_product_id(self) -> None:
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=None, history=[], memory={})
        coordinator.products = {
            "bio-1": {"id": "bio-1", "nom": "Bio Boost"},
        }
        coordinator.async_set_selected_product = AsyncMock()

        product_select = select.GazonInterventionProductSelect(coordinator)
        asyncio.run(product_select.async_select_option("Bio Boost"))

        coordinator.async_set_selected_product.assert_awaited_once_with("bio-1")

    def test_intervention_product_select_handles_duplicate_names(self) -> None:
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=None, history=[], memory={})
        coordinator.products = {
            "bio-1": {"id": "bio-1", "nom": "Produit Standard"},
            "bio-2": {"id": "bio-2", "nom": "Produit Standard"},
        }

        product_select = select.GazonInterventionProductSelect(coordinator)

        self.assertEqual(
            product_select.options,
            ["Aucun produit sélectionné", "Produit Standard — bio-1", "Produit Standard — bio-2"],
        )
        self.assertEqual(product_select.current_option, "Aucun produit sélectionné")
        self.assertEqual(product_select.extra_state_attributes["summary"], "Aucun produit sélectionné")

    def test_intervention_product_select_can_clear_selection(self) -> None:
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=None, history=[], memory={})
        coordinator.products = {
            "bio-1": {"id": "bio-1", "nom": "Bio Boost"},
            "bio-2": {"id": "bio-2", "nom": "Produit Standard"},
        }
        coordinator.selected_product_id = "bio-1"
        coordinator.async_set_selected_product = AsyncMock()

        product_select = select.GazonInterventionProductSelect(coordinator)
        asyncio.run(product_select.async_select_option("Aucun produit sélectionné"))

        coordinator.async_set_selected_product.assert_awaited_once_with(None)

    def test_intervention_product_select_defaults_to_single_product(self) -> None:
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=None, history=[], memory={})
        coordinator.products = {
            "bio-1": {"id": "bio-1", "nom": "Bio Boost"},
        }

        product_select = select.GazonInterventionProductSelect(coordinator)

        self.assertEqual(product_select.options, ["Bio Boost"])
        self.assertEqual(product_select.current_option, "Bio Boost")
        self.assertEqual(product_select.extra_state_attributes["selected_product_id"], "bio-1")
        self.assertNotIn("selected_product_usage_mode", product_select.extra_state_attributes)
        self.assertEqual(product_select.extra_state_attributes["summary"], "Produit sélectionné : Bio Boost")

    def test_intervention_product_select_exposes_raw_selection_details(self) -> None:
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=None, history=[], memory={})
        coordinator.products = {
            "engrais-ete": {
                "id": "engrais-ete",
                "nom": "Engrais Été",
                "application_months": [6, 7, 8],
                "application_months_label": "Juin à Août",
                "usage_mode": "foliaire",
                "max_applications_per_year": 4,
            }
        }
        coordinator.selected_product_id = "engrais-ete"

        product_select = select.GazonInterventionProductSelect(coordinator)
        attrs = product_select.extra_state_attributes

        # Clés brutes consommées par la carte (en plus des libellés).
        self.assertEqual(attrs["selected_product_months"], [6, 7, 8])
        self.assertEqual(attrs["selected_product_usage_mode"], "foliaire")
        self.assertEqual(attrs["selected_product_max_applications_per_year"], 4)

    def test_niveau_action_sensor_uses_friendly_state_for_no_action(self) -> None:
        result = _make_result()
        result.niveau_action = "surveiller"
        result.objectif_arrosage = 0.0
        result.arrosage_recommande = False
        result.type_arrosage = "personnalise"
        result.decision_resume = {
            "action": "aucune_action",
            "moment": "attendre",
            "objectif_mm": 0.0,
            "type_arrosage": "aucune_action",
        }
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[], memory={})

        niveau_sensor = sensor.GazonNiveauActionSensor(coordinator)
        type_sensor = sensor.GazonTypeArrosageSensor(coordinator)
        conseil_sensor = sensor.GazonConseilPrincipalSensor(coordinator)
        irrigation_sensor = binary_sensor.GazonArrosageRecommandeBinarySensor(coordinator)
        irrigation_signal = binary_sensor.GazonSignalIrrigationBinarySensor(coordinator)

        self.assertEqual(niveau_sensor.native_value, "aucune_action")
        self.assertIn("aucune_action", niveau_sensor.extra_state_attributes["possible_values"])
        self.assertEqual(niveau_sensor.extra_state_attributes["niveau_action_hydrique"], "aucune_action")
        self.assertEqual(type_sensor.native_value, "Aucune action")
        self.assertIn("Aucune action", type_sensor.extra_state_attributes["possible_values"])
        self.assertNotIn("Réglage personnalisé", type_sensor.extra_state_attributes["possible_values"])
        self.assertEqual(conseil_sensor.extra_state_attributes["niveau_action_hydrique"], "aucune_action")
        self.assertEqual(conseil_sensor.extra_state_attributes["type_arrosage"], "aucune_action")
        self.assertEqual(irrigation_sensor.extra_state_attributes["type_arrosage"], "aucune_action")
        self.assertEqual(irrigation_signal.extra_state_attributes["type_arrosage"], "aucune_action")
        self.assertEqual(irrigation_signal.extra_state_attributes["reason_kind"], "no_need")
        self.assertEqual(irrigation_signal.extra_state_attributes["action_label"], "Aucune action")
        self.assertEqual(irrigation_signal.extra_state_attributes["execution_state"], "none")
        self.assertFalse(irrigation_signal.extra_state_attributes["action_executable"])

    def test_watering_progress_sensor_exposes_active_session(self) -> None:
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=None, history=[], memory={})
        started_at = datetime(2026, 3, 21, 8, 0, tzinfo=timezone.utc)
        coordinator._watering_session = {
            "started_at": started_at,
            "last_activity_at": started_at,
            "last_inactive_at": None,
            "zones": {
                "switch.zone_1": {
                    "order": 1,
                    "zone": "switch.zone_1",
                    "entity_id": "switch.zone_1",
                    "rate_mm_h": 10.0,
                    "duration_seconds": 180.0,
                    "mm": 0.5,
                    "started_at": started_at,
                    "ended_at": None,
                }
            },
            "active_zones": {"switch.zone_1": started_at},
            "zone_order": 1,
        }

        progress_sensor = sensor.GazonArrosageEnCoursSensor(coordinator)

        self.assertEqual(progress_sensor.native_value, 0.0)
        self.assertTrue(progress_sensor.extra_state_attributes["active"])
        self.assertEqual(progress_sensor.extra_state_attributes["active_zone_count"], 1)
        self.assertEqual(progress_sensor.extra_state_attributes["zone_count"], 1)
        self.assertEqual(progress_sensor.extra_state_attributes["started_at_utc"], started_at.isoformat())
        self.assertIn("Démarré", progress_sensor.extra_state_attributes["detail"])
        self.assertTrue(progress_sensor.extra_state_attributes["summary"].startswith("Arrosage en cours"))

    def test_watering_progress_sensor_exposes_per_zone_target_distinct_from_average(self) -> None:
        # ⚠️ Trouvé en revue (24/09/2026, capture HA réelle) : `target_mm` de la session est
        # `plan.planned_surface_mm`, une MOYENNE entre zones tirée vers le bas par toute zone en
        # réduction d'ombre (zone 3, 40 % ici) — jamais la cible d'une zone précise. Sans zone
        # cible propre exposée, le panneau comparait chaque zone à cette moyenne et faisait
        # paraître une zone sans réduction (zone 1/2) en dépassement (1,3 / 1,1 mm affichés en
        # conditions réelles) alors qu'elle atteignait tout juste SA propre cible planifiée.
        started_at = datetime(2026, 3, 21, 8, 0, tzinfo=timezone.utc)
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=None, history=[], memory={})
        coordinator._watering_session = {
            "started_at": started_at,
            "last_activity_at": started_at,
            "last_inactive_at": None,
            "active_zones": {"switch.zone_1": started_at},
            "target_mm": 1.1,
            "plan": {
                "objective_mm": 1.3,
                "surface_mm": 1.1,
                "zones": [
                    {"zone": "switch.zone_1", "rate_mm_h": 14.0, "duration_s": 330, "mm": 1.3},
                    {"zone": "switch.zone_2", "rate_mm_h": 14.0, "duration_s": 330, "mm": 1.3},
                    {
                        "zone": "switch.zone_3",
                        "rate_mm_h": 17.0,
                        "duration_s": 180,
                        "mm": 0.8,
                        "water_reduction_pct": 40.0,
                    },
                ],
            },
        }

        attrs = sensor.GazonArrosageEnCoursSensor(coordinator).extra_state_attributes

        self.assertEqual(attrs["target_mm"], 1.1)
        self.assertEqual(
            attrs["zone_target_mm"],
            {"switch.zone_1": 1.3, "switch.zone_2": 1.3, "switch.zone_3": 0.8},
        )
        # La cible de zone 1 doit être SA cible propre (1.3), pas la moyenne de session (1.1) :
        # c'est exactement l'écart qui faisait paraître zone 1 en dépassement à tort.
        self.assertNotEqual(attrs["zone_target_mm"]["switch.zone_1"], attrs["target_mm"])

    def test_watering_progress_sensor_computes_live_reserve_and_surplus(self) -> None:
        # Régression : la réserve live doit venir du DecisionResult (coordinator.result, via
        # _decision_value), PAS de coordinator.data — sinon live_reserve_mm / live_surplus_mm
        # restaient à None pendant l'arrosage (le bug qu'on corrige).
        result = _make_result()
        result.reserve_stock_mm = 20.0
        result.reserve_utile_mm = 12.0
        result.reserve_stock_max_mm = 24.0
        started_at = datetime(2026, 3, 21, 8, 0, tzinfo=timezone.utc)
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(), data={}, result=result, history=[], memory={}
        )
        coordinator._watering_session = {
            "started_at": started_at,
            "last_activity_at": started_at,
            "last_inactive_at": None,
            "zones": {
                "switch.zone_1": {
                    "order": 1,
                    "zone": "switch.zone_1",
                    "entity_id": "switch.zone_1",
                    "rate_mm_h": 10.0,
                    "duration_seconds": 180.0,
                    "mm": 0.5,
                    "started_at": started_at,
                    "ended_at": None,
                }
            },
            "active_zones": {"switch.zone_1": started_at},
            "zone_order": 1,
        }

        attrs = sensor.GazonArrosageEnCoursSensor(coordinator).extra_state_attributes
        # data est vide → l'ancienne logique (data.get) aurait donné None ; le fix lit le result.
        self.assertIsNotNone(attrs["live_reserve_mm"])
        self.assertIsNotNone(attrs["live_surplus_mm"])
        self.assertGreaterEqual(attrs["live_reserve_mm"], 20.0)  # réserve de base + mm appliqués
        self.assertGreaterEqual(attrs["live_surplus_mm"], 8.0)   # >= reserve_stock - reserve_utile

    def test_plan_sensor_distinguishes_single_zone_without_fractionation(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "objectif_mm": 1.0,
                "zone_1": "switch.zone_1",
                "debit_zone_1": 60.0,
            },
            result=None,
            history=[],
            memory={},
        )

        plan_sensor = sensor.GazonPlanArrosageSensor(coordinator)

        self.assertEqual(plan_sensor.native_value, 1.0)
        self.assertEqual(plan_sensor.extra_state_attributes["plan_type"], "single_zone")
        self.assertFalse(plan_sensor.extra_state_attributes["fractionation"])
        self.assertEqual(plan_sensor.extra_state_attributes["zone_count"], 1)

    def test_watering_window_sensor_exposes_contextual_status(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=_make_result(),
            history=[],
            memory={},
        )

        window_sensor = sensor.GazonFenetreOptimaleSensor(coordinator)

        self.assertEqual(window_sensor.native_value, "demain_matin")
        self.assertEqual(window_sensor.extra_state_attributes["status"], "auto")
        self.assertEqual(window_sensor.extra_state_attributes["next_action"], "Aucune action requise")
        self.assertEqual(window_sensor.extra_state_attributes["summary"], "Arrosage prévu demain matin (auto)")
        self.assertEqual(window_sensor.extra_state_attributes["next_action_date"], "2026-03-18")
        self.assertEqual(window_sensor.extra_state_attributes["next_action_display"], "18/03/2026")
        self.assertEqual(window_sensor.extra_state_attributes["watering_window_display"], "06:00–09:30")
        self.assertNotIn("evening_window_display", window_sensor.extra_state_attributes)
        self.assertEqual(window_sensor.extra_state_attributes["window_reason_summary"], "Arrosage automatique planifié")
        self.assertNotIn("watering_target_date", window_sensor.extra_state_attributes)

    def test_watering_window_sensor_exposes_morning_same_day_status(self) -> None:
        result = _make_result()
        result.fenetre_optimale = "ce_matin"
        result.extra["watering_target_date"] = date(2026, 3, 17).isoformat()

        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
            memory={},
        )

        window_sensor = sensor.GazonFenetreOptimaleSensor(coordinator)

        self.assertEqual(window_sensor.native_value, "ce_matin")
        self.assertEqual(window_sensor.extra_state_attributes["summary"], "Arrosage prévu ce matin (auto)")
        self.assertEqual(window_sensor.extra_state_attributes["next_action_date"], "2026-03-17")
        self.assertEqual(window_sensor.extra_state_attributes["next_action_display"], "17/03/2026")
        self.assertNotIn("watering_target_date", window_sensor.extra_state_attributes)

    def test_watering_window_sensor_distinguishes_post_application_auto_ready(self) -> None:
        result = _make_result()
        result.fenetre_optimale = "maintenant"
        result.type_arrosage = "application_technique_auto"
        result.arrosage_recommande = True
        result.arrosage_auto_autorise = True
        result.conseil_principal = "Floranid: arrose maintenant pour activer/incorporer le produit."
        result.extra.update(
            {
                "watering_cause": "post_application",
                "application_irrigation_mode": "auto",
                "application_type": "sol",
                "application_requires_watering_after": True,
                "application_post_watering_pending": True,
                "application_post_watering_ready": True,
                "application_post_watering_status": "autorise",
                "application_block_active": False,
                "derniere_application": {
                    "libelle": "Floranid Twin Permanent",
                    "application_type": "sol",
                    "application_requires_watering_after": True,
                },
            }
        )
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[], memory={})

        window_sensor = sensor.GazonFenetreOptimaleSensor(coordinator)

        self.assertEqual(window_sensor.extra_state_attributes["watering_cause"], "post_application")
        self.assertEqual(window_sensor.extra_state_attributes["status"], "auto")
        self.assertEqual(window_sensor.extra_state_attributes["next_action"], "Aucune action requise")
        self.assertEqual(
            window_sensor.extra_state_attributes["summary"],
            "Arrosage post-produit automatique prêt (Floranid Twin Permanent)",
        )

    def test_watering_window_sensor_uses_manual_immediate_wording(self) -> None:
        result = _make_result()
        result.extra["application_irrigation_mode"] = "manuel"
        result.extra["application_type"] = "sol"
        result.extra["application_requires_watering_after"] = True
        result.extra["application_post_watering_pending"] = True
        result.extra["application_post_watering_ready"] = True
        result.extra["application_post_watering_status"] = "autorise"
        result.extra["application_block_active"] = False
        result.extra["watering_cause"] = "post_application"
        result.extra["objective_mm"] = 1.0
        result.extra["watering_target_date"] = "2026-03-18"
        result.extra["derniere_application"] = {
            "libelle": "Engrais granulé",
            "application_type": "sol",
            "application_requires_watering_after": True,
        }
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
            memory={},
        )

        window_sensor = sensor.GazonFenetreOptimaleSensor(coordinator)

        self.assertEqual(window_sensor.extra_state_attributes["watering_cause"], "post_application")
        self.assertEqual(window_sensor.extra_state_attributes["next_action"], "Arrosage manuel immédiat")
        self.assertNotIn("Forcer", window_sensor.extra_state_attributes["next_action"])

    def test_auto_irrigation_switch_off_blocks_auto_window_and_application_sensor(self) -> None:
        result = _make_result()
        result.extra["auto_irrigation_enabled"] = False
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
            memory={"auto_irrigation_enabled": False},
        )

        window_sensor = sensor.GazonFenetreOptimaleSensor(coordinator)
        application_allowed_sensor = binary_sensor.GazonApplicationArrosageAutoriseBinarySensor(coordinator)

        self.assertEqual(window_sensor.extra_state_attributes["status"], "bloque")
        self.assertEqual(window_sensor.extra_state_attributes["summary"], "Arrosage automatique désactivé")
        self.assertEqual(window_sensor.extra_state_attributes["next_action"], "Réactiver l'arrosage automatique")
        self.assertFalse(window_sensor.extra_state_attributes["auto_irrigation_enabled"])
        self.assertFalse(application_allowed_sensor.is_on)
        self.assertFalse(application_allowed_sensor.extra_state_attributes["auto_irrigation_enabled"])

    def test_watering_window_sensor_blocks_unknown_application_type(self) -> None:
        result = _make_result()
        result.extra["derniere_application"] = {
            "libelle": "Produit inconnu",
            "type": "Traitement",
            "application_type": "autre",
            "application_requires_watering_after": True,
        }
        result.extra["application_type"] = "autre"
        result.extra["application_requires_watering_after"] = True
        result.extra["application_block_active"] = False
        result.extra["application_inconnue_en_cours"] = True  # l'application agit encore (0.88.0)
        result.extra["application_post_watering_pending"] = False
        result.extra["arrosage_recommande"] = False
        result.extra["objectif_mm"] = 0.0
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
            memory={},
        )

        window_sensor = sensor.GazonFenetreOptimaleSensor(coordinator)

        self.assertEqual(window_sensor.extra_state_attributes["status"], "bloque")
        self.assertIn("type d'application inconnu", window_sensor.extra_state_attributes["summary"])
        self.assertEqual(window_sensor.extra_state_attributes["next_action"], "Vérifier le type d'application")

    def test_une_application_inconnue_TERMINEE_n_affiche_plus_bloque(self) -> None:
        # Même application, fenêtre écoulée : la décision arrose de nouveau, le capteur ne doit
        # plus afficher « Bloqué : type d'application inconnu » (il le faisait à vie).
        result = _make_result()
        result.extra["derniere_application"] = {"libelle": "Produit inconnu", "type": "Traitement",
                                                "application_type": "autre"}
        result.extra["application_type"] = "autre"
        result.extra["application_block_active"] = False
        result.extra["application_inconnue_en_cours"] = False
        result.extra["application_post_watering_pending"] = False
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[], memory={})
        attrs = sensor.GazonFenetreOptimaleSensor(coordinator).extra_state_attributes
        self.assertNotIn("type d'application inconnu", str(attrs.get("summary")))

    def test_watering_window_sensor_exposes_block_reason_label(self) -> None:
        result = _make_result()
        result.objectif_arrosage = 6.0
        result.arrosage_recommande = False
        result.type_arrosage = "bloque"
        result.fenetre_optimale = "attendre"
        result.extra.update(
            {
                "block_reason": "pluie_prevue_suffisante",
                "temperature": 16.0,
            }
        )
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[], memory={})

        window_sensor = sensor.GazonFenetreOptimaleSensor(coordinator)
        attrs = window_sensor.extra_state_attributes

        # La carte consomme block_reason_label tout fait (au lieu de re-formater localement).
        self.assertEqual(attrs["block_reason"], "pluie_prevue_suffisante")
        self.assertEqual(attrs["block_reason_label"], "Pluie prévue suffisante")

    def test_block_reason_display_label_covers_semis_and_foliar_codes(self) -> None:
        self.assertEqual(
            sensor._block_reason_display_label("application_foliaire"),
            "Application foliaire en cours",
        )
        self.assertEqual(
            sensor._block_reason_display_label("temperature_trop_basse_germination"),
            "Température trop basse (germination)",
        )
        self.assertEqual(
            sensor._block_reason_display_label("semis_cycle_daily_target_reached"),
            "Objectif du jour atteint (semis)",
        )
        self.assertEqual(
            sensor._block_reason_display_label("semis_cycle_pending"),
            "Cycle de semis en attente",
        )

    def test_les_motifs_de_blocage_de_tonte_ont_tous_un_libelle_francais(self) -> None:
        """Relevé du 05/10/2026 (capture de la carte « Motifs de blocage ») : « mowing spacing », « mowing night » en
        anglais. Chaque code de blocage de tonte écrit dans `decision_mowing` doit avoir un libellé, jamais le repli."""
        import re
        from custom_components.gazon_intelligent import const
        source = (Path(__file__).resolve().parents[1] / "custom_components" / "gazon_intelligent" / "decision_mowing.py").read_text(encoding="utf-8")
        # Les couples (code, phrase) des candidats de blocage, les codes de phase, et les clés de priorité émises telles quelles.
        codes = set(re.findall(r'"([a-z][a-z_]+)",\s*\n\s*f?"[A-ZÉ]', source))
        codes |= set(re.findall(r'"(phase_(?:sursemis|traitement|hivernage))"', source))
        codes |= {"mowing_spacing", "hauteur_trop_faible", "regle_tiers", "regle_tiers_impossible"}
        # Ce ne sont pas des motifs de BLOCAGE : consignes de hauteur de coupe des semis.
        codes -= {c for c in codes if c.startswith("semis_hauteur_")}
        self.assertGreaterEqual(len(codes), 14, "le balayage du source doit retrouver les codes connus")
        for code in sorted(codes):
            with self.subTest(code=code):
                libelle = const.block_reason_display_label(code)
                self.assertNotEqual(libelle, code.replace("_", " "), f"{code} n'a de libellé dans aucune des deux tables")
                self.assertIn(code, {*const.BLOCK_REASON_DISPLAY_LABELS, *const.MOWING_BLOCK_REASON_DISPLAY_LABELS})
                self.assertEqual(sensor._block_reason_display_label(code), libelle)
        # Une table de plus, pas une copie : aucun code n'a deux libellés différents.
        communs = set(const.BLOCK_REASON_DISPLAY_LABELS) & set(const.MOWING_BLOCK_REASON_DISPLAY_LABELS)
        self.assertEqual(communs, set(), "un code ne vit que dans UNE table")
        for code, attendu in (("mowing_spacing", "Espacement entre deux tontes"), ("mowing_night", "Nuit: attendre le lever du soleil.")):
            self.assertEqual(sensor._block_reason_display_label(code), attendu)

    def test_chaque_detail_machine_a_son_code_de_cumul_et_son_libelle(self) -> None:
        """Le cumul de « Robot indisponible » se fait par détail : tout détail que `_machine_unavailable_detail` peut
        renvoyer doit avoir un libellé (sinon la carte affiche « machine rain delayed »), et la table ne doit pas en
        garder un que le moteur ne renvoie plus."""
        import ast
        from custom_components.gazon_intelligent import const
        chemin = Path(__file__).resolve().parents[1] / "custom_components" / "gazon_intelligent" / "decision_mowing.py"
        arbre = ast.parse(chemin.read_text(encoding="utf-8"))
        fonction = next(n for n in ast.walk(arbre) if isinstance(n, ast.FunctionDef) and n.name == "_machine_unavailable_detail")
        details = {
            r.value.elts[0].value
            for r in ast.walk(fonction)
            if isinstance(r, ast.Return) and isinstance(r.value, ast.Tuple) and r.value.elts
            and isinstance(r.value.elts[0], ast.Constant) and isinstance(r.value.elts[0].value, str)
        }
        self.assertGreaterEqual(len(details), 12, "le balayage doit retrouver les douze détails connus")
        self.assertEqual(details, set(const.MACHINE_BLOCK_DETAIL_LABELS))
        for detail in sorted(details):
            with self.subTest(detail=detail):
                code = const.mowing_block_tally_code("machine_unavailable", detail)
                self.assertEqual(code, f"machine_{detail}")
                libelle = const.block_reason_display_label(code)
                self.assertNotEqual(libelle, code.replace("_", " "))
                self.assertEqual(libelle, const.MACHINE_BLOCK_DETAIL_LABELS[detail])
                self.assertEqual(sensor._block_reason_display_label(code), libelle)
        # Le motif public, lui, garde son libellé (anciennes journées archivées, détail inconnu).
        self.assertEqual(const.block_reason_display_label("machine_unavailable"), "Robot indisponible")
        self.assertEqual(const.mowing_block_tally_code("machine_unavailable", None), "machine_unavailable")
        self.assertEqual(const.mowing_block_tally_code("wet_grass", "charging"), "wet_grass")

    def test_application_entities_surface_latest_application_state(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=None,
            history=[
                {
                    "type": "Biostimulant",
                    "date": "2026-03-18",
                    "declared_at": "2026-03-18T08:00:00+00:00",
                    "produit_id": "humuslight",
                    "produit": "Humuslight",
                    "dose": "12.5",
                    "source": "service",
                    "application_type": "sol",
                    "application_requires_watering_after": True,
                    "application_post_watering_mm": 1.0,
                    "application_irrigation_block_hours": 0.0,
                    "application_irrigation_delay_minutes": 0.0,
                    "application_irrigation_mode": "auto",
                    "application_label_notes": "Bien arroser après application",
                }
            ],
        )

        last_application_sensor = sensor.GazonDerniereApplicationSensor(coordinator)
        application_allowed_sensor = binary_sensor.GazonApplicationArrosageAutoriseBinarySensor(coordinator)

        self.assertEqual(last_application_sensor.native_value, "Humuslight")
        self.assertEqual(last_application_sensor.extra_state_attributes["application_type"], "sol")
        self.assertEqual(last_application_sensor.extra_state_attributes["application_irrigation_mode"], "auto")
        self.assertNotIn("application_type", application_allowed_sensor.extra_state_attributes["derniere_application"])
        self.assertNotIn(
            "application_requires_watering_after",
            application_allowed_sensor.extra_state_attributes["derniere_application"],
        )
        # Application vieille de 17 jours (18/03 vs horloge 04/04) : l'arrosage technique
        # d'incorporation n'est plus autorisé (règle « jour même »).
        self.assertFalse(application_allowed_sensor.is_on)
        self.assertEqual(application_allowed_sensor.extra_state_attributes["application_post_watering_mm"], 1.0)

    def test_application_state_falls_back_to_history_without_memory(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=None,
            history=[
                {
                    "type": "Fertilisation",
                    "date": "2026-03-18",
                    "declared_at": "2026-03-18T08:00:00+00:00",
                    "produit": "Engrais printemps",
                    "application_type": "sol",
                    "application_requires_watering_after": True,
                    "application_post_watering_mm": 1.0,
                    "application_irrigation_block_hours": 0.0,
                    "application_irrigation_delay_minutes": 0.0,
                    "application_irrigation_mode": "auto",
                }
            ],
            memory=None,
        )

        last_application_sensor = sensor.GazonDerniereApplicationSensor(coordinator)
        application_allowed_sensor = binary_sensor.GazonApplicationArrosageAutoriseBinarySensor(coordinator)

        self.assertEqual(last_application_sensor.native_value, "Engrais printemps")
        self.assertEqual(
            last_application_sensor.extra_state_attributes["summary"],
            "Dernière application: Engrais printemps - le 18/03/2026 - type sol - mode auto",
        )
        self.assertEqual(
            last_application_sensor.extra_state_attributes["last_application_when"],
            "18/03/2026",
        )
        # Application vieille de 17 jours (18/03 vs horloge 04/04) : l'arrosage technique
        # d'incorporation n'est plus autorisé (règle « jour même »).
        self.assertFalse(application_allowed_sensor.is_on)
        self.assertEqual(application_allowed_sensor.extra_state_attributes["application_type"], "sol")

    def test_application_post_watering_allowed_same_day(self) -> None:
        # Symétrique du cas « appli ancienne » : une application SOL du JOUR MÊME
        # (date == horloge stubbée 04/04) autorise l'arrosage technique → is_on True.
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=None,
            history=[
                {
                    "type": "Fertilisation",
                    "date": "2026-04-04",
                    "declared_at": "2026-04-04T08:00:00+00:00",
                    "produit": "Engrais printemps",
                    "application_type": "sol",
                    "application_requires_watering_after": True,
                    "application_post_watering_mm": 1.0,
                    "application_irrigation_block_hours": 0.0,
                    "application_irrigation_delay_minutes": 0.0,
                    "application_irrigation_mode": "auto",
                }
            ],
            memory=None,
        )

        application_allowed_sensor = binary_sensor.GazonApplicationArrosageAutoriseBinarySensor(coordinator)
        self.assertTrue(application_allowed_sensor.is_on)
        self.assertEqual(application_allowed_sensor.extra_state_attributes["application_type"], "sol")

    def test_arrosage_auto_blocage_sensor_explains_safety_lock(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={"auto_irrigation_block_reason": "safety_lock", "auto_irrigation_safety_lock": True},
            result=None,
            history=[],
        )
        blocage_sensor = sensor.GazonArrosageAutoBlocageSensor(coordinator)
        self.assertEqual(blocage_sensor.native_value, "Bloqué (sécurité)")
        attrs = blocage_sensor.extra_state_attributes
        self.assertTrue(attrs["bloque"])
        self.assertEqual(attrs["code"], "safety_lock")
        self.assertIn("Lever le verrou de sécurité", attrs["comment_debloquer"])
        self.assertNotIn("reset_mode", attrs["comment_debloquer"])
        self.assertTrue(attrs["safety_lock_actif"])

    def test_arrosage_auto_blocage_sensor_soft_state_is_not_blocked(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={"auto_irrigation_block_reason": "no_objective", "auto_irrigation_safety_lock": False},
            result=None,
            history=[],
        )
        blocage_sensor = sensor.GazonArrosageAutoBlocageSensor(coordinator)
        self.assertEqual(blocage_sensor.native_value, "Aucun besoin")
        self.assertFalse(blocage_sensor.extra_state_attributes["bloque"])

    def test_arrosage_auto_blocage_sensor_ready_state(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={"auto_irrigation_block_reason": "ready", "auto_irrigation_safety_lock": False},
            result=None,
            history=[],
        )
        blocage_sensor = sensor.GazonArrosageAutoBlocageSensor(coordinator)
        self.assertEqual(blocage_sensor.native_value, "Prêt")
        self.assertFalse(blocage_sensor.extra_state_attributes["bloque"])

    def test_arrosage_auto_blocage_sensor_reports_decision_block_over_no_objective(self) -> None:
        # L'exécution rapporte "no_objective" (objectif 0) mais la vraie cause est le
        # cooldown : le capteur doit afficher CE motif réel, pas « réserve suffisante ».
        import dataclasses

        base = _make_result()
        result = dataclasses.replace(base, extra={**base.extra, "block_reason": "cooldown_24h"})
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={"auto_irrigation_block_reason": "no_objective", "auto_irrigation_safety_lock": False},
            result=result,
            history=[],
        )
        blocage_sensor = sensor.GazonArrosageAutoBlocageSensor(coordinator)
        self.assertEqual(blocage_sensor.native_value, "Repos après arrosage")
        attrs = blocage_sensor.extra_state_attributes
        self.assertEqual(attrs["code"], "cooldown_24h")
        self.assertFalse(attrs["bloque"])
        self.assertNotIn("suffisante", attrs["pourquoi"])

    def test_arrosage_auto_blocage_sensor_keeps_no_objective_without_decision_block(self) -> None:
        # Sans blocage de décision, « no_objective » reste « Aucun besoin » (réserve OK).
        base = _make_result()
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={"auto_irrigation_block_reason": "no_objective", "auto_irrigation_safety_lock": False},
            result=base,
            history=[],
        )
        blocage_sensor = sensor.GazonArrosageAutoBlocageSensor(coordinator)
        self.assertEqual(blocage_sensor.native_value, "Aucun besoin")
        self.assertEqual(blocage_sensor.extra_state_attributes["code"], "no_objective")

    def test_arrosage_auto_blocage_sensor_unknown_reason_defaults_to_blocked(self) -> None:
        # Défaut prudent : un motif présent mais non répertorié (futur code) → bloque=True
        # (ne pas faire croire à une automatisation que l'arrosage est opérationnel).
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={"auto_irrigation_block_reason": "un_nouveau_code", "auto_irrigation_safety_lock": False},
            result=None,
            history=[],
        )
        blocage_sensor = sensor.GazonArrosageAutoBlocageSensor(coordinator)
        attrs = blocage_sensor.extra_state_attributes
        self.assertTrue(attrs["bloque"])
        self.assertEqual(attrs["code"], "un_nouveau_code")

    def test_catalogue_products_sensor_lists_registered_products(self) -> None:
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=None, history=[], memory={})
        coordinator.products = {
            "bio-1": {
                "id": "bio-1",
                "nom": "Bio Boost",
                "type": "Biostimulant",
                "application_type": "sol",
                "application_requires_watering_after": True,
            },
            "engrais-printemps": {
                "id": "engrais-printemps",
                "nom": "Engrais Printemps",
                "type": "Fertilisation",
                "application_type": "sol",
                "application_irrigation_mode": "suggestion",
            },
        }

        catalogue_sensor = sensor.GazonCatalogueProduitsSensor(coordinator)

        self.assertEqual(catalogue_sensor.native_value, 2)
        self.assertEqual(catalogue_sensor.extra_state_attributes["products_count"], 2)
        self.assertEqual(
            catalogue_sensor.extra_state_attributes["product_ids"],
            ["bio-1", "engrais-printemps"],
        )
        self.assertEqual(
            catalogue_sensor.extra_state_attributes["product_names"],
            ["Bio Boost", "Engrais Printemps"],
        )
        self.assertEqual(
            catalogue_sensor.extra_state_attributes["products_summary"][0]["id"],
            "bio-1",
        )
        self.assertNotIn("phase_compatible", catalogue_sensor.extra_state_attributes["products_summary"][0])
        self.assertEqual(
            catalogue_sensor.extra_state_attributes["products_summary"][1]["application_irrigation_mode"],
            "suggestion",
        )
        self.assertNotIn("application_label_notes", catalogue_sensor.extra_state_attributes["products_summary"][1])

    def test_user_action_sensor_exposes_human_readable_summary(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=None,
            history=[],
            memory={
                "derniere_action_utilisateur": {
                    "state": "en_attente",
                    "action": "Arrosage manuel",
                    "triggered_at": "2026-03-18T08:15:00+00:00",
                    "reason": "Séquence lancée",
                    "plan_type": "single_zone",
                    "zone_count": 1,
                    "passages": 1,
                }
            },
        )

        action_sensor = sensor.GazonDerniereActionUtilisateurSensor(coordinator)

        self.assertEqual(action_sensor.native_value, "en_attente")
        self.assertEqual(
            action_sensor.extra_state_attributes["summary"],
            f"Dernière exécution: Arrosage manuel - le {_local_text('2026-03-18T08:15:00+00:00')} - état en_attente",
        )
        self.assertEqual(
            action_sensor.extra_state_attributes["last_action_when"],
            _local_text("2026-03-18T08:15:00+00:00"),
        )
        self.assertEqual(action_sensor.extra_state_attributes["execution_action"], "Arrosage manuel")
        self.assertEqual(action_sensor.extra_state_attributes["execution_state"], "en_attente")
        self.assertEqual(action_sensor.extra_state_attributes["execution_plan_type"], "single_zone")
        self.assertEqual(action_sensor.extra_state_attributes["executed_zone_count"], 1)
        self.assertEqual(action_sensor.extra_state_attributes["executed_passages"], 1)
        self.assertEqual(action_sensor.extra_state_attributes["execution_reason"], "Séquence lancée")
        self.assertEqual(
            action_sensor.extra_state_attributes["execution_triggered_at"],
            "2026-03-18T08:15:00+00:00",
        )
        self.assertNotIn("action", action_sensor.extra_state_attributes)
        self.assertNotIn("plan_type", action_sensor.extra_state_attributes)
        self.assertNotIn("zone_count", action_sensor.extra_state_attributes)
        self.assertNotIn("passages", action_sensor.extra_state_attributes)

    def test_conseil_principal_sensor_surfaces_summary_in_attributes(self) -> None:
        result = _make_result()
        result.niveau_action = "a_faire"
        result.decision_resume = {
            "faire": True,
            "action": "arrosage",
            "moment": "demain_matin",
            "objectif_mm": 1.2,
            "type_arrosage": "manuel_frequent",
            "niveau_action": "a_faire",
            "risque_gazon": "eleve",
        }
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
        )

        advice_sensor = sensor.GazonConseilPrincipalSensor(coordinator)

        self.assertEqual(advice_sensor.native_value, "Arroser demain matin.")
        self.assertEqual(advice_sensor.extra_state_attributes["summary"], "Arroser demain matin.")
        self.assertEqual(advice_sensor.extra_state_attributes["action_type"], "arrosage")
        self.assertEqual(advice_sensor.extra_state_attributes["action_moment"], "demain_matin")
        self.assertEqual(advice_sensor.extra_state_attributes["objectif_mm"], 1.2)
        self.assertEqual(advice_sensor.extra_state_attributes["type_arrosage"], "manuel_frequent")
        self.assertEqual(advice_sensor.extra_state_attributes["niveau_action_hydrique"], "a_faire")
        self.assertEqual(advice_sensor.extra_state_attributes["next_action_date"], "2026-03-18")
        self.assertEqual(advice_sensor.extra_state_attributes["next_action_display"], "18/03/2026")
        self.assertNotIn("conseil_principal", advice_sensor.extra_state_attributes)

    def test_conseil_principal_sensor_shows_mowing_in_progress_without_differring(self) -> None:
        result = _make_result()
        result.decision_resume = {
            "faire": True,
            "action": "tonte",
            "moment": "attendre",
            "objectif_mm": 0.0,
            "type_arrosage": "aucune_action",
            "niveau_action": "surveiller",
            "risque_gazon": "faible",
        }
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "assistant": {
                    "action": "tonte",
                    "moment": "attendre",
                    "quantity_mm": 0.0,
                    "status": "blocked",
                    "reason": "Tondeuse en cours de tonte.",
                }
            },
            result=result,
            history=[],
        )

        advice_sensor = sensor.GazonConseilPrincipalSensor(coordinator)

        self.assertEqual(advice_sensor.native_value, "Tonte en cours.")
        self.assertEqual(advice_sensor.extra_state_attributes["summary"], "Tonte en cours.")
        self.assertEqual(advice_sensor.extra_state_attributes["action_type"], "tonte")
        self.assertEqual(advice_sensor.extra_state_attributes["action_moment"], "attendre")

    def test_tonte_sensor_exposes_block_reason_only_when_blocked(self) -> None:
        result = _make_result()
        result.tonte_autorisee = False
        result.tonte_statut = "interdite"
        result.extra["raison_blocage_tonte"] = "Hauteur trop basse."
        result.extra["raison_blocage_code"] = "hauteur_tonte_insuffisante"
        result.extra["next_mowing_date"] = "2026-04-07"
        result.extra["next_mowing_display"] = "07/04/2026"
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
        )

        tonte_sensor = binary_sensor.GazonTonteAutoriseeBinarySensor(coordinator)

        self.assertFalse(tonte_sensor.is_on)
        self.assertEqual(tonte_sensor.extra_state_attributes["raison_blocage_tonte"], "Hauteur trop basse.")
        self.assertEqual(tonte_sensor.extra_state_attributes["raison_blocage_code"], "hauteur_tonte_insuffisante")
        self.assertEqual(tonte_sensor.extra_state_attributes["next_mowing_date"], "2026-04-07")
        self.assertEqual(tonte_sensor.extra_state_attributes["next_mowing_display"], "07/04/2026")
        self.assertNotIn("niveau_action", tonte_sensor.extra_state_attributes)
        self.assertNotIn("fenetre_optimale", tonte_sensor.extra_state_attributes)

    def test_next_mowing_summary_for_night_block_is_stable_around_midnight(self) -> None:
        result = _make_result()
        result.tonte_autorisee = False
        result.tonte_statut = "interdite"
        result.extra["raison_blocage_tonte"] = "Nuit: attendre le lever du soleil."
        result.extra["raison_blocage_code"] = "mowing_night"
        result.extra["next_mowing_date"] = "2026-04-07"
        result.extra["next_mowing_display"] = "07/04/2026"
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
        )

        next_mowing_sensor = sensor.GazonProchaineTonteSensor(coordinator)

        self.assertEqual(
            next_mowing_sensor.extra_state_attributes["summary"],
            "Tonte possible au lever du jour",
        )

    def test_machine_unavailable_fallbacks_stay_precise_when_robot_is_mowing(self) -> None:
        result = _make_result()
        result.tonte_autorisee = True
        result.tonte_statut = "autorisee"
        result.extra["raison_blocage_code"] = "machine_unavailable"
        result.extra["mowing_block_reason_code"] = "machine_unavailable"
        result.extra["mowing_window_reason"] = "Robot indisponible: attendre qu'elle soit prête."
        result.extra["mowing_block_reason_label"] = "Robot indisponible: attendre qu'elle soit prête."
        result.extra["raison_blocage_tonte"] = "Robot indisponible: attendre qu'elle soit prête."
        result.extra["tondeuse_statut"] = "tonte_en_cours"
        result.extra["tondeuse_statut_libelle"] = "Tonte en cours"
        result.extra["mower_operation_state"] = "tonte"
        result.extra["mower_reason_code"] = "mower_mowing"
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
        )

        tonte_sensor = binary_sensor.GazonTonteAutoriseeBinarySensor(coordinator)
        next_mowing_sensor = sensor.GazonProchaineTonteSensor(coordinator)

        self.assertEqual(
            tonte_sensor.extra_state_attributes["mowing_window_reason"],
            "Robot déjà en tonte: attendre la fin du cycle en cours.",
        )
        self.assertEqual(
            tonte_sensor.extra_state_attributes["mowing_block_reason_label"],
            "Robot déjà en tonte: attendre la fin du cycle en cours.",
        )
        self.assertEqual(
            tonte_sensor.extra_state_attributes["raison_blocage_tonte"],
            "Robot déjà en tonte: attendre la fin du cycle en cours.",
        )
        self.assertEqual(
            next_mowing_sensor.extra_state_attributes["machine_unavailable_label"],
            "Robot déjà en tonte: attendre la fin du cycle en cours.",
        )

    def test_next_mowing_sensor_prefers_smoothed_public_facade_when_present(self) -> None:
        result = _make_result()
        result.tonte_autorisee = True
        result.tonte_statut = "autorisee"
        result.extra["action_possible"] = True
        result.extra["next_mowing_date"] = "2026-04-07"
        result.extra["next_mowing_display"] = "07/04/2026"
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "tonte_statut": "a_surveiller",
                "action_possible": False,
                "next_mowing_date": "2026-04-10",
                "next_mowing_display": "10/04/2026",
                "raison_blocage_code": "mowing_spacing",
                "raison_blocage_tonte": "Dernière tonte récente.",
            },
            result=result,
            history=[],
        )

        next_mowing_sensor = sensor.GazonProchaineTonteSensor(coordinator)

        self.assertEqual(next_mowing_sensor.native_value, "10/04/2026")
        self.assertEqual(
            next_mowing_sensor.extra_state_attributes["summary"],
            "Tonte à reconsidérer le 10/04/2026",
        )

    def test_next_mowing_sensor_exposes_block_reason_from_mowing_code_fallback(self) -> None:
        result = _make_result()
        result.tonte_autorisee = True
        result.tonte_statut = "autorisee"
        result.extra.pop("raison_blocage_code", None)
        result.extra["mowing_block_reason_code"] = "machine_unavailable"
        result.extra["mowing_block_reason_label"] = "Robot indisponible: attendre qu'elle soit prête."
        result.extra["mowing_window_reason"] = "Robot indisponible: attendre qu'elle soit prête."
        result.extra["tondeuse_statut"] = "tonte_en_cours"
        result.extra["tondeuse_statut_libelle"] = "Tonte en cours"
        result.extra["mower_operation_state"] = "tonte"
        result.extra["mower_reason_code"] = "mower_mowing"
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
        )

        next_mowing_sensor = sensor.GazonProchaineTonteSensor(coordinator)
        attrs = next_mowing_sensor.extra_state_attributes

        self.assertEqual(attrs["block_reason"], "machine_unavailable")
        self.assertEqual(
            attrs["machine_unavailable_label"],
            "Robot déjà en tonte: attendre la fin du cycle en cours.",
        )

    def test_fallback_machine_unavailable_label_error(self) -> None:
        # Robot en erreur → libellé précis dans le fallback entité (symétrie décision).
        self.assertEqual(
            sensor._fallback_machine_unavailable_label_from_attrs(
                {
                    "tondeuse_statut": "erreur",
                    "tondeuse_erreur": "blade_blocked",
                    "tondeuse_erreur_libelle": "Lame bloquée",
                }
            ),
            "Robot en erreur: Lame bloquée",
        )
        # Détecté via le seul code d'erreur, repli si aucun label.
        self.assertEqual(
            sensor._fallback_machine_unavailable_label_from_attrs({"mower_error": "E42"}),
            "Robot en erreur: défaut signalé, vérifier le robot",
        )
        # Non-régression : un robot en charge garde son libellé.
        self.assertEqual(
            sensor._fallback_machine_unavailable_label_from_attrs({"mower_operation_state": "charging"}),
            "Robot en charge: attendre qu'elle soit prête.",
        )
        # Garde anti faux positif : « no_error » (robot OK) ne déclenche pas le libellé erreur.
        self.assertIsNone(
            sensor._fallback_machine_unavailable_label_from_attrs({"tondeuse_erreur": "no_error"})
        )
        # Compatibilité « toutes tondeuses HA » : état standard `error` du domaine
        # lawn_mower (sans capteur d'erreur dédié) → libellé générique.
        self.assertEqual(
            sensor._fallback_machine_unavailable_label_from_attrs({"mower_operation_state": "error"}),
            "Robot en erreur: défaut signalé, vérifier le robot",
        )

    def test_tonte_state_sensor_prefers_smoothed_public_facade_when_present(self) -> None:
        result = _make_result()
        result.tonte_statut = "autorisee"
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={"tonte_statut": "a_surveiller"},
            result=result,
            history=[],
        )

        tonte_state_sensor = sensor.GazonTonteEtatSensor(coordinator)

        self.assertEqual(tonte_state_sensor.native_value, "a_surveiller")

    def test_niveau_action_sensor_prefers_smoothed_public_facade_when_present(self) -> None:
        result = _make_result()
        result.niveau_action = "a_faire"
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={"niveau_action": "surveiller"},
            result=result,
            history=[],
        )

        niveau_sensor = sensor.GazonNiveauActionSensor(coordinator)

        self.assertEqual(niveau_sensor.native_value, "surveiller")

    def test_tonte_sensor_exposes_generic_mower_context_when_present(self) -> None:
        result = _make_result()
        result.extra["tondeuse_statut"] = "au_repos"
        result.extra["tondeuse_statut_libelle"] = "Au repos"
        result.extra["tondeuse_prete"] = True
        result.extra["mower_operation_state"] = "dockee"
        result.extra["mower_coordination_enabled"] = True
        result.extra["mower_presence_state"] = "dockee"
        result.extra["tondeuse_batterie"] = 44
        result.extra["tondeuse_prochain_depart_display"] = "16/04/2026 à 13:00"
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
        )

        tonte_state_sensor = sensor.GazonTonteEtatSensor(coordinator)
        tonte_binary_sensor = binary_sensor.GazonTonteAutoriseeBinarySensor(coordinator)

        self.assertEqual(tonte_state_sensor.extra_state_attributes["tondeuse_statut"], "au_repos")
        self.assertEqual(tonte_state_sensor.extra_state_attributes["tondeuse_statut_libelle"], "Au repos")
        self.assertTrue(tonte_state_sensor.extra_state_attributes["tondeuse_prete"])
        self.assertTrue(tonte_state_sensor.extra_state_attributes["mower_coordination_enabled"])
        self.assertEqual(tonte_state_sensor.extra_state_attributes["mower_presence_state"], "dockee")
        self.assertEqual(tonte_binary_sensor.extra_state_attributes["tondeuse_batterie"], 44)
        self.assertEqual(
            tonte_binary_sensor.extra_state_attributes["tondeuse_prochain_depart_display"],
            "16/04/2026 à 13:00",
        )
        self.assertEqual(tonte_state_sensor.extra_state_attributes["mower_activity_code"], "dockee")

    def test_tonte_entities_expose_public_mower_aliases(self) -> None:
        result = _make_result()
        result.extra["tondeuse_erreur"] = "battery_low"
        result.extra["mower_operation_state"] = "tonte"
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
        )

        tonte_state_sensor = sensor.GazonTonteEtatSensor(coordinator)
        tonte_binary_sensor = binary_sensor.GazonTonteAutoriseeBinarySensor(coordinator)

        self.assertEqual(tonte_state_sensor.extra_state_attributes["tondeuse_erreur_code"], "battery_low")
        self.assertEqual(tonte_state_sensor.extra_state_attributes["mower_error"], "battery_low")
        self.assertEqual(tonte_state_sensor.extra_state_attributes["mower_activity_code"], "tonte")
        self.assertEqual(tonte_binary_sensor.extra_state_attributes["tondeuse_erreur_code"], "battery_low")
        self.assertEqual(tonte_binary_sensor.extra_state_attributes["mower_error"], "battery_low")
        self.assertEqual(tonte_binary_sensor.extra_state_attributes["mower_activity_code"], "tonte")

    def test_tonte_entities_expose_explicit_clarity_flags(self) -> None:
        result = _make_result()
        result.extra["tondeuse_statut"] = "erreur"
        result.extra["tondeuse_statut_libelle"] = "Erreur"
        result.extra["tondeuse_prete"] = False
        result.extra["mower_coordination_ready"] = False
        result.extra["tondeuse_raison"] = "Battery low"
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={},
            result=result,
            history=[],
        )

        tonte_state_sensor = sensor.GazonTonteEtatSensor(coordinator)
        tonte_binary_sensor = binary_sensor.GazonTonteAutoriseeBinarySensor(coordinator)

        self.assertTrue(tonte_state_sensor.extra_state_attributes["gazon_permet_tonte"])
        self.assertFalse(tonte_state_sensor.extra_state_attributes["machine_permet_tonte"])
        self.assertFalse(tonte_state_sensor.extra_state_attributes["action_possible"])
        self.assertTrue(tonte_binary_sensor.extra_state_attributes["gazon_permet_tonte"])
        self.assertFalse(tonte_binary_sensor.extra_state_attributes["machine_permet_tonte"])
        self.assertFalse(tonte_binary_sensor.extra_state_attributes["action_possible"])

    def test_watering_history_entries_publish_the_actual_end_not_only_the_write_time(self) -> None:
        # `recorded_at` est l'instant d'écriture (après le délai de grâce) ; `ended_at`, la fermeture réelle de la
        # dernière vanne. Le panneau affiche « de X à Y » avec le second : il doit être publié.
        history = [{
            "type": "arrosage", "date": "2026-09-17", "source": "zone_session",
            "started_at": "2026-09-17T09:00:00+02:00", "ended_at": "2026-09-17T09:44:50+02:00",
            "recorded_at": "2026-09-17T09:45:10+02:00", "total_mm": 3.2,
        }]
        (entry,) = sensor._watering_history_entries(history)
        self.assertEqual(entry["ended_at"], "2026-09-17T09:44:50+02:00")
        self.assertEqual(entry["recorded_at"], "2026-09-17T09:45:10+02:00")
        self.assertEqual(entry["started_at"], "2026-09-17T09:00:00+02:00")

    def test_watering_history_entries_omit_an_absent_or_empty_end(self) -> None:
        history = [
            {"type": "arrosage", "date": "2026-09-16", "source": "auto_irrigation", "recorded_at": "2026-09-16T04:50:00+02:00"},
            {"type": "arrosage", "date": "2026-09-17", "source": "auto_irrigation", "recorded_at": "2026-09-17T04:50:00+02:00", "ended_at": ""},
            {"type": "arrosage", "date": "2026-09-18", "source": "auto_irrigation", "recorded_at": "2026-09-18T04:50:00+02:00", "ended_at": None},
        ]
        for entry in sensor._watering_history_entries(history):
            self.assertNotIn("ended_at", entry)

    def test_mowing_block_history_entries_filters_sorts_and_limits(self) -> None:
        history = [
            {"type": "arrosage", "date": "2026-09-24"},
            {"type": "mowing_block_daily", "date": "2026-09-25", "reasons": {"mowing_night": 10.0}, "total_minutes": 10.0},
            {"type": "mowing_block_daily", "date": "2026-09-26", "reasons": {}, "total_minutes": 0.0},
            {"type": "mowing_block_daily", "date": "2026-09-27", "reasons": {"machine_unavailable": 49.4}, "total_minutes": 49.4},
        ]
        entries = sensor._mowing_block_history_entries(history, n=7, today=date(2026, 9, 27))
        self.assertEqual(len(entries), 2, "un jour sans motif ('reasons' vide) ne compte pas")
        self.assertEqual(entries[0]["date"], "2026-09-27", "le plus récent d'abord")

    def test_mowing_block_history_entries_excludes_days_beyond_the_calendar_window(self) -> None:
        """Prendre aveuglément les n dernières ENTRÉES suppose qu'il y en a une par jour sans
        trou. Si Home Assistant est resté éteint plusieurs jours, les entrées les plus proches
        peuvent remonter à plus de n jours — elles doivent être exclues, pas juste tronquées par
        rang (signalé en revue)."""
        history = [
            {"type": "mowing_block_daily", "date": "2026-08-01", "reasons": {"mowing_night": 5.0}, "total_minutes": 5.0},
            {"type": "mowing_block_daily", "date": "2026-08-02", "reasons": {"mowing_night": 5.0}, "total_minutes": 5.0},
            # Panne HA du 03/08 au 25/09 : aucune entrée archivée dans cet intervalle.
            {"type": "mowing_block_daily", "date": "2026-09-26", "reasons": {"pluie_en_cours": 30.0}, "total_minutes": 30.0},
        ]
        entries = sensor._mowing_block_history_entries(history, n=7, today=date(2026, 9, 27))
        self.assertEqual(len(entries), 1, "les entrées d'août sont hors de la fenêtre de 7 jours, malgré l'absence de trou récent")
        self.assertEqual(entries[0]["date"], "2026-09-26")

    def test_mowing_block_history_entries_window_is_inclusive_of_today(self) -> None:
        history = [
            {"type": "mowing_block_daily", "date": "2026-09-20", "reasons": {"mowing_night": 5.0}, "total_minutes": 5.0},
            {"type": "mowing_block_daily", "date": "2026-09-21", "reasons": {"mowing_night": 5.0}, "total_minutes": 5.0},
        ]
        entries = sensor._mowing_block_history_entries(history, n=7, today=date(2026, 9, 27))
        self.assertEqual({e["date"] for e in entries}, {"2026-09-21"}, "n=7 remonte jusqu'à J-6 inclus")

    def test_mowing_block_history_entries_tolerates_bad_input(self) -> None:
        self.assertEqual(sensor._mowing_block_history_entries(None), [])
        self.assertEqual(sensor._mowing_block_history_entries("pas une liste"), [])

    def test_mowing_block_summary_aggregates_and_sorts(self) -> None:
        entries = [
            {"date": "2026-09-27", "reasons": {"machine_unavailable": 40.0, "mowing_night": 5.0}},
            {"date": "2026-09-26", "reasons": {"machine_unavailable": 9.4, "watering_cooldown": 17.5}},
        ]
        summary = sensor._mowing_block_summary(entries)
        self.assertEqual(summary["days_covered"], 2)
        self.assertAlmostEqual(summary["total_minutes"], 71.9, places=1)
        top = summary["top_reasons"]
        self.assertEqual(top[0]["code"], "machine_unavailable")
        self.assertAlmostEqual(top[0]["minutes"], 49.4, places=1)
        self.assertAlmostEqual(top[0]["pct"], 100.0 * 49.4 / 71.9, places=1)
        # Libellé lu dans la table UNIQUE (`const.BLOCK_REASON_DISPLAY_LABELS`), pas une copie
        # locale : cf. `test_assistant.UneSeuleTableDeLibellesDeMotifsTests`.
        self.assertEqual(top[0]["label"], "Robot indisponible")

    def test_mowing_block_summary_falls_back_to_snake_case_for_unknown_reasons(self) -> None:
        """Repli de `const.block_reason_display_label` : tirets bas remplacés par des espaces,
        jamais un plantage pour un motif encore absent de la table."""
        summary = sensor._mowing_block_summary([{"reasons": {"motif_inconnu_futur": 3.0}}])
        self.assertEqual(summary["top_reasons"][0]["label"], "motif inconnu futur")

    def test_mowing_block_summary_is_none_when_empty(self) -> None:
        self.assertIsNone(sensor._mowing_block_summary([]))
        self.assertIsNone(sensor._mowing_block_summary([{"reasons": {}}]))

    def test_tonte_state_sensor_exposes_the_weekly_block_summary(self) -> None:
        result = _make_result()
        # Daté de la veille de l'horloge FIGÉE de ce fichier (`dt_mod.now` ci-dessus, 04/04/2026)
        # — pas d'une date en dur indépendante — pour rester dans la fenêtre de 7 jours quel que
        # soit le jour réel où la suite tourne, depuis que `_mowing_block_history_entries`
        # filtre par date calendaire plutôt que par rang.
        hier = (date(2026, 4, 4) - timedelta(days=1)).isoformat()
        history = [
            {
                "type": "mowing_block_daily", "date": hier,
                "reasons": {"pluie_en_cours": 30.0}, "total_minutes": 30.0,
            },
        ]
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=history)

        tonte_state_sensor = sensor.GazonTonteEtatSensor(coordinator)

        summary = tonte_state_sensor.extra_state_attributes["mowing_block_summary_7j"]
        self.assertEqual(summary["top_reasons"][0]["code"], "pluie_en_cours")

    def test_tonte_state_sensor_omits_the_summary_without_history(self) -> None:
        result = _make_result()
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[])

        tonte_state_sensor = sensor.GazonTonteEtatSensor(coordinator)

        attrs = tonte_state_sensor.extra_state_attributes or {}
        self.assertNotIn("mowing_block_summary_7j", attrs)

    def test_irrigation_entities_expose_mower_block_reason(self) -> None:
        result = _make_result()
        result.arrosage_recommande = True
        result.extra["objectif_mm"] = 5.0
        result.extra["type_arrosage"] = "bloque"
        result.extra["watering_cause"] = "hydrique"
        result.extra["watering_blocked_by_mower"] = True
        result.extra["watering_block_reason_code"] = "mower_mowing"
        result.extra["watering_block_reason_label"] = "Arrosage bloqué: tondeuse en cours de tonte."
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[])

        irrigation_sensor = binary_sensor.GazonArrosageRecommandeBinarySensor(coordinator)
        signal_sensor = binary_sensor.GazonSignalIrrigationBinarySensor(coordinator)

        self.assertTrue(irrigation_sensor.extra_state_attributes["watering_blocked_by_mower"])
        self.assertEqual(
            irrigation_sensor.extra_state_attributes["watering_block_reason_code"],
            "mower_mowing",
        )
        self.assertEqual(
            signal_sensor.extra_state_attributes["watering_block_reason_label"],
            "Arrosage bloqué: tondeuse en cours de tonte.",
        )

    def test_irrigation_binary_sensor_prefers_block_over_inconsistent_execution_flag(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "objectif_mm": 4.0,
                "irrigation_need_mm": 4.0,
                "arrosage_recommande": True,
                "arrosage_auto_autorise": True,
                "irrigation_agronomic_recommendation": True,
                "irrigation_blocked": True,
                "irrigation_execution_allowed": True,
                "type_arrosage": "auto",
                "block_reason": "pluie_active",
            },
            result=None,
            history=[],
            memory={},
        )

        irrigation_sensor = binary_sensor.GazonArrosageRecommandeBinarySensor(coordinator)

        self.assertFalse(irrigation_sensor.is_on)
        attrs = irrigation_sensor.extra_state_attributes
        self.assertIsNotNone(attrs)
        assert attrs is not None
        self.assertEqual(attrs["besoin_hydrique_mm"], 4.0)
        self.assertTrue(attrs["recommendation_agronomique"])
        self.assertTrue(attrs["blocage_actif"])
        self.assertFalse(attrs["execution_autorisee"])

    def test_entities_read_decision_result_before_legacy_snapshot(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "phase_active": "Normal",
                "sous_phase_age_days": 20,
                "objectif_mm": 9.9,
                "tonte_autorisee": False,
                "arrosage_recommande": False,
                "tonte_statut": "interdite",
                "niveau_action": "faible",
                "fenetre_optimale": "attendre",
                "risque_gazon": "faible",
                "phase_dominante_source": "legacy",
                "pluie_demain_source": "legacy",
                "configuration": {"type_sol": "sableux"},
                "zone_1": "switch.zone_1",
                "zone_2": "switch.zone_2",
                "debit_zone_1": 60.0,
                "debit_zone_2": 30.0,
            },
            result=_make_result(),
            history=[
                {
                    "type": "arrosage",
                    "date": "2026-03-18",
                    "source": "zone_session",
                    "detected_at": "2026-03-18T06:14:00+00:00",
                    "objectif_mm": 2.0,
                    "objective_mm": 2.0,
                    "total_mm": 2.0,
                    "session_total_mm": 2.0,
                    "zones_total_mm": 4.0,
                    "mm_scope": "global_surface",
                    "mm_interpretation": "surface_uniform",
                    "zone_count": 2,
                    "zones": [
                        {
                            "order": 1,
                            "zone": "switch.zone_1",
                            "entity_id": "switch.zone_1",
                            "rate_mm_h": 60.0,
                            "duration_min": 2.0,
                            "duration_seconds": 120,
                            "mm": 2.0,
                        },
                        {
                            "order": 2,
                            "zone": "switch.zone_2",
                            "entity_id": "switch.zone_2",
                            "rate_mm_h": 30.0,
                            "duration_min": 4.0,
                            "duration_seconds": 240,
                            "mm": 2.0,
                        },
                    ],
                }
            ],
        )

        phase_sensor = sensor.GazonPhaseActiveSensor(coordinator)
        sous_phase_sensor = sensor.GazonSousPhaseSensor(coordinator)
        objectif_sensor = sensor.GazonObjectifMmSensor(coordinator)
        fenetre_sensor = sensor.GazonFenetreOptimaleSensor(coordinator)
        type_arrosage_sensor = sensor.GazonTypeArrosageSensor(coordinator)
        plan_sensor = sensor.GazonPlanArrosageSensor(coordinator)
        last_watering_sensor = sensor.GazonDernierArrosageDetecteSensor(coordinator)
        last_watering_total_sensor = sensor.GazonDernierArrosageTotalZonesSensor(coordinator)
        hauteur_sensor = sensor.GazonHauteurTonteSensor(coordinator)
        tonte_sensor = binary_sensor.GazonTonteAutoriseeBinarySensor(coordinator)
        arrosage_sensor = binary_sensor.GazonArrosageRecommandeBinarySensor(coordinator)

        self.assertEqual(phase_sensor.native_value, "Sursemis")
        self.assertEqual(phase_sensor.extra_state_attributes["phase_dominante_source"], "historique_actif")
        self.assertEqual(phase_sensor.extra_state_attributes["pluie_demain_source"], "meteo_forecast")
        self.assertEqual(phase_sensor.extra_state_attributes["type_sol"], "argileux")
        self.assertNotIn("configuration", phase_sensor.extra_state_attributes)
        self.assertEqual(sous_phase_sensor.native_value, "Enracinement")
        self.assertEqual(sous_phase_sensor.extra_state_attributes["sous_phase_age_days"], 12)
        self.assertEqual(objectif_sensor.native_value, 1.2)
        self.assertEqual(objectif_sensor.extra_state_attributes["bilan_hydrique_mm"], -1.8)
        self.assertEqual(objectif_sensor.extra_state_attributes["deficit_3j"], 1.2)
        self.assertEqual(objectif_sensor.extra_state_attributes["deficit_7j"], 2.4)
        self.assertEqual(objectif_sensor.extra_state_attributes["pluie_demain"], 0.8)
        self.assertEqual(objectif_sensor.extra_state_attributes["temperature"], 26.5)
        self.assertEqual(objectif_sensor.extra_state_attributes["forecast_temperature_today"], 18.2)
        self.assertEqual(objectif_sensor.extra_state_attributes["temperature_source"], "capteur")
        self.assertEqual(objectif_sensor.extra_state_attributes["etp"], 3.1)
        self.assertEqual(objectif_sensor.extra_state_attributes["hydric_balance_level"], "déficit")
        self.assertEqual(objectif_sensor.extra_state_attributes["hydric_strategy"], "arroser profondément")
        niveau_sensor = sensor.GazonNiveauActionSensor(coordinator)
        self.assertEqual(niveau_sensor.extra_state_attributes["niveau_action_hydrique"], "critique")
        self.assertEqual(fenetre_sensor.native_value, "demain_matin")
        self.assertEqual(fenetre_sensor.extra_state_attributes["watering_window_start_minute"], 360)
        self.assertEqual(fenetre_sensor.extra_state_attributes["watering_window_end_minute"], 570)
        self.assertEqual(fenetre_sensor.extra_state_attributes["watering_evening_start_minute"], 1080)
        self.assertEqual(fenetre_sensor.extra_state_attributes["watering_evening_end_minute"], 1260)
        self.assertEqual(fenetre_sensor.extra_state_attributes["watering_window_profile"], "mild")
        self.assertFalse(fenetre_sensor.extra_state_attributes["watering_evening_allowed"])
        self.assertEqual(fenetre_sensor.extra_state_attributes["watering_window_display"], "06:00–09:30")
        self.assertNotIn("evening_window_display", fenetre_sensor.extra_state_attributes)
        self.assertEqual(fenetre_sensor.extra_state_attributes["window_reason_summary"], "Arrosage automatique planifié")
        self.assertEqual(fenetre_sensor.extra_state_attributes["next_action_date"], "2026-03-18")
        self.assertEqual(fenetre_sensor.extra_state_attributes["next_action_display"], "18/03/2026")
        self.assertEqual(type_arrosage_sensor.native_value, "Arrosage fractionné")
        self.assertEqual(hauteur_sensor.native_value, 7.0)
        self.assertEqual(hauteur_sensor.extra_state_attributes["hauteur_tonte_min_cm"], 3.0)
        self.assertEqual(hauteur_sensor.extra_state_attributes["hauteur_tonte_max_cm"], 8.0)
        self.assertEqual(hauteur_sensor.extra_state_attributes["tonte_statut"], "autorisee")
        self.assertEqual(hauteur_sensor.extra_state_attributes["phase_active"], "Sursemis")
        self.assertEqual(hauteur_sensor.extra_state_attributes["mowing_frequency_target_per_week"], 2.5)
        self.assertEqual(hauteur_sensor.extra_state_attributes["mowing_frequency_label"], "2 à 3 / semaine")
        self.assertEqual(hauteur_sensor.extra_state_attributes["mowing_window_state"], "acceptable")
        self.assertEqual(hauteur_sensor.extra_state_attributes["mowing_window_label"], "Fenêtre acceptable")
        self.assertEqual(
            hauteur_sensor.extra_state_attributes["mowing_window_reason"],
            "Fenêtre acceptable de milieu de journée.",
        )
        self.assertEqual(
            type_arrosage_sensor.extra_state_attributes["possible_values"],
            [
                "Aucune action",
                "Arrosage bloqué",
                "Réglage personnalisé",
                "Arrosage manuel fréquent",
                "Arrosage fractionné",
                "Arrosage technique",
                "Arrosage post-produit auto",
                "Arrosage automatique",
            ],
        )
        self.assertEqual(plan_sensor.native_value, 3.5)
        self.assertEqual(plan_sensor.extra_state_attributes["objective_mm"], 1.2)
        self.assertEqual(plan_sensor.extra_state_attributes["objectif_mm"], 1.2)
        self.assertEqual(plan_sensor.extra_state_attributes["zone_count"], 2)
        self.assertTrue(plan_sensor.extra_state_attributes["fractionation"])
        self.assertEqual(plan_sensor.extra_state_attributes["plan_type"], "multi_zone")
        self.assertEqual(plan_sensor.extra_state_attributes["source"], "calculated_from_objective")
        self.assertEqual(plan_sensor.extra_state_attributes["total_duration_min"], 3.5)
        self.assertEqual(plan_sensor.extra_state_attributes["duration_human"], "3 min 30")
        self.assertEqual(plan_sensor.extra_state_attributes["mm_scope"], "global_surface")
        self.assertEqual(plan_sensor.extra_state_attributes["mm_interpretation"], "surface_uniform")
        self.assertEqual(plan_sensor.extra_state_attributes["zones_total_mm"], 2.2)
        self.assertEqual(
            plan_sensor.extra_state_attributes["summary"],
            "2 zones • 1.2 mm sur la surface • 3 min 30",
        )
        self.assertEqual(plan_sensor.extra_state_attributes["passages"], 2)
        self.assertEqual(plan_sensor.extra_state_attributes["pause_between_passages_minutes"], 25)
        self.assertNotIn("min_duration_min", plan_sensor.extra_state_attributes)
        self.assertNotIn("max_duration_min", plan_sensor.extra_state_attributes)
        self.assertEqual(plan_sensor.extra_state_attributes["zones"][0]["zone"], "switch.zone_1")
        self.assertEqual(plan_sensor.extra_state_attributes["zones"][0]["duration_min"], 1.0)
        self.assertEqual(plan_sensor.extra_state_attributes["zones"][1]["duration_min"], 2.5)
        self.assertEqual(last_watering_sensor.native_value, 2.0)
        self.assertEqual(last_watering_sensor.extra_state_attributes["source"], "zone_session")
        self.assertEqual(last_watering_sensor.extra_state_attributes["date_action"], "2026-03-18")
        self.assertEqual(last_watering_sensor.extra_state_attributes["detected_at"], _local_text("2026-03-18T06:14:00+00:00"))
        self.assertEqual(last_watering_sensor.extra_state_attributes["detected_at_utc"], "2026-03-18T06:14:00+00:00")
        self.assertEqual(
            last_watering_sensor.extra_state_attributes["last_watering_when"],
            _local_text("2026-03-18T06:14:00+00:00"),
        )
        self.assertIn(
            f"Dernier arrosage: 2.0 mm sur la surface (4.0 mm cumulés sur 2 zones) le {_local_text('2026-03-18T06:14:00+00:00')}",
            last_watering_sensor.extra_state_attributes["summary"],
        )
        self.assertEqual(last_watering_sensor.extra_state_attributes["mm_scope"], "global_surface")
        self.assertEqual(last_watering_sensor.extra_state_attributes["mm_interpretation"], "surface_uniform")
        self.assertEqual(last_watering_sensor.extra_state_attributes["mm_measurement_kind"], "surface_equivalent")
        self.assertEqual(last_watering_sensor.extra_state_attributes["zone_count"], 2)
        self.assertEqual(last_watering_sensor.extra_state_attributes["zones_used"], ["switch.zone_1", "switch.zone_2"])
        self.assertEqual(last_watering_sensor.extra_state_attributes["total_mm"], 2.0)
        self.assertEqual(last_watering_sensor.extra_state_attributes["surface_mm"], 2.0)
        self.assertEqual(last_watering_sensor.extra_state_attributes["zones_total_mm"], 4.0)
        self.assertNotIn("objectif_mm", last_watering_sensor.extra_state_attributes)
        self.assertNotIn("session_total_mm", last_watering_sensor.extra_state_attributes)
        self.assertEqual(last_watering_sensor.extra_state_attributes["zones"][0]["order"], 1)
        self.assertEqual(last_watering_sensor.extra_state_attributes["zones"][1]["order"], 2)
        self.assertEqual(last_watering_total_sensor.native_value, 4.0)
        self.assertEqual(last_watering_total_sensor.extra_state_attributes["total_mm"], 4.0)
        self.assertEqual(last_watering_total_sensor.extra_state_attributes["surface_mm"], 2.0)
        self.assertEqual(last_watering_total_sensor.extra_state_attributes["zones_total_mm"], 4.0)
        self.assertEqual(last_watering_total_sensor.extra_state_attributes["mm_measurement_kind"], "zones_total")
        self.assertIn("4.0 mm cumulés sur 2 zones", last_watering_total_sensor.extra_state_attributes["summary"])
        self.assertTrue(tonte_sensor.is_on)
        self.assertTrue(arrosage_sensor.is_on)
        self.assertEqual(
            tonte_sensor.extra_state_attributes["hauteur_tonte_recommandee_cm"],
            7.0,
        )
        self.assertEqual(tonte_sensor.extra_state_attributes["hauteur_tonte_min_cm"], 3.0)
        self.assertEqual(tonte_sensor.extra_state_attributes["hauteur_tonte_max_cm"], 8.0)
        self.assertNotIn("niveau_action", tonte_sensor.extra_state_attributes)
        self.assertNotIn("fenetre_optimale", tonte_sensor.extra_state_attributes)
        self.assertNotIn("raison_blocage_tonte", tonte_sensor.extra_state_attributes)
        self.assertIn("possible_values", phase_sensor.extra_state_attributes)
        self.assertIn("possible_values", sous_phase_sensor.extra_state_attributes)

        self.assertEqual(
            phase_sensor.extra_state_attributes["possible_values"],
            [
                "Normal",
                "Semis",
                "Sursemis",
                "Traitement",
                "Fertilisation",
                "Biostimulant",
                "Agent Mouillant",
                "Scarification",
                "Hivernage",
            ],
        )
        self.assertIn("Germination", sous_phase_sensor.extra_state_attributes["possible_values"])
        self.assertEqual(
            decision_models.DecisionResult(
                phase_dominante="Normal",
                sous_phase="Normal",
                action_recommandee="",
                action_a_eviter="",
                niveau_action="a_faire",
                fenetre_optimale="maintenant",
                risque_gazon="faible",
                objectif_arrosage=0.0,
                tonte_autorisee=True,
            ).possible_values["niveau_action"],
            ("aucune_action", "surveiller", "a_faire", "critique"),
        )

    def test_le_capteur_phase_publie_le_jour_et_les_jours_restants(self) -> None:
        # 0.96.2 : `phase_age_days`/`jours_restants`/`date_fin` sont calculés par
        # `decision_phase.py` mais n'atteignaient jamais un capteur — la page ne pouvait pas dire
        # « encore N jours » pour un mode produit ou l'hivernage (seul `sous_phase_age_days`,
        # propre au semis, était publié).
        result = decision_models.DecisionResult(
            phase_dominante="Traitement", sous_phase="Application", action_recommandee="",
            action_a_eviter="", niveau_action="surveiller", fenetre_optimale="attendre",
            risque_gazon="faible", objectif_arrosage=0.0, tonte_autorisee=False,
            extra={"phase_age_days": 1, "jours_restants": 0, "date_fin": "2026-09-19"},
        )
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result, history=[], memory={})
        attrs = sensor.GazonPhaseActiveSensor(coordinator).extra_state_attributes
        self.assertEqual(attrs["phase_age_days"], 1)
        self.assertEqual(attrs["jours_restants"], 0)
        self.assertEqual(attrs["date_fin"], "2026-09-19")

        # Sans décision (repli sur le snapshot), les mêmes clés doivent aussi ressortir.
        coordinator_legacy = _FakeCoordinator(
            entry=_FakeEntry(), data={"phase_age_days": 4, "jours_restants": 2, "date_fin": "2026-09-25"},
            result=None, history=[], memory={},
        )
        attrs_legacy = sensor.GazonPhaseActiveSensor(coordinator_legacy).extra_state_attributes
        self.assertEqual(attrs_legacy["phase_age_days"], 4)
        self.assertEqual(attrs_legacy["jours_restants"], 2)
        self.assertEqual(attrs_legacy["date_fin"], "2026-09-25")

    def test_sous_phase_is_not_recomputed_locally(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "phase_active": "Sursemis",
                "sous_phase_age_days": 20,
            },
            result=_make_result(),
        )
        result = sensor.GazonSousPhaseSensor(coordinator).native_value

        self.assertEqual(result, "Enracinement")

    def test_pluie_demain_source_is_normalized_when_legacy_snapshot_uses_indisponible(self) -> None:
        result = _make_result()
        result.extra["pluie_demain_source"] = "indisponible"
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={"pluie_demain_source": "indisponible"},
            result=result,
        )

        phase_sensor = sensor.GazonPhaseActiveSensor(coordinator)

        self.assertEqual(phase_sensor.extra_state_attributes["pluie_demain_source"], PLUIE_SOURCE_NON_DISPONIBLE)


if __name__ == "__main__":
    unittest.main()


class InterventionProductDeselectionTests(unittest.TestCase):
    """L'option « Aucun produit sélectionné » disparaissait dès qu'un produit était choisi,
    rendant la désélection inatteignable depuis Home Assistant alors qu'async_select_option
    sait la traiter."""

    def _select(self, products, selected):
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(), data={}, result=None, history=[], memory={}
        )
        coordinator.products = products
        coordinator.selected_product_id = selected
        return select.GazonInterventionProductSelect(coordinator)

    DEUX_PRODUITS = {
        "bio-1": {"id": "bio-1", "nom": "Bio Boost"},
        "engrais-printemps": {"id": "engrais-printemps", "nom": "Engrais Printemps"},
    }

    def test_deselection_reste_possible_apres_selection(self):
        widget = self._select(self.DEUX_PRODUITS, "engrais-printemps")
        self.assertIn("Aucun produit sélectionné", widget.options)

    def test_placeholder_present_sans_selection(self):
        widget = self._select(self.DEUX_PRODUITS, None)
        self.assertEqual(widget.options[0], "Aucun produit sélectionné")

    def test_catalogue_unique_nexpose_pas_le_placeholder(self):
        # Un seul produit : il est auto-sélectionné, « aucun produit » serait aussitôt
        # re-résolu vers lui — l'option serait trompeuse.
        widget = self._select({"bio-1": {"id": "bio-1", "nom": "Bio Boost"}}, None)
        self.assertEqual(widget.options, ["Bio Boost"])

    def test_catalogue_vide_nexpose_rien(self):
        widget = self._select({}, None)
        self.assertEqual(widget.options, [])

    def test_toute_option_affichee_est_selectionnable(self):
        # Invariant Home Assistant : current_option doit toujours figurer dans options.
        for selected in (None, "bio-1", "engrais-printemps"):
            with self.subTest(selected=selected):
                widget = self._select(self.DEUX_PRODUITS, selected)
                self.assertIn(widget.current_option, widget.options)


class AutoIrrigationBlockLabelsTests(unittest.TestCase):
    """Chaque code de blocage renvoyé par `_should_launch_auto_irrigation` doit avoir un libellé
    dans `_AUTO_IRRIGATION_BLOCK_INFO`, sinon le capteur de diagnostic affiche le code technique
    brut. `evening_cooling_done` y manquait, tandis qu'`evening_disabled` y figurait sans être
    jamais produit."""

    def _codes_produits(self):
        import re
        from pathlib import Path
        src = (Path(__file__).resolve().parents[1]
               / "custom_components" / "gazon_intelligent" / "coordinator.py").read_text(encoding="utf-8")
        # `return False, "<code>"` dans _should_launch_auto_irrigation
        bloc = src[src.index("def _should_launch_auto_irrigation"):]
        bloc = bloc[:bloc.index("\n    def ", 10)]
        return {m.group(1) for m in re.finditer(r'return\s+False,\s*"([a-z_]+)"', bloc)}

    def test_chaque_code_produit_a_un_libelle(self) -> None:
        connus = set(sensor._AUTO_IRRIGATION_BLOCK_INFO)
        for code in self._codes_produits():
            with self.subTest(code=code):
                self.assertIn(code, connus)

    def test_evening_cooling_done_est_libelle(self) -> None:
        self.assertIn("evening_cooling_done", sensor._AUTO_IRRIGATION_BLOCK_INFO)

    def test_plus_dentree_evening_disabled_morte(self) -> None:
        self.assertNotIn("evening_disabled", sensor._AUTO_IRRIGATION_BLOCK_INFO)


class ProchainArrosageSensorTests(unittest.TestCase):
    """Le capteur « Prochain arrosage » — 120 lignes sans le moindre test jusqu'au 29/07/2026.

    C'est pourtant l'entité en tête de la carte. On teste ici sa LOGIQUE DE PRÉSENTATION en lui
    fournissant directement son état contextuel : la dérivation du statut, elle, est déjà couverte
    en amont. Ce qui n'était pas couvert, c'est la traduction état → libellé → attributs publics.
    """

    def _sensor(self, *, status, objectif_mm=0.0, block_reason="", fenetre="attendre",
                target_date="2026-05-12"):
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "block_reason": block_reason,
                "objectif_mm": objectif_mm,
                "fenetre_optimale": fenetre,
                "watering_target_date": target_date,
            },
            result=None,
            history=[],
            memory={},
        )
        capteur = sensor.GazonProchainArrosageSensor(coordinator)
        capteur._contextual_watering_state = lambda: {"status": status}
        return capteur

    def test_etat_bloque(self) -> None:
        self.assertEqual(self._sensor(status="bloque", block_reason="cooldown_24h").native_value, "Bloqué")

    def test_etat_non_requis_quand_termine_sans_objectif(self) -> None:
        self.assertEqual(self._sensor(status="termine", objectif_mm=0.0).native_value, "Non requis")

    def test_une_date_cible_prime_sur_le_statut(self) -> None:
        # Comportement RÉEL du capteur : une date concrète est plus utile qu'un « Maintenant ».
        # Vérifié ici pour qu'un futur refactor ne l'inverse pas par inadvertance.
        self.assertEqual(self._sensor(status="autorise", objectif_mm=6.0).native_value, "12/05/2026")

    def test_maintenant_quand_autorise_sans_date_cible(self) -> None:
        capteur = self._sensor(status="autorise", objectif_mm=6.0, target_date="")
        self.assertEqual(capteur.native_value, "Maintenant")

    def test_aujourdhui_quand_auto_sans_date_cible(self) -> None:
        capteur = self._sensor(status="auto", objectif_mm=6.0, target_date="")
        self.assertEqual(capteur.native_value, "Aujourd\'hui")

    def test_arrosage_en_cours_prime_sur_la_fenetre_theorique(self) -> None:
        # ⚠️ Relevé en conditions réelles le 23/09/2026 : une session active à 14 h, et ce
        # capteur annonçait toujours « Maintenant » / « Arrosage possible maintenant », comme si
        # rien n'avait encore démarré. La fenêtre théorique ne sait pas qu'elle est déjà atteinte.
        # Relevé aussi en contre-revue : `target_datetime` restait sur l'ancienne cible (10:00)
        # pendant que la session tournait depuis 14:00 — incohérent pour qui lit l'attribut
        # directement plutôt que le texte affiché.
        capteur = self._sensor(status="autorise", objectif_mm=6.0, target_date="2026-09-23")
        started_at = datetime(2026, 9, 23, 14, 0, tzinfo=timezone.utc)
        capteur.coordinator._watering_session = {
            "started_at": started_at,
            "last_activity_at": started_at,
            "last_inactive_at": None,
            "zones": {
                "switch.zone_1": {
                    "order": 1,
                    "zone": "switch.zone_1",
                    "entity_id": "switch.zone_1",
                    "rate_mm_h": 10.0,
                    "duration_seconds": 180.0,
                    "mm": 0.5,
                    "started_at": started_at,
                    "ended_at": None,
                }
            },
            "active_zones": {"switch.zone_1": started_at},
            "zone_order": 1,
        }
        self.assertEqual(capteur.native_value, "En cours")
        attrs = capteur.extra_state_attributes
        self.assertEqual(attrs.get("source_status"), "en_cours")
        self.assertEqual(attrs.get("summary"), "Arrosage en cours")
        for cle in (
            "next_action", "target_date", "target_display", "target_datetime",
            "optimal_target_datetime", "departure_time", "end_time",
            "target_window", "target_window_label",
        ):
            self.assertNotIn(cle, attrs, f"{cle} ne devrait pas survivre pendant une session active")

    def test_le_motif_accompagne_toujours_l_etat_bloque(self) -> None:
        # Cohérence : quand l'état dit « Bloqué », le motif doit être exposé pour l'expliquer,
        # sinon la carte affiche un blocage sans raison.
        attrs = self._sensor(status="bloque", block_reason="cooldown_24h").extra_state_attributes
        self.assertEqual(attrs.get("block_reason"), "cooldown_24h")
        self.assertTrue(str(attrs.get("block_reason_label") or "").strip())
        self.assertIn("Arrosage bloqué", str(attrs.get("summary") or ""))

    def test_aucune_cible_exposee_pendant_un_blocage(self) -> None:
        # Annoncer une date de cible pendant un blocage ferait croire à un arrosage programmé.
        attrs = self._sensor(status="bloque", objectif_mm=6.0, block_reason="cooldown_24h").extra_state_attributes
        self.assertIsNone(attrs.get("target_date"))
        self.assertIsNone(attrs.get("target_display"))

    def test_resume_dedie_pour_la_pluie_prevue(self) -> None:
        attrs = self._sensor(status="bloque", block_reason="pluie_prevue_suffisante").extra_state_attributes
        self.assertEqual(attrs.get("summary"), "Aucun arrosage nécessaire, la pluie prévue suffit")

    def test_un_micro_cycle_planifie_n_est_pas_affiche_comme_bloque(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "type_arrosage": "bloque",
                "block_reason": "semis_cycle_pending",
                "objectif_mm": 0.0,
                "arrosage_recommande": False,
                "fenetre_optimale": "attendre",
                "semis_followup_state": "waiting",
                "semis_followup_due_at": "2026-09-18T10:30:00+02:00",
                "semis_followup_due_display": "18/09/2026 à 10:30",
                "semis_cycles_remaining_today": 1,
            },
            result=None,
            history=[],
            memory={},
        )
        capteur = sensor.GazonProchainArrosageSensor(coordinator)

        self.assertEqual(capteur.native_value, "18/09/2026 à 10:30")
        attrs = capteur.extra_state_attributes
        self.assertEqual(attrs.get("summary"), "Prochain micro-cycle prévu le 18/09/2026 à 10:30")
        self.assertEqual(attrs.get("target_datetime"), "2026-09-18T10:30:00+02:00")
        self.assertNotIn("bloqu", str(attrs.get("summary") or "").lower())

    def test_la_pluie_nefface_pas_un_micro_cycle_deja_planifie(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "type_arrosage": "bloque",
                "block_reason": "pluie_active",
                "objectif_mm": 0.0,
                "arrosage_recommande": False,
                "fenetre_optimale": "attendre",
                "semis_followup_state": "waiting",
                "semis_followup_due_display": "18/09/2026 à 10:30",
                "semis_cycles_remaining_today": 1,
            },
            result=None,
            history=[],
            memory={},
        )
        capteur = sensor.GazonProchainArrosageSensor(coordinator)

        self.assertEqual(capteur.native_value, "18/09/2026 à 10:30")
        self.assertEqual(
            capteur.extra_state_attributes.get("summary"),
            "Prochain micro-cycle prévu le 18/09/2026 à 10:30; pluie surveillée",
        )

    def test_programme_termine_affiche_le_vrai_creneau_du_lendemain(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "type_arrosage": "aucune_action",
                "objectif_mm": 0.0,
                "arrosage_recommande": False,
                "fenetre_optimale": "attendre",
                "semis_followup_state": "complete",
                "semis_followup_due_at": "2026-09-19T08:30:00+02:00",
                "semis_followup_due_display": "19/09/2026 à 08:30",
                "semis_cycles_completed_today": 2,
                "semis_cycles_remaining_today": 0,
            },
            result=None,
            history=[],
            memory={},
        )
        capteur = sensor.GazonProchainArrosageSensor(coordinator)

        self.assertEqual(capteur.native_value, "19/09/2026 à 08:30")
        attrs = capteur.extra_state_attributes
        self.assertEqual(attrs.get("target_display"), "19/09/2026 à 08:30")
        self.assertEqual(
            attrs.get("summary"),
            "Objectif du jour atteint (2 cycles); prochain arrosage prévu le 19/09/2026 à 08:30",
        )

    DEPART = 6 * 60 + 15  # lever 07:34, fin 07:19, cycle de 64 min
    FIN = 7 * 60 + 19

    def _attrs_matin(self, *, fenetre: str, maintenant: datetime, depart: int | None = DEPART,
                     fin: int | None = FIN, cible: str = "2026-09-16"):
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "block_reason": "",
                "objectif_mm": 5.3,
                "fenetre_optimale": fenetre,
                "watering_target_date": cible,
                # Toujours publiés en production. Sans eux, une heure cible retombée sur l'ouverture
                # (03:45) passait inaperçue : il n'y avait rien d'autre à afficher.
                "watering_window_start_minute": 225,
                "watering_window_optimal_start_minute": 225,
                "watering_departure_minute": depart,
                "watering_end_minute": fin,
            },
            result=None,
            history=[],
            memory={},
        )
        capteur = sensor.GazonProchainArrosageSensor(coordinator)
        capteur._contextual_watering_state = lambda: {"status": "autorise"}
        with patch.object(sensor.dt_util, "now", lambda: maintenant):
            return capteur.extra_state_attributes

    def test_la_veille_au_soir_l_heure_annoncee_est_le_depart_cale(self) -> None:
        # Étape 2 (15/09/2026) : l'heure cible est le départ calé, plus l'ouverture à 03:45. Le jour
        # se lit sur la date : `ce_matin` se publie aussi la veille au soir, pour le lendemain.
        veille = datetime(2026, 9, 15, 22, 0, tzinfo=TEST_TZ)
        for fenetre in ("ce_matin", "demain_matin"):
            with self.subTest(fenetre=fenetre):
                attrs = self._attrs_matin(fenetre=fenetre, maintenant=veille)
                self.assertEqual(attrs.get("departure_time"), "06:15")
                self.assertEqual(attrs.get("end_time"), "07:19")
                self.assertTrue(str(attrs.get("target_datetime") or "").startswith("2026-09-16T06:15"))
                self.assertTrue(str(attrs.get("optimal_target_datetime") or "").startswith("2026-09-16T03:45"))
                self.assertIn("Arrosage prévu demain matin à 06:15, fin vers 07:19", str(attrs.get("summary")))

    def test_pendant_l_attente_l_heure_de_depart_reste_affichee(self) -> None:
        # Revue du 15/09 : la décision publie `maintenant` dès 03:45. Le capteur n'annonçait l'heure
        # que pour `ce_matin`, donc elle disparaissait pendant toute l'attente, pendant que
        # « Blocage arrosage auto » disait « départ prévu à 06:15 ».
        for fenetre in ("maintenant", "ce_matin"):
            with self.subTest(fenetre=fenetre):
                attrs = self._attrs_matin(
                    fenetre=fenetre, maintenant=datetime(2026, 9, 16, 4, 0, tzinfo=TEST_TZ)
                )
                self.assertEqual(attrs.get("departure_time"), "06:15")
                self.assertTrue(str(attrs.get("target_datetime") or "").startswith("2026-09-16T06:15"))
                self.assertIn("Arrosage prévu ce matin à 06:15, fin vers 07:19", str(attrs.get("summary")))

    def test_un_depart_deja_passe_n_est_plus_annonce(self) -> None:
        # Le soir, `ce_matin` revient parfois avec la date DU JOUR (relevé le 10/09 à 18:12) :
        # annoncer 06:15 viserait une matinée déjà passée.
        attrs = self._attrs_matin(
            fenetre="ce_matin", cible="2026-09-16", maintenant=datetime(2026, 9, 16, 18, 12, tzinfo=TEST_TZ)
        )
        self.assertIsNone(attrs.get("departure_time"))
        self.assertIsNone(attrs.get("end_time"))
        self.assertNotIn(" à ", str(attrs.get("summary")))
        # Et une fois l'heure passée le matin même, l'arrosage part : plus rien à promettre.
        attrs = self._attrs_matin(
            fenetre="maintenant", maintenant=datetime(2026, 9, 16, 6, 16, tzinfo=TEST_TZ)
        )
        self.assertIsNone(attrs.get("departure_time"))
        self.assertEqual(attrs.get("summary"), "Arrosage possible maintenant")

    def test_juste_apres_minuit_demain_reste_demain(self) -> None:
        # 01:00 à Paris = 23:00 UTC la veille. L'écart de jours se compte en jours LOCAUX : compté
        # en UTC, il valait 2 et l'heure disparaissait entre minuit et 2 h.
        attrs = self._attrs_matin(
            fenetre="demain_matin", cible="2026-09-17", maintenant=datetime(2026, 9, 16, 1, 0, tzinfo=TEST_TZ)
        )
        self.assertEqual(attrs.get("departure_time"), "06:15")

    def test_aucune_heure_sur_une_fenetre_ou_l_arrosage_du_matin_ne_part_pas(self) -> None:
        # `attendre` : le lanceur refuse ; `soir` : le rafraîchissement a sa propre fenêtre.
        for fenetre in ("attendre", "soir"):
            with self.subTest(fenetre=fenetre):
                attrs = self._attrs_matin(fenetre=fenetre, maintenant=datetime(2026, 9, 16, 4, 0, tzinfo=TEST_TZ))
                self.assertIsNone(attrs.get("departure_time"))

    def test_un_depart_au_dela_de_demain_n_est_pas_annonce(self) -> None:
        # L'heure est calculée sur le PROCHAIN lever du soleil : elle ne vaut rien pour après-demain.
        attrs = self._attrs_matin(
            fenetre="demain_matin", cible="2026-09-17", maintenant=datetime(2026, 9, 15, 12, 0, tzinfo=TEST_TZ)
        )
        self.assertIsNone(attrs.get("departure_time"))

    def test_sans_depart_cale_le_capteur_garde_l_ancien_affichage(self) -> None:
        attrs = self._attrs_matin(
            fenetre="ce_matin", depart=None, fin=None, maintenant=datetime(2026, 9, 16, 1, 0, tzinfo=TEST_TZ)
        )
        self.assertIsNone(attrs.get("departure_time"))
        self.assertNotIn(" à ", str(attrs.get("summary")))
        self.assertTrue(str(attrs.get("target_datetime") or "").startswith("2026-09-16T03:45"))

    def test_resume_dedie_pour_le_ressuyage(self) -> None:
        attrs = self._sensor(status="bloque", block_reason="soil_wet").extra_state_attributes
        self.assertEqual(attrs.get("summary"), "Arrosage à reprendre après ressuyage du sol")


class DepartCaleSurLeLeverBlocageTests(unittest.TestCase):
    """Le capteur « Blocage arrosage auto » explique l'attente et donne l'heure promise."""

    def test_l_attente_est_expliquee_avec_l_heure_de_depart(self) -> None:
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(),
            data={
                "auto_irrigation_block_reason": "waiting_sunrise_departure",
                "watering_departure_minute": 375,
                "watering_end_minute": 439,
            },
        )
        capteur = sensor.GazonArrosageAutoBlocageSensor(coordinator)
        self.assertEqual(capteur.native_value, "Départ calé sur le lever du soleil")
        attrs = capteur.extra_state_attributes
        self.assertFalse(attrs["bloque"])
        self.assertEqual(attrs["depart_prevu"], "06:15")
        self.assertEqual(attrs["fin_prevue"], "07:19")
        self.assertIn("06:15", attrs["comment_debloquer"])
        # Le premier jet disait « sans décaler la tonte de 10:00 » : c'était faux (revue du 15/09).
        self.assertNotIn("tonte", attrs["pourquoi"])


class NiveauHydriqueAtteignableTests(unittest.TestCase):
    """Les 5 niveaux doivent rester atteignables en pleine saison.

    Jusqu'à la 0.26.0, un veto par CUMUL (`deficit_3j` / `deficit_7j`, 12 à 42 mm en saison)
    était comparé à des seuils à l'échelle d'un déficit JOURNALIER (1/2/4/8). Il était donc
    toujours armé : mesuré sur une grille ET0 2-7 mm/j, seuls « déficit » et « fort déficit »
    sortaient — un gazon au bilan +5 mm s'affichait « déficit ». Le niveau ne dérive plus que
    du bilan signé, déjà recentré sur le seuil MAD.
    """

    def test_les_cinq_niveaux_sortent_du_bilan_signe(self) -> None:
        attendu = (
            (5.0, "excédentaire"),
            (2.0, "excédentaire"),
            (1.0, "équilibré"),
            (0.0, "léger déficit"),
            (-1.0, "déficit"),
            (-3.0, "fort déficit"),
        )
        for bilan, niveau in attendu:
            with self.subTest(bilan=bilan):
                self.assertEqual(sensor._hydric_balance_level(bilan, 0.0, 0.0), niveau)

    def test_le_cumul_saisonnier_ne_masque_plus_le_niveau(self) -> None:
        # Le cas qui a motivé le correctif : gazon en pleine forme, mais ET0 de saison.
        # deficit_3j / deficit_7j sont volontairement énormes — ils doivent être IGNORÉS.
        for et0 in (2.0, 3.0, 4.0, 5.0, 6.0, 7.0):
            with self.subTest(et0=et0):
                self.assertEqual(
                    sensor._hydric_balance_level(5.0, et0 * 3, et0 * 7),
                    "excédentaire",
                    "le veto par cumul a été réintroduit",
                )

    def test_tous_les_niveaux_restent_atteignables_en_saison(self) -> None:
        vus = {
            sensor._hydric_balance_level(bilan, et0 * 3, et0 * 7)
            for bilan in (-6.0, -3.0, -2.0, -1.0, -0.5, 0.0, 0.5, 1.0, 2.0, 4.0, 6.0)
            for et0 in (2.0, 3.0, 4.0, 5.0, 6.0, 7.0)
        }
        self.assertEqual(
            vus,
            {"excédentaire", "équilibré", "léger déficit", "déficit", "fort déficit"},
            "des niveaux sont redevenus inatteignables en saison",
        )

    def test_fort_deficit_reste_atteignable_correctif_0_16_0(self) -> None:
        # Contrainte historique : réserve 3,0 bien sous le seuil MAD 6,0 → bilan −3,0.
        # C'est ce cas que la normalisation seule régressait (elle retombait sur « déficit »).
        self.assertEqual(sensor._hydric_balance_level(-3.0, 9.0, 9.0), "fort déficit")

    def test_aucune_donnee_reste_sans_niveau(self) -> None:
        self.assertIsNone(sensor._hydric_balance_level(None, None, None))



class PublicInterventionConstraintsTests(unittest.TestCase):
    """`application_constraints` : la POLARITÉ des critères doit sortir de l'intégration.

    Avant, seule la chaîne `reason` était publiée — tous les critères recollés par « · »,
    satisfaits et bloquants mêlés. La carte affichait donc quatre puces identiques et on
    devait deviner laquelle retenait l'intervention (constaté le 31/07/2026 sur Kick Pro,
    où seule la date de réapplication bloquait). `met` / `blocking` existaient depuis
    toujours dans `constraints`, jamais publiés.
    """

    @staticmethod
    def _payload() -> dict[str, object]:
        return {
            "recommended_action": "wait",
            "priority": "blocked",
            "reason": "Mois compatibles · Réapplication possible à partir du 12/08/2026",
            "product": {"id": "kick_pro", "name": "Kick Pro"},
            "constraints": [
                {"code": "application_months", "label": "Mois compatibles (Avril à Octobre)",
                 "value": {"months": []}, "hint": "…", "met": True, "blocking": False},
                {"code": "reapplication_delay", "label": "Réapplication possible à partir du 12/08/2026",
                 "value": {"days": 12}, "hint": "…", "met": False, "blocking": True},
            ],
        }

    def test_la_polarite_de_chaque_critere_est_publiee(self) -> None:
        attrs = sensor._public_intervention_attributes(self._payload())
        criteres = attrs["application_constraints"]
        self.assertEqual([c["label"] for c in criteres],
                         ["Mois compatibles (Avril à Octobre)",
                          "Réapplication possible à partir du 12/08/2026"])
        self.assertEqual([(c["met"], c["blocking"]) for c in criteres],
                         [(True, False), (False, True)])

    def test_le_bloquant_est_identifiable_sans_relire_la_chaine(self) -> None:
        criteres = sensor._public_intervention_attributes(self._payload())["application_constraints"]
        bloquants = [c["label"] for c in criteres if c["blocking"]]
        self.assertEqual(bloquants, ["Réapplication possible à partir du 12/08/2026"])

    def test_pas_de_charge_utile_interne_dans_l_attribut(self) -> None:
        # Les attributs HA sont recopiés dans chaque état : on ne publie que l'affichable.
        for critere in sensor._public_intervention_attributes(self._payload())["application_constraints"]:
            self.assertEqual(set(critere), {"code", "label", "met", "blocking"})

    def test_critere_sans_libelle_ou_malforme_est_ignore(self) -> None:
        payload = self._payload()
        payload["constraints"] = [{"code": "x", "label": "  ", "met": True}, "pas un dict", None]
        attrs = sensor._public_intervention_attributes(payload)
        # Liste vide → _clean_public_attrs retire la clé plutôt que publier un attribut vide.
        self.assertNotIn("application_constraints", attrs)


class BesoinMmRemonteJusquALEntiteTests(unittest.TestCase):
    """`besoin_mm` doit traverser les QUATRE listes blanches jusqu'à l'écran.

    Le piège documenté du projet : une clé publique doit être déclarée dans le producteur
    de bundle, dans `decision.py`, dans `DecisionResult`, ET dans la liste d'attributs de
    l'entité. Une seule oubliée et la valeur se perd sans erreur — le calcul est juste, rien
    ne s'affiche.
    """

    def test_la_cle_est_declaree_partout(self) -> None:
        import dataclasses
        publiees = sensor.GazonObjectifMmSensor._objective_attrs_keys()
        self.assertIn("besoin_mm", publiees, "absente de la liste d'attributs du capteur Objectif")
        # Les deux COMMUTATEURS de diagnostic : sans eux, impossible de savoir quel modèle
        # pilote ni si les déficits sont mesurés. Une mutation les retirant est passée au vert
        # tant que le test ne regardait que le dict `water_balance`.
        self.assertIn("reserve_from_soil_ledger", publiees)
        self.assertIn("etp_connue", publiees)
        champs = {f.name for f in dataclasses.fields(decision_models.DecisionResult)}
        self.assertIn("besoin_mm", champs, "absente de DecisionResult")

    def test_l_entite_publie_le_besoin_quand_la_dose_est_bloquee(self) -> None:
        result = _make_result()
        object.__setattr__(result, "objectif_arrosage", 0.0)   # bloqué : rien ne sera versé
        object.__setattr__(result, "besoin_mm", 7.8)           # mais le sol réclame 7,8 mm
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data={}, result=result,
                                       last_result=result)
        entite = sensor.GazonObjectifMmSensor(coordinator)
        self.assertEqual(entite.native_value, 0.0)
        self.assertEqual(entite.extra_state_attributes.get("besoin_mm"), 7.8)


class HorodatageArrosageDebutPasFinTests(unittest.TestCase):
    """L'horodatage AFFICHÉ est le début du cycle, pas sa fin.

    Nuit du 04/08/2026, vérifiée sur les vannes :
        Z1 03:45:13 → 04:18:13   Z2 04:18:13 → 04:51:13   Z3 04:51:13 → 05:18:13
    L'intégration annonçait « arrosé à 05:18 » — la FIN. Correction : le cycle est parti
    treize secondes après l'ouverture de la fenêtre (03:45). L'écart faisait croire à 1 h 30 de
    retard au déclenchement, retard qui n'a jamais existé.

    ⚠️ Seul l'AFFICHAGE change. `water.resolve_history_moment` lit `ended_at` en premier et
    garde donc la même référence pour l'espacement (cooldown 24 h).
    """

    @staticmethod
    def _session(**over):
        s = {
            "type": "arrosage",
            "date": "2026-08-04",
            "started_at": "2026-08-04T01:45:13+00:00",
            "ended_at": "2026-08-04T03:18:13+00:00",
            "detected_at": "2026-08-04T03:18:13+00:00",
            "recorded_at": "2026-08-04T03:18:13+00:00",
            "total_mm": 7.7,
        }
        s.update(over)
        return s

    def test_l_affichage_montre_le_debut(self) -> None:
        texte = sensor.GazonDernierArrosageDetecteSensor._session_when_text(self._session())
        self.assertIn("03:45", texte, f"la fin est affichée à la place du début : {texte}")
        self.assertNotIn("05:18", texte)

    def test_une_entree_ANCIENNE_retombe_sur_la_fin(self) -> None:
        """Montée de version : les sessions d'avant n'ont pas de `started_at`."""
        ancienne = self._session()
        del ancienne["started_at"]
        texte = sensor.GazonDernierArrosageDetecteSensor._session_when_text(ancienne)
        self.assertIn("05:18", texte, "une entrée ancienne devient illisible")

    def test_l_espacement_garde_la_reference_de_FIN(self) -> None:
        """Le cooldown 24 h ne doit pas se décaler d'une heure et demie.

        `resolve_history_moment` liste `ended_at` avant `started_at` : le correctif d'affichage
        ne déplace donc pas la référence du calcul.
        """
        moment = water.resolve_history_moment(self._session())
        self.assertEqual(moment.hour, 3, "l'espacement est reparti du début du cycle")
        self.assertEqual(moment.minute, 18)


class NonRequisNeCouvrePasUnBlocageTests(unittest.TestCase):
    """« Non requis » ne doit pas s'afficher quand un garde-fou retient l'eau.

    Mesuré le 31/07/2026 à 10:46:50.742 : état « Non requis », résumé « Aucun arrosage
    nécessaire pour le moment » — et dans ses PROPRES attributs
    `block_reason: garde_fou_hebdomadaire`, `confidence_reasons: ["stress thermique=eleve",
    "blocage=garde_fou_hebdomadaire"]`. L'objectif tombe à 0 PARCE QUE le garde-fou l'annule :
    dire « non requis » revient à annoncer que le gazon n'a besoin de rien alors qu'on lui
    refuse précisément ce dont il a besoin. Le mensonge est l'état, pas le motif.
    """

    def _capteur(self, *, block_reason):
        donnees = {
            "watering_context_state": {"status": "termine"},
            "objectif_mm": 0.0,
            "objective_mm": 0.0,
            "fenetre_optimale": "attendre",
        }
        if block_reason:
            donnees["block_reason"] = block_reason
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(), data=donnees, result=None, history=[], memory={},
        )
        return sensor.GazonProchainArrosageSensor(coordinator)

    def test_sans_blocage_l_etat_reste_non_requis(self) -> None:
        """PRÉMISSE : le comportement légitime ne change pas."""
        self.assertEqual(self._capteur(block_reason=None).native_value, "Non requis")

    def test_avec_un_blocage_l_etat_ne_ment_plus(self) -> None:
        etat = self._capteur(block_reason="garde_fou_hebdomadaire").native_value
        self.assertNotEqual(
            etat, "Non requis",
            "« Non requis » affiché alors qu'un garde-fou retient l'eau",
        )
        self.assertEqual(etat, "Retenu")


class UnGardeFouSansObjetNEstPasUnBlocageTests(unittest.TestCase):
    """⚠️ LE MATIN DU 11/09/2026, et le défaut qu'il a montré sur QUATRE surfaces.

    L'arrosage de l'aube vient de remplir la réserve à 12/12. La garde « un arrosage par
    jour » (`cooldown_24h`) reste armée — c'est voulu. Et pourtant, avec `besoin_mm: 0`
    publié à côté :

        prochain_arrosage   « Bloqué » · « Attendre des conditions favorables »
        fenetre_optimale    « Arrosage bloqué: Déjà arrosé aujourd'hui »
        assistant           « attente_conditions » — le hero de la carte
        signal_irrigation   « Arrosage bloqué par conditions : Déjà arrosé aujourd'hui »

    Rien n'était demandé, donc rien n'était retenu. Annoncer un blocage laissait croire qu'on
    refusait de l'eau au gazon, juste après l'avoir arrosé.

    ⚠️ ET CE N'EST PAS LE CAS DU 31/07 (voir `NonRequisNeCouvrePasUnBlocageTests`). Ce jour-là
    la garde HEBDOMADAIRE retenait une eau dont le gazon avait BESOIN : « Retenu » y est la
    vérité, et elle doit le rester. Les deux défauts ne diffèrent que par un nombre,
    `besoin_mm`, et ces tests épinglent les deux côtés pour qu'on ne les confonde plus.

    ⚠️ Ici on NE stubbe PAS `_contextual_watering_state` : c'est lui qu'on corrige. Les tests
    voisins le court-circuitent pour tester la présentation, ils ne pouvaient donc pas voir ça.
    """

    def _donnees(self, *, besoin_mm, post_status="non_requis", application_block=False):
        donnees = {
            "type_arrosage": "bloque",
            "block_reason": "cooldown_24h",
            "objectif_mm": 0.0,
            "objective_mm": 0.0,
            "fenetre_optimale": "attendre",
            "watering_cause": "hydrique",
            "application_post_watering_status": post_status,
            "application_block_active": application_block,
        }
        if besoin_mm is not None:
            donnees["besoin_mm"] = besoin_mm
        return donnees

    def _capteur(self, classe, **kw):
        coordinator = _FakeCoordinator(
            entry=_FakeEntry(), data=self._donnees(**kw), result=None, history=[], memory={},
        )
        return classe(coordinator)

    # ---- PRÉMISSE : le montage atteint bien le chemin du blocage -------------------------
    def test_premisse_avec_un_vrai_besoin_c_est_bien_bloque(self) -> None:
        """Sans ce test, les suivants pourraient passer au vert sur un montage qui n'atteint
        jamais la branche `bloque` — le faux vert commis deux fois sur ce projet."""
        capteur = self._capteur(sensor.GazonProchainArrosageSensor, besoin_mm=3.0)
        self.assertEqual(capteur.native_value, "Bloqué")

    # ---- LE MATIN DU 11/09 ---------------------------------------------------------------
    def test_prochain_arrosage_dit_NON_REQUIS_quand_rien_n_est_demande(self) -> None:
        capteur = self._capteur(sensor.GazonProchainArrosageSensor, besoin_mm=0.0)
        self.assertEqual(capteur.native_value, "Non requis",
                         "la garde journalière s'affiche « Bloqué » sur une réserve pleine")
        resume = str(capteur.extra_state_attributes.get("summary") or "")
        # ⚠️ Le premier jet ne cherchait que « bloqué » — et le résumé disait « Arrosage retenu:
        # Déjà arrosé aujourd'hui » sous un état « Non requis ». Relevé sur l'installation après
        # déploiement. On exige désormais la phrase exacte, pas l'absence d'un mot.
        self.assertEqual(resume, "Aucun arrosage nécessaire pour le moment",
                         f"le résumé contredit l'état « Non requis » : {resume!r}")

    def test_l_etat_et_le_resume_ne_se_contredisent_JAMAIS(self) -> None:
        """Un état et son résumé racontent la même chose, dans les deux sens."""
        for besoin, etat_attendu, mot_attendu in ((0.0, "Non requis", "aucun arrosage"),
                                                   (4.0, "Bloqué", "bloqué")):
            with self.subTest(besoin=besoin):
                capteur = self._capteur(sensor.GazonProchainArrosageSensor, besoin_mm=besoin)
                self.assertEqual(capteur.native_value, etat_attendu)
                resume = str(capteur.extra_state_attributes.get("summary") or "").lower()
                self.assertIn(mot_attendu, resume, f"état {etat_attendu!r}, résumé {resume!r}")

    def test_la_fenetre_optimale_ne_raconte_plus_un_blocage(self) -> None:
        capteur = self._capteur(sensor.GazonFenetreOptimaleSensor, besoin_mm=0.0)
        etat = capteur._contextual_watering_state() or {}
        self.assertNotEqual(etat.get("status"), "bloque")
        self.assertNotIn("bloqué", str(etat.get("summary") or "").lower())

    def test_le_signal_d_irrigation_ne_dit_plus_bloque(self) -> None:
        capteur = self._capteur(binary_sensor.GazonSignalIrrigationBinarySensor, besoin_mm=0.0)
        self.assertNotEqual(
            binary_sensor._irrigation_reason_kind(capteur),
            binary_sensor.IRRIGATION_REASON_KIND_BLOCKED_DUE_TO_CONDITIONS,
            "signal_irrigation annonce « bloqué par conditions » sans rien retenir",
        )

    # ---- CE QUI DOIT RESTER BLOQUÉ -------------------------------------------------------
    def test_la_meme_garde_avec_un_VRAI_besoin_reste_bloquee(self) -> None:
        """Arrosé ce matin, et le sol a de nouveau soif cet après-midi : la garde retient
        bien de l'eau, et elle doit le dire."""
        for classe in (sensor.GazonProchainArrosageSensor,):
            with self.subTest(classe=classe.__name__):
                self.assertEqual(self._capteur(classe, besoin_mm=4.0).native_value, "Bloqué")
        signal = self._capteur(binary_sensor.GazonSignalIrrigationBinarySensor, besoin_mm=4.0)
        self.assertNotEqual(binary_sensor._irrigation_reason_kind(signal),
                            binary_sensor.IRRIGATION_REASON_KIND_NO_NEED)

    def test_le_31_07_reste_RETENU_etat_et_resume(self) -> None:
        """Garde hebdomadaire qui retient une eau NÉCESSAIRE : « Retenu » est la vérité, et
        doit le rester partout — c'est le défaut inverse, corrigé le 31/07/2026."""
        donnees = {
            "watering_context_state": {"status": "termine"},
            "objectif_mm": 0.0, "objective_mm": 0.0, "fenetre_optimale": "attendre",
            "block_reason": "garde_fou_hebdomadaire", "besoin_mm": 5.0,
        }
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data=donnees, result=None,
                                       history=[], memory={})
        capteur = sensor.GazonProchainArrosageSensor(coordinator)
        capteur._contextual_watering_state = lambda: {"status": "termine"}
        self.assertEqual(capteur.native_value, "Retenu")
        self.assertIn("retenu", str(capteur.extra_state_attributes.get("summary") or "").lower())

    def test_un_besoin_INCONNU_ne_desarme_rien(self) -> None:
        """⚠️ ABSENCE ≠ ZÉRO. Ne pas savoir n'autorise pas à conclure que tout va bien."""
        capteur = self._capteur(sensor.GazonProchainArrosageSensor, besoin_mm=None)
        self.assertEqual(capteur.native_value, "Bloqué")

    def test_un_blocage_POST_APPLICATION_n_est_jamais_masque(self) -> None:
        """⚠️ Un produit épandu attend son eau : c'est une ACTIVATION, pas un déficit hydrique,
        et `besoin_mm` peut valoir 0 pendant qu'un engrais attend sur le feuillage."""
        for kw in ({"post_status": "bloque"}, {"application_block": True}):
            with self.subTest(**kw):
                capteur = self._capteur(sensor.GazonProchainArrosageSensor, besoin_mm=0.0, **kw)
                self.assertEqual(capteur.native_value, "Bloqué",
                                 "un blocage post-application a été masqué")


class LesCapteursTexteNeDisentPlusBloqueTests(unittest.TestCase):
    """⚠️ SIXIÈME COPIE, trouvée sur l'installation APRÈS le déploiement de la 0.85.0.

    `action_recommandee` et `conseil_principal` affichaient encore « Arrosage bloqué par
    conditions: Déjà arrosé aujourd'hui. » — alors que les quatre états étaient corrigés. Ils
    passent par `_irrigation_blocked_due_to_conditions_summary`, dont la seconde moitié
    recalculait l'ancienne règle depuis le motif brut dès que l'assistant ne disait plus
    « bloqué ». Le premier relevé n'avait vérifié en direct que cinq entités sur sept.
    """

    def _entite(self, besoin_mm, post_status="non_requis"):
        donnees = {
            "type_arrosage": "bloque", "block_reason": "cooldown_24h",
            "objectif_mm": 0.0, "objective_mm": 0.0, "fenetre_optimale": "attendre",
            "watering_cause": "hydrique", "application_post_watering_status": post_status,
            "arrosage_recommande": False,
        }
        if besoin_mm is not None:
            donnees["besoin_mm"] = besoin_mm
        coordinator = _FakeCoordinator(entry=_FakeEntry(), data=donnees, result=None,
                                       history=[], memory={})
        return sensor.GazonProchainArrosageSensor(coordinator)

    def test_sans_besoin_aucun_texte_bloque(self) -> None:
        self.assertIsNone(
            sensor._irrigation_blocked_due_to_conditions_summary(self._entite(0.0)),
            "le texte « bloqué par conditions » survit à une réserve pleine",
        )

    def test_avec_un_vrai_besoin_le_texte_reste(self) -> None:
        texte = sensor._irrigation_blocked_due_to_conditions_summary(self._entite(4.0))
        self.assertIn("bloqué", str(texte or "").lower())

    def test_post_application_jamais_masque(self) -> None:
        texte = sensor._irrigation_blocked_due_to_conditions_summary(
            self._entite(0.0, post_status="bloque")
        )
        self.assertIn("bloqué", str(texte or "").lower())


class BlocageSansObjetDefinitionTests(unittest.TestCase):
    """La définition unique, prise seule."""

    def setUp(self) -> None:
        self.f = sensor.blocage_sans_objet

    def test_besoin_nul_et_rien_en_attente(self) -> None:
        self.assertTrue(self.f(0.0))
        self.assertTrue(self.f(0))

    def test_un_vrai_besoin(self) -> None:
        self.assertFalse(self.f(0.1))

    def test_absence_de_mesure(self) -> None:
        for vide in (None, "", "0", True):
            with self.subTest(valeur=vide):
                self.assertFalse(self.f(vide), f"{vide!r} a été lu comme un besoin nul")

    def test_tout_etat_post_application_actif_protege_le_blocage(self) -> None:
        for statut in ("bloque", "en_attente", "autorise", "BLOQUE "):
            with self.subTest(statut=statut):
                self.assertFalse(self.f(0.0, application_post_watering_status=statut))
        self.assertFalse(self.f(0.0, application_block_active=True))
        self.assertFalse(self.f(0.0, application_post_watering_pending=True))

    def test_les_statuts_post_application_TERMINES_ne_protegent_rien(self) -> None:
        for statut in ("termine", "non_requis", "indisponible", "", None):
            with self.subTest(statut=statut):
                self.assertTrue(self.f(0.0, application_post_watering_status=statut))


# ─── Traduction des états codés (0.86.0) ────────────────────────────────────────────────
# Onze capteurs publiaient des codes (`aucune_action`, `a_surveiller`, `modere`) que Home
# Assistant affichait tels quels, tirets bas compris (question posée le 11/09/2026).
# L'état publié NE CHANGE PAS — les automatisations et la carte lisent toujours le code ;
# c'est le frontend qui le traduit, en cherchant
#     component.<intégration>.entity.sensor.<translation_key>.state.<état>
# et en retombant sur le code brut s'il ne trouve rien. Pas de `SensorDeviceClass.ENUM` :
# avec lui, un état absent de la liste lève `ValueError` et l'entité cesse de se mettre à
# jour — une valeur oubliée coûterait le capteur au lieu d'un libellé.
#
# Ces tests suivent la VALEUR : vrai capteur, vraie valeur publiée, résolue dans le fichier
# de traduction exactement comme le fait le frontend. Un test sur le seul texte des fichiers
# prouverait qu'une clé existe, pas qu'un capteur la publie (cf. « déclarer n'est pas câbler »).

import ast as _ast
import dataclasses as _dataclasses
import json as _json

_TRADUCTIONS_DIR = PACKAGE_DIR / "translations"
_LANGUES = ("fr", "en", "de", "es", "nl")


def _etats_traduits(cle: str, langue: str = "fr") -> dict[str, str]:
    data = _json.loads((_TRADUCTIONS_DIR / f"{langue}.json").read_text(encoding="utf-8"))
    return data["entity"]["sensor"][cle]["state"]


def _coordinateur(data=None, result=None, memory=None):
    return _FakeCoordinator(
        entry=_FakeEntry(), data=data or {}, result=result, history=[], memory=memory or {}
    )


def _litteraux_affectes(chemin: Path, nom: str) -> set[str]:
    """Toute chaîne littérale donnée à `nom` : `nom="x"`, `nom = "x"`, `"nom": "x"`."""
    arbre = _ast.parse(chemin.read_text(encoding="utf-8"))
    trouves: set[str] = set()

    def chaines(noeud) -> set[str]:
        # `x = "a" if cond else "b"` : les deux branches comptent.
        if isinstance(noeud, _ast.Constant) and isinstance(noeud.value, str):
            return {noeud.value}
        if isinstance(noeud, _ast.IfExp):
            return chaines(noeud.body) | chaines(noeud.orelse)
        return set()

    for noeud in _ast.walk(arbre):
        if isinstance(noeud, _ast.keyword) and noeud.arg == nom:
            trouves |= chaines(noeud.value)
        elif isinstance(noeud, _ast.Assign):
            if any(isinstance(c, _ast.Name) and c.id == nom for c in noeud.targets):
                trouves |= chaines(noeud.value)
        elif isinstance(noeud, _ast.Dict):
            for k, v in zip(noeud.keys, noeud.values):
                if isinstance(k, _ast.Constant) and k.value == nom:
                    trouves |= chaines(v)
    return trouves


class LesEtatsCodesSontTraduitsTests(unittest.TestCase):
    def publie(self, entite, contexte: str = "") -> str:
        """Valeur publiée par le vrai capteur, après avoir vérifié qu'elle se traduit partout."""
        cle = type(entite)._attr_translation_key
        etat = entite.native_value
        self.assertIsInstance(etat, str, f"{type(entite).__name__} {contexte}")
        for langue in _LANGUES:
            libelle = _etats_traduits(cle, langue).get(etat)
            self.assertTrue(
                libelle,
                f"{type(entite).__name__} publie « {etat} » ({contexte}) : aucun libellé en {langue}",
            )
        return etat

    def test_la_traduction_ne_renomme_aucune_entite(self) -> None:
        # Avec `has_entity_name`, une clé de traduction SANS `_attr_name` ferait prendre à HA
        # le nom du fichier de traduction — or ces blocs n'ont pas de `name`.
        traduits = [
            c for c in vars(sensor).values()
            if isinstance(c, type) and c.__module__ == sensor.__name__
            and "_attr_translation_key" in vars(c)
        ]
        self.assertEqual(len(traduits), 11)
        for classe in traduits:
            with self.subTest(classe=classe.__name__):
                self.assertIn("_attr_name", vars(classe))

    def test_aucun_libelle_orphelin(self) -> None:
        # Chaque bloc traduit est porté par au moins un capteur (sinon : clé morte).
        utilisees = {
            vars(c)["_attr_translation_key"] for c in vars(sensor).values()
            if isinstance(c, type) and "_attr_translation_key" in vars(c)
        }
        for langue in _LANGUES:
            blocs = _json.loads((_TRADUCTIONS_DIR / f"{langue}.json").read_text(encoding="utf-8"))
            with self.subTest(langue=langue):
                self.assertEqual(set(blocs["entity"]["sensor"]), utilisees)

    def test_etat_de_tonte(self) -> None:
        vus = set()
        for valeur in (*decision_models.POSSIBLE_TONTE_STATUT_VALUES, "valeur_inconnue"):
            with self.subTest(tonte_statut=valeur):
                result = _dataclasses.replace(_make_result(), tonte_statut=valeur)
                vus.add(self.publie(sensor.GazonTonteEtatSensor(_coordinateur(result.to_snapshot(), result)), valeur))
        self.assertEqual(vus, set(decision_models.POSSIBLE_TONTE_STATUT_VALUES))

    def test_les_deux_fenetres_optimales(self) -> None:
        for classe in (sensor.GazonFenetreOptimaleSensor, sensor.GazonProchaineFenetreOptimaleSensor):
            vus = set()
            for valeur in (*decision_models.POSSIBLE_FENETRE_OPTIMALE_VALUES, "valeur_inconnue"):
                with self.subTest(fenetre=valeur, classe=classe.__name__):
                    result = _dataclasses.replace(_make_result(), fenetre_optimale=valeur)
                    vus.add(self.publie(classe(_coordinateur(result.to_snapshot(), result)), valeur))
            self.assertEqual(vus, set(decision_models.POSSIBLE_FENETRE_OPTIMALE_VALUES), classe.__name__)

    def test_niveau_d_action(self) -> None:
        vus = set()
        for valeur in (*decision_models.POSSIBLE_NIVEAU_ACTION_VALUES, "valeur_inconnue"):
            for action, statut in (("none", "no_need"), ("tonte", "action_required"), ("tonte", "blocked")):
                with self.subTest(niveau=valeur, action=action, statut=statut):
                    result = _dataclasses.replace(_make_result(), niveau_action=valeur)
                    data = result.to_snapshot()
                    data["assistant"] = {"action": action, "status": statut}
                    vus.add(self.publie(sensor.GazonNiveauActionSensor(_coordinateur(data, result)), valeur))
        self.assertEqual(vus, set(decision_models.POSSIBLE_NIVEAU_ACTION_VALUES))

    def test_risque_gazon_tous_les_niveaux_que_le_moteur_ecrit(self) -> None:
        niveaux = _litteraux_affectes(PACKAGE_DIR / "guidance.py", "risque_gazon")
        self.assertEqual(niveaux, {"faible", "modere", "eleve"}, "nouveau niveau de risque : le traduire")
        for niveau in niveaux:
            with self.subTest(risque=niveau):
                result = _dataclasses.replace(_make_result(), risque_gazon=niveau)
                entite = sensor.GazonRisqueGazonSensor(_coordinateur(result.to_snapshot(), result))
                self.assertEqual(self.publie(entite, niveau), niveau)

    def test_etat_hydrique_sur_toute_la_plage(self) -> None:
        vus = set()
        for pourmille in range(0, 1501, 5):
            ratio = pourmille / 1000
            with self.subTest(depletion_ratio=ratio):
                entite = sensor.GazonEtatHydriqueSensor(_coordinateur({"depletion_ratio": ratio}))
                vus.add(self.publie(entite, f"ratio {ratio}"))
        # Le capteur lui-même doit parcourir les quatre états : un chemin annexe qui les
        # fournirait ne prouverait rien sur ce que l'entité publie.
        self.assertEqual(vus, set(_etats_traduits("etat_hydrique")))
        # Le second chemin (réserve / réserve utile) ne produit pas d'autre état.
        cles = set(_etats_traduits("etat_hydrique"))
        for actuelle in range(0, 13):
            self.assertIn(sensor._hydric_state_from_reserve_ratio(actuelle, 12.0), cles)

    def test_assistant_toutes_les_actions_du_moteur(self) -> None:
        actions = _litteraux_affectes(PACKAGE_DIR / "assistant.py", "action")
        self.assertEqual(actions, {"none", "arrosage", "tonte", "traitement"}, "nouvelle action : la traduire")
        vus = set()
        for action in actions:
            for statut in ("no_need", "action_required", "blocked", "blocked_due_to_conditions"):
                with self.subTest(action=action, statut=statut):
                    entite = sensor.GazonAssistantSensor(
                        _coordinateur({"assistant": {"action": action, "status": statut}})
                    )
                    vus.add(self.publie(entite, f"{action}/{statut}"))
        self.assertEqual(vus, set(_etats_traduits("assistant")))

    def test_derniere_execution_par_le_normaliseur_de_la_memoire(self) -> None:
        # `record_user_action` passe TOUT enregistrement par ce normaliseur : ce qu'il laisse
        # passer est exactement ce que le capteur peut publier.
        memory_mod = __import__("custom_components.gazon_intelligent.memory", fromlist=["USER_ACTION_STATES"])
        vus = set()
        for etat in (*memory_mod.USER_ACTION_STATES, "OK ", "erreur", "none", "", None):
            with self.subTest(etat=etat):
                resume = memory_mod._normalize_user_action_summary({"state": etat, "action": "Arroser maintenant"})
                entite = sensor.GazonDerniereActionUtilisateurSensor(
                    _coordinateur(memory={"derniere_action_utilisateur": resume})
                )
                vus.add(self.publie(entite, repr(etat)))
        vus.add(self.publie(sensor.GazonDerniereActionUtilisateurSensor(_coordinateur()), "mémoire vide"))
        self.assertEqual(vus, set(_etats_traduits("derniere_execution")))

    def test_les_deux_capteurs_d_intervention_reprennent_les_titres_du_moteur(self) -> None:
        ir = __import__("custom_components.gazon_intelligent.intervention_recommendation",
                        fromlist=["_state_metadata"])
        traduits = _etats_traduits("intervention_statut")
        for statut in ("recommended", "preparation", "blocked"):
            with self.subTest(statut=statut):
                # Même mot à l'écran que dans le badge de la carte : une seule formulation.
                self.assertEqual(traduits[statut], ir._state_metadata(statut)["title"])
        # `unavailable` n'est pas traduisible : HA le lit comme « entité indisponible ».
        for classe in (sensor.GazonInterventionRecommendationSensor, sensor.GazonDebugInterventionSensor):
            vus = set()
            for statut in ("recommended", "preparation", "possible", "blocked"):
                with self.subTest(statut=statut, classe=classe.__name__):
                    data = {"intervention_recommendation": {"status": statut, "ui": {}}}
                    vus.add(self.publie(classe(_coordinateur(data)), statut))
            self.assertEqual(vus, {"recommended", "preparation", "blocked"}, classe.__name__)

    def test_prochain_blocage_suit_la_table_unique_des_motifs(self) -> None:
        const = __import__("custom_components.gazon_intelligent.const", fromlist=["BLOCK_REASON_DISPLAY_LABELS"])
        traduits = _etats_traduits("prochain_blocage")
        # Le français N'EST PAS une deuxième table : c'est BLOCK_REASON_DISPLAY_LABELS, mot pour mot.
        self.assertEqual(
            {k: v for k, v in traduits.items() if k != "aucun"}, const.BLOCK_REASON_DISPLAY_LABELS
        )
        for motif in (*const.BLOCK_REASON_DISPLAY_LABELS, None):
            with self.subTest(motif=motif):
                result = _dataclasses.replace(
                    _make_result(), objectif_arrosage=1.5, arrosage_recommande=True
                )
                data = result.to_snapshot()
                data["block_reason"] = motif
                entite = sensor.GazonProchainBlocageAttenduSensor(_coordinateur(data))
                self.assertEqual(self.publie(entite, str(motif)), motif or "aucun")


class LeMotifDeHauteurAtteintLeCapteurTests(unittest.TestCase):
    """0.87.0 — `hauteur_tonte_motif` suivi du moteur jusqu'à l'attribut du capteur.

    Quatre points de passage : clés du bundle de tonte, recopie dans `decision.py`, liste
    blanche du coordinateur, liste d'attributs du capteur. Oublier l'un d'eux publie `None`
    en silence — le défaut n°1 du projet (« déclarer n'est pas câbler »).
    """

    def test_la_valeur_traverse_toute_la_chaine(self) -> None:
        decision_mod = __import__("custom_components.gazon_intelligent.decision", fromlist=["build_decision_snapshot"])
        snapshot = decision_mod.build_decision_snapshot(
            history=[], today=date(2026, 9, 11), hour_of_day=10, temperature=21.8,
            forecast_temperature_today=23.7, pluie_24h=0, pluie_demain=0, humidite=54,
            type_sol="limoneux", etp_capteur=5.7,
            soil_balance={"reserve_mm": 11.5, "reserve_max_mm": 24.0},
        )
        motif = snapshot.get("hauteur_tonte_motif")
        self.assertEqual(motif, "Septembre : base 4,0 cm (hauteur de pousse).")

        # La recopie RÉELLE du coordinateur : le contenu du tuple, lu tel qu'il est dans le code
        # (le module ne s'importe pas sous ces stubs), puis la boucle qu'il exécute.
        import ast as _ast_local
        arbre = _ast_local.parse((PACKAGE_DIR / "coordinator.py").read_text(encoding="utf-8"))
        cles = next(
            _ast_local.literal_eval(n.value) for n in _ast_local.walk(arbre)
            if isinstance(n, _ast_local.AnnAssign) and getattr(n.target, "id", "") == "_COORDINATOR_SNAPSHOT_KEYS"
        )
        recopie = {cle: snapshot.get(cle) for cle in cles}

        coord = _FakeCoordinator(entry=_FakeEntry(), data=recopie, history=[], memory={})
        entite = sensor.GazonHauteurTonteSensor(coord)
        self.assertEqual(entite.native_value, 4.0)
        self.assertEqual((entite.extra_state_attributes or {}).get("hauteur_tonte_motif"), motif)
        # Les deux autres entités qui publient la hauteur conseillée ET son libellé de garde-fou
        # doivent publier aussi son motif (revue de la 0.87.0 : la valeur sans son pourquoi).
        for autre in (sensor.GazonTonteEtatSensor(coord), binary_sensor.GazonTonteAutoriseeBinarySensor(coord)):
            with self.subTest(entite=type(autre).__name__):
                attrs = autre.extra_state_attributes or {}
                self.assertEqual(attrs.get("hauteur_tonte_recommandee_cm"), 4.0)
                self.assertEqual(attrs.get("hauteur_tonte_motif"), motif)


class LeSuiviDesPlantulesAtteintLeCapteurTests(unittest.TestCase):
    """16/09/2026 — le suivi des plantules (Semis et Sursemis), du moteur jusqu'au capteur de
    hauteur conseillée. Mêmes quatre points de passage que le motif : bundle de tonte, recopie de
    `decision.py`, liste blanche du coordinateur, attributs du capteur."""

    CLES = (
        "semis_mode", "semis_age_jours", "plantules_levee_date",
        "plantules_hauteur_estimee_cm", "plantules_premiere_coupe_date", "plantules_coupes",
    )

    def test_les_valeurs_traversent_toute_la_chaine(self) -> None:
        decision_mod = __import__("custom_components.gazon_intelligent.decision", fromlist=["build_decision_snapshot"])
        snapshot = decision_mod.build_decision_snapshot(
            history=[
                {"type": "Sursemis", "date": "2026-09-16"},
                {"type": "tonte", "date": "2026-10-08"},
            ],
            today=date(2026, 10, 9), hour_of_day=11, temperature=17.0,
            forecast_temperature_today=17.0, pluie_24h=0, pluie_demain=0, humidite=60,
            type_sol="limoneux", etp_capteur=2.0,
            soil_balance={"reserve_mm": 11.5, "reserve_max_mm": 24.0},
        )
        attendu = {
            "semis_mode": "Sursemis",
            "semis_age_jours": 23,
            "plantules_levee_date": "2026-09-23",
            # Tonte fictive du 08/10 (J+22), hauteur non enregistrée : les plantules sont ramenées à la
            # lame du sursemis (4,0 cm), puis 1 jour de pousse à 0,4 cm. L'ancien 6,4 ignorait la coupe.
            "plantules_hauteur_estimee_cm": 4.4,
            "plantules_premiere_coupe_date": "2026-10-08",
            "plantules_coupes": 1,
        }
        self.assertEqual({cle: snapshot.get(cle) for cle in self.CLES}, attendu)

        import ast as _ast_local
        arbre = _ast_local.parse((PACKAGE_DIR / "coordinator.py").read_text(encoding="utf-8"))
        cles = next(
            _ast_local.literal_eval(n.value) for n in _ast_local.walk(arbre)
            if isinstance(n, _ast_local.AnnAssign) and getattr(n.target, "id", "") == "_COORDINATOR_SNAPSHOT_KEYS"
        )
        recopie = {cle: snapshot.get(cle) for cle in cles}

        coord = _FakeCoordinator(entry=_FakeEntry(), data=recopie, history=[], memory={})
        attrs = sensor.GazonHauteurTonteSensor(coord).extra_state_attributes or {}
        self.assertEqual({cle: attrs.get(cle) for cle in self.CLES}, attendu)


class LaBorneDApplicationAtteintLeCapteurTests(unittest.TestCase):
    """0.88.0 — `application_en_cours` suivi du moteur jusqu'au capteur « Fenêtre optimale ».

    Borner la décision seule laissait le capteur afficher « Bloqué : type d'application inconnu »
    À VIE pendant que la décision arrosait (revue du 11/09/2026) : correctif à moitié.
    """

    def _capteur(self, jour: date):
        import ast as _ast_local
        decision_mod = __import__("custom_components.gazon_intelligent.decision", fromlist=["build_decision_snapshot"])
        snapshot = decision_mod.build_decision_snapshot(
            history=[{"type": "Fertilisation", "date": "2026-03-10", "produit": "Engrais X", "application_type": "granule"}],
            today=jour, hour_of_day=10, temperature=20.0, forecast_temperature_today=21.0, pluie_24h=0,
            pluie_demain=0, humidite=55, type_sol="limoneux", etp_capteur=4.0,
            soil_balance={"reserve_mm": 4.0, "reserve_max_mm": 24.0},
        )
        arbre = _ast_local.parse((PACKAGE_DIR / "coordinator.py").read_text(encoding="utf-8"))
        cles = next(
            _ast_local.literal_eval(n.value) for n in _ast_local.walk(arbre)
            if isinstance(n, _ast_local.AnnAssign) and getattr(n.target, "id", "") == "_COORDINATOR_SNAPSHOT_KEYS"
        )
        recopie = {cle: snapshot.get(cle) for cle in cles}
        coord = _FakeCoordinator(entry=_FakeEntry(), data=recopie, history=[], memory={})
        return snapshot, sensor.GazonFenetreOptimaleSensor(coord).extra_state_attributes or {}

    def test_pendant_l_intervention_le_capteur_dit_bloque(self) -> None:
        snapshot, attrs = self._capteur(date(2026, 3, 10))
        self.assertTrue(snapshot["application_en_cours"])
        self.assertIn("type d'application inconnu", str(attrs.get("summary")))

    def test_apres_l_intervention_le_capteur_et_la_decision_disent_la_meme_chose(self) -> None:
        snapshot, attrs = self._capteur(date(2026, 3, 12))
        self.assertFalse(snapshot["application_en_cours"])
        self.assertTrue(snapshot["arrosage_recommande"], "prémisse : la décision arrose de nouveau")
        self.assertNotIn("type d'application inconnu", str(attrs.get("summary")))


class LaDateDeDerniereTonteAtteintLaCarteTests(unittest.TestCase):
    """0.88.0 — `derniere_tonte_date` suivi jusqu'à l'attribut que lit la carte.

    La carte l'attend depuis sa 0.21.2 pour ne pas reproposer « J'ai tondu » le jour même ; rien
    ne la publiait, et le bouton restait proposé en permanence (contre-revue du 11/09/2026).
    """

    def test_la_valeur_traverse_toute_la_chaine(self) -> None:
        import ast as _ast_local
        decision_mod = __import__("custom_components.gazon_intelligent.decision", fromlist=["build_decision_snapshot"])
        snapshot = decision_mod.build_decision_snapshot(
            history=[{"type": "tonte", "date": "2026-09-11", "hauteur_coupe_mm": 40}],
            today=date(2026, 9, 11), hour_of_day=15, temperature=20.0, forecast_temperature_today=21.0,
            pluie_24h=0, pluie_demain=0, humidite=55, type_sol="limoneux", etp_capteur=3.0,
        )
        self.assertEqual(snapshot.get("derniere_tonte_date"), "2026-09-11")
        arbre = _ast_local.parse((PACKAGE_DIR / "coordinator.py").read_text(encoding="utf-8"))
        cles = next(
            _ast_local.literal_eval(n.value) for n in _ast_local.walk(arbre)
            if isinstance(n, _ast_local.AnnAssign) and getattr(n.target, "id", "") == "_COORDINATOR_SNAPSHOT_KEYS"
        )
        recopie = {cle: snapshot.get(cle) for cle in cles}
        coord = _FakeCoordinator(entry=_FakeEntry(), data=recopie, history=[], memory={})
        attrs = binary_sensor.GazonTonteAutoriseeBinarySensor(coord).extra_state_attributes or {}
        self.assertEqual(attrs.get("derniere_tonte_date"), "2026-09-11")
