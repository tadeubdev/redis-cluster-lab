const Redis = require("ioredis");

const cluster = new Redis.Cluster([
  { host: "127.0.0.1", port: 7001 },
  { host: "127.0.0.1", port: 7002 },
  { host: "127.0.0.1", port: 7003 },
]);

cluster.on("connect", () => {
  console.log("Connected to Redis Cluster");
});

cluster.on("error", (err) => {
  console.error("Redis error:", err.message);
});

async function run() {
  let counter = 0;

  setInterval(async () => {
    try {
      const key = `key:${counter % 5}`;
      const value = `value-${Date.now()}`;

      await cluster.set(key, value);
      const result = await cluster.get(key);

      console.log("WRITE:", key, "->", result);
      counter++;
    } catch (err) {
      console.log("Write failed:", err.message);
    }
  }, 2000);
}

run();