import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { adminClient } from "@/lib/admin-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function AdminLogin({ onSignedIn }: { onSignedIn: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await adminClient.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) throw new Error("Incorrect email or password. Please try again.");
      const { data: verified } = await adminClient.auth.getUser();
      if (!verified.user) throw new Error("Could not verify your account.");
      const role = await adminClient.rpc("has_role", {
        _user_id: verified.user.id,
        _role: "admin",
      });
      if (role.error || !role.data) {
        await adminClient.auth.signOut();
        throw new Error("This account does not have organiser access.");
      }
      setPassword("");
      onSignedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-12">
      <form onSubmit={submit} className="w-full max-w-sm space-y-6">
        <img
          src="/techkriti-logo.png"
          alt="Techkriti 3.0"
          className="mx-auto h-24 w-24 rounded-full object-contain"
        />
        <div className="text-center">
          <p className="section-eyebrow">Techkriti 3.0</p>
          <h1 className="font-display mt-3 text-2xl">Organiser sign in</h1>
          <ShieldCheck className="mx-auto mt-3 h-5 w-5 text-primary" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="admin-email">Admin email</Label>
          <Input
            id="admin-email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="admin-password">Password</Label>
          <Input
            id="admin-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? "Verifying access…" : "Sign in to console"}
        </Button>
        <Link to="/" className="block text-center text-sm text-muted-foreground">
          ← Back to website
        </Link>
      </form>
    </main>
  );
}
