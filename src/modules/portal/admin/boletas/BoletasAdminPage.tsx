import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { AdminPageFrame, SectionCard, StatusPill, type AdminTone } from '../../../../components/admin/AdminScaffold';
import { AdminSearchBar } from '../../../../components/admin/AdminSearchBar';
import { AdminTabs } from '../../../../components/admin/AdminTabs';
import { CheckboxField, FieldGroup, SelectField } from '../../../../components/admin/AdminFields';
import { TextField } from '../../../../components/ui/TextField';
import { SectionSkeleton } from '../../../../components/shared/Skeleton';
import { AppRoutes } from '../../../../core/constants/routes';
import {
  adminBoletasService,
  Boleta,
  BoletaArchivo,
  BoletaEstado,
  BoletasConfig,
  BoletasConfigResponse,
  BoletasLista,
} from '../../../../core/services/adminBoletasService';
import { rucValido } from '../../../../core/utils/ruc';
import { toast } from '../../../../core/utils/toast';
import './BoletasAdminPage.css';

type Pestana = 'boletas' | 'config';

const ESTADO: Record<BoletaEstado, { label: string; tone: AdminTone }> = {
  emitida: { label: 'Aceptada por SUNAT', tone: 'success' },
  pendiente: { label: 'Pendiente', tone: 'info' },
  error: { label: 'Con error, se reintenta', tone: 'warning' },
  rechazada: { label: 'Rechazada por SUNAT', tone: 'danger' },
  anulada: { label: 'Anulada', tone: 'neutral' },
};

const POR_PAGINA = 50;

function soles(n: number | null | undefined) {
  return `S/ ${Number(n ?? 0).toFixed(2)}`;
}

function fechaHora(iso: string | null | undefined) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('es-PE', { timeZone: 'America/Lima', dateStyle: 'short', timeStyle: 'short' });
}

/** ISO -> valor de <input type="datetime-local"> en hora de Lima (UTC-5, sin horario de verano). */
function aLima(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() - 5 * 3600_000);
  return d.toISOString().slice(0, 16);
}

function deLima(valor: string): string | null {
  return valor ? new Date(`${valor}:00-05:00`).toISOString() : null;
}

function esFactura(serie: string) {
  return serie.startsWith('F');
}

function Dos({ main, sub }: { main: ReactNode; sub?: ReactNode }) {
  return (
    <div className="yape-dos">
      <strong>{main}</strong>
      {sub ? <span>{sub}</span> : null}
    </div>
  );
}

function Requisito({ ok, titulo, detalle }: { ok: boolean; titulo: string; detalle: string }) {
  return (
    <div className={`boletas-req ${ok ? 'boletas-req--ok' : 'boletas-req--falta'}`}>
      <span className="boletas-req__marca" aria-hidden>{ok ? '✓' : '!'}</span>
      <div>
        <strong>{titulo}</strong>
        <span>{detalle}</span>
      </div>
    </div>
  );
}

