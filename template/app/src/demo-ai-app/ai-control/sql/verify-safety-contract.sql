-- Fail closed when the repeatable AI-control safety installer did not install
-- every required CHECK on the expected relation, or validation is incomplete.
DO $$
DECLARE
  invalid_contracts text;
BEGIN
  WITH required("name", "relation") AS (
    VALUES
      ('User_credits_nonnegative', '"User"'::regclass),
      ('AiInvocation_state_shape', '"AiInvocation"'::regclass),
      ('AiInvocation_credit_shape', '"AiInvocation"'::regclass),
      ('AiInvocation_bounds', '"AiInvocation"'::regclass),
      ('AiInvocationAttempt_shape', '"AiInvocationAttempt"'::regclass),
      ('AiAttemptSuppressionBucket_shape', '"AiAttemptSuppressionBucket"'::regclass)
  )
  SELECT string_agg(required."name", ', ' ORDER BY required."name")
  INTO invalid_contracts
  FROM required
  LEFT JOIN pg_constraint AS constraint_row
    ON constraint_row.conname = required."name"
   AND constraint_row.conrelid = required."relation"
   AND constraint_row.contype = 'c'
   AND constraint_row.convalidated = TRUE
  WHERE constraint_row.oid IS NULL;

  IF invalid_contracts IS NOT NULL THEN
    RAISE EXCEPTION
      'AI-control safety contract missing or unvalidated: %',
      invalid_contracts;
  END IF;
END
$$;
