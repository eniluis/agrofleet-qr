import { RANCH_NAMES, SESSION_KEY, state } from "./config.js";
import { sbFetch, showToast, handleAppError } from "./api.js";
import {
  stopCameraIfRunning,
  renderQuickTractors,
  renderTractorsCatalog,
} from "./qr-fleet.js";
import { renderFilteredActivities, updateCrossRanchBanner } from "./diesel.js";
import { selectOilType, updateOilTractorSpecHint } from "./oils.js";
import {
  selectFaultArea,
  renderDraftPhotos,
  renderRole2MyTickets,
  renderRole3TicketList,
} from "./maintenance.js";
import { renderHistoryScreen } from "./history.js";
import {
  renderWorkerTasksScreen,
  renderWorkerHistoryScreen,
} from "./activities.js";

// Usuarios específicos con permiso adicional para reportar fallas
const USUARIOS_AUTORIZADOS_FALLAS = [
  "elvia",
  "francisco",
  "ing_francisco",
  "ing.francisco",
  "chuy",
  "jesus",
  "diesel_arados",
  "eduardo",
  "adrian",
  "hector",
  "roberto"
];

function canUserReportFault(user) {
  if (!user) return false;
  if (user.rol === "OPERATIVO_MNT") return false;
  if (user.rol === "ADMIN" || user.rol === "SOLICITANTE_MNT") return true;

  // Permitir por campo opcional en BD (si decides agregarlo después) o por ID/nombre
  if (user.puede_reportar_fallas === true) return true;

  const idNorm = (user.id_usuario || "").toLowerCase().trim();
  const nombreNorm = (user.nombre || "").toLowerCase().trim();

  return USUARIOS_AUTORIZADOS_FALLAS.some(
    (u) => idNorm.includes(u) || nombreNorm.includes(u),
  );
}

export async function handleLoginSubmit(event, syncFn) {
  event.preventDefault();
  const idInput = document
    .getElementById("login-username")
    .value.trim()
    .toLowerCase();
  const pinInput = document.getElementById("login-pin").value.trim();
  await authenticateUser(idInput, pinInput, syncFn);
}

export async function authenticateUser(idUsuario, pin, syncFn) {
  const btn = document.getElementById("btn-login-submit");
  btn.disabled = true;
  btn.textContent = "VERIFICANDO EN SUPABASE...";

  try {
    const rows = await sbFetch(
      `usuarios_roles?id_usuario=eq.${encodeURIComponent(idUsuario)}&pin=eq.${encodeURIComponent(pin)}&activo=eq.true&select=*`,
    );
    if (!rows || rows.length === 0) {
      showToast("Usuario o PIN incorrecto en la base de datos.", "error");
      document.getElementById("login-pin").value = "";
      return;
    }
    await startUserSession(rows[0], syncFn);
  } catch (err) {
    handleAppError("Inicio de sesión", err);
  } finally {
    btn.disabled = false;
    btn.textContent = "INGRESAR AL SISTEMA →";
  }
}

export async function startUserSession(user, syncFn) {
  state.currentUser = user;
  localStorage.setItem(SESSION_KEY, JSON.stringify(user));

  const bar = document.getElementById("active-role-bar");
  const badge = document.getElementById("role-pill-badge");
  const userName = document.getElementById("active-user-name");
  const subtitle = document.getElementById("header-rancho-subtitle");

  bar.classList.remove("hidden");
  const ranchName = user.id_rancho
    ? RANCH_NAMES[user.id_rancho] || user.id_rancho
    : "Todos los Ranchos";
  subtitle.textContent = `Rancho Activo: ${ranchName}`;
  userName.textContent = user.nombre;

  if (user.rol === "ADMIN") {
    badge.textContent = "ADMIN · TOTAL";
    badge.className =
      "px-2 py-0.5 rounded-md font-extrabold text-[10px] uppercase bg-emeraldAgro text-amber-200 border border-amber-300/40 shrink-0";
  } else if (user.rol === "DIESEL") {
    badge.textContent = `DIÉSEL · ${ranchName.toUpperCase()}`;
    badge.className =
      "px-2 py-0.5 rounded-md font-extrabold text-[10px] uppercase bg-harvestGold text-white shrink-0";
  } else if (user.rol === "SOLICITANTE_MNT") {
    badge.textContent = "SOLICITANTE";
    badge.className =
      "px-2 py-0.5 rounded-md font-extrabold text-[10px] uppercase bg-barnTerra text-white shrink-0";
  } else if (user.rol === "TECNICO_MNT") {
    badge.textContent = "TALLER";
    badge.className =
      "px-2 py-0.5 rounded-md font-extrabold text-[10px] uppercase bg-emeraldAgro text-white shrink-0";
  } else if (user.rol === "OPERATIVO_MNT") {
    badge.textContent = "OPERATIVO";
    badge.className =
      "px-2 py-0.5 rounded-md font-extrabold text-[10px] uppercase bg-sky-700 text-white shrink-0";
  }

  buildRoleNavigation(user);

  if (state.incomingAgroPlanData && state.incomingAgroPlanData.screen) {
    switchScreen(state.incomingAgroPlanData.screen);
  } else if (user.rol === "ADMIN" || user.rol === "DIESEL") {
    switchScreen("diesel");
  } else if (user.rol === "SOLICITANTE_MNT") {
    switchScreen("report-fault");
  } else if (user.rol === "TECNICO_MNT") {
    switchScreen("workshop");
  } else if (user.rol === "OPERATIVO_MNT") {
    switchScreen("worker-tasks");
  }

  if (syncFn) {
    await syncFn(false);
  }

  showToast(`Bienvenido, ${user.nombre} (${ranchName}).`, "success");
}

