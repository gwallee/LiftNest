import { describe, it, expect } from "vitest";
import { sign, verify, isAdmin, readCookie, checkCredentials, sessionKey } from "../src/auth";
import type { Env } from "../src/types";

const env = { ADMIN_EMAILS: "bsj0526@gmail.com, djthebest53@gmail.com", SESSION_SECRET: "s3cret", ADMIN_PASSWORD: "hunter2!" } as Env;

describe("session tokens", () => {
  it("round-trips and rejects tampering, wrong secret and expiry", async () => {
    const t = await sign("s3cret", { email: "a@b.c", exp: Date.now() + 1000 });
    expect((await verify<any>("s3cret", t))?.email).toBe("a@b.c");
    expect(await verify("other", t)).toBeNull();
    expect(await verify("s3cret", t.slice(0, -2) + "zz")).toBeNull();
    const [body, sig] = t.split(".");
    expect(await verify("s3cret", body + "x." + sig)).toBeNull();
    const old = await sign("s3cret", { email: "a@b.c", exp: Date.now() - 1 });
    expect(await verify("s3cret", old)).toBeNull();
    expect(await verify("s3cret", null)).toBeNull();
    expect(await verify("s3cret", "garbage")).toBeNull();
  });
});

describe("admin check", () => {
  it("matches the configured emails case-insensitively", () => {
    expect(isAdmin(env, "bsj0526@gmail.com")).toBe(true);
    expect(isAdmin(env, "DJTheBest53@gmail.com")).toBe(true);
    expect(isAdmin(env, "someone@gmail.com")).toBe(false);
    expect(isAdmin(env, null)).toBe(false);
    expect(isAdmin({ ...env, ADMIN_EMAILS: "" }, "bsj0526@gmail.com")).toBe(false);
  });
});

describe("credentials", () => {
  it("accepts an admin email with the right password only", () => {
    expect(checkCredentials(env, "BSJ0526@gmail.com ", "hunter2!")).toBe("bsj0526@gmail.com");
    expect(checkCredentials(env, "bsj0526@gmail.com", "hunter2")).toBeNull();
    expect(checkCredentials(env, "someone@gmail.com", "hunter2!")).toBeNull();
    expect(checkCredentials(env, undefined, "hunter2!")).toBeNull();
    expect(checkCredentials({ ...env, ADMIN_PASSWORD: "" }, "bsj0526@gmail.com", "")).toBeNull();
  });
  it("derives a cookie key from the password when SESSION_SECRET is unset", () => {
    expect(sessionKey(env)).toBe("s3cret");
    expect(sessionKey({ ...env, SESSION_SECRET: undefined })).toBe("session:hunter2!");
    expect(sessionKey({ ...env, SESSION_SECRET: undefined, ADMIN_PASSWORD: undefined })).toBe("");
  });
});

describe("cookies", () => {
  it("reads a named cookie", () => {
    const r = new Request("http://x/", { headers: { cookie: "a=1; liftnest_session=abc%2Edef; b=2" } });
    expect(readCookie(r, "liftnest_session")).toBe("abc.def");
    expect(readCookie(r, "nope")).toBeNull();
  });
});
