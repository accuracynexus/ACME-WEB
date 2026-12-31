import { rucValido } from '../../../core/utils/ruc';

export interface DatosFacturaForm {
  ruc: string;
  razonSocial: string;
  direccion: string;
}

export const FACTURA_VACIA: DatosFacturaForm = { ruc: '', razonSocial: '', direccion: '' };

export function facturaCompleta(datos: DatosFacturaForm): boolean {
  return rucValido(datos.ruc) && datos.razonSocial.trim().length >= 3;
}

/** Boleta por defecto; con el check marcado, el pedido lleva factura a nombre de una empresa. */
export function FacturaCard({
  activa,
  datos,
  disabled,
  onActiva,
  onDatos,
}: {
  activa: boolean;
  datos: DatosFacturaForm;
  disabled: boolean;
  onActiva: (activa: boolean) => void;
  onDatos: (datos: DatosFacturaForm) => void;
}) {
  const rucMalo = datos.ruc.length === 11 && !rucValido(datos.ruc);
  return (
    <section className="account-card factura-card">
      <label className="factura-card__check">
        <input type="checkbox" checked={activa} disabled={disabled} onChange={(e) => onActiva(e.target.checked)} />
        <span>
          <strong>Quiero factura</strong>
          <small>Con RUC. Si no la marcas, te enviamos boleta.</small>
        </span>
      </label>
      {activa ? (
        <div className="factura-card__fields">
          <label className="account-field">
            <span className="account-label">RUC</span>
            <input
              className="account-input"
              value={datos.ruc}
              inputMode="numeric"
              maxLength={11}
              placeholder="20123456789"
              disabled={disabled}
              aria-invalid={rucMalo}
              onChange={(e) => onDatos({ ...datos, ruc: e.target.value.replace(/\D/g, '') })}
            />
            {rucMalo ? <small className="factura-card__error">Ese RUC no es válido. Revisa los números.</small> : null}
          </label>
          <label className="account-field">
            <span className="account-label">Razón social</span>
            <input
              className="account-input"
              value={datos.razonSocial}
              maxLength={200}
              autoComplete="organization"
              placeholder="Como figura en SUNAT"
              disabled={disabled}
              onChange={(e) => onDatos({ ...datos, razonSocial: e.target.value })}
            />
          </label>
          <label className="account-field">
            <span className="account-label">Dirección fiscal (opcional)</span>
            <input
              className="account-input"
              value={datos.direccion}
              maxLength={200}
              disabled={disabled}
              onChange={(e) => onDatos({ ...datos, direccion: e.target.value })}
            />
          </label>
          <p className="factura-card__note">
            La factura de ACME cubre el envío, la tarifa de servicio y los cargos de pago. La de los productos pídela al local.
          </p>
        </div>
      ) : null}
    </section>
  );
}
