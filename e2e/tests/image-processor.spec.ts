import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { IMAGE_PROCESSOR_BASE_URL } from "../src/urls";

const repositoryRoot = path.join(import.meta.dirname, "../..");

const originals = path.join(
  repositoryRoot,
  "crates/image-codec/fixtures/originals"
);

const convert = (
  original: string,
  request: { contentType: string; format: string; width?: number }
): Buffer => {
  // buf reads the contract from proto/, so the suite needs no generated code.
  const answer = execFileSync(
    path.join(repositoryRoot, "node_modules/.bin/buf"),
    [
      "curl",
      "--protocol",
      "connect",
      "--schema",
      "proto",
      "--data",
      "@-",
      `${IMAGE_PROCESSOR_BASE_URL}/publira.image.v1.ImageConverterService/ConvertImage`,
    ],
    {
      cwd: repositoryRoot,
      encoding: "utf-8",
      input: JSON.stringify({
        ...request,
        original: readFileSync(path.join(originals, original), "base64"),
      }),
    }
  );

  // SAFETY: buf prints the response as the JSON of ConvertImageResponse, whose
  // `image` is bytes, which that JSON carries in base64.
  const { image } = JSON.parse(answer) as { image: string };

  return Buffer.from(image, "base64");
};

/**
 * One conversion per decoder and per encoder, with the SHA-256 of its
 * rendition. A new release of a codec may change one; the digest the failure
 * prints is then the one to write here.
 */
const conversions = [
  {
    contentType: "image/jpeg",
    format: "OUTPUT_FORMAT_WEBP",
    original: "photo.jpg",
    sha256: "6f277be2f3e98a71eb859ef65d17ffdea4315d62e690054285749bbef8c2fd1d",
    width: 200,
  },
  {
    contentType: "image/jpeg",
    format: "OUTPUT_FORMAT_AVIF",
    original: "photo.jpg",
    sha256: "5b9164cab90a1c4d4691c707feaa6bdd8e8c6fe4e86e08925f70966afc8d7f74",
    width: 200,
  },
  {
    contentType: "image/jpeg",
    format: "OUTPUT_FORMAT_WEBP",
    original: "cmyk-profile.jpg",
    sha256: "a799b2e524b38a10af2a840771a9f619a0012aa39496382540c44e0af88ce5fb",
  },
  {
    contentType: "image/png",
    format: "OUTPUT_FORMAT_WEBP",
    original: "transparent.png",
    sha256: "b3b8de6f1d5a4fe902d724ef831ea5cf24922b88592c20967577220db16404d4",
    width: 100,
  },
  {
    contentType: "image/png",
    format: "OUTPUT_FORMAT_AVIF",
    original: "transparent.png",
    sha256: "bdccda944f9c0a31d43aa6f4121e53e30252555a6e65d31af9a52ade998d9071",
    width: 100,
  },
  {
    contentType: "image/gif",
    format: "OUTPUT_FORMAT_WEBP",
    original: "still.gif",
    sha256: "98f448acc72cf0de2b2e0f06bd723b16621e9297eda6c8ecd04b58d70f0d45a4",
    width: 60,
  },
  {
    contentType: "image/jpeg",
    format: "OUTPUT_FORMAT_JPEG_OR_PNG",
    original: "photo.jpg",
    sha256: "6e354dd3073bb4bc7bca013ceb7af7e9924f6d281fff85cc6bf475bd22051ead",
    width: 200,
  },
  {
    contentType: "image/png",
    format: "OUTPUT_FORMAT_JPEG_OR_PNG",
    original: "transparent.png",
    sha256: "4b7851c5091a3ea4661ad9ed1d5b8f28a3eebd8cc1032ce4c8fbed0ec6df5047",
    width: 100,
  },
  {
    contentType: "image/webp",
    format: "OUTPUT_FORMAT_JPEG_OR_PNG",
    original: "photo.webp",
    sha256: "285490a6833bc229f0e16ce130f4af4b42a6bc8c82a0add28586abd4c9309e78",
    width: 200,
  },
  {
    contentType: "image/gif",
    format: "OUTPUT_FORMAT_JPEG_OR_PNG",
    original: "still.gif",
    sha256: "5a75b62d924d8315333d027771310c49cfe181eae0dee2fefa489a57e621c1d8",
    width: 60,
  },
  {
    contentType: "image/avif",
    format: "OUTPUT_FORMAT_WEBP",
    original: "photo.avif",
    sha256: "997ebca5a58dcb99dc0fe633ce4fd820594466728182224d102ac82534b3dd82",
    width: 200,
  },
  {
    contentType: "image/avif",
    format: "OUTPUT_FORMAT_JPEG_OR_PNG",
    original: "photo.avif",
    sha256: "84b234d7e0b04c802ac6a4b4c7da9a513dee6748d9e93602f19a2240d96ea852",
  },
  {
    contentType: "image/avif",
    format: "OUTPUT_FORMAT_JPEG_OR_PNG",
    original: "transparent.avif",
    sha256: "1cbfcdab9ad7cc702dc6b62f453b72361fad548cf5cd89343199917d5175d87e",
    width: 100,
  },
  {
    contentType: "image/avif",
    format: "OUTPUT_FORMAT_AVIF",
    original: "transparent.avif",
    sha256: "dd6799ec27ffe0404d3b2732f40a8794dc55e13daa7c3b4c67259fc4757934a9",
    width: 100,
  },
];

for (const { original, sha256, ...request } of conversions) {
  test(`the image processing service converts ${original} to the same ${request.format} on every machine`, () => {
    const image = convert(original, request);

    expect(createHash("sha256").update(image).digest("hex")).toBe(sha256);
  });
}
