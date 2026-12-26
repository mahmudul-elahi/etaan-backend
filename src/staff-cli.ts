import 'dotenv/config';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { PrismaPg } from '@prisma/adapter-pg';
import { z } from 'zod';
import { validateEnv } from './core/config/env.validation.js';
import { PrismaClient } from './generated/prisma/client.js';
import {
  AuthenticationStorage,
  MfaService,
  PasswordHasher,
} from '@nestjs/authentication';
import { BUILT_IN_ROLE_IDS } from './modules/staff/permissions.js';
import { staffMfaOptions } from './modules/staff/mfa-options.js';
import { PrismaMfaStore } from './modules/staff/mfa.store.js';

const USAGE = `Staff of the admin console (needs the API's .env):
  staff add --email <email> --name <name> --role <role>   create a member
  staff reset --email <email>                             new password and authenticator app
  staff disable --email <email>                           sign out everywhere and lock out
  staff enable --email <email>
  staff list
Roles: ${BUILT_IN_ROLE_IDS.join(', ')}
The password, then a code from the new authenticator app, are asked for, or read line by line
from standard input when that isn't a terminal.`;

/**
 * Creates and manages staff: `npm run staff -- add …` in development, `node dist/staff-cli.js add …`
 * on the server. Owners invite the others from the console, but the first one has to come from
 * somewhere, and whoever can't sign in any more needs a way back.
 */
async function run() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      role: { type: 'string' },
    },
  });
  const [command] = positionals;
  if (
    !command ||
    !['add', 'reset', 'disable', 'enable', 'list'].includes(command)
  )
    return console.log(USAGE);

  const env = validateEnv(process.env);
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
  });
  try {
    if (command === 'list') {
      const staff = await prisma.staff.findMany({
        orderBy: { createdAt: 'asc' },
      });
      for (const { email, name, role, disabledAt } of staff)
        console.log(
          [email, name, role, disabledAt ? 'disabled' : 'active'].join('\t'),
        );
      return;
    }

    const email = z.email().max(254).parse(values.email).toLowerCase();
    if (command === 'disable') {
      await prisma.staff.update({
        where: { email },
        data: { disabledAt: new Date(), sessions: { deleteMany: {} } },
      });
      return console.log(`${email} is locked out.`);
    }
    if (command === 'enable') {
      await prisma.staff.update({
        where: { email },
        data: { disabledAt: null },
      });
      return console.log(`${email} can sign in again.`);
    }

    const profile =
      command === 'add'
        ? {
            name: z.string().trim().min(1).max(120).parse(values.name),
            role: z.enum(BUILT_IN_ROLE_IDS).parse(values.role),
          }
        : null;
    const password = z
      .string()
      .min(12)
      .max(200)
      .parse(await ask(PASSWORD));
    const passwordHash = await new PasswordHasher().hash(password);
    const { id } = profile
      ? await prisma.staff.create({
          data: { ...profile, email, passwordHash },
        })
      : await prisma.staff.update({
          where: { email },
          // Whoever knew the old password may still be signed in.
          data: {
            passwordHash,
            inviteHash: null,
            enrollUntil: null,
            version: { increment: 1 },
            sessions: { deleteMany: {} },
          },
        });

    if (!env.STAFF_TWO_STEP)
      return console.log(
        `Saved ${email}. They sign in with the password only (STAFF_TWO_STEP is off). Once it is on, ` +
          `they need an authenticator app: staff reset --email ${email}`,
      );

    // The same MfaService the API runs, on the database's MfaStore.
    const storage = new AuthenticationStorage({
      contracts: ['mfa'],
      allowInMemoryStorage: false,
    });
    new PrismaMfaStore(prisma, storage);
    const mfa = new MfaService(storage, {
      mfa: staffMfaOptions(env.OTP_SECRET),
    });
    // A reset is for a lost phone: the old app stops working now.
    await mfa.disable(id);
    const { secret, uri } = await mfa.enroll(id, email);
    console.log(
      `Saved ${email}. Add this to their authenticator app; it is not shown again:\n` +
        `  key  ${secret}\n  link ${uri}`,
    );
    for (let tries = 0; tries < 3; tries++)
      if (await mfa.confirm(id, (await ask(CODE)).trim()))
        return console.log('The authenticator app works. They can sign in.');
    throw new Error(
      `The codes didn't match. Run "staff reset --email ${email}" to try again.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

const PASSWORD = 'Password (12 characters or more, shown as you type): ';
const CODE = 'The 6-digit code the app shows now: ';

/**
 * The next line of input. Never an argument: those end up in the shell history and the process
 * list. One reader for the whole run, so piped lines aren't lost between questions.
 */
let reader: ReturnType<typeof createInterface> | undefined;
let lines: AsyncIterator<string> | undefined;
async function ask(prompt: string): Promise<string> {
  reader ??= createInterface({ input: stdin });
  lines ??= reader[Symbol.asyncIterator]();
  if (stdin.isTTY) stdout.write(prompt);
  const { value } = await lines.next();
  return value ?? '';
}

try {
  await run();
} catch (error) {
  console.error(
    error instanceof z.ZodError
      ? z.prettifyError(error)
      : (error as Error).message,
  );
  process.exitCode = 1;
} finally {
  reader?.close();
}
