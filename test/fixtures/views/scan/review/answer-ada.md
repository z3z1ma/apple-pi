# Why fixture 117 fails

The scanner stops one byte early. `scanString` loops while `at < last`, so a closing quote at the last byte is never examined and the token runs to the end of the input.

Fix it by scanning to `buf.length`, clamping the escape step, and ending the token after its closing quote.

Fixture 311 is a separate bug: offsets count bytes, not characters. It needs its own change.
