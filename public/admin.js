"use strict";
const $ = (id) => document.getElementById(id);
let session,
  overview,
  editing,
  offset = 0,
  toastTimer,
  expiry;
const labels = {
  add: "Dodano utwór",
  edit: "Zmieniono utwór",
  remove: "Usunięto utwór",
  lock: "Zablokowano konto",
  unlock: "Odblokowano konto",
  revoke: "Wylogowano urządzenia",
};
const error = {
  ADMIN_ONLY: "Konto nie ma uprawnień administratora.",
  ACCOUNT_LOCKED: "Konto zablokowane.",
  INVALID_CREDENTIALS: "Sprawdź e-mail i hasło.",
  INVALID_INPUT: "Sprawdź pola i publiczne adresy HTTPS bez parametrów.",
  RATE_LIMITED: "Odczekaj chwilę przed kolejną próbą.",
  SELF_ACTION: "Nie możesz zmienić własnego dostępu.",
  NOT_FOUND: "Wpis już nie istnieje.",
  TOKEN_EXPIRED: "Zaloguj się ponownie.",
  SESSION_EXPIRED: "Sesja nie jest już aktywna.",
};
function show(msg) {
  $("toast").hidden = false;
  $("toast").textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 4200);
}
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
function button(text, action, danger = false) {
  const b = el("button", text, danger ? "chip danger" : "chip");
  b.onclick = async () => {
    b.disabled = true;
    try {
      await action();
    } catch (e) {
      show(e.message);
    } finally {
      b.disabled = false;
    }
  };
  return b;
}
async function api(path, method = "GET", body) {
  const hdr = {};
  if (session) hdr.Authorization = "Bearer " + session.accessToken;
  if (body) hdr["Content-Type"] = "application/json";
  const response = await fetch("/v1/" + path, {
    method,
    headers: hdr,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(90000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && session) clear();
    throw Error(
      error[data.error?.code] ||
        "Błąd połączenia z API (" + response.status + ").",
    );
  }
  return data;
}
function clear() {
  clearTimeout(expiry);
  session = null;
  overview = null;
  editing = null;
  $("console").hidden = $("logout").hidden = true;
  $("gate").hidden = false;
  $("edit").close();
  $("songForm").reset();
  $("loginForm").reset();
  $("loginStatus").textContent = "";
  for (const id of ["users", "songs", "log", "who", "metrics"])
    $(id).replaceChildren();
  $("mailFilter").value = $("filter").value = "";
  offset = 0;
}
async function logout() {
  const pending = api("auth/logout", "POST").catch(() => {});
  clear();
  await pending;
}
$("logout").onclick = logout;
$("loginForm").onsubmit = async (e) => {
  e.preventDefault();
  $("loginBtn").disabled = true;
  $("loginStatus").textContent = "Logowanie…";
  try {
    let deviceId = crypto.randomUUID();
    try {
      deviceId = localStorage.getItem("pulseAdminDevice") || deviceId;
      localStorage.setItem("pulseAdminDevice", deviceId);
    } catch {}
    const result = await api("auth/login", "POST", {
      deviceId,
      email: $("email").value.trim(),
      password: $("pass").value,
    });
    session = result;
    const id = result.user.id;
    try {
      await refresh();
    } catch (e) {
      await logout();
      if (e.message === error.ADMIN_ONLY) {
        $("loginStatus").textContent =
          e.message + " Identyfikator Twojego konta: " + id;
        return;
      }
      throw e;
    }
    if (!session) return;
    $("who").textContent = session.user.email;
    $("console").hidden = $("logout").hidden = false;
    $("gate").hidden = true;
    $("loginStatus").textContent = "";
    expiry = setTimeout(
      () => {
        logout();
        $("loginStatus").textContent = "Sesja wygasła. Zaloguj się ponownie.";
      },
      Math.max(1, result.expiresIn - 5) * 1000,
    );
    page("catalog");
  } catch (e) {
    $("loginStatus").textContent = e.message;
  } finally {
    $("loginBtn").disabled = false;
    $("pass").value = "";
  }
};
function page(id) {
  for (const b of $("switch").children) {
    const on = b.dataset.page === id;
    b.setAttribute("aria-pressed", String(on));
    $(b.dataset.page).hidden = !on;
  }
  if (id === "accounts") users().catch((e) => show(e.message));
}
for (const b of $("switch").children) b.onclick = () => page(b.dataset.page);
$("catalogURL").textContent = location.origin + "/v1/catalog";
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("catalogURL").textContent);
    show("Skopiowano adres");
  } catch {
    show("Zaznacz i skopiuj adres katalogu.");
  }
};
function row(title, subtitle, n) {
  const r = el("div", null, "line");
  const desc = el("div", null, "description");
  desc.append(el("b", title), el("small", subtitle));
  if (n) r.append(el("span", String(n).padStart(2, "0"), "num"));
  r.append(desc);
  return r;
}
function songBody(t) {
  return {
    title: t.title,
    album: t.album,
    artist: t.artist,
    format: t.format,
    url: t.url,
    cover: t.cover,
    durationMs: t.durationMs,
    published: t.published,
  };
}
function songs() {
  const div = $("songs");
  div.replaceChildren();
  if (!overview) return;
  const q = $("filter").value.trim().toLowerCase();
  overview.songs
    .filter((t) =>
      [t.title, t.artist, t.album].join(" ").toLowerCase().includes(q),
    )
    .forEach((t, index) => {
      const r = row(
        t.title,
        t.artist +
          " · " +
          t.format.toUpperCase() +
          " · " +
          (t.published ? "Widoczny" : "Ukryty") +
          (t.credit ? " · CC0" : ""),
        index + 1,
      );
      const a = el("div", null, "options");
      a.append(
        button("Edytuj", () => edit(t)),
        button(t.published ? "Ukryj" : "Opublikuj", async () => {
          await api("admin/songs/" + t.id, "PUT", {
            ...songBody(t),
            published: !t.published,
          });
          await refresh();
        }),
        button(
          "Usuń",
          async () => {
            if (
              confirm(
                "Usunąć „" +
                  t.title +
                  "” z publicznego katalogu? Nie usunie to pliku u dostawcy.",
              )
            ) {
              await api("admin/songs/" + t.id, "DELETE");
              await refresh();
              show("Usunięto wpis z katalogu");
            }
          },
          true,
        ),
      );
      r.append(a);
      div.append(r);
    });
  if (!div.children.length) div.append(el("p", "Brak utworów.", "muted"));
}
$("filter").oninput = songs;
async function refresh() {
  const current = session;
  const data = await api("admin/overview");
  if (current !== session) return;
  overview = data;
  $("metrics").replaceChildren();
  for (const [k, name] of Object.entries({
    tracks: "Widoczne nagrania",
    users: "Konta",
    playlists: "Playlisty",
    sessions: "Aktywne sesje",
  })) {
    const node = el("div");
    node.append(el("small", name), el("b", overview.stats[k]));
    $("metrics").append(node);
  }
  songs();
  $("log").replaceChildren();
  for (const e of overview.log)
    $("log").append(
      row(
        labels[e.action] || e.action,
        e.target + " · " + new Date(e.createdAt).toLocaleString("pl-PL"),
      ),
    );
  if (!overview.log.length) $("log").append(el("p", "Brak operacji.", "muted"));
  if (!$("accounts").hidden) await users();
}
$("refresh").onclick = () =>
  refresh()
    .then(() => show("Odświeżono dane"))
    .catch((e) => show(e.message));
