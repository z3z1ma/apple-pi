import katex from "katex";

// MathML, which the browser sets in its own math font: no stylesheet or font to load, and no command that links or acts.
export const draw = (source: string, display: boolean) =>
  katex.renderToString(source, {
    displayMode: display,
    output: "mathml",
    throwOnError: true,
    trust: false,
    strict: "ignore",
  });