export function buildRoleNavigation(userOrRol) {
  const user =
    typeof userOrRol === "string"
      ? state.currentUser || { rol: userOrRol }
      : userOrRol;
  const rol = user.rol;

  const nav = document.getElementById("bottom-nav");
  nav.classList.remove("hidden");

  let items = [];
  if (rol === "ADMIN") {
    items = [
      { id: "diesel", label: "Diésel", icon: "⛽" },
      { id: "oils", label: "Aceites", icon: "🛢️" },
      { id: "tractors-qr", label: "Alta/QR", icon: "🏁" },
      { id: "report-fault", label: "Falla", icon: "⚠️" },
      { id: "workshop", label: "Taller", icon: "🔧" },
      { id: "history", label: "Bitácora", icon: "📊" },
    ];
  } else if (rol === "DIESEL") {
    items = [
      { id: "diesel", label: "Diésel", icon: "⛽" },
      { id: "oils", label: "Aceites", icon: "🛢️" },
    ];
    if (canUserReportFault(user)) {
      items.push({ id: "report-fault", label: "Falla", icon: "⚠️" });
    }
    items.push(
      { id: "tractors-qr", label: "Alta/QR", icon: "🏁" },
      { id: "history", label: "Bitácora", icon: "📋" },
    );
  } else if (rol === "SOLICITANTE_MNT") {
    items = [
      { id: "report-fault", label: "Reportar Falla", icon: "⚠️" },
      { id: "history", label: "Mis Reportes", icon: "📋" },
    ];
  } else if (rol === "TECNICO_MNT") {
    items = [
      { id: "oils", label: "Aceites", icon: "🛢️" },
      { id: "workshop", label: "Taller", icon: "🔧" },
    ];
    if (canUserReportFault(user)) {
      items.push({ id: "report-fault", label: "Falla", icon: "⚠️" });
    }
    items.push({ id: "history", label: "Historial", icon: "📋" });
  } else if (rol === "OPERATIVO_MNT") {
    items = [
      { id: "worker-tasks", label: "Mis Trabajos", icon: "🛠️" },
      { id: "worker-history", label: "Terminados", icon: "📋" },
    ];
  }

  nav.innerHTML = items
    .map(
      (it) => `
    <button type="button" onclick="switchScreen('${it.id}')" id="nav-${it.id}"
      class="nav-item-btn flex-1 flex flex-col items-center justify-center py-1 px-0.5 rounded-xl text-stone-500 font-semibold text-[10px] transition min-w-0">
      <span class="text-base leading-none mb-0.5">${it.icon}</span>
      <span class="truncate max-w-full">${it.label}</span>
    </button>
  `,
    )
    .join("");
}

export function logoutUser() {
  state.currentUser = null;
  localStorage.removeItem(SESSION_KEY);
  stopCameraIfRunning();
  document.getElementById("login-username").value = "";
  document.getElementById("login-pin").value = "";
  document.getElementById("active-role-bar").classList.add("hidden");
  document.getElementById("bottom-nav").classList.add("hidden");
  document.getElementById("header-rancho-subtitle").textContent =
    "El Edén · Matanuzka · La Esperanza · Arados";
  switchScreen("login");
  showToast("Sesión cerrada.", "info");
}

