import { RANCH_NAMES, state } from "./config.js";
import {
  sbFetch,
  enqueueOfflineAction,
  showToast,
  handleAppError,
} from "./api.js";

const OIL_META = {
  HIDRAULICO: {
    label: "💧 Aceite Hidráulico",
    short: "Hidráulico",
    capField: "litros_aceite_hidraulico",
    typeField: "tipo_aceite_hidraulico",
    defaultSpec: "THF / ISO 46",
  },
  MOTOR: {
    label: "🛢️ Aceite de Motor",
    short: "Motor",
    capField: "litros_aceite_motor",
    typeField: "tipo_aceite_motor",
    defaultSpec: "15W-40",
  },
  TRANSMISION: {
    label: "⚙️ Aceite Transmisión",
    short: "Transmisión",
    capField: "litros_aceite_transmision",
    typeField: "tipo_aceite_transmision",
    defaultSpec: "80W-90 / THF",
  },
  ANTICONGELANTE: {
    label: "❄️ Anticongelante",
    short: "Anticongelante",
    capField: "litros_anticongelante",
    typeField: "tipo_anticongelante",
    defaultSpec: "Refrigerante OAT / 50-50",
  },
};

export function selectOilType(type) {
  state.selectedOilType = OIL_META[type] ? type : "HIDRAULICO";

  document.querySelectorAll(".oil-type-btn").forEach((btn) => {
    const active = btn.dataset.oil === state.selectedOilType;
    const isFullWidth = btn.dataset.oil === "ANTICONGELANTE";

    const sizeClasses = isFullWidth
      ? "w-full py-3.5 px-4 rounded-2xl text-sm"
      : "py-2.5 px-2 rounded-xl text-[11px]";

    const colorClasses = active
      ? "border-2 border-sky-600 bg-sky-50 text-sky-950 font-extrabold shadow-xs"
      : isFullWidth
        ? "border-2 border-stone-200 bg-creamSand text-stone-700 font-extrabold"
        : "border-2 border-stone-200 bg-creamSand text-stone-700 font-bold";

    btn.className = `oil-type-btn ${sizeClasses} ${colorClasses} transition text-center`;
  });

  updateOilTractorSpecHint();
}
export function updateOilTractorSpecHint() {
  const hintBox = document.getElementById("oil-tractor-spec-hint");
  if (!hintBox) return;

  const tr = (state.dbTractors || []).find(
    (t) => t.id_tractor === state.selectedTractorId,
  );
  const meta = OIL_META[state.selectedOilType || "HIDRAULICO"];

  if (!tr) {
    hintBox.textContent = "Selecciona un tractor arriba para ver su capacidad.";
    return;
  }

  const cap = tr[meta.capField];
  const spec = tr[meta.typeField] || meta.defaultSpec;
  hintBox.innerHTML =
    cap && Number(cap) > 0
      ? `Capacidad total ${meta.short}: <strong>${cap} L</strong> (${spec})`
      : `Especificación sugerida ${meta.short}: <strong>${spec}</strong>`;
}

export function setQuickOilLiters(val) {
  const input = document.getElementById("input-oil-liters");
  if (input) input.value = val;
}

export function toggleCustomOilReason() {
  const sel = document.getElementById("select-oil-reason");
  const customInput = document.getElementById("input-custom-oil-reason");
  if (!sel || !customInput) return;

  if (sel.value === "OTRO") {
    customInput.classList.remove("hidden");
    customInput.focus();
  } else {
    customInput.classList.add("hidden");
  }
}

export function openOilConfirmModal() {
  if (!state.currentUser) return;
  if (!state.selectedTractorId) {
    showToast("Selecciona o escanea primero un tractor.", "error");
    return;
  }

  const liters = parseFloat(document.getElementById("input-oil-liters").value);
  if (isNaN(liters) || liters <= 0) {
    showToast("Ingresa una cantidad válida de litros de aceite.", "error");
    return;
  }

  const selReason = document.getElementById("select-oil-reason").value;
  const customReason = document
    .getElementById("input-custom-oil-reason")
    .value.trim();
  const motivo = selReason === "OTRO" ? customReason : selReason;

  if (!motivo) {
    showToast("Especifica el motivo de la carga de aceite.", "error");
    return;
  }

  const horoRaw = document.getElementById("input-oil-horometer").value;
  const horo = horoRaw !== "" ? parseFloat(horoRaw) : null;

  const canChooseRanch =
    state.currentUser.rol === "ADMIN" ||
    state.currentUser.rol === "TECNICO_MNT" ||
    (state.currentUser.rol === "DIESEL" && !state.currentUser.id_rancho);
  const ranchoCarga = canChooseRanch
    ? document.getElementById("select-oil-charge-ranch").value
    : state.currentUser.id_rancho || "EDEN";

  const oilType = state.selectedOilType || "HIDRAULICO";
  const tr = (state.dbTractors || []).find(
    (t) => t.id_tractor === state.selectedTractorId,
  );

  state.pendingOilDraftPayload = {
    id_tractor: state.selectedTractorId,
    id_rancho_carga: ranchoCarga,
    tipo_aceite: oilType,
    litros: liters,
    motivo,
    horometro: !isNaN(horo) && horo !== null ? horo : null,
    id_usuario: state.currentUser.id_usuario,
  };

  document.getElementById("conf-oil-tractor").textContent =
    `#${state.selectedTractorId}${tr ? " · " + tr.modelo : ""}`;
  document.getElementById("conf-oil-type").textContent =
    OIL_META[oilType].label;
  document.getElementById("conf-oil-rancho").textContent =
    RANCH_NAMES[ranchoCarga] || ranchoCarga;
  document.getElementById("conf-oil-liters").textContent =
    `${liters.toFixed(1)} L`;
  document.getElementById("conf-oil-reason").textContent = motivo;
  document.getElementById("conf-oil-horo").textContent =
    state.pendingOilDraftPayload.horometro !== null
      ? `${state.pendingOilDraftPayload.horometro} hrs`
      : "No registrado";

  document.getElementById("modal-confirm-oil").classList.remove("hidden");
}

export function closeOilConfirmModal() {
  document.getElementById("modal-confirm-oil").classList.add("hidden");
}

export async function confirmAndSaveOilLoad(syncFn) {
  const payload = state.pendingOilDraftPayload;
  if (!payload) return;

  const btn = document.getElementById("btn-confirm-oil-final");
  btn.disabled = true;
  btn.textContent = "GUARDANDO...";

  try {
    if (state.isOnline) {
      await sbFetch("cargas_aceite", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(payload),
      });
      if (syncFn) await syncFn(false);
    } else {
      enqueueOfflineAction({ table: "cargas_aceite", payload });
      state.dbOilLogs.unshift({
        ...payload,
        id_carga_aceite: "OFFLINE",
        fecha_hora: new Date().toISOString(),
      });
    }

    closeOilConfirmModal();
    state.pendingOilDraftPayload = null;
    document.getElementById("input-oil-liters").value = "";
    document.getElementById("input-oil-horometer").value = "";
    document.getElementById("input-custom-oil-reason").value = "";
    document.getElementById("select-oil-reason").selectedIndex = 0;
    toggleCustomOilReason();

    showToast(
      `✔ ${payload.litros} L de ${OIL_META[payload.tipo_aceite].short} registrados en #${payload.id_tractor}.`,
      "success",
    );
  } catch (err) {
    handleAppError("Registro de aceite", err);
  } finally {
    btn.disabled = false;
    btn.textContent = "✔ Sí, Guardar";
  }
}
