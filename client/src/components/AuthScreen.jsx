import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  CalendarDays,
  Eye,
  EyeOff,
  Github,
  LockKeyhole,
  Mail,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { authApi } from "../lib/api.js";
import PasswordRecoveryScreen from "./PasswordRecoveryScreen.jsx";

function GoogleIcon() {
  return (
    <svg className="provider-google-glyph" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.1v5h6.6c3.9-3.6 6.1-8.7 6.1-14.8Z" />
      <path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.8l-6.6-5c-1.8 1.2-4.1 1.9-6.9 1.9-5.3 0-9.8-3.6-11.4-8.4H5.8v5.2A20.4 20.4 0 0 0 24 44Z" />
      <path fill="#FBBC05" d="M12.6 27.7a12.3 12.3 0 0 1 0-7.4v-5.2H5.8a20.1 20.1 0 0 0 0 17.8l6.8-5.2Z" />
      <path fill="#EA4335" d="M24 11.9c3 0 5.7 1 7.8 3.1l5.8-5.8C34.1 5.9 29.5 4 24 4A20.4 20.4 0 0 0 5.8 15.1l6.8 5.2c1.6-4.8 6.1-8.4 11.4-8.4Z" />
    </svg>
  );
}

function DiscordIcon() {
  return (
    <svg className="provider-discord-glyph" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M19.7 5.1a18.2 18.2 0 0 0-4.5-1.4l-.6 1.2a16.7 16.7 0 0 0-5.1 0l-.6-1.2a18.1 18.1 0 0 0-4.5 1.4C1.6 9.3.8 13.4 1.2 17.5a18.4 18.4 0 0 0 5.6 2.8l1.2-2a11.8 11.8 0 0 1-1.9-.9l.5-.4c3.6 1.7 7.5 1.7 11 0l.6.4c-.6.4-1.3.7-2 .9l1.2 2a18.4 18.4 0 0 0 5.6-2.8c.5-4.8-.8-8.8-3.3-12.4ZM8.8 14.9c-1.1 0-2-1-2-2.2s.9-2.2 2-2.2 2 1 2 2.2-.9 2.2-2 2.2Zm6.4 0c-1.1 0-2-1-2-2.2s.9-2.2 2-2.2 2 1 2 2.2-.9 2.2-2 2.2Z" />
    </svg>
  );
}

const providers = [
  { id: "google", label: "Google", icon: GoogleIcon },
  { id: "github", label: "GitHub", icon: Github },
  { id: "discord", label: "Discord", icon: DiscordIcon }
];

function getEmailError(value) {
  const email = value.trim();
  if (!email) return "Enter your email address.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Enter a valid email address.";
  return "";
}

function friendlyOAuthError(value) {
  const message = typeof value === "string" ? value.trim() : "";
  const code = message.toLowerCase();
  if (code.includes("org_internal")) {
    return "Google currently restricts this app to one Workspace organization. The CampusForge administrator must set Google Auth Platform → Audience → User type to External for personal Gmail and other organizations.";
  }
  if (code.includes("access_denied")) {
    return "Google sign-in was cancelled. Try again or choose another sign-in provider.";
  }
  if (code.includes("redirect_uri_mismatch")) {
    return "Google rejected the callback URL. The CampusForge administrator must register the exact API callback URL in the Google OAuth client.";
  }
  return message || "Authentication failed. Please try again.";
}

