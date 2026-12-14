import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { FieldGroup, TextAreaField } from '../../../../components/admin/AdminFields';
import { IconArrowDown, IconArrowUp, IconCheck, IconClose, IconEdit, IconPlus, IconPower, IconSpinner, IconTrash, IconUpload } from '../../../../components/admin/AdminIcons';
import { AdminModalForm } from '../../../../components/admin/AdminModalForm';
import { AdminPageFrame, FormStatusBar, SectionCard } from '../../../../components/admin/AdminScaffold';
import { SectionSkeleton } from '../../../../components/shared/Skeleton';
import { ErrorBanner } from '../../../../components/shared/ErrorBanner';
import { TextField } from '../../../../components/ui/TextField';
import { getPortalActorLabel, getScopeLabel } from '../../../../core/auth/portalAccess';
import { AppRoutes } from '../../../../core/constants/routes';
import {
  AppPromo,
  AppPromoForm,
  appPromosService,
  createEmptyPromoForm,
  PROMO_ART,
  resolvePromoArt,
  validatePromoForm,
} from '../../../../core/services/appPromosService';
import { PortalContext } from '../../../auth/session/PortalContext';
import './AppPromosAdminPage.css';

/**
 * Tarjeta tal como se ve en el inicio de la app.
 *
 * Replica `_TarjetaPromo` de la app (promo_carousel.dart) medida por medida:
 * mismo alto, mismo radio, cenefa a todo el ancho arriba, figura saliendo por
 * abajo a la derecha y el texto en la mitad izquierda. Si se toca uno, hay que
 * tocar el otro: la vista previa solo sirve si es identica.
 */
