import { ReactNode } from 'react';
import { SectionCard } from '../../../../components/admin/AdminScaffold';
import { mapsUrl, writtenAddress } from '../../../../core/admin/utils/errand';
import type { OrderAdminDeliveryDetail } from '../../../../core/services/adminOrdersService';

/**
 * Ficha de un recojo (encargo): que se lleva, de donde sale y quien lo entrega,
 * a donde va y quien lo recibe.
 */
export function ErrandCard({
  detail,
  recipientName,
  driverLabel,
  note,
  onEdit,
}: {
  detail: OrderAdminDeliveryDetail | null;
  recipientName: string;
  driverLabel: string;
  note: string;
  onEdit: () => void;
}) {
  return (
    <SectionCard
      title="Datos del recojo"
      actions={
        <button type="button" onClick={onEdit} className="btn btn--ghost btn--sm">
          Editar entrega
        </button>
      }
    >
      <Field label="Que es">{detail?.pickup_item || 'Sin descripcion'}</Field>
      <Point
        title="1. Recoger en"
        address={detail?.pickup_address}
        map={mapsUrl(detail?.pickup_lat, detail?.pickup_lng)}
        reference={detail?.pickup_reference}
        who="Entrega el paquete"
        name={detail?.pickup_contact_name}
        phone={detail?.pickup_contact_phone}
      />
      <Point
        title="2. Llevar a"
        address={detail?.address_snapshot}
        map={mapsUrl(detail?.lat, detail?.lng)}
        reference={detail?.reference_snapshot}
        who="Recibe"
        name={recipientName}
        phone={detail?.recipient_phone}
      />
      <Field label="Repartidor">{driverLabel || 'Sin asignar'}</Field>
      {note ? (
        <div style={{ padding: '12px 14px', borderRadius: '12px', background: 'var(--acme-orange-light)', fontSize: '14px', whiteSpace: 'pre-line' }}>
          <strong>Nota del cliente:</strong> {note}
        </div>
      ) : null}
    </SectionCard>
  );
}

function Point({
  title,
  address,
  map,
  reference,
  who,
  name,
  phone,
}: {
  title: string;
  address?: string;
  map: string | null;
  reference?: string;
  who: string;
  name?: string;
  phone?: string;
}) {
  return (
    <div style={{ display: 'grid', gap: '10px', padding: '14px 16px', borderRadius: '14px', border: '1px solid var(--acme-border)' }}>
      <Field label={title}>
        {writtenAddress(address) || 'Sin direccion escrita'}
        {map ? (
          <>
            {' '}
            <a href={map} target="_blank" rel="noreferrer" style={{ color: 'var(--acme-purple)', whiteSpace: 'nowrap' }}>
              Ver en mapa
            </a>
          </>
        ) : null}
      </Field>
      {reference ? <Field label="Referencia">{reference}</Field> : null}
      <Field label={who}>
        {name || 'Sin nombre'}
        {phone ? (
          <>
            {' · '}
            <a href={`tel:${phone}`} style={{ color: 'var(--acme-purple)' }}>
              {phone}
            </a>
          </>
        ) : null}
      </Field>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: 'grid', gap: '3px' }}>
      <span style={{ color: 'var(--acme-text-muted)', fontSize: '11px', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase' }}>{label}</span>
      <span style={{ fontSize: '14.5px', fontWeight: 600, color: 'var(--acme-text)', overflowWrap: 'anywhere' }}>{children}</span>
    </div>
  );
}
