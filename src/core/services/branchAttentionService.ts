// La atencion de una sucursal es una sola pregunta ("¿recibe pedidos ahora?")
// repartida en cuatro columnas. Aqui se leen y escriben juntas para que no se
// contradigan: la app exige que todas esten en verde.
import { supabase } from '../../integrations/supabase/client';

export type AttentionState = 'open' | 'paused' | 'closed';

export interface AttentionFields {
  accepts_orders: boolean;
  is_open: boolean;
  accepting_orders: boolean;
  status_code: string;
}

export interface BranchAttention {
  id: string;
  name: string;
  state: AttentionState;
  pause_reason: string;
  /** Sucursal nueva que ACME todavia no aprueba: el negocio no puede abrirla. */
  pending_approval: boolean;
  /** Abierta a mano, pero fuera del horario de hoy: el cliente la ve cerrada. */
  outside_hours: boolean;
}

export const PENDING_APPROVAL = 'onboarding_pending';

export function attentionState(fields: AttentionFields): AttentionState {
  if (!fields.is_open || fields.status_code === 'closed') return 'closed';
  if (!fields.accepting_orders || !fields.accepts_orders || fields.status_code !== 'open') return 'paused';
  return 'open';
}

export function attentionFields(state: AttentionState) {
  return {
    is_open: state !== 'closed',
    accepting_orders: state === 'open',
    status_code: state,
  };
}

/** Misma regla que la app: sin horario cargado no se asume cerrado. */
function outsideHours(hours: any[], now = new Date()) {
  const today = hours.find((hour) => hour.day_of_week === now.getDay());
  if (!today) return false;
  if (today.is_closed) return true;
  const minutes = (value: string | null) => {
    const [h, m] = String(value ?? '').split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
  };
  const opens = minutes(today.open_time);
  const closes = minutes(today.close_time);
  if (opens === null || closes === null) return false;
  const current = now.getHours() * 60 + now.getMinutes();
  // Horario que cruza medianoche.
  if (closes <= opens) return current < opens && current >= closes;
  return current < opens || current >= closes;
}

export const branchAttentionService = {
  async list(merchantId: string, branchId?: string) {
    let query = supabase
      .from('merchant_branches')
      .select(
        'id, name, accepts_orders, branch_status:merchant_branch_status(is_open, accepting_orders, status_code, pause_reason), hours:merchant_branch_hours(day_of_week, open_time, close_time, is_closed)'
      )
      .eq('merchant_id', merchantId)
      .order('name', { ascending: true });
    if (branchId) query = query.eq('id', branchId);

    const { data, error } = await query;
    if (error) return { data: null, error };

    const rows: BranchAttention[] = ((data ?? []) as any[]).map((row) => {
      const status = Array.isArray(row.branch_status) ? row.branch_status[0] : row.branch_status;
      return {
        id: row.id,
        name: row.name ?? 'Sucursal',
        state: attentionState({
          accepts_orders: Boolean(row.accepts_orders ?? true),
          is_open: Boolean(status?.is_open ?? true),
          accepting_orders: Boolean(status?.accepting_orders ?? true),
          status_code: status?.status_code || 'open',
        }),
        pause_reason: status?.pause_reason ?? '',
        pending_approval: status?.status_code === PENDING_APPROVAL,
        outside_hours: outsideHours(row.hours ?? []),
      };
    });
    return { data: rows, error: null };
  },

  async set(branchId: string, state: AttentionState, reason: string) {
    const payload = {
      ...attentionFields(state),
      pause_reason: state === 'paused' ? reason.trim() || null : null,
    };

    const updated = await supabase.from('merchant_branch_status').update(payload).eq('branch_id', branchId).select('branch_id');
    if (updated.error) return { error: updated.error };
    if (!updated.data?.length) {
      const inserted = await supabase.from('merchant_branch_status').insert({ branch_id: branchId, ...payload }).select('branch_id');
      if (inserted.error) return { error: inserted.error };
    }

    // Al abrir tambien hay que devolver el permiso general, si estaba apagado.
    if (state === 'open') {
      const branch = await supabase.from('merchant_branches').select('accepts_orders').eq('id', branchId).maybeSingle();
      if (branch.error) return { error: branch.error };
      if (branch.data && !branch.data.accepts_orders) {
        const enabled = await supabase.from('merchant_branches').update({ accepts_orders: true }).eq('id', branchId).select('id');
        if (enabled.error) return { error: enabled.error };
        if (!enabled.data?.length) return { error: new Error('No tienes permiso para reactivar los pedidos de esta sucursal.') };
      }
    }

    return { error: null };
  },
};
