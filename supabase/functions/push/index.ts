// Envia a Firebase los avisos que la base deja en `push_outbox`.
//
// No recibe parametros: solo vacia la cola, por eso puede publicarse sin JWT.
// Secretos necesarios: FCM_SERVICE_ACCOUNT_CLIENT y FCM_SERVICE_ACCOUNT_DRIVER
// (el JSON de la cuenta de servicio de cada proyecto de Firebase).
import { createClient } from "npm:@supabase/supabase-js@2";

type App = "client" | "driver";
type Aviso = {
  id: number;
  order_id: string;
  user_id: string;
  app: App;
  kind: string;
  order_code: number;
};
type Cuenta = { project_id: string; client_email: string; private_key: string };

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const base64url = (datos: string | Uint8Array) => {
  const bytes = typeof datos === "string" ? new TextEncoder().encode(datos) : datos;
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};

/** Figura del repartidor segun de que va el aviso. */
const POSE: Record<string, string> = {
  confirmed: "en_local",
  preparing: "en_local",
  ready_for_pickup: "paquete",
  assigned: "moto",
  driver_accepted: "moto",
  va_a_recoger: "moto",
  picked_up: "recibiendo",
  on_the_way: "moto",
  cerca: "saludando",
  llego: "tocando_puerta",
  mensaje: "saludando",
  ultimosMinutos: "buscando",
  delivered: "celebrando",
  cancelled: "disculpa",
  sin_pago: "disculpa",
  // Repartidor
  oferta: "paquete",
  esperando: "buscando",
  pausado: "explicando",
  propina: "celebrando",
  cancelado: "disculpa",
  // Local (modo empresa de la app de clientes)
  pedido_local: "paquete",
  cancelado_local: "disculpa",
  mensaje_local: "saludando",
};

/** Con la app cerrada, Android descarga la imagen de aqui. */
const imagen = (a: Aviso) =>
  `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/app-promos/notificaciones/v2/` +
  `${a.app === "client" ? "cliente" : "repartidor"}-${POSE[a.kind]}.png`;

const tokens = new Map<App, { valor: string; vence: number }>();

