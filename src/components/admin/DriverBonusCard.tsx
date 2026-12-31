import { useEffect, useState } from 'react';
import { driverPayService, type DriverPay } from '../../core/services/driverPayService';

const REASONS = ['Lluvia', 'Granizada y helada', 'Festividad'];

/** Interruptor del bono por pedido para los repartidores. Solo administrador general. */
export function DriverBonusCard({ onChange }: { onChange?: (pay: DriverPay) => void }) {
  const [pay, setPay] = useState<DriverPay | null>(null);
  const [reason, setReason] = useState(REASONS[0]);
  const [percent, setPercent] = useState('65');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    driverPayService
      .get()
      .then((data) => {
        setPay(data);
        onChange?.(data);
        setPercent(String(Math.round(data.commission_rate * 100)));
        // Un motivo antiguo ("Granizada") ya no esta en la lista.
        if (REASONS.includes(data.bonus.reason)) setReason(data.bonus.reason);
      })
      .catch((loadError) => setError(loadError.message));
    // Solo al montar.
  }, []);

  const active = Boolean(pay?.bonus.active);
  const amount = pay?.bonus.amount ?? 3;

  const current = Math.round((pay?.commission_rate ?? 0.65) * 100);
  const next = Number(percent);
  const validPercent = percent.trim() !== '' && Number.isInteger(next) && next >= 0 && next <= 100;

  const savePercent = async () => {
    if (!window.confirm(`¿Cambiar la ganancia del repartidor de ${current}% a ${next}% del envío? Vale para los pedidos que se tomen desde ahora.`)) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await driverPayService.setCommission(next / 100);
      setPay(saved);
      onChange?.(saved);
    } catch (saveError: any) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async () => {
    const question = active
      ? '¿Apagar el bono? Los pedidos ya tomados lo conservan.'
      : `¿Activar el bono de S/ ${amount} por pedido (${reason})? El cliente pagará un recargo de S/ ${(amount + 0.5).toFixed(2)}.`;
    if (!window.confirm(question)) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await driverPayService.setBonus(!active, active ? '' : reason);
      setPay(saved);
      onChange?.(saved);
    } catch (saveError: any) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={`bonus-card ${active ? 'is-on' : ''}`}>
      <span className="bonus-card__icon" aria-hidden="true">🛵</span>
      <div className="bonus-card__text">
        <strong>{active ? `Bono activado · S/ ${amount} por pedido` : 'Bono para repartidores apagado'}</strong>
        <span className={error ? 'bonus-card__error' : undefined}>
          {error ??
            (active
              ? `Motivo: ${pay?.bonus.reason || 'sin indicar'}. Ganan el ${current}% del envío más el bono. El cliente paga S/ ${(amount + 0.5).toFixed(2)} de recargo.`
              : `Los repartidores ganan el ${current}% del envío.`)}
        </span>
      </div>

      <div className="bonus-card__controls">
        <div className="bonus-card__group">
          <label htmlFor="driver-percent">Ganancia del repartidor</label>
          <div className="bonus-card__row">
            <div className="bonus-card__field">
              <input id="driver-percent" type="number" min={0} max={100} step={1} value={percent} onChange={(event) => setPercent(event.target.value)} />
              <span>% del envío</span>
            </div>
            <button type="button" className="bonus-card__btn" disabled={!pay || saving || !validPercent || next === current} onClick={() => void savePercent()}>
              Guardar
            </button>
          </div>
        </div>

        <div className="bonus-card__group">
          <label htmlFor="bonus-reason">{active ? 'Bono en curso' : 'Motivo del bono'}</label>
          <div className="bonus-card__row">
            {active ? null : (
              <select id="bonus-reason" value={reason} onChange={(event) => setReason(event.target.value)}>
                {REASONS.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            )}
            <button type="button" className={`bonus-card__btn ${active ? 'is-stop' : 'is-primary'}`} disabled={!pay || saving} onClick={() => void toggle()}>
              {saving ? 'Guardando…' : active ? 'Desactivar bono' : 'Activar bono'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
