import { describe, expect, it } from "vitest";

import {
  boundedIntFormSchema,
  checkboxOnFormSchema,
  creatorCreditListFormSchema,
  flagOneFormSchema,
  imageFileFormSchema,
  jsonRecordIdArrayFormSchema,
  jsonStringArrayFormSchema,
  nonNegativeIntFormSchema,
  optionalBoundedIntFormSchema,
  optionalCropRectFormSchema,
  isSiteLink,
  optionalAbsoluteUrlFormSchema,
  optionalPlainDate,
  optionalRecordId,
  optionalSiteLinkFormSchema,
  optionalTrimmedString,
  recordIdListFormSchema,
  requiredPlainDate,
  requiredPublicId,
  requiredRecordId,
  requiredSiteLinkFormSchema,
  requiredTrimmedString,
  trimmedStringListFormSchema,
} from "./form-schemas";

describe("requiredRecordId", () => {
  const schema = requiredRecordId("Choose a record.");

  it("trims and accepts a UUID", () => {
    expect(schema.parse(" 018f0e6a-1000-7000-8000-000000000001 ")).toBe(
      "018f0e6a-1000-7000-8000-000000000001"
    );
  });

  it("accepts a UUID without RFC version bits, as seeded IDs are", () => {
    expect(schema.parse("c4ca4238-a0b9-2382-0dcc-509a6f75849b")).toBe(
      "c4ca4238-a0b9-2382-0dcc-509a6f75849b"
    );
  });

  it("rejects a blank, missing, or malformed value with the given message", () => {
    for (const value of ["", null, "SeedCMNTAAA1"]) {
      expect(schema.safeParse(value).error?.issues[0]?.message).toBe(
        "Choose a record."
      );
    }
  });
});

describe("requiredPublicId", () => {
  const schema = requiredPublicId("Choose a record.");

  it("trims and accepts twelve Base58 characters", () => {
    expect(schema.parse(" SeedSERSAAA1 ")).toBe("SeedSERSAAA1");
  });

  it("rejects a value of any other shape with the given message", () => {
    for (const value of [
      "",
      null,
      "../settings",
      "a?b=1&cdefgh",
      "SeedSERSAAA",
      "SeedSERSAAA12",
      "SeedSERS0OIl",
      "018f0e6a-1000-7000-8000-000000000001",
    ]) {
      expect(schema.safeParse(value).error?.issues[0]?.message).toBe(
        "Choose a record."
      );
    }
  });
});

describe("jsonRecordIdArrayFormSchema", () => {
  it("reads a JSON array of UUIDs", () => {
    expect(
      jsonRecordIdArrayFormSchema.parse(
        '["018f0e6a-1000-7000-8000-000000000001","018f0e6a-1000-7000-8000-000000000002"]'
      )
    ).toEqual([
      "018f0e6a-1000-7000-8000-000000000001",
      "018f0e6a-1000-7000-8000-000000000002",
    ]);
  });

  it("accepts UUIDs without RFC version bits, as seeded IDs are", () => {
    expect(
      jsonRecordIdArrayFormSchema.parse(
        '["c4ca4238-a0b9-2382-0dcc-509a6f75849b"]'
      )
    ).toEqual(["c4ca4238-a0b9-2382-0dcc-509a6f75849b"]);
  });

  it("refuses the list when an entry is not a UUID", () => {
    expect(
      jsonRecordIdArrayFormSchema.safeParse(
        '["018f0e6a-1000-7000-8000-000000000001","SeedGNRAAAA1"]'
      ).success
    ).toBe(false);
  });
});

describe("creatorCreditListFormSchema", () => {
  const schema = creatorCreditListFormSchema("The credits are not valid.");

  const credit = {
    creatorId: "018f0e6a-1000-7000-8000-000000000001",
    roleId: "018f0e6a-2000-7000-8000-000000000001",
    shareBps: 2500,
  };

  it("reads the posted list, and a blank or missing field as no credits", () => {
    expect(schema.parse(JSON.stringify([credit]))).toEqual([credit]);
    expect(schema.parse(" ")).toEqual([]);
    expect(schema.parse(null)).toEqual([]);
  });

  it.each([
    ["text that is not JSON", "not-json"],
    ["JSON that is not a list", "{}"],
    [
      "a creator that is not a record id",
      JSON.stringify([credit, { ...credit, creatorId: "SeedCRTRAAA1" }]),
    ],
    [
      "a role that is not a record id",
      JSON.stringify([{ ...credit, roleId: "" }]),
    ],
    [
      "a credit with no share",
      JSON.stringify([{ ...credit, shareBps: undefined }]),
    ],
  ])("refuses the whole list for %s", (_label, value) => {
    expect(schema.safeParse(value).error?.issues[0]?.message).toBe(
      "The credits are not valid."
    );
  });
});

