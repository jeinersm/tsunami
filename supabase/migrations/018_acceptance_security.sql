-- Players must record agreement acceptance through accept_agreement(), which writes the current versioned record.
-- The legacy timestamp is retained for compatibility but is not itself an authorized consent mechanism.
revoke update (code_of_conduct_at) on public.profiles from authenticated;
