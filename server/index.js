import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openStore } from './db.js';
import { createApp } from './app.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const port = Number(process.env.PORT ?? 5173);
const store = openStore(process.env.PLSTUDIO_DB ?? join(root, 'data', 'plstudio.db'));
const server = createApp({ store, publicDir: join(root, 'public') });

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Try: PORT=${port + 1} npm start` : e.message);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => console.log(`PL Studio is running at http://localhost:${port}`));

const stop = () => { server.close(() => { store.close(); process.exit(0); }); server.closeAllConnections(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