function PromoCardPreview({ promo }: { promo: AppPromoForm }) {
  const cenefa = resolvePromoArt(promo.cenefa);
  const figura = resolvePromoArt(promo.figura);
  return (
    <div
      style={{
        position: 'relative',
        width: '350px',
        maxWidth: '100%',
        height: '178px',
        borderRadius: '22px',
        overflow: 'hidden',
        background: `linear-gradient(135deg, ${promo.color_inicio}, ${promo.color_fin})`,
        boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
        flexShrink: 0,
      }}
    >
      {cenefa ? (
        <img src={cenefa} alt="" style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: 'auto' }} />
      ) : null}
      {figura ? (
        <img
          src={figura}
          alt=""
          style={{ position: 'absolute', right: '-6px', bottom: '-10px', height: `${promo.altura_figura}px`, objectFit: 'contain' }}
        />
      ) : null}
      <div style={{ position: 'absolute', inset: 0, padding: '20px 0 18px 18px', display: 'flex' }}>
        <div style={{ width: '55%', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'flex-start' }}>
          <span
            style={{
              background: promo.acento,
              color: '#1A1A1A',
              fontSize: '10px',
              fontWeight: 900,
              letterSpacing: '1.1px',
              padding: '5px 10px',
              borderRadius: '8px',
            }}
          >
            {promo.fecha_label || 'FECHA'}
          </span>
          <span
            style={{
              marginTop: '10px',
              color: '#fff',
              fontSize: '19px',
              fontWeight: 900,
              lineHeight: 1.12,
              letterSpacing: '-0.5px',
              textShadow: '0 2px 10px rgba(0,0,0,0.4)',
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
          >
            {promo.titulo || 'Titulo de la promocion'}
          </span>
          <span
            style={{
              marginTop: '5px',
              color: 'rgba(255,255,255,0.92)',
              fontSize: '11.5px',
              lineHeight: 1.35,
              textShadow: '0 1px 8px rgba(0,0,0,0.3)',
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
          >
            {promo.detalle}
          </span>
        </div>
      </div>
    </div>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <FieldGroup label={label}>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
        <input
          type="color"
          value={/^#[0-9A-Fa-f]{6}$/.test(value) ? value : '#000000'}
          onChange={(event) => onChange(event.target.value.toUpperCase())}
          style={{ width: '44px', height: '42px', border: '1px solid var(--acme-border-strong)', borderRadius: '10px', padding: '2px', background: 'transparent' }}
        />
        <TextField value={value} onChange={(event) => onChange(event.target.value)} maxLength={7} />
      </div>
    </FieldGroup>
  );
}

/** Lo que conviene subir en cada hueco de la tarjeta (mide 350 x 178 en la app). */
const ART_GUIDE = {
  cenefa: {
    title: 'Cenefa (adorno de arriba)',
    width: 1983,
    height: 793,
    tip: 'Recomendado: 1983 x 793 px (2.5 : 1), PNG o WebP con fondo transparente y el adorno pegado al borde superior. Maximo 2 MB.',
  },
  figura: {
    title: 'Figura (imagen de la derecha)',
    width: 1200,
    height: 1200,
    tip: 'Recomendado: 1200 x 1200 px (cuadrada), PNG o WebP con fondo transparente y sin margenes vacios. Maximo 2 MB.',
  },
} as const;

function ArtField({
  kind,
  value,
  busy,
  onChange,
  onUpload,
}: {
  kind: 'cenefa' | 'figura';
  value: string | null;
  busy: boolean;
  onChange: (value: string | null) => void;
  onUpload: (file: File | undefined) => void;
}) {
  const guide = ART_GUIDE[kind];
  const inputRef = useRef<HTMLInputElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const src = resolvePromoArt(value);
  const isUpload = Boolean(value?.startsWith('https://'));

  useEffect(() => setSize(null), [src]);

  // Solo se avisa sobre lo que sube el admin; el arte incluido ya esta calibrado.
  const warning = !isUpload || !size
    ? null
    : kind === 'cenefa' && Math.abs(size.width / size.height - guide.width / guide.height) > 0.4
      ? 'La proporcion no es 2.5 : 1; la cenefa puede tapar el texto o quedar muy baja.'
      : size.width < guide.width / 2
        ? 'La imagen es pequena y puede verse borrosa en el celular.'
        : null;

  return (
    <div className="promo-art">
      <h4>{guide.title}</h4>
      <div className="promo-art__thumb">
        {src ? (
          <img src={src} alt="" onLoad={(event) => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
        ) : (
          'Sin imagen'
        )}
      </div>
      <div className="promo-art__body">
        <select
          aria-label={guide.title}
          value={isUpload ? '__subida__' : value ?? ''}
          onChange={(event) => onChange(event.target.value === '__subida__' ? value : event.target.value || null)}
        >
          <option value="">Sin imagen</option>
          {PROMO_ART.filter((art) => art.kind === kind).map((art) => (
            <option key={art.key} value={`asset:${art.key}`}>
              {art.label}
            </option>
          ))}
          {isUpload ? <option value="__subida__">Imagen subida</option> : null}
        </select>
        <div className="promo-actions">
          <button type="button" className="promo-btn" disabled={busy} onClick={() => inputRef.current?.click()}>
            {busy ? <IconSpinner /> : <IconUpload />}
            {busy ? 'Subiendo...' : 'Subir imagen'}
          </button>
          {value ? (
            <button type="button" className="promo-btn promo-btn--icon" title="Quitar imagen" aria-label="Quitar imagen" onClick={() => onChange(null)}>
              <IconClose />
            </button>
          ) : null}
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/webp,image/jpeg"
          hidden
          onChange={(event) => {
            onUpload(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
      </div>
      <p className="promo-art__tip">
        {guide.tip}
        {size ? ` Actual: ${size.width} x ${size.height} px.` : ''}
      </p>
      {warning ? <p className="promo-art__warn">{warning}</p> : null}
    </div>
  );
}

function statusOf(promo: AppPromo, today: string) {
  if (!promo.activo) return { label: 'Apagada', color: 'var(--acme-text-muted)' };
  if (promo.desde && promo.desde > today) return { label: `Desde ${promo.desde}`, color: '#b45309' };
  if (promo.hasta && promo.hasta < today) return { label: 'Vencida', color: 'var(--acme-red)' };
  return { label: 'En la app', color: '#15803d' };
}

function toForm(promo: AppPromo): AppPromoForm {
  const { id: _id, orden: _orden, ...rest } = promo;
  return rest;
}

export function AppPromosAdminPage() {
  const portal = useContext(PortalContext);
  const [promos, setPromos] = useState<AppPromo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<'cenefa' | 'figura' | null>(null);

  // `null` = no se esta editando nada; 'new' = tarjeta nueva.
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<AppPromoForm>(createEmptyPromoForm());

  const canManage = portal.permissions.canManageSystem;
  const today = new Date().toISOString().slice(0, 10);

  const load = useCallback(async () => {
    const result = await appPromosService.list();
    setLoading(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    setPromos(result.data ?? []);
  }, []);

  useEffect(() => {
    if (canManage) load();
    else setLoading(false);
  }, [canManage, load]);

  const run = async (action: () => Promise<{ error: { message: string } | null }>, message: string) => {
    setSaving(true);
    setError(null);
    const result = await action();
    setSaving(false);
    if (result.error) {
      setError(result.error.message);
      return false;
    }
    setSuccess(message);
    await load();
    return true;
  };

  const startNew = () => {
    setForm(createEmptyPromoForm());
    setEditingId('new');
    setError(null);
  };

  const startEdit = (promo: AppPromo) => {
    setForm(toForm(promo));
    setEditingId(promo.id);
    setError(null);
  };

  const patch = (changes: Partial<AppPromoForm>) => setForm((current) => ({ ...current, ...changes }));

  const closeEditor = () => {
    const original = promos.find((promo) => promo.id === editingId);
    const initial = original ? toForm(original) : createEmptyPromoForm();
    if (JSON.stringify(initial) !== JSON.stringify(form) && !window.confirm('Hay cambios sin guardar. Cerrar de todos modos?')) return;
    setEditingId(null);
    setError(null);
  };

  const save = async () => {
    const problem = validatePromoForm(form);
    if (problem) {
      setError(problem);
      return;
    }
    const nextOrder = promos.length ? Math.max(...promos.map((p) => p.orden)) + 1 : 1;
    const ok = await run(
      () => (editingId === 'new' ? appPromosService.create(form, nextOrder) : appPromosService.update(editingId as string, form)),
      editingId === 'new' ? 'Promocion creada. Ya sale en la app.' : 'Cambios guardados. La app los toma al abrir el inicio.'
    );
    if (ok) setEditingId(null);
  };

  const move = async (index: number, direction: -1 | 1) => {
    const other = promos[index + direction];
    if (!other) return;
    await run(() => appPromosService.swapOrder(promos[index], other), 'Orden actualizado.');
  };

  const remove = async (promo: AppPromo) => {
    if (!window.confirm(`Borrar "${promo.titulo}"? Deja de salir en la app y no se puede deshacer.`)) return;
    if (editingId === promo.id) setEditingId(null);
    await run(() => appPromosService.remove(promo.id), 'Promocion borrada.');
  };

  const upload = async (kind: 'cenefa' | 'figura', file: File | undefined) => {
    if (!file) return;
    setUploading(kind);
    setError(null);
    const result = await appPromosService.uploadArt(file);
    setUploading(null);
    if (result.error || !result.url) {
      setError(result.error?.message ?? 'No se pudo subir la imagen.');
      return;
    }
    patch({ [kind]: result.url } as Partial<AppPromoForm>);
  };

  if (!canManage) {
    return <div>Solo el administrador del sistema puede editar las promociones de la app.</div>;
  }

  return (
    <AdminPageFrame
      title="Promociones de la app"
      description="Las tarjetas del inicio de la app cliente. Lo que ves en la vista previa es lo que ve el cliente."
      breadcrumbs={[
        { label: 'Admin', to: AppRoutes.portal.admin.root },
        { label: 'Promociones de la app' },
      ]}
      contextItems={[
        { label: 'Capa', value: getScopeLabel(portal.currentScopeType), tone: 'info' },
        {
          label: 'Actor',
          value: getPortalActorLabel({ roleAssignments: portal.roleAssignments, profile: portal.profile, staffAssignment: portal.staffAssignment }),
          tone: 'info',
        },
      ]}
      actions={
        <button type="button" className="promo-btn promo-btn--primary" onClick={startNew}>
          <IconPlus />
          Nueva tarjeta
        </button>
      }
    >
      {error && editingId === null ? <ErrorBanner message={error} /> : null}

      <SectionCard
        title="Tarjetas en la app"
        description="Salen en este orden, y rotan solas cada 6 segundos. Las apagadas o fuera de fecha no se muestran."
      >
        {loading ? (
          <SectionSkeleton lines={4} />
        ) : promos.length === 0 ? (
          <p style={{ color: 'var(--acme-text-muted)' }}>No hay tarjetas. Sin ninguna, el inicio de la app no muestra el carrusel.</p>
        ) : (
          <div className="promo-grid">
            {promos.map((promo, index) => {
              const status = statusOf(promo, today);
              return (
                <article key={promo.id} className="promo-item">
                  <PromoCardPreview promo={toForm(promo)} />
                  <div className="promo-item__info">
                    <span className="promo-badge" style={{ color: status.color }}>{status.label}</span>
                    <span>
                      {promo.desde || promo.hasta ? `${promo.desde ?? 'siempre'} → ${promo.hasta ?? 'sin fin'}` : 'Sin fechas: sale siempre'}
                    </span>
                  </div>
                  <div className="promo-actions">
                    <button type="button" className="promo-btn promo-btn--primary" onClick={() => startEdit(promo)} disabled={saving}>
                      <IconEdit />
                      Editar
                    </button>
                    <button
                      type="button"
                      className="promo-btn"
                      onClick={() => run(() => appPromosService.setActive(promo.id, !promo.activo), promo.activo ? 'Tarjeta apagada.' : 'Tarjeta encendida.')}
                      disabled={saving}
                    >
                      <IconPower />
                      {promo.activo ? 'Apagar' : 'Encender'}
                    </button>
                    <button type="button" className="promo-btn promo-btn--icon" onClick={() => move(index, -1)} disabled={saving || index === 0} title="Subir" aria-label="Subir">
                      <IconArrowUp />
                    </button>
                    <button type="button" className="promo-btn promo-btn--icon" onClick={() => move(index, 1)} disabled={saving || index === promos.length - 1} title="Bajar" aria-label="Bajar">
                      <IconArrowDown />
                    </button>
                    <button type="button" className="promo-btn promo-btn--icon promo-btn--danger" onClick={() => remove(promo)} disabled={saving} title="Borrar" aria-label="Borrar">
                      <IconTrash />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </SectionCard>

      <AdminModalForm
        open={editingId !== null}
        maxWidth={960}
        title={editingId === 'new' ? 'Nueva tarjeta' : 'Editar tarjeta'}
        description="La vista previa se actualiza mientras escribes."
        onClose={closeEditor}
        actions={
          <>
            <button type="button" className="promo-btn" onClick={closeEditor} disabled={saving}>
              <IconClose />
              Cancelar
            </button>
            <button type="button" className="promo-btn promo-btn--primary" onClick={save} disabled={saving || uploading !== null}>
              {saving ? <IconSpinner /> : <IconCheck />}
              {saving ? 'Guardando...' : 'Guardar'}
            </button>
          </>
        }
      >
        {error ? <ErrorBanner message={error} /> : null}
        <div className="promo-editor">
          <div className="promo-editor__preview">
            <strong>Asi se ve en la app</strong>
            <PromoCardPreview promo={form} />
            <small>Tamano real de la tarjeta: 350 x 178. El texto ocupa la mitad izquierda; la figura va a la derecha.</small>
          </div>
          <div className="promo-editor__form">
            <FieldGroup label="Insignia (fecha)" hint='Corta, en mayusculas: "31 OCT", "1 Y 2 NOV".'>
              <TextField value={form.fecha_label} onChange={(event) => patch({ fecha_label: event.target.value })} maxLength={20} />
            </FieldGroup>
            <FieldGroup label="Titulo" hint="Hasta 2 lineas en la tarjeta.">
              <TextField value={form.titulo} onChange={(event) => patch({ titulo: event.target.value })} maxLength={60} />
            </FieldGroup>
            <FieldGroup label="Detalle" hint={`${form.detalle.length}/140 · se corta en 2 lineas.`}>
              <TextAreaField value={form.detalle} onChange={(event) => patch({ detalle: event.target.value })} maxLength={140} rows={2} />
            </FieldGroup>

            <div className="promo-row">
              <ColorField label="Fondo (claro)" value={form.color_inicio} onChange={(value) => patch({ color_inicio: value })} />
              <ColorField label="Fondo (oscuro)" value={form.color_fin} onChange={(value) => patch({ color_fin: value })} />
              <ColorField label="Color de la insignia" value={form.acento} onChange={(value) => patch({ acento: value })} />
            </div>

            <ArtField kind="cenefa" value={form.cenefa} busy={uploading === 'cenefa'} onChange={(value) => patch({ cenefa: value })} onUpload={(file) => upload('cenefa', file)} />
            <ArtField kind="figura" value={form.figura} busy={uploading === 'figura'} onChange={(value) => patch({ figura: value })} onUpload={(file) => upload('figura', file)} />

            <FieldGroup label={`Alto de la figura: ${form.altura_figura}`} hint="Ajusta hasta que se vea pareja en la vista previa.">
              <input type="range" min={80} max={220} value={form.altura_figura} onChange={(event) => patch({ altura_figura: Number(event.target.value) })} />
            </FieldGroup>

            <div className="promo-row">
              <FieldGroup label="Desde (opcional)">
                <TextField type="date" value={form.desde ?? ''} onChange={(event) => patch({ desde: event.target.value || null })} />
              </FieldGroup>
              <FieldGroup label="Hasta (opcional)">
                <TextField type="date" value={form.hasta ?? ''} onChange={(event) => patch({ hasta: event.target.value || null })} />
              </FieldGroup>
            </div>

            <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '14px' }}>
              <input type="checkbox" checked={form.activo} onChange={(event) => patch({ activo: event.target.checked })} />
              Mostrar en la app
            </label>
          </div>
        </div>
      </AdminModalForm>

      <FormStatusBar dirty={false} saving={saving} error={null} successMessage={success} />
    </AdminPageFrame>
  );
}
