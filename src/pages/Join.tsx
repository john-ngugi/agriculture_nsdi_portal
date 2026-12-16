import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, InlineNotification, Loading, PasswordInput, TextInput } from '@carbon/react';
import { useAuth } from '../auth';
import { PASSWORD_RULES, passwordOk } from '../db/auth';
import { organisationRepository } from '../db/organisations';
import { ROLE_INFO } from '../types/auth';
import type { InvitationDetails } from '../types/organisations';

/** Opened from an invitation link: /join#<token> */
export default function Join() {
  const token = useLocation().hash.slice(1);
  const navigate = useNavigate();
  const { user, loading, login, logout, setUser } = useAuth();
  const [invitation, setInvitation] = useState<InvitationDetails>();
  const [error, setError] = useState<string>();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    organisationRepository.lookUpInvitation(token).then(setInvitation, (e: Error) => setError(e.message));
  }, [token]);

  if (loading || (!invitation && !error)) return <Loading withOverlay={false} />;
  if (!invitation) return <InlineNotification kind="error" lowContrast hideCloseButton title={error!} />;
  const { organisation, email, role, invitedBy } = invitation;
  const otherAccount = user && user.email !== email;

  async function accept() {
    setBusy(true);
    setError(undefined);
    try {
      if (user) setUser(await organisationRepository.acceptInvitation(token));
      else {
        await organisationRepository.acceptInvitation(token, { name: name.trim(), password });
        await login(email, password, false);
      }
      navigate('/', { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-header">
        {organisation.logo && <img className="org-logo" src={organisation.logo} alt="" />}
        <h1>Join {organisation.name}</h1>
        <p>{invitedBy} invited {email} as {ROLE_INFO[role].label}. {ROLE_INFO[role].description}</p>
      </div>
      <div className="form-panel">
        {error && <InlineNotification kind="error" lowContrast title={error} onClose={() => setError(undefined)} />}
        {otherAccount ? (
          <>
            <p>You are logged in as {user.email}. Log out to accept this invitation as {email}.</p>
            <div><Button onClick={logout}>Log out</Button></div>
          </>
        ) : user ? (
          <>
            {user.organisation && user.organisation !== organisation.name && (
              <p>You will leave {user.organisation}. Datasets you uploaded for it stay with it.</p>
            )}
            <div><Button disabled={busy} onClick={accept}>Accept invitation</Button></div>
          </>
        ) : (
          <>
            <div className="form-grid">
              <TextInput id="join-email" labelText="Email" value={email} readOnly />
              <TextInput id="join-name" labelText="Full name" value={name} autoComplete="name" onChange={(e) => setName(e.target.value)} />
              <PasswordInput id="join-password" labelText="Password" value={password} helperText={PASSWORD_RULES} autoComplete="new-password"
                onChange={(e) => setPassword(e.target.value)} invalid={!!password && !passwordOk(password)} invalidText={PASSWORD_RULES} />
            </div>
            <div className="tag-row">
              <Button disabled={busy || !name.trim() || !passwordOk(password)} onClick={accept}>Create account and join</Button>
              <Button kind="ghost" onClick={() => navigate('/login', { state: { from: `/join#${token}` } })}>I already have an account</Button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
