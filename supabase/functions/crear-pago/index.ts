import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Mientras exista el secret MP_ACCESS_TOKEN_TEST se usa el token de PRUEBA. Para cobrar de verdad: borrar ese secret.
const MP_TOKEN = Deno.env.get("MP_ACCESS_TOKEN_TEST") ?? Deno.env.get("MP_ACCESS_TOKEN");

const SITE_URL = "https://flordebaunilha.alastecno.com";
const cors = {
  "Access-Control-Allow-Origin": SITE_URL,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// Misma lógica de descuentos que calcItemTotal() del frontend — el total SIEMPRE se calcula acá.
function calc(p: any, qty: number) {
  let rem = qty, total = 0;
  if (p.price_12 && rem >= 12) { total += Math.floor(rem / 12) * Number(p.price_12); rem %= 12; }
  if (p.price_6 && rem >= 6) { total += Math.floor(rem / 6) * Number(p.price_6); rem %= 6; }
  if (p.price_3 && rem >= 3) { total += Math.floor(rem / 3) * Number(p.price_3); rem %= 3; }
  return total + rem * Number(p.price_1);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { name, phone, notes, items } = await req.json();
    if (!name?.trim() || !phone?.trim() || !Array.isArray(items) || !items.length) return json({ error: "datos inválidos" }, 400);

    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const ids = items.map((i: any) => Number(i.id));
    const { data: prods, error } = await sb.from("productos").select("*").in("id", ids).eq("activo", true);
    if (error) throw error;

    const lines: any[] = [];
    let total = 0;
    for (const it of items) {
      const qty = Math.floor(Number(it.qty));
      const p = prods?.find((x: any) => x.id === Number(it.id));
      if (!p || !(qty > 0) || qty > 100) return json({ error: "producto inválido" }, 400);
      const sub = calc(p, qty);
      total += sub;
      lines.push({ id: p.id, name: p.name_pt, qty, subtotal: sub });
    }

    const { data: pedido, error: e2 } = await sb.from("pedidos")
      .insert({ nombre: name.trim(), telefono: phone.trim(), notas: notes?.trim() || null, items: lines, total })
      .select().single();
    if (e2) throw e2;

    // API de Orders (Checkout Pro). Un solo ítem con el total ya descontado (promos 3/6/12).
    const amount = total.toFixed(2);
    const mp = await fetch("https://api.mercadopago.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${MP_TOKEN}`,
        "Content-Type": "application/json",
        "X-Idempotency-Key": pedido.id,
      },
      body: JSON.stringify({
        type: "online",
        processing_mode: "manual",
        total_amount: amount,
        external_reference: pedido.id,
        description: "Pedido Flor de Baunilha",
        items: [{
          title: "Pedido Flor de Baunilha: " + lines.map((l) => `${l.qty}x ${l.name}`).join(", ").slice(0, 200),
          unit_price: amount,
          quantity: 1,
        }],
        config: {
          online: {
            success_url: `${SITE_URL}/?pago=ok`,
            pending_url: `${SITE_URL}/?pago=pendiente`,
            failure_url: `${SITE_URL}/?pago=error`,
            auto_return: "approved",
          },
        },
      }),
    });
    const order = await mp.json();
    if (!mp.ok || !order.checkout_url) { console.error(JSON.stringify(order)); return json({ error: "mercadopago" }, 502); }

    await sb.from("pedidos").update({ mp_order_id: order.id }).eq("id", pedido.id);
    return json({ init_point: order.checkout_url, pedido_id: pedido.id });
  } catch (e) {
    console.error(e);
    return json({ error: "error interno" }, 500);
  }
});
