import { defineRule } from "@oxlint/plugins";

import { appRouteSegments } from "./app-route.ts";

const PUBLIC_ID_SEGMENT = /^\[(?<resource>.+)_public_id\]$/u;

/** The files that make a directory a route, so that each reports it once. */
const ROUTE_FILE = /\/(?:layout|page|route)\.tsx?$/u;

/** The value of a segment in a URL is a public id already. */
export const dynamicSegmentName = defineRule({
  create: (context) => ({
    Program: (node) => {
      if (!ROUTE_FILE.test(context.filename)) {
        return;
      }

      for (const segment of appRouteSegments(context.filename) ?? []) {
        const resource = PUBLIC_ID_SEGMENT.exec(segment)?.groups?.resource;

        if (resource) {
          context.report({
            data: { resource, segment },
            messageId: "segment",
            node,
          });
        }
      }
    },
  }),
  meta: {
    docs: {
      description:
        "Require a dynamic segment to be named after its resource, without `public`.",
    },
    messages: {
      segment:
        "Name the segment `[{{resource}}_id]` instead of `{{segment}}`. See apps/AGENTS.md.",
    },
    type: "problem",
  },
});
