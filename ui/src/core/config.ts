/** Storage namespace; the lab build uses its own so tests never touch real data. */
declare const __NS__: string | undefined;
export const NS = typeof __NS__ === 'string' ? __NS__ : 'luma';
export const APP_VERSION = '0.3.0';
