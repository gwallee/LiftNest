/* Admin sign-in form → POST /api/auth/login, then back to where the user came from. */
(function () {
  const form = document.getElementById("signin");
  if (!form) return;
  const err = form.querySelector(".error");
  const btn = form.querySelector("button");
  const back = new URLSearchParams(location.search).get("return_to");
  const dest = back && /^\/[A-Za-z0-9_\-./?=&#]*$/.test(back) && !back.startsWith("//") ? back : "/admin";
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.textContent = "";
    btn.disabled = true;
    try {
      const r = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: form.email.value, password: form.password.value }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "Sign-in failed.");
      location.assign(dest);
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  });
})();