describe("optionalRecordId", () => {
  const schema = optionalRecordId("Choose a record.");

  it("reads a blank or missing value as an empty string", () => {
    expect(schema.parse("  ")).toBe("");
    expect(schema.parse(null)).toBe("");
  });

  it("accepts a UUID and refuses anything else", () => {
    expect(schema.parse("018f0e6a-1000-7000-8000-000000000001")).toBe(
      "018f0e6a-1000-7000-8000-000000000001"
    );
    expect(schema.safeParse("SeedCRTRAAA1").error?.issues[0]?.message).toBe(
      "Choose a record."
    );
  });

  it("accepts a UUID without RFC version bits, as seeded IDs are", () => {
    expect(schema.parse("c4ca4238-a0b9-2382-0dcc-509a6f75849b")).toBe(
      "c4ca4238-a0b9-2382-0dcc-509a6f75849b"
    );
  });
});

describe("recordIdListFormSchema", () => {
  it("drops blanks and keeps UUIDs", () => {
    expect(
      recordIdListFormSchema.parse([
        " 018f0e6a-1000-7000-8000-000000000001 ",
        "",
      ])
    ).toEqual(["018f0e6a-1000-7000-8000-000000000001"]);
  });

  it("keeps UUIDs without RFC version bits, as seeded IDs are", () => {
    expect(
      recordIdListFormSchema.parse(["c4ca4238-a0b9-2382-0dcc-509a6f75849b"])
    ).toEqual(["c4ca4238-a0b9-2382-0dcc-509a6f75849b"]);
  });

  it("refuses the list when an entry is not a UUID", () => {
    expect(recordIdListFormSchema.safeParse(["SeedGNRAAAA1"]).success).toBe(
      false
    );
  });
});

describe("requiredTrimmedString", () => {
  const schema = requiredTrimmedString("Name is required.");

  it("trims and accepts a non-empty value", () => {
    expect(schema.parse("  Jane Doe  ")).toBe("Jane Doe");
  });

  it("rejects empty or missing values with the given message", () => {
    expect(schema.safeParse("").error?.issues[0]?.message).toBe(
      "Name is required."
    );
    expect(schema.safeParse(null).error?.issues[0]?.message).toBe(
      "Name is required."
    );
  });
});

describe("optionalTrimmedString", () => {
  it("turns a missing or non-string value into an empty string", () => {
    expect(optionalTrimmedString().parse(null)).toBe("");
    expect(optionalTrimmedString().parse("  note  ")).toBe("note");
  });

  it("uses the given message when the value is too long", () => {
    expect(
      optionalTrimmedString(4, "Enter at most 4 characters.").safeParse("12345")
        .error?.issues[0]?.message
    ).toBe("Enter at most 4 characters.");
  });
});

const notCalendarDays = [
  "2026-02-30",
  "2026-10",
  "2026-10-01T00:00:00Z",
  "10/01/2026",
];

describe("requiredPlainDate", () => {
  const schema = requiredPlainDate("Choose a day.");

  it("trims and accepts a calendar day", () => {
    expect(schema.parse(" 2024-02-29 ")).toBe("2024-02-29");
  });

  it.each(["", null, ...notCalendarDays])(
    "refuses %j with the given message",
    (value) => {
      expect(schema.safeParse(value).error?.issues[0]?.message).toBe(
        "Choose a day."
      );
    }
  );
});

describe("optionalPlainDate", () => {
  const schema = optionalPlainDate("Enter a calendar date.");

  it("reads a blank or missing value as an empty string", () => {
    expect(schema.parse("  ")).toBe("");
    expect(schema.parse(null)).toBe("");
  });

  it("trims and accepts a calendar day", () => {
    expect(schema.parse(" 2024-02-29 ")).toBe("2024-02-29");
  });

  it.each(notCalendarDays)("refuses %j with the given message", (value) => {
    expect(schema.safeParse(value).error?.issues[0]?.message).toBe(
      "Enter a calendar date."
    );
  });
});

