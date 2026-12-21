declare const __OTTO_VERSION__: string;

/** Replaced at build time with the package version. */
export const VERSION: string = typeof __OTTO_VERSION__ === 'string' ? __OTTO_VERSION__ : 'dev';
