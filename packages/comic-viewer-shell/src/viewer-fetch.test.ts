import type { ViewerPage } from "@publira/comic-viewer";
import { afterEach, describe, expect, it, vi } from "vitest";

import contract from "../../../crates/image-codec/fixtures/puzzle/contract.json" with { type: "json" };
import encryption from "../../../server/internal/imageserver/testdata/page-encryption.json" with { type: "json" };
import { parsePagePuzzle } from "./page-puzzle";
import { createPageFetcher } from "./viewer-fetch";
import type { FetchedPage, FetchPage, RenewPageUrl } from "./viewer-fetch";

const hex = (value: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(value.match(/../gu) ?? [], (byte) =>
    Number.parseInt(byte, 16)
  );

/**
 * An entitled body: the media token names the reader who bought or borrowed
 * the episode, and the key is derived from that token's bytes and its subject.
 */
const entitled = {
  ciphertext: hex(
    "04fe75de99f7fdb86d5f1546b403e7d043db19912be8dc043483d0f953924c2c9f6531"
  ),
  keyID: "episode-rendition-key",
  plaintext: hex(
    "5075626c69726120656e6372797074656420696d616765207465737420766563746f72"
  ),
  subject: "reader-public-id",
  token: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJyZWFkZXItcHVibGljLWlkIn0.signature",
};

/**
 * A real free-episode media token, as `IssueFreeEpisodeMediaToken` signs it.
 * Written out segment by segment because the middle one is what makes this a
 * free body's token rather than an entitled reader's: it claims
 * `"sub":"anonymous-free-episode"`, `"aud":["media"]`, an `eid` and a `tid`,
 * and an `iat` on a UTC day boundary with an `exp` two days after it.
 */
const freeMediaToken = [
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
  "eyJ0aWQiOiIwMThmNWI3Yy0xYTJiLTRjM2QtOGU5Zi0wYTFiMmMzZDRlNWYiLCJjdiI6MCwiZWlkIjoiMDE4ZjViN2MtOTk5OS00YzNkLThlOWYtMGExYjJjM2Q0ZTVmIiwiaXNzIjoicHVibGlyYSIsInN1YiI6ImFub255bW91cy1mcmVlLWVwaXNvZGUiLCJhdWQiOlsibWVkaWEiXSwiZXhwIjoxNzg4NTY2NDAwLCJpYXQiOjE3ODgzOTM2MDB9",
  "Y5F8WQCveCJaLIStXrNis0XO0LlvMKc1WqfmzD4O-0A",
].join(".");

/**
 * A free body: the same algorithm, keyed by the rotating per-episode media
 * token the API puts on every reader's copy of the URL. Its subject is the
 * synthetic `anonymous-free-episode`, which names nobody — the reader it is
 * served to may hold no credential at all.
 *
 * Both vectors were produced by image-server's own `imageCipher`, so a change
 * to either side's derivation fails here rather than in a browser.
 */
const free = {
  ciphertext: hex(
    "7dd838cf1807443d71d17b9603c82a7208c5cad8c0e21996a97b3e69c3e685850a17d7e10128a250b1390cdb6c7297"
  ),
  keyID: "free-episode-rendition-key",
  plaintext: hex(
    "5075626c697261206672656520657069736f646520656e637279707465642070616765207465737420766563746f72"
  ),
  subject: "anonymous-free-episode",
  token: freeMediaToken,
};

const page = (search = `?t=${entitled.token}`): ViewerPage => ({
  id: "page-1",
  mimeType: "image/jpeg",
  src: `/images/episodes/page-1${search}`,
  title: "Episode 1, page 1",
});

const encryptedResponse = (
  ciphertext: Uint8Array<ArrayBuffer>,
  keyID: string,
  algorithm = "xor-hmac-sha256-v1"
): Response =>
  new Response(ciphertext, {
    headers: {
      "X-Publira-Image-Content-Type": "image/avif",
      "X-Publira-Image-Encryption": algorithm,
      "X-Publira-Image-Key-Id": keyID,
    },
  });

/** The fixture's page, as image-server answers a request with `aes=1`. */
const aesResponse = (
  puzzle?: string,
  keyID: string = encryption.keyId
): Response => {
  const response = encryptedResponse(
    hex(encryption.encryptedBody),
    keyID,
    encryption.algorithm
  );

  if (puzzle !== undefined) {
    response.headers.set("X-Publira-Image-Puzzle", puzzle);
  }

  return response;
};

/** An atlas with the layout its header gives, whatever its bytes are. */
const encryptedAtlas = (header: string, keyID: string): Response => {
  const response = encryptedResponse(Uint8Array.from([1, 2, 3]), keyID);
  response.headers.set("X-Publira-Image-Puzzle", header);

  return response;
};

const plainHeaderOf = (layout: string): string =>
  contract.layouts.find(({ name }) => name === layout)?.header ?? "";

const fetchWith = (
  fetchPage: FetchPage,
  viewerPage: ViewerPage,
  url = viewerPage.src
): Promise<FetchedPage> =>
  fetchPage({ page: viewerPage, signal: new AbortController().signal, url });

const fetchOnce = (viewerPage: ViewerPage): Promise<FetchedPage> =>
  fetchWith(createPageFetcher(), viewerPage);

afterEach(() => {
  vi.unstubAllGlobals();
});

// The buffers below are compared with `toStrictEqual`: `toEqual` finds any two
// ArrayBuffers equal, whatever bytes they hold.
describe("createPageFetcher", () => {
  it("decrypts an encrypted response and answers the type it is after that", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        encryptedResponse(entitled.ciphertext, entitled.keyID)
      );

    vi.stubGlobal("fetch", fetchMock);
    const viewerPage = page();

    const fetched = await fetchOnce(viewerPage);

    expect(fetched).toStrictEqual({
      body: entitled.plaintext.buffer,
      contentType: "image/avif",
      puzzle: undefined,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `${viewerPage.src}&aes=1`,
      expect.objectContaining({
        headers: { Accept: "image/avif,image/webp,image/*,*/*;q=0.8" },
      })
    );
  });

  it("decrypts an encrypted free body from the token its own URL carries", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(encryptedResponse(free.ciphertext, free.keyID))
    );
    const viewerPage = page(`?t=${free.token}`);

    await expect(fetchOnce(viewerPage)).resolves.toStrictEqual({
      body: free.plaintext.buffer,
      contentType: "image/avif",
      puzzle: undefined,
    });
  });

  it("decrypts a whole page encrypted with the algorithm it asks for", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(aesResponse()));

    await expect(
      fetchOnce(page(`?t=${encryption.token}`))
    ).resolves.toStrictEqual({
      body: hex(encryption.body).buffer,
      contentType: "image/avif",
      puzzle: undefined,
    });
  });

  it("decrypts an atlas and how it goes together with the algorithm it asks for", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(aesResponse(encryption.encryptedPuzzle))
    );

    await expect(
      fetchOnce(page(`?t=${encryption.token}`))
    ).resolves.toStrictEqual({
      body: hex(encryption.body).buffer,
      contentType: "image/avif",
      puzzle: parsePagePuzzle(encryption.puzzle),
    });
  });

  it.each([
    { header: encryption.puzzle, name: "is not encrypted" },
    {
      header: encryption.encryptedPuzzle,
      keyID: "another-rendition-key",
      name: "is that of another rendition",
    },
    {
      header: encryption.encryptedPuzzle.slice(0, -8),
      name: "is cut off",
    },
  ])(
    "fails a page encrypted with the algorithm it asks for whose layout $name",
    async ({ header, keyID }) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(aesResponse(header, keyID))
      );

      await expect(fetchOnce(page(`?t=${encryption.token}`))).rejects.toThrow(
        "image puzzle"
      );
    }
  );

  it("passes an unencrypted public image through as it is", async () => {
    const imageBuffer = Uint8Array.from([1, 2, 3]).buffer;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(imageBuffer, {
          headers: { "Content-Type": "image/webp" },
        })
      )
    );

    await expect(fetchOnce(page())).resolves.toStrictEqual({
      body: imageBuffer,
      contentType: "image/webp",
      puzzle: undefined,
    });
  });

  it("passes an unencrypted free body through as it is, as the server flag off leaves it", async () => {
    const imageBuffer = Uint8Array.from([4, 5, 6]).buffer;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(imageBuffer))
    );
    const viewerPage = page(`?t=${free.token}`);

    const { body } = await fetchOnce(viewerPage);

    expect(body).toStrictEqual(imageBuffer);
  });

  it.each(contract.encrypted)(
    "decrypts how the atlas goes together beside the atlas on $name",
    async ({ header, keyId, layout, token }) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(encryptedAtlas(header, keyId))
      );

      const { puzzle } = await fetchOnce(page(`?t=${token}`));

      expect(puzzle).toStrictEqual(parsePagePuzzle(plainHeaderOf(layout)));
    }
  );

  it("reads how an atlas goes together as it is when the atlas is not encrypted", async () => {
    const [{ header }] = contract.layouts;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(Uint8Array.from([1]), {
          headers: { "X-Publira-Image-Puzzle": header },
        })
      )
    );

    const { puzzle } = await fetchOnce(page());

    expect(puzzle).toStrictEqual(parsePagePuzzle(header));
  });

  it.each([
    {
      header: plainHeaderOf(contract.encrypted[0].layout),
      keyId: contract.encrypted[0].keyId,
      name: "is not encrypted",
    },
    {
      header: contract.encrypted[0].header,
      keyId: "another-rendition-key",
      name: "is that of another rendition",
    },
    {
      header: contract.encrypted[0].header.slice(0, -8),
      keyId: contract.encrypted[0].keyId,
      name: "is cut off",
    },
  ])(
    "fails an encrypted page whose layout $name",
    async ({ header, keyId }) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(encryptedAtlas(header, keyId))
      );

      await expect(
        fetchOnce(page(`?t=${contract.encrypted[0].token}`))
      ).rejects.toThrow("image puzzle");
    }
  );

  it("takes a page for whole when the answer to a URL that asks for an atlas names none", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(Uint8Array.from([1])))
    );

    const { puzzle } = await fetchOnce(page("?puzzle=1"));

    expect(puzzle).toBeUndefined();
  });

  it("fails the page rather than draw an atlas by a layout it does not know", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(Uint8Array.from([1]), {
          headers: {
            "X-Publira-Image-Puzzle":
              "v2;w=40;h=20;tile=16;bleed=8;columns=3;slots=1,2,3,4,5,0",
          },
        })
      )
    );

    await expect(fetchOnce(page())).rejects.toThrow("image puzzle");
  });

  it("fails the page without decrypting it when the encryption is one it does not support", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(entitled.ciphertext, {
          headers: { "X-Publira-Image-Encryption": "unknown-v1" },
        })
      )
    );

    await expect(fetchOnce(page())).rejects.toThrow(
      "unsupported image encryption algorithm"
    );
  });

  it.each([
    { name: "no media token at all", search: "" },
    { name: "a media token that is not a JWT", search: "?t=not-a-jwt" },
    {
      name: "a media token whose payload names no subject",
      search: "?t=eyJhbGciOiJIUzI1NiJ9.eyJlaWQiOiJlcGlzb2RlIn0.signature",
    },
  ])("fails the page alone when the URL carries $name", async ({ search }) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(encryptedResponse(free.ciphertext, free.keyID))
    );

    await expect(fetchOnce(page(search))).rejects.toThrow(
      "encrypted image response is missing decryption metadata"
    );
  });

  it.each<{ headers: Record<string, string>; name: string }>([
    {
      headers: { "X-Publira-Image-Content-Type": "image/avif" },
      name: "no rendition key",
    },
    {
      headers: { "X-Publira-Image-Key-Id": free.keyID },
      name: "no content type",
    },
    {
      headers: {
        "X-Publira-Image-Content-Type": "text/html",
        "X-Publira-Image-Key-Id": free.keyID,
      },
      name: "a content type that is not an image's",
    },
  ])(
    "fails the page alone when the response names $name",
    async ({ headers }) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(free.ciphertext, {
            headers: {
              ...headers,
              "X-Publira-Image-Encryption": "xor-hmac-sha256-v1",
            },
          })
        )
      );

      await expect(fetchOnce(page(`?t=${free.token}`))).rejects.toThrow(
        "encrypted image response is missing decryption metadata"
      );
    }
  );
});

