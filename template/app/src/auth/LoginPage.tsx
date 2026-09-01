import { Eye, EyeOff, Loader2, LockKeyhole, Mail } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { login } from "wasp/client/auth";
import { Link as WaspRouterLink, routes } from "wasp/client/router";
import { AuthPageLayout } from "./AuthPageLayout";
import { useRedirectIfLoggedIn } from "./hooks/useRedirectIfLoggedIn";

const localDemoEmail = "admin@example.com";
const localDemoPassword = "Interview-CMS-2026!";

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTo = safeInternalPath(searchParams.get("next"));
  const hasLocalDemoCredentials = import.meta.env.DEV;
  const [email, setEmail] = useState(
    hasLocalDemoCredentials ? localDemoEmail : "",
  );
  const [password, setPassword] = useState(
    hasLocalDemoCredentials ? localDemoPassword : "",
  );
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useRedirectIfLoggedIn(redirectTo);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      await login({ email: email.trim(), password });
      navigate(redirectTo, { replace: true });
    } catch (loginError) {
      setError(readableError(loginError));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthPageLayout>
      <div className="pt-8 text-gray-900">
        <div className="mb-7">
          <p className="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-amber-600">
            Editorial workspace
          </p>
          <h1 className="text-3xl font-bold tracking-tight">Welcome back</h1>
          <p className="mt-2 text-sm leading-6 text-gray-500">
            Sign in to review SEO checks and publish stories.
          </p>
        </div>

        {hasLocalDemoCredentials && (
          <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950">
            <strong className="block font-bold">Local demo account</strong>
            <span>{localDemoEmail}</span>
            <span className="mx-1 text-amber-400">/</span>
            <span>{localDemoPassword}</span>
          </div>
        )}

        <form className="space-y-5" onSubmit={handleSubmit}>
          <label className="block">
            <span className="mb-2 block text-sm font-semibold">Email</span>
            <span className="relative block">
              <Mail
                className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                size={17}
              />
              <input
                className="h-11 w-full rounded-lg border border-gray-300 bg-white pl-10 pr-3 text-sm outline-none transition focus:border-gray-900 focus:ring-2 focus:ring-gray-900/10"
                type="email"
                name="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </span>
          </label>

          <label className="block">
            <span className="mb-2 block text-sm font-semibold">Password</span>
            <span className="relative block">
              <LockKeyhole
                className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                size={17}
              />
              <input
                className="h-11 w-full rounded-lg border border-gray-300 bg-white pl-10 pr-11 text-sm outline-none transition focus:border-gray-900 focus:ring-2 focus:ring-gray-900/10"
                type={showPassword ? "text" : "password"}
                name="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
              <button
                type="button"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 transition hover:text-gray-900"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </span>
          </label>

          {error && (
            <p
              className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700"
              role="alert"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="flex h-11 w-full items-center justify-center rounded-lg bg-gray-950 px-4 text-sm font-bold text-white transition hover:bg-gray-800 disabled:cursor-wait disabled:opacity-60"
          >
            {isSubmitting && (
              <Loader2 className="mr-2 animate-spin" size={17} />
            )}
            {isSubmitting ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <div className="mt-6 flex flex-wrap justify-between gap-3 border-t border-gray-200 pt-5 text-xs font-medium text-gray-600">
          <WaspRouterLink
            to={routes.SignupRoute.to}
            className="hover:underline"
          >
            Create account
          </WaspRouterLink>
          <WaspRouterLink
            to={routes.RequestPasswordResetRoute.to}
            className="hover:underline"
          >
            Forgot password?
          </WaspRouterLink>
        </div>
      </div>
    </AuthPageLayout>
  );
}

function safeInternalPath(next: string | null) {
  if (next?.startsWith("/") && !next.startsWith("//")) return next;
  return routes.DemoAppRoute.to;
}

function readableError(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  return "We couldn't sign you in. Check the account details and try again.";
}
