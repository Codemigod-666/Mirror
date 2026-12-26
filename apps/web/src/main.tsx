import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, RequireAuth } from './auth';
import { AuthPage } from './pages/AuthPage';
import { WorkspacesPage } from './pages/WorkspacesPage';
import { BoardPage } from './pages/BoardPage';
import { JoinPage } from './pages/JoinPage';
import { takeTestToken } from './test-token';
import './styles.css';
import './theme.css';

void takeTestToken().then(() => createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/signup" element={<AuthPage mode="signup" />} />
        <Route path="/join/:token" element={<RequireAuth><JoinPage /></RequireAuth>} />
        <Route path="/" element={<RequireAuth><WorkspacesPage /></RequireAuth>} />
        <Route path="/w/:workspaceId" element={<RequireAuth><WorkspacesPage /></RequireAuth>} />
        <Route path="/b/:boardId" element={<RequireAuth><BoardPage /></RequireAuth>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  </BrowserRouter>,
));
