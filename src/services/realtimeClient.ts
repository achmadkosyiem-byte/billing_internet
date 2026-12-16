export type RealtimeConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface RealtimeAuthContext {
  token: string | null;
  scope: 'admin' | 'pelanggan' | 'public';
}

type StatusListener = (status: RealtimeConnectionStatus) => void;
type EventListener = (payload: Record<string, unknown>) => void;

const CLIENT_ID = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

let ws: WebSocket | null = null;
let currentStatus: RealtimeConnectionStatus = 'disconnected';
let currentAuth: RealtimeAuthContext = { token: null, scope: 'public' };
let shouldStayConnected = false;
let reconnectAttempt = 0;
let reconnectTimer: number | null = null;
let heartbeatTimer: number | null = null;
let hasConnectedOnce = false;

const statusListeners = new Set<StatusListener>();
const eventListeners = new Map<string, Set<EventListener>>();

export function getRealtimeClientId(): string {
  return CLIENT_ID;
}

export function getRealtimeStatus(): RealtimeConnectionStatus {
  return currentStatus;
}

function setStatus(next: RealtimeConnectionStatus): void {
  if (currentStatus === next) return;
  currentStatus = next;
  statusListeners.forEach((fn) => {
    try {
      fn(next);
    } catch {
      // ignore listener errors
    }
  });
}

function emitEvent(eventName: string, payload: Record<string, unknown>): void {
  const set = eventListeners.get(eventName);
  if (!set) return;
  set.forEach((fn) => {
    try {
      fn(payload);
    } catch {
      // ignore listener errors
    }
  });
}

function clearTimers(): void {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (heartbeatTimer !== null) {
    window.clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function buildWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams();
  params.set('clientId', CLIENT_ID);
  params.set('scope', currentAuth.scope);
  if (currentAuth.token) {
    params.set('token', currentAuth.token);
  }
  return `${proto}//${window.location.host}/ws/realtime?${params.toString()}`;
}

function sendAuthFrame(): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(
      JSON.stringify({
        type: 'auth',
        token: currentAuth.token,
        scope: currentAuth.scope,
        clientId: CLIENT_ID,
      })
    );
  } catch {
    // ignore send error
  }
}

function scheduleReconnect(): void {
  if (!shouldStayConnected || typeof window === 'undefined') return;
  if (reconnectTimer !== null) return;
  const delayMs = Math.min(15000, 1000 * Math.pow(2, Math.min(reconnectAttempt, 4)));
  reconnectAttempt += 1;
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    if (shouldStayConnected) {
      openSocket();
    }
  }, delayMs);
}

function openSocket(): void {
  if (typeof window === 'undefined') return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  clearTimers();
  setStatus('connecting');

  try {
    const socket = new WebSocket(buildWsUrl());
    ws = socket;

    socket.onopen = () => {
      if (ws !== socket) return;
      const isReconnect = hasConnectedOnce;
      hasConnectedOnce = true;
      reconnectAttempt = 0;
      setStatus('connected');
      sendAuthFrame();

      heartbeatTimer = window.setInterval(() => {
        if (ws === socket && socket.readyState === WebSocket.OPEN) {
          try {
            socket.send(JSON.stringify({ type: 'ping' }));
          } catch {
            // ignore
          }
        }
      }, 25000);

      if (isReconnect) {
        emitEvent('realtime:reconnected', { clientId: CLIENT_ID });
      }
    };

    socket.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(String(evt.data)) as Record<string, unknown>;
        const ev = typeof parsed.event === 'string' ? parsed.event : '';
        if (ev) {
          emitEvent(ev, parsed);
        }
      } catch {
        // ignore malformed JSON frames
      }
    };

    socket.onclose = () => {
      if (ws === socket) {
        ws = null;
      }
      clearTimers();
      setStatus('disconnected');
      if (shouldStayConnected) {
        scheduleReconnect();
      }
    };

    socket.onerror = () => {
      // onclose will handle cleanup and reconnect
    };
  } catch {
    ws = null;
    setStatus('disconnected');
    scheduleReconnect();
  }
}

export function startRealtimeClient(auth: RealtimeAuthContext): void {
  currentAuth = auth;
  shouldStayConnected = true;
  if (typeof window === 'undefined') return;
  if (ws && ws.readyState === WebSocket.OPEN) {
    sendAuthFrame();
  } else {
    openSocket();
  }
}

export function updateRealtimeAuth(auth: RealtimeAuthContext): void {
  const changed =
    currentAuth.token !== auth.token || currentAuth.scope !== auth.scope;
  currentAuth = auth;
  if (!changed) return;
  if (ws && ws.readyState === WebSocket.OPEN) {
    sendAuthFrame();
  } else if (shouldStayConnected) {
    openSocket();
  }
}

export function stopRealtimeClient(): void {
  shouldStayConnected = false;
  clearTimers();
  if (ws) {
    try {
      ws.close(1000, 'Client disconnected');
    } catch {
      // ignore
    }
    ws = null;
  }
  setStatus('disconnected');
}

export function subscribeRealtimeStatus(listener: StatusListener): () => void {
  statusListeners.add(listener);
  listener(currentStatus);
  return () => {
    statusListeners.delete(listener);
  };
}

export function subscribeRealtimeEvent<T extends Record<string, unknown> = Record<string, unknown>>(
  eventName: string,
  listener: (payload: T) => void
): () => void {
  let set = eventListeners.get(eventName);
  if (!set) {
    set = new Set();
    eventListeners.set(eventName, set);
  }
  const wrapped = listener as EventListener;
  set.add(wrapped);
  return () => {
    set?.delete(wrapped);
    if (set && set.size === 0) {
      eventListeners.delete(eventName);
    }
  };
}
