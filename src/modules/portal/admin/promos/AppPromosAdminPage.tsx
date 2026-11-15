import { useCallback, useContext, useEffect, useState } from 'react';
import { FieldGroup, TextAreaField } from '../../../../components/admin/AdminFields';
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

  const artSelect = (kind: 'cenefa' | 'figura', title: string, hint: string) => {
    const value = form[kind] ?? '';
    const isUpload = value.startsWith('https://');
    return (
      <FieldGroup label={title} hint={hint}>
        <select
          value={isUpload ? '__subida__' : value}
          onChange={(event) => patch({ [kind]: event.target.value === '__subida__' ? form[kind] : event.target.value || null } as Partial<AppPromoForm>)}
          style={{ minHeight: '42px', padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--acme-border-strong)', background: 'var(--acme-surface)', color: 'var(--acme-text)' }}
        >
          <option value="">Sin imagen</option>
          {PROMO_ART.filter((art) => art.kind === kind).map((art) => (
            <option key={art.key} value={`asset:${art.key}`}>
              {art.label}
            </option>
          ))}
          {isUpload ? <option value="__subida__">Imagen subida</option> : null}
        </select>
        <input
          type="file"
          accept="image/png,image/webp,image/jpeg"
          disabled={uploading !== null}
          onChange={(event) => {
            upload(kind, event.target.files?.[0]);
            event.target.value = '';
          }}
          style={{ fontSize: '13px' }}
        />
        {uploading === kind ? <span style={{ fontSize: '12px', color: 'var(--acme-text-muted)' }}>Subiendo...</span> : null}
      </FieldGroup>
    );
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
        <button type="button" className="btn btn--primary btn--sm" onClick={startNew} disabled={editingId !== null}>
          Nueva tarjeta
        </button>
      }
    >
      {error ? <ErrorBanner message={error} /> : null}

      <SectionCard
        title="Tarjetas en la app"
        description="Salen en este orden, y rotan solas cada 6 segundos. Las apagadas o fuera de fecha no se muestran."
      >
        {loading ? (
          <SectionSkeleton lines={4} />
        ) : promos.length === 0 ? (
          <p style={{ color: 'var(--acme-text-muted)' }}>No hay tarjetas. Sin ninguna, el inicio de la app no muestra el carrusel.</p>
        ) : (
          <div style={{ display: 'grid', gap: '18px' }}>
            {promos.map((promo, index) => {
              const status = statusOf(promo, today);
              return (
                <div key={promo.id} style={{ display: 'flex', gap: '18px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <PromoCardPreview promo={toForm(promo)} />
                  <div style={{ display: 'grid', gap: '10px', minWidth: '220px' }}>
                    <div>
                      <strong style={{ color: status.color }}>{status.label}</strong>
                      <div style={{ color: 'var(--acme-text-muted)', fontSize: '13px' }}>
                        {promo.desde || promo.hasta ? `Vigencia: ${promo.desde ?? 'siempre'} → ${promo.hasta ?? 'sin fin'}` : 'Sin fechas: sale siempre'}
                      </div>
                    </div>
                    <div className="btn-group" style={{ flexWrap: 'wrap' }}>
                      <button type="button" className="btn btn--secondary btn--sm" onClick={() => startEdit(promo)} disabled={saving || editingId !== null}>
                        Editar
                      </button>
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        onClick={() => run(() => appPromosService.setActive(promo.id, !promo.activo), promo.activo ? 'Tarjeta apagada.' : 'Tarjeta encendida.')}
                        disabled={saving}
                      >
                        {promo.activo ? 'Apagar' : 'Encender'}
                      </button>
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => move(index, -1)} disabled={saving || index === 0} title="Subir">
                        ↑
                      </button>
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => move(index, 1)} disabled={saving || index === promos.length - 1} title="Bajar">
                        ↓
                      </button>
                      <button type="button" className="btn btn--ghost btn--sm" style={{ color: 'var(--acme-red)' }} onClick={() => remove(promo)} disabled={saving}>
                        Borrar
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>

      {editingId !== null ? (
        <SectionCard title={editingId === 'new' ? 'Nueva tarjeta' : 'Editar tarjeta'} description="La vista previa se actualiza mientras escribes.">
          <div style={{ display: 'flex', gap: '28px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div style={{ position: 'sticky', top: '16px' }}>
              <PromoCardPreview promo={form} />
            </div>
            <div style={{ display: 'grid', gap: '16px', flex: '1 1 340px', minWidth: '280px' }}>
              <FieldGroup label="Insignia (fecha)" hint='Corta, en mayusculas: "31 OCT", "1 Y 2 NOV".'>
                <TextField value={form.fecha_label} onChange={(event) => patch({ fecha_label: event.target.value })} maxLength={20} />
              </FieldGroup>
              <FieldGroup label="Titulo" hint="Hasta 2 lineas en la tarjeta.">
                <TextField value={form.titulo} onChange={(event) => patch({ titulo: event.target.value })} maxLength={60} />
              </FieldGroup>
              <FieldGroup label="Detalle" hint={`${form.detalle.length}/140 · se corta en 2 lineas.`}>
                <TextAreaField value={form.detalle} onChange={(event) => patch({ detalle: event.target.value })} maxLength={140} rows={2} />
              </FieldGroup>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px' }}>
                <ColorField label="Fondo (claro)" value={form.color_inicio} onChange={(value) => patch({ color_inicio: value })} />
                <ColorField label="Fondo (oscuro)" value={form.color_fin} onChange={(value) => patch({ color_fin: value })} />
                <ColorField label="Color de la insignia" value={form.acento} onChange={(value) => patch({ acento: value })} />
              </div>

              {artSelect('cenefa', 'Cenefa (arriba)', 'Adorno que cuelga del borde superior.')}
              {artSelect('figura', 'Figura (derecha)', 'Imagen principal. PNG con fondo transparente, hasta 2 MB.')}

              <FieldGroup label={`Alto de la figura: ${form.altura_figura}`} hint="Cada imagen trae su propio aire; ajusta hasta que se vea pareja.">
                <input type="range" min={80} max={220} value={form.altura_figura} onChange={(event) => patch({ altura_figura: Number(event.target.value) })} />
              </FieldGroup>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px' }}>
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

              <div className="btn-group">
                <button type="button" className="btn btn--primary" onClick={save} disabled={saving || uploading !== null}>
                  {saving ? 'Guardando...' : 'Guardar'}
                </button>
                <button type="button" className="btn btn--secondary" onClick={() => setEditingId(null)} disabled={saving}>
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        </SectionCard>
      ) : null}

      <FormStatusBar dirty={false} saving={saving} error={null} successMessage={success} />
    </AdminPageFrame>
  );
}
