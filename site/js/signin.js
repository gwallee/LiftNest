/* Sign in / create account → POST /api/auth/login or /api/auth/signup, then back to where the user came from. */
(function () {
  const forms = { signin: document.getElementById("signin"), signup: document.getElementById("signup") };
  if (!forms.signin) return;
  const back = new URLSearchParams(location.search).get("return_to");
  const dest = back && /^\/[A-Za-z0-9_\-./?=&#]*$/.test(back) && !back.startsWith("//") ? back : "/account";
  const localCart = () => { try { return JSON.parse(localStorage.getItem("liftnest-order") || "[]"); } catch (e) { return []; } };

  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((x) => x.setAttribute("aria-selected", String(x === t)));
    forms.signin.hidden = t.dataset.tab !== "signin";
    forms.signup.hidden = t.dataset.tab !== "signup";
  }));
  if (new URLSearchParams(location.search).get("tab") === "signup") document.querySelector('[data-tab="signup"]').click();

  async function submit(form, url, extra) {
    const err = form.querySelector(".error"), btn = form.querySelector("button[type=submit]");
    err.textContent = "";
    btn.disabled = true;
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: form.email.value, password: form.password.value, ...extra }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "Something went wrong.");
      if (Array.isArray(data.cart)) { try { localStorage.setItem("liftnest-order", JSON.stringify(data.cart)); } catch (e) {} }
      location.assign(dest);
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  }
  forms.signin.addEventListener("submit", (e) => { e.preventDefault(); submit(forms.signin, "/api/auth/login", {}); });
  forms.signup.addEventListener("submit", (e) => { e.preventDefault(); submit(forms.signup, "/api/auth/signup", { cart: localCart() }); });
})();
