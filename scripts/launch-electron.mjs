import { spawn } from 'node:child_process';
import electronPath from 'electron';

// Environments such as IDE/agent shells sometimes export
// ELECTRON_RUN_AS_NODE=1, which turns the Electron binary into plain Node and
// breaks app startup. Always strip it for real app launches.
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const args = ['.', ...process.argv.slice(2)];
const child = spawn(electronPath, args, { stdio: 'inherit', env, windowsHide: false });
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
