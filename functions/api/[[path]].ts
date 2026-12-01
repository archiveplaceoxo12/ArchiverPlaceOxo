import { createServer } from 'node:http';
import { handleAsNodeRequest } from 'cloudflare:node';
import { createApiApp } from '../../server/workerApp.ts';

// Express is kept as the existing API implementation. Cloudflare's Node HTTP
// bridge adapts it to the Pages Functions request lifecycle.
const server = createServer(createApiApp());
server.listen(3000);

export const onRequest = ({ request }: { request: Request }): Promise<Response> =>
  handleAsNodeRequest(3000, request);
