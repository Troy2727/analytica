"use client";

import { Check, ShieldCheck, ShieldOff } from "lucide-react";
import { REGEXP_ONLY_DIGITS } from "input-otp";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Stepper, StepperContent, StepperIndicator, StepperItem, StepperNav, StepperPanel, StepperSeparator, StepperTitle, StepperTrigger } from "@/components/reui/stepper";
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@/components/ui/input-otp";
import { supabase } from "@/lib/supabase";
import { cleanCode } from "@/lib/two-step";

const DEMO_ACCOUNT = "demo@example.com";
const gradient = "bg-gradient-to-r from-blue-500 to-emerald-500 text-white hover:opacity-90";
const outline = "border-navy-700 bg-navy-900 text-white hover:bg-navy-800 hover:text-white";
const SETUP_STEPS = ["Get an app", "Scan the code", "Enter the code"];

type State =
  | { step: "loading" }
  | { step: "off" }
  | { step: "setup"; factorId: string; qr: string; secret: string }
  | { step: "on"; factorId: string; since: string };

/** Turn 2-step login on (scan a QR code, confirm a code) or off, for the signed-in account. */
export default function TwoStepLogin({ email }: { email: string | null }) {
  const [state, setState] = useState<State>({ step: "loading" });
  const [code, setCode] = useState("");
  const [setupStep, setSetupStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const demo = email?.toLowerCase() === DEMO_ACCOUNT;

  const load = useCallback(async () => {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) {
      setMessage({ text: "Couldn't load your 2-step login settings. Refresh to try again.", ok: false });
      return;
    }
    const on = data.totp.find((f) => f.status === "verified");
    setState(on ? { step: "on", factorId: on.id, since: on.created_at } : { step: "off" });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const start = async () => {
    setBusy(true);
    setMessage(null);
    // A setup someone abandoned earlier would block a new one with the same name.
    const { data: existing } = await supabase.auth.mfa.listFactors();
    for (const f of existing?.all ?? []) if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator app" });
    setBusy(false);
    if (error || !data) {
      setMessage({ text: "Couldn't start the setup. Try again.", ok: false });
      return;
    }
    setCode("");
    setSetupStep(1);
    setState({ step: "setup", factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  };

  const confirm = async (factorId: string) => {
    const clean = cleanCode(code);
    if (!clean) {
      setMessage({ text: "Enter the 6-digit code your app shows.", ok: false });
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: clean });
    setBusy(false);
    if (error) {
      setMessage({ text: "That code didn't work. Try the newest code in the app.", ok: false });
      setCode("");
      return;
    }
    setMessage({ text: "2-step login is on. Next time you sign in, we'll ask for a code from your app.", ok: true });
    load();
  };

  const turnOff = async (factorId: string) => {
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.auth.mfa.unenroll({ factorId });
    setBusy(false);
    if (error) {
      setMessage({ text: "Couldn't turn it off. Sign out and back in with your code, then try again.", ok: false });
      return;
    }
    await supabase.auth.refreshSession();
    setMessage({ text: "2-step login is off.", ok: true });
    load();
  };

  if (demo) return <p className="text-sm text-neutral-400">The demo account can&apos;t turn on 2-step login.</p>;

  return (
    <div className="space-y-4">
      {state.step === "off" && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm text-neutral-300">
            <ShieldOff aria-hidden className="h-4 w-4 text-neutral-500" />
            Off. Signing in needs only your password or provider.
          </p>
          <Button type="button" onClick={start} disabled={busy} className={gradient}>
            Turn on 2-step login
          </Button>
        </div>
      )}

      {state.step === "setup" && (
        <div className="rounded-lg border border-blue-400/30 bg-gradient-to-br from-blue-900/30 to-black/50 p-4">
          <Stepper value={setupStep} onValueChange={setSetupStep} indicators={{ completed: <Check className="h-3.5 w-3.5" /> }} className="space-y-6">
            <StepperNav>
              {SETUP_STEPS.map((title, i) => (
                <StepperItem key={title} step={i + 1} className="flex-1 last:flex-none">
                  <StepperTrigger className="focus-visible:ring-2">
                    <StepperIndicator>{i + 1}</StepperIndicator>
                    <StepperTitle className="hidden text-neutral-200 sm:block">{title}</StepperTitle>
                  </StepperTrigger>
                  {i < SETUP_STEPS.length - 1 && <StepperSeparator className="mx-3 group-data-[state=completed]/step:bg-primary" />}
                </StepperItem>
              ))}
            </StepperNav>
            <StepperPanel className="text-sm text-neutral-300">
              <StepperContent value={1} className="space-y-4">
                <p>Open an authenticator app on your phone: Google Authenticator, Microsoft Authenticator, 1Password or similar.</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => setSetupStep(2)} className={gradient}>
                    Next
                  </Button>
                  <Button type="button" variant="outline" disabled={busy} className={outline} onClick={() => supabase.auth.mfa.unenroll({ factorId: state.factorId }).then(load)}>
                    Cancel
                  </Button>
                </div>
              </StepperContent>
              <StepperContent value={2} className="space-y-4">
                <p>Scan this code with the app, or type the setup key.</p>
                <div className="flex flex-wrap items-center gap-4">
                  {/* Supabase returns the QR code as an SVG data URL. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={state.qr} alt="QR code to scan with your authenticator app" width={160} height={160} className="rounded-md bg-white p-2" />
                  <div className="min-w-0 space-y-1">
                    <p className="text-xs text-neutral-400">Setup key</p>
                    <code className="block break-all rounded-md border border-navy-800 bg-navy-900/60 px-3 py-2 text-xs text-blue-200">{state.secret}</code>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" className={outline} onClick={() => setSetupStep(1)}>
                    Back
                  </Button>
                  <Button type="button" onClick={() => setSetupStep(3)} className={gradient}>
                    Next
                  </Button>
                </div>
              </StepperContent>
              <StepperContent value={3} className="space-y-4">
                <p>Enter the 6-digit code the app shows.</p>
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    confirm(state.factorId);
                  }}
                >
                  <InputOTP
                    autoFocus
                    maxLength={6}
                    pattern={REGEXP_ONLY_DIGITS}
                    pasteTransformer={(text) => text.replace(/\D/g, "")}
                    value={code}
                    onChange={setCode}
                    aria-label="6-digit code from your app"
                  >
                    <InputOTPGroup>
                      <InputOTPSlot index={0} />
                      <InputOTPSlot index={1} />
                      <InputOTPSlot index={2} />
                    </InputOTPGroup>
                    <InputOTPSeparator />
                    <InputOTPGroup>
                      <InputOTPSlot index={3} />
                      <InputOTPSlot index={4} />
                      <InputOTPSlot index={5} />
                    </InputOTPGroup>
                  </InputOTP>
                  <Button type="button" variant="outline" className={outline} onClick={() => setSetupStep(2)}>
                    Back
                  </Button>
                  <Button type="submit" disabled={busy} className={gradient}>
                    Confirm
                  </Button>
                  <Button type="button" variant="outline" disabled={busy} className={outline} onClick={() => supabase.auth.mfa.unenroll({ factorId: state.factorId }).then(load)}>
                    Cancel
                  </Button>
                </form>
              </StepperContent>
            </StepperPanel>
          </Stepper>
        </div>
      )}

      {state.step === "on" && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm text-neutral-300">
            <ShieldCheck aria-hidden className="h-4 w-4 text-emerald-400" />
            On since {new Date(state.since).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}. Signing in asks for a code from your app.
          </p>
          <Button type="button" variant="outline" disabled={busy} className={outline} onClick={() => turnOff(state.factorId)}>
            Turn off
          </Button>
        </div>
      )}

      {message && (
        <p role="status" className={`text-sm ${message.ok ? "text-emerald-400" : "text-red-400"}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
