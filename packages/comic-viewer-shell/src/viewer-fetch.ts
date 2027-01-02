import type { ViewerPage } from "@publira/comic-viewer";
import { decodeBase64Url } from "@publira/utils";
import { aesImageUrl } from "@publira/utils/image-loader";

import { parsePagePuzzle } from "./page-puzzle";
import type { PagePuzzle } from "./page-puzzle";
import { atRenditionWidth, renditionWidthOf } from "./page-renditions";

/**
 * What the viewer will accept for a page, mirroring what a browser sends for an
 * `img` element. Pages are fetched with `fetch()`, which defaults to accepting
 * anything, and the image processing service only converts a page to a format
 * this names.
 */
const IMAGE_ACCEPT = "image/avif,image/webp,image/*,*/*;q=0.8";

const IMAGE_ENCRYPTION_HEADER = "X-Publira-Image-Encryption";
const IMAGE_CONTENT_TYPE_HEADER = "X-Publira-Image-Content-Type";
const IMAGE_KEY_ID_HEADER = "X-Publira-Image-Key-Id";
const IMAGE_PUZZLE_HEADER = "X-Publira-Image-Puzzle";
export const MEDIA_TOKEN_QUERY_PARAM = "t";
const STREAM_BLOCK_BYTES = 32;
const STREAM_BATCH_SIZE = 128;
const AES_BLOCK_BYTES = 16;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Claims that carry the `sub` a media token names its viewer by. */
const hasSubject = (claims: unknown): claims is { sub: string } =>
  typeof claims === "object" &&
  claims !== null &&
  "sub" in claims &&
  typeof claims.sub === "string";

const subjectFromMediaToken = (token: string): string | null => {
  const [, payload] = token.split(".");

  if (!payload) {
    return null;
  }

  const bytes = decodeBase64Url(payload);

  if (!bytes) {
    return null;
  }

  try {
    const claims: unknown = JSON.parse(textDecoder.decode(bytes));

    if (hasSubject(claims) && claims.sub.length > 0) {
      return claims.sub;
    }
  } catch {
    // The signature was already verified by image-server. The client only
    // needs the matching opaque JWT bytes and its subject for key derivation.
  }

  return null;
};

const mediaTokenFromUrl = (url: string): string | null => {
  try {
    return new URL(
      url,
      globalThis.location?.href ?? "http://localhost"
    ).searchParams.get(MEDIA_TOKEN_QUERY_PARAM);
  } catch {
    return null;
  }
};

const importHmacKey = (key: Uint8Array<ArrayBuffer>): Promise<CryptoKey> =>
  crypto.subtle.importKey(
    "raw",
    key,
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"]
  );

