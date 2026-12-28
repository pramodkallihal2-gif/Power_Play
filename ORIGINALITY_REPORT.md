# POWERPLAY — Project Report & Originality Documentation

**Project Title:** POWERPLAY — Multiplayer IPL Franchise Cricket Tournament Simulator  
**Author / Owner:** Pramod Kallihal  
**Repository Package:** Git-ready Full-Stack Source Code  
**Report Date:** December 2026  

---

## 1. Executive Summary

**POWERPLAY** is an original, full-stack, real-time multiplayer IPL franchise management and ball-by-ball cricket tournament simulator. Unlike static scoreboards, spreadsheet trackers, or single-player fantasy mockups, POWERPLAY implements a **server-authoritative competitive platform** where up to 10 human owners (with intelligent AI franchises automatically filling remaining slots) create private or public tournaments, retain players, participate in a live block-wise Mega Auction with real-time bidding and voice rooms, trade players during the league stage, pick Playing XIs and Impact Player pools, configure fielding placements, simulate realistic ball-by-ball matches, and compete through playoffs for the championship trophy and individual awards (Orange Cap, Purple Cap, Best Strike Rate, Best Economy, and Player of the Match).

---

## 2. Originality & Unique Engineering Contributions

Every major subsystem in POWERPLAY was engineered specifically for this application rather than assembled from off-the-shelf cricket templates:

1. **Custom Ball-by-Ball Cricket Simulation Engine (`src/server/cricket-engine.ts`)**
   - Server-authoritative delivery outcome engine modeling batter vs. bowler ratings, pitch conditions, phase dynamics (Powerplay / Middle / Death overs), strike rotation, extras, wickets, run-rate pressure, and second-innings chase targets.
   - Interactive match controls supporting *Bowl Next Ball*, *Skip Over* (preserving human bowling-change prompts at end of over), *Skip Innings*, and *Auto-Sim My Decisions*.
   - Impact Player contender selection submitted alongside the Playing XI and manual/AI field placement visualizer (`src/components/FieldVisualizer.tsx`, `src/lib/fielding.ts`).

2. **Real-Time Block-Wise Mega Auction Engine (`src/server/auction-service.ts`, `src/lib/auction-blocks.ts`)**
   - Players are organized into authentic IPL-style bidding blocks (*Marquee Set*, *Indian/Overseas Capped/Uncapped* × *Batters / Wicketkeepers / All-Rounders / Bowlers*).
   - Per-tournament concurrency lock (`resolvingAuctions`) and a server-side 1.5-second expiration sweeper (`sweepExpiredAuctionLots`) guarantee auctions never stall at `0s` and reject late bids after lot expiry.
   - Audible auction hall experience with Web Audio gavel/bid chimes, synthesized crowd reaction, and toggleable Web Speech API live auctioneer callouts.

3. **Autonomous AI Franchise Manager (`src/server/ai-manager.ts`)**
   - Fills unclaimed franchise slots up to the 10-team league format.
   - Evaluates squad balance, overseas slots, and remaining purse during Mega Auctions, sets bowling/fielding tactics in matches, proposes/responds to player trades, and automatically simulates AI-vs-AI fixtures positioned between human matches.

4. **Multi-Channel Real-Time Sync & WebRTC Voice Rooms (`src/server/ws-hub.ts`, `src/components/VoiceRoomBar.tsx`)**
   - Custom WebSocket hub handling room subscriptions, live presence, auction updates, match deliveries, private match chat, league chat, trade alerts, and user-targeted push notifications (`user:<id>`).
   - Built-in peer-to-peer WebRTC microphone voice rooms for live Mega Auctions and active matches, including passive `voice_watch` support so owners can inspect the live speaker roster before joining the mic.

5. **Realistic Reminder, Sound & OS Notification Bar System (`src/components/TradeNotificationCenter.tsx`, `src/lib/notify-sound.ts`)**
   - Service Worker-backed OS notifications (`showNotification`) for live Mega Auctions, trade requests, unread league/match chats, and pending match turns.
   - Repeating 75-second reminder nudges, 5-minute snooze, sound mute toggle, tab-title unread counter, and custom synthesized victory anthem fanfare / defeat sting audio.
   - Portal-rendered notification toasts and modals (`createPortal(..., document.body)`) preventing clipping behind translucent sticky headers.

6. **Live League-Stage Trade Window (`src/server/trade-service.ts`, `src/components/TradesPanel.tsx`)**
   - Supports human-to-human, human-to-AI, and AI-to-human player + cash trades strictly restricted to active league phases (automatically locked for playoffs).
   - Server-side purse, squad-size, and overseas-cap validation with transactional database updates.

7. **Installable Progressive Web App & Standalone Delivery (`vite.config.ts`, `src/hooks/usePWAInstall.ts`)**
   - Full PWA manifest, Workbox offline caching, automatic hiding of the install/download button when running in installed display modes (`standalone`, `minimal-ui`, `fullscreen`, `window-controls-overlay`), and WhatsApp tournament invite sharing.

8. **Cyber Indigo-Slate Broadcast UI & Admin Governance (`src/index.css`, `src/pages/ProfileSettingsAdminPage.tsx`)**
   - Custom cyber broadcast design system (`#0E1629` base, electric cyan `#22D3EE` and emerald `#10B981` accents, blueprint grid overlays).
   - Platform administration console with live active match tracking by owner name/email and tournament termination controls.

---

## 3. Verified Codebase Metrics

