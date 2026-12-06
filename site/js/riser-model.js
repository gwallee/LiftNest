/* In-browser port of tools/riser_variants.py: read a 3MF or STL reference, remap it to a pocket size and lift, write a binary STL. */
window.RiserModel = (function () {
  const MM = 25.4;

  // ---- zip (3MF) ----
  async function unzip(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("Not a zip/3MF file");
    const count = dv.getUint16(eocd + 10, true); let off = dv.getUint32(eocd + 16, true);
    const files = {};
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      const method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true), nlen = dv.getUint16(off + 28, true), elen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true), lho = dv.getUint32(off + 42, true);
      const name = new TextDecoder().decode(u8.subarray(off + 46, off + 46 + nlen));
      const lnlen = dv.getUint16(lho + 26, true), lelen = dv.getUint16(lho + 28, true);
      const start = lho + 30 + lnlen + lelen;
      const data = u8.subarray(start, start + csize);
      files[name] = { method, data };
      off += 46 + nlen + elen + clen;
    }
    const out = {};
    for (const [name, f] of Object.entries(files)) {
      if (f.method === 0) out[name] = f.data;
      else if (f.method === 8) out[name] = new Uint8Array(await new Response(new Blob([f.data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
    }
    return out;
  }

  async function read3mf(buf) {
    const files = await unzip(buf);
    const tris = []; let unit = "millimeter";
    for (const [name, data] of Object.entries(files)) {
      if (!/\.model$/i.test(name)) continue;
      const xml = new TextDecoder().decode(data);
      const um = xml.match(/<model[^>]*unit="([a-z]+)"/); if (um) unit = um[1];
      for (const mesh of xml.match(/<mesh>[\s\S]*?<\/mesh>/g) || []) {
        const verts = []; const vre = /<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g; let m;
        while ((m = vre.exec(mesh))) verts.push([+m[1], +m[2], +m[3]]);
        const tre = /<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g;
        while ((m = tre.exec(mesh))) tris.push([verts[+m[1]], verts[+m[2]], verts[+m[3]]]);
      }
    }
    return { tris, unit };
  }

  function readStl(buf) {
    const u8 = new Uint8Array(buf);
    const head = new TextDecoder().decode(u8.subarray(0, 5)).toLowerCase();
    const tris = [];
    if (head === "solid" && new TextDecoder().decode(u8.subarray(0, 1000)).includes("facet")) {
      const txt = new TextDecoder().decode(u8); const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g; let m, v = [];
      while ((m = re.exec(txt))) { v.push([+m[1], +m[2], +m[3]]); if (v.length === 3) { tris.push(v); v = []; } }
      return { tris, unit: null };
    }
    const dv = new DataView(buf); const n = dv.getUint32(80, true); let o = 84;
    for (let i = 0; i < n; i++) { const t = []; for (let j = 0; j < 3; j++) { const b = o + 12 + j * 12; t.push([dv.getFloat32(b, true), dv.getFloat32(b + 4, true), dv.getFloat32(b + 8, true)]); } tris.push(t); o += 50; }
    return { tris, unit: null };
  }

  async function readModel(buf, name) {
    return /\.3mf$/i.test(name) ? read3mf(buf) : readStl(buf);
  }

  function bbox(tris) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const t of tris) for (const p of t) for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; }
    return { lo, hi };
  }

  function rayHits(tris, px, py) {
    const hits = new Set();
    for (const [[x1, y1, z1], [x2, y2, z2], [x3, y3, z3]] of tris) {
      const d = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3); if (Math.abs(d) < 1e-12) continue;
      const l1 = ((y2 - y3) * (px - x3) + (x3 - x2) * (py - y3)) / d, l2 = ((y3 - y1) * (px - x3) + (x1 - x3) * (py - y3)) / d, l3 = 1 - l1 - l2;
      if (Math.min(l1, l2, l3) >= -1e-9) hits.add(Math.round((l1 * z1 + l2 * z2 + l3 * z3) * 1e4) / 1e4);
    }
    return [...hits].sort((a, b) => a - b);
  }

  /** Analyse the reference once: units, centre, floor plate, split planes. */
  function analyse(model, refPocket, refLift, zSplitIn = 0.5) {
    const { lo, hi } = bbox(model.tris);
    const units = model.unit ? (model.unit === "inch" ? "in" : "mm") : (Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) < 12 ? "in" : "mm");
    const k = units === "in" ? 1 : MM;
    const cx = (lo[0] + hi[0]) / 2, cy = (lo[1] + hi[1]) / 2, z0 = lo[2];
    const centre = rayHits(model.tris, cx, cy).map((h) => (h - z0) / k);
    const floorHit = centre.some((h) => Math.abs(h - refLift) < 0.05);
    const below = centre.filter((h) => h < refLift - 0.02);
    let floorThickness = floorHit && below.length ? Math.round((refLift - Math.max(...below)) * 1000) / 1000 : 0.25;
    if (floorThickness > refLift - zSplitIn) floorThickness = 0.25;
    return { k, units, cx, cy, z0, inner: (refPocket / 2) * k - 0.001 * k, zSplit: z0 + zSplitIn * k, zFloor: z0 + (refLift - floorThickness) * k - 0.001 * k, floorThickness, floorHit, centre, footprintIn: (hi[0] - lo[0]) / k, heightIn: (hi[2] - lo[2]) / k, zSplitIn };
  }

  function piecewise(v, c, inner, d) { const r = v - c; if (Math.abs(r) <= inner) return c + r * (inner > 0 ? (inner + d / 2) / inner : 1); return v + (r > 0 ? d / 2 : -d / 2); }

  function transform(model, A, refPocket, refLift, pocket, lift) {
    const d = (pocket - refPocket) * A.k, dz = (lift - refLift) * A.k, span = A.zFloor - A.zSplit;
    if (refLift - A.floorThickness - A.zSplitIn + (lift - refLift) < 0.05) throw new Error("That lift is too short for this reference model");
    const out = new Array(model.tris.length);
    for (let i = 0; i < model.tris.length; i++) {
      const t = model.tris[i]; const q = [];
      for (const [x, y, z] of t) {
        const nx = piecewise(x, A.cx, A.inner, d), ny = piecewise(y, A.cy, A.inner, d);
        const nz = z <= A.zSplit ? z : z < A.zFloor ? A.zSplit + (z - A.zSplit) * ((span + dz) / span) : z + dz;
        q.push([nx, ny, nz]);
      }
      out[i] = q;
    }
    return out;
  }

  function writeStl(tris, name) {
    const buf = new ArrayBuffer(84 + tris.length * 50); const dv = new DataView(buf); const u8 = new Uint8Array(buf);
    u8.set(new TextEncoder().encode(name.slice(0, 80)), 0); dv.setUint32(80, tris.length, true);
    let o = 84;
    for (const [a, b, c] of tris) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      for (const v of [[nx, ny, nz], a, b, c]) { for (let k = 0; k < 3; k++) { dv.setFloat32(o, v[k], true); o += 4; } }
      dv.setUint16(o, 0, true); o += 2;
    }
    return buf;
  }

  return { readModel, analyse, transform, writeStl, bbox, rayHits };
})();
