import net from 'node:net';

const PRIVATE = new net.BlockList();
for (const [address, bits] of [
  ['10.0.0.0', 8],
  ['127.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16]
])
  PRIVATE.addSubnet(address, bits, 'ipv4');

// Container names have no dot; they and private addresses never leave the host's own network.
export function isInternalHost(host) {
  const name = String(host || '').replace(/^\[|\]$/g, '');
  if (net.isIPv4(name)) return PRIVATE.check(name, 'ipv4');
  if (net.isIPv6(name)) return name === '::1' || /^f[cd]/i.test(name);
  return Boolean(name) && !name.includes('.');
}

// MySQL 8 forgets its password cache on every restart. The next login then needs either TLS or
// the server's RSA key, which mysql2 refuses to fetch unless told so. Inside the host's own
// network fetching it is fine; for any other host the operator has to decide.
export function databaseOptions(cfg) {
  const host = cfg.databaseUrl ? new URL(cfg.databaseUrl).hostname : cfg.dbHost;
  const target = cfg.databaseUrl
    ? { uri: cfg.databaseUrl }
    : { host, port: cfg.dbPort, user: cfg.dbUser, password: cfg.dbPassword, database: cfg.dbName };
  const chosen = String(cfg.dbPublicKeyRetrieval || '').toLowerCase();
  const retrieve = chosen ? chosen === 'true' : isInternalHost(host);
  return { ...target, charset: 'utf8mb4', ...(retrieve ? { allowPublicKeyRetrieval: true } : {}) };
}
