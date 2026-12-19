-- Prevent answer leakage: students may read questions but NOT correct_option/explanation
-- via the anon/authenticated PostgREST API. The FastAPI backend uses the service role
-- key, which bypasses these grants, so scoring/results still work server-side.
revoke select on public.mock_test_questions from authenticated;
grant select (id, test_id, question_bank_id, generated_question_id, question_text, options, marks, order_index)
  on public.mock_test_questions to authenticated;
