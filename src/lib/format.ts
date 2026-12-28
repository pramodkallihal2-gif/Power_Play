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
