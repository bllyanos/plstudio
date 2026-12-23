import { autosave, restoreWorkspace } from './autosave.js';
import { undo } from './store.js';
import { mountTopbar } from './ui/topbar.js';
import { jumpToField, mountWizard } from './ui/wizard.js';
import { mountSimulator } from './ui/simulator.js';
import { mountExport } from './ui/export.js';
import { mountLibrary, saveCurrent } from './ui/library.js';
import { toast } from './ui/toast.js';

const ready = await restoreWorkspace();
const openExport = mountExport();
const openLibrary = mountLibrary();
mountTopbar({ save: saveCurrent, openLibrary, openExport, jumpTo: jumpToField });
mountWizard({ openExport });
const simulator = mountSimulator();
if (ready) autosave();
else toast('Running without the database: designs will not be saved.', { kind: 'info' });

// Colors change without animation until the first paint is done.
requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.add('ready')));

addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const key = e.key.toLowerCase();
  const typing = e.target instanceof HTMLElement && e.target.matches('textarea, input[type=text]');
  if (key === 's') { e.preventDefault(); saveCurrent(); } else if (document.querySelector('dialog[open]')) return;
  else if (key === 'enter' && !typing) { e.preventDefault(); simulator.run(); } else if (key === 'z' && !e.shiftKey && !typing && undo()) { e.preventDefault(); toast('Undone', { kind: 'info' }); }
});
