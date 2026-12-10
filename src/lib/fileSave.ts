'use client';

/*
 * Save / Save As / opening files, the way a desktop program does it.
 *  - Desktop app: the first Save of a client asks where (Save client dialog, .rackdraw); after that Save writes back
 *    to the same file without asking; Save As always asks. Files opened from Explorer or File → Open are linked to
 *    their client, so Save writes back to them.
 *  - Browser: Save downloads the client as a .rackdraw file.
 * Which file a client is linked to (and what it held when last saved, to show unsaved changes) is remembered on this
 * computer only (prefs), never inside the file.
 */
import { ask, notify } from '@/components/MessageHost';
import { useEffect, useState } from 'react';
import { projectFileBytes, projectFilePayload, readProjectFile, safeName, saveProjectFile } from './export';
import { getPref, setPref, usePref } from './prefs';
import { checksum, packProtected, protectionOf, RACKDRAW_EXT, RACKDRAW_MIME, unprotect } from './rackdrawFile';
import { deriveSecret, makeCheck, passwordMatches, WrongPasswordError, type PasswordCheck, type Secret } from './fileCrypto';
import { downloadBlob } from './export';
import { askPassword, PASSWORD_ALT } from '@/components/PasswordHost';
import { askChoice } from '@/components/ChoiceHost';
import type { Project } from './types';
import { useCurrentProject, useDiagram } from '@/store/useDiagramStore';
import { showToast } from '@/components/Toast';

export interface DesktopBridge {
  save(bytes: Uint8Array, suggestedName: string, path: string | undefined, saveAs: boolean): Promise<{ path: string; name: string } | null>;
  onOpenFile(cb: (f: { path: string; name: string; bytes: Uint8Array }) => void): () => void;
  ready(): void;
  onOpenFailed?(cb: (r: { name: string; reason: string }) => void): () => void;
  onDownloadDone?(cb: (r: { state: string }) => void): () => void;
  openPath(path: string): Promise<boolean>;
  showInFolder(path: string): Promise<boolean>;
  fileInfo?(path: string): Promise<{ exists: boolean; mtime?: number; size?: number } | null>;
  pathOf(file: File): string;
  uiScale?(): Promise<UiScale>;
  setUiScale?(setting: 'auto' | number): Promise<{ setting: 'auto' | number; factor: number }>;
}

/** View → Interface size, from the desktop app. */
export interface UiScale { setting: 'auto' | number; factor: number; auto: number; sizes: number[] }

/** The desktop app's file bridge (electron/preload.cjs); undefined in a browser. */
export const desktop = (): DesktopBridge | undefined =>
  typeof window === 'undefined' ? undefined : (window as unknown as { rackdrawDesktop?: DesktopBridge }).rackdrawDesktop;

/** The file a client is linked to on this computer, if any. */
export const fileOf = (projectId: string) => getPref('fileLinks')[projectId];

/** Fields that change without the drawing changing (selection, on-screen measuring, timestamps). */
const VOLATILE = new Set(['selected', 'dragging', 'resizing', 'measured', 'updatedAt']);
/*
 * Signatures are remembered by client object (the store makes a new object for every edit, so the same object means
 * the same content), and the JSON of each page by page object, so a pause in typing on a big client only turns the
 * edited page into JSON again. The signature is the same as before (checksum of the whole file's JSON).
 */
