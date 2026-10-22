#!/usr/bin/env node
/**
 * `pnpm start` — everything you need while developing, in one terminal:
 *   gateway (mock or real), host dev server :8081, profile :9001, gallery :9002
 *
 *   pnpm start          mock gateway (fake AI answers, fake 3D models — no Ollama needed)
 *   pnpm start --real   real gateway → Ollama / ComfyUI / Object Capture on this Mac
 *   --device            for a real phone on Wi-Fi (iPhone): the dev servers listen on this
 *                       Mac's LAN address instead of localhost (or set THREED_DEV_SERVER_HOST)
 *
 * If a gateway is already running on THREED_PORT (e.g. you started `pnpm gateway`
 * in another terminal), it is reused instead of starting a second one.
 */
import {spawn} from 'node:child_process';
import net from 'node:net';
import os from 'node:os';

const real = process.argv.includes('--real');

/** This Mac's Wi-Fi/Ethernet IPv4 address (en0 first). */
const lanIp = () => {
  const nets = os.networkInterfaces();
  const names = Object.keys(nets).sort((a, b) => (a === 'en0' ? -1 : b === 'en0' ? 1 : 0));
  for (const name of names) for (const n of nets[name] ?? []) if (n.family === 'IPv4' && !n.internal) return n.address;
  return null;
};
// A phone on Wi-Fi can't reach "localhost" on the Mac. Re.Pack builds the dev server's host
// into the bundle too, so it must be the address the phone uses (not 0.0.0.0).
const devHost = process.env.THREED_DEV_SERVER_HOST || (process.argv.includes('--device') ? lanIp() : null);
if (process.argv.includes('--device') && !devHost) {
  console.error('No Wi-Fi/Ethernet address found: connect this Mac to the same Wi-Fi as the phone.');
  process.exit(1);
}
const hostArgs = devHost ? ['--host', devHost] : [];
const gatewayPort = Number(process.env.THREED_PORT ?? 8787);

const portInUse = port =>
  new Promise(resolve => {
    const socket = net.connect({host: '127.0.0.1', port});
    socket.once('connect', () => (socket.destroy(), resolve(true)));
    socket.once('error', () => resolve(false));
  });

const gatewayRunning = await portInUse(gatewayPort);
const procs = [
  ...(gatewayRunning ? [] : [['gateway', ['--filter', '@threed/gateway', real ? 'dev' : 'start:mock'], '\x1b[35m']]),
  ['host', ['--filter', '@threed/host', 'start', ...hostArgs], '\x1b[36m'],
  ['profile', ['--filter', '@threed/profile', 'start', ...hostArgs], '\x1b[33m'],
  ['gallery', ['--filter', '@threed/gallery', 'start', ...hostArgs], '\x1b[32m'],
];

if (gatewayRunning) console.log(`Gateway already running on :${gatewayPort} — reusing it (run \`pnpm check-setup\` to see its status).`);
else if (!real) console.log('Mock gateway: AI answers and 3D models are fake. Use `pnpm start --real` for Ollama/ComfyUI/Object Capture.');

const children = procs.map(([name, args, color]) => {
  // THREED_DEV_SERVER_HOST also tells the shell where to load the mini apps from.
  const env = {...process.env, FORCE_COLOR: '1', ...(devHost ? {THREED_DEV_SERVER_HOST: devHost} : {})};
  const child = spawn('pnpm', args, {stdio: ['ignore', 'pipe', 'pipe'], env});
  const prefix = `${color}[${name.padEnd(7)}]\x1b[0m `;
  const pipe = stream => stream.on('data', d => String(d).split('\n').filter(Boolean).forEach(l => console.log(prefix + l)));
  pipe(child.stdout);
  pipe(child.stderr);
  child.on('exit', code => console.log(`${prefix}exited (${code})`));
  return child;
});

const stop = () => {
  children.forEach(c => c.kill('SIGINT'));
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
if (devHost) console.log(`Real phone: dev servers on http://${devHost}:8081 / :9001 / :9002 — the phone must be on the same Wi-Fi.`);
console.log(
  `Android emulator: adb reverse tcp:8081 tcp:8081 && adb reverse tcp:9001 tcp:9001 && adb reverse tcp:9002 tcp:9002 && adb reverse tcp:${gatewayPort} tcp:${gatewayPort}` +
    `\n                  then pair with localhost:${gatewayPort} (emulators can't see Bonjour)`,
);
