import { supabase } from '../../integrations/supabase/client';
import { isErrandBranch } from '../admin/utils/errand';
import { firstName } from './acmeDrinksService';

export type ChatChannel = 'customer_store' | 'driver_store' | 'customer_driver';

export interface ChatThread {
  id: string;
  order_id: string;
  order_code: string;
  channel: ChatChannel;
  /** Con quien habla el local. */
  title: string;
  last_message: string;
  last_at: string;
  /** Quien escribio el ultimo mensaje; vacio si aun no hay ninguno. */
  last_sender_id: string;
  unread: number;
  customer_id: string;
  driver_id: string;
}

export interface ChatMessage {
  id: string;
  sender_user_id: string;
  body: string;
  file_url: string;
  is_system: boolean;
  created_at: string;
}

export interface ChatScope {
  merchantId: string;
  branchId: string | null;
  userId: string;
  /** El administrador general tambien puede leer el chat cliente-repartidor. */
  isAdmin: boolean;
}

export const STORE_CHANNELS: ChatChannel[] = ['customer_store', 'driver_store'];

const MISSING_SQL = 'Falta aplicar el SQL de mensajeria (202612290004) en Supabase.';

const text = (value: unknown) => (value == null ? '' : String(value));

/** Las conversaciones antiguas mezclaban a todos: cada canal muestra solo lo suyo. */
export function belongsToChannel(senderId: string, thread: { channel: ChatChannel; customer_id: string; driver_id: string }) {
  if (thread.channel === 'customer_store') return !thread.driver_id || senderId !== thread.driver_id;
  if (thread.channel === 'driver_store') return senderId !== thread.customer_id;
  return true;
}

/** Sin la columna channel, la misma regla que usa la migracion 202612290004. */
function legacyChannel(row: any): ChatChannel {
  return !isErrandBranch(row.orders?.branch_id) && row.created_by === row.orders?.customer_id ? 'customer_store' : 'customer_driver';
}

export const orderChatService = {
  listThreads: async (scope: ChatScope): Promise<ChatThread[]> => {
    const fetchRows = (withChannel: boolean) => {
      let query = supabase
        .from('conversations')
        .select(`id, order_id, created_by, created_at, ${withChannel ? 'channel, ' : ''}orders!inner(order_code, merchant_id, branch_id, customer_id, current_driver_id)`)
        .eq('conversation_type', 'order_chat')
        .eq('orders.merchant_id', scope.merchantId)
        .order('created_at', { ascending: false })
        .limit(100);
      if (scope.branchId) query = query.eq('orders.branch_id', scope.branchId);
      return query;
    };

    let result: any = await fetchRows(true);
    if (result.error && /channel/i.test(result.error.message || '')) result = await fetchRows(false);
    if (result.error) throw result.error;

    const rows = ((result.data ?? []) as any[])
      .map((row) => ({ ...row, channel: (row.channel || legacyChannel(row)) as ChatChannel, order: row.orders }))
      .filter((row) => scope.isAdmin || STORE_CHANNELS.includes(row.channel));
    if (rows.length === 0) return [];

    const ids = rows.map((row) => row.id);
    const orderIds = Array.from(new Set(rows.map((row) => row.order_id)));
    const [messages, deliveries, drivers] = await Promise.all([
      supabase.from('messages').select('id, conversation_id, sender_user_id, body, message_type, created_at').in('conversation_id', ids).order('created_at', { ascending: false }).limit(1000),
      supabase.from('order_delivery_details').select('order_id, recipient_name').in('order_id', orderIds),
      supabase.rpc('merchant_order_drivers', { p_order_ids: orderIds }),
    ]);
    if (messages.error) throw messages.error;

    const list = (messages.data ?? []) as any[];
    const incoming = list.filter((message) => message.sender_user_id !== scope.userId).map((message) => message.id);
    const reads = incoming.length
      ? await supabase.from('message_reads').select('message_id').eq('user_id', scope.userId).in('message_id', incoming)
      : { data: [] };
    const read = new Set(((reads.data ?? []) as any[]).map((row) => row.message_id));
    const customerName = new Map(((deliveries.data ?? []) as any[]).map((row) => [row.order_id, firstName(text(row.recipient_name))]));
    const driverName = new Map(((drivers.data ?? []) as any[]).map((row) => [row.order_id, text(row.driver_name)]));

    return rows
      .map((row) => {
        const parties = { channel: row.channel, customer_id: text(row.order?.customer_id), driver_id: text(row.order?.current_driver_id) };
        const own = list.filter((message) => message.conversation_id === row.id && belongsToChannel(message.sender_user_id, parties));
        const last = own[0];
        const customer = customerName.get(row.order_id) || 'Cliente';
        const driver = driverName.get(row.order_id) || 'Repartidor';
        return {
          id: row.id,
          order_id: row.order_id,
          order_code: text(row.order?.order_code),
          channel: row.channel,
          title: row.channel === 'customer_store' ? customer : row.channel === 'driver_store' ? driver : `${customer} y ${driver}`,
          last_message: last ? text(last.body) || 'Archivo adjunto' : '',
          last_at: text(last?.created_at || row.created_at),
          last_sender_id: text(last?.sender_user_id),
          unread: row.channel === 'customer_driver' ? 0 : own.filter((message) => message.sender_user_id !== scope.userId && !read.has(message.id)).length,
          customer_id: text(row.order?.customer_id),
          driver_id: text(row.order?.current_driver_id),
        } as ChatThread;
      })
      .sort((a, b) => b.last_at.localeCompare(a.last_at));
  },

  listMessages: async (conversationId: string): Promise<ChatMessage[]> => {
    const { data, error } = await supabase
      .from('messages')
      .select('id, sender_user_id, body, file_url, is_system, created_at')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })
      .limit(500);
    if (error) throw error;
    return ((data ?? []) as any[]).map((row) => ({
      id: text(row.id),
      sender_user_id: text(row.sender_user_id),
      body: text(row.body),
      file_url: text(row.file_url),
      is_system: Boolean(row.is_system),
      created_at: text(row.created_at),
    }));
  },

  /** Devuelve cuantos se marcaron por primera vez. */
  markRead: async (messageIds: string[], userId: string): Promise<number> => {
    if (messageIds.length === 0) return 0;
    const { data } = await supabase.from('message_reads').select('message_id').eq('user_id', userId).in('message_id', messageIds);
    const done = new Set(((data ?? []) as any[]).map((row) => row.message_id));
    const now = new Date().toISOString();
    const pending = messageIds.filter((id) => !done.has(id)).map((message_id) => ({ message_id, user_id: userId, read_at: now }));
    if (pending.length) await supabase.from('message_reads').insert(pending);
    return pending.length;
  },

  send: async (conversationId: string, userId: string, body: string) => {
    const { error } = await supabase
      .from('messages')
      .insert({ conversation_id: conversationId, sender_user_id: userId, message_type: 'text', body, is_system: false });
    if (error) throw error;
  },

  /** Abre (o crea) el chat de un pedido con el cliente o con el repartidor. */
  open: async (orderId: string, channel: ChatChannel): Promise<string> => {
    const { data, error } = await supabase.rpc('get_or_create_order_conversation', { p_order_id: orderId, p_channel: channel });
    if (error) throw new Error(/p_channel|schema cache|could not find/i.test(error.message) ? MISSING_SQL : error.message);
    return String(data);
  },
};
