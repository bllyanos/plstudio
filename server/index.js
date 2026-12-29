import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openStore } from './db.js';
import { createApp } from './app.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const port = Number(process.env.PORT ?? 5173);
const host = process.env.HOST ?? '127.0.0.1';
const login = process.env.PASSWORD ? { user: process.env.LOGIN ?? 'terium', password: process.env.PASSWORD } : undefined;
if (!login && host !== '127.0.0.1') {
  console.error('Others could change every design: set PASSWORD too, or leave out HOST');
  process.exit(1);
}
const store = openStore(process.env.PLSTUDIO_DB ?? join(root, 'data', 'plstudio.db'));
const server = createApp({ store, publicDir: join(root, 'public'), login });

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Try: PORT=${port + 1} npm start` : e.message);
  process.exit(1);
});
server.listen(port, host, () => console.log(`PL Studio is running at http://localhost:${port}${login ? `, for ${login.user} and a password` : ''}`));

const stop = () => { server.close(() => { store.close(); process.exit(0); }); server.closeAllConnections(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