/* ——— Detalle de una boleta ——————————————————————————— */
function DetalleBoleta({
  boleta,
  onCambio,
  onCerrar,
}: {
  boleta: Boleta;
  /** Con lo que devolvio el servidor, para que el detalle no quede viejo
   *  aunque la boleta ya no entre en el filtro de la lista. */
  onCambio: (parcial: Partial<Boleta>) => void;
  onCerrar: () => void;
}) {
  const [otroCorreo, setOtroCorreo] = useState('');
  const [ocupado, setOcupado] = useState<string | null>(null);
  const nombre = `${boleta.serie}-${boleta.numero}`;

  const correr = async (clave: string, fn: () => Promise<void>) => {
    setOcupado(clave);
    try {
      await fn();
    } catch (e) {
      toast.error('No se pudo', e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(null);
    }
  };

  const descargar = (tipo: BoletaArchivo) =>
    correr(tipo, () => adminBoletasService.descargar(boleta.order_id, tipo, `${nombre}.${tipo === 'cdr' ? 'zip' : tipo}`));

  return (
    <SectionCard
      title={`${esFactura(boleta.serie) ? 'Factura' : 'Boleta'} ${nombre}`}
      description={`Pedido ${boleta.order_id}`}
      actions={
        <button type="button" className="btn btn--ghost" onClick={onCerrar}>
          Cerrar
        </button>
      }
    >
      <div className="boletas-detalle">
        <div className="boletas-detalle__col">
          <div className="boletas-dato"><span>Estado</span><div><StatusPill label={ESTADO[boleta.status].label} tone={ESTADO[boleta.status].tone} /></div></div>
          <div className="boletas-dato"><span>Fecha</span><strong>{boleta.issue_date ?? fechaHora(boleta.created_at)}</strong></div>
          <div className="boletas-dato">
            <span>Cliente</span>
            <strong>
              {boleta.customer_name || '—'}
              {boleta.customer_doc_type === '1' ? ` · DNI ${boleta.customer_doc_number}` : ''}
              {boleta.customer_doc_type === '6' ? ` · RUC ${boleta.customer_doc_number}` : ''}
            </strong>
          </div>
          <div className="boletas-dato"><span>Correo</span><strong>{boleta.customer_email || 'Sin correo'}</strong></div>
          <div className="boletas-dato">
            <span>Respuesta de SUNAT</span>
            <strong>{boleta.sunat_description || boleta.error || 'Todavía sin respuesta'}{boleta.sunat_code != null ? ` (código ${boleta.sunat_code})` : ''}</strong>
          </div>
          <div className="boletas-dato">
            <span>Envío del correo</span>
            <strong>{boleta.email_sent_at ? `Enviado ${fechaHora(boleta.email_sent_at)}` : boleta.email_error || 'No enviado'}</strong>
          </div>
        </div>
        <div className="boletas-detalle__col">
          <div className="boletas-lineas">
            {(boleta.items ?? []).map((l) => (
              <div key={l.key} className="boletas-linea">
                <span>{l.descripcion}</span>
                <span className="yape-num">{soles(l.precio)}</span>
              </div>
            ))}
            <div className="boletas-linea boletas-linea--sub"><span>Op. gravada</span><span className="yape-num">{soles(boleta.total_gravada)}</span></div>
            <div className="boletas-linea boletas-linea--sub"><span>IGV</span><span className="yape-num">{soles(boleta.total_igv)}</span></div>
            <div className="boletas-linea boletas-linea--total"><span>Total</span><span className="yape-num">{soles(boleta.total)}</span></div>
          </div>
        </div>
      </div>

      <div className="btn-group">
        <button type="button" className="btn btn--secondary" onClick={() => descargar('pdf')} disabled={!!ocupado || boleta.status === 'pendiente'}>
          {ocupado === 'pdf' ? 'Descargando…' : 'Descargar PDF'}
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => descargar('xml')} disabled={!!ocupado || boleta.status === 'pendiente'}>
          XML
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => descargar('cdr')} disabled={!!ocupado || boleta.status !== 'emitida'}>
          Constancia SUNAT (CDR)
        </button>
        {boleta.status === 'error' || boleta.status === 'pendiente' ? (
          <button
            type="button"
            className="btn btn--primary"
            disabled={!!ocupado}
            onClick={() =>
              correr('emitir', async () => {
                const r = await adminBoletasService.emitir(boleta.order_id);
                if (r.status === 'emitida') toast.success('Aceptada por SUNAT', `${nombre} quedó emitida.`);
                else toast.error('SUNAT no la aceptó', r.sunat_description || r.error || r.status);
                onCambio(r);
              })
            }
          >
            {ocupado === 'emitir' ? 'Enviando a SUNAT…' : 'Reintentar en SUNAT'}
          </button>
        ) : null}
      </div>

      {boleta.status === 'emitida' ? (
        <div className="boletas-reenvio">
          <FieldGroup label="Reenviar por correo" hint="Vacío: se la manda de nuevo al cliente. Con un correo: solo a esa dirección.">
            <TextField
              type="email"
              value={otroCorreo}
              placeholder={boleta.customer_email || 'correo@ejemplo.com'}
              onChange={(e) => setOtroCorreo(e.target.value)}
            />
          </FieldGroup>
          <button
            type="button"
            className="btn btn--secondary"
            disabled={!!ocupado || (!otroCorreo.trim() && !boleta.customer_email)}
            onClick={() =>
              correr('reenviar', async () => {
                const r = await adminBoletasService.reenviar(boleta.order_id, otroCorreo);
                toast.success('Enviada', `El comprobante se mandó a ${r.enviado_a}.`);
                const alCliente = !otroCorreo.trim() || otroCorreo.trim().toLowerCase() === (boleta.customer_email ?? '').toLowerCase();
                setOtroCorreo('');
                onCambio(alCliente ? { email_sent_at: new Date().toISOString(), email_error: null } : {});
              })
            }
          >
            {ocupado === 'reenviar' ? 'Enviando…' : 'Reenviar'}
          </button>
        </div>
      ) : null}
    </SectionCard>
  );
}

