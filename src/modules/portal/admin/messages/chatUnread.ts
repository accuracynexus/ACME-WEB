import { useSyncExternalStore } from 'react';

/** Mensajes sin leer del local: lo calcula ChatNotifier y lo muestra la barra lateral. */
let total = 0;
const listeners = new Set<() => void>();

export function setChatUnread(next: number) {
  if (next === total) return;
  total = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useChatUnread = () => useSyncExternalStore(subscribe, () => total);
