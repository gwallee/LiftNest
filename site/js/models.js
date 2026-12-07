/* Models page: upload the reference once (stored on the server, admins only), then generate and download any size in the browser. */
(function () {
  const fill = (node, ...kids) => node.replaceChildren(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  const root = document.getElementById("models");
  if (!root) return;
  const el = (tag, attrs, children) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else if (k === "checked" || k === "disabled") { if (v) n[k] = true; } else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? "" : v); } for (const c of children || []) if (c) n.append(c); return n; };
  const q = new URLSearchParams(location.search);
  let cfg = null, model = null, analysis = null, meta = null;
  const REF = { pocket: 2.25, lift: 4 };

  async function init() {
    const me = await fetch("/api/auth/me", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    if (!me || !me.email) { fill(root, el("p", {}, [document.createTextNode("Sign in with an admin account to use the model generator. "), el("a", { class: "btn btn-primary btn-sm", href: "/signin?return_to=/models", text: "Sign in" })])); return; }
    if (!me.admin) { fill(root, el("p", { text: "This account is not an admin." })); return; }
    cfg = await fetch("/api/config").then((r) => r.json());
    meta = (await fetch("/api/admin/model?meta=1", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}))).model || null;
    render();
    if (meta) loadReference();
  }

  async function loadReference() {
    status("Loading the reference model…");
    const r = await fetch("/api/admin/model", { cache: "no-store" });
    if (!r.ok) { status("Could not load the reference model."); return; }
    try {
      model = await RiserModel.readModel(await r.arrayBuffer(), meta.name);
      analysis = RiserModel.analyse(model, REF.pocket, REF.lift);
      status(`Reference loaded: ${model.tris.length.toLocaleString()} triangles, ${analysis.footprintIn.toFixed(2)}" footprint, ${analysis.heightIn.toFixed(2)}" tall, floor plate ${analysis.floorThickness}" ${analysis.floorHit ? "" : "(no surface found at the reference lift; check the reference size)"}`);
      if (window.liftnestPreview) window.liftnestPreview();
    } catch (e) { status("Could not read the model: " + e.message); }
  }

  function status(t) { const s = document.getElementById("model-status"); if (s) s.textContent = t; }

  function render() {
    const pocketSel = el("select", { id: "pocket", "aria-label": "Pocket size" }, cfg.pocket_sizes_in.map((p) => el("option", { value: p, text: `${p} × ${p} pocket` })));
    const liftSel = el("select", { id: "lift", "aria-label": "Lift height" }, cfg.lift_heights_in.map((l) => el("option", { value: String(l), text: `${l}" lift` })));
    if (q.get("pocket") && cfg.pocket_sizes_in.includes(q.get("pocket"))) pocketSel.value = q.get("pocket");
    if (q.get("lift")) liftSel.value = q.get("lift");
    const file = el("input", { type: "file", accept: ".3mf,.stl", id: "ref-file" });
    const upBtn = el("button", { class: "btn btn-outline btn-sm", type: "button", text: "Replace reference", onclick: async () => {
      const f = file.files[0]; if (!f) { status("Choose a .3mf or .stl file first."); return; }
      upBtn.disabled = true; status("Uploading…");
      const r = await fetch(`/api/admin/model?name=${encodeURIComponent(f.name)}`, { method: "PUT", body: await f.arrayBuffer() });
      const data = await r.json().catch(() => ({}));
      upBtn.disabled = false;
      if (!r.ok) { status(data.error || "Upload failed."); return; }
      meta = { ...data.model, source: "uploaded" }; document.getElementById("ref-meta").textContent = `${meta.name} · ${(meta.size / 1024).toFixed(0)} KB · uploaded ${new Date(meta.uploaded).toLocaleDateString()}`;
      loadReference();
    } });
    let current = null; // { tris, name, pocket, lift }
    const canvas = el("canvas", { class: "viewer", "aria-label": "3D preview, drag to rotate, scroll to zoom" });
    let viewer = null;
    const dims = el("p", { id: "model-dims", class: "hint", style: "margin:8px 0 0" });
    function preview() {
      if (!model || !analysis) return;
      const pocket = parseFloat(pocketSel.value), lift = parseFloat(liftSel.value);
      try {
        const t0 = performance.now();
        const tris = RiserModel.transform(model, analysis, REF.pocket, REF.lift, pocket, lift);
        current = { tris, pocket, lift, name: `riser_${pocket.toFixed(2)}x${pocket.toFixed(2)}_${lift}in.stl` };
        if (!viewer) viewer = Viewer3D(canvas);
        if (viewer) viewer.setMesh(tris);
        const { lo, hi } = RiserModel.bbox(tris); const k = analysis.k;
        dims.textContent = `${pocket.toFixed(2)}" × ${pocket.toFixed(2)}" pocket · ${lift}" lift · overall ${((hi[0] - lo[0]) / k).toFixed(2)}" × ${((hi[1] - lo[1]) / k).toFixed(2)}" footprint, ${((hi[2] - lo[2]) / k).toFixed(2)}" tall · ${tris.length.toLocaleString()} triangles · ${(performance.now() - t0).toFixed(0)} ms`;
        dlBtn.disabled = false;
      } catch (e) { dims.textContent = e.message; dlBtn.disabled = true; }
    }
    pocketSel.addEventListener("change", preview); liftSel.addEventListener("change", preview);
    const dlBtn = el("button", { id: "gen-btn", class: "btn btn-primary", type: "button", text: "Download STL", disabled: true, onclick: () => {
      if (!current) return;
      const blob = new Blob([RiserModel.writeStl(current.tris, current.name)], { type: "model/stl" });
      const a = el("a", { href: URL.createObjectURL(blob), download: current.name }); document.body.append(a); a.click(); a.remove();
      status(`Downloaded ${current.name}`);
    } });
    const refBtn = el("a", { class: "btn btn-outline", href: "/api/admin/model", text: "Download reference" });
    const resetBtn = el("button", { class: "btn btn-outline btn-sm", type: "button", text: "Reset view", onclick: () => viewer && viewer.reset() });
    window.liftnestPreview = preview;
    fill(root, 
      el("div", { class: "card", style: "margin-bottom:14px" }, [
        el("h3", { text: "Reference model" }),
        el("p", { class: "muted", style: "margin:4px 0 10px", text: `The riser you print today: ${REF.pocket}" × ${REF.pocket}" pocket, ${REF.lift}" lift. The repo's riser.3mf is built in; upload a 3MF or STL here only to replace it. Either way it is private to admins.` }),
        el("p", { id: "ref-meta", class: "hint", text: meta ? `${meta.name} · ${(meta.size / 1024).toFixed(0)} KB · ${meta.source === "uploaded" ? "uploaded " + new Date(meta.uploaded).toLocaleDateString() : "built in from the repo"}` : "No reference available." }),
        el("div", { style: "display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:8px" }, [file, upBtn]),
      ]),
      el("div", { class: "card" }, [
        el("h3", { text: "Generate a size" }),
        el("p", { class: "muted", style: "margin:4px 0 12px", text: "Walls, lip, foot and floor plate keep their thickness; the pocket opening and the lift come out exactly as chosen. Open the file in Bambu Studio and print." }),
        el("div", { style: "display:flex;gap:10px;flex-wrap:wrap;align-items:center" }, [pocketSel, liftSel, dlBtn, refBtn]),
        el("div", { class: "viewer-wrap" }, [canvas, resetBtn]),
        dims,
        el("p", { id: "model-status", class: "hint", style: "margin-top:6px", text: "" }),
      ]),
    );
  }
  init().catch(() => { root.textContent = "Could not load."; });
})();
