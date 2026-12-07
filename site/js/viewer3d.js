/* Minimal WebGL mesh viewer: flat shading, drag to orbit, wheel to zoom. No dependencies. */
window.Viewer3D = function (canvas) {
  const gl = canvas.getContext("webgl", { antialias: true, alpha: true });
  if (!gl) return null;
  const vs = `attribute vec3 p; attribute vec3 n; uniform mat4 mvp; uniform mat3 nm; varying vec3 vn; varying vec3 vp;
    void main(){ vn = normalize(nm * n); vp = p; gl_Position = mvp * vec4(p,1.0); }`;
  const fs = `precision mediump float; varying vec3 vn; varying vec3 vp; uniform vec3 color;
    void main(){ vec3 l1 = normalize(vec3(-0.5,-0.8,0.9)); vec3 l2 = normalize(vec3(0.8,0.3,0.2));
      float d = max(dot(vn,l1),0.0)*0.65 + max(dot(vn,l2),0.0)*0.25 + 0.22; gl_FragColor = vec4(color*d,1.0); }`;
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
  const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(prog); gl.useProgram(prog);
  const aP = gl.getAttribLocation(prog, "p"), aN = gl.getAttribLocation(prog, "n");
  const uMvp = gl.getUniformLocation(prog, "mvp"), uNm = gl.getUniformLocation(prog, "nm"), uColor = gl.getUniformLocation(prog, "color");
  const bufP = gl.createBuffer(), bufN = gl.createBuffer();
  let count = 0, centre = [0, 0, 0], radius = 1, yaw = 0.7, pitch = 0.5, dist = 3, color = [0.16, 0.15, 0.14];
  gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);

  function setMesh(tris) {
    const P = new Float32Array(tris.length * 9), N = new Float32Array(tris.length * 9);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    let i = 0;
    for (const [a, b, c] of tris) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      for (const v of [a, b, c]) { P[i] = v[0]; P[i + 1] = v[1]; P[i + 2] = v[2]; N[i] = nx; N[i + 1] = ny; N[i + 2] = nz; i += 3; for (let k = 0; k < 3; k++) { if (v[k] < lo[k]) lo[k] = v[k]; if (v[k] > hi[k]) hi[k] = v[k]; } }
    }
    count = tris.length * 3;
    centre = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    radius = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 || 1;
    dist = radius * 2.6;
    gl.bindBuffer(gl.ARRAY_BUFFER, bufP); gl.bufferData(gl.ARRAY_BUFFER, P, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, bufN); gl.bufferData(gl.ARRAY_BUFFER, N, gl.STATIC_DRAW);
    draw();
  }

  // --- tiny matrix helpers (column-major) ---
  const mul = (A, B) => { const o = new Float32Array(16); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { let s = 0; for (let k = 0; k < 4; k++) s += A[k * 4 + r] * B[c * 4 + k]; o[c * 4 + r] = s; } return o; };
  const persp = (fov, asp, n, f) => { const t = 1 / Math.tan(fov / 2); return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]); };
  const rotX = (a) => new Float32Array([1, 0, 0, 0, 0, Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1]);
  const rotZ = (a) => new Float32Array([Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const trans = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr)), h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!count) return;
    // model: centre at origin, z up; view: tilt so z points up on screen, orbit by yaw about z and pitch about x
    const model = mul(mul(rotX(-Math.PI / 2 + pitch), rotZ(yaw)), trans(-centre[0], -centre[1], -centre[2]));
    const view = trans(0, 0, -dist);
    const mv = mul(view, model);
    const mvp = mul(persp(0.6, w / h, radius * 0.05, radius * 20), mv);
    const nm = new Float32Array([mv[0], mv[1], mv[2], mv[4], mv[5], mv[6], mv[8], mv[9], mv[10]]);
    gl.uniformMatrix4fv(uMvp, false, mvp); gl.uniformMatrix3fv(uNm, false, nm); gl.uniform3fv(uColor, color);
    gl.bindBuffer(gl.ARRAY_BUFFER, bufP); gl.enableVertexAttribArray(aP); gl.vertexAttribPointer(aP, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, bufN); gl.enableVertexAttribArray(aN); gl.vertexAttribPointer(aN, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, count);
  }

  let dragging = false, lx = 0, ly = 0;
  const down = (x, y) => { dragging = true; lx = x; ly = y; };
  const move = (x, y) => { if (!dragging) return; yaw += (x - lx) * 0.01; pitch = Math.max(-1.4, Math.min(1.4, pitch + (y - ly) * 0.01)); lx = x; ly = y; draw(); };
  canvas.addEventListener("mousedown", (e) => down(e.clientX, e.clientY));
  window.addEventListener("mousemove", (e) => move(e.clientX, e.clientY));
  window.addEventListener("mouseup", () => (dragging = false));
  canvas.addEventListener("touchstart", (e) => { down(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
  canvas.addEventListener("touchmove", (e) => { move(e.touches[0].clientX, e.touches[0].clientY); e.preventDefault(); }, { passive: false });
  canvas.addEventListener("touchend", () => (dragging = false));
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); dist *= Math.exp(e.deltaY * 0.001); dist = Math.max(radius * 1.2, Math.min(radius * 8, dist)); draw(); }, { passive: false });
  window.addEventListener("resize", draw);
  return { setMesh, draw, setColor: (c) => { color = c; draw(); }, reset: () => { yaw = 0.7; pitch = 0.5; dist = radius * 2.6; draw(); } };
};
