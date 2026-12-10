import { subsetWoff2GlyphsByCodepoints } from "../subset/subset-main";

export class ExcalidrawFontFace {
  public readonly source: string;
  private readonly bytes: ArrayBuffer | null;
  public readonly fontFace: FontFace;

  constructor(family: string, uri: string, descriptors?: FontFaceDescriptors) {
    this.source = uri.startsWith("data:") ? uri : "";
    this.bytes = this.source
      ? Uint8Array.from(atob(uri.slice(uri.indexOf(",") + 1)), (character) =>
          character.charCodeAt(0),
        ).buffer
      : null;

    this.fontFace = new FontFace(family, this.bytes ?? "", {
      display: "swap",
      style: "normal",
      weight: "400",
      ...descriptors,
    });
  }

  /**
   * Generates CSS `@font-face` definition with the (subsetted) font source as a data url for the characters within the unicode range.
   *
   * Retrieves `undefined` otherwise.
   */
  public toCSS(characters: string): Promise<string> | undefined {
    // quick exit in case the characters are not within this font face's unicode range
    if (!this.getUnicodeRangeRegex().test(characters)) {
      return;
    }

    const codepoints = Array.from(characters).map(
      (char) => char.codePointAt(0)!,
    );

    return this.getContent(codepoints).then(
      (content) =>
        `@font-face { font-family: ${this.fontFace.family}; src: url(${content}); }`,
    );
  }

  public async getContent(codePoints: Array<number>): Promise<string> {
    if (!this.bytes) {
      return "";
    }
    try {
      // The subsetter can transfer ownership of its input to a worker.
      return await subsetWoff2GlyphsByCodepoints(
        this.bytes.slice(0),
        codePoints,
      );
    } catch (error) {
      console.warn(`Could not subset font "${this.fontFace.family}"`, error);
      return this.source;
    }
  }

  private getUnicodeRangeRegex() {
    // using \u{h} or \u{hhhhh} to match any number of hex digits,
    // otherwise we would get an "Invalid Unicode escape" error
    // e.g. U+0-1007F -> \u{0}-\u{1007F}
    const unicodeRangeRegex = this.fontFace.unicodeRange
      .split(/,\s*/)
      .map((range) => {
        const [start, end] = range.replace("U+", "").split("-");
        if (end) {
          return `\\u{${start}}-\\u{${end}}`;
        }

        return `\\u{${start}}`;
      })
      .join("");

    return new RegExp(`[${unicodeRangeRegex}]`, "u");
  }
}
