import { useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppRoutes } from '../../../../core/constants/routes';
import { orderChatService, STORE_CHANNELS, type ChatThread } from '../../../../core/services/orderChatService';
import { supabase } from '../../../../integrations/supabase/client';
import { PortalContext } from '../../../auth/session/PortalContext';
import { desbloquearSonido, sonarMensaje, sonidoBloqueado } from '../../orders/alertSound';
import { setChatUnread } from './chatUnread';
import './ChatPage.css';

/** Se emite cuando entra un mensaje, para que la bandeja se refresque. */
export const CHAT_CHANGED = 'acme:chat-changed';
/** Se emite al leer un chat, para bajar el numero de la barra lateral. */
export const CHAT_READ = 'acme:chat-read';

/** Notificacion del sistema (la de Windows en la computadora). */
function avisarEnElEquipo(thread: ChatThread, abrir: () => void) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const aviso = new Notification(`Mensaje de ${thread.title} · #${thread.order_code}`, {
      body: thread.last_message,
      tag: `chat-${thread.id}-${thread.last_at}`,
      // Suena la campanilla del panel; la del sistema solo si aun no se puede.
      silent: !sonidoBloqueado(),
    });
    aviso.onclick = () => {
      window.focus();
      aviso.close();
      abrir();
    };
  } catch {
    // Chrome en Android no permite avisos sin service worker: queda el sonido.
  }
}

/** Suena y avisa cuando el cliente o el repartidor escriben, en cualquier modulo. */
export function ChatNotifier() {
  const portal = useContext(PortalContext);
  const navigate = useNavigate();
  const merchantId = portal.merchant?.id;
  const branchId = portal.currentScopeType === 'branch' ? portal.currentBranch?.id ?? null : null;
  const userId = portal.sessionUserId;
  const [toast, setToast] = useState<ChatThread | null>(null);
  /** Hora del ultimo mensaje de cada chat la ultima vez que se miro. */
  const seen = useRef<Map<string, string> | null>(null);

  // El navegador no deja sonar ni pedir avisos hasta que alguien toca la pagina.
  useEffect(() => {
    const unlock = () => {
      void desbloquearSonido();
      if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission();
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  useEffect(() => {
    setChatUnread(0);
    if (!merchantId || !userId) return;
    seen.current = null;
    let active = true;
    let busy = false;
    let again = false;

    const check = async () => {
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        const threads = await orderChatService.listThreads({ merchantId, branchId, userId, isAdmin: false });
        if (!active) return;
        const store = threads.filter((thread) => STORE_CHANNELS.includes(thread.channel));
        const previous = seen.current;
        // Se compara la hora y no los "sin leer": con el chat abierto el mensaje
        // se marca leido al instante y aun asi tiene que sonar.
        const changed = previous ? store.filter((thread) => thread.last_at !== previous.get(thread.id)) : [];
        const fresh = changed.find((thread) => thread.last_sender_id && thread.last_sender_id !== userId);
        seen.current = new Map(store.map((thread) => [thread.id, thread.last_at]));
        setChatUnread(store.reduce((sum, thread) => sum + thread.unread, 0));
        if (changed.length) window.dispatchEvent(new Event(CHAT_CHANGED));
        if (fresh) {
          sonarMensaje();
          setToast(fresh);
          avisarEnElEquipo(fresh, () => navigate(AppRoutes.portal.admin.messageDetail.replace(':conversationId', fresh.id)));
        }
      } catch {
        // Sin red o sin permisos: se reintenta en la siguiente vuelta.
      } finally {
        busy = false;
        if (again && active) {
          again = false;
          void check();
        }
      }
    };

    void check();
    const channel = supabase
      .channel(`chat-${merchantId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, () => void check())
      .subscribe();
    const timer = window.setInterval(check, 8000);
    // Al volver a la pestana el navegador pudo haber frenado el reloj.
    const wake = () => void check();
    window.addEventListener('focus', wake);
    window.addEventListener(CHAT_READ, wake);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', wake);
      window.removeEventListener(CHAT_READ, wake);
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
