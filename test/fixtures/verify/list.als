sig Node { succ: lone Node }
fact acyclic { no n: Node | n in n.^succ }
pred cycle { some n: Node | n in n.^succ }
assert noSelfLoop { no n: Node | n.succ = n }
run cycle for 4
check noSelfLoop for 5
