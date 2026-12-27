import { lazy, Suspense } from 'react';
import { RequireAuth, useAuth } from '../auth';
import { WorkspacesPage } from './WorkspacesPage';

// its own file, so board links and logged-in people never download it
const LandingPage = lazy(() => import('./LandingPage'));

// the front door: visitors see what Mirro is, people who are logged in see their boards
export function HomePage() {
  const { user, loading, error } = useAuth();
  if (!user && !loading && !error) return <Suspense fallback={null}><LandingPage /></Suspense>;
  return <RequireAuth><WorkspacesPage /></RequireAuth>;
}
