import { RANCH_NAMES, CATALOGO_ACTIVIDADES, state } from "./config.js";
import {
  sbFetch,
  enqueueOfflineAction,
  showToast,
  handleAppError,
} from "./api.js";
import {
  evaluatePreventiveStatus,
  renderPreventiveSemaphores,
} from "./qr-fleet.js";
import { sendTicketWhatsAppAlert } from "./maintenance.js";

let isSavingFuel = false;
let lastAppliedContextTractorId = null;

const SERVICIO_DETALLE_MECANICO = {
  300: "*300 hrs:* Cambio de aceite y filtro de motor",
  500: "*500 hrs:* Cambio de filtro de diésel primario y filtro de aire",
  1000: "*1,000 hrs:* Cambio de aceite y filtro hidráulico, filtro de diésel secundario y filtro de aire",
};

const SERVICIO_DETALLE_PLANO = {
  300: "300 hrs: Cambio de aceite y filtro de motor",
  500: "500 hrs: Cambio de filtro de diésel primario y filtro de aire",
  1000: "1,000 hrs: Cambio de aceite y filtro hidráulico, filtro de diésel secundario y filtro de aire",
};

function canChooseChargeRanch() {
  if (!state.currentUser) return false;
  return (
    state.currentUser.rol === "ADMIN" ||
    (state.currentUser.rol === "DIESEL" && !state.currentUser.id_rancho)
  );
}

function requiresInternalService(tractorId) {
  if (!tractorId) return true;
  const targetId = String(tractorId).trim().toUpperCase();
  const tr = (state.dbTractors || []).find(
    (t) =>
      t.id_tractor && String(t.id_tractor).trim().toUpperCase() === targetId,
  );
  // Estricto !== false para no afectar unidades que aún no tengan este campo en caché
  return !tr || tr.aplica_servicio_interno !== false;
}

function updateOperatorsDatalist() {
  const dl = document.getElementById("operators-datalist");
  if (!dl) return;

  const uniqueOps = [
    ...new Set(
      (state.dbFuelLogs || [])
        .map((l) => (l.operador || "").trim().replace(/\s+/g, " "))
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b, "es"));

  dl.innerHTML = "";
  uniqueOps.forEach((name) => {
    const opt = document.createElement("option");
    opt.value = name;
    dl.appendChild(opt);
  });
}

export function getTractorLastTelemetry(tractorId) {
  const logs = (state.dbFuelLogs || []).filter(
    (l) => l.id_tractor === tractorId,
  );
  const lastLogWithHoro = logs.find(
    (l) =>
      l.horometro !== null &&
      l.horometro !== undefined &&
      !isNaN(parseFloat(l.horometro)),
  );
  const lastLogWithAct = logs.find(
    (l) => l.actividad && l.actividad.trim() !== "",
  );
  const lastLogWithOp = logs.find(
    (l) => l.operador && l.operador.trim() !== "",
  );

  return {
    lastHorometer: lastLogWithHoro ? parseFloat(lastLogWithHoro.horometro) : null,
    lastActivity: lastLogWithAct ? lastLogWithAct.actividad : null,
    lastOperator: lastLogWithOp
      ? lastLogWithOp.operador.trim().replace(/\s+/g, " ")
      : null,
  };
}

