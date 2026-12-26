"use strict";
const $ = (id) => document.getElementById(id);
const audio = $("audio");
let library = [],
  results = [],
  queue = [],
  current = -1,
  mode = "local",
  cursor = 0,
  generation = 0,
  lastQuery = "";
const time = (s) =>
  Number.isFinite(s) && s > 0
    ? Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0")
    : "0:00";
const selected = () => queue[current];
function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function origin(t) {
  const a = el("a", t.provider ? "Jamendo ↗︎" : "CC0 · Wikimedia ↗︎");
  a.href = t.credit;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
function update() {
  $("play").classList.toggle("playing", !audio.paused);
  $("play").setAttribute("aria-label", audio.paused ? "Odtwórz" : "Pauza");
  for (const r of $("rows").children) {
    const active = r.dataset.id === selected()?.id;
    r.classList.toggle("active", active);
    r.firstChild.classList.toggle("playing", active && !audio.paused);
    r.firstChild.setAttribute(
      "aria-label",
      (active && !audio.paused ? "Wstrzymaj " : "Odtwórz ") + r.dataset.title,
    );
  }
}
function select(i, play = true) {
  if (!queue.length) return;
  current = (i + queue.length) % queue.length;
  const t = selected();
  audio.pause();
  $("playerError").textContent = "";
  audio.src = t.url;
  $("now").textContent = t.title;
  $("by").textContent = t.artist;
  $("origin").hidden = !t.credit;
  if (t.credit) {
    const a = origin(t);
    $("origin").textContent = a.textContent;
    $("origin").href = a.href;
  }
  $("image").hidden = !t.cover;
  if (t.cover) $("image").src = t.cover;
  $("play").disabled = false;
  $("forward").disabled = $("back").disabled = queue.length < 2;
  $("length").textContent = t.durationMs ? time(t.durationMs / 1000) : "–:––";
  $("progress").disabled = true;
  $("progress").value = 0;
  $("elapsed").textContent = "0:00";
  update();
  if (play) toggle();
}
function toggle() {
  if (!audio.paused) {
    audio.pause();
    return;
  }
  $("playerError").textContent = "";
  audio.play().catch((e) => {
    if (e.name !== "AbortError")
      $("playerError").textContent =
        "Odtwarzanie niedostępne. Wybierz inny utwór lub sprawdź połączenie.";
  });
}
function render() {
  $("rows").replaceChildren();
  $("count").textContent =
    (mode === "local" ? "Pulse" : "Jamendo") +
    " · liczba nagrań: " +
    results.length;
  results.forEach((t, i) => {
    const r = el("div", null, "line");
    r.dataset.id = t.id;
    r.dataset.title = t.title;
    const b = el("button", "", "playSmall");
    b.setAttribute("aria-label", "Odtwórz " + t.title);
    b.onclick = () => {
      if (selected()?.id === t.id) {
        queue = results;
        current = i;
        toggle();
      } else {
        queue = results;
        select(i);
      }
    };
    const text = el("div", null, "description");
    text.append(el("b", t.title), el("small", t.artist));
    if (t.credit) text.append(origin(t));
    r.append(
      b,
      text,
      el("span", t.durationMs ? time(t.durationMs / 1000) : "", "dur"),
    );
    $("rows").append(r);
  });
  update();
}
async function search(more = false) {
  const text = $("q").value.trim();
  const g = ++generation;
  $("more").hidden = true;
  if (mode === "local") {
    results = library.filter((t) =>
      (t.title + " " + t.artist + " " + t.album)
        .toLocaleLowerCase()
        .includes(text.toLocaleLowerCase()),
    );
    render();
    return;
  }
  if (text.length < 2) {
    $("rows").replaceChildren();
    $("count").textContent =
      "Jamendo · wpisz co najmniej dwa znaki i naciśnij Szukaj.";
    return;
  }
  if (!more || lastQuery !== text) {
    results = [];
    cursor = 0;
    $("rows").replaceChildren();
  }
  lastQuery = text;
  $("count").textContent = "Wyszukiwanie w Jamendo…";
  try {
    const r = await fetch(
      "/v1/discover?" +
        new URLSearchParams({ q: text, offset: String(cursor) }),
    );
    if (!r.ok) throw Error();
    const data = await r.json();
    if (g !== generation) return;
    results = results.concat(data.tracks);
    cursor += 20;
    $("more").hidden = !data.more;
    render();
  } catch {
    if (g === generation)
      $("count").textContent =
        "Jamendo nie odpowiada lub wyczerpano limit. Spróbuj ponownie później.";
  }
}
for (const id of ["local", "jamendo"])
  $(id).onclick = () => {
    mode = id;
    for (const k of ["local", "jamendo"])
      $(k).setAttribute("aria-pressed", String(k === id));
    $("copy").hidden = id !== "local";
    $("q").value = "";
    search();
  };
$("search").onsubmit = (e) => {
  e.preventDefault();
  search();
};
$("q").oninput = () => {
  if (mode === "local") search();
};
$("more").onclick = () => search(true);
$("image").onerror = () => ($("image").hidden = true);
$("play").onclick = toggle;
$("back").onclick = () => select(current - 1);
$("forward").onclick = () => select(current + 1);
audio.onplay = audio.onpause = update;
audio.onended = () => {
  if (current < queue.length - 1) select(current + 1);
};
audio.onerror = () => {
  $("playerError").textContent =
    "Źródło jest niedostępne albo ten format nie działa w przeglądarce.";
};
audio.ontimeupdate = () => {
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    $("progress").disabled = false;
    $("progress").value = (1000 * audio.currentTime) / audio.duration;
    $("elapsed").textContent = time(audio.currentTime);
    $("length").textContent = time(audio.duration);
  }
};
$("progress").oninput = () => {
  if (Number.isFinite(audio.duration))
    audio.currentTime = (audio.duration * $("progress").value) / 1000;
};
$("copy").onclick = async () => {
  const s = location.origin + "/v1/catalog";
  try {
    await navigator.clipboard.writeText(s);
    $("copy").textContent = "Skopiowano adres katalogu";
  } catch {
    prompt("Adres katalogu do aplikacji", s);
  }
};
(async () => {
  try {
    const r = await fetch("/v1/catalog");
    if (!r.ok) throw Error();
    const data = await r.json();
    library = data.tracks;
    $("jamendo").hidden = !data.discover;
    search();
    queue = library;
    if (queue.length) select(0, false);
  } catch {
    $("count").textContent = "Nie można pobrać katalogu. Odśwież stronę.";
  }
})();
