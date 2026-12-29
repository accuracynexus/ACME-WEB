import { useEffect, useState } from 'react';
import { driverPayService, type DriverPay } from '../../core/services/driverPayService';

const REASONS = ['Lluvia', 'Granizada', 'Festividad'];

/** Interruptor del bono por pedido para los repartidores. Solo administrador general. */
export function DriverBonusCard({ onChange }: { onChange?: (pay: DriverPay) => void }) {
  const [pay, setPay] = useState<DriverPay | null>(null);
  const [reason, setReason] = useState(REASONS[0]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    driverPayService
      .get()
      .then((data) => {
        setPay(data);
        onChange?.(data);
        if (data.bonus.reason) setReason(data.bonus.reason);
      })
      .catch((loadError) => setError(loadError.message));
    // Solo al montar.
  }, []);

  const active = Boolean(pay?.bonus.active);
  const amount = pay?.bonus.amount ?? 3;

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
    <div className={`bonus-card ${active ? 'is-on' : ''}`}>
      <div className="bonus-card__text">
        <strong>{active ? `Bono activado · S/ ${amount} por pedido` : 'Bono para repartidores apagado'}</strong>
        <span>
          {error ??
            (active
              ? `Motivo: ${pay?.bonus.reason || 'sin indicar'}. Los repartidores ganan el ${Math.round((pay?.commission_rate ?? 0.65) * 100)}% del envío más el bono. El cliente paga S/ ${(amount + 0.5).toFixed(2)} de recargo.`
              : `Los repartidores ganan el ${Math.round((pay?.commission_rate ?? 0.65) * 100)}% del envío.`)}
        </span>
      </div>
      {active ? null : (
        <select value={reason} onChange={(event) => setReason(event.target.value)} aria-label="Motivo del bono">
          {REASONS.map((item) => (
            <option key={item}>{item}</option>
          ))}
        </select>
      )}
      <button type="button" className={`btn btn--sm ${active ? 'btn--secondary' : 'btn--primary'}`} disabled={!pay || saving} onClick={() => void toggle()}>
        {saving ? 'Guardando…' : active ? 'Desactivar bono' : 'Activar bono'}
      </button>
    </div>
  );
}
