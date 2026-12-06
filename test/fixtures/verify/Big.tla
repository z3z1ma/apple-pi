---- MODULE Big ----
EXTENDS Integers
VARIABLES
  \* @type: Int;
  a,
  \* @type: Int;
  b,
  \* @type: Int;
  c
Init == a = 0 /\ b = 0 /\ c = 0
Next == \/ a' = (a + 1) % 1000 /\ UNCHANGED <<b, c>>
        \/ b' = (b + 1) % 1000 /\ UNCHANGED <<a, c>>
        \/ c' = (c + 1) % 1000 /\ UNCHANGED <<a, b>>
TypeOK == a \in Int /\ b \in Int /\ c \in Int
====
