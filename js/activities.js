import { RANCH_NAMES, ESPECIALIDADES_MNT, state } from "./config.js";
import {
  sbFetch,
  showToast,
  handleAppError,
  uploadImageToSupabaseStorage,
} from "./api.js";

// Catálogo inicial de trabajadores operativos (listo para escalar a más personal)
export const OPERATIVE_WORKERS = [
  { id: "chuy_mnt", nombre: "Chuy (Mantenimiento)" },
];

let activeAssignServiceId = null;
let activeValidateActivityId = null;
let activeWorkerWaitActivityId = null;
let activeWorkerFinishActivityId = null;
let workerFinishPhotos = [];

export function canManageActivities(user) {
  if (!user) return false;
  return user.rol === "ADMIN" || user.id_usuario === "roberto";
}

export function getActivityForService(idServicio) {
  return (state.dbActivities || []).find(
    (a) => Number(a.id_servicio) === Number(idServicio),
  );
}

function getWorkerName(idUsuario) {
  const found = OPERATIVE_WORKERS.find((w) => w.id === idUsuario);
  return found ? found.nombre : idUsuario || "Operativo";
}

function getStatusBadgeMeta(estatus) {
  switch (estatus) {
    case "PENDIENTE":
      return {
        label: "PENDIENTE",
        cls: "bg-stone-200 text-stone-800",
      };
    case "EN_PROCESO":
      return {
        label: "EN PROCESO",
        cls: "bg-sky-100 text-sky-800",
      };
    case "EN_ESPERA":
      return {
        label: "EN ESPERA",
        cls: "bg-amber-100 text-barnTerra",
      };
    case "EN_VALIDACION":
    case "TERMINADO":
      return {
        label: "EN VALIDACIÓN",
        cls: "bg-purple-100 text-purple-900 border border-purple-300",
      };
    case "CERRADO":
      return {
        label: "CERRADO",
        cls: "bg-emerald-100 text-emerald-800",
      };
    default:
      return {
        label: estatus || "PENDIENTE",
        cls: "bg-stone-100 text-stone-700",
      };
  }
}

