/**
 * Commands the ribbon sends to parts of the window that own the state for them (the canvas owns the Find bar,
 * the Shapes window owns its import dialogs). Plain DOM events keep those components independent.
 */
export const FIND_EVENT = 'netcraft:find';
export const PALETTE_EVENT = 'netcraft:palette';

export type PaletteAction = 'import-image' | 'import-visio' | 'import-library' | 'export-all';

export const openFind = (replace = false) => window.dispatchEvent(new CustomEvent(FIND_EVENT, { detail: { replace } }));
export const paletteAction = (action: PaletteAction) => window.dispatchEvent(new CustomEvent(PALETTE_EVENT, { detail: action }));

/** F2 (Visio: edit text): the item id whose text to edit in place. */
export const EDIT_TEXT_EVENT = 'netcraft:edit-text';
/** Right-click → Save selection as picture: detail is 'png' or 'svg'. */
export const SAVE_SELECTION_EVENT = 'netcraft:save-selection';
/** File → New client… and File → Open…, from outside the ribbon (the first-run welcome). */
export const NEW_CLIENT_EVENT = 'netcraft:new-client';
export const OPEN_FILE_EVENT = 'netcraft:open-file';
export const startNewClient = () => window.dispatchEvent(new Event(NEW_CLIENT_EVENT));
export const startOpenFile = () => window.dispatchEvent(new Event(OPEN_FILE_EVENT));
/** F1: open the keyboard shortcuts list. */
export const SHORTCUTS_EVENT = 'netcraft:shortcuts';
/** Data → Port Map (or a device's "Port map" button): detail is the device id to show first, if any. */
export const PORT_MAP_EVENT = 'netcraft:port-map';
export const openPortMap = (nodeId?: string) => window.dispatchEvent(new CustomEvent(PORT_MAP_EVENT, { detail: nodeId }));
/** Review → Change Log. */
export const CHANGE_LOG_EVENT = 'netcraft:change-log';
export const openChangeLog = () => window.dispatchEvent(new Event(CHANGE_LOG_EVENT));
/** Help (F1, the ? button): detail is the topic to open (see HelpDialog), else Getting started. */
export const HELP_EVENT = 'netcraft:help';
export const openHelp = (section?: string) => window.dispatchEvent(new CustomEvent(HELP_EVENT, { detail: section }));
/** Data → Switch Config (or a switch's Port Map): detail is the switch to show first, if any. */
export const SWITCH_CONFIG_EVENT = 'netcraft:switch-config';
export const openSwitchConfig = (nodeId?: string) => window.dispatchEvent(new CustomEvent(SWITCH_CONFIG_EVENT, { detail: nodeId }));
