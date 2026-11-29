import type { Env } from "./types";

/** Send a plain-text notification via Resend. Silently skipped when not configured. */
export async function sendOrderEmail(env: Env, msg: { subject: string; text: string }): Promise<void> {
  if (!env.RESEND_API_KEY || !env.ORDER_EMAIL_TO) {
    console.log("order email skipped (RESEND_API_KEY / ORDER_EMAIL_TO not set)\n" + msg.text);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.ORDER_EMAIL_FROM || "orders@example.com",
      to: env.ORDER_EMAIL_TO.split(",").map((s) => s.trim()),
      subject: msg.subject,
      text: msg.text,
    }),
  });
  if (!res.ok) throw new Error(`Resend returned ${res.status}: ${await res.text()}`);
}