function formatShortDate(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("es-MX", {
      dateStyle: "short",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

function getEvidencesForService(idServicio, etapasPermitidas) {
  return (state.dbEvidences || []).filter((e) => {
    if (Number(e.id_servicio) !== Number(idServicio)) return false;
    const etapa = (e.etapa || e.tipo_evidencia || "").toUpperCase();
    return etapasPermitidas.includes(etapa);
  });
}

// ==================== BANNER DE VALIDACIÓN PARA ROBERTO ====================
export function renderRobertoValidationBanner() {
  const box = document.getElementById("roberto-validation-banner");
  if (!box) return;

  if (!canManageActivities(state.currentUser)) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }

  const pendingValidation = (state.dbActivities || []).filter(
    (a) => a.estatus === "EN_VALIDACION" || a.estatus === "TERMINADO",
  );

  if (pendingValidation.length === 0) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }

  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="bg-purple-900 text-white rounded-2xl p-3.5 border-2 border-purple-400 shadow-md flex items-center justify-between gap-2">
      <div class="text-xs leading-snug">
        <strong class="block font-extrabold text-amber-300 uppercase text-[10px]">
          🔔 Pendientes de Revisión
        </strong>
        <span>
          <strong>${pendingValidation.length}</strong> trabajo${pendingValidation.length === 1 ? "" : "s"} terminado${pendingValidation.length === 1 ? "" : "s"} por Chuy esperando tu validación.
        </span>
      </div>
      <button type="button" onclick="openValidateActivityModal(${pendingValidation[0].id_actividad})"
        class="shrink-0 px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-forest font-extrabold text-xs shadow-sm">
        Revisar →
      </button>
    </div>
  `;
}

// ==================== ASIGNAR ACTIVIDAD (ROBERTO -> CHUY) ====================
export function openAssignActivityModal(idServicio) {
  const ticket = (state.dbTickets || []).find(
    (t) => Number(t.id_servicio) === Number(idServicio),
  );
  if (!ticket) return;

  activeAssignServiceId = ticket.id_servicio;
  const rancho = RANCH_NAMES[ticket.id_rancho_reporte] || ticket.id_rancho_reporte || "Sin rancho";
  const area = ESPECIALIDADES_MNT[ticket.especialidad]?.shortLabel || ticket.especialidad;

  document.getElementById("assign-act-ticket-ref").textContent =
    `Ticket #${ticket.id_servicio} · ${area} · ${rancho}`;
  document.getElementById("assign-act-ticket-desc").textContent =
    `${ticket.ubicacion_zona ? `[${ticket.ubicacion_zona}] ` : ""}${ticket.descripcion_falla}`;

  const sel = document.getElementById("assign-act-worker");
  sel.innerHTML = OPERATIVE_WORKERS.map(
    (w) => `<option value="${w.id}">${w.nombre}</option>`,
  ).join("");

  document.getElementById("assign-act-instructions").value = "";
  document.getElementById("modal-assign-activity").classList.remove("hidden");
}

export function closeAssignActivityModal() {
  activeAssignServiceId = null;
  document.getElementById("modal-assign-activity").classList.add("hidden");
}

export async function confirmAssignActivity(syncFn) {
  if (!activeAssignServiceId || !state.currentUser) return;

  const workerId = document.getElementById("assign-act-worker").value;
  const instrucciones = document
    .getElementById("assign-act-instructions")
    .value.trim();

  if (!instrucciones) {
    showToast("Escribe las instrucciones para Chuy.", "error");
    document.getElementById("assign-act-instructions").focus();
    return;
  }

  const btn = document.getElementById("btn-confirm-assign-act");
  btn.disabled = true;
  btn.textContent = "ASIGNANDO...";

  try {
    await sbFetch("actividades_mantenimiento", {
      method: "POST",
      body: JSON.stringify({
        id_servicio: activeAssignServiceId,
        id_usuario_asigna: state.currentUser.id_usuario,
        id_usuario_asignado: workerId,
        instrucciones,
        estatus: "PENDIENTE",
      }),
    });

    closeAssignActivityModal();
    if (syncFn) await syncFn(false);
    showToast(`✔ Actividad asignada a ${getWorkerName(workerId)}.`, "success");
  } catch (err) {
    handleAppError("Asignación de actividad", err);
  } finally {
    btn.disabled = false;
    btn.textContent = "👷 Confirmar Asignación";
  }
}

// ==================== VALIDAR Y CERRAR ACTIVIDAD (ROBERTO) ====================
export function openValidateActivityModal(idActividad) {
  const act = (state.dbActivities || []).find(
    (a) => Number(a.id_actividad) === Number(idActividad),
  );
  if (!act) return;

  const ticket = (state.dbTickets || []).find(
    (t) => Number(t.id_servicio) === Number(act.id_servicio),
  );
  activeValidateActivityId = act.id_actividad;

  const rancho = ticket
    ? RANCH_NAMES[ticket.id_rancho_reporte] || ticket.id_rancho_reporte || ""
    : "";
  const ubicacion = ticket?.ubicacion_zona || (ticket?.id_tractor ? `#${ticket.id_tractor}` : "Zona fija");

  document.getElementById("val-act-title").textContent =
    `Actividad #${act.id_actividad} (Ticket #${act.id_servicio})`;
  document.getElementById("val-act-meta").textContent =
    `${rancho} · ${ubicacion} · Realizó: ${getWorkerName(act.id_usuario_asignado)}`;
  document.getElementById("val-act-instructions").textContent =
    act.instrucciones;
  document.getElementById("val-act-worker-notes").textContent =
    act.notas_ejecucion || "Sin comentarios adicionales del trabajador.";
  document.getElementById("val-act-dates").textContent =
    `Asignada: ${formatShortDate(act.fecha_asignacion)} · Iniciada: ${formatShortDate(act.fecha_inicio)} · Terminada: ${formatShortDate(act.fecha_terminado)}`;
  document.getElementById("val-act-notes").value = "";

  const photos = getEvidencesForService(act.id_servicio, [
    "EVIDENCIA_ACTIVIDAD",
    "REPARACION_TERMINADA",
  ]);
  const photosBox = document.getElementById("val-act-photos-box");
  const photosRow = document.getElementById("val-act-photos-row");

  if (photos.length > 0) {
    photosBox.classList.remove("hidden");
    photosRow.innerHTML = photos
      .map((p) => {
        const src = p.url_imagen || p.imagen_base64;
        return `<a href="${src}" target="_blank" rel="noopener noreferrer" class="shrink-0">
          <img src="${src}" class="w-20 h-20 rounded-xl object-cover border border-stone-300" />
        </a>`;
      })
      .join("");
  } else {
    photosBox.classList.add("hidden");
    photosRow.innerHTML = "";
  }

  document.getElementById("modal-validate-activity").classList.remove("hidden");
}

export function closeValidateActivityModal() {
  activeValidateActivityId = null;
  document.getElementById("modal-validate-activity").classList.add("hidden");
}

export async function approveActivityClosure(syncFn) {
  if (!activeValidateActivityId || !state.currentUser) return;
  const act = (state.dbActivities || []).find(
    (a) => Number(a.id_actividad) === Number(activeValidateActivityId),
  );
  if (!act) return;

  const notasVal = document.getElementById("val-act-notes").value.trim();
  const btn = document.getElementById("btn-approve-act-closure");
  btn.disabled = true;
  btn.textContent = "CERRANDO...";

  const nowIso = new Date().toISOString();

  try {
    // 1. Cerrar la actividad con autorización de Roberto
    await sbFetch(
      `actividades_mantenimiento?id_actividad=eq.${act.id_actividad}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          estatus: "CERRADO",
          id_usuario_autoriza_cierre: state.currentUser.id_usuario,
          notas_validacion: notasVal || "Trabajo validado y autorizado.",
          fecha_cierre: nowIso,
        }),
      },
    );

    // 2. Cerrar el reporte padre en servicios_mantenimiento
    const resumenTrabajo = [
      `[Ejecutado por ${getWorkerName(act.id_usuario_asignado)}]`,
      act.notas_ejecucion || act.instrucciones,
      notasVal ? `Validación: ${notasVal}` : null,
    ]
      .filter(Boolean)
      .join(" · ");

    await sbFetch(
      `servicios_mantenimiento?id_servicio=eq.${act.id_servicio}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          estatus: "FINALIZADO",
          trabajo_realizado: resumenTrabajo,
          id_usuario_repara: state.currentUser.id_usuario,
          fecha_cierre: nowIso,
        }),
      },
    );

    closeValidateActivityModal();
    if (syncFn) await syncFn(false);
    showToast("✔ Actividad validada y cerrada por mantenimiento.", "success");
  } catch (err) {
    handleAppError("Autorización de cierre", err);
  } finally {
    btn.disabled = false;
    btn.textContent = "✔ Autorizar Cierre";
  }
}

