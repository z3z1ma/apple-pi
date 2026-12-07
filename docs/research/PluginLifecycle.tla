---- MODULE PluginLifecycle ----
EXTENDS Integers, FiniteSets

CONSTANTS Peers, Messages

VARIABLES phase, inbox, active, sent, done, dropped, shutdown
vars == <<phase, inbox, active, sent, done, dropped, shutdown>>

Phases == {"idle", "running", "stopping", "stopped"}

Init ==
  /\ phase = [p \in Peers |-> "idle"]
  /\ inbox = [p \in Peers |-> {}]
  /\ active = [p \in Peers |-> {}]
  /\ sent = {}
  /\ done = {}
  /\ dropped = {}
  /\ shutdown = FALSE

\* Admission of one as-yet-unused message between two live peers.
\* A message id is sent at most once; this bounds the finite model.
Send(p, m, q) ==
  /\ ~shutdown
  /\ p # q
  /\ phase[p] \in {"idle", "running"}
  /\ phase[q] \in {"idle", "running"}
  /\ m \notin sent
  /\ sent' = sent \union {m}
  /\ inbox' = [inbox EXCEPT ![q] = @ \union {m}]
  /\ UNCHANGED <<phase, active, done, dropped, shutdown>>

\* Starting a run and removing its wake from the inbox are atomic.
Start(p, m) ==
  /\ ~shutdown
  /\ phase[p] = "idle"
  /\ m \in inbox[p]
  /\ phase' = [phase EXCEPT ![p] = "running"]
  /\ active' = [active EXCEPT ![p] = @ \union {m}]
  /\ inbox' = [inbox EXCEPT ![p] = @ \ {m}]
  /\ UNCHANGED <<sent, done, dropped, shutdown>>

Finish(p) ==
  /\ phase[p] = "running"
  /\ done' = done \union active[p]
  /\ active' = [active EXCEPT ![p] = {}]
  /\ phase' = [phase EXCEPT ![p] = "idle"]
  /\ UNCHANGED <<inbox, sent, dropped, shutdown>>

RequestStop(p) ==
  /\ phase[p] \in {"idle", "running"}
  /\ phase' = [phase EXCEPT ![p] = "stopping"]
  /\ UNCHANGED <<inbox, active, sent, done, dropped, shutdown>>

RequestShutdown ==
  /\ ~shutdown
  /\ shutdown' = TRUE
  /\ phase' = [p \in Peers |-> IF phase[p] = "stopped" THEN "stopped" ELSE "stopping"]
  /\ UNCHANGED <<inbox, active, sent, done, dropped>>

\* Stop represents cancellation AND the run's settlement/join. It must not
\* occur merely because cancellation was requested. Queued and interrupted
\* work is explicitly accounted for as dropped.
Stop(p) ==
  /\ phase[p] = "stopping"
  /\ phase' = [phase EXCEPT ![p] = "stopped"]
  /\ dropped' = dropped \union inbox[p] \union active[p]
  /\ inbox' = [inbox EXCEPT ![p] = {}]
  /\ active' = [active EXCEPT ![p] = {}]
  /\ UNCHANGED <<sent, done, shutdown>>

Next ==
  \/ \E p, q \in Peers, m \in Messages: Send(p, m, q)
  \/ \E p \in Peers, m \in Messages: Start(p, m)
  \/ \E p \in Peers: Finish(p)
  \/ \E p \in Peers: RequestStop(p)
  \/ RequestShutdown
  \/ \E p \in Peers: Stop(p)

TypeOK ==
  /\ phase \in [Peers -> Phases]
  /\ inbox \in [Peers -> SUBSET Messages]
  /\ active \in [Peers -> SUBSET Messages]
  /\ sent \subseteq Messages
  /\ done \subseteq Messages
  /\ dropped \subseteq Messages
  /\ shutdown \in BOOLEAN

\* Active runs are represented separately; only Start may add one.
OneActiveRun ==
  \A p \in Peers:
    /\ Cardinality(active[p]) <= 1
    /\ phase[p] = "running" => active[p] # {}
    /\ phase[p] \in {"idle", "stopped"} => active[p] = {}

InInboxes == UNION {inbox[p] : p \in Peers}
ActiveMessages == UNION {active[p] : p \in Peers}

\* Every admitted id is in exactly one place: one inbox, one active slot,
\* done, or dropped. Ids not yet admitted are in none of them.
MessageConservation ==
  /\ sent = InInboxes \union ActiveMessages \union done \union dropped
  /\ \A p, q \in Peers: p # q => inbox[p] \cap inbox[q] = {}
  /\ \A p, q \in Peers:
       p # q => active[p] \cap active[q] = {}
  /\ InInboxes \cap ActiveMessages = {}
  /\ InInboxes \cap done = {}
  /\ InInboxes \cap dropped = {}
  /\ ActiveMessages \cap done = {}
  /\ ActiveMessages \cap dropped = {}
  /\ done \cap dropped = {}

StoppedEmpty ==
  \A p \in Peers:
    phase[p] = "stopped" => inbox[p] = {} /\ active[p] = {}

PendingWake(p) == ~shutdown /\ phase[p] = "idle" /\ inbox[p] # {}
AllStopped ==
  \A p \in Peers:
    phase[p] = "stopped" /\ inbox[p] = {} /\ active[p] = {}

\* An idle peer with a queued wake either runs or begins stopping.
NoLostWake ==
  \A p \in Peers: PendingWake(p) ~> (phase[p] # "idle")

\* Every admitted message is eventually executed or explicitly dropped.
MessageEventuallyResolved ==
  \A m \in Messages: (m \in sent) ~> (m \in done \union dropped)

StopQuiescence ==
  \A p \in Peers: (phase[p] = "stopping") ~> (phase[p] = "stopped")

ShutdownQuiescence == shutdown ~> AllStopped
ClosedAdmission ==
  shutdown => \A p \in Peers: phase[p] \in {"stopping", "stopped"}

Fairness ==
  \A p \in Peers:
    /\ \A m \in Messages: WF_vars(Start(p, m))
    /\ WF_vars(Finish(p))
    /\ WF_vars(Stop(p))

Spec == Init /\ [][Next]_vars /\ Fairness
====