/** Token OAuth de la cuenta de servicio, firmado aqui mismo (RS256). */
async function accessToken(app: App, cuenta: Cuenta): Promise<string> {
  const guardado = tokens.get(app);
  if (guardado && guardado.vence > Date.now()) return guardado.valor;

  const pem = cuenta.private_key.replace(/-----[^-]+-----|\s/g, "");
  const llave = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const ahora = Math.floor(Date.now() / 1000);
  const cuerpo = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." +
    base64url(JSON.stringify({
      iss: cuenta.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: ahora,
      exp: ahora + 3600,
    }));
  const firma = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    llave,
    new TextEncoder().encode(cuerpo),
  );
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${cuerpo}.${base64url(new Uint8Array(firma))}`,
    }),
  });
  if (!res.ok) throw new Error(`OAuth ${app}: ${res.status} ${await res.text()}`);
  const { access_token } = await res.json();
  tokens.set(app, { valor: access_token, vence: Date.now() + 50 * 60_000 });
  return access_token;
}

async function minutos(orderId: string): Promise<number | null> {
  const { data } = await db.rpc("order_eta", { p_order_id: orderId });
  return typeof data?.eta_min === "number" ? Math.round(data.eta_min) : null;
}

/** Comercio de servicio "ACME Recojos": sus pedidos son encargos, sin local ni comida. */
const RECOJOS_BRANCH_ID = "00000000-ac3e-4ec0-0000-000000000002";

/** Lo que cambia en un recojo; lo que no esta aqui usa el texto normal. `null`: no se envia. */
const TEXTO_RECOJO: Record<string, [string, string] | null> = {
  confirmed: ["Recojo aceptado", "ACME aprobó tu recojo."],
  ready_for_pickup: ["Buscando repartidor", "Estamos asignando a alguien."],
  assigned: null, // La oferta aun no se acepta.
  driver_accepted: ["Repartidor asignado", "Pronto saldrá a recoger tu paquete."],
  va_a_recoger: ["Va a recoger tu paquete", "El repartidor va en camino al punto de recojo."],
  picked_up: ["Paquete recogido", "El repartidor ya tiene tu paquete."],
  on_the_way: ["En camino a entregar", "Va hacia el punto de entrega."],
  delivered: ["Paquete entregado", "Cuéntanos cómo te atendió el repartidor."],
  llego: ["El repartidor llegó", "Está en el punto de entrega y espera 5 minutos."],
  ultimosMinutos: ["Quedan 2 minutos", "Avisa a quien recibe el paquete."],
};

async function esRecojo(orderId: string): Promise<boolean> {
  const { data } = await db.from("orders").select("branch_id").eq("id", orderId).maybeSingle();
  return data?.branch_id === RECOJOS_BRANCH_ID;
}

/** Mismos textos que usa la app cuando esta abierta. */
async function texto(a: Aviso): Promise<[string, string] | null> {
  if (a.app === "client" && a.kind in TEXTO_RECOJO && await esRecojo(a.order_id)) {
    return TEXTO_RECOJO[a.kind];
  }
  if (a.kind === "oferta" && await esRecojo(a.order_id)) {
    return ["🛵 Nuevo recojo", `Recojo #${a.order_code}`];
  }

  const conEta = ["confirmed", "preparing", "ready_for_pickup", "assigned",
    "driver_accepted", "picked_up", "on_the_way", "cerca"];
  const eta = conEta.includes(a.kind) ? await minutos(a.order_id) : null;
  const llegaEn = eta == null ? "" : ` Llega en unos ${eta} min.`;

  switch (a.kind) {
    case "confirmed":
      return ["✅ El local aceptó tu pedido", `Ya lo están preparando.${llegaEn}`];
    case "preparing":
      return ["👨‍🍳 Preparando tu pedido", `Te avisamos cuando salga del local.${llegaEn}`];
    case "ready_for_pickup":
      return ["📦 Tu pedido está listo", `Buscando repartidor para llevártelo.${llegaEn}`];
    case "assigned":
    case "driver_accepted":
      return ["🛵 Repartidor asignado", `Va al local a recoger tu pedido.${llegaEn}`];
    case "picked_up":
      return ["🛵 Tu pedido salió del local", `El repartidor ya lo tiene.${llegaEn}`];
    case "on_the_way":
      return ["🛵 En camino a tu dirección",
        eta == null ? "El repartidor va hacia tu casa." : `Llega en unos ${eta} min.`];
    case "delivered":
      return ["🎉 ¡Pedido entregado!", "Buen provecho. Cuéntanos cómo estuvo."];
    case "cancelled":
      return ["Pedido cancelado", "Si no fuiste tú, escríbenos y lo vemos."];
    case "sin_pago":
      return ["Pedido cancelado", "No se completó el pago a tiempo. No se te cobró nada."];
    case "cerca":
      return ["📍 Tu pedido está por llegar",
        eta == null || eta <= 1
          ? "El repartidor está por llegar. Ve saliendo."
          : `El repartidor llega en unos ${eta} min. Ve saliendo.`];
    case "llego":
      return ["🔔 ¡El repartidor llegó!", "Está en tu puerta y te espera 5 minutos."];
    case "ultimosMinutos":
      return ["⏳ Te quedan 2 minutos", "El repartidor está por irse. Sal a recibir tu pedido."];
    case "pedido_local":
      return await esRecojo(a.order_id)
        ? ["🛵 ¡Nuevo recojo!", `Recojo #${a.order_code}. Ábrelo para aceptarlo.`]
        : ["🔔 ¡Nuevo pedido!", `Pedido #${a.order_code}. Ábrelo para aceptarlo.`];
    case "cancelado_local":
      return ["Pedido cancelado", `El pedido #${a.order_code} se canceló. No lo prepares.`];
    case "mensaje":
    case "mensaje_local":
      return ["💬 Mensaje nuevo", `Te escribieron por el pedido #${a.order_code}.`];
    case "oferta":
      return ["🛵 Nuevo pedido", `Pedido #${a.order_code}`];
    case "esperando":
      return ["🛵 Hay un pedido esperando",
        `Pedido #${a.order_code}. Abre la app para volver a conectarte y recibirlo.`];
    case "pausado":
      return ["⏸️ Te pausamos",
        "No respondiste 3 pedidos seguidos. Abre la app y pulsa Conectarse para seguir recibiendo."];
    case "propina":
      return ["💜 ¡Recibiste una propina!", `El cliente del pedido #${a.order_code} te dejó una propina.`];
    case "cancelado":
      return ["Pedido cancelado", `El pedido #${a.order_code} se canceló. No lo entregues.`];
    default:
      return null;
  }
}