export async function returnActivityToWorker(syncFn) {
  if (!activeValidateActivityId || !state.currentUser) return;
  const notasVal = document.getElementById("val-act-notes").value.trim();

  if (!notasVal) {
    showToast("Indica qué falta corregir antes de devolverlo a Chuy.", "error");
    document.getElementById("val-act-notes").focus();
    return;
  }

  try {
    await sbFetch(
      `actividades_mantenimiento?id_actividad=eq.${activeValidateActivityId}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          estatus: "EN_PROCESO",
          notas_validacion: notasVal,
        }),
      },
    );

    closeValidateActivityModal();
    if (syncFn) await syncFn(false);
    showToast("↩ Actividad devuelta a Chuy con observaciones.", "info");
  } catch (err) {
    handleAppError("Devolución de actividad", err);
  }
}

// ==================== INTERFAZ DE CHUY (OPERATIVO_MNT) ====================
export function renderWorkerTasksScreen() {
  const list = document.getElementById("worker-tasks-list");
  const badge = document.getElementById("worker-open-badge");
  if (!list || !state.currentUser) return;

  const myTasks = (state.dbActivities || []).filter(
    (a) =>
      a.id_usuario_asignado === state.currentUser.id_usuario &&
      a.estatus !== "CERRADO",
  );

  if (badge) {
    badge.textContent = `${myTasks.length} activa${myTasks.length === 1 ? "" : "s"}`;
  }

  if (myTasks.length === 0) {
    list.innerHTML = `<div class="bg-white rounded-2xl p-6 text-center border border-stone-200 text-xs text-stone-500">✔ No tienes actividades pendientes asignadas en este momento.</div>`;
    return;
  }

  list.innerHTML = myTasks
    .map((act) => {
      const ticket = (state.dbTickets || []).find(
        (t) => Number(t.id_servicio) === Number(act.id_servicio),
      );
      const rancho = ticket
        ? RANCH_NAMES[ticket.id_rancho_reporte] || ticket.id_rancho_reporte || "Sin rancho"
        : "Sin rancho";
      const areaLabel = ticket
        ? ESPECIALIDADES_MNT[ticket.especialidad]?.label || ticket.especialidad
        : "Mantenimiento";
      const ubicacion =
        ticket?.ubicacion_zona ||
        (ticket?.id_tractor ? `Tractor #${ticket.id_tractor}` : "Instalación general");
      const meta = getStatusBadgeMeta(act.estatus);
      const initPhotos = getEvidencesForService(act.id_servicio, [
        "FALLA_INICIAL",
      ]);

      let actionsHtml = "";
      if (act.estatus === "PENDIENTE" || act.estatus === "EN_ESPERA") {
        actionsHtml = `
          <button type="button" onclick="workerStartActivity(${act.id_actividad})"
            class="w-full py-3 rounded-xl bg-forest hover:bg-emeraldAgro text-white font-extrabold text-xs shadow-sm transition">
            ▶ ${act.estatus === "EN_ESPERA" ? "Reanudar Trabajo" : "Iniciar Trabajo"}
          </button>
        `;
      } else if (act.estatus === "EN_PROCESO") {
        actionsHtml = `
          <div class="grid grid-cols-2 gap-2">
            <button type="button" onclick="openWorkerWaitModal(${act.id_actividad})"
              class="py-2.5 px-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-barnTerra font-extrabold text-xs border border-amber-300 transition">
              ⏳ En Espera
            </button>
            <button type="button" onclick="openWorkerFinishModal(${act.id_actividad})"
              class="py-2.5 px-2 rounded-xl bg-emeraldAgro hover:bg-forest text-white font-extrabold text-xs shadow-sm transition">
              ✅ Terminar
            </button>
          </div>
        `;
      } else if (act.estatus === "EN_VALIDACION" || act.estatus === "TERMINADO") {
        actionsHtml = `
          <div class="bg-purple-50 border border-purple-200 rounded-xl p-2.5 text-[11px] font-bold text-purple-900 text-center">
            ✔ Enviado a Roberto para revisión y cierre definitivo.
          </div>
        `;
      }

      return `
        <div class="bg-white rounded-2xl p-4 border border-stone-200 shadow-sm space-y-2.5 text-xs">
          <div class="flex items-center justify-between gap-2">
            <span class="px-2 py-0.5 rounded bg-emerald-50 text-forest border border-emerald-200 font-extrabold text-[10px]">
              ${areaLabel}
            </span>
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold ${meta.cls}">
              ${meta.label}
            </span>
          </div>

          <div>
            <strong class="block text-forest font-extrabold text-sm">${ubicacion}</strong>
            <span class="text-[11px] font-semibold text-stone-500">Rancho: ${rancho} · Ticket #${act.id_servicio}</span>
          </div>

          <div class="bg-creamSand rounded-xl p-2.5 border border-stone-200 space-y-1">
            <span class="block text-[10px] font-extrabold uppercase text-stone-500">Instrucciones de Roberto:</span>
            <p class="text-stone-900 font-bold leading-snug">${act.instrucciones}</p>
            ${ticket?.descripcion_falla ? `<p class="text-[11px] text-stone-500 pt-1 border-t border-stone-200">Reporte original: ${ticket.descripcion_falla}</p>` : ""}
          </div>

          ${
            act.motivo_espera && act.estatus === "EN_ESPERA"
              ? `<p class="text-[11px] bg-amber-50 border border-amber-200 text-barnTerra rounded-xl p-2 font-semibold">⏳ Motivo espera: ${act.motivo_espera}</p>`
              : ""
          }

          ${
            act.notas_validacion && act.estatus === "EN_PROCESO"
              ? `<p class="text-[11px] bg-red-50 border border-red-200 text-red-800 rounded-xl p-2 font-bold">↩ Observación de Roberto: ${act.notas_validacion}</p>`
              : ""
          }

          ${
            initPhotos.length > 0
              ? `<div class="flex gap-2 overflow-x-auto no-scrollbar pt-0.5">
                  ${initPhotos
                    .map((p) => {
                      const src = p.url_imagen || p.imagen_base64;
                      return `<a href="${src}" target="_blank" rel="noopener noreferrer" class="shrink-0">
                        <img src="${src}" class="w-14 h-14 rounded-lg object-cover border border-stone-300" />
                      </a>`;
                    })
                    .join("")}
                </div>`
              : ""
          }

          <div class="pt-1">${actionsHtml}</div>
        </div>
      `;
    })
    .join("");
}

