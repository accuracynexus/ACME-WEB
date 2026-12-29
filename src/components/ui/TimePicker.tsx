import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
const PANEL_WIDTH = 236;
const PANEL_HEIGHT = 292;

const pad = (n: number) => String(n).padStart(2, '0');

/** "22:30:00" -> partes en formato de 12 horas. */
function split(value: string) {
  const [h, m] = value.split(':').map(Number);
  const hours = Number.isFinite(h) ? h : 0;
  return { hour: hours % 12 || 12, minute: Number.isFinite(m) ? m : 0, pm: hours >= 12 };
}

function join(hour: number, minute: number, pm: boolean) {
  return `${pad((hour % 12) + (pm ? 12 : 0))}:${pad(minute)}:00`;
}

/** Selector de hora con clics. Recibe y devuelve "HH:MM:SS" (24 horas). */
export function TimePicker({
  value,
  onChange,
  disabled,
  label,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  label: string;
}) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const open = position !== null;
  const { hour, minute, pm } = split(value);
  // Un horario guardado como 21:59 debe seguir viendose y poder elegirse.
  const minutes = MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort((a, b) => a - b);

  const toggle = () => {
    if (open) return setPosition(null);
    const rect = buttonRef.current!.getBoundingClientRect();
    const below = rect.bottom + 6;
    setPosition({
      top: below + PANEL_HEIGHT > window.innerHeight ? Math.max(8, rect.top - PANEL_HEIGHT - 6) : below,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - PANEL_WIDTH - 8)),
    });
  };

  // Al abrir, cada columna muestra lo ya elegido.
  useLayoutEffect(() => {
    if (!open) return;
    panelRef.current?.querySelectorAll<HTMLElement>('[aria-selected="true"]').forEach((item) => {
      const column = item.parentElement!;
      column.scrollTop = item.offsetTop - column.clientHeight / 2 + item.offsetHeight / 2;
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setPosition(null);
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !buttonRef.current?.contains(target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('scroll', outside, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const column = <T,>(items: T[], selected: T, text: (item: T) => string, pick: (item: T) => void) => (
    <div role="listbox" style={{ position: 'relative', overflowY: 'auto', height: '232px', display: 'grid', gap: '2px', alignContent: 'start', scrollbarWidth: 'thin' }}>
      {items.map((item) => (
        <button
          key={text(item)}
          type="button"
          role="option"
          aria-selected={item === selected}
          onClick={() => pick(item)}
          style={{
            border: 'none',
            borderRadius: '8px',
            padding: '8px 0',
            cursor: 'pointer',
            fontSize: '14px',
            fontWeight: item === selected ? 800 : 500,
            background: item === selected ? 'var(--acme-purple)' : 'transparent',
            color: item === selected ? 'white' : 'var(--acme-text)',
          }}
        >
          {text(item)}
        </button>
      ))}
    </div>
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        onClick={toggle}
        aria-label={`${label}: ${hour}:${pad(minute)} ${pm ? 'p. m.' : 'a. m.'}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          width: '100%',
          padding: '12px 16px',
          borderRadius: '12px',
          border: `1px solid ${open ? 'var(--acme-purple)' : 'var(--acme-border)'}`,
          background: disabled ? 'var(--acme-bg-soft)' : 'white',
          color: disabled ? 'var(--acme-text-faint)' : 'var(--acme-text)',
          cursor: disabled ? 'not-allowed' : 'pointer',
          fontSize: '14px',
          fontWeight: 600,
        }}
      >
        <span>
          {hour}:{pad(minute)} {pm ? 'p. m.' : 'a. m.'}
        </span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      </button>

      {position &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={label}
            style={{
              position: 'fixed',
              ...position,
              zIndex: 1000,
              width: PANEL_WIDTH,
              boxSizing: 'border-box',
              padding: '10px',
              borderRadius: '16px',
              border: '1px solid var(--acme-border)',
              background: 'white',
              boxShadow: '0 16px 40px rgba(15, 23, 42, 0.18)',
              display: 'grid',
              gap: '8px',
            }}
          >
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
              {column(HOURS, hour, String, (next) => onChange(join(next, minute, pm)))}
              {column(minutes, minute, pad, (next) => onChange(join(hour, next, pm)))}
              {column([false, true], pm, (next) => (next ? 'p. m.' : 'a. m.'), (next) => onChange(join(hour, minute, next)))}
            </div>
            <button type="button" className="btn btn--primary btn--sm" onClick={() => setPosition(null)}>
              Listo
            </button>
          </div>,
          document.body
        )}
    </>
  );
}
