// Cloudflare Pages Function: every request under /api/* is handled by the same code as before.
import handler from "../../src/index";
import type { Env } from "../../src/types";

export const onRequest: PagesFunction<Env> = (ctx) => handler.fetch(ctx.request, ctx.env, ctx);
