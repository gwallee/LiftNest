/* Top bar: sign-in state, admin link, and the cart icon with its dropdown panel. */
(function () {
  const fill = (node, ...kids) => node.replaceChildren(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  const authLink = document.getElementById("nav-auth");
  const adminLink = document.getElementById("nav-admin");
  const modelsLink = document.getElementById("nav-models");
  const btn = document.querySelector(".cart-btn");
  const panel = document.getElementById("cart-panel");
  const count = document.querySelector(".cart-count");
  const money = (c) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(c / 100);
  const el = (tag, attrs, children) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? "" : v); } for (const c of children || []) if (c) n.append(c); return n; };
  const readCart = () => { try { return JSON.parse(localStorage.getItem("liftnest-order") || "[]"); } catch (e) { return []; } };
  let cfg = null;

  if (authLink) authLink.href = "/signin?return_to=" + encodeURIComponent(location.pathname + location.search);
  fetch("/api/auth/me", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((me) => {
    if (!me) return;
    window.liftnestMe = me;
    document.dispatchEvent(new CustomEvent("liftnest:auth", { detail: me }));
    if (me.email && authLink) { authLink.textContent = "Account"; authLink.href = "/account"; authLink.title = me.email; }
    if (me.admin && adminLink) adminLink.hidden = false;
    if (me.admin && modelsLink) modelsLink.hidden = false;
  }).catch(() => {});

  if (!btn || !panel) return;
  const close = () => { panel.hidden = true; btn.setAttribute("aria-expanded", "false"); };
  btn.addEventListener("click", (e) => { e.stopPropagation(); const open = panel.hidden; panel.hidden = !open; btn.setAttribute("aria-expanded", String(open)); if (open) render(); });
  document.addEventListener("click", (e) => { if (!panel.hidden && !panel.contains(e.target)) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });

  async function loadCfg() {
    if (cfg) return cfg;
    for (const url of ["/api/config", "/risers.json"]) {
      try { const r = await fetch(url); if (r.ok) { cfg = await r.json(); return cfg; } } catch (e) { /* next */ }
    }
    return null;
  }
  const price = (l) => (cfg && cfg.price_matrix_cents[l.pocket] ? cfg.price_matrix_cents[l.pocket][cfg.lift_heights_in.indexOf(l.lift)] || 0 : 0);
  const finishName = (id) => (cfg && (cfg.finishes.find((f) => f.id === id) || {}).name) || "";

  function updateBadge() {
    const n = readCart().reduce((s, l) => s + (l.qty || 0), 0);
    count.textContent = String(n);
    count.hidden = n === 0;
  }

  async function render() {
    await loadCfg();
    const cart = readCart();
    const unitLabel = (cfg && cfg.product.sold_as.label) || "set";
    if (!cart.length) {
      fill(panel, el("p", { class: "muted", text: "Your cart is empty." }), el("a", { class: "btn btn-primary btn-sm", href: "/#configure", text: "Build a set" }));
      return;
    }
    const subtotal = cart.reduce((s, l) => s + price(l) * l.qty, 0);
    fill(panel, 
      el("h4", { text: "In your cart" }),
      el("ul", { class: "cart-lines" }, cart.map((l) => el("li", {}, [
        el("div", {}, [el("div", { text: `${l.qty} × ${l.pocket} × ${l.pocket} pocket · ${l.lift}" lift` }), el("div", { class: "d", text: `${finishName(l.finish)} · ${unitLabel}` })]),
        el("div", { class: "p", text: money(price(l) * l.qty) }),
      ]))),
      el("div", { class: "cart-sub" }, [el("span", { text: "Subtotal" }), el("b", { text: money(subtotal) })]),
      el("p", { class: "hint", text: "Shipping and any sale are shown at the order summary." }),
      el("a", { class: "btn btn-primary btn-sm", href: "/#configure", text: "Review & checkout", onclick: () => close() }),
    );
  }

  updateBadge();
  document.addEventListener("liftnest:cart", () => { updateBadge(); if (!panel.hidden) render(); });
  window.addEventListener("storage", (e) => { if (e.key === "liftnest-order") { updateBadge(); if (!panel.hidden) render(); } });
})();
