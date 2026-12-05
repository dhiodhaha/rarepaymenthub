import { KeyRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { RareMark } from '../ui/RareMark';
import { HUB_HOST } from '../../lib/api';

export interface AuthGateProps {
  onSubmitToken: (token: string) => Promise<void>;
  error: string | null;
}

export function AuthGate({ onSubmitToken, error }: AuthGateProps) {
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token.trim()) return;
    setLoading(true);
    try {
      await onSubmitToken(token.trim());
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F7F8FB] flex items-center justify-center p-4">
      <div className="w-full max-w-[360px] rounded-[14px] bg-white p-6 rare-popover">
        <div className="flex items-center justify-between gap-2.5">
          <RareMark variant="black" withWordmark size={24} />
          <p className="text-[11.5px] font-mono text-[#7A8194]">{HUB_HOST}</p>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
          <Input
            label="Admin token"
            type="password"
            mono
            autoFocus
            placeholder="ADMIN_TOKEN"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            error={error ?? undefined}
          />
          <Button type="submit" variant="primary" disabled={loading || !token.trim()} className="w-full">
            <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />
            {loading ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
      </div>
    </div>
  );
}
