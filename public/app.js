const ICONS = {
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4M12 17h.01"/>',
  download: '<path d="M12 3v12m0 0-5-5m5 5 5-5M5 19h14"/>',
  sync: '<path d="M21 12a9 9 0 0 1-15.4 6.4M3 12a9 9 0 0 1 15.4-6.4M21 4v5h-5M3 20v-5h5"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  shield: '<path d="M12 2l8 3v6q0 7-8 11-8-4-8-11V5z"/><path d="m8.7 11.6 2.2 2.2 4.7-5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  lock: '<path d="M6 10V7a6 6 0 1 1 12 0v3"/><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M12 15v2"/>',
  eye: '<path d="M2 12Q12 -3 22 12 12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  arrow: '<path d="M3 12h17m-6-7 7 7-7 7"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4m7 14 5-5-5-5m5 5H9"/>',
  refresh: '<path d="M20 11A8 8 0 0 0 5.3 6.3L3 8m0-5v5h5m-4 5a8 8 0 0 0 14.7 4.7L21 16m0 5v-5h-5"/>',
  trash: '<path d="M4 6h16M10 3h4M6 6l1 15h10l1-15M10 10v7M14 10v7"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l2.5-2.5a5 5 0 0 0-7-7l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.5-.5L4 13a5 5 0 0 0 7 7l1.5-1.5"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
};

const $ = (id) => document.getElementById(id);
let mode = "login";
let session = null; // In-memory only (no plaintext tokens in localStorage)

for (const el of document.querySelectorAll("i[data-icon]")) {
  const path = ICONS[el.dataset.icon];
  if (path) {
    el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
  }
}

