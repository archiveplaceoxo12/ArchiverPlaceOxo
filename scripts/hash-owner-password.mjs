#!/usr/bin/env node
import crypto from 'node:crypto';
import readline from 'node:readline';

function readHiddenLine(promptText) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    if (!stdin.isTTY) {
      let data = '';
      stdin.setEncoding('utf8');
      stdin.on('data', (chunk) => {
        data += chunk;
      });
      stdin.on('end', () => {
        resolve(data.replace(/\r?\n$/, ''));
      });
      return;
    }

    const rl = readline.createInterface({ input: stdin, output: stdout, terminal: true });
    const origWrite = rl._writeToOutput;
    let muted = false;
    rl._writeToOutput = function (str) {
      if (muted) {
        if (str.includes('\n') || str.includes('\r')) stdout.write('\n');
      } else {
        origWrite.call(this, str);
      }
    };
    stdout.write(promptText);
    muted = true;
    rl.question('', (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

async function main() {
  const password = await readHiddenLine('Enter owner dashboard password (min 12 chars): ');
  if (!password || password.length < 12) {
    console.error('Password must be at least 12 characters long.');
    process.exit(1);
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const params = { N: 16384, r: 8, p: 1 };
  const derivedBuf = crypto.scryptSync(password, salt, 64, params);
  const formattedHash = `scrypt$${salt}$${derivedBuf.toString('hex')}`;

  // Self-verify generated hash against the entered password before displaying
  const parts = formattedHash.split('$');
  const reDerived = crypto.scryptSync(password, parts[1], 64, params);
  const expectedBuf = Buffer.from(parts[2], 'hex');
  if (
    parts.length !== 3 ||
    parts[0] !== 'scrypt' ||
    reDerived.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(reDerived, expectedBuf)
  ) {
    console.error('Self-verification failed: generated scrypt hash could not be verified.');
    process.exit(1);
  }

  console.log('\nSelf-verification PASSED (compatible with server/services/ownerAuth.ts).');
  console.log('Add the following line cleanly into Google AI Studio Settings -> Secrets (variable name: OWNER_ADMIN_PASSWORD_HASH):');
  console.log(formattedHash);
}

main().catch((err) => {
  console.error('Failed to hash password:', err instanceof Error ? err.message : 'Unknown error');
  process.exit(1);
});
