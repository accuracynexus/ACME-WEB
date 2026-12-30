import { CSSProperties, ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AdminActionDialog } from '../../../../components/admin/AdminActionDialog';
import { AdminDataTable } from '../../../../components/admin/AdminDataTable';
import { FieldGroup, NumberField, SelectField, TextAreaField } from '../../../../components/admin/AdminFields';
import { AdminInlineRelationTable } from '../../../../components/admin/AdminInlineRelationTable';
import { AdminModalForm } from '../../../../components/admin/AdminModalForm';
import { AdminPageFrame, FormStatusBar, SectionCard, StatusPill } from '../../../../components/admin/AdminScaffold';
import { AdminTabPanel, AdminTabs } from '../../../../components/admin/AdminTabs';
import { LoadingScreen } from '../../../../components/shared/LoadingScreen';
import { ErrorBanner } from '../../../../components/shared/ErrorBanner';
import { TextField } from '../../../../components/ui/TextField';
import {
  canBusinessAssignDriver,
  canBusinessCancelOrder,
  getAdminOrderStatusLabel,
  getAdminOrderStatusTone,
  getMerchantNextStep,
  isOrderAwaitingPayment,
  isStillCooking,
  MerchantStepKind,
  normalizeAdminOrderStatus,
} from '../../../../core/admin/utils/orderWorkflow';
import { AppRoutes } from '../../../../core/constants/routes';
import {
  adminOrdersService,
  OrderAdminAssignmentForm,
  OrderAdminCancellationForm,
  OrderAdminDetail,
  OrderAdminDeliveryForm,
  OrderAdminEvidenceForm,
  OrderAdminIncident,
  OrderAdminIncidentForm,
  OrderAdminPayment,
  OrderAdminPaymentForm,
  OrderAdminPaymentTransactionForm,
  OrderAdminRefundForm,
} from '../../../../core/services/adminOrdersService';
import { PortalContext } from '../../../auth/session/PortalContext';
import { useOrdersLiveRefresh } from '../../orders/useOrdersLiveRefresh';
import { NextStepIcon, OrderTrafficLight } from './OrderFlowUi';
import { PrepTimePicker } from './PrepTimePicker';
import { ErrandCard } from './ErrandCard';
import { firstName } from '../../../../core/services/acmeDrinksService';

type DetailTab = 'summary' | 'operations' | 'support' | 'payments';

function normalizeId(value: string | null | undefined) {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (!normalized || normalized === 'null' || normalized === 'undefined') {
    return null;
  }
  return String(value);
}

function formatMoney(value: number, currency = 'PEN') {
  return new Intl.NumberFormat('es-PE', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
  }).format(value);
}

function formatDateTime(value: string) {
  if (!value) return 'Sin fecha';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('es-PE', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(parsed);
}

/* ——— Piezas de presentacion ———————————————————————————
   La ficha se lee de arriba abajo en el orden en que se atiende un pedido:
   que hay que hacer ahora, en que punto va, que se prepara, a quien se
   entrega y cuanto se cobra. Lo tecnico (pagos, soporte, historial) queda
   en las pestanas. */

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const TONE_COLORS: Record<Tone, { accent: string; soft: string }> = {
  neutral: { accent: 'var(--acme-text-muted)', soft: 'var(--acme-surface-muted)' },
  info: { accent: 'var(--acme-purple)', soft: 'var(--acme-purple-light)' },
  success: { accent: 'var(--acme-green)', soft: 'var(--acme-green-light)' },
  warning: { accent: 'var(--acme-orange)', soft: 'var(--acme-orange-light)' },
  danger: { accent: 'var(--acme-red)', soft: 'var(--acme-red-light)' },
};

const PAYMENT_STATUS_META: Record<string, { label: string; tone: Tone }> = {
  paid: { label: 'Pagado', tone: 'success' },
  captured: { label: 'Pagado', tone: 'success' },
  authorized: { label: 'Autorizado', tone: 'info' },
  pending: { label: 'Pago pendiente', tone: 'warning' },
  failed: { label: 'Pago fallido', tone: 'danger' },
  refunded: { label: 'Devuelto', tone: 'neutral' },
  cancelled: { label: 'Pago anulado', tone: 'neutral' },
};

function getPaymentStatusMeta(status: string) {
  const key = String(status || '').trim().toLowerCase();
  return PAYMENT_STATUS_META[key] ?? { label: key || 'Sin estado', tone: 'neutral' as Tone };
}

const FULFILLMENT_LABELS: Record<string, string> = {
  delivery: 'Delivery',
  pickup: 'Recojo en tienda',
  dine_in: 'Consumo en local',
};

function getFulfillmentLabel(type: string) {
  return FULFILLMENT_LABELS[String(type || '').toLowerCase()] || type || 'Sin tipo';
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <span
      style={{
        color: 'var(--acme-text-muted)',
        fontSize: '11px',
        fontWeight: 700,
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
      }}
    >
      {children}
    </span>
  );
}

/**
 * Que hay que hacer con el pedido ahora mismo, y los botones para hacerlo.
 *
 * Debajo va el semaforo de estados. Es el mismo componente que usa la bandeja
 * (OrderFlowUi), asi que no hay dos semaforos distintos que mantener. Los pasos
 * se marcan aqui y no en la bandeja: en la ficha el local ve las instrucciones
 * del cliente y el recordatorio de empaque antes de avanzar.
 */
function NextStepCard({
  tone,
  title,
  body,
  actions,
  progress,
}: {
  tone: Tone;
  title: string;
  body: ReactNode;
  actions?: ReactNode;
  /** Semaforo del pedido (el mismo componente que usa la bandeja). */
  progress?: ReactNode;
}) {
  return (
    <section className="od-hero" style={{ '--tone': TONE_COLORS[tone].accent } as CSSProperties}>
      <div className="od-hero__top">
        <span className="od-hero__icon" aria-hidden="true">
          <Glyph name={tone === 'success' ? 'check' : tone === 'danger' ? 'alert' : tone === 'warning' ? 'bell' : 'arrow'} size={24} />
        </span>
        <div className="od-hero__text">
          <strong>{title}</strong>
          <span>{body}</span>
        </div>
        {actions ? <div className="btn-group" style={{ justifyContent: 'flex-end' }}>{actions}</div> : null}
      </div>
      {progress}
    </section>
  );
}

function ReceiptRow({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        gap: '12px',
        fontSize: strong ? '18px' : '14px',
        fontWeight: strong ? 800 : 500,
        color: muted ? 'var(--acme-text-muted)' : 'var(--acme-text)',
      }}
    >
      <span>{label}</span>
      <span style={{ fontVariantNumeric: 'tabular-nums', color: strong ? 'var(--acme-purple)' : undefined }}>{value}</span>
    </div>
  );
}

const GLYPHS = {
  check: 'M20 6 9 17l-5-5',
  alert: 'M12 8v5M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a2 2 0 0 0 3.4 0',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  pin: 'M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0zM12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  flag: 'M4 22V4s2-1 5-1 5 2 8 2 3-1 3-1v11s-1 1-3 1-5-2-8-2-5 1-5 1',
  driver: 'M5.5 20.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18.5 20.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.5 17.5h6l3-7h-4M14 6h2.5l2 4.5M5.5 14.5 9 10h5',
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z',
  clip: 'm21.4 11-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7L9.4 17.4a2 2 0 0 1-2.8-2.8L15.1 6',
  card: 'M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM2 10h20',
};

function Glyph({ name, size = 18 }: { name: keyof typeof GLYPHS; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={GLYPHS[name]} />
    </svg>
  );
}

/** Dato de la entrega, con su icono. Los que estan vacios no se muestran. */
function DetailRow({ icon, label, children }: { icon: keyof typeof GLYPHS; label: string; children: ReactNode }) {
  return (
    <div className="od-row">
      <span className="od-row__icon">
        <Glyph name={icon} />
      </span>
      <div className="od-row__text">
        <span>{label}</span>
        {children}
      </div>
    </div>
  );
}

/* Los codigos de la base, en palabras. */
const ACTOR_LABELS: Record<string, string> = {
  customer: 'Cliente',
  system: 'Sistema',
  merchant: 'Local',
  merchant_staff: 'Local',
  driver: 'Repartidor',
  admin: 'ACME',
  super_admin: 'ACME',
  platform: 'ACME',
};

const ASSIGNMENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Oferta enviada', tone: 'warning' },
  offered: { label: 'Oferta enviada', tone: 'warning' },
  assigned: { label: 'Oferta enviada', tone: 'warning' },
  accepted: { label: 'Aceptado', tone: 'info' },
  picked_up: { label: 'Recogido', tone: 'info' },
  completed: { label: 'Completado', tone: 'success' },
  cancelled: { label: 'Cancelado', tone: 'danger' },
  rejected: { label: 'Rechazado', tone: 'danger' },
  expired: { label: 'Vencido', tone: 'neutral' },
};

const INCIDENT_TYPES: Record<string, string> = {
  customer_issue: 'Problema del cliente',
  delivery_issue: 'Problema de entrega',
  product_issue: 'Problema de producto',
  payment_issue: 'Problema de pago',
};

const INCIDENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  open: { label: 'Abierta', tone: 'warning' },
  in_review: { label: 'En revision', tone: 'info' },
  resolved: { label: 'Resuelta', tone: 'success' },
};

const EVIDENCE_TYPES: Record<string, string> = {
  delivery_proof: 'Prueba de entrega',
  incident_photo: 'Foto de incidencia',
  chat_capture: 'Captura',
};

/** Quita los identificadores internos que el backend deja en las notas. */
function cleanNote(note: string) {
  return note.replace(/\s*desde cotizacion [0-9a-f-]{36}/i, '');
}

function formatTime(value: string) {
  const parsed = new Date(value);
  return value && !Number.isNaN(parsed.getTime()) ? new Intl.DateTimeFormat('es-PE', { timeStyle: 'short' }).format(parsed) : '—';
}

function EmptyState({ icon, title, body }: { icon: keyof typeof GLYPHS; title: string; body: string }) {
  return (
    <div className="od-empty">
      <span className="od-row__icon">
        <Glyph name={icon} />
      </span>
      <strong>{title}</strong>
      <span>{body}</span>
    </div>
  );
}

function EmptyValue({ children }: { children: ReactNode }) {
  return <span style={{ fontWeight: 500, color: 'var(--acme-text-faint)' }}>{children}</span>;
}

