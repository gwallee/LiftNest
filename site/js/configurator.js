/* Build-a-set configurator: pocket size × lift height from the price matrix, finish, notes, quantity; order table; Stripe Checkout. */
(function () {
  const fill = (node, ...kids) => node.replaceChildren(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  const $ = (sel, root) => (root || document).querySelector(sel);
  const el = (tag, attrs, children) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k === "html") n.innerHTML = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (k === "checked" || k === "disabled") { if (v) n[k] = true; }
      else if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children || []) if (c !== null && c !== undefined && c !== false) n.append(c);
    return n;
  };
  const money = (cents) => new Intl.NumberFormat("en-US", { style: "currency", currency: (cfg && cfg.currency) || "USD" }).format(cents / 100);

  let cfg = null, cur = null, cart = [];

  async function loadConfig() {
    for (const url of ["/api/config", "/risers.json"]) {
      try { const r = await fetch(url, { cache: "no-store" }); if (r.ok) { const c = await r.json(); c.discounts = c.discounts || []; return c; } } catch (e) { /* next */ }
    }
    throw new Error("Config unavailable");
  }

  const price = (pocket, lift) => cfg.price_matrix_cents[pocket][cfg.lift_heights_in.indexOf(lift)];
  const finishOf = (id) => cfg.finishes.find((f) => f.id === id);
  const pocketForLeg = (leg) => { const need = leg + cfg.fit.clearance_in; return cfg.pocket_sizes_in.find((p) => parseFloat(p) >= need - 1e-9) || null; };
  const minPrice = () => Math.min(...Object.values(cfg.price_matrix_cents).flat());
  const maxPrice = () => Math.max(...Object.values(cfg.price_matrix_cents).flat());

  function fresh() {
    return { pocket: cfg.pocket_sizes_in[1] || cfg.pocket_sizes_in[0], lift: cfg.lift_heights_in[0], finish: (cfg.finishes.find((f) => f.default) || cfg.finishes[0]).id, notes: "", qty: 1 };
  }
  function discountFor(units, subtotal) {
    for (const r of cfg.discounts) {
      if (r.min_qty !== undefined && units < r.min_qty) continue;
      if (r.min_subtotal_cents !== undefined && subtotal < r.min_subtotal_cents) continue;
      return { ...r, cents: r.percent_off ? Math.round((subtotal * r.percent_off) / 100) : Math.min(subtotal, r.amount_off_cents || 0) };
    }
    return null;
  }
  function totals() {
    const units = cart.reduce((s, l) => s + l.qty, 0);
    const subtotal = cart.reduce((s, l) => s + price(l.pocket, l.lift) * l.qty, 0);
    const disc = units ? discountFor(units, subtotal) : null;
    const shipping = units ? cfg.shipping.base_cents + cfg.shipping.per_unit_cents * units : 0;
    return { units, subtotal, disc, shipping, total: subtotal - (disc ? disc.cents : 0) + shipping };
  }
  let signedIn = false, syncTimer = null;
  const persist = () => {
    try { localStorage.setItem("liftnest-order", JSON.stringify(cart)); } catch (e) {}
    document.dispatchEvent(new CustomEvent("liftnest:cart"));
    if (!signedIn) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { fetch("/api/cart", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ cart }) }).catch(() => {}); }, 400);
  };
  const sameLine = (a, b) => a.pocket === b.pocket && a.lift === b.lift && a.finish === b.finish && (a.notes || "") === (b.notes || "");
  /* Signed in: merge the account's saved cart with whatever is on this device, then keep the account copy current. */
  async function syncCart(me) {
    if (!me || !me.email || !$("#order")) return;
    signedIn = true;
    try {
      const r = await fetch("/api/cart", { cache: "no-store" });
      if (!r.ok) return;
      const server = ((await r.json()).cart || []).filter((l) => cfg.price_matrix_cents[l.pocket] && finishOf(l.finish));
      const merged = [...server];
      let changed = false;
      for (const l of cart) { if (!merged.some((m) => sameLine(m, l))) { merged.push(l); changed = true; } }
      cart = merged.slice(0, cfg.product.max_lines);
      renderOrder();
      if (changed || server.length !== merged.length) persist();
      else { try { localStorage.setItem("liftnest-order", JSON.stringify(cart)); } catch (e) {} document.dispatchEvent(new CustomEvent("liftnest:cart")); }
    } catch (e) { /* offline: local cart still works */ }
  }

  /* ---------- static bits ---------- */
  function renderStatic() {
    const s = cfg.store, p = cfg.product;
    document.querySelectorAll("[data-store-name]").forEach((n) => (n.textContent = s.name));
    document.querySelectorAll("[data-tagline]").forEach((n) => (n.textContent = s.tagline || ""));
    document.querySelectorAll("[data-etsy-shop]").forEach((n) => { if (s.etsy_shop_url) n.href = s.etsy_shop_url; else n.remove(); });
    document.querySelectorAll("[data-etsy-listing]").forEach((n) => { if (s.etsy_listing_url || s.etsy_shop_url) n.href = s.etsy_listing_url || s.etsy_shop_url; else n.remove(); });
    document.querySelectorAll("[data-contact-email]").forEach((n) => { n.href = "mailto:" + s.contact_email; n.textContent = s.contact_email; });
    document.querySelectorAll("[data-lead-days]").forEach((n) => (n.textContent = s.lead_time_days || ""));
    document.querySelectorAll("[data-ships-from]").forEach((n) => (n.textContent = s.ships_from || ""));
    document.querySelectorAll("[data-sold-as]").forEach((n) => (n.textContent = p.sold_as.label));
    document.querySelectorAll("[data-clearance]").forEach((n) => (n.textContent = cfg.fit.clearance_in + '"'));
    document.querySelectorAll("[data-price-min]").forEach((n) => (n.textContent = money(minPrice())));
    document.querySelectorAll("[data-price-max]").forEach((n) => (n.textContent = money(maxPrice())));
    document.querySelectorAll("[data-pocket-min]").forEach((n) => (n.textContent = cfg.pocket_sizes_in[0] + '"'));
    document.querySelectorAll("[data-pocket-max]").forEach((n) => (n.textContent = cfg.pocket_sizes_in[cfg.pocket_sizes_in.length - 1] + '"'));
    document.querySelectorAll("[data-lift-max]").forEach((n) => (n.textContent = Math.max(...cfg.lift_heights_in) + '"'));
    document.querySelectorAll("[data-shipping]").forEach((n) => (n.textContent = cfg.shipping.per_unit_cents ? `${money(cfg.shipping.base_cents)} + ${money(cfg.shipping.per_unit_cents)} per ${p.sold_as.label}` : `${money(cfg.shipping.base_cents)} flat`));
    const specs = $("#specs");
    if (specs) fill(specs, el("table", {}, cfg.specs.map(([k, v]) => el("tr", {}, [el("td", { text: k }), el("td", { text: v })]))));
    const banner = cfg.discounts.find((r) => r.banner);
    const bar = $("#salebar");
    if (bar && banner) {
      fill(bar, el("b", { text: banner.label }), banner.detail ? el("span", { text: " · " + banner.detail }) : null, banner.code_display ? el("span", { class: "code", text: banner.code_display }) : null);
      bar.hidden = false;
    }
    const dims = $("#dimensions");
    if (dims && p.dimensions_image) { const im = dims.querySelector("img"); im.src = "/" + p.dimensions_image.replace(/^\//, ""); im.addEventListener("load", () => (dims.hidden = false)); }
    const gal = $("#gallery");
    if (gal) {
      const empty = el("div", { class: "empty", text: "Product photos go here: add the listing images to site/img/photos/ (see the README there)." });
      fill(gal, empty);
      let remaining = (p.photos || []).length;
      (p.photos || []).forEach((src, i) => {
        const img = el("img", { src: "/" + src.replace(/^\//, ""), alt: i === 0 ? `${p.name} on a furniture leg` : `${p.name}, photo ${i + 1}` });
        const fig = el("figure", {}, [img]);
        img.addEventListener("load", () => { empty.remove(); });
        img.addEventListener("error", () => { fig.remove(); if (--remaining <= 0 && !gal.querySelector("figure")) gal.prepend(empty); });
        gal.append(fig);
      });
      if (remaining) empty.remove();
    }
  }

  /* ---------- configurator ---------- */
  function renderConfigurator() {
    const root = $("#configurator");
    if (!root) return;
    const p = cfg.product;

    // 1. Pocket size + fit finder
    const result = el("div", { class: "result", text: `Enter the leg's widest measurement and we'll pick the pocket.` });
    const legInput = el("input", { type: "number", step: "0.01", min: "0", inputmode: "decimal", placeholder: "e.g. 1.9", "aria-label": "Leg width in inches", oninput: (e) => {
      const leg = parseFloat(e.target.value);
      if (!Number.isFinite(leg) || leg <= 0) { result.textContent = `Enter the leg's widest measurement and we'll pick the pocket.`; return; }
      if (leg < cfg.fit.min_leg_in) { result.textContent = `That's smaller than we can pocket; our smallest opening is ${cfg.pocket_sizes_in[0]}".`; return; }
      const pk = pocketForLeg(leg);
      if (!pk) { result.innerHTML = `Legs over ${(parseFloat(cfg.pocket_sizes_in[cfg.pocket_sizes_in.length - 1]) - cfg.fit.clearance_in).toFixed(2)}" need a custom pocket. Tell us the size in the notes and we'll quote it.`; return; }
      cur.pocket = pk;
      result.innerHTML = `${leg}" leg + ${cfg.fit.clearance_in}" clearance → <b>${pk} × ${pk} pocket</b> selected below.`;
      root.querySelectorAll('input[name="pocket"]').forEach((r) => (r.checked = r.value === pk));
      renderEach();
    } });
    const pockets = el("div", { class: "pockets" }, cfg.pocket_sizes_in.map((pk) => {
      const size = 14 + Math.round((parseFloat(pk) - 1) * 8); // 14px .. 38px square
      return el("label", { class: "pocket" }, [
        el("input", { type: "radio", name: "pocket", value: pk, checked: cur.pocket === pk, onchange: () => { cur.pocket = pk; renderEach(); } }),
        el("span", { class: "sqwrap" }, [el("span", { class: "sq", style: `width:${size}px;height:${size}px` })]),
        el("span", { class: "v", text: `${pk} × ${pk}` }),
        el("span", { class: "p", text: `from ${money(price(pk, cfg.lift_heights_in[0]))}` }),
      ]);
    }));
    const card1 = el("div", { class: "card" }, [
      el("div", { class: "card-head" }, [el("h3", {}, [el("span", { class: "n", text: "1" }), document.createTextNode("Pocket size")]), el("span", { class: "meta", text: "Square opening, inches" })]),
      el("p", { class: "help", text: `The pocket is the square opening the leg sits in. Pick the first size that is at least ${cfg.fit.clearance_in}" wider than the leg, or let the finder do it.` }),
      el("div", { class: "finder" }, [el("div", {}, [el("label", { text: "Leg width" }), el("div", { class: "in" }, [legInput, el("span", { class: "unit", text: "in" })])]), result]),
      pockets,
      el("p", { class: "hint", style: "margin:10px 0 0", text: "Round or rectangular leg? Use the widest measurement." }),
    ]);

    // 2. Lift
    const lifts = el("div", { class: "lifts" }, cfg.lift_heights_in.map((lift) => el("label", { class: "lift" }, [
      el("input", { type: "radio", name: "lift", value: String(lift), checked: cur.lift === lift, onchange: () => { cur.lift = lift; renderEach(); } }),
      el("span", { class: "bar", style: `height:${18 + lift * 14}px` }),
      el("span", {}, [el("span", { class: "v", text: `${lift}"` }), el("span", { class: "p", "data-lift-price": String(lift) })]),
    ])));
    const card2 = el("div", { class: "card" }, [
      el("div", { class: "card-head" }, [el("h3", {}, [el("span", { class: "n", text: "2" }), document.createTextNode("Lift height")]), el("span", { class: "meta", text: "How much higher the furniture sits" })]),
      el("p", { class: "help", text: "Price updates for the pocket you chose. Taller lifts use more material." }),
      lifts,
    ]);

    // 3. Finish (only on pages that opt in with data-finishes)
    const showFinishes = root.hasAttribute("data-finishes");
    const card3 = showFinishes ? el("div", { class: "card" }, [
      el("div", { class: "card-head" }, [el("h3", {}, [el("span", { class: "n", text: "3" }), document.createTextNode("Color")]), el("span", { class: "meta", text: "Same price in every color" })]),
      el("div", { class: "finishes" }, cfg.finishes.map((f) => el("label", { class: "finish" }, [
        el("input", { type: "radio", name: "finish", value: f.id, checked: cur.finish === f.id, onchange: () => { cur.finish = f.id; } }),
        el("span", { class: "dot", style: `background:${f.hex}` }),
        el("span", { text: f.name }),
      ]))),
    ]) : null;

    // 4. Quantity + add
    const eachEl = el("div", { class: "each" });
    const qtyInput = el("input", { type: "number", min: "1", max: String(p.max_qty_per_line), value: cur.qty, "aria-label": "Quantity", oninput: (e) => { cur.qty = Math.max(1, Math.min(p.max_qty_per_line, parseInt(e.target.value || "1", 10) || 1)); renderEach(); } });
    const errEl = el("p", { class: "error", role: "alert" });
    const card4 = el("div", { class: "card" }, [
      el("div", { class: "card-head" }, [el("h3", {}, [el("span", { class: "n", text: showFinishes ? "4" : "3" }), document.createTextNode("Quantity")]), el("span", { class: "meta", text: `Sold as a ${p.sold_as.label}` })]),
      el("div", { class: "addrow" }, [
        el("div", { class: "qty" }, [
          el("button", { type: "button", "aria-label": "Fewer", text: "−", onclick: () => { cur.qty = Math.max(1, cur.qty - 1); qtyInput.value = cur.qty; renderEach(); } }), qtyInput,
          el("button", { type: "button", "aria-label": "More", text: "+", onclick: () => { cur.qty = Math.min(p.max_qty_per_line, cur.qty + 1); qtyInput.value = cur.qty; renderEach(); } }),
        ]),
        eachEl,
        el("button", { class: "btn btn-primary", type: "button", text: "Add to order", onclick: () => {
          if (cart.length >= p.max_lines) { errEl.textContent = `Up to ${p.max_lines} sizes per order.`; return; }
          errEl.textContent = "";
          cart.push({ ...cur });
          persist();
          cur = { ...cur, notes: "" };
          renderOrder();
          $("#order").scrollIntoView({ behavior: "smooth", block: "nearest" });
        } }),
      ]),
      errEl,
    ]);

    function renderEach() {
      const unit = price(cur.pocket, cur.lift);
      fill(eachEl, el("b", { text: money(unit) }), document.createTextNode(`per ${p.sold_as.label}` + (cur.qty > 1 ? ` · ${money(unit * cur.qty)} for ${cur.qty}` : "")));
      root.querySelectorAll("[data-lift-price]").forEach((n) => (n.textContent = money(price(cur.pocket, Number(n.dataset.liftPrice)))));
    }

    fill(root, card1, card2, card3, card4);
    renderEach();
  }

  /* ---------- order ---------- */
  function renderOrder() {
    const root = $("#order");
    if (!root) return;
    const p = cfg.product;
    const t = totals();
    const errEl = el("p", { class: "error", role: "alert" });
    const checkoutBtn = el("button", { class: "btn btn-primary", type: "button", text: t.units ? `Checkout · ${money(t.total)}` : "Checkout", disabled: !t.units, onclick: () => checkout(checkoutBtn, errEl) });

    const table = cart.length
      ? el("table", {}, [
          el("thead", {}, [el("tr", {}, [el("th", { text: "Size" }), el("th", { text: "Qty" }), el("th", { class: "r", text: "Price" }), el("th", {})])]),
          el("tbody", {}, cart.map((l, i) => el("tr", {}, [
            el("td", {}, [el("div", { text: `${l.pocket} × ${l.pocket} pocket · ${l.lift}" lift` }), el("div", { class: "d", text: finishOf(l.finish).name }), l.notes ? el("div", { class: "d", text: l.notes }) : null]),
            el("td", { text: `${l.qty} × ${p.sold_as.label}` }),
            el("td", { class: "r", text: money(price(l.pocket, l.lift) * l.qty) }),
            el("td", { class: "r" }, [el("button", { type: "button", text: "Remove", onclick: () => { cart.splice(i, 1); persist(); renderOrder(); } })]),
          ]))),
        ])
      : el("p", { class: "empty", text: "Nothing in your order yet. Build a size above and add it; you can add several sizes and they ship together." });

    fill(root, 
      el("p", { class: "kicker", text: "Order summary" }),
      el("h3", { text: "Your order" }),
      el("p", { class: "sub", text: `Priced per ${p.sold_as.label} · made to order, ships in ${cfg.store.lead_time_days || "2–4"} business days` }),
      table,
      cart.length ? el("div", { class: "totals" }, [
        el("div", {}, [el("span", { class: "l", text: `${t.units} × ${p.sold_as.label}` }), el("span", { class: "r", text: money(t.subtotal) })]),
        t.disc ? el("div", { class: "sale" }, [el("span", { class: "l", text: `${t.disc.label}${t.disc.code_display ? ` · ${t.disc.code_display}` : ""}` }), el("span", { class: "r", text: `−${money(t.disc.cents)}` })]) : null,
        el("div", {}, [el("span", { class: "l", text: `Shipping · ${cfg.shipping.label}` }), el("span", { class: "r", text: money(t.shipping) })]),
        el("div", { class: "grand" }, [el("span", { text: "Total" }), el("span", { text: money(t.total) })]),
      ]) : null,
      cart.length ? el("div", { class: "actions" }, [
        el("span", { class: "secure", text: t.disc ? "Card, Apple Pay and Google Pay via Stripe." : "Card, Apple Pay and Google Pay via Stripe. Promo codes are entered on the payment page." }),
        checkoutBtn,
      ]) : null,
      errEl,
      el("ul", { class: "trust" }, [
        el("li", { text: `Made to order in ${cfg.store.ships_from || "Texas"}, ships in ${cfg.store.lead_time_days || "2–4"} business days` }),
        el("li", { text: "Wrong size or a defect? Email a photo within 30 days and we'll reprint it" }),
        el("li", { text: "Secure payment through Stripe. No account needed to order" }),
      ]),
    );

    const bar = $("#stickybar");
    if (bar) {
      bar.hidden = !cart.length;
      bar.querySelector(".sum").replaceChildren(el("b", { text: money(t.total) }), document.createTextNode(`· ${t.units} × ${p.sold_as.label}${t.disc ? " · sale applied" : ""}`));
      const b = bar.querySelector(".btn"); b.onclick = () => { $("#order").scrollIntoView({ behavior: "smooth" }); checkoutBtn.focus(); };
    }
  }

  async function checkout(btn, errEl) {
    if (!cart.length) return;
    errEl.textContent = "";
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = "Opening secure checkout…";
    try {
      const r = await fetch("/api/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items: cart }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.url) throw new Error(data.error || "Checkout is unavailable right now. Please try again in a minute.");
      location.assign(data.url);
    } catch (e) {
      errEl.textContent = e.message;
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  async function renderSuccess() {
    const root = $("#receipt");
    if (!root) return;
    try { localStorage.removeItem("liftnest-order"); } catch (e) {}
    document.dispatchEvent(new CustomEvent("liftnest:cart"));
    fetch("/api/auth/me", { cache: "no-store" }).then((r) => r.json()).then((me) => { if (me && me.email) fetch("/api/cart", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ cart: [] }) }); }).catch(() => {});
    const id = new URLSearchParams(location.search).get("session_id");
    if (!id) return;
    try {
      const r = await fetch(`/api/order-status?session_id=${encodeURIComponent(id)}`);
      if (!r.ok) return;
      const o = await r.json();
      fill(root, 
        el("p", { text: `${o.unit_count ? o.unit_count + " × " + cfg.product.sold_as.label : "Your order"} — ${money(o.amount_total)} paid.` }),
        o.summary ? el("p", { class: "muted", text: o.summary.split(" | ").join("; ") }) : null,
        o.email ? el("p", { text: `Stripe has emailed a receipt to ${o.email}.` }) : null,
      );
    } catch (e) { /* keep generic message */ }
  }

  loadConfig().then((c) => {
    cfg = c;
    renderStatic();
    if ($("#configurator")) {
      try { cart = JSON.parse(localStorage.getItem("liftnest-order") || "[]"); } catch (e) { cart = []; }
      cart = cart.filter((l) => l && cfg.price_matrix_cents[l.pocket] && cfg.lift_heights_in.includes(l.lift) && finishOf(l.finish));
      cur = fresh();
      renderConfigurator();
      renderOrder();
      if (new URLSearchParams(location.search).get("cancelled")) { const n = $("#cancelled"); if (n) n.hidden = false; }
      if (window.liftnestMe) syncCart(window.liftnestMe);
      document.addEventListener("liftnest:auth", (e) => syncCart(e.detail));
    }
    renderSuccess();
  }).catch((e) => {
    const n = $("#configurator") || $("#receipt");
    if (n) n.textContent = "The configurator could not load. Please refresh in a moment.";
    console.error(e);
  });
})();
