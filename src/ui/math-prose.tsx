import type {} from "micromark-extension-math";
import type { State, Tokenizer, Token } from "micromark-util-types";
import { createContext, useContext } from "react";
import type { Components } from "react-markdown";
import type {} from "remark-parse";
import remarkMath from "remark-math";
import type { Processor } from "unified";
import { MathSpan } from "./views/drawing.tsx";

// Recognize TeX before Markdown consumes backslash escapes, not by rewriting
// the document: code, URLs, source positions and line picking stay intact.
const slash = "\\".charCodeAt(0);
const paren = "(".charCodeAt(0);
const bracket = "[".charCodeAt(0);
const tokenize: Tokenizer = (effects, ok, nok) => {
  let close: number;
  let marker: Token;
  const body: State = (code) => {
    if (code === null) return nok(code);
    if (code === slash) {
      marker = effects.enter("mathTextSequence");
      effects.consume(code);
      return escaped;
    }
    effects.enter("mathTextData");
    return data(code);
  };
  // Micromark needs a separate token boundary at each physical line break.
  const data: State = (code) => {
    if (code === null) return nok(code);
    if (code === slash) {
      effects.exit("mathTextData");
      return body(code);
    }
    effects.consume(code);
    if (code >= -2) return data; // CR, LF and CRLF have codes -5, -4 and -3.
    effects.exit("mathTextData");
    return body;
  };
  const escaped: State = (code) => {
    // A fresh opener starts its own expression, even after an unfinished one.
    if (code === null || code === paren || code === bracket) return nok(code);
    effects.consume(code);
    effects.exit("mathTextSequence");
    if (code !== close) {
      marker.type = "mathTextData";
      return body;
    }
    effects.exit("mathText");
    return ok;
  };
  return (first) => {
    effects.enter("mathText");
    effects.enter("mathTextSequence");
    effects.consume(first);
    return (code) => {
      if (code !== paren && code !== bracket) return nok(code);
      close = (code === paren ? ")" : "]").charCodeAt(0);
      effects.consume(code);
      effects.exit("mathTextSequence");
      return body;
    };
  };
};

function remarkLatex(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push({ text: { [slash]: { tokenize } } });
}

export const mathPlugins = [remarkMath, remarkLatex];
export const Raw = createContext("");

// Pandoc-style single dollars: no inner spaces or trailing digit, so prices stay words.
function literalDollars(written: string, next: string) {
  return /^\$(?!\$)/.test(written) && (/^\$\s|\s\$$/.test(written) || /\d/.test(next));
}

function mathSpan(source: string, written: string, next: string) {
  if (literalDollars(written, next)) return <>{written}</>;
  return <MathSpan source={source} display={written.startsWith("\\[") || written.startsWith("$$")} />;
}

export const MathCode: NonNullable<Components["code"]> = ({ node, className, children }) => {
  const text = useContext(Raw);
  const classes = className?.split(" ");
  if (!classes?.includes("language-math")) return <code className={className}>{children}</code>;
  const source = String(children ?? "");
  if (!classes.includes("math-inline")) return <MathSpan source={source} display />;
  const position = node?.position;
  const end = position?.end.offset ?? 0;
  const written = text.slice(position?.start.offset, end);
  return mathSpan(source, written, text.charAt(end));
};
