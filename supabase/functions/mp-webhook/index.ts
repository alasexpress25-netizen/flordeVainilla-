import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Mientras exista el secret MP_ACCESS_TOKEN_TEST se usa el token de PRUEBA. Para cobrar de verdad: borrar ese secret.
const MP_TOKEN = Deno.env.get("MP_ACCESS_TOKEN_TEST") ?? Deno.env.get("MP_ACCESS_TOKEN");

// Desplegar con verify_jwt=false (lo llama Mercado Pago). Evento: "Order (Mercado Pago)".
const enc = new TextEncoder();
async function validSignature(req: Request, dataId: string) {
  const secret = Deno.env.get("MP_WEBHOOK_SECRET");
  if (!secret) return true; // sin secret igual se re-consulta la orden a la API de MP
  const sig = req.headers.get("x-signature") ?? "";
  const reqId = req.headers.get("x-request-id") ?? "";
  const ts = /ts=([^,]+)/.exec(sig)?.[1], v1 = /v1=([^,]+)/.exec(sig)?.[1];
  if (!ts || !v1) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(`id:${dataId.toLowerCase()};request-id:${reqId};ts:${ts};`));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex === v1;
}

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    let body: any = {};
    try { body = await req.json(); } catch { /* sin body */ }
    const type = body.type ?? url.searchParams.get("type");
    const orderId = String(url.searchParams.get("data.id") ?? body?.data?.id ?? "");
    if (type !== "order" || !orderId) return new Response("ignored");
    if (!(await validSignature(req, orderId))) return new Response("bad signature", { status: 401 });

    // Nunca confiar en el body: consultar la orden real a MP
    const r = await fetch(`https://api.mercadopago.com/v1/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${MP_TOKEN}` },
    });
    if (!r.ok) return new Response("mp error", { status: 502 }); // MP reintenta
    const order = await r.json();

    const st = String(order.status);
    const status = st === "processed" ? "pagado"
      : ["failed", "canceled", "cancelled", "expired", "refunded"].includes(st) ? "rechazado" : "pendiente";
    const payment = order.transactions?.payments?.[0];

    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: pedido } = await sb.from("pedidos").select("id,total").eq("id", order.external_reference).maybeSingle();
    if (!pedido) return new Response("no order");
    if (status === "pagado" && Number(order.total_paid_amount) < Number(pedido.total)) return new Response("amount mismatch");

    await sb.from("pedidos")
      .update({ status, mp_order_id: String(order.id), mp_payment_id: payment?.id ? String(payment.id) : null })
      .eq("id", pedido.id).neq("status", "pagado");
    return new Response("ok");
  } catch (e) {
    console.error(e);
    return new Response("error", { status: 500 });
  }
});
