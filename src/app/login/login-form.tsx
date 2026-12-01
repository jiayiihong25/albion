"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { handleLogin, handleSignUp } from "./actions";
import styles from "./login.module.css";

type Mode = "sign-in" | "sign-up";

const COPY: Record<Mode, { heading: string; intro: string; switchText: string; switchAction: string }> = {
  "sign-in": {
    heading: "Welcome home.",
    intro: "",
    switchText: "New to the house?", switchAction: "Create an account",
  },
  "sign-up": {
    heading: "Move in.",
    intro: "Next you’ll pick your name and enter the house code.",
    switchText: "Already have an account?", switchAction: "Sign in",
  },
};

/** The login card's heading and form, switching between signing in and creating an account. */
export function AuthPanel({ next, initialError, initialNotice = "", configured }: { next: string; initialError: string; initialNotice?: string; configured: boolean }) {
  const [mode, setMode] = useState<Mode>("sign-in");
  const copy = COPY[mode];
  return (
    <>
      <h2 id="login-heading">{copy.heading}</h2>
      {copy.intro && <p className={styles.cardIntro}>{copy.intro}</p>}
      {mode === "sign-in"
        ? <LoginForm next={next} initialError={initialError} initialNotice={initialNotice} configured={configured} />
        : <SignUpForm next={next} configured={configured} />}
      <p className={styles.switchMode}>
        {copy.switchText}{" "}
        <button type="button" onClick={() => setMode(mode === "sign-in" ? "sign-up" : "sign-in")}>{copy.switchAction}</button>
      </p>
    </>
  );
}

function PasswordField({ id, autoComplete, disabled, describedBy }: { id: string; autoComplete: string; disabled: boolean; describedBy: string }) {
  const [showPassword, setShowPassword] = useState(false);
  return (
    <>
      <div className={styles.passwordLabel}><label htmlFor={id}>Password</label><button type="button" onClick={() => setShowPassword((value) => !value)} aria-pressed={showPassword} aria-label={showPassword ? "Hide password" : "Show password"} disabled={disabled}>{showPassword ? "Hide" : "Show"}</button></div>
      <input id={id} name="password" type={showPassword ? "text" : "password"} autoComplete={autoComplete} minLength={autoComplete === "new-password" ? 8 : undefined} required disabled={disabled} aria-describedby={describedBy} />
    </>
  );
}

function LoginForm({ next, initialError, initialNotice, configured }: { next: string; initialError: string; initialNotice: string; configured: boolean }) {
  const [state, action, pending] = useActionState(handleLogin, { email: "", error: "" });
  // The notice (e.g. "password changed") only shows until the first sign-in attempt.
  const notice = state.email || state.error ? "" : initialNotice;
  const error = state.error || initialError;
  return (
    <form action={action} className={styles.form}>
      <input type="hidden" name="next" value={next} />
      <label htmlFor="email">Email</label>
      <input id="email" name="email" type="email" defaultValue={state.email} autoComplete="username" required disabled={pending || !configured} />
      <PasswordField id="password" autoComplete="current-password" disabled={pending || !configured} describedBy="login-error" />
      <p id="login-error" className={error ? styles.error : styles.message} role={error || notice ? "alert" : undefined}>{error || notice}</p>
      <button className={styles.submit} type="submit" disabled={pending || !configured}>{pending ? "Signing in…" : "Come on in"}</button>
      <p className={styles.formNote}><Link href="/forgot-password">Forgot password?</Link></p>
    </form>
  );
}

function SignUpForm({ next, configured }: { next: string; configured: boolean }) {
  const [state, action, pending] = useActionState(handleSignUp, { email: "", error: "", notice: "" });
  return (
    <form action={action} className={styles.form}>
      <input type="hidden" name="next" value={next} />
      <label htmlFor="signup-email">Email</label>
      <input id="signup-email" name="email" type="email" defaultValue={state.email} autoComplete="email" required disabled={pending || !configured} />
      <PasswordField id="signup-password" autoComplete="new-password" disabled={pending || !configured} describedBy="signup-hint signup-error" />
      <p id="signup-hint" className={styles.hint}>At least 8 characters.</p>
      <p id="signup-error" className={state.error ? styles.error : styles.message} role={state.error || state.notice ? "alert" : undefined}>{state.error || state.notice}</p>
      <button className={styles.submit} type="submit" disabled={pending || !configured}>{pending ? "Creating your account…" : "Create my account"}</button>
    </form>
  );
}
