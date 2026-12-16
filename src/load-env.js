import { config } from 'dotenv';
import { existsSync } from 'node:fs';

if (process.env.NODE_ENV !== 'test') {
  config({ path: existsSync('.env') ? '.env' : '.env.local' });
}
