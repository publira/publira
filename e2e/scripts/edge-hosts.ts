/**
 * Prints the hosts the edge sends to one app, separated by spaces, for `up.sh`
 * to hand to it: `node edge-hosts.ts <site|admin>`.
 */
import { EDGE_HOSTS } from "../src/tenant-hosts.ts";

const app = process.argv.at(2);

if (app !== "site" && app !== "admin") {
  throw new Error("usage: node edge-hosts.ts <site|admin>");
}

process.stdout.write(`${EDGE_HOSTS[app].join(" ")}\n`);
