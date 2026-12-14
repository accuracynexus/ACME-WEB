import { useCallback, useEffect, useRef, useState } from 'react';
import {
  courierPaymentService,
  TipNotAvailableError,
  type CourierTipOrderResponse,
  type TipPaymentMethod,
} from '../../../core/services/courierPaymentService';
import { loadCulqiScript } from '../../../core/payments/culqiCheckout';
import { YapePropioPanel } from '../cart/YapePropioPanel';

const OPCIONES = [3, 5, 10];
// Limites del backend: S/ 6 minimo por Culqi (tarjeta o Yape), S/ 1 por Yape directo, S/ 100 maximo.
const MINIMO: Record<TipPaymentMethod, number> = { card: 6, yape: 6, yape_directo: 1 };
const MAXIMO = 100;
const CONSULTA_MS = 4000;

const METODOS: Array<{ key: TipPaymentMethod; label: string }> = [
  { key: 'yape_directo', label: 'Yape directo' },
  { key: 'yape', label: 'Yape' },
  { key: 'card', label: 'Tarjeta' },
];

function soles(value: number) {
  return new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN', minimumFractionDigits: 2 }).format(value);
}

/**
 * Propina despues de la entrega. Es un cobro aparte: no cambia el total del
 * pedido ni su boleta. El cliente paga la propina mas la comision del medio de
 * pago, y al repartidor le llega la propina completa. Si el backend aun no
 * tiene las rutas de propina (404), no se muestra nada.
 */
