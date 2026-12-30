import { encryptWithKey, decryptWithKey } from '../../lib/crypto.mjs';
import { cfg } from './config.mjs';

export function key() {
  const raw = Buffer.from(cfg.masterKey, 'base64');
  if (raw.length !== 32) throw new Error('SITEOPS_MASTER_KEY must decode to 32 bytes');
  return raw;
}
export const encrypt = value => encryptWithKey(value, key());
export const decrypt = value => decryptWithKey(value, key());
