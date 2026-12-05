/// <reference types="vite/client" />
import type { LegadoApi } from '../shared/ipcApi';

declare global {
  interface Window {
    legado: LegadoApi;
  }
}
