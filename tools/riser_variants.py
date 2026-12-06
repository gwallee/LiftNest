#!/usr/bin/env python3
"""Generate riser models for every pocket size and lift height from one reference model (STL or 3MF).

The reference model is the riser you print today (default: 2.25" x 2.25" pocket, 4" lift).
Instead of scaling, which would change wall thickness, the mesh is split and shifted:

  * X and Y: everything outside the pocket (the walls, lip and base flare) slides outward by half
    the pocket change and keeps its exact profile; everything inside the pocket footprint (the
    floor and the underside ribs) is scaled to the new pocket width, so a rib stays slim.
  * Z: everything from the underside of the pocket floor plate upward (plate, pocket, lip) moves
    by the lift change; the body between a split plane just above the base flange and the plate
    (the underside ribs) is scaled to the new lift; the flange below the split is untouched.

Usage:
  python3 tools/riser_variants.py models/reference/riser.3mf --pocket 3.00 --lift 2
  python3 tools/riser_variants.py models/reference/riser.3mf --all        # every size in site/risers.json
Options:
  --ref-pocket 2.25 --ref-lift 4     dimensions of the reference model, inches
  --units auto|in|mm                 how the STL is measured (auto: a bounding box under 12 means inches)
  --z-split 0.5                      height of the split plane above the floor, inches
  --floor-thickness auto             thickness of the pocket floor plate, inches (auto: measured under the pocket centre)
  --out models/generated             output folder
"""
import argparse, json, math, os, re, struct, sys, zipfile

MM_PER_IN = 25.4


def read_3mf(path):
    """Read every mesh in a 3MF package (Bambu/Prusa/Cura exports included). Units: the file says, usually mm."""
    tris = []
    unit = "millimeter"
    with zipfile.ZipFile(path) as z:
        for name in z.namelist():
            if not name.lower().endswith(".model"):
                continue
            xml = z.read(name).decode("utf-8", "replace")
            m = re.search(r'<model[^>]*unit="([a-z]+)"', xml)
            if m:
                unit = m.group(1)
            for mesh in re.findall(r"<mesh>.*?</mesh>", xml, flags=re.S):
                verts = [(float(a), float(b), float(c)) for a, b, c in re.findall(r'<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"', mesh)]
                for a, b, c in re.findall(r'<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"', mesh):
                    tris.append((verts[int(a)], verts[int(b)], verts[int(c)]))
    return tris, unit


def read_model(path):
    if path.lower().endswith(".3mf"):
        return read_3mf(path)
    return read_stl(path), None


def read_stl(path):
    with open(path, "rb") as f:
        data = f.read()
    tris = []
    if data[:5].lower() == b"solid" and b"facet" in data[:1000]:
        # ASCII
        verts = []
        for line in data.decode("latin-1").splitlines():
            parts = line.split()
            if parts and parts[0] == "vertex":
                verts.append((float(parts[1]), float(parts[2]), float(parts[3])))
                if len(verts) == 3:
                    tris.append(tuple(verts))
                    verts = []
        return tris
    n = struct.unpack("<I", data[80:84])[0]
    off = 84
    for _ in range(n):
        v = struct.unpack("<12f", data[off : off + 48])
        tris.append(((v[3], v[4], v[5]), (v[6], v[7], v[8]), (v[9], v[10], v[11])))
        off += 50
    return tris


def write_stl(path, tris, name="riser"):
    with open(path, "wb") as f:
        f.write(name.encode()[:80].ljust(80, b"\0"))
        f.write(struct.pack("<I", len(tris)))
        for a, b, c in tris:
            ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
            vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
            nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
            l = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
            f.write(struct.pack("<12fH", nx / l, ny / l, nz / l, *a, *b, *c, 0))


def ray_hits(tris, px, py):
    """Z values where a vertical line at (px, py) crosses the mesh, sorted."""
    hits = set()
    for (x1, y1, z1), (x2, y2, z2), (x3, y3, z3) in tris:
        d = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3)
        if abs(d) < 1e-12:
            continue
        l1 = ((y2 - y3) * (px - x3) + (x3 - x2) * (py - y3)) / d
        l2 = ((y3 - y1) * (px - x3) + (x1 - x3) * (py - y3)) / d
        l3 = 1 - l1 - l2
        if min(l1, l2, l3) >= -1e-9:
            hits.add(round(l1 * z1 + l2 * z2 + l3 * z3, 4))
    return sorted(hits)


def bbox(tris):
    xs = [p[0] for t in tris for p in t]
    ys = [p[1] for t in tris for p in t]
    zs = [p[2] for t in tris for p in t]
    return (min(xs), min(ys), min(zs)), (max(xs), max(ys), max(zs))


def piecewise(v, c, inner, d):
    """Map one coordinate: scale the inner span [c-inner, c+inner] to [c-inner-d/2, c+inner+d/2], shift the rest."""
    r = v - c
    if abs(r) <= inner:
        return c + r * ((inner + d / 2.0) / inner if inner > 0 else 1.0)
    return v + (d / 2.0 if r > 0 else -d / 2.0)


