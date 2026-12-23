import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './index.css';
import { Session } from './session.ts';
import './styles/app.css';
import { applyTheme, savedTheme } from './theme.ts';
import { ErrorBoundary } from './ui/Notice.tsx';

applyTheme(savedTheme());

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

const session = new Session();
void session.start();

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <App session={session} />
    </ErrorBoundary>
  </StrictMode>,
);
