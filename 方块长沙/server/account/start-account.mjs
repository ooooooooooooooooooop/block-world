import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createAccountHttpServer } from './account-http.mjs';
import { createAccountService } from './account-service.mjs';

async function main(env) {
  const host = env.ACCOUNT_HOST ?? '127.0.0.1';
  const port = Number(env.ACCOUNT_PORT ?? '4180');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new TypeError('Invalid port');
  const dbPath = env.ACCOUNT_DB_PATH === ':memory:' ? ':memory:' : resolve(env.ACCOUNT_DB_PATH || 'account.sqlite');
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim()).filter(Boolean);
  process.umask(0o077);
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  const service = createAccountService({ dbPath, mode: env.BETA_MODE ?? 'invite', cap: Number(env.BETA_CAP ?? '200') });
  let server;
  try {
    server = createAccountHttpServer({ service, allowedOrigins });
    await once(server.listen(port, host), 'listening');
    if (env.BETA_MODE !== undefined || env.BETA_CAP !== undefined) {
      const stored = service.getRegistrationConfig();
      service.configureRegistration({ mode: env.BETA_MODE ?? stored.mode, cap: Number(env.BETA_CAP ?? stored.cap) });
    }
  } catch (error) {
    server?.close();
    service.close();
    throw error;
  }

  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => server.closeAllConnections(), 5000);
    server.close(error => {
      clearTimeout(deadline);
      service.close();
      console.log(JSON.stringify({ event: 'stopped', service: 'account' }));
      if (error) process.exitCode = 1;
      if (process.connected) process.disconnect();
    });
  }
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  process.once('disconnect', stop);
  console.log(JSON.stringify({ event: 'ready', service: 'account', port: server.address().port }));
}

main(process.env).catch(() => {
  console.error(JSON.stringify({ event: 'startup_failed', service: 'account' }));
  process.exitCode = 1;
  if (process.connected) process.disconnect();
});