describe("optionalAbsoluteUrlFormSchema", () => {
  // Assembled rather than written out, because lint refuses these literals
  // even in the test that proves they are refused here too.
  const insecureUrl = `${"http"}://apps.apple.com/app/id1`;
  const scriptUrl = `java${"script"}:alert(1)`;

  describe("with https alone", () => {
    const schema = optionalAbsoluteUrlFormSchema(
      ["https"],
      "Enter an https:// address."
    );

    it("accepts an empty value and trims a filled one", () => {
      expect(schema.parse(null)).toBe("");
      expect(schema.parse("   ")).toBe("");
      expect(
        schema.parse(" https://play.google.com/store/apps/details?id=a.b ")
      ).toBe("https://play.google.com/store/apps/details?id=a.b");
    });

    it.each([
      insecureUrl,
      "apps.apple.com/app/id1",
      "https:/apps.apple.com",
      "https://",
      "https://apps.apple.com/app/my app",
      "https://apps.apple.com/\u0001",
      scriptUrl,
    ])("rejects %s with the given message", (value) => {
      expect(schema.safeParse(value).error?.issues[0]?.message).toBe(
        "Enter an https:// address."
      );
    });
  });

  describe("with http and https", () => {
    const schema = optionalAbsoluteUrlFormSchema(
      ["https", "http"],
      "Enter an http(s):// address.",
      40
    );

    it.each([insecureUrl, "https://example.com/terms"])("accepts %s", (url) => {
      expect(schema.parse(url)).toBe(url);
    });

    it.each([
      "/terms",
      "ftp://example.com/terms",
      "HTTPS://example.com/terms",
      "https://example.com@evil.example/",
      `https://example.com/${"a".repeat(40)}`,
    ])("rejects %s with the given message", (value) => {
      expect(schema.safeParse(value).error?.issues[0]?.message).toBe(
        "Enter an http(s):// address."
      );
    });
  });
});

describe("isSiteLink", () => {
  it.each([
    "/series/SERIES001",
    "/",
    "/search?q=a\\b",
    "https://example.com/campaign",
    `${"http"}://example.com`,
  ])("accepts %s", (link) => {
    expect(isSiteLink(link)).toBe(true);
  });

  it.each([
    // A browser reads each of these as another site.
    "//example.com/campaign",
    "/\\example.com",
    "/\t/example.com",
    "/series\\SERIES001",
    "series/SERIES001",
    "ftp://example.com/campaign",
    "mailto:someone@example.com",
    `java${"script"}:alert(1)`,
    "https://",
    "https://example.com@evil.example/",
  ])("refuses %s", (link) => {
    expect(isSiteLink(link)).toBe(false);
  });
});

describe("optionalSiteLinkFormSchema", () => {
  const schema = optionalSiteLinkFormSchema("Enter a path or a URL.");

  it("accepts an empty value and trims a filled one", () => {
    expect(schema.parse(null)).toBe("");
    expect(schema.parse(" /series/SERIES001 ")).toBe("/series/SERIES001");
  });

  it.each(["/\\example.com", "//example.com", "https://"])(
    "refuses %s on the field with the given message",
    (value) => {
      expect(schema.safeParse(value).error?.issues).toEqual([
        expect.objectContaining({ message: "Enter a path or a URL." }),
      ]);
    }
  );
});

describe("requiredSiteLinkFormSchema", () => {
  const schema = requiredSiteLinkFormSchema(
    "Enter a link.",
    2048,
    "Enter a path or a URL."
  );

  it("refuses an empty value with the required message", () => {
    expect(schema.safeParse("  ").error?.issues[0]?.message).toBe(
      "Enter a link."
    );
  });

  it("refuses a link that is not one with the invalid message", () => {
    expect(schema.safeParse("//example.com").error?.issues[0]?.message).toBe(
      "Enter a path or a URL."
    );
  });

  it("accepts a path", () => {
    expect(schema.parse("/series/SERIES001")).toBe("/series/SERIES001");
  });
});

describe("jsonStringArrayFormSchema", () => {
  it("parses a JSON string array and drops invalid payloads", () => {
    expect(jsonStringArrayFormSchema.parse(JSON.stringify(["a", "b"]))).toEqual(
      ["a", "b"]
    );
    expect(jsonStringArrayFormSchema.parse("not-json")).toEqual([]);
    expect(jsonStringArrayFormSchema.parse(null)).toEqual([]);
  });
});

describe("nonNegativeIntFormSchema", () => {
  const schema = nonNegativeIntFormSchema(
    "Reading period must be a non-negative integer."
  );

  it("treats a blank field as zero", () => {
    expect(schema.parse("")).toBe(0);
    expect(schema.parse(null)).toBe(0);
  });

  it("refuses a fraction rather than truncating it", () => {
    expect(schema.safeParse("24.9").success).toBe(false);
    expect(schema.safeParse("12.9").success).toBe(false);
    expect(schema.safeParse("-0.5").success).toBe(false);
  });

  it("rejects a non-number or a negative value", () => {
    expect(schema.safeParse("abc").success).toBe(false);
    expect(schema.safeParse("-1").success).toBe(false);
    expect(schema.safeParse("0x10").success).toBe(false);
  });

  it("accepts up to the largest value an int32 field carries", () => {
    expect(schema.parse("2147483647")).toBe(2_147_483_647);
    expect(schema.safeParse("2147483648").success).toBe(false);
  });
});

