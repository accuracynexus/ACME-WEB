import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AppRoutes } from '../../../core/constants/routes';
import { publicCustomerService, type CustomerOrderHistoryRecord } from '../../../core/services/publicCustomerService';
import { courierPaymentService } from '../../../core/services/courierPaymentService';
import { fetchOrderGateway } from '../../../core/services/orderPaymentGatewayService';
import { usePublicStore } from '../store/PublicStoreContext';
import { OrderRatingPanel } from './OrderRatingPanel';
import { OrderTipPanel } from './OrderTipPanel';
import { YapeReclamoPanel } from './YapeReclamoPanel';
import {
  ORDER_STEPS,
  currentStepIndex,
  isOrderActive,
  orderStatusLabel,
  orderStatusTone,
  paymentStatusLabel,
} from './orderStatus';
import './Orders.css';

function formatMoney(value: number, currency = 'PEN') {
  return new Intl.NumberFormat('es-PE', { style: 'currency', currency, minimumFractionDigits: 2 }).format(value);
}

export function OrderConfirmationPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const publicStore = usePublicStore();
  const [order, setOrder] = useState<CustomerOrderHistoryRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [pasarela, setPasarela] = useState<{ label: string | null; reference: string | null }>({ label: null, reference: null });

  const load = useCallback(async () => {
    if (!publicStore.sessionUser || !orderId) { setLoading(false); return; }
    try {
      // Pagos diferidos (PagoEfectivo, agentes...): se le pide al backend que
      // revise en la pasarela si ya se pago. Si falla, se muestra lo que haya.
      await courierPaymentService.syncPayment(orderId).catch(() => null);
      const result = await publicCustomerService.fetchAccountSnapshot(publicStore.sessionUser.id);
      setOrder(result.data?.orders.find((o) => o.id === orderId) ?? null);
      // Por qué pasarela pagó (Yape por Culqi, Izipay, Yape directo...).
      setPasarela(await fetchOrderGateway(orderId));
    } finally {
      setLoading(false);
    }
  }, [publicStore.sessionUser, orderId]);

  useEffect(() => { void load(); }, [load]);

  // Mientras el pedido siga en curso se refresca solo.
  useEffect(() => {
    if (!order || !isOrderActive(order.status)) return;
    const timer = setInterval(() => { void load(); }, 20000);
    return () => clearInterval(timer);
  }, [order, load]);

  if (loading) {
    return <section className="orders-page"><div className="orders-container"><p className="orders-muted">Cargando tu pedido…</p></div></section>;
  }

  if (!order) {
    return (
      <section className="orders-page">
        <div className="orders-container orders-empty">
          <h1>No encontramos ese pedido</h1>
          <Link to={AppRoutes.public.myOrders} className="btn-primary">Ver mis pedidos</Link>
        </div>
      </section>
    );
  }

  const pagado = order.payment_status === 'paid';
  let codigoPago: string | null = null;
  try {
    codigoPago = window.sessionStorage.getItem(`acme-cip-${order.id}`);
  } catch {
    codigoPago = null;
  }
  const cancelado = order.status === 'cancelled' || order.status === 'failed';
  const paso = currentStepIndex(order.status);
  const tone = orderStatusTone(order.status);

  return (
    <section className="orders-page">
      <div className="orders-container orders-confirm">
        <div className="orders-confirm__hero" style={{ borderColor: `${tone}40` }}>
          <div className="orders-confirm__icon" style={{ background: `${tone}18`, color: tone }} aria-hidden="true">
            {cancelado ? '!' : '✓'}
          </div>
          <h1 className="orders-confirm__title">
            {cancelado ? 'Pedido cancelado' : pagado ? '¡Pedido confirmado!' : 'Pedido registrado'}
          </h1>
          <p className="orders-confirm__sub">
            {cancelado
              ? 'Este pedido no continuará. Si te cobraron, el reembolso se procesa automáticamente.'
              : pagado
                ? `Tu pago se registró correctamente y ${order.merchant_label} ya lo está viendo.`
                : 'Tu pedido espera el pago. Si elegiste PagoEfectivo, banca móvil o agente, paga con tu código y lo confirmaremos aquí automáticamente.'}
          </p>
          {!cancelado && !pagado && codigoPago && (
            <div className="orders-confirm__code">Código de pago (CIP): {codigoPago}</div>
          )}
          <div className="orders-confirm__code">Pedido #{order.order_code}</div>
        </div>

        {!cancelado && !pagado && (
          <YapeReclamoPanel orderId={order.id} orderCode={order.order_code} onCambio={load} />
        )}

        {!cancelado && (
          <div className="orders-steps">
            {ORDER_STEPS.map((step, i) => (
              <div key={step.key} className={`orders-step ${i <= paso ? 'orders-step--done' : ''}`}>
                <span className="orders-step__dot" />
                <span className="orders-step__label">{step.label}</span>
              </div>
            ))}
          </div>
        )}

        {order.status === 'delivered' && (
          <OrderRatingPanel orderId={order.id} merchantLabel={order.merchant_label} withDriver={order.fulfillment_type !== 'pickup'} />
        )}

        {order.status === 'delivered' && order.fulfillment_type !== 'pickup' && <OrderTipPanel orderId={order.id} />}

        <div className="orders-confirm__grid">
          <div className="orders-panel">
            <h2>Resumen</h2>
            <dl className="orders-dl">
              <div><dt>Estado</dt><dd style={{ color: tone, fontWeight: 700 }}>{orderStatusLabel(order.status)}</dd></div>
              <div><dt>Pago</dt><dd>{paymentStatusLabel(order.payment_status)}</dd></div>
              {pasarela.label && (
                <div>
                  <dt>{pagado ? 'Pagaste con' : 'Pagas con'}</dt>
                  <dd>{pasarela.label}</dd>
                </div>
              )}
              {pasarela.label && pasarela.reference && (
                <div><dt>Referencia</dt><dd style={{ userSelect: 'all' }}>{pasarela.reference}</dd></div>
              )}
              <div><dt>Local</dt><dd>{order.merchant_label}</dd></div>
              {order.estimated_time_min && (
                <div><dt>Tiempo estimado</dt><dd>{order.estimated_time_min} min aprox.</dd></div>
              )}
              <div><dt>Entrega</dt><dd>{order.address_snapshot || 'Recojo en local'}</dd></div>
              {order.recipient_name && (
                <div><dt>Recibe</dt><dd>{order.recipient_name} · {order.recipient_phone}</dd></div>
              )}
            </dl>
          </div>

          <div className="orders-panel">
            <h2>Tu pedido</h2>
            <ul className="orders-items">
              {order.items.map((item, i) => (
                <li key={i}>
                  <span className="orders-items__qty">{item.quantity}x</span>
                  <span className="orders-items__name">{item.product_name_snapshot}</span>
                  <span className="orders-items__price">{formatMoney(item.line_total, order.currency)}</span>
                </li>
              ))}
            </ul>
            <div className="orders-total">
              <span>{pagado ? 'Total pagado' : 'Total a pagar'}</span>
              <strong>{formatMoney(order.total, order.currency)}</strong>
            </div>
          </div>
        </div>

        <div className="orders-confirm__actions">
          <Link to={AppRoutes.public.myOrders} className="btn-primary">Ver mis pedidos</Link>
          <Link to={AppRoutes.public.marketplace} className="btn-secondary">Seguir comprando</Link>
        </div>

        <p className="orders-legal-note">
          Puedes cancelar o pedir una devolución según nuestra{' '}
          <Link to={AppRoutes.public.refunds}>política de devoluciones y cancelaciones</Link>. ¿Algún problema?{' '}
          <Link to={AppRoutes.public.contact}>Escríbenos</Link> o usa el{' '}
          <Link to={AppRoutes.public.complaints}>Libro de Reclamaciones</Link>.
        </p>
      </div>
    </section>
  );
}
