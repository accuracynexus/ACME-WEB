import { supabase } from '../../integrations/supabase/client';

export interface DriverPay {
  commission_rate: number;
  bonus: { active: boolean; amount: number; reason: string; changed_at?: string };
}

const MISSING_SQL = 'Falta aplicar el SQL de comision y bono (202612290005) en Supabase.';

function unwrap(result: { data: unknown; error: { message: string } | null }): DriverPay {
  if (result.error) {
    throw new Error(/schema cache|could not find/i.test(result.error.message) ? MISSING_SQL : result.error.message);
  }
  return result.data as DriverPay;
}

export const driverPayService = {
  get: async () => unwrap(await supabase.rpc('get_driver_pay')),
  setBonus: async (active: boolean, reason: string) => unwrap(await supabase.rpc('set_driver_bonus', { p_active: active, p_reason: reason })),
};
