/* Riser configurator: loads pricing config from the Worker, renders the steps and the live order summary, and starts Stripe Checkout. */
(function () {
  const $ = (sel, root) => (root || document).querySelector(sel);
  const el = (tag, attrs, children) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k === "html") n.innerHTML = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (k === "checked" || k === "disabled" || k === "open") { if (v) n[k] = true; }
      else if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children || []) if (c !== null && c !== undefined && c !== false) n.append(c);
    return n;
  };
  const money = (cents, cur) => new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD" }).format(cents / 100);
  const money2 = (cents) => (cents === 0 ? "included" : (cents > 0 ? "+" : "−") + money(Math.abs(cents)));
  const inch = (n) => `${Number(n).toFixed(2)}"`;
  const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';

  let cfg = null;
  let cur = null;         // the size being configured
  let cart = [];          // sizes already added
  let editingIndex = -1;  // >= 0 while a cart line is being edited

  async function loadConfig() {
    for (const url of ["/api/config", "/risers.json"]) {
      try {
        const r = await fetch(url, { cache: "no-store" });
        if (r.ok) { const c = await r.json(); c.discounts = c.discounts || []; return c; }
      } catch (e) { /* try next */ }
    }
    throw new Error("Config unavailable");
  }

  const midpoint = (range) => Math.round(((range.min_in + range.max_in) / 2) * 100) / 100;
  const inRange = (v, range) => v > range.min_in && v <= range.max_in;
  const maxHeightIndex = (baseId) => {
    const cap = cfg.max_height_by_base[baseId];
    const i = cap ? cfg.height_ranges.findIndex((h) => h.id === cap) : -1;
    return i === -1 ? cfg.height_ranges.length - 1 : i;
  };
  const allColors = () => cfg.color_groups.flatMap((g) => g.colors);
  const find = (list, id) => list.find((x) => x.id === id);

  function freshLine() {
    const base = cfg.base_ranges[1] || cfg.base_ranges[0];
    const height = cfg.height_ranges[1] || cfg.height_ranges[0];
    return { type: cfg.types[0].id, base: base.id, height: height.id, width_in: midpoint(base), depth_in: midpoint(base), height_in: midpoint(height), load_lbs: cfg.default_load_lbs, color: allColors()[0].id, extras: [], notes: "", qty: 4 };
  }

  function unitCents(line) {
    const t = find(cfg.types, line.type), b = find(cfg.base_ranges, line.base), h = find(cfg.height_ranges, line.height);
    const extras = line.extras.reduce((s, id) => s + ((find(cfg.extras, id) || {}).price_cents || 0), 0);
    return b.price_cents + h.price_cents + t.price_delta_cents + extras;
  }
  const title = (line) => `${find(cfg.types, line.type).name} · ${inch(line.width_in)} × ${inch(line.depth_in)} × ${inch(line.height_in)} tall`;

  function validate(line) {
    const b = find(cfg.base_ranges, line.base), h = find(cfg.height_ranges, line.height);
    const errs = {};
    const long = Math.max(line.width_in, line.depth_in), short = Math.min(line.width_in, line.depth_in);
    if (!Number.isFinite(line.width_in) || !Number.isFinite(line.depth_in)) errs.dims = "Enter the base width and depth.";
    else if (!inRange(long, b)) errs.dims = `Your longer base side must be within ${b.label}. Pick the matching base range above, or change the number.`;
    else if (short < cfg.min_short_side_in) errs.dims = `Base sides must be at least ${inch(cfg.min_short_side_in)}.`;
    if (!Number.isFinite(line.height_in) || !inRange(line.height_in, h)) errs.height = `Height must be within ${h.label}.`;
    if (cfg.height_ranges.findIndex((x) => x.id === line.height) > maxHeightIndex(line.base)) errs.height = "That height needs a wider base.";
    if (!Number.isFinite(line.load_lbs) || line.load_lbs < 1 || line.load_lbs > cfg.max_load_lbs) errs.load = `Enter the total weight, 1 to ${cfg.max_load_lbs} lbs.`;
    return errs;
  }

  function discountFor(riserCount, subtotal) {
    for (const r of cfg.discounts) {
      if (r.min_qty !== undefined && riserCount < r.min_qty) continue;
      if (r.min_subtotal_cents !== undefined && subtotal < r.min_subtotal_cents) continue;
      const cents = r.percent_off ? Math.round((subtotal * r.percent_off) / 100) : Math.min(subtotal, r.amount_off_cents || 0);
      return { ...r, cents };
    }
    return null;
  }

  /* ---------- rendering ---------- */
  function renderStatic() {
    document.querySelectorAll("[data-store-name]").forEach((n) => (n.textContent = cfg.store.name));
    document.querySelectorAll("[data-etsy-shop]").forEach((n) => { if (cfg.store.etsy_shop_url) n.href = cfg.store.etsy_shop_url; else n.remove(); });
    document.querySelectorAll("[data-contact-email]").forEach((n) => { n.href = "mailto:" + cfg.store.contact_email; n.textContent = cfg.store.contact_email; });
    document.querySelectorAll("[data-lead-time]").forEach((n) => (n.textContent = cfg.store.lead_time || ""));
    document.querySelectorAll("[data-clearance]").forEach((n) => (n.textContent = inch(cfg.clearance_in)));
    document.querySelectorAll("[data-shipping]").forEach((n) => (n.textContent = `${money(cfg.shipping.base_cents)} + ${money(cfg.shipping.per_riser_cents)} per riser`));
    document.querySelectorAll("[data-size-count]").forEach((n) => (n.textContent = String(cfg.base_ranges.length)));
    const banner = cfg.discounts.find((r) => r.banner);
    const bar = $("#salebar");
    if (bar && banner) {
      bar.replaceChildren(el("span", { class: "pill", text: "SALE" }), el("b", { text: banner.label }), banner.detail ? el("span", { text: " · " + banner.detail }) : null);
      bar.hidden = false;
    }
  }

  function tilesRadio(name, items, selected, onPick, renderItem, disabledFn) {
    const wrap = el("div", { class: "tiles" + (items.length <= 4 ? " two" : "") });
    for (const it of items) {
      const dis = disabledFn ? disabledFn(it) : false;
      const input = el("input", { type: "radio", name, value: it.id, checked: it.id === selected && !dis, disabled: dis, onchange: () => onPick(it) });
      wrap.append(el("label", { class: "tile" }, [input, ...renderItem(it, dis)]));
    }
    return wrap;
  }

  function renderConfigurator() {
    const root = $("#configurator");
    const baseRange = find(cfg.base_ranges, cur.base), heightRange = find(cfg.height_ranges, cur.height);
    const maxH = maxHeightIndex(cur.base);
    const heavyType = cfg.types.find((t) => t.id !== cfg.types[0].id);

    const typeSec = el("section", {}, [
      el("div", { class: "step-head" }, [el("h3", { text: "Riser type" })]),
      tilesRadio("type", cfg.types, cur.type, (t) => { cur.type = t.id; update(); }, (t) => [el("span", { class: "t", text: t.name }), el("span", { class: "s", text: (t.blurb || "") + (t.price_delta_cents ? ` · ${money2(t.price_delta_cents)} each` : "") })]),
    ]);

    const baseSec = el("section", {}, [
      el("div", { class: "step-head" }, [el("h3", { text: "1. Base size" }), el("span", { class: "aside", text: "Riser footprint, after clearance" })]),
      el("p", { class: "step-help", text: `Choose the one-inch range your riser's opening should be, after adding ${inch(cfg.clearance_in)} of clearance to the leg. A 1" × 1" leg needs a base range that includes 1.25".` }),
      tilesRadio("base", cfg.base_ranges, cur.base, (b) => {
        cur.base = b.id;
        if (!inRange(Math.max(cur.width_in, cur.depth_in), b)) { cur.width_in = midpoint(b); cur.depth_in = midpoint(b); }
        const hi = cfg.height_ranges.findIndex((x) => x.id === cur.height);
        if (hi > maxHeightIndex(b.id)) { cur.height = cfg.height_ranges[maxHeightIndex(b.id)].id; cur.height_in = midpoint(find(cfg.height_ranges, cur.height)); }
        update();
      }, (b) => [el("span", { class: "t", text: b.label }), el("span", { class: "s", text: money(b.price_cents) })]),
    ]);

    const heightSec = el("section", {}, [
      el("div", { class: "step-head" }, [el("h3", { text: "2. Height" }), el("span", { class: "aside", text: "How far you're lifting" })]),
      el("p", { class: "step-help", text: "Choose the one-inch range for the lift you want." }),
      tilesRadio("height", cfg.height_ranges, cur.height, (h) => { cur.height = h.id; if (!inRange(cur.height_in, h)) cur.height_in = midpoint(h); update(); },
        (h, dis) => [el("span", { class: "t", text: h.label }), el("span", { class: "s", text: dis ? "Needs a wider base" : money2(h.price_cents) })],
        (h) => cfg.height_ranges.indexOf(h) > maxH),
      maxH < cfg.height_ranges.length - 1 ? el("div", { class: "info", html: `With a <b>${baseRange.label} base</b>, heights above ${cfg.height_ranges[maxH].max_in}" are unavailable. A narrow footprint lifted that high gets tip-prone; step up a base size to unlock taller risers.` }) : null,
    ]);

    // Dimension and load fields update their warnings in place: a full re-render here would swallow a click on the next tile.
    const fields = {};
    const warnDims = el("div", { class: "warn", hidden: true });
    const warnHeight = el("div", { class: "warn", hidden: true });
    const warnLoad = el("div", { class: "warn", hidden: true });
    const warnHeavy = el("div", { class: "warn", hidden: true, html: heavyType ? `Over ${cfg.heavy_duty_suggested_above_lbs} lbs total? We recommend the <b>${heavyType.name}</b> type for a deeper pocket and thicker walls.` : "" });
    const refreshDims = () => {
      const e = validate(cur);
      warnDims.textContent = e.dims || ""; warnDims.hidden = !e.dims;
      warnHeight.textContent = e.height || ""; warnHeight.hidden = !e.height;
      warnLoad.textContent = e.load || ""; warnLoad.hidden = !e.load;
      warnHeavy.hidden = !(heavyType && cur.type !== heavyType.id && cur.load_lbs > cfg.heavy_duty_suggested_above_lbs);
      for (const [k, f] of Object.entries(fields)) f.classList.toggle("invalid", !!e[k]);
    };
    const numField = (label, key, hint, cls) => {
      const input = el("input", { type: "number", step: "0.01", min: "0", inputmode: "decimal", value: Number.isFinite(cur[key]) ? cur[key] : "", "aria-label": label,
        oninput: (e) => { cur[key] = parseFloat(e.target.value); refreshDims(); renderSummary(); } });
      const f = el("div", { class: "field" }, [el("label", { text: label }), el("div", { class: "unit-wrap" }, [input, el("span", { class: "unit", text: "in" })]), el("div", { class: "hint", text: hint })]);
      fields[cls] = fields[cls] || f;
      return f;
    };
    const dimsSec = el("section", {}, [
      el("div", { class: "step-head" }, [el("h3", { text: "3. Exact dimensions" }), el("span", { class: "aside", text: "Inside opening of the riser" })]),
      el("p", { class: "step-help", text: "Decimals welcome. These are the dimensions of the riser's opening, not the furniture leg. Measure the leg, add clearance, enter the result." }),
      el("div", { class: "tip", html: `<b>Sizing tip:</b> add at least <b>${inch(cfg.clearance_in)} of clearance</b> on every side so the leg drops in easily and sits flat. A 1" × 1" leg becomes a 1.25" × 1.25" opening.` }),
      el("div", { class: "dims" }, [
        numField("Base width", "width_in", `Within ${baseRange.label}, including clearance`, "dims"),
        numField("Base depth", "depth_in", `Within ${baseRange.label} (or shorter, for rectangular legs)`, "dims"),
        numField("Height", "height_in", `Within ${heightRange.label}`, "height"),
      ]),
      warnDims,
      warnHeight,
      el("p", { class: "step-help", style: "margin-top:12px", text: `Rectangular leg? Choose the range for your longer side. The shorter side can be below that range, down to ${inch(cfg.min_short_side_in)}.` }),
      el("div", { class: "field", style: "margin-top:14px" }, [
        el("label", { text: "Total weight the risers will hold" }),
        el("div", { class: "unit-wrap", style: "max-width:220px" }, [
          el("input", { type: "number", step: "1", min: "1", max: String(cfg.max_load_lbs), inputmode: "numeric", value: cur.load_lbs, "aria-label": "Total weight in pounds", oninput: (e) => { cur.load_lbs = parseInt(e.target.value, 10); refreshDims(); renderSummary(); } }),
          el("span", { class: "unit", text: "lbs" }),
        ]),
        el("div", { class: "hint", text: "Furniture plus everything on it: a bed frame, mattress and the people sleeping on it, for example. The default is a typical chair or desk." }),
      ]),
      warnLoad,
      warnHeavy,
    ]);
    refreshDims();

    const colorSec = el("section", {}, [
      el("div", { class: "step-head" }, [el("h3", { text: "4. Color" }), el("span", { class: "aside", text: "No extra cost" })]),
    ]);
    for (const g of cfg.color_groups) {
      colorSec.append(el("div", { class: "group-label", text: g.name }));
      colorSec.append(tilesRadio("color", g.colors, cur.color, (c) => { cur.color = c.id; update(); }, (c) => [el("span", { class: "t" }, [el("span", { class: "swatch", style: `background:${c.hex}` }), document.createTextNode(c.name)])]));
    }
    colorSec.append(el("p", { class: "step-help", style: "margin-top:10px", text: "All colors are the same price. Printed color may vary slightly from the screen." }));

    const extrasSec = el("section", {}, [
      el("details", { class: "more", open: cur.extras.length > 0 }, [
        el("summary", {}, [el("span", { text: "Customize more: " + cfg.extras.map((e) => e.name.toLowerCase()).join(", ") }), el("span", { class: "aside", text: "Optional" })]),
        el("div", { class: "body" }, cfg.extras.map((x) => el("label", { class: "check" }, [
          el("input", { type: "checkbox", checked: cur.extras.includes(x.id), onchange: (e) => { cur.extras = e.target.checked ? [...cur.extras, x.id] : cur.extras.filter((id) => id !== x.id); update(); } }),
          el("div", {}, [el("div", { class: "t", text: x.name }), el("div", { class: "s", text: x.blurb || "" })]),
          el("div", { class: "p", text: `${money2(x.price_cents)} each` }),
        ]))),
      ]),
    ]);

    const notesSec = el("section", {}, [
      el("details", { class: "more", open: cur.notes.length > 0 }, [
        el("summary", {}, [el("span", { text: "5. Custom shapes & notes" }), el("span", { class: "aside", text: "Optional" })]),
        el("div", { class: "body" }, [
          el("p", { class: "step-help", text: "Round, oval, L-shaped, triangular, tapered or angled legs: describe the shape and the measurements here and we'll model the opening to match. Anything else we should know goes here too." }),
          el("textarea", { maxlength: String(cfg.notes_max_chars), placeholder: 'e.g. Round leg, 1.5" diameter at the bottom, tapers to 1.25" two inches up', oninput: (e) => { cur.notes = e.target.value; }, text: cur.notes }),
          el("div", { class: "hint", style: "font-size:12px;color:var(--muted);margin-top:4px", text: `${cfg.notes_max_chars} characters max` }),
        ]),
      ]),
    ]);

    root.replaceChildren(typeSec, baseSec, heightSec, dimsSec, colorSec, extrasSec, notesSec);
  }

  function renderSummary() {
    const root = $("#summary");
    const errs = validate(cur);
    const valid = Object.keys(errs).length === 0;
    const unit = unitCents(cur);
    const t = find(cfg.types, cur.type), b = find(cfg.base_ranges, cur.base), h = find(cfg.height_ranges, cur.height), c = find(allColors(), cur.color);

    const allLines = [...cart, ...(valid ? [cur] : [])];
    const riserCount = allLines.reduce((s, l) => s + l.qty, 0);
    const subtotal = allLines.reduce((s, l) => s + unitCents(l) * l.qty, 0);
    const disc = riserCount > 0 ? discountFor(riserCount, subtotal) : null;
    const shipping = riserCount > 0 ? cfg.shipping.base_cents + cfg.shipping.per_riser_cents * riserCount : 0;
    const total = subtotal - (disc ? disc.cents : 0) + shipping;

    const row = (l, r, cls) => el("div", { class: "row " + (cls || "") }, [el("span", { class: "l", html: l }), el("span", { class: "r", html: r })]);
    const qtyInput = el("input", { type: "number", min: "1", max: String(cfg.max_qty_per_line), value: cur.qty, "aria-label": "Quantity of this size", oninput: (e) => { cur.qty = Math.max(1, Math.min(cfg.max_qty_per_line, parseInt(e.target.value || "1", 10) || 1)); renderSummary(); } });
    const errEl = el("p", { class: "error", role: "alert" });
    const buyBtn = el("button", { class: "btn btn-primary btn-block", type: "button", text: riserCount ? `Checkout, ${money(total)}` : "Checkout", disabled: !riserCount, onclick: () => checkout(buyBtn, errEl) });

    const cartList = el("ul", { class: "cart" }, cart.map((l, i) => el("li", {}, [
      el("div", {}, [el("div", { text: `${l.qty} × ${title(l)}` }), el("div", { class: "d", text: `${find(allColors(), l.color).name} · ${money(unitCents(l))} each` })]),
      el("div", {}, [
        el("button", { type: "button", text: "Edit", onclick: () => { cur = { ...l, extras: [...l.extras] }; editingIndex = i; cart.splice(i, 1); persist(); update(); window.scrollTo({ top: $("#configure").offsetTop - 70, behavior: "smooth" }); } }),
        document.createTextNode(" · "),
        el("button", { type: "button", text: "Remove", onclick: () => { cart.splice(i, 1); persist(); renderSummary(); } }),
      ]),
    ])));

    root.replaceChildren(
      el("p", { class: "eyebrow", text: "Order summary" }),
      el("h3", { text: editingIndex >= 0 ? "Editing a size" : "Custom riser" }),
      el("p", { class: "sub", text: "Priced individually · most furniture needs 4" }),
      el("p", { class: "lead-time", html: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg> Made to order · ${cfg.store.lead_time || ""}` }),
      el("div", { class: "rows" }, [
        row(`Base range <b>${b.label}</b>`, money(b.price_cents)),
        row(`Height range <b>${h.label}</b>`, money2(h.price_cents)),
        t.price_delta_cents ? row(`${t.name}`, money2(t.price_delta_cents)) : null,
        ...cur.extras.map((id) => { const x = find(cfg.extras, id); return row(x.name, money2(x.price_cents)); }),
        row("Price each", money(unit), "strong"),
        row("Your dimensions", valid ? `${inch(cur.width_in)} × ${inch(cur.depth_in)} base · ${inch(cur.height_in)} tall` : `<span style="color:#b4432e">fix the numbers above</span>`),
        row("Total load", `${Number.isFinite(cur.load_lbs) ? cur.load_lbs : "?"} lbs`),
        row("Color", c.name),
        el("div", { class: "row" }, [el("span", { class: "l", text: "Quantity of this size" }), el("div", { class: "qty" }, [
          el("button", { type: "button", "aria-label": "Decrease", text: "−", onclick: () => { cur.qty = Math.max(1, cur.qty - 1); renderSummary(); } }), qtyInput,
          el("button", { type: "button", "aria-label": "Increase", text: "+", onclick: () => { cur.qty = Math.min(cfg.max_qty_per_line, cur.qty + 1); renderSummary(); } }),
        ])]),
      ]),
      el("button", { class: "btn btn-outline btn-block add-size", type: "button", text: editingIndex >= 0 ? "Save this size" : "+ Add another size", disabled: !valid || cart.length + 1 >= cfg.max_lines, onclick: () => { cart.push({ ...cur, extras: [...cur.extras] }); editingIndex = -1; cur = { ...cur, notes: "", extras: [...cur.extras] }; persist(); update(); } }),
      el("p", { class: "hint", text: editingIndex >= 0 ? "Save puts this size back in your order." : "Need each riser a different size? Add this one, then configure the next. They ship together in one order." }),
      cart.length ? el("div", { class: "group-label", text: "Sizes in your order" }) : null,
      cart.length ? cartList : null,
      disc ? el("div", { class: "sale-box", html: `<b>Sale applied: ${disc.label}</b>${disc.detail ? `<br><span class="muted">${disc.detail}</span>` : ""}` }) : null,
      el("div", { class: "rows", style: "margin-top:12px" }, [
        row(`Risers (${riserCount})`, disc ? `<span class="was">${money(subtotal)}</span>` : money(subtotal)),
        disc ? row(`Discount${disc.code_display ? ` (<b>${disc.code_display}</b>)` : ""}`, `−${money(disc.cents)}`) : null,
        row(`Shipping (US) <span class="muted">${money(cfg.shipping.base_cents)} + ${money(cfg.shipping.per_riser_cents)} per riser</span>`, money(shipping)),
      ]),
      el("div", { class: "total" }, [el("span", { text: "Total" }), el("span", { class: "amount", text: money(total) })]),
      buyBtn,
      el("p", { class: "secure", text: disc ? "Secure payment through Stripe · No account required" : "Secure payment through Stripe · No account required · Promo code? Enter it on the payment page" }),
      errEl,
      el("ul", { class: "trust" }, [
        el("li", { html: `${ICON_CHECK}<span>Made to order, ${cfg.store.lead_time || "ships within days"}</span>` }),
        el("li", { html: `${ICON_CHECK}<span>Wrong size or a defect? Email a photo within 30 days and we'll remake it</span>` }),
        el("li", { html: `${ICON_CHECK}<span>Add ${inch(cfg.clearance_in)} of clearance to your measured leg before entering it</span>` }),
        el("li", { html: `${ICON_CHECK}<span>Indoor use only. Keep risers out of direct sunlight and extreme heat</span>` }),
      ]),
    );
  }

  async function checkout(btn, errEl) {
    const errs = validate(cur);
    const items = [...cart, ...(Object.keys(errs).length === 0 ? [cur] : [])].map((l) => ({ ...l, extras: [...l.extras] }));
    if (!items.length) { errEl.textContent = "Finish the size above or add one to your order first."; return; }
    errEl.textContent = "";
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = "Taking you to secure checkout…";
    try {
      const r = await fetch("/api/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.url) throw new Error(data.error || "Checkout is unavailable right now. Please try again in a minute.");
      persist();
      location.assign(data.url);
    } catch (e) {
      errEl.textContent = e.message;
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  function persist() { try { sessionStorage.setItem("wogw-cart", JSON.stringify(cart)); } catch (e) {} }
  function update() { renderConfigurator(); renderSummary(); }

  async function renderSuccess() {
    const root = $("#receipt");
    if (!root) return;
    try { sessionStorage.removeItem("wogw-cart"); } catch (e) {}
    const id = new URLSearchParams(location.search).get("session_id");
    if (!id) return;
    try {
      const r = await fetch(`/api/order-status?session_id=${encodeURIComponent(id)}`);
      if (!r.ok) return;
      const o = await r.json();
      root.replaceChildren(
        el("p", { text: `${o.riser_count ? o.riser_count + " risers" : "Your order"} — ${money(o.amount_total, (o.currency || "usd").toUpperCase())} paid.` }),
        o.summary ? el("p", { class: "muted", text: o.summary.split(" | ").join("; ") }) : null,
        o.email ? el("p", { text: `A receipt from Stripe is on its way to ${o.email}.` }) : null,
      );
    } catch (e) { /* keep the generic message */ }
  }

  loadConfig().then((c) => {
    cfg = c;
    renderStatic();
    if ($("#configurator")) {
      try { cart = JSON.parse(sessionStorage.getItem("wogw-cart") || "[]"); } catch (e) { cart = []; }
      cart = cart.filter((l) => l && find(cfg.types, l.type) && find(cfg.base_ranges, l.base) && find(cfg.height_ranges, l.height) && find(allColors(), l.color));
      cur = freshLine();
      update();
      if (new URLSearchParams(location.search).get("cancelled")) { const n = $("#cancelled"); if (n) n.hidden = false; }
    }
    renderSuccess();
  }).catch((e) => {
    const n = $("#configurator") || $("#receipt");
    if (n) n.textContent = "The configurator could not be loaded. Please refresh in a moment.";
    console.error(e);
  });
})();
