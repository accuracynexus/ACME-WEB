import { ReactNode, useContext, useEffect, useState } from 'react';
import { PortalContext } from '../../modules/auth/session/PortalContext';
import { hasPlatformRole } from '../../core/auth/portalAccess';
import { AttentionState, BranchAttention, branchAttentionService } from '../../core/services/branchAttentionService';
import { toast } from '../../core/utils/toast';
import { TextField } from '../ui/TextField';
import { ModuleIcon } from './ModuleIcon';

const OPTIONS: { state: AttentionState; label: string; icon: string; color: string }[] = [
  { state: 'open', label: 'Abierta', icon: 'check-circle', color: 'var(--acme-green)' },
  { state: 'paused', label: 'Pausada', icon: 'clock', color: 'var(--acme-orange)' },
  { state: 'closed', label: 'Cerrada', icon: 'shop', color: 'var(--acme-red)' },
];

export const ATTENTION_HELP: Record<AttentionState, string> = {
  open: 'Recibe pedidos dentro de su horario.',
  paused: 'No recibe pedidos por ahora. El cliente ve el motivo.',
  closed: 'Cerrada hasta que la vuelvas a abrir.',
};

export function AttentionSwitch({
  value,
  onChange,
  disabled,
}: {
  value: AttentionState;
  onChange: (next: AttentionState) => void;
  disabled?: boolean;
}) {
  return (
    <div className="admin-tabs" role="radiogroup" aria-label="Atención de la sucursal">
      {OPTIONS.map((option) => {
        const active = option.state === value;
        return (
          <button
            key={option.state}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => !active && onChange(option.state)}
            className="admin-tabs__tab"
            style={active ? { background: option.color, color: '#fff' } : undefined}
          >
            <ModuleIcon icon={option.icon} size={16} />
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** Franja con el color del estado. La comparten el Resumen y la ficha de sucursal. */
export function AttentionCard({
  state,
  title,
  note,
  disabled,
  onChange,
  children,
}: {
  state: AttentionState;
  title: string;
  note: string;
  disabled?: boolean;
  onChange: (next: AttentionState) => void;
  children?: ReactNode;
}) {
  return (
    <div className={`attention-row attention-row--${state}`}>
      <div className="attention-row__main">
        <span className="attention-row__dot" aria-hidden="true" />
        <div className="attention-row__text">
          <strong>{title}</strong>
          <span>{note}</span>
        </div>
        <AttentionSwitch value={state} disabled={disabled} onChange={onChange} />
      </div>
      {children}
    </div>
  );
}

function AttentionRow({
  branch,
  locked,
  onSave,
}: {
  branch: BranchAttention;
  locked: boolean;
  onSave: (state: AttentionState, reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState(branch.pause_reason);
  const [saving, setSaving] = useState(false);
  useEffect(() => setReason(branch.pause_reason), [branch.pause_reason]);

  const save = async (state: AttentionState) => {
    setSaving(true);
    await onSave(state, reason);
    setSaving(false);
  };

  const note = branch.pending_approval
    ? 'Pendiente de aprobación por ACME.'
    : branch.state === 'open' && branch.outside_hours
      ? 'Fuera de horario: ahora el cliente la ve cerrada.'
      : ATTENTION_HELP[branch.state];

  return (
    <AttentionCard state={branch.state} title={branch.name} note={saving ? 'Guardando...' : note} disabled={locked || saving} onChange={save}>
      {branch.state === 'paused' && !locked && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ flex: '1 1 220px' }}>
            <TextField value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Motivo que verá el cliente (opcional)" aria-label="Motivo de la pausa" />
          </div>
          <button type="button" className="btn btn--secondary btn--sm" disabled={saving || reason === branch.pause_reason} onClick={() => save('paused')}>
            Guardar motivo
          </button>
        </div>
      )}
    </AttentionCard>
  );
}

/** Acceso rapido: cada cambio se guarda al instante. */
export function BranchAttentionPanel({ merchantId, branchId }: { merchantId: string; branchId?: string }) {
  const portal = useContext(PortalContext);
  const isPlatformAdmin = hasPlatformRole(portal.roleAssignments, portal.profile);
  const [branches, setBranches] = useState<BranchAttention[] | null>(null);

  const load = async () => {
    const result = await branchAttentionService.list(merchantId, branchId);
    if (result.error) toast.error('Error', result.error.message);
    setBranches(result.data ?? []);
  };

  useEffect(() => {
    setBranches(null);
    load();
  }, [merchantId, branchId]);

  if (!branches?.length) return null;

  const save = async (branch: BranchAttention, state: AttentionState, reason: string) => {
    const result = await branchAttentionService.set(branch.id, state, reason);
    if (result.error) toast.error('Error', result.error.message);
    else toast.success('Atención actualizada', `${branch.name}: ${OPTIONS.find((option) => option.state === state)!.label}`);
    await load();
  };

  return (
    <div style={{ display: 'grid', gap: '8px' }} aria-label="Atención de las sucursales">
      {branches.map((branch) => (
        <AttentionRow
          key={branch.id}
          branch={branch}
          locked={branch.pending_approval && !isPlatformAdmin}
          onSave={(state, reason) => save(branch, state, reason)}
        />
      ))}
    </div>
  );
}
