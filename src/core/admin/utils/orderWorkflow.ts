export type AdminOrderStatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

// El negocio lleva el pedido paso a paso -lo acepta, lo prepara, lo empaqueta y
// lo marca listo- y puede asignar repartidor o cancelar. Los estados del reparto
// los pone el repartidor desde su app, asi que aqui no tienen siguiente paso.
const READY_STATUS = 'ready_for_pickup';
const BEFORE_READY_STATUSES = new Set(['pending_payment', 'placed', 'pending', 'confirmed', 'preparing']);
const ASSIGNABLE_STATUSES = new Set([...BEFORE_READY_STATUSES, READY_STATUS, 'assigned']);
const CANCELLABLE_STATUSES = new Set([...ASSIGNABLE_STATUSES, 'driver_accepted']);

const ORDER_STATUS_META: Record<string, { label: string; tone: AdminOrderStatusTone }> = {
  pending_payment: { label: 'Esperando pago', tone: 'warning' },
  placed: { label: 'Nuevo', tone: 'warning' },
  pending: { label: 'Pendiente', tone: 'warning' },
  confirmed: { label: 'Recibido', tone: 'info' },
  preparing: { label: 'En preparacion', tone: 'warning' },
  ready_for_pickup: { label: 'Listo para recojo', tone: 'success' },
  assigned: { label: 'Repartidor asignado', tone: 'info' },
  driver_accepted: { label: 'Repartidor en camino al local', tone: 'info' },
  picked_up: { label: 'Recogido', tone: 'warning' },
  on_the_way: { label: 'En camino', tone: 'warning' },
  delivered: { label: 'Entregado', tone: 'success' },
  cancelled: { label: 'Cancelado', tone: 'danger' },
  rejected: { label: 'Rechazado', tone: 'danger' },
  failed: { label: 'No completado', tone: 'danger' },
};

// Un recojo no tiene cocina ni empaque: el admin lo acepta y busca repartidor.
// Son los mismos estados de la base (los que ya entiende la app del motorizado),
// solo cambia como se nombran. `preparing` queda por los recojos que ya pasaron
// por ahi con el flujo de comida.
const ERRAND_STATUS_LABELS: Record<string, string> = {
  preparing: 'Recibido',
  ready_for_pickup: 'Buscando repartidor',
  // 'assigned' es una oferta que todavia puede vencer o rechazarse.
  assigned: 'Esperando que acepte',
  // Con heading_to_pickup_at pasa a "Va a recoger" (ver getAdminOrderStatusLabel).
  driver_accepted: 'Repartidor asignado',
  picked_up: 'Paquete recogido',
  on_the_way: 'En camino a entregar',
};

export function normalizeAdminOrderStatus(status: string) {
  const normalized = String(status || '').trim().toLowerCase();

  if (normalized === 'new' || normalized === 'created') return 'placed';
  if (normalized === 'accepted') return 'confirmed';
  if (normalized === 'ready' || normalized === 'prepared') return READY_STATUS;
  if (normalized === 'completed') return 'delivered';
  if (normalized === 'canceled') return 'cancelled';
  return normalized || 'placed';
}

// El pedido se paga antes de despacharse: mientras siga recien creado y su
// pago no este confirmado, no entra a la cola operativa y solo se puede cancelar.
const AWAITING_PAYMENT_STATUSES = new Set(['pending_payment', 'placed', 'pending']);

export function isOrderAwaitingPayment(status: string, paymentStatus: string | null | undefined) {
  if (!AWAITING_PAYMENT_STATUSES.has(normalizeAdminOrderStatus(status))) return false;
  return String(paymentStatus ?? '').trim().toLowerCase() !== 'paid';
}

/**
 * Etiqueta del estado tal como la ve el local.
 *
 * [packedAt] hace falta porque "Empaquetado" no es un estado del enum sino un
 * paso dentro de `preparing`: el pedido sigue en preparacion -y el repartidor
 * no lo ve disponible- hasta que el local lo marca listo. Guardarlo como una
 * marca de tiempo evita tocar el enum, que comparten la app del cliente, la
 * del repartidor y el backend.
 */
export function getAdminOrderStatusLabel(status: string, paymentStatus?: string | null, packedAt?: string | null, isErrand = false, headingToPickupAt?: string | null) {
  if (paymentStatus !== undefined && isOrderAwaitingPayment(status, paymentStatus)) return 'Esperando pago';
  const normalized = normalizeAdminOrderStatus(status);
  if (isErrand && normalized === 'driver_accepted' && headingToPickupAt) return 'Va a recoger';
  if (isErrand && ERRAND_STATUS_LABELS[normalized]) return ERRAND_STATUS_LABELS[normalized];
  if (normalized === 'preparing' && packedAt) return 'Empaquetado';
  return ORDER_STATUS_META[normalized]?.label || normalized || 'Sin estado';
}

export function getAdminOrderStatusTone(status: string, paymentStatus?: string | null): AdminOrderStatusTone {
  if (paymentStatus !== undefined && isOrderAwaitingPayment(status, paymentStatus)) return 'warning';
  const normalized = normalizeAdminOrderStatus(status);
  return ORDER_STATUS_META[normalized]?.tone || 'neutral';
}

