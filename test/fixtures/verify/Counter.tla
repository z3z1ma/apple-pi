---- MODULE Counter ----
EXTENDS Integers
CONSTANT
  \* @type: Int;
  Max
VARIABLE
  \* @type: Int;
  x
Init == x = 0
Next == x < Max /\ x' = x + 1
Bounded == x <= Max
Small == x < 3
CInit == Max = 5
IndInv == x \in 0..Max
NotInductive == x \in Int /\ x # -1
====
