import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  franchises,
  players,
  tournaments,
  tournamentSquadPlayers,
  tournamentTeams,
  users,
} from '../db/schema.ts';
import { selectAiRetentions } from './ai-manager.ts';
import { broadcastRoom, broadcastUser, isUserPresentInTournament } from './ws-hub.ts';

export type TakeoverPhase = 'retention' | 'auction';

export const TAKEOVER_RESPONSE_WINDOW_MS = 20_000; // 20 seconds in-web countdown before AI takeover
export const OWNER_AWAY_DETECT_MS = 12_000; // Wait 12s away before sending the reminder countdown
export const OWNER_HTTP_ACTIVE_MS = 18_000;

export interface TakeoverReminderRecord {
  key: string;
  tournamentId: number;
  teamId: number;
  ownerUserId: number | null;
  franchiseCode: string;
  phase: TakeoverPhase;
  status: 'warning' | 'ai_active';
  warnedAt: number;
  takeoverAt: number;
  whatsappStatus: 'sent_api' | 'manual_link' | 'no_phone';
  whatsappUrl: string;
  phoneMasked: string;
  emailStatus?: 'sent_api' | 'manual_link' | 'no_email';
  mailtoUrl?: string;
  emailMasked?: string;
  ntfyStatus?: 'sent_free' | 'not_configured' | 'failed';
  ntfyUrl?: string;
  channelsSent?: string[];
  message: string;
  provider?: string;
}

const reminders = new Map<string, TakeoverReminderRecord>();
const lastOwnerHttpActive = new Map<string, number>(); // `${phase}:${tid}:${teamId}` -> ms
const retentionSweepInFlight = new Set<number>();
let lastRetentionSweepCheck = 0;

function keyFor(phase: TakeoverPhase, tournamentId: number, teamId: number): string {
  return `${phase}:${tournamentId}:${teamId}`;
}

export function markOwnerResponded(phase: TakeoverPhase, tournamentId: number, teamId: number): boolean {
  lastOwnerHttpActive.set(keyFor(phase, tournamentId, teamId), Date.now());
  const k = keyFor(phase, tournamentId, teamId);
  const existed = reminders.has(k);
  if (existed) {
    reminders.delete(k);
  }
  return existed;
}

export function isOwnerRecentlyHttpActive(phase: TakeoverPhase, tournamentId: number, teamId: number): boolean {
  const ts = lastOwnerHttpActive.get(keyFor(phase, tournamentId, teamId)) ?? 0;
  return Date.now() - ts <= OWNER_HTTP_ACTIVE_MS;
}

export function getReminderForTeam(
  phase: TakeoverPhase,
  tournamentId: number,
  teamId: number,
): TakeoverReminderRecord | null {
  return reminders.get(keyFor(phase, tournamentId, teamId)) ?? null;
}

export function listRemindersForTournament(
  phase: TakeoverPhase,
  tournamentId: number,
): TakeoverReminderRecord[] {
  const out: TakeoverReminderRecord[] = [];
  for (const r of reminders.values()) {
    if (r.phase === phase && r.tournamentId === tournamentId) {
      out.push(r);
    }
  }
  return out;
}

export function clearTournamentPhaseReminders(phase: TakeoverPhase, tournamentId: number): void {
  for (const [k, r] of reminders.entries()) {
    if (r.phase === phase && r.tournamentId === tournamentId) {
      reminders.delete(k);
    }
  }
}

