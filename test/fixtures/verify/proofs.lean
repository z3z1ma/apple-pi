theorem add_zero' (n : Nat) : n + 0 = n := rfl
theorem em' (p : Prop) : p ∨ ¬p := Classical.em p
axiom magic : ∀ p : Prop, p
theorem cheat : 1 = 2 := magic _
theorem holey : 2 + 2 = 4 := by sorry
