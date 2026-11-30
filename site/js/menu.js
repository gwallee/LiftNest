/* Header menu: toggles the panel and swaps Sign in / Sign out and the Admin link based on /api/auth/me. */
(function () {
  const btn = document.querySelector(".menu-btn");
  const menu = document.getElementById("menu");
  if (!btn || !menu) return;
  const close = () => { menu.hidden = true; btn.setAttribute("aria-expanded", "false"); };
  btn.addEventListener("click", (e) => { e.stopPropagation(); const open = menu.hidden; menu.hidden = !open; btn.setAttribute("aria-expanded", String(open)); });
  document.addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target)) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });

  const here = location.pathname + location.search;
  const auth = document.getElementById("menu-auth");
  const admin = document.getElementById("menu-admin");
  if (auth) auth.href = "/signin?return_to=" + encodeURIComponent(here);
  fetch("/api/auth/me", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((me) => {
    if (!me) return;
    document.dispatchEvent(new CustomEvent("liftnest:auth", { detail: me }));
    window.liftnestMe = me;
    if (me.email && auth) { auth.textContent = "Sign out"; auth.href = "/api/auth/logout"; auth.title = me.email; const who = document.getElementById("menu-who"); if (who) { who.textContent = me.email; who.hidden = false; } const acct = document.getElementById("menu-account"); if (acct) acct.hidden = false; }
    if (me.admin && admin) admin.hidden = false;
  }).catch(() => {});
})();
