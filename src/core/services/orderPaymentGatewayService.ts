import { supabase } from '../../integrations/supabase/client';
import { gatewayKeyFromBreakdown, paymentGatewayLabel, paymentReference } from '../payments/paymentGateway';

export interface PaymentInfo {
  provider: string | null;
  reference: string | null;
}

/**
 * Pasarela y código de referencia del último pago de cada pedido.
 * Es un extra del aviso: si no se puede leer, el aviso sale igual sin esos datos.
 */
const PAGADO = new Set(['paid', 'captured']);

export async function fetchPaymentInfo(orderIds: string[]): Promise<Map<string, PaymentInfo>> {
  const result = new Map<string, PaymentInfo>();
  if (orderIds.length === 0) return result;
  try {
    const { data: payments, error } = await supabase
      .from('payments')
      .select('id, order_id, provider, status, external_reference, requested_at')
      .in('order_id', orderIds)
      .order('requested_at', { ascending: false });
    if (error || !payments) return result;

    // Por pedido manda el pago que quedó pagado; si ninguno, el más reciente.
    const elegido = new Map<string, any>();
    for (const p of payments as any[]) {
      const actual = elegido.get(p.order_id);
      if (!actual || (!PAGADO.has(actual.status) && PAGADO.has(p.status))) elegido.set(p.order_id, p);
    }
    const paymentIds = [...elegido.values()].map((p) => p.id);
    const txByPayment = new Map<string, any[]>();
    if (paymentIds.length > 0) {
      const { data: txs } = await supabase
        .from('payment_transactions')
        .select('payment_id, provider_transaction_id, response_json, transaction_type, created_at')
        .in('payment_id', paymentIds)
        .order('created_at', { ascending: false });
      for (const tx of (txs ?? []) as any[]) {
        const list = txByPayment.get(tx.payment_id) ?? [];
        list.push(tx);
        txByPayment.set(tx.payment_id, list);
      }
    }
    for (const [orderId, p] of elegido) {
      result.set(orderId, {
        provider: p.provider ?? null,
        reference: paymentReference({ externalReference: p.external_reference, transactions: txByPayment.get(p.id) }),
      });
    }
  } catch {
    // Sin datos de pago el aviso sigue funcionando.
  }
  return result;
}


/**
 * Pasarela y referencia de un pedido, para mostrársela al cliente.
 * Si no se puede leer, devuelve nulos y la pantalla sale igual.
 */
export async function fetchOrderGateway(orderId: string): Promise<{ label: string | null; reference: string | null }> {
  try {
    const [{ data: order }, payments] = await Promise.all([
      supabase
        .from('orders')
        .select('payment_processing_provider, gateway:pricing_breakdown->gateway')
        .eq('id', orderId)
        .maybeSingle(),
      fetchPaymentInfo([orderId]),
    ]);
    const pago = payments.get(orderId);
    const row = (order ?? {}) as { payment_processing_provider?: string | null; gateway?: unknown };
    return {
      label: paymentGatewayLabel({
        provider: pago?.provider,
        gatewayKey: gatewayKeyFromBreakdown({ gateway: row.gateway }),
        orderProvider: row.payment_processing_provider,
      }),
      reference: pago?.reference ?? null,
    };
  } catch {
    return { label: null, reference: null };
  }
}
