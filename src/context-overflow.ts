// Only parse explicit input counts. A requested total can include reserved
// output; a byte limit or a window size alone says nothing about prompt size.
// Detection and the decision to attempt recovery belong to the SDK/host.
const counts = [
  /prompt (?:is )?too long: ([\d,]+) tokens? > ([\d,]+) maximum/i,
  /input token count \(([\d,]+)\) exceeds the maximum number of tokens allowed \(([\d,]+)\)/i,
  /input length \(([\d,]+)\) exceeds (?:the )?(?:model'?s )?maximum context length \(([\d,]+)\)/i,
  /input length ([\d,]+) exceeds the maximum allowed input length of ([\d,]+) tokens?/i,
  /prompt token count of ([\d,]+) exceeds the limit of ([\d,]+)\b/i,
  /prompt has ([\d,]+) tokens?, but the configured context size is ([\d,]+) tokens?/i,
];

export function overflowTokens(error: string) {
  for (const pattern of counts) {
    const match = pattern.exec(error);
    if (!match) continue;
    const prompt = Number(match[1]!.replaceAll(",", ""));
    const limit = Number(match[2]!.replaceAll(",", ""));
    if (Number.isSafeInteger(prompt) && Number.isSafeInteger(limit) && prompt > limit && limit > 0)
      return { prompt, limit };
  }
  return undefined;
}