export default function AuthScreen({ onAuthenticated, onTryDemo }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyProvider, setBusyProvider] = useState("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [providerAvailability, setProviderAvailability] = useState(null);
  const providersLoading = providerAvailability === null;

  useEffect(() => {
    let cancelled = false;
    authApi.oauthProviders()
      .then((availability) => {
        if (cancelled) return;
        setProviderAvailability({
          google: availability?.google === true,
          github: availability?.github === true,
          discord: availability?.discord === true
        });
      })
      .catch(() => {
        if (!cancelled) {
          setProviderAvailability({ google: false, github: false, discord: false });
        }
      });
    return () => { cancelled = true; };
  }, []);

  const location = useLocation();
  const navigate = useNavigate();
  const isRegister = location.pathname === "/signup";

  useEffect(() => {
    if (["/forgot-password", "/reset-password"].includes(location.pathname)) return;

    const query = new URLSearchParams(location.search);
    const hasOAuthError = query.has("oauth_error");
    const oauthError = query.get("oauth_error");
    if (hasOAuthError) {
      query.delete("oauth_error");
      setError(friendlyOAuthError(oauthError));
    }

    const nextPath = isRegister ? "/signup" : "/login";
    const nextSearch = query.toString();
    const nextHash = location.hash.includes("oauth_token=") ? "" : location.hash;
    const nextUrl = nextPath + (nextSearch ? "?" + nextSearch : "") + nextHash;
    const currentUrl = location.pathname + location.search + location.hash;

    if (nextUrl !== currentUrl) {
      navigate(nextUrl, { replace: true });
    }
  }, [isRegister, location.hash, location.pathname, location.search, navigate]);

  async function submit(event) {
    event.preventDefault();
    setError("");

    const nextFieldErrors = {
      email: getEmailError(email),
      password: password ? "" : "Enter your password."
    };
    setFieldErrors(nextFieldErrors);
    if (Object.values(nextFieldErrors).some(Boolean)) return;

    setBusy(true);
    try {
      await authApi.login({ email: email.trim(), password });
      onAuthenticated();
    } catch (requestError) {
      if (requestError.message === "Invalid email or password") {
        setError("Invalid email or password. New CampusForge accounts use verified Google, GitHub, or Discord sign-in. If you created this account with a provider, choose that same provider below.");
      } else {
        setError(requestError.message || "Unable to sign in. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  function handleEmailBlur() {
    setFieldErrors((current) => ({ ...current, email: getEmailError(email) }));
  }

  function handlePasswordBlur() {
    setFieldErrors((current) => ({ ...current, password: password ? "" : "Enter your password." }));
  }

  function updateEmail(value) {
    setEmail(value);
    setFieldErrors((current) => ({ ...current, email: "" }));
    setError("");
  }

  function updatePassword(value) {
    setPassword(value);
    setFieldErrors((current) => ({ ...current, password: "" }));
    setError("");
  }

  function startOAuth(provider) {
    setError("");

    setBusyProvider(provider);
    window.location.assign(authApi.oauthStartUrl(provider));
  }

  function switchMode() {
    navigate(isRegister ? "/login" : "/signup");
    setError("");
    setFieldErrors({});

    setPassword("");
  }

  if (location.pathname === "/forgot-password" || location.pathname === "/reset-password") {
    return <PasswordRecoveryScreen />;
  }

  return (
    <main className="auth-screen auth-screen-story">
      {import.meta.env.VITE_CAMPUSFORGE_ENVIRONMENT === "preview" && (
        <div
          role="status"
          style={{
            background: "#f3f4f6",
            border: "1px solid #d1d5db",
            borderRadius: 8,
            color: "#374151",
            fontSize: 11,
            fontWeight: 700,
            left: "50%",
            letterSpacing: "0.06em",
            padding: "6px 10px",
            position: "fixed",
            top: 10,
            transform: "translateX(-50%)",
            zIndex: 1000,
            whiteSpace: "nowrap"
          }}
        >
          Preview environment · Test data only
        </div>
      )}

      <div className="auth-story-layout">
        <aside className="auth-story-panel" aria-label="CampusForge Teams workspace overview">
          <div className="auth-story-kicker">
            <span className="auth-story-kicker-dot" />
            CAMPUSFORGE TEAMS · ONE SHARED WORKSPACE
          </div>

          <div className="auth-story-copy">
            <p className="auth-story-eyebrow">PLAN TOGETHER. MOVE FORWARD.</p>
            <h2>Make every team effort count.</h2>
            <p className="auth-story-description">
              Bring tasks, deadlines, milestones and conversations together,
              so your team can spend less time coordinating and more time doing.
            </p>

            <div className="auth-story-benefits">
              <div className="auth-story-benefit">
                <span className="auth-story-benefit-icon"><CalendarDays size={18} /></span>
                <span>
                  <strong>Stay ahead of deadlines</strong>
                  <small>Keep key dates and milestones visible.</small>
                </span>
              </div>
              <div className="auth-story-benefit">
                <span className="auth-story-benefit-icon"><MessageCircle size={18} /></span>
                <span>
                  <strong>Keep conversations connected</strong>
                  <small>Give every project a shared place to discuss.</small>
                </span>
              </div>
              <div className="auth-story-benefit">
                <span className="auth-story-benefit-icon"><Users size={18} /></span>
                <span>
                  <strong>See progress as a team</strong>
                  <small>Make ownership and next steps easier to follow.</small>
                </span>
              </div>
            </div>
          </div>

          <div className="auth-story-footer">
            <span className="auth-story-footer-mark"><img src="/campusforge-mark.svg" alt="" /></span>
            <span>Organized work. Stronger teamwork.</span>
            <span className="auth-story-footer-spark" aria-hidden="true"><Sparkles size={17} /></span>
          </div>
          <div className="auth-story-orbit auth-story-orbit-one" aria-hidden="true" />
          <div className="auth-story-orbit auth-story-orbit-two" aria-hidden="true" />
        </aside>

        <section className="auth-card auth-card-story">
          <a className="brand auth-brand" href="/" aria-label="CampusForge Teams home">
            <span className="brand-mark"><img src="/campusforge-mark.svg" alt="" /></span>
            <span className="brand-name">CampusForge<small>TEAMS WORKSPACE</small></span>
          </a>

          <div className="auth-intro">
            <p className="eyebrow">{isRegister ? "CREATE YOUR ACCOUNT" : "SECURE WORKSPACE ACCESS"}</p>
            <h1>{isRegister ? "Your team starts here." : "Welcome back."}</h1>
            <p>{isRegister
              ? "Use a verified Google, GitHub, or Discord identity to create your CampusForge account."
              : "Sign in to pick up where your team left off."}</p>
          </div>

          {!isRegister && (
            <form className="auth-form" onSubmit={submit} noValidate>
              <div className="field-group">
                <label htmlFor="auth-email">Email address</label>
                <span className="auth-input-wrap">
                  <Mail size={17} aria-hidden="true" />
                  <input
                    id="auth-email"
                    className="outline-none focus:outline-none focus-visible:outline-none"
                    type="email"
                    value={email}
                    onChange={(event) => updateEmail(event.target.value)}
                    onBlur={handleEmailBlur}
                    placeholder="you@example.com"
                    autoComplete="email"
                    aria-invalid={Boolean(fieldErrors.email)}
                    aria-describedby={fieldErrors.email ? "auth-email-error" : undefined}
                    required
                  />
                </span>
                <p className="auth-field-error" id="auth-email-error" role="alert" aria-live="polite">{fieldErrors.email || "\u00a0"}</p>
              </div>
              <div className="field-group">
                <div className="auth-field-heading">
                  <label htmlFor="auth-password">Password</label>
                  <button
                    className="auth-forgot-link"
                    type="button"
                    onClick={() => { setError(""); navigate("/forgot-password"); }}
                  >
                    Forgot password?
                  </button>
                </div>
                <span className="auth-input-wrap">
                  <LockKeyhole size={17} aria-hidden="true" />
                  <input
                    id="auth-password"
                    className="outline-none focus:outline-none focus-visible:outline-none"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(event) => updatePassword(event.target.value)}
                    onBlur={handlePasswordBlur}
                    placeholder="Enter your password"
                    autoComplete="current-password"
                    minLength={1}
                    maxLength={128}
                    aria-invalid={Boolean(fieldErrors.password)}
                    aria-describedby={fieldErrors.password ? "auth-password-error" : undefined}
                    required
                  />
                  <button
                    className="auth-password-toggle"
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </span>
                <p className="auth-field-error" id="auth-password-error" role="alert" aria-live="polite">{fieldErrors.password || "\u00a0"}</p>
              </div>
              <button className="primary-button auth-submit" type="submit" disabled={busy || Boolean(busyProvider)}>
                {busy ? "Please wait..." : "Sign in"}
                <ArrowRight size={17} />
              </button>
            </form>
          )}

          {!isRegister && (
            <button className="auth-demo-button" type="button" onClick={onTryDemo}>
              <Sparkles size={16} /> Explore the live demo <ArrowRight size={16} />
            </button>
          )}
          {error && <p className="auth-error" role="alert">{error}</p>}

          <div className="auth-divider"><span>{isRegister ? "VERIFY AND CONTINUE WITH" : "OR CONTINUE WITH"}</span></div>

          <div className="social-auth-grid" aria-label="Social sign-in providers">
            {providers.map(({ id, label, icon: Icon }) => {
              const configured = providerAvailability?.[id] === true;
              return (
                <button
                  className={"social-auth-button social-" + id + (!configured ? " social-auth-unavailable" : "")}
                  type="button"
                  key={id}
                  onClick={() => startOAuth(id)}
                  disabled={providersLoading || !configured || Boolean(busyProvider) || busy}
                  aria-label={(isRegister ? "Sign up with " : "Continue with ") + label + (providersLoading ? ", checking availability" : configured ? "" : ", setup required")}
                  title={providersLoading ? "Checking provider configuration" : configured ? label : label + " sign-in needs provider credentials on the API"}
                >
                  {busyProvider === id ? <span className="social-spinner" /> : <Icon size={18} aria-hidden="true" />}
                  <span>{busyProvider === id ? "Connecting..." : label}</span>
                  {!configured && <small className="social-auth-badge">{providersLoading ? "Checking" : "Setup"}</small>}
                </button>
              );
            })}
          </div>

          <p className="auth-switch">
            {isRegister ? "Already have an account?" : "New to CampusForge?"}
            <button type="button" onClick={switchMode}>
              {isRegister ? "Sign in" : "Create an account"}
            </button>
          </p>

          {isRegister ? (
            <p className="auth-security"><ShieldCheck size={14} /> New accounts require an email verified by Google, GitHub, or Discord.</p>
          ) : (
            <p className="auth-security"><ShieldCheck size={14} /> Protected sign-in. Your CampusForge session expires after 24 hours.</p>
          )}
        </section>
      </div>
    </main>
  );
}