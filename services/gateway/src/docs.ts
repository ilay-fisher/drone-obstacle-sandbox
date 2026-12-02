/**
 * `GET /docs`: one Swagger UI page listing both services' OpenAPI documents. The gateway
 * fetches each spec from `<service>/openapi.json` per request and serves it as
 * `/docs/specs/<name>.json`, so the page loads even when a service is down (only that spec
 * fails, with 503). Swagger UI assets are self-hosted so the default helmet CSP still applies.
 */
import { createRequire } from 'node:module';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { BAD_GATEWAY, classifyUpstreamError } from './errors.js';

const require = createRequire(import.meta.url);

const SPECS = [
  { key: 'scenarios', title: 'Scenarios service' },
  { key: 'telemetry', title: 'Telemetry service' },
] as const;

function escapeAttr(s: string): string {
  return s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

function page(): string {
  const urls = SPECS.map((s) => ({ name: s.title, url: `/docs/specs/${s.key}.json` }));
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Drone Sandbox API docs</title>
  <link rel="stylesheet" href="/docs/static/swagger-ui.css">
</head>
<body>
  <div id="swagger-ui" data-specs="${escapeAttr(JSON.stringify(urls))}"></div>
  <script src="/docs/static/swagger-ui-bundle.js"></script>
  <script src="/docs/static/swagger-ui-standalone-preset.js"></script>
  <script src="/docs/init.js"></script>
</body>
</html>
`;
}

const INIT_JS = `const el = document.getElementById('swagger-ui');
window.ui = SwaggerUIBundle({
  urls: JSON.parse(el.dataset.specs),
  dom_id: '#swagger-ui',
  deepLinking: true,
  presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
  layout: 'StandaloneLayout',
});
`;

/** Registers `/docs`, its static assets and the proxied spec routes. */
export async function registerDocs(
  app: FastifyInstance,
  opts: { scenariosUrl: string; telemetryUrl: string; timeoutMs: number },
): Promise<void> {
  const html = page();
  const sendPage = async (_req: unknown, reply: FastifyReply) => reply.type('text/html; charset=utf-8').send(html);
  app.get('/docs', sendPage);
  app.get('/docs/', sendPage);
  app.get('/docs/init.js', async (_req, reply) => reply.type('application/javascript; charset=utf-8').send(INIT_JS));

  const bundleDir = (require('swagger-ui-dist') as { getAbsoluteFSPath: () => string }).getAbsoluteFSPath();
  await app.register(fastifyStatic, { root: bundleDir, prefix: '/docs/static/', index: false, decorateReply: false });

  const upstream: Record<(typeof SPECS)[number]['key'], string> = {
    scenarios: opts.scenariosUrl,
    telemetry: opts.telemetryUrl,
  };
  for (const { key } of SPECS) {
    app.get(`/docs/specs/${key}.json`, async (req, reply) => {
      try {
        const res = await fetch(`${upstream[key]}/openapi.json`, { signal: AbortSignal.timeout(opts.timeoutMs) });
        if (!res.ok) {
          req.log.warn({ service: key, status: res.status }, 'spec fetch: upstream returned an error status');
          return reply.code(502).send(BAD_GATEWAY);
        }
        const spec: unknown = await res.json();
        return reply.send(spec);
      } catch (err) {
        req.log.warn({ service: key, err }, 'spec fetch failed');
        const { statusCode, body } = classifyUpstreamError(err);
        // An unparsable body (SyntaxError) lands here too and is a 502, a network failure a 503.
        return reply.code(statusCode).send(body);
      }
    });
  }
}
