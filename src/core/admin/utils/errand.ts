// Recojos (encargos): llevar un paquete de un punto a otro. No hay productos ni
// cocina, asi que el panel los presenta y los hace avanzar distinto.

// Sucursal de servicio "ACME Recojos": la crea
// ACME-CLIENT/sql/2026-10-10_recojos_comercio.sql y el backend la usa al crear
// el pedido (ERRAND_BRANCH_ID).
const ERRAND_BRANCH_ID = '00000000-ac3e-4ec0-0000-000000000002';

export function isErrandBranch(branchId: string | null | undefined) {
  return String(branchId ?? '') === ERRAND_BRANCH_ID;
}

// La app del cliente deja confirmar el mapa antes de tener la direccion escrita
// y manda el texto de espera. El punto (lat/lng) si es bueno.
export function writtenAddress(address: string | null | undefined) {
  const text = String(address ?? '').trim();
  return text.toLowerCase().startsWith('buscando direcci') ? '' : text;
}

export function mapsUrl(lat: string | number | null | undefined, lng: string | number | null | undefined) {
  if (lat == null || lng == null || lat === '' || lng === '') return null;
  return `https://www.google.com/maps?q=${lat},${lng}`;
}
