------------------------- MODULE booking_concurrency -------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Players, Cap, MaxAttempts, Covered
ASSUME /\ Players # {}
       /\ Covered \subseteq Players
       /\ Cap \in Nat \ {0}
       /\ MaxAttempts \in Nat \ {0}

\* Each attempt is a separate database signup row. A Checkout still names its
\* original row after the same player makes a new booking.
Attempts == Players \X (1..MaxAttempts)
States == {"unused", "pending", "lapsed", "confirmed", "waitlist", "expired", "canceled"}
Live == {"pending", "confirmed"}
Active == Live \cup {"lapsed", "waitlist"}
PaymentStates == {"unopened", "open", "accepted", "refused"}

VARIABLES status, waitOrder, payment, closed
vars == <<status, waitOrder, payment, closed>>

Count(s) == Cardinality({a \in Attempts : s[a] \in Live})
Waiting(q) == {q[i] : i \in 1..Len(q)}
PlayerState(a) == IF a[1] \in Covered THEN "confirmed" ELSE "pending"
OnlyActive(a, s) ==
  \A b \in Attempts : (b # a /\ b[1] = a[1]) => s[b] \notin Active
Lapsed == {a \in Attempts : status[a] = "lapsed"}

\* Drain available places in FIFO order within the practice transaction.
RECURSIVE Promote(_, _)
Promote(s, q) ==
  IF Len(q) = 0 \/ Count(s) = Cap THEN [status |-> s, queue |-> q]
  ELSE LET a == Head(q)
       IN Promote([s EXCEPT ![a] = PlayerState(a)], Tail(q))

Sweep ==
  IF Lapsed = {} THEN [status |-> status, queue |-> waitOrder]
  ELSE LET s == [a \in Attempts |-> IF a \in Lapsed THEN "expired" ELSE status[a]]
       IN Promote(s, waitOrder)

Init ==
  /\ status = [a \in Attempts |-> "unused"]
  /\ waitOrder = << >>
  /\ payment = [a \in Attempts |-> "unopened"]
  /\ closed = FALSE

Claim(a) ==
  /\ ~closed
  /\ status[a] = "unused"
  /\ \A i \in 1..(a[2] - 1) : status[<<a[1], i>>] # "unused"
  /\ LET after == Sweep
     IN /\ OnlyActive(a, after.status)
        /\ IF Count(after.status) < Cap
           THEN /\ status' = [after.status EXCEPT ![a] = PlayerState(a)]
                /\ waitOrder' = after.queue
           ELSE /\ status' = [after.status EXCEPT ![a] = "waitlist"]
                /\ waitOrder' = Append(after.queue, a)
  /\ UNCHANGED <<payment, closed>>

\* Time can pass before a worker takes the practice lock.
Lapse(a) ==
  /\ status[a] = "pending"
  /\ status' = [status EXCEPT ![a] = "lapsed"]
  /\ UNCHANGED <<waitOrder, payment, closed>>

ExpireHolds ==
  /\ Lapsed # {}
  /\ LET after == Sweep
     IN /\ status' = after.status
        /\ waitOrder' = after.queue
  /\ UNCHANGED <<payment, closed>>

OpenCheckout(a) ==
  /\ status[a] = "pending"
  /\ payment[a] = "unopened"
  /\ payment' = [payment EXCEPT ![a] = "open"]
  /\ UNCHANGED <<status, waitOrder, closed>>

\* A repeat delivery of an already decided Checkout leaves the model unchanged.
\* "accepted" records the initial decision. It is not the Stripe refund balance.
ConfirmPaid(a) ==
  /\ payment[a] = "open"
  /\ LET late == status[a] \in {"lapsed", "expired"} /\ OnlyActive(a, status)
         accept == ~closed /\
                   (status[a] = "pending" \/ (late /\ Len(waitOrder) = 0 /\ Count(status) < Cap))
         released == IF status[a] = "lapsed" THEN [status EXCEPT ![a] = "expired"] ELSE status
         after == IF late /\ Len(waitOrder) > 0 THEN Promote(released, waitOrder)
                  ELSE [status |-> IF late THEN released ELSE status, queue |-> waitOrder]
     IN /\ status' = IF accept THEN [after.status EXCEPT ![a] = "confirmed"] ELSE after.status
        /\ waitOrder' = after.queue
        /\ payment' = [payment EXCEPT ![a] = IF accept THEN "accepted" ELSE "refused"]
  /\ UNCHANGED closed

Cancel(a) ==
  /\ status[a] \in Active
  /\ LET after == Promote([status EXCEPT ![a] = "canceled"], SelectSeq(waitOrder, LAMBDA b: b # a))
     IN /\ status' = after.status
        /\ waitOrder' = after.queue
  /\ UNCHANGED <<payment, closed>>

ClosePractice ==
  /\ ~closed
  /\ closed' = TRUE
  /\ status' = [a \in Attempts |-> IF status[a] \in Active THEN "canceled" ELSE status[a]]
  /\ waitOrder' = << >>
  /\ UNCHANGED payment

Next ==
  \/ ExpireHolds
  \/ ClosePractice
  \/ \E a \in Attempts : Claim(a) \/ Lapse(a) \/ OpenCheckout(a) \/ ConfirmPaid(a) \/ Cancel(a)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ status \in [Attempts -> States]
  /\ payment \in [Attempts -> PaymentStates]
  /\ waitOrder \in Seq(Attempts)
  /\ closed \in BOOLEAN

NoOverbook == Count(status) <= Cap
OneActivePerPlayer == \A a \in Attempts : status[a] \in Active => OnlyActive(a, status)
QueueMatchesWaiting ==
  /\ Waiting(waitOrder) = {a \in Attempts : status[a] = "waitlist"}
  /\ Len(waitOrder) = Cardinality(Waiting(waitOrder))
NoIdleSpotAfterSweep == Lapsed = {} /\ Len(waitOrder) > 0 => Count(status) = Cap
NoBookingAfterClosure == closed => \A a \in Attempts : status[a] \notin Active
AcceptedPaymentHasBooking ==
  \A a \in Attempts : payment[a] = "accepted" => status[a] \in {"confirmed", "canceled"}

QueuePriority ==
  [][\A a \in Attempts :
    /\ (status[a] = "unused" /\ status'[a] \in Live =>
          \A b \in Waiting(waitOrder) : status'[b] # "waitlist")
    /\ (status[a] \in {"expired", "lapsed"} /\ payment'[a] = "accepted" => Len(waitOrder) = 0)
  ]_vars

PromotionsAreFIFO ==
  [][\A i, j \in 1..Len(waitOrder) :
    (i < j /\ status'[waitOrder[j]] \in Live) => status'[waitOrder[i]] # "waitlist"
  ]_vars

FinalPaymentDecision ==
  [][\A a \in Attempts :
    payment[a] \in {"accepted", "refused"} => payment'[a] = payment[a]
  ]_vars

NoRevivingCanceled ==
  [][\A a \in Attempts : status[a] = "canceled" => status'[a] = "canceled"]_vars
=============================================================================