/** Recordatorio para el local antes de entregar el pedido al repartidor. */
function PackingReminder({ hasInstructions }: { hasInstructions: boolean }) {
  const items = [
    'Empaca bien el pedido para que llegue en buen estado.',
    'Si lleva liquidos (sopas, salsas, cremas, jugos), van embolsados aparte.',
    'Siempre incluye cubiertos.',
    hasInstructions ? 'Lee la nota del cliente de abajo antes de cerrar la bolsa.' : 'Revisa si el cliente dejo instrucciones en algun producto.',
  ];
  return (
    <div
      role="note"
      style={{
        display: 'grid',
        gap: '8px',
        padding: '14px 16px',
        borderRadius: '14px',
        background: 'var(--acme-purple-light)',
        border: '1px solid var(--acme-purple)',
        color: 'var(--acme-text)',
      }}
    >
      <strong style={{ fontSize: '14px', color: 'var(--acme-purple)' }}>Antes de entregar el pedido</strong>
      <ul style={{ margin: 0, paddingLeft: '18px', display: 'grid', gap: '4px', fontSize: '14px', lineHeight: 1.4 }}>
        {items.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
    </div>
  );
}

export function OrderDetailAdminPage() {
  const navigate = useNavigate();
  const { orderId } = useParams();
  const portal = useContext(PortalContext);
  const branchId = normalizeId(portal.currentBranch?.id);

  const [askPrepTime, setAskPrepTime] = useState(false);
  // Aparte de `error`, que el refresco en vivo borra a los pocos segundos.
  const [stepError, setStepError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTab>('summary');
  const [order, setOrder] = useState<OrderAdminDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);



  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [deliveryForm, setDeliveryForm] = useState<OrderAdminDeliveryForm>(adminOrdersService.createEmptyDeliveryForm());

  const [assignmentOpen, setAssignmentOpen] = useState(false);
  const [assignmentForm, setAssignmentForm] = useState<OrderAdminAssignmentForm>(adminOrdersService.createEmptyAssignmentForm());

  const [cancellationOpen, setCancellationOpen] = useState(false);
  const [cancellationForm, setCancellationForm] = useState<OrderAdminCancellationForm>(adminOrdersService.createEmptyCancellationForm());

  const [incidentOpen, setIncidentOpen] = useState(false);
  const [incidentForm, setIncidentForm] = useState<OrderAdminIncidentForm>(adminOrdersService.createEmptyIncidentForm());

  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [evidenceForm, setEvidenceForm] = useState<OrderAdminEvidenceForm>(adminOrdersService.createEmptyEvidenceForm());

  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentForm, setPaymentForm] = useState<OrderAdminPaymentForm>(adminOrdersService.createEmptyPaymentForm());

  const [transactionOpen, setTransactionOpen] = useState(false);
  const [transactionForm, setTransactionForm] = useState<OrderAdminPaymentTransactionForm>(adminOrdersService.createEmptyTransactionForm());

  const [refundOpen, setRefundOpen] = useState(false);
  const [refundForm, setRefundForm] = useState<OrderAdminRefundForm>(adminOrdersService.createEmptyRefundForm());

  // silent: refresca los datos sin activar el gate de loading. Ese gate
  // reemplaza el arbol entero por LoadingScreen, asi que tras cada accion
  // se desmontaba FormStatusBar y el toast de exito nunca llegaba a
  // observarse montado. Ademas evita el parpadeo de pagina completa.
  const loadOrder = async (options?: { silent?: boolean }) => {
    if (!branchId || !orderId) return;
    if (!options?.silent) setLoading(true);
    setError(null);
    const result = await adminOrdersService.fetchOrderDetail(orderId, branchId);
    if (!options?.silent) setLoading(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    setOrder(result.data ?? null);
  };

  useEffect(() => {
    loadOrder();
  }, [branchId, orderId]);

  // La ficha se actualiza sola cuando el pedido cambia (pago, repartidor, entrega).
  useOrdersLiveRefresh(() => loadOrder({ silent: true }), Boolean(branchId && orderId), `admin-order-${orderId}`);

  // El paso que le toca al local: aceptar, preparar o marcar listo.
  const cooking = order ? isStillCooking(order.status, order.prep_minutes, order.ready_at, order.is_errand) : false;
  const pasoLocal = useMemo(
    () => (order ? getMerchantNextStep(order.status, order.payment_status, cooking, order.is_errand) : null),
    [order, cooking]
  );
  const awaitingPayment = order ? isOrderAwaitingPayment(order.status, order.payment_status) : false;
  const isPlatformAdmin = portal.permissions.canAccessPlatform;
  // Asignar repartidor es tarea del administrador general; la tienda solo
  // marca listo y el despacho automatico ofrece el pedido.
  const canAssignDriver = order && isPlatformAdmin ? canBusinessAssignDriver(order.status, order.payment_status) : false;
  const canCancel = order ? canBusinessCancelOrder(order.status) : false;

  const driverOptions = useMemo(
    () => [
      { value: '', label: 'Sin repartidor' },
      ...((order?.available_drivers ?? []).map((driver) => ({
        value: driver.driver_id,
        label: `${driver.label}${driver.vehicle_label ? ` - ${driver.vehicle_label}` : ''}`,
      })) as Array<{ value: string; label: string }>),
    ],
    [order]
  );

  const paymentMethodOptions = useMemo(
    () => [
      { value: '', label: 'Selecciona un metodo' },
      ...((order?.payment_methods ?? []).map((method) => ({
        value: method.id,
        label: `${method.name} (${method.code})`,
      })) as Array<{ value: string; label: string }>),
    ],
    [order]
  );

  const paymentOptions = useMemo(
    () => [
      { value: '', label: 'Selecciona un pago' },
      ...((order?.payments ?? []).map((payment) => ({
        value: payment.id,
        label: `${payment.payment_method_label} - ${formatMoney(payment.amount, payment.currency)}`,
      })) as Array<{ value: string; label: string }>),
    ],
    [order]
  );

  const openDeliveryModal = () => {
    setDeliveryForm(adminOrdersService.createDeliveryForm(order?.delivery_detail ?? null));
    setDeliveryOpen(true);
  };

  const openAssignmentModal = () => {
    setAssignmentForm({ ...adminOrdersService.createEmptyAssignmentForm(), driver_id: order?.current_driver_id ?? '' });
    setAssignmentOpen(true);
  };

  const openIncidentModal = (incident?: OrderAdminIncident) => {
    setIncidentForm(adminOrdersService.createIncidentForm(incident ?? null));
    setIncidentOpen(true);
  };

  const openPaymentModal = (payment?: OrderAdminPayment) => {
    setPaymentForm(adminOrdersService.createPaymentForm(payment ?? null, order?.total ?? 0, order?.currency ?? 'PEN'));
    setPaymentOpen(true);
  };

  const runMutation = async (handler: () => Promise<void>) => {
    try {
      setMutating(true);
      setError(null);
      // Se limpia antes de la accion: si vuelve a producir el mismo texto
      // (cancelar dos veces, por ejemplo) sin un cambio de valor el efecto
      // que emite el toast no se volveria a disparar.
      setSuccessMessage(null);
      await handler();
      await loadOrder({ silent: true });
    } catch (mutationError: any) {
      setError(mutationError?.message || 'No se pudo completar la accion');
    } finally {
      setMutating(false);
    }
  };

  const avanzarPaso = async (kind: MerchantStepKind, etiqueta: string, prepMinutes?: number) => {
    if (!orderId) return;
    setStepError(null);
    await runMutation(async () => {
      const result = await adminOrdersService.advanceMerchantStep(orderId, kind, prepMinutes);
      if (result.error) {
        setStepError(result.error.message || 'No se pudo completar la accion');
        throw result.error;
      }
      setAskPrepTime(false);
      setSuccessMessage(prepMinutes ? `Listo en unos ${prepMinutes} min` : `Pedido marcado como "${etiqueta.toLowerCase()}"`);
    });
  };

  const handleDeliverySave = async () => {
    if (!orderId) return;
    await runMutation(async () => {
      const result = await adminOrdersService.upsertOrderDelivery(orderId, deliveryForm);
      if (result.error) throw result.error;
      setDeliveryOpen(false);
      setSuccessMessage('Entrega actualizada');
    });
  };

  const handleAssignmentSave = async () => {
    if (!orderId) return;
    await runMutation(async () => {
      const result = await adminOrdersService.saveAssignment(orderId, assignmentForm);
      if (result.error) throw result.error;
      setAssignmentOpen(false);
      setSuccessMessage('Asignacion guardada');
    });
  };

  const handleCancellation = async () => {
    if (!orderId) return;
    await runMutation(async () => {
      const result = await adminOrdersService.cancelOrder(orderId, portal.sessionUserId, cancellationForm);
      if (result.error) throw result.error;
      setCancellationOpen(false);
      setSuccessMessage('Pedido cancelado');
    });
  };

  const handleIncidentSave = async () => {
    if (!orderId) return;
    await runMutation(async () => {
      const result = await adminOrdersService.saveIncident(orderId, incidentForm);
      if (result.error) throw result.error;
      setIncidentOpen(false);
      setSuccessMessage(incidentForm.id ? 'Incidencia actualizada' : 'Incidencia registrada');
    });
  };

  const handleEvidenceSave = async () => {
    if (!orderId) return;
    await runMutation(async () => {
      const result = await adminOrdersService.saveEvidence(orderId, evidenceForm);
      if (result.error) throw result.error;
      setEvidenceOpen(false);
      setEvidenceForm(adminOrdersService.createEmptyEvidenceForm());
      setSuccessMessage('Evidencia registrada');
    });
  };

  const handlePaymentSave = async () => {
    if (!orderId || !order) return;
    await runMutation(async () => {
      const result = await adminOrdersService.upsertPayment(orderId, order.customer_id, paymentForm);
      if (result.error) throw result.error;
      setPaymentOpen(false);
      setSuccessMessage(paymentForm.id ? 'Pago actualizado' : 'Pago registrado');
    });
  };

  const handleTransactionSave = async () => {
    await runMutation(async () => {
      const result = await adminOrdersService.savePaymentTransaction(transactionForm);
      if (result.error) throw result.error;
      setTransactionOpen(false);
      setTransactionForm(adminOrdersService.createEmptyTransactionForm());
      setSuccessMessage('Transaccion registrada');
    });
  };

  const handleRefundSave = async () => {
    if (!orderId) return;
    await runMutation(async () => {
      const result = await adminOrdersService.saveRefund(orderId, refundForm);
      if (result.error) throw result.error;
      setRefundOpen(false);
      setRefundForm(adminOrdersService.createEmptyRefundForm());
      setSuccessMessage('Devolucion registrada');
    });
  };

  if (!branchId) {
    return <div>No hay sucursal seleccionada.</div>;
  }

  if (loading) {
    return <LoadingScreen />;
  }

  if (error && !order) {
    return <ErrorBanner message={error} />;
  }

  if (!order) {
    return <div>No se encontro el pedido.</div>;
  }

  const normalizedStatus = normalizeAdminOrderStatus(order.status);
  const isErrand = order.is_errand;
  const statusLabel = getAdminOrderStatusLabel(order.status, order.payment_status, cooking, isErrand, order.heading_to_pickup_at);
  const statusTone = getAdminOrderStatusTone(order.status, order.payment_status);
  const paymentMeta = getPaymentStatusMeta(order.payment_status);
  const latestCancellation = order.cancellations[0];
  const discounts = order.discount_total + order.coupon_discount_total;
  // La tienda solo ve el primer nombre del cliente y no ve las bebidas ACME.
  const customerName = isPlatformAdmin ? order.customer_label : firstName(order.customer_label);
  const visibleItems = isPlatformAdmin ? order.items : order.items.filter((item) => !item.is_acme_drink);
  // En un recojo la nota es el resumen automatico de los mismos datos que ya se
  // muestran por separado. Sin el celular de quien entrega (recojos viejos) se
  // deja, porque ahi es el unico sitio donde figura.
  const showCustomerNote =
    Boolean(order.special_instructions) &&
    !(isErrand && order.special_instructions.startsWith('RECOJO') && order.delivery_detail?.pickup_contact_phone);
  // El recordatorio de empaque sirve mientras el local todavia tiene el pedido.
  const showPackingReminder =
    !isPlatformAdmin && !isErrand && ['placed', 'pending', 'confirmed', 'preparing', 'ready_for_pickup', 'assigned', 'driver_accepted'].includes(normalizedStatus);

  const recipientName = isPlatformAdmin
    ? order.delivery_detail?.recipient_name || order.customer_label
    : firstName(order.delivery_detail?.recipient_name || order.customer_label);
  const deliveryLat = order.delivery_detail?.lat;
  const deliveryLng = order.delivery_detail?.lng;

  // Al empezar a cocinar se pregunta el tiempo; los recojos no tienen cocina.
  const asksPrepTime = !isErrand && (pasoLocal?.kind === 'accept' || pasoLocal?.kind === 'preparing');
  // Aceptar es elegir los minutos: van siempre a la vista. Con un boton "Aceptar
  // pedido" al lado, el local lo pulsaba una y otra vez y no pasaba nada.
  const acceptsWithTime = asksPrepTime && pasoLocal?.kind === 'accept';
  const showPrepTime = asksPrepTime && (acceptsWithTime || askPrepTime);

  // Una sola frase que dice que hacer con el pedido ahora mismo.
  const nextStep: { tone: Tone; title: string; body: string } = (() => {
    if (normalizedStatus === 'cancelled' || normalizedStatus === 'failed') {
      return {
        tone: 'danger',
        title: normalizedStatus === 'failed' ? 'El pedido no se completo' : 'Pedido cancelado',
        body: latestCancellation?.reason_text || latestCancellation?.reason_code || 'No hay nada mas que hacer con este pedido.',
      };
    }
    if (isErrand) {
      const repartidor = order.current_driver_label || 'El repartidor';
      if (awaitingPayment) return { tone: 'warning', title: 'Esperando el pago del cliente', body: 'El recojo se puede aceptar cuando el pago figure como pagado.' };
      if (pasoLocal?.kind === 'accept') return { tone: 'warning', title: 'Acepta el recojo', body: 'El cliente ya pago y esta esperando. Al aceptarlo lo vera como recibido.' };
      if (pasoLocal) return { tone: 'info', title: 'Busca un repartidor', body: 'Al pulsar el boton, el recojo se ofrece a los repartidores cercanos.' };
      if (normalizedStatus === 'ready_for_pickup') {
        return order.current_driver_label
          ? { tone: 'success', title: 'Esperando al repartidor', body: `${repartidor} recogera el paquete.` }
          : { tone: 'warning', title: 'Buscando repartidor', body: canAssignDriver ? 'Si tarda, asigna uno a mano.' : 'No hace falta hacer nada.' };
      }
      if (normalizedStatus === 'assigned') return { tone: 'info', title: 'Esperando que acepte', body: `Se le ofrecio el recojo a ${order.current_driver_label || 'un repartidor'}. Si no acepta, se vuelve a buscar.` };
      if (normalizedStatus === 'driver_accepted' && !order.heading_to_pickup_at) return { tone: 'info', title: 'Repartidor asignado', body: `${repartidor} acepto el recojo y todavia no sale a recoger.` };
      if (normalizedStatus === 'driver_accepted') return { tone: 'info', title: 'El repartidor va a recoger', body: `${repartidor} va al punto de recojo.` };
      if (normalizedStatus === 'picked_up' || normalizedStatus === 'on_the_way') return { tone: 'info', title: 'Paquete en camino', body: 'El repartidor lo lleva al punto de entrega. No hace falta hacer nada.' };
      if (normalizedStatus === 'delivered') return { tone: 'success', title: 'Recojo entregado', body: order.delivered_at ? `Entregado el ${formatDateTime(order.delivered_at)}.` : 'El paquete se entrego.' };
    }
    if (awaitingPayment) {
      return {
        tone: 'warning',
        title: 'Esperando el pago del cliente',
        body: 'Todavia no prepares nada: el pedido entra a cocina cuando el pago figure como pagado.',
      };
    }
    if (pasoLocal) {
      switch (pasoLocal.kind) {
        case 'accept':
          return {
            tone: 'warning',
            title: 'Acepta el pedido',
            body: 'El cliente ya pago y esta esperando. Para aceptarlo, elige abajo en cuantos minutos estara listo.',
          };
        case 'preparing':
          return {
            tone: 'info',
            title: 'Empieza a prepararlo',
            body: 'Marcalo en preparacion para que el cliente sepa que ya esta en cocina.',
          };
        case 'ready':
          return {
            tone: 'info',
            title: 'Preparando el pedido',
            body: [
              order.prep_minutes ? `Dijiste ${order.prep_minutes} min.` : '',
              order.current_driver_label
                ? `${order.current_driver_label} ya va al local.`
                : order.prep_minutes
                  ? 'Ya estamos buscando repartidor.'
                  : '',
              'Cuando termines, marcalo listo.',
            ]
              .filter(Boolean)
              .join(' '),
          };
      }
    }
    if (normalizedStatus === 'ready_for_pickup') {
      return order.current_driver_label
        ? { tone: 'success', title: 'Listo, esperando al repartidor', body: `${order.current_driver_label} recogera el pedido.` }
        : {
            tone: 'warning',
            title: 'Listo, buscando repartidor',
            body: canAssignDriver
              ? 'El sistema lo ofrece a los repartidores cercanos. Si tarda, asigna uno a mano.'
              : 'El sistema lo esta ofreciendo a los repartidores cercanos. No hace falta hacer nada.',
          };
    }
    if (normalizedStatus === 'assigned' || normalizedStatus === 'driver_accepted') {
      return {
        tone: 'info',
        title: 'El repartidor va al local',
        body: `${order.current_driver_label || 'El repartidor'} esta en camino a recoger el pedido.`,
      };
    }
    if (normalizedStatus === 'picked_up' || normalizedStatus === 'on_the_way') {
      return { tone: 'info', title: 'En camino al cliente', body: 'El repartidor ya tiene el pedido. No hace falta hacer nada.' };
    }
    if (normalizedStatus === 'delivered') {
      return { tone: 'success', title: 'Pedido entregado', body: order.delivered_at ? `Entregado el ${formatDateTime(order.delivered_at)}.` : 'El pedido se entrego.' };
    }
    return { tone: 'neutral', title: statusLabel, body: 'Revisa el historial para ver el detalle.' };
  })();

  return (
    <AdminPageFrame
      title={`Pedido #${order.order_code}`}
      breadcrumbs={[
        { label: 'Admin', to: AppRoutes.portal.admin.root },
        { label: 'Pedidos', to: AppRoutes.portal.admin.orders },
        { label: `#${order.order_code}` },
      ]}
      contextItems={[]}
      actions={
        <button type="button" onClick={() => navigate(-1)} className="btn btn--secondary btn--sm">
          Volver
        </button>
      }
    >
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginTop: '-10px' }}>
        <StatusPill label={statusLabel} tone={statusTone} />
        <span style={{ color: 'var(--acme-text-muted)', fontSize: '14px' }}>
          {isErrand ? 'Recojo' : getFulfillmentLabel(order.fulfillment_type)} · {formatDateTime(order.placed_at)} · {customerName}
        </span>
      </div>

      <NextStepCard
        tone={nextStep.tone}
        title={nextStep.title}
        body={nextStep.body}
        progress={<OrderTrafficLight status={order.status} paymentStatus={order.payment_status} cooking={cooking} size="lg" isErrand={isErrand} headingToPickupAt={order.heading_to_pickup_at} />}
        actions={
          pasoLocal || canAssignDriver || canCancel ? (
            <>
              {canCancel ? (
                <button type="button" onClick={() => setCancellationOpen(true)} className="btn btn--ghost btn--sm" style={{ color: 'var(--acme-red)' }}>
                  Cancelar pedido
                </button>
              ) : null}
              {canAssignDriver ? (
                <button
                  type="button"
                  onClick={() => openAssignmentModal()}
                  className={`btn ${!pasoLocal && !order.current_driver_label ? 'btn--primary' : 'btn--secondary'} btn--sm`}
                >
                  {order.current_driver_label ? 'Cambiar repartidor' : 'Asignar repartidor'}
                </button>
              ) : null}
              {pasoLocal && !showPrepTime ? (
                <button
                  type="button"
                  disabled={mutating}
                  onClick={() => (asksPrepTime ? setAskPrepTime(true) : avanzarPaso(pasoLocal.kind, pasoLocal.label))}
                  className="btn btn--primary btn--sm"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
                >
                  <NextStepIcon kind={pasoLocal.kind} />
                  {pasoLocal.label}
                </button>
              ) : null}
            </>
          ) : null
        }
      />

      {showPrepTime && pasoLocal ? (
        <PrepTimePicker
          busy={mutating}
          title={acceptsWithTime ? 'Acepta el pedido: ¿en cuántos minutos estará listo?' : undefined}
          hint={acceptsWithTime ? 'Al tocar los minutos, el pedido queda aceptado.' : undefined}
          error={stepError}
          onCancel={acceptsWithTime ? undefined : () => setAskPrepTime(false)}
          onPick={(minutes) => avanzarPaso(pasoLocal.kind, pasoLocal.label, minutes)}
        />
      ) : null}

      <AdminTabs
        tabs={[
          { id: 'summary', label: 'Pedido' },
          { id: 'operations', label: 'Reparto e historial', badge: order.assignments.length ? String(order.assignments.length) : undefined },
          // Los pagos muestran lo que pago el cliente, delivery incluido: solo para el admin.
          ...(isPlatformAdmin
            ? [{ id: 'payments', label: 'Pagos', badge: order.payments.length + order.refunds.length ? String(order.payments.length + order.refunds.length) : undefined }]
            : []),
          { id: 'support', label: 'Soporte', badge: order.incidents.length + order.evidences.length ? String(order.incidents.length + order.evidences.length) : undefined },
        ]}
        activeTabId={activeTab}
        onChange={(tabId) => setActiveTab(tabId as DetailTab)}
      />

      {activeTab === 'summary' ? (
        <AdminTabPanel>
          <div className="od-grid">
            <div className="od-column">
              {isErrand ? (
                <ErrandCard
                  detail={order.delivery_detail}
                  recipientName={recipientName}
                  driverLabel={order.current_driver_label}
                  note={showCustomerNote ? order.special_instructions : ''}
                  onEdit={openDeliveryModal}
                />
              ) : (
                <SectionCard title="Que se prepara" description={`${visibleItems.reduce((sum, item) => sum + item.quantity, 0)} productos`}>
                  {showPackingReminder ? <PackingReminder hasInstructions={Boolean(order.special_instructions)} /> : null}
                  {showCustomerNote ? (
                    <div style={{ padding: '12px 14px', borderRadius: '12px', background: 'var(--acme-orange-light)', color: 'var(--acme-text)', fontSize: '14px' }}>
                      <strong>Nota del cliente:</strong> {order.special_instructions}
                    </div>
                  ) : null}
                  {visibleItems.length === 0 ? (
                    <EmptyValue>Este pedido no tiene productos.</EmptyValue>
                  ) : (
                    <div>
                      {visibleItems.map((item) => (
                        <div key={item.id} className="od-item">
                          <span className="od-item__qty">{item.quantity}×</span>
                          <div className="od-item__info">
                            <strong>
                              {item.product_name_snapshot}
                              {/* Solo el admin ve las bebidas ACME; las pone ACME, no el local. */}
                              {item.is_acme_drink ? (
                                <span style={{ marginLeft: '8px', verticalAlign: 'middle' }}>
                                  <StatusPill label="Bebida ACME" tone="info" />
                                </span>
                              ) : null}
                            </strong>
                            {item.modifiers.map((modifier) => (
                              <span key={modifier.id}>
                                + {modifier.option_name_snapshot}
                                {modifier.quantity > 1 ? ` x${modifier.quantity}` : ''}
                              </span>
                            ))}
                            {item.notes ? <span className="od-item__note">Nota: {item.notes}</span> : null}
                          </div>
                          <span className="od-item__price">{formatMoney(item.line_total, order.currency)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {/* La tienda ve solo el monto de sus productos: delivery, servicio,
                      propina y el total que paga el cliente son de ACME. */}
                  {!isPlatformAdmin ? (
                    <div className="od-total">
                      <ReceiptRow label="Total de tus productos" value={formatMoney(order.merchant_products, order.currency)} strong />
                      <div className="od-pay">
                        <span className="od-pay__method">
                          <Glyph name="card" />
                          Pago del cliente
                        </span>
                        <StatusPill label={paymentMeta.label} tone={paymentMeta.tone} />
                      </div>
                    </div>
                  ) : null}
                </SectionCard>
              )}
            </div>

            <div className="od-column">
              {isErrand ? null : (
                <SectionCard
                  title={order.fulfillment_type === 'pickup' ? 'Cliente' : 'Cliente y entrega'}
                  actions={
                    <button type="button" onClick={openDeliveryModal} className="btn btn--ghost btn--sm">
                      Editar
                    </button>
                  }
                >
                  <div className="od-person">
                    <span className="od-person__avatar" aria-hidden="true">{recipientName.trim().charAt(0).toUpperCase() || 'C'}</span>
                    <div className="od-person__name">
                      <strong>{recipientName}</strong>
                      <span>{order.delivery_detail?.recipient_phone || 'Sin telefono'}</span>
                    </div>
                    {order.delivery_detail?.recipient_phone ? (
                      <a href={`tel:${order.delivery_detail.recipient_phone}`} className="btn btn--secondary btn--sm" style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                        <Glyph name="phone" size={15} />
                        Llamar
                      </a>
                    ) : null}
                  </div>
                  {order.fulfillment_type !== 'pickup' ? (
                    <>
                      <DetailRow icon="pin" label="Direccion">
                        <strong>{order.delivery_detail?.address_snapshot || 'Sin direccion'}</strong>
                        {deliveryLat && deliveryLng ? (
                          <a href={`https://www.google.com/maps/search/?api=1&query=${deliveryLat},${deliveryLng}`} target="_blank" rel="noopener noreferrer">
                            Ver en el mapa
                          </a>
                        ) : null}
                      </DetailRow>
                      {order.delivery_detail?.reference_snapshot ? (
                        <DetailRow icon="flag" label="Referencia">
                          <strong>{order.delivery_detail.reference_snapshot}</strong>
                        </DetailRow>
                      ) : null}
                      <DetailRow icon="driver" label="Repartidor">
                        <strong>{order.current_driver_label || 'Sin asignar'}</strong>
                        {order.zone_name ? <span>Zona {order.zone_name}</span> : null}
                      </DetailRow>
                    </>
                  ) : null}
                  {isErrand ? null : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      <Link className="btn btn--secondary btn--sm" to={`${AppRoutes.portal.admin.messages}?pedido=${order.id}&canal=customer_store`}>
                        Chat con el cliente
                      </Link>
                      {order.current_driver_label ? (
                        <Link className="btn btn--secondary btn--sm" to={`${AppRoutes.portal.admin.messages}?pedido=${order.id}&canal=driver_store`}>
                          Chat con el repartidor
                        </Link>
                      ) : null}
                    </div>
                  )}
                </SectionCard>
              )}

              {isPlatformAdmin || isErrand ? (
                <SectionCard title={isPlatformAdmin ? 'Cobro' : 'Pago'}>
                  {isPlatformAdmin ? (
                    <div style={{ display: 'grid', gap: '8px' }}>
                      {isErrand && !order.subtotal ? null : <ReceiptRow label="Productos" value={formatMoney(order.subtotal, order.currency)} />}
                      {discounts > 0 ? (
                        <ReceiptRow
                          label={order.coupon_code ? `Descuento (${order.coupon_code})` : 'Descuento'}
                          value={`- ${formatMoney(discounts, order.currency)}`}
                          muted
                        />
                      ) : null}
                      {order.delivery_fee > 0 ? <ReceiptRow label={isErrand ? 'Envio del recojo' : 'Delivery'} value={formatMoney(order.delivery_fee, order.currency)} muted /> : null}
                      {order.service_fee > 0 ? <ReceiptRow label="Servicio" value={formatMoney(order.service_fee, order.currency)} muted /> : null}
                      {order.tax_amount > 0 ? <ReceiptRow label="Impuestos" value={formatMoney(order.tax_amount, order.currency)} muted /> : null}
                      {order.tip_amount > 0 ? <ReceiptRow label="Propina" value={formatMoney(order.tip_amount, order.currency)} muted /> : null}
                    </div>
                  ) : null}
                  <div className="od-total">
                    {isPlatformAdmin ? <ReceiptRow label="Total" value={formatMoney(order.total, order.currency)} strong /> : null}
                    <div className="od-pay">
                      <span className="od-pay__method">
                        <Glyph name="card" />
                        {isPlatformAdmin ? order.payment_method_label || 'Sin metodo de pago' : 'Pago del cliente'}
                        {order.cash_change_for ? ` · Vuelto para ${order.cash_change_for}` : ''}
                      </span>
                      <StatusPill label={paymentMeta.label} tone={paymentMeta.tone} />
                    </div>
                  </div>
                </SectionCard>
              ) : null}
            </div>
          </div>
        </AdminTabPanel>
      ) : null}

      {activeTab === 'operations' ? (
        <AdminTabPanel>
          <div className="od-grid">
            <SectionCard title="Historial del pedido">
              {order.history.length === 0 ? (
                <EmptyState icon="flag" title="Sin movimientos" body="Aqui veras cada cambio de estado del pedido." />
              ) : (
                <ol className="od-timeline">
                  {order.history.map((item) => {
                    const actor = ACTOR_LABELS[item.actor_type] || item.actor_type;
                    // La tienda ve quien fue por su rol, no por su nombre.
                    const name = isPlatformAdmin && item.actor_user_label !== item.actor_type ? item.actor_user_label : '';
                    return (
                      <li key={item.id} style={{ '--tone': TONE_COLORS[getAdminOrderStatusTone(item.to_status)].accent } as CSSProperties}>
                        <div className="od-timeline__head">
                          <strong>{getAdminOrderStatusLabel(item.to_status, undefined, false, isErrand)}</strong>
                          <time title={formatDateTime(item.created_at)}>{formatTime(item.created_at)}</time>
                        </div>
                        <span>
                          {actor}
                          {name ? ` · ${name}` : ''}
                          {item.note ? ` — ${cleanNote(item.note)}` : ''}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </SectionCard>

            <div className="od-column">
              <SectionCard
                title="Reparto"
                description="A quien se ofrecio el pedido."
                actions={
                  canAssignDriver ? (
                    <button type="button" onClick={() => openAssignmentModal()} className="btn btn--secondary btn--sm">
                      Asignar reparto
                    </button>
                  ) : null
                }
              >
                {order.assignments.length === 0 ? (
                  <EmptyState icon="driver" title="Todavia sin repartidor" body="Cuando se ofrezca el pedido, aparecera aqui." />
                ) : (
                  <div style={{ display: 'grid', gap: '10px' }}>
                    {order.assignments.map((assignment) => {
                      const meta = ASSIGNMENT_STATUS[assignment.status] ?? { label: assignment.status || 'Sin estado', tone: 'neutral' as Tone };
                      const driver = assignment.driver_id === order.current_driver_id ? order.current_driver_label : assignment.driver_label;
                      return (
                        <article key={assignment.id} className="od-card">
                          <div className="od-card__head">
                            <span className="od-row__icon">
                              <Glyph name="driver" />
                            </span>
                            <strong>{driver || 'Sin repartidor'}</strong>
                            <StatusPill label={meta.label} tone={meta.tone} />
                          </div>
                          <dl className="od-times">
                            <div>
                              <dt>Asignado</dt>
                              <dd>{formatTime(assignment.assigned_at)}</dd>
                            </div>
                            <div>
                              <dt>Recojo</dt>
                              <dd>{formatTime(assignment.picked_up_at)}</dd>
                            </div>
                            <div>
                              <dt>Entregado</dt>
                              <dd>{formatTime(assignment.completed_at)}</dd>
                            </div>
                          </dl>
                          {assignment.reason ? <p className="od-card__note">{assignment.reason}</p> : null}
                        </article>
                      );
                    })}
                  </div>
                )}
              </SectionCard>

              {order.cancellations.length > 0 ? (
                <SectionCard title="Cancelacion">
                  {order.cancellations.map((cancellation) => (
                    <article key={cancellation.id} className="od-card">
                      <div className="od-card__head">
                        <span className="od-row__icon">
                          <Glyph name="alert" />
                        </span>
                        <strong>{cancellation.reason_text || cancellation.reason_code || 'Sin motivo'}</strong>
                      </div>
                      <p className="od-card__meta">
                        {ACTOR_LABELS[cancellation.actor_type] || cancellation.actor_type} · {formatDateTime(cancellation.created_at)}
                        {isPlatformAdmin && cancellation.refund_amount > 0 ? ` · Devolucion ${formatMoney(cancellation.refund_amount, order.currency)}` : ''}
                      </p>
                    </article>
                  ))}
                </SectionCard>
              ) : null}
            </div>
          </div>
        </AdminTabPanel>
      ) : null}

      {activeTab === 'support' ? (
        <AdminTabPanel>
          <div className="od-grid od-grid--even">
            <SectionCard
              title="Incidencias"
              description="Reclamos o problemas con este pedido."
              actions={
                <button type="button" onClick={() => openIncidentModal()} className="btn btn--primary btn--sm">
                  Registrar
                </button>
              }
            >
              {order.incidents.length === 0 ? (
                <EmptyState icon="check" title="Todo en orden" body="No hay incidencias en este pedido." />
              ) : (
                <div style={{ display: 'grid', gap: '10px' }}>
                  {order.incidents.map((incident) => {
                    const meta = INCIDENT_STATUS[incident.status || 'open'] ?? { label: incident.status, tone: 'neutral' as Tone };
                    return (
                      <article key={incident.id} className="od-card">
                        <div className="od-card__head">
                          <span className="od-row__icon">
                            <Glyph name="alert" />
                          </span>
                          <strong>{INCIDENT_TYPES[incident.incident_type] || incident.incident_type}</strong>
                          <StatusPill label={meta.label} tone={meta.tone} />
                        </div>
                        {incident.description ? <p className="od-card__note">{incident.description}</p> : null}
                        <div className="od-card__foot">
                          <span className="od-card__meta">
                            {formatDateTime(incident.created_at)}
                            {incident.driver_label ? ` · ${incident.driver_label}` : ''}
                          </span>
                          <button type="button" onClick={() => openIncidentModal(incident)} className="btn btn--ghost btn--sm">
                            Editar
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </SectionCard>

            <SectionCard
              title="Evidencias"
              description="Fotos o archivos de la entrega o un reclamo."
              actions={
                <button
                  type="button"
                  onClick={() => {
                    setEvidenceForm(adminOrdersService.createEmptyEvidenceForm());
                    setEvidenceOpen(true);
                  }}
                  className="btn btn--secondary btn--sm"
                >
                  Adjuntar
                </button>
              }
            >
              {order.evidences.length === 0 ? (
                <EmptyState icon="clip" title="Sin archivos" body="Adjunta una foto o captura si necesitas respaldo." />
              ) : (
                <div style={{ display: 'grid', gap: '10px' }}>
                  {order.evidences.map((evidence) => (
                    <article key={evidence.id} className="od-card">
                      <div className="od-card__head">
                        <span className="od-row__icon">
                          <Glyph name="clip" />
                        </span>
                        <strong>{EVIDENCE_TYPES[evidence.evidence_type] || evidence.evidence_type || 'Archivo'}</strong>
                        {evidence.file_url ? (
                          <a href={evidence.file_url} target="_blank" rel="noreferrer" className="btn btn--ghost btn--sm">
                            Abrir
                          </a>
                        ) : null}
                      </div>
                      {evidence.note ? <p className="od-card__note">{evidence.note}</p> : null}
                      <span className="od-card__meta">
                        {formatDateTime(evidence.created_at)}
                        {evidence.driver_label ? ` · ${evidence.driver_label}` : ''}
                      </span>
                    </article>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>
        </AdminTabPanel>
      ) : null}

      {activeTab === 'payments' ? (
        <AdminTabPanel>
          <AdminInlineRelationTable
            title="Pagos"
            description="Cobros e intentos de cobro de este pedido."
            actions={
              <button type="button" onClick={() => openPaymentModal()} className="btn btn--secondary btn--sm">
                Registrar pago
              </button>
            }
          >
            <AdminDataTable
              rows={order.payments}
              getRowId={(payment) => payment.id}
              emptyMessage="No hay pagos registrados."
              columns={[
                {
                  id: 'method',
                  header: 'Metodo',
                  render: (payment) => (
                    <div style={{ display: 'grid', gap: '6px' }}>
                      <strong>{payment.payment_method_label}</strong>
                      <span style={{ color: 'var(--acme-text-muted)' }}>{payment.gateway_label || payment.provider || 'Sin pasarela'}</span>
                      {payment.gateway_reference && (
                        <span style={{ color: 'var(--acme-text-muted)', fontSize: '12px' }}>
                          Ref. <code style={{ userSelect: 'all' }}>{payment.gateway_reference}</code>
                        </span>
                      )}
                    </div>
                  ),
                },
                { id: 'amount', header: 'Monto', render: (payment) => formatMoney(payment.amount, payment.currency) },
                { id: 'status', header: 'Estado', render: (payment) => payment.status || 'pending' },
                { id: 'date', header: 'Solicitado', render: (payment) => formatDateTime(payment.requested_at) },
                {
                  id: 'action',
                  header: 'Accion',
                  align: 'right',
                  width: '140px',
                  render: (payment) => (
                    <button type="button" onClick={() => openPaymentModal(payment)} className="btn btn--ghost btn--sm">
                      Editar
                    </button>
                  ),
                },
              ]}
            />
          </AdminInlineRelationTable>

          <AdminInlineRelationTable
            title="Transacciones"
            description="Respuestas de la pasarela de pago para cada cobro."
            actions={
              <button
                type="button"
                onClick={() => {
                  setTransactionForm(adminOrdersService.createEmptyTransactionForm());
                  setTransactionOpen(true);
                }}
                className="btn btn--secondary btn--sm"
              >
                Registrar transaccion
              </button>
            }
          >
            <AdminDataTable
              rows={order.payment_transactions}
              getRowId={(transaction) => transaction.id}
              emptyMessage="No hay transacciones registradas."
              columns={[
                { id: 'payment', header: 'Pago', render: (transaction) => transaction.payment_id },
                { id: 'type', header: 'Tipo', render: (transaction) => transaction.transaction_type || 'Sin tipo' },
                { id: 'amount', header: 'Monto', render: (transaction) => formatMoney(transaction.amount, order.currency) },
                { id: 'status', header: 'Estado', render: (transaction) => transaction.status || 'pending' },
                { id: 'date', header: 'Fecha', render: (transaction) => formatDateTime(transaction.created_at) },
              ]}
            />
          </AdminInlineRelationTable>

          <AdminInlineRelationTable
            title="Devoluciones"
            description="Dinero devuelto al cliente, total o parcial."
            actions={
              <button
                type="button"
                onClick={() => {
                  setRefundForm(adminOrdersService.createEmptyRefundForm());
                  setRefundOpen(true);
                }}
                className="btn btn--secondary btn--sm"
              >
                Registrar devolucion
              </button>
            }
          >
            <AdminDataTable
              rows={order.refunds}
              getRowId={(refund) => refund.id}
              emptyMessage="No hay devoluciones registradas."
              columns={[
                { id: 'payment', header: 'Pago', render: (refund) => refund.payment_label || 'Sin pago' },
                { id: 'amount', header: 'Monto', render: (refund) => formatMoney(refund.amount, order.currency) },
                { id: 'reason', header: 'Motivo', render: (refund) => refund.reason || 'Sin motivo' },
                { id: 'status', header: 'Estado', render: (refund) => refund.status || 'requested' },
                { id: 'date', header: 'Fecha', render: (refund) => formatDateTime(refund.requested_at) },
              ]}
            />
          </AdminInlineRelationTable>
        </AdminTabPanel>
      ) : null}

      <FormStatusBar dirty={false} saving={mutating} error={error} successMessage={successMessage} />

      <AdminModalForm
        open={deliveryOpen}
        title="Entrega del pedido"
        description="Corrige los datos de entrega si el cliente los cambio."
        onClose={() => setDeliveryOpen(false)}
        actions={
          <>
            <button type="button" onClick={() => setDeliveryOpen(false)} className="btn btn--secondary">
              Cancelar
            </button>
            <button type="button" onClick={handleDeliverySave} disabled={mutating} className="btn btn--primary">
              {mutating ? 'Guardando...' : 'Guardar entrega'}
            </button>
          </>
        }
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
          <FieldGroup label="Direccion">
            <TextField value={deliveryForm.address_snapshot} onChange={(event) => setDeliveryForm((current) => ({ ...current, address_snapshot: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Referencia">
            <TextField value={deliveryForm.reference_snapshot} onChange={(event) => setDeliveryForm((current) => ({ ...current, reference_snapshot: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Distrito">
            <TextField value={deliveryForm.district_snapshot} onChange={(event) => setDeliveryForm((current) => ({ ...current, district_snapshot: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Ciudad">
            <TextField value={deliveryForm.city_snapshot} onChange={(event) => setDeliveryForm((current) => ({ ...current, city_snapshot: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Region">
            <TextField value={deliveryForm.region_snapshot} onChange={(event) => setDeliveryForm((current) => ({ ...current, region_snapshot: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Destinatario">
            <TextField value={deliveryForm.recipient_name} onChange={(event) => setDeliveryForm((current) => ({ ...current, recipient_name: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Telefono">
            <TextField value={deliveryForm.recipient_phone} onChange={(event) => setDeliveryForm((current) => ({ ...current, recipient_phone: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Latitud">
            <NumberField value={deliveryForm.lat} onChange={(event) => setDeliveryForm((current) => ({ ...current, lat: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Longitud">
            <NumberField value={deliveryForm.lng} onChange={(event) => setDeliveryForm((current) => ({ ...current, lng: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Distancia estimada (km)">
            <NumberField value={deliveryForm.estimated_distance_km} onChange={(event) => setDeliveryForm((current) => ({ ...current, estimated_distance_km: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Tiempo estimado (min)">
            <NumberField value={deliveryForm.estimated_time_min} onChange={(event) => setDeliveryForm((current) => ({ ...current, estimated_time_min: event.target.value }))} />
          </FieldGroup>
        </div>
      </AdminModalForm>

      <AdminModalForm
        open={assignmentOpen}
        title="Asignar reparto"
        description="Elige el repartidor que llevara el pedido. El repartidor acepta y actualiza el reparto desde su app."
        onClose={() => setAssignmentOpen(false)}
        actions={
          <>
            <button type="button" onClick={() => setAssignmentOpen(false)} className="btn btn--secondary">
              Cancelar
            </button>
            <button type="button" onClick={handleAssignmentSave} disabled={mutating || !assignmentForm.driver_id} className="btn btn--primary">
              {mutating ? 'Guardando...' : 'Asignar repartidor'}
            </button>
          </>
        }
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
          <FieldGroup label="Repartidor">
            <SelectField value={assignmentForm.driver_id} onChange={(event) => setAssignmentForm((current) => ({ ...current, driver_id: event.target.value }))} options={driverOptions} />
          </FieldGroup>
        </div>
        <FieldGroup label="Nota para el repartidor (opcional)">
          <TextAreaField value={assignmentForm.reason} onChange={(event) => setAssignmentForm((current) => ({ ...current, reason: event.target.value }))} />
        </FieldGroup>
        {order.available_drivers.length === 0 ? (
          <div style={{ color: 'var(--acme-text-muted)' }}>No hay repartidores creados en la base por ahora, pero la ficha ya queda lista para cuando existan.</div>
        ) : null}
      </AdminModalForm>

      <AdminActionDialog
        open={cancellationOpen}
        title="Cancelar pedido"
        description="El pedido queda cancelado y se registra el motivo."
        confirmLabel="Cancelar pedido"
        isLoading={mutating}
        onConfirm={handleCancellation}
        onClose={() => setCancellationOpen(false)}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
          <FieldGroup label="Codigo de motivo">
            <SelectField
              value={cancellationForm.reason_code}
              onChange={(event) => setCancellationForm((current) => ({ ...current, reason_code: event.target.value }))}
              options={[
                { value: 'customer_request', label: 'Solicitud del cliente' },
                { value: 'store_issue', label: 'Problema del comercio' },
                { value: 'logistics_issue', label: 'Problema logistico' },
                { value: 'payment_issue', label: 'Problema de pago' },
              ]}
            />
          </FieldGroup>
          <FieldGroup label="Monto a devolver">
            <NumberField value={cancellationForm.refund_amount} onChange={(event) => setCancellationForm((current) => ({ ...current, refund_amount: event.target.value }))} />
          </FieldGroup>
        </div>
        <FieldGroup label="Motivo detallado">
          <TextAreaField value={cancellationForm.reason_text} onChange={(event) => setCancellationForm((current) => ({ ...current, reason_text: event.target.value }))} />
        </FieldGroup>
      </AdminActionDialog>

      <AdminModalForm
        open={incidentOpen}
        title={incidentForm.id ? 'Actualizar incidencia' : 'Registrar incidencia'}
        description="Describe el problema para darle seguimiento."
        onClose={() => setIncidentOpen(false)}
        actions={
          <>
            <button type="button" onClick={() => setIncidentOpen(false)} className="btn btn--secondary">
              Cancelar
            </button>
            <button type="button" onClick={handleIncidentSave} disabled={mutating || !incidentForm.incident_type} className="btn btn--primary">
              {mutating ? 'Guardando...' : 'Guardar incidencia'}
            </button>
          </>
        }
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
          <FieldGroup label="Repartidor">
            <SelectField value={incidentForm.driver_id} onChange={(event) => setIncidentForm((current) => ({ ...current, driver_id: event.target.value }))} options={driverOptions} />
          </FieldGroup>
          <FieldGroup label="Tipo">
            <SelectField
              value={incidentForm.incident_type}
              onChange={(event) => setIncidentForm((current) => ({ ...current, incident_type: event.target.value }))}
              options={[
                { value: 'customer_issue', label: 'Cliente' },
                { value: 'delivery_issue', label: 'Entrega' },
                { value: 'product_issue', label: 'Producto' },
                { value: 'payment_issue', label: 'Pago' },
              ]}
            />
          </FieldGroup>
          <FieldGroup label="Estado">
            <SelectField
              value={incidentForm.status}
              onChange={(event) => setIncidentForm((current) => ({ ...current, status: event.target.value }))}
              options={[
                { value: 'open', label: 'Abierta' },
                { value: 'in_review', label: 'En revision' },
                { value: 'resolved', label: 'Resuelta' },
              ]}
            />
          </FieldGroup>
        </div>
        <FieldGroup label="Descripcion">
          <TextAreaField value={incidentForm.description} onChange={(event) => setIncidentForm((current) => ({ ...current, description: event.target.value }))} />
        </FieldGroup>
      </AdminModalForm>

      <AdminModalForm
        open={evidenceOpen}
        title="Registrar evidencia"
        description="La evidencia queda asociada al pedido para respaldo de soporte o entrega."
        onClose={() => setEvidenceOpen(false)}
        actions={
          <>
            <button type="button" onClick={() => setEvidenceOpen(false)} className="btn btn--secondary">
              Cancelar
            </button>
            <button type="button" onClick={handleEvidenceSave} disabled={mutating || !evidenceForm.evidence_type} className="btn btn--primary">
              {mutating ? 'Guardando...' : 'Guardar evidencia'}
            </button>
          </>
        }
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
          <FieldGroup label="Repartidor">
            <SelectField value={evidenceForm.driver_id} onChange={(event) => setEvidenceForm((current) => ({ ...current, driver_id: event.target.value }))} options={driverOptions} />
          </FieldGroup>
          <FieldGroup label="Tipo">
            <SelectField
              value={evidenceForm.evidence_type}
              onChange={(event) => setEvidenceForm((current) => ({ ...current, evidence_type: event.target.value }))}
              options={[
                { value: 'delivery_proof', label: 'Prueba de entrega' },
                { value: 'incident_photo', label: 'Foto de incidencia' },
                { value: 'chat_capture', label: 'Captura' },
              ]}
            />
          </FieldGroup>
          <FieldGroup label="URL del archivo">
            <TextField value={evidenceForm.file_url} onChange={(event) => setEvidenceForm((current) => ({ ...current, file_url: event.target.value }))} />
          </FieldGroup>
        </div>
        <FieldGroup label="Nota">
          <TextAreaField value={evidenceForm.note} onChange={(event) => setEvidenceForm((current) => ({ ...current, note: event.target.value }))} />
        </FieldGroup>
      </AdminModalForm>

      <AdminModalForm
        open={paymentOpen}
        title={paymentForm.id ? 'Editar pago' : 'Registrar pago'}
        description="Registra un cobro hecho fuera de la pasarela o corrige uno existente."
        onClose={() => setPaymentOpen(false)}
        actions={
          <>
            <button type="button" onClick={() => setPaymentOpen(false)} className="btn btn--secondary">
              Cancelar
            </button>
            <button type="button" onClick={handlePaymentSave} disabled={mutating || !paymentForm.payment_method_id} className="btn btn--primary">
              {mutating ? 'Guardando...' : 'Guardar pago'}
            </button>
          </>
        }
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
          <FieldGroup label="Metodo de pago">
            <SelectField value={paymentForm.payment_method_id} onChange={(event) => setPaymentForm((current) => ({ ...current, payment_method_id: event.target.value }))} options={paymentMethodOptions} />
          </FieldGroup>
          <FieldGroup label="Monto">
            <NumberField value={paymentForm.amount} onChange={(event) => setPaymentForm((current) => ({ ...current, amount: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Moneda">
            <TextField value={paymentForm.currency} onChange={(event) => setPaymentForm((current) => ({ ...current, currency: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Estado">
            <SelectField
              value={paymentForm.status}
              onChange={(event) => setPaymentForm((current) => ({ ...current, status: event.target.value }))}
              options={[
                { value: 'pending', label: 'Pendiente' },
                { value: 'authorized', label: 'Autorizado' },
                { value: 'captured', label: 'Capturado' },
                { value: 'failed', label: 'Fallido' },
              ]}
            />
          </FieldGroup>
          <FieldGroup label="Provider">
            <TextField value={paymentForm.provider} onChange={(event) => setPaymentForm((current) => ({ ...current, provider: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Referencia externa">
            <TextField value={paymentForm.external_reference} onChange={(event) => setPaymentForm((current) => ({ ...current, external_reference: event.target.value }))} />
          </FieldGroup>
        </div>
      </AdminModalForm>

      <AdminModalForm
        open={transactionOpen}
        title="Registrar transaccion"
        description="Registra a mano una respuesta de la pasarela de pago."
        onClose={() => setTransactionOpen(false)}
        actions={
          <>
            <button type="button" onClick={() => setTransactionOpen(false)} className="btn btn--secondary">
              Cancelar
            </button>
            <button type="button" onClick={handleTransactionSave} disabled={mutating || !transactionForm.payment_id} className="btn btn--primary">
              {mutating ? 'Guardando...' : 'Guardar transaccion'}
            </button>
          </>
        }
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
          <FieldGroup label="Pago asociado">
            <SelectField value={transactionForm.payment_id} onChange={(event) => setTransactionForm((current) => ({ ...current, payment_id: event.target.value }))} options={paymentOptions} />
          </FieldGroup>
          <FieldGroup label="Tipo">
            <SelectField
              value={transactionForm.transaction_type}
              onChange={(event) => setTransactionForm((current) => ({ ...current, transaction_type: event.target.value }))}
              options={[
                { value: 'authorize', label: 'Authorize' },
                { value: 'capture', label: 'Capture' },
                { value: 'void', label: 'Void' },
                { value: 'refund', label: 'Refund' },
              ]}
            />
          </FieldGroup>
          <FieldGroup label="Monto">
            <NumberField value={transactionForm.amount} onChange={(event) => setTransactionForm((current) => ({ ...current, amount: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Estado">
            <SelectField
              value={transactionForm.status}
              onChange={(event) => setTransactionForm((current) => ({ ...current, status: event.target.value }))}
              options={[
                { value: 'pending', label: 'Pendiente' },
                { value: 'success', label: 'Exitosa' },
                { value: 'failed', label: 'Fallida' },
              ]}
            />
          </FieldGroup>
          <FieldGroup label="Referencia del provider">
            <TextField value={transactionForm.provider_transaction_id} onChange={(event) => setTransactionForm((current) => ({ ...current, provider_transaction_id: event.target.value }))} />
          </FieldGroup>
        </div>
        <FieldGroup label="Request JSON">
          <TextAreaField value={transactionForm.request_json} onChange={(event) => setTransactionForm((current) => ({ ...current, request_json: event.target.value }))} />
        </FieldGroup>
        <FieldGroup label="Response JSON">
          <TextAreaField value={transactionForm.response_json} onChange={(event) => setTransactionForm((current) => ({ ...current, response_json: event.target.value }))} />
        </FieldGroup>
      </AdminModalForm>

      <AdminModalForm
        open={refundOpen}
        title="Registrar devolucion"
        description="La devolucion queda visible dentro del mismo pedido y ligada al pago correspondiente."
        onClose={() => setRefundOpen(false)}
        actions={
          <>
            <button type="button" onClick={() => setRefundOpen(false)} className="btn btn--secondary">
              Cancelar
            </button>
            <button type="button" onClick={handleRefundSave} disabled={mutating || !refundForm.amount} className="btn btn--primary">
              {mutating ? 'Guardando...' : 'Guardar devolucion'}
            </button>
          </>
        }
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
          <FieldGroup label="Pago asociado">
            <SelectField value={refundForm.payment_id} onChange={(event) => setRefundForm((current) => ({ ...current, payment_id: event.target.value }))} options={paymentOptions} />
          </FieldGroup>
          <FieldGroup label="Monto">
            <NumberField value={refundForm.amount} onChange={(event) => setRefundForm((current) => ({ ...current, amount: event.target.value }))} />
          </FieldGroup>
          <FieldGroup label="Estado">
            <SelectField
              value={refundForm.status}
              onChange={(event) => setRefundForm((current) => ({ ...current, status: event.target.value }))}
              options={[
                { value: 'requested', label: 'Solicitado' },
                { value: 'processed', label: 'Procesado' },
                { value: 'rejected', label: 'Rechazado' },
              ]}
            />
          </FieldGroup>
        </div>
        <FieldGroup label="Motivo">
          <TextAreaField value={refundForm.reason} onChange={(event) => setRefundForm((current) => ({ ...current, reason: event.target.value }))} />
        </FieldGroup>
      </AdminModalForm>
    </AdminPageFrame>
  );
}