function showTab(hash) {
  const target = hash === "#serwer" ? "serwer" : "start";
  $("start").hidden = target !== "start";
  $("serwer").hidden = target !== "serwer";
  for (const a of document.querySelectorAll(".nav-links a")) {
    if (a.getAttribute("href") === `#${target}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (target === "serwer") void loadServerStatus();
}

window.addEventListener("hashchange", () => showTab(location.hash));
showTab(location.hash);

$("helpBtn").addEventListener("click", () => $("guide").showModal());
$("checkServerBtn").addEventListener("click", () => void loadServerStatus());

function setStatusMsg(el, text, isError = false) {
  el.textContent = text || "";
  el.classList.toggle("error", Boolean(isError));
}

function addDetailRow(parent, label, value, cls = "") {
  const row = document.createElement("div");
  const dt = document.createElement("dt");
  const dd = document.createElement("dd");
  dt.textContent = label;
  dd.textContent = value;
  if (cls) dd.className = cls;
  row.append(dt, dd);
  parent.append(row);
}

async function checkUpdateManifest() {
  try {
    const r = await fetch("/updates/latest.json", { cache: "no-store" });
    if (!r.ok) return null;
    const data = await r.json();
    const code = Number(data?.versionCode);
    const name = String(data?.versionName ?? "");
    if (Number.isInteger(code) && code > 0 && /^[A-Za-z0-9._-]{1,32}$/.test(name)) {
      const dl = $("download");
      dl.href = `/updates/pulsemusic-${code}.apk`;
      dl.hidden = false;
      return data;
    }
  } catch {}
  return null;
}

async function loadServerStatus() {
  const pill = $("status");
  const sub = $("serverSubtitle");
  const details = $("serverDetails");
  details.textContent = "";
  try {
    const [healthRes, readyRes, release] = await Promise.all([
      fetch("/health", { cache: "no-store" }),
      fetch("/ready", { cache: "no-store" }),
      checkUpdateManifest(),
    ]);
    const health = healthRes.ok ? await healthRes.json() : null;
    const dbOk = readyRes.ok;
    if (health?.ok && dbOk) {
      pill.textContent = "Online";
      pill.className = "ok";
      sub.textContent = "Serwer Pulse Music i baza danych działają prawidłowo.";
    } else if (health?.ok) {
      pill.textContent = "Brak DB";
      pill.className = "err";
      sub.textContent = "API odpowiada, ale baza PostgreSQL nie jest jeszcze gotowa.";
    } else {
      throw new Error("offline");
    }
    addDetailRow(details, "API", health?.ok ? "Działa" : "Błąd", health?.ok ? "ok" : "err");
    addDetailRow(details, "PostgreSQL", dbOk ? "Gotowe" : "Niedostępne", dbOk ? "ok" : "err");
    addDetailRow(
      details,
      "Importer Spotify",
      health?.spotifyEnabled ? "Włączony" : "Wyłączony",
    );
    addDetailRow(
      details,
      "Wersja Android (OTA)",
      release ? `${release.versionName} (${release.versionCode})` : "Brak paczki",
    );
    addDetailRow(details, "Sprawdzono", new Date().toLocaleTimeString("pl-PL"));
  } catch {
    pill.textContent = "Offline";
    pill.className = "err";
    sub.textContent = "Nie udało się połączyć z serwerem.";
    addDetailRow(details, "Stan", "Brak połączenia", "err");
  }
}

void loadServerStatus();

function setMode(next) {
  mode = next;
  $("loginTab").setAttribute("aria-pressed", String(mode === "login"));
  $("registerTab").setAttribute("aria-pressed", String(mode === "register"));
  $("password").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("authSubmit").querySelector("span").textContent =
    mode === "login" ? "Zaloguj się" : "Utwórz konto";
  $("authHint").textContent =
    mode === "login"
      ? "Zaloguj się, aby sprawdzić swoje playlisty i polubione utwory zapisane na serwerze."
      : "Hasło musi mieć co najmniej 10 znaków i jest przechowywane jako skrót Argon2id.";
  setStatusMsg($("authStatus"), "");
}

$("loginTab").addEventListener("click", () => setMode("login"));
$("registerTab").addEventListener("click", () => setMode("register"));

$("revealBtn").addEventListener("click", () => {
  const pw = $("password");
  const show = pw.type === "password";
  pw.type = show ? "text" : "password";
  $("revealBtn").setAttribute("aria-pressed", String(show));
});

function errorText(code, status) {
  return (
    {
      INVALID_CREDENTIALS: "Nieprawidłowy e-mail lub hasło.",
      ACCOUNT_LOCKED: "Konto zostało zablokowane przez administratora.",
      ALREADY_EXISTS: "Ten adres e-mail jest już zarejestrowany.",
      INVALID_INPUT: "Sprawdź e-mail oraz hasło (min. 10 znaków).",
      RATE_LIMITED: "Za dużo prób. Odczekaj chwilę i spróbuj ponownie.",
      SESSION_EXPIRED: "Sesja wygasła. Zaloguj się ponownie.",
      TOKEN_EXPIRED: "Sesja wygasła. Zaloguj się ponownie.",
    }[code] || `Błąd serwera (${status}).`
  );
}

async function apiJson(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body) headers["Content-Type"] = "application/json";
  if (session?.accessToken) headers.Authorization = `Bearer ${session.accessToken}`;
  const res = await fetch(path, { ...options, headers, cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = data?.error?.code;
    throw new Error(errorText(code, res.status));
  }
  return data;
}

async function loadLibrarySnapshot() {
  const statusEl = $("profileStatus");
  setStatusMsg(statusEl, "Ładowanie biblioteki…");
  try {
    const snap = await apiJson("/v1/sync/snapshot");
    $("likesCount").textContent = String(snap.likes?.length ?? 0);
    $("listsCount").textContent = String(snap.playlists?.length ?? 0);
    $("revCount").textContent = String(snap.revision ?? 0);
    const list = $("libraryContent");
    list.textContent = "";
    const playlists = Array.isArray(snap.playlists) ? snap.playlists : [];
    if (playlists.length === 0) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "Brak playlist. Dodaj pierwszą w aplikacji Pulse Music.";
      list.append(empty);
    } else {
      const counts = new Map();
      for (const item of snap.items || []) {
        counts.set(item.playlistId, (counts.get(item.playlistId) || 0) + 1);
      }
      for (const pl of playlists) {
        const row = document.createElement("div");
        row.className = "lib-item";
        const name = document.createElement("b");
        name.textContent = pl.name;
        const count = document.createElement("small");
        const n = counts.get(pl.id) || 0;
        count.textContent = `${n} ${n === 1 ? "utwór" : "utworów"}`;
        row.append(name, count);
        list.append(row);
      }
    }
    setStatusMsg(statusEl, "");
  } catch (err) {
    setStatusMsg(statusEl, err.message, true);
  }
}

$("authForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("authSubmit");
  const statusEl = $("authStatus");
  btn.disabled = true;
  setStatusMsg(statusEl, "Łączenie…");
  try {
    const deviceId = crypto.randomUUID();
    const data = await apiJson(`/v1/auth/${mode}`, {
      method: "POST",
      body: JSON.stringify({
        email: $("email").value.trim(),
        password: $("password").value,
        deviceId,
      }),
    });
    session = data;
    $("password").value = "";
    $("profileEmail").textContent = data.user.email;
    $("authView").hidden = true;
    $("profileView").hidden = false;
    setStatusMsg(statusEl, "");
    await loadLibrarySnapshot();
  } catch (err) {
    setStatusMsg(statusEl, err.message, true);
  } finally {
    btn.disabled = false;
  }
});

$("reloadLibBtn").addEventListener("click", () => void loadLibrarySnapshot());

$("logoutBtn").addEventListener("click", async () => {
  try {
    if (session?.accessToken) {
      await fetch("/v1/auth/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
    }
  } catch {}
  session = null;
  $("profileView").hidden = true;
  $("authView").hidden = false;
  setStatusMsg($("authStatus"), "Wylogowano.");
});

$("deleteAccountBtn").addEventListener("click", () => {
  $("deletePassword").value = "";
  setStatusMsg($("deleteStatus"), "");
  $("deleteDialog").showModal();
});
$("closeDeleteBtn").addEventListener("click", () => $("deleteDialog").close());
$("cancelDeleteBtn").addEventListener("click", () => $("deleteDialog").close());

$("deleteForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errEl = $("deleteStatus");
  try {
    await apiJson("/v1/auth/me", {
      method: "DELETE",
      body: JSON.stringify({ password: $("deletePassword").value }),
    });
    session = null;
    $("deleteDialog").close();
    $("profileView").hidden = true;
    $("authView").hidden = false;
    setStatusMsg($("authStatus"), "Konto zostało usunięte.");
  } catch (err) {
    setStatusMsg(errEl, err.message, true);
  }
});
