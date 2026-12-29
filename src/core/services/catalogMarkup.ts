import { supabase } from '../../integrations/supabase/client';

/** La condicion en productos que ACME suma al precio del local (Admin > Cobros). */
export interface CatalogMarkup {
  rate: number;
  fixed: number;
  exempt: string[];
  rules: Array<{ merchant_id: string; rate: number | null; fixed: number | null }>;
}

export const NO_MARKUP: CatalogMarkup = { rate: 0, fixed: 0, exempt: [], rules: [] };

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

export function isExemptCategory(markup: CatalogMarkup, category: string) {
  return markup.exempt.some((name) => normalize(name) === normalize(category));
}

/**
 * Precio que ve el cliente. Igual que el servidor: las categorias exentas
 * (bebidas ACME) van sin condicion. [units] es 0 para un adicional, que no
 * lleva el monto fijo por unidad.
 */
export function shownPrice(markup: CatalogMarkup, amount: number, merchantId: string, exempt = false, units = 1) {
  if (exempt) return amount;
  const rule = markup.rules.find((item) => item.merchant_id === merchantId);
  const rate = rule?.rate ?? markup.rate;
  const fixed = rule?.fixed ?? markup.fixed;
  return Math.round((amount * (1 + rate) + fixed * units) * 100) / 100;
}

export async function fetchCatalogMarkup(): Promise<CatalogMarkup> {
  const { data, error } = await supabase.rpc('get_catalog_markup');
  // Sin la migracion 202612290006 se muestra el precio del local, como antes.
  return error || !data ? NO_MARKUP : { ...NO_MARKUP, ...(data as CatalogMarkup) };
}