const sigCache = new WeakMap<Project, { custom: unknown; sig: string }>();
const pageJsonCache = new WeakMap<object, string>();
const SIG_TOKEN = `__rackdraw_sig_${Math.random().toString(36).slice(2)}_`;
const SIG_TOKEN_RE = new RegExp(`"${SIG_TOKEN}(\\d+)__"`, 'g');
/** What the client's file holds, as a short signature: the same signature means nothing to save. */
export function contentSignature(p: Project): string {
  const custom = useDiagram.getState().customStencils;
  const hit = sigCache.get(p);
  if (hit && hit.custom === custom) return hit.sig;
  const payload = projectFilePayload(p);
  const pages: unknown = payload.project.pages;
  const pieces: string[] = [];
  const drop = (k: string, v: unknown) => (VOLATILE.has(k) ? undefined : v);
  const text = JSON.stringify(payload, function (this: unknown, k: string, v: unknown) {
    if (VOLATILE.has(k)) return undefined;
    // A page of the file is worked out from the client's page of the same place alone (projectFilePayload).
    const orig = this === pages ? p.pages[+k] : undefined;
    if (!orig || !v || typeof v !== 'object') return v;
    let json = pageJsonCache.get(orig);
    if (json === undefined) { json = JSON.stringify(v, drop); pageJsonCache.set(orig, json); }
    pieces.push(json);
    return `${SIG_TOKEN}${pieces.length - 1}__`;
  });
  const sig = checksum(pieces.length ? text.replace(SIG_TOKEN_RE, (_m, i: string) => pieces[+i]) : text);
  sigCache.set(p, { custom, sig });
  return sig;
}

export function linkFile(projectId: string, path: string, name: string, sig?: string, mtime?: number) {
  const prot = protection.get(projectId);
  setPref('fileLinks', { ...getPref('fileLinks'), [projectId]: { path, name, ...(sig ? { sig } : {}), ...(prot ? { protected: true, check: prot.check } : {}), ...(mtime ? { mtime } : {}) } });
}

/** Forgets a client's file (the client was deleted, or came back from a backup): Save then asks where. */
export function unlinkFiles(ids: Iterable<string>) {
  const links = { ...getPref('fileLinks') };
  let changed = false;
  for (const id of ids) if (links[id]) { delete links[id]; changed = true; }
  if (changed) setPref('fileLinks', links);
}

/** When the file last changed on disk; undefined when the desktop app can't tell. */
async function mtimeOf(path: string): Promise<number | undefined> {
  try { return (await desktop()?.fileInfo?.(path))?.mtime; } catch { return undefined; }
}

/** Whether the client's linked file is still on disk (true when it can't be checked, e.g. in the browser). */
export async function linkedFileExists(projectId: string): Promise<boolean> {
  const link = fileOf(projectId);
  const d = desktop();
  if (!link || !d?.fileInfo) return !!link;
  try {
    const info = await d.fileInfo(link.path);
    return info ? info.exists : true;
  } catch {
    return true;
  }
}

/*
 * Password protection. The key of each protected client is kept in memory only while RackDraw runs (never the
 * password, never on disk). Whether a client's file is protected — and a check value to recognise its password — is
 * remembered on this computer, so after a restart Save asks for the password instead of quietly writing the file
 * unprotected.
 */
const protection = new Map<string, { secret?: Secret; check: PasswordCheck }>();

/** Remembers (or forgets) on this computer that a client's file is protected, with or without a linked file. */
function rememberProtection(projectId: string, check: PasswordCheck | undefined) {
  const all = { ...getPref('protectedClients') };
  if (check) all[projectId] = check;
  else delete all[projectId];
  setPref('protectedClients', all);
}

/** Whether the client's file is password-protected (in this session or as remembered). */
export function isProtected(projectId: string) {
  return protection.has(projectId) || !!fileOf(projectId)?.protected || !!getPref('protectedClients')[projectId];
}

/** Message after a wrong password: after a few tries, the file may be damaged rather than the password wrong. */
export const wrongPassword = (tries: number) => (tries >= 3 ? 'Wrong password. Try again — or the file may be damaged (a damaged file looks the same as a wrong password).' : 'Wrong password. Try again.');

