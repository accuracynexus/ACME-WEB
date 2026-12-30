import { supabase } from '../../integrations/supabase/client';
import { AcmeDrinkSummary, fetchAcmeDrinksByOrder, firstName, merchantProductsAmount } from './acmeDrinksService';
import { isErrandBranch, writtenAddress } from '../admin/utils/errand';
import { gatewayKeyFromBreakdown, paymentGatewayLabel } from '../payments/paymentGateway';
import { fetchPaymentInfo, type PaymentInfo } from './orderPaymentGatewayService';

/**
 * Pedidos que entraron y todavía no atendió nadie.
 *
 * El aviso al local se construye sobre este estado, no sobre un evento: así no
 * se puede perder. Si el navegador se cierra, si se recarga la página o si el
 * turno lo toma otra persona, el pedido sigue en `placed` y el aviso vuelve a
 * aparecer solo.
 */

/** Un pedido entra aquí desde que se crea hasta que el local lo confirma. */
const ESTADO_SIN_ATENDER = 'placed';

/** Se emite al mover un pedido desde esta pestaña: ficha, bandeja y aviso se ponen al día sin esperar al sondeo. */
export const PEDIDOS_CAMBIARON = 'acme:pedidos-cambiaron';

export interface IncomingOrder {
  id: string;
  order_code: number | null;
  /** Solo productos: lo que le corresponde al local, sin delivery ni cargos de ACME. */
  subtotal: number;
  payment_status: string;
  created_at: string;
  recipient_name: string | null;
  items_count: number;
  items_preview: string;
  /** Por dónde pagó: "Yape por Culqi", "Izipay", "Yape directo (al número de ACME)"... */
  gateway_label: string | null;
  /** Código para buscar el pago en el panel de esa pasarela. */
  payment_reference: string | null;
  /** Solo en recojos (encargos); null en un pedido normal. */
  errand: IncomingErrand | null;
}

export interface IncomingErrand {
  item: string;
  pickup_address: string;
  pickup_contact: string;
  dropoff_address: string;
  dropoff_contact: string;
  total: number;
}

interface OrderRow {
  id: string;
  order_code: number | null;
  subtotal: number | string | null;
  total: number | string | null;
  branch_id: string | null;
  payment_status: string | null;
  created_at: string;
  payment_processing_provider?: string | null;
  gateway?: { key?: string | null } | null;
  delivery: {
    recipient_name: string | null;
    recipient_phone?: string | null;
    address_snapshot?: string | null;
    pickup_address?: string | null;
    pickup_item?: string | null;
    pickup_contact_name?: string | null;
    pickup_contact_phone?: string | null;
  } | null;
  items: { id: string; product_name_snapshot: string | null; quantity: number | null }[] | null;
}

function mapErrand(row: OrderRow): IncomingErrand {
  const d = row.delivery;
  const contact = (name?: string | null, phone?: string | null) => [name, phone].filter(Boolean).join(' · ') || 'Sin datos';
  return {
    item: d?.pickup_item || 'Sin descripción',
    pickup_address: writtenAddress(d?.pickup_address) || 'Sin dirección escrita (ver mapa en la ficha)',
    pickup_contact: contact(d?.pickup_contact_name, d?.pickup_contact_phone),
    dropoff_address: writtenAddress(d?.address_snapshot) || 'Sin dirección escrita (ver mapa en la ficha)',
    // Igual que el resto del aviso: de quien recibe, solo el primer nombre.
    dropoff_contact: contact(d?.recipient_name ? firstName(d.recipient_name) : null, d?.recipient_phone),
    total: Number(row.total ?? 0),
  };
}

function mapOrder(row: OrderRow, drinks?: AcmeDrinkSummary, payment?: PaymentInfo): IncomingOrder {
  // Las bebidas ACME no son del local: no las prepara ni se las pagan.
  const items = (row.items ?? []).filter((item) => !drinks?.itemIds.has(String(item.id)));
  return {
    id: row.id,
    order_code: row.order_code,
    subtotal: merchantProductsAmount(Number(row.subtotal ?? 0), drinks),
    payment_status: row.payment_status ?? 'pending',
    created_at: row.created_at,
    // El local solo ve el primer nombre del cliente.
    recipient_name: row.delivery?.recipient_name ? firstName(row.delivery.recipient_name) : null,
    items_count: items.reduce((n, i) => n + (Number(i.quantity) || 0), 0),
    items_preview: items
      .map((i) => `${i.quantity ?? 1}× ${i.product_name_snapshot ?? 'Producto'}`)
      .join(', '),
    gateway_label: paymentGatewayLabel({
      provider: payment?.provider,
      gatewayKey: gatewayKeyFromBreakdown({ gateway: row.gateway }),
      orderProvider: row.payment_processing_provider,
    }),
    payment_reference: payment?.reference ?? null,
    errand: isErrandBranch(row.branch_id) ? mapErrand(row) : null,
  };
}

export const incomingOrdersService = {
  /**
   * Pedidos sin atender de una sucursal, o de todas las del comercio cuando se
   * entra con alcance de negocio.
   */
  list: async (params: { branchId?: string | null; merchantId?: string | null }) => {
    const { branchId, merchantId } = params;
    if (!branchId && !merchantId) return { data: [] as IncomingOrder[], error: null };

    let query = supabase
      .from('orders')
      .select(
        `id, order_code, subtotal, total, branch_id, payment_status, created_at, payment_processing_provider,
         gateway:pricing_breakdown->gateway,
         delivery:order_delivery_details ( * ),
         items:order_items ( id, product_name_snapshot, quantity )`
      )
      .eq('status', ESTADO_SIN_ATENDER)
      .order('created_at', { ascending: true });

    query = branchId ? query.eq('branch_id', branchId) : query.eq('merchant_id', merchantId!);

    const { data, error } = await query;
    if (error) return { data: [] as IncomingOrder[], error };
    const rows = data as unknown as OrderRow[];
    const ids = rows.map((row) => row.id);
    const [drinksByOrder, paymentsByOrder] = await Promise.all([fetchAcmeDrinksByOrder(ids), fetchPaymentInfo(ids)]);
    return {
      data: rows.map((row) => mapOrder(row, drinksByOrder.get(row.id), paymentsByOrder.get(row.id))),
      error: null,
    };
  },

  /** El local acepta el pedido y empieza a prepararlo. */
  accept: async (orderId: string) => {
    const { data, error } = await supabase
      .from('orders')
      .update({ status: 'confirmed', accepted_at: new Date().toISOString() })
      .eq('id', orderId)
      .eq('status', ESTADO_SIN_ATENDER)
      .select('id');
    if (error) return { error };
    if (!data?.length) return { error: new Error('El pedido ya cambio o tu usuario no puede modificarlo.') };

    // El historial es informativo: si falla no se deshace la aceptación, que es
    // lo que de verdad le importa al local.
    await supabase.from('order_status_history').insert({
      order_id: orderId,
      from_status: ESTADO_SIN_ATENDER,
      to_status: 'confirmed',
      actor_type: 'merchant',
      note: 'Aceptado desde el aviso de pedido nuevo',
    });
    window.dispatchEvent(new Event(PEDIDOS_CAMBIARON));

    return { error: null };
  },
};