export function applySmartTractorContext(
  tractorId,
  forceActivityReset = false,
) {
  if (!tractorId) return;
  const { lastHorometer, lastActivity, lastOperator } =
    getTractorLastTelemetry(tractorId);

  const horoHint = document.getElementById("ui-last-horometer-hint");
  const horoInput = document.getElementById("input-horometer");
  if (horoHint) {
    horoHint.textContent =
      lastHorometer !== null
        ? `Último: ${lastHorometer} hrs`
        : "Sin horómetro previo";
  }
  if (horoInput) {
    horoInput.placeholder =
      lastHorometer !== null
        ? `Mayor o igual a ${lastHorometer}`
        : "Ej. 4225.5";
  }

  // Solo precargar/limpiar actividad y operador cuando cambia el tractor o tras guardar una carga
  const tractorChanged = tractorId !== lastAppliedContextTractorId;
  const opInput = document.getElementById("input-operator");
  const dl = document.getElementById("operators-datalist");

  if (tractorChanged || forceActivityReset) {
    lastAppliedContextTractorId = tractorId;
    updateOperatorsDatalist();

    const selAct = document.getElementById("select-activity");
    const customInput = document.getElementById("input-custom-activity");
    const searchInput = document.getElementById("input-activity-search");

    if (selAct) {
      if (searchInput) searchInput.value = "";
      setAreaFilter("TODAS");

      if (lastActivity) {
        if (Array.from(selAct.options).some((o) => o.value === lastActivity)) {
          selAct.value = lastActivity;
          if (customInput) customInput.value = "";
        } else {
          selAct.value = "OTRO";
          if (customInput) customInput.value = lastActivity;
        }
      } else {
        selAct.selectedIndex = 0;
        if (customInput) customInput.value = "";
      }
      toggleCustomActivity();
    }

    if (opInput) {
      opInput.value = lastOperator || "";
    }
  } else if (
    dl &&
    dl.children.length === 0 &&
    document.activeElement !== opInput
  ) {
    updateOperatorsDatalist();
  }

  const needsInternalService = requiresInternalService(tractorId);
  const pmBox = document.getElementById("preventive-pm-box");
  if (pmBox && !needsInternalService) {
    pmBox.classList.add("hidden");
  }

  const urgentBox = document.getElementById("urgent-ticket-alert");
  const urgentText = document.getElementById("urgent-ticket-text");
  if (urgentBox && urgentText) {
    const urgentTicket = (state.dbTickets || []).find(
      (t) =>
        t.id_tractor === tractorId &&
        t.estatus !== "FINALIZADO" &&
        t.prioridad === "URGENTE",
    );
    if (needsInternalService && urgentTicket) {
      urgentBox.classList.remove("hidden");
      urgentText.textContent = `Ticket #${urgentTicket.id_servicio}: ${urgentTicket.descripcion_falla}`;
    } else {
      urgentBox.classList.add("hidden");
    }
  }
}

export function updateCrossRanchBanner() {
  const alertBox = document.getElementById("cross-ranch-alert");
  const alertText = document.getElementById("cross-ranch-text");
  if (!alertBox) return;

  if (!state.currentUser || !state.selectedTractorId) {
    alertBox.classList.add("hidden");
    return;
  }
  const tr = state.dbTractors.find(
    (t) => t.id_tractor === state.selectedTractorId,
  );
  if (!tr) return;

  const activeChargeRanch = canChooseChargeRanch()
    ? document.getElementById("select-admin-charge-ranch").value
    : state.currentUser.id_rancho;

  if (activeChargeRanch && tr.id_rancho_base !== activeChargeRanch) {
    alertBox.classList.remove("hidden");
    alertText.textContent = `Unidad perteneciente a ${RANCH_NAMES[tr.id_rancho_base]} cargando diésel en bomba de ${RANCH_NAMES[activeChargeRanch]}.`;
  } else {
    alertBox.classList.add("hidden");
  }
}

export function setAreaFilter(areaCode) {
  state.selectedAreaFilter = areaCode;
  document.querySelectorAll(".area-chip").forEach((btn) => {
    const active = btn.dataset.area === areaCode;
    btn.className = active
      ? "area-chip shrink-0 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-forest text-white"
      : "area-chip shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold bg-white text-stone-700 border border-stone-300";
  });
  renderFilteredActivities();
}