export async function triggerWhatsappTakeoverReminder(params: {
  phase: TakeoverPhase;
  tournamentId: number;
  tournamentName: string;
  teamId: number;
  franchiseCode: string;
  ownerUserId: number | null;
  forceResend?: boolean;
}): Promise<TakeoverReminderRecord> {
  const { phase, tournamentId, tournamentName, teamId, franchiseCode, ownerUserId, forceResend } = params;
  const k = keyFor(phase, tournamentId, teamId);
  const existing = reminders.get(k);
  if (existing && !forceResend) {
    if (existing.status === 'warning' && Date.now() >= existing.takeoverAt) {
      existing.status = 'ai_active';
      reminders.set(k, existing);
    }
    return existing;
  }

  let ownerName = 'Owner';
  if (ownerUserId) {
    const [u] = await db
      .select({ displayName: users.displayName })
      .from(users)
      .where(eq(users.id, ownerUserId))
      .limit(1);
    ownerName = u?.displayName ?? 'Owner';
  }

  const phaseLabel = phase === 'retention' ? 'Retention' : 'Mega Auction';
  const message =
    `Hi ${ownerName}, your franchise ${franchiseCode} needs action in ${phaseLabel} (${tournamentName}). ` +
    `Respond in the app within 20 seconds or AI will temporarily take over your ${phaseLabel.toLowerCase()} decisions (NOT matches).`;

  const now = Date.now();
  const record: TakeoverReminderRecord = {
    key: k,
    tournamentId,
    teamId,
    ownerUserId,
    franchiseCode,
    phase,
    status: 'warning',
    warnedAt: now,
    takeoverAt: now + TAKEOVER_RESPONSE_WINDOW_MS,
    whatsappStatus: 'no_phone',
    whatsappUrl: '',
    phoneMasked: '',
    emailStatus: 'no_email',
    mailtoUrl: '',
    emailMasked: '',
    ntfyStatus: 'not_configured',
    ntfyUrl: '',
    channelsSent: ['in-web'],
    message,
  };
  reminders.set(k, record);

  if (ownerUserId) {
    broadcastUser(ownerUserId, 'ai_takeover_warning', {
      ...record,
      tournamentName,
    });
  }
  broadcastRoom(`tournament:${tournamentId}`, phase === 'auction' ? 'auction_update' : 'tournament_update', {
    tournamentId,
    event: 'takeover_reminder',
    phase,
    teamId,
    franchiseCode,
    takeoverAt: record.takeoverAt,
    channelsSent: record.channelsSent,
  });

  return record;
}

/**
 * Evaluates all away human owners for a tournament phase ('retention' | 'auction').
 * - Online/responded owners: immediately cancel any reminder & return control.
 * - Away owners: send WhatsApp reminder + start 20-second countdown.
 * - Only AFTER 20 seconds with no response: mark teamId as eligible for AI takeover in that phase ONLY.
 */
export async function syncPhaseTakeoverState(params: {
  phase: TakeoverPhase;
  tournamentId: number;
  tournamentName: string;
  teamRows: Array<{
    id: number;
    isAi: boolean;
    aiTakeoverActive: boolean;
    ownerUserId: number | null;
    franchiseCode: string;
    needsAction: boolean;
  }>;
}): Promise<{
  aiTakeoverTeamIds: Set<number>;
  changed: boolean;
  activeReminders: TakeoverReminderRecord[];
}> {
  const { phase, tournamentId, tournamentName, teamRows } = params;
  const aiTakeoverTeamIds = new Set<number>();
  const activeReminders: TakeoverReminderRecord[] = [];
  let changed = false;
  const now = Date.now();

  for (const t of teamRows) {
    const k = keyFor(phase, tournamentId, t.id);

    // Permanent AI teams or teams whose action is already done (e.g. retention confirmed)
    if (t.isAi || t.aiTakeoverActive || !t.needsAction) {
      if (reminders.delete(k)) changed = true;
      continue;
    }

    // If owner is active via HTTP or WebSocket right now, cancel reminder and keep human control
    const httpActive = isOwnerRecentlyHttpActive(phase, tournamentId, t.id);
    const wsPresent = t.ownerUserId
      ? isUserPresentInTournament(tournamentId, t.ownerUserId, OWNER_AWAY_DETECT_MS)
      : false;

    if (httpActive || wsPresent) {
      if (reminders.delete(k)) changed = true;
      continue;
    }

    // Owner is away! Start or progress 20s WhatsApp reminder -> AI takeover countdown
    let rec = reminders.get(k);
    if (!rec) {
      rec = await triggerWhatsappTakeoverReminder({
        phase,
        tournamentId,
        tournamentName,
        teamId: t.id,
        franchiseCode: t.franchiseCode,
        ownerUserId: t.ownerUserId,
      });
      changed = true;
    } else if (rec.status === 'warning' && now >= rec.takeoverAt) {
      rec.status = 'ai_active';
      reminders.set(k, rec);
      changed = true;
    }

    activeReminders.push(rec);
    if (rec.status === 'ai_active') {
      aiTakeoverTeamIds.add(t.id);
    }
  }

  return { aiTakeoverTeamIds, changed, activeReminders };
}

