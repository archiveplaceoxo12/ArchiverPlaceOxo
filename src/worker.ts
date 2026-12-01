import { httpServerHandler } from 'cloudflare:node';
import { createApiApp } from '../server/workerApp.ts';

// Run the existing Express API on Cloudflare Workers' Node HTTP server.
const app = createApiApp();
app.listen(3000);

export default httpServerHandler({ port: 3000 });
