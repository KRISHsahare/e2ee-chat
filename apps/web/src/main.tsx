import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './index.css';
import { Session } from './session.ts';
import './styles/app.css';
import { applyTheme, savedTheme } from './theme.ts';
import { watchInstallOffer } from './ui/install.ts';
import { ErrorBoundary } from './ui/Notice.tsx';

try {
  applyTheme(savedTheme());
} catch (error) {
  // Storage is blocked. The session explains that; here it would leave the page blank.
  console.error(error);
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

watchInstallOffer();
const session = new Session();
void session.start();

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <App session={session} />
    </ErrorBoundary>
  </StrictMode>,
);
