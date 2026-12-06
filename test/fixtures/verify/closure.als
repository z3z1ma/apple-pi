sig N { e: set N }
assert symmetric { all n: N | n in n.^e implies n in n.^(~e) }
check symmetric for 200