/** The key to protect the client's file with; asks for the password after a restart. null = cancelled. */
async function secretFor(projectId: string, fileName: string): Promise<Secret | null | undefined> {
  const mem = protection.get(projectId);
  if (mem?.secret) return mem.secret;
  const link = fileOf(projectId);
  const check = mem?.check ?? (link?.protected ? link.check : undefined) ?? getPref('protectedClients')[projectId];
  if (!check) return undefined; // not protected
  let error: string | undefined;
  for (;;) {
    const pw = await askPassword({ title: 'Password needed', message: `"${fileName}" is password-protected. Enter its password to save it (it stays protected).`, error, okLabel: 'Save', altLabel: 'Forgot it?' });
    if (pw === null) return null;
    if (pw === PASSWORD_ALT) {
      // The client on this computer is not encrypted: it can always be saved as a new file with a new password.
      if (!await ask(`Save this client as a NEW file with a new password instead?\n\n"${fileName}" is not changed (it keeps its old password). Nothing on this computer is lost.`)) continue;
      const npw = await askPassword({ title: 'Password for the new file', message: 'Choose a password for the new file. Save then asks where to put it.', confirm: true, okLabel: 'Choose where to save' });
      if (npw === null) return null;
      const [secret, fresh] = await Promise.all([deriveSecret(npw), makeCheck(npw)]);
      protection.set(projectId, { secret, check: fresh });
      rememberProtection(projectId, fresh);
      const links = { ...getPref('fileLinks') };
      delete links[projectId];
      setPref('fileLinks', links);
      return secret;
    }
    if (await passwordMatches(pw, check)) {
      const secret = await deriveSecret(pw);
      protection.set(projectId, { secret, check });
      return secret;
    }
    error = 'Wrong password. Try again.';
  }
}

/** The bytes of the client's file: protected when it is. null = cancelled (no password given). */
async function fileBytes(projectId: string, fileName: string): Promise<Uint8Array | null> {
  const s = useDiagram.getState();
  const plain = projectFileBytes(s.projects[projectId]);
  const secret = await secretFor(projectId, fileName);
  if (secret === null) return null;
  return secret ? packProtected(plain, secret) : plain;
}

/**
 * File → Password: protect the client's file with a password, change it, or remove it; then save. Changing or
 * removing it after a restart needs the current password first.
 */
export async function setClientPassword(): Promise<void> {
  const s = useDiagram.getState();
  const p = s.projects[s.currentId];
  if (!p) return;
  const name = fileOf(p.id)?.name ?? `${safeName(p.name)}${RACKDRAW_EXT}`;
  const was = isProtected(p.id);
  if (was && !protection.get(p.id)?.secret) {
    // Prove it's yours before changing it.
    if ((await secretFor(p.id, name)) === null) return;
  }
  const pw = await askPassword({
    title: was ? 'Change or remove the password' : 'Protect with a password',
    message: was
      ? `"${name}" is protected. Type a new password, or remove the password.`
      : `Anyone opening "${name}" will need this password — in RackDraw, from email, a shared folder or a USB stick.\nThe copy RackDraw keeps on this computer and exports (PDF, Visio, Word…) are not protected.`,
    confirm: true, allowRemove: was, okLabel: was ? 'Change and save' : 'Protect and save',
  });
  if (pw === null) return;
  if (pw === '') {
    if (!await ask(`Remove the password from "${name}"? The file will open without a password.`)) return;
    protection.delete(p.id);
    rememberProtection(p.id, undefined);
    const link = fileOf(p.id);
    if (link) setPref('fileLinks', { ...getPref('fileLinks'), [p.id]: { path: link.path, name: link.name, ...(link.sig ? { sig: link.sig } : {}) } });
  } else {
    const [secret, check] = await Promise.all([deriveSecret(pw), makeCheck(pw)]);
    protection.set(p.id, { secret, check });
    rememberProtection(p.id, check);
  }
  const r = await saveClient();
  if (r) showToast(pw === '' ? `Password removed: ${r.name}` : `Protected: ${r.name}`);
}

/**
 * A copy of the client as a file, e.g. before it is deleted (password-protected when its file is). 'saved' (desktop:
 * written where the user chose), 'started' (browser download), or null when no copy was made.
 */
