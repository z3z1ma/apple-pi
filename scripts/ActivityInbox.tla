----------------------------- MODULE ActivityInbox -----------------------------
EXTENDS Naturals, FiniteSets, TLC
CONSTANTS Mutation, FaultBudget
(* Three revisions, two sources with overlapping provider-local IDs.
   Pages are singleton for the first source, one singleton for the second.
   e1/e2: same source and conversation, different revision; e3: other source. *)
Events == {"e1", "e2", "e3"}
Sources == {"s1", "s2"}
Keys == {"k1", "k2"}
Key(e) == IF e = "e3" THEN "k2" ELSE "k1"
Pages(s) == IF s = "s1" THEN 2 ELSE 1
Page(s,n) == IF s = "s2" THEN "e3" ELSE IF n = 1 THEN "e1" ELSE "e2"
None == "none"
VARIABLES cursor, stored, fetched, wake, running, paused, authority,
          read, readFresh, disposition, phase, effects, faults
vars == <<cursor, stored, fetched, wake, running, paused, authority,
          read, readFresh, disposition, phase, effects, faults>>
Init == /\ cursor = [s \in Sources |-> 0]
        /\ stored = {}
        /\ fetched = {}
        /\ wake = FALSE
        /\ running = TRUE /\ paused = FALSE /\ authority = TRUE
        /\ read = None /\ readFresh = TRUE
        /\ disposition = [e \in Events |-> "pending"]
        /\ phase = [k \in Keys |-> "none"]
        /\ effects = [k \in Keys |-> 0]
        /\ faults = FaultBudget
Eligible == {e \in stored : disposition[e] = "pending"}
CanDispatch == running /\ ~paused /\ authority
Fault == FaultBudget = 0 \/ faults > 0
Spend == faults' = IF FaultBudget = 0 THEN 0 ELSE faults - 1
Fetch(s) == /\ cursor[s] < Pages(s) /\ s \notin fetched
            /\ fetched' = fetched \cup {s}
            /\ UNCHANGED <<cursor,stored,wake,running,paused,authority,read,readFresh,disposition,phase,effects,faults>>
Commit(s) == /\ s \in fetched
             /\ cursor' = [cursor EXCEPT ![s] = @ + 1]
             /\ stored' = IF Mutation = "cursor" THEN stored ELSE stored \cup {Page(s,cursor[s]+1)}
             /\ fetched' = fetched \ {s}
             /\ wake' = IF Mutation = "soleWake" THEN TRUE ELSE wake
             /\ UNCHANGED <<running,paused,authority,read,readFresh,disposition,phase,effects,faults>>
Rollback(s) == /\ s \in fetched /\ Fault /\ Spend
               /\ fetched' = fetched \ {s}
               /\ UNCHANGED <<cursor,stored,wake,running,paused,authority,read,readFresh,disposition,phase,effects>>
Ring == /\ Mutation # "soleWake" /\ Eligible # {} /\ ~wake
        /\ wake' = TRUE
        /\ UNCHANGED <<cursor,stored,fetched,running,paused,authority,read,readFresh,disposition,phase,effects,faults>>
Drop == /\ wake /\ Fault /\ Spend /\ wake' = FALSE
        /\ UNCHANGED <<cursor,stored,fetched,running,paused,authority,read,readFresh,disposition,phase,effects>>
