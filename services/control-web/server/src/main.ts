// Entry point: `npm run start:server -w @agent-team-demo-e2e/control-web`
// (node runs the TypeScript directly, Node 24 type stripping). Logs are
// structured JSON lines (pino).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AesGcmSealer } from './adapters/aes-gcm-sealer.ts';
import { FakeCluster } from './adapters/fake-cluster.ts';
import { KubectlCluster } from './adapters/kubectl-cluster.ts';
import { NatsBus } from './adapters/nats-bus.ts';
import { loadConfig } from './config.ts';
import { createServer } from './server.ts';

let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(JSON.stringify({ level: 60, msg: (error as Error).message }));
  process.exit(1);
}
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};
const { adapter, kubeNamespace, natsUrl, storeConfigKey } = config;

const server = createServer({
  logger: { level: process.env.LOG_LEVEL ?? 'info' },
  version,
  // the UI built by `npm run build -w @agent-team-demo-e2e/control-web`
  uiDir: fileURLToPath(new URL('../../dist/', import.meta.url)),
  sealer: storeConfigKey === undefined ? undefined : new AesGcmSealer(storeConfigKey),
  createBus: (logger) => (natsUrl === undefined ? undefined : new NatsBus({ url: natsUrl, logger })),
  createCluster: (logger) =>
    adapter === 'kubernetes' ? new KubectlCluster({ namespace: kubeNamespace!, logger }) : new FakeCluster(),
});
const { app } = server;
app.log.info({ adapter }, `cluster adapter: ${adapter}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    void server.close().then(() => process.exit(0));
  });
}

try {
  await app.listen({ host: config.host, port: config.port });
} catch (err) {
  app.log.error({ err }, 'cannot start the server');
  process.exit(1);
}
