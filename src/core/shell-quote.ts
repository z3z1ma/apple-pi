// Quote a single argument in the existing POSIX shell command representation.
export const quoteShellArgument = (value: string) =>
  /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
