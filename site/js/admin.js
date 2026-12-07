/* Admin: lists paid orders from the Worker and lets you mark them fulfilled. */
(function () {
  const fill = (node, ...kids) => node.replaceChildren(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  const root = document.getElementById("admin");
  if (!root) return;
  const money = (c, cur) => new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD" }).format(c / 100);
  const el = (tag, attrs, children) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? "" : v); } for (const c of children || []) if (c) n.append(c); return n; };

  async function load() {
    const r = await fetch("/api/admin/orders", { cache: "no-store" });
    if (r.status === 401) { fill(root, el("p", {}, [document.createTextNode("Sign in to see orders. "), el("a", { class: "btn btn-primary btn-sm", href: "/signin?return_to=/admin", text: "Sign in" })])); return; }
    if (r.status === 403) { fill(root, el("p", { text: "This account is not an admin." })); return; }
    if (!r.ok) { fill(root, el("p", { text: "Could not load orders." })); return; }
    const { orders } = await r.json();
    if (!orders.length) { fill(root, el("p", { class: "muted", text: "No orders yet. Paid Stripe checkouts appear here once the webhook is set up." })); return; }
    const addr = (o) => { const a = o.shipping.address || {}; return [o.shipping.name || o.customer.name, a.line1, a.line2, [a.city, a.state, a.postal_code].filter(Boolean).join(" "), a.country].filter(Boolean).join(", "); };
    fill(root, 
      el("p", { class: "muted", text: `${orders.length} order${orders.length === 1 ? "" : "s"}, newest first. Refunds and receipts live in the Stripe dashboard.` }),
      el("table", { class: "orders" }, [
        el("thead", {}, [el("tr", {}, ["Date", "Order", "Customer", "Items", "Total", "Fulfilled"].map((h) => el("th", { text: h })))]),
        el("tbody", {}, orders.map((o) => {
          const cb = el("input", { type: "checkbox", "aria-label": "Fulfilled" });
          cb.checked = !!o.fulfilled;
          cb.addEventListener("change", async () => { cb.disabled = true; const res = await fetch(`/api/admin/orders/${encodeURIComponent(o.id)}/fulfilled`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fulfilled: cb.checked }) }); if (!res.ok) cb.checked = !cb.checked; cb.disabled = false; tr.classList.toggle("done", cb.checked); });
          const items = o.lines.length
            ? o.lines.map((l) => el("div", {}, [document.createTextNode(`${l.qty} × ${l.pocket_in}" pocket, ${l.lift_in}" lift, ${l.finish}${l.notes ? ` (${l.notes})` : ""} `), el("a", { href: `/models?pocket=${encodeURIComponent(l.pocket_in)}&lift=${encodeURIComponent(l.lift_in)}`, class: "small", text: "STL" })]))
            : o.stripe_items.map((i) => el("div", { text: `${i.quantity} × ${i.description}` }));
          const tr = el("tr", { class: o.fulfilled ? "done" : "" }, [
            el("td", { text: new Date(o.created).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) }),
            el("td", {}, [el("code", { text: o.id.slice(-8) })]),
            el("td", {}, [el("div", { text: o.customer.email || "" }), el("div", { class: "muted small", text: addr(o) })]),
            el("td", {}, items),
            el("td", {}, [el("div", { text: money(o.amount_total, o.currency) }), o.amount_discount ? el("div", { class: "muted small", text: `incl. −${money(o.amount_discount, o.currency)} discount` }) : null]),
            el("td", {}, [cb]),
          ]);
          return tr;
        })),
      ]),
    );
  }
  load().catch(() => { root.textContent = "Could not load orders."; });
})();
