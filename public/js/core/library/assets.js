import { FILES } from '../library.js';
import { Bytes, dict } from '../values.js';

/** Files that become a part of the program. The disk is taken as it was at the start: what a program writes later changes nothing. */

const encoder = new TextEncoder();
const bytesOf = (data) => (typeof data === 'string' ? new Bytes([...encoder.encode(data)]) : data);
/** The files in a folder and in those inside of it, by their paths from there. Hidden ones stay out. */
const inside = (path) => Object.keys(FILES).filter((f) => f.startsWith(`${path}/`)).map((f) => f.slice(path.length + 1)).filter((f) => !/(^|\/)\./.test(f)).sort();

/** Why `assets.text`, `assets.bytes` or `assets.folder` cannot take this path, or null. */
export function assetProblem(name, path) {
  if (path.split('/').some((p) => ['', '.', '..'].includes(p)) || /[\\\0]/.test(path)) return `"${path}" is no path for \`assets\`: it starts at the folder of the project and stays in there, like "public/logo.png"`;
  const isFile = Object.hasOwn(FILES, path), isFolder = Object.keys(FILES).some((f) => f.startsWith(`${path}/`));
  if (!isFile && !isFolder) return `there is no ${path}. A path in \`assets\` starts at the folder of the project`;
  if (name === 'folder') return isFile ? `${path} is a file, and no folder. \`assets.text\` and \`assets.bytes\` take one file` : inside(path).length ? null : `there are no files in the folder ${path}`;
  if (isFolder) return `${path} is a folder. \`assets.folder\` takes all that is in there`;
  return name === 'text' && typeof FILES[path] !== 'string' ? `${path} is no text in UTF-8. \`assets.bytes\` takes any file` : null;
}
export const notWrittenOut = (name) => `\`assets.${name}\` needs a path that is written out here, as the file becomes a part of the program. \`files.read\` takes any path while the program runs`;

// The checker has looked at every path.
export const ASSETS = {
  'assets.text': (rt, [path]) => FILES[path],
  'assets.bytes': (rt, [path]) => bytesOf(FILES[path]),
  'assets.folder': (rt, [path]) => dict(inside(path).map((f) => [f, bytesOf(FILES[`${path}/${f}`])]), rt.how),
};