/** Debe coincidir con el `tag` de la notificacion local: asi no salen dobles. */
function etiqueta(a: Aviso): string {
  if (a.app === "driver") return `${a.kind}:#${a.order_code}`;
  if (a.kind === "mensaje_local") return `${a.order_id}:mensaje`;
  // Con su propia etiqueta: al callar la alarma, la app quita la de
  // `pedido_local` y no debe llevarse este aviso.
  if (a.kind === "cancelado_local") return `${a.order_id}:cancelled`;
  // Salir a recoger no cambia el estado: la app avisa con el tag de `driver_accepted`.
  const clase = a.kind === "sin_pago" ? "cancelled" : a.kind === "va_a_recoger" ? "driver_accepted" : a.kind;
  return `${a.order_id}:${clase}`;
}

/** Canal de Android: tiene que existir en la app, con el mismo nombre. */
function canal(a: Aviso): string {
  if (a.app === "driver") return "acme_driver_orders";
  // Pedido nuevo del local: su canal suena como alarma.
  return a.kind === "pedido_local" ? "business_new_order" : "order_status";
}

/** De que chat es un aviso de mensaje: un pedido puede tener dos para la misma persona. */
async function chatDe(a: Aviso): Promise<Record<string, string>> {
  if (a.kind !== "mensaje" && a.kind !== "mensaje_local") return {};
  const { data: fila } = await db.from("push_outbox").select("ref").eq("id", a.id).maybeSingle();
  if (!fila?.ref) return {};
  const { data: m } = await db.from("messages").select("conversation_id").eq("id", fila.ref).maybeSingle();
  if (!m) return {};
  const { data: c } = await db.from("conversations").select("channel").eq("id", m.conversation_id).maybeSingle();
  // FCM solo acepta textos en `data`: si falta un valor no va la clave.
  return c?.channel ? { conversation_id: m.conversation_id, channel: c.channel } : {};
}

async function enviar(a: Aviso): Promise<void> {
  const secreto = Deno.env.get(
    a.app === "client" ? "FCM_SERVICE_ACCOUNT_CLIENT" : "FCM_SERVICE_ACCOUNT_DRIVER",
  );
  if (!secreto) throw new Error(`Falta la clave de Firebase de ${a.app}`);
  const cuenta: Cuenta = JSON.parse(secreto);

  const mensaje = await texto(a);
  if (!mensaje) return;
  const [title, body] = mensaje;

  const { data: equipos } = await db.from("device_tokens")
    .select("token").eq("user_id", a.user_id).eq("app", a.app);

  const chat = await chatDe(a);
  for (const { token } of equipos ?? []) {
    const res = await fetch(
      `https://fcm.googleapis.com/v1/projects/${cuenta.project_id}/messages:send`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${await accessToken(a.app, cuenta)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: {
            token,
            notification: { title, body },
            data: { order_id: a.order_id, kind: a.kind, ...chat },
            android: {
              priority: "HIGH",
              // Una oferta vieja ya no se puede aceptar.
              ttl: a.kind === "oferta" ? "60s" : "900s",
              notification: {
                channel_id: canal(a),
                tag: etiqueta(a),
                image: imagen(a),
                color: "#6335BB",
              },
            },
          },
        }),
      },
    );
    if (res.ok) continue;
    const error = await res.text();
    // La app se desinstalo o el token caduco.
    if (res.status === 404 || error.includes("UNREGISTERED")) {
      await db.from("device_tokens").delete().eq("token", token);
    } else {
      console.error(`FCM ${a.app} ${a.kind}: ${res.status} ${error}`);
    }
  }
}

Deno.serve(async () => {
  const { data, error } = await db.rpc("push_claim");
  if (error) return new Response(error.message, { status: 500 });

  let enviados = 0;
  for (const aviso of (data ?? []) as Aviso[]) {
    try {
      await enviar(aviso);
      enviados++;
    } catch (e) {
      console.error(`aviso ${aviso.id}:`, e);
    }
  }
  return Response.json({ enviados });
});