/**
 * Background sweep for RETENTION phase ONLY.
 * Sends a WhatsApp reminder to any away/unresponsive human owner before AI locks their retentions
 * after 20 seconds of no response. NEVER touches matches!
 */
export async function sweepRetentionTakeovers(
  onAllRetentionsComplete: (tournamentId: number) => Promise<void>,
): Promise<void> {
  const now = Date.now();
  if (now - lastRetentionSweepCheck < 2500) return;
  lastRetentionSweepCheck = now;

  const activeRetentionTournaments = await db
    .select({
      id: tournaments.id,
      name: tournaments.name,
      totalPurseLakhs: tournaments.totalPurseLakhs,
      maxRetentions: tournaments.maxRetentions,
      retentionCostLakhs: tournaments.retentionCostLakhs,
    })
    .from(tournaments)
    .where(eq(tournaments.status, 'retention'));

  for (const t of activeRetentionTournaments) {
    if (retentionSweepInFlight.has(t.id)) continue;
    retentionSweepInFlight.add(t.id);
    try {
      const teamRows = await db
        .select({
          team: tournamentTeams,
          franchise: franchises,
        })
        .from(tournamentTeams)
        .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
        .where(eq(tournamentTeams.tournamentId, t.id));

      const { aiTakeoverTeamIds, changed } = await syncPhaseTakeoverState({
        phase: 'retention',
        tournamentId: t.id,
        tournamentName: t.name,
        teamRows: teamRows.map((tr) => ({
          id: tr.team.id,
          isAi: tr.team.isAi,
          aiTakeoverActive: tr.team.aiTakeoverActive,
          ownerUserId: tr.team.ownerUserId,
          franchiseCode: tr.franchise.code,
          needsAction: !tr.team.retentionConfirmed,
        })),
      });

      let lockedAny = false;
      for (const teamId of aiTakeoverTeamIds) {
        const entry = teamRows.find((tr) => tr.team.id === teamId);
        if (!entry || entry.team.retentionConfirmed) continue;

        const eligible = await db
          .select()
          .from(players)
          .where(eq(players.defaultFranchiseCode, entry.franchise.code));
        const pickedIds = selectAiRetentions(eligible, t.maxRetentions, t.retentionCostLakhs, t.totalPurseLakhs);
        let totalCost = 0;

        await db.transaction(async (tx) => {
          const [fresh] = await tx
            .select({ retentionConfirmed: tournamentTeams.retentionConfirmed })
            .from(tournamentTeams)
            .where(eq(tournamentTeams.id, teamId))
            .for('update');
          if (!fresh || fresh.retentionConfirmed) return;

          for (let i = 0; i < pickedIds.length; i++) {
            const slotCost = t.retentionCostLakhs[i] ?? t.retentionCostLakhs[t.retentionCostLakhs.length - 1] ?? 400;
            totalCost += slotCost;
            await tx
              .insert(tournamentSquadPlayers)
              .values({
                tournamentId: t.id,
                teamId,
                playerId: pickedIds[i],
                acquisitionType: 'retained',
                priceLakhs: slotCost,
              })
              .onConflictDoNothing();
          }

          await tx
            .update(tournamentTeams)
            .set({
              purseRemainingLakhs: t.totalPurseLakhs - totalCost,
              retentionConfirmed: true,
            })
            .where(eq(tournamentTeams.id, teamId));
          lockedAny = true;
        });

        reminders.delete(keyFor('retention', t.id, teamId));
      }

      if (lockedAny) {
        const afterTeams = await db
          .select({ retentionConfirmed: tournamentTeams.retentionConfirmed })
          .from(tournamentTeams)
          .where(eq(tournamentTeams.tournamentId, t.id));
        if (afterTeams.length > 0 && afterTeams.every((x) => x.retentionConfirmed)) {
          clearTournamentPhaseReminders('retention', t.id);
          await onAllRetentionsComplete(t.id);
        }
        broadcastRoom(`tournament:${t.id}`, 'tournament_update', {
          tournamentId: t.id,
          event: 'retention_ai_takeover',
        });
      } else if (changed) {
        broadcastRoom(`tournament:${t.id}`, 'tournament_update', {
          tournamentId: t.id,
          event: 'takeover_reminder_sync',
        });
      }
    } catch (err) {
      console.error(`Retention sweep error for tournament ${t.id}:`, err);
    } finally {
      retentionSweepInFlight.delete(t.id);
    }
  }
}
