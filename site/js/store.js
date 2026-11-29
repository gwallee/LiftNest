/* Storefront script: loads the catalog, renders the grid and the product configurator, and starts Stripe Checkout. */
(function () {
  const fmt = (cents, cur) => new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD" }).format(cents / 100);
  const $ = (sel, root) => (root || document).querySelector(sel);
  const el = (tag, attrs, children) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k === "html") n.innerHTML = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined) n.setAttribute(k, v);
    }
    for (const c of children || []) n.append(c);
    return n;
  };

  async function loadCatalog() {
    // Live catalog from the Worker; the static file is the fallback when running the site alone.
    for (const url of ["/api/products", "products.json"]) {
      try {
        const r = await fetch(url, { cache: "no-store" });
        if (r.ok) return await r.json();
      } catch (e) { /* try next */ }
    }
    throw new Error("Catalog unavailable");
  }

  async function loadDiscounts() {
    try {
      const r = await fetch("/api/discounts", { cache: "no-store" });
      if (r.ok) return (await r.json()).rules || [];
    } catch (e) { /* ignore */ }
    return [];
  }

  function priceHtml(p) {
    const onSale = p.compare_at_cents && p.compare_at_cents > p.price_cents;
    return `<span class="${onSale ? "sale" : ""}">${fmt(p.price_cents, p.currency)}</span>` + (onSale ? `<span class="was">${fmt(p.compare_at_cents, p.currency)}</span>` : "");
  }

  function applyStore(cat) {
    document.querySelectorAll("[data-store-name]").forEach((n) => (n.textContent = cat.store.name));
    document.querySelectorAll("[data-store-tagline]").forEach((n) => (n.textContent = cat.store.tagline || ""));
    document.querySelectorAll("[data-etsy-shop]").forEach((n) => { if (cat.store.etsy_shop_url) n.href = cat.store.etsy_shop_url; else n.remove(); });
    document.querySelectorAll("[data-contact-email]").forEach((n) => { n.href = "mailto:" + cat.store.contact_email; n.textContent = cat.store.contact_email; });
  }

  function renderGrid(cat, rules) {
    const grid = $("#grid");
    if (!grid) return;
    grid.replaceChildren();
    const products = cat.products.filter((p) => p.active).sort((a, b) => (b.featured === true) - (a.featured === true));
    for (const p of products) {
      const soldOut = p.quantity !== null && p.quantity !== undefined && p.quantity <= 0;
      grid.append(
        el("a", { class: "card", href: `product?p=${encodeURIComponent(p.slug)}` }, [
          el("div", { class: "thumb" }, [el("img", { src: p.images[0], alt: p.title, loading: "lazy" })]),
          el("div", { class: "body" }, [
            p.made_to_order ? el("span", { class: "badge", text: "Made to order" }) : soldOut ? el("span", { class: "badge", text: "Sold out" }) : el("span", { class: "badge", text: "In stock" }),
            el("h3", { text: p.title }),
            el("p", { text: p.subtitle || "" }),
            el("div", { class: "price", html: priceHtml(p) + (p.unit_label ? `<span class="unit"> / ${p.unit_label}</span>` : "") }),
          ]),
        ]),
      );
    }
    const promo = $("#promo");
    if (promo && rules.length) { promo.textContent = rules[0].label; promo.hidden = false; }
  }

  function renderProduct(cat, rules) {
    const root = $("#product");
    if (!root) return;
    const slug = new URLSearchParams(location.search).get("p");
    const p = cat.products.find((x) => x.slug === slug && x.active) || cat.products.find((x) => x.featured && x.active) || cat.products[0];
    if (!p) { root.textContent = "Product not found."; return; }
    document.title = `${p.title} · ${cat.store.name}`;
    history.replaceState(null, "", `product?p=${encodeURIComponent(p.slug)}`);

    const soldOut = p.quantity !== null && p.quantity !== undefined && p.quantity <= 0;
    const maxQty = Math.min(p.max_qty || 20, p.quantity === null || p.quantity === undefined ? 999 : p.quantity);
    const state = { qty: 1, options: {} };
    for (const o of p.options || []) state.options[o.key] = o.values[0].label;

    // Gallery
    const main = el("img", { src: p.images[0], alt: p.title });
    const thumbs = el("div", { class: "thumbs" });
    p.images.forEach((src, i) => {
      const b = el("button", { type: "button", "aria-label": `Photo ${i + 1}`, "aria-current": i === 0 ? "true" : "false", onclick: () => { main.src = src; thumbs.querySelectorAll("button").forEach((x, j) => x.setAttribute("aria-current", j === i ? "true" : "false")); } }, [el("img", { src, alt: "" })]);
      thumbs.append(b);
    });
    const gallery = el("div", { class: "gallery" }, [el("div", { class: "main" }, [main]), p.images.length > 1 ? thumbs : ""]);

    // Configurator
    const unitCents = () => p.price_cents + (p.options || []).reduce((s, o) => s + ((o.values.find((v) => v.label === state.options[o.key]) || {}).price_delta_cents || 0), 0);
    const priceLine = el("div", { class: "price" });
    const totalEl = el("strong");
    const errEl = el("p", { class: "error", role: "alert" });
    const refresh = () => {
      priceLine.innerHTML = priceHtml({ ...p, price_cents: unitCents() }) + (p.unit_label ? `<span class="unit">per ${p.unit_label}</span>` : "");
      totalEl.textContent = fmt(unitCents() * state.qty, p.currency);
      qtyInput.value = state.qty;
      promoNote.hidden = !rules.some((r) => (!r.skus || r.skus.includes(p.sku)) && (r.min_qty === undefined || state.qty >= r.min_qty));
    };

    const form = el("form", { onsubmit: (e) => { e.preventDefault(); checkout(); } });
    for (const o of p.options || []) {
      const fs = el("fieldset", {}, [el("legend", { text: o.name })]);
      if (o.help) fs.append(el("p", { class: "help", text: o.help }));
      const chips = el("div", { class: "chips" });
      for (const v of o.values) {
        const input = el("input", { type: "radio", name: o.key, value: v.label, onchange: () => { state.options[o.key] = v.label; refresh(); } });
        if (state.options[o.key] === v.label) input.checked = true;
        const delta = v.price_delta_cents ? el("span", { class: "delta", text: (v.price_delta_cents > 0 ? "+" : "−") + fmt(Math.abs(v.price_delta_cents), p.currency) }) : "";
        chips.append(el("label", {}, [input, el("span", { text: v.label }), delta]));
      }
      fs.append(chips);
      form.append(fs);
    }

    const qtyInput = el("input", { type: "number", min: "1", max: String(maxQty), value: "1", "aria-label": "Quantity", oninput: () => { state.qty = Math.max(1, Math.min(maxQty, parseInt(qtyInput.value || "1", 10) || 1)); refresh(); } });
    form.append(
      el("fieldset", {}, [
        el("legend", { text: "Quantity" }),
        p.unit_label ? el("p", { class: "help", text: `Each unit is one ${p.unit_label}.` }) : "",
        el("div", { class: "qty" }, [
          el("button", { type: "button", "aria-label": "Decrease", onclick: () => { state.qty = Math.max(1, state.qty - 1); refresh(); } , text: "−" }),
          qtyInput,
          el("button", { type: "button", "aria-label": "Increase", onclick: () => { state.qty = Math.min(maxQty, state.qty + 1); refresh(); }, text: "+" }),
        ]),
      ]),
    );

    let notesEl = null;
    if (p.notes_prompt) {
      notesEl = el("textarea", { name: "notes", maxlength: "500", placeholder: p.notes_prompt, "aria-label": p.notes_prompt });
      form.append(el("fieldset", {}, [el("legend", { text: "Notes for the maker" }), notesEl]));
    }

    const promoNote = el("div", { class: "notice", hidden: "" , text: rules.filter((r) => !r.skus || r.skus.includes(p.sku)).map((r) => r.label).join(" · ") || "" });
    const buyBtn = el("button", { class: "btn btn-primary", type: "submit", text: soldOut ? "Sold out" : "Buy now" });
    if (soldOut) buyBtn.disabled = true;
    form.append(
      promoNote,
      el("div", { class: "total" }, [el("span", { text: "Total before shipping" }), totalEl]),
      buyBtn,
      p.etsy_url ? el("a", { class: "btn btn-ghost", href: p.etsy_url, target: "_blank", rel: "noopener", text: "Shop on Etsy instead" }) : "",
      errEl,
      el("p", { class: "fineprint", text: "Secure checkout by Stripe. Cards, Apple Pay and Google Pay accepted. Have a promo code? Enter it on the payment page." + (p.made_to_order ? " Made to order: allow a few days before it ships." : "") }),
    );

    async function checkout() {
      errEl.textContent = "";
      buyBtn.disabled = true;
      const label = buyBtn.textContent;
      buyBtn.textContent = "Taking you to checkout…";
      try {
        const r = await fetch("/api/checkout", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sku: p.sku, qty: state.qty, options: state.options, notes: notesEl ? notesEl.value : "" }),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok || !data.url) throw new Error(data.error || "Checkout is unavailable right now.");
        location.assign(data.url);
      } catch (e) {
        errEl.textContent = e.message;
        buyBtn.disabled = false;
        buyBtn.textContent = label;
      }
    }

    const buy = el("div", { class: "buy" }, [
      el("h1", { text: p.title }),
      el("p", { class: "subtitle", text: p.subtitle || "" }),
      priceLine,
      new URLSearchParams(location.search).get("cancelled") ? el("div", { class: "notice", text: "Checkout was cancelled. Your configuration is still here." }) : "",
      form,
      el("div", { class: "desc", text: p.description_md }),
    ]);
    root.replaceChildren(gallery, buy);
    refresh();
  }

  async function renderSuccess() {
    const root = $("#receipt");
    if (!root) return;
    const id = new URLSearchParams(location.search).get("session_id");
    if (!id) return;
    try {
      const r = await fetch(`/api/order-status?session_id=${encodeURIComponent(id)}`);
      if (!r.ok) return;
      const o = await r.json();
      root.replaceChildren(
        el("p", { text: `${o.qty ? o.qty + " × " : ""}${o.summary || "Your order"} — ${fmt(o.amount_total, (o.currency || "usd").toUpperCase())} paid.` }),
        o.email ? el("p", { text: `A receipt from Stripe is on its way to ${o.email}.` }) : "",
      );
    } catch (e) { /* leave the generic message */ }
  }

  loadCatalog().then(async (cat) => {
    applyStore(cat);
    const rules = await loadDiscounts();
    renderGrid(cat, rules);
    renderProduct(cat, rules);
    renderSuccess();
  }).catch((e) => {
    const grid = $("#grid") || $("#product");
    if (grid) grid.textContent = "The catalog could not be loaded. Please try again shortly.";
    console.error(e);
  });
})();