export function renderWorkerHistoryScreen() {
  const list = document.getElementById("worker-history-list");
  if (!list || !state.currentUser) return;

  const closed = (state.dbActivities || [])
    .filter(
      (a) =>
        a.id_usuario_asignado === state.currentUser.id_usuario &&
        a.estatus === "CERRADO",
    )
    .slice(0, 30);

  if (closed.length === 0) {
    list.innerHTML = `<div class="bg-white rounded-2xl p-6 text-center border border-stone-200 text-xs text-stone-500">Aún no hay trabajos cerrados.</div>`;
    return;
  }

  list.innerHTML = closed
    .map((act) => {
      const ticket = (state.dbTickets || []).find(
        (t) => Number(t.id_servicio) === Number(act.id_servicio),
      );
      const rancho = ticket
        ? RANCH_NAMES[ticket.id_rancho_reporte] || ticket.id_rancho_reporte || ""
        : "";
      const ubicacion = ticket?.ubicacion_zona || `Ticket #${act.id_servicio}`;

      return `
        <div class="bg-white rounded-2xl p-3.5 border border-stone-200 shadow-xs space-y-1 text-xs">
          <div class="flex items-center justify-between gap-2">
            <strong class="text-forest font-extrabold">${ubicacion}</strong>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800">CERRADO</span>
          </div>
          <p class="text-stone-700 font-semibold">${act.instrucciones}</p>
          <p class="text-[11px] text-stone-500">${rancho} · Cerrado: ${formatShortDate(act.fecha_cierre)}</p>
        </div>
      `;
    })
    .join("");
}