describe("checkbox and flag schemas", () => {
  it("reads the posted checkbox / flag tokens", () => {
    expect(checkboxOnFormSchema.parse("on")).toBe(true);
    expect(checkboxOnFormSchema.parse(null)).toBe(false);
    expect(flagOneFormSchema.parse("1")).toBe(true);
    expect(flagOneFormSchema.parse("0")).toBe(false);
  });
});

describe("trimmedStringListFormSchema", () => {
  it("drops empty entries after trim", () => {
    expect(trimmedStringListFormSchema.parse([" a ", "", "b"])).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("imageFileFormSchema", () => {
  const schema = imageFileFormSchema({
    contentTypes: new Set(["image/png"]),
    maxBytes: 4,
    messages: {
      required: "Select an image.",
      tooLarge: "Too large.",
      unsupportedType: "Not a PNG.",
    },
  });

  const issues = (value: File | string) =>
    schema.safeParse(value).error?.issues.map((issue) => issue.message);

  it("accepts a file of an accepted type within the limit", () => {
    const file = new File([new Uint8Array(4)], "a.png", { type: "image/png" });

    expect(schema.parse(file)).toBe(file);
  });

  it("refuses a file over the limit", () => {
    expect(
      issues(new File([new Uint8Array(5)], "a.png", { type: "image/png" }))
    ).toEqual(["Too large."]);
  });

  it("refuses a type it was not given, including none at all", () => {
    expect(
      issues(new File([new Uint8Array(1)], "a.gif", { type: "image/gif" }))
    ).toEqual(["Not a PNG."]);
    expect(issues(new File([new Uint8Array(1)], "a"))).toEqual(["Not a PNG."]);
  });

  it("refuses a value that is not a file", () => {
    expect(issues("a.png")).toEqual(["Select an image."]);
  });

  it("leaves an optional field that was not posted alone", () => {
    expect(schema.optional().parse(undefined)).toBeUndefined();
  });
});

describe("optionalCropRectFormSchema", () => {
  const schema = optionalCropRectFormSchema("Check the framed area.");

  it("reads the rectangle a crop control posted", () => {
    expect(schema.parse("0,925,2400,1350")).toEqual({
      height: 1350,
      width: 2400,
      x: 0,
      y: 925,
    });
  });

  it("reads no rectangle from a form that framed nothing", () => {
    expect(schema.parse("")).toBeUndefined();
    expect(schema.parse(null)).toBeUndefined();
  });

  it("rejects a rectangle that lost a side rather than re-centring the cut", () => {
    expect(schema.safeParse("0,925,2400").success).toBe(false);
    expect(schema.safeParse("0,925,2400,0").success).toBe(false);
  });
});

describe("boundedIntFormSchema", () => {
  const schema = boundedIntFormSchema("Enter a whole number of at least 1.", {
    max: 100,
    maxMessage: "Enter 100 or less.",
    min: 1,
  });

  it("accepts a whole number within the range", () => {
    expect(schema.parse(" 42 ")).toBe(42);
    expect(schema.parse("1")).toBe(1);
    expect(schema.parse("100")).toBe(100);
  });

  it("rejects a blank value instead of defaulting it", () => {
    expect(schema.safeParse("").error?.issues[0]?.message).toBe(
      "Enter a whole number of at least 1."
    );
  });

  it("rejects a value below the range instead of clamping it", () => {
    expect(schema.safeParse("0").error?.issues[0]?.message).toBe(
      "Enter a whole number of at least 1."
    );
  });

  it("words a value above the range with the max message", () => {
    expect(schema.safeParse("101").error?.issues[0]?.message).toBe(
      "Enter 100 or less."
    );
  });

  it("rejects fractions and non-decimal notation", () => {
    expect(schema.safeParse("1.5").success).toBe(false);
    expect(schema.safeParse("1e2").success).toBe(false);
    expect(schema.safeParse("0x10").success).toBe(false);
  });
});

describe("optionalBoundedIntFormSchema", () => {
  const schema = optionalBoundedIntFormSchema(
    "Enter a whole number of at least 1.",
    { max: 100, min: 1 }
  );

  it("reads a control the form did not submit as no value at all", () => {
    const notSubmitted: unknown = undefined;

    expect(schema.parse(notSubmitted)).toBeUndefined();
    expect(schema.parse("")).toBeUndefined();
    expect(schema.parse("  ")).toBeUndefined();
  });

  it("still checks a value that was submitted", () => {
    expect(schema.parse("42")).toBe(42);
    expect(schema.safeParse("0").success).toBe(false);
    expect(schema.safeParse("101").success).toBe(false);
    expect(schema.safeParse("abc").success).toBe(false);
  });
});
