const Redis = require("ioredis");

const SEEDS = [
  { host: "127.0.0.1", port: 7001 },
  { host: "127.0.0.1", port: 7002 },
  { host: "127.0.0.1", port: 7003 },
];

const cluster = new Redis.Cluster(SEEDS, {
  // útil pra lab: tenta re-resolver e reconectar mais agressivo
  clusterRetryStrategy: (times) => Math.min(200 + times * 200, 2000),
  redisOptions: {
    connectTimeout: 1500,
    maxRetriesPerRequest: 1,
  },
});

cluster.on("connect", () => console.log("[cluster] connect"));
cluster.on("ready", () => console.log("[cluster] ready"));
cluster.on("error", (err) => console.log("[cluster] error:", err.message));
cluster.on("node error", (err, node) => {
  const addr = node?.options ? `${node.options.host}:${node.options.port}` : "unknown-node";
  console.log(`[node-error] ${addr} -> ${err.message}`);
});

function now() {
  return Date.now();
}

/**
 * Redis Cluster slot = CRC16(keyTag) % 16384
 * keyTag: se existir {...} usa o conteúdo entre chaves
 */
function keyTag(key) {
  const start = key.indexOf("{");
  if (start === -1) return key;
  const end = key.indexOf("}", start + 1);
  if (end === -1 || end === start + 1) return key;
  return key.slice(start + 1, end);
}

// CRC16-CCITT (XMODEM) usado pelo Redis Cluster
function crc16(buf) {
  let crc = 0x0000;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xffff;
    }
  }
  return crc & 0xffff;
}

function keySlot(key) {
  return crc16(keyTag(key)) % 16384;
}

let slotMap = []; // [{ start,end, master:{host,port} }]
let lastSlotMapAt = 0;

async function refreshSlotMap(force = false) {
  const t = now();
  if (!force && t - lastSlotMapAt < 3000) return; // evita spam
  lastSlotMapAt = t;

  try {
    const masters = cluster.nodes("master");
    const any = masters[0] || cluster.nodes()[0];
    const slots = await any.cluster("slots"); // formato do redis-cli: cluster slots
    // slots: [ [start,end,[host,port,nodeId], [replica...]], ... ]
    slotMap = slots.map((s) => ({
      start: Number(s[0]),
      end: Number(s[1]),
      master: { host: s[2][0], port: Number(s[2][1]) },
    }));
    console.log("[slots] updated");
  } catch (e) {
    console.log("[slots] refresh failed:", e.message);
  }
}

function masterForSlot(slot) {
  for (const r of slotMap) {
    if (slot >= r.start && slot <= r.end) return `${r.master.host}:${r.master.port}`;
  }
  return "unknown-master";
}

// medição de “tempo down” por master (endereço de master do slot map)
const downSinceByMaster = new Map();

function markDown(masterAddr) {
  if (!downSinceByMaster.has(masterAddr)) {
    downSinceByMaster.set(masterAddr, now());
    console.log(`[failover] master suspected DOWN: ${masterAddr}`);
  }
}

function markRecovered(masterAddr) {
  if (downSinceByMaster.has(masterAddr)) {
    const downSince = downSinceByMaster.get(masterAddr);
    downSinceByMaster.delete(masterAddr);
    console.log(`[failover] master RECOVERED: ${masterAddr} after ${now() - downSince} ms`);
  }
}

async function main() {
  await refreshSlotMap(true);

  // chaves pensadas pra cair em slots diferentes (e te dar sinais por shard)
  const keys = ["k:0", "k:1", "k:2", "k:3", "k:4", "k:5", "k:6", "k:7", "k:8"];

  let i = 0;

  setInterval(async () => {
    const key = keys[i % keys.length];
    const value = `v-${now()}`;
    const slot = keySlot(key);
    const masterAddr = masterForSlot(slot);

    const t0 = process.hrtime.bigint();
    try {
      await cluster.set(key, value);
      const got = await cluster.get(key);
      const t1 = process.hrtime.bigint();
      const ms = Number(t1 - t0) / 1e6;

      console.log(`[ok] key=${key} slot=${slot} master=${masterAddr} latency_ms=${ms.toFixed(1)} got=${got}`);

      // se antes marcou esse master como “down”, aqui significa que voltou a responder (ou o cluster estabilizou)
      markRecovered(masterAddr);
    } catch (e) {
      const msg = e?.message || String(e);
      console.log(`[err] key=${key} slot=${slot} master=${masterAddr} -> ${msg}`);

      // em erro, tenta associar a “queda” ao master responsável por aquele slot
      markDown(masterAddr);

      // após erro, é comum o master ter mudado (failover). Atualiza mapa.
      await refreshSlotMap(true);
    }

    i++;
  }, 2000);
}

main().catch((e) => {
  console.error("fatal:", e);
  process.exit(1);
});