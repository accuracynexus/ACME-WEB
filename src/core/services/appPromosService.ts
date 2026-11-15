import { supabase } from '../../integrations/supabase/client';

/**
 * Tarjetas de promocion del inicio de la app cliente (`app_home_promos`).
 *
 * Las edita el admin del sistema y la app las lee tal cual. Escribir lo
 * protege la base (RLS: solo `private.is_admin()`), no esta pantalla: aqui el
 * permiso solo decide si se muestra el modulo.
 */
export interface AppPromo {
  id: string;
  fecha_label: string;
  titulo: string;
  detalle: string;
  color_inicio: string;
  color_fin: string;
  acento: string;
  cenefa: string | null;
  figura: string | null;
  altura_figura: number;
  orden: number;
  activo: boolean;
  desde: string | null;
  hasta: string | null;
}

export type AppPromoForm = Omit<AppPromo, 'id' | 'orden'>;

/** Arte que ya viene dentro de la app y de la web. `asset:<clave>` en la base. */
export const PROMO_ART: Array<{ key: string; label: string; kind: 'cenefa' | 'figura' }> = [
  { key: 'halloween_goteo', label: 'Halloween · goteo', kind: 'cenefa' },
  { key: 'criollo_ondas', label: 'Criolla · ondas', kind: 'cenefa' },
  { key: 'santos_guirnalda', label: 'Todos los Santos · guirnalda', kind: 'cenefa' },
  { key: 'halloween_hero', label: 'Halloween · calabaza', kind: 'figura' },
  { key: 'criollo_hero', label: 'Criolla · plato', kind: 'figura' },
  { key: 'santos_hero', label: 'Todos los Santos · tanta wawa', kind: 'figura' },
];

/** URL con la que se dibuja una referencia de arte, o null si no hay. */
export function resolvePromoArt(ref: string | null | undefined): string | null {
  if (!ref) return null;
  if (ref.startsWith('asset:')) return `/promos/${ref.slice('asset:'.length)}.png`;
  return ref;
}

export function createEmptyPromoForm(): AppPromoForm {
  return {
    fecha_label: '',
    titulo: '',
    detalle: '',
    color_inicio: '#7B2FF7',
    color_fin: '#3B0A63',
    acento: '#FF9D2E',
    cenefa: null,
    figura: null,
    altura_figura: 164,
    activo: true,
    desde: null,
    hasta: null,
  };
}

const HEX = /^#[0-9A-Fa-f]{6}$/;

/** Primer problema del formulario, en lenguaje del admin; null si esta bien. */
export function validatePromoForm(form: AppPromoForm): string | null {
  if (!form.fecha_label.trim()) return 'Escribe la fecha de la insignia (por ejemplo "31 OCT").';
  if (form.fecha_label.trim().length > 20) return 'La insignia admite hasta 20 caracteres.';
  if (!form.titulo.trim()) return 'Escribe el titulo.';
  if (form.titulo.trim().length > 60) return 'El titulo admite hasta 60 caracteres.';
  if (form.detalle.length > 140) return 'El detalle admite hasta 140 caracteres.';
  for (const color of [form.color_inicio, form.color_fin, form.acento]) {
    if (!HEX.test(color)) return 'Los colores deben ser del tipo #RRGGBB.';
  }
  if (form.desde && form.hasta && form.desde > form.hasta) return 'La fecha "hasta" no puede ser antes que "desde".';
  return null;
}

function clean(form: AppPromoForm) {
  return {
    fecha_label: form.fecha_label.trim(),
    titulo: form.titulo.trim(),
    detalle: form.detalle.trim(),
    color_inicio: form.color_inicio,
    color_fin: form.color_fin,
    acento: form.acento,
    cenefa: form.cenefa || null,
    figura: form.figura || null,
    altura_figura: Math.round(form.altura_figura),
    activo: form.activo,
    desde: form.desde || null,
    hasta: form.hasta || null,
  };
}

export const appPromosService = {
  list: async () => {
    const { data, error } = await supabase
      .from('app_home_promos')
      .select('*')
      .order('orden', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) return { data: null as AppPromo[] | null, error };
    return { data: (data ?? []) as AppPromo[], error: null };
  },

  create: async (form: AppPromoForm, orden: number) => {
    const { error } = await supabase.from('app_home_promos').insert({ ...clean(form), orden });
    return { error };
  },

  update: async (id: string, form: AppPromoForm) => {
    const { data, error } = await supabase.from('app_home_promos').update(clean(form)).eq('id', id).select('id');
    // RLS no da error cuando no deja escribir: simplemente no toca ninguna fila.
    if (!error && (data ?? []).length === 0) {
      return { error: new Error('No tienes permiso para editar las promociones de la app.') };
    }
    return { error };
  },

  setActive: async (id: string, activo: boolean) => {
    const { data, error } = await supabase.from('app_home_promos').update({ activo }).eq('id', id).select('id');
    if (!error && (data ?? []).length === 0) return { error: new Error('No tienes permiso para editar las promociones de la app.') };
    return { error };
  },

  /** Intercambia el orden de dos tarjetas contiguas. */
  swapOrder: async (a: AppPromo, b: AppPromo) => {
    // Si estan empatadas no hay nada que intercambiar: se reasignan por posicion.
    const ordenA = a.orden === b.orden ? b.orden + 1 : b.orden;
    const first = await supabase.from('app_home_promos').update({ orden: ordenA }).eq('id', a.id).select('id');
    if (first.error) return { error: first.error };
    const second = await supabase.from('app_home_promos').update({ orden: a.orden }).eq('id', b.id).select('id');
    return { error: second.error };
  },

  remove: async (id: string) => {
    const { data, error } = await supabase.from('app_home_promos').delete().eq('id', id).select('id');
    if (!error && (data ?? []).length === 0) return { error: new Error('No tienes permiso para borrar promociones de la app.') };
    return { error };
  },

  /** Sube una imagen al bucket `app-promos` y devuelve su URL publica. */
  uploadArt: async (file: File) => {
    if (!['image/png', 'image/webp', 'image/jpeg'].includes(file.type)) {
      return { url: null as string | null, error: new Error('Usa una imagen PNG, WebP o JPG.') };
    }
    if (file.size > 2 * 1024 * 1024) {
      return { url: null as string | null, error: new Error('La imagen pesa mas de 2 MB.') };
    }
    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabase.storage.from('app-promos').upload(path, file, {
      contentType: file.type,
      cacheControl: '31536000',
    });
    if (error) return { url: null as string | null, error };
    const { data } = supabase.storage.from('app-promos').getPublicUrl(path);
    return { url: data.publicUrl, error: null };
  },
};