| Layer / Module | Files | Lines of Code | Responsibilities |
| :--- | ---: | ---: | :--- |
| Server Entry (`server.ts`) | 1 | 2,828 | Express REST API (60 routes), Vite middleware, WS boot, auction sweeper |
| Backend Engines (`src/server/`) | 8 | 4,815 | Cricket simulation, auction, AI manager, trades, scheduling, WS hub, seeding |
| Frontend Pages (`src/pages/`) | 7 | 4,671 | Dashboard, Explore, Create Tournament, Tournament Hub, Match Room, Players, Profile/Settings/Admin |
| UI Components (`src/components/`) | 12 | 3,630 | AuctionHall, FieldVisualizer, VoiceRoomBar, NotificationCenter, Trades, Squads, Retentions, Layout, PWA |
| Database Layer (`src/db/`) | 3 | 576 | Drizzle ORM schema (17 PostgreSQL tables), connection pool, config |
| Shared Libraries (`src/lib/`) | 6 | 603 | Auction blocks, fielding rules, audio/notifications, Firebase helpers, formatting |
| Custom Hooks (`src/hooks/`) | 2 | 179 | WebSocket room sync, PWA installation state detection |
| Seed Data (`src/data/`) | 1 | 425 | IPL franchises and player database seed definitions |
| **Total Source & Config (`.ts`, `.tsx`, `.css`, `.html`, `.json`)** | **52** | **18,700** | Full-stack TypeScript monorepo |

---

## 4. Relational Database Architecture (PostgreSQL via Drizzle ORM)

The backend persists all authoritative state across **17 normalized relational tables**:

1. `users` — Authenticated profiles, roles (`user` / `admin`), Firebase UID linkage
2. `franchises` — Official IPL franchise metadata and colors
3. `players` — Master player catalog (ratings, roles, capped/uncapped, overseas flags, base prices)
4. `tournaments` — Tournament rules (default IPL rule: 18–25 squad, max 8 overseas, ₹120 Cr purse), invite codes, lifecycle phase
5. `tournament_teams` — Ownership mapping (human or AI), remaining purse, standings stats, NRR
6. `tournament_invitations` — Private invite workflows and accept/decline status
7. `tournament_squad_players` — Retained, auctioned, and traded roster assignments
8. `auction_states` — Live lot pointer, timer expiry, current block, status
9. `auction_bids` — Immutable bid ledger with concurrency-safe bidding history
10. `matches` — Fixtures, live JSONB match state, toss, result, POTM
11. `match_lineups` — Playing XI & Impact Player contenders per team
12. `match_deliveries` — Ball-by-ball persistent event log
13. `player_match_stats` — Batting and bowling box scores driving tournament leaderboards
14. `tournament_messages` — League-wide chat room history
15. `match_messages` — Private per-match owner chat history
16. `player_trades` — Trade proposals, cash differentials, statuses, and audit trail
17. `reports` — Moderation/support reports reviewed by administrators

---

## 5. REST API Overview (60 Endpoints)

| API Group | Endpoint Count | Examples / Scope |
| :--- | ---: | :--- |
| Tournaments & Auction | 26 | Create, join via invite code, retentions, Mega Auction init/bid/tick, squads, chat, delete |
| Matches & Simulation | 17 | Toss, openers, Playing XI + Impact pool, bowl next ball, skip over/innings, field edits, match chat |
| Profile / User (`/api/me`) | 3 | Session sync, profile updates, tournament participation |
| Administration | 3 | Active matches monitor, report moderation, tournament termination |
| Trades | 2 | Create league trade offer, accept/reject trade |
| Notifications | 2 | Trade feed, live actionable reminders (auction, match turn, invites) |
| Catalog & Utilities | 7 | Health check, franchises, players, dashboard, standalone app download |
| **Total** | **60** | Secured with Firebase ID token verification & server-side validation (`zod`) |

---

## 6. Security, Data Integrity & Concurrency Controls

- **Authentication & RBAC:** Firebase Authentication tokens are verified server-side via `firebase-admin` middleware (`src/middleware/auth.ts`). Administrator endpoints enforce role checks.
- **Input Validation:** Request bodies validated strictly with `zod` schemas before database writes.
- **Concurrency Safety:** Per-tournament async locks protect auction lot resolution, and expired-bid rejection prevents race conditions during the final second.
- **Secret Hygiene:** No private server secrets or `.env` files are committed to version control (only `.env.example` placeholder keys are tracked).
- **Safe Output Encoding:** Dynamic URLs and HTML embedded in the standalone downloadable launcher are validated and escaped before rendering.

---

## 7. Statement of Originality & Git Readiness

This archive contains the clean source code, configuration, static visual assets, database schema, and documentation for **POWERPLAY**. Generated build artifacts (`dist/`, `dev-dist/`), installed dependencies (`node_modules/`), environment secrets (`.env`), temporary session logs, and internal cache directories have been excluded so the repository is ready for immediate initialization and push to Git:

```bash
git init
git add .
git commit -m "Initial commit: POWERPLAY multiplayer IPL simulator"
git branch -M main
git remote add origin <YOUR_GITHUB_REPO_URL>
git push -u origin main
```

---

## 8. Technology Stack Summary

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4, Lucide Icons, `vite-plugin-pwa`
- **Backend:** Node.js, Express 4, TypeScript (`tsx`), `ws` WebSocket Server, `zod`
- **Database:** PostgreSQL (Cloud SQL `asia-south1`), Drizzle ORM
- **Auth & Real-Time:** Firebase Authentication, Firebase Admin SDK, WebSockets, WebRTC Audio
- **Audio & Notifications:** Web Audio API, Web Speech API, Service Worker Notifications API
