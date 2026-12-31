import { supabase } from '../../integrations/supabase/client';
import type { IzipaySdkCheckout } from '../payments/izipaySdk';
import type { YapePropioSesion } from '../payments/yapePropio';

// Backend de pagos con Izipay (proyecto acme-pagos-api en Vercel).
const DEFAULT_API_URL = 'https://acme-pagos-api-gicpaccori-5337s-projects.vercel.app';
const API_BASE_URL = String(import.meta.env.VITE_ACME_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');

// ─── Tipos existentes ────────────────────────────────────────────────────────

export interface CourierCulqiOrderPayload {
  order_id: string;
  email_cliente?: string;
  nombre_cliente?: string;
  telefono_cliente?: string;
  descripcion?: string;
  /** Con "yape" el backend abre Culqi aunque la pasarela activa sea Izipay. */
  payment_method?: 'card' | 'yape' | 'yape_directo' | 'culqi';
  /** Solo Yape directo: a nombre de quien esta el Yape del cliente. */
  nombre_pagador_yape?: string;
}

export interface CourierCulqiOrderResponse {
  order_id: string;
  courier_order_id: string;
  payment_id: string;
  monto_centimos: number;
  mensaje: string;
  /** Pasarela con la que el backend abrio el pago. */
  provider?: 'culqi' | 'izipay' | 'izipay_sdk' | string;
  /** Solo Izipay: formToken y clave publica para montar el formulario. */
  form_token?: string | null;
  public_key?: string | null;
  mode?: string | null;
  /** Solo SDK de Izipay ("izipay_sdk"): token de sesion y configuracion del checkout. */
  izipay_checkout?: IzipaySdkCheckout | null;
  /** Solo Yape propio ("yape_propio"): sesion con QR, numero, monto exacto y token. */
  yape_propio?: YapePropioSesion | null;
}

export interface IzipaySdkConfirmPayload {
  order_id: string;
  payload_http: string;
  signature: string;
}

export interface IzipayConfirmPayload {
  order_id: string;
  kr_answer: string;
  kr_hash: string;
  kr_hash_key?: string;
}

export interface IzipayDemoResponse {
  order_id: string;
  form_token: string;
  public_key: string;
  mode: string;
  monto_centimos: number;
}

export interface IzipayDemoConfirmResponse {
  exito: boolean;
  payment_status: string;
  mensaje: string;
}

export interface IzipayConfirmResponse {
  exito: boolean;
  courier_order_id: string;
  payment_status: string;
  transaccion_id?: string | null;
  mensaje: string;
}

export interface CourierChargePayload {
  order_id: string;
  token: string;
  payment_id?: string;
  email_cliente?: string;
  nombre_cliente?: string;
}

export interface CourierChargeResponse {
  exito: boolean;
  courier_order_id: string;
  payment_id?: string;
  transaccion_id?: string | null;
  mensaje: string;
}

// ─── Nuevos tipos — Motor Financiero ────────────────────────────────────────

export interface QuoteItemInput {
  product_id: string;
  quantity: number;
  modifier_ids?: string[];
  /** Local del que sale el producto (pedidos con varios locales). */
  branch_id?: string;
}

export interface CourierQuoteRequest {
  branch_id: string;
  payment_method?: string;
  tip_amount?: number;
  latitude?: number | null;
  longitude?: number | null;
  fulfillment_type?: 'delivery' | 'pickup';
  zone?: 'A' | 'B' | 'C' | 'D';
  weight_kg?: number;
  service_type?: 'normal' | 'express' | 'scheduled';
  is_difficult_zone?: boolean;
  is_out_of_city?: boolean;
  wait_or_second_visit?: boolean;
  items: QuoteItemInput[];
}

export interface CourierTariffSurcharge {
  code: string;
  label: string;
  amount: number;
}

export interface CourierQuoteResponse {
  quote_id: string;
  subtotal: number;
  discount: number;
  service_fee: number;
  service_fee_rate: number;
  /** Monto sobre el que se cobra la tarifa. Depende de la configuracion de cobros del admin (hoy: los productos, 12% hasta S/ 100 y 8% si pasa). */
  service_fee_base?: number;
  delivery_fee: number;
  tip_amount: number;
  taxable_base?: number;
  igv_rate?: number;
  igv_amount?: number;
  /** true: el IGV se suma encima del envio y la tarifa, en su propia linea. */
  igv_added?: boolean;
  /** Comision de BCP con Yape directo: viene DENTRO de service_fee. */
  yape_directo_fee?: number;
  payment_processing_fee?: number;
  payment_processing_rate?: number;
  payment_processing_fixed?: number;
  payment_processing_provider?: string;
  payment_processing_note?: string | null;
  payment_processing_tax_amount?: number;
  total: number;
  distance_km: number | null;
  coverage_status?: 'inside' | 'outside' | 'unknown' | 'pickup' | string;
  coverage_label?: string | null;
  coverage_detail?: string | null;
  is_out_of_city?: boolean;
  delivery_zone?: string | null;
  delivery_zone_label?: string | null;
  delivery_detail?: string | null;
  delivery_surcharges_total?: number;
  delivery_surcharges?: CourierTariffSurcharge[];
  /** Pedido con productos de varios locales: el envío sube por cada local extra. */
  branch_count?: number;
  multi_store_surcharge?: number;
  multi_store_surcharge_rate?: number;
  /** Condicion de ACME en el precio de los productos (ya va dentro de service_fee). */
  product_markup?: number;
  /** Las 3 lineas que ve el cliente: producto, envio y comision. Suman total - propina. */
  client_groups?: { key: 'producto' | 'envio' | 'comision'; label: string; amount: number }[];
  expires_at: string;
}

export interface CourierReverseGeocodeResponse {
  line1?: string | null;
  district?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  display_name?: string | null;
}

export interface CourierGeocodeSearchResult extends CourierReverseGeocodeResponse {
  label: string;
  lat: number;
  lng: number;
}

export interface CourierOrderDeliveryAddress {
  line1: string;
  line2?: string;
  reference?: string;
  district?: string;
  city?: string;
  region?: string;
  country?: string;
  lat?: number | null;
  lng?: number | null;
}

export interface CourierCreateOrderRequest {
  quote_id: string;
  fulfillment_type?: 'delivery' | 'pickup';
  special_instructions?: string;
  recipient_name?: string;
  recipient_phone?: string;
  address?: CourierOrderDeliveryAddress;
  /** Con RUC el pedido lleva factura; sin esto, boleta. */
  factura?: { ruc: string; razon_social: string; direccion?: string };
}

export interface CourierCreateOrderResponse {
  order_id: string;
  order_code: number;
  total: number;
  payment_status: string;
}

export interface CourierPaymentStatusResponse {
  payment_status: string;
  order_id: string;
}

// ─── Utilidades HTTP ─────────────────────────────────────────────────────────

type RequestOptions = RequestInit & {
  json?: unknown;
};

function endpoint(path: string) {
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

async function getAccessToken() {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session?.access_token ?? null;
}

async function requestJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');

  const token = await getAccessToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(endpoint(path), {
    ...options,
    headers,
    body: options.json !== undefined ? JSON.stringify(options.json) : options.body,
  });

  const rawBody = await response.text();
  const data = rawBody ? JSON.parse(rawBody) : null;

  if (!response.ok) {
    const message =
      typeof data?.detail === 'string'
        ? data.detail
        : Array.isArray(data?.detail)
          ? data.detail.map((item: { msg?: string }) => item.msg).filter(Boolean).join(', ')
          : `Error HTTP ${response.status}`;
    throw new Error(message || `Error HTTP ${response.status}`);
  }

  return data as T;
}

export interface YapeReclamoEstado {
  estado: 'disponible' | 'reclamado' | 'bloqueado' | 'plazo_vencido' | 'ventana_abierta' | 'pagada' | 'sin_sesion' | 'anulada';
  puede_reclamar: boolean;
  /** Cuando intento pagar: lo que el cliente cita si tiene que llamar. */
  incidente_en: string | null;
  reclamo: {
    resultado: 'aplicado' | 'en_espera' | 'revision' | 'no_encontrado';
    monto_texto: string;
    creado_en: string | null;
    requiere_ayuda: boolean;
  } | null;
}

export interface YapeReclamoResultado extends YapeReclamoEstado {
  resultado: string;
  mensaje: string;
}

// ─── Propinas despues de la entrega ─────────────────────────────────────────
// Cobro aparte del pedido: no cambia su total ni su boleta. El cliente paga la
// propina mas la comision del medio de pago y al repartidor le llega completa.

export type TipPaymentMethod = 'card' | 'yape' | 'yape_directo';

export interface CourierTipOrderResponse {
  tip_id: string;
  courier_order_id: string;
  /** Orden Culqi (ord_...) o sesion de Yape directo. */
  order_id: string;
  provider: 'culqi' | 'yape_propio';
  propina: number;
  comision: number;
  monto_centimos: number;
  mensaje: string;
  yape_propio?: YapePropioSesion | null;
}

export interface CourierTipChargeResponse {
  exito: boolean;
  tip_id: string;
  courier_order_id: string;
  status: string;
  transaccion_id?: string | null;
  mensaje: string;
}

export interface CourierTipSyncResponse {
  courier_order_id: string;
  tip_id: string | null;
  status: 'pendiente' | 'pagada' | 'fallida' | 'anulada' | null;
  propina: number | null;
  tip_amount: number;
}

/** El backend aun no tiene las rutas de propina (404): no se ofrece. */
export class TipNotAvailableError extends Error {}

// ─── Servicio ────────────────────────────────────────────────────────────────

export const courierPaymentService = {
  baseUrl: API_BASE_URL,

  /**
   * Compra como invitado: el backend crea una cuenta de cliente con estos datos
   * y devuelve su sesion, que queda activa en el navegador. Si el correo ya
   * tiene cuenta responde 409 y hay que ingresar con contrasena.
   */
  async startGuestSession(payload: {
    email: string;
    nombre: string;
    telefono: string;
    acepta_terminos: boolean;
    version_textos_legales: string;
  }): Promise<void> {
    const session = await requestJson<{ access_token: string; refresh_token: string }>('/api/courier/guest-session', {
      method: 'POST',
      json: payload,
    });
    const { error } = await supabase.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
    if (error) throw new Error('No pudimos iniciar tu compra. Intenta de nuevo.');
  },

  /**
   * FASE 1 — Obtiene una cotización del backend con precios reales.
   * El backend consulta productos en Supabase y calcula: subtotal, tarifa de servicio (12% hasta S/ 100, 8% el resto), envío, comisión de la pasarela según el medio de pago por distancia, propina.
   */
  createQuote(payload: CourierQuoteRequest) {
    return requestJson<CourierQuoteResponse>('/api/courier/quote', {
      method: 'POST',
      json: payload,
    });
  },

  reverseGeocode(lat: number, lng: number) {
    return requestJson<CourierReverseGeocodeResponse>(
      `/api/courier/reverse-geocode?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`
    );
  },

  searchAddresses(query: string, limit = 6) {
    return requestJson<CourierGeocodeSearchResult[]>(
      `/api/courier/geocode-search?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(String(limit))}`
    );
  },

  /**
   * FASE 2 — Crea el pedido de forma atómica en el backend a partir de un quote_id.
   * El frontend nunca envía precios; el backend usa los datos de la cotización.
   */
  /** Si el admin pauso el boton Pagar (system_settings.compras_web_pausadas; la app no se pausa). */
  async getCheckoutStatus(): Promise<{ pausado: boolean; mensaje: string; facturas: boolean }> {
    const response = await fetch(endpoint('/api/courier/checkout-status'));
    if (!response.ok) throw new Error(`checkout-status ${response.status}`);
    const data = (await response.json()) as { pausado?: unknown; web_pausado?: unknown; mensaje?: unknown; facturas?: unknown };
    return {
      pausado: Boolean(data.pausado) || Boolean(data.web_pausado),
      mensaje: String(data.mensaje || 'Pagos pausados temporalmente.'),
      facturas: Boolean(data.facturas),
    };
  },

  createOrder(payload: CourierCreateOrderRequest) {
    return requestJson<CourierCreateOrderResponse>('/api/courier/orders', {
      method: 'POST',
      json: payload,
    });
  },

  /**
   * FASE 3 — Crea la orden de Culqi para abrir el checkout multipago.
   * Usa el order_id creado por createOrder().
   */
  createCheckoutOrder(payload: CourierCulqiOrderPayload) {
    return requestJson<CourierCulqiOrderResponse>('/api/courier/payments/order', {
      method: 'POST',
      json: payload,
    });
  },

  /**
   * FASE 3 — Ejecuta el cobro con el token Culqi generado en el frontend.
   * El backend obtiene el monto desde orders.total (nunca del frontend).
   */
  charge(payload: CourierChargePayload) {
    return requestJson<CourierChargeResponse>('/api/courier/payments/charge', {
      method: 'POST',
      json: payload,
    });
  },

  /**
   * Izipay — Manda al backend la respuesta firmada del formulario. El backend
   * verifica la firma y el monto antes de marcar el pedido como pagado.
   */
  confirmIzipay(payload: IzipayConfirmPayload) {
    return requestJson<IzipayConfirmResponse>('/api/courier/payments/izipay/confirm', {
      method: 'POST',
      json: payload,
    });
  },

  /** Izipay — Formulario de la pagina de demostracion (monto fijo, sin pedido). */
  createIzipayDemo() {
    return requestJson<IzipayDemoResponse>('/api/courier/payments/izipay/demo', { method: 'POST' });
  },

  /** Izipay — Verifica la respuesta firmada de la demostracion. No toca pedidos. */
  confirmIzipayDemo(payload: Omit<IzipayConfirmPayload, 'order_id'>) {
    return requestJson<IzipayDemoConfirmResponse>('/api/courier/payments/izipay/demo/confirm', {
      method: 'POST',
      json: payload,
    });
  },

  /**
   * SDK de Izipay — Manda al backend la respuesta firmada del checkout
   * (payloadHttp y signature). El backend verifica la firma y el monto.
   */
  confirmIzipaySdk(payload: IzipaySdkConfirmPayload) {
    return requestJson<IzipayConfirmResponse>('/api/courier/payments/izipay-sdk/confirm', {
      method: 'POST',
      json: payload,
    });
  },

  /**
   * Pide al backend revisar en la pasarela un pago pendiente (PagoEfectivo, banca
   * movil, agentes, billeteras). Si ya se pago, el backend libera el pedido.
   */
  /** Si el pedido puede reclamar un yapeo de Yape directo que no se reconocio, o como quedo. */
  verReclamoYape(orderId: string) {
    return requestJson<YapeReclamoEstado>(
      `/api/courier/payments/yape-propio/reclamo?order_id=${encodeURIComponent(orderId)}`,
    );
  },

  /**
   * Un solo reclamo por pedido, con el monto exacto de la constancia y su codigo
   * de seguridad; si el comprobante no trae codigo (pago desde Plin o un banco),
   * el nombre completo del titular que pago.
   */
  reclamarYape(orderId: string, montoCentimos: number, prueba: { codigo: string } | { nombreTitular: string }) {
    return requestJson<YapeReclamoResultado>('/api/courier/payments/yape-propio/reclamo', {
      method: 'POST',
      json: {
        order_id: orderId,
        monto_centimos: montoCentimos,
        ...('codigo' in prueba ? { codigo: prueba.codigo } : { nombre_titular: prueba.nombreTitular }),
      },
    });
  },

  /** Abre (o reusa) el cobro de la propina de un pedido entregado. */
  openTip(payload: {
    order_id: string;
    monto: number;
    payment_method: TipPaymentMethod;
    email_cliente?: string;
    nombre_cliente?: string;
    nombre_pagador_yape?: string;
  }) {
    return requestJson<CourierTipOrderResponse>('/api/courier/payments/tip/order', { method: 'POST', json: payload });
  },

  /** Cobra con tarjeta (token de Culqi) la propina abierta con openTip. */
  chargeTip(payload: { order_id: string; tip_id: string; token: string }) {
    return requestJson<CourierTipChargeResponse>('/api/courier/payments/tip/charge', { method: 'POST', json: payload });
  },

  /** Estado de la propina del pedido; revisa en la pasarela si ya se pago. */
  async syncTip(orderId: string): Promise<CourierTipSyncResponse> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = await getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(endpoint('/api/courier/payments/tip/sync'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ order_id: orderId }),
    });
    if (response.status === 404 || response.status === 405) {
      const data = await response.json().catch(() => null);
      // 404 de FastAPI sin ruta: {"detail":"Not Found"}. Un pedido que no existe dice otra cosa.
      if (!data || data.detail === 'Not Found') throw new TipNotAvailableError('Propinas no disponibles.');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : `Error HTTP ${response.status}`);
    return data as CourierTipSyncResponse;
  },

  syncPayment(orderId: string) {
    return requestJson<{ order_id: string; payment_status: string }>('/api/courier/payments/sync', {
      method: 'POST',
      json: { order_id: orderId },
    });
  },

  /**
   * FASE 3 — Consulta el estado de pago actual del pedido en Supabase.
   */
  async getPaymentStatus(orderId: string): Promise<CourierPaymentStatusResponse> {
    const { data, error } = await supabase
      .from('orders')
      .select('id, payment_status')
      .eq('id', orderId)
      .single();

    if (error) throw new Error(error.message);
    return {
      order_id: data.id as string,
      payment_status: (data.payment_status as string) ?? 'pending',
    };
  },
};