export function OrderTipPanel({ orderId }: { orderId: string }) {
  const [disponible, setDisponible] = useState<boolean | null>(null);
  const [pagada, setPagada] = useState<number | null>(null);
  const [monto, setMonto] = useState<number | 'otro'>(5);
  const [otro, setOtro] = useState('');
  const [metodo, setMetodo] = useState<TipPaymentMethod>('yape_directo');
  const [abierta, setAbierta] = useState<CourierTipOrderResponse | null>(null);
  const [esperando, setEsperando] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const montado = useRef(true);

  const culqiPublicKey = String(import.meta.env.VITE_CULQI_PUBLIC_KEY || '').trim();
  const culqiRsaId = String(import.meta.env.VITE_CULQI_RSA_ID || '').trim();
  const culqiRsaPublicKey = String(import.meta.env.VITE_CULQI_RSA_PUBLIC_KEY || '').replace(/\\n/g, '\n').trim();
  const metodos = METODOS.filter((m) => {
    if (m.key === 'yape_directo') return true;
    if (!culqiPublicKey) return false;
    return m.key === 'yape' || Boolean(culqiRsaId && culqiRsaPublicKey);
  });

  const revisar = useCallback(async () => {
    try {
      const estado = await courierPaymentService.syncTip(orderId);
      if (!montado.current) return null;
      setDisponible(true);
      if (estado.status === 'pagada' || estado.tip_amount > 0) {
        setPagada(estado.propina ?? estado.tip_amount);
        setAbierta(null);
        setEsperando(false);
      }
      return estado;
    } catch (err) {
      if (!montado.current) return null;
      if (err instanceof TipNotAvailableError) setDisponible(false);
      else setDisponible((prev) => prev ?? false);
      return null;
    }
  }, [orderId]);

  useEffect(() => {
    montado.current = true;
    void revisar();
    return () => {
      montado.current = false;
      window.culqi = undefined;
    };
  }, [revisar]);

  // Yape por Culqi: el pago llega por el webhook; mientras tanto se consulta.
  useEffect(() => {
    if (!esperando) return;
    const timer = setInterval(() => { void revisar(); }, CONSULTA_MS);
    return () => clearInterval(timer);
  }, [esperando, revisar]);

  if (!disponible) return null;

  if (pagada !== null) {
    return (
      <div className="orders-panel orders-tip">
        <h2>¡Gracias por tu propina!</h2>
        <p className="orders-tip__nota">
          Le llegan <strong>{soles(pagada)}</strong> completos a tu repartidor. La propina va aparte: no es parte del
          total de tu pedido ni de tu boleta.
        </p>
      </div>
    );
  }

  const valor = monto === 'otro' ? Number(otro.replace(',', '.')) : monto;
  const minimo = MINIMO[metodo];
  const valido = Number.isFinite(valor) && valor >= minimo && valor <= MAXIMO;

  const abrir = async () => {
    if (!valido) {
      setError(`La propina con ${metodos.find((m) => m.key === metodo)?.label ?? 'este medio'} va de ${soles(minimo)} a ${soles(MAXIMO)}.`);
      return;
    }
    setTrabajando(true);
    setError(null);
    try {
      const respuesta = await courierPaymentService.openTip({
        order_id: orderId,
        monto: Math.round(valor * 100) / 100,
        payment_method: metodo,
      });
      setAbierta(respuesta);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos abrir el pago de la propina.');
      await revisar();
    } finally {
      setTrabajando(false);
    }
  };

  const pagarCulqi = async (tip: CourierTipOrderResponse) => {
    setError(null);
    try {
      await loadCulqiScript();
      const culqi = window.Culqi;
      if (!culqi) throw new Error('Culqi Checkout no está disponible.');
      const conTarjeta = metodo === 'card';
      window.culqi = () => {
        const actual = window.Culqi;
        if (actual?.token?.id) {
          const token = actual.token.id;
          actual.close?.();
          setTrabajando(true);
          courierPaymentService
            .chargeTip({ order_id: orderId, tip_id: tip.tip_id, token })
            .then((r) => {
              if (r.exito) void revisar().then(() => setPagada((prev) => prev ?? tip.propina));
              else setError(r.mensaje || 'No se pudo cobrar la propina. Prueba con otra tarjeta.');
            })
            .catch((err) => setError(err instanceof Error ? err.message : 'No se pudo cobrar la propina.'))
            .finally(() => setTrabajando(false));
          return;
        }
        if (actual?.order) {
          actual.close?.();
          setEsperando(true);
          return;
        }
        setError(actual?.error?.user_message || actual?.error?.merchant_message || 'El pago no se completó.');
        actual?.close?.();
      };
      culqi.publicKey = culqiPublicKey;
      const settings: Record<string, unknown> = {
        title: 'Propina ACME',
        currency: 'PEN',
        amount: tip.monto_centimos,
        order: tip.order_id,
      };
      if (conTarjeta) {
        settings.xculqirsaid = culqiRsaId;
        settings.rsapublickey = culqiRsaPublicKey;
      }
      culqi.settings(settings);
      culqi.options({
        lang: 'es',
        installments: false,
        paymentMethods: {
          tarjeta: conTarjeta,
          yape: !conTarjeta,
          bancaMovil: false,
          agente: false,
          billetera: false,
          cuotealo: false,
        },
        style: { buttonBackground: '#ff6200', buttonText: 'Pagar', buttonTextColor: '#ffffff' },
      });
      culqi.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo abrir el pago.');
    }
  };

  if (abierta?.provider === 'yape_propio' && abierta.yape_propio?.token) {
    const sesion = abierta.yape_propio;
    return (
      <div className="orders-panel orders-tip">
        <h2>Propina para tu repartidor</h2>
        <Desglose tip={abierta} />
        <YapePropioPanel
          key={sesion.sesion_id}
          sesion={sesion}
          apiUrl={sesion.api_url || ''}
          token={sesion.token || ''}
          onPaid={() => { void revisar().then(() => setPagada((prev) => prev ?? abierta.propina)); }}
          onRetry={() => { setAbierta(null); void abrir(); }}
        />
        <button type="button" className="btn-secondary" onClick={() => setAbierta(null)}>Cambiar monto</button>
      </div>
    );
  }

  return (
    <div className="orders-panel orders-tip">
      <h2>¿Le dejas propina a tu repartidor?</h2>
      <p className="orders-tip__nota">
        Es opcional y va completa al repartidor. Se cobra aparte: no cambia el total de tu pedido ni tu boleta.
      </p>

      {abierta ? (
        <>
          <Desglose tip={abierta} />
          {esperando ? (
            <p className="orders-muted">Esperando la confirmación de tu pago…</p>
          ) : (
            <div className="orders-tip__acciones">
              <button type="button" className="btn-primary" disabled={trabajando} onClick={() => void pagarCulqi(abierta)}>
                {trabajando ? 'Procesando…' : `Pagar ${soles(abierta.monto_centimos / 100)}`}
              </button>
              <button type="button" className="btn-secondary" disabled={trabajando} onClick={() => setAbierta(null)}>
                Cambiar monto
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="orders-tip__opciones" role="radiogroup" aria-label="Monto de la propina">
            {OPCIONES.map((o) => (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={monto === o}
                className={`orders-tip__opcion ${monto === o ? 'orders-tip__opcion--on' : ''}`}
                onClick={() => setMonto(o)}
              >
                {soles(o)}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={monto === 'otro'}
              className={`orders-tip__opcion ${monto === 'otro' ? 'orders-tip__opcion--on' : ''}`}
              onClick={() => setMonto('otro')}
            >
              Otro
            </button>
          </div>
          {monto === 'otro' && (
            <input
              className="orders-tip__otro"
              inputMode="decimal"
              placeholder={`Monto (S/ ${minimo} a S/ ${MAXIMO})`}
              value={otro}
              onChange={(e) => setOtro(e.target.value)}
            />
          )}
          <div className="orders-tip__opciones" role="radiogroup" aria-label="Medio de pago">
            {metodos.map((m) => (
              <button
                key={m.key}
                type="button"
                role="radio"
                aria-checked={metodo === m.key}
                className={`orders-tip__opcion ${metodo === m.key ? 'orders-tip__opcion--on' : ''}`}
                onClick={() => setMetodo(m.key)}
              >
                {m.label}
              </button>
            ))}
          </div>
          {metodo !== 'yape_directo' && <p className="orders-muted">Con tarjeta o Yape la propina mínima es {soles(6)}.</p>}
          <button type="button" className="btn-primary" disabled={trabajando} onClick={() => void abrir()}>
            {trabajando ? 'Abriendo…' : 'Continuar'}
          </button>
        </>
      )}
      {error && <div className="account-alert account-alert--error">{error}</div>}
    </div>
  );
}

function Desglose({ tip }: { tip: CourierTipOrderResponse }) {
  return (
    <dl className="orders-dl orders-tip__desglose">
      <div><dt>Propina para el repartidor</dt><dd>{soles(tip.propina)}</dd></div>
      <div><dt>Comisión del medio de pago</dt><dd>{soles(tip.comision)}</dd></div>
      <div><dt><strong>Pagas</strong></dt><dd><strong>{soles(tip.monto_centimos / 100)}</strong></dd></div>
    </dl>
  );
}