function normalizeText(str) {
  return (str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function renderFilteredActivities() {
  const sel = document.getElementById("select-activity");
  const searchInput = document.getElementById("input-activity-search");
  const hint = document.getElementById("activity-count-hint");
  if (!sel) return;

  const query = normalizeText(searchInput ? searchInput.value.trim() : "");
  const prevVal = sel.value;

  const filtered = CATALOGO_ACTIVIDADES.filter((item) => {
    const matchArea =
      state.selectedAreaFilter === "TODAS" ||
      item.area === state.selectedAreaFilter;
    const fullText = normalizeText(`${item.id} ${item.tarea} ${item.areaLabel}`);
    const matchQuery = !query || fullText.includes(query);
    return matchArea && matchQuery;
  });

  if (hint) {
    hint.textContent = `${filtered.length} opción${filtered.length === 1 ? "" : "es"}`;
  }

  let html = "";
  if (filtered.length === 0) {
    html = `<option value="">-- Sin coincidencias (usa Otra actividad) --</option>`;
  } else {
    if (filtered.length > 1) {
      html += `<option value="">-- Selecciona tarea (${filtered.length}) --</option>`;
    }
    html += filtered
      .map((item) => {
        const val = `[${item.id}] ${item.tarea} (${item.areaLabel})`;
        const label =
          state.selectedAreaFilter === "TODAS"
            ? `${item.tarea} · [${item.areaLabel}]`
            : `${item.tarea}`;
        return `<option value="${val}">${label}</option>`;
      })
      .join("");
  }

  html += `<option value="OTRO">✏️ Otra actividad (especificar manual)</option>`;
  sel.innerHTML = html;

  if (query && filtered.length === 1) {
    sel.selectedIndex = 0;
  } else if (
    prevVal &&
    Array.from(sel.options).some((o) => o.value === prevVal)
  ) {
    sel.value = prevVal;
  }
  toggleCustomActivity();
}

export function setQuickLiters(val) {
  document.getElementById("input-liters").value = val;
}

export function toggleCustomActivity() {
  const sel = document.getElementById("select-activity").value;
  const customInput = document.getElementById("input-custom-activity");
  customInput.classList.toggle("hidden", sel !== "OTRO");
}

export function openFuelConfirmModal() {
  if (isSavingFuel) return;
  if (!state.selectedTractorId) {
    showToast("Primero selecciona o escanea un tractor válido.", "error");
    return;
  }

  const tr = state.dbTractors.find(
    (t) => t.id_tractor === state.selectedTractorId,
  );
  const { lastHorometer } = getTractorLastTelemetry(state.selectedTractorId);

  const litersInput = document.getElementById("input-liters");
  const liters = parseFloat(litersInput.value);
  if (isNaN(liters) || liters <= 0) {
    showToast("Ingresa los litros suministrados.", "error");
    litersInput.focus();
    return;
  }

  if (tr && tr.capacidad_tanque && liters > parseFloat(tr.capacidad_tanque)) {
    showToast(
      `⛔ Carga bloqueada: #${tr.id_tractor} tiene tanque de ${tr.capacidad_tanque} L. No puedes registrar ${liters} L.`,
      "error",
    );
    litersInput.focus();
    litersInput.select();
    return;
  }

  const actSelect = document.getElementById("select-activity").value;
  const customAct = document
    .getElementById("input-custom-activity")
    .value.trim();
  const actividadFinal = actSelect === "OTRO" ? customAct : actSelect;

  if (!actividadFinal) {
    showToast("Selecciona la actividad que está realizando el tractor.", "error");
    document.getElementById("select-activity").focus();
    return;
  }

  const opInput = document.getElementById("input-operator");
  const operador = opInput ? opInput.value.trim().replace(/\s+/g, " ") : "";

  // Descomenta estas 5 líneas si después quieres hacerlo obligatorio:
  // if (!operador) {
  //   showToast("Escribe o selecciona el nombre del operador.", "error");
  //   if (opInput) opInput.focus();
  //   return;
  // }

  const horoInput = document.getElementById("input-horometer");
  const horoVal = parseFloat(horoInput.value);

  if (!isNaN(horoVal) && lastHorometer !== null && horoVal < lastHorometer) {
    showToast(
      `⛔ Horómetro inválido: Capturaste ${horoVal} hrs, pero el último registro fue ${lastHorometer} hrs.`,
      "error",
    );
    horoInput.focus();
    horoInput.select();
    return;
  }

  const ranchoCarga = canChooseChargeRanch()
    ? document.getElementById("select-admin-charge-ranch").value
    : state.currentUser.id_rancho;

  state.pendingFuelDraftPayload = {
    id_tractor: state.selectedTractorId,
    id_rancho_carga: ranchoCarga,
    litros: liters,
    horometro: isNaN(horoVal) ? null : horoVal,
    actividad: actividadFinal,
    operador: operador || null,
    id_usuario_diesel: state.currentUser.id_usuario,
  };

  document.getElementById("conf-fuel-tractor").textContent =
    `#${state.selectedTractorId} · ${tr ? tr.modelo : ""}`;
  document.getElementById("conf-fuel-rancho").textContent =
    RANCH_NAMES[ranchoCarga] || ranchoCarga;
  document.getElementById("conf-fuel-liters").textContent =
    `${liters.toFixed(1)} L`;
  document.getElementById("conf-fuel-activity").textContent = actividadFinal;

  const confOp = document.getElementById("conf-fuel-operator");
  if (confOp) confOp.textContent = operador || "No especificado";

  document.getElementById("conf-fuel-horo").textContent = isNaN(horoVal)
    ? "No registrado"
    : `${horoVal} hrs`;

  const crossWarn = document.getElementById("conf-fuel-cross-warn");
  if (tr && tr.id_rancho_base !== ranchoCarga) {
    crossWarn.textContent = `🚜 Préstamo cruzado: Unidad de ${RANCH_NAMES[tr.id_rancho_base]} cargando en ${RANCH_NAMES[ranchoCarga]}.`;
    crossWarn.classList.remove("hidden");
  } else {
    crossWarn.classList.add("hidden");
  }

  document.getElementById("modal-confirm-fuel").classList.remove("hidden");
}

export function closeFuelConfirmModal() {
  if (isSavingFuel) return;
  document.getElementById("modal-confirm-fuel").classList.add("hidden");
}

export async function confirmAndSaveFuelLoad(syncFn) {
  if (isSavingFuel || !state.pendingFuelDraftPayload) return;
  isSavingFuel = true;

  const payload = { ...state.pendingFuelDraftPayload };
  state.pendingFuelDraftPayload = null;

  const btn = document.getElementById("btn-confirm-fuel-final");
  btn.disabled = true;
  btn.textContent = "GUARDANDO...";

  try {
    if (state.isOnline) {
      await sbFetch("cargas_diesel", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      document.getElementById("modal-confirm-fuel").classList.add("hidden");
      state.dbFuelLogs.unshift({
        ...payload,
        id_carga: "TEMP",
        fecha_hora: new Date().toISOString(),
      });

      const needsInternalService = requiresInternalService(payload.id_tractor);
      const pmEval = needsInternalService
        ? evaluatePreventiveStatus(payload.id_tractor)
        : null;
      let autoTicketAction = null; // "CREATED" | "UPDATED" | null
      let newlyTriggeredItems = [];

      if (pmEval) {
        const overdueItems = pmEval.items.filter((item) => item.isOverdue);

        if (overdueItems.length > 0) {
          const openAutoTickets = (state.dbTickets || []).filter(
            (t) =>
              t.id_tractor === payload.id_tractor &&
              t.estatus !== "FINALIZADO" &&
              t.descripcion_falla &&
              t.descripcion_falla.includes("[AUTO-PM-"),
          );

          const missingItems = overdueItems.filter((item) => {
            const tagMarker = `[AUTO-PM-${item.code}H]`;
            return !openAutoTickets.some((t) =>
              t.descripcion_falla.includes(tagMarker),
            );
          });

          if (missingItems.length > 0) {
            const codesSet = new Set(overdueItems.map((i) => i.code));
            if (openAutoTickets.length > 0) {
              ["300", "500", "1000"].forEach((code) => {
                if (
                  openAutoTickets[0].descripcion_falla.includes(
                    `[AUTO-PM-${code}H]`,
                  )
                ) {
                  codesSet.add(code);
                }
              });
            }

            const orderedCodes = ["300", "500", "1000"].filter((c) =>
              codesSet.has(c),
            );
            const allTags = orderedCodes
              .map((c) => `[AUTO-PM-${c}H]`)
              .join(" ");
            const horoLabel = Number(pmEval.currentHoro).toLocaleString("es-MX");
            const detailLine = orderedCodes
              .map(
                (c) =>
                  SERVICIO_DETALLE_PLANO[c] ||
                  `${c} hrs: Mantenimiento preventivo`,
              )
              .join(" | ");
            const descripcionUnica = `${allTags} Servicio preventivo (${horoLabel} hrs) — ${detailLine}`;

            newlyTriggeredItems = orderedCodes.map(
              (c) =>
                SERVICIO_DETALLE_MECANICO[c] ||
                `${c} hrs: Mantenimiento preventivo`,
            );

            if (openAutoTickets.length === 0) {
              await sbFetch("servicios_mantenimiento", {
                method: "POST",
                body: JSON.stringify({
                  id_tractor: payload.id_tractor,
                  especialidad: "MECANICO",
                  id_rancho_reporte: payload.id_rancho_carga,
                  prioridad: "URGENTE",
                  descripcion_falla: descripcionUnica,
                  estatus: "PENDIENTE",
                  id_usuario_solicita: state.currentUser.id_usuario,
                }),
              });
              autoTicketAction = "CREATED";
            } else {
              await sbFetch(
                `servicios_mantenimiento?id_servicio=eq.${openAutoTickets[0].id_servicio}`,
                {
                  method: "PATCH",
                  body: JSON.stringify({
                    prioridad: "URGENTE",
                    descripcion_falla: descripcionUnica,
                  }),
                },
              );
              autoTicketAction = "UPDATED";
            }

            await sbFetch(
              `tractores?id_tractor=eq.${encodeURIComponent(payload.id_tractor)}`,
              {
                method: "PATCH",
                body: JSON.stringify({ estatus_operativo: "EN_TALLER" }),
              },
            );

            sendTicketWhatsAppAlert({
              idTractor: payload.id_tractor,
              idRancho: payload.id_rancho_carga,
              prioridad: "URGENTE",
              descripcion: `Mantenimiento preventivo vencido · Horómetro: ${pmEval.currentHoro} hrs`,
              tipoOrigen: "ALERTA PREVENTIVA AUTOMÁTICA",
              serviciosPreventivos: newlyTriggeredItems,
              horometroActual: pmEval.currentHoro,
            });
          }
        }
      }

      if (syncFn) await syncFn(false);
      if (needsInternalService) {
        renderPreventiveSemaphores(payload.id_tractor);
      } else {
        const pmBox = document.getElementById("preventive-pm-box");
        if (pmBox) pmBox.classList.add("hidden");
      }

      if (!needsInternalService) {
        showToast(
          `✔ Carga de ${payload.litros} L en #${payload.id_tractor} (${RANCH_NAMES[payload.id_rancho_carga]}) guardada (servicio externo / agencia).`,
          "success",
        );
      } else if (autoTicketAction === "CREATED") {
        showToast(
          "🚨 Carga guardada + 1 orden preventiva enviada a Taller (Tractor EN_TALLER).",
          "error",
        );
      } else if (autoTicketAction === "UPDATED") {
        showToast(
          "🚨 Carga guardada + orden preventiva existente actualizada con el nuevo servicio vencido.",
          "error",
        );
      } else if (pmEval && pmEval.items.some((i) => i.isOverdue)) {
        showToast(
          "⚠️ Carga guardada. El tractor ya tiene una orden preventiva pendiente en Taller.",
          "info",
        );
      } else {
        showToast(
          `✔ Carga de ${payload.litros} L en #${payload.id_tractor} (${RANCH_NAMES[payload.id_rancho_carga]}) guardada.`,
          "success",
        );
      }
    } else {
      enqueueOfflineAction({ table: "cargas_diesel", payload });
      state.dbFuelLogs.unshift({
        ...payload,
        id_carga: "OFFLINE",
        fecha_hora: new Date().toISOString(),
      });
      document.getElementById("modal-confirm-fuel").classList.add("hidden");
      if (requiresInternalService(payload.id_tractor)) {
        renderPreventiveSemaphores(payload.id_tractor);
      } else {
        const pmBox = document.getElementById("preventive-pm-box");
        if (pmBox) pmBox.classList.add("hidden");
      }
      showToast(
        "⏳ Sin señal: carga guardada en cola local para sincronizar.",
        "info",
      );
    }

    document.getElementById("input-liters").value = "";
    document.getElementById("input-horometer").value = "";
    document.getElementById("input-activity-search").value = "";
    setAreaFilter("TODAS");
    document.getElementById("input-custom-activity").value = "";
    document.getElementById("input-custom-activity").classList.add("hidden");
    const opInput = document.getElementById("input-operator");
    if (opInput) opInput.value = "";
    applySmartTractorContext(state.selectedTractorId, true);
  } catch (err) {
    handleAppError("Registro de diésel", err);
  } finally {
    isSavingFuel = false;
    btn.disabled = false;
    btn.textContent = "✔ Sí, Guardar";
  }
}