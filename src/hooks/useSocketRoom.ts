import { useEffect, useRef } from 'react';

interface SocketMessage {
  type: string;
  room?: string;
  payload?: unknown;
}

export function useSocketRoom(
  room: string | null,
  userId: number | undefined,
  onEvent: (msg: SocketMessage) => void,
) {
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    if (!room) return;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let closedByUser = false;

    const connect = () => {
      if (closedByUser) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);

      ws.onopen = () => {
        ws?.send(JSON.stringify({ type: 'subscribe', room, userId }));
      };

      ws.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as SocketMessage;
          handlerRef.current(parsed);
        } catch {
          // Ignore invalid payloads
        }
      };

      ws.onclose = () => {
        if (!closedByUser) {
          retryTimer = setTimeout(connect, 2500);
        }
      };
    };

    connect();

    return () => {
      closedByUser = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (ws) {
        try {
          ws.send(JSON.stringify({ type: 'unsubscribe', room }));
        } catch {
          // ignore
        }
        ws.close();
      }
    };
  }, [room, userId]);
}