export async function saveClientCopy(p: Project): Promise<'saved' | 'started' | null> {
  const name = `${safeName(p.name)}${RACKDRAW_EXT}`;
  const bytes = await fileBytes(p.id, fileOf(p.id)?.name ?? name);
  if (!bytes) return null;
  const d = desktop();
  if (!d) {
    downloadBlob(name, new Blob([bytes as BlobPart], { type: RACKDRAW_MIME }));
    return 'started';
  }
  try {
    return (await d.save(bytes, name, undefined, true)) ? 'saved' : null;
  } catch (e) {
    notify(`The copy could not be saved: ${(e as Error).message}`);
    return null;
  }
}

/** Puts a file at the top of File → Recent (ten kept). */
export function addRecent(path: string, name: string) {
  if (!path) return;
  const rest = getPref('recentFiles').filter((r) => r.path.toLowerCase() !== path.toLowerCase());
  setPref('recentFiles', [{ path, name, at: Date.now() }, ...rest].slice(0, 10));
}
export function removeRecent(path: string) {
  setPref('recentFiles', getPref('recentFiles').filter((r) => r.path.toLowerCase() !== path.toLowerCase()));
}

/** The save in progress: saves run one at a time, so a second Ctrl+S can't overtake the first with older content. */
let saving: Promise<unknown> | null = null;

/** File → Save (Ctrl+S) and Save As (Ctrl+Shift+S) for the current client. Resolves with the file, or null if cancelled. */
export async function saveClient(as = false): Promise<{ path: string; name: string } | null> {
  while (saving) await saving.catch(() => undefined);
  const run = saveNow(as);
  saving = run;
  try {
    return await run;
  } finally {
    if (saving === run) saving = null;
  }
}

async function saveNow(as: boolean): Promise<{ path: string; name: string } | null> {
  const s = useDiagram.getState();
  const p = s.projects[s.currentId];
  if (!p) return null;
  const d = desktop();
  const suggested = `${safeName(p.name)}${RACKDRAW_EXT}`;
  const bytes = await fileBytes(p.id, fileOf(p.id)?.name ?? suggested);
  if (!bytes) return null;
  if (!d) {
    if (isProtected(p.id)) downloadBlob(suggested, new Blob([bytes as BlobPart], { type: RACKDRAW_MIME }));
    else saveProjectFile(p);
    showToast(`Downloaded ${suggested}`);
    return { path: '', name: suggested };
  }
  try {
    // Someone (another client in this app, another PC, a restored copy) changed the file since this client last
    // saved or opened it: don't overwrite their work without asking.
    const link = fileOf(p.id);
    let saveAs = as;
    if (!as && link?.mtime && d.fileInfo) {
      const info = await d.fileInfo(link.path).catch(() => null);
      if (info?.exists && info.mtime && Math.abs(info.mtime - link.mtime) > 1) {
        const go = await askChoice({
          title: `"${link.name}" was changed`,
          message: `The file was changed since this client was last saved to it or opened from it (by another copy, another computer or another program). Replacing it loses those changes.`,
          choices: [{ label: 'Replace it', value: 'replace', danger: true }, { label: 'Save as a new file', value: 'new', primary: true }],
        });
        if (!go) return null;
        saveAs = go === 'new';
      }
    }
    // An older .json client file isn't linked (it is saved as a new .rackdraw), but Save suggests its folder.
    const r = await d.save(bytes, suggested, link?.path ?? openedFrom.get(p.id), saveAs);
    if (!r) return null;
    linkFile(p.id, r.path, r.name, contentSignature(p), await mtimeOf(r.path));
    addRecent(r.path, r.name);
    showToast(`Saved to ${r.name}`);
    return r;
  } catch (e) {
    notify(`The client could not be saved: ${(e as Error).message}\n\nTry Save As to pick another place (the disk may be full or the folder read-only).`);
    return null;
  }
}

/**
 * Opens a client file (double-clicked in Explorer, File → Open or Recent in the desktop app). A file that is already
 * open as a client goes to that client unless you choose to open the saved file again as another one.
 */