/* ——— Factura para un pedido ——————————————————————————— */
function NuevaFactura({ onHecho }: { onHecho: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const [f, setF] = useState({ pedido: '', ruc: '', razon_social: '', direccion: '' });
  const [enviando, setEnviando] = useState(false);
  const listo = f.pedido.trim() !== '' && rucValido(f.ruc) && f.razon_social.trim().length >= 3;

  if (!abierto) {
    return (
      <div>
        <button type="button" className="btn btn--secondary" onClick={() => setAbierto(true)}>
          Hacer factura a un pedido
        </button>
      </div>
    );
  }

  const enviar = async () => {
    if (!window.confirm(`Factura a ${f.razon_social.trim()} (RUC ${f.ruc}) por el pedido ${f.pedido.trim()}.\n\nSi el pedido ya se entregó, se manda a SUNAT ahora. ¿Continuar?`)) return;
    setEnviando(true);
    try {
      const r = await adminBoletasService.pedirFactura({ ...f, direccion: f.direccion.trim() || undefined });
      if (r.status === 'programada') toast.success('RUC guardado', 'La factura sale sola cuando se entregue el pedido.');
      else if (r.status === 'emitida') toast.success('Aceptada por SUNAT', `Factura ${r.serie}-${r.numero}.`);
      else toast.error('SUNAT no la aceptó', r.sunat_description || r.error || r.status);
      setAbierto(false);
      setF({ pedido: '', ruc: '', razon_social: '', direccion: '' });
      onHecho();
    } catch (e) {
      toast.error('No se pudo', e instanceof Error ? e.message : String(e));
      onHecho();
    } finally {
      setEnviando(false);
    }
  };

  return (
    <SectionCard
      title="Factura para un pedido"
      description="Solo para pedidos que todavía no tienen boleta. Cubre los cobros de ACME; los productos los factura el local."
    >
      <div className="boletas-grilla">
        <FieldGroup label="Número de pedido">
          <TextField value={f.pedido} placeholder="1158" onChange={(e) => setF({ ...f, pedido: e.target.value })} />
        </FieldGroup>
        <FieldGroup label="RUC" hint={f.ruc.length === 11 && !rucValido(f.ruc) ? 'Ese RUC no es válido.' : undefined}>
          <TextField value={f.ruc} maxLength={11} inputMode="numeric" onChange={(e) => setF({ ...f, ruc: e.target.value.replace(/\D/g, '') })} />
        </FieldGroup>
        <FieldGroup label="Razón social">
          <TextField value={f.razon_social} maxLength={200} onChange={(e) => setF({ ...f, razon_social: e.target.value })} />
        </FieldGroup>
        <FieldGroup label="Dirección fiscal (opcional)">
          <TextField value={f.direccion} maxLength={200} onChange={(e) => setF({ ...f, direccion: e.target.value })} />
        </FieldGroup>
      </div>
      <div className="btn-group">
        <button type="button" className="btn btn--primary" disabled={!listo || enviando} onClick={() => void enviar()}>
          {enviando ? 'Enviando…' : 'Hacer factura'}
        </button>
        <button type="button" className="btn btn--ghost" disabled={enviando} onClick={() => setAbierto(false)}>
          Cancelar
        </button>
      </div>
    </SectionCard>
  );
}

/* ——— Pestaña de boletas ——————————————————————————— */
function ListaBoletas({ recargarConfig }: { recargarConfig: () => void }) {
  const [estado, setEstado] = useState<BoletaEstado | null>(null);
  const [busqueda, setBusqueda] = useState('');
  const [buscar, setBuscar] = useState('');
  const [pagina, setPagina] = useState(0);
  const [datos, setDatos] = useState<BoletasLista | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seleccion, setSeleccion] = useState<Boleta | null>(null);
  const [pendientes, setPendientes] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setBuscar(busqueda);
      setPagina(0);
    }, 350);
    return () => window.clearTimeout(t);
  }, [busqueda]);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      const r = await adminBoletasService.list({ estado, buscar, limite: POR_PAGINA, offset: pagina * POR_PAGINA });
      setDatos(r);
      setSeleccion((s) => (s ? r.items.find((b) => b.id === s.id) ?? s : s));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setCargando(false);
    }
  }, [estado, buscar, pagina]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const resumen = datos?.resumen;
  const filtros: { id: BoletaEstado | null; label: string; n?: number }[] = [
    { id: null, label: 'Todas' },
    { id: 'emitida', label: 'Aceptadas', n: resumen?.emitida },
    { id: 'error', label: 'Con error', n: resumen?.error },
    { id: 'pendiente', label: 'Pendientes', n: resumen?.pendiente },
    { id: 'rechazada', label: 'Rechazadas', n: resumen?.rechazada },
  ];

  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      {error ? <div className="account-alert account-alert--error">{error}</div> : null}

      {resumen && (resumen.error > 0 || resumen.sin_correo > 0 || resumen.pendiente > 0) ? (
        <div className="boletas-aviso">
          <span>
            {[
              resumen.error + resumen.pendiente > 0 ? `${resumen.error + resumen.pendiente} sin aceptar todavía` : '',
              resumen.sin_correo > 0 ? `${resumen.sin_correo} aceptadas sin correo enviado` : '',
            ]
              .filter(Boolean)
              .join(' · ')}
            . El sistema las reintenta solo cada mañana; también puedes hacerlo ahora.
          </span>
          <button
            type="button"
            className="btn btn--secondary"
            disabled={pendientes}
            onClick={async () => {
              setPendientes(true);
              try {
                const r = await adminBoletasService.emitirPendientes();
                if (r.apagado) toast.error('Las boletas están apagadas', 'Préndelas en Configuración.');
                else toast.success('Listo', `${r.emitidas} aceptadas, ${r.con_error} con error, de ${r.revisados} revisadas.`);
                await cargar();
                recargarConfig();
              } catch (e) {
                toast.error('No se pudo', e instanceof Error ? e.message : String(e));
              } finally {
                setPendientes(false);
              }
            }}
          >
            {pendientes ? 'Reintentando…' : 'Reintentar ahora'}
          </button>
        </div>
      ) : null}

      <NuevaFactura onHecho={() => void cargar()} />

      <div className="boletas-filtros">
        {filtros.map((f) => (
          <button
            key={f.label}
            type="button"
            className={`boletas-filtro${estado === f.id ? ' boletas-filtro--activo' : ''}`}
            onClick={() => {
              setEstado(f.id);
              setPagina(0);
            }}
          >
            {f.label}
            {f.n != null ? <span>{f.n}</span> : null}
          </button>
        ))}
      </div>

      <AdminSearchBar
        value={busqueda}
        onChange={setBusqueda}
        placeholder="Buscar por B001-123, F001-1, cliente, correo, DNI, RUC o id del pedido"
        label="Buscar boletas"
      />

      {seleccion ? (
        <DetalleBoleta
          boleta={seleccion}
          onCambio={(parcial) => {
            setSeleccion((s) => (s ? { ...s, ...parcial } : s));
            void cargar();
          }}
          onCerrar={() => setSeleccion(null)}
        />
      ) : null}

      {cargando && !datos ? (
        <SectionSkeleton />
      ) : (
        <>
          {datos && !datos.items.length ? (
            <div className="yape-vacio">
              {buscar || estado ? 'No hay boletas con ese filtro.' : 'Todavía no se emitió ninguna boleta. Salen solas cuando se entrega cada pedido pagado.'}
            </div>
          ) : (
            <div className="yape-tabla-envoltura">
              <table className="yape-tabla">
                <thead>
                  <tr>
                    <th>Comprobante</th>
                    <th>Cliente</th>
                    <th style={{ textAlign: 'right' }}>Total</th>
                    <th>SUNAT</th>
                    <th>Correo</th>
                  </tr>
                </thead>
                <tbody>
                  {(datos?.items ?? []).map((b) => (
                    <tr
                      key={b.id}
                      tabIndex={0}
                      onClick={() => setSeleccion(b)}
                      onKeyDown={(e) => e.key === 'Enter' && setSeleccion(b)}
                      className={seleccion?.id === b.id ? 'boletas-fila--activa' : undefined}
                    >
                      <td><Dos main={`${b.serie}-${b.numero}`} sub={`${esFactura(b.serie) ? 'Factura' : 'Boleta'} · ${b.issue_date ?? fechaHora(b.created_at)}`} /></td>
                      <td><Dos main={b.customer_name || '—'} sub={b.customer_email || 'Sin correo'} /></td>
                      <td style={{ textAlign: 'right' }} className="yape-num">{soles(b.total)}</td>
                      <td><StatusPill label={ESTADO[b.status].label} tone={ESTADO[b.status].tone} /></td>
                      <td>
                        {b.email_sent_at ? (
                          <StatusPill label="Enviado" tone="success" />
                        ) : b.status === 'emitida' ? (
                          <StatusPill label={b.email_error ? 'Falló' : 'Pendiente'} tone="warning" />
                        ) : (
                          <span className="yape-tenue">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {datos && (pagina > 0 || datos.items.length === POR_PAGINA) ? (
            <div className="btn-group" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn--ghost" disabled={pagina === 0 || cargando} onClick={() => setPagina((p) => p - 1)}>
                Anteriores
              </button>
              <button type="button" className="btn btn--ghost" disabled={datos.items.length < POR_PAGINA || cargando} onClick={() => setPagina((p) => p + 1)}>
                Siguientes
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

/* ——— Pestaña de configuración ——————————————————————— */
function Configuracion({ datos, onGuardado }: { datos: BoletasConfigResponse; onGuardado: (r: BoletasConfigResponse) => void }) {
  const [form, setForm] = useState<BoletasConfig>(datos.config);
  const [guardando, setGuardando] = useState(false);
  const [correoPrueba, setCorreoPrueba] = useState('');
  const [probando, setProbando] = useState(false);

  useEffect(() => setForm(datos.config), [datos.config]);

  const cambios = useMemo(() => {
    const c: Partial<BoletasConfig> = {};
    (Object.keys(form) as (keyof BoletasConfig)[]).forEach((k) => {
      if ((form[k] ?? '') !== (datos.config[k] ?? '')) (c as Record<string, unknown>)[k] = form[k];
    });
    return c;
  }, [form, datos.config]);
  const hayCambios = Object.keys(cambios).length > 0;

  const set = <K extends keyof BoletasConfig>(k: K, v: BoletasConfig[K]) => setForm((f) => ({ ...f, [k]: v }));

  const guardar = async () => {
    const avisos: string[] = [];
    if (cambios.ambiente === 'produccion') avisos.push('Pasar a producción: las boletas serán reales ante SUNAT.');
    if (cambios.activas === true && form.ambiente === 'produccion') avisos.push('Prender las boletas: cada pedido pagado y entregado generará una boleta real.');
    if (cambios.serie) avisos.push(`Cambiar la serie a ${cambios.serie}: la numeración de esa serie empieza en 1.`);
    if (cambios.serie_factura) avisos.push(`Cambiar la serie de facturas a ${cambios.serie_factura}: su numeración empieza en 1.`);
    if (cambios.facturas_activas === true) avisos.push('Prender las facturas: los clientes podrán pedirla con su RUC al comprar en la web.');
    if (cambios.ruc) avisos.push('Cambiar el RUC: el certificado y el usuario SOL tienen que ser de ese RUC.');
    if (avisos.length && !window.confirm(`${avisos.join('\n')}\n\n¿Guardar?`)) return;
    setGuardando(true);
    try {
      const r = await adminBoletasService.saveConfig(cambios);
      onGuardado(r);
      toast.success('Guardado', 'La configuración de boletas se aplica en menos de un minuto.');
    } catch (e) {
      toast.error('No se pudo guardar', e instanceof Error ? e.message : String(e));
    } finally {
      setGuardando(false);
    }
  };

  const s = datos.secretos;
  const cert = s.certificado;

  return (
    <div style={{ display: 'grid', gap: '20px' }}>
      <SectionCard
        title="Estado"
        description="Lo que necesita el sistema para emitir. Las claves no se ven ni se cambian aquí: están guardadas solo en el servidor."
      >
        <div className="boletas-reqs">
          <Requisito
            ok={datos.funcionando}
            titulo={datos.funcionando ? 'Emitiendo boletas' : 'No está emitiendo'}
            detalle={
              datos.funcionando
                ? `Cada pedido ${datos.config.momento === 'pago' ? 'pagado' : 'entregado'} genera su boleta en ${datos.config.ambiente === 'produccion' ? 'SUNAT (real)' : 'el ambiente de pruebas de SUNAT'}.`
                : !s.interruptor_servidor
                  ? 'Este servidor tiene las boletas bloqueadas (BOLETAS_ACTIVAS en Vercel).'
                  : !datos.config.activas
                    ? 'Están apagadas en esta configuración.'
                    : 'Falta algo de la lista de abajo.'
            }
          />
          {s.remoto ? (
            <Requisito
              ok
              titulo="Certificado y usuario SOL"
              detalle={`Los tiene el servidor de boletas (${s.remoto.replace(/^https?:\/\//, '')}); este le pide cada boleta.`}
            />
          ) : null}
          {s.remoto ? null : <Requisito
            ok={cert.puesto && !cert.error}
            titulo="Certificado digital"
            detalle={cert.error ? cert.error : cert.puesto ? `${cert.titular ?? ''}${cert.vence ? ` · vence el ${cert.vence}` : ''}` : 'Falta cargar el certificado en el servidor.'}
          />}
          {s.remoto ? null : <Requisito
            ok={s.usuario_sol || datos.config.ambiente === 'beta'}
            titulo="Usuario SOL"
            detalle={s.usuario_sol ? 'Puesto en el servidor.' : datos.config.ambiente === 'beta' ? 'No hace falta en pruebas.' : 'Falta el usuario y la clave SOL en el servidor.'}
          />}
          <Requisito
            ok={s.correo}
            titulo="Correo de salida"
            detalle={s.correo ? `Sale por ${s.correo_servidor}.` : 'Falta configurar el servidor de correo.'}
          />
        </div>
      </SectionCard>

      <SectionCard title="Emisión" description="Prender o apagar, a dónde se mandan y con qué serie.">
        <CheckboxField label="Emitir boletas de los pedidos" checked={form.activas} onChange={(e) => set('activas', e.target.checked)} />
        <CheckboxField
          label="Ofrecer factura con RUC al comprar en la web"
          checked={Boolean(form.facturas_activas)}
          onChange={(e) => set('facturas_activas', e.target.checked)}
        />
        <div className="boletas-grilla">
          <FieldGroup label="Ambiente de SUNAT" hint="Pruebas no tiene valor tributario; producción sí.">
            <SelectField
              value={form.ambiente}
              onChange={(e) => set('ambiente', e.target.value as BoletasConfig['ambiente'])}
              options={[
                { value: 'produccion', label: 'Producción (boletas reales)' },
                { value: 'beta', label: 'Pruebas (beta)' },
              ]}
            />
          </FieldGroup>
          <FieldGroup label="Cuándo sale la boleta" hint="Al entregar: si el pedido se cancela o falla, no sale boleta.">
            <SelectField
              value={form.momento ?? 'entrega'}
              onChange={(e) => set('momento', e.target.value as NonNullable<BoletasConfig['momento']>)}
              options={[
                { value: 'entrega', label: 'Al entregar el pedido' },
                { value: 'pago', label: 'Al confirmarse el pago' },
              ]}
            />
          </FieldGroup>
          <FieldGroup label="Serie" hint="B y 3 letras o números. Cada serie lleva su propia numeración.">
            <TextField value={form.serie} maxLength={4} onChange={(e) => set('serie', e.target.value.toUpperCase())} />
          </FieldGroup>
          <FieldGroup label="Serie de facturas" hint="F y 3 letras o números.">
            <TextField value={form.serie_factura ?? 'F001'} maxLength={4} onChange={(e) => set('serie_factura', e.target.value.toUpperCase())} />
          </FieldGroup>
          <FieldGroup label="Desde (hora de Lima)" hint="Los pedidos pagados antes de esta fecha no llevan boleta.">
            <TextField type="datetime-local" value={aLima(form.desde)} onChange={(e) => set('desde', deLima(e.target.value))} />
          </FieldGroup>
        </div>
      </SectionCard>

      <SectionCard title="Datos de la empresa" description="Salen en el XML que va a SUNAT y en el PDF que recibe el cliente.">
        <div className="boletas-grilla">
          <FieldGroup label="RUC"><TextField value={form.ruc} maxLength={11} inputMode="numeric" onChange={(e) => set('ruc', e.target.value.replace(/\D/g, ''))} /></FieldGroup>
          <FieldGroup label="Razón social"><TextField value={form.razon_social} onChange={(e) => set('razon_social', e.target.value)} /></FieldGroup>
          <FieldGroup label="Nombre comercial"><TextField value={form.nombre_comercial} onChange={(e) => set('nombre_comercial', e.target.value)} /></FieldGroup>
          <FieldGroup label="Dirección fiscal" style={{ gridColumn: '1 / -1' }}><TextField value={form.direccion} onChange={(e) => set('direccion', e.target.value)} /></FieldGroup>
          <FieldGroup label="Ubigeo"><TextField value={form.ubigeo} maxLength={6} inputMode="numeric" onChange={(e) => set('ubigeo', e.target.value.replace(/\D/g, ''))} /></FieldGroup>
          <FieldGroup label="Departamento"><TextField value={form.departamento} onChange={(e) => set('departamento', e.target.value.toUpperCase())} /></FieldGroup>
          <FieldGroup label="Provincia"><TextField value={form.provincia} onChange={(e) => set('provincia', e.target.value.toUpperCase())} /></FieldGroup>
          <FieldGroup label="Distrito"><TextField value={form.distrito} onChange={(e) => set('distrito', e.target.value.toUpperCase())} /></FieldGroup>
        </div>
      </SectionCard>

      <SectionCard title="Correo al cliente" description="Con qué nombre y dirección le llega la boleta.">
        <div className="boletas-grilla boletas-grilla--ancha">
          <FieldGroup label="Remitente" hint="El dominio tiene que estar verificado en el servicio de correo.">
            <TextField value={form.correo_remitente} onChange={(e) => set('correo_remitente', e.target.value)} />
          </FieldGroup>
          <FieldGroup label="Responder a (opcional)" hint="Si el cliente responde el correo, le llega a esta dirección.">
            <TextField type="email" value={form.correo_responder_a} onChange={(e) => set('correo_responder_a', e.target.value)} />
          </FieldGroup>
          <FieldGroup label="Nota en el PDF" style={{ gridColumn: '1 / -1' }}>
            <TextField value={form.nota_correo} onChange={(e) => set('nota_correo', e.target.value)} />
          </FieldGroup>
        </div>
      </SectionCard>

      <div className="boletas-guardar">
        <StatusPill label={guardando ? 'Guardando…' : hayCambios ? 'Cambios sin guardar' : 'Sin cambios'} tone={guardando ? 'info' : hayCambios ? 'warning' : 'success'} />
        {datos.updated_at ? <span className="yape-tenue">Último cambio: {fechaHora(datos.updated_at)}</span> : null}
        <div className="btn-group" style={{ marginLeft: 'auto' }}>
          <button type="button" className="btn btn--ghost" disabled={!hayCambios || guardando} onClick={() => setForm(datos.config)}>
            Descartar
          </button>
          <button type="button" className="btn btn--primary" disabled={!hayCambios || guardando} onClick={guardar}>
            {guardando ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>

      {datos.config.ambiente === 'beta' ? (
        <SectionCard title="Boleta de prueba" description="Manda una boleta de ejemplo al ambiente de pruebas de SUNAT y al correo que pongas. No toca pedidos.">
          <div className="boletas-reenvio">
            <FieldGroup label="Correo">
              <TextField type="email" value={correoPrueba} onChange={(e) => setCorreoPrueba(e.target.value)} placeholder="correo@ejemplo.com" />
            </FieldGroup>
            <button
              type="button"
              className="btn btn--secondary"
              disabled={probando || !correoPrueba.includes('@')}
              onClick={async () => {
                setProbando(true);
                try {
                  const r = await adminBoletasService.prueba(correoPrueba.trim());
                  if (r.sunat === 'aceptada' && !r.email_error) toast.success('Enviada', `${r.serie}-${r.numero} aceptada en pruebas y enviada.`);
                  else toast.error(`${r.serie}-${r.numero}`, r.email_error || r.sunat_descripcion);
                } catch (e) {
                  toast.error('No se pudo', e instanceof Error ? e.message : String(e));
                } finally {
                  setProbando(false);
                }
              }}
            >
              {probando ? 'Enviando…' : 'Mandar prueba'}
            </button>
          </div>
        </SectionCard>
      ) : null}
    </div>
  );
}

/* ——— Página ——————————————————————————————————————— */
export function BoletasAdminPage() {
  const [pestana, setPestana] = useState<Pestana>('boletas');
  const [config, setConfig] = useState<BoletasConfigResponse | null>(null);
  const [errorConfig, setErrorConfig] = useState<string | null>(null);

  const cargarConfig = useCallback(async () => {
    try {
      setConfig(await adminBoletasService.fetchConfig());
      setErrorConfig(null);
    } catch (e) {
      setErrorConfig(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void cargarConfig();
  }, [cargarConfig]);

  return (
    <AdminPageFrame
      title="Boletas y facturas electrónicas"
      description="Las boletas y facturas que ACME emite por sus cobros (envío, tarifa de servicio, comisión) en cada pedido pagado y entregado, directo a SUNAT, y se mandan al cliente por correo."
      breadcrumbs={[{ label: 'Admin', to: AppRoutes.portal.admin.root }, { label: 'Pagos', to: AppRoutes.portal.admin.payments }, { label: 'Boletas' }]}
      contextItems={
        config
          ? [
              { label: 'Estado', value: config.funcionando ? 'Emitiendo' : 'Detenidas', tone: config.funcionando ? 'success' : 'warning' },
              { label: 'SUNAT', value: config.config.ambiente === 'produccion' ? 'Producción' : 'Pruebas', tone: config.config.ambiente === 'produccion' ? 'info' : 'warning' },
              { label: 'Serie', value: config.config.serie },
            ]
          : []
      }
    >
      <AdminTabs
        tabs={[
          { id: 'boletas', label: 'Boletas' },
          { id: 'config', label: 'Configuración' },
        ]}
        activeTabId={pestana}
        onChange={(id) => setPestana(id as Pestana)}
      />
      {pestana === 'boletas' ? <ListaBoletas recargarConfig={cargarConfig} /> : null}
      {pestana === 'config' ? (
        errorConfig ? (
          <div className="account-alert account-alert--error">{errorConfig}</div>
        ) : config ? (
          <Configuracion datos={config} onGuardado={setConfig} />
        ) : (
          <SectionSkeleton />
        )
      ) : null}
    </AdminPageFrame>
  );
}
