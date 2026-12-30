import './OrderFlowUi.css';

const PREP_OPTIONS = [10, 15, 20, 30, 45, 60];

/** Al aceptar, el local dice en cuanto estara listo y arranca la busqueda de repartidor. */
export function PrepTimePicker({
  busy,
  onPick,
  onCancel,
  title = '¿En cuántos minutos estará listo?',
  hint,
  error,
}: {
  busy?: boolean;
  onPick: (minutes: number) => void;
  /** Sin esto no hay "Volver": la pregunta queda fija. */
  onCancel?: () => void;
  title?: string;
  hint?: string;
  error?: string | null;
}) {
  return (
    <div className="prep-time" role="group" aria-label="Tiempo de preparacion">
      <strong>{title}</strong>
      {hint ? <span className="prep-time__hint">{hint}</span> : null}
      <div className="prep-time__options">
        {PREP_OPTIONS.map((minutes) => (
          <button key={minutes} type="button" disabled={busy} onClick={() => onPick(minutes)}>
            {minutes} min
          </button>
        ))}
      </div>
      {busy ? <span className="prep-time__hint" role="status">Guardando…</span> : null}
      {error && !busy ? <span className="prep-time__error" role="alert">{error}</span> : null}
      {onCancel ? (
        <button type="button" className="prep-time__cancel" disabled={busy} onClick={onCancel}>
          Volver
        </button>
      ) : null}
    </div>
  );
}
