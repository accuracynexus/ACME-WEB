import { useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ErrorBanner } from '../../../../components/shared/ErrorBanner';
import { SectionSkeleton } from '../../../../components/shared/Skeleton';
import { AppRoutes } from '../../../../core/constants/routes';
import { belongsToChannel, orderChatService, type ChatChannel, type ChatMessage, type ChatThread } from '../../../../core/services/orderChatService';
import { supabase } from '../../../../integrations/supabase/client';
import { PortalContext } from '../../../auth/session/PortalContext';
import { CHAT_CHANGED, CHAT_READ } from './ChatNotifier';
import './ChatPage.css';

const CHANNEL_LABEL: Record<ChatChannel, string> = {
  customer_store: 'Cliente',
  driver_store: 'Repartidor',
  customer_driver: 'Cliente ↔ Repartidor',
};

const FILTERS: Array<{ id: 'all' | ChatChannel; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'customer_store', label: 'Clientes' },
  { id: 'driver_store', label: 'Repartidores' },
];

const QUICK_REPLIES = ['¡Recibido!', 'Ya lo estamos preparando.', 'Tu pedido está listo.'];

function hour(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const today = date.toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat('es-PE', today ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: 'short' }).format(date);
}

export function MessagesAdminPage() {
  const portal = useContext(PortalContext);
  const navigate = useNavigate();
  const { conversationId } = useParams();
  const [params] = useSearchParams();
  const merchantId = portal.merchant?.id;
  const branchId = portal.currentScopeType === 'branch' ? portal.currentBranch?.id ?? null : null;
  const userId = portal.sessionUserId;
  const isAdmin = portal.permissions.canAccessPlatform;

  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [filter, setFilter] = useState<'all' | ChatChannel>('all');
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const thread = threads.find((item) => item.id === conversationId) ?? null;
  const toThread = (id: string) => AppRoutes.portal.admin.messageDetail.replace(':conversationId', id);

  const loadThreads = async () => {
    if (!merchantId || !userId) return;
    try {
      setThreads(await orderChatService.listThreads({ merchantId, branchId, userId, isAdmin }));
      setError(null);
    } catch (loadError: any) {
      setError(loadError?.message || 'No se pudieron cargar los chats');
    } finally {
      setLoading(false);
    }
  };

  const loadMessages = async () => {
    if (!conversationId || !userId) return;
    try {
      const list = await orderChatService.listMessages(conversationId);
      setMessages(list);
      // Con la pestana oculta nadie lo esta leyendo: sigue contando como nuevo.
      if (document.hidden) return;
      const read = await orderChatService.markRead(list.filter((item) => item.sender_user_id !== userId).map((item) => item.id), userId);
      setThreads((current) => current.map((item) => (item.id === conversationId ? { ...item, unread: 0 } : item)));
      if (read) window.dispatchEvent(new Event(CHAT_READ));
    } catch (loadError: any) {
      setError(loadError?.message || 'No se pudo cargar la conversación');
    }
  };

  useEffect(() => {
    void loadThreads();
    window.addEventListener(CHAT_CHANGED, loadThreads);
    // La bandeja se refresca sola aunque el aviso en vivo no llegue.
    const timer = window.setInterval(loadThreads, 10000);
    return () => {
      window.removeEventListener(CHAT_CHANGED, loadThreads);
      window.clearInterval(timer);
    };
  }, [merchantId, branchId, userId, isAdmin]);

  useEffect(() => {
    setMessages([]);
    setDraft('');
    if (!conversationId) return;
    void loadMessages();
    const channel = supabase
      .channel(`thread-${conversationId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversationId}` }, () => void loadMessages())
      .subscribe();
    const timer = window.setInterval(loadMessages, 5000);
    window.addEventListener('focus', loadMessages);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', loadMessages);
      void supabase.removeChannel(channel);
    };
  }, [conversationId, userId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);

  // Desde la ficha del pedido: ?pedido=...&canal=... abre (o crea) ese chat.
  const orderParam = params.get('pedido');
  const channelParam = params.get('canal') as ChatChannel | null;
  useEffect(() => {
    if (!orderParam || !channelParam) return;
    orderChatService
      .open(orderParam, channelParam)
      .then(async (id) => {
        await loadThreads();
        navigate(toThread(id), { replace: true });
      })
      .catch((openError) => setError(openError.message));
  }, [orderParam, channelParam]);

  const send = async (body: string) => {
    const clean = body.trim();
    if (!clean || !conversationId || !userId || sending) return;
    setSending(true);
    try {
      await orderChatService.send(conversationId, userId, clean);
      setDraft('');
      await loadMessages();
      await loadThreads();
    } catch (sendError: any) {
      setError(sendError?.message || 'No se pudo enviar el mensaje');
    } finally {
      setSending(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send(draft);
  };

  if (!merchantId) return <div>No hay comercio activo.</div>;
  if (loading) return <SectionSkeleton />;

  const visible = threads.filter((item) => filter === 'all' || item.channel === filter);
  // El chat entre cliente y repartidor es de ellos: el administrador solo lo lee.
  const readOnly = thread?.channel === 'customer_driver';

  const shown = thread ? messages.filter((message) => belongsToChannel(message.sender_user_id, thread)) : [];

  const author = (message: ChatMessage) => {
    if (!thread) return '';
    if (message.sender_user_id === thread.customer_id) return 'Cliente';
    if (message.sender_user_id === thread.driver_id) return 'Repartidor';
    return 'Local';
  };

  return (
    <div className="chat-page">
      {error ? <ErrorBanner message={error} /> : null}
      <div className={`chat ${conversationId ? 'has-thread' : ''}`}>
        <aside className="chat-list">
          <header>
            <h1>Mensajes</h1>
            <div className="chat-filters">
              {FILTERS.map((item) => (
                <button key={item.id} type="button" className={filter === item.id ? 'is-active' : ''} onClick={() => setFilter(item.id)}>
                  {item.label}
                </button>
              ))}
            </div>
          </header>
          <div className="chat-list__scroll">
            {visible.length === 0 ? <p className="chat-empty">Aún no hay mensajes.</p> : null}
            {visible.map((item) => (
              <Link key={item.id} to={toThread(item.id)} className={`chat-item chat-item--${item.channel} ${item.id === conversationId ? 'is-active' : ''}`}>
                <span className="chat-avatar">{item.title.charAt(0).toUpperCase()}</span>
                <span className="chat-item__main">
                  <strong>{item.title}</strong>
                  <em>
                    {CHANNEL_LABEL[item.channel]} · #{item.order_code}
                  </em>
                  <span>{item.last_message || 'Sin mensajes'}</span>
                </span>
                <span className="chat-item__side">
                  <time>{hour(item.last_at)}</time>
                  {item.unread > 0 ? <b>{item.unread}</b> : null}
                </span>
              </Link>
            ))}
          </div>
        </aside>

        <section className="chat-thread">
          {!thread ? (
            <p className="chat-empty">Elige una conversación.</p>
          ) : (
            <>
              <header>
                <Link className="chat-back" to={AppRoutes.portal.admin.messages} aria-label="Volver">
                  ←
                </Link>
                <div>
                  <strong>{thread.title}</strong>
                  <span>{CHANNEL_LABEL[thread.channel]}</span>
                </div>
                <Link className="chat-order" to={AppRoutes.portal.admin.orderDetail.replace(':orderId', thread.order_id)}>
                  Ver pedido #{thread.order_code}
                </Link>
              </header>
              <div className="chat-messages">
                {shown.length === 0 ? <p className="chat-empty">Escribe el primer mensaje.</p> : null}
                {shown.map((message) =>
                  message.is_system ? (
                    <p key={message.id} className="chat-system">
                      {message.body}
                    </p>
                  ) : (
                    <div key={message.id} className={`chat-bubble ${author(message) === 'Local' ? 'is-mine' : ''}`}>
                      <small>{author(message)}</small>
                      <p>{message.body}</p>
                      {message.file_url ? (
                        <a href={message.file_url} target="_blank" rel="noreferrer">
                          Ver archivo
                        </a>
                      ) : null}
                      <time>{hour(message.created_at)}</time>
                    </div>
                  )
                )}
                <div ref={endRef} />
              </div>
              {readOnly ? (
                <p className="chat-readonly">Chat privado entre cliente y repartidor: solo lectura.</p>
              ) : (
                <footer>
                  <div className="chat-quick">
                    {QUICK_REPLIES.map((reply) => (
                      <button key={reply} type="button" disabled={sending} onClick={() => send(reply)}>
                        {reply}
                      </button>
                    ))}
                  </div>
                  <form onSubmit={submit}>
                    <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Escribe un mensaje" aria-label="Mensaje" maxLength={1000} />
                    <button type="submit" disabled={sending || !draft.trim()}>
                      Enviar
                    </button>
                  </form>
                </footer>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
