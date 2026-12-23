import { toast } from './toast.js';

/** Clipboard API first; a hidden textarea covers sandboxed iframes and plain http. */
export async function copyText(text, label = 'Copied') {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    ok = legacyCopy(text);
  }
  if (ok) toast(label);
  else toast('The browser blocked copying. Select the text and press Ctrl+C.', { kind: 'warn' });
  return ok;
}

function legacyCopy(text) {
  const focused = document.activeElement;
  const area = document.createElement('textarea');
  area.value = text;
  area.readOnly = true;
  area.className = 'copy-buffer';
  // Inside a modal dialog everything outside it is inert, so the buffer goes in there.
  (document.querySelector('dialog[open]') ?? document.body).append(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  area.remove();
  focused?.focus?.();
  return ok;
}

export function downloadText(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`Downloaded ${name}`);
}
