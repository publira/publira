import { decompress } from "woff2-encoder";

// Ask loader-runner for the original binary input. ImageResponse accepts
// TrueType, so only the build and the test runner need the WOFF2 decoder.
export const raw = true;

export default async function woff2Loader(source: Uint8Array) {
  const bytes = await decompress(source);
  const encoded = Buffer.from(bytes).toString("base64");

  return `export default Buffer.from("${encoded}", "base64");`;
}
