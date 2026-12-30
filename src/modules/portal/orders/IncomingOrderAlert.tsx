import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { adminOrdersService } from '../../../core/services/adminOrdersService';
import { PrepTimePicker } from '../admin/orders/PrepTimePicker';
import { AppRoutes } from '../../../core/constants/routes';
import { PortalContext } from '../../auth/session/PortalContext';
import { incomingOrdersService, type IncomingOrder } from '../../../core/services/incomingOrdersService';
import { useIncomingOrders } from './useIncomingOrders';
import { desbloquearSonido, sonarAlarma, sonidoBloqueado } from './alertSound';
import './IncomingOrderAlert.css';

/** Cada cuánto vuelve a sonar mientras el pedido siga sin atender. */
const REPETIR_SONIDO_MS = 5000;
/** Ya reducido a la ventanita alguien lo está viendo: insiste, pero más espaciado. */
const REPETIR_REDUCIDO_MS = 12000;
/** Cada cuánto alterna el título de la pestaña cuando el portal está de fondo. */
const PARPADEO_MS = 1400;

function esperaLegible(desde: string): string {
  const min = Math.max(0, Math.floor((Date.now() - new Date(desde).getTime()) / 60000));
  if (min < 1) return 'recién llegado';
  if (min === 1) return 'hace 1 minuto';
  if (min < 60) return `hace ${min} minutos`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} ${h === 1 ? 'hora' : 'horas'}`;
  const d = Math.floor(h / 24);
  return `hace ${d} ${d === 1 ? 'día' : 'días'}`;
}

function soles(n: number): string {
  return `S/ ${n.toFixed(2)}`;
}

/**
 * Aviso de pedido nuevo para el local.
 *
 * Está pensado para no poder ignorarse: tapa la pantalla, suena cada pocos
 * segundos y no tiene botón de cerrar. La única forma de quitarlo es aceptar el
 * pedido, que es justo lo que se quiere que pase.
 *
 * "Ver pedido" no lo descarta: lo reduce a una ventanita fija donde se acumulan
 * todos los pedidos sin aceptar, y desde ahí mismo se acepta cada uno. Sigue
 * ahí hasta que alguien los acepte. Como todo se deriva
 * del estado del pedido y no de un evento, recargar o cambiar de computadora no
 * lo hace desaparecer.
 */
export function IncomingOrderAlert() {
  const portal = useContext(PortalContext);
  const navigate = useNavigate();
  const location = useLocation();

  const enabled = Boolean(
    portal.sessionUserId && !portal.mustChangePassword && portal.isAccountActive &&
    (portal.currentBranch?.id || portal.currentMerchant?.id)
  );

  const { orders, marcarVisto } = useIncomingOrders({
    branchId: portal.currentBranch?.id ?? null,
    merchantId: portal.currentBranch?.id ? null : portal.currentMerchant?.id ?? null,
    enabled,
  });

  const [reducido, setReducido] = useState(false);
  const [aceptando, setAceptando] = useState<string | null>(null);
  /** Pedido para el que se esta preguntando el tiempo de preparacion. */
  const [pidiendoTiempo, setPidiendoTiempo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mudo, setMudo] = useState(() => sonidoBloqueado());

  const pedido: IncomingOrder | undefined = orders[0];
  const hay = orders.length > 0;
  const recojo = pedido?.errand ?? null;
  const hayRecojo = Boolean(recojo);

  // ── Sonido, mientras haya algo sin atender ──────────────────────────────
  useEffect(() => {
    if (!hay) return;
    if (!reducido) sonarAlarma();
    const t = window.setInterval(sonarAlarma, reducido ? REPETIR_REDUCIDO_MS : REPETIR_SONIDO_MS);
    return () => window.clearInterval(t);
  }, [hay, mudo, reducido]);

  // ── Título de la pestaña, para cuando el portal quedó de fondo ──────────
  useEffect(() => {
    if (!hay) return;
    const original = document.title;
    let alterno = false;
    const t = window.setInterval(() => {
      alterno = !alterno;
      document.title = alterno
        ? `(${orders.length}) ${hayRecojo ? '¡RECOJO NUEVO!' : '¡PEDIDO NUEVO!'}`
        : original;
    }, PARPADEO_MS);
    return () => {
      window.clearInterval(t);
      document.title = original;
    };
  }, [hay, orders.length, hayRecojo]);

  // Sin pendientes se olvida la reducción: el próximo pedido vuelve a salir entero.
  useEffect(() => {
    if (!hay) {
      setReducido(false);
      setPidiendoTiempo(null);
      setError(null);
    }
  }, [hay]);

  // Al cambiar de página el aviso vuelve a mostrarse entero: si alguien lo
  // redujo para mirar el pedido y luego se fue a otro lado, no puede quedar
  // escondido para siempre.
  const rutaAnterior = useRef(location.pathname);
  useEffect(() => {
    if (rutaAnterior.current !== location.pathname) {
      rutaAnterior.current = location.pathname;
      if (!location.pathname.includes('/orders/')) setReducido(false);
    }
  }, [location.pathname]);

  const activarSonido = async () => {
    await desbloquearSonido();
    setMudo(sonidoBloqueado());
    sonarAlarma();
  };

  const verPedido = (o: IncomingOrder) => {
    marcarVisto();
    setReducido(true);
    navigate(AppRoutes.portal.admin.orderDetail.replace(':orderId', o.id));
  };

  const aceptar = async (o: IncomingOrder, minutos?: number) => {
    setAceptando(o.id);
    setError(null);
    const { error: err } = minutos
      ? await adminOrdersService.advanceMerchantStep(o.id, 'accept', minutos)
      : await incomingOrdersService.accept(o.id);
    setAceptando(null);
    if (err) {
      setError(`No se pudo aceptar el pedido #${o.order_code ?? ''}. ${err.message || 'Revisa tu conexión e inténtalo de nuevo.'}`);
      return;
    }
    setPidiendoTiempo(null);
    marcarVisto();
    // Desde la ventanita se sigue donde estaba, para aceptar el siguiente.
    if (reducido) return;
    // Al aceptar se abre la ficha: ahi estan las instrucciones del cliente y
    // el recordatorio de empaque, que de otro modo nadie mira.
    navigate(AppRoutes.portal.admin.orderDetail.replace(':orderId', o.id));
  };

  const restantes = useMemo(() => Math.max(0, orders.length - 1), [orders.length]);

  if (!enabled || !hay || !pedido) return null;

  const pagado = pedido.payment_status === 'paid';

  // ── Ventanita: acumula lo que falta aceptar mientras se trabaja ─────────
  if (reducido) {
    return (
      // En Mensajes va arriba: abajo taparia el boton de enviar.
      <section className={`pedido-mini${location.pathname.includes('/messages') ? ' pedido-mini--arriba' : ''}`} aria-label="Pedidos por aceptar">
        <header className="pedido-mini__cabecera">
          <span className="pedido-mini__punto" aria-hidden="true" />
          <strong>{orders.length === 1 ? '1 pedido por aceptar' : `${orders.length} pedidos por aceptar`}</strong>
        </header>
        {error && <p className="pedido-mini__error" role="alert">{error}</p>}
        <ul className="pedido-mini__lista">
          {orders.map((o) => {
            const cobrado = o.payment_status === 'paid';
            const ocupado = aceptando === o.id;
            return (
              <li key={o.id} className="pedido-mini__item">
                <div className="pedido-mini__fila">
                  <div className="pedido-mini__datos">
                    <strong>#{o.order_code ?? '—'}</strong> <span>{esperaLegible(o.created_at)}</span>
                    <p>{o.errand ? `Recojo: ${o.errand.item}` : o.items_preview || `${o.items_count} productos`}</p>
                  </div>
                  <button type="button" className="pedido-mini__ver" onClick={() => verPedido(o)}>
                    Ver
                  </button>
                  {!cobrado ? (
                    <span className="pedido-mini__pago">Pago pendiente</span>
                  ) : pidiendoTiempo !== o.id ? (
                    <button
                      type="button"
                      className="pedido-mini__aceptar"
                      disabled={aceptando !== null}
                      onClick={() => (o.errand ? aceptar(o) : setPidiendoTiempo(o.id))}
                    >
                      {ocupado ? 'Aceptando…' : 'Aceptar'}
                    </button>
                  ) : null}
                </div>
                {cobrado && !o.errand && pidiendoTiempo === o.id ? (
                  <PrepTimePicker
                    busy={aceptando !== null}
                    hint="Al tocar los minutos, el pedido queda aceptado."
                    onCancel={() => setPidiendoTiempo(null)}
                    onPick={(minutos) => aceptar(o, minutos)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  // ── Aviso completo ──────────────────────────────────────────────────────
  return (
    <div className="pedido-aviso" role="alertdialog" aria-modal="true" aria-labelledby="pedido-aviso-titulo">
      <div className="pedido-aviso__caja">
        <div className="pedido-aviso__cabecera">
          <span className="pedido-aviso__pulso" aria-hidden="true" />
          <span className="pedido-aviso__eyebrow">{recojo ? 'Recojo nuevo' : 'Pedido nuevo'}</span>
          {restantes > 0 && (
            <span className="pedido-aviso__cola">
              +{restantes} {restantes === 1 ? 'más esperando' : 'más esperando'}
            </span>
          )}
        </div>

        <h2 className="pedido-aviso__codigo" id="pedido-aviso-titulo">
          #{pedido.order_code ?? '—'}
        </h2>
        <p className="pedido-aviso__espera">{esperaLegible(pedido.created_at)}</p>

        {recojo ? (
          <dl className="pedido-aviso__datos">
            <div>
              <dt>Qué es</dt>
              <dd>{recojo.item}</dd>
            </div>
            <div>
              <dt>Recoger en</dt>
              <dd>{recojo.pickup_address}</dd>
              <dd>Entrega: {recojo.pickup_contact}</dd>
            </div>
            <div>
              <dt>Llevar a</dt>
              <dd>{recojo.dropoff_address}</dd>
              <dd>Recibe: {recojo.dropoff_contact}</dd>
            </div>
          </dl>
        ) : (
        <dl className="pedido-aviso__datos">
          <div>
            <dt>Cliente</dt>
            <dd>{pedido.recipient_name ?? 'Sin nombre'}</dd>
          </div>
          <div>
            <dt>{pedido.items_count === 1 ? 'Producto' : 'Productos'}</dt>
            <dd>{pedido.items_preview || `${pedido.items_count} en total`}</dd>
          </div>
        </dl>
        )}

        <div className={`pedido-aviso__cobro ${pagado ? 'is-pagado' : 'is-porcobrar'}`}>
          <span className="pedido-aviso__total">{soles(recojo ? recojo.total : pedido.subtotal)}</span>
          <span className="pedido-aviso__cobro-txt">
            {pagado ? 'Ya está pagado' : 'Pago pendiente'}
          </span>
        </div>

        {pedido.gateway_label && (
          <p className="pedido-aviso__pasarela">
            {pagado ? 'Pagó con ' : 'Paga con '}
            <strong>{pedido.gateway_label}</strong>
            {pedido.payment_reference && (
              <>
                {' · Ref. '}
                <span className="pedido-aviso__ref">{pedido.payment_reference}</span>
              </>
            )}
          </p>
        )}

        {!recojo && (
          <p className="pedido-aviso__recordatorio">
            Abre la ficha del pedido: ahí están las instrucciones del cliente y cómo empacarlo.
          </p>
        )}

        {error && <p className="pedido-aviso__error">{error}</p>}

        {mudo && (
          <button type="button" className="pedido-aviso__sonido" onClick={activarSonido}>
            Activar sonido del aviso
          </button>
        )}

        {pidiendoTiempo === pedido.id ? (
          <PrepTimePicker busy={aceptando === pedido.id} title="Acepta el pedido: ¿en cuántos minutos estará listo?" hint="Al tocar los minutos, el pedido queda aceptado." onCancel={() => setPidiendoTiempo(null)} onPick={(minutos) => aceptar(pedido, minutos)} />
        ) : null}

        <div className="pedido-aviso__acciones" style={pidiendoTiempo === pedido.id ? { display: 'none' } : undefined}>
          <button
            type="button"
            className="pedido-aviso__btn pedido-aviso__btn--ghost"
            onClick={() => verPedido(pedido)}
          >
            {recojo ? 'Ver recojo' : 'Ver pedido'}
          </button>
          <button
            type="button"
            className="pedido-aviso__btn pedido-aviso__btn--principal"
            // Los recojos y lo que falta cobrar se aceptan como antes, sin tiempo.
            onClick={() => (!recojo && pagado ? setPidiendoTiempo(pedido.id) : aceptar(pedido))}
            disabled={aceptando === pedido.id}
          >
            {aceptando === pedido.id ? 'Aceptando…' : recojo ? 'Aceptar recojo' : 'Aceptar y preparar'}
          </button>
        </div>

        <p className="pedido-aviso__pie">
          Este aviso no se cierra solo: se va cuando aceptas el {recojo ? 'recojo' : 'pedido'}.
        </p>
      </div>
    </div>
  );
}
