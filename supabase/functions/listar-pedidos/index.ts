import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Lista los pedidos online para el panel admin. Protegido con los secrets ADMIN_PIN / PEDIDOS_PIN
// (nunca con la base de datos, que es de acceso público). Desplegar con verify_jwt=false.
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { pin } = await req.json();
    const expected = [Deno.env.get("ADMIN_PIN"), Deno.env.get("PEDIDOS_PIN")].filter((v): v is string => !!v);
    if (!expected.length) return json({ error: "ADMIN_PIN no configurado" }, 500);
    if (typeof pin !== "string" || !expected.some((e) => safeEqual(pin, e))) {
      await new Promise((r) => setTimeout(r, 1500)); // frena fuerza bruta
      return json({ error: "pin" }, 401);
    }
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data, error } = await sb.from("pedidos")
      .select("id,created_at,nombre,telefono,notas,items,total,status,mp_payment_id")
      .order("created_at", { ascending: false }).limit(200);
    if (error) throw error;
    return json({ pedidos: data });
  } catch (e) {
    console.error(e);
    return json({ error: "error interno" }, 500);
  }
});
