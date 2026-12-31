import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeftRight,
  Bell,
  BellRing,
  Check,
  Clock,
  ExternalLink,
  Gavel,
  Mail,
  MessageSquare,
  Play,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { apiJson } from '../lib/firebase.ts';
import { useSocketRoom } from '../hooks/useSocketRoom.ts';
import { formatCurrencyLakhs } from '../lib/format.ts';
import { isSoundMuted, playNotifySound, setSoundMuted, showBrowserNotification } from '../lib/notify-sound.ts';

interface TradeNotificationItem {
  id: number;
  tournamentId: number;
  tournamentName: string;
  fromTeamId: number;
  toTeamId: number;
  fromFranchiseCode: string;
  fromFranchiseName: string;
  fromFranchiseColor?: string;
  toFranchiseCode?: string;
  offeredPlayers: Array<{ id: number; name: string; overallRating: number; role: string }>;
  requestedPlayers: Array<{ id: number; name: string; overallRating: number; role: string }>;
  cashDiffLakhs: number;
  status: string;
  initiatedBy: string;
  message: string;
  createdAt?: string;
  isIncoming?: boolean;
}

interface ActionReminderItem {
  key: string;
  kind: 'match_turn' | 'auction_live' | 'invite' | 'retention';
  priority: 'urgent' | 'normal';
  title: string;
  body: string;
  path: string;
  tournamentName: string;
}

interface ChatAlertItem {
  key: string;
  title: string;
  senderName: string;
  body: string;
  path: string;
  timeLabel: string;
}

interface ToastItem {
  key: string;
  tradeId?: number;
  tournamentId?: number;
  path?: string;
  title: string;
  body: string;
  kind: 'incoming' | 'resolved' | 'reminder' | 'chat' | 'auction';
  timeLabel: string;
}

