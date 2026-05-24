import React from 'react';
import { createRoot } from 'react-dom/client';
import SpaceInvaders from '../SpaceInvaders';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <SpaceInvaders />
  </React.StrictMode>,
);
