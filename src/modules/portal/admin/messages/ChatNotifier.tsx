import { useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppRoutes } from '../../../../core/constants/routes';
import { orderChatService, STORE_CHANNELS, type ChatThread } from '../../../../core/services/orderChatService';
import { supabase } from '../../../../integrations/supabase/client';
import { PortalContext } from '../../../auth/session/PortalContext';
import { desbloquearSonido, sonarMensaje } from '../../orders/alertSound';
import './ChatPage.css';

/** Se emite cuando entra un mensaje, para que la bandeja se refresque. */
export const CHAT_CHANGED = 'acme:chat-changed';

/** Suena y avisa cuando el cliente o el repartidor escriben, en cualquier modulo. */
export function ChatNotifier() {
  const portal = useContext(PortalContext);
  const navigate = useNavigate();
  const merchantId = portal.merchant?.id;
  const branchId = portal.currentScopeType === 'branch' ? portal.currentBranch?.id ?? null : null;
  const userId = portal.sessionUserId;
  const [toast, setToast] = useState<ChatThread | null>(null);
  /** Mensajes sin leer por chat la ultima vez que se miro. */
  const seen = useRef<Map<string, number> | null>(null);

  // El navegador no deja sonar hasta que alguien toca la pagina.
  useEffect(() => {
    const unlock = () => void desbloquearSonido();
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  useEffect(() => {
    if (!merchantId || !userId) return;
    seen.current = null;
    let active = true;
    let busy = false;

    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const threads = await orderChatService.listThreads({ merchantId, branchId, userId, isAdmin: false });
        if (!active) return;
        const store = threads.filter((thread) => STORE_CHANNELS.includes(thread.channel));
        const previous = seen.current;
        const fresh = previous ? store.find((thread) => thread.unread > (previous.get(thread.id) ?? 0)) : undefined;
        seen.current = new Map(store.map((thread) => [thread.id, thread.unread]));
        if (fresh) {
          sonarMensaje();
          setToast(fresh);
          window.dispatchEvent(new Event(CHAT_CHANGED));
        }
      } catch {
        // Sin red o sin permisos: se reintenta en la siguiente vuelta.
      } finally {
        busy = false;
      }
    };

    void check();
    const channel = supabase
      .channel(`chat-${merchantId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, () => void check())
      .subscribe();
    const timer = window.setInterval(check, 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [merchantId, branchId, userId]);

  if (!toast) return null;

  return (
    <div className="chat-toast" role="status">
      <button
        type="button"
        className="chat-toast__body"
        onClick={() => {
          setToast(null);
          navigate(AppRoutes.portal.admin.messageDetail.replace(':conversationId', toast.id));
        }}
      >
        <strong>
          {toast.channel === 'driver_store' ? 'Repartidor' : 'Cliente'} {toast.title} · #{toast.order_code}
        </strong>
        <span>{toast.last_message}</span>
      </button>
      <button type="button" className="chat-toast__close" aria-label="Cerrar" onClick={() => setToast(null)}>
        ×
      </button>
    </div>
  );
}
