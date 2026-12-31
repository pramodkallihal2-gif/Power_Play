import type { Server } from 'http';
import { WebSocketServer, WebSocket } from 'ws';

interface ClientMeta {
  ws: WebSocket;
  userId?: number;
  rooms: Set<string>;
  voiceRooms: Set<string>;
}

interface VoicePeer {
  ws: WebSocket;
  userId: number;
  displayName: string;
  muted: boolean;
}

const clients = new Set<ClientMeta>();
const roomPresence = new Map<string, Set<number>>(); // room -> set of userIds
const roomLastSeen = new Map<string, number>(); // `${room}:${userId}` -> timestamp ms
const voiceRooms = new Map<string, Map<number, VoicePeer>>(); // voiceRoom -> (userId -> VoicePeer)
type UserJoinHook = (userId: number, room: string) => void;
const userJoinHooks: UserJoinHook[] = [];

export function registerUserJoinHook(fn: UserJoinHook): void {
  userJoinHooks.push(fn);
}

function fireUserJoinHooks(userId: number, room: string): void {
  for (const fn of userJoinHooks) {
    try {
      fn(userId, room);
    } catch {
      // Non-fatal hook error
    }
  }
}

function touchRoomSeen(room: string, userId: number): void {
  roomLastSeen.set(`${room}:${userId}`, Date.now());
}

function broadcastVoiceParticipants(room: string): void {
  const peers = voiceRooms.get(room);
  const participants = peers
    ? Array.from(peers.values()).map((p) => ({
        userId: p.userId,
        displayName: p.displayName,
        muted: p.muted,
      }))
    : [];
  const data = JSON.stringify({
    type: 'voice_participants',
    room,
    payload: { participants },
    ts: Date.now(),
  });
  const sent = new Set<WebSocket>();
  if (peers) {
    for (const peer of peers.values()) {
      if (peer.ws.readyState === WebSocket.OPEN) {
        peer.ws.send(data);
        sent.add(peer.ws);
      }
    }
  }
  for (const client of clients) {
    if (client.rooms.has(room) && !sent.has(client.ws) && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(data);
    }
  }
}

function removeUserFromVoiceRoom(meta: ClientMeta, room: string): void {
  const peers = voiceRooms.get(room);
  if (!peers || meta.userId === undefined) return;
  const existing = peers.get(meta.userId);
  if (existing && existing.ws === meta.ws) {
    peers.delete(meta.userId);
    const leftPayload = JSON.stringify({
      type: 'voice_peer_left',
      room,
      payload: { userId: meta.userId },
      ts: Date.now(),
    });
    for (const peer of peers.values()) {
      if (peer.ws.readyState === WebSocket.OPEN) {
        peer.ws.send(leftPayload);
      }
    }
    if (peers.size === 0) {
      voiceRooms.delete(room);
    } else {
      broadcastVoiceParticipants(room);
    }
  }
  meta.voiceRooms.delete(room);
}

