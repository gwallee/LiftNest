/* Account page: who is signed in, saved cart, past orders, sign out. */
(function () {
  const fill = (node, ...kids) => node.replaceChildren(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  const root = document.getElementById("account");
  if (!root) return;
  const money = (c, cur) => new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD" }).format(c / 100);
  const el = (tag, attrs, children) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? "" : v); } for (const c of children || []) if (c) n.append(c); return n; };
  async function load() {
    const me = await fetch("/api/auth/me", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    if (!me || !me.email) {
      fill(root, el("p", {}, [document.createTextNode("You are not signed in. "), el("a", { class: "btn btn-primary btn-sm", href: "/signin?return_to=/account", text: "Sign in or create an account" })]));
      return;
    }
    const [cartRes, ordersRes] = await Promise.all([fetch("/api/cart", { cache: "no-store" }), fetch("/api/account/orders", { cache: "no-store" })]);
    const cart = cartRes.ok ? (await cartRes.json()).cart || [] : [];
    const orders = ordersRes.ok ? (await ordersRes.json()).orders || [] : [];
    const sets = cart.reduce((s, l) => s + l.qty, 0);
    fill(root, 
      el("p", { class: "muted", text: `Signed in as ${me.email}.` }),
      el("div", { class: "card", style: "margin:0 0 14px" }, [
        el("h3", { text: "Saved cart" }),
        el("p", { class: "muted", style: "margin:4px 0 10px", text: sets ? `${sets} × set of 4 across ${cart.length} size${cart.length === 1 ? "" : "s"}. It is saved to your account and shows up on any device you sign in on.` : "Nothing saved yet. Anything you add to your order is kept on your account." }),
        el("a", { class: "btn btn-primary btn-sm", href: "/#configure", text: sets ? "Review your order" : "Build a set" }),
      ]),
      el("div", { class: "card" }, [
        el("h3", { text: "Your orders" }),
        orders.length
          ? el("table", { class: "orders", style: "margin-top:10px" }, [
              el("thead", {}, [el("tr", {}, ["Date", "Items", "Total", "Status"].map((h) => el("th", { text: h })))]),
              el("tbody", {}, orders.map((o) => el("tr", {}, [
                el("td", { text: new Date(o.created).toLocaleDateString("en-US", { dateStyle: "medium" }) }),
                el("td", {}, (o.lines.length ? o.lines.map((l) => `${l.qty} × ${l.pocket_in}" pocket, ${l.lift_in}" lift, ${l.finish}`) : o.stripe_items.map((i) => `${i.quantity} × ${i.description}`)).map((t) => el("div", { text: t }))),
                el("td", { text: money(o.amount_total, o.currency) }),
                el("td", { text: o.fulfilled ? "Shipped" : "Printing" }),
              ]))),
            ])
          : el("p", { class: "muted", style: "margin:4px 0 0", text: "No orders yet. Orders placed with this email address will appear here." }),
      ]),
      el("p", { style: "margin-top:18px" }, [el("a", { class: "btn btn-outline btn-sm", href: "/api/auth/logout", text: "Sign out" })]),
    );
  }
  load().catch(() => { root.textContent = "Could not load your account."; });
})();