export function switchScreen(screenName) {
  stopCameraIfRunning();

  if (screenName !== "login" && !state.currentUser) {
    screenName = "login";
  } else if (state.currentUser) {
    const allowedByRole = {
      ADMIN: ["diesel", "oils", "tractors-qr", "report-fault", "workshop", "history"],
      DIESEL: ["diesel", "oils", "tractors-qr", "history"],
      SOLICITANTE_MNT: ["report-fault", "history"],
      TECNICO_MNT: ["oils", "workshop", "history"],
      OPERATIVO_MNT: ["worker-tasks", "worker-history"],
    };

    const allowed = [...(allowedByRole[state.currentUser.rol] || [])];
    if (canUserReportFault(state.currentUser) && !allowed.includes("report-fault")) {
      allowed.push("report-fault");
    }

    if (!allowed.includes(screenName)) {
      showToast("Acceso denegado para tu rol.", "error");
      return;
    }
  }

  [
    "screen-login",
    "screen-diesel",
    "screen-oils",
    "screen-tractors-qr",
    "screen-report-fault",
    "screen-workshop",
    "screen-history",
    "screen-worker-tasks",
    "screen-worker-history",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.add("hidden");
  });

  document.getElementById("qr-scanner-module").classList.add("hidden");

  document.querySelectorAll(".nav-item-btn").forEach((btn) => {
    btn.classList.remove("text-forest", "font-extrabold", "bg-emerald-50");
    btn.classList.add("text-stone-500", "font-semibold");
  });

  const activeNav = document.getElementById(`nav-${screenName}`);
  if (activeNav) {
    activeNav.classList.remove("text-stone-500", "font-semibold");
    activeNav.classList.add("text-forest", "font-extrabold", "bg-emerald-50");
  }

  if (screenName === "login") {
    document.getElementById("screen-login").classList.remove("hidden");
  } else if (screenName === "diesel") {
    document.getElementById("qr-scanner-module").classList.remove("hidden");
    document.getElementById("screen-diesel").classList.remove("hidden");
    const canChooseRanch =
      state.currentUser.rol === "ADMIN" ||
      (state.currentUser.rol === "DIESEL" && !state.currentUser.id_rancho);
    document
      .getElementById("admin-ranch-selector-box")
      .classList.toggle("hidden", !canChooseRanch);
    renderQuickTractors();
    renderFilteredActivities();
    updateCrossRanchBanner();
  } else if (screenName === "oils") {
    document.getElementById("qr-scanner-module").classList.remove("hidden");
    document.getElementById("screen-oils").classList.remove("hidden");
    const canChooseRanch =
      state.currentUser.rol === "ADMIN" ||
      state.currentUser.rol === "TECNICO_MNT" ||
      (state.currentUser.rol === "DIESEL" && !state.currentUser.id_rancho);
    const ranchBox = document.getElementById("oil-ranch-selector-box");
    if (ranchBox) ranchBox.classList.toggle("hidden", !canChooseRanch);
    renderQuickTractors();
    selectOilType(state.selectedOilType || "HIDRAULICO");
    updateOilTractorSpecHint();
  } else if (screenName === "tractors-qr") {
    document.getElementById("screen-tractors-qr").classList.remove("hidden");
    if (state.currentUser.id_rancho) {
      document.getElementById("new-trc-rancho").value =
        state.currentUser.id_rancho;
    }
    renderTractorsCatalog();
  } else if (screenName === "report-fault") {
    document.getElementById("screen-report-fault").classList.remove("hidden");
    selectFaultArea("MECANICO");
    if (state.currentUser.id_rancho) {
      document.getElementById("select-fault-rancho").value =
        state.currentUser.id_rancho;
    }
    renderQuickTractors();
    renderDraftPhotos("role2");
    renderRole2MyTickets();
  } else if (screenName === "workshop") {
    document.getElementById("screen-workshop").classList.remove("hidden");
    renderRole3TicketList();
  } else if (screenName === "history") {
    document.getElementById("screen-history").classList.remove("hidden");

    const viewFilters = document.getElementById("history-view-filters");
    const tabSel = document.getElementById("filter-history-tab");
    const ranchSel = document.getElementById("filter-history-ranch");
    const rol = state.currentUser.rol;

    if (rol === "ADMIN") {
      viewFilters.classList.remove("hidden");
      ranchSel.classList.remove("hidden");
      tabSel.innerHTML = `
        <option value="DIESEL">Ver Cargas de Diésel</option>
        <option value="ACEITES">Ver Cargas de Aceite</option>
        <option value="MNT">Ver Mantenimientos</option>
        <option value="RENDIMIENTO">Ver Rendimiento (L/h)</option>
      `;
    } else if (rol === "DIESEL") {
      viewFilters.classList.remove("hidden");
      ranchSel.classList.add("hidden");
      tabSel.innerHTML = `
        <option value="DIESEL">Ver Mis Cargas de Diésel</option>
        <option value="ACEITES">Ver Mis Cargas de Aceite</option>
      `;
    } else if (rol === "TECNICO_MNT") {
      viewFilters.classList.remove("hidden");
      ranchSel.classList.add("hidden");
      tabSel.innerHTML = `
        <option value="MNT">Ver Mantenimientos</option>
        <option value="ACEITES">Ver Cargas de Aceite</option>
      `;
    } else {
      viewFilters.classList.add("hidden");
    }

    renderHistoryScreen();
  } else if (screenName === "worker-tasks") {
    document.getElementById("screen-worker-tasks").classList.remove("hidden");
    renderWorkerTasksScreen();
  } else if (screenName === "worker-history") {
    document.getElementById("screen-worker-history").classList.remove("hidden");
    renderWorkerHistoryScreen();
  }
}