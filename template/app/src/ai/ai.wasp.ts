import { query, type Spec } from "@wasp.sh/spec";

import { getAiCreditStatus } from "./operations" with { type: "ref" };

export const aiSpec: Spec = [
  query(getAiCreditStatus, {
    entities: ["User", "AiCreditAccount", "AiUsage"],
  }),
];
