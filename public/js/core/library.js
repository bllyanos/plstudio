import { float } from './values.js';

/** What the simulator offers in place of an operating system: C functions, files, and packages for both. */

const T = (name, ...args) => ({ name, args });
const bytes = (text) => new TextEncoder().encode(text).length;

/** The C functions an `extern` can declare, with their real meaning. */
export const C_LIBRARY = {
  strlen: { params: [T('String')], ret: T('Int'), fn: (text) => bytes(String(text)) },
  abs: { params: [T('Int')], ret: T('Int'), fn: (n) => (n < 0 ? -n : n) },
  sqrt: { params: [T('Float')], ret: T('Float'), fn: (x) => float(Math.sqrt(Number(x?.v ?? x))) },
  toupper: { params: [T('Int')], ret: T('Int'), fn: (c) => (c >= 97 && c <= 122 ? c - 32 : c) },
  getpid: { params: [], ret: T('Int'), fn: () => 4021 },
};

/** The disk of the simulator. */
export const FILES = { 'prices.txt': 'tea 4\njam 7', 'notes.txt': 'Buy tea', 'public/index.html': '<h1>Tea</h1>\n', 'public/app.css': 'h1 { color: green }\n' };

/** Where the parts of a large standard library live when it is kept small. */
export const PACKAGES = { http: ['httpGet'], files: ['readFile', 'readLines', 'open', 'close', 'readAll', 'readLine', 'writeLine'] };
