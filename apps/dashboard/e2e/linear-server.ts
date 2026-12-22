/**
 * A fake Linear (OAuth and the GraphQL calls Otto makes) for the end-to-end
 * tests, so they never touch a real Linear workspace.
 *
 *   tsx e2e/linear-server.ts        # port 54340, or E2E_LINEAR_PORT
 */
import { createFakeLinear } from '@otto/linear/testing';

const port = Number(process.env.E2E_LINEAR_PORT ?? 54340);
const fake = createFakeLinear();
const url = await fake.listen(port);
console.info(`fake Linear ready on ${url}`);

const stop = async () => {
  await fake.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
