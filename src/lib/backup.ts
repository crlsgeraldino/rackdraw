'use client';

/**
 * File → Back up everything / Restore from backup: one file with every client, the custom stencils, your templates,
 * Version History and your price book, so the whole workspace can be kept safe or moved to another computer.
 */
import { downloadBlob } from './export';
import { getPref, setPref } from '@/lib/prefs';
import { snapshotVersions, useDiagram, type StoredVersions } from '@/store/useDiagramStore';
import type { Project, StencilDef } from './types';
import type { Template } from './templates';
import { protectText, unlockJson } from './fileCrypto';

export interface BackupFile {
  format: 'rackdraw-backup';
  version: 1;
  createdAt: number;
  projects: Record<string, Project>;
  customStencils: Record<string, StencilDef>;
  templates: Record<string, Template>;
  versions?: StoredVersions;
  prefs?: { priceBook?: Record<string, number>; favorites?: string[] };
  /** Password-protected backups only: which clients' files are protected (a check value per client, never the
   *  password), so a client restored on another computer is saved protected again. */
  protectedClients?: Record<string, import('./fileCrypto').PasswordCheck>;
}

/** Downloads the backup; with a password it is protected (File → Restore asks for it). */
export async function downloadBackup(password?: string) {
  const s = useDiagram.getState();
  await s.loadVersions();
  const b: BackupFile = {
    format: 'rackdraw-backup',
    version: 1,
    createdAt: Date.now(),
    projects: s.projects,
    customStencils: s.customStencils,
    templates: s.templates,
    versions: snapshotVersions(),
    prefs: { priceBook: getPref('priceBook'), favorites: getPref('favorites') },
    ...(password ? { protectedClients: protectedChecks(Object.keys(s.projects)) } : {}),
  };
  const day = new Date().toISOString().slice(0, 10);
  const text = JSON.stringify(b);
  const body = password ? JSON.stringify(await protectText(text, password)) : text;
  downloadBlob(`rackdraw-backup-${day}${password ? '-protected' : ''}.json`, new Blob([body], { type: 'application/json' }));
  return Object.keys(b.projects).length;
}

/** The password check of every protected client (as remembered on this computer). */
function protectedChecks(ids: string[]) {
  const links = getPref('fileLinks');
  const mem = getPref('protectedClients');
  const out: Record<string, import('./fileCrypto').PasswordCheck> = {};
  for (const id of ids) {
    const c = mem[id] ?? (links[id]?.protected ? links[id].check : undefined);
    if (c) out[id] = c;
  }
  return out;
}

/** Reads a backup; a protected one asks for its password through `ask` (null = cancelled). */
export async function readBackup(file: File, ask?: (error?: string) => Promise<string | null>): Promise<BackupFile | null> {
  let j: unknown;
  try {
    j = JSON.parse(await file.text());
  } catch {
    throw new Error('That file is not a RackDraw backup (it could not be read).');
  }
  j = await unlockJson(j, ask);
  if (j === null) return null;
  const b = j as BackupFile;
  if (b?.format !== 'rackdraw-backup') throw new Error('That file is not a RackDraw backup. To open one client, use File → Open.');
  if (b.version > 1) throw new Error('This backup was made by a newer version of RackDraw. Update RackDraw, then restore it.');
  if (!b.projects || typeof b.projects !== 'object') throw new Error('This backup has no clients in it.');
  return b;
}

/** Adds everything in the backup; clients already here are kept, and a client with the same id comes in as a copy. */
export async function restoreBackup(b: BackupFile) {
  await useDiagram.getState().loadVersions();
  const result = useDiagram.getState().restoreBackup(b);
  // Restored clients aren't linked to any file: the file may hold newer work, so their first Save asks where.
  const links = { ...getPref('fileLinks') };
  for (const id of result.ids.values()) delete links[id];
  setPref('fileLinks', links);
  // Clients whose files were password-protected stay protected (their next Save asks for the password).
  if (b.protectedClients && typeof b.protectedClients === 'object') {
    const prot = { ...getPref('protectedClients') };
    for (const [oldId, check] of Object.entries(b.protectedClients)) {
      const id = result.ids.get(oldId);
      const c = check as { salt?: unknown; iterations?: unknown };
      if (id && c && typeof c === 'object' && typeof c.salt === 'string' && typeof c.iterations === 'number' && typeof (c as { hash?: unknown }).hash === 'string') prot[id] = check;
    }
    setPref('protectedClients', prot);
  }
  if (b.prefs?.priceBook && typeof b.prefs.priceBook === 'object') {
    const prices = Object.fromEntries(Object.entries(b.prefs.priceBook).filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v >= 0));
    setPref('priceBook', { ...prices, ...getPref('priceBook') });
  }
  if (Array.isArray(b.prefs?.favorites)) setPref('favorites', [...new Set([...getPref('favorites'), ...b.prefs.favorites.filter((x): x is string => typeof x === 'string')])]);
  return result;
}
