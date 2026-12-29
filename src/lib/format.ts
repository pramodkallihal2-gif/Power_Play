export function formatCurrencyLakhs(lakhs: number): string {
  if (lakhs >= 100) {
    const cr = lakhs / 100;
    return `₹${cr.toFixed(cr % 1 === 0 ? 0 : 2)} Cr`;
  }
  return `₹${lakhs} L`;
}

export function formatOvers(legalBalls: number): string {
  const overs = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${overs}.${balls}`;
}

export function formatNrr(nrr: number): string {
  const sign = nrr > 0 ? '+' : '';
  return `${sign}${nrr.toFixed(3)}`;
}

export function formatRole(role: string): string {
  switch (role) {
    case 'batter':
      return 'Batter';
    case 'bowler':
      return 'Bowler';
    case 'all_rounder':
      return 'All-rounder';
    case 'wicketkeeper':
      return 'Wicketkeeper';
    default:
      return role;
  }
}

export type PlayerCapacityCategory = 'batter' | 'wicketkeeper' | 'all_rounder' | 'pace_bowler' | 'spinner';

export function isSpinStyle(bowlingStyle?: string | null): boolean {
  const s = (bowlingStyle ?? '').toLowerCase();
  return (
    s.includes('spin') ||
    s.includes('offbreak') ||
    s.includes('legbreak') ||
    s.includes('orthodox') ||
    s.includes('chinaman') ||
    s.includes('wrist')
  );
}

export function getPlayerCapacity(player: { role: string; bowlingStyle?: string | null }): {
  label: string;
  shortLabel: string;
  category: PlayerCapacityCategory;
  badgeClass: string;
} {
  const spin = isSpinStyle(player.bowlingStyle);
  const styleLower = (player.bowlingStyle ?? '').toLowerCase();
  const hasBowling = Boolean(styleLower && styleLower !== 'none');

  if (player.role === 'wicketkeeper') {
    return {
      label: 'Wicketkeeper',
      shortLabel: 'WK',
      category: 'wicketkeeper',
      badgeClass: 'bg-amber-500/20 border-amber-400/50 text-amber-200',
    };
  }
  if (player.role === 'all_rounder') {
    if (spin) {
      return {
        label: 'Spin All-Rounder',
        shortLabel: 'Spin AR',
        category: 'all_rounder',
        badgeClass: 'bg-fuchsia-500/20 border-fuchsia-400/50 text-fuchsia-200',
      };
    }
    if (hasBowling) {
      return {
        label: 'Pace All-Rounder',
        shortLabel: 'Pace AR',
        category: 'all_rounder',
        badgeClass: 'bg-violet-500/20 border-violet-400/50 text-violet-200',
      };
    }
    return {
      label: 'All-Rounder',
      shortLabel: 'AR',
      category: 'all_rounder',
      badgeClass: 'bg-purple-500/20 border-purple-400/50 text-purple-200',
    };
  }
  if (player.role === 'bowler') {
    if (spin) {
      return {
        label: 'Spinner',
        shortLabel: 'Spin',
        category: 'spinner',
        badgeClass: 'bg-teal-500/20 border-teal-400/50 text-teal-200',
      };
    }
    return {
      label: 'Pace Bowler',
      shortLabel: 'Pace',
      category: 'pace_bowler',
      badgeClass: 'bg-sky-500/20 border-sky-400/50 text-sky-200',
    };
  }
  return {
    label: 'Batter',
    shortLabel: 'BAT',
    category: 'batter',
    badgeClass: 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200',
  };
}

export function formatStage(stage: string): string {
  switch (stage) {
    case 'registration':
      return 'Registration';
    case 'review':
      return 'AI Allocation Review';
    case 'retention':
      return 'Retention';
    case 'auction':
      return 'Mega Auction';
    case 'league':
      return 'League Stage';
    case 'playoffs':
      return 'Playoffs';
    case 'completed':
      return 'Completed';
    case 'qualifier1':
      return 'Qualifier 1';
    case 'eliminator':
      return 'Eliminator';
    case 'qualifier2':
      return 'Qualifier 2';
    case 'final':
      return 'Final';
    default:
      return stage;
  }
}

export function nextBidIncrementLakhs(currentBidLakhs: number): number {
  if (currentBidLakhs < 100) return 10;
  if (currentBidLakhs < 200) return 20;
  if (currentBidLakhs < 500) return 25;
  if (currentBidLakhs < 1000) return 50;
  return 100;
}

export function formatDateTime(iso: string | Date, timezone = 'Asia/Kolkata'): string {
  try {
    const date = typeof iso === 'string' ? new Date(iso) : iso;
    return new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: timezone,
    }).format(date);
  } catch {
    return new Date(iso).toLocaleString();
  }
}