export async function workerStartActivity(idActividad, syncFn) {
  const act = (state.dbActivities || []).find(
    (a) => Number(a.id_actividad) === Number(idActividad),
  );
  if (!act) return;

  try {
    const patch = { estatus: "EN_PROCESO" };
    if (!act.fecha_inicio) patch.fecha_inicio = new Date().toISOString();

    await sbFetch(
      `actividades_mantenimiento?id_actividad=eq.${idActividad}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );

    if (syncFn) await syncFn(false);
    showToast("▶ Actividad marcada EN PROCESO.", "success");
  } catch (err) {
    handleAppError("Iniciar actividad", err);
  }
}

export function openWorkerWaitModal(idActividad) {
  activeWorkerWaitActivityId = idActividad;
  document.getElementById("worker-wait-reason").value = "";
  document.getElementById("modal-worker-wait").classList.remove("hidden");
}

export function closeWorkerWaitModal() {
  activeWorkerWaitActivityId = null;
  document.getElementById("modal-worker-wait").classList.add("hidden");
}

export async function confirmWorkerWait(syncFn) {
  if (!activeWorkerWaitActivityId) return;
  const motivo = document.getElementById("worker-wait-reason").value.trim();
  if (!motivo) {
    showToast("Indica qué material, herramienta o permiso falta.", "error");
    return;
  }

  try {
    await sbFetch(
      `actividades_mantenimiento?id_actividad=eq.${activeWorkerWaitActivityId}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          estatus: "EN_ESPERA",
          motivo_espera: motivo,
          fecha_espera: new Date().toISOString(),
        }),
      },
    );

    closeWorkerWaitModal();
    if (syncFn) await syncFn(false);
    showToast("⏳ Actividad marcada EN ESPERA.", "info");
  } catch (err) {
    handleAppError("Poner actividad en espera", err);
  }
}

