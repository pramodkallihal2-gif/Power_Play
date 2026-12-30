import { useEffect, useState } from 'react';
import { AuthProvider } from './context/AuthContext.tsx';
import { VoiceProvider, useVoice } from './context/VoiceContext.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { Layout } from './components/Layout.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { ExplorePage } from './pages/ExplorePage.tsx';
import { CreateTournamentPage } from './pages/CreateTournamentPage.tsx';
import { PlayersPage } from './pages/PlayersPage.tsx';
import { TournamentHubPage } from './pages/TournamentHubPage.tsx';
import { MatchRoomPage } from './pages/MatchRoomPage.tsx';
import { AdminPage, ProfilePage, SettingsPage, StatisticsHubPage } from './pages/ProfileSettingsAdminPage.tsx';

function RouterShell() {
  const { requestNavigate } = useVoice();
  const [fullUrl, setFullUrl] = useState(
    () => `${window.location.pathname}${window.location.search}`,
  );

  useEffect(() => {
    const onPop = () => setFullUrl(`${window.location.pathname}${window.location.search}`);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = (path: string) => {
    if (path === fullUrl) return;
    const go = () => {
      window.history.pushState({}, '', path);
      setFullUrl(path);
      window.scrollTo({ top: 0 });
    };
    requestNavigate(path, go);
  };

  const [pathname, searchStr] = fullUrl.split('?');
  const searchParams = new URLSearchParams(searchStr ?? '');

  const tournamentMatch = pathname.match(/^\/tournaments\/(\d+)$/);
  const matchRoomMatch = pathname.match(/^\/matches\/(\d+)$/);

  let breadcrumb = 'Dashboard';
  let content = <DashboardPage onNavigate={navigate} />;

  if (pathname === '/my-tournaments') {
    breadcrumb = 'My Tournaments';
    content = <DashboardPage onNavigate={navigate} onlyMine />;
  } else if (pathname === '/explore') {
    breadcrumb = 'Explore Tournaments';
    content = <ExplorePage onNavigate={navigate} />;
  } else if (pathname === '/create') {
    breadcrumb = 'Create Tournament';
    content = <CreateTournamentPage onNavigate={navigate} />;
  } else if (pathname === '/players') {
    breadcrumb = 'Player Database';
    content = <PlayersPage />;
  } else if (pathname === '/statistics') {
    breadcrumb = 'Statistics';
    content = <StatisticsHubPage onNavigate={navigate} />;
  } else if (pathname === '/profile') {
    breadcrumb = 'Profile';
    content = <ProfilePage />;
  } else if (pathname === '/settings') {
    breadcrumb = 'Settings';
    content = <SettingsPage />;
  } else if (pathname === '/admin') {
    breadcrumb = 'Administration';
    content = <AdminPage />;
  } else if (tournamentMatch) {
    breadcrumb = `Tournament #${tournamentMatch[1]}`;
    content = (
      <TournamentHubPage
        tournamentId={Number(tournamentMatch[1])}
        inviteCodeFromUrl={searchParams.get('code') ?? undefined}
        initialTab={searchParams.get('tab') ?? undefined}
        onNavigate={navigate}
      />
    );
  } else if (matchRoomMatch) {
    breadcrumb = `Match Room #${matchRoomMatch[1]}`;
    content = <MatchRoomPage matchId={Number(matchRoomMatch[1])} onNavigate={navigate} />;
  }

  return (
    <Layout currentPath={pathname} onNavigate={navigate} breadcrumb={breadcrumb}>
      {content}
    </Layout>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <VoiceProvider>
        <RouterShell />
        <AuthModal />
        <OfflineIndicator />
      </VoiceProvider>
    </AuthProvider>
  );
}
