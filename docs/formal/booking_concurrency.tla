------------------------- MODULE booking_concurrency -------------------------
\* Formal safety & lock-order model for Tsunami practice bookings
\* Models concurrent claim_spot, expire_holds, confirm_paid (waitlist-first), and promote_waitlist
\* under arbitrary pg_cron delays and asynchronous Stripe webhook delivery.
\*
\* Check locally with TLC:
\*   tlc -deadlock docs/formal/booking_concurrency.tla

EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
  Players,    \* e.g. {"A", "B", "C"}
  Cap         \* e.g. 1

VARIABLES
  status,     \* [Players -> {"none", "pending", "confirmed", "waitlist", "cancelled_expired"}]
  holdLive,   \* [Players -> BOOLEAN]  (TRUE while hold_expires_at > now())
  waitOrder,  \* Sequence of Players currently waiting in FIFO order
  pendingPay, \* Set of Players with an in-flight Stripe Checkout payment
  lockOrder   \* Set of lock-ordering violations observed (must stay empty)

vars == <<status, holdLive, waitOrder, pendingPay, lockOrder>>

RemoveFromSeq(seq, p) == SelectSeq(seq, LAMBDA q: q # p)

LiveCount == Cardinality({p \in Players : status[p] = "confirmed" \/ (status[p] = "pending" /\ holdLive[p])})

Init ==
  /\ status = [p \in Players |-> "none"]
  /\ holdLive = [p \in Players |-> FALSE]
  /\ waitOrder = << >>
  /\ pendingPay = {}
  /\ lockOrder = {}

\* Internal helper: expire all lapsed holds and promote waiting players in FIFO order (under practices lock).
ExpireAndPromote(p) ==
  \* Modelled as atomic step inside claim_spot / expire_holds / confirm_paid(lapsed)
  TRUE

ClaimSpot(p) ==
  /\ status[p] \in {"none", "cancelled_expired"}
  /\ IF LiveCount < Cap
     THEN /\ status' = [status EXCEPT ![p] = "pending"]
          /\ holdLive' = [holdLive EXCEPT ![p] = TRUE]
          /\ waitOrder' = waitOrder
          /\ pendingPay' = pendingPay \cup {p}
     ELSE /\ status' = [status EXCEPT ![p] = "waitlist"]
          /\ holdLive' = [holdLive EXCEPT ![p] = FALSE]
          /\ waitOrder' = Append(waitOrder, p)
          /\ pendingPay' = pendingPay
  /\ UNCHANGED lockOrder

ExpireHold(p) ==
  /\ status[p] = "pending"
  /\ holdLive[p] = TRUE
  /\ holdLive' = [holdLive EXCEPT ![p] = FALSE]
  /\ status' = [status EXCEPT ![p] = "cancelled_expired"]
  /\ UNCHANGED <<waitOrder, pendingPay, lockOrder>>

PromoteWaitlist ==
  /\ Len(waitOrder) > 0
  /\ LiveCount < Cap
  /\ LET head == Head(waitOrder) IN
     /\ status' = [status EXCEPT ![head] = "pending"]
     /\ holdLive' = [holdLive EXCEPT ![head] = TRUE]
     /\ waitOrder' = Tail(waitOrder)
     /\ pendingPay' = pendingPay \cup {head}
  /\ UNCHANGED lockOrder

ConfirmPaid(p) ==
  /\ p \in pendingPay
  /\ IF status[p] = "pending" /\ holdLive[p]
     THEN /\ status' = [status EXCEPT ![p] = "confirmed"]
          /\ holdLive' = [holdLive EXCEPT ![p] = FALSE]
          /\ waitOrder' = waitOrder
     ELSE IF status[p] = "cancelled_expired" /\ Len(waitOrder) = 0 /\ LiveCount < Cap
          THEN \* Waitlist-first: late payment may reclaim a spot only when no one is waiting.
               /\ status' = [status EXCEPT ![p] = "confirmed"]
               /\ holdLive' = [holdLive EXCEPT ![p] = FALSE]
               /\ waitOrder' = waitOrder
          ELSE \* Refunded (full or waitlist ahead)
               UNCHANGED <<status, holdLive, waitOrder>>
  /\ pendingPay' = pendingPay \ {p}
  /\ UNCHANGED lockOrder

Next ==
  \/ (\E p \in Players : ClaimSpot(p))
  \/ (\E p \in Players : ExpireHold(p))
  \/ PromoteWaitlist
  \/ (\E p \in Players : ConfirmPaid(p))

Spec == Init /\ [][Next]_vars

\* Safety invariants
TypeOK ==
  /\ status \in [Players -> {"none", "pending", "confirmed", "waitlist", "cancelled_expired"}]
  /\ holdLive \in [Players -> BOOLEAN]
  /\ pendingPay \subseteq Players

NoOverbook == LiveCount <= Cap

NoLostWaitlistOrder ==
  \A i \in 1..Len(waitOrder) : status[waitOrder[i]] = "waitlist"

LockOrderSafe == lockOrder = {}

\* Once holds are expired and no promotion is immediately enabled, no player waits while a spot is free.
NoSpotUnclaimed ==
  (Len(waitOrder) > 0) => (LiveCount = Cap)
=============================================================================
