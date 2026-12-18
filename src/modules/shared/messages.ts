// Content script -> background: save one file.
export const MSG_DOWNLOAD = 'rdt-download';
// Content script <-> background port for long jobs (mux, zip) with progress.
export const PORT_JOB = 'rdt-job';
// Background <-> offscreen document.
export const OFFSCREEN_JOB = 'rdt-offscreen-job';
export const OFFSCREEN_PROGRESS = 'rdt-offscreen-progress';
export const OFFSCREEN_REVOKE = 'rdt-offscreen-revoke';
// Background / popup -> content script.
export const MSG_CONTEXT_DOWNLOAD = 'rdt-context-download';
export const MSG_COMMAND_DOWNLOAD = 'rdt-command-download';
export const MSG_BULK_DOWNLOAD = 'rdt-bulk-download';
export const MSG_BULK_COUNT = 'rdt-bulk-count';
