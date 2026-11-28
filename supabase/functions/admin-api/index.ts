import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Backend del panel admin. El PIN vive SOLO en el secret ADMIN_PIN (no en la base ni en el frontend).
// Toda escritura de productos / logo / fotos pasa por acá con service role.
// Desplegar con verify_jwt=false (el PIN es la autenticación).
const SITE_URL = "https://flordebaunilha.alastecno.com";
const cors = {
  "Access-Control-Allow-Origin": SITE_URL,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

function safeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}

const MAX_IMG = 1_500_000; // ~1.5 MB de data URL
const CATS = ["donas", "panes", "tortas"];
const isImg = (v: unknown) => typeof v === "string" && v.startsWith("data:image/") && v.length <= MAX_IMG;
const str = (v: unknown, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const price = (v: unknown) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n < 100000 ? n : null;
};
const validId = (v: unknown) => (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && /^[\w-]{1,64}$/.test(v));

function cleanProduct(p: any, partial: boolean) {
  const out: Record<string, unknown> = {};
  if (!partial || "cat" in p) { if (!CATS.includes(p.cat)) throw new Error("categoria inválida"); out.cat = p.cat; }
  if (!partial || "name_pt" in p) { const n = str(p.name_pt); if (!n) throw new Error("nome vazio"); out.name_pt = n; }
  if (!partial || "name_es" in p) out.name_es = str(p.name_es) || str(p.name_pt);
  if (!partial || "description" in p) out.description = str(p.description, 600);
  if (!partial || "price_1" in p) { const n = price(p.price_1); if (n === null) throw new Error("preço inválido"); out.price_1 = n; }
  for (const k of ["price_3", "price_6", "price_12"]) if (!partial || k in p) out[k] = price(p[k]);
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json();
    const { pin, action } = body ?? {};
    const expected = Deno.env.get("ADMIN_PIN");
    if (!expected) return json({ error: "ADMIN_PIN no configurado" }, 500);
    if (typeof pin !== "string" || !safeEqual(pin, expected)) {
      await new Promise((r) => setTimeout(r, 1500)); // frena fuerza bruta
      return json({ error: "pin" }, 401);
    }
    if (action === "login") return json({ ok: true });

    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const fail = (e: { message: string } | null) => { if (e) throw new Error(e.message); };

    switch (action) {
      case "save_logo": {
        if (!isImg(body.valor)) return json({ error: "imagem inválida" }, 400);
        fail((await sb.from("config").upsert({ clave: "logo_url", valor: body.valor })).error);
        return json({ ok: true });
      }
      case "remove_logo": {
        fail((await sb.from("config").delete().eq("clave", "logo_url")).error);
        return json({ ok: true });
      }
      case "save_photo": {
        if (!validId(body.product_id) || !isImg(body.valor)) return json({ error: "dados inválidos" }, 400);
        fail((await sb.from("config").upsert({ clave: "foto_" + body.product_id, valor: body.valor })).error);
        return json({ ok: true });
      }
      case "remove_photo": {
        if (!validId(body.product_id)) return json({ error: "dados inválidos" }, 400);
        fail((await sb.from("config").delete().eq("clave", "foto_" + body.product_id)).error);
        return json({ ok: true });
      }
      case "update_product": {
        if (!validId(body.id)) return json({ error: "dados inválidos" }, 400);
        fail((await sb.from("productos").update(cleanProduct(body.fields ?? {}, true)).eq("id", body.id)).error);
        return json({ ok: true });
      }
      case "add_product": {
        const { data, error } = await sb.from("productos").insert([cleanProduct(body.item ?? {}, false)]).select();
        fail(error);
        const row = data?.[0];
        if (row && body.photo) {
          if (!isImg(body.photo)) return json({ ok: true, producto: row, photo_error: "imagem inválida" });
          const rf = await sb.from("config").upsert({ clave: "foto_" + row.id, valor: body.photo });
          if (rf.error) return json({ ok: true, producto: row, photo_error: rf.error.message });
        }
        return json({ ok: true, producto: row });
      }
      case "delete_product": {
        if (!validId(body.id)) return json({ error: "dados inválidos" }, 400);
        fail((await sb.from("productos").delete().eq("id", body.id)).error);
        fail((await sb.from("config").delete().eq("clave", "foto_" + body.id)).error);
        return json({ ok: true });
      }
      default:
        return json({ error: "ação desconhecida" }, 400);
    }
  } catch (e) {
    console.error(e);
    return json({ error: "error interno" }, 500);
  }
});
