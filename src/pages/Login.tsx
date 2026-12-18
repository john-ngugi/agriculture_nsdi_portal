import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  Button, Checkbox, Form, InlineNotification, PasswordInput, RadioButton, RadioButtonGroup, Stack, TextInput,
} from '@carbon/react';
import { ArrowRight, Asleep, Light } from '@carbon/icons-react';
import { useAuth } from '../auth';
import { AuthError, PASSWORD_RULES, authRepository, passwordOk } from '../db/auth';
import { useOrganisations } from '../db/organisations';
import { ROLE_INFO } from '../types/auth';
import { useThemeMode } from '../theme';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Login({ mode }: { mode: 'login' | 'register' }) {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const organisations = useOrganisations();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  const wasReset = !!(location.state as { reset?: boolean } | null)?.reset;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [name, setName] = useState('');
  const [organisation, setOrganisation] = useState('');
  const [accountType, setAccountType] = useState<'viewer' | 'publisher'>('viewer');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [registered, setRegistered] = useState(false);

  if (user) return <Navigate to={from} replace />;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(undefined);
    const fe: Record<string, string> = {};
    if (!EMAIL.test(email)) fe.email = 'Enter a valid email address.';
    if (mode === 'login' && !password) fe.password = 'Enter your password.';
    if (mode === 'register') {
      if (!name.trim()) fe.name = 'Enter your full name.';
      if (!organisation.trim()) fe.organisation = 'Enter your organisation.';
      if (!passwordOk(password)) fe.password = PASSWORD_RULES;
      if (confirm !== password) fe.confirm = 'Passwords do not match.';
    }
    setFieldErrors(fe);
    if (Object.keys(fe).length) return;

    setBusy(true);
    try {
      if (mode === 'register') {
        await authRepository.register({ email, password, name, organisation, role: accountType });
        setRegistered(true);
        await login(email, password, remember);
      } else {
        await login(email, password, remember);
      }
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof AuthError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <LoginLayout>
      <Form className="login__form" onSubmit={onSubmit} noValidate>
        <Stack gap={6}>
          <div>
            <h1 className="login__title">{mode === 'login' ? 'Log in' : 'Create an account'}</h1>
            <p className="login__sub">
              {mode === 'login' ? (
                <>Don't have an account? <Link to="/register" state={location.state}>Create one</Link></>
              ) : (
                <>Already registered? <Link to="/login" state={location.state}>Log in</Link></>
              )}
            </p>
          </div>

          {error && <InlineNotification kind="error" lowContrast title={error} onClose={() => setError(undefined)} />}
          {wasReset && !error && (
            <InlineNotification kind="success" lowContrast hideCloseButton title="Password changed. Log in with your new password." />
          )}
          {registered && !error && <InlineNotification kind="success" lowContrast hideCloseButton title="Account created." />}

          {mode === 'register' && (
            <>
              <TextInput id="reg-name" labelText="Full name" value={name} onChange={(e) => setName(e.target.value)}
                invalid={!!fieldErrors.name} invalidText={fieldErrors.name} autoComplete="name" />
              <TextInput id="reg-org" labelText="Organisation" value={organisation} onChange={(e) => setOrganisation(e.target.value)}
                invalid={!!fieldErrors.organisation} invalidText={fieldErrors.organisation} autoComplete="organization" list="org-names"
                helperText="Choose an existing one if it is listed. Its administrator confirms you." />
              <datalist id="org-names">{organisations.map((o) => <option key={o.id} value={o.name} />)}</datalist>
            </>
          )}

          <TextInput id="login-email" type="email" labelText="Email" value={email} onChange={(e) => setEmail(e.target.value)}
            invalid={!!fieldErrors.email} invalidText={fieldErrors.email} autoComplete="username" size="lg" />

          <PasswordInput id="login-password" labelText="Password" value={password} onChange={(e) => setPassword(e.target.value)}
            invalid={!!fieldErrors.password} invalidText={fieldErrors.password}
            helperText={mode === 'register' ? PASSWORD_RULES : undefined}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} size="lg" />
          {mode === 'login' && (
            <p className="login__forgot">
              <Link to="/forgot-password" state={{ email }}>Forgot your password?</Link>
            </p>
          )}

          {mode === 'register' && (
            <>
              <PasswordInput id="reg-confirm" labelText="Confirm password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
                invalid={!!fieldErrors.confirm} invalidText={fieldErrors.confirm} autoComplete="new-password" size="lg" />
              <RadioButtonGroup legendText="Account type" name="account-type" valueSelected={accountType}
                orientation="vertical" onChange={(v) => setAccountType(v as 'viewer' | 'publisher')}>
                {(['viewer', 'publisher'] as const).map((r) => (
                  <RadioButton key={r} id={`acct-${r}`} value={r} labelText={`${ROLE_INFO[r].label} — ${ROLE_INFO[r].description}`} />
                ))}
              </RadioButtonGroup>
            </>
          )}

          <Checkbox id="login-remember" labelText="Keep me logged in on this device" checked={remember}
            onChange={(_, { checked }) => setRemember(checked)} />

          <Button type="submit" renderIcon={ArrowRight} disabled={busy} className="login__submit">
            {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}
          </Button>

          {mode === 'login' && import.meta.env.DEV && (
            <p className="login__hint">
              Development build: demo accounts for each role are listed in <code>backend/app/seed_data/users.json</code>.
            </p>
          )}
        </Stack>
      </Form>
    </LoginLayout>
  );
}

/** The sign-in screens' frame: brand bar and theme switch, the form, and the illustrated side panel */
export function LoginLayout({ children }: { children: React.ReactNode }) {
  const { mode: theme, toggle } = useThemeMode();
  return (
    <div className="login">
      <div className="login__form-col">
        <div className="login__brand">
          <span>
            Agric <strong>CoP</strong>
          </span>
          <Button
            kind="ghost"
            size="sm"
            hasIconOnly
            renderIcon={theme === 'dark' ? Light : Asleep}
            iconDescription={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            tooltipPosition="left"
            onClick={toggle}
          />
        </div>
        {children}
      </div>

      <aside className="login__aside" aria-hidden="true">
        <div className="login__aside-inner">
          <p className="login__eyebrow">Agric CoP</p>
          <p className="login__headline">Find, share and serve Kenya's agricultural data.</p>
          <ul className="login__points">
            <li>ISO 19115 metadata for every dataset</li>
            <li>Rasters via WMS / WCS, vectors via WFS / OGC API – Features</li>
            <li>Personal API keys for programmatic access</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}
