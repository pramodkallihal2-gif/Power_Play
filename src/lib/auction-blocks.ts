// Shared auction block taxonomy matching IPL Mega Auction sets (capped/uncapped, Indian/overseas, role)

export const AUCTION_BLOCK_ORDER = [
  'Marquee Set',
  'Indian Capped Batters',
  'Overseas Capped Batters',
  'Indian Capped Wicketkeepers',
  'Overseas Capped Wicketkeepers',
  'Indian Capped All-Rounders',
  'Overseas Capped All-Rounders',
  'Indian Capped Bowlers',
  'Overseas Capped Bowlers',
  'Indian Uncapped Batters',
  'Overseas Uncapped Batters',
  'Indian Uncapped Wicketkeepers',
  'Overseas Uncapped Wicketkeepers',
  'Indian Uncapped All-Rounders',
  'Overseas Uncapped All-Rounders',
  'Indian Uncapped Bowlers',
  'Overseas Uncapped Bowlers',
] as const;

export type AuctionBlockName = (typeof AUCTION_BLOCK_ORDER)[number];

export interface BlockablePlayer {
  isOverseas: boolean;
  isCapped?: boolean | null;
  role: string;
  overallRating: number;
}

export function getAuctionBlock(player: BlockablePlayer): AuctionBlockName {
  const capped = player.isCapped !== false;
  if (capped && player.overallRating >= 88) {
    return 'Marquee Set';
  }
  const region = player.isOverseas ? 'Overseas' : 'Indian';
  const status = capped ? 'Capped' : 'Uncapped';
  const roleLabel =
    player.role === 'wicketkeeper'
      ? 'Wicketkeepers'
      : player.role === 'all_rounder'
        ? 'All-Rounders'
        : player.role === 'bowler'
          ? 'Bowlers'
          : 'Batters';
  return `${region} ${status} ${roleLabel}` as AuctionBlockName;
}

export function getAuctionBlockRank(blockName: string): number {
  const idx = AUCTION_BLOCK_ORDER.indexOf(blockName as AuctionBlockName);
  return idx === -1 ? AUCTION_BLOCK_ORDER.length : idx;
}
