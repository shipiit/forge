import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import { DashboardApp } from './dashboard/App';
import { basePath } from './dashboard/lib/address';

/**
 * The dashboard, as the agent serves it.
 *
 * A separate entry from the marketing site on purpose: somebody who deploys
 * this should get their run log at the address they opened, not a landing page
 * about the product they already installed.
 *
 * The mount path is not known at build time. The server stamps it into the
 * page, so one bundle works at / under `forge dashboard` and at /usage on a
 * hosted App.
 */
const base = basePath(document.querySelector<HTMLMetaElement>('meta[name="forge-base"]')?.content);
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <React.StrictMode>
      <BrowserRouter basename={base}>
        <DashboardApp />
      </BrowserRouter>
    </React.StrictMode>,
  );
}
