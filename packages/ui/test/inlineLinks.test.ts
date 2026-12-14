import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  inlineLinksToPlainText,
  parseInlineLinks,
} from "../src/inlineLinks.ts";

describe("parseInlineLinks", () => {
  it("returns plain text unchanged when there are no links", () => {
    assert.deepEqual(parseInlineLinks("ready; 0 open threads"), [
      { type: "text", text: "ready; 0 open threads" },
    ]);
    assert.deepEqual(parseInlineLinks(""), []);
  });

  it("parses Markdown links like PR references", () => {
    assert.deepEqual(
      parseInlineLinks("[#8286](https://github.com/babylist/data/pull/8286)"),
      [
        {
          type: "link",
          label: "#8286",
          href: "https://github.com/babylist/data/pull/8286",
          external: true,
        },
      ],
    );
  });

  it("parses multiple Markdown links mixed with surrounding text", () => {
    assert.deepEqual(
      parseInlineLinks(
        "stacked on [#8286](https://example.com/8286) and [dsa #923](https://example.com/923).",
      ),
      [
        { type: "text", text: "stacked on " },
        {
          type: "link",
          label: "#8286",
          href: "https://example.com/8286",
          external: true,
        },
        { type: "text", text: " and " },
        {
          type: "link",
          label: "dsa #923",
          href: "https://example.com/923",
          external: true,
        },
        { type: "text", text: "." },
      ],
    );
  });

  it("supports balanced parentheses, angle brackets, nested brackets, and titles in Markdown links", () => {
    assert.deepEqual(
      parseInlineLinks(
        "[wiki](https://en.wikipedia.org/wiki/Rust_(programming_language))",
      ),
      [
        {
          type: "link",
          label: "wiki",
          href: "https://en.wikipedia.org/wiki/Rust_(programming_language)",
          external: true,
        },
      ],
    );

    assert.deepEqual(
      parseInlineLinks('[[WIP] #123](https://example.com/123 "Work in progress")'),
      [
        {
          type: "link",
          label: "[WIP] #123",
          href: "https://example.com/123",
          title: "Work in progress",
          external: true,
        },
      ],
    );

    assert.deepEqual(
      parseInlineLinks("[angle](<https://example.com/a(b)>)"),
      [
        {
          type: "link",
          label: "angle",
          href: "https://example.com/a(b)",
          external: true,
        },
      ],
    );
  });

  it("auto-links bare http(s) URLs and strips trailing sentence punctuation", () => {
    assert.deepEqual(
      parseInlineLinks("See https://github.com/babylist/data/pull/8286."),
      [
        { type: "text", text: "See " },
        {
          type: "link",
          label: "https://github.com/babylist/data/pull/8286",
          href: "https://github.com/babylist/data/pull/8286",
          external: true,
        },
        { type: "text", text: "." },
      ],
    );

    assert.deepEqual(
      parseInlineLinks(
        "(https://en.wikipedia.org/wiki/Rust_(programming_language))",
      ),
      [
        { type: "text", text: "(" },
        {
          type: "link",
          label: "https://en.wikipedia.org/wiki/Rust_(programming_language)",
          href: "https://en.wikipedia.org/wiki/Rust_(programming_language)",
          external: true,
        },
        { type: "text", text: ")" },
      ],
    );
  });

  it("allows safe non-http links without marking them external", () => {
    assert.deepEqual(parseInlineLinks("[email](mailto:dev@example.com)"), [
      {
        type: "link",
        label: "email",
        href: "mailto:dev@example.com",
        external: false,
      },
    ]);
    assert.deepEqual(parseInlineLinks("[docs](/docs/guide)"), [
      {
        type: "link",
        label: "docs",
        href: "/docs/guide",
        external: false,
      },
    ]);
  });

  it("rejects unsafe link schemes and leaves them as plain text", () => {
    const cases = [
      "[xss](javascript:alert(1))",
      "[xss](JAVASCRIPT:alert(1))",
      "[xss](data:text/html,<script>alert(1)</script>)",
      "[xss](vbscript:msgbox(1))",
      "[evil](//evil.example/phish)",
    ];
    for (const input of cases) {
      const segments = parseInlineLinks(input);
      assert.ok(
        segments.every((s) => s.type === "text"),
        `expected plain text for ${input}, got ${JSON.stringify(segments)}`,
      );
      assert.equal(
        segments.map((s) => (s.type === "text" ? s.text : "")).join(""),
        input,
      );
    }
  });
});

describe("inlineLinksToPlainText", () => {
  it("extracts link labels for clean sorting and row labels", () => {
    assert.equal(
      inlineLinksToPlainText("[#8286](https://github.com/babylist/data/pull/8286)"),
      "#8286",
    );
    assert.equal(
      inlineLinksToPlainText(
        "stacked on [#8286](https://example.com/8286) + [#8289](https://example.com/8289)",
      ),
      "stacked on #8286 + #8289",
    );
    assert.equal(inlineLinksToPlainText("plain cell"), "plain cell");
  });
});
