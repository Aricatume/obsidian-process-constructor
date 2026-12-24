// Перед записью: топики tx, orders, z-*, out и очереди mine, busy (на busy должен сидеть читатель). Готовит их test/шины-наполнить.py
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import zlib from "node:zlib";
import * as K from "../src/kafka.mjs";
import * as R from "../src/rabbit.mjs";
import { dial } from "../src/pipes.mjs";
import { pack, record, scenes } from "./шины-запись.mjs";
const tapes = {};
const real = dial({ tls, net });
const out = await scenes({ K, R, zlib, connect: (name) => record(real, (tapes[name] = [])) });
for (const k of Object.keys(tapes)) tapes[k] = pack(tapes[k]);
fs.writeFileSync(new URL("./шины-лента.json", import.meta.url), JSON.stringify({ tapes, out }));
console.log(JSON.stringify(out, null, 1));
process.exit(0);
