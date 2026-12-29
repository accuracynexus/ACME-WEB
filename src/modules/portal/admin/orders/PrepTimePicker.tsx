import './OrderFlowUi.css';

const PREP_OPTIONS = [10, 15, 20, 30, 45, 60];

/** Al aceptar, el local dice en cuanto estara listo y arranca la busqueda de repartidor. */
export function PrepTimePicker({ busy, onPick, onCancel }: { busy?: boolean; onPick: (minutes: number) => void; onCancel: () => void }) {
  return (
    <div className="prep-time" role="group" aria-label="Tiempo de preparacion">
      <strong>¿En cuántos minutos estará listo?</strong>
      <div className="prep-time__options">
        {PREP_OPTIONS.map((minutes) => (
          <button key={minutes} type="button" disabled={busy} onClick={() => onPick(minutes)}>
            {minutes} min
          </button>
        ))}
      </div>
      <button type="button" className="prep-time__cancel" disabled={busy} onClick={onCancel}>
        Volver
      </button>
    </div>
  );
}