for (const f of [
  "mp3",
  "m4a",
  "ogg",
  "flac",
  "opus",
  "aac",
  "wav",
  "webm",
  "mp4",
])
  $("format").append(new Option(f.toUpperCase(), f));
$("url").oninput = () => {
  const f = $("url").value.split(".").pop().toLowerCase();
  if ([...$("format").options].some((o) => o.value === f))
    $("format").value = f;
};
const preview = $("preview");
function endTrial() {
  if (!preview.hasAttribute("src")) return;
  preview.pause();
  preview.removeAttribute("src");
  preview.load();
  preview.hidden = true;
}
$("edit").onclose = endTrial;
$("url").addEventListener("input", endTrial);
$("tryLink").onclick = async () => {
  const raw = $("url").value.trim();
  $("editError").textContent = "";
  let u;
  try {
    u = new URL(raw);
  } catch {}
  if (
    !u ||
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.search ||
    u.hash
  ) {
    $("editError").textContent = "Wpisz publiczny link HTTPS bez parametrów.";
    return;
  }
  preview.src = u.href;
  preview.hidden = false;
  try {
    await preview.play();
  } catch (e) {
    if (e.name !== "AbortError")
      $("editError").textContent =
        "Nie można odtworzyć linku w tej przeglądarce. Sprawdź adres i format audio.";
  }
};
function edit(t) {
  editing = t?.id;
  $("editorTitle").textContent = editing ? "Edycja utworu" : "Nowy utwór";
  $("editError").textContent = "";
  for (const k of ["title", "artist", "album", "url", "cover"])
    $(k).value = t?.[k] || "";
  $("format").value = t?.format || "mp3";
  $("duration").value = t?.durationMs ? t.durationMs / 1000 : "";
  $("published").checked = t?.published ?? true;
  $("edit").showModal();
}
$("add").onclick = () => edit();
$("cancel").onclick = () => $("edit").close();
$("songForm").onsubmit = async (event) => {
  event.preventDefault();
  $("save").disabled = true;
  const body = {};
  for (const k of ["title", "artist", "album", "format", "url", "cover"])
    body[k] = $(k).value.trim();
  body.cover = body.cover || null;
  body.durationMs = Math.round(Number($("duration").value) * 1000) || null;
  body.published = $("published").checked;
  try {
    await api(
      "admin/songs" + (editing ? "/" + editing : ""),
      editing ? "PUT" : "POST",
      body,
    );
    $("edit").close();
    $("filter").value = "";
    await refresh();
    show("Zapisano utwór");
  } catch (e) {
    if ($("edit").open) $("editError").textContent = e.message;
    else show(e.message);
  } finally {
    $("save").disabled = false;
  }
};
async function users() {
  const current = session;
  const data = await api(
    "admin/users?" +
      new URLSearchParams({
        q: $("mailFilter").value.trim(),
        offset: String(offset),
      }),
  );
  if (current !== session || !session) return;
  const box = $("users");
  box.replaceChildren();
  $("next").disabled = !data.more;
  $("prev").disabled = !offset;
  for (const u of data.users) {
    const self = u.id === session.user.id;
    const r = row(
      u.email,
      (self ? "Administrator" : u.locked ? "Zablokowane" : "Aktywne") +
        " · playlisty: " +
        u.playlists +
        " · sesje: " +
        u.sessions,
    );
    if (!self) {
      const ops = el("div", null, "options");
      const action = async (key, verb) => {
        if (!confirm(verb + " " + u.email + "?")) return;
        await api("admin/users/" + u.id, "POST", { action: key });
        await refresh();
        show("Zapisano zmianę");
      };
      ops.append(
        button("Wyloguj", () =>
          action("revoke", "Zakończyć wszystkie sesje konta"),
        ),
        u.locked
          ? button("Odblokuj", () => action("unlock", "Odblokować"))
          : button(
              "Zablokuj",
              () => action("lock", "Zablokować dostęp do serwera dla"),
              true,
            ),
      );
      r.append(ops);
    }
    box.append(r);
  }
  if (!data.users.length)
    box.append(el("p", "Brak kont dla podanego filtra.", "muted"));
}
$("lookup").onsubmit = (e) => {
  e.preventDefault();
  offset = 0;
  users().catch((e) => show(e.message));
};
$("next").onclick = () => {
  offset += 25;
  users().catch((e) => show(e.message));
};
$("prev").onclick = () => {
  offset = Math.max(0, offset - 25);
  users().catch((e) => show(e.message));
};
window.addEventListener("pagehide", clear);
