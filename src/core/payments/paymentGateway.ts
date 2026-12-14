/**
 * Por qué pasarela entró el pago de un pedido, en palabras simples.
 *
 * Un "Yape" puede llegar por dos caminos muy distintos:
 *  - Yape por Culqi: el cliente yapea dentro del formulario de Culqi y la
 *    plata cae en la cuenta de Culqi (no en ningún Yape personal).
 *  - Yape directo: el cliente yapea al número de ACME y la pasarela propia
 *    lo reconoce.
 * Por eso los avisos nombran la pasarela y el código de referencia, para que
 * se pueda buscar el pago en el panel correcto.
 */

/** Clave de la pasarela que guardó la cotización en `pricing_breakdown.gateway.key`. */
export type GatewayKey = 'yape_directo' | 'izipay' | 'culqi_yape' | 'culqi_card' | string;

export interface PaymentGatewayInput {
  /** `payments.provider` (culqi, izipay, izipay_sdk, yape_propio, cash...). Manda sobre lo cotizado. */
  provider?: string | null;
  /** `pricing_breakdown.gateway.key` del pedido. */
  gatewayKey?: string | null;
  /** `orders.payment_processing_provider`, por si no hay fila de pago. */
  orderProvider?: string | null;
}

export function paymentGatewayLabel({ provider, gatewayKey, orderProvider }: PaymentGatewayInput): string | null {
  const p = (provider || orderProvider || '').toLowerCase().trim();
  const key = (gatewayKey || '').toLowerCase().trim();

  if (p === 'yape_propio' || (!p && key === 'yape_directo')) return 'Yape directo (al número de ACME)';
  if (p === 'izipay' || p === 'izipay_sdk' || (!p && key === 'izipay')) return 'Izipay';
  if (p === 'culqi' || (!p && key.startsWith('culqi'))) {
    if (key === 'culqi_yape') return 'Yape por Culqi';
    if (key === 'culqi_card') return 'Tarjeta por Culqi';
    return 'Culqi';
  }
  if (p === 'cash' || p === 'efectivo') return 'Efectivo';
  if (p === 'manual') return 'Registrado a mano';
  return p ? p : null;
}

/** Saca la clave de la pasarela del desglose guardado en el pedido. */
export function gatewayKeyFromBreakdown(breakdown: unknown): string | null {
  if (!breakdown || typeof breakdown !== 'object') return null;
  const gateway = (breakdown as { gateway?: { key?: unknown } }).gateway;
  return gateway && typeof gateway.key === 'string' ? gateway.key : null;
}

function asObject(value: unknown): Record<string, unknown> | null {
  if (!value) return null;
  if (typeof value === 'object') return value as Record<string, unknown>;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Código de referencia del pago, el que se busca en el panel de la pasarela.
 * Culqi lo devuelve como `reference_code` en el cargo; si no está, se usa el id
 * de la transacción o del cargo (chr_..., uuid de Izipay, sesión de Yape directo).
 */
export function paymentReference(params: {
  externalReference?: string | null;
  transactions?: { provider_transaction_id?: string | null; response_json?: unknown; transaction_type?: string | null }[] | null;
}): string | null {
  // Una devolución se guarda en el mismo pago: su id no es la referencia del cobro.
  const cobros = (params.transactions ?? []).filter(
    (tx) => !['refund', 'devolucion'].includes((tx.transaction_type || '').toLowerCase())
  );
  for (const tx of cobros) {
    const resp = asObject(tx.response_json);
    const ref = resp?.reference_code;
    if (typeof ref === 'string' && ref.trim()) return ref.trim();
  }
  for (const tx of cobros) {
    const id = (tx.provider_transaction_id || '').trim();
    if (id) return id;
  }
  const ext = (params.externalReference || '').trim();
  return ext || null;
}