/** Older client files (.rackdraw.json / .netcraft.json) opened this session, by client: where Save suggests a name. */
const openedFrom = new Map<string, string>();

export async function openClientFile(file: File, path: string): Promise<void> {
  const s = useDiagram.getState();
  const links = getPref('fileLinks');
  const already = path ? Object.entries(links).find(([id, l]) => s.projects[id] && l.path.toLowerCase() === path.toLowerCase())?.[0] : undefined;
  if (already) {
    const again = await ask(`"${file.name}" is already open as the client "${s.projects[already].name}".\n\nOpen the saved file as another client, or go to the one that is open?\n\n(The other client isn't linked to the file: its first Save asks for a new name, so the two never overwrite each other.)`, { ok: 'Open as another client', cancel: 'Go to the open client' });
    if (!again) { s.openProject(already); return; }
  }
  // A password-protected file: ask for the password, then read the drawing inside.
  let toRead = file;
  let opened: { secret: Secret; check: PasswordCheck } | null = null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (protectionOf(bytes)) {
    let error: string | undefined;
    for (let tries = 1; ; tries++) {
      const pw = await askPassword({ title: 'Password needed', message: `"${file.name}" is password-protected.`, error, okLabel: 'Open' });
      if (pw === null) return;
      try {
        const { inner, secret } = await unprotect(bytes, pw);
        toRead = new File([inner as BlobPart], file.name);
        opened = { secret, check: await makeCheck(pw) };
        break;
      } catch (e) {
        if (!(e instanceof WrongPasswordError)) throw e;
        error = wrongPassword(tries);
      }
    }
  }
  const { project, stencils, dropped } = await readProjectFile(toRead);
  s.importProject(project, stencils);
  const newId = useDiagram.getState().currentId;
  if (opened) {
    protection.set(newId, opened);
    rememberProtection(newId, opened.check);
  }
  if (path) addRecent(path, file.name);
  if (path && !/\.rackdraw$/i.test(path)) openedFrom.set(newId, path);
  if (dropped) {
    // Not linked: Save must not write the file back without the items that couldn't be read.
    notify(`${dropped} damaged item${dropped === 1 ? '' : 's'} in "${file.name}" could not be opened and ${dropped === 1 ? 'was' : 'were'} left out.\n\nThe file itself is not changed: Save asks for a new name, so the original stays as it is.`);
    return;
  }
  // Linked only to .rackdraw files: an older .json file is saved as a new .rackdraw file (Save asks where). A file
  // already linked to another open client stays that client's.
  if (path && /\.rackdraw$/i.test(path) && !already) {
    const opened = useDiagram.getState().projects[useDiagram.getState().currentId];
    linkFile(opened.id, path, file.name, contentSignature(opened), await mtimeOf(path));
  }
}

/** File → Recent: opens the file again; a file that has gone is taken off the list. */
export async function openRecent(path: string, name: string) {
  const d = desktop();
  if (!d) return;
  if (!(await d.openPath(path))) {
    removeRecent(path);
    notify(`"${name}" isn't there any more (moved, renamed or deleted). It has been taken off the list.`);
  }
}

/** Explorer with the file selected. */
export async function showFileInFolder(path: string) {
  const d = desktop();
  if (d && !(await d.showInFolder(path))) notify('That file isn\'t there any more (moved, renamed or deleted).');
}

/**
 * The current client's file and whether it has changes not saved to it. Worked out a moment after the edits stop,
 * so typing stays fast on big drawings.
 */
export function useFileStatus(): { name: string; path: string; dirty: boolean; locked: boolean } | null {
  const project = useCurrentProject();
  const links = usePref('fileLinks');
  const link = links[project.id];
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!link) return;
    const t = setTimeout(() => setDirty(!!link.sig && contentSignature(project) !== link.sig), 700);
    return () => clearTimeout(t);
  }, [project, link]);
  return link ? { name: link.name, path: link.path, dirty: !!link.sig && dirty, locked: isProtected(project.id) } : null;
}
