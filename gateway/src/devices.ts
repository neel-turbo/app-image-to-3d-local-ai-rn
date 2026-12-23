#!/usr/bin/env node
/**
 * Phones paired with this Mac.
 *
 *   pnpm devices                 list them
 *   pnpm devices remove 2        remove number 2 (lost or sold phone)
 *   pnpm devices remove all      remove every phone
 *
 * Works while the gateway is running: a removed phone is locked out within a second.
 */
import {PairingManager} from './auth';
import {loadConfig} from './config';

async function main(argv: string[]) {
  process.umask(0o077);
  const {dataDir} = loadConfig();
  const pairing = new PairingManager(dataDir);
  await pairing.load();
  const [command, which] = argv;

  if (command === 'remove') {
    if (which === 'all') {
      const count = pairing.pairedDevices.length;
      await pairing.revokeAll();
      console.log(`  ✅ Removed ${count} phone${count === 1 ? '' : 's'}. Pair again with the code in the gateway terminal.`);
      return 0;
    }
    const removed = /^[1-9]\d*$/.test(which ?? '') ? await pairing.revokeAt(Number(which) - 1) : null;
    if (removed) {
      console.log(`  ✅ Removed "${removed.deviceName}". It has to pair again.`);
      return 0;
    }
    console.error('  Which one? Use the number from the list: pnpm devices remove <number | all>\n');
  } else if (command) {
    console.error('  usage: pnpm devices [remove <number | all>]');
    return 1;
  }

  if (!pairing.pairedDevices.length) console.log(`  No phones are paired (${dataDir}).`);
  pairing.pairedDevices.forEach((d, i) => console.log(`  ${i + 1}. ${d.deviceName}   paired ${new Date(d.pairedAt).toLocaleString()}`));
  return command ? 1 : 0;
}

main(process.argv.slice(2)).then(
  code => process.exit(code),
  err => {
    console.error(err);
    process.exit(1);
  },
);