/** Un pedido que entro y el local todavia no acepto. */
const SIN_ACEPTAR_STATUSES = new Set(['pending_payment', 'placed', 'pending']);

/**
 * Los pasos del pedido, en orden. Los cinco primeros los marca el local; "En
 * camino" y "Entregado" los pone el repartidor, pero el local los sigue viendo
 * para saber que su pedido llego.
 */
export const MERCHANT_FLOW_STEPS: Array<{ key: string; label: string }> = [
  { key: 'nuevo', label: 'Nuevo' },
  { key: 'recibido', label: 'Recibido' },
  { key: 'preparacion', label: 'En preparacion' },
  { key: 'empaquetado', label: 'Empaquetado' },
  { key: 'listo', label: 'Listo para recojo' },
  { key: 'en_camino', label: 'En camino' },
  { key: 'entregado', label: 'Entregado' },
];

export const ERRAND_FLOW_STEPS: Array<{ key: string; label: string }> = [
  { key: 'nuevo', label: 'Nuevo' },
  { key: 'recibido', label: 'Recibido' },
  { key: 'buscando', label: 'Buscando repartidor' },
  { key: 'por_recoger', label: 'Va a recoger' },
  { key: 'en_camino', label: 'En camino' },
  { key: 'entregado', label: 'Entregado' },
];

export function getFlowSteps(isErrand: boolean, headingToPickupAt?: string | null) {
  if (!isErrand) return MERCHANT_FLOW_STEPS;
  if (headingToPickupAt) return ERRAND_FLOW_STEPS;
  // Acepto el recojo pero todavia no salio.
  return ERRAND_FLOW_STEPS.map((step) => (step.key === 'por_recoger' ? { ...step, label: 'Repartidor asignado' } : step));
}

export type MerchantStepKind = 'accept' | 'preparing' | 'packed' | 'ready';

/** -1 si se cancelo o no se completo; si no, el indice en getFlowSteps(isErrand). */
export function getMerchantFlowIndex(status: string, packedAt?: string | null, isErrand = false) {
  const normalized = normalizeAdminOrderStatus(status);
  if (normalized === 'cancelled' || normalized === 'rejected' || normalized === 'failed') return -1;
  if (SIN_ACEPTAR_STATUSES.has(normalized)) return 0;
  if (isErrand) {
    if (normalized === 'confirmed' || normalized === 'preparing') return 1;
    if (normalized === 'ready_for_pickup' || normalized === 'assigned') return 2;
    if (normalized === 'driver_accepted') return 3;
    if (normalized === 'delivered') return 5;
    return 4;
  }
  if (normalized === 'confirmed') return 1;
  if (normalized === 'preparing') return packedAt ? 3 : 2;
  if (normalized === 'picked_up' || normalized === 'on_the_way') return 5;
  if (normalized === 'delivered') return 6;
  // ready_for_pickup, assigned, driver_accepted: listo, esperando al repartidor.
  return 4;
}

/**
 * El unico boton que el local tiene que ver ahora mismo, o null si no le toca
 * mover nada.
 *
 * Es uno y no una lista a proposito: en cocina se avanza de a un paso, y poder
 * saltar de "nuevo" a "listo" era justo lo que dejaba pedidos marcados listos
 * sin haberlos preparado.
 */
export function getMerchantNextStep(
  status: string,
  paymentStatus?: string | null,
  packedAt?: string | null,
  /** false si la base todavia no tiene orders.packed_at: ese paso se salta,
   *  igual que lo hace advanceMerchantStep, para que boton y servidor coincidan. */
  packingSupported = true,
  isErrand = false
): { kind: MerchantStepKind; label: string } | null {
  if (paymentStatus !== undefined && isOrderAwaitingPayment(status, paymentStatus)) return null;
  const normalized = normalizeAdminOrderStatus(status);
  if (SIN_ACEPTAR_STATUSES.has(normalized)) return { kind: 'accept', label: isErrand ? 'Aceptar recojo' : 'Aceptar pedido' };
  // 'ready' es el estado que ofrece el pedido a los repartidores.
  if (isErrand) return normalized === 'confirmed' || normalized === 'preparing' ? { kind: 'ready', label: 'Buscar repartidor' } : null;
  if (normalized === 'confirmed') return { kind: 'preparing', label: 'En preparacion' };
  if (normalized === 'preparing') {
    return packedAt || !packingSupported ? { kind: 'ready', label: 'Listo para recojo' } : { kind: 'packed', label: 'Empaquetado' };
  }
  return null;
}

/** El negocio puede asignar o cambiar repartidor hasta que el repartidor acepta. */
export function canBusinessAssignDriver(status: string, paymentStatus?: string | null) {
  if (paymentStatus !== undefined && isOrderAwaitingPayment(status, paymentStatus)) return false;
  return ASSIGNABLE_STATUSES.has(normalizeAdminOrderStatus(status));
}

/** El negocio puede cancelar hasta que el repartidor recoge el pedido. */
export function canBusinessCancelOrder(status: string) {
  return CANCELLABLE_STATUSES.has(normalizeAdminOrderStatus(status));
}
