import { spawnSync } from 'node:child_process';
import { openSync, closeSync } from 'node:fs';
const [mode, service, path] = process.argv.slice(2);
if (
  !['backup', 'restore'].includes(mode) ||
  !service ||
  !/^[-a-zA-Z0-9_.]+$/.test(service) ||
  !path ||
  path.startsWith('-')
)
  throw Error('Expected backup|restore, PostgreSQL service name and archive path');
function run(command, args, fd) {
  const child = spawnSync(command, args, {
    env: { ...process.env, PGSERVICE: service },
    stdio: ['ignore', fd ?? 'inherit', 'inherit'],
    windowsHide: true,
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw Error(command + ' failed. Do not use an incomplete archive.');
}
if (mode === 'backup') {
  const fd = openSync(path, 'wx', 0o600);
  try {
    run('pg_dump', ['--no-password', '--schema=public', '--format=custom'], fd);
  } finally {
    closeSync(fd);
  }
  run('pg_restore', ['--list', path], 'ignore');
} else {
  run('pg_restore', [
    '--no-password',
    '--single-transaction',
    '--exit-on-error',
    '--no-owner',
    '--dbname=service=' + service,
    path,
  ]);
}