export function openWorkerFinishModal(idActividad) {
  activeWorkerFinishActivityId = idActividad;
  workerFinishPhotos = [];
  document.getElementById("worker-finish-notes").value = "";
  renderWorkerFinishPhotoGrid();
  document.getElementById("modal-worker-finish").classList.remove("hidden");
}

export function closeWorkerFinishModal() {
  activeWorkerFinishActivityId = null;
  workerFinishPhotos = [];
  document.getElementById("modal-worker-finish").classList.add("hidden");
}

export async function handleWorkerPhotoUpload(event) {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const imageUrl = await uploadImageToSupabaseStorage(file, "actividad");
    workerFinishPhotos.push(imageUrl);
    renderWorkerFinishPhotoGrid();
  } catch {
    showToast("No se pudo subir la fotografía.", "error");
  }
  event.target.value = "";
}

export function removeWorkerDraftPhoto(idx) {
  workerFinishPhotos.splice(idx, 1);
  renderWorkerFinishPhotoGrid();
}

function renderWorkerFinishPhotoGrid() {
  const grid = document.getElementById("worker-finish-photo-grid");
  if (!grid) return;

  const thumbs = workerFinishPhotos
    .map(
      (src, idx) => `
      <div class="relative aspect-square rounded-xl overflow-hidden border border-stone-300 bg-stone-100">
        <img src="${src}" class="w-full h-full object-cover" />
        <button type="button" onclick="removeWorkerDraftPhoto(${idx})"
          class="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 text-white text-[10px] font-bold flex items-center justify-center">✕</button>
      </div>
    `,
    )
    .join("");

  grid.innerHTML =
    thumbs +
    `
    <label class="aspect-square rounded-xl border-2 border-dashed border-emeraldAgro/60 bg-emerald-50/50 flex flex-col items-center justify-center cursor-pointer p-2 text-center text-emeraldAgro">
      <span class="text-lg">📷</span>
      <span class="text-[10px] font-bold mt-1 leading-tight">Subir Foto</span>
      <input type="file" accept="image/*" capture="environment" class="hidden" onchange="handleWorkerPhotoUpload(event)" />
    </label>
  `;
}

export async function confirmWorkerFinish(syncFn) {
  if (!activeWorkerFinishActivityId || !state.currentUser) return;
  const act = (state.dbActivities || []).find(
    (a) => Number(a.id_actividad) === Number(activeWorkerFinishActivityId),
  );
  if (!act) return;

  const notas = document.getElementById("worker-finish-notes").value.trim();
  const btn = document.getElementById("btn-confirm-worker-finish");
  btn.disabled = true;
  btn.textContent = "ENVIANDO A ROBERTO...";

  try {
    // 1. Subir evidencias ligadas al servicio original
    if (workerFinishPhotos.length > 0) {
      const payloads = workerFinishPhotos.map((url) => ({
        id_servicio: act.id_servicio,
        etapa: "EVIDENCIA_ACTIVIDAD",
        url_imagen: url,
        subido_por: state.currentUser.id_usuario,
      }));
      await sbFetch("evidencias_servicio", {
        method: "POST",
        body: JSON.stringify(payloads),
      });
    }

    // 2. Pasar actividad a EN_VALIDACION (nunca CERRADO automáticamente)
    await sbFetch(
      `actividades_mantenimiento?id_actividad=eq.${act.id_actividad}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          estatus: "EN_VALIDACION",
          notas_ejecucion: notas || "Trabajo realizado.",
          fecha_terminado: new Date().toISOString(),
        }),
      },
    );

    closeWorkerFinishModal();
    if (syncFn) await syncFn(false);
    showToast("✔ Enviado a Roberto para validación y cierre.", "success");
  } catch (err) {
    handleAppError("Finalizar actividad", err);
  } finally {
    btn.disabled = false;
    btn.textContent = "✅ Enviar a Revisión";
  }
}