export function initWebSocketServer(server: Server): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    const meta: ClientMeta = { ws, rooms: new Set(), voiceRooms: new Set() };
    clients.add(meta);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as {
          type?: string;
          room?: string;
          userId?: number;
          displayName?: string;
          muted?: boolean;
          targetUserId?: number;
          fromUserId?: number;
          signal?: unknown;
        };

        if (msg.type === 'subscribe' && typeof msg.room === 'string' && msg.room.length < 80) {
          meta.rooms.add(msg.room);
          if (typeof msg.userId === 'number') {
            meta.userId = msg.userId;
            if (!roomPresence.has(msg.room)) roomPresence.set(msg.room, new Set());
            roomPresence.get(msg.room)!.add(msg.userId);
            touchRoomSeen(msg.room, msg.userId);
            broadcastRoom(msg.room, 'presence', {
              onlineUserIds: Array.from(roomPresence.get(msg.room)!),
            });
            fireUserJoinHooks(msg.userId, msg.room);
          }
          ws.send(
            JSON.stringify({
              type: 'subscribed',
              room: msg.room,
              onlineUserIds: Array.from(roomPresence.get(msg.room) ?? []),
            }),
          );
        } else if (msg.type === 'unsubscribe' && typeof msg.room === 'string') {
          meta.rooms.delete(msg.room);
        } else if (
          msg.type === 'voice_join' &&
          typeof msg.room === 'string' &&
          msg.room.startsWith('voice:') &&
          msg.room.length < 80 &&
          typeof msg.userId === 'number'
        ) {
          meta.userId = msg.userId;
          const displayName =
            typeof msg.displayName === 'string' && msg.displayName.trim()
              ? msg.displayName.trim().slice(0, 60)
              : `Owner ${msg.userId}`;
          const muted = Boolean(msg.muted);

          if (!voiceRooms.has(msg.room)) {
            voiceRooms.set(msg.room, new Map());
          }
          const peers = voiceRooms.get(msg.room)!;
          peers.set(msg.userId, { ws, userId: msg.userId, displayName, muted });
          meta.voiceRooms.add(msg.room);
          touchRoomSeen(msg.room, msg.userId);
          fireUserJoinHooks(msg.userId, msg.room);

          // Notify existing peers so they can establish WebRTC connections
          const joinFrame = JSON.stringify({
            type: 'voice_peer_joined',
            room: msg.room,
            payload: { userId: msg.userId, displayName, muted },
            ts: Date.now(),
          });
          for (const [peerId, peer] of peers.entries()) {
            if (peerId !== msg.userId && peer.ws.readyState === WebSocket.OPEN) {
              peer.ws.send(joinFrame);
            }
          }

          broadcastVoiceParticipants(msg.room);
        } else if (
          msg.type === 'voice_watch' &&
          typeof msg.room === 'string' &&
          msg.room.startsWith('voice:') &&
          msg.room.length < 80
        ) {
          meta.rooms.add(msg.room);
          const peers = voiceRooms.get(msg.room);
          const participants = peers
            ? Array.from(peers.values()).map((p) => ({
                userId: p.userId,
                displayName: p.displayName,
                muted: p.muted,
              }))
            : [];
          ws.send(
            JSON.stringify({
              type: 'voice_participants',
              room: msg.room,
              payload: { participants },
              ts: Date.now(),
            }),
          );
        } else if (msg.type === 'voice_leave' && typeof msg.room === 'string') {
          removeUserFromVoiceRoom(meta, msg.room);
        } else if (
          msg.type === 'voice_mute' &&
          typeof msg.room === 'string' &&
          typeof msg.userId === 'number'
        ) {
          const peers = voiceRooms.get(msg.room);
          const peer = peers?.get(msg.userId);
          if (peer && peer.ws === ws) {
            peer.muted = Boolean(msg.muted);
            broadcastVoiceParticipants(msg.room);
          }
        } else if (
          msg.type === 'voice_signal' &&
          typeof msg.room === 'string' &&
          typeof msg.targetUserId === 'number' &&
          typeof msg.fromUserId === 'number' &&
          msg.signal !== undefined
        ) {
          const peers = voiceRooms.get(msg.room);
          const target = peers?.get(msg.targetUserId);
          if (target && target.ws.readyState === WebSocket.OPEN) {
            target.ws.send(
              JSON.stringify({
                type: 'voice_signal',
                room: msg.room,
                payload: {
                  fromUserId: msg.fromUserId,
                  signal: msg.signal,
                },
                ts: Date.now(),
              }),
            );
          }
        } else if (msg.type === 'ping') {
          if (meta.userId !== undefined) {
            for (const room of meta.rooms) touchRoomSeen(room, meta.userId);
            for (const vRoom of meta.voiceRooms) touchRoomSeen(vRoom, meta.userId);
          }
          ws.send(JSON.stringify({ type: 'pong' }));
        }
      } catch {
        // Ignore malformed frames
      }
    });

    ws.on('close', () => {
      clients.delete(meta);
      for (const vRoom of Array.from(meta.voiceRooms)) {
        if (meta.userId !== undefined) touchRoomSeen(vRoom, meta.userId);
        removeUserFromVoiceRoom(meta, vRoom);
      }
      if (meta.userId !== undefined) {
        for (const room of meta.rooms) {
          touchRoomSeen(room, meta.userId);
          const stillHere = Array.from(clients).some(
            (c) => c.userId === meta.userId && c.rooms.has(room),
          );
          if (!stillHere && roomPresence.has(room)) {
            roomPresence.get(room)!.delete(meta.userId);
            broadcastRoom(room, 'presence', {
              onlineUserIds: Array.from(roomPresence.get(room)!),
            });
          }
        }
      }
    });
  });

  return wss;
}

export function broadcastRoom(room: string, event: string, payload: unknown): void {
  const data = JSON.stringify({ type: event, room, payload, ts: Date.now() });
  for (const client of clients) {
    if (client.rooms.has(room) && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(data);
    }
  }
}

export function broadcastRoomToUsers(
  room: string,
  allowedUserIds: Set<number>,
  event: string,
  payload: unknown,
): void {
  const data = JSON.stringify({ type: event, room, payload, ts: Date.now() });
  for (const client of clients) {
    if (
      client.rooms.has(room) &&
      client.userId !== undefined &&
      allowedUserIds.has(client.userId) &&
      client.ws.readyState === WebSocket.OPEN
    ) {
      client.ws.send(data);
    }
  }
}

export function broadcastUser(userId: number, event: string, payload: unknown): void {
  const data = JSON.stringify({ type: event, room: `user:${userId}`, payload, ts: Date.now() });
  for (const client of clients) {
    if (
      (client.userId === userId || client.rooms.has(`user:${userId}`)) &&
      client.ws.readyState === WebSocket.OPEN
    ) {
      client.ws.send(data);
    }
  }
}

export function getRoomOnlineUsers(room: string): number[] {
  return Array.from(roomPresence.get(room) ?? []);
}

export function getGlobalOnlineUserIds(): number[] {
  const ids = new Set<number>();
  for (const client of clients) {
    if (client.ws.readyState === WebSocket.OPEN && client.userId !== undefined) {
      ids.add(client.userId);
    }
  }
  return Array.from(ids);
}

export function getGlobalOnlineUserCount(): number {
  return getGlobalOnlineUserIds().length;
}

export function isUserGloballyOnline(userId: number): boolean {
  for (const client of clients) {
    if (client.ws.readyState === WebSocket.OPEN && client.userId === userId) {
      return true;
    }
  }
  return false;
}

export function isUserPresentInTournament(
  tournamentId: number,
  userId: number,
  graceMs = 15000,
): boolean {
  const rooms = [
    `tournament:${tournamentId}`,
    `voice:tournament:${tournamentId}`,
    `voice:auction:${tournamentId}`,
  ];
  for (const r of rooms) {
    if (roomPresence.get(r)?.has(userId)) return true;
    if (voiceRooms.get(r)?.has(userId)) return true;
  }
  const now = Date.now();
  for (const r of rooms) {
    const seen = roomLastSeen.get(`${r}:${userId}`);
    if (seen && now - seen <= graceMs) return true;
  }
  return false;
}
