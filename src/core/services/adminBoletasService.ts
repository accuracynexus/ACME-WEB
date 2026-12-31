import { supabase } from '../../integrations/supabase/client';

// Mismo backend de pagos y cobros: lee y guarda con su clave de servicio
// despues de comprobar que quien entra es admin de plataforma.
const DEFAULT_API_URL = 'https://acme-pagos-api-gicpaccori-5337s-projects.vercel.app';
const API_BASE_URL = String(import.meta.env.VITE_ACME_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');

export type BoletaEstado = 'emitida' | 'pendiente' | 'error' | 'rechazada' | 'anulada';
export type BoletaArchivo = 'pdf' | 'xml' | 'cdr';

export interface BoletasConfig {
  activas: boolean;
  ambiente: 'beta' | 'produccion';
  serie: string;
  /** Los clientes pueden pedir factura con su RUC al comprar. */
  facturas_activas?: boolean;
  serie_factura?: string;
  desde: string | null;
  /** entrega: al entregar el pedido (fin del flujo); pago: al confirmarse el pago. */
  momento?: 'entrega' | 'pago';
  ruc: string;
  razon_social: string;
  nombre_comercial: string;
  direccion: string;
  ubigeo: string;
  departamento: string;
  provincia: string;
  distrito: string;
  correo_remitente: string;
  correo_responder_a: string;
  nota_correo: string;
}

export interface BoletasSecretos {
  interruptor_servidor: boolean;
  certificado: { puesto: boolean; titular?: string; vence?: string; error?: string };
  usuario_sol: boolean;
  correo: boolean;
  correo_servidor: string;
  /** Si no esta vacio, este servidor le pide las boletas a ese otro, que tiene el certificado. */
  remoto?: string;
}

export interface BoletasConfigResponse {
  config: BoletasConfig;
  guardada: boolean;
  updated_at: string | null;
  updated_by: string | null;
  secretos: BoletasSecretos;
  funcionando: boolean;
}

export interface BoletaLinea {
  key: string;
  codigo: string;
  descripcion: string;
  precio: number;
  valor: number;
  igv: number;
}

export interface Boleta {
  id: string;
  order_id: string;
  serie: string;
  numero: number;
  status: BoletaEstado;
  issue_date: string | null;
  total: number | null;
  total_gravada: number | null;
  total_igv: number | null;
  customer_name: string | null;
  customer_doc_type: string | null;
  customer_doc_number: string | null;
  customer_email: string | null;
  sunat_code: number | null;
  sunat_description: string | null;
  error: string | null;
  attempts: number;
  email_sent_at: string | null;
  email_error: string | null;
  emitted_at: string | null;
  created_at: string;
  items: BoletaLinea[] | null;
}

export interface BoletasLista {
  items: Boleta[];
  resumen: Record<BoletaEstado | 'sin_correo', number>;
}

async function token(): Promise<string> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('Tu sesion vencio. Vuelve a entrar.');
  return session.access_token;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE_URL}/api/admin/boletas${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${await token()}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  const raw = await response.text();
  let data: unknown = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    if (response.status === 404 && !data) {
      throw new Error('El servidor de pagos todavia no tiene la seccion de boletas. Hay que actualizarlo.');
    }
    const detail = (data as { detail?: unknown } | null)?.detail;
    throw new Error(
      typeof detail === 'string'
        ? detail
        : Array.isArray(detail)
          ? detail.map((d) => (d as { msg?: string })?.msg).join(', ')
          : `Error HTTP ${response.status}`,
    );
  }
  return data as T;
}

export const adminBoletasService = {
  fetchConfig(): Promise<BoletasConfigResponse> {
    return call('/config');
  },
  saveConfig(config: Partial<BoletasConfig>): Promise<BoletasConfigResponse> {
    return call('/config', { method: 'PUT', body: JSON.stringify({ config }) });
  },
  list(params: { estado?: BoletaEstado | null; buscar?: string; limite?: number; offset?: number }): Promise<BoletasLista> {
    const q = new URLSearchParams();
    if (params.estado) q.set('estado', params.estado);
    if (params.buscar?.trim()) q.set('buscar', params.buscar.trim());
    q.set('limite', String(params.limite ?? 50));
    q.set('offset', String(params.offset ?? 0));
    return call(`?${q.toString()}`);
  },
  emitir(orderId: string): Promise<Partial<Boleta> & { status: BoletaEstado }> {
    return call(`/${orderId}/emitir`, { method: 'POST', body: JSON.stringify({}) });
  },
  /** Factura para un pedido sin comprobante. 'programada': saldra al entregarse. */
  pedirFactura(datos: {
    pedido: string;
    ruc: string;
    razon_social: string;
    direccion?: string;
  }): Promise<Omit<Partial<Boleta>, 'status'> & { order_id: string; status: BoletaEstado | 'programada' }> {
    return call('/factura', { method: 'POST', body: JSON.stringify(datos) });
  },
  emitirPendientes(): Promise<{ revisados: number; emitidas: number; con_error: number; omitidos: number; apagado?: boolean }> {
    return call('/emitir-pendientes', { method: 'POST', body: JSON.stringify({}) });
  },
  reenviar(orderId: string, para?: string): Promise<{ enviado_a: string }> {
    return call(`/${orderId}/reenviar`, { method: 'POST', body: JSON.stringify({ para: para?.trim() || null }) });
  },
  prueba(para: string): Promise<{ serie: string; numero: number; sunat: string; sunat_descripcion: string; email_error?: string | null }> {
    return call('/prueba', { method: 'POST', body: JSON.stringify({ para }) });
  },
  async descargar(orderId: string, tipo: BoletaArchivo, nombre: string): Promise<void> {
    const response = await fetch(`${API_BASE_URL}/api/admin/boletas/${orderId}/archivo/${tipo}`, {
      headers: { Authorization: `Bearer ${await token()}` },
    });
    if (!response.ok) {
      let detail = `Error HTTP ${response.status}`;
      try {
        const data = await response.json();
        if (typeof data?.detail === 'string') detail = data.detail;
      } catch {
        /* sin cuerpo */
      }
      throw new Error(detail);
    }
    const url = URL.createObjectURL(await response.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  },
};
