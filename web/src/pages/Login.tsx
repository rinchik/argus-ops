import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { login } from '../api/client.js';

/** v2 browser login (task 02.2). Password is sent once over the
 * same-origin connection; nothing is stored in localStorage. */
export function Login() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const navigate = useNavigate();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    const ok = await login(password);
    setSubmitting(false);
    if (ok) {
      setPassword('');
      void navigate('/');
    } else {
      setError('Invalid credentials.');
    }
  };

  return (
    <main className="login">
      <h1>Argus Ops</h1>
      <form onSubmit={(event) => void submit(event)}>
        <label className="composer-label" htmlFor="login-password">
          Password
        </label>
        <input
          id="login-password"
          type="password"
          value={password}
          autoComplete="current-password"
          onChange={(event) => setPassword(event.target.value)}
        />
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <button type="submit" disabled={submitting || password === ''}>
          Log in
        </button>
      </form>
    </main>
  );
}
