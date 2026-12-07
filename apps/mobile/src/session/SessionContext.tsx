import { useQueryClient } from "@tanstack/react-query";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { api, refreshSession, tokens } from "@/api/client";
import { loadApiOrigin } from "@/api/config";
import type { Me, Questionnaire, SessionPayload } from "@/api/types";
import { deviceDescription, sign } from "@/security/device";
import { storage } from "@/security/storage";

type Onboarding = "codes" | "profile" | "avatar" | "voice" | "face" | "child" | null;
type Status = "loading" | "offline" | "signedOut" | "quarantined" | "ready";

type RegisterForm = { login: string; password: string; display_name: string; birth_year: number; family_name?: string; questionnaire?: Questionnaire };

type Session = {
  status: Status;
  me: Me | null;
  onboarding: Onboarding;
  recoveryCodes: string[];
  teenOnThisPhone: boolean;
  register(form: RegisterForm): Promise<void>;
  login(login: string, password: string): Promise<void>;
  pair(pairing_code: string, pin: string): Promise<void>;
  pinLogin(pin: string): Promise<void>;
  logout(): Promise<void>;
  reload(): Promise<void>;
  upgrade(): Promise<void>;
  setOnboarding(step: Onboarding): void;
};

const Context = createContext<Session | null>(null);
const TEEN_FLAG = "credo.teenphone";
const ONBOARDING = "credo.onboarding";

/** A fresh nonce signed with this phone's key: proof that we hold it. */
async function proof() {
  const device = await deviceDescription();
  const { nonce } = await api.post<{ nonce: string }>("/auth/nonce", { public_key: device.public_key }, { auth: false });
  return { device, nonce, signature: await sign(`credo.v1|auth|${nonce}`) };
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const queries = useQueryClient();
  const [status, setStatus] = useState<Status>("loading");
  const [me, setMe] = useState<Me | null>(null);
  const [onboarding, setStep] = useState<Onboarding>(null);
  const [recoveryCodes, setCodes] = useState<string[]>([]);
  const [teenOnThisPhone, setTeenPhone] = useState(false);

  const apply = useCallback((user: Me | null) => {
    setMe(user);
    setStatus(!user ? "signedOut" : user.trust === "full" ? "ready" : "quarantined");
  }, []);

  const setOnboarding = useCallback((step: Onboarding) => {
    setStep(step);
    // Recovery codes are shown once and never persisted.
    if (step && step !== "codes") void storage.set(ONBOARDING, step);
    else void storage.remove(ONBOARDING);
    if (step !== "codes") setCodes([]);
  }, []);

  const reload = useCallback(async () => {
    try {
      apply(await api.get<Me>("/me"));
    } catch (error: any) {
      if (error?.status === 401) apply(null);
      else setStatus("offline");
    }
  }, [apply]);

  useEffect(() => {
    tokens.onLost(() => {
      queries.clear();
      apply(null);
    });
    void (async () => {
      await loadApiOrigin();
      setTeenPhone((await storage.get(TEEN_FLAG)) === "1");
      setStep(((await storage.get(ONBOARDING)) as Onboarding) ?? null);
      if (await tokens.load()) await reload();
      else apply(null);
    })();
  }, [apply, queries, reload]);

  const start = useCallback(async (session: SessionPayload, next: Onboarding) => {
    queries.clear();
    await tokens.save(session);
    if (session.user.role === "teen") {
      await storage.set(TEEN_FLAG, "1");
      setTeenPhone(true);
    }
    setCodes(session.recovery_codes ?? []);
    setStep(next);
    if (next === "profile") await storage.set(ONBOARDING, next);
    apply(session.user);
  }, [apply, queries]);

  const value = useMemo<Session>(() => ({
    status, me, onboarding, recoveryCodes, teenOnThisPhone, reload, setOnboarding,
    async register(form) {
      const session = await api.post<SessionPayload>("/auth/register", { ...form, ...(await proof()) }, { auth: false });
      await start(session, "codes");
    },
    async login(login, password) {
      const session = await api.post<SessionPayload>("/auth/login", { login, password, ...(await proof()) }, { auth: false });
      await start(session, null);
    },
    async pair(pairing_code, pin) {
      const session = await api.post<SessionPayload>("/auth/pair", { pairing_code, pin, ...(await proof()) }, { auth: false });
      await start(session, "profile");
    },
    async pinLogin(pin) {
      const session = await api.post<SessionPayload>("/auth/pin-login", { pin, ...(await proof()) }, { auth: false });
      await start(session, null);
    },
    async logout() {
      try {
        await api.post("/auth/logout");
      } finally {
        // Local sign-out must happen even when the server cannot be reached.
        await tokens.clear();
        setOnboarding(null);
        queries.clear();
        apply(null);
      }
    },
    async upgrade() {
      await refreshSession();
      await reload();
    },
  }), [status, me, onboarding, recoveryCodes, teenOnThisPhone, reload, setOnboarding, start, queries, apply]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSession() {
  const value = useContext(Context);
  if (!value) throw new Error("SessionProvider missing");
  return value;
}

/** For screens that only exist when signed in. */
export function useMe(): Me {
  return useSession().me!;
}
