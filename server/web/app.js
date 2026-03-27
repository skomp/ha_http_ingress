const app = document.getElementById("app");

function fmtBytes(n) {
  if (n == null) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let x = n;
  while (x >= 1024 && i < units.length - 1) {
    x /= 1024;
    i++;
  }
  return `${x.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function joinPath(base, name) {
  const b = base === "/" ? "" : base;
  return `${b}/${name}`;
}

function fileHref(path, name) {
  const b = path === "/" ? "" : path;
  return `f${b}/${encodeURIComponent(name)}`;
}

async function apiList(path) {
  const res = await fetch(`api/list?path=${encodeURIComponent(path)}`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

function readPathFromURL() {
  const u = new URL(window.location.href);
  const p = u.searchParams.get("path");
  return p && p.startsWith("/") ? p : "/";
}

function writePathToURL(path) {
  const u = new URL(window.location.href);
  u.searchParams.set("path", path);
  history.pushState({}, "", u.toString());
}

function breadcrumbParts(path) {
  if (path === "/") return [{ name: "Media", path: "/" }];
  const parts = path.split("/").filter(Boolean);
  const crumbs = [{ name: "Media", path: "/" }];
  let cur = "";
  for (const p of parts) {
    cur += "/" + p;
    crumbs.push({ name: p, path: cur });
  }
  return crumbs;
}

function openModal({ title, bodyEl, downloadHref }) {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";

  const modal = document.createElement("div");
  modal.className = "modal";

  const header = document.createElement("div");
  header.className = "modal-header";

  const t = document.createElement("div");
  t.className = "modal-title";
  t.textContent = title;

  const dl = document.createElement("a");
  dl.className = "btn";
  dl.textContent = "Download";
  dl.href = downloadHref;
  dl.target = "_blank";
  dl.rel = "noopener";

  const close = document.createElement("button");
  close.className = "btn";
  close.textContent = "Close";

  header.appendChild(t);
  header.appendChild(dl);
  header.appendChild(close);

  const body = document.createElement("div");
  body.className = "modal-body";
  body.appendChild(bodyEl);

  modal.appendChild(header);
  modal.appendChild(body);
  backdrop.appendChild(modal);

  function dismiss() {
    backdrop.remove();
    window.removeEventListener("keydown", onKey);
  }
  function onKey(e) {
    if (e.key === "Escape") dismiss();
  }

  close.onclick = dismiss;
  backdrop.onclick = (e) => {
    if (e.target === backdrop) dismiss();
  };
  window.addEventListener("keydown", onKey);

  document.body.appendChild(backdrop);
}

function render(state) {
  app.innerHTML = "";

  // Topbar
  const top = document.createElement("div");
  top.className = "topbar";

  const crumbs = document.createElement("div");
  crumbs.className = "breadcrumbs";
  for (const c of breadcrumbParts(state.path)) {
    const a = document.createElement("a");
    a.href = "#";
    a.textContent = c.name;
    a.onclick = async (e) => {
      e.preventDefault();
      await navigate(c.path);
    };
    crumbs.appendChild(a);
  }

  const search = document.createElement("input");
  search.className = "search";
  search.placeholder = "Search…";
  search.value = state.search;
  search.oninput = () => {
    state.search = search.value;
    render(state);
  };

  top.appendChild(crumbs);
  top.appendChild(search);

  const main = document.createElement("div");
  main.className = "main";

  // Filter + sort
  const q = state.search.trim().toLowerCase();
  const entries = state.entries
    .filter((e) => !q || e.name.toLowerCase().includes(q))
    .sort((a, b) => {
      if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "Nothing here.";
    main.appendChild(empty);
  } else {
    const grid = document.createElement("div");
    grid.className = "grid";

    for (const e of entries) {
      const card = document.createElement("div");
      card.className = "card";

      const thumb = document.createElement("div");
      thumb.className = "thumb";

      // folder/file thumb
      if (e.is_dir) {
        thumb.innerHTML = `<div class="badge">Folder</div>`;
      } else if (e.mime && e.mime.startsWith("image/")) {
        const img = document.createElement("img");
        img.loading = "lazy";
        img.src = fileHref(state.path, e.name);
        thumb.appendChild(img);
      } else if (e.mime && e.mime.startsWith("video/")) {
        thumb.innerHTML = `<div class="badge">Video</div>`;
      } else {
        thumb.innerHTML = `<div class="badge">File</div>`;
      }

      const meta = document.createElement("div");
      meta.className = "meta";

      const name = document.createElement("div");
      name.className = "name";
      name.textContent = e.name;

      const sub = document.createElement("div");
      sub.className = "sub";
      const left = document.createElement("div");
      left.textContent = e.is_dir ? "" : e.mime || "";
      const right = document.createElement("div");
      right.textContent = e.is_dir ? "" : fmtBytes(e.size);
      sub.appendChild(left);
      sub.appendChild(right);

      const actions = document.createElement("div");
      actions.style.display = "flex";
      actions.style.gap = "8px";
      actions.style.marginTop = "8px";

      if (!e.is_dir) {
        const download = document.createElement("a");
        download.className = "btn";
        download.textContent = "Download";
        download.href = fileHref(state.path, e.name);
        download.target = "_blank";
        download.rel = "noopener";
        // Prevent triggering the card onclick
        download.onclick = (ev) => ev.stopPropagation();
        actions.appendChild(download);
      }

      meta.appendChild(name);
      meta.appendChild(sub);
      meta.appendChild(actions);

      card.appendChild(thumb);
      card.appendChild(meta);

      card.onclick = async () => {
        if (e.is_dir) {
          await navigate(joinPath(state.path, e.name));
          return;
        }

        const href = fileHref(state.path, e.name);

        if (e.mime && e.mime.startsWith("image/")) {
          const img = document.createElement("img");
          img.src = href;
          openModal({ title: e.name, bodyEl: img, downloadHref: href });
          return;
        }

        if (e.mime && e.mime.startsWith("video/")) {
          const v = document.createElement("video");
          v.src = href;
          v.controls = true;
          v.autoplay = true;
          openModal({ title: e.name, bodyEl: v, downloadHref: href });
          return;
        }

        window.open(href, "_blank", "noopener");
      };

      grid.appendChild(card);
    }

    main.appendChild(grid);
  }

  app.appendChild(top);
  app.appendChild(main);
}

let state = {
  path: "/",
  search: "",
  entries: [],
};

async function navigate(path) {
  state.path = path;
  writePathToURL(path);
  const data = await apiList(path);
  state.entries = data.entries || [];
  render(state);
}

window.addEventListener("popstate", async () => {
  const p = readPathFromURL();
  const data = await apiList(p);
  state.path = p;
  state.entries = data.entries || [];
  render(state);
});

// boot
(async () => {
  const p = readPathFromURL();
  const data = await apiList(p);
  state.path = p;
  state.entries = data.entries || [];
  render(state);
})();