Scan(e) == /\ running /\ read = None /\ e \in Eligible
           /\ (Mutation # "soleWake" \/ wake)
           /\ read' = e /\ readFresh' = TRUE /\ wake' = FALSE
           /\ disposition' = IF Mutation = "ack" THEN [disposition EXCEPT ![e] = "linked"] ELSE disposition
           /\ UNCHANGED <<cursor,stored,fetched,running,paused,authority,phase,effects,faults>>
DecideLocal == /\ running /\ read # None /\ readFresh
               /\ disposition[read] = "pending" /\ phase[Key(read)] = "none"
               /\ disposition' = [disposition EXCEPT ![read] = "local"]
               /\ read' = None
               /\ UNCHANGED <<cursor,stored,fetched,wake,running,paused,authority,readFresh,phase,effects,faults>>
Intent == /\ read # None /\ disposition[read] = "pending"
          /\ (readFresh \/ Mutation = "stale")
          /\ CanDispatch /\ phase[Key(read)] = "none"
          /\ phase' = [phase EXCEPT ![Key(read)] = "intent"]
          /\ UNCHANGED <<cursor,stored,fetched,wake,running,paused,authority,read,readFresh,disposition,effects,faults>>
Send(k) == /\ (CanDispatch \/ Mutation = "authority")
           /\ phase[k] = "intent"
           /\ phase' = [phase EXCEPT ![k] = "calling"]
           /\ UNCHANGED <<cursor,stored,fetched,wake,running,paused,authority,read,readFresh,disposition,effects,faults>>
HostEffect(k) == /\ phase[k] = "calling" /\ effects[k] < 2
                 /\ phase' = [phase EXCEPT ![k] = "executed"]
                 /\ effects' = [effects EXCEPT ![k] = @ + 1]
                 /\ UNCHANGED <<cursor,stored,fetched,wake,running,paused,authority,read,readFresh,disposition,faults>>
Reply(k) == /\ phase[k] = "executed"
            /\ phase' = [phase EXCEPT ![k] = "observed"]
            /\ UNCHANGED <<cursor,stored,fetched,wake,running,paused,authority,read,readFresh,disposition,effects,faults>>
Lost(k) == /\ phase[k] \in {"calling","executed"} /\ Fault /\ Spend
           /\ phase' = [phase EXCEPT ![k] = IF Mutation = "retry" THEN "intent" ELSE "unknown"]
           /\ UNCHANGED <<cursor,stored,fetched,wake,running,paused,authority,read,readFresh,disposition,effects>>
(* Pending host call can execute even after transport loss / hold. *)
LateEffect(k) == /\ phase[k] \in {"unknown","review"} /\ effects[k] = 0
                 /\ effects' = [effects EXCEPT ![k] = 1]
                 /\ UNCHANGED <<cursor,stored,fetched,wake,running,paused,authority,read,readFresh,disposition,phase,faults>>
Reconcile(k) == /\ running /\ phase[k] = "unknown"
                /\ phase' = [phase EXCEPT ![k] = IF effects[k] > 0 THEN "observed" ELSE "review"]
                /\ UNCHANGED <<cursor,stored,fetched,wake,running,paused,authority,read,readFresh,disposition,effects,faults>>
Finish == /\ running /\ read # None /\ readFresh
          /\ phase[Key(read)] \in {"observed","review"}
          /\ disposition' = [disposition EXCEPT ![read] = IF phase[Key(read)] = "observed" THEN "linked" ELSE "blocked"]
          /\ read' = None
          /\ UNCHANGED <<cursor,stored,fetched,wake,running,paused,authority,readFresh,phase,effects,faults>>
Crash == /\ running /\ Fault /\ Spend
         /\ running' = FALSE /\ fetched' = {} /\ wake' = FALSE
         /\ read' = IF Mutation = "stale" THEN read ELSE None
         /\ readFresh' = IF Mutation = "stale" /\ read # None THEN FALSE ELSE TRUE
         /\ phase' = [k \in Keys |-> IF phase[k] \in {"calling","executed"} THEN "unknown" ELSE phase[k]]
         /\ UNCHANGED <<cursor,stored,paused,authority,disposition,effects>>
Restart == /\ ~running /\ running' = TRUE
           /\ UNCHANGED <<cursor,stored,fetched,wake,paused,authority,read,readFresh,disposition,phase,effects,faults>>
Policy == /\ Fault /\ Spend
          /\ paused' \in BOOLEAN /\ authority' \in BOOLEAN
          /\ <<paused',authority'>> # <<paused,authority>>
          /\ UNCHANGED <<cursor,stored,fetched,wake,running,read,readFresh,disposition,phase,effects>>
Next == (\E s \in Sources : Fetch(s) \/ Commit(s) \/ Rollback(s))
        \/ Ring \/ Drop \/ (\E e \in Events : Scan(e)) \/ DecideLocal \/ Intent \/ Finish
        \/ (\E k \in Keys : Send(k) \/ HostEffect(k) \/ Reply(k) \/ Lost(k) \/ LateEffect(k) \/ Reconcile(k))
        \/ Crash \/ Restart \/ Policy
Spec == Init /\ [][Next]_vars
TypeOK == /\ cursor \in [Sources -> 0..2] /\ stored \subseteq Events /\ fetched \subseteq Sources
          /\ wake \in BOOLEAN /\ running \in BOOLEAN /\ paused \in BOOLEAN /\ authority \in BOOLEAN
          /\ read \in Events \cup {None} /\ readFresh \in BOOLEAN
          /\ disposition \in [Events -> {"pending","local","linked","blocked"}]
          /\ phase \in [Keys -> {"none","intent","calling","executed","unknown","observed","review"}]
          /\ effects \in [Keys -> 0..2] /\ faults \in 0..FaultBudget
AcceptedDurable == \A s \in Sources : \A n \in 1..cursor[s] : Page(s,n) \in stored
Evidence == \A e \in Events : disposition[e] # "pending" =>
                 e \in stored /\ (disposition[e] = "linked" => effects[Key(e)] = 1 /\ phase[Key(e)] = "observed")
UniqueCreate == \A k \in Keys : effects[k] <= 1
DispatchAuthorized == [][(\E k \in Keys : phase[k] = "intent" /\ phase'[k] = "calling") => CanDispatch]_vars
FreshIntent == [][(\E k \in Keys : phase[k] = "none" /\ phase'[k] = "intent") => readFresh]_vars
FairSpec == Spec /\ WF_vars(Restart) /\ WF_vars(Intent) /\ WF_vars(Finish) /\ WF_vars(DecideLocal)
            /\ (\A e \in Events : SF_vars(Scan(e)))
            /\ (\A k \in Keys : WF_vars(Send(k)) /\ WF_vars(HostEffect(k)) /\ WF_vars(Reply(k)) /\ WF_vars(Reconcile(k)))
Progress == (<>[]CanDispatch) => (\A e \in Events : (e \in stored) ~> (disposition[e] # "pending"))
=============================================================================
