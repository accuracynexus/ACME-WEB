import { ReactNode } from 'react';
import { ModuleIcon } from './ModuleIcon';

// Icono por id de pestana: asi todas las pantallas los tienen sin declararlos.
const TAB_ICONS: Record<string, string> = {
  overview: 'shop', base: 'shop', summary: 'layout', group: 'layout', profile: 'users',
  schedule: 'clock', operations: 'clock', history: 'clock', activity: 'clock', usage: 'clock',
  coverage: 'map-pin', addresses: 'map-pin', envio: 'map-pin', branches: 'building',
  modifiers: 'list', options: 'list', assignments: 'list',
  payments: 'credit-card', cobros: 'credit-card', pasarelas: 'credit-card',
  cash: 'wallet', yapes: 'smartphone', transactions: 'toggle-right', methods: 'wallet',
  refunds: 'rotate-ccw', devoluciones: 'rotate-ccw',
  boletas: 'receipt', documents: 'receipt', carts: 'shopping-cart', productos: 'book-open',
  simulador: 'dollar-sign', tarifa: 'soles', igv: 'percent', cliente: 'smartphone',
  config: 'settings', access: 'shield', roles: 'shield', audit: 'shield',
  staff: 'users', participants: 'users', messages: 'message-circle', support: 'message-circle',
  reclamos: 'message-circle', ratings: 'user-heart', targeting: 'user-plus', coupons: 'tag',
};

export interface AdminTabItem {
  id: string;
  label: string;
  badge?: string;
}

export function AdminTabs({
  tabs,
  activeTabId,
  onChange,
}: {
  tabs: AdminTabItem[];
  activeTabId: string;
  onChange: (tabId: string) => void;
}) {
  return (
    <div className="admin-tabs" role="tablist">
      {tabs.map((tab) => {
        const active = tab.id === activeTabId;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`admin-tabs__tab ${active ? 'admin-tabs__tab--active' : ''}`}
          >
            <ModuleIcon icon={TAB_ICONS[tab.id] ?? 'layout'} size={16} />
            <span>{tab.label}</span>
            {tab.badge && tab.badge !== '0' ? <span className="admin-tabs__badge">{tab.badge}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export function AdminTabPanel({ children }: { children: ReactNode }) {
  return <div style={{ display: 'grid', gap: '16px' }}>{children}</div>;
}
