declare module 'cloudflare:node' {
  export function httpServerHandler(options: { port: number }): {
    fetch(request: Request, env?: unknown, ctx?: unknown): Promise<Response>;
  };
  export function handleAsNodeRequest(port: number, request: Request): Promise<Response>;
}