describe("createPageFetcher with a renewal", () => {
  it("asks again at a renewed URL once the page's own is refused, and goes there from then on", async () => {
    const imageBuffer = Uint8Array.from([7, 8, 9]).buffer;

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(imageBuffer))
      .mockResolvedValueOnce(new Response(imageBuffer));

    vi.stubGlobal("fetch", fetchMock);
    const viewerPage = page("?t=expired");

    const renewPageUrl = vi.fn<RenewPageUrl>(() =>
      Promise.resolve("/images/episodes/page-1?t=fresh")
    );

    const fetchPage = createPageFetcher(renewPageUrl);

    const { body } = await fetchWith(fetchPage, viewerPage);

    expect(body).toStrictEqual(imageBuffer);
    expect(renewPageUrl).toHaveBeenCalledWith(viewerPage);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/images/episodes/page-1?t=fresh&aes=1",
      expect.anything()
    );
    // The viewer keys the page's load by its own URL.
    expect(viewerPage.src).toBe("/images/episodes/page-1?t=expired");

    // A reload of the page goes straight to the URL that worked.
    await fetchWith(fetchPage, viewerPage);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/images/episodes/page-1?t=fresh&aes=1",
      expect.anything()
    );
    expect(renewPageUrl).toHaveBeenCalledTimes(1);
  });

  it("decrypts a page fetched at a renewed URL with that URL's token", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 403 }))
        .mockResolvedValueOnce(encryptedResponse(free.ciphertext, free.keyID))
    );

    // The refused URL's token is well formed, so a key derived from it would
    // corrupt the page without throwing.
    const viewerPage = page(`?t=${entitled.token}`);

    const fetchPage = createPageFetcher(() =>
      Promise.resolve(`/images/episodes/page-1?t=${free.token}`)
    );

    const { body, contentType } = await fetchWith(fetchPage, viewerPage);

    expect(body).toStrictEqual(free.plaintext.buffer);
    expect(contentType).toBe("image/avif");
  });

  it("asks for a refused candidate again at its own width", async () => {
    const imageBuffer = Uint8Array.from([7, 8, 9]).buffer;

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(imageBuffer));

    vi.stubGlobal("fetch", fetchMock);
    const viewerPage = page("?t=expired");

    const fetchPage = createPageFetcher(() =>
      Promise.resolve("/images/episodes/page-1?t=fresh")
    );

    const { body } = await fetchWith(
      fetchPage,
      viewerPage,
      "/images/episodes/page-1?t=expired&w=720&fit=scale-down"
    );

    expect(body).toStrictEqual(imageBuffer);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/images/episodes/page-1?t=fresh&w=720&fit=scale-down&aes=1",
      expect.anything()
    );
  });

  it("fetches a wider candidate of a renewed page at that candidate's width", async () => {
    const imageBuffer = Uint8Array.from([7, 8, 9]).buffer;

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockImplementation(() => Promise.resolve(new Response(imageBuffer)));

    vi.stubGlobal("fetch", fetchMock);
    const viewerPage = page("?t=expired");

    const renewPageUrl = vi.fn<RenewPageUrl>(() =>
      Promise.resolve("/images/episodes/page-1?t=fresh")
    );

    const fetchPage = createPageFetcher(renewPageUrl);

    await fetchWith(
      fetchPage,
      viewerPage,
      "/images/episodes/page-1?t=expired&w=720&fit=scale-down"
    );
    // The slot grew, so the viewer asks for the next candidate up.
    await fetchWith(
      fetchPage,
      viewerPage,
      "/images/episodes/page-1?t=expired&w=1440&fit=scale-down"
    );

    expect(fetchMock).toHaveBeenLastCalledWith(
      "/images/episodes/page-1?t=fresh&w=1440&fit=scale-down&aes=1",
      expect.anything()
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(renewPageUrl).toHaveBeenCalledTimes(1);
  });

  it("fails the page when no fresher URL is to be had", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 403 }));

    vi.stubGlobal("fetch", fetchMock);
    const viewerPage = page("?t=expired");

    const fetchPage = createPageFetcher(() => Promise.resolve(viewerPage.src));

    await expect(fetchWith(fetchPage, viewerPage)).rejects.toThrow(
      "page request failed with 403"
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("fails the page as refused when the renewal itself fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 403 }))
    );

    const fetchPage = createPageFetcher(() =>
      Promise.reject(new Error("the session ended"))
    );

    await expect(fetchWith(fetchPage, page("?t=expired"))).rejects.toThrow(
      "page request failed with 403"
    );
  });

  it("leaves a failure that is not a refusal to the reload control", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
    );
    const renewPageUrl = vi.fn<RenewPageUrl>();

    await expect(
      fetchWith(createPageFetcher(renewPageUrl), page())
    ).rejects.toThrow("page request failed with 503");
    expect(renewPageUrl).not.toHaveBeenCalled();
  });
});
