import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button, Form, InlineNotification, Loading, PasswordInput, Stack, TextInput } from '@carbon/react';
import { ArrowRight } from '@carbon/icons-react';
import { AuthError, PASSWORD_RULES, authRepository, passwordOk } from '../db/auth';
import { LoginLayout } from './Login';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const message = (err: unknown) => (err instanceof AuthError ? err.message : 'Something went wrong. Try again.');

/** /forgot-password: asks for the address to email a reset link to */
export function ForgotPassword() {
  const initial = (useLocation().state as { email?: string } | null)?.email ?? '';
  const [email, setEmail] = useState(initial);
  const [invalid, setInvalid] = useState<string>();
  const [error, setError] = useState<string>();
  const [sentTo, setSentTo] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(undefined);
    setInvalid(EMAIL.test(email.trim()) ? undefined : 'Enter a valid email address.');
    if (!EMAIL.test(email.trim())) return;
    setBusy(true);
    try {
      await authRepository.requestPasswordReset(email.trim());
      setSentTo(email.trim());
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <LoginLayout>
      <Form className="login__form" onSubmit={onSubmit} noValidate>
        <Stack gap={6}>
          <div>
            <h1 className="login__title">Reset your password</h1>
            <p className="login__sub">
              {sentTo ? 'Check your email.' : "Enter your account's email address and we'll send you a link to choose a new password."}
            </p>
          </div>
          {error && <InlineNotification kind="error" lowContrast title={error} onClose={() => setError(undefined)} />}
          {sentTo ? (
            <>
              <InlineNotification kind="success" lowContrast hideCloseButton title="Email sent"
                subtitle={`If an account uses ${sentTo}, it will receive a link within a few minutes. The link works once and expires soon. Check your spam folder if it doesn't arrive.`} />
              <p className="login__sub">
                <Link to="/login">Back to log in</Link> · <button type="button" className="cds--link" onClick={() => setSentTo(undefined)}>Send again</button>
              </p>
            </>
          ) : (
            <>
              <TextInput id="reset-email" type="email" labelText="Email" value={email} onChange={(e) => setEmail(e.target.value)}
                invalid={!!invalid} invalidText={invalid} autoComplete="username" size="lg" />
              <Button type="submit" renderIcon={ArrowRight} disabled={busy} className="login__submit">
                {busy ? 'Please wait…' : 'Send reset link'}
              </Button>
              <p className="login__sub"><Link to="/login">Back to log in</Link></p>
            </>
          )}
        </Stack>
      </Form>
    </LoginLayout>
  );
}

/** /reset-password#<token>: opened from the emailed link. The token stays in the fragment, out of server logs. */
export function ResetPassword() {
  const token = useLocation().hash.slice(1);
  const navigate = useNavigate();
  // undefined while checking; then '' when the link works, or why it doesn't
  const [linkError, setLinkError] = useState<string>();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) return setLinkError('The link is incomplete. Open it again from the email.');
    authRepository.checkResetLink(token).then(() => setLinkError(''), (err) => setLinkError(message(err)));
  }, [token]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(undefined);
    const fe: Record<string, string> = {};
    if (!passwordOk(password)) fe.password = PASSWORD_RULES;
    if (confirm !== password) fe.confirm = 'Passwords do not match.';
    setFieldErrors(fe);
    if (Object.keys(fe).length) return;
    setBusy(true);
    try {
      await authRepository.resetPassword(token, password);
      navigate('/login', { replace: true, state: { reset: true } });
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }

  return (
    <LoginLayout>
      <Form className="login__form" onSubmit={onSubmit} noValidate>
        <Stack gap={6}>
          <div>
            <h1 className="login__title">Choose a new password</h1>
            <p className="login__sub">You will be signed out on every device, then you can log in with the new password.</p>
          </div>
          {linkError === undefined && <Loading withOverlay={false} small />}
          {linkError && (
            <>
              <InlineNotification kind="error" lowContrast hideCloseButton title="This link no longer works" subtitle={linkError} />
              <p className="login__sub"><Link to="/forgot-password">Ask for a new link</Link></p>
            </>
          )}
          {error && <InlineNotification kind="error" lowContrast title={error} onClose={() => setError(undefined)} />}
          {linkError === '' && (
            <>
              <PasswordInput id="reset-password" labelText="New password" value={password} onChange={(e) => setPassword(e.target.value)}
                invalid={!!fieldErrors.password} invalidText={fieldErrors.password} helperText={PASSWORD_RULES}
                autoComplete="new-password" size="lg" />
              <PasswordInput id="reset-confirm" labelText="Confirm new password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
                invalid={!!fieldErrors.confirm} invalidText={fieldErrors.confirm} autoComplete="new-password" size="lg" />
              <Button type="submit" renderIcon={ArrowRight} disabled={busy} className="login__submit">
                {busy ? 'Please wait…' : 'Save new password'}
              </Button>
            </>
          )}
        </Stack>
      </Form>
    </LoginLayout>
  );
}