def transform(tris, dx, dy, dz, cx, cy, inner_x, inner_y, z_split, z_floor):
    """Piecewise-linear remap in X, Y and Z. dx/dy/dz are the size changes in model units."""
    out = []
    span = z_floor - z_split
    for tri in tris:
        pts = []
        for x, y, z in tri:
            nx = piecewise(x, cx, inner_x, dx)
            ny = piecewise(y, cy, inner_y, dy)
            if z <= z_split:
                nz = z
            elif z < z_floor:
                nz = z_split + (z - z_split) * ((span + dz) / span)
            else:
                nz = z + dz
            pts.append((nx, ny, nz))
        out.append(tuple(pts))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("reference")
    ap.add_argument("--ref-pocket", type=float, default=2.25)
    ap.add_argument("--ref-lift", type=float, default=4.0)
    ap.add_argument("--pocket", type=float)
    ap.add_argument("--lift", type=float)
    ap.add_argument("--all", action="store_true", help="every pocket x lift in site/risers.json")
    ap.add_argument("--config", default=os.path.join(os.path.dirname(__file__), "..", "site", "risers.json"))
    ap.add_argument("--units", choices=["auto", "in", "mm"], default="auto")
    ap.add_argument("--z-split", type=float, default=0.5, help="inches above the floor")
    ap.add_argument("--floor-thickness", default="auto", help="pocket floor plate thickness in inches, or auto")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "models", "generated"))
    a = ap.parse_args()

    tris, file_unit = read_model(a.reference)
    if not tris:
        sys.exit("No triangles found in " + a.reference)
    (x0, y0, z0), (x1, y1, z1) = bbox(tris)
    units = a.units
    if units == "auto":
        if file_unit:
            units = "in" if file_unit == "inch" else "mm"
        else:
            units = "in" if max(x1 - x0, y1 - y0, z1 - z0) < 12 else "mm"
    k = 1.0 if units == "in" else MM_PER_IN
    cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
    inner = a.ref_pocket / 2.0 * k - 0.001 * k   # pocket half-width; the pocket wall faces sit just outside it and shift

    # Measure the pocket floor and the plate under it with a vertical line through the centre.
    centre_hits = [(h - z0) / k for h in ray_hits(tris, cx, cy)]
    floor_hits = [h for h in centre_hits if abs(h - a.ref_lift) < 0.05]
    if not floor_hits:
        print(f"warning: no surface found at {a.ref_lift}\" above the floor at the centre; centre crossings are {[round(h, 3) for h in centre_hits]}. Check --ref-lift.")
    if a.floor_thickness == "auto":
        below = [h for h in centre_hits if h < a.ref_lift - 0.02]
        floor_thickness = round(a.ref_lift - max(below), 3) if below and floor_hits else 0.25
        print(f"measured: pocket floor plate {floor_thickness}\" thick (centre crossings at {[round(h, 3) for h in centre_hits]} in)")
    else:
        floor_thickness = float(a.floor_thickness)
    if floor_thickness > a.ref_lift - a.z_split:
        floor_thickness = 0.25
    z_split = z0 + a.z_split * k
    z_floor = z0 + (a.ref_lift - floor_thickness) * k - 0.001 * k   # underside of the floor plate; it and everything above shift
    print(f"reference: {len(tris)} triangles, {units}, footprint {(x1-x0)/k:.3f} x {(y1-y0)/k:.3f} in, height {(z1-z0)/k:.3f} in")
    print(f"           pocket {a.ref_pocket}\" / lift {a.ref_lift}\" -> wall+lip allowance {((x1-x0)/k - a.ref_pocket):.3f} in, pocket depth {((z1-z0)/k - a.ref_lift):.3f} in")

    if a.all:
        with open(a.config) as f:
            cfg = json.load(f)
        targets = [(float(p), float(l)) for p in cfg["pocket_sizes_in"] for l in cfg["lift_heights_in"]]
    elif a.pocket is not None and a.lift is not None:
        targets = [(a.pocket, a.lift)]
    else:
        sys.exit("Give --pocket and --lift, or --all")

    os.makedirs(a.out, exist_ok=True)
    for pocket, lift in targets:
        dz_in = lift - a.ref_lift
        if a.ref_lift - floor_thickness - a.z_split + dz_in < 0.05:
            print(f"skip {pocket:.2f} x {lift:g}: lift change {dz_in:+.2f} in would collapse the body below the pocket; lower --z-split")
            continue
        d = (pocket - a.ref_pocket) * k
        out = transform(tris, d, d, dz_in * k, cx, cy, inner, inner, z_split, z_floor)
        (nx0, ny0, nz0), (nx1, ny1, nz1) = bbox(out)
        name = f"riser_{pocket:.2f}x{pocket:.2f}_{lift:g}in.stl"
        write_stl(os.path.join(a.out, name), out, name)
        print(f"wrote {name}: footprint {(nx1-nx0)/k:.3f} x {(ny1-ny0)/k:.3f} in, height {(nz1-nz0)/k:.3f} in")


if __name__ == "__main__":
    main()