function nowTimeLabel() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function TradeNotificationCenter({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { dbUser } = useAuth();
  const [open, setOpen] = useState(false);
  const [incoming, setIncoming] = useState<TradeNotificationItem[]>([]);
  const [recent, setRecent] = useState<TradeNotificationItem[]>([]);
  const [reminders, setReminders] = useState<ActionReminderItem[]>([]);
  const [chatAlerts, setChatAlerts] = useState<ChatAlertItem[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [muted, setMuted] = useState<boolean>(() => (typeof window !== 'undefined' ? isSoundMuted() : false));
  const [snoozedUntil, setSnoozedUntil] = useState<number>(0);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission;
  });

  const seenTradeIdsRef = useRef<Set<number>>(new Set());
  const seenReminderKeysRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const pushToast = useCallback(
    (toast: ToastItem, sound: 'trade' | 'chat' | 'reminder' | 'gavel_sold' = 'reminder') => {
      setToasts((prev) => (prev.some((t) => t.key === toast.key) ? prev : [toast, ...prev].slice(0, 3)));
      playNotifySound(sound);
      const targetUrl = toast.path
        ? `${window.location.origin}${toast.path}`
        : toast.tournamentId
          ? `${window.location.origin}/tournaments/${toast.tournamentId}?tab=trades`
          : undefined;
      showBrowserNotification(toast.title, toast.body, toast.key, targetUrl);
    },
    [],
  );

  const loadNotifications = useCallback(() => {
    if (!dbUser) {
      setIncoming([]);
      setRecent([]);
      setReminders([]);
      return;
    }
    apiJson<{
      incoming: TradeNotificationItem[];
      recent: TradeNotificationItem[];
      reminders?: ActionReminderItem[];
    }>('/api/notifications/reminders')
      .then((res) => {
        const nextIncoming = res.incoming ?? [];
        const nextReminders = res.reminders ?? [];
        setIncoming(nextIncoming);
        setRecent(res.recent ?? []);
        setReminders(nextReminders);

        if (initializedRef.current) {
          for (const item of nextIncoming) {
            if (!seenTradeIdsRef.current.has(item.id)) {
              const offeredText = item.offeredPlayers.map((p) => p.name).join(', ');
              const requestedText = item.requestedPlayers.map((p) => p.name).join(', ');
              pushToast(
                {
                  key: `in-${item.id}`,
                  tradeId: item.id,
                  tournamentId: item.tournamentId,
                  title: `Trade Offer · ${item.fromFranchiseCode}`,
                  body: `${offeredText} for your ${requestedText} (${item.tournamentName})`,
                  kind: 'incoming',
                  timeLabel: nowTimeLabel(),
                },
                'trade',
              );
            }
          }
          for (const rem of nextReminders) {
            if (rem.priority === 'urgent' && !seenReminderKeysRef.current.has(rem.key)) {
              pushToast(
                {
                  key: `rem-${rem.key}`,
                  path: rem.path,
                  title: rem.title,
                  body: rem.body,
                  kind: rem.kind === 'auction_live' ? 'auction' : 'reminder',
                  timeLabel: nowTimeLabel(),
                },
                rem.kind === 'auction_live' ? 'gavel_sold' : 'reminder',
              );
            }
          }
        }

        nextIncoming.forEach((x) => seenTradeIdsRef.current.add(x.id));
        nextReminders.forEach((r) => seenReminderKeysRef.current.add(r.key));
        initializedRef.current = true;
      })
      .catch(() => {});
  }, [dbUser, pushToast]);

  useEffect(() => {
    initializedRef.current = false;
    seenTradeIdsRef.current.clear();
    seenReminderKeysRef.current.clear();
    loadNotifications();
    if (!dbUser) return;
    const id = window.setInterval(loadNotifications, 20000);
    return () => window.clearInterval(id);
  }, [dbUser, loadNotifications]);

  // Browser tab counter badge
  const totalCount = incoming.length + reminders.length + chatAlerts.length;
  const urgentCount =
    incoming.length +
    reminders.filter((r) => r.priority === 'urgent').length +
    chatAlerts.length;

  useEffect(() => {
    const base = 'POWERPLAY';
    document.title = totalCount > 0 ? `(${totalCount}) ${base} · Action Needed` : `${base} — Multiplayer IPL Cricket Simulator`;
    return () => {
      document.title = `${base} — Multiplayer IPL Cricket Simulator`;
    };
  }, [totalCount]);

  // Repeating realistic reminder nudge every 75s for unresolved trades, chats, auction, or match turns
  useEffect(() => {
    if (!dbUser || urgentCount === 0) return;
    const id = window.setInterval(() => {
      if (Date.now() < snoozedUntil) return;
      const firstChat = chatAlerts[0];
      const firstTrade = incoming[0];
      const firstUrgentRem = reminders.find((r) => r.priority === 'urgent');
      if (firstTrade) {
        pushToast(
          {
            key: `remind-trade-${firstTrade.id}-${Math.floor(Date.now() / 60000)}`,
            tradeId: firstTrade.id,
            tournamentId: firstTrade.tournamentId,
            title: `Reminder · Pending Trade from ${firstTrade.fromFranchiseCode}`,
            body: `${incoming.length} trade offer${incoming.length > 1 ? 's' : ''} awaiting your decision.`,
            kind: 'incoming',
            timeLabel: nowTimeLabel(),
          },
          'reminder',
        );
      } else if (firstChat) {
        pushToast(
          {
            key: `remind-chat-${firstChat.key}-${Math.floor(Date.now() / 60000)}`,
            path: firstChat.path,
            title: `Unread Chat · ${firstChat.senderName}`,
            body: `${chatAlerts.length} unread message${chatAlerts.length > 1 ? 's' : ''}: "${firstChat.body}"`,
            kind: 'chat',
            timeLabel: nowTimeLabel(),
          },
          'chat',
        );
      } else if (firstUrgentRem) {
        pushToast(
          {
            key: `remind-act-${firstUrgentRem.key}-${Math.floor(Date.now() / 60000)}`,
            path: firstUrgentRem.path,
            title: `Reminder · ${firstUrgentRem.title}`,
            body: firstUrgentRem.body,
            kind: firstUrgentRem.kind === 'auction_live' ? 'auction' : 'reminder',
            timeLabel: nowTimeLabel(),
          },
          firstUrgentRem.kind === 'auction_live' ? 'gavel_sold' : 'reminder',
        );
      }
    }, 75000);
    return () => window.clearInterval(id);
  }, [dbUser, urgentCount, incoming, reminders, chatAlerts, snoozedUntil, pushToast]);

  // Real-time push directly to user:${dbUser.id} room (Trade, Mega Auction, AND Chat!)
  useSocketRoom(dbUser ? `user:${dbUser.id}` : null, dbUser?.id, (msg) => {
    if (msg.type === 'trade_notification' && msg.payload) {
      const payload = msg.payload as {
        kind?: 'incoming' | 'resolved' | 'refresh';
        id?: number;
        tournamentId?: number;
        tournamentName?: string;
        fromFranchiseCode?: string;
        offeredPlayers?: Array<{ name: string }>;
        requestedPlayers?: Array<{ name: string }>;
        message?: string;
      };
      if (payload.kind === 'incoming' && payload.id && payload.tournamentId) {
        seenTradeIdsRef.current.add(payload.id);
        const offeredText = (payload.offeredPlayers ?? []).map((p) => p.name).join(', ');
        const requestedText = (payload.requestedPlayers ?? []).map((p) => p.name).join(', ');
        pushToast(
          {
            key: `in-${payload.id}`,
            tradeId: payload.id,
            tournamentId: payload.tournamentId,
            title: `Live Trade Offer · ${payload.fromFranchiseCode ?? 'TEAM'}`,
            body: `${offeredText} for your ${requestedText} (${payload.tournamentName ?? 'League'})`,
            kind: 'incoming',
            timeLabel: nowTimeLabel(),
          },
          'trade',
        );
      } else if (payload.kind === 'resolved' && payload.tournamentId && payload.message) {
        pushToast(
          {
            key: `res-${payload.id ?? Date.now()}`,
            tournamentId: payload.tournamentId,
            title: `Trade Update · ${payload.tournamentName ?? 'League'}`,
            body: payload.message,
            kind: 'resolved',
            timeLabel: nowTimeLabel(),
          },
          'reminder',
        );
      }
      loadNotifications();
    } else if (msg.type === 'auction_notification' && msg.payload) {
      const payload = msg.payload as {
        tournamentId?: number;
        title?: string;
        body?: string;
        path?: string;
      };
      if (payload.title && payload.body) {
        pushToast(
          {
            key: `auc-${payload.tournamentId ?? Date.now()}-${Date.now()}`,
            path: payload.path ?? (payload.tournamentId ? `/tournaments/${payload.tournamentId}?tab=auction` : undefined),
            title: payload.title,
            body: payload.body,
            kind: 'auction',
            timeLabel: nowTimeLabel(),
          },
          'gavel_sold',
        );
      }
      loadNotifications();
    } else if (msg.type === 'chat_notification' && msg.payload) {
      const payload = msg.payload as {
        kind?: 'league_chat' | 'match_chat';
        tournamentId?: number;
        tournamentName?: string;
        matchId?: number;
        matchNumber?: number;
        senderName?: string;
        body?: string;
        path?: string;
      };
      if (payload.body && payload.path) {
        const title =
          payload.kind === 'match_chat'
            ? `Match #${payload.matchNumber ?? ''} Chat · ${payload.senderName ?? 'Owner'}`
            : `${payload.tournamentName ?? 'League'} Chat · ${payload.senderName ?? 'Owner'}`;
        const item: ChatAlertItem = {
          key: `chat-${payload.path}-${Date.now()}`,
          title,
          senderName: payload.senderName ?? 'Owner',
          body: payload.body,
          path: payload.path,
          timeLabel: nowTimeLabel(),
        };
        setChatAlerts((prev) => [item, ...prev].slice(0, 8));
        pushToast(
          {
            key: item.key,
            path: item.path,
            title: item.title,
            body: item.body,
            kind: 'chat',
            timeLabel: item.timeLabel,
          },
          'chat',
        );
      }
    } else if (msg.type === 'ai_takeover_warning' && msg.payload) {
      const payload = msg.payload as {
        tournamentId?: number;
        tournamentName?: string;
        franchiseCode?: string;
        phase?: 'retention' | 'auction';
        key?: string;
      };
      if (payload.tournamentId && payload.phase) {
        const phaseLabel = payload.phase === 'retention' ? 'Retention' : 'Mega Auction';
        pushToast(
          {
            key: `takeover-${payload.key ?? Date.now()}-${Date.now()}`,
            path: `/tournaments/${payload.tournamentId}?tab=${payload.phase}`,
            title: `Action Needed (20s) · ${payload.franchiseCode ?? 'Team'}`,
            body: `Respond in ${phaseLabel} (${payload.tournamentName ?? 'League'}) within 20s or AI will temporarily step in (not matches).`,
            kind: 'reminder',
            timeLabel: nowTimeLabel(),
          },
          'reminder',
        );
      }
      loadNotifications();
    }
  });

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    if (open) document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const handleRespond = async (tradeId: number, approve: boolean) => {
    setBusyId(tradeId);
    try {
      await apiJson(`/api/trades/${tradeId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ approve }),
      });
      setToasts((prev) => prev.filter((t) => t.tradeId !== tradeId));
      loadNotifications();
    } catch {
      loadNotifications();
    } finally {
      setBusyId(null);
    }
  };

  const requestDesktopAlerts = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const res = await Notification.requestPermission();
      setNotifPerm(res);
      if (res === 'granted') {
        showBrowserNotification(
          'POWERPLAY OS Alerts Active',
          'You will now get notification bar alerts for Mega Auctions, Trade offers, and Chats.',
          'powerplay-welcome',
          window.location.origin,
        );
        playNotifySound('reminder');
      }
    } catch {
      // Ignore permission rejection
    }
  };

  const toggleSound = () => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
    if (!next) playNotifySound('reminder');
  };

  const snoozeFiveMinutes = () => {
    setSnoozedUntil(Date.now() + 5 * 60 * 1000);
    setToasts([]);
  };

  const triggerTestReminder = () => {
    pushToast(
      {
        key: `test-${Date.now()}`,
        title: 'Test Reminder · POWERPLAY',
        body: 'OS notification bar, chime, vibration, and floating alert banners are working!',
        kind: 'reminder',
        timeLabel: nowTimeLabel(),
      },
      'reminder',
    );
  };

  if (!dbUser) return null;

  const isSnoozed = Date.now() < snoozedUntil;

  // Render floating toasts into document.body via Portal so sticky header backdrop-blur NEVER clips them!
  const toastPortal =
    toasts.length > 0 && typeof document !== 'undefined'
      ? createPortal(
          <div className="fixed bottom-20 lg:bottom-4 left-3 right-3 sm:left-auto sm:right-4 z-[9999] flex flex-col gap-3 sm:w-[360px] pointer-events-none">
            {toasts.map((toast) => {
              const borderClass =
                toast.kind === 'incoming'
                  ? 'border-amber-400'
                  : toast.kind === 'chat'
                    ? 'border-emerald-400'
                    : toast.kind === 'auction'
                      ? 'border-fuchsia-400'
                      : 'border-cyan-400';
              const iconEl =
                toast.kind === 'incoming' ? (
                  <ArrowLeftRight className="w-4 h-4 text-amber-300 shrink-0" />
                ) : toast.kind === 'chat' ? (
                  <MessageSquare className="w-4 h-4 text-emerald-300 shrink-0" />
                ) : toast.kind === 'auction' ? (
                  <Gavel className="w-4 h-4 text-fuchsia-300 shrink-0" />
                ) : (
                  <BellRing className="w-4 h-4 text-cyan-300 shrink-0" />
                );
              const titleColor =
                toast.kind === 'incoming'
                  ? 'text-amber-200'
                  : toast.kind === 'chat'
                    ? 'text-emerald-200'
                    : toast.kind === 'auction'
                      ? 'text-fuchsia-200'
                      : 'text-cyan-200';
              return (
                <div
                  key={toast.key}
                  className={`pointer-events-auto rounded-xl bg-[#162440] border-2 ${borderClass} shadow-[0_20px_50px_rgba(0,0,0,0.8)] p-4 space-y-2.5 text-white`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {iconEl}
                      <div className="min-w-0">
                        <p className={`text-xs font-bold truncate ${titleColor}`}>{toast.title}</p>
                        <p className="text-[10px] font-mono text-slate-300">{toast.timeLabel}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setToasts((prev) => prev.filter((t) => t.key !== toast.key))}
                      className="text-slate-300 hover:text-white shrink-0 p-0.5 rounded"
                      aria-label="Dismiss notification"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <p className="text-xs text-slate-100 leading-relaxed break-words">{toast.body}</p>
                  <div className="flex items-center gap-2 pt-0.5">
                    {toast.kind === 'incoming' && toast.tradeId && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === toast.tradeId}
                          onClick={() => handleRespond(toast.tradeId!, true)}
                          className="px-3 py-1.5 rounded-lg bg-[#0D6E4F] hover:bg-emerald-500 hover:text-slate-950 text-xs font-bold text-white transition-colors"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          disabled={busyId === toast.tradeId}
                          onClick={() => handleRespond(toast.tradeId!, false)}
                          className="px-3 py-1.5 rounded-lg border border-slate-500 hover:bg-slate-700 text-xs font-semibold text-white transition-colors"
                        >
                          Decline
                        </button>
                      </>
                    )}
                    {toast.path ? (
                      <button
                        type="button"
                        onClick={() => {
                          setToasts((prev) => prev.filter((t) => t.key !== toast.key));
                          setChatAlerts((prev) => prev.filter((c) => c.key !== toast.key));
                          onNavigate(toast.path!);
                        }}
                        className="ml-auto px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-400/50 hover:bg-cyan-500/30 text-xs font-bold text-cyan-200"
                      >
                        Open Now
                      </button>
                    ) : toast.tournamentId ? (
                      <button
                        type="button"
                        onClick={() => {
                          setToasts((prev) => prev.filter((t) => t.key !== toast.key));
                          onNavigate(`/tournaments/${toast.tournamentId}?tab=trades`);
                        }}
                        className="ml-auto px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-400/50 hover:bg-cyan-500/30 text-xs font-bold text-cyan-200"
                      >
                        Open Trades
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <div className="relative" ref={panelRef}>
        <button
          type="button"
          onClick={() => {
            setOpen((v) => !v);
            loadNotifications();
          }}
          className={`relative p-2 rounded-lg border transition-colors cursor-pointer ${
            urgentCount > 0
              ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-100 hover:bg-cyan-500/30'
              : 'border-cyan-500/25 bg-[#142038] text-slate-200 hover:bg-[#1B2B4B] hover:text-white'
          }`}
          aria-label="Reminders, chats, and trade notifications"
        >
          {urgentCount > 0 ? <BellRing className="w-4 h-4 animate-pulse" /> : <Bell className="w-4 h-4" />}
          {totalCount > 0 && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-slate-950 text-[10px] font-mono font-bold flex items-center justify-center tabular-nums shadow-md">
              {totalCount}
            </span>
          )}
        </button>

        {open && (
          <div className="absolute right-0 mt-2 w-[370px] max-w-[92vw] rounded-xl bg-[#15233E] border-2 border-cyan-400/40 shadow-[0_24px_60px_rgba(0,0,0,0.75)] z-50 overflow-hidden">
            <div className="px-4 py-3 border-b border-cyan-500/25 flex items-center justify-between gap-2 bg-[#101A2E]">
              <div className="flex items-center gap-2">
                <BellRing className="w-4 h-4 text-cyan-300" />
                <span className="text-sm font-bold text-white">Alerts & Reminders ({totalCount})</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleSound}
                  title={muted ? 'Unmute alert sounds' : 'Mute alert sounds'}
                  className="p-1.5 rounded-md border border-slate-600 text-slate-200 hover:text-cyan-200 hover:border-cyan-400/50"
                >
                  {muted ? <VolumeX className="w-3.5 h-3.5 text-slate-400" /> : <Volume2 className="w-3.5 h-3.5 text-cyan-300" />}
                </button>
                <button
                  type="button"
                  onClick={triggerTestReminder}
                  className="px-2 py-1 rounded-md border border-cyan-400/40 text-[10px] font-bold text-cyan-200 hover:bg-cyan-500/20"
                >
                  Test Alert
                </button>
              </div>
            </div>

            {/* OS notification bar push permission & snooze */}
            <div className="px-4 py-2 bg-[#0F192D] border-b border-cyan-500/20 flex items-center justify-between gap-2 text-[11px]">
              {notifPerm === 'default' ? (
                <button
                  type="button"
                  onClick={requestDesktopAlerts}
                  className="font-bold text-cyan-300 hover:text-cyan-200"
                >
                  Enable Google / OS Push Bar
                </button>
              ) : notifPerm === 'granted' ? (
                <span className="text-emerald-300 font-semibold">OS Bar + Sound Alerts ON</span>
              ) : (
                <span className="text-amber-300 font-semibold">In-app + Sound active</span>
              )}
              {urgentCount > 0 && !isSnoozed ? (
                <button
                  type="button"
                  onClick={snoozeFiveMinutes}
                  className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                >
                  <Clock className="w-3 h-3" />
                  Snooze 5m
                </button>
              ) : isSnoozed ? (
                <button
                  type="button"
                  onClick={() => setSnoozedUntil(0)}
                  className="text-cyan-300 hover:text-cyan-200 font-semibold"
                >
                  Resume
                </button>
              ) : null}
            </div>

            <div className="max-h-[420px] overflow-y-auto divide-y divide-cyan-500/15">
              {/* Unread Chat Reminders */}
              {chatAlerts.length > 0 && (
                <div className="p-2.5 bg-emerald-500/[0.08] space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[11px] font-bold text-emerald-300 uppercase tracking-wide">
                      Unread Chats ({chatAlerts.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setChatAlerts([])}
                      className="text-[10px] text-slate-300 hover:text-white"
                    >
                      Clear all
                    </button>
                  </div>
                  {chatAlerts.map((ch) => (
                    <div key={ch.key} className="p-2.5 rounded-lg bg-[#101A2E]/90 border border-emerald-400/30 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-emerald-200 truncate">{ch.title}</span>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">{ch.timeLabel}</span>
                      </div>
                      <p className="text-xs text-slate-200 line-clamp-2">{ch.body}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setChatAlerts((prev) => prev.filter((x) => x.key !== ch.key));
                          setOpen(false);
                          onNavigate(ch.path);
                        }}
                        className="px-2.5 py-1 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[11px] font-semibold hover:bg-emerald-500/30"
                      >
                        Reply in Chat
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Live Action Reminders (Auction, Match Turns, Invites) */}
              {reminders.map((rem) => {
                const Icon = rem.kind === 'auction_live' ? Gavel : rem.kind === 'invite' ? Mail : Play;
                return (
                  <div key={rem.key} className="p-3.5 bg-cyan-500/[0.08] space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${rem.priority === 'urgent' ? 'text-amber-300' : 'text-cyan-300'}`} />
                        <p className="text-xs font-bold text-white truncate">{rem.title}</p>
                      </div>
                      {rem.priority === 'urgent' && (
                        <span className="text-[10px] font-mono font-bold uppercase text-amber-300 shrink-0">Action</span>
                      )}
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed">{rem.body}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onNavigate(rem.path);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-cyan-500/25 border border-cyan-400/50 hover:bg-cyan-500/35 text-cyan-100 text-xs font-semibold transition-colors"
                    >
                      Go Now
                    </button>
                  </div>
                );
              })}

              {/* Incoming Trade Offers */}
              {incoming.map((tr) => (
                <div key={tr.id} className="p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
                    <span className="font-bold text-amber-300 truncate">{tr.tournamentName}</span>
                    <span className="shrink-0">{tr.fromFranchiseCode} · {tr.initiatedBy === 'ai' ? 'AI' : 'Human'}</span>
                  </div>
                  <p className="text-xs text-slate-100 leading-relaxed">
                    Offers <strong className="text-white">{tr.offeredPlayers.map((p) => p.name).join(', ')}</strong> for your{' '}
                    <strong className="text-white">{tr.requestedPlayers.map((p) => p.name).join(', ')}</strong>
                    {tr.cashDiffLakhs !== 0 && (
                      <span className="font-mono text-emerald-300 ml-1">
                        ({tr.cashDiffLakhs > 0 ? `+${formatCurrencyLakhs(tr.cashDiffLakhs)}` : `-${formatCurrencyLakhs(Math.abs(tr.cashDiffLakhs))}`})
                      </span>
                    )}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === tr.id}
                      onClick={() => handleRespond(tr.id, true)}
                      className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-[#0D6E4F] hover:bg-emerald-500 hover:text-slate-950 text-white text-xs font-semibold disabled:opacity-40 transition-colors"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Accept
                    </button>
                    <button
                      type="button"
                      disabled={busyId === tr.id}
                      onClick={() => handleRespond(tr.id, false)}
                      className="flex-1 py-1.5 rounded-lg border border-slate-600 hover:bg-slate-700 text-slate-100 text-xs font-semibold disabled:opacity-40 transition-colors"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onNavigate(`/tournaments/${tr.tournamentId}?tab=trades`);
                      }}
                      className="p-1.5 rounded-lg border border-slate-600 hover:bg-slate-700 text-slate-200"
                      title="Open Trade Center"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}

              {totalCount === 0 && (
                <p className="p-5 text-xs text-slate-300 text-center">
                  All caught up! Real-time OS bar + chime alerts for Mega Auctions, Trades, and Chats appear automatically.
                </p>
              )}

              {recent.length > 0 && (
                <div className="p-3 bg-[#0E172A] space-y-2">
                  <p className="text-[11px] font-semibold text-slate-400">Recent Trade Activity</p>
                  {recent.slice(0, 4).map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
                      <span className="truncate">
                        {r.fromFranchiseCode} ↔ {r.toFranchiseCode}: {r.offeredPlayers.map((p) => p.name).join(', ')}
                      </span>
                      <span
                        className={`font-mono font-semibold uppercase shrink-0 ${
                          r.status === 'accepted'
                            ? 'text-emerald-400'
                            : r.status === 'rejected'
                              ? 'text-red-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {r.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {toastPortal}
    </>
  );
}
