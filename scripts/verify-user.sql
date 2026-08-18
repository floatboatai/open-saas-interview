UPDATE "AuthIdentity"
SET "providerData" = jsonb_set("providerData"::jsonb, '{isEmailVerified}', 'true')::text
WHERE "providerUserId" = 'maoshensun25@gmail.com';

SELECT "providerUserId", "providerData"::jsonb -> 'isEmailVerified' AS verified
FROM "AuthIdentity";
