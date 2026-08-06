import { type EmailSender } from "@wasp.sh/spec";

export const emailSender: EmailSender = {
  // Wasp intentionally rejects production builds that use the Dummy provider.
  // Local E2E uses SKIP_EMAIL_VERIFICATION_IN_DEV=true, while deployed
  // environments must provide SENDGRID_API_KEY and a verified sender address.
  provider: "SendGrid",
  defaultFrom: {
    name: "Open SaaS App",
    // When using a real provider, e.g. SendGrid, you must use the same email address that you configured your account to send out emails with!
    email: "me@example.com",
  },
};