const signHmacSha256 = async (
  key: CryptoKey,
  data: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> => {
  const signature = await crypto.subtle.sign("HMAC", key, data);

  return new Uint8Array(signature);
};

const decryptStreamBlocks = async (
  input: Uint8Array<ArrayBuffer>,
  key: CryptoKey,
  plaintext: Uint8Array<ArrayBuffer>,
  offset = 0
): Promise<void> => {
  if (offset >= input.byteLength) {
    return;
  }

  const blockCount = Math.min(
    STREAM_BATCH_SIZE,
    Math.ceil((input.byteLength - offset) / STREAM_BLOCK_BYTES)
  );

  const streams = await Promise.all(
    Array.from({ length: blockCount }, (_, index) => {
      const counterBytes = new Uint8Array(8);
      new DataView(counterBytes.buffer).setBigUint64(
        0,
        BigInt(offset / STREAM_BLOCK_BYTES + index)
      );

      return signHmacSha256(key, counterBytes);
    })
  );

  for (const [index, stream] of streams.entries()) {
    const streamOffset = offset + index * STREAM_BLOCK_BYTES;

    for (
      let streamIndex = 0;
      streamIndex < stream.byteLength &&
      streamOffset + streamIndex < input.byteLength;
      streamIndex += 1
    ) {
      plaintext[streamOffset + streamIndex] =
        input[streamOffset + streamIndex] ^ stream[streamIndex];
    }
  }

  return decryptStreamBlocks(
    input,
    key,
    plaintext,
    offset + blockCount * STREAM_BLOCK_BYTES
  );
};

/** What the key of a response is derived from, under a domain of each use. */
interface KeyMaterial {
  keyID: string;
  subject: string;
  token: string;
}

/**
 * The bytes both algorithms take their keys from, 32 of them for each `domain`.
 *
 * `token` and `subject` are whatever the page's own URL carried, and nothing
 * here tells the two kinds apart. An entitled body's token names the reader it
 * was issued to; a free body's names nobody — it is a deterministic function
 * of the episode and the current rotation window, so every reader of that
 * episode is handed the same one and derives the same key. Both arrive in `t`
 * and are keyed identically, which is why a reader with no session at all is
 * served by the code an entitled reader already uses.
 */
const deriveBytes = async (
  domain: string,
  { keyID, subject, token }: KeyMaterial
): Promise<Uint8Array<ArrayBuffer>> =>
  signHmacSha256(
    await importHmacKey(textEncoder.encode(token)),
    textEncoder.encode(`${domain}\0${subject}\0${keyID}`)
  );

type Decrypt = (
  input: Uint8Array<ArrayBuffer>,
  material: KeyMaterial
) => Promise<Uint8Array<ArrayBuffer>>;

const xorHmacSha256 =
  (domain: string): Decrypt =>
  async (input, material) => {
    const key = await deriveBytes(domain, material);
    const plaintext = new Uint8Array(input.byteLength);
    await decryptStreamBlocks(input, await importHmacKey(key), plaintext);

    return plaintext;
  };

const aes256Ctr =
  (keyDomain: string, counterDomain: string): Decrypt =>
  async (input, material) => {
    const [key, counter] = await Promise.all([
      deriveBytes(keyDomain, material),
      deriveBytes(counterDomain, material),
    ]);

    return new Uint8Array(
      await crypto.subtle.decrypt(
        {
          counter: counter.subarray(0, AES_BLOCK_BYTES),
          length: AES_BLOCK_BYTES * 8,
          name: "AES-CTR",
        },
        await crypto.subtle.importKey("raw", key, "AES-CTR", false, [
          "decrypt",
        ]),
        input
      )
    );
  };

/**
 * What undoes each algorithm `X-Publira-Image-Encryption` names, for the body
 * and for the puzzle. This is delivery-layer obfuscation, not DRM: the reader
 * necessarily has the media token and can reproduce the image.
 *
 * `xor-hmac-sha256-v1` is what a server of the release before, which does not
 * know {@link aesImageUrl}'s parameter, still answers with.
 */
const PAGE_CIPHERS = new Map<string, { body: Decrypt; puzzle: Decrypt }>([
  [
    "aes-256-ctr-v1",
    {
      body: aes256Ctr(
        "publira:image:aes-256-ctr:v1",
        "publira:image-counter:aes-256-ctr:v1"
      ),
      puzzle: aes256Ctr(
        "publira:image-puzzle:aes-256-ctr:v1",
        "publira:image-puzzle-counter:aes-256-ctr:v1"
      ),
    },
  ],
  [
    "xor-hmac-sha256-v1",
    {
      body: xorHmacSha256("publira:image:xor-hmac-sha256:v1"),
      puzzle: xorHmacSha256("publira:image-puzzle:xor-hmac-sha256:v1"),
    },
  ],
]);

/**
 * Reads the puzzle of an encrypted atlas. One that does not decrypt into a
 * layout throws, as a plain one the viewer does not know does.
 */
const decryptPagePuzzle = async (
  header: string,
  decrypt: Decrypt,
  material: KeyMaterial
): Promise<PagePuzzle> => {
  const ciphertext = decodeBase64Url(header);

  if (!ciphertext) {
    throw new Error("encrypted image puzzle is not base64url");
  }

  return parsePagePuzzle(
    textDecoder.decode(await decrypt(new Uint8Array(ciphertext), material))
  );
};

/** What image-server delivered of a page, decrypted. */
export interface FetchedPage {
  body: ArrayBuffer;
  contentType?: string;
  /** Set when `body` is an atlas, which goes together as this says. */
  puzzle?: PagePuzzle;
}

const decryptImageResponse = async (
  response: Response,
  url: string
): Promise<FetchedPage> => {
  const algorithm = response.headers.get(IMAGE_ENCRYPTION_HEADER);
  const puzzle = response.headers.get(IMAGE_PUZZLE_HEADER);

  if (algorithm === null) {
    return {
      puzzle: puzzle === null ? undefined : parsePagePuzzle(puzzle),
      body: await response.arrayBuffer(),
      contentType: response.headers.get("Content-Type") ?? undefined,
    };
  }

  const cipher = PAGE_CIPHERS.get(algorithm);

  if (!cipher) {
    throw new Error(`unsupported image encryption algorithm: ${algorithm}`);
  }

  const contentType = response.headers.get(IMAGE_CONTENT_TYPE_HEADER);
  const keyID = response.headers.get(IMAGE_KEY_ID_HEADER);
  const token = mediaTokenFromUrl(url);
  const subject = token ? subjectFromMediaToken(token) : null;

  if (!contentType?.startsWith("image/") || !keyID || !token || !subject) {
    // Throwing here reaches the viewer as this page's own load failure, which
    // draws the reload control over it and leaves the rest of the body alone.
    // Drawing the ciphertext instead would put a broken page on screen with
    // nothing to retry from.
    throw new Error("encrypted image response is missing decryption metadata");
  }

  const material: KeyMaterial = { keyID, subject, token };

  const body = await cipher.body(
    new Uint8Array(await response.arrayBuffer()),
    material
  );

  return {
    puzzle:
      puzzle === null
        ? undefined
        : await decryptPagePuzzle(puzzle, cipher.puzzle, material),
    body: body.buffer,
    contentType,
  };
};

/**
 * Answers a fresh URL for `page`, whose own was refused, or `undefined` when
 * there is none to offer.
 */
export type RenewPageUrl = (page: ViewerPage) => Promise<string | undefined>;

/** One rendition of a page to fetch. */
export interface PageRequest {
  page: ViewerPage;
  priority?: RequestPriority;
  signal: AbortSignal;
  /** The candidate of the page's `srcset` to fetch. */
  url: string;
}

export type FetchPage = (request: PageRequest) => Promise<FetchedPage>;

/**
 * The statuses image-server refuses a URL with once the media token it
 * carries has expired, or no longer admits the viewer.
 */
const RENEWABLE_STATUSES = new Set([401, 403]);

/**
 * `aes=1` is added here rather than to the page's own URLs, which a page's load
 * is keyed by.
 */
const requestPage = (
  url: string,
  { priority, signal }: PageRequest
): Promise<Response> =>
  fetch(aesImageUrl(url), {
    headers: { Accept: IMAGE_ACCEPT },
    priority,
    signal,
  });

/**
 * `renewed`, a page's fresh URL, asked for at the width `candidate` asks for.
 * The viewer asks for one `srcset` candidate at a time and moves to a wider one
 * as the page's slot grows, while a renewal answers the page's stored image, so
 * the width has to come from the candidate on every fetch.
 */
const renewedAtWidthOf = (candidate: string, renewed: string): string => {
  const width = renditionWidthOf(candidate);

  return width === undefined ? renewed : atRenditionWidth(renewed, width);
};

/**
 * The URL `renewPageUrl` answers, or `undefined` where it fails: a renewal
 * that cannot be had leaves the page refused, with its reload control, rather
 * than failing it with the renewal's own error.
 */
const renewOrNothing = async (
  renewPageUrl: RenewPageUrl,
  page: ViewerPage
): Promise<string | undefined> => {
  try {
    return await renewPageUrl(page);
  } catch {
    return undefined;
  }
};

/**
 * What every page is fetched through: it sends the `Accept` header image-server
 * resizes by, decrypts a page delivered encrypted, and tells an atlas from a page
 * that is whole by the response alone, since a URL that asks for the one can be
 * answered with the other.
 *
 * A media token in a page's URL expires a while after the page list was read,
 * so a page the viewer reaches only later can be refused. Given
 * `renewPageUrl`, a refused page is asked for once more at the URL it answers,
 * and that page is fetched from there from then on, so the reload control a
 * failed page offers retries the fresh URL rather than the one already refused.
 * What is kept is the page's renewed URL, which every candidate of the page's
 * `srcset` is then fetched from at its own width. The page's own `src` is left
 * alone: the page's load is keyed by it, and would be lost if it changed.
 */
export const createPageFetcher = (renewPageUrl?: RenewPageUrl): FetchPage => {
  const renewedUrls = new Map<string, string>();

  return async (request) => {
    const { page, url } = request;
    const kept = renewedUrls.get(page.id);
    let source = kept === undefined ? url : renewedAtWidthOf(url, kept);
    let response = await requestPage(source, request);

    if (renewPageUrl && RENEWABLE_STATUSES.has(response.status)) {
      const renewed = await renewOrNothing(renewPageUrl, page);

      const sized =
        renewed === undefined ? source : renewedAtWidthOf(url, renewed);

      if (renewed !== undefined && sized !== source) {
        renewedUrls.set(page.id, renewed);
        source = sized;
        response = await requestPage(source, request);
      }
    }

    if (!response.ok) {
      throw new Error(`page request failed with ${response.status}`);
    }

    return await decryptImageResponse(response, source);
  };
};
