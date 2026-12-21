import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

// Only the upstream wire-format module is loaded, never its installer or CLI.
// Replace its device-contract import with the installed package's matching JSON.
const root = new URL("../node_modules/tinkerglass/", import.meta.url);
const source = await readFile(new URL("mods/screencast/web/wire.ts", root), "utf8");
const config = await readFile(new URL("contract/device.json", root), "utf8");
const alias = 'import { device } from "#core/contract.ts";';
if (!source.includes(alias)) throw new Error("Unsupported upstream wire module layout");
const js = stripTypeScriptTypes(source.replace(alias, "const device = " + JSON.stringify(JSON.parse(config)) + ";"));
const wire = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
if (wire.VERSION !== 5) throw new Error("Update the Swift receiver for this protocol version");
console.log(Buffer.from(wire.hello(42, { format: "h264" })).toString("hex"));